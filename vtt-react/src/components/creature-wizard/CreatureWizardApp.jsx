import React, { useEffect, useState } from 'react';
import { v4 as generateUniqueId } from 'uuid';
import {
  useCreatureWizard,
  useCreatureWizardDispatch,
  wizardActionCreators,
  retainedCreatureDraft,
  clampCreatureResourceStats
} from './context/CreatureWizardContext';
import { useCreatureLibrary, useCreatureLibraryDispatch, libraryActionCreators } from './context/CreatureLibraryContext';
import useCreatureStore from '../../store/creatureStore';
import Step1BasicInfo from './components/steps/Step1BasicInfo';
import Step2Statistics from './components/steps/Step2Statistics';
import Step3Abilities from './components/steps/Step3Abilities';
import Step4LootTable from './components/steps/Step4LootTable';
import Step5ShopConfiguration from './components/steps/Step5ShopConfiguration';
import ExternalCreaturePreview from './components/common/ExternalCreaturePreview';
import './styles/CreatureWizard.css';
import { clone } from '../../services/itemAuthoredAbility';

import { normalizeDangerLevel, CREATURE_PRESETS } from '../books/BookTtrpgBlocks';

const parseNonNegativeStat = (val, fallback) => {
  if (val === undefined || val === null || val === '') return fallback;
  const num = Number(val);
  return Number.isFinite(num) ? Math.max(0, num) : fallback;
};

