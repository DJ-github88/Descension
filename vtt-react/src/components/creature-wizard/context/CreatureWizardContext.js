import React, { createContext, useContext, useReducer, useEffect } from 'react';
import useAuthStore from '../../../store/authStore';

// Creature types and sizes
export const CREATURE_TYPES = {
  ABERRATION: 'aberration',
  BEAST: 'beast',
  CELESTIAL: 'celestial',
  CONSTRUCT: 'construct',
  DRAGON: 'dragon',
  ELEMENTAL: 'elemental',
  FEY: 'fey',
  FIEND: 'fiend',
  GIANT: 'giant',
  HUMANOID: 'humanoid',
  MONSTROSITY: 'monstrosity',
  OOZE: 'ooze',
  PLANT: 'plant',
  SHOPKEEPER: 'shopkeeper',
  UNDEAD: 'undead'
};

export const CREATURE_SIZES = {
  TINY: 'tiny',
  SMALL: 'small',
  MEDIUM: 'medium',
  LARGE: 'large',
  HUGE: 'huge',
  GARGANTUAN: 'gargantuan'
};

// Default stats for a new creature
const DEFAULT_STATS = {
  // Base attributes
  strength: 10,
  agility: 10,
  constitution: 10,
  intelligence: 10,
  spirit: 10,
  charisma: 10,
  
  // Derived stats
  maxHp: 100,
  currentHp: 100,
  maxMana: 50,
  currentMana: 50,
  maxActionPoints: 6,
  currentActionPoints: 6,
  armor: 15,
  initiative: 2,
  
  // Movement
  speed: 30,
  flying: 0,
  swimming: 15,
  
  // Vision
  sightRange: 60,
  darkvision: 0,
  
  // Combat stats
  criticalChance: 5,
  criticalMultiplier: 2,
};

const RESOURCE_STAT_PAIRS = [
  ['maxHp', 'currentHp'],
  ['maxMana', 'currentMana'],
  ['maxActionPoints', 'currentActionPoints']
];

const MAX_TO_CURRENT_KEY = {
  maxHp: 'currentHp',
  maxMana: 'currentMana',
  maxActionPoints: 'currentActionPoints'
};

const CURRENT_TO_MAX_KEY = {
  currentHp: 'maxHp',
  currentMana: 'maxMana',
  currentActionPoints: 'maxActionPoints'
};

const toNonNegativeInt = (value, fallback = 0) => {
  if (value === undefined || value === null || value === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, parsed) : fallback;
};

/**
 * Clamp creature current resource stats so current never exceeds max or drops below 0.
 */
export const clampCreatureResourceStats = (stats = {}) => {
  const next = { ...(stats || {}) };
  for (const [maxKey, currentKey] of RESOURCE_STAT_PAIRS) {
    const maxVal = toNonNegativeInt(next[maxKey], 0);
    next[maxKey] = maxVal;
    const rawCurrent = next[currentKey];
    next[currentKey] = (rawCurrent === undefined || rawCurrent === null || rawCurrent === '')
      ? maxVal
      : Math.min(toNonNegativeInt(rawCurrent, maxVal), maxVal);
  }
  return next;
};

/**
 * Compute synchronized stat updates when changing max or current HP/Mana/AP in Step 2.
 */
export const syncCreatureResourceStat = (stats = {}, statName, rawValue, { syncCurrent = false } = {}) => {
  const numValue = toNonNegativeInt(rawValue, 0);
  if (Object.prototype.hasOwnProperty.call(MAX_TO_CURRENT_KEY, statName)) {
    const currentKey = MAX_TO_CURRENT_KEY[statName];
    const prevMax = toNonNegativeInt(stats?.[statName], 0);
    const prevCurrent = stats?.[currentKey];
    const shouldSync =
      syncCurrent ||
      prevCurrent === undefined ||
      prevCurrent === null ||
      toNonNegativeInt(prevCurrent, prevMax) === prevMax;
    const nextCurrent = shouldSync
      ? numValue
      : Math.min(toNonNegativeInt(prevCurrent, numValue), numValue);
    return {
      [statName]: numValue,
      [currentKey]: nextCurrent
    };
  }
  if (Object.prototype.hasOwnProperty.call(CURRENT_TO_MAX_KEY, statName)) {
    const maxKey = CURRENT_TO_MAX_KEY[statName];
    const maxVal = toNonNegativeInt(stats?.[maxKey], 0);
    return {
      [statName]: Math.min(numValue, maxVal)
    };
  }
  return { [statName]: Number(rawValue) || 0 };
};

