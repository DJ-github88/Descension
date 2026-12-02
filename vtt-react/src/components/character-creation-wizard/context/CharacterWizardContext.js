/**
 * Character Creation Wizard Context
 * 
 * Manages state for the multi-step character creation wizard
 * Following patterns from creature and spell wizard contexts
 */

import React, { createContext, useContext, useReducer, useEffect } from 'react';
import { getDefaultStats, validateStats, getTotalBonusPoints, calculateAvailablePoints } from '../../../utils/pointBuySystem';
// import { getPathStartingPoints, getPathStatModifiers } from '../../../data/pathData'; // Disciplines removed
import {
    getEffectiveAttributes,
    planAttributeSave,
    resolveAttributeProfile,
    describeAttributeCorrection,
    isLegacyAttributesUntouched
} from '../../../utils/attributeProfile';
import { validateCharacterClassAccess } from '../../../utils/characterClassAccess';
import { CLASS_DATA_MAP } from '../../../data/classSpellGenerator';
import { calculatePointsSpent, calculateTotalSkillPoints } from '../../../constants/skillPointSystem';
import { buildAncestry, getAncestryLoadout, validateAncestry } from '../../../data/ancestryLoadouts';
import { getStartingSpellIds } from '../../../utils/classSpellProgression';

// Wizard steps configuration
export const WIZARD_STEPS = {
    CORE_DRAFT: 1,
    SKILLS_LANGUAGES: 2,
    EQUIPMENT_SELECTION: 3,
    LORE_DETAILS: 4,
    CHARACTER_SUMMARY: 5
};

export const STEP_INFO = {
    [WIZARD_STEPS.CORE_DRAFT]: {
        name: 'Hero Draft',
        description: 'Heritage, Calling, Stats & Spells',
        icon: 'fas fa-shield-alt'
    },
    [WIZARD_STEPS.SKILLS_LANGUAGES]: {
        name: 'Skills & Languages',
        description: 'Choose proficiencies and languages',
        icon: 'fas fa-cogs'
    },
    [WIZARD_STEPS.EQUIPMENT_SELECTION]: {
        name: 'Starting Equipment',
        description: 'Purchase your starting gear',
        icon: 'fas fa-shopping-bag'
    },
    [WIZARD_STEPS.LORE_DETAILS]: {
        name: 'Lore & Details',
        description: 'Define backstory and personality',
        icon: 'fas fa-scroll'
    },
    [WIZARD_STEPS.CHARACTER_SUMMARY]: {
        name: 'Summary',
        description: 'Review and finalize your character',
        icon: 'fas fa-check-circle'
    }
};

// Initial wizard state
export const initialState = {
    // Wizard navigation
    currentStep: WIZARD_STEPS.CORE_DRAFT,
    totalSteps: Object.keys(WIZARD_STEPS).length,
    completedSteps: [],
    originalCalling: null,
    // Ancestral Gifts sealed on the character being edited (read-only for that heritage)
    sealedAncestry: null,
    // How the edited character's attributes were recorded when it loaded:
    // { status: 'explicit' | 'legacy', base, needsCorrection, notice }. Null for new characters.
    loadedAttributes: null,

    // Character data
    characterData: {
        // Basic information
        name: '',
        gender: 'male',
        alignment: 'Neutral Good',
        characterImage: null,
        imageTransformations: null,
        characterIcon: null,
        iconBackgroundColor: '#f8f5eb',
        iconBorderColor: '#d4af37',
        iconBackgroundImage: null,
        iconScale: 1,
        iconOffsetX: 0,
        iconOffsetY: 0,
        iconBackgroundScale: 2.5,
        iconBackgroundOffsetX: 0,
        iconBackgroundOffsetY: 0,

        // Race and subrace
        race: '',
        subrace: '',

        // Ancestral Gifts: { heritageId, core, picks: { rowId: giftId }, catalogVersion }
        ancestry: null,

        // Class
        class: '',
        classAcquisition: {},
        bodyStates: [],
        levelUpHistory: {},

        // Background (standard D&D backgrounds)
        background: '',

        // Skills and Languages
        selectedSkills: [],
        selectedLanguages: [],
        skillRanks: {}, // Object mapping skill IDs to rank names (e.g., { alchemy: 'ADEPT', intimidation: 'UNTRAINED' })

        // Stats (point-buy allocation)
        baseStats: getDefaultStats(),

        // Calculated final stats (with all modifiers)
        finalStats: getDefaultStats(),

        // Lore and personality
        lore: {
            backstory: '',
            personalityTraits: '',
            ideals: '',
            bonds: '',
            flaws: '',
            appearance: '',
            goals: '',
            fears: '',
            allies: '',
            enemies: '',
            organizations: '',
            notes: ''
        },

        // Starting equipment and currency
        startingCurrency: null,
        selectedEquipment: [],
        remainingCurrency: null
    },

    // Validation
    validationErrors: {},
    isValid: false,

    // UI state
    isLoading: false,
    error: null
};

