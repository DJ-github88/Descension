import React, { useMemo } from 'react';
import {
  explainExecution,
  draftSubject,
  STATES,
  reviewClassId
} from '../../utils/executionCompatibility';
import {
  definitionFromWizard,
  CHANNELED_CAPABILITY,
  PASSIVE_ENTRY_CAPABILITY,
  PASSIVE_TURN_CAPABILITY,
  OUTCOME_CAPABILITY,
  FLOW_CAPABILITY
} from '../../../../services/authoredAbility';
import { explain as explainPlan, authoredScopes } from '../../../../services/executionPlan';
import { triggerPlanForRecord } from './spellTriggerPresentation';
import { saveDisclosureForRecord } from './spellSavePresentation';
import {
  extractPeriodicTiming,
  formatAuthoredExpiry,
  isSupportedCombatCooldown
} from './spellTimingPresentation';
import {
  compileOutcomeTable,
  describeBranchEffect,
  describeMatcher,
  CARD_UNSETTLED_REASON,
  WEIGHTED_COIN_REFUSAL
} from '../../../../services/randomOutcome';
import { readTickFormulas, hasVariedTickFormulas } from '../../utils/channelTickFormulas';
import { extractFlowAuthoringFromRecord } from '../../../../services/hunterFlow';
import { getP9MinstrelPairSpec } from '../../../../data/classes/minstrel/p9MinstrelPair';
import { formatMaterialRequirementLabel, normalizeMaterialComponentRefs } from '../../utils/spellMaterialLinks';
import './SpellCompatibilityCard.css';

const STATE_BADGES = Object.freeze({
  [STATES.EXECUTABLE]: { status: 'supported', label: 'Prism-supported' },
  [STATES.PARTIAL]: { status: 'partial', label: 'Partially automated' },
  [STATES.BLOCKED]: { status: 'blocked', label: 'Blocked pending decision' },
  [STATES.UNSUPPORTED]: { status: 'manual', label: 'Manual / stored only' }
});

const ABILITY_ABBR = Object.freeze({
  strength: 'STR',
  agility: 'AGI',
  constitution: 'CON',
  intelligence: 'INT',
  spirit: 'SPI',
  charisma: 'CHA'
});

const EXTRA_EFFECT_LABELS = Object.freeze({
  buff: 'Buff',
  debuff: 'Debuff',
  utility: 'Utility',
  summoning: 'Summon',
  summon: 'Summon',
  transformation: 'Transform',
  purification: 'Purification',
  restoration: 'Restoration'
});

function capFirst(value) {
  const text = String(value || '').trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : '';
}

function abbrAbility(name) {
  const key = String(name || '').toLowerCase();
  return ABILITY_ABBR[key] || String(name || '').toUpperCase() || 'SAVE';
}

function isTwoTargetCompiled(def) {
  return Boolean(def?.effects?.damage && def?.effects?.healing);
}

function isTwoTargetDraft(draft) {
  return Boolean(
    draft?.targetingMode === 'effect' &&
    draft?.effectTargeting &&
    typeof draft.effectTargeting === 'object' &&
    Object.keys(draft.effectTargeting).length >= 2
  );
}

function formatRangeSuffix(rangeType, rangeFeet) {
  if (rangeType === 'touch') return rangeFeet ? `Touch (${rangeFeet} ft)` : 'Touch';
  if (rangeType === 'sight') return 'Sight';
  if (rangeType === 'unlimited') return 'Unlimited';
  return Number.isFinite(rangeFeet) && rangeFeet > 0 ? `${rangeFeet} ft` : '';
}

function formatTargetConfig(tCfg) {
  if (!tCfg || typeof tCfg !== 'object') return '';
  if (tCfg.kind === 'self_centered_radius') {
    return `Self-centered ${tCfg.radiusFeet} ft (${tCfg.restriction || 'enemy'} enters)`;
  }
  if (tCfg.kind === 'area' || tCfg.targetingType === 'area') {
    const isLine = tCfg.aoeShape === 'line';
    const len = tCfg.lengthFeet ?? tCfg.aoeParameters?.length;
    const wid = tCfg.widthFeet ?? tCfg.aoeParameters?.width;
    const rad = tCfg.radiusFeet ?? tCfg.aoeParameters?.radius;
    const rng = tCfg.rangeFeet ?? tCfg.rangeDistance;
    if (isLine) return len && wid ? `${len}×${wid} ft line` : 'Line area';
    return [rad ? `Placed ${rad} ft circle` : 'Area', rng ? `${rng} ft` : ''].filter(Boolean).join(', ');
  }
  const restriction = tCfg.restriction ||
    (Array.isArray(tCfg.targetRestrictions) && tCfg.targetRestrictions.length === 1
      ? tCfg.targetRestrictions[0]
      : tCfg.targetRestriction);
  if (tCfg.kind === 'self' || tCfg.targetingType === 'self' || tCfg.rangeType === 'self_centered' || restriction === 'self') {
    return 'Self';
  }
  const base = restriction === 'enemy'
    ? '1 enemy'
    : restriction === 'ally'
      ? '1 ally'
      : '1 creature';
  const sel = tCfg.selectionMethod || tCfg.targetSelectionMethod;
  const scoped = sel === 'lowest_health' ? `${base} (lowest HP)` : base;
  const dist = formatRangeSuffix(tCfg.rangeType, tCfg.rangeFeet ?? tCfg.rangeDistance);
  return [scoped, dist].filter(Boolean).join(', ');
}

