import { useMemo } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faComment, faHandSparkles, faFlask } from '@fortawesome/free-solid-svg-icons';
import { formatComponentName, formatMaterialComponentDisplay } from './spellFormatterUtils';
import { explainExecution } from '../../utils/executionCompatibility';
import useItemStore from '../../../../store/itemStore';
import useInventoryStore from '../../../../store/inventoryStore';
import useCharacterStore from '../../../../store/characterStore';

const EMPTY_ITEMS = [];

const RAW_ITEM_ID_PATTERN = /^[A-Za-z0-9_-]+$/;
const looksLikeItemId = (token) => (
  typeof token === 'string' &&
  RAW_ITEM_ID_PATTERN.test(token) &&
  (/[_-]|\d/.test(token) || token === token.toLowerCase())
);

/**
 * Resolve materialComponents (CSV item IDs, object array, or legacy prose) into human-readable labels.
 * Never exposes raw snake_case/hyphenated item IDs on cards.
 */
export function resolveMaterialComponentNames(matComp, items = [], { hasMaterialText = false } = {}) {
  if (!matComp) {
    return { labels: [], hasResolvedItemsOrProse: false, hasFallbackOnly: false };
  }

  const itemList = Array.isArray(items) ? items : [];
  const rawTokens = Array.isArray(matComp)
    ? matComp.map(entry => (entry && typeof entry === 'object' ? (entry.name || entry.id || '') : String(entry || ''))).filter(Boolean)
    : typeof matComp === 'string'
      ? matComp.split(',').map(part => part.trim()).filter(Boolean)
      : [];

  const labels = [];
  let hasResolvedItemsOrProse = false;
  let hasUnresolvedFallback = false;

  const pushUnique = (label) => {
    if (label && !labels.includes(label)) {
      labels.push(label);
    }
  };

  for (const token of rawTokens) {
    const matched = itemList.find(item => item?.id === token);
    if (matched?.name) {
      hasResolvedItemsOrProse = true;
      pushUnique(matched.name);
      continue;
    }
    if (looksLikeItemId(token)) {
      if (!hasMaterialText) {
        hasUnresolvedFallback = true;
        pushUnique('Linked material item');
      }
      continue;
    }
    hasResolvedItemsOrProse = true;
    pushUnique(formatComponentName(token));
  }

  return {
    labels,
    hasResolvedItemsOrProse,
    hasFallbackOnly: !hasResolvedItemsOrProse && hasUnresolvedFallback
  };
}

const MATERIAL_STATE_LABELS = {
  executable: 'Prism-supported',
  partial: 'Partially automated',
  blocked: 'Blocked pending decision',
  unsupported: 'Manual / stored only'
};