// Action types
export const ACTION_TYPES = {
    // Navigation
    SET_CURRENT_STEP: 'SET_CURRENT_STEP',
    NEXT_STEP: 'NEXT_STEP',
    PREV_STEP: 'PREV_STEP',
    MARK_STEP_COMPLETED: 'MARK_STEP_COMPLETED',

    // Character data updates
    UPDATE_BASIC_INFO: 'UPDATE_BASIC_INFO',
    SET_RACE: 'SET_RACE',
    SET_SUBRACE: 'SET_SUBRACE',
    SET_CLASS: 'SET_CLASS',
    SET_BACKGROUND: 'SET_BACKGROUND',
    SET_SELECTED_ABILITY: 'SET_SELECTED_ABILITY',
    SET_SKILLS: 'SET_SKILLS',
    SET_LANGUAGES: 'SET_LANGUAGES',
    SET_SKILL_RANKS: 'SET_SKILL_RANKS',
    UPDATE_LORE: 'UPDATE_LORE',
    UPDATE_BASE_STATS: 'UPDATE_BASE_STATS',
    RECALCULATE_FINAL_STATS: 'RECALCULATE_FINAL_STATS',
    SET_STARTING_SPELLS: 'SET_STARTING_SPELLS',
    SET_ANCESTRY_PICK: 'SET_ANCESTRY_PICK',

    // Validation
    SET_VALIDATION_ERRORS: 'SET_VALIDATION_ERRORS',
    VALIDATE_CURRENT_STEP: 'VALIDATE_CURRENT_STEP',

    // Utility
    RESET_WIZARD: 'RESET_WIZARD',
    SET_LOADING: 'SET_LOADING',
    SET_ERROR: 'SET_ERROR',

    // Edit mode
    LOAD_CHARACTER: 'LOAD_CHARACTER'
};

// Attribute provenance on load (utils/attributeProfile.js). A record with an explicit base
// restores that base. A legacy record has no recorded base: its stored values are kept
// exactly as they are (never reverse-engineered), flagged for an explicit correction, and
// left untouched on save unless the player sets the base allocation themselves.
const resolveLoadedAttributes = (character) => {
    const profile = resolveAttributeProfile(character);
    if (profile.explicit && profile.base) {
        return { status: 'explicit', base: { ...getDefaultStats(), ...profile.base }, needsCorrection: false, notice: null };
    }
    const persisted = character.stats;
    if (!persisted || typeof persisted !== 'object') {
        return { status: 'explicit', base: getDefaultStats(), needsCorrection: false, notice: null };
    }
    return {
        status: 'legacy',
        base: { ...getDefaultStats(), ...persisted },
        needsCorrection: profile.needsCorrection,
        notice: describeAttributeCorrection(profile)
    };
};

