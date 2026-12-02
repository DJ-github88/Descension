import React, { useState, useEffect, useRef, useMemo } from 'react';
import ReactDOM from 'react-dom';
import { v4 as generateUniqueId } from 'uuid';
import { useCreatureLibrary, useCreatureLibraryDispatch, libraryActionCreators } from '../../context/CreatureLibraryContext';
import useCreatureStore from '../../../../store/creatureStore';
import useSettingsStore from '../../../../store/settingsStore';
import useGameStore from '../../../../store/gameStore';
import useMapStore from '../../../../store/mapStore';
import { getGridSystem } from '../../../../utils/InfiniteGridSystem';
import { getCreatureTokenIconUrl } from '../../../../utils/assetManager';
import CreatureContextMenu from './CreatureContextMenu';
import CreatureFilters from './CreatureFilters';
import SimpleCreatureTooltip from '../common/SimpleCreatureTooltip';
import CompactCreatureCard from '../common/CompactCreatureCard';
import EnhancedCreatureInspectView from '../common/EnhancedCreatureInspectView';
import ConfirmationDialog from '../../../item-generation/ConfirmationDialog';
import ShareCreatureToCommunityDialog from './ShareCreatureToCommunityDialog';
import useAuthStore from '../../../../store/authStore';
import '../../styles/CreatureLibrary.css';

// Helper function to filter creatures based on filters
const filterCreatures = (creatures, filters) => {
  return creatures.filter(creature => {
    // Filter by search query
    if (filters.query && !creature.name.toLowerCase().includes(filters.query.toLowerCase()) &&
      !creature.tags.some(tag => tag.toLowerCase().includes(filters.query.toLowerCase()))) {
      return false;
    }

    // Filter by types
    if (filters.types.length > 0 && !filters.types.includes(creature.type)) {
      return false;
    }

    // Filter by sizes
    if (filters.sizes.length > 0 && !filters.sizes.includes(creature.size)) {
      return false;
    }

    // Filter by level range (if we implement levels)
    // For now, we'll just return true

    return true;
  });
};

// Helper function to sort creatures
const sortCreatures = (creatures, sortOrder) => {
  return [...creatures].sort((a, b) => {
    let valueA, valueB;

    // Extract the values to compare based on the sort field
    switch (sortOrder.field) {
      case 'name':
        valueA = a.name.toLowerCase();
        valueB = b.name.toLowerCase();
        break;
      case 'type':
        valueA = a.type.toLowerCase();
        valueB = b.type.toLowerCase();
        break;
      case 'size':
        valueA = a.size.toLowerCase();
        valueB = b.size.toLowerCase();
        break;
      case 'dateCreated':
        valueA = new Date(a.dateCreated);
        valueB = new Date(b.dateCreated);
        break;
      case 'lastModified':
        valueA = new Date(a.lastModified);
        valueB = new Date(b.lastModified);
        break;
      default:
        valueA = a.name.toLowerCase();
        valueB = b.name.toLowerCase();
    }

    // Compare the values based on the sort direction
    if (sortOrder.direction === 'asc') {
      return valueA < valueB ? -1 : valueA > valueB ? 1 : 0;
    } else {
      return valueA > valueB ? -1 : valueA < valueB ? 1 : 0;
    }
  });
};

/**
 * Place a creature token on the active map near the camera center, offsetting
 * additional tokens onto adjacent unoccupied grid tiles so copies never stack.
 */