// Initial state for the wizard
const initialState = {
  abilityEdit: null,
  _authoringKey: '__new__',
  // Basic info
  id: null,
  name: '',
  description: '',
  type: CREATURE_TYPES.HUMANOID,
  size: CREATURE_SIZES.MEDIUM,
  tags: [],
  tokenIcon: 'inv_misc_questionmark',
  tokenBorder: '#ffffff',
  customTokenImage: null,
  imageTransformations: null,

  // Lore and Worldbuilding
  role: '',
  dangerLevel: 'Medium',
  region: '',
  habitat: '',
  origin: '',
  heritage: '',
  nature: '',
  depth: '',
  loreClassification: {
    status: '',
    originClass: '',
    wyrdRelationship: '',
    agency: '',
    regionRole: ''
  },
  loreCanon: {
    trueOrigin: '',
    folklore: '',
    function: '',
    values: '',
    bindingEffect: '',
    wyrdRelationship: '',
    cosmicProvenance: '',
    wyrdFunction: '',
    anchor: '',
    kethRelationship: '',
    independence: '',
    countermeasure: ''
  },
  loreNote: '',
  folkloreInspiration: {
    primaryMyth: '',
    traditions: [],
    cryptidRoots: '',
    description: '',
    settingAdaptation: ''
  },
  illustration: null,
  illustrationCaption: '',
  
  // Statistics
  stats: { ...DEFAULT_STATS },
  
  // Resistances and vulnerabilities
  resistances: {},
  vulnerabilities: {},
  
  // Abilities
  abilities: [],
  
  // Tactics and Behavior
  tactics: {
    combatStyle: 'balanced', // 'passive', 'defensive', 'balanced', 'aggressive', 'frontline'
    targetPriority: 'balanced', // 'weakest', 'strongest', 'nearest', 'balanced', 'random'
    abilityUsage: 'strategic', // 'conservative', 'strategic', 'aggressive', 'desperate'
    retreatThreshold: 30, // HP percentage at which creature considers retreating
    notes: '' // Additional tactical notes
  },
  
  // Loot table
  lootTable: {
    currency: {
      platinum: { min: 0, max: 0 },
      gold: { min: 0, max: 0 },
      silver: { min: 0, max: 0 },
      copper: { min: 0, max: 0 }
    },
    items: []
  },

  // Shopkeeper properties
  isShopkeeper: false,
  shopInventory: {
    items: [], // Array of { itemId, customPrice: { platinum: 0, gold: 0, silver: 0, copper: 0 }, quantity: 1 }
    restockOnLongRest: false,
    shopName: '',
    shopDescription: '',
    buyRates: {
      default: 30, // Default buy rate as percentage of item value for unlisted categories
      categories: {
        // Standard item type categories (matches the game's item types)
        weapon: 50,
        armor: 50,
        consumable: 50,
        accessory: 45,
        container: 40,
        miscellaneous: 35
      }
    }
  },

  // Wizard state
  currentStep: 1,
  totalSteps: 5,
  isValid: false,
  validationErrors: {},
  editMode: false,
  originalCreatureId: null,
  lastModified: null
};

// Action types
const ACTION_TYPES = {
  SET_BASIC_INFO: 'SET_BASIC_INFO',
  SET_STATS: 'SET_STATS',
  SET_RESISTANCES: 'SET_RESISTANCES',
  SET_VULNERABILITIES: 'SET_VULNERABILITIES',
  SET_TACTICS: 'SET_TACTICS',
  ADD_ABILITY: 'ADD_ABILITY',
  UPDATE_ABILITY: 'UPDATE_ABILITY',
  REMOVE_ABILITY: 'REMOVE_ABILITY',
  SET_LOOT_TABLE: 'SET_LOOT_TABLE',
  ADD_LOOT_ITEM: 'ADD_LOOT_ITEM',
  UPDATE_LOOT_ITEM: 'UPDATE_LOOT_ITEM',
  REMOVE_LOOT_ITEM: 'REMOVE_LOOT_ITEM',
  SET_SHOPKEEPER_STATUS: 'SET_SHOPKEEPER_STATUS',
  SET_SHOP_INFO: 'SET_SHOP_INFO',
  ADD_SHOP_ITEM: 'ADD_SHOP_ITEM',
  UPDATE_SHOP_ITEM: 'UPDATE_SHOP_ITEM',
  REMOVE_SHOP_ITEM: 'REMOVE_SHOP_ITEM',
  NEXT_STEP: 'NEXT_STEP',
  PREV_STEP: 'PREV_STEP',
  GO_TO_STEP: 'GO_TO_STEP',
  VALIDATE_STEP: 'VALIDATE_STEP',
  RESET_WIZARD: 'RESET_WIZARD',
  LOAD_CREATURE: 'LOAD_CREATURE',
  RESUME_DRAFT: 'RESUME_DRAFT',
  SET_EDIT_MODE: 'SET_EDIT_MODE'
};