function resolveEffectTarget(effectKey, draft, def) {
  const compiledTarget = def?.effects?.[effectKey]?.targeting;
  if (compiledTarget) {
    return { targetText: formatTargetConfig(compiledTarget), targetScope: 'per-effect' };
  }
  const perEffectDraft = (draft?.targetingMode === 'effect' || draft?.effectTargeting?.[effectKey])
    ? draft?.effectTargeting?.[effectKey]
    : null;
  if (perEffectDraft) {
    return { targetText: formatTargetConfig(perEffectDraft) || 'Set at table', targetScope: 'per-effect' };
  }
  const shared = formatTargetConfig(def?.targeting) || formatTargetConfig(draft?.targetingConfig) || 'Set at table';
  return { targetText: shared, targetScope: 'shared' };
}

function formatConditionText(authored, cond, draft) {
  const effectKind = authored?.effect || cond?.kind;
  const label = authored?.label || cond?.label;
  if (effectKind === 'stunned') return 'Canonical Stunned: target cannot act or move';
  if (effectKind === 'movement') {
    const feet = authored?.movementFeet ?? cond?.feet ?? 0;
    return `${label || 'Movement'}: Movement ${feet > 0 ? '+' : '−'}${Math.abs(feet)} ft`;
  }
  if (effectKind === 'attribute') {
    const attr = authored?.attribute || cond?.attribute || 'Attribute';
    const amt = authored?.attributeAmount ?? cond?.amount ?? 0;
    const attrLabel = capFirst(attr);
    return `${label || attrLabel}: ${attrLabel} ${amt > 0 ? '+' : '−'}${Math.abs(amt)}`;
  }
  if (effectKind === 'damageReduction') {
    const amt = authored?.damageReduction ?? authored?.drAmount ?? cond?.amount ?? 0;
    return `${label || 'Flat Damage Reduction'}: Flat Damage Reduction +${Math.abs(amt)}`;
  }
  if (draft?.buffConfig) {
    const mod = Array.isArray(draft.buffConfig.statModifiers) ? draft.buffConfig.statModifiers[0] : null;
    const buffLabel = draft.buffConfig.label || mod?.name || 'Buff';
    if (mod?.id === 'damage_reduction' && Number.isFinite(mod.magnitude)) {
      return `${buffLabel}: Flat Damage Reduction +${Math.abs(mod.magnitude)}`;
    }
    if (mod?.id === 'movement_speed' && Number.isFinite(mod.magnitude)) {
      return `${buffLabel}: Movement ${mod.magnitude >= 0 ? '+' : '−'}${Math.abs(mod.magnitude)} ft`;
    }
    if (mod?.id && Number.isFinite(mod.magnitude)) {
      return `${buffLabel}: ${capFirst(mod.name || mod.id)} ${mod.magnitude >= 0 ? '+' : '−'}${Math.abs(mod.magnitude)}`;
    }
  }
  if (draft?.debuffConfig) {
    const pen = Array.isArray(draft.debuffConfig.statPenalties) ? draft.debuffConfig.statPenalties[0] : null;
    const debuffLabel = draft.debuffConfig.label || pen?.name || 'Debuff';
    if (pen?.id === 'movement_speed' && Number.isFinite(pen.magnitude)) {
      return `${debuffLabel}: Movement −${Math.abs(pen.magnitude)} ft`;
    }
    if (pen?.id && Number.isFinite(pen.magnitude)) {
      return `${debuffLabel}: ${capFirst(pen.name || pen.id)} −${Math.abs(pen.magnitude)}`;
    }
  }
  return '';
}

function nativeDurationLabel(cfg) {
  if (!cfg || typeof cfg !== 'object') return '';
  if (cfg.durationType === 'gm_manual') return cfg.label ? `GM removes (${cfg.label})` : 'GM removes';
  if (cfg.durationType === 'target_turn_start' || cfg.durationType === 'target_turn_end') {
    const policy = cfg.durationType === 'target_turn_start'
      ? (cfg.durationValue >= 2 ? 'target-start-count' : 'target-next-start')
      : (cfg.durationValue >= 2 ? 'target-end-count' : 'target-next-end');
    return formatAuthoredExpiry(policy, cfg.durationValue) || '';
  }
  if (cfg.durationType === 'permanent') return 'Permanent (GM removes)';
  if (Number.isFinite(cfg.durationValue) && cfg.durationUnit) return `${cfg.durationValue} ${cfg.durationUnit}`;
  if (Number.isFinite(cfg.duration) && cfg.durationType) return `${cfg.duration} ${cfg.durationType}`;
  return '';
}

function formatPriceText(draft, def, rootRecord) {
  const rc = def?.resourceCost || draft?.resourceCost;
  const p9Minstrel = getP9MinstrelPairSpec(rootRecord) || getP9MinstrelPairSpec(draft);
  const parts = [];
  if (rc && Number.isFinite(rc.actionPoints)) parts.push(`${rc.actionPoints} AP`);
  const mana = Number.isFinite(rc?.mana)
    ? rc.mana
    : Number.isFinite(rc?.resourceValues?.mana)
      ? rc.resourceValues.mana
      : null;
  if (mana !== null) parts.push(`${mana} mana`);
  if (p9Minstrel) parts.push(p9Minstrel.classPriceLabel);
  else if (def?.classPayment?.domain) parts.push(`${def.classPayment.domain} class cost`);
  return parts.join(', ');
}