export const placeCreatureOnActiveMap = (creatureId, creatureFallback = null) => {
  if (!creatureId && !creatureFallback) return null;

  const creatureState = useCreatureStore.getState();
  const gameState = useGameStore.getState();
  const mapState = useMapStore.getState();
  const mapId = mapState.currentMapId || 'default';
  const gridSize = Number(gameState.gridSize) || 50;
  const gridOffsetX = Number(gameState.gridOffsetX) || 0;
  const gridOffsetY = Number(gameState.gridOffsetY) || 0;
  const cameraX = Number(gameState.cameraX) || 0;
  const cameraY = Number(gameState.cameraY) || 0;

  let baseGridX = Math.floor((cameraX - gridOffsetX) / gridSize);
  let baseGridY = Math.floor((cameraY - gridOffsetY) / gridSize);
  let gridToWorld = (gx, gy) => ({
    x: (gx * gridSize) + gridOffsetX + (gridSize / 2),
    y: (gy * gridSize) + gridOffsetY + (gridSize / 2)
  });

  try {
    const gridSystem = getGridSystem();
    const gridCoords = gridSystem.worldToGrid(cameraX, cameraY);
    baseGridX = gridCoords.x;
    baseGridY = gridCoords.y;
    gridToWorld = (gx, gy) => gridSystem.gridToWorld(gx, gy);
  } catch (_) {
    // Grid system may not be initialized in headless/unit-test environments.
  }

  const existingMapTokens = (creatureState.creatureTokens || []).filter(
    (t) => (t.mapId || 'default') === mapId
  );
  const isOccupied = (pos) => existingMapTokens.some(
    (t) => t.position &&
      Math.abs((t.position.x ?? 0) - pos.x) < gridSize * 0.4 &&
      Math.abs((t.position.y ?? 0) - pos.y) < gridSize * 0.4
  );

  let position = gridToWorld(baseGridX, baseGridY);
  if (isOccupied(position)) {
    for (let step = 1; step <= 64; step++) {
      const dx = step % 5;
      const dy = Math.floor(step / 5);
      const candidate = gridToWorld(baseGridX + dx, baseGridY + dy);
      if (!isOccupied(candidate)) {
        position = candidate;
        break;
      }
    }
  }

  const hasInStore = creatureId && (creatureState.creatures || []).some((c) => c.id === creatureId);
  const creatureArg = hasInStore ? creatureId : (creatureFallback || creatureId);
  creatureState.addCreatureToken(creatureArg, position, true, null, false, mapId);
  return position;
};