// Reducer function
function creatureWizardReducer(state, action) {
  switch (action.type) {
    case ACTION_TYPES.SET_BASIC_INFO:
      const newState = {
        ...state,
        ...action.payload,
        lastModified: new Date()
      };

      // Always validate the name based on the current state
      const currentName = newState.name || '';
      const hasValidName = currentName.trim().length > 0;
      newState.validationErrors = {
        ...state.validationErrors,
        name: hasValidName ? null : 'Name is required'
      };
      if (Object.prototype.hasOwnProperty.call(action.payload || {}, 'name')) {
        newState.isValid = hasValidName;
      }

      return newState;
      
    case ACTION_TYPES.SET_STATS: {
      const prevStats = state.stats || {};
      const payload = action.payload || {};
      const nextStats = {
        ...prevStats,
        ...payload
      };

      for (const [maxKey, currentKey] of RESOURCE_STAT_PAIRS) {
        if (
          Object.prototype.hasOwnProperty.call(payload, maxKey) &&
          !Object.prototype.hasOwnProperty.call(payload, currentKey)
        ) {
          const synced = syncCreatureResourceStat(prevStats, maxKey, payload[maxKey], {
            syncCurrent: !state.editMode
          });
          nextStats[maxKey] = synced[maxKey];
          nextStats[currentKey] = synced[currentKey];
        }
      }

      return {
        ...state,
        stats: clampCreatureResourceStats(nextStats),
        lastModified: new Date()
      };
    }
      
    case ACTION_TYPES.SET_RESISTANCES:
      return {
        ...state,
        resistances: action.payload
      };
      
    case ACTION_TYPES.SET_VULNERABILITIES:
      return {
        ...state,
        vulnerabilities: action.payload
      };
      
    case ACTION_TYPES.SET_TACTICS:
      return {
        ...state,
        tactics: {
          ...state.tactics,
          ...action.payload
        },
        lastModified: new Date()
      };
      
    case ACTION_TYPES.ADD_ABILITY:
      return {
        ...state,
        abilities: [...state.abilities, action.payload],
        lastModified: new Date()
      };
      
    case ACTION_TYPES.UPDATE_ABILITY:
      return {
        ...state,
        abilities: state.abilities.map((ability, index) =>
          index === action.payload.index ? action.payload.ability : ability
        )
      };
      
    case ACTION_TYPES.REMOVE_ABILITY:
      return {
        ...state,
        abilities: state.abilities.filter((_, index) => index !== action.payload)
      };
      
    case ACTION_TYPES.SET_LOOT_TABLE:
      return {
        ...state,
        lootTable: action.payload
      };
      
    case ACTION_TYPES.ADD_LOOT_ITEM:
      return {
        ...state,
        lootTable: {
          ...state.lootTable,
          items: [...state.lootTable.items, action.payload]
        }
      };
      
    case ACTION_TYPES.UPDATE_LOOT_ITEM:
      return {
        ...state,
        lootTable: {
          ...state.lootTable,
          items: state.lootTable.items.map((item, index) =>
            index === action.payload.index ? action.payload.item : item
          )
        }
      };
      
    case ACTION_TYPES.REMOVE_LOOT_ITEM:
      return {
        ...state,
        lootTable: {
          ...state.lootTable,
          items: state.lootTable.items.filter((_, index) => index !== action.payload)
        }
      };

    case ACTION_TYPES.SET_SHOPKEEPER_STATUS:
      return {
        ...state,
        isShopkeeper: action.payload
      };

    case ACTION_TYPES.SET_SHOP_INFO:
      return {
        ...state,
        shopInventory: {
          ...state.shopInventory,
          ...action.payload
        }
      };

    case ACTION_TYPES.ADD_SHOP_ITEM:
      return {
        ...state,
        shopInventory: {
          ...state.shopInventory,
          items: [...state.shopInventory.items, action.payload]
        }
      };

    case ACTION_TYPES.UPDATE_SHOP_ITEM:
      return {
        ...state,
        shopInventory: {
          ...state.shopInventory,
          items: state.shopInventory.items.map((item, index) =>
            index === action.payload.index ? action.payload.item : item
          )
        }
      };

    case ACTION_TYPES.REMOVE_SHOP_ITEM:
      return {
        ...state,
        shopInventory: {
          ...state.shopInventory,
          items: state.shopInventory.items.filter((_, index) => index !== action.payload)
        }
      };

    case ACTION_TYPES.NEXT_STEP:
      if (state.abilityEdit) return state;
      return {
        ...state,
        currentStep: Math.min(state.currentStep + 1, state.totalSteps)
      };
      
    case ACTION_TYPES.PREV_STEP:
      if (state.abilityEdit) return state;
      return {
        ...state,
        currentStep: Math.max(state.currentStep - 1, 1)
      };
      
    case ACTION_TYPES.GO_TO_STEP:
      if (state.abilityEdit) return state;
      return {
        ...state,
        currentStep: Math.max(1, Math.min(action.payload, state.totalSteps))
      };
      
    case ACTION_TYPES.VALIDATE_STEP:
      // Validation logic for each step
      let isValid = true;
      const validationErrors = { ...state.validationErrors };
      
      switch (action.payload) {
        case 1: // Basic info
        case 5: // Save readiness (requires creature name)
          if (!state.name || state.name.trim().length === 0) {
            validationErrors.name = 'Name is required';
            isValid = false;
          } else {
            validationErrors.name = null;
          }
          break;
          
        case 2: // Statistics
          // Add validation for stats if needed
          break;
          
        case 3: // Abilities
          // Add validation for abilities if needed
          break;
          
        case 4: // Loot table
          // Add validation for loot table if needed
          break;

        default:
          break;
      }
      
      return {
        ...state,
        isValid,
        validationErrors
      };
      
    case ACTION_TYPES.RESET_WIZARD:
      return {
        ...initialState
      };
      
    case ACTION_TYPES.LOAD_CREATURE: {
      const payload = action.payload || {};
      const hasValidName = !!(payload.name && payload.name.trim().length > 0);
      const loaded = {
        ...initialState,
        ...payload,
        stats: clampCreatureResourceStats({
          ...DEFAULT_STATS,
          ...(payload.stats || {})
        }),
        _authoringKey: `edit_${payload.id}`,
        originalCreatureId: payload.id,
        currentStep: 1,
        isValid: hasValidName,
        validationErrors: {
          ...initialState.validationErrors,
          name: hasValidName ? null : 'Name is required'
        }
      };
      if (loaded.authoredAbility == null) {
        delete loaded.authoredAbility;
      }
      return loaded;
    }
    case ACTION_TYPES.RESUME_DRAFT:
      return action.payload;
      
    case ACTION_TYPES.SET_EDIT_MODE:
      return {
        ...state,
        editMode: action.payload
      };
      
    default:
      return state;
  }
}