function formatCooldownText(cooldownConfig, compiledCooldown, isRecordManual) {
  if (compiledCooldown?.value > 0) {
    const n = compiledCooldown.value;
    return `Cooldown: ${n} caster turn${n === 1 ? '' : 's'}`;
  }
  if (isSupportedCombatCooldown(cooldownConfig)) {
    const val = cooldownConfig.cooldownValue ?? cooldownConfig.value;
    const n = Number.isSafeInteger(val) ? val : 1;
    return `Cooldown: ${n} caster turn${n === 1 ? '' : 's'}${isRecordManual ? ' (manual)' : ''}`;
  }
  if (cooldownConfig?.cooldownType && cooldownConfig.cooldownType !== 'none') {
    return 'Cooldown: manual at table';
  }
  return '';
}

function matchComponentKey(scope, effectKey) {
  const cid = scope?.componentId;
  if (!cid || !cid.includes(':')) return false;
  const suffix = cid.slice(cid.indexOf(':') + 1).toLowerCase();
  const target = effectKey.toLowerCase();
  return suffix === target || suffix.startsWith(`${target}_`);
}

function resolveEffectTrigger({
  effectKey,
  isChanneled,
  channelMeta,
  def,
  draft,
  saveInfo,
  periodicInfo,
  triggerPlan,
  isHealingFollowUp,
  planView,
  scopes,
  isNonExecutable
}) {
  if (isChanneled && channelMeta) {
    return {
      triggerText: `Each caster turn ${channelMeta.unit} (${channelMeta.maxDur} tick${channelMeta.maxDur === 1 ? '' : 's'}; GM resolves roll)`,
      triggerManual: true
    };
  }
  if (effectKey === 'periodic' && periodicInfo) {
    return {
      triggerText: `Target turn ${periodicInfo.boundary} (${periodicInfo.ticks} tick${periodicInfo.ticks === 1 ? '' : 's'}; GM resolves roll)`,
      triggerManual: true
    };
  }
  if (def?.capability === PASSIVE_ENTRY_CAPABILITY) {
    return {
      triggerText: `When ${def.targeting?.restriction || 'enemy'} enters ${def.targeting?.radiusFeet} ft radius`,
      triggerManual: false
    };
  }
  if (def?.capability === PASSIVE_TURN_CAPABILITY) {
    const boundary = def.trigger?.kind === 'turn_start' ? 'turn start' : 'turn end';
    return {
      triggerText: `On ${def.trigger?.whoseTurn || 'owner'} ${boundary}`,
      triggerManual: false
    };
  }

  const componentTriggers = (planView?.triggers || []).filter((t) => matchComponentKey(t.scope, effectKey));
  const componentRefusals = (planView?.manual || []).filter((m) => matchComponentKey(m.scope, effectKey));
  const scopeEntries = (scopes?.entries || []).filter((e) => matchComponentKey(e.scope, effectKey));

  if (effectKey === 'control' || effectKey === 'debuff') {
    if (def?.effects?.critGate) {
      return { triggerText: 'On critical hit (max damage die roll)', triggerManual: false };
    }
    if (saveInfo && saveInfo.component !== 'direct-damage') {
      return saveInfo.executable
        ? { triggerText: `On failed ${saveInfo.label} save (GM records outcome)`, triggerManual: true }
        : { triggerText: `On failed ${saveInfo.label || 'save'} (manual GM resolution)`, triggerManual: true };
    }
    if (effectKey === 'debuff' && !isNonExecutable) {
      return { triggerText: 'On cast · No saving throw', triggerManual: false };
    }
  }

  if (effectKey === 'damage') {
    if (def?.componentWatch) {
      return {
        triggerText: 'On cast · watches this part → offers paired follow-up (≥ 1 base HP)',
        triggerManual: false
      };
    }
    if (saveInfo?.component === 'direct-damage') {
      const halves = saveInfo.save?.outcome === 'halves';
      return {
        triggerText: `On cast · ${saveInfo.label || 'Save'} (${halves ? 'halves' : 'negates'}; GM records outcome)`,
        triggerManual: true
      };
    }
  }

  if (componentTriggers.length > 0) {
    const first = componentTriggers[0];
    if (!first.executable) {
      return {
        triggerText: `On cast · stored trigger (manual): "${first.name || 'Trigger'}"`,
        triggerManual: true
      };
    }
    return { triggerText: `On cast · ${first.name || 'Trigger'}`, triggerManual: false };
  }

  if (componentRefusals.length > 0) {
    const name = scopeEntries[0]?.name || componentRefusals[0].section || 'rule';
    return {
      triggerText: `On cast · stored rule (manual): ${name}`,
      triggerManual: true
    };
  }

  if ((effectKey === 'damage' || effectKey === 'healing') && saveInfo?.executable && saveInfo.component !== 'direct-damage') {
    return { triggerText: 'On cast (applies on both save outcomes)', triggerManual: false };
  }

  const isWatch = Boolean(triggerPlan?.runs && triggerPlan.heading === 'Watched part trigger');
  if (triggerPlan?.runs && !isWatch) {
    return {
      triggerText: isHealingFollowUp
        ? 'Offered after another cast restores ≥ 1 HP'
        : 'Offered after another cast removes ≥ 1 base HP',
      triggerManual: false
    };
  }

  const wholeTriggers = (planView?.triggers || []).filter((t) => t.scope?.kind === 'whole-spell' && !t.executable);
  if (wholeTriggers.length > 0) {
    return {
      triggerText: `Stored trigger (manual): "${wholeTriggers[0].name || 'Trigger'}"`,
      triggerManual: true
    };
  }

  if (draft?.spellType === 'TRAP') {
    return { triggerText: 'Trap triggered at table (GM-managed)', triggerManual: true };
  }

  if (effectKey === 'buff' && !isNonExecutable && componentTriggers.length === 0 && componentRefusals.length === 0 && !triggerPlan?.runs && wholeTriggers.length === 0) {
    return { triggerText: 'On cast · No saving throw (beneficial effect)', triggerManual: false };
  }

  return {
    triggerText: isNonExecutable ? 'On cast (resolved at table)' : 'On cast',
    triggerManual: isNonExecutable
  };
}

