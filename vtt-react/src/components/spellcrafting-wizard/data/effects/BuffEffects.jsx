import React, { useState, useEffect } from 'react';
import ReactDOM from 'react-dom';
import CleanStatusEffectConfigPopup from './CleanStatusEffectConfigPopup';
import DiceFormulaExamples from '../../components/tooltips/DiceFormulaExamples';
import SpellSelector from '../../components/common/SpellSelector';
import { getAbilityIconUrl } from '../../../../utils/assetManager';

// Pathfinder styles imported via main.css

// Import data from utility files
import {
  BUFF_DURATIONS,
  BUFF_STACKING_RULES
} from '../../core/data/buffTypes';

import {
  BUFF_DEBUFF_STAT_MODIFIERS,
  PRIMARY_STAT_MODIFIERS,
  SECONDARY_STAT_MODIFIERS,
  DAMAGE_TYPE_MODIFIERS,
  RESISTANCE_MODIFIERS,
  UTILITY_STAT_MODIFIERS
} from '../../core/data/statModifier';

// Status effects with local icons
const STATUS_EFFECTS = [
  {
    id: 'combat_advantage',
    name: 'Combat Advantage',
    description: 'Gain advantage on specific combat rolls',
    icon: 'Utility/Empowered Warrior',
    category: 'combat',
    hasAdvancedConfig: true,
    options: [
      {
        id: 'attack_rolls',
        name: 'Attack Advantage',
        description: 'Gain advantage on attack rolls',
        icon: 'Piercing/Focused Arrow Shot'
      },
      {
        id: 'damage_rolls',
        name: 'Damage Advantage',
        description: 'Gain advantage on damage rolls for specific damage types',
        icon: 'Fire/Flame Burst',
        hasAdvancedConfig: true
      },
      {
        id: 'healing_rolls',
        name: 'Healing Advantage',
        description: 'Gain advantage on healing rolls',
        icon: 'Radiant/Radiant Bolt',
        hasAdvancedConfig: true
      },
      {
        id: 'saving_throws',
        name: 'Defensive Stance',
        description: 'Gain advantage on saving throws',
        icon: 'Radiant/Radiant Golden Shield'
      },
      {
        id: 'initiative',
        name: 'Combat Readiness',
        description: 'Gain advantage on initiative rolls',
        icon: 'Piercing/On the Mark'
      }
    ]
  },
  {
    id: 'skill_mastery',
    name: 'Skill Mastery',
    description: 'Gain advantage on specific skill checks',
    icon: 'Utility/Hide',
    category: 'skills',
    options: [
      {
        id: 'physical',
        name: 'Physical Prowess',
        description: 'Gain advantage on Strength and Agility checks',
        icon: 'Slashing/Sword Pierce'
      },
      {
        id: 'mental',
        name: 'Mental Acuity',
        description: 'Gain advantage on Intelligence and Wisdom checks',
        icon: 'Utility/Ornate Staff'
      },
      {
        id: 'social',
        name: 'Social Grace',
        description: 'Gain advantage on Charisma checks',
        icon: 'Social/Social'
      }
    ]
  },
  {
    id: 'empower_next',
    name: 'Empower Next',
    description: 'Enhance the power of your next action',
    icon: 'Arcane/Spellcasting Aura',
    category: 'empowerment',
    options: [
      {
        id: 'spell',
        name: 'Spell Surge',
        description: 'Your next spell deals maximum damage',
        icon: 'Fire/Swirling Fireball'
      },
      {
        id: 'heal',
        name: 'Healing Surge',
        description: 'Your next healing spell heals for maximum value',
        icon: 'Radiant/Radiant Bolt'
      },
      {
        id: 'weapon',
        name: 'Weapon Surge',
        description: 'Your next weapon attack deals maximum damage',
        icon: 'Slashing/Sword Pierce'
      }
    ]
  },
  {
    id: 'damage_shield',
    name: 'Damage Shield',
    description: 'The next X hits against you deal reduced damage',
    icon: 'Radiant/Radiant Golden Shield',
    category: 'protection',
    options: [
      {
        id: 'physical',
        name: 'Physical Shield',
        description: 'Reduce physical damage from the next 3 hits by 50%',
        icon: 'Utility/Shield'
      },
      {
        id: 'magical',
        name: 'Spell Shield',
        description: 'Reduce magical damage from the next 3 hits by 50%',
        icon: 'Utility/Watchful Eye'
      },
      {
        id: 'complete',
        name: 'Complete Shield',
        description: 'Reduce all damage from the next 2 hits by 75%',
        icon: 'Utility/Shield'
      }
    ]
  },

  {
    id: 'haste',
    name: 'Haste',
    description: 'Increase speed and reaction time',
    icon: 'Utility/Speed Boot',
    category: 'mobility',
    options: [
      {
        id: 'movement',
        name: 'Swift Movement',
        description: 'Increase movement speed',
        icon: 'Utility/Speed Boot'
      },
      {
        id: 'action',
        name: 'Quick Action',
        description: 'Gain additional action points',
        icon: 'Utility/Dash'
      },
      {
        id: 'reaction',
        name: 'Fast Reactions',
        description: 'Gain additional reaction per round',
        icon: 'Utility/Overlords Command'
      }
    ]
  },
  {
    id: 'elemental_infusion',
    name: 'Elemental Infusion',
    description: 'Infuse attacks with elemental energy',
    icon: 'Fire/Enveloping Fire',
    category: 'empowerment',
    options: [
      {
        id: 'ember',
        name: 'Fire Infusion',
        description: 'Attacks deal additional ember damage',
        icon: 'Fire/Flame Burst'
      },
      {
        id: 'rime',
        name: 'Frost Infusion',
        description: 'Attacks deal additional rime damage and slow targets',
        icon: 'Frost/Frozen in Ice'
      },
      {
        id: 'storm',
        name: 'Lightning Infusion',
        description: 'Attacks deal additional storm damage and may jump to nearby targets',
        icon: 'Lightning/Lightning Bolt'
      }
    ]
  },
  {
    id: 'invisibility',
    name: 'Invisibility',
    description: 'Become difficult or impossible to see',
    icon: 'Utility/Hide',
    category: 'stealth',
    options: [
      {
        id: 'partial',
        name: 'Camouflage',
        description: 'Advantage on stealth checks, disadvantage on attacks against you',
        icon: 'Utility/Hide'
      },
      {
        id: 'complete',
        name: 'Complete Invisibility',
        description: 'Become invisible until you attack or cast a spell',
        icon: 'Arcane/Revealing Steps'
      },
      {
        id: 'greater',
        name: 'Greater Invisibility',
        description: 'Remain invisible even when attacking',
        icon: 'Arcane/Channeling Stance'
      }
    ]
  },
  {
    id: 'inspiration',
    name: 'Inspiration',
    description: 'Gain creative insight and mental clarity',
    icon: 'Radiant/Radiant Divinity',
    category: 'mental',
    options: [
      {
        id: 'focus',
        name: 'Mental Focus',
        description: 'Advantage on concentration checks for spells',
        icon: 'Psychic/Focused Mind'
      },
      {
        id: 'insight',
        name: 'Tactical Insight',
        description: 'Gain advantage on tactics and strategy checks',
        icon: 'Radiant/Radiant Aura'
      },
      {
        id: 'creativity',
        name: 'Creative Surge',
        description: 'Gain advantage on creative and artistic checks',
        icon: 'Utility/Ornate Staff'
      }
    ]
  },

  {
    id: 'luck',
    name: 'Luck',
    description: 'Improve your fortune and chance of success',
    icon: 'Utility/Glowing Shard',
    category: 'fortune',
    options: [
      {
        id: 'minor',
        name: 'Lucky Break',
        description: 'Reroll one failed roll',
        icon: 'Utility/Utility'
      },
      {
        id: 'major',
        name: 'Fortune\'s Favor',
        description: 'Reroll any number of failed rolls during the duration',
        icon: 'Utility/Glowing Shard'
      },
      {
        id: 'fate',
        name: 'Fate\'s Hand',
        description: 'Choose the result of one roll instead of rolling',
        icon: 'Utility/Glowing Shard'
      }
    ]
  },
  {
    id: 'lifelink',
    name: 'Lifelink',
    description: 'Create a sympathetic bond that transfers resources between entities',
    icon: 'Necrotic/Drain Soul',
    category: 'vampiric',
    hasAdvancedConfig: true,
    options: [
      {
        id: 'hp_to_hp',
        name: 'Health Link',
        description: 'Transfer health between entities',
        icon: 'Necrotic/Drain Soul'
      },
      {
        id: 'mana_to_mana',
        name: 'Mana Link',
        description: 'Transfer mana between entities',
        icon: 'Arcane/Orb Manipulation'
      },
      {
        id: 'hp_to_mana',
        name: 'Life to Mana',
        description: 'Convert health to mana',
        icon: 'Necrotic/Drain Soul'
      },
      {
        id: 'mana_to_hp',
        name: 'Mana to Life',
        description: 'Convert mana to health',
        icon: 'Radiant/Divine Illumination'
      },
      {
        id: 'damage_to_healing',
        name: 'Damage to Healing',
        description: 'Convert damage dealt to healing',
        icon: 'Necrotic/Drain Soul'
      },
      {
        id: 'healing_to_damage',
        name: 'Healing to Damage',
        description: 'Convert healing done to bonus damage',
        icon: 'Necrotic/Blood Skull'
      }
    ]
  }
];

// Category icons
const CATEGORY_ICONS = {
  combat: 'Slashing/Sword Pierce',
  skills: 'Utility/Ornate Staff',
  empowerment: 'Arcane/Magical Sword',
  protection: 'Utility/Shield',
  mobility: 'Utility/Speed Boot',
  stealth: 'Utility/Hide',
  mental: 'Psychic/Focused Mind',
  fortune: 'Utility/Glowing Shard',
  vampiric: 'Necrotic/Drain Soul',
  all: 'Utility/Utility'
};