/** Plain-language note for the Ability Scores UI while a legacy record's attributes are uncorrected. */
export const getAttributeCorrectionNotice = (state) => {
    const loaded = state?.loadedAttributes;
    if (!loaded || loaded.status !== 'legacy' || !loaded.needsCorrection) return null;
    return isLegacyAttributesUntouched(loaded, state.characterData?.baseStats) ? loaded.notice : null;
};

// Preview the exact save interpretation; earned gains and manual adjustments already
// live in current stats. Untouched legacy records keep their saved interpretation.
export const getWizardAttributePreview = (state) => {
    const data = state.characterData;
    const original = state.loadedAttributes?.source || null;
    return getEffectiveAttributes({
        ...original,
        ...planAttributeSave(original, data.baseStats, state.loadedAttributes),
        race: data.race, subrace: data.subrace, background: data.background,
        ...(data.ancestry !== undefined ? { ancestry: data.ancestry } : {})
    });
};

// Reducer function
export const characterWizardReducer = (state, action) => {
    switch (action.type) {
        case ACTION_TYPES.SET_CURRENT_STEP:
            return {
                ...state,
                currentStep: action.payload
            };

        case ACTION_TYPES.NEXT_STEP:
            const nextStep = Math.min(state.currentStep + 1, state.totalSteps);
            return {
                ...state,
                currentStep: nextStep
            };

        case ACTION_TYPES.PREV_STEP:
            const prevStep = Math.max(state.currentStep - 1, 1);
            return {
                ...state,
                currentStep: prevStep
            };

        case ACTION_TYPES.MARK_STEP_COMPLETED:
            const stepToComplete = action.payload;
            const updatedCompletedSteps = state.completedSteps.includes(stepToComplete)
                ? state.completedSteps
                : [...state.completedSteps, stepToComplete];
            return {
                ...state,
                completedSteps: updatedCompletedSteps
            };

        case ACTION_TYPES.UPDATE_BASIC_INFO:
            return {
                ...state,
                characterData: {
                    ...state.characterData,
                    ...action.payload
                }
            };

        case ACTION_TYPES.SET_RACE:
            return {
                ...state,
                characterData: {
                    ...state.characterData,
                    race: action.payload,
                    subrace: '', // Reset subrace when race changes
                    ancestry: null // Gifts belong to a heritage
                }
            };

        case ACTION_TYPES.SET_SUBRACE: {
            // Gifts never leak between heritages. A sealed loadout comes back only for its own heritage.
            const keepCurrent = state.characterData.ancestry?.heritageId === action.payload;
            const sealedMatch = state.sealedAncestry?.heritageId === action.payload ? state.sealedAncestry : null;
            return {
                ...state,
                characterData: {
                    ...state.characterData,
                    subrace: action.payload,
                    ancestry: sealedMatch || (keepCurrent ? state.characterData.ancestry : null)
                }
            };
        }

        case ACTION_TYPES.SET_ANCESTRY_PICK: {
            const { rowId, giftId } = action.payload || {};
            const subraceId = state.characterData.subrace;
            const loadout = getAncestryLoadout(subraceId);
            const row = loadout?.rows.find(r => r.id === rowId);
            if (!row || (giftId !== null && !row.options.includes(giftId))) return state;
            // A sealed loadout cannot be changed by ordinary editing.
            if (state.sealedAncestry?.heritageId === subraceId) return state;
            const current = state.characterData.ancestry?.heritageId === subraceId ? state.characterData.ancestry.picks : {};
            return {
                ...state,
                characterData: {
                    ...state.characterData,
                    ancestry: buildAncestry(subraceId, { ...current, [rowId]: giftId })
                }
            };
        }

        case ACTION_TYPES.SET_CLASS:
            return {
                ...state,
                characterData: {
                    ...state.characterData,
                    class: action.payload
                }
            };

        case ACTION_TYPES.SET_BACKGROUND:
            return {
                ...state,
                characterData: {
                    ...state.characterData,
                    background: action.payload
                }
            };

        case ACTION_TYPES.SET_SELECTED_ABILITY:
            return {
                ...state,
                characterData: {
                    ...state.characterData,
                    selectedAbility: action.payload
                }
            };

        case ACTION_TYPES.SET_SKILLS:
            return {
                ...state,
                characterData: {
                    ...state.characterData,
                    selectedSkills: action.payload
                }
            };

        case ACTION_TYPES.SET_LANGUAGES:
            return {
                ...state,
                characterData: {
                    ...state.characterData,
                    selectedLanguages: action.payload
                }
            };

        case ACTION_TYPES.SET_SKILL_RANKS:
            return {
                ...state,
                characterData: {
                    ...state.characterData,
                    skillRanks: action.payload
                }
            };

        case ACTION_TYPES.UPDATE_LORE:
            return {
                ...state,
                characterData: {
                    ...state.characterData,
                    lore: {
                        ...state.characterData.lore,
                        ...action.payload
                    }
                }
            };

        case ACTION_TYPES.UPDATE_BASE_STATS:
            return {
                ...state,
                characterData: {
                    ...state.characterData,
                    baseStats: action.payload
                }
            };

        case ACTION_TYPES.RECALCULATE_FINAL_STATS:
            const { characterData } = state;

            const finalStats = getWizardAttributePreview(state);

            return {
                ...state,
                characterData: {
                    ...state.characterData,
                    finalStats
                }
            };

        case ACTION_TYPES.SET_STARTING_SPELLS:
            return {
                ...state,
                characterData: {
                    ...state.characterData,
                    class_spells: {
                        ...state.characterData.class_spells,
                        known_spells: action.payload
                    }
                }
            };

        case ACTION_TYPES.SET_VALIDATION_ERRORS:
            return {
                ...state,
                validationErrors: action.payload,
                isValid: Object.keys(action.payload).length === 0
            };

        case ACTION_TYPES.VALIDATE_CURRENT_STEP:
            const errors = validateCurrentStep(state);
            return {
                ...state,
                validationErrors: errors,
                isValid: Object.keys(errors).length === 0
            };

        case ACTION_TYPES.RESET_WIZARD:
            return {
                ...initialState
            };

        case ACTION_TYPES.SET_LOADING:
            return {
                ...state,
                isLoading: action.payload
            };

        case ACTION_TYPES.SET_ERROR:
            return {
                ...state,
                error: action.payload
            };

        case ACTION_TYPES.LOAD_CHARACTER: {
            // Load existing character data for editing
            const existingChar = action.payload;
            const loadedAttributes = resolveLoadedAttributes(existingChar);
            loadedAttributes.source = existingChar;
            const loadedBaseStats = loadedAttributes.base;
            return {
                ...state,
                loadedAttributes,
                originalCalling: { class: existingChar.class, race: existingChar.race, subrace: existingChar.subrace },
                sealedAncestry: existingChar.ancestry?.finalizedAt ? existingChar.ancestry : null,
                characterData: {
                    // Basic information
                    name: existingChar.name || '',
                    gender: existingChar.gender || 'male',
                    alignment: existingChar.alignment || 'Neutral Good',
                    characterImage: existingChar.lore?.characterImage || existingChar.characterImage || null,
                    imageTransformations: existingChar.lore?.imageTransformations || existingChar.imageTransformations || null,
                    characterIcon: existingChar.lore?.characterIcon || existingChar.characterIcon || null,

                    // Race and subrace
                    race: existingChar.race || '',
                    subrace: existingChar.subrace || '',
                    ancestry: existingChar.ancestry || null,

                    // Class
                    class: existingChar.class || '',
                    classAcquisition: existingChar.classAcquisition || {},
                    bodyStates: existingChar.bodyStates || [],
                    selectedAbility: existingChar.selectedAbility || '',
                    class_spells: existingChar.class_spells,
                    levelUpHistory: existingChar.levelUpHistory || {},

                    // Background
                    background: existingChar.background || '',

                    // Skills and Languages
                    selectedSkills: existingChar.selectedSkills || [],
                    selectedLanguages: existingChar.selectedLanguages || [],
                    skillRanks: existingChar.skillRanks || {},

                    // Keep current earned-inclusive attributes distinct from point-buy base.
                    baseStats: loadedBaseStats,
                    finalStats: getEffectiveAttributes(existingChar),

                    // Lore
                    lore: existingChar.lore || {
                        backstory: '',
                        personalityTraits: '',
                        ideals: '',
                        bonds: '',
                        flaws: '',
                        appearance: '',
                        goals: '',
                        fears: '',
                        allies: '',
                        enemies: '',
                        organizations: '',
                        notes: ''
                    },

                    // Equipment (if available from character)
                    startingCurrency: existingChar.inventory?.currency || null,
                    selectedEquipment: existingChar.inventory?.items || [],
                    remainingCurrency: existingChar.inventory?.currency || null,
                    iconBackgroundColor: existingChar.lore?.iconBackgroundColor || existingChar.iconBackgroundColor || '#f8f5eb',
                    iconBorderColor: existingChar.lore?.iconBorderColor || existingChar.iconBorderColor || '#d4af37',
                    iconBackgroundImage: existingChar.lore?.iconBackgroundImage || existingChar.iconBackgroundImage || null,
                    iconScale: existingChar.lore?.iconScale || existingChar.iconScale || 1,
                    iconOffsetX: existingChar.lore?.iconOffsetX || existingChar.iconOffsetX || 0,
                    iconOffsetY: existingChar.lore?.iconOffsetY || existingChar.iconOffsetY || 0,
                    iconBackgroundScale: existingChar.lore?.iconBackgroundScale || existingChar.iconBackgroundScale || 2.5,
                    iconBackgroundOffsetX: existingChar.lore?.iconBackgroundOffsetX || existingChar.iconBackgroundOffsetX || 0,
                    iconBackgroundOffsetY: existingChar.lore?.iconBackgroundOffsetY || existingChar.iconBackgroundOffsetY || 0
                },
                // Mark all steps as completed for existing character
                completedSteps: Object.values(WIZARD_STEPS)
            };
        }

        default:
            throw new Error(`Unhandled action type: ${action.type}`);
    }
};