function buildEffectRows({
  draft,
  def,
  isChanneled,
  channelMeta,
  periodicInfo,
  saveInfo,
  outcomeMeta,
  triggerPlan,
  isHealingFollowUp,
  planView,
  scopes,
  isNonExecutable
}) {
  const rows = [];
  const pushRow = (id, key, kindLabel, effectText) => {
    const { targetText, targetScope } = resolveEffectTarget(key, draft, def);
    const { triggerText, triggerManual } = resolveEffectTrigger({
      effectKey: key,
      isChanneled,
      channelMeta,
      def,
      draft,
      saveInfo,
      periodicInfo,
      triggerPlan,
      isHealingFollowUp,
      planView,
      scopes,
      isNonExecutable
    });
    rows.push({ id, key, kindLabel, effectText, targetText, targetScope, triggerText, triggerManual });
  };

  if (isChanneled && channelMeta) {
    const label = channelMeta.rawTickKind === 'healing' ? 'Healing' : 'Damage';
    pushRow('channeled-tick', channelMeta.rawTickKind === 'healing' ? 'healing' : 'damage', label, `${channelMeta.tickEffectText} (${channelMeta.maxDur} ticks)`);
    return rows;
  }

  const types = Array.isArray(draft?.effectTypes) ? draft.effectTypes : [];

  // Damage
  const compiledDmg = def?.effects?.damage || (def?.effects?.direct?.kind === 'damage' ? def.effects.direct : null) || (def?.effect?.kind === 'damage' ? def.effect : null);
  if (compiledDmg) {
    const elem = compiledDmg.damageTypes?.length ? ` ${compiledDmg.damageTypes[0]}` : '';
    pushRow('damage', 'damage', 'Damage', `Deal ${compiledDmg.formula}${elem} damage`);
  } else if (types.includes('damage') && draft?.damageConfig?.formula) {
    const elem = draft.damageConfig.elementType ? ` ${draft.damageConfig.elementType}` : '';
    pushRow('damage', 'damage', 'Damage', `Deal ${draft.damageConfig.formula}${elem} damage`);
  }

  // Healing
  const compiledHeal = def?.effects?.healing || (def?.effects?.direct?.kind === 'healing' ? def.effects.direct : null) || (def?.effect?.kind === 'healing' ? def.effect : null);
  if (compiledHeal) {
    pushRow('healing', 'healing', 'Healing', `Restore ${compiledHeal.formula} HP`);
  } else if (types.includes('healing') && draft?.healingConfig?.formula) {
    pushRow('healing', 'healing', 'Healing', `Restore ${draft.healingConfig.formula} HP`);
  }

  // Periodic or Control / Native Buff / Native Debuff / Rider
  const authoredCond = draft?.controlConfig?.authoredCondition;
  const compiledCond = def?.effects?.condition || (def?.effect?.kind === 'condition' ? def.effect : null);
  const handledExtra = new Set();
  if (periodicInfo) {
    const elem = periodicInfo.damageType ? ` ${periodicInfo.damageType}` : '';
    pushRow('periodic', 'periodic', 'Periodic', `${periodicInfo.label}: ${periodicInfo.formula}${elem} ${periodicInfo.kind}/tick (${periodicInfo.ticks} ticks)`);
  } else if (!authoredCond && compiledCond && (types.includes('buff') || types.includes('debuff'))) {
    const isDebuff = types.includes('debuff');
    const rowKey = isDebuff ? 'debuff' : 'buff';
    const rowLabel = isDebuff ? 'Debuff' : 'Buff';
    const rider = formatConditionText(null, compiledCond, draft) || `${rowLabel} effect`;
    pushRow(rowKey, rowKey, rowLabel, rider);
    handledExtra.add(rowKey);
  } else if (authoredCond || compiledCond) {
    const rider = formatConditionText(authoredCond, compiledCond, draft) || 'Condition effect';
    pushRow('control', 'control', 'Control', rider);
  } else if (types.includes('control')) {
    pushRow('control', 'control', 'Control', 'Control effect');
  } else if (types.includes('buff') && draft?.buffConfig) {
    pushRow('buff', 'buff', 'Buff', formatConditionText(null, null, draft) || 'Buff effect');
    handledExtra.add('buff');
  } else if (types.includes('debuff') && draft?.debuffConfig) {
    pushRow('debuff', 'debuff', 'Debuff', formatConditionText(null, null, draft) || 'Debuff effect');
    handledExtra.add('debuff');
  }

  // Outcome table
  if (outcomeMeta) {
    pushRow('outcome', 'outcome', 'Outcome', `${outcomeMeta.mechanicSummary} (${outcomeMeta.branchCount} branches)`);
  }

  // Remaining authored effect types
  types.forEach((t) => {
    if (['damage', 'healing', 'control'].includes(t) || handledExtra.has(t)) return;
    const label = EXTRA_EFFECT_LABELS[t] || capFirst(t);
    pushRow(`effect-${t}`, t, label, `${label} effect`);
  });

  if (rows.length === 0) {
    pushRow('fallback', 'effect', 'Effect', 'Table-resolved effect');
  }

  return rows;
}