export const normalizeCreatureForWizard = (raw = {}) => {
  if (!raw) return null;

  const stats = raw.stats || {};
  const rawMaxHp = typeof raw.hp === 'object' && raw.hp !== null ? (raw.hp.max ?? raw.hp.current) : (stats.maxHp ?? raw.hp);
  const rawCurrentHp = typeof raw.hp === 'object' && raw.hp !== null ? raw.hp.current : (stats.currentHp ?? raw.currentHp);
  const hp = parseNonNegativeStat(rawMaxHp, 100);
  const currentHp = Math.min(parseNonNegativeStat(rawCurrentHp, hp), hp);

  const rawMaxMana = typeof raw.mana === 'object' && raw.mana !== null ? (raw.mana.max ?? raw.mana.current) : (stats.maxMana ?? raw.mana);
  const rawCurrentMana = typeof raw.mana === 'object' && raw.mana !== null ? raw.mana.current : (stats.currentMana ?? raw.currentMana);
  const mana = parseNonNegativeStat(rawMaxMana, 50);
  const currentMana = Math.min(parseNonNegativeStat(rawCurrentMana, mana), mana);

  const rawMaxAp = typeof raw.ap === 'number' ? raw.ap : (stats.maxActionPoints ?? raw.maxActionPoints);
  const rawCurrentAp = stats.currentActionPoints ?? raw.currentActionPoints;
  const ap = parseNonNegativeStat(rawMaxAp, 3);
  const currentAp = Math.min(parseNonNegativeStat(rawCurrentAp, ap), ap);

  const rawSpeed = raw.speed || stats.speed || 30;
  const speedNum = typeof rawSpeed === 'string' ? (parseInt(rawSpeed, 10) || 30) : (Number(rawSpeed) || 30);

  // Extract type & size from creatureType or type/size
  let rawTypeStr = String(raw.type || raw.creatureType || 'humanoid').toLowerCase();
  let size = (raw.size || 'medium').toLowerCase();
  const sizeMatches = rawTypeStr.match(/\b(tiny|small|medium|large|huge|gargantuan)\b/i);
  if (sizeMatches) {
    size = sizeMatches[1].toLowerCase();
    rawTypeStr = rawTypeStr.replace(/\b(tiny|small|medium|large|huge|gargantuan)\b/i, '').trim();
  }
  // Remove trailing commas/alignments e.g. "humanoid, neutral evil" -> "humanoid"
  const cleanType = rawTypeStr.split(/[,/]/)[0].trim() || 'humanoid';

  // Build abilities list from existing abilities, traits, and actions
  let abilities = [];
  if (Array.isArray(raw.abilities)) {
    abilities = clone(raw.abilities);
  } else if (Object.prototype.hasOwnProperty.call(raw, 'abilities')) {
    abilities = clone(raw.abilities);
  } else {
    if (Array.isArray(raw.traits)) {
      raw.traits.forEach((t) => {
        abilities.push({
          id: generateUniqueId(),
          name: t.name || 'Passive Trait',
          type: 'special',
          description: t.desc || t.description || '',
          actionPointCost: 0,
          manaCost: 0,
          damage: { diceCount: 0, diceType: 0, bonus: 0, damageType: 'none' },
          range: 0,
          cooldown: 0,
          effects: []
        });
      });
    }
    if (Array.isArray(raw.actions)) {
      raw.actions.forEach((a) => {
        const nameStr = a.name || 'Action';
        const apMatch = nameStr.match(/\((\d+)\s*AP/i);
        const apCost = apMatch ? parseInt(apMatch[1], 10) : 1;
        const cleanName = nameStr.replace(/\s*\([^)]*\)/i, '').trim() || nameStr;
        abilities.push({
          id: generateUniqueId(),
          name: cleanName,
          type: 'melee',
          description: a.desc || a.description || '',
          actionPointCost: apCost,
          manaCost: 0,
          damage: { diceCount: 1, diceType: 8, bonus: 2, damageType: 'smashing' },
          range: 5,
          cooldown: 0,
          effects: []
        });
      });
    }
  }

  const tokenIcon = raw.tokenIcon || raw.icon || raw.illustration || raw.image || 'inv_misc_questionmark';
  const customImg = raw.customTokenImage || (raw.illustration || (raw.image && raw.image.startsWith('http') ? raw.image : null));

  const normalized = {
    ...clone(raw),
    id: raw.id || generateUniqueId(),
    name: raw.name || raw.title || 'Unnamed Creature',
    description: raw.description || raw.desc || raw.lore || '',
    type: cleanType,
    size: size || 'medium',
    tags: Array.isArray(raw.tags) ? raw.tags : [],
    tokenIcon,
    tokenBorder: raw.tokenBorder || '#d4af37',
    customTokenImage: customImg || null,
    imageTransformations: raw.imageTransformations || null,
    role: raw.role || '',
    dangerLevel: normalizeDangerLevel(raw.dangerLevel || raw.danger || raw.challenge, raw.cr),
    region: raw.region || '',
    habitat: raw.habitat || '',
    origin: raw.origin || '',
    heritage: raw.heritage || '',
    nature: raw.nature || '',
    depth: raw.depth || '',
    loreClassification: raw.loreClassification || {},
    loreCanon: raw.loreCanon || {},
    loreNote: raw.loreNote || '',
    folkloreInspiration: raw.folkloreInspiration || null,
    illustration: raw.illustration || (raw.image && raw.image.startsWith('http') ? raw.image : null),
    illustrationCaption: raw.illustrationCaption || '',
    stats: clampCreatureResourceStats({
      ...clone(stats),
      strength: Number(stats.strength ?? raw.strength ?? 10) || 10,
      agility: Number(stats.agility ?? raw.agility ?? 10) || 10,
      constitution: Number(stats.constitution ?? raw.constitution ?? 10) || 10,
      intelligence: Number(stats.intelligence ?? raw.intelligence ?? 10) || 10,
      spirit: Number(stats.spirit ?? raw.spirit ?? 10) || 10,
      charisma: Number(stats.charisma ?? raw.charisma ?? 10) || 10,
      maxHp: hp,
      currentHp,
      maxMana: mana,
      currentMana,
      maxActionPoints: ap,
      currentActionPoints: currentAp,
      armor: Number(stats.armor ?? raw.armorClass ?? raw.armor ?? 15) || 15,
      initiative: Number(stats.initiative ?? 2) || 2,
      speed: Number(speedNum) || 30
    }),
    resistances: raw.resistances || {},
    vulnerabilities: raw.vulnerabilities || {},
    abilities,
    tactics: raw.tactics || {
      combatStyle: 'balanced',
      targetPriority: 'balanced',
      abilityUsage: 'strategic',
      retreatThreshold: 30,
      notes: ''
    },
    lootTable: raw.lootTable || {
      currency: {
        platinum: { min: 0, max: 0 },
        gold: { min: 0, max: 0 },
        silver: { min: 0, max: 0 },
        copper: { min: 0, max: 0 }
      },
      items: []
    },
    isShopkeeper: Boolean(raw.isShopkeeper),
    shopInventory: raw.shopInventory || {
      shopName: '',
      shopDescription: '',
      restockOnLongRest: false,
      buyRates: {
        default: 50,
        categories: {
          weapon: 50,
          armor: 50,
          consumable: 50,
          accessory: 50,
          container: 50,
          miscellaneous: 50
        }
      },
      items: []
    }
  };
  if (normalized.authoredAbility == null) {
    delete normalized.authoredAbility;
  }
  return normalized;
};

