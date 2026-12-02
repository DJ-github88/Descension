import React, { useState, useEffect, useRef } from 'react';
import { useSpellWizardState, useSpellWizardDispatch, actionCreators } from '../../context/spellWizardContext';
import {
 calculateActionPoints,
 calculateManaCost,
 calculateClassResourceCost,
 getResourceDescription
} from '../../core/mechanics/resourceManager';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
 faInfoCircle,
 faExclamationTriangle,
 faGem,
 faBolt,
 faFire,
 faLeaf,
 faMoon,
 faSun,
 faSkull,
 faQuestionCircle,
 faWandMagicSparkles,
 faSnowflake,
 faHeart,
 faRandom,
 faMusic,
 faChevronRight,
 faChevronDown,
 faArrowUp,
 faArrowDown,
 faClock,
 faHourglass,
 faShield,
 faPaw,
 faCrosshairs,
 faBalanceScale,
 faCircleDot,
 faPlusCircle
} from '@fortawesome/free-solid-svg-icons';
import SimpleFormulaHelp from '../common/SimpleFormulaHelp';
import { Form, Card, Alert, Row, Col, Button, Badge } from 'react-bootstrap';
import SpellComponentsSelector from '../common/SpellComponentsSelector';
import StepCompatibilityNotice from '../common/StepCompatibilityNotice';
import { STATES } from '../../utils/executionCompatibility';
import { useWizardCompatibility } from '../../utils/useWizardCompatibility';
import {
 getStep5Descriptors,
 normalizeStep5ClassResourcePatch,
 buildWizardClassResourceDisclosure
} from '../../../../services/classResourceWizardInterface';
import {
 normalizeMaterialComponentRefs,
 normalizeResourceCostMaterialLinks
} from '../../utils/spellMaterialLinks';