// Stacking rules with their descriptions and icons
const STACKING_RULES = [
  { id: 'exclusive', name: 'Exclusive', description: 'Only one buff of this type can be active at once', icon: 'Utility/Glowing Shard' },
  { id: 'highestValue', name: 'Highest Value', description: 'Multiple buffs of same type use the highest value only', icon: 'Utility/Glowing Shard' },
  { id: 'additive', name: 'Additive', description: 'Multiple buffs add their values together', icon: 'Utility/Glowing Shard' },
  { id: 'multiplicative', name: 'Multiplicative', description: 'Percentage-based effects multiply with each other', icon: 'Utility/Glowing Shard' },
  { id: 'selfStacking', name: 'Self-Stacking', description: 'Designed to accumulate multiple stacks of the same buff', icon: 'Utility/Glowing Shard' }
];

// Duration types
const DURATION_TYPES = [
  { id: 'rounds', name: 'Rounds', description: 'Combat rounds (approx. 6 seconds each)', icon: 'Utility/Utility' },
  { id: 'minutes', name: 'Minutes', description: 'Real-time minutes', icon: 'Utility/Utility' },
  { id: 'hours', name: 'Hours', description: 'Real-time hours', icon: 'Utility/Utility' }
];

// Level icons
const LEVEL_ICONS = {
  minor: 'Utility/Glowing Shard',
  moderate: 'Utility/Glowing Shard',
  major: 'Utility/Glowing Shard'
};

// Stat categories for tabs
const STAT_CATEGORIES = {
  primary: 'Primary Stats',
  secondary: 'Secondary Stats',
  combat: 'Combat Stats',
  damage: 'Damage Types',
  resistance: 'Resistances',
  utility: 'Utility'
};