const useComponentFormatters = ({ spell, library, className, compatibilityView = null }) => {
  const storeItems = useItemStore(state => state?.items);
  const items = Array.isArray(storeItems)
    ? storeItems
    : (Array.isArray(storeItems?.items) ? storeItems.items : EMPTY_ITEMS);
  const rawInventoryItems = useInventoryStore(state => state?.items);
  const inventoryItems = Array.isArray(rawInventoryItems) ? rawInventoryItems : EMPTY_ITEMS;
  const equipment = useCharacterStore(state => state?.equipment || state?.currentCharacter?.equipment || null);

  // Saved/library cards have no live compatibility view. Resolve the real
  // compatibility state from the existing validator when an explicit B42
  // focus/ingredient requirement is present; never invent a status.
  const materialCompatibility = useMemo(() => {
    if (compatibilityView?.state) return compatibilityView;
    const refs = spell?.resourceCost?.materialComponentRefs;
    const structured = spell?.resourceCost?.materialComponents;
    const hasExplicitMode = (
      Array.isArray(refs) && refs.some((ref) => typeof ref?.consumeOnCast === 'boolean')
    ) || (
      Array.isArray(structured) && structured.some((entry) => typeof entry?.consumeOnCast === 'boolean')
    );
    if (!hasExplicitMode) {
      return null;
    }
    try {
      return explainExecution(spell, {});
    } catch (_) {
      return null;
    }
  }, [spell, compatibilityView]);

  const formatSpellComponents = () => {
    if (!spell) {
      return null;
    }

    const cost = spell.resourceCost || {};
    let compList = [];
    if (Array.isArray(cost.components)) {
      compList = [...cost.components];
    } else if (Array.isArray(spell.components)) {
      compList = [...spell.components];
    } else if (cost.components && typeof cost.components === 'object') {
      compList = Object.entries(cost.components).filter(([_, v]) => Boolean(v)).map(([k]) => k);
    } else if (spell.components && typeof spell.components === 'object') {
      compList = Object.entries(spell.components).filter(([_, v]) => Boolean(v)).map(([k]) => k);
    }

    const verbalText = cost.verbalText ?? spell.verbalText;
    const somaticText = cost.somaticText ?? spell.somaticText;
    const materialText = cost.materialText ?? spell.materialText;
    const materialComponents = cost.materialComponents ?? spell.materialComponents;
    const materialComponentRefs = cost.materialComponentRefs ?? spell.materialComponentRefs;
    const materials = cost.materials ?? spell.materials;
    const materialDisplay = formatMaterialComponentDisplay({
      materialComponents,
      materialComponentRefs,
      materials,
      materialText,
      items,
      inventoryItems,
      equipment
    });

    if (verbalText && !compList.includes('verbal')) compList.push('verbal');
    if (somaticText && !compList.includes('somatic')) compList.push('somatic');
    if (materialDisplay.hasAny && !compList.includes('material')) compList.push('material');

    if (compList.length === 0) return null;

    const components = compList.map(component => {
      switch(component) {
        case 'verbal':
          return {
            type: 'verbal',
            symbol: 'V',
            name: 'Verbal',
            description: (verbalText && formatComponentName(verbalText)) || 'Verbal component required (no specific incantation authored; GM/tabletop-managed)',
            customText: verbalText || null
          };
        case 'somatic':
          return {
            type: 'somatic',
            symbol: 'S',
            name: 'Somatic',
            description: (somaticText && formatComponentName(somaticText)) || 'Somatic component required (no specific gestures authored; GM/tabletop-managed)',
            customText: somaticText || null
          };
        case 'material': {
          const matParts = [];
          if (materialDisplay.hasItems) {
            matParts.push(materialDisplay.itemsSummary);
          }
          if (materialDisplay.hasNotes) {
            matParts.push(materialDisplay.hasItems ? `Notes: ${materialDisplay.notesText}` : materialDisplay.notesText);
          }
          const matDesc = matParts.join(' · ') || null;
          return {
            type: 'material',
            symbol: 'M',
            name: 'Material',
            description: matDesc || 'Material component required (no specific materials authored; GM/tabletop-managed)',
            customText: matDesc,
            skipFormatName: true
          };
        }
        default: {
          const extText = cost[`${component}Text`] ?? spell[`${component}Text`];
          return {
            type: component,
            symbol: component.charAt(0).toUpperCase(),
            name: formatComponentName(component),
            description: (extText && formatComponentName(extText)) || `${formatComponentName(component)} required (GM/tabletop-managed)`,
            customText: extText || null
          };
        }
      }
    });

    if (components.length === 0) {
      return null;
    }

    return (
      <div className="pf-spell-components">
        {components.map((component, index) => (
          <div key={index} className="pf-component-row">
            <span
              className={`pf-component ${component.type}`}
              title={component.customText || component.description}
            >
              <FontAwesomeIcon
                icon={component.type === 'verbal' ? faComment :
                      component.type === 'somatic' ? faHandSparkles :
                      component.type === 'material' ? faFlask : faComment}
                style={{
                  color: '#FFFFFF',
                  textShadow: '-0.5px -0.5px 0 #000, 0.5px -0.5px 0 #000, -0.5px 0.5px 0 #000, 0.5px 0.5px 0 #000'
                }}
              />
            </span>
            {component.customText && (
              <span className="component-custom-text">
                {component.skipFormatName ? component.customText : formatComponentName(component.customText)}
              </span>
            )}
          </div>
        ))}
      </div>
    );
  };

  // Format material components as text
  const formatMaterialComponentsText = () => {
    if (!spell) return null;
    const cost = spell.resourceCost || {};
    const matComp = cost.materialComponents ?? spell.materialComponents;
    const matRefs = cost.materialComponentRefs ?? spell.materialComponentRefs;
    const matMaterials = cost.materials ?? spell.materials;
    const matText = cost.materialText ?? spell.materialText;
    const matDisplay = formatMaterialComponentDisplay({
      materialComponents: matComp,
      materialComponentRefs: matRefs,
      materials: matMaterials,
      materialText: matText,
      items,
      inventoryItems,
      equipment
    });

    if (!matDisplay.hasAny) return null;

    const materialCompatibilityState = compatibilityView?.state || materialCompatibility?.state || null;
    const materialCompatibilityLabel = materialCompatibilityState
      ? (MATERIAL_STATE_LABELS[materialCompatibilityState] || materialCompatibilityState)
      : null;
    const hasExplicitModes = Boolean(matDisplay.hasExplicitModes);
    const consumedCount = matDisplay.entries.filter((entry) => entry.consumeOnCastExplicit && entry.consumeOnCast).length;
    const focusCount = matDisplay.entries.filter((entry) => entry.consumeOnCastExplicit && !entry.consumeOnCast).length;
    let materialRuleNote;
    if (!hasExplicitModes) {
      materialRuleNote = ' (not automatically consumed; GM/tabletop-managed)';
    } else if (consumedCount > 0 && focusCount > 0) {
      materialRuleNote = ' (Reusable focus stays owned; Consumed ingredient is deducted on cast)';
    } else if (consumedCount > 0) {
      materialRuleNote = ' (Consumed ingredient · deducted on cast with AP, mana, and effects)';
    } else {
      materialRuleNote = ' (Reusable focus · stays owned; ownership checked at approval and cast)';
    }

    return (
      <div className="pf-spell-material-components">
        <span className="material-label">Materials: </span>
        {matDisplay.hasItems && matDisplay.hasNotes ? (
          <>
            <span className="material-list" data-material-refs="true">{matDisplay.itemsSummary}</span>
            <span className="material-custom-note" data-material-notes="true">
              {' · '}
              <span className="material-custom-note-label">Notes: </span>
              <span className="material-custom-note-text">{matDisplay.notesText}</span>
            </span>
          </>
        ) : matDisplay.hasItems ? (
          <span className="material-list" data-material-refs="true">{matDisplay.itemsSummary}</span>
        ) : (
          <span className="material-list" data-material-notes="true">{matDisplay.notesText}</span>
        )}
        <span className="material-note">{materialRuleNote}</span>
        {materialCompatibilityLabel && (
          <span
            className="material-compat-status"
            data-material-compat-state={materialCompatibilityState}
          >
            {' '}· {materialCompatibilityLabel}
          </span>
        )}
        {matDisplay.entries.length > 0 && (
          <div className="material-ownership-list" data-material-ownership-list="true">
            {matDisplay.entries.map((entry) => (
              <span
                key={entry.id}
                className={`material-ownership-badge ${entry.owned ? 'is-owned' : 'is-missing'}`}
                data-material-id={entry.id}
                data-material-owned={entry.owned ? 'true' : 'false'}
                data-material-owned-qty={String(entry.ownedQuantity || 0)}
                data-material-decoy={entry.hasSameNameDecoy ? 'true' : 'false'}
                data-material-mode={entry.mode}
                data-material-consume-on-cast={entry.consumeOnCast ? 'true' : 'false'}
                data-material-quantity={String(entry.quantityPerCast)}
                data-material-mode-explicit={entry.consumeOnCastExplicit ? 'true' : 'false'}
              >
                {entry.consumeOnCastExplicit ? entry.cardLabel : entry.gmManagedLabel}
              </span>
            ))}
          </div>
        )}
      </div>
    );
  };

  // ===== MECHANICS FORMATTING =====
  const formatMechanics = () => {
    const mechanicsElements = [];

    // Process effect-specific mechanics
    if (spell.effectMechanicsConfigs) {
      Object.entries(spell.effectMechanicsConfigs).forEach(([effectId, config]) => {
        if (!config?.enabled) return;

        let effectName = 'Effect';
        if (effectId === 'effect_damage') effectName = 'Damage';
        else if (effectId === 'effect_healing') effectName = 'Healing';
        else if (effectId === 'effect_buff') effectName = 'Buff';
        else if (effectId === 'effect_debuff') effectName = 'Debuff';
        else if (effectId === 'effect_utility') effectName = 'Utility';
        else if (effectId === 'effect_control') effectName = 'Control';

        const mechanicData = processMechanicConfig(config, effectName);
        if (mechanicData) {
          mechanicsElements.push(mechanicData);
        }
      });
    }

    // Process global mechanics (mechanicsConfig array)
    if (spell.mechanicsConfig && Array.isArray(spell.mechanicsConfig)) {
      spell.mechanicsConfig.forEach((config) => {
        if (!config?.enabled) return;

        const mechanicData = processMechanicConfig(config, 'Global');
        if (mechanicData) {
          mechanicsElements.push(mechanicData);
        }
      });
    }

    // Process graduated effects
    const graduatedEffects = formatGraduatedEffects();
    if (graduatedEffects && graduatedEffects.length > 0) {
      mechanicsElements.push(...graduatedEffects);
    }

    return mechanicsElements.length > 0 ? mechanicsElements : null;
  };
  // ===== GRADUATED EFFECTS FORMATTING =====
  const formatGraduatedEffects = () => {
    const graduatedElements = [];

    // Check for graduated effects in toxic system mechanics
    if (spell.effectMechanicsConfigs) {
      Object.entries(spell.effectMechanicsConfigs).forEach(([, config]) => {
        if (!config?.enabled || config.system !== 'TOXIC_SYSTEM' || config.type !== 'toxic_consumer') return;

        const graduatedEffects = config.toxicOptions?.graduatedEffects;
        if (!graduatedEffects || Object.keys(graduatedEffects).length === 0) return;

        // Sort levels numerically
        const sortedLevels = Object.keys(graduatedEffects)
          .map(Number)
          .sort((a, b) => a - b);

        sortedLevels.forEach(level => {
          const effect = graduatedEffects[level];
          if (!effect) return;

          let mechanicsText = '';
          const requiredToxics = effect.requiredToxicTypes || {};
          const requiredCount = Object.values(requiredToxics).reduce((sum, count) => sum + count, 0);

          if (requiredCount > 0) {
            const toxicNames = Object.entries(requiredToxics)
              .filter(([_, count]) => count > 0)
              .map(([type, count]) => {
                const capitalizedType = type.charAt(0).toUpperCase() + type.slice(1);
                return count > 1 ? `${count}x ${capitalizedType}` : capitalizedType;
              });

            mechanicsText = `${requiredCount} Toxic${requiredCount > 1 ? 's' : ''} (${toxicNames.join(', ')})`;
          } else {
            mechanicsText = `${level} Toxic${level > 1 ? 's' : ''}`;
          }

          if (effect.formula && effect.formula !== 'damage') {
            mechanicsText += `: ${effect.formula}`;
          }

          if (effect.description && effect.description !== mechanicsText) {
            mechanicsText += ` - ${effect.description}`;
          }

          graduatedElements.push({
            effectName: 'Toxic Consumer',
            mechanicsText: mechanicsText,
            systemType: 'Graduated Effects',
            system: 'graduated_effects'
          });
        });
      });
    }

    // Check for graduated effects in chord and toxic system mechanics
    if (spell.effectMechanicsConfigs) {
      Object.entries(spell.effectMechanicsConfigs).forEach(([, config]) => {
        if (!config?.enabled) return;

        // Handle Chord System graduated effects
        if (config.system === 'CHORD_SYSTEM' && config.type === 'chord') {
          const graduatedEffects = config.chordOptions?.graduatedEffects;
          if (!graduatedEffects || Object.keys(graduatedEffects).length === 0) return;

          // Sort levels numerically
          const sortedLevels = Object.keys(graduatedEffects)
            .map(Number)
            .sort((a, b) => a - b);

          sortedLevels.forEach(level => {
            const effect = graduatedEffects[level];
            if (!effect) return;

            let mechanicsText = '';

            // Determine match type and requirements
            const requiredChords = effect.requiredToxicTypes || {};
            const requiredChordNames = Object.keys(requiredChords).map(chordId => {
              const chordName = chordId.charAt(0).toUpperCase() + chordId.slice(1);
              const count = requiredChords[chordId];
              return count > 1 ? `${chordName} (${count})` : chordName;
            });

            // Always show specific chord functions if they are configured
            if (requiredChordNames.length > 0) {
              mechanicsText = `${requiredChordNames.join(', ')}`;
            } else {
              mechanicsText = `${level} Chord Function${level > 1 ? 's' : ''}`;
            }

            if (effect.formula && effect.formula !== 'damage') {
              mechanicsText += `: ${effect.formula}`;
            }

            if (effect.description && effect.description !== mechanicsText) {
              mechanicsText += ` - ${effect.description}`;
            }

            graduatedElements.push({
              effectName: 'Chord System',
              mechanicsText: mechanicsText,
              systemType: 'Graduated Effects',
              system: 'graduated_effects'
            });
          });
        }

        // Handle Toxic System graduated effects
        if (config.system === 'TOXIC_SYSTEM' && (config.type === 'toxic_applier' || config.type === 'toxic_consumer')) {
          const graduatedEffects = config.toxicOptions?.toxicEffects;
          if (!graduatedEffects || Object.keys(graduatedEffects).length === 0) return;

          // Sort levels numerically
          const sortedLevels = Object.keys(graduatedEffects)
            .map(Number)
            .sort((a, b) => a - b);

          sortedLevels.forEach(level => {
            const effect = graduatedEffects[level];
            if (!effect) return;

            let mechanicsText = '';

            // Determine match type and requirements

            const requiredToxics = effect.requiredToxicTypes || {};
            const requiredToxicNames = Object.keys(requiredToxics).map(toxicId => {
              const toxicName = toxicId.charAt(0).toUpperCase() + toxicId.slice(1);
              const count = requiredToxics[toxicId];
              return count > 1 ? `${toxicName} (${count})` : toxicName;
            });

            // Always show specific toxic types if they are configured
            if (requiredToxicNames.length > 0) {
              mechanicsText = `${requiredToxicNames.join(', ')}`;
            } else {
              mechanicsText = `${level} Toxic Type${level > 1 ? 's' : ''}`;
            }

            if (effect.formula && effect.formula !== 'damage') {
              mechanicsText += `: ${effect.formula}`;
            }

            if (effect.description && effect.description !== mechanicsText) {
              mechanicsText += ` - ${effect.description}`;
            }

            graduatedElements.push({
              effectName: 'Toxic System',
              mechanicsText: mechanicsText,
              systemType: 'Graduated Effects',
              system: 'graduated_effects'
            });
          });
        }
      });
    }

    return graduatedElements;
  };

  // Helper function to process individual mechanic configurations
  const processMechanicConfig = (config, effectName) => {
    let mechanicsText = '';
    let systemType = '';

    switch (config.system) {
      case 'COMBO_POINTS':
        systemType = 'Combo Points';
        if (config.type === 'builder') {
          const genAmount = config.comboOptions?.generationAmount || 1;
          mechanicsText = `Generates ${genAmount} combo point${Number(genAmount) === 1 ? '' : 's'}`;
        } else if (config.type === 'spender') {
          const count = config.thresholdValue || 1;
          mechanicsText = `Requires ${count} combo point${Number(count) === 1 ? '' : 's'}`;
          if (config.comboOptions?.consumptionRule === 'all') {
            mechanicsText += ' (consumes all)';
          } else if (config.comboOptions?.consumptionRule === 'none') {
            mechanicsText += ' (no consumption)';
          }
        }
        break;

        case 'PROC_SYSTEM':
          systemType = 'Proc System';
          mechanicsText = `${config.procOptions?.procChance || 15}% chance to trigger`;
          if (config.procOptions?.spellId) {
            // Try to find the spell name from the library context
            const linkedSpell = library?.spells?.find(s => s.id === config.procOptions.spellId);
            if (linkedSpell) {
              // Create a simple spell description
              let spellDesc = linkedSpell.name;

              // Add basic damage/healing info if available
              if (linkedSpell.damageConfig?.formula) {
                spellDesc += ` (${linkedSpell.damageConfig.formula} damage)`;
              } else if (linkedSpell.healingConfig?.formula) {
                spellDesc += ` (${linkedSpell.healingConfig.formula} healing)`;
              } else if (linkedSpell.buffConfig?.formula) {
                spellDesc += ` (${linkedSpell.buffConfig.formula} buff)`;
              }

              mechanicsText += ` ${spellDesc}`;
            } else {
              mechanicsText += ' linked spell';
            }
          } else {
            mechanicsText += ' additional effect';
          }
          if (config.procOptions?.triggerLimit > 1) {
            mechanicsText += ` (max ${config.procOptions.triggerLimit}/round)`;
          }
          break;

        case 'TOXIC_SYSTEM':
          systemType = 'Toxic System';
          if (config.type === 'toxic_applier') {
            const toxicTypes = config.toxicOptions?.selectedToxicTypes || {};
            const duration = config.toxicOptions?.duration || 3;
            const durationType = config.toxicOptions?.durationType || 'rounds';

            // Create detailed toxic effects list
            const toxicEffects = [];
            Object.entries(toxicTypes).forEach(([type, count]) => {
              if (count > 0) {
                const capitalizedType = type.charAt(0).toUpperCase() + type.slice(1);
                toxicEffects.push(`${count}x ${capitalizedType}`);
              }
            });

            if (toxicEffects.length > 0) {
              mechanicsText = `Applies ${toxicEffects.join(', ')} for ${duration} ${durationType}`;
            } else {
              mechanicsText = 'Applies toxic effects (not configured)';
            }
          } else if (config.type === 'toxic_consumer') {
            const toxicTypes = config.toxicOptions?.selectedToxicTypes || {};
            const consumptionRule = config.toxicOptions?.consumptionRule || 'all';
            const updateFormula = config.toxicOptions?.updateFormula;

            // Create detailed consumption description
            const consumedEffects = [];
            Object.entries(toxicTypes).forEach(([type, count]) => {
              if (count > 0) {
                const capitalizedType = type.charAt(0).toUpperCase() + type.slice(1);
                consumedEffects.push(`${count}x ${capitalizedType}`);
              }
            });

            if (consumedEffects.length > 0) {
              mechanicsText = `Consumes ${consumedEffects.join(', ')}`;
              if (updateFormula) {
                mechanicsText += ' for enhanced effects';
              }
            } else {
              const ruleText = consumptionRule === 'all' ? 'all toxics' :
                             consumptionRule === 'specific' ? 'specific toxics' :
                             'threshold-based toxics';
              mechanicsText = `Consumes ${ruleText} for enhanced effects`;
            }
          }
          break;

        case 'CHORD_SYSTEM':
          systemType = 'Chord System';
          if (config.type === 'chord') {
            const recipeDisplay = config.chordOptions?.recipeDisplay || [];
            if (recipeDisplay.length > 0) {
              const recipeNames = recipeDisplay.map(chord => chord.name).join(' → ');
              mechanicsText = `Requires chord: ${recipeNames}`;
              if (config.chordOptions?.improvisationWindow) {
                mechanicsText += ` (${config.chordOptions.improvisationWindow} rounds)`;
              }
            } else {
              mechanicsText = 'Requires chord sequence (not configured)';
            }
          } else if (config.type === 'note') {
            const chordFunction = config.chordOptions?.chordFunction || 'tonic';
            // Capitalize the chord function name
            const functionName = chordFunction.charAt(0).toUpperCase() + chordFunction.slice(1).replace('_', ' ');
            mechanicsText = `Plays ${functionName} note`;
          } else if (config.type === 'wildcard') {
            mechanicsText = 'Wildcard note (any chord function)';
          } else if (config.type === 'extender') {
            const duration = config.chordOptions?.extendDuration || 1;
            mechanicsText = `Extends improvisation window by ${duration} round${duration !== 1 ? 's' : ''}`;
          }
          break;

        case 'STATE_REQUIREMENTS': {
          systemType = 'State Requirements';
          const subject = config.stateOptions?.targetType === 'caster' ? 'caster' : 'target';
          if (config.type === 'combat_state') {
            const combatState = config.stateOptions?.combatState || 'in_combat';
            const stateLabels = {
              'in_combat': 'in combat',
              'out_of_combat': 'out of combat',
              'stealthed': 'stealthed',
              'surprised': 'surprised',
              'bloodied': 'bloodied'
            };
            const label = stateLabels[combatState] || combatState.replace('_', ' ');
            mechanicsText = `Enhanced when ${subject} is ${label}`;
          } else {
            const isHealth = config.type === 'health_threshold';
            const rawResource = isHealth ? 'health' : (config.stateOptions?.resourceType || 'mana');
            const resourceType = rawResource === 'health' && !isHealth ? 'mana' : rawResource;
            const thresholdType = config.stateOptions?.thresholdType || 'below';
            const thresholdValue = config.stateOptions?.thresholdValue ?? (isHealth ? 20 : 50);
            const capitalizedResource = resourceType.charAt(0).toUpperCase() + resourceType.slice(1);

            mechanicsText = `Enhanced when ${subject} ${capitalizedResource} is ${thresholdType} ${thresholdValue}%`;
          }
          if (config.stateOptions?.modifiedFormula) {
            mechanicsText += ` (formula becomes: ${config.stateOptions.modifiedFormula})`;
          }
          break;
        }

        case 'FORM_SYSTEM':
          systemType = 'Form System';
          const formType = config.formOptions?.formType?.replace('_', ' ') || 'specific form';
          const requiresForm = config.formOptions?.requiresForm;
          const bonusType = config.formOptions?.bonusType || 'damage';
          const bonusAmount = config.formOptions?.bonusAmount || 20;
          const formSpellId = config.formOptions?.formSpellId;

          const capitalizedForm = formType.split(' ').map(word =>
            word.charAt(0).toUpperCase() + word.slice(1)
          ).join(' ');

          mechanicsText = `${requiresForm ? 'Requires' : 'Enhanced by'} ${capitalizedForm}`;

          // Add bonus information
          mechanicsText += ` (+${bonusAmount}% ${bonusType})`;

          // Add form spell information if available
          if (formSpellId) {
            const formSpell = library?.spells?.find(s => s.id === formSpellId);
            if (formSpell) {
              mechanicsText += ` using ${formSpell.name}`;
            } else {
              mechanicsText += ` using linked form spell`;
            }
          }
          break;

        case 'PROPHECY':
        case 'PROPHECY_SYSTEM':
          systemType = 'Prophecy';
          if (config.type === 'prophecy_builder') {
            const range = config.prophecyOptions?.rangeDice || 'd8+d6';
            const res = config.prophecyOptions?.resolutionDie || 'd6';
            mechanicsText = `Sets Prophecy (${range} vs ${res})`;
          } else if (config.type === 'prophecy_detonator') {
            mechanicsText = 'Resolves active prophecies on target';
          } else {
            mechanicsText = 'Prophecy mechanic';
          }
          break;

        default:
          systemType = config.system ? config.system.replace('_', ' ') : 'Mechanic';
          mechanicsText = `${systemType.toLowerCase()} mechanic`;
      }

    if (mechanicsText) {
      return {
        effectName,
        mechanicsText,
        systemType,
        system: config.system
      };
    }

    return null;
  };

  // ===== CHANCE ON HIT FORMATTING =====

  return {
    formatSpellComponents,
    formatMaterialComponentsText,
    formatMechanics,
    formatGraduatedEffects,
    processMechanicConfig,
  };
};

export default useComponentFormatters;