const CreatureWizardApp = ({
  editMode = false,
  creatureId = null,
  initialCreature = null,
  onSave,
  onCancel,
  activeView = 'wizard'
}) => {
  const wizardState = useCreatureWizard();
  const wizardDispatch = useCreatureWizardDispatch();
  const library = useCreatureLibrary();
  const libraryDispatch = useCreatureLibraryDispatch();
  const creatureStore = useCreatureStore();
  const { windowSize } = useCreatureStore();

  const [isSubmitting, setIsSubmitting] = useState(false);

  // Window-size-aware layout class.
  // IMPORTANT: the creature wizard lives inside a resizable window, so viewport media queries
  // don't react when the window is resized. We use the creature window's width instead.
  const creatureWindowWidth = windowSize?.width || (activeView === 'community' ? 1100 : 900);
  const wizardSizeClass =
    creatureWindowWidth <= 650 ? 'cw-size-xs' :
    creatureWindowWidth <= 800 ? 'cw-size-sm' :
    creatureWindowWidth <= 950 ? 'cw-size-md' :
    'cw-size-lg';

  // Load creature data when editing or when initialCreature is provided
  const loadedRef = React.useRef(null);

  useEffect(() => {
    const requestedKey = initialCreature ? `edit_${initialCreature.id}` : editMode ? `edit_${creatureId}` : '__new__';
    const loadKey = initialCreature ? `init_${initialCreature.id || initialCreature.name}` : requestedKey;
    const draft = retainedCreatureDraft(requestedKey);
    if (loadedRef.current !== loadKey && draft) {
      loadedRef.current = loadKey;
      wizardDispatch(wizardActionCreators.resumeDraft(draft));
      return;
    }
    if (initialCreature && (initialCreature.name || initialCreature.id)) {
      const initKey = `init_${initialCreature.id || initialCreature.name}`;
      if (loadedRef.current !== initKey) {
        loadedRef.current = initKey;
        console.log('Loading initialCreature for wizard:', initialCreature.name);
        const normalized = normalizeCreatureForWizard(initialCreature);
        wizardDispatch(wizardActionCreators.loadCreature(normalized));
        wizardDispatch(wizardActionCreators.setEditMode(true));
      }
      return;
    }

    if (editMode && creatureId) {
      const editKey = `edit_${creatureId}`;
      if (loadedRef.current !== editKey) {
        console.log('Loading creature for editing:', creatureId);

        // Find the creature in library, customCreatures, or presets
        let creatureToEdit = (library.creatures || []).find((c) => c.id === creatureId);
        if (!creatureToEdit) {
          const storeCreatures = creatureStore.creatures || creatureStore.customCreatures || [];
          creatureToEdit = storeCreatures.find((c) => c.id === creatureId);
        }
        if (!creatureToEdit) {
          creatureToEdit = CREATURE_PRESETS.find(
            (c) => c.id === creatureId || (c.name && c.name.toLowerCase() === String(creatureId).toLowerCase())
          );
        }

        if (creatureToEdit) {
          loadedRef.current = editKey;
          console.log('Found creature to edit:', creatureToEdit);
          const normalized = normalizeCreatureForWizard(creatureToEdit);
          wizardDispatch(wizardActionCreators.loadCreature(normalized));
          wizardDispatch(wizardActionCreators.setEditMode(true));
        }
      }
    } else if (!editMode && !initialCreature) {
      if (loadedRef.current !== '__new__') {
        loadedRef.current = '__new__';
        wizardDispatch(wizardActionCreators.resetWizard());
        wizardDispatch(wizardActionCreators.setEditMode(false));
      }
    }
  }, [editMode, creatureId, initialCreature, library.creatures]);

  // Handle next step button click
  const handleNextStep = () => {
    wizardDispatch(wizardActionCreators.nextStep());
  };

  // Handle previous step button click
  const handlePrevStep = () => {
    wizardDispatch(wizardActionCreators.prevStep());
  };

  // Handle save button click
  const handleSave = async () => {
    if (wizardState.abilityEdit) return;
    setIsSubmitting(true);

    try {
      // Prepare creature data. Invariant: `authoredAbility` is an own key of wizardState only when an association is
      // set, or as an explicit undefined after the GM confirmed its removal (creatureStore/userCreaturesService treat
      // that as "remove"). Never add the key with an undefined value anywhere else.
      const clampedStats = clampCreatureResourceStats(wizardState.stats);
      const savedAbilities = Array.isArray(wizardState.abilities)
        ? clone(wizardState.abilities)
        : wizardState.abilities;
      const hasAuthoredKey = Object.prototype.hasOwnProperty.call(wizardState, 'authoredAbility');
      const creatureData = {
        ...Object.fromEntries(Object.entries(wizardState).filter(([key]) => !['currentStep', 'totalSteps', 'isValid', 'validationErrors', 'editMode', 'originalCreatureId', 'abilityEdit', '_authoringKey'].includes(key))),
        name: wizardState.name,
        description: wizardState.description,
        type: wizardState.type,
        size: wizardState.size,
        tags: wizardState.tags,
        tokenIcon: wizardState.tokenIcon,
        tokenBorder: wizardState.tokenBorder,
        customTokenImage: wizardState.customTokenImage || null,
        imageTransformations: wizardState.imageTransformations || null,
        stats: clampedStats,
        resistances: wizardState.resistances,
        vulnerabilities: wizardState.vulnerabilities,
        abilities: savedAbilities,
        tactics: wizardState.tactics,
        lootTable: wizardState.lootTable,
        isShopkeeper: wizardState.isShopkeeper || false,
        shopInventory: wizardState.shopInventory || null,

        // Lore and Worldbuilding fields
        role: wizardState.role || '',
        dangerLevel: wizardState.dangerLevel || 'Medium',
        region: wizardState.region || '',
        habitat: wizardState.habitat || '',
        origin: wizardState.origin || '',
        heritage: wizardState.heritage || '',
        nature: wizardState.nature || '',
        depth: wizardState.depth || '',
        loreClassification: wizardState.loreClassification || {},
        loreCanon: wizardState.loreCanon || {},
        loreNote: wizardState.loreNote || '',
        folkloreInspiration: wizardState.folkloreInspiration || null,
        illustration: wizardState.illustration || null,
        illustrationCaption: wizardState.illustrationCaption || ''
      };
      if (creatureData.authoredAbility && typeof creatureData.authoredAbility === 'object') {
        creatureData.authoredAbility = clone(creatureData.authoredAbility);
      } else if (creatureData.authoredAbility === null || !hasAuthoredKey) {
        delete creatureData.authoredAbility;
      }

      let finalSavedCreature = null;

      if (wizardState.originalCreatureId) {
        const targetId = wizardState.originalCreatureId;
        finalSavedCreature = {
          ...creatureData,
          id: targetId,
          lastModified: new Date().toISOString()
        };

        // 1. Update library context
        libraryDispatch(libraryActionCreators.updateCreature(targetId, finalSavedCreature));

        // 2. Update library array + all placed grid tokens in one synchronous call
        creatureStore.updateCreature(targetId, finalSavedCreature);

        // 3. Persist to Firebase (if user is logged in and not a guest)
        try {
          const useAuthStore = (await import('../../store/authStore')).default;
          const { user } = useAuthStore.getState();
          if (user?.uid && !user?.isGuest) {
            const { updateUserCreature } = await import('../../services/firebase/userCreaturesService');
            const removal = await import('../../services/creatureAbilityRemoval');
            const removing = Object.prototype.hasOwnProperty.call(finalSavedCreature, 'authoredAbility') && finalSavedCreature.authoredAbility === undefined;
            // Durable intent first (survives a reload after a failed cloud write); a newer assignment supersedes it.
            const pending = removing ? removal.recordRemoval(user.uid, targetId) : null;
            if (!removing && finalSavedCreature.authoredAbility !== undefined) removal.supersedeRemoval(user.uid, targetId);
            let cloud;
            try { cloud = await removal.serializeCloudWrite(user.uid, targetId, () => updateUserCreature(user.uid, targetId, finalSavedCreature)); }
            catch (_) { cloud = { success: false }; }
            if (removing) {
              if (cloud?.success === true) removal.confirmRemoval(user.uid, targetId, pending.removalId);
              else if (removal.isRemovalCurrent(user.uid, targetId, pending.removalId) || !pending.durable) {
                // Visible and retryable. Skipped when a newer assignment already superseded this removal.
                (await import('../../store/notificationStore')).default.getState().showWarning(pending.durable
                  ? 'Saved on this device, but the ability removal has not reached your cloud copy yet. It stays pending and is retried, including after a reload.'
                  : 'Saved on this device, but the ability removal has not reached your cloud copy and could not be kept for a retry. Reloading may bring the ability back.');
              }
            }
            console.log('✅ Creature updated in Firebase:', targetId);
          }
        } catch (fbErr) {
          console.warn('⚠️ Could not persist creature update to Firebase (local save succeeded):', fbErr);
        }

        console.log('Updated creature:', targetId);
      } else {
        // Generate a unique ID for the new creature
        const newCreatureId = generateUniqueId();
        finalSavedCreature = {
          ...creatureData,
          id: newCreatureId,
          dateCreated: new Date().toISOString(),
          lastModified: new Date().toISOString()
        };
        if (finalSavedCreature.authoredAbility === undefined) {
          delete finalSavedCreature.authoredAbility;
        }
        if (finalSavedCreature.authoredAbility === undefined) {
          delete finalSavedCreature.authoredAbility;
        }

        // 1. Add to library context
        libraryDispatch(libraryActionCreators.addCreature(finalSavedCreature));

        // 2. Add to creature store (makes it immediately available for token placement)
        console.log('🔄 Adding new creature to store:', finalSavedCreature.name, finalSavedCreature.id);
        creatureStore.addCreature(finalSavedCreature);

        // 3. Persist to Firebase (if user is logged in and not a guest)
        try {
          const useAuthStore = (await import('../../store/authStore')).default;
          const { user } = useAuthStore.getState();
          if (user?.uid && !user?.isGuest) {
            const { saveUserCreature } = await import('../../services/firebase/userCreaturesService');
            await saveUserCreature(user.uid, finalSavedCreature);
            console.log('✅ New creature saved to Firebase:', finalSavedCreature.id);
          }
        } catch (fbErr) {
          console.warn('⚠️ Could not persist new creature to Firebase (local save succeeded):', fbErr);
        }

        console.log('Added new creature to library:', creatureData.name);
      }

      // Reset wizard and call onSave callback with saved creature object
      wizardDispatch(wizardActionCreators.resetWizard());
      if (onSave) {
        onSave(finalSavedCreature);
      }
    } catch (error) {
      console.error('Error saving creature:', error);
    } finally {
      setIsSubmitting(false);
    }
  };


  // Handle cancel button click
  const handleCancel = () => {
    wizardDispatch(wizardActionCreators.resetWizard());
    if (onCancel) {
      onCancel();
    }
  };

  // Render the current step
  const renderStep = () => {
    switch (wizardState.currentStep) {
      case 1:
        return <Step1BasicInfo />;
      case 2:
        return <Step2Statistics />;
      case 3:
        return <Step3Abilities />;
      case 4:
        return <Step4LootTable />;
      case 5:
        return <Step5ShopConfiguration />;
      default:
        return <Step1BasicInfo />;
    }
  };

  // Helper function to get step status
  const getStepStatus = (stepIndex) => {
    const stepNumber = stepIndex + 1;
    if (stepNumber === wizardState.currentStep) return 'active';
    if (stepNumber < wizardState.currentStep) return 'completed';
    return 'pending';
  };

  // Step names array for easier management
  const stepNames = [
    { name: 'Basic Info', description: 'Define creature identity and appearance' },
    { name: 'Statistics', description: 'Set creature stats and abilities' },
    { name: 'Abilities', description: 'Configure special abilities and powers' },
    { name: 'Loot Table', description: 'Set up treasure and rewards' },
    { name: 'Shop Config', description: 'Configure merchant settings' }
  ];

  return (
    <>
      <div className={`creature-wizard-layout ${wizardSizeClass}`}>
        {/* Step Navigation Header (persistent at top) */}
        <div className="creature-wizard-header">
          {/* Back button or placeholder if needed */}
          <div className="header-left-actions">
            <button
              type="button"
              className="creature-wizard-button secondary creature-wizard-back"
              onClick={handlePrevStep}
                disabled={isSubmitting || !!wizardState.abilityEdit || wizardState.currentStep <= 1}
            >
              <i className="fas fa-arrow-left"></i> Back
            </button>
          </div>

          <div className="wizard-step-rail">
            {stepNames.map((step, index) => (
              <React.Fragment key={index}>
                <button type="button" disabled={!!wizardState.abilityEdit}
                  className={`wizard-step-indicator ${getStepStatus(index)}`}
                  onClick={() => wizardDispatch(wizardActionCreators.goToStep(index + 1))}
                  title={step.description}
                >
                  <div className="step-point">
                    <span className="step-num">{index + 1}</span>
                  </div>
                  <div className="step-label-container">
                    <span className="step-nav-name">{step.name}</span>
                  </div>
                </button>
                {index < stepNames.length - 1 && (
                  <div className={`wizard-step-connector ${index + 1 < wizardState.currentStep ? 'completed' : ''}`} />
                )}
              </React.Fragment>
            ))}
          </div>

          {/* Navigation Buttons in Header */}
          <div className="header-right-actions">
            {wizardState.currentStep < wizardState.totalSteps ? (
              <button
                className="creature-wizard-button primary"
                onClick={handleNextStep}
                disabled={isSubmitting || !!wizardState.abilityEdit}
              >
                Next: {stepNames[wizardState.currentStep]?.name || 'Step'} <i className="fas fa-arrow-right"></i>
              </button>
            ) : (
              <button
                className="creature-wizard-button primary"
                onClick={handleSave}
                disabled={isSubmitting || !!wizardState.abilityEdit || !wizardState.isValid}
              >
                {isSubmitting ? 'Saving...' : 'Save Creature'} <i className="fas fa-check"></i>
              </button>
            )}
          </div>
        </div>

        {/* Main content area */}
        <div className="creature-wizard-main-content">
          {renderStep()}
        </div>
      </div>

      {/* External Creature Preview - Live preview to the right of wizard */}
      <ExternalCreaturePreview
        creatureData={wizardState}
        isOpen={true}
        activeView={activeView}
      />

    </>
  );
};

export default CreatureWizardApp;