const CreatureLibrary = ({ onEdit, onCreateNew, onPlaceOnMap }) => {
  const library = useCreatureLibrary();
  const dispatch = useCreatureLibraryDispatch();
  const creatureStore = useCreatureStore();
  const { windowPosition, windowSize } = useCreatureStore();
  const windowScale = useSettingsStore(state => state.windowScale);

  const [contextMenu, setContextMenu] = useState(null);
  const [viewMode, setViewMode] = useState('grid');
  const [hoveredCreature, setHoveredCreature] = useState(null);
  const [tooltipPosition, setTooltipPosition] = useState({ x: 0, y: 0 });
  const tooltipRef = useRef(null);
  const libraryRef = useRef(null);
  const dragFromHandleRef = useRef(false);
  const suppressCardClickUntilRef = useRef(0);
  const [inspectingCreature, setInspectingCreature] = useState(null);
  const [showDeleteConfirmation, setShowDeleteConfirmation] = useState(false);
  const [creatureToDelete, setCreatureToDelete] = useState(null);
  const [shareDialog, setShareDialog] = useState(null);
  // Auth store for community sharing
  const { user } = useAuthStore();

  const [localSearchQuery, setLocalSearchQuery] = useState(library.filters.query || '');

  // Keep local query in sync if external filters change
  useEffect(() => {
    setLocalSearchQuery(library.filters.query || '');
  }, [library.filters.query]);

  // Debounced filter dispatch to keep typing responsive
  useEffect(() => {
    const timer = setTimeout(() => {
      if ((library.filters.query || '') !== localSearchQuery) {
        dispatch(libraryActionCreators.filterCreatures({ query: localSearchQuery }));
      }
    }, 180);
    return () => clearTimeout(timer);
  }, [localSearchQuery, library.filters.query, dispatch]);

  // Set initial tooltip position when creature is selected (no ResizeObserver to prevent resizing)
  useEffect(() => {
    if (hoveredCreature && window.lastTooltipEvent) {
      // Set position immediately without delay to prevent resize effect
      updateTooltipPosition(window.lastTooltipEvent);
    }
  }, [hoveredCreature]);

  // Update tooltip position when window size changes (when window is resized)
  useEffect(() => {
    if (hoveredCreature && window.lastTooltipEvent) {
      updateTooltipPosition(window.lastTooltipEvent);
    }
  }, [windowSize]);

  // Component mounted - no logging needed for production

  // Filter and sort creatures - memoize to prevent recalculation on every render
  const filteredCreatures = useMemo(() => {
    return sortCreatures(
      filterCreatures(library.creatures, library.filters),
      library.sortOrder
    );
  }, [library.creatures, library.filters, library.sortOrder]);

  // Close context menu and tooltip when clicking outside
  useEffect(() => {
    const handleClickOutside = (event) => {
      // Close context menu
      setContextMenu(null);

      // Close tooltip if clicking outside the tooltip and creature card
      if (hoveredCreature) {
        const tooltipElement = document.querySelector('.creature-card-hover-preview-portal');
        const creatureCard = event.target.closest('.creature-card-wrapper');

        // Don't close if clicking on the tooltip itself or a creature card
        if (!tooltipElement?.contains(event.target) && !creatureCard) {
          setHoveredCreature(null);
        }
      }
    };

    document.addEventListener('click', handleClickOutside);
    return () => {
      document.removeEventListener('click', handleClickOutside);
    };
  }, [hoveredCreature]);

  // Prevent background scrolling when tooltip is visible
  useEffect(() => {
    const handleWheel = (e) => {
      if (hoveredCreature) {
        e.preventDefault();
        e.stopPropagation();

        // Find the scrollable tooltip content and scroll it directly
        const scrollableContent = document.querySelector('.creature-card-hover-preview-portal .creature-tooltip-scrollable');
        if (scrollableContent) {
          scrollableContent.scrollTop += e.deltaY;
        }
      }
    };

    if (libraryRef.current) {
      libraryRef.current.addEventListener('wheel', handleWheel, { passive: false });
    }

    return () => {
      if (libraryRef.current) {
        libraryRef.current.removeEventListener('wheel', handleWheel);
      }
    };
  }, [hoveredCreature]);

  // Handle placing a creature onto the active map
  const handlePlaceCreature = (creatureId) => {
    if (!creatureId) return;
    const creatureObj = library.creatures.find(c => c.id === creatureId) || null;
    if (onPlaceOnMap) {
      onPlaceOnMap(creatureId, creatureObj);
      return;
    }
    placeCreatureOnActiveMap(creatureId, creatureObj);
  };

  // Handle creature selection
  const handleSelectCreature = (creatureId, editMode = false) => {
    dispatch(libraryActionCreators.selectCreature(creatureId));

    if (editMode && onEdit) {
      onEdit(creatureId);
    }
  };

  // Handle creature deletion
  const handleDeleteCreature = (creatureId, creatureName) => {
    setCreatureToDelete({ id: creatureId, name: creatureName });
    setShowDeleteConfirmation(true);
  };

  // Confirm creature deletion
  const confirmDeleteCreature = async () => {
    if (creatureToDelete) {
      // Update local store and library context
      creatureStore.deleteCreature(creatureToDelete.id);
      dispatch(libraryActionCreators.deleteCreature(creatureToDelete.id));

      // Persist deletion to Firebase (user is already in scope from useAuthStore hook)
      try {
        if (user?.uid && !user?.isGuest) {
          const { deleteUserCreature } = await import('../../../../services/firebase/userCreaturesService');
          const deleted = await deleteUserCreature(user.uid, creatureToDelete.id);
          // Only a confirmed cloud delete retires a pending ability removal (a failed delete leaves the creature in the cloud).
          if (deleted?.success !== false) (await import('../../../../services/creatureAbilityRemoval')).pruneCreature(user.uid, creatureToDelete.id);
        }
      } catch (err) {
        console.warn('⚠️ Could not delete creature from Firebase:', err);
      }
    }
    setShowDeleteConfirmation(false);
    setCreatureToDelete(null);
  };

  // Cancel creature deletion
  const cancelDeleteCreature = () => {
    setShowDeleteConfirmation(false);
    setCreatureToDelete(null);
  };

  // Handle creature duplication
  const handleDuplicateCreature = (creatureId) => {
    const creatureToDuplicate = library.creatures.find(c => c.id === creatureId);

    if (creatureToDuplicate) {
      // Generate a new ID here to avoid race conditions
      const newId = generateUniqueId();

      const duplicatedCreature = {
        ...JSON.parse(JSON.stringify(creatureToDuplicate)),
        id: newId,
        name: `${creatureToDuplicate.name} (Copy)`,
        dateCreated: new Date().toISOString(),
        lastModified: new Date().toISOString()
      };

      // First add to the store
      creatureStore.addCreature(duplicatedCreature);

      // Then update the library
      dispatch(libraryActionCreators.addCreature(duplicatedCreature));
    }
  };

  // Handle adding creature to a category
  const handleAddToCategory = (creatureId, categoryId) => {
    dispatch(libraryActionCreators.addToCategory(creatureId, categoryId));
  };

  // Handle click for tooltip (changed from hover)
  const handleCreatureClick = (creature, event) => {
    // Toggle tooltip on click
    if (hoveredCreature?.id === creature.id) {
      // If clicking the same creature, close the tooltip
      setHoveredCreature(null);
    } else {
      // Show tooltip for clicked creature
      window.lastTooltipEvent = event; // Store for position recalculation
      setHoveredCreature(creature);
      updateTooltipPosition(event);
    }
  };

  // Handle mouse move for tooltip (keep for positioning when tooltip is open)
  const handleMouseMove = (event) => {
    if (hoveredCreature) {
      window.lastTooltipEvent = event; // Store for position recalculation
      updateTooltipPosition(event);
    }
  };

  // Update tooltip position - position at mouse cursor
  const updateTooltipPosition = (event) => {
    // Get viewport dimensions
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;

    // Tooltip dimensions (smaller size) - use fixed height to prevent resize
    const tooltipWidth = 290; // From CSS - matches fixed tooltip width
    const tooltipHeight = 400; // Fixed estimated height - don't recalculate to prevent resize

    // Check if creature icon selector is open
    const iconSelectorModal = document.querySelector('.creature-icon-selector-modal');

    if (iconSelectorModal) {
      // Position tooltip below the icon selector modal
      const modalRect = iconSelectorModal.getBoundingClientRect();
      const x = Math.max(15, Math.min(event.clientX, viewportWidth - tooltipWidth - 15));
      const y = modalRect.bottom + 15; // 15px below the modal

      // Ensure tooltip doesn't go off bottom of screen
      const finalY = Math.min(y, viewportHeight - tooltipHeight - 15);

      setTooltipPosition({ x, y: finalY });
      return;
    }

    // Position tooltip at mouse cursor with offset
    const offsetX = 15; // Horizontal offset from cursor
    const offsetY = -10; // Vertical offset from cursor (above cursor)
    const margin = 10; // Minimum margin from screen edges

    const mouseX = event.clientX;
    const mouseY = event.clientY;

    // Calculate initial position relative to mouse cursor
    let x = mouseX + offsetX;
    let y = mouseY + offsetY;

    // Adjust horizontal position if tooltip would go off screen
    if (x + tooltipWidth > viewportWidth - margin) {
      // Position to the left of cursor
      x = mouseX - tooltipWidth - offsetX;

      // If still off screen on the left, clamp to margin
      if (x < margin) {
        x = margin;
      }
    }

    // Adjust vertical position if tooltip would go off screen
    if (y + tooltipHeight > viewportHeight - margin) {
      // Position above cursor
      y = mouseY - tooltipHeight - Math.abs(offsetY);

      // If still off screen at the top, clamp to margin
      if (y < margin) {
        y = margin;
      }
    }

    // Ensure minimum Y position
    if (y < margin) {
      y = margin;
    }

    // Final safety check - ensure tooltip is always within viewport
    x = Math.max(margin, Math.min(x, viewportWidth - tooltipWidth - margin));
    y = Math.max(margin, Math.min(y, viewportHeight - tooltipHeight - margin));

    setTooltipPosition({ x, y });
  };

  // Handle context menu
  const handleContextMenu = (e, creatureId) => {
    e.preventDefault();
    e.stopPropagation(); // Stop propagation to prevent other handlers

    // Calculate position to ensure context menu stays within viewport
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;

    // Use pageX and pageY for absolute positioning
    const x = e.pageX;
    const y = e.pageY;

    // Default menu dimensions
    const menuWidth = 200;
    const menuHeight = 150;

    // Calculate position to ensure menu stays within viewport
    let posX = x;
    let posY = y;

    // Adjust if menu would go off right edge
    if (posX + menuWidth > viewportWidth) {
      posX = Math.max(0, x - menuWidth);
    }

    // Adjust if menu would go off bottom edge
    if (posY + menuHeight > viewportHeight) {
      posY = Math.max(0, y - menuHeight);
    }

    setContextMenu({
      x: posX,
      y: posY,
      creatureId
    });
  };

  const renderCreatureCard = (creature, index) => {
    const handleCardMouseDown = (e) => {
      dragFromHandleRef.current = !!e.target.closest('.drag-handle-overlay');
    };

    const handleDragStart = (e) => {
      if (!dragFromHandleRef.current) {
        e.preventDefault();
        return;
      }
      suppressCardClickUntilRef.current = Date.now() + 250;
      e.dataTransfer.setData('creature/id', creature.id);
      e.dataTransfer.setData('text/plain', JSON.stringify({
        type: 'creature',
        id: creature.id
      }));
      e.dataTransfer.effectAllowed = 'copy';

      const dragImage = document.createElement('div');
      dragImage.className = 'creature-drag-image';
      dragImage.style.backgroundImage = creature.customTokenImage
        ? `url(${creature.customTokenImage})`
        : `url(${getCreatureTokenIconUrl(creature.tokenIcon, creature.type)})`;
      dragImage.style.width = '40px';
      dragImage.style.height = '40px';
      dragImage.style.borderRadius = '50%';
      dragImage.style.border = `2px solid ${creature.tokenBorder}`;
      dragImage.style.backgroundSize = 'cover';
      dragImage.style.position = 'absolute';
      dragImage.style.top = '-1000px';
      document.body.appendChild(dragImage);
      e.dataTransfer.setDragImage(dragImage, 20, 20);
      setTimeout(() => {
        if (document.body.contains(dragImage)) {
          document.body.removeChild(dragImage);
        }
      }, 100);
    };

    const handleDragEnd = () => {
      dragFromHandleRef.current = false;
      suppressCardClickUntilRef.current = Date.now() + 250;
    };

    return (
      <div
        key={`${creature.id}-${index}`}
        className={`creature-card-wrapper ${library.selectedCreature === creature.id ? 'selected' : ''}`}
        onMouseDownCapture={handleCardMouseDown}
        onClick={(e) => {
          if (Date.now() < suppressCardClickUntilRef.current) return;
          if (e.target.closest('.drag-handle-overlay, .creature-card-place-btn')) return;
          handleSelectCreature(creature.id);
          handleCreatureClick(creature, e);
        }}
        onContextMenu={(e) => handleContextMenu(e, creature.id)}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => {
          if (hoveredCreature?.id === creature.id) {
            setHoveredCreature(null);
          }
        }}
        draggable="true"
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
      >
        <CompactCreatureCard creature={creature} />
        <div
          className="drag-handle-overlay"
          title="Drag creature to grid"
          onClick={(e) => e.stopPropagation()}
        >
          <i className="fas fa-grip-lines"></i>
          <span>Drag to Grid</span>
        </div>
        <button
          type="button"
          className="create-creature-btn creature-card-place-btn"
          title={`Place ${creature.name} on Map`}
          aria-label={`Place ${creature.name} on Map`}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            handlePlaceCreature(creature.id);
          }}
          style={{
            position: 'absolute',
            top: '40px',
            right: '8px',
            height: '22px',
            zIndex: 20
          }}
        >
          <i className="fas fa-map-marker-alt"></i>
          <span>Place on Map</span>
        </button>
      </div>
    );
  };

  return (
    <div
      ref={libraryRef}
      className="creature-library"
    >
      <div className="creature-library-header">
        <div className="creature-library-toolbar">
          <h1 className="library-title">My Creatures</h1>
          
          <div className="creature-library-search">
            <i className="fas fa-search search-icon"></i>
            <input
              type="text"
              placeholder="Search..."
              value={localSearchQuery}
              onChange={(e) => setLocalSearchQuery(e.target.value)}
            />
            {localSearchQuery && (
              <button
                className="clear-search-button"
                onClick={() => {
                  setLocalSearchQuery('');
                  dispatch(libraryActionCreators.filterCreatures({ query: '' }));
                }}
                title="Clear Search"
              >
                <i className="fas fa-times"></i>
              </button>
            )}
          </div>

          <div className="toolbar-spacer"></div>

          <CreatureFilters
            filteredCount={filteredCreatures.length}
            totalCount={library.creatures.length}
          />
          
          <div className="toolbar-divider"></div>

          <div className="view-mode-controls">
            <button
              className={`view-mode-button ${viewMode === 'grid' ? 'active' : ''}`}
              onClick={() => setViewMode('grid')}
              title="Grid View"
            >
              <i className="fas fa-th-large"></i>
            </button>
            <button
              className={`view-mode-button ${viewMode === 'list' ? 'active' : ''}`}
              onClick={() => setViewMode('list')}
              title="List View"
            >
              <i className="fas fa-list"></i>
            </button>
          </div>

          <button
            type="button"
            className="create-creature-btn place-on-map-btn"
            disabled={!library.selectedCreature}
            onClick={() => library.selectedCreature && handlePlaceCreature(library.selectedCreature)}
            title={library.selectedCreature ? 'Place selected creature on active map' : 'Select a creature to place on map'}
            style={!library.selectedCreature ? { opacity: 0.5, cursor: 'not-allowed' } : undefined}
          >
            <i className="fas fa-map-marker-alt"></i>
            <span>Place on Map</span>
          </button>

          {onCreateNew && (
            <button
              className="create-creature-btn"
              onClick={onCreateNew}
              title="Create a new creature"
            >
              <i className="fas fa-plus"></i>
              <span>Create</span>
            </button>
          )}
        </div>
      </div>

      {/* Content area */}
      <div className="creature-library-content">
        {/* Main content area with creature cards */}
        <main className={`creature-library-creatures ${viewMode}-view`}>
          {filteredCreatures.length === 0 ? (
            <div className="creature-library-no-results">
              <p>No creatures match your current filters.</p>
              <button
                className="secondary-button"
                onClick={() => dispatch(libraryActionCreators.clearFilters())}
              >
                Clear Filters
              </button>
            </div>
          ) : (
            <div className="creature-cards-container">
              {filteredCreatures.map((creature, index) => renderCreatureCard(creature, index))}
            </div>
          )}
        </main>
      </div>

      {/* Context menu */}
      {contextMenu && ReactDOM.createPortal(
        <div style={{ position: 'fixed', zIndex: 99999999 }}>
          <CreatureContextMenu
            x={contextMenu.x}
            y={contextMenu.y}
            creatureId={contextMenu.creatureId}
            onClose={() => setContextMenu(null)}
            categories={library.categories}
            onInspect={(creatureId) => {
              const creatureToInspect = library.creatures.find(c => c.id === creatureId);
              if (creatureToInspect) {
                setInspectingCreature(creatureToInspect);
              }
            }}
            onPlaceOnMap={handlePlaceCreature}
            onEdit={(creatureId) => {
              // Find the creature object by ID
              const creatureToEdit = library.creatures.find(c => c.id === creatureId);

              if (creatureToEdit) {
                console.log("Context menu edit button clicked for creature:", creatureId);

                // Call handleSelectCreature with the creature ID and true for edit mode
                handleSelectCreature(creatureId, true);
              } else {
                console.error("Could not find creature with ID:", creatureId);
              }
            }}
            onDuplicate={handleDuplicateCreature}
            onDelete={(creatureId) => handleDeleteCreature(creatureId, library.creatures.find(c => c.id === creatureId)?.name)}
            onAddToCategory={handleAddToCategory}
            creature={library.creatures.find(c => c.id === contextMenu.creatureId)}
            onShareToCommunity={(creature) => setShareDialog(creature)}
            user={user}
          />
        </div>,
        document.body
      )}

      {/* Share to Community Dialog */}
      <ShareCreatureToCommunityDialog
        isOpen={!!shareDialog}
        creature={shareDialog}
        onClose={() => setShareDialog(null)}
        onShare={async (creature) => {
          if (!user?.uid || user?.isGuest) {
            alert('Please log in with a full account to share creatures with the community.');
            return;
          }
          try {
            const { uploadCreature } = await import('../../../../services/firebase/communityCreatureService');
            await uploadCreature(creature, user.uid);
            alert(`Successfully shared "${creature.name}" with the community!`);
            setShareDialog(null);
            // Signal community tab to refresh so the new creature appears immediately
            window.dispatchEvent(new CustomEvent('creatureShared', { detail: { creatureName: creature.name } }));
          } catch (error) {
            console.error('Failed to share creature:', error);
            throw error;
          }
        }}
      />

      {/* Enhanced Creature Inspect View */}
      <EnhancedCreatureInspectView
        creature={inspectingCreature}
        isOpen={!!inspectingCreature}
        onClose={() => setInspectingCreature(null)}
      />

      {/* Tooltip rendered at document level using createPortal */}
      {hoveredCreature && ReactDOM.createPortal(
        <div
          className="creature-card-hover-preview-portal"
          style={{
            position: 'fixed',
            left: `${tooltipPosition.x}px`,
            top: `${tooltipPosition.y}px`,
            zIndex: 2147483647,
            // Ensure tooltip is visible during measurement
            visibility: tooltipPosition.x === 0 && tooltipPosition.y === 0 ? 'hidden' : 'visible',
            transform: `scale(${windowScale})`,
            transformOrigin: 'top left'
          }}
        >
          <div
            ref={tooltipRef}
            className="creature-card-hover-preview-interactive"
            onWheel={(e) => {
              // Stop propagation to prevent background scrolling when scrolling tooltip
              e.stopPropagation();
            }}
            onMouseEnter={() => {
              // Keep tooltip visible when hovering over it
              setHoveredCreature(hoveredCreature);
            }}
            onMouseLeave={() => {
              // Hide tooltip when leaving it
              setHoveredCreature(null);
            }}
          >
            <SimpleCreatureTooltip creature={hoveredCreature} />
          </div>
        </div>,
        document.body
      )}

      {/* Delete Confirmation Dialog */}
      {showDeleteConfirmation && creatureToDelete && (
        <ConfirmationDialog
          message={`Are you sure you want to delete "${creatureToDelete.name}"? This action cannot be undone.`}
          onConfirm={confirmDeleteCreature}
          onCancel={cancelDeleteCreature}
        />
      )}
    </div>
  );
};

export default CreatureLibrary;