function buildFallbackCompat(def) {
  return {
    state: def.effects?.condition || def.save || def.effects?.save || def.targeting?.kind === 'area' || def.capability === CHANNELED_CAPABILITY ? STATES.PARTIAL : STATES.EXECUTABLE,
    title: 'Structurally compatible with a Prism route',
    summary: 'Checked from the provided compiled definition.',
    automated: [],
    manual: [],
    confirm: ['The owner approves the exact price, target and roll before anything is applied.', 'The GM confirms success and any final amount.'],
    reasons: [],
    preserved: [],
    next: [],
    notes: ['This is a structural check only. Room admission, ownership, current resources, and chosen targets are checked at cast time.']
  };
}

/**
 * Pure presentation model for SpellCompatibilityCard.
 * Consumes existing compatibility services only; never alters records or grants authority.
 */
export function buildCompatibilityCardModel(input, context = {}, { compatibility = null, definition = null } = {}) {
  const rawInput = input || (definition ? { name: definition.name || 'Admitted Ability', spellType: definition.spellType || 'ACTION', resourceCost: definition.resourceCost } : null);
  if (!rawInput || typeof rawInput !== 'object') return null;

  const subject = rawInput.authoredDraft ? rawInput : (draftSubject(rawInput) || rawInput);
  const draft = subject?.authoredDraft || subject || {};

  const compat = compatibility || (input ? explainExecution(subject, context) : buildFallbackCompat(definition));
  const compiled = definition
    ? { ok: true, definition }
    : definitionFromWizard(subject, {
      roomId: context.roomId,
      classId: reviewClassId(subject, context),
      definitionVersion: context.definitionVersion || 1
    });
  const def = compiled.ok ? compiled.definition : null;

  let planView = { triggers: [], manual: [] };
  try {
    planView = explainPlan(subject, compiled);
  } catch (_) {
    planView = { triggers: [], manual: [] };
  }

  let scopes = { entries: [], refusals: [] };
  try {
    scopes = authoredScopes(subject);
  } catch (_) {
    scopes = { entries: [], refusals: [] };
  }

  const triggerPlan = triggerPlanForRecord(subject, compiled);
  const saveInfo = saveDisclosureForRecord(subject);
  const periodicInfo = extractPeriodicTiming(subject);
  const flowAuthoring = extractFlowAuthoringFromRecord(subject);

  const isChanneled = Boolean(def?.capability === CHANNELED_CAPABILITY || draft.spellType === 'CHANNELED');
  const isPassive = Boolean(def?.capability === PASSIVE_ENTRY_CAPABILITY || def?.capability === PASSIVE_TURN_CAPABILITY || draft.spellType === 'PASSIVE');
  const isWatch = Boolean(triggerPlan?.runs && triggerPlan.heading === 'Watched part trigger');
  const isFollowUp = Boolean(triggerPlan?.runs && !isWatch);
  const isHealingFollowUp = Boolean(
    def?.followUp === 'follow-up-after-healing' ||
    triggerPlan?.lines?.some((line) => line.kind === 'event' && line.text.includes('immediate healing'))
  );
  const isNonExecutable = compat.state === STATES.UNSUPPORTED || compat.state === STATES.BLOCKED;
  const isRecordManual = !def && isNonExecutable;

  let channelMeta = null;
  if (isChanneled) {
    const ch = def?.channel || draft.typeConfig || {};
    const maxDur = ch.maxChannelDuration ?? draft.channelingConfig?.maxDuration ?? 3;
    const freq = ch.tickFrequency || draft.channelingConfig?.tickFrequency || 'END_OF_TURN';
    const unit = freq === 'START_OF_TURN' ? 'start' : 'end';
    const te = def?.tickEffect;
    const rawTickKind = te?.kind || (Array.isArray(draft.effectTypes) && draft.effectTypes[0]);
    const tickFormula = te?.formula || (rawTickKind === 'damage' ? draft.damageConfig?.formula : draft.healingConfig?.formula) || '';
    const draftTickRead = readTickFormulas(
      draft.channelingConfig?.perRoundFormulas,
      maxDur,
      rawTickKind === 'healing' ? 'healing' : 'damage',
      tickFormula
    );
    const tickFormulas = Array.isArray(te?.formulas) && te.formulas.length > 1
      ? te.formulas
      : (draftTickRead.ok && !draftTickRead.absent && hasVariedTickFormulas(draftTickRead.formulas) ? draftTickRead.formulas : null);
    const tickFormulaDisplay = tickFormulas ? tickFormulas.join(' → ') : tickFormula;
    const tickElem = te?.damageTypes?.[0] || draft.damageConfig?.elementType || draft.typeConfig?.school || '';
    const tickEffectText = rawTickKind === 'healing'
      ? `Restore ${tickFormulaDisplay} HP ${tickFormulas ? 'across ticks' : 'per tick'}`
      : `Deal ${tickFormulaDisplay}${tickElem ? ` ${tickElem}` : ''} damage ${tickFormulas ? 'across ticks' : 'per tick'}`;
    channelMeta = {
      maxDur,
      unit,
      rawTickKind,
      tickEffectText,
      rangeFeet: def?.targeting?.rangeFeet ?? draft.targetingConfig?.rangeDistance ?? 0,
      concDc: ch.concentrationDC ?? draft.channelingConfig?.concentrationDC,
      dcType: ch.dcType ?? draft.channelingConfig?.dcType
    };
  }

  let outcomeMeta = null;
  const outcomeRecord = draft.rollableTable?.enabled
    ? draft.rollableTable
    : (rawInput.rollableTable?.enabled ? rawInput.rollableTable : rawInput.mechanicsConfig?.rollableTable?.enabled ? rawInput.mechanicsConfig.rollableTable : null);
  if (outcomeRecord && Array.isArray(outcomeRecord.entries) && outcomeRecord.entries.length > 0) {
    const compiledOutcome = def?.capability === OUTCOME_CAPABILITY
      ? { ok: true, outcomeTable: def.outcomeTable }
      : compileOutcomeTable(outcomeRecord);
    const resType = outcomeRecord.resolutionType || 'DICE';
    const resCfg = outcomeRecord.resolutionConfig || {};
    const mechanicSummary = resType === 'CARDS'
      ? `Draw ${resCfg.cardCount || 1} ${resCfg.deckType === 'tarot' ? 'Tarot' : 'Standard'} card${(resCfg.cardCount || 1) === 1 ? '' : 's'}`
      : resType === 'COINS'
        ? `Flip ${resCfg.coinCount || 1} ${resCfg.coinType === 'weighted' ? 'weighted' : 'fair'} coin${(resCfg.coinCount || 1) === 1 ? '' : 's'}`
        : `Roll 1${resCfg.diceType || 'd6'}`;
    const branchCount = compiledOutcome.ok ? compiledOutcome.outcomeTable.branches.length : outcomeRecord.entries.length;
    const branches = compiledOutcome.ok
      ? compiledOutcome.outcomeTable.branches.map((b) => ({
        outcome: `${describeMatcher(b.matcher, compiledOutcome.outcomeTable.mechanic, compiledOutcome.outcomeTable.spec.count)} (${b.label})`,
        text: describeBranchEffect(b.effect)
      }))
      : outcomeRecord.entries.map((entry, idx) => ({
        outcome: entry.name || `Branch ${idx + 1}`,
        text: entry.description || entry.effectType || 'Branch effect'
      }));
    const note = resType === 'CARDS'
      ? CARD_UNSETTLED_REASON
      : (resType === 'COINS' && resCfg.coinType === 'weighted')
        ? WEIGHTED_COIN_REFUSAL
        : null;
    outcomeMeta = { mechanicSummary, branchCount, branches, note };
  }

  const effectRows = buildEffectRows({
    draft,
    def,
    isChanneled,
    channelMeta,
    periodicInfo,
    saveInfo,
    outcomeMeta,
    triggerPlan,
    isHealingFollowUp,
    planView,
    scopes,
    isNonExecutable
  });

  // Build When / Who / Cost / Result / Ends
  let whenValue = 'Instant action';
  if (isChanneled && channelMeta) {
    whenValue = `Channeled · ${channelMeta.maxDur} tick${channelMeta.maxDur === 1 ? '' : 's'} at ${channelMeta.unit} of caster's turn${channelMeta.maxDur === 1 ? '' : 's'}`;
  } else if (def?.capability === PASSIVE_ENTRY_CAPABILITY) {
    whenValue = `While active · ${def.targeting?.restriction || 'enemy'} enters ${def.targeting?.radiusFeet} ft radius`;
  } else if (def?.capability === PASSIVE_TURN_CAPABILITY) {
    const boundary = def.trigger?.kind === 'turn_start' ? 'turn start' : 'turn end';
    whenValue = `While active · ${def.trigger?.whoseTurn || 'owner'} ${boundary}`;
  } else if (draft.spellType === 'TRAP') {
    whenValue = 'Manual · Trap (table-managed)';
  } else if (draft.spellType && draft.spellType !== 'ACTION') {
    whenValue = `Manual · ${capFirst(String(draft.spellType).toLowerCase())}`;
  } else if (isFollowUp) {
    whenValue = isHealingFollowUp ? 'Offered after another cast restores ≥ 1 HP' : 'Offered after another cast removes ≥ 1 base HP';
  } else if (isWatch) {
    whenValue = 'Instant action · watches direct damage';
  }

  const uniqueTargets = Array.from(new Set(effectRows.map((r) => r.targetText).filter(Boolean)));
  const whoValue = uniqueTargets.length > 1
    ? effectRows.map((r) => `${r.kindLabel}: ${r.targetText}`).join(' · ')
    : (uniqueTargets[0] || 'Set at table');

  const priceText = formatPriceText(draft, def, subject);
  const costValue = isPassive && (!priceText || priceText === '0 AP, 0 mana')
    ? 'No cast cost (passive)'
    : isChanneled
      ? `${priceText || '0 AP, 0 mana'} (paid once at start)`
      : isRecordManual
        ? `${priceText || 'Tracked at table'}${priceText ? ' (tracked at table)' : ''}`
        : (priceText || '0 AP, 0 mana');

  let resultValue = effectRows.map((r) => r.effectText).join('; ');
  if (flowAuthoring) {
    resultValue = `${flowAuthoring.baseEffectSummary || resultValue}; ${flowAuthoring.flowBonusSummary || '+2 Flow bonus'}`;
  } else if (saveInfo?.executable && saveInfo.component === 'direct-damage') {
    const halves = saveInfo.save?.outcome === 'halves';
    resultValue = `${resultValue} (${abbrAbility(saveInfo.save?.ability)} DC ${saveInfo.save?.dc} save ${halves ? 'halves' : 'negates'})`;
  } else if (saveInfo && saveInfo.component !== 'direct-damage' && effectRows.some((r) => r.key === 'control' || r.key === 'debuff')) {
    const dmgPart = effectRows.find((r) => r.key === 'damage' || r.key === 'healing')?.effectText;
    const ctrlPart = effectRows.find((r) => r.key === 'control' || r.key === 'debuff')?.effectText;
    const saveTag = saveInfo.label ? `${saveInfo.label} save` : 'Save';
    resultValue = [dmgPart, `${saveTag} or ${ctrlPart}`].filter(Boolean).join('; ');
  }

  const cond = draft.controlConfig?.authoredCondition;
  const nativeCondCfg = draft.buffConfig || draft.debuffConfig;
  const expiryPolicy = periodicInfo?.expiryPolicy ?? cond?.expiryPolicy ?? def?.timing?.expiryPolicy;
  const expiryOcc = periodicInfo?.ticks ?? cond?.occurrences ?? def?.timing?.occurrences;
  const expiryDurationText = periodicInfo?.durationText || cond?.durationText || def?.timing?.durationText || nativeDurationLabel(nativeCondCfg);
  const structuredExpiry = formatAuthoredExpiry(expiryPolicy, expiryOcc);

  let endsBase = 'Instant';
  if (isChanneled && channelMeta) {
    const conc = channelMeta.concDc && channelMeta.dcType ? ` (${abbrAbility(channelMeta.dcType)} DC ${channelMeta.concDc})` : '';
    endsBase = `After tick ${channelMeta.maxDur}, target > ${channelMeta.rangeFeet || '?'} ft, Stunned/0 HP, or GM interrupts${conc}`;
  } else if (structuredExpiry) {
    endsBase = isRecordManual
      ? `${capFirst(structuredExpiry)} (tracked at table · GM removes)`
      : `${capFirst(structuredExpiry)} · GM can remove early`;
  } else if (periodicInfo || cond || def?.effects?.condition || def?.effect?.kind === 'condition' || (nativeCondCfg && expiryDurationText)) {
    endsBase = expiryDurationText ? `GM removes (${expiryDurationText})` : 'GM removes effect';
  } else if (isPassive) {
    endsBase = isRecordManual ? 'Manual at table' : 'Until GM revokes';
  } else if (draft.spellType === 'TRAP' || (draft.spellType && draft.spellType !== 'ACTION')) {
    endsBase = 'Resolved at table';
  }
  const cooldownText = formatCooldownText(draft.cooldownConfig, def?.cooldown, isRecordManual);
  const endsValue = [endsBase, cooldownText].filter(Boolean).join(' · ');

  const materialRefs = normalizeMaterialComponentRefs(
    draft?.resourceCost?.materialComponentRefs ??
    draft?.resourceCost?.materialComponents ??
    draft?.resourceCost?.materials
  ) || [];
  const materialSummary = materialRefs
    .map((ref) => `${ref.name || ref.definitionId}: ${formatMaterialRequirementLabel(ref)}`)
    .join(', ');

  const quickFacts = [
    { key: 'when', label: 'When', value: whenValue },
    { key: 'who', label: 'Who', value: whoValue },
    { key: 'cost', label: 'Cost', value: costValue },
    ...(materialSummary ? [{ key: 'materials', label: 'Materials', value: materialSummary }] : []),
    { key: 'result', label: 'Result', value: resultValue },
    { key: 'ends', label: 'Ends', value: endsValue }
  ];

  // Manual GM steps from compatibility data (never reads gmNote or roomId)
  const gmSteps = [];
  (compat.reasons || []).forEach((r) => gmSteps.push(`${r.label}: ${r.text}`));
  (compat.manual || []).forEach((text) => gmSteps.push(text));
  if (def?.capability === FLOW_CAPABILITY) {
    gmSteps.push('GM records hit or miss on the 2d6 Flow check and final damage.');
  }

  const twoTarget = isTwoTargetCompiled(def) || isTwoTargetDraft(draft);
  const typeBadge = isChanneled
    ? 'Channeled'
    : isPassive
      ? 'Passive'
      : draft.spellType === 'TRAP'
        ? 'Trap (Manual)'
        : isFollowUp
          ? 'Follow-up'
          : isWatch
            ? 'Watched cast'
            : twoTarget
              ? 'Two-target'
              : (draft.spellType && draft.spellType !== 'ACTION')
                ? capFirst(String(draft.spellType).toLowerCase())
                : 'Instant';

  return {
    name: draft.name || def?.name || 'Unnamed Spell',
    state: compat.state,
    supportBadge: STATE_BADGES[compat.state] || STATE_BADGES[STATES.UNSUPPORTED],
    typeBadge,
    quickFacts,
    effectRows,
    gmHeading: compat.state === STATES.PARTIAL ? 'Manual GM step' : 'Manual play',
    gmSteps,
    confirm: compat.confirm || [],
    automated: compat.automated || [],
    preserved: compat.preserved || [],
    next: compat.next || [],
    notes: compat.notes || [],
    summary: compat.summary || ''
  };
}

