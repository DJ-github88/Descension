import React, { useState, useEffect, useMemo } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faHandSparkles, faComment, faFlask, faTimes, faEdit, faBookOpen } from '@fortawesome/free-solid-svg-icons';
import useItemStore from '../../../../store/itemStore';
import useInventoryStore from '../../../../store/inventoryStore';
import useCharacterStore from '../../../../store/characterStore';
import { getIconUrl } from '../../../../utils/assetManager';
import ItemSelectionModal from '../../../quest-log/ItemSelectionModal';
import { parseMaterialComponentIds, UNRESOLVED_MATERIAL_LABEL } from './spellFormatterUtils';
import {
  MAX_MATERIALS_PER_SPELL,
  MAX_QUANTITY_PER_CAST,
  buildMaterialComponentRef,
  getItemDefinitionId,
  normalizeMaterialComponentRefs,
  normalizeMaterialQuantity,
  resolveSpellMaterialLinks,
  syncMaterialComponentRefs
} from '../../utils/spellMaterialLinks';

const EMPTY_ITEMS = [];

const SpellComponentsSelector = ({
  components = [],
  materialComponents,
  materialComponentRefs,
  materialText,
  onChange,
  verbalText,
  somaticText
}) => {
  const [showItemLibrary, setShowItemLibrary] = useState(false);

  // State for custom component text (kept strictly separate from materialComponents item IDs)
  const [customVerbalText, setCustomVerbalText] = useState(verbalText || '');
  const [customSomaticText, setCustomSomaticText] = useState(somaticText || '');
  const [customMaterialText, setCustomMaterialText] = useState(
    typeof materialText === 'string' ? materialText : ''
  );
  const [showVerbalInput, setShowVerbalInput] = useState(false);
  const [showSomaticInput, setShowSomaticInput] = useState(false);
  const [showMaterialInput, setShowMaterialInput] = useState(false);

  const activeComponents = Array.isArray(components) ? components : [];

  // Read items, owned inventory, and equipped items (tolerant of selector-ignoring test mocks)
  const storeItems = useItemStore(state => state?.items);
  const items = useMemo(
    () => (Array.isArray(storeItems) ? storeItems : (Array.isArray(storeItems?.items) ? storeItems.items : EMPTY_ITEMS)),
    [storeItems]
  );
  const rawInventoryItems = useInventoryStore(state => state?.items);
  const inventoryItems = useMemo(
    () => (Array.isArray(rawInventoryItems) ? rawInventoryItems : EMPTY_ITEMS),
    [rawInventoryItems]
  );
  const equipment = useCharacterStore(state => state?.equipment || state?.currentCharacter?.equipment || null);

  // Parse ordered material item IDs independently of the local item catalogue so
  // unresolved IDs from shared/imported spells are never dropped.
  const parsedPropMaterials = useMemo(
    () => parseMaterialComponentIds(materialComponents),
    [materialComponents]
  );
  const [materialIds, setMaterialIds] = useState(() => parsedPropMaterials.ids);
  const [materialRefs, setMaterialRefs] = useState(() => normalizeMaterialComponentRefs(materialComponentRefs) || []);

  useEffect(() => {
    setMaterialIds(parsedPropMaterials.ids);
  }, [parsedPropMaterials.ids]);

  useEffect(() => {
    setMaterialRefs(normalizeMaterialComponentRefs(materialComponentRefs) || []);
  }, [materialComponentRefs]);

  const syncedMaterialRefs = useMemo(
    () => syncMaterialComponentRefs(materialIds, materialRefs, items),
    [materialIds, materialRefs, items]
  );

  const materialEntries = useMemo(() => (
    resolveSpellMaterialLinks({
      materialComponents: materialIds,
      materialComponentRefs: materialRefs,
      resolvedRefs: syncedMaterialRefs,
      materialText: customMaterialText,
      catalogItems: items,
      inventoryItems,
      equipment
    }).entries
  ), [materialIds, materialRefs, syncedMaterialRefs, customMaterialText, items, inventoryItems, equipment]);

  // Initialize custom text from props (keep materialText strictly separate from materialComponents IDs)
  useEffect(() => {
    setCustomVerbalText(verbalText || '');
    setCustomSomaticText(somaticText || '');
    setCustomMaterialText(typeof materialText === 'string' ? materialText : '');
  }, [verbalText, somaticText, materialText]);

  const resolvedMaterialTextForEmit = (text = customMaterialText) => (
    text === '' && materialText === undefined ? undefined : text
  );

  const currentMaterialComponents = parsedPropMaterials.legacyText && materialIds.length === 0
    ? materialComponents
    : (materialIds.length === 0 && materialComponents === undefined ? undefined : materialIds.join(','));

  const emitChange = ({
    nextComponents = activeComponents,
    nextIds = materialIds,
    nextRefs = syncedMaterialRefs,
    nextMaterialText = resolvedMaterialTextForEmit(),
    nextVerbalText = customVerbalText,
    nextSomaticText = customSomaticText
  } = {}) => {
    onChange({
      components: nextComponents,
      materialComponents: nextIds.length > 0 ? nextIds.join(',') : '',
      materialComponentRefs: nextIds.length > 0 ? (nextRefs || []) : undefined,
      materialText: nextMaterialText,
      verbalText: nextVerbalText,
      somaticText: nextSomaticText
    });
  };

  const commitRefs = (nextIds, nextRefs, extra = {}) => {
    setMaterialIds(nextIds);
    setMaterialRefs(nextRefs || []);
    emitChange({ nextIds, nextRefs, ...extra });
  };

  // Handle component toggle
  const handleComponentToggle = (component) => {
    const wasActive = activeComponents.includes(component);
    const newComponents = wasActive
      ? activeComponents.filter(c => c !== component)
      : [...activeComponents, component];

    if (wasActive && component === 'verbal') {
      setCustomVerbalText('');
      setShowVerbalInput(false);
      emitChange({
        nextComponents: newComponents,
        nextVerbalText: ''
      });
      return;
    }
    if (wasActive && component === 'somatic') {
      setCustomSomaticText('');
      setShowSomaticInput(false);
      emitChange({
        nextComponents: newComponents,
        nextSomaticText: ''
      });
      return;
    }
    if (wasActive && component === 'material') {
      setCustomMaterialText('');
      setShowMaterialInput(false);
      setMaterialIds([]);
      setMaterialRefs([]);
      emitChange({
        nextComponents: newComponents,
        nextIds: [],
        nextRefs: [],
        nextMaterialText: ''
      });
      return;
    }

    emitChange({ nextComponents: newComponents });
  };

  // Handle item selection from library while preserving all existing (including unresolved) IDs
  // and migrating legacy prose materialComponents into materialText instead of dropping it
  const handleItemSelect = (item) => {
    const itemId = getItemDefinitionId(item);
    if (!itemId) return;
    const isSelected = materialIds.includes(itemId);

    if (!isSelected && materialIds.length >= MAX_MATERIALS_PER_SPELL) {
      return;
    }

    const nextIds = isSelected
      ? materialIds.filter(id => id !== itemId)
      : [...materialIds, itemId];

    const pickedRef = buildMaterialComponentRef({ ...item, id: itemId });
    const candidateRefs = isSelected
      ? materialRefs.filter(r => r.definitionId !== itemId)
      : [...materialRefs.filter(r => r.definitionId !== itemId), ...(pickedRef ? [pickedRef] : [])];
    const nextRefs = syncMaterialComponentRefs(nextIds, candidateRefs, items);

    let nextMaterialText = resolvedMaterialTextForEmit();
    if (parsedPropMaterials.legacyText && (!customMaterialText || !customMaterialText.trim())) {
      nextMaterialText = parsedPropMaterials.legacyText;
      setCustomMaterialText(parsedPropMaterials.legacyText);
    }

    commitRefs(nextIds, nextRefs, { nextMaterialText });
  };

  // Handle clearing legacy prose stored in materialComponents
  const handleClearLegacyMaterial = () => {
    emitChange({
      nextIds: [],
      nextRefs: [],
      nextMaterialText: resolvedMaterialTextForEmit()
    });
  };

  // Handle removing an item (resolved or unresolved) without disturbing other entries
  const handleRemoveItem = (itemOrId) => {
    const targetId = typeof itemOrId === 'string'
      ? itemOrId
      : getItemDefinitionId(itemOrId);
    if (!targetId) return;

    const nextIds = materialIds.filter(id => id !== targetId);
    const nextRefs = syncMaterialComponentRefs(
      nextIds,
      materialRefs.filter(r => r.definitionId !== targetId),
      items
    );

    commitRefs(nextIds, nextRefs);
  };

  const handleMaterialModeChange = (entry, mode) => {
    const consumeOnCast = mode === 'consumed';
    const baseRefs = syncedMaterialRefs || [];
    const nextRefs = baseRefs.map((ref) => (
      ref.definitionId === entry.id
        ? { ...ref, consumeOnCast, quantityPerCast: normalizeMaterialQuantity(ref.quantityPerCast), modeDefaulted: false }
        : ref
    ));
    const hasEntryRef = nextRefs.some((ref) => ref.definitionId === entry.id);
    if (!hasEntryRef) {
      const created = buildMaterialComponentRef(
        { id: entry.id, name: entry.displayName },
        { definitionId: entry.id, name: entry.displayName, consumeOnCast, quantityPerCast: entry.quantityPerCast }
      );
      if (created) nextRefs.push(created);
    }
    commitRefs(materialIds, nextRefs);
  };

  const handleMaterialQuantityChange = (entry, rawValue) => {
    const quantityPerCast = normalizeMaterialQuantity(rawValue);
    const baseRefs = syncedMaterialRefs || [];
    const nextRefs = baseRefs.map((ref) => (
      ref.definitionId === entry.id
        ? { ...ref, consumeOnCast: Boolean(ref.consumeOnCast), quantityPerCast, modeDefaulted: false }
        : ref
    ));
    const hasEntryRef = nextRefs.some((ref) => ref.definitionId === entry.id);
    if (!hasEntryRef) {
      const created = buildMaterialComponentRef(
        { id: entry.id, name: entry.displayName },
        { definitionId: entry.id, name: entry.displayName, consumeOnCast: entry.consumeOnCast, quantityPerCast }
      );
      if (created) nextRefs.push(created);
    }
    commitRefs(materialIds, nextRefs);
  };

  // Handle verbal text change
  const handleVerbalTextChange = (e) => {
    const text = e.target.value;
    setCustomVerbalText(text);
    emitChange({ nextVerbalText: text });
  };

  // Handle somatic text change
  const handleSomaticTextChange = (e) => {
    const text = e.target.value;
    setCustomSomaticText(text);
    emitChange({ nextSomaticText: text });
  };

  // Handle material text change
  const handleMaterialTextChange = (e) => {
    const text = e.target.value;
    setCustomMaterialText(text);
    emitChange({ nextMaterialText: text });
  };

  const resolveItemIconSrc = (item) => {
    const rawIcon = item?.iconId || item?.icon || 'inv_misc_questionmark';
    if (typeof getIconUrl === 'function') {
      return getIconUrl(rawIcon, 'items');
    }
    return `https://wow.zamimg.com/images/wow/icons/large/${rawIcon}.jpg`;
  };

  return (
    <div className="spell-components-selector">
      <div className="components-options">
        <div
          className={`component-option ${activeComponents.includes('verbal') ? 'selected' : ''}`}
          onClick={() => handleComponentToggle('verbal')}
        >
          <div className="component-icon">
            <FontAwesomeIcon icon={faComment} />
          </div>
          <div className="component-details">
            <div className="component-name">Verbal (V)</div>
            <div className="component-description">Requires speaking magical words</div>
          </div>
          {activeComponents.includes('verbal') && (
            <button
              type="button"
              className="edit-component-btn"
              onClick={(e) => {
                e.stopPropagation();
                setShowVerbalInput(!showVerbalInput);
              }}
              title="Edit verbal component"
            >
              <FontAwesomeIcon icon={faEdit} />
            </button>
          )}
        </div>

        {activeComponents.includes('verbal') && showVerbalInput && (
          <div className="component-text-input-container">
            <textarea
              className="component-text-input"
              value={customVerbalText}
              onChange={handleVerbalTextChange}
              placeholder="Describe the verbal component (e.g., 'Ignis Ardere' or 'The caster whispers the secret name of fire')"
              rows={3}
            />
          </div>
        )}

        <div
          className={`component-option ${activeComponents.includes('somatic') ? 'selected' : ''}`}
          onClick={() => handleComponentToggle('somatic')}
        >
          <div className="component-icon">
            <FontAwesomeIcon icon={faHandSparkles} />
          </div>
          <div className="component-details">
            <div className="component-name">Somatic (S)</div>
            <div className="component-description">Requires specific hand gestures</div>
          </div>
          {activeComponents.includes('somatic') && (
            <button
              type="button"
              className="edit-component-btn"
              onClick={(e) => {
                e.stopPropagation();
                setShowSomaticInput(!showSomaticInput);
              }}
              // Removed title to prevent browser tooltip conflict
            >
              <FontAwesomeIcon icon={faEdit} />
            </button>
          )}
        </div>

        {activeComponents.includes('somatic') && showSomaticInput && (
          <div className="component-text-input-container">
            <textarea
              className="component-text-input"
              value={customSomaticText}
              onChange={handleSomaticTextChange}
              placeholder="Describe the somatic component (e.g., 'The caster traces a circle in the air' or 'Fingers form the shape of flames')"
              rows={3}
            />
          </div>
        )}

        <div
          className={`component-option ${activeComponents.includes('material') ? 'selected' : ''}`}
          onClick={() => handleComponentToggle('material')}
        >
          <div className="component-icon">
            <FontAwesomeIcon icon={faFlask} />
          </div>
          <div className="component-details">
            <div className="component-name">Material (M)</div>
            <div className="component-description">Requires specific materials</div>
          </div>
          {activeComponents.includes('material') && (
            <button
              type="button"
              className="edit-component-btn"
              onClick={(e) => {
                e.stopPropagation();
                setShowMaterialInput(!showMaterialInput);
              }}
              title="Edit material component description"
            >
              <FontAwesomeIcon icon={faEdit} />
            </button>
          )}
        </div>

        {activeComponents.includes('material') && showMaterialInput && (
          <div className="component-text-input-container">
            <label className="component-text-label">Material Notes (Free Text)</label>
            <textarea
              className="component-text-input"
              value={customMaterialText}
              onChange={handleMaterialTextChange}
              placeholder="Describe the material requirement (e.g., 'A ruby worth 100gp' or 'A pinch of powdered diamond')"
              rows={3}
            />
          </div>
        )}
      </div>

      {activeComponents.includes('material') && (
        <div className="material-components-section">
          <div className="material-components-header">
            <h5>Material Components</h5>
            <button
              type="button"
              className="add-material-button"
              onClick={() => setShowItemLibrary(true)}
            >
              <FontAwesomeIcon icon={faBookOpen} />
              Open Item Library
            </button>
          </div>

          {materialIds.length >= MAX_MATERIALS_PER_SPELL && (
            <div className="material-limit-message" role="note">
              At most {MAX_MATERIALS_PER_SPELL} linked materials are supported per spell.
            </div>
          )}

          {materialEntries.length > 0 || parsedPropMaterials.legacyText ? (
            <div className="selected-materials">
              {parsedPropMaterials.legacyText && materialEntries.length === 0 && (
                <div
                  className="selected-material-item legacy-material-item"
                  data-material-legacy="true"
                >
                  <div className="material-item-icon" aria-hidden="true">
                    <FontAwesomeIcon icon={faFlask} />
                  </div>
                  <div className="material-item-details">
                    <div className="material-item-name">{parsedPropMaterials.legacyText}</div>
                    <div className="material-item-type">Preserved material description</div>
                  </div>
                  <button
                    type="button"
                    className="remove-material-button"
                    aria-label={`Remove material ${parsedPropMaterials.legacyText}`}
                    title="Remove preserved material description"
                    onClick={handleClearLegacyMaterial}
                  >
                    <FontAwesomeIcon icon={faTimes} />
                  </button>
                </div>
              )}
              {materialEntries.map(entry => (
                <div
                  key={entry.id}
                  className={`selected-material-item${entry.resolved ? '' : ' unresolved-material-item selected-material-item--unresolved'}`}
                  data-material-id={entry.id}
                  data-material-resolved={entry.resolved ? 'true' : 'false'}
                  data-material-owned={entry.owned ? 'true' : 'false'}
                  data-material-owned-qty={String(entry.ownedQuantity || 0)}
                  data-material-decoy={entry.hasSameNameDecoy ? 'true' : 'false'}
                  data-material-mode={entry.mode}
                  data-material-consume-on-cast={entry.consumeOnCast ? 'true' : 'false'}
                  data-material-quantity={String(entry.quantityPerCast)}
                  {...(!entry.resolved ? { 'data-unresolved-id': entry.id } : {})}
                >
                  {entry.resolved ? (
                    <>
                      <div className="material-item-icon">
                        {entry.item?.iconId ? (
                          <img
                            src={resolveItemIconSrc(entry.item)}
                            alt={entry.displayName}
                            onError={(e) => {
                              e.target.onerror = null;
                              e.target.src = typeof getIconUrl === 'function'
                                ? getIconUrl('inv_misc_questionmark', 'items')
                                : 'https://wow.zamimg.com/images/wow/icons/large/inv_misc_questionmark.jpg';
                            }}
                          />
                        ) : (
                          <FontAwesomeIcon icon={faFlask} />
                        )}
                      </div>
                      <div className="material-item-details">
                        <div className="material-item-name">{entry.displayName}</div>
                        <div className="material-item-type">{entry.item?.type || 'Item'}</div>
                        <div
                          className={`material-item-ownership ${entry.owned ? 'is-owned' : 'is-missing'}`}
                          data-material-ownership={entry.owned ? 'owned' : 'missing'}
                        >
                          {entry.consumeOnCastExplicit ? entry.ownershipLabel : entry.gmManagedLabel}
                        </div>
                        <div className="material-requirement-summary" data-material-requirement="true">
                          {entry.requirementLabel}
                        </div>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="material-item-icon material-item-icon--unresolved" aria-hidden="true">
                        <FontAwesomeIcon icon={faFlask} />
                      </div>
                      <div className="material-item-details">
                        <div className="material-item-name material-item-unresolved-label">{UNRESOLVED_MATERIAL_LABEL}</div>
                        <div
                          className="material-item-type"
                          title="Preserved reference (not in local item library)"
                        >
                          Preserved reference (not in local item library)
                        </div>
                        <div
                          className={`material-item-ownership ${entry.owned ? 'is-owned' : 'is-missing'}`}
                          data-material-ownership={entry.owned ? 'owned' : 'missing'}
                        >
                          {entry.consumeOnCastExplicit ? entry.ownershipLabel : entry.gmManagedLabel}
                        </div>
                        <div className="material-requirement-summary" data-material-requirement="true">
                          {entry.requirementLabel}
                        </div>
                      </div>
                    </>
                  )}

                  <div className="material-item-controls" data-material-controls="true">
                    <label className="material-mode-control">
                      <span className="material-control-label">Mode</span>
                      <select
                        className="material-mode-select"
                        aria-label={`Material mode for ${entry.displayName}`}
                        value={entry.consumeOnCast ? 'consumed' : 'focus'}
                        onChange={(e) => handleMaterialModeChange(entry, e.target.value)}
                      >
                        <option value="focus">Reusable focus</option>
                        <option value="consumed">Consumed ingredient</option>
                      </select>
                    </label>
                    <label className="material-quantity-control">
                      <span className="material-control-label">Qty</span>
                      <input
                        className="material-quantity-input"
                        type="number"
                        min="1"
                        max={MAX_QUANTITY_PER_CAST}
                        step="1"
                        aria-label={`Material quantity for ${entry.displayName}`}
                        value={entry.quantityPerCast}
                        onChange={(e) => handleMaterialQuantityChange(entry, e.target.value)}
                      />
                    </label>
                  </div>

                  <button
                    type="button"
                    className="remove-material-button"
                    aria-label={entry.resolved ? `Remove ${entry.displayName}` : `Remove unresolved material ${entry.id}`}
                    title={entry.resolved ? `Remove ${entry.displayName}` : 'Remove preserved material reference'}
                    onClick={() => handleRemoveItem(entry.id)}
                  >
                    <FontAwesomeIcon icon={faTimes} />
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="no-materials-message">
              No material components selected. Click "Open Item Library" to select materials.
            </div>
          )}

          {/* Item Library Modal */}
          <ItemSelectionModal
            isOpen={showItemLibrary}
            onClose={() => setShowItemLibrary(false)}
            onSelectItem={handleItemSelect}
          />
        </div>
      )}


    </div>
  );
};



export default SpellComponentsSelector;