// Create contexts
const CreatureWizardStateContext = createContext();
const CreatureWizardDispatchContext = createContext();

// Provider component
// Session-only unfinished editor state. No durable storage, authority or replay queue.
let retainedWizardState = null;
let retainedOwner = null;
const retainedDrafts = new Map();
export const retainedCreatureDraft = key => retainedDrafts.get(key);
export function CreatureWizardProvider({ children }) {
  const owner = useAuthStore(s => s.user?.uid || null);
  const [state, baseDispatch] = useReducer(creatureWizardReducer, owner, currentOwner => {
    if (retainedOwner !== currentOwner) { retainedDrafts.clear(); retainedWizardState = null; retainedOwner = currentOwner; }
    return retainedWizardState || initialState;
  });
  const dispatch = React.useCallback(action => {
    if (action.type === ACTION_TYPES.RESET_WIZARD) retainedDrafts.delete(state._authoringKey);
    baseDispatch(action);
  }, [state._authoringKey]);
  const ownerRef = React.useRef(owner);
  useEffect(() => {
    if (ownerRef.current !== owner) { ownerRef.current = owner; retainedWizardState = null; retainedOwner = owner; retainedDrafts.clear(); dispatch({ type: ACTION_TYPES.RESET_WIZARD }); }
    else {
      retainedOwner = owner; retainedWizardState = state;
      if (state.abilityEdit || state.authoredAbility !== undefined) retainedDrafts.set(state._authoringKey, state);
      else retainedDrafts.delete(state._authoringKey);
    }
  }, [state, owner, dispatch]);
  
  // Validate current step only when step changes (not on every state change)
  useEffect(() => {
    dispatch({ type: ACTION_TYPES.VALIDATE_STEP, payload: state.currentStep });
  }, [state.currentStep, dispatch]);
  
  return (
    <CreatureWizardStateContext.Provider value={state}>
      <CreatureWizardDispatchContext.Provider value={dispatch}>
        {children}
      </CreatureWizardDispatchContext.Provider>
    </CreatureWizardStateContext.Provider>
  );
}