// Validation function for current step
export const validateCurrentStep = (state) => {
    const errors = {};
    const { characterData, currentStep } = state;

    switch (currentStep) {
        case WIZARD_STEPS.CORE_DRAFT:
            // Name validation
            if (!characterData.name || characterData.name.trim().length === 0) {
                errors.name = 'Character name is required';
            } else if (characterData.name.trim().length < 2) {
                errors.name = 'Character name must be at least 2 characters';
            } else if (characterData.name.trim().length > 50) {
                errors.name = 'Character name must be 50 characters or less';
            }

            // Race and subrace validation
            if (!characterData.race) {
                errors.race = 'Please select a race';
            } else if (!characterData.subrace) {
                errors.subrace = 'Please select a subrace';
            }

            // Class validation
            if (!characterData.class) {
                errors.class = 'Please select a class';
            } else if (characterData.race && characterData.subrace) {
                const classValidation = validateCharacterClassAccess(characterData, state.originalCalling);
                if (!classValidation.isValid) errors.class = classValidation.errors.join(' ');
            }

            // Background validation
            if (!characterData.background) {
                errors.background = 'Please select a background';
            }

            // Stats validation (must spend all available points)
            // A legacy record's untouched stored attributes are preserved as-is, not point-buy checked.
            const bonusPoints = getTotalBonusPoints(characterData);
            const availablePoints = calculateAvailablePoints(characterData.baseStats, bonusPoints);
            const statValidation = validateStats(characterData.baseStats, bonusPoints);
            if (!isLegacyAttributesUntouched(state.loadedAttributes, characterData.baseStats)) {
                if (!statValidation.isValid) {
                    errors.stats = statValidation.errors.join(', ');
                } else if (availablePoints !== 0) {
                    errors.stats = `You have ${availablePoints} unspent ability points. Please allocate all points.`;
                }
            }

            // Spells validation. Classes may declare a progression policy
            // (RI-1 bounded amendment): granted core spells are never chosen
            // picks, and the authored optional pool defines the exact number
            // of picks. Classes without a policy keep the historical three.
            const knownSpells = characterData.class_spells?.known_spells || [];
            const policyClassData = CLASS_DATA_MAP[characterData.class] || null;
            const policy = policyClassData?.progression?.policy || null;
            const expectedStartingSpells = policy?.startingSpellPicks ?? 3;
            const poolArray = policyClassData?.spellPools?.[1];
            const pickPoolIds = Array.isArray(poolArray) && poolArray.length > 0
                ? new Set(poolArray)
                : (policy ? new Set() : null);
            // Earned level-up spells may come from an earlier-level pool. They
            // remain known, but they are not starting selections and never
            // consume the creation quota when the character is reopened for edit.
            const knownPickCount = getStartingSpellIds(
                knownSpells,
                characterData.levelUpHistory,
                pickPoolIds
            ).length;
            if (knownPickCount !== expectedStartingSpells) {
                errors.spells = expectedStartingSpells === 3
                    ? `Please select exactly 3 starting spells (currently ${knownPickCount} selected).`
                    : `Please select exactly ${expectedStartingSpells} starting spell${expectedStartingSpells === 1 ? '' : 's'} (currently ${knownPickCount} selected).`;
            }

            // Ancestral Gifts: one gift per row for heritages that have a loadout.
            // Editing a character made before this feature, on its original heritage,
            // never blocks (choosing gifts there is optional until migration is decided).
            if (characterData.subrace) {
                const editingSameHeritage = !!state.originalCalling && state.originalCalling.subrace === characterData.subrace;
                const ancestryCheck = validateAncestry(characterData.subrace, characterData.ancestry);
                const needsGifts = ancestryCheck.required && !(editingSameHeritage && !characterData.ancestry);
                if (needsGifts && !ancestryCheck.complete) {
                    errors.ancestry = `Choose one Ancestral Gift in each row (${ancestryCheck.chosen} of ${ancestryCheck.chosen + ancestryCheck.missingRows.length} chosen).`;
                }
            }
            break;

        case WIZARD_STEPS.SKILLS_LANGUAGES: {
            // P11: a new character cannot be finished with skill training over the
            // configured budget. Editing an existing character never blocks here:
            // ranks raised later through training and story may exceed it.
            if (!state.originalCalling) {
                const overBy = calculatePointsSpent(characterData.skillRanks || {}) - calculateTotalSkillPoints(characterData);
                if (overBy > 0) {
                    errors.skillPoints = `Skill training is over budget by ${overBy} point${overBy === 1 ? '' : 's'}. Lower a rank to continue.`;
                }
            }
            break;
        }

        case WIZARD_STEPS.CHARACTER_SUMMARY:
            // Final validation - check all previous steps
            const allStepErrors = {};
            for (let step = 1; step < WIZARD_STEPS.CHARACTER_SUMMARY; step++) {
                const stepErrors = validateCurrentStep({ ...state, currentStep: step });
                Object.assign(allStepErrors, stepErrors);
            }
            Object.assign(errors, allStepErrors);
            break;

        default:
            break;
    }

    return errors;
};