const Step5Resources = ({ compatibilityView, compatibilitySubject } = {}) => {
 const state = useSpellWizardState();
 const dispatch = useSpellWizardDispatch();
 const { view: compat } = useWizardCompatibility(
  state,
  compatibilityView ? { subject: compatibilitySubject, view: compatibilityView } : null
 );
 const isResourceBlocker = (compat?.state === STATES.UNSUPPORTED || compat?.state === STATES.BLOCKED) && compat?.stepGuidance?.stepId === 5;
 const compatControlId = isResourceBlocker ? (compat.stepGuidance?.controlId || 'ap-mana-cost') : null;
 const [calculatedResources, setCalculatedResources] = useState(null);
 const [warnings, setWarnings] = useState([]);
 const [showAdvancedOptions, setShowAdvancedOptions] = useState(false);

 // Initialize spell components from state or with defaults. Legacy linked-item records
 // are normalized to B42 Form A (ordered IDs + explicit per-item refs) for editing.
 const normalizedResourceCost = normalizeResourceCostMaterialLinks(state.resourceCost || {});
 const [spellComponents, setSpellComponents] = useState({
  components: normalizedResourceCost?.components || state.components || [],
  materialComponents: normalizedResourceCost?.materialComponents !== undefined ? normalizedResourceCost.materialComponents : (state.materialComponents || ''),
  materialComponentRefs: normalizeMaterialComponentRefs(
   normalizedResourceCost?.materialComponentRefs !== undefined
    ? normalizedResourceCost.materialComponentRefs
    : state.materialComponentRefs
  ),
  materialText: normalizedResourceCost?.materialText !== undefined ? normalizedResourceCost.materialText : (state.materialText || ''),
  verbalText: normalizedResourceCost?.verbalText !== undefined ? normalizedResourceCost.verbalText : (state.verbalText || ''),
  somaticText: normalizedResourceCost?.somaticText !== undefined ? normalizedResourceCost.somaticText : (state.somaticText || '')
 });

 // Initialize resource types and formulas
 const [selectedResources, setSelectedResources] = useState(
  state.resourceCost.resourceTypes || [state.resourceCost.primaryResourceType || 'mana']
 );

 // Action points are now treated as a regular resource type
 const actionPointsSelected = selectedResources.includes('actionPoints') ||
  (state.resourceCost.actionPoints !== undefined && state.resourceCost.actionPoints > 0);

 // Track which resources use formulas
 const [useFormulas, setUseFormulas] = useState(state.resourceCost.useFormulas || {});

 // Track resource values
 const [resourceValues, setResourceValues] = useState(state.resourceCost.resourceValues || {});

 const latestAPEditorValueRef = useRef(null);
 const selectedResourcesRef = useRef(selectedResources);

 // Track resource formulas
 const [resourceFormulas, setResourceFormulas] = useState(state.resourceCost.resourceFormulas || {});

 // Generic A34 30-class resource interface state
 const initialSharedClass = state.resourceCost?.classResource || null;
 const [sharedClassConfig, setSharedClassConfig] = useState(() => ({
  classId: initialSharedClass?.classId || '',
  cost: initialSharedClass?.cost !== undefined ? String(initialSharedClass.cost) : '',
  gain: initialSharedClass?.gain !== undefined ? String(initialSharedClass.gain) : '',
  required: initialSharedClass?.required !== undefined ? String(initialSharedClass.required) : '',
  costsText: Array.isArray(initialSharedClass?.costs) ? initialSharedClass.costs.join(', ') : '',
  gainsText: Array.isArray(initialSharedClass?.gains) ? initialSharedClass.gains.join(', ') : ''
 }));
 const step5Descriptors = getStep5Descriptors({
  mechanicsConfig: state.mechanicsConfig,
  selectedResources
 });
 const activeClassDescriptor = sharedClassConfig.classId
  ? step5Descriptors.find(d => d.classId === sharedClassConfig.classId) || null
  : null;
 const updateSharedClassConfig = (nextPatch) => {
  const next = { ...sharedClassConfig, ...nextPatch };
  setSharedClassConfig(next);
  if (!next.classId) {
   dispatch(actionCreators.updateResourceCost({ classResource: undefined }));
   return;
  }
  const normalized = normalizeStep5ClassResourcePatch(next.classId, next);
  dispatch(actionCreators.updateResourceCost({ classResource: normalized }));
 };
 const sharedClassDisclosure = activeClassDescriptor
  ? buildWizardClassResourceDisclosure({
     resourceCost: {
      ...state.resourceCost,
      classResource: normalizeStep5ClassResourcePatch(activeClassDescriptor.classId, sharedClassConfig)
     },
     mechanicsConfig: state.mechanicsConfig
    }, { classId: activeClassDescriptor.classId })
  : null;

 const isPresentFixedValue = (value) => value !== undefined;
 const isValidFixedAP = (value) =>
  typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value) && value >= 0;
 const getResolvedAPDraft = () => {
  const editorValue = resourceValues.actionPoints;
  const canonicalValue = state.resourceCost?.actionPoints;
  if (selectedResources.includes('actionPoints') && isPresentFixedValue(editorValue)) {
   return { value: editorValue, valid: isValidFixedAP(editorValue), source: 'editor' };
  }
  if (isPresentFixedValue(canonicalValue)) {
   return { value: canonicalValue, valid: isValidFixedAP(canonicalValue), source: 'canonical' };
  }
  return { value: 1, valid: true, source: 'fallback' };
 };
 const apDraft = getResolvedAPDraft();
 const apInputValue = apDraft.valid
  ? apDraft.value
  : (typeof apDraft.value === 'number' && Number.isFinite(apDraft.value) ? apDraft.value : '');
 const hasCommonAPPrice = isPresentFixedValue(resourceValues.actionPoints) ||
  isPresentFixedValue(state.resourceCost?.actionPoints);

 // Track which formula example dropdown is open
 const [openFormulaDropdown, setOpenFormulaDropdown] = useState(null);

 // Track formula help popup state
 const [showFormulaHelp, setShowFormulaHelp] = useState(false);
 const [activeResourceType, setActiveResourceType] = useState(null);

 // Track which class resource category is expanded
 const [expandedCategory, setExpandedCategory] = useState(null);

 // Basic resource types (always visible)
 const basicResourceTypes = [
  { id: 'actionPoints', name: 'Action Points', description: 'Basic action economy', icon: faBolt },
  { id: 'action', name: 'Action', description: 'Spends an action slot', icon: faCrosshairs },
  { id: 'bonus_action', name: 'Bonus Action', description: 'Uses a bonus action', icon: faPlusCircle },
  { id: 'reaction', name: 'Reaction', description: 'Uses your reaction', icon: faShield },
  { id: 'mana', name: 'Mana', description: 'Standard magical energy', icon: faGem },
  { id: 'spell_slot', name: 'Spell Slot', description: 'Consumes a spell slot', icon: faCircleDot, hasLevel: true, levels: [1, 2, 3, 4, 5, 6, 7, 8, 9] },
  { id: 'rage', name: 'Rage', description: 'Built through combat actions', icon: faFire },
  { id: 'energy', name: 'Energy', description: 'Regenerates quickly', icon: faBolt },
  { id: 'focus', name: 'Focus', description: 'Used for precise abilities', icon: faLeaf },
  { id: 'soul_shards', name: 'Soul Shards', description: 'Collected from enemies', icon: faSkull },
  { id: 'holy_power', name: 'Holy Power', description: 'Divine power source', icon: faSun },
  { id: 'astral_power', name: 'Astral Power', description: 'Cosmic energy', icon: faMoon },
 ];

 // Class-specific resource categories (expandable)
 const classResourceCategories = [
  {
   id: 'elemental_spheres',
   name: 'Elemental Spheres',
   description: 'Arcanoneer sphere resources',
   icon: faWandMagicSparkles,
   color: '#9370DB',
   subcategories: [
    { id: 'arcane_sphere', name: 'Arcane Sphere', shortName: 'AS', icon: faWandMagicSparkles, color: '#9370DB' },
    { id: 'holy_sphere', name: 'Holy Sphere', shortName: 'HS', icon: faSun, color: '#FFD700' },
    { id: 'shadow_sphere', name: 'Shadow Sphere', shortName: 'SS', icon: faMoon, color: '#1C1C1C' },
    { id: 'fire_sphere', name: 'Fire Sphere', shortName: 'FS', icon: faFire, color: '#FF4500' },
    { id: 'ice_sphere', name: 'Ice Sphere', shortName: 'IS', icon: faSnowflake, color: '#4169E1' },
    { id: 'nature_sphere', name: 'Nature Sphere', shortName: 'NS', icon: faLeaf, color: '#32CD32' },
    { id: 'healing_sphere', name: 'Viscera Sphere', shortName: 'VIS', icon: faHeart, color: '#8B0000' },
    { id: 'chaos_sphere', name: 'Chaos Sphere', shortName: 'CS', icon: faRandom, color: '#FF00FF' },
   ]
  },
  {
   id: 'berserker_rage_states',
   name: 'Rage States',
   description: 'Berserker rage state requirements',
   icon: faFire,
   color: '#FF4500',
   subcategories: [
    { id: 'rage_state', name: 'Rage State', shortName: 'State', icon: faFire, color: '#FF4500', isStateSelector: true, stateOptions: ['Smoldering', 'Frenzied', 'Primal', 'Carnage', 'Cataclysm', 'Obliteration'] }
   ]
  },
  {
   id: 'chaos_mechanics',
   name: 'Chaos Mechanics',
   description: 'Chaos Weaver mayhem modifiers',
   icon: faRandom,
   color: '#8A2BE2',
   subcategories: [
    { id: 'mayhem_generate', name: 'Mayhem Modifiers Generate', shortName: '+MM', icon: faRandom, color: '#8A2BE2' },
    { id: 'mayhem_spend', name: 'Mayhem Modifiers Spend', shortName: '-MM', icon: faRandom, color: '#8A2BE2' }
   ]
  },
  {
   id: 'fate_mechanics',
   name: 'Fate Mechanics',
   description: 'Fate Weaver token mechanics',
   icon: faRandom,
   color: '#2E86C1',
   subcategories: [
    { id: 'threads_generate', name: 'Threads of Destiny Generate', shortName: '+Threads', icon: faRandom, color: '#9370DB' },
    { id: 'threads_spend', name: 'Threads of Destiny Spend', shortName: '-Threads', icon: faRandom, color: '#9370DB' }
   ]
  },
  {
   id: 'inferno_veil',
   name: 'Inferno Veil',
   description: 'Pyrofiend inferno mechanics',
   icon: faFire,
   color: '#8B0000',
   subcategories: [
    { id: 'inferno_required', name: 'Requires Inferno Level', shortName: 'Required', icon: faFire, color: '#8B0000' },
    { id: 'inferno_ascend', name: 'Ascend Inferno', shortName: 'Ascend', icon: faFire, color: '#FF4500' },
    { id: 'inferno_descend', name: 'Descend Inferno', shortName: 'Descend', icon: faFire, color: '#4169E1' },
   ]
  },
  {
   id: 'musical_notes',
   name: 'Musical Notes',
   description: 'Minstrel chord mechanics',
   icon: faMusic,
   color: '#9370DB',
   subcategories: [
    { id: 'note_i', name: 'I - Tonic', shortName: 'I', icon: faMusic, color: '#DC143C' },
    { id: 'note_ii', name: 'II - Supertonic', shortName: 'II', icon: faMusic, color: '#FF8C00' },
    { id: 'note_iii', name: 'III - Mediant', shortName: 'III', icon: faMusic, color: '#FFD700' },
    { id: 'note_iv', name: 'IV - Subdominant', shortName: 'IV', icon: faMusic, color: '#32CD32' },
    { id: 'note_v', name: 'V - Dominant', shortName: 'V', icon: faMusic, color: '#4169E1' },
    { id: 'note_vi', name: 'VI - Submediant', shortName: 'VI', icon: faMusic, color: '#9370DB' },
    { id: 'note_vii', name: 'VII - Leading Tone', shortName: 'VII', icon: faMusic, color: '#8B008B' },
   ]
  },
  {
   id: 'temporal_mechanics',
   name: 'Temporal Mechanics',
   description: 'Chronarch time manipulation resources',
   icon: faClock,
   color: '#4169E1',
   subcategories: [
    { id: 'time_shard_generate', name: 'Time Shards Generate', shortName: 'Generate', icon: faClock, color: '#4169E1' },
    { id: 'time_shard_cost', name: 'Time Shards Cost', shortName: 'Cost', icon: faHourglass, color: '#4169E1' },
    { id: 'temporal_strain_gain', name: 'Temporal Strain Gain', shortName: 'Gain', icon: faExclamationTriangle, color: '#DC143C' },
    { id: 'temporal_strain_reduce', name: 'Temporal Strain Reduce', shortName: 'Reduce', icon: faHeart, color: '#32CD32' },
   ]
  },
  {
   id: 'devotion',
   name: 'Devotion',
   description: 'Martyr devotion and sacrifice mechanics',
   icon: faHeart,
   color: '#FFD700',
   subcategories: [
    { id: 'devotion_required', name: 'Requires Devotion Level', shortName: 'Required', icon: faHeart, color: '#FFD700' },
    { id: 'devotion_cost', name: 'Devotion Level Cost', shortName: 'Cost', icon: faShield, color: '#FFD700' },
    { id: 'devotion_gain', name: 'Devotion Level Gain', shortName: 'Gain', icon: faArrowUp, color: '#32CD32' },
   ]
  },
  {
   id: 'necrotic_ascension',
   name: 'Necrotic Ascension',
   description: 'Deathcaller blood magic and ascension mechanics',
   icon: faSkull,
   color: '#8B0000',
   subcategories: [
    { id: 'bloodTokens', name: 'Blood Tokens', shortName: 'Blood Tokens', icon: faSkull, color: '#8B0000' },
    { id: 'ascension_required', name: 'Ascension Path Required', shortName: 'Ascension Req', icon: faSkull, color: '#8B0000' },
    { id: 'health', name: 'Health Cost', shortName: 'Health', icon: faHeart, color: '#8B0000' },
   ]
  },
  {
   id: 'dark_resilience_points',
   name: 'Dark Resilience Points',
   description: 'Dreadnaught damage-to-power conversion mechanics',
   icon: faShield,
   color: '#2F4F4F',
   subcategories: [
    { id: 'drp', name: 'Dark Resilience Points', shortName: 'DRP', icon: faShield, color: '#2F4F4F' },
   ]
  },
  {
   id: 'wild_instinct',
   name: 'Wild Instinct',
   description: 'Formbender shapeshifting and primal energy mechanics',
   icon: faPaw,
   color: '#228B22',
   subcategories: [
    { id: 'wild_instinct', name: 'Wild Instinct Cost', shortName: 'WI', icon: faPaw, color: '#228B22' },
    { id: 'wild_instinct_generate', name: 'Wild Instinct Generate', shortName: 'WI Gen', icon: faPaw, color: '#228B22' },
    { id: 'wild_instinct_cost', name: 'Wild Instinct Spend', shortName: 'WI Cost', icon: faPaw, color: '#228B22' },
   ]
  },
  {
   id: 'marks',
    name: 'Apex Marks',
   description: 'Apex tracking and coordination mechanics',
   icon: faCrosshairs,
   color: '#8B4513',
   subcategories: [
    { id: 'marks', name: 'Marks Cost', shortName: 'QM', icon: faCrosshairs, color: '#8B4513' },
    { id: 'quarry_marks_generate', name: 'Marks Generate', shortName: 'QM Gen', icon: faCrosshairs, color: '#8B4513' },
    { id: 'quarry_marks_cost', name: 'Marks Spend', shortName: 'QM Cost', icon: faCrosshairs, color: '#8B4513' },
   ]
  },
  {
   id: 'tension',
   name: 'Tension',
   description: 'Warden justice and retribution mechanics',
   icon: faBalanceScale,
   color: '#8B0000',
   subcategories: [
    { id: 'tension', name: 'Tension Cost', shortName: 'VP', icon: faBalanceScale, color: '#8B0000' },
    { id: 'vengeance_points_generate', name: 'Tension Generate', shortName: 'VP Gen', icon: faBalanceScale, color: '#8B0000' },
    { id: 'vengeance_points_cost', name: 'Tension Spend', shortName: 'VP Cost', icon: faBalanceScale, color: '#8B0000' },
   ]
  }
 ];

 // Combine all resources for backward compatibility
 const resourceTypes = [
  ...basicResourceTypes,
  ...classResourceCategories.flatMap(cat => cat.subcategories.map(sub => ({
   ...sub,
   description: `${cat.description} - ${sub.name}`,
   icon: sub.icon
  })))
 ];

 // Formula examples for different resource types
 const formulaExamples = {
  mana: [
   { name: '20% of max mana', formula: '0.2 * max_mana' },
   { name: '10% of current mana', formula: '0.1 * current_mana' },
   { name: 'Level × 5', formula: 'level * 5' },
   { name: 'Spell power / 2', formula: 'spell_power / 2' }
  ],
  rage: [
   { name: '10 + 5 per level', formula: '10 + (level * 5)' },
   { name: '25% of max rage', formula: '0.25 * max_rage' },
   { name: 'Current health / 10', formula: 'current_health / 10' }
  ],
  energy: [
   { name: '15 + agility / 2', formula: '15 + (agility / 2)' },
   { name: '40 - haste%', formula: '40 - haste_percent' }
  ],
  focus: [
   { name: '30 + target distance / 2', formula: '30 + (target_distance / 2)' },
   { name: '15 * targets_hit', formula: '15 * targets_hit' }
  ],
  soul_shards: [
   { name: 'Random 1-3 shards', formula: '1d3' },
   { name: '1 + crit_chance / 25', formula: '1 + (crit_chance / 25)' }
  ],
  holy_power: [
   { name: 'Enemies within 10yd / 2', formula: 'enemies_nearby / 2' },
   { name: 'Healing done / 1000', formula: 'healing_done / 1000' }
  ],
  astral_power: [
   { name: 'Time of day factor', formula: 'time_factor * 20' },
   { name: 'Nature damage taken / 5', formula: 'nature_damage_taken / 5' }
  ]
 };

 // Helper function to get appropriate hint text for each resource type
 const getResourceHintText = (resourceType, level) => {
  switch (resourceType) {
   case 'inferno_required':
    return 'Minimum Inferno Veil level required to cast (0-9)';
   case 'inferno_ascend':
    return 'How many Inferno levels to gain when casting (usually 1-3)';
   case 'inferno_descend':
    return 'How many Inferno levels to lose when casting (usually 1-3)';
   case 'arcane_sphere':
   case 'holy_sphere':
   case 'shadow_sphere':
   case 'fire_sphere':
   case 'ice_sphere':
   case 'nature_sphere':
   case 'healing_sphere':
   case 'chaos_sphere':
    return 'Number of spheres consumed (usually 1-3)';
   case 'time_shard_generate':
    return 'Number of Time Shards generated by basic spells (usually 1-2)';
   case 'time_shard_cost':
    return 'Number of Time Shards consumed for Temporal Flux abilities (usually 2-6)';
   case 'temporal_strain_gain':
    return 'Amount of Temporal Strain gained when casting Flux abilities (usually 1-5)';
   case 'temporal_strain_reduce':
    return 'Amount of Temporal Strain reduced by cleansing spells (usually 1-3)';
   case 'devotion_required':
    return 'Minimum Devotion Level required to cast (0-6)';
   case 'devotion_cost':
    return 'Number of Devotion Levels consumed for amplified spells (usually 1-5)';
   case 'devotion_gain':
    return 'Number of Devotion Levels gained (through self-damage or sacrifice effects)';
   case 'mayhem_generate':
    return 'Mayhem Modifiers generated (use fixed value or dice formula like 2d4)';
   case 'mayhem_spend':
    return 'Mayhem Modifiers consumed when casting (fixed value)';
   case 'threads_generate':
    return 'Threads generated from failures/negative outcomes (e.g., 1 or 2, or formula)';
   case 'threads_spend':
    return 'Threads spent to manipulate cards (usually 1-8 depending on spell)';
   case 'bloodTokens':
    return 'Number of Blood Tokens that can be spent on this spell (0-20, generates +1d6 damage each)';
   case 'ascension_required':
    return 'Ascension Path required to cast (e.g., "shrouded_veil", "crimson_pact", "spectral_command")';
   case 'health':
    return 'Health cost formula (e.g., "1d6", "2d8", "level * 3")';
   case 'drp':
    return 'Dark Resilience Points cost (0-50, generated from damage taken at 1 DRP per 5 damage)';
   case 'wild_instinct':
    return 'Wild Instinct cost (0-15, spent on form abilities and transformations)';
   case 'wild_instinct_generate':
    return 'Wild Instinct generated from form-specific actions (usually 1-3 WI)';
   case 'wild_instinct_cost':
    return 'Wild Instinct spent on abilities (1-5 WI depending on spell tier)';
   case 'marks':
    return 'Marks cost (0-10, spent on companion commands and glaive enhancements)';
   case 'quarry_marks_generate':
    return 'Marks generated from successful attacks (usually 1-2 QM per hit)';
   case 'quarry_marks_cost':
    return 'Marks spent on abilities (1-5 QM depending on effect)';
   case 'tension':
    return 'Tension cost (0-10, spent on vengeance abilities and transformations)';
   case 'vengeance_points_generate':
    return 'Tension generated from attacks and evasions (usually 1-2 VP)';
   case 'vengeance_points_cost':
    return 'Tension spent on abilities (1-10 VP depending on power)';
   default:
    return `Suggested cost for level ${level}: ${level * 5}-${level * 10}`;
  }
 };

 // Helper function to get appropriate header text for each resource type
 const getResourceHeaderText = (resourceInfo) => {
  // For Inferno resources, the name already includes the full description
  if (resourceInfo.id.startsWith('inferno_')) {
   return resourceInfo.name;
  }
  // For sphere resources, the name already includes the full description
  if (resourceInfo.id.endsWith('_sphere')) {
   return resourceInfo.name;
  }
  // For other resources, append "Cost"
  return `${resourceInfo.name} Cost`;
 };

 // Calculate base resources on component mount and when relevant state changes
 useEffect(() => {
  const baseCalculation = {
   actionPoints: selectedResources.includes('actionPoints') ? calculateActionPoints(state) : 0,
   mana: calculateManaCost(state),
   classResource: state.resourceCost.primaryResourceType ?
    calculateClassResourceCost(state, state.resourceCost.primaryResourceType) : 0
  };

  setCalculatedResources(baseCalculation);

  // Check for potential balance issues
  const newWarnings = validateResourceConfiguration(state, baseCalculation);
  setWarnings(newWarnings);
 }, [
  selectedResources,
  state.effectTypes,
  state.spellType,
  state.level,
  state.typeConfig,
  state.targetingConfig,
  state.durationConfig,
  state.resourceCost.primaryResourceType
 ]);

 // Save resource configuration when it changes
 useEffect(() => {
  const resolvedAP = getResolvedAPDraft();
  const resourceCostPatch = {
   resourceTypes: selectedResources,
   resourceValues: resourceValues,
   resourceFormulas: resourceFormulas,
   useFormulas: useFormulas
  };
  if (resolvedAP.valid) {
   resourceCostPatch.actionPoints = resolvedAP.value;
  }

  dispatch(actionCreators.updateResourceCost(resourceCostPatch));
 }, [selectedResources, resourceValues, resourceFormulas, useFormulas]);

 // Handler for resource type selection
 const handleResourceTypeToggle = (resourceType) => {
  const currentResources = selectedResourcesRef.current;
  let updatedResources;
  let updatedResourceValues = { ...resourceValues };

  if (currentResources.includes(resourceType)) {
   // Remove if already selected
   updatedResources = currentResources.filter(type => type !== resourceType);

   // Also remove the resource value when deselected
   delete updatedResourceValues[resourceType];
   setResourceValues(updatedResourceValues);

   // Remove formula settings for this resource
   const updatedUseFormulas = { ...useFormulas };
   delete updatedUseFormulas[resourceType];
   setUseFormulas(updatedUseFormulas);

   const updatedResourceFormulas = { ...resourceFormulas };
   delete updatedResourceFormulas[resourceType];
   setResourceFormulas(updatedResourceFormulas);
  } else {
   // Add if not selected
   updatedResources = [...currentResources, resourceType];

   // Initialize the resource value if it doesn't exist
   if (resourceType === 'actionPoints') {
    const pendingEditorValue = latestAPEditorValueRef.current;
    if (pendingEditorValue !== null) {
     updatedResourceValues.actionPoints = pendingEditorValue;
    } else if (updatedResourceValues.actionPoints === undefined) {
     const canonicalActionPoints = state.resourceCost?.actionPoints;
     updatedResourceValues.actionPoints =
      canonicalActionPoints !== undefined ? canonicalActionPoints : 1;
    }
   } else if (!updatedResourceValues[resourceType]) {
    updatedResourceValues[resourceType] = 1; // Default value
   }
   setResourceValues(updatedResourceValues);
  }

  selectedResourcesRef.current = updatedResources;

  const apCommitPatch = resourceType === 'actionPoints' &&
   latestAPEditorValueRef.current !== null &&
   isValidFixedAP(latestAPEditorValueRef.current)
   ? { actionPoints: latestAPEditorValueRef.current }
   : {};

  // Allow having no resources selected
  // Update primary resource type for backward compatibility if resources exist
  if (updatedResources.length > 0) {
   dispatch(actionCreators.updateResourceCost({
    primaryResourceType: updatedResources[0],
    resourceValues: updatedResourceValues,
    ...apCommitPatch
   }));
  } else {
   dispatch(actionCreators.updateResourceCost({
    primaryResourceType: null,
    resourceValues: updatedResourceValues,
    ...apCommitPatch
   }));
  }

  setSelectedResources(updatedResources);
 };

 // Handler for resource value changes
 const handleResourceValueChange = (resourceType, value) => {
  const newValue = parseInt(value, 10) || 0;
  if (resourceType === 'actionPoints') {
   latestAPEditorValueRef.current = newValue;
  }
  setResourceValues(prev => ({
   ...prev,
   [resourceType]: newValue
  }));
 };

 // Handler for formula toggle
 const handleFormulaToggle = (resourceType) => {
  const nextUse = !useFormulas[resourceType];
  setUseFormulas({
   ...useFormulas,
   [resourceType]: nextUse
  });
  if (!nextUse && Object.prototype.hasOwnProperty.call(resourceFormulas, resourceType)) {
   const nextFormulas = { ...resourceFormulas };
   delete nextFormulas[resourceType];
   setResourceFormulas(nextFormulas);
  }
 };

 // Handler for formula changes
 const handleFormulaChange = (resourceType, formula) => {
  setResourceFormulas({
   ...resourceFormulas,
   [resourceType]: formula
  });
 };

 // Handler for formula example selection
 const handleFormulaExampleSelect = (resourceType, formula) => {
  setResourceFormulas({
   ...resourceFormulas,
   [resourceType]: formula
  });
  setOpenFormulaDropdown(null);
 };

 // Toggle formula example dropdown
 const toggleFormulaDropdown = (resourceType) => {
  setOpenFormulaDropdown(openFormulaDropdown === resourceType ? null : resourceType);
 };

 // Open formula help popup
 const openFormulaHelp = (resourceType) => {
  setActiveResourceType(resourceType);
  setShowFormulaHelp(true);
 };

 // Handler for action points toggle - now uses regular resource toggle
 const handleActionPointsToggle = () => {
  handleResourceTypeToggle('actionPoints');
 };

 // Handler for resource cost adjustments
 const handleResourceCostChange = (resourceType, event) => {
  const value = parseInt(event.target.value, 10) || 0;

  dispatch(actionCreators.updateResourceCost({
   [resourceType]: value
  }));
 };

 // Handler for spell components change
 const handleComponentsChange = ({ components, materialComponents, materialComponentRefs, materialText, verbalText, somaticText }) => {
  const active = Array.isArray(components) ? components : [];
  const rawMaterialText = materialText !== undefined ? materialText : spellComponents.materialText;
  const cleanField = (enabled, value) => (enabled && typeof value === 'string' && value.trim() !== '' ? value : undefined);
  const nextMaterialComponents = cleanField(active.includes('material'), materialComponents);
  const nextMaterialComponentRefs = active.includes('material')
   ? normalizeMaterialComponentRefs(materialComponentRefs)
   : undefined;
  const nextMaterialText = cleanField(active.includes('material'), rawMaterialText);
  const nextVerbalText = cleanField(active.includes('verbal'), verbalText);
  const nextSomaticText = cleanField(active.includes('somatic'), somaticText);

  const updated = {
   components: active,
   materialComponents: nextMaterialComponents ?? '',
   materialComponentRefs: nextMaterialComponentRefs,
   materialText: nextMaterialText ?? '',
   verbalText: nextVerbalText ?? '',
   somaticText: nextSomaticText ?? ''
  };
  setSpellComponents(updated);

  dispatch(actionCreators.updateResourceCost({
   components: active,
   materialComponents: nextMaterialComponents,
   materialComponentRefs: nextMaterialComponentRefs,
   materialText: nextMaterialText,
   verbalText: nextVerbalText,
   somaticText: nextSomaticText
  }));
 };

 // Validate resource configuration and return warnings
 const validateResourceConfiguration = (state, resources) => {
  const warnings = [];

  // Check if spell has no resource costs
  if (selectedResources.length === 0 && !hasCommonAPPrice) {
   warnings.push('This spell has no resource costs. It can be cast freely without limitations.');
  }

  // Check for potentially unbalanced resource configurations
  if (selectedResources.includes('actionPoints') && resources.actionPoints > 3) {
   warnings.push('This spell has a high action point cost. Consider if it should be split into multiple abilities.');
  }

  if (selectedResources.includes('mana') && state.level && resources.mana > state.level * 15) {
   warnings.push('The mana cost is very high for this spell level. This might make the spell inefficient to cast.');
  }

  if (selectedResources.includes('mana') && state.level && resources.mana < state.level * 3 && state.level > 3) {
   warnings.push('The mana cost seems too low for a spell of this level.');
  }

  return warnings;
 };

 // Get the current resource cost or default value
 const getCurrentResourceCost = (type) => {
  if (type === 'actionPoints') {
   return state.resourceCost.actionPoints !== undefined ?
    state.resourceCost.actionPoints :
    (calculatedResources ? calculatedResources.actionPoints : 1);
  }

  if (type === 'mana') {
   return state.resourceCost.mana !== undefined ?
    state.resourceCost.mana :
    (calculatedResources ? calculatedResources.mana : 0);
  }

  if (type === 'classResource') {
   return state.resourceCost.classResourceCost !== undefined ?
    state.resourceCost.classResourceCost :
    (calculatedResources ? calculatedResources.classResource : 0);
  }

  return 0;
 };

 // Get resource icon based on resource type
 const getResourceIcon = (resourceType) => {
  switch(resourceType) {
   case 'mana': return faGem;
   case 'rage': return faFire;
   case 'energy': return faBolt;
   case 'focus': return faLeaf;
   case 'soul_shards': return faSkull;
   case 'holy_power': return faSun;
   case 'astral_power': return faMoon;
   default: return faGem;
  }
 };

 return (
  <div className="resources-container">
   {/* Formula Help Popup */}
   <SimpleFormulaHelp
    show={showFormulaHelp}
    onClose={() => setShowFormulaHelp(false)}
    resourceType={activeResourceType}
   />

   {/* Resource Summary */}
   <div className="resource-summary">
    <div className="resource-summary-header">
     <h3>Resource Summary</h3>
    </div>
    <div className="resource-summary-body">
     {/* Show message when no resources are selected */}
     {selectedResources.length === 0 && (
      <div className="resource-cost-item free-spell">
       <div className="resource-icon action">
        <FontAwesomeIcon icon={faInfoCircle} />
       </div>
       <div className="resource-cost-details">
        <div className="resource-cost-label">
         {hasCommonAPPrice ? 'No Additional Costs' : 'Free Spell'}
        </div>
        <div className="resource-cost-value">
         {hasCommonAPPrice
          ? 'No additional resource costs selected'
          : 'This spell has no resource costs'}
        </div>
       </div>
      </div>
     )}

     {/* Selected Resources */}
     {selectedResources.map(resourceType => {
      const resourceInfo = resourceTypes.find(r => r.id === resourceType);
      if (!resourceInfo) return null;

      return (
       <div key={resourceType} className="resource-cost-item">
        <div className={`resource-icon ${resourceType}`}>
         <FontAwesomeIcon icon={resourceInfo.icon} />
        </div>
        <div className="resource-cost-details">
         <div className="resource-cost-label">{resourceInfo.name}</div>
         <div className="resource-cost-value">
          {resourceType === 'rage_state' ? (
           <span className="state-text">{resourceValues[resourceType] || 'Select State'}</span>
          ) : useFormulas[resourceType] ? (
           <span className="formula-text">{resourceFormulas[resourceType] || 'Formula'}</span>
          ) : resourceType === 'actionPoints' ? (
           apDraft.valid ? (
            apDraft.value
           ) : (
            <span className="invalid-resource-value">
             {String(apDraft.value)}{' '}
             <span className="invalid-resource-value-note">(invalid)</span>
            </span>
           )
          ) : (
           resourceValues[resourceType] ||
           (resourceType === 'mana' ? calculatedResources?.mana || 0 :
            resourceType === state.resourceCost.primaryResourceType ? calculatedResources?.classResource || 0 : 1)
          )}
         </div>
        </div>
       </div>
      );
     })}
    </div>
   </div>

   {/* Warnings */}
   {warnings.length > 0 && (
    <div className="resource-warnings">
     <div className="resource-warnings-header">
      <FontAwesomeIcon icon={faExclamationTriangle} /> Potential Issues
     </div>
     <ul className="resource-warnings-list">
      {warnings.map((warning, index) => (
       <li key={index}>{warning}</li>
      ))}
     </ul>
    </div>
   )}

   {/* Basic Resource Configuration */}
   <div className="resource-config-section">
    <h3 className="resource-config-title">
     <FontAwesomeIcon icon={faGem} /> Resource Configuration
    </h3>

    <div className="resource-config-grid">
     {/* Resource Types */}
     <div className="resource-card">
      <div className="resource-card-header">
       <h4>Resource Types</h4>
       <div className="resource-card-subtitle">Select resources for your spell (or none for free spells)</div>
      </div>
      <div className="resource-card-body">
       <div className="resource-type-options" data-compat-anchor="resource-types" tabIndex={-1}>
        {compatControlId === 'resource-types' && <StepCompatibilityNotice view={compat} />}
        {/* Basic Resources */}
        {basicResourceTypes.map(resource => (
         <div
          key={resource.id}
          className={`resource-type-option ${selectedResources.includes(resource.id) ? 'selected' : ''}`}
          onClick={() => handleResourceTypeToggle(resource.id)}
          title={resource.description}
         >
          <div className="resource-type-icon">
           <FontAwesomeIcon icon={resource.icon} />
          </div>
          <div className="resource-type-name">{resource.name}</div>
         </div>
        ))}

        {/* Class Resource Categories (Expandable) */}
         {state.mechanicsConfig?.hunterFlow?.enabled && (
          <p role="note">Flow is a stage, not a cost or gain. Configure the printed bonus in Mechanics. Only Quick Draw has a reviewed combat action.</p>
         )}
         {classResourceCategories.filter(category => !state.mechanicsConfig?.hunterFlow?.enabled || category.subcategories.some(sub => selectedResources.includes(sub.id))).map(category => (
         <div key={category.id} className="resource-category-container">
          <div
           className={`resource-type-option category ${expandedCategory === category.id ? 'expanded' : ''}`}
           onClick={() => setExpandedCategory(expandedCategory === category.id ? null : category.id)}
           title={category.description}
          >
           <div className="resource-type-icon" style={{ color: category.color }}>
            <FontAwesomeIcon icon={category.icon} />
           </div>
           <div className="resource-type-name">{category.name}</div>
           <div className="category-expand-icon">
            <FontAwesomeIcon icon={expandedCategory === category.id ? faChevronDown : faChevronRight} />
           </div>
          </div>

          {/* Subcategory Panel */}
          {expandedCategory === category.id && (
           <div className="resource-subcategory-panel">
             {category.subcategories.filter(sub => !state.mechanicsConfig?.hunterFlow?.enabled || selectedResources.includes(sub.id)).map(sub => (
             <div
              key={sub.id}
              className={`resource-subcategory-option ${selectedResources.includes(sub.id) ? 'selected' : ''}`}
              onClick={() => handleResourceTypeToggle(sub.id)}
              title={sub.name}
             >
              <div className={`resource-type-icon small ${sub.id === 'note_ii' ? 'smaller-icon' : ''}`} style={{ color: sub.color }}>
               <FontAwesomeIcon icon={sub.icon} />
              </div>
              <div className="resource-type-name">{sub.shortName}</div>
             </div>
            ))}
           </div>
          )}
         </div>
        ))}
       </div>

       {/* Generic 30-Class Resource Execution & Wizard Interface (A34) */}
       <section className="class-resource-shared-section" data-compat-anchor="class-resource" tabIndex={-1} aria-label="Class Resource System (30-Class Shared Interface)" style={{ marginTop: 12, padding: 12, border: '1px solid #8a7456', borderRadius: 4 }}>
        {compatControlId === 'class-resource' && <StepCompatibilityNotice view={compat} />}
        <label style={{ display: 'grid', gap: 4, fontWeight: 600 }}>
         <span>Class Resource System (30-Class Shared Interface)</span>
         <select
          aria-label="Class Resource System"
          value={sharedClassConfig.classId}
          onChange={(e) => updateSharedClassConfig({
           classId: e.target.value,
           cost: '',
           gain: '',
           required: '',
           costsText: '',
           gainsText: ''
          })}
         >
          <option value="">None (standard AP / Mana only)</option>
          {step5Descriptors.map(desc => (
           <option key={desc.classId} value={desc.classId}>
            {desc.className} — {desc.label} ({desc.signed ? 'Signed' : 'Cataloged / Manual'})
           </option>
          ))}
         </select>
        </label>

        {activeClassDescriptor && (
         <div style={{ display: 'grid', gap: 8, marginTop: 10 }}>
          <div style={{ fontSize: '0.85rem' }}>
           <strong>{activeClassDescriptor.label}</strong> ({activeClassDescriptor.domain}) · {activeClassDescriptor.signed ? 'Signed execution runtime' : 'Cataloged — manual pending A35–A37 sign-off'} · Bounds {activeClassDescriptor.floors?.min ?? 0}–{activeClassDescriptor.caps?.max ?? '?'}
          </div>
          <p style={{ margin: 0, fontSize: '0.85rem' }}>{activeClassDescriptor.note}</p>

          {(activeClassDescriptor.step5.mode === 'gauge' || activeClassDescriptor.step5.mode === 'pool') && (
           <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            {activeClassDescriptor.step5.supportsCost && (
             <label style={{ display: 'grid', gap: 4 }}>
              <span>Class Resource Cost</span>
              <input
               aria-label="Class Resource Cost"
               type="number"
               min={0}
               max={activeClassDescriptor.caps?.max ?? 999}
               value={sharedClassConfig.cost}
               onChange={(e) => updateSharedClassConfig({ cost: e.target.value })}
              />
             </label>
            )}
            {activeClassDescriptor.step5.supportsGain && (
             <label style={{ display: 'grid', gap: 4 }}>
              <span>Class Resource Gain</span>
              <input
               aria-label="Class Resource Gain"
               type="number"
               min={0}
               max={activeClassDescriptor.caps?.max ?? 999}
               value={sharedClassConfig.gain}
               onChange={(e) => updateSharedClassConfig({ gain: e.target.value })}
              />
             </label>
            )}
            {activeClassDescriptor.step5.supportsRequired && (
             <label style={{ display: 'grid', gap: 4 }}>
              <span>Class Resource Required</span>
              <input
               aria-label="Class Resource Required"
               type="number"
               min={0}
               max={activeClassDescriptor.caps?.max ?? 999}
               value={sharedClassConfig.required}
               onChange={(e) => updateSharedClassConfig({ required: e.target.value })}
              />
             </label>
            )}
           </div>
          )}

          {(activeClassDescriptor.step5.mode === 'typed-pool' || activeClassDescriptor.step5.mode === 'typed-counts') && (
           <div style={{ display: 'grid', gap: 8 }}>
            {Array.isArray(activeClassDescriptor.step5.vocabulary) && activeClassDescriptor.step5.vocabulary.length > 0 && (
             <div style={{ fontSize: '0.8rem', opacity: 0.85 }}>
              Allowed tokens: {activeClassDescriptor.step5.vocabulary.join(', ')}
             </div>
            )}
            <label style={{ display: 'grid', gap: 4 }}>
             <span>Costs (comma-separated)</span>
             <input
              aria-label="Class Resource Costs"
              type="text"
              value={sharedClassConfig.costsText}
              placeholder={activeClassDescriptor.step5.vocabulary?.slice(0, 2).join(', ') || ''}
              onChange={(e) => updateSharedClassConfig({ costsText: e.target.value })}
             />
            </label>
            <label style={{ display: 'grid', gap: 4 }}>
             <span>Gains (comma-separated)</span>
             <input
              aria-label="Class Resource Gains"
              type="text"
              value={sharedClassConfig.gainsText}
              placeholder={activeClassDescriptor.step5.vocabulary?.slice(2, 3).join(', ') || ''}
              onChange={(e) => updateSharedClassConfig({ gainsText: e.target.value })}
             />
            </label>
           </div>
          )}

          {sharedClassDisclosure && (
           <div role="note" aria-label="Class resource disclosure" style={{ fontSize: '0.82rem', padding: 8, background: 'rgba(0,0,0,0.04)', borderRadius: 4 }}>
            <div>{sharedClassDisclosure.playerDisclosure}</div>
            <div>{sharedClassDisclosure.gmDisclosure}</div>
            <div>{sharedClassDisclosure.privacySummary}</div>
            <div>{sharedClassDisclosure.reason}</div>
           </div>
          )}
         </div>
        )}
       </section>

       {/* Resource Cost Configuration */}
       <div
        data-compat-anchor={compatControlId === 'resource-formulas' ? 'resource-formulas' : 'ap-mana-cost'}
        tabIndex={-1}
       >
       {(compatControlId === 'ap-mana-cost' || compatControlId === 'resource-formulas') && (
        <StepCompatibilityNotice view={compat} />
       )}
       {selectedResources.map(resourceType => {
        const resourceInfo = resourceTypes.find(r => r.id === resourceType);
        if (!resourceInfo) return null;

        return (
         <div key={resourceType} className="resource-cost-config">
          <div className="resource-cost-header">
           <div className="resource-type-icon small">
            <FontAwesomeIcon icon={resourceInfo.icon} />
           </div>
           <div className="resource-type-name">{getResourceHeaderText(resourceInfo)}</div>
           <div className="formula-controls">
            <button
             type="button"
             className="formula-help-btn"
             onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              openFormulaHelp(resourceType);
             }}
             title="View formula variables and examples"
            >
             <FontAwesomeIcon icon={faQuestionCircle} />
            </button>
            <button
             className={`formula-toggle-btn ${useFormulas[resourceType] ? 'active' : ''}`}
             onClick={() => handleFormulaToggle(resourceType)}
            >
             {useFormulas[resourceType] ? 'Using Formula' : 'Fixed Value'}
            </button>
           </div>
          </div>

          {useFormulas[resourceType] ? (
           <div className="formula-input-container">
            <input
             type="text"
             className="formula-input"
             value={resourceFormulas[resourceType] || ''}
             onChange={(e) => handleFormulaChange(resourceType, e.target.value)}
             placeholder="Enter formula (e.g., level * 5)"
            />
            <div className="formula-examples">
             <button
              className="formula-examples-btn"
              onClick={() => toggleFormulaDropdown(resourceType)}
             >
              Examples
             </button>
             {openFormulaDropdown === resourceType && (
              <div className="formula-examples-dropdown">
               {formulaExamples[resourceType]?.map((example, index) => (
                <div
                 key={index}
                 className="formula-example-item"
                 onClick={() => handleFormulaExampleSelect(resourceType, example.formula)}
                >
                 <div className="formula-example-name">{example.name}</div>
                 <div className="formula-example-code">{example.formula}</div>
                </div>
               ))}
              </div>
             )}
            </div>
           </div>
          ) : (
           <div className="resource-input-group">
            {/* Rage state selector */}
            {resourceType === 'rage_state' ? (
             <div className="rage-state-selector">
              <select
               className="resource-input"
               value={resourceValues[resourceType] || ''}
               onChange={(e) => handleResourceValueChange(resourceType, e.target.value)}
              >
               <option value="">Select Rage State</option>
               <option value="Smoldering">Smoldering (0-20 Rage)</option>
               <option value="Frenzied">Frenzied (21-40 Rage)</option>
               <option value="Primal">Primal (41-60 Rage)</option>
               <option value="Carnage">Carnage (61-80 Rage)</option>
               <option value="Cataclysm">Cataclysm (81-100 Rage)</option>
               <option value="Obliteration">Obliteration (101+ Rage)</option>
              </select>
             </div>
            ) : /* Spell slot level selector */
            resourceType === 'spell_slot' ? (
             <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              <select
               className="resource-input"
               value={resourceValues['spell_slot_level'] || 1}
               onChange={(e) => {
                const newValues = { ...resourceValues };
                newValues['spell_slot_level'] = parseInt(e.target.value);
                setResourceValues(newValues);
               }}
               style={{ width: '120px' }}
              >
               {[1,2,3,4,5,6,7,8,9].map(lvl => (
                <option key={lvl} value={lvl}>Level {lvl}</option>
               ))}
              </select>
              <span style={{ color: '#8b6f47', fontSize: '13px' }}>x</span>
              <input
               type="number"
               min="1"
               className="resource-input"
               style={{ width: '70px' }}
               value={resourceValues[resourceType] || 1}
               onChange={(e) => handleResourceValueChange(resourceType, e.target.value)}
              />
             </div>
            ) : /* Musical notes use +/- toggle instead of number input */
            resourceType.startsWith('note_') ? (
             <div className="musical-note-toggle-group">
              <button
               type="button"
               className={`musical-note-toggle ${(resourceValues[resourceType] || 0) > 0 ? 'active' : ''}`}
               onClick={() => handleResourceValueChange(resourceType, Math.abs(resourceValues[resourceType] || 1))}
               title="Generate this note"
              >
               <FontAwesomeIcon icon={faArrowUp} /> Generate
              </button>
              <button
               type="button"
               className={`musical-note-toggle ${(resourceValues[resourceType] || 0) < 0 ? 'active' : ''}`}
               onClick={() => handleResourceValueChange(resourceType, -Math.abs(resourceValues[resourceType] || 1))}
               title="Consume this note"
              >
               <FontAwesomeIcon icon={faArrowDown} /> Consume
              </button>
              <input
               type="number"
               min="1"
               className="resource-input small"
               value={Math.abs(resourceValues[resourceType] || 1)}
               onChange={(e) => {
                const absValue = Math.abs(parseInt(e.target.value) || 1);
                const currentValue = resourceValues[resourceType] || 1;
                const newValue = currentValue < 0 ? -absValue : absValue;
                handleResourceValueChange(resourceType, newValue);
               }}
               title="Number of notes"
              />
             </div>
            ) : (
             <input
              type="number"
              min="0"
              className="resource-input"
              value={resourceType === 'actionPoints' ? apInputValue : (resourceValues[resourceType] || 0)}
              onChange={(e) => handleResourceValueChange(resourceType, e.target.value)}
             />
            )}
            <div className="resource-input-hint">
             {getResourceHintText(resourceType, state.level || 1)}
            </div>
           </div>
          )}
         </div>
        );
       })}
       </div>
      </div>
     </div>

     {/* Spell Components */}
     <div className="resource-card" data-compat-anchor="components" tabIndex={-1}>
      <div className="resource-card-header">
       <h4>Spell Components</h4>
       <div className="resource-card-subtitle">Select physical requirements for casting this spell</div>
      </div>
      <div className="resource-card-body">
       {compatControlId === 'components' && <StepCompatibilityNotice view={compat} />}
               {((Array.isArray(spellComponents.components) && spellComponents.components.length > 0) ||
         Boolean(spellComponents.materialComponents && String(spellComponents.materialComponents).trim()) ||
         Boolean(Array.isArray(spellComponents.materialComponentRefs) && spellComponents.materialComponentRefs.length > 0)) && (
         <div
          role="note"
          className="vsm-material-resolution-notice"
          data-testid="step5-material-rule-note"
          style={{
           marginBottom: '12px',
           padding: '8px 12px',
           borderRadius: '6px',
           border: '1px solid rgba(139, 111, 71, 0.35)',
           background: 'rgba(139, 111, 71, 0.08)',
           fontSize: '12.5px',
           lineHeight: 1.45
          }}
         >
          <FontAwesomeIcon icon={faInfoCircle} />{' '}
          <strong>Linked material rule (INT-40):</strong> a <strong>Reusable focus</strong> must be owned at approval and at cast and stays owned. A <strong>Consumed ingredient</strong> is checked at approval and deducted atomically with AP, mana, class payment, and effects. Owned counts and payment are server-authoritative.
          {!state.catalogueSource && (
           <div style={{ marginTop: '8px' }}>
            <button
             type="button"
             className="spell-wizard-button secondary"
             onClick={() => handleComponentsChange({
              components: [],
              materialComponents: '',
              materialComponentRefs: undefined,
              materialText: '',
              verbalText: '',
              somaticText: ''
             })}
            >
             Clear all casting components &amp; notes from this copy
            </button>
           </div>
          )}
         </div>
        )}
        <SpellComponentsSelector
         components={spellComponents.components}
         materialComponents={spellComponents.materialComponents}
         materialComponentRefs={spellComponents.materialComponentRefs}
         materialText={spellComponents.materialText}
         verbalText={spellComponents.verbalText}
         somaticText={spellComponents.somaticText}
         onChange={handleComponentsChange}
        />
      </div>
     </div>
    </div>
   </div>


  </div>
 );
};

export default Step5Resources;