// Custom hooks for accessing the context
export const useCreatureWizard = () => {
  const context = useContext(CreatureWizardStateContext);
  if (context === undefined) {
    throw new Error('useCreatureWizard must be used within a CreatureWizardProvider');
  }
  return context;
};

export const useCreatureWizardDispatch = () => {
  const context = useContext(CreatureWizardDispatchContext);
  if (context === undefined) {
    throw new Error('useCreatureWizardDispatch must be used within a CreatureWizardProvider');
  }
  return context;
};

// Action creators
export const wizardActionCreators = {
  resumeDraft: draft => ({ type: ACTION_TYPES.RESUME_DRAFT, payload: draft }),
  setBasicInfo: (info) => ({
    type: ACTION_TYPES.SET_BASIC_INFO,
    payload: info
  }),
  
  setStats: (stats) => ({
    type: ACTION_TYPES.SET_STATS,
    payload: stats
  }),
  
  setResistances: (resistances) => ({
    type: ACTION_TYPES.SET_RESISTANCES,
    payload: resistances
  }),
  
  setVulnerabilities: (vulnerabilities) => ({
    type: ACTION_TYPES.SET_VULNERABILITIES,
    payload: vulnerabilities
  }),
  
  setTactics: (tactics) => ({
    type: ACTION_TYPES.SET_TACTICS,
    payload: tactics
  }),
  
  addAbility: (ability) => ({
    type: ACTION_TYPES.ADD_ABILITY,
    payload: ability
  }),
  
  updateAbility: (index, ability) => ({
    type: ACTION_TYPES.UPDATE_ABILITY,
    payload: { index, ability }
  }),
  
  removeAbility: (index) => ({
    type: ACTION_TYPES.REMOVE_ABILITY,
    payload: index
  }),
  
  setLootTable: (lootTable) => ({
    type: ACTION_TYPES.SET_LOOT_TABLE,
    payload: lootTable
  }),
  
  addLootItem: (item) => ({
    type: ACTION_TYPES.ADD_LOOT_ITEM,
    payload: item
  }),
  
  updateLootItem: (index, item) => ({
    type: ACTION_TYPES.UPDATE_LOOT_ITEM,
    payload: { index, item }
  }),
  
  removeLootItem: (index) => ({
    type: ACTION_TYPES.REMOVE_LOOT_ITEM,
    payload: index
  }),

  setShopkeeperStatus: (isShopkeeper) => ({
    type: ACTION_TYPES.SET_SHOPKEEPER_STATUS,
    payload: isShopkeeper
  }),

  setShopInfo: (shopInfo) => ({
    type: ACTION_TYPES.SET_SHOP_INFO,
    payload: shopInfo
  }),

  addShopItem: (item) => ({
    type: ACTION_TYPES.ADD_SHOP_ITEM,
    payload: item
  }),

  updateShopItem: (index, item) => ({
    type: ACTION_TYPES.UPDATE_SHOP_ITEM,
    payload: { index, item }
  }),

  removeShopItem: (index) => ({
    type: ACTION_TYPES.REMOVE_SHOP_ITEM,
    payload: index
  }),

  nextStep: () => ({
    type: ACTION_TYPES.NEXT_STEP
  }),
  
  prevStep: () => ({
    type: ACTION_TYPES.PREV_STEP
  }),
  
  goToStep: (step) => ({
    type: ACTION_TYPES.GO_TO_STEP,
    payload: step
  }),
  
  resetWizard: () => ({
    type: ACTION_TYPES.RESET_WIZARD
  }),
  
  loadCreature: (creature) => ({
    type: ACTION_TYPES.LOAD_CREATURE,
    payload: creature
  }),
  
  setEditMode: (isEditMode) => ({
    type: ACTION_TYPES.SET_EDIT_MODE,
    payload: isEditMode
  })
};