/**
 * Standalone read-only compatibility card showing When / Who / Cost / Result / Ends,
 * per-effect Target & Trigger rows, and manual GM steps from existing compatibility data.
 */
export default function SpellCompatibilityCard({
  record,
  draft,
  context = {},
  compatibility = null,
  definition = null,
  variant = 'saved',
  className = ''
}) {
  const input = record || draft;
  const model = useMemo(
    () => buildCompatibilityCardModel(input, context, { compatibility, definition }),
    [input, context, compatibility, definition]
  );

  if (!model) return null;

  const hasDetails = Boolean(
    model.summary ||
    variant === 'draft' ||
    model.automated.length > 0 ||
    model.confirm.length > 0 ||
    model.preserved.length > 0 ||
    model.next.length > 0 ||
    model.notes.length > 0
  );

  return (
    <article
      className={`spell-compat-card scc-${model.supportBadge.status}${className ? ` ${className}` : ''}`}
      aria-label={`Spell compatibility: ${model.name}`}
      data-compat-state={model.state}
    >
      <header className="scc-header">
        <div className="scc-title-group">
          <h3 className="scc-title">{model.name}</h3>
        </div>
        <div className="scc-badges">
          <span className="scc-badge scc-badge-status" data-compat-badge={model.supportBadge.status}>
            {model.supportBadge.label}
          </span>
          <span className="scc-badge scc-badge-type" data-compat-type={model.typeBadge}>
            {model.typeBadge}
          </span>
        </div>
      </header>

      <dl className="scc-facts" data-compat-facts="true">
        {model.quickFacts.map((fact) => (
          <div key={fact.key} className="scc-fact-row" data-compat-fact={fact.key}>
            <dt>{fact.label}</dt>
            <dd>{fact.value}</dd>
          </div>
        ))}
      </dl>

      <section className="scc-effects" aria-label="Effects, targets, and triggers" data-compat-effects="true">
        <div className="scc-effects-head" aria-hidden="true">
          <span>Effect</span>
          <span>Target</span>
          <span>Trigger</span>
        </div>
        <ul className="scc-effect-list">
          {model.effectRows.map((row) => (
            <li key={row.id} className="scc-effect-row" data-compat-effect-row={row.id}>
              <div className="scc-effect-cell scc-cell-effect" data-compat-effect-cell="effect">
                <span className="scc-effect-kind">{row.kindLabel}</span>
                <span className="scc-effect-text">{row.effectText}</span>
              </div>
              <div className="scc-effect-cell scc-cell-target" data-compat-effect-cell="target">
                <span className="scc-target-text">{row.targetText}</span>
                {row.targetScope === 'per-effect' && (
                  <span className="scc-target-scope">Per-effect</span>
                )}
              </div>
              <div
                className="scc-effect-cell scc-cell-trigger"
                data-compat-effect-cell="trigger"
                data-trigger-manual={row.triggerManual ? 'true' : 'false'}
              >
                <span className="scc-trigger-text">{row.triggerText}</span>
              </div>
            </li>
          ))}
        </ul>
      </section>

      {model.gmSteps.length > 0 ? (
        <div className="scc-gm-box" data-compat-gm-step="true">
          <p className="scc-gm-title">{model.gmHeading}</p>
          <ul className="scc-gm-list">
            {model.gmSteps.map((step, idx) => (
              <li key={idx}>{step}</li>
            ))}
          </ul>
        </div>
      ) : model.confirm.length > 0 ? (
        <div className="scc-confirm-line" data-compat-confirm="true">
          <span className="scc-confirm-label">Still confirmed by people:</span>{' '}
          <span>{model.confirm.join(' ')}</span>
        </div>
      ) : null}

      {hasDetails && (
        <details className="scc-details" data-compat-details="true">
          <summary>Compatibility details</summary>
          <div className="scc-details-body">
            {variant === 'draft' && (
              <p className="scc-detail-note">
                Draft check. The saved library copy is checked again, and that result is the one that counts.
              </p>
            )}
            {model.summary && <p className="scc-detail-summary">{model.summary}</p>}
            {model.automated.length > 0 && (
              <div className="scc-detail-group">
                <p className="scc-detail-head">Prism runs</p>
                <ul>{model.automated.map((t, i) => <li key={i}>{t}</li>)}</ul>
              </div>
            )}
            {model.confirm.length > 0 && (
              <div className="scc-detail-group">
                <p className="scc-detail-head">Still confirmed by people</p>
                <ul>{model.confirm.map((t, i) => <li key={i}>{t}</li>)}</ul>
              </div>
            )}
            {model.preserved.length > 0 && (
              <div className="scc-detail-group">
                <p className="scc-detail-head">Authored sections preserved ({model.preserved.length})</p>
                <ul>{model.preserved.map((item) => <li key={item.key}>{item.label}</li>)}</ul>
              </div>
            )}
            {model.next.length > 0 && (
              <div className="scc-detail-group">
                <p className="scc-detail-head">What to do</p>
                <ul>{model.next.map((t, i) => <li key={i}>{t}</li>)}</ul>
              </div>
            )}
            {model.notes.map((note, i) => (
              <p key={i} className="scc-detail-note">{note}</p>
            ))}
          </div>
        </details>
      )}
    </article>
  );
}