const BuffEffects = ({ state, dispatch, actionCreators }) => {
  // Initialize Pathfinder tooltips


  const [selectedStatCategory, setSelectedStatCategory] = useState('primary');
  const [selectedStatusCategory, setSelectedStatusCategory] = useState('all');
  const [statPreview, setStatPreview] = useState(null);
  const [statusEffectPreview, setStatusEffectPreview] = useState(null);
  const [showDiceExamples, setShowDiceExamples] = useState(false);

  // State for tooltip
  const [showTooltip, setShowTooltip] = useState(false);
  const [tooltipContent, setTooltipContent] = useState(null);
  const [mousePos, setMousePos] = useState({ x: 0, y: 0 });

  // State for the status effect configuration popup
  const [configPopupOpen, setConfigPopupOpen] = useState(false);
  const [selectedStatusEffect, setSelectedStatusEffect] = useState(null);

  // Default buff configuration
  const EXPLICIT_PRISM_TIMINGS = ['gm_manual', 'target_turn_start', 'target_turn_end'];
  const defaultBuffConfig = {
    label: '',
    duration: 1, // Legacy field
    durationValue: 1,
    durationType: 'rounds',
    durationUnit: 'rounds',
    restType: 'short',
    canBeDispelled: true,
    concentrationRequired: false,
    stackingRule: 'replace',
    maxStacks: 1,
    magnitude: 2,
    magnitudeType: 'flat',
    statModifiers: [],
    statusEffects: [],
    isProgressive: false,
    progressiveStages: []
  };

  // Initialize buff configuration with defaults
  const [buffConfig, setBuffConfig] = useState(state.buffConfig || defaultBuffConfig);

  useEffect(() => {
    // Initialize default buff configuration if not already set
    if (!buffConfig) {
      setBuffConfig(defaultBuffConfig);
      return; // Don't sync to global state yet, wait for next render
    }

    // Only sync with global state if buffConfig is valid
    dispatch(actionCreators.updateBuffConfig(buffConfig));
    if (EXPLICIT_PRISM_TIMINGS.includes(buffConfig.durationType)) {
      dispatch(actionCreators.updateDurationConfig({ durationType: 'instant', durationValue: 0, durationUnit: 'instant' }));
    }
  }, [buffConfig, dispatch]);



  // Update buff configuration state (global settings)
  const updateBuffConfig = (key, value) => {
    setBuffConfig(prev => {
      const next = {
        ...prev,
        [key]: value
      };

      // Keep durationType and durationUnit in sync
      if (key === 'durationType') {
        if (value === 'turns' || value === 'rounds' || EXPLICIT_PRISM_TIMINGS.includes(value)) {
          next.durationUnit = value;
          if ((value === 'target_turn_start' || value === 'target_turn_end') &&
              (!Number.isInteger(next.durationValue) || next.durationValue < 1 || next.durationValue > 10)) {
            next.durationValue = 1;
            next.duration = 1;
          }
        } else if (value === 'time') {
          next.durationUnit = next.durationUnit || 'minutes';
        } else if (value === 'permanent') {
          next.durationUnit = 'permanent';
        }
      }
      if (key === 'durationUnit') {
        next.durationType = next.durationType || value;
      }
      if (key === 'durationValue') {
        next.duration = value; // Legacy field
      }

      return next;
    });

    if (!['durationType', 'durationUnit', 'durationValue', 'duration'].includes(key)) return;
    const projectedType = key === 'durationType' ? value : buffConfig.durationType;
    if (!EXPLICIT_PRISM_TIMINGS.includes(projectedType)) {
      const projectedUnit = key === 'durationUnit'
        ? value
        : (projectedType === 'time' ? (buffConfig.durationUnit || 'minutes') : projectedType);
      const projectedVal = key === 'durationValue' ? value : (key === 'duration' ? value : (buffConfig.durationValue || buffConfig.duration || 1));
      dispatch(actionCreators.updateDurationConfig({
        durationType: projectedType || projectedUnit || 'rounds',
        durationUnit: projectedUnit || projectedType || 'rounds',
        durationValue: projectedVal
      }));
    }
  };

  // Show tooltip on hover
  const handleMouseEnter = (effect, e) => {
    // Check if this effect is selected/configured
    const isSelected = buffConfig.statusEffects?.some(e => e.id === effect.id);
    const selectedEffect = isSelected ? buffConfig.statusEffects.find(e => e.id === effect.id) : null;

    // Create Pathfinder style tooltip content
    const tooltipContent = (
      <div className="pathfinder-tooltip">
        <div className="pathfinder-tooltip-header">
          <img
            src={getIconUrl(effect.icon)}
            alt={effect.name}
            className="pathfinder-tooltip-icon"
          />
          <span className="pathfinder-tooltip-title">{effect.name}</span>
        </div>

        <div className="pathfinder-tooltip-body">
          <div className="pathfinder-tooltip-description">
            {effect.description}
          </div>

          {/* Show configured options if this effect is selected */}
          {isSelected && (
            <div className="pathfinder-tooltip-section">
              <div className="pathfinder-tooltip-section-header">Current Configuration</div>

              {selectedEffect.option && effect.options && (
                <div className="pathfinder-tooltip-option">
                  <span className="pathfinder-tooltip-label">Option:</span> {
                    effect.options.find(o => o.id === selectedEffect.option)?.name || 'None'
                  }
                  {effect.options.find(o => o.id === selectedEffect.option)?.description && (
                    <div className="pathfinder-tooltip-meta" style={{ marginTop: 2, opacity: 0.85 }}>
                      {effect.options.find(o => o.id === selectedEffect.option).description}
                    </div>
                  )}
                </div>
              )}

              {selectedEffect.level && (
                <div className="pathfinder-tooltip-option">
                  <span className="pathfinder-tooltip-label">Level:</span> {selectedEffect.level.charAt(0).toUpperCase() + selectedEffect.level.slice(1)}
                </div>
              )}

              {selectedEffect.option && selectedEffect.level && (() => {
                const desc = getEffectDescription(effect.id, selectedEffect.option, selectedEffect.level);
                return desc && desc !== effect.description ? (
                  <div className="pathfinder-tooltip-meta" style={{ marginTop: 4, fontStyle: 'italic', opacity: 0.9 }}>
                    {desc}
                  </div>
                ) : null;
              })()}

              {/* Show lifelink specific configuration */}
              {effect.id === 'lifelink' && (
                <>
                  {selectedEffect.direction && (
                    <div className="pathfinder-tooltip-option">
                      <span className="pathfinder-tooltip-label">Direction:</span> {
                        selectedEffect.direction === 'caster_to_target' ? 'Caster to Target' :
                        selectedEffect.direction === 'target_to_caster' ? 'Target to Caster' :
                        'Bidirectional'
                      }
                    </div>
                  )}

                  {selectedEffect.sourceResource && selectedEffect.targetResource && (
                    <div className="pathfinder-tooltip-option">
                      <span className="pathfinder-tooltip-label">Resources:</span> {
                        `${selectedEffect.sourceResource} → ${selectedEffect.targetResource}`
                      }
                    </div>
                  )}

                  {selectedEffect.calculationType && (
                    <div className="pathfinder-tooltip-option">
                      <span className="pathfinder-tooltip-label">Calculation:</span> {
                        selectedEffect.calculationType === 'percentage' ? `${selectedEffect.conversionRate || 25}%` :
                        selectedEffect.calculationType === 'fixed' ? `Fixed (${selectedEffect.fixedAmount || 5})` :
                        selectedEffect.calculationType === 'dice' ? `${selectedEffect.diceCount || 1}${selectedEffect.diceType || 'd6'}` :
                        `${selectedEffect.diceCount || 1}${selectedEffect.diceType || 'd6'} per ${selectedEffect.perAmount || 5}`
                      }
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* Status effect available options (only show if not selected) */}
          {!isSelected && effect.options && (
            <div className="pathfinder-tooltip-section">
              <div className="pathfinder-tooltip-section-header">Available Options</div>
              {effect.options.slice(0, 3).map((option, index) => (
                <div key={index} className="pathfinder-tooltip-option">
                  <span className="pathfinder-tooltip-label">{option.name}:</span> {option.description}
                </div>
              ))}
              {effect.options.length > 3 && (
                <div className="pathfinder-tooltip-more">
                  ...and {effect.options.length - 3} more options
                </div>
              )}
            </div>
          )}

          {/* Duration information for status effects */}
          {effect.category && ['combat', 'mental', 'physical', 'sensory', 'magical'].includes(effect.category) && (
            <div className="pathfinder-tooltip-section">
              <div className="pathfinder-tooltip-meta">
                <span className="pathfinder-tooltip-label">Duration:</span> Varies based on spell power
              </div>
              <div className="pathfinder-tooltip-meta">
                <span className="pathfinder-tooltip-label">Type:</span> {effect.category.charAt(0).toUpperCase() + effect.category.slice(1)} Effect
              </div>
            </div>
          )}
        </div>
      </div>
    );

    // Store the tooltip data
    setTooltipContent(tooltipContent);
    setShowTooltip(true);
    // Update position using client coordinates for fixed positioning
    setMousePos({ x: e.clientX, y: e.clientY });
  };

  const handleMouseLeave = () => {
    setShowTooltip(false);
  };

  // Track mouse position during hover
  const handleMouseMove = (e) => {
    if (showTooltip) {
      // Use clientX/Y for fixed positioning relative to the viewport
      setMousePos({ x: e.clientX, y: e.clientY });
    }
  };

  // Helper function to get icon URL
  const getIconUrl = (iconName) => {
    if (!iconName || typeof iconName !== 'string') return '';
    try {
      return getAbilityIconUrl(iconName);
    } catch (e) {
      return '';
    }
  };

  // Fallback icon for broken image loads
  const handleIconError = (e) => {
    e.target.onerror = null;
    e.target.src = getIconUrl('Arcane/Abstract Rune');
  };

  // Get resistance scaling options
  const getResistanceScalingOptions = (resistanceType) => {
    if (resistanceType === 'absorption') {
      // Absorption uses flat numbers and dice formulas
      return [
        { value: 5, label: '5 points', description: 'Absorbs 5 damage until depleted' },
        { value: 10, label: '10 points', description: 'Absorbs 10 damage until depleted' },
        { value: 15, label: '15 points', description: 'Absorbs 15 damage until depleted' },
        { value: 20, label: '20 points', description: 'Absorbs 20 damage until depleted' },
        { value: 25, label: '25 points', description: 'Absorbs 25 damage until depleted' },
        { value: 50, label: '50 points', description: 'Absorbs 50 damage until depleted' },
        { value: '1d4', label: '1d4 points', description: 'Absorbs 1d4 damage (rolled when applied)' },
        { value: '1d6', label: '1d6 points', description: 'Absorbs 1d6 damage (rolled when applied)' },
        { value: '1d8', label: '1d8 points', description: 'Absorbs 1d8 damage (rolled when applied)' },
        { value: '1d10', label: '1d10 points', description: 'Absorbs 1d10 damage (rolled when applied)' },
        { value: '1d12', label: '1d12 points', description: 'Absorbs 1d12 damage (rolled when applied)' },
        { value: '1d20', label: '1d20 points', description: 'Absorbs 1d20 damage (rolled when applied)' },
        { value: '2d6', label: '2d6 points', description: 'Absorbs 2d6 damage (rolled when applied)' },
        { value: '3d6', label: '3d6 points', description: 'Absorbs 3d6 damage (rolled when applied)' },
        { value: 'custom', label: 'Custom Formula', description: 'Enter custom dice formula (e.g., 2d6+3, 1d4+STR)' }
      ];
    } else {
      // Standard resistance uses percentage-based options with healing conversion
      return [
        // Healing conversion (negative percentages)
        { value: -200, label: 'Vampiric', description: 'Heals for 200% of damage (-200%)', multiplier: -2.0, color: '#e91e63' },
        { value: -100, label: 'Absorbing', description: 'Heals for 100% of damage (-100%)', multiplier: -1.0, color: '#9c27b0' },
        { value: -50, label: 'Draining', description: 'Heals for 50% of damage (-50%)', multiplier: -0.5, color: '#673ab7' },
        { value: -25, label: 'Siphoning', description: 'Heals for 25% of damage (-25%)', multiplier: -0.25, color: '#3f51b5' },

        // Standard resistance levels
        { value: 0, label: 'Immune', description: 'Takes no damage (0%)', multiplier: 0.0, color: '#4caf50' },
        { value: 50, label: 'Resistant', description: 'Takes half damage (50%)', multiplier: 0.5, color: '#8bc34a' },
        { value: 75, label: 'Guarded', description: 'Takes reduced damage (75%)', multiplier: 0.75, color: '#cddc39' },
        { value: 125, label: 'Susceptible', description: 'Takes increased damage (125%)', multiplier: 1.25, color: '#ff9800' },
        { value: 150, label: 'Exposed', description: 'Takes much more damage (150%)', multiplier: 1.5, color: '#ff5722' },
        { value: 200, label: 'Vulnerable', description: 'Takes double damage (200%)', multiplier: 2.0, color: '#f44336' }
      ];
    }
  };

  // Get CSS class name for resistance level
  const getResistanceLevelClass = (value) => {
    if (value === null || value === undefined || value === 'none') return 'none';

    // Handle string values (resistance level names)
    if (typeof value === 'string') {
      return value.toLowerCase();
    }

    // Handle numeric values
    switch (value) {
      case -200: return 'vampiric';
      case -100: return 'absorbing';
      case -50: return 'draining';
      case -25: return 'siphoning';
      case 0: return 'immune';
      case 50: return 'resistant';
      case 75: return 'guarded';
      case 125: return 'susceptible';
      case 150: return 'exposed';
      case 200: return 'vulnerable';
      default: return 'none';
    }
  };

  // Get stat modifiers by category
  const getStatModifiersByCategory = (category) => {
    // Define primary stat modifiers with an All option
    const PRIMARY_STAT_MODIFIERS_EXTENDED = [
      { id: 'all_primary_stats', name: 'All Primary Stats', icon: 'Radiant/Divine Blessing', description: 'Increases all primary attributes', category: 'primary' },
      ...PRIMARY_STAT_MODIFIERS
    ];

    // Define damage type modifiers with an All option
    const DAMAGE_TYPE_MODIFIERS_EXTENDED = [
      { id: 'all_spell_damage', name: 'All Spell Damage', icon: 'Fire/Flame Burst', description: 'Increases damage for all spell types', category: 'damage' },
      ...DAMAGE_TYPE_MODIFIERS
    ];

    // Define resistance modifiers with new scaling system
    const RESISTANCE_MODIFIERS = [
      { id: 'damage_reduction', name: 'Flat Damage Reduction', icon: 'Utility/Shield', description: 'Reduces incoming damage by a flat integer (+1 to +20)', category: 'resistance', resistanceType: 'flat_dr' },
      { id: 'all_resistances', name: 'All Resistances', icon: 'Radiant/Radiant Golden Shield', description: 'Modifies resistance to all damage types', category: 'resistance', resistanceType: 'general' },
      { id: 'physical_resistance', name: 'Physical Resistance', icon: 'Utility/Shield', description: 'Modifies resistance to physical damage', category: 'resistance', resistanceType: 'standard' },
      { id: 'ember_resistance', name: 'Ember Resistance', icon: 'Fire/Flame Shield', description: 'Modifies resistance to ember damage', category: 'resistance', resistanceType: 'standard' },
      { id: 'rime_resistance', name: 'Rime Resistance', icon: 'Frost/Frozen in Ice', description: 'Modifies resistance to rime damage', category: 'resistance', resistanceType: 'standard' },
      { id: 'storm_resistance', name: 'Storm Resistance', icon: 'Lightning/Lightning Shield', description: 'Modifies resistance to storm damage', category: 'resistance', resistanceType: 'standard' },
      { id: 'arcane_resistance', name: 'Arcane Resistance', icon: 'Arcane/Conjure Elements', description: 'Modifies resistance to arcane damage', category: 'resistance', resistanceType: 'standard' },
      { id: 'primal_resistance', name: 'Primal Resistance', icon: 'Nature/Amplified Senses', description: 'Modifies resistance to primal damage', category: 'resistance', resistanceType: 'standard' },
      { id: 'blight_resistance', name: 'Blight Resistance', icon: 'Necrotic/Bloody Eyes', description: 'Modifies resistance to blight damage', category: 'resistance', resistanceType: 'standard' },
      { id: 'wyrd_resistance', name: 'Wyrd Resistance', icon: 'Psychic/Brain Psionics', description: 'Modifies resistance to wyrd damage', category: 'resistance', resistanceType: 'standard' },

      // Absorption types - use flat numbers for all damage types
      { id: 'damage_absorption', name: 'All Damage Absorption', icon: 'Arcane/Empowering Growth', description: 'Absorbs a fixed amount of all damage', category: 'resistance', resistanceType: 'absorption' },
      { id: 'physical_absorption', name: 'Physical Absorption', icon: 'Utility/Shield', description: 'Absorbs a fixed amount of physical damage', category: 'resistance', resistanceType: 'absorption' },
      { id: 'ember_absorption', name: 'Ember Absorption', icon: 'Fire/Flame Shield', description: 'Absorbs a fixed amount of ember damage', category: 'resistance', resistanceType: 'absorption' },
      { id: 'rime_absorption', name: 'Rime Absorption', icon: 'Frost/Frozen in Ice', description: 'Absorbs a fixed amount of rime damage', category: 'resistance', resistanceType: 'absorption' },
      { id: 'storm_absorption', name: 'Storm Absorption', icon: 'Lightning/Lightning Shield', description: 'Absorbs a fixed amount of storm damage', category: 'resistance', resistanceType: 'absorption' },
      { id: 'arcane_absorption', name: 'Arcane Absorption', icon: 'Arcane/Conjure Elements', description: 'Absorbs a fixed amount of arcane damage', category: 'resistance', resistanceType: 'absorption' },
      { id: 'primal_absorption', name: 'Primal Absorption', icon: 'Nature/Amplified Senses', description: 'Absorbs a fixed amount of primal damage', category: 'resistance', resistanceType: 'absorption' },
      { id: 'blight_absorption', name: 'Blight Absorption', icon: 'Necrotic/Bloody Eyes', description: 'Absorbs a fixed amount of blight damage', category: 'resistance', resistanceType: 'absorption' },
      { id: 'wyrd_absorption', name: 'Wyrd Absorption', icon: 'Psychic/Brain Psionics', description: 'Absorbs a fixed amount of wyrd damage', category: 'resistance', resistanceType: 'absorption' },
      { id: 'magical_absorption', name: 'Magical Absorption', icon: 'Arcane/Ebon Blaze', description: 'Absorbs a fixed amount of magical damage', category: 'resistance', resistanceType: 'absorption' }
    ];

    // Define secondary stat modifiers to include healing received
    const SECONDARY_STAT_MODIFIERS_EXTENDED = [
      ...SECONDARY_STAT_MODIFIERS,
      { id: 'healing_received', name: 'Healing Received', icon: 'Healing/Heart Ripple', description: 'Increases effectiveness of healing received', category: 'secondary' }
    ];

    // Define utility modifiers
    const UTILITY_STAT_MODIFIERS = [
      { id: 'movement_speed', name: 'Movement Speed', icon: 'Utility/Speed Boot', description: 'Increases movement speed', category: 'utility' },
      { id: 'carrying_capacity', name: 'Carrying Capacity', icon: 'Utility/Utility', description: 'Increases maximum weight you can carry', category: 'utility' },
      { id: 'swim_speed', name: 'Swim Speed', icon: 'Utility/Utility', description: 'Increases swimming speed', category: 'utility' },

      { id: 'mana_cost_reduction', name: 'Mana Cost Reduction', icon: 'Arcane/Enchanted Sword', description: 'Reduces mana cost of abilities', category: 'utility' },
      { id: 'vision_range', name: 'Vision Range', icon: 'Utility/Watchful Eye', description: 'Increases distance at which you can see clearly', category: 'utility' }
    ];

    switch (category) {
      case 'primary':
        return PRIMARY_STAT_MODIFIERS_EXTENDED;
      case 'secondary':
        return SECONDARY_STAT_MODIFIERS_EXTENDED;
      case 'combat':
        return BUFF_DEBUFF_STAT_MODIFIERS.filter(stat => stat.category === 'combat');
      case 'damage':
        return DAMAGE_TYPE_MODIFIERS_EXTENDED;
      case 'resistance':
        return RESISTANCE_MODIFIERS;
      case 'utility':
        return UTILITY_STAT_MODIFIERS;
      default:
        return PRIMARY_STAT_MODIFIERS;
    }
  };

  // Function to render the dynamic stat indicator badge
  const renderStatIndicator = (stat) => {
    const selectedStat = buffConfig.statModifiers?.find(modifier => modifier.id === stat.id);

    if (!selectedStat) return null;

    let valueDisplay;
    if (typeof selectedStat.magnitude === 'string') {
      // It's a dice formula
      valueDisplay = selectedStat.magnitude;
    } else {
      // It's a number
      const sign = selectedStat.magnitude >= 0 ? '+' : '';
      valueDisplay = selectedStat.magnitudeType === 'percentage'
        ? `${sign}${selectedStat.magnitude}%`
        : `${sign}${selectedStat.magnitude}`;
    }

    return (
      <div className={`stat-indicator ${typeof selectedStat.magnitude === 'string' ? 'formula' : (selectedStat.magnitude < 0 ? 'negative' : 'positive')}`}>
        {valueDisplay}
      </div>
    );
  };

  // Add a stat modifier
  const addStatModifier = (stat) => {
    const existingModifiers = [...(buffConfig.statModifiers || [])];
    const defaultMag = stat.id === 'damage_reduction'
      ? 3
      : stat.id === 'movement_speed'
        ? 10
        : (buffConfig.magnitude || 2);
    const defaultMagType = (stat.id === 'damage_reduction' || stat.id === 'movement_speed')
      ? 'flat'
      : (buffConfig.magnitudeType || 'flat');

    // Add the new modifier with its own magnitude and magnitudeType
    existingModifiers.push({
      ...stat,
      magnitude: defaultMag,
      magnitudeType: defaultMagType
    });

    const newConfig = {
      ...buffConfig,
      statModifiers: existingModifiers
    };
    setBuffConfig(newConfig);
    dispatch(actionCreators.updateBuffConfig(newConfig));
  };

  // Update an existing stat modifier's magnitude
  const updateStatModifierValue = (statId, magnitude) => {
    // Handle both numeric values and dice formula strings
    const updatedModifiers = buffConfig.statModifiers.map(mod => {
      if (mod.id === statId) {
        return {
          ...mod,
          magnitude
        };
      }
      return mod;
    });

    const newConfig = {
      ...buffConfig,
      statModifiers: updatedModifiers
    };
    setBuffConfig(newConfig);
    dispatch(actionCreators.updateBuffConfig(newConfig));
  };

  // Update an existing stat modifier's magnitude type
  const updateStatModifierType = (statId, magnitudeType) => {
    const updatedModifiers = buffConfig.statModifiers.map(mod => {
      if (mod.id === statId) {
        return {
          ...mod,
          magnitudeType
        };
      }
      return mod;
    });

    const newConfig = {
      ...buffConfig,
      statModifiers: updatedModifiers
    };
    setBuffConfig(newConfig);
    dispatch(actionCreators.updateBuffConfig(newConfig));
  };

  // Update an entire stat modifier object (for resistance dropdowns)
  const updateStatModifier = (statId, updatedStat) => {
    const updatedModifiers = buffConfig.statModifiers.map(mod => {
      if (mod.id === statId) {
        return updatedStat;
      }
      return mod;
    });

    const newConfig = {
      ...buffConfig,
      statModifiers: updatedModifiers
    };
    setBuffConfig(newConfig);
    dispatch(actionCreators.updateBuffConfig(newConfig));
  };

  // Remove stat modifier from buff
  const removeStatModifier = (statId) => {
    if (!statId) return;

    const statModifiers = buffConfig.statModifiers || [];
    const newStatModifiers = statModifiers.filter(mod => mod.id !== statId);
    const newConfig = {
      ...buffConfig,
      statModifiers: newStatModifiers
    };
    setBuffConfig(newConfig);
    dispatch(actionCreators.updateBuffConfig(newConfig));
  };

  // Add status effect to buff
  const addStatusEffect = (effect) => {
    if (!effect) return;

    const statusEffects = buffConfig.statusEffects || [];
    const exists = statusEffects.some(e => e.id === effect.id);

    if (!exists) {
      // Get default configuration for this buff effect
      const getDefaultBuffConfig = (effectId) => {
        const defaults = {
          'inspired': {
            option: 'bardic',
            inspirationDie: 'd6',
            usesPerDuration: 1,
            appliesTo: 'any',
            durationType: 'until_used',
            canBeDispelled: true
          },
          'blessed': {
            option: 'protection',
            bonusType: 'flat',
            rollBonus: 2,
            bonusDie: 'd4',
            affectsAttacks: true,
            affectsSaves: true,
            affectsSkills: false,
            durationType: 'rounds',
            durationValue: 10,
            canBeDispelled: true
          },
          'resistance': {
            option: 'elemental',
            damageTypes: ['ember'],
            resistanceValue: '50',
            absorptionAmount: '',
            durationType: 'rounds',
            durationValue: 10,
            canStack: false
          },
          'haste': {
            option: 'movement',
            speedBonus: '50',
            extraActions: '1',
            castingReduction: '50',
            duration: 10,
            hasLethargy: false
          },
          'invisible': {
            option: 'full',
            durationType: 'rounds',
            durationValue: 10,
            canBeDispelled: true
          },
          'flying': {
            option: 'wings',
            durationType: 'rounds',
            durationValue: 10,
            canBeDispelled: true
          },
          'advantage_attack': {
            option: 'all',
            durationType: 'rounds',
            durationValue: 10,
            canBeDispelled: true
          },
          'saving_throw_advantage': {
            option: 'all',
            durationType: 'rounds',
            durationValue: 10,
            canBeDispelled: true
          },
          'damage_resistance': {
            option: 'physical',
            resistancePercent: 50,
            durationType: 'rounds',
            durationValue: 10
          },
          'lifesteal': {
            option: 'percent',
            lifestealPercent: 25,
            durationType: 'rounds',
            durationValue: 10
          }
        };
        return defaults[effectId] || {};
      };

      // Include essential properties with default configuration values
      const newStatusEffect = {
        id: effect.id,
        name: effect.name,
        category: effect.category,
        icon: effect.icon || null,
        description: effect.description || '',
        hasAdvancedConfig: effect.hasAdvancedConfig || false,
        options: effect.options || [],
        ...getDefaultBuffConfig(effect.id)
      };

      const newConfig = {
        ...buffConfig,
        statusEffects: [...statusEffects, newStatusEffect]
      };
      setBuffConfig(newConfig);
      dispatch(actionCreators.updateBuffConfig(newConfig));
    }
  };

  // Remove status effect from buff
  const removeStatusEffect = (effectId) => {
    if (!effectId) return;

    const statusEffects = buffConfig.statusEffects || [];
    const newStatusEffects = statusEffects.filter(effect => effect.id !== effectId);
    const newConfig = {
      ...buffConfig,
      statusEffects: newStatusEffects
    };
    setBuffConfig(newConfig);
    dispatch(actionCreators.updateBuffConfig(newConfig));
  };

  // Open the configuration popup for a status effect
  const openStatusEffectConfig = (effect) => {
    setSelectedStatusEffect(effect);
    setConfigPopupOpen(true);
  };

  // Update status effect option
  const updateStatusEffectOption = (effectId, option) => {
    if (!effectId) return;

    const statusEffects = buffConfig.statusEffects || [];
    const newStatusEffects = statusEffects.map(effect => {
      if (effect.id === effectId) {
        return { ...effect, option };
      }
      return effect;
    });

    const newConfig = {
      ...buffConfig,
      statusEffects: newStatusEffects
    };
    setBuffConfig(newConfig);
    dispatch(actionCreators.updateBuffConfig(newConfig));
  };

  // Update status effect level
  const updateStatusEffectLevel = (effectId, level) => {
    if (!effectId) return;

    const statusEffects = buffConfig.statusEffects || [];
    const newStatusEffects = statusEffects.map(effect => {
      if (effect.id === effectId) {
        return { ...effect, level };
      }
      return effect;
    });

    const newConfig = {
      ...buffConfig,
      statusEffects: newStatusEffects
    };
    setBuffConfig(newConfig);
    dispatch(actionCreators.updateBuffConfig(newConfig));
  };

  // Get Status Effects by category
  const getStatusEffectsByCategory = (category) => {
    if (category === 'all') {
      return STATUS_EFFECTS;
    }

    return STATUS_EFFECTS.filter(effect => effect.category === category);
  };

  // Get detailed effect descriptions based on the selected effect type and intensity level
  const getEffectDescription = (effectId, optionId, level) => {
    const effect = STATUS_EFFECTS.find(e => e.id === effectId);
    if (!effect) return '';

    const option = effect.options?.find(o => o.id === optionId);
    if (!option) return effect.description;

    // Enhanced descriptions based on intensity level
    const intensityDescriptions = {
      minor: {
        combat_advantage: {
          attack_rolls: "You have advantage on your next attack roll",
          damage_rolls: "You have advantage on your next damage roll",
          healing_rolls: "You have advantage on your next healing roll",
          saving_throws: "You have advantage on your next saving throw",
          initiative: "You have advantage on your next initiative roll"
        },
        skill_mastery: {
          physical: "You have advantage on your next Strength or Agility check",
          mental: "You have advantage on your next Intelligence or Spirit check",
          social: "You have advantage on your next Charisma check"
        },
        empower_next: {
          spell: "Your next spell deals 10% additional damage",
          heal: "Your next healing spell restores 10% additional hit points",
          weapon: "Your next weapon attack deals 10% additional damage"
        },
        damage_shield: {
          physical: "The next physical attack against you deals 25% less damage",
          magical: "The next magical attack against you deals 25% less damage",
          complete: "The next attack against you deals 25% less damage"
        },

        haste: {
          movement: "Movement speed increases by 10 feet",
          action: "Gain 1 additional AP once during the duration",
          reaction: "Gain an additional reaction once during the duration"
        },
        elemental_infusion: {
          ember: "Weapon attacks deal +1d4 ember damage",
          rime: "Weapon attacks deal +1d4 rime damage",
          storm: "Weapon attacks deal +1d4 storm damage"
        },
        invisibility: {
          partial: "You gain +5 to Stealth checks",
          complete: "You become invisible until you attack or cast a spell",
          greater: "You remain invisible for 1 round even after attacking"
        },
        inspiration: {
          focus: "+2 to concentration checks",
          insight: "+2 to Intelligence checks",
          creativity: "+2 to Charisma (Performance) checks"
        },

        luck: {
          minor: "You may reroll one d20 roll, but must accept the second result",
          major: "You may reroll up to three d20 rolls, but must accept the second results",
          fate: "You may choose the result of one d20 roll instead of rolling"
        }
      },
      moderate: {
        combat_advantage: {
          attack_rolls: "You have advantage on attack rolls",
          damage_rolls: "You have advantage on damage rolls for specific damage types",
          healing_rolls: "You have advantage on healing rolls and gain +1d6 bonus healing",
          saving_throws: "You have advantage on saving throws",
          initiative: "You have advantage on initiative rolls and gain +2 to the roll"
        },
        skill_mastery: {
          physical: "You have advantage on all Strength and Agility checks for the duration",
          mental: "You have advantage on all Intelligence and Spirit checks for the duration",
          social: "You have advantage on all Charisma checks for the duration"
        },
        empower_next: {
          spell: "Your next spell deals 25% additional damage",
          heal: "Your next healing spell restores 25% additional hit points",
          weapon: "Your next weapon attack deals 25% additional damage"
        },
        damage_shield: {
          physical: "The next 2 physical attacks against you deal 50% less damage",
          magical: "The next 2 magical attacks against you deal 50% less damage",
          complete: "The next 2 attacks against you deal 50% less damage"
        },

        haste: {
          movement: "Movement speed doubles and you can Dash for 1 AP",
          action: "Gain 1 additional AP each turn",
          reaction: "Gain an additional reaction each turn"
        },
        elemental_infusion: {
          ember: "Weapon attacks deal +2d4 ember damage, set targets on fire, and create a 10-foot ember aura",
          rime: "Weapon attacks deal +2d4 rime damage, reduce target's speed to 0, and create a 10-foot rime aura",
          storm: "Weapon attacks deal +2d4 storm damage, chain to up to 3 targets, and create a 10-foot storm aura"
        },
        invisibility: {
          partial: "Attacks against you have disadvantage",
          complete: "You become invisible for the duration or until you attack",
          greater: "You remain invisible for the duration even when attacking once"
        },
        inspiration: {
          focus: "Advantage on concentration checks",
          insight: "Advantage on Intelligence checks and saves",
          creativity: "Advantage on all Charisma checks"
        },

        luck: {
          minor: "You may reroll three d20 rolls, taking the better result each time",
          major: "Any d20 roll of 9 or lower counts as a 10",
          fate: "Choose the result of one d20 roll instead of rolling, including critical hits"
        }
      },
      major: {
        combat_advantage: {
          attack_rolls: "You have advantage on all attack rolls and can reroll 1s",
          damage_rolls: "You have advantage on damage rolls for all physical and magical damage types",
          healing_rolls: "You have advantage on all healing rolls, can reroll 1s, and gain +2d6 bonus healing",
          saving_throws: "You have advantage on all saving throws and can reroll 1s",
          initiative: "You have advantage on initiative rolls and gain +5 to the roll"
        },
        skill_mastery: {
          physical: "You automatically succeed on Strength and Agility checks with DC 15 or lower",
          mental: "You automatically succeed on Intelligence and Spirit checks with DC 15 or lower",
          social: "You automatically succeed on Charisma checks with DC 15 or lower"
        },
        empower_next: {
          spell: "Your next spell deals maximum damage possible",
          heal: "Your next healing spell restores the maximum amount possible",
          weapon: "Your next weapon attack deals maximum damage possible"
        },
        damage_shield: {
          physical: "The next 3 physical attacks against you deal 75% less damage",
          magical: "The next 3 magical attacks against you deal 75% less damage",
          complete: "The next 3 attacks against you deal 75% less damage"
        },

        haste: {
          movement: "Movement speed triples and you can Dash for 1 AP",
          action: "Gain 2 additional AP on each of your turns",
          reaction: "You can take any number of reactions per round"
        },
        elemental_infusion: {
          ember: "Weapon attacks deal +3d6 ember damage, set targets on fire, and create a 10-foot ember aura",
          rime: "Weapon attacks deal +3d6 rime damage, reduce target's speed to 0, and create a 10-foot rime aura",
          storm: "Weapon attacks deal +3d6 storm damage, chain to up to 3 targets, and create a 10-foot storm aura"
        },
        invisibility: {
          partial: "You can Hide for 1 AP and gain +10 to Stealth checks",
          complete: "You and anything you're carrying become completely invisible until you choose to end it",
          greater: "You remain invisible for the duration even when attacking and casting spells"
        },
        inspiration: {
          focus: "You automatically succeed on concentration checks and gain +5 to spell save DC",
          insight: "You can add your proficiency bonus twice to Intelligence checks and saves",
          creativity: "You automatically succeed on Charisma checks with DC 20 or lower"
        },

        luck: {
          minor: "You may reroll five d20 rolls, taking the better result each time",
          major: "Any d20 roll of 9 or lower counts as a 10",
          fate: "Choose the result of three d20 rolls instead of rolling"
        }
      }
    };

    // Return the detailed description based on effect, option, and level
    if (intensityDescriptions[level]?.[effectId]?.[optionId]) {
      return intensityDescriptions[level][effectId][optionId];
    }

    // Fallback to basic description
    return option.description || effect.description;
  };

  // Set stat preview
  const showStatPreview = (stat) => {
    setStatPreview(stat);
  };

  // Clear stat preview
  const clearStatPreview = () => {
    setStatPreview(null);
  };

  return (
    <div className="pf-effects-container">
      <div className="pf-section-header">
        <h3 className="pf-section-title">Buff Configuration</h3>
        <div className="pf-section-subtitle">Apply positive effects to allies</div>
      </div>

      <div className="pf-config-section">

        <div className="pf-config-group">
          <h4 className="pf-config-title">Duration</h4>

          <div className="pf-config-option">
            <label htmlFor="buff-effect-label-input">Effect Label (Combat Tracker &amp; Room Approval)</label>
            <input
              id="buff-effect-label-input"
              aria-label="Buff effect label"
              type="text"
              maxLength={60}
              value={buffConfig.label || ''}
              placeholder="e.g., Aegis Ward or Aether Focus"
              onChange={(e) => updateBuffConfig('label', e.target.value)}
              className="pf-input"
            />
          </div>

          <div className="pf-config-option">
            <label>Duration Type</label>
            <div className="pf-button-group">
              <button
                type="button"
                className={`pf-button ${buffConfig.durationType === 'gm_manual' ? 'pf-button-selected' : ''}`}
                onClick={() => updateBuffConfig('durationType', 'gm_manual')}
              >
                <span>GM Removes (Manual)</span>
              </button>
              <button
                type="button"
                className={`pf-button ${buffConfig.durationType === 'target_turn_start' ? 'pf-button-selected' : ''}`}
                onClick={() => updateBuffConfig('durationType', 'target_turn_start')}
              >
                <span>Target Turn Start</span>
              </button>
              <button
                type="button"
                className={`pf-button ${buffConfig.durationType === 'target_turn_end' ? 'pf-button-selected' : ''}`}
                onClick={() => updateBuffConfig('durationType', 'target_turn_end')}
              >
                <span>Target Turn End</span>
              </button>
              <button
                className={`pf-button ${buffConfig.durationType === 'turns' ? 'pf-button-selected' : ''}`}
                onClick={() => updateBuffConfig('durationType', 'turns')}
              >
                <span>Turns</span>
              </button>
              <button
                className={`pf-button ${buffConfig.durationType === 'rounds' ? 'pf-button-selected' : ''}`}
                onClick={() => updateBuffConfig('durationType', 'rounds')}
              >
                <span>Rounds</span>
              </button>
              <button
                className={`pf-button ${buffConfig.durationType === 'time' ? 'pf-button-selected' : ''}`}
                onClick={() => updateBuffConfig('durationType', 'time')}
              >
                <span>Time-Based</span>
              </button>
              <button
                className={`pf-button ${buffConfig.durationType === 'rest' ? 'pf-button-selected' : ''}`}
                onClick={() => updateBuffConfig('durationType', 'rest')}
              >
                <span>Rest-Based</span>
              </button>
              <button
                className={`pf-button ${buffConfig.durationType === 'permanent' ? 'pf-button-selected' : ''}`}
                onClick={() => updateBuffConfig('durationType', 'permanent')}
              >
                <span>Permanent</span>
              </button>
            </div>
            <div className="pf-prism-timing-note" style={{ fontSize: '0.85em', marginTop: '6px', opacity: 0.9 }}>
              Prism Combat Execution: Choose <strong>GM Removes (Manual)</strong>, <strong>Target Turn Start</strong>, or <strong>Target Turn End</strong> (1-10 target turns) with one supported flat stat modifier and an Effect Label. Legacy Rounds/Turns/Time/Rest/Permanent stay GM-manual.
            </div>
          </div>

          {(buffConfig.durationType === 'target_turn_start' || buffConfig.durationType === 'target_turn_end') && (
            <div className="pf-config-option">
              <label htmlFor="buff-target-turn-count">Target Turn Count (1-10)</label>
              <input
                id="buff-target-turn-count"
                aria-label="Buff target turn count"
                type="number"
                min="1"
                max="10"
                value={buffConfig.durationValue || 1}
                placeholder="1"
                onChange={(e) => {
                  const parsed = parseInt(e.target.value, 10);
                  const value = Number.isInteger(parsed) ? Math.max(1, Math.min(10, parsed)) : 1;
                  setBuffConfig(prev => ({
                    ...prev,
                    durationValue: value,
                    duration: value
                  }));
                }}
                className="pf-input"
              />
            </div>
          )}

          {(buffConfig.durationType === 'turns' || buffConfig.durationType === 'rounds') && (
            <div className="pf-config-option">
              <label>Number of {buffConfig.durationType === 'turns' ? 'Turns' : 'Rounds'}</label>
              <input
                type="number"
                min="1"
                max="100"
                value={buffConfig.durationValue || 1}
                placeholder="1"
                onChange={(e) => {
                  const value = parseInt(e.target.value) || 1;
                  // Update both fields in a single call to avoid race conditions
                  const newConfig = {
                    ...buffConfig,
                    durationValue: value,
                    duration: value // Legacy field for backward compatibility
                  };
                  setBuffConfig(newConfig);
                  dispatch(actionCreators.updateBuffConfig(newConfig));
                }}
                className="pf-input"
              />
            </div>
          )}

          {buffConfig.durationType === 'time' && (
            <div className="pf-config-option">
              <label>Duration</label>
              <div className="duration-time-input">
                <input
                  type="number"
                  min="1"
                  max="999"
                  value={buffConfig.durationValue || 1}
                  onChange={(e) => {
                    updateBuffConfig('durationValue', parseInt(e.target.value));
                  }}
                />
                <select
                  value={buffConfig.durationUnit || 'minutes'}
                  onChange={(e) => {
                    updateBuffConfig('durationUnit', e.target.value);
                  }}
                >
                  <option value="seconds">Seconds</option>
                  <option value="minutes">Minutes</option>
                  <option value="hours">Hours</option>
                  <option value="days">Days</option>
                </select>
              </div>
            </div>
          )}

          {buffConfig.durationType === 'rest' && (
            <div className="pf-config-option">
              <label>Rest Type</label>
              <div className="pf-button-group">
                <button
                  className={`pf-button ${buffConfig.restType === 'short' ? 'pf-button-selected' : ''}`}
                  onClick={() => updateBuffConfig('restType', 'short')}
                >
                  <span>Until Short Rest</span>
                </button>
                <button
                  className={`pf-button ${buffConfig.restType === 'long' ? 'pf-button-selected' : ''}`}
                  onClick={() => updateBuffConfig('restType', 'long')}
                >
                  <span>Until Long Rest</span>
                </button>
              </div>
            </div>
          )}

          {buffConfig.durationType === 'permanent' && (
            <div className="pf-config-option">
              <div className="pf-toggle-group">
                <div className="pf-toggle-option">
                  <button
                    className={`pf-toggle-button ${buffConfig.canBeDispelled ? 'pf-toggle-active' : ''}`}
                    onClick={() => updateBuffConfig('canBeDispelled', !buffConfig.canBeDispelled)}
                  >
                    <div className="pf-toggle-icon">
                      {buffConfig.canBeDispelled ? '✓' : ''}
                    </div>
                    <span>Can Be Dispelled</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {(buffConfig.durationType === 'turns' || buffConfig.durationType === 'rounds' || buffConfig.durationType === 'time') && (
            <div className="pf-config-option">
              <div className="pf-toggle-group">
                <div className={`pf-toggle-option ${buffConfig.concentrationRequired ? 'pf-toggle-active' : ''}`} onClick={() => updateBuffConfig('concentrationRequired', !buffConfig.concentrationRequired)}>
                  <div className="pf-toggle-icon">
                    {buffConfig.concentrationRequired ? '✓' : ''}
                  </div>
                  <span>Requires Concentration</span>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Progressive buff configuration */}
        <div className="progressive-buff-config">
            <div className="config-option">
              <div className="toggle-options">
                <div className="toggle-option">
                  <button
                    className={`toggle-button ${buffConfig.isProgressive ? 'active' : ''}`}
                    onClick={() => updateBuffConfig('isProgressive', !buffConfig.isProgressive)}
                  >
                    <div className="toggle-icon">
                      {buffConfig.isProgressive ? '✓' : ''}
                    </div>
                    <span>Enable Progressive Effect</span>
                  </button>
                </div>
              </div>
            </div>

            {buffConfig.isProgressive && (
              <div className="progressive-stages">
                <h4>Progressive Stages</h4>
                <p className="stage-description">Configure how the buff changes over time</p>

                {buffConfig.progressiveStages && buffConfig.progressiveStages.length > 0 ? (
                  <div className="stages-list">
                    {buffConfig.progressiveStages.map((stage, index) => (
                      <div key={index} className="stage-item">
                        <div className="stage-header">
                          <span className="stage-title">Stage {index + 1}</span>
                          <div className="stage-actions">
                            <button
                              className="stage-action delete"
                              onClick={() => {
                                const updatedStages = [...buffConfig.progressiveStages];
                                updatedStages.splice(index, 1);
                                updateBuffConfig('progressiveStages', updatedStages);
                              }}
                              title="Remove stage"
                            >
                              Remove
                            </button>
                          </div>
                        </div>
                        <div className="stage-content">
                          <div className="stage-top-row">
                            <div className="stage-timing">
                              <label>Trigger at:</label>
                              <div className="stage-timing-inputs">
                                <input
                                  type="number"
                                  min="1"
                                  max={buffConfig.durationValue || 3}
                                  value={stage.triggerAt || 1}
                                  onChange={(e) => {
                                    const updatedStages = [...buffConfig.progressiveStages];
                                    updatedStages[index] = {
                                      ...updatedStages[index],
                                      triggerAt: parseInt(e.target.value)
                                    };
                                    updateBuffConfig('progressiveStages', updatedStages);
                                  }}
                                />
                                <span className="unit-label">
                                  {buffConfig.durationType === 'time' ? buffConfig.durationUnit || 'minutes' :
                                   buffConfig.durationType === 'rest' ? (buffConfig.restType === 'short' ? 'short rest' : 'long rest') :
                                   buffConfig.durationType === 'permanent' ? 'permanent' : 'rounds'}
                                </span>
                              </div>
                            </div>
                            <div className="stage-spell-effect">
                              <label>Trigger Spell (optional):</label>
                              <SpellSelector
                                selectedSpellId={stage.spellEffect || null}
                                onSpellSelect={(spellId, spellData) => {
                                  console.log('BuffEffects - Received spell data:', spellId, spellData);
                                  const updatedStages = [...buffConfig.progressiveStages];
                                  updatedStages[index] = {
                                    ...updatedStages[index],
                                    spellEffect: spellId,
                                    spellData: spellData // Store the full spell data
                                  };
                                  updateBuffConfig('progressiveStages', updatedStages);
                                }}
                                label="Select a spell to trigger at this stage"
                                compact={true}
                              />
                            </div>
                          </div>
                          <div className="stage-stats">
                            <label>Stats Affected:</label>
                            <div className="stage-stats-selector">
                              {buffConfig.statModifiers && buffConfig.statModifiers.length > 0 ? (
                                <div className="stage-stats-list">
                                  {buffConfig.statModifiers.map(stat => {
                                    // Check if this stat is included in this stage
                                    const isIncluded = stage.statModifiers?.some(mod => mod.id === stat.id);

                                    return (
                                      <div key={stat.id} className={`stage-stat-item ${isIncluded ? 'included' : ''}`}>
                                        <div className="stage-stat-checkbox">
                                          <input
                                            type="checkbox"
                                            checked={isIncluded}
                                            onChange={() => {
                                              const updatedStages = [...buffConfig.progressiveStages];
                                              let updatedStatModifiers = [...(stage.statModifiers || [])];

                                              if (isIncluded) {
                                                // Remove this stat from the stage
                                                updatedStatModifiers = updatedStatModifiers.filter(mod => mod.id !== stat.id);
                                              } else {
                                                // Add this stat to the stage
                                                updatedStatModifiers.push({
                                                  id: stat.id,
                                                  name: stat.name,
                                                  icon: stat.icon,
                                                  magnitude: stage.magnitude || stat.magnitude || 2,
                                                  magnitudeType: stage.magnitudeType || stat.magnitudeType || 'flat'
                                                });
                                              }

                                              updatedStages[index] = {
                                                ...updatedStages[index],
                                                statModifiers: updatedStatModifiers
                                              };
                                              updateBuffConfig('progressiveStages', updatedStages);
                                            }}
                                          />
                                        </div>
                                        <div className="stage-stat-icon">
                                          <img src={getIconUrl(stat.icon)} alt={stat.name} onError={handleIconError} />
                                        </div>
                                        <div className="stage-stat-name">{stat.name}</div>

                                        {isIncluded && (
                                          <div className="stage-stat-value">
                                            <input
                                              type="text"
                                              value={stage.statModifiers.find(mod => mod.id === stat.id)?.magnitude || ''}
                                              onChange={(e) => {
                                                const updatedStages = [...buffConfig.progressiveStages];
                                                const updatedStatModifiers = [...(stage.statModifiers || [])];
                                                const statIndex = updatedStatModifiers.findIndex(mod => mod.id === stat.id);

                                                if (statIndex !== -1) {
                                                  updatedStatModifiers[statIndex] = {
                                                    ...updatedStatModifiers[statIndex],
                                                    magnitude: e.target.value
                                                  };

                                                  updatedStages[index] = {
                                                    ...updatedStages[index],
                                                    statModifiers: updatedStatModifiers
                                                  };
                                                  updateBuffConfig('progressiveStages', updatedStages);
                                                }
                                              }}
                                              placeholder="Value or formula"
                                            />
                                            <select
                                              value={stage.statModifiers.find(mod => mod.id === stat.id)?.magnitudeType || 'flat'}
                                              onChange={(e) => {
                                                const updatedStages = [...buffConfig.progressiveStages];
                                                const updatedStatModifiers = [...(stage.statModifiers || [])];
                                                const statIndex = updatedStatModifiers.findIndex(mod => mod.id === stat.id);

                                                if (statIndex !== -1) {
                                                  updatedStatModifiers[statIndex] = {
                                                    ...updatedStatModifiers[statIndex],
                                                    magnitudeType: e.target.value
                                                  };

                                                  updatedStages[index] = {
                                                    ...updatedStages[index],
                                                    statModifiers: updatedStatModifiers
                                                  };
                                                  updateBuffConfig('progressiveStages', updatedStages);
                                                }
                                              }}
                                            >
                                              <option value="flat">Flat</option>
                                              <option value="percentage">Percentage</option>
                                            </select>
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              ) : (
                                <div className="no-stats-message">
                                  <p>No stats selected. Add stats to the buff first.</p>
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="no-stages">No stages configured yet</div>
                )}

                <button
                  className="add-stage-button"
                  onClick={() => {
                    const progressiveStages = buffConfig.progressiveStages || [];

                    // Create stat modifiers for the new stage based on selected stats
                    const stageStatModifiers = buffConfig.statModifiers ?
                      buffConfig.statModifiers.map(stat => ({
                        id: stat.id,
                        name: stat.name,
                        icon: stat.icon,
                        magnitude: stat.magnitude || 2,
                        magnitudeType: stat.magnitudeType || 'flat'
                      })) : [];

                    const newStage = {
                      triggerAt: progressiveStages.length + 1,
                      statModifiers: stageStatModifiers,
                      spellEffect: null
                    };
                    updateBuffConfig('progressiveStages', [...progressiveStages, newStage]);
                  }}
                >
                  + Add Stage
                </button>
              </div>
            )}
        </div>

        {/* Contextual Dice Formula Examples - Only show when there are stats that can use formulas */}
        {buffConfig.statModifiers && buffConfig.statModifiers.length > 0 && (
          <>
            {showDiceExamples && <DiceFormulaExamples />}

            <div className="pf-help-section">
              <button
                className="pf-help-button"
                onClick={() => setShowDiceExamples(!showDiceExamples)}
              >
                {showDiceExamples ? 'Hide Dice Formula Examples' : 'Show Dice Formula Examples'}
              </button>
              <p className="pf-help-text">
                Use dice formulas for dynamic buffs (e.g., "2d4" for 2-8 Spirit instead of flat +3)
              </p>
            </div>
          </>
        )}

        {/* Default Magnitude and Default Type fields removed as they are configured when choosing a buff */}
      </div>

      {buffConfig.statModifiers && buffConfig.statModifiers.length > 0 && (
        <div className="pf-config-group">
          <h4 className="pf-config-title">Selected Stats</h4>
          <div className="pf-selected-stats-list">
            {buffConfig.statModifiers.map(stat => (
              <div className="pf-selected-stat" key={stat.id}>
                <div className="pf-stat-icon">
                  <img src={getIconUrl(stat.icon)} alt={stat.name} onError={handleIconError} />
                </div>
                <div className="pf-stat-info">
                  <div className="pf-stat-name">{stat.name}</div>

                </div>
                <div className="pf-stat-controls">
                  {/* Special handling for resistance stats (Flat DR uses numeric flat/percent controls) */}
                  {stat.category === 'resistance' && stat.id !== 'damage_reduction' ? (
                    <>
                      <select
                        className={`pf-resistance-select ${getResistanceLevelClass(stat.resistanceLevel || stat.magnitude)}`}
                        value={stat.magnitude !== undefined && stat.magnitude !== null ? stat.magnitude.toString() : 'none'}
                        onChange={(e) => {
                          const selectedOption = getResistanceScalingOptions(stat.resistanceType).find(opt => opt.value.toString() === e.target.value);
                          if (selectedOption) {
                            updateStatModifierValue(stat.id, selectedOption.value);
                            // Store the resistance level for styling
                            updateStatModifier(stat.id, {
                              ...stat,
                              resistanceLevel: selectedOption.label.toLowerCase(),
                              magnitude: selectedOption.value,
                              magnitudeType: stat.resistanceType === 'absorption' ?
                                (typeof selectedOption.value === 'string' && selectedOption.value !== 'custom' ? 'formula' : 'flat') :
                                'percentage'
                            });
                          }
                        }}
                      >
                        <option value="none">Select Resistance Level</option>
                        {getResistanceScalingOptions(stat.resistanceType).map(option => (
                          <option
                            key={option.value}
                            value={option.value.toString()}
                            style={{ color: option.color }}
                          >
                            {option.label}
                          </option>
                        ))}
                      </select>
                      {stat.resistanceType === 'absorption' && (stat.resistanceLevel === 'custom formula' || stat.magnitude === 'custom') && (
                        <div className="pf-custom-absorption-input">
                          <input
                            type="text"
                            className="pf-stat-input pf-formula"
                            placeholder="Enter formula or flat value (e.g., 2d6+3, 1d4+STR, 50)"
                            defaultValue={typeof stat.customFormula === 'string' ? stat.customFormula : ''}
                            onBlur={(e) => {
                              const formula = e.target.value.trim();
                              if (formula) {
                                // Check if it's a flat number or a dice formula
                                const isFlat = /^\d+$/.test(formula);
                                const magnitude = isFlat ? parseInt(formula, 10) : formula;
                                const magnitudeType = isFlat ? 'flat' : 'formula';

                                updateStatModifier(stat.id, {
                                  ...stat,
                                  customFormula: formula,
                                  magnitude: magnitude,
                                  magnitudeType: magnitudeType
                                });
                              }
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.target.blur();
                              }
                            }}
                          />
                          <div className="pf-formula-help">
                            Examples: 1d4, 2d6+3, 1d8+STR, 3d4+2, 50, 100
                          </div>
                        </div>
                      )}
                    </>
                  ) : (
                    /* Standard input for non-resistance stats */
                    <input
                      type="text"
                      className={`pf-stat-input ${typeof stat.magnitude === 'string' ? 'pf-formula' : (stat.magnitude < 0 ? 'pf-negative' : 'pf-positive')}`}
                      // Use defaultValue instead of value to allow clearing the field
                      defaultValue={typeof stat.magnitude === 'string' ? stat.magnitude : (stat.magnitudeType === 'percentage' ?
                        `${stat.magnitude >= 0 ? '+' : ''}${stat.magnitude}%` :
                        `${stat.magnitude >= 0 ? '+' : ''}${stat.magnitude}`)}
                      onBlur={(e) => {
                        let value = e.target.value;

                        // Handle empty field
                        if (value === '') {
                          updateStatModifierValue(stat.id, 0);
                          return;
                        }

                        // Remove the % sign and + sign for processing
                        if (stat.magnitudeType === 'percentage') {
                          value = value.replace(/%/g, '');
                        }
                        value = value.replace(/^\+/, '');

                        // Check if it's a valid number
                        const isNumber = !isNaN(parseFloat(value)) && isFinite(value);

                        // Check if it's a dice formula
                        // Handle 'd6' format (without a number prefix)
                        const diceRegex = /^-?d\d+|^-?\d+d\d+|^-?\d+d\d+k\d+|^-?\d+d\d+k\d+l/;
                        const isDiceFormula = diceRegex.test(value);

                        if (isNumber) {
                          updateStatModifierValue(stat.id, parseFloat(value));
                        } else if (isDiceFormula) {
                          // If it starts with 'd', add '1' prefix
                          if (value.startsWith('d')) {
                            value = '1' + value;
                          } else if (value.startsWith('-d')) {
                            value = '-1' + value.substring(1);
                          }
                          updateStatModifierValue(stat.id, value);
                        }
                      }}
                      onKeyDown={(e) => {
                        // Handle Enter key
                        if (e.key === 'Enter') {
                          e.target.blur(); // Trigger the onBlur event
                        }
                      }}
                      placeholder="Examples: 5, 2d6, d20, -d4, 1d8+2"
                    />
                  )}
                </div>
                {/* Show type toggle for non-resistance stats and Flat DR */}
                {(stat.category !== 'resistance' || stat.id === 'damage_reduction') && (
                  <div className="pf-stat-type-toggle">
                    <button
                      className={`pf-toggle-btn ${stat.magnitudeType === 'flat' ? 'pf-toggle-active' : ''}`}
                      onClick={() => updateStatModifierType(stat.id, 'flat')}
                    >
                      Flat
                    </button>
                    <button
                      className={`pf-toggle-btn ${stat.magnitudeType === 'percentage' ? 'pf-toggle-active' : ''}`}
                      onClick={() => updateStatModifierType(stat.id, 'percentage')}
                    >
                      %
                    </button>
                  </div>
                )}
                <button
                  className="pf-remove-btn"
                  onClick={() => removeStatModifier(stat.id)}
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="pf-config-group">
        <h4 className="pf-config-title">Choose Stats to Buff</h4>

        <div className="pf-tab-group">
          <button
            className={`pf-tab ${selectedStatCategory === 'primary' ? 'pf-tab-active' : ''}`}
            onClick={() => setSelectedStatCategory('primary')}
          >
            Primary Stats
          </button>
          <button
            className={`pf-tab ${selectedStatCategory === 'secondary' ? 'pf-tab-active' : ''}`}
            onClick={() => setSelectedStatCategory('secondary')}
          >
            Secondary Stats
          </button>
          <button
            className={`pf-tab ${selectedStatCategory === 'combat' ? 'pf-tab-active' : ''}`}
            onClick={() => setSelectedStatCategory('combat')}
          >
            Combat Stats
          </button>
          <button
            className={`pf-tab ${selectedStatCategory === 'damage' ? 'pf-tab-active' : ''}`}
            onClick={() => setSelectedStatCategory('damage')}
          >
            Damage Types
          </button>
          <button
            className={`pf-tab ${selectedStatCategory === 'resistance' ? 'pf-tab-active' : ''}`}
            onClick={() => setSelectedStatCategory('resistance')}
          >
            Resistances
          </button>
          <button
            className={`pf-tab ${selectedStatCategory === 'utility' ? 'pf-tab-active' : ''}`}
            onClick={() => setSelectedStatCategory('utility')}
          >
            Utility
          </button>
        </div>

        <div className="pf-stat-grid">
          {getStatModifiersByCategory(selectedStatCategory).map(stat => {
            const isSelected = buffConfig.statModifiers?.some(modifier => modifier.id === stat.id);

            return (
              <div
                key={stat.id}
                className={`pf-stat-card ${isSelected ? 'pf-stat-selected' : ''}`}
                onClick={() => {
                  if (isSelected) {
                    removeStatModifier(stat.id);
                  } else {
                    addStatModifier(stat);
                  }
                }}
                onMouseEnter={(e) => handleMouseEnter(stat, e)}
                onMouseLeave={handleMouseLeave}
                onMouseMove={handleMouseMove}
              >
                <img
                  src={getIconUrl(stat.icon)}
                  alt={stat.name}
                  className="pf-stat-icon"
                />
                <div className="pf-stat-name">{stat.name}</div>
                {renderStatIndicator(stat)}
              </div>
            );
          })}
        </div>
      </div>

      <div className="pf-config-group">
        <h4 className="pf-config-title">Status Effects</h4>

        <div className="pf-tab-group">
          <button
            className={`pf-tab ${selectedStatusCategory === 'all' ? 'pf-tab-active' : ''}`}
            onClick={() => setSelectedStatusCategory('all')}
          >
            All Effects
          </button>
          <button
            className={`pf-tab ${selectedStatusCategory === 'combat' ? 'pf-tab-active' : ''}`}
            onClick={() => setSelectedStatusCategory('combat')}
          >
            Combat
          </button>
          <button
            className={`pf-tab ${selectedStatusCategory === 'skills' ? 'pf-tab-active' : ''}`}
            onClick={() => setSelectedStatusCategory('skills')}
          >
            Skills
          </button>
          <button
            className={`pf-tab ${selectedStatusCategory === 'empowerment' ? 'pf-tab-active' : ''}`}
            onClick={() => setSelectedStatusCategory('empowerment')}
          >
            Empowerment
          </button>
          <button
            className={`pf-tab ${selectedStatusCategory === 'protection' ? 'pf-tab-active' : ''}`}
            onClick={() => setSelectedStatusCategory('protection')}
          >
            Protection
          </button>
          <button
            className={`pf-tab ${selectedStatusCategory === 'healing' ? 'pf-tab-active' : ''}`}
            onClick={() => setSelectedStatusCategory('healing')}
          >
            Healing
          </button>
          <button
            className={`pf-tab ${selectedStatusCategory === 'mobility' ? 'pf-tab-active' : ''}`}
            onClick={() => setSelectedStatusCategory('mobility')}
          >
            Mobility
          </button>
          <button
            className={`pf-tab ${selectedStatusCategory === 'stealth' ? 'pf-tab-active' : ''}`}
            onClick={() => setSelectedStatusCategory('stealth')}
          >
            Stealth
          </button>
          <button
            className={`pf-tab ${selectedStatusCategory === 'mental' ? 'pf-tab-active' : ''}`}
            onClick={() => setSelectedStatusCategory('mental')}
          >
            Mental
          </button>
          <button
            className={`pf-tab ${selectedStatusCategory === 'fortune' ? 'pf-tab-active' : ''}`}
            onClick={() => setSelectedStatusCategory('fortune')}
          >
            Fortune
          </button>
          <button
            className={`pf-tab ${selectedStatusCategory === 'vampiric' ? 'pf-tab-active' : ''}`}
            onClick={() => setSelectedStatusCategory('vampiric')}
          >
            Lifelink
          </button>
        </div>

        <div className="pf-status-grid">
          {getStatusEffectsByCategory(selectedStatusCategory).map(effect => {
            const isSelected = buffConfig.statusEffects?.some(e => e.id === effect.id);
            const selectedEffect = isSelected ? buffConfig.statusEffects.find(e => e.id === effect.id) : null;

            return (
              <div
                key={effect.id}
                className={`pf-status-card ${isSelected ? 'pf-status-selected' : ''}`}
                onClick={() => {
                  if (isSelected) {
                    // If already selected, open the configuration popup
                    const selectedEffect = buffConfig.statusEffects.find(e => e.id === effect.id);
                    openStatusEffectConfig({
                      ...effect,
                      ...selectedEffect
                    });
                  } else {
                    // If not selected, add it first
                    addStatusEffect(effect);
                    // Then open the configuration popup
                    const newEffect = {
                      ...effect,
                      level: 'moderate',
                      option: effect.options && effect.options.length > 0 ? effect.options[0].id : null
                    };
                    openStatusEffectConfig(newEffect);
                  }
                }}
                onMouseEnter={(e) => handleMouseEnter(effect, e)}
                onMouseLeave={handleMouseLeave}
                onMouseMove={handleMouseMove}
              >
                <div className="pf-status-icon">
                  <img src={getIconUrl(effect.icon)} alt={effect.name} onError={handleIconError} />
                </div>
                <div className="pf-status-name">{effect.name}</div>
                <div className="pf-status-description">{effect.description}</div>

                {isSelected && (
                  <button
                    className="pf-status-remove"
                    onClick={(e) => {
                      e.stopPropagation();
                      removeStatusEffect(effect.id);
                    }}
                    title="Remove effect"
                  >
                    Remove
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Status Effect Configuration Popup */}
      <CleanStatusEffectConfigPopup
        isOpen={configPopupOpen}
        onClose={() => setConfigPopupOpen(false)}
        effect={selectedStatusEffect}
        selectedEffect={buffConfig}
        updateConfig={updateBuffConfig}
        configType="buff"
      />

      {/* Tooltip Rendering */}
      {showTooltip && tooltipContent && (() => {
        const tooltipRoot = document.getElementById('tooltip-root') || document.body;
        return ReactDOM.createPortal(
          <div
            style={{
              position: 'fixed',
              left: mousePos.x,
              top: mousePos.y,
              zIndex: 15002, /* Standardized to ensure tooltips appear above modals */
              pointerEvents: 'none',
              transform: 'translate(10px, -100%)'
            }}
          >
            {tooltipContent}
          </div>,
          tooltipRoot
        );
      })()}
    </div>
  );
};

export default BuffEffects;