// Create contexts
const CharacterWizardStateContext = createContext();
const CharacterWizardDispatchContext = createContext();

// Provider component
export function CharacterWizardProvider({ children }) {
    const [state, dispatch] = useReducer(characterWizardReducer, initialState);

    // Auto-recalculate final stats when relevant data changes
    useEffect(() => {
        dispatch({ type: ACTION_TYPES.RECALCULATE_FINAL_STATS });
    }, [
        state.characterData.baseStats,
        state.characterData.race,
        state.characterData.subrace,
        state.characterData.background
    ]);

    // Auto-validate current step when data changes
    useEffect(() => {
        dispatch({ type: ACTION_TYPES.VALIDATE_CURRENT_STEP });
    }, [state.currentStep, state.characterData]);

    return (
        <CharacterWizardStateContext.Provider value={state}>
            <CharacterWizardDispatchContext.Provider value={dispatch}>
                {children}
            </CharacterWizardDispatchContext.Provider>
        </CharacterWizardStateContext.Provider>
    );
}

// Custom hooks
export function useCharacterWizardState() {
    const context = useContext(CharacterWizardStateContext);
    if (context === undefined) {
        throw new Error('useCharacterWizardState must be used within a CharacterWizardProvider');
    }
    return context;
}

export function useCharacterWizardDispatch() {
    const context = useContext(CharacterWizardDispatchContext);
    if (context === undefined) {
        throw new Error('useCharacterWizardDispatch must be used within a CharacterWizardProvider');
    }
    return context;
}

// Action creators
export const wizardActionCreators = {
    setCurrentStep: (step) => ({ type: ACTION_TYPES.SET_CURRENT_STEP, payload: step }),
    nextStep: () => ({ type: ACTION_TYPES.NEXT_STEP }),
    prevStep: () => ({ type: ACTION_TYPES.PREV_STEP }),
    markStepCompleted: (step) => ({ type: ACTION_TYPES.MARK_STEP_COMPLETED, payload: step }),

    updateBasicInfo: (info) => ({ type: ACTION_TYPES.UPDATE_BASIC_INFO, payload: info }),
    setRace: (race) => ({ type: ACTION_TYPES.SET_RACE, payload: race }),
    setSubrace: (subrace) => ({ type: ACTION_TYPES.SET_SUBRACE, payload: subrace }),
    setClass: (characterClass) => ({ type: ACTION_TYPES.SET_CLASS, payload: characterClass }),
    setBackground: (background) => ({ type: ACTION_TYPES.SET_BACKGROUND, payload: background }),
    setSelectedAbility: (ability) => ({ type: ACTION_TYPES.SET_SELECTED_ABILITY, payload: ability }),
    setSkills: (skills) => ({ type: ACTION_TYPES.SET_SKILLS, payload: skills }),
    setLanguages: (languages) => ({ type: ACTION_TYPES.SET_LANGUAGES, payload: languages }),
    setSkillRanks: (skillRanks) => ({ type: ACTION_TYPES.SET_SKILL_RANKS, payload: skillRanks }),
    updateLore: (lore) => ({ type: ACTION_TYPES.UPDATE_LORE, payload: lore }),
    updateBaseStats: (stats) => ({ type: ACTION_TYPES.UPDATE_BASE_STATS, payload: stats }),
    setStartingSpells: (spellIds) => ({ type: ACTION_TYPES.SET_STARTING_SPELLS, payload: spellIds }),
    setAncestryPick: (rowId, giftId) => ({ type: ACTION_TYPES.SET_ANCESTRY_PICK, payload: { rowId, giftId } }),

    setValidationErrors: (errors) => ({ type: ACTION_TYPES.SET_VALIDATION_ERRORS, payload: errors }),
    validateCurrentStep: () => ({ type: ACTION_TYPES.VALIDATE_CURRENT_STEP }),

    resetWizard: () => ({ type: ACTION_TYPES.RESET_WIZARD }),
    setLoading: (loading) => ({ type: ACTION_TYPES.SET_LOADING, payload: loading }),
    setError: (error) => ({ type: ACTION_TYPES.SET_ERROR, payload: error }),

    loadCharacter: (character) => ({ type: ACTION_TYPES.LOAD_CHARACTER, payload: character })
};
