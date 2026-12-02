'use strict';

/**
 * MYTHRILL A34 | Shared Class Resource Runtime & Adapter Registry
 *
 * Pure, deterministic shared module mirrored to server/shared/services/.
 * - Owns the 30-class resource catalog and the published adapter interface
 *   (`class-resource-adapter:v1`) used by A35-A37.
 * - Grounds execution in the four signed paths:
 *     1. Hunter Flow (`hunterFlow`, class `hunter`)
 *     2. Martyr Devotion (`devotionGauge`, class `martyr`)
 *     3. Minstrel Notes (`musicalNotes`, class `minstrel`)
 *     4. Arcanoneer Spheres (`elementalSpheres`, class `arcanoneer`)
 * - Unsigned domains fail closed (`unsupported_class_payment`).
 * - Single shared `evaluateCast` calculation drives both preview and settlement.
 * - Enforces per-class ledger privacy on all public/GM projections.
 */

const { canonical } = require('./canonicalHash');
const hunterFlow = require('./hunterFlow');

const ADAPTER_CONTRACT_VERSION = 'class-resource-adapter:v1';

const ELEMENTS = Object.freeze(['arcane', 'sacred', 'blight', 'ember', 'rime', 'primal', 'storm', 'wyrd']);
const PITCHES = Object.freeze(['I', 'II', 'III', 'IV', 'V', 'VI', 'VII']);
const MARTYR_THRESHOLDS = Object.freeze([0, 10, 20, 40, 60, 80, 100]);
const MARTYR_DEVOTION_MAX = 6;
const MARTYR_DAMAGE_MAX = 150;
const ARCANONEER_SPHERE_MAX = 12;
const MINSTREL_PITCH_MAX = 5;
const MINSTREL_BANK_MAX = 35;

const PYRO_VEIL_MAX = 9;
const PYRO_DEBT_CALL_TURNS = 3;

const CANONICAL_30_CLASSES = Object.freeze([
  'animist',
  'arcanoneer',
  'berserker',
  'bladedancer',
  'chaos_weaver',
  'chronarch',
  'covenbane',
  'crusader',
  'deathcaller',
  'doomsayer',
  'dreadnaught',
  'druid',
  'exorcist',
  'false_prophet',
  'fate_weaver',
  'gambler',
  'hunter',
  'inscriptor',
  'lichborne',
  'lunarch',
  'martyr',
  'minstrel',
  'oracle',
  'plaguebringer',
  'pyrofiend',
  'spellguard',
  'totemist',
  'toxicologist',
  'warden',
  'witch_doctor'
]);

const RETIRED_CLASS_ALIASES = Object.freeze({
  apex: 'hunter',
  augur: 'fate_weaver',
  gambit: 'gambler',
  harbinger: 'doomsayer',
  inquisitor: 'covenbane',
  revenant: 'deathcaller',
  shaper: 'druid'
});

function fail(code, message) {
  const error = new Error(message || code);
  error.code = code;
  throw error;
}

const own = (record, key) => Boolean(record && Object.prototype.hasOwnProperty.call(record, key));
const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const isInt = (value, min = 0, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(value) && value >= min && value <= max;
const isPlainObject = (value) => Boolean(
  value && typeof value === 'object' && !Array.isArray(value) &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value))
);
const isScalar = (value) => value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';

function keys(record, allowed, code = 'invalid_class_payment') {
  if (!isPlainObject(record) || Object.keys(record).some((key) => !allowed.includes(key))) {
    fail(code);
  }
}

function normalizeClassId(value) {
  const cleaned = String(value || '')
    .replace(/\s*\([^)]*\)\s*$/, '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (cleaned === 'witchdoctor') return 'witch_doctor';
  return cleaned;
}

function martyrLevelForDamage(damage) {
  return MARTYR_THRESHOLDS.reduce((level, threshold, index) => (damage >= threshold ? index : level), 0);
}

// ── 30-Class Catalog (4 Signed Ground-Truth + 26 Cataloged Pending Sign-Off) ──

function entry(spec) {
  return Object.freeze({
    signed: false,
    approvalRef: null,
    allowClientSync: false,
    autoResetOnEncounterEnd: false,
    caps: Object.freeze({}),
    floors: Object.freeze({}),
    earningEvents: Object.freeze([]),
    recoveryBoundaries: Object.freeze([]),
    privacy: Object.freeze({
      ledgerVisibility: 'public',
      privateKeys: Object.freeze([]),
      publicKeys: Object.freeze(['type', 'current', 'max'])
    }),
    wizardStep5: Object.freeze({
      mode: 'scalar',
      supportsCost: true,
      supportsGain: true,
      supportsRequired: false,
      supportsStage: false,
      unitLabel: spec.label,
      hint: `${spec.label} (${spec.caps?.max !== undefined ? `0-${spec.caps.max}` : 'class resource'})`
    }),
    wizardStep7: Object.freeze({
      supportsCastEffect: false,
      castEffectSummary: `${spec.label} mechanics remain manual until A35-A37 sign-off.`
    }),
    ...spec
  });
}

const CLASS_RESOURCE_CATALOG_LIST = Object.freeze([
  entry({
    classId: 'animist',
    className: 'Animist',
    domain: 'ancestralResonance',
    resourceId: 'ancestralResonance',
    resourceTypes: ['resonance', 'ancestral_resonance'],
    label: 'Ancestral Resonance',
    shortLabel: 'Resonance',
    caps: Object.freeze({ max: 100 }),
    floors: Object.freeze({ min: 0 }),
    earningEvents: Object.freeze(['spirit_communion', 'cast_gain']),
    recoveryBoundaries: Object.freeze(['long_rest', 'short_rest'])
  }),
  entry({
    classId: 'arcanoneer',
    className: 'Arcanoneer',
    domain: 'elementalSpheres',
    resourceId: 'elementalSpheres',
    resourceTypes: ['elemental_spheres', 'arcane_sphere', 'holy_sphere', 'shadow_sphere', 'fire_sphere', 'ice_sphere', 'nature_sphere', 'healing_sphere', 'chaos_sphere'],
    label: 'Elemental Spheres',
    shortLabel: 'Spheres',
    signed: true,
    approvalRef: 'p9-m4b-arcanoneer-spheres',
    allowClientSync: true,
    autoResetOnEncounterEnd: false,
    caps: Object.freeze({ max: ARCANONEER_SPHERE_MAX }),
    floors: Object.freeze({ min: 0 }),
    earningEvents: Object.freeze(['sphere_rolled', 'cast_gain']),
    recoveryBoundaries: Object.freeze(['long_rest', 'combat_reset', 'short_rest', 'encounter_end']),
    privacy: Object.freeze({
      ledgerVisibility: 'public',
      privateKeys: Object.freeze([]),
      publicKeys: Object.freeze(['type', 'spheres', 'current', 'max'])
    }),
    wizardStep5: Object.freeze({
      mode: 'typed-list',
      vocabulary: ELEMENTS,
      supportsCost: true,
      supportsGain: true,
      supportsRequired: false,
      supportsStage: false,
      unitLabel: 'Elemental Spheres',
      hint: 'Spend or gain elemental spheres (arcane, sacred, blight, ember, rime, primal, storm, wyrd; cap 12).'
    }),
    wizardStep7: Object.freeze({
      supportsCastEffect: true,
      castEffectSummary: 'Elemental sphere bank spend/gain (up to 12 spheres).'
    })
  }),
  entry({
    classId: 'berserker',
    className: 'Berserker',
    domain: 'bloodHeat',
    resourceId: 'bloodHeat',
    resourceTypes: ['rage', 'blood_heat', 'rage_state'],
    label: 'Blood Heat',
    shortLabel: 'Heat',
    caps: Object.freeze({ max: 100 }),
    floors: Object.freeze({ min: 0 }),
    earningEvents: Object.freeze(['damage_dealt', 'damage_taken']),
    recoveryBoundaries: Object.freeze(['encounter_end', 'long_rest'])
  }),
  entry({
    classId: 'bladedancer',
    className: 'Bladedancer',
    domain: 'bladedancerMomentum',
    resourceId: 'bladedancer_momentum',
    resourceTypes: ['momentum', 'bladedancer_momentum'],
    label: 'Momentum',
    shortLabel: 'Momentum',
    caps: Object.freeze({ max: 10 }),
    floors: Object.freeze({ min: 0 }),
    earningEvents: Object.freeze(['strike_hit', 'flourish']),
    recoveryBoundaries: Object.freeze(['encounter_end', 'long_rest'])
  }),
  entry({
    classId: 'chaos_weaver',
    className: 'Chaos Weaver',
    domain: 'chaosWeaverTiles',
    resourceId: 'chaos-weaver-tiles',
    resourceTypes: ['chaos_tiles', 'possibility_tiles'],
    label: 'Possibility Tiles',
    shortLabel: 'Tiles',
    caps: Object.freeze({ max: 6 }),
    floors: Object.freeze({ min: 0 }),
    earningEvents: Object.freeze(['tile_flipped', 'anomaly_resolved']),
    recoveryBoundaries: Object.freeze(['long_rest']),
    privacy: Object.freeze({
      ledgerVisibility: 'owner-private',
      privateKeys: Object.freeze(['rehearsal', 'tiles']),
      publicKeys: Object.freeze(['type', 'current', 'max'])
    })
  }),
  entry({
    classId: 'chronarch',
    className: 'Chronarch',
    domain: 'timeShardsStrain',
    resourceId: 'timeShardsStrain',
    resourceTypes: ['time_shards', 'time_shard_generate', 'time_shard_cost', 'temporal_strain_gain', 'temporal_strain_reduce'],
    label: 'Time Shards & Strain',
    shortLabel: 'Shards',
    caps: Object.freeze({ timeShards: 10, temporalStrain: 10 }),
    floors: Object.freeze({ timeShards: 0, temporalStrain: 0 }),
    earningEvents: Object.freeze(['spell_cast', 'flux_accumulated']),
    recoveryBoundaries: Object.freeze(['turn_decay', 'long_rest'])
  }),
  entry({
    classId: 'covenbane',
    className: 'Covenbane',
    domain: 'hexbreakerCharges',
    resourceId: 'hexbreakerCharges',
    resourceTypes: ['hexbreaker_charges', 'authority'],
    label: 'Hexbreaker Charges',
    shortLabel: 'Charges',
    caps: Object.freeze({ max: 6 }),
    floors: Object.freeze({ min: 0 }),
    earningEvents: Object.freeze(['attack_counter', 'spell_disrupted']),
    recoveryBoundaries: Object.freeze(['short_rest', 'long_rest'])
  }),
  entry({
    classId: 'crusader',
    className: 'Crusader',
    domain: 'radiantFervor',
    resourceId: 'radiantFervor',
    resourceTypes: ['fervor', 'radiant_fervor'],
    label: 'Radiant Fervor',
    shortLabel: 'Fervor',
    caps: Object.freeze({ max: 100 }),
    floors: Object.freeze({ min: 0 }),
    earningEvents: Object.freeze(['consecrated_hit', 'ally_shielded']),
    recoveryBoundaries: Object.freeze(['encounter_end', 'long_rest'])
  }),
  entry({
    classId: 'deathcaller',
    className: 'Deathcaller',
    domain: 'deadMuster',
    resourceId: 'dead-muster',
    resourceTypes: ['dead_muster', 'muster', 'bloodTokens'],
    label: 'Dead Muster',
    shortLabel: 'Muster',
    caps: Object.freeze({ max: 2 }),
    floors: Object.freeze({ min: 0 }),
    earningEvents: Object.freeze(['summon_raised']),
    recoveryBoundaries: Object.freeze(['long_rest'])
  }),
  entry({
    classId: 'doomsayer',
    className: 'Doomsayer',
    domain: 'doomCalamities',
    resourceId: 'doom-calamities',
    resourceTypes: ['doom_calamities', 'calamities', 'havoc'],
    label: 'Calamities & Havoc',
    shortLabel: 'Calamities',
    caps: Object.freeze({ calamities: 2, havoc: 15 }),
    floors: Object.freeze({ calamities: 0, havoc: 0 }),
    earningEvents: Object.freeze(['havoc_gained', 'calamity_triggered']),
    recoveryBoundaries: Object.freeze(['long_rest'])
  }),
  entry({
    classId: 'dreadnaught',
    className: 'Dreadnaught',
    domain: 'furnacePressure',
    resourceId: 'furnace_pressure',
    resourceTypes: ['furnace_pressure', 'drp'],
    label: 'Furnace Pressure',
    shortLabel: 'PSI',
    caps: Object.freeze({ max: 100 }),
    floors: Object.freeze({ min: 0 }),
    earningEvents: Object.freeze(['damage_taken', 'boiler_stoked']),
    recoveryBoundaries: Object.freeze(['short_rest', 'long_rest'])
  }),
  entry({
    classId: 'druid',
    className: 'Druid',
    domain: 'druidBody',
    resourceId: 'druid-body',
    resourceTypes: ['druid_body', 'body_slots'],
    label: 'Anatomical Loadout',
    shortLabel: 'Loadout',
    caps: Object.freeze({ activeSlots: 2, transitions: 3 }),
    floors: Object.freeze({ activeSlots: 0, transitions: 0 }),
    earningEvents: Object.freeze(['trait_adapted']),
    recoveryBoundaries: Object.freeze(['long_rest'])
  }),
  entry({
    classId: 'exorcist',
    className: 'Exorcist',
    domain: 'purificationSanctity',
    resourceId: 'purification_sanctity',
    resourceTypes: ['purification_sanctity', 'sanctity'],
    label: 'Purification Sanctity',
    shortLabel: 'Sanctity',
    caps: Object.freeze({ max: 10 }),
    floors: Object.freeze({ min: 0 }),
    earningEvents: Object.freeze(['rite_completed', 'sin_eaten']),
    recoveryBoundaries: Object.freeze(['long_rest'])
  }),
  entry({
    classId: 'false_prophet',
    className: 'False Prophet',
    domain: 'madnessPoints',
    resourceId: 'madnessPoints',
    resourceTypes: ['madness'],
    label: 'Madness',
    shortLabel: 'Madness',
    caps: Object.freeze({ max: 100 }),
    floors: Object.freeze({ min: 0 }),
    earningEvents: Object.freeze(['heresy_preached', 'congregation_swayed']),
    recoveryBoundaries: Object.freeze(['long_rest'])
  }),
  entry({
    classId: 'fate_weaver',
    className: 'Fate Weaver',
    domain: 'fateLinks',
    resourceId: 'fate-links',
    resourceTypes: ['fate_links', 'threads_generate', 'threads_spend'],
    label: 'Fate Links',
    shortLabel: 'Links',
    caps: Object.freeze({ max: 3 }),
    floors: Object.freeze({ min: 0 }),
    earningEvents: Object.freeze(['thread_bound', 'thread_severed']),
    recoveryBoundaries: Object.freeze(['long_rest']),
    privacy: Object.freeze({
      ledgerVisibility: 'owner-private',
      privateKeys: Object.freeze(['state']),
      publicKeys: Object.freeze(['type', 'current', 'max'])
    })
  }),
  entry({
    classId: 'gambler',
    className: 'Gambler',
    domain: 'gamblerHand',
    resourceId: 'gambler-hand',
    resourceTypes: ['gambler_hand', 'fortune'],
    label: 'Hand & Fortune',
    shortLabel: 'Fortune',
    caps: Object.freeze({ fortune: 7, hand: 5 }),
    floors: Object.freeze({ fortune: 0, hand: 0 }),
    earningEvents: Object.freeze(['card_drawn', 'stake_won']),
    recoveryBoundaries: Object.freeze(['long_rest']),
    privacy: Object.freeze({
      ledgerVisibility: 'owner-private',
      privateKeys: Object.freeze(['state', 'hand']),
      publicKeys: Object.freeze(['type', 'current', 'max'])
    })
  }),
  entry({
    classId: 'hunter',
    className: 'Hunter',
    domain: 'hunterFlow',
    resourceId: 'hunter-flow',
    resourceTypes: ['hunter_flow', 'hunter-flow'],
    label: 'Hunter Flow',
    shortLabel: 'Flow',
    signed: true,
    approvalRef: hunterFlow.QUICK_DRAW_APPROVAL_REF,
    allowClientSync: false,
    autoResetOnEncounterEnd: true,
    caps: Object.freeze({ max: hunterFlow.FLOW_MAX }),
    floors: Object.freeze({ min: hunterFlow.FLOW_MIN }),
    earningEvents: Object.freeze(['flow_check', 'non_reduction']),
    recoveryBoundaries: Object.freeze(['encounter_end', 'long_rest', 'combat_reset', 'short_rest']),
    privacy: Object.freeze({
      ledgerVisibility: 'owner-private',
      privateKeys: Object.freeze(['legacyHunterEvidence']),
      publicKeys: Object.freeze(['type', 'current', 'min', 'max', 'sharedWithCompanion'])
    }),
    wizardStep5: Object.freeze({
      mode: 'stage',
      supportsCost: false,
      supportsGain: false,
      supportsRequired: false,
      supportsStage: true,
      unitLabel: 'Hunter Flow (1-4)',
      hint: 'Flow is a shared stage (1-4), not a spendable cost or gain. Configure Quick Draw / Flow Bonus in Step 7.'
    }),
    wizardStep7: Object.freeze({
      supportsCastEffect: true,
      castEffectSummary: '2d6 Flow check: natural doubles -> +2 stabbing on hit & Flow +1 (cap 4); diff <= pre-roll Flow -> +2 stabbing on hit & maintain; diff > Flow -> ordinary effect & Flow -1 (floor 1). Misses deal 0 damage while updating Flow.'
    })
  }),
  entry({
    classId: 'inscriptor',
    className: 'Inscriptor',
    domain: 'runicResonance',
    resourceId: 'runic_resonance',
    resourceTypes: ['runic_resonance'],
    label: 'Runic Resonance',
    shortLabel: 'Runes',
    caps: Object.freeze({ max: 6 }),
    floors: Object.freeze({ min: 0 }),
    earningEvents: Object.freeze(['rune_inscribed']),
    recoveryBoundaries: Object.freeze(['long_rest'])
  }),
  entry({
    classId: 'lichborne',
    className: 'Lichborne',
    domain: 'lichAnchor',
    resourceId: 'lich-anchor',
    resourceTypes: ['lich_anchor', 'anchor_integrity'],
    label: 'Lich Anchor',
    shortLabel: 'Anchor',
    caps: Object.freeze({ max: 12 }),
    floors: Object.freeze({ min: 0 }),
    earningEvents: Object.freeze(['vessel_reinforced', 'anchor_drained']),
    recoveryBoundaries: Object.freeze(['long_rest'])
  }),
  entry({
    classId: 'lunarch',
    className: 'Lunarch',
    domain: 'lunarPhases',
    resourceId: 'lunarPhases',
    resourceTypes: ['lunar_phase', 'lunar_phases'],
    label: 'Lunar Phases',
    shortLabel: 'Phase',
    caps: Object.freeze({ max: 4 }),
    floors: Object.freeze({ min: 0 }),
    earningEvents: Object.freeze(['phase_shifted']),
    recoveryBoundaries: Object.freeze(['long_rest'])
  }),
  entry({
    classId: 'martyr',
    className: 'Martyr',
    domain: 'devotionGauge',
    resourceId: 'devotionGauge',
    resourceTypes: ['devotion', 'devotion_cost', 'devotion_gain', 'devotion_required'],
    label: 'Devotion',
    shortLabel: 'Devotion',
    signed: true,
    approvalRef: 'p9-m4b-martyr-devotion',
    allowClientSync: true,
    autoResetOnEncounterEnd: false,
    caps: Object.freeze({ max: MARTYR_DEVOTION_MAX, damageBankMax: MARTYR_DAMAGE_MAX }),
    floors: Object.freeze({ min: 0, damageBankMin: 0 }),
    earningEvents: Object.freeze(['damage_taken', 'devotion_gain']),
    recoveryBoundaries: Object.freeze(['long_rest', 'encounter_end', 'combat_reset', 'short_rest']),
    privacy: Object.freeze({
      ledgerVisibility: 'owner-private',
      privateKeys: Object.freeze(['damage', 'earnedLevels', 'spentLevels', 'bonusLevels']),
      publicKeys: Object.freeze(['type', 'current', 'max'])
    }),
    wizardStep5: Object.freeze({
      mode: 'gauge',
      supportsCost: true,
      supportsGain: true,
      supportsRequired: true,
      supportsStage: false,
      unitLabel: 'Devotion Levels (0-6)',
      hint: 'Devotion cost (0-6), minimum required (0-6), and gain (0-6). Damage bank (0-150) stays owner-private.'
    }),
    wizardStep7: Object.freeze({
      supportsCastEffect: true,
      castEffectSummary: 'Spends/requires Devotion tiers (0-6) and restores spent tiers before adding bonus tiers.'
    })
  }),
  entry({
    classId: 'minstrel',
    className: 'Minstrel',
    domain: 'musicalNotes',
    resourceId: 'musicalNotes',
    resourceTypes: ['musical_notes', 'note_i', 'note_ii', 'note_iii', 'note_iv', 'note_v', 'note_vi', 'note_vii'],
    label: 'Musical Notes',
    shortLabel: 'Notes',
    signed: true,
    approvalRef: 'p9-m4b-minstrel-notes',
    allowClientSync: true,
    autoResetOnEncounterEnd: false,
    caps: Object.freeze({ max: MINSTREL_BANK_MAX, perPitchMax: MINSTREL_PITCH_MAX }),
    floors: Object.freeze({ min: 0, perPitchMin: 0 }),
    earningEvents: Object.freeze(['note_earned', 'cast_gain']),
    recoveryBoundaries: Object.freeze(['out_of_combat_decay', 'long_rest', 'combat_reset', 'short_rest', 'encounter_end']),
    privacy: Object.freeze({
      ledgerVisibility: 'owner-private',
      privateKeys: Object.freeze(['notes']),
      publicKeys: Object.freeze(['type', 'current', 'max'])
    }),
    wizardStep5: Object.freeze({
      mode: 'typed-counts',
      vocabulary: PITCHES,
      supportsCost: true,
      supportsGain: true,
      supportsRequired: false,
      supportsStage: false,
      unitLabel: 'Musical Notes (I-VII)',
      hint: 'Spend or generate specific pitches I-VII (0-5 per pitch, 35 max total). Individual pitches stay owner-private.'
    }),
    wizardStep7: Object.freeze({
      supportsCastEffect: true,
      castEffectSummary: 'Generates or resolves 7-pitch cadence recipes while keeping individual pitch counts owner-private.'
    })
  }),
  entry({
    classId: 'oracle',
    className: 'Oracle',
    domain: 'oracleForecasts',
    resourceId: 'oracle-forecasts',
    resourceTypes: ['oracle_forecasts', 'forecasts'],
    label: 'Forecasts',
    shortLabel: 'Forecasts',
    caps: Object.freeze({ max: 2 }),
    floors: Object.freeze({ min: 0 }),
    earningEvents: Object.freeze(['forecast_prepared', 'forecast_revealed']),
    recoveryBoundaries: Object.freeze(['long_rest']),
    privacy: Object.freeze({
      ledgerVisibility: 'owner-private',
      privateKeys: Object.freeze(['state', 'slots']),
      publicKeys: Object.freeze(['type', 'current', 'max'])
    })
  }),
  entry({
    classId: 'plaguebringer',
    className: 'Plaguebringer',
    domain: 'virulenceCultivation',
    resourceId: 'virulenceCultivation',
    resourceTypes: ['virulence'],
    label: 'Virulence',
    shortLabel: 'Virulence',
    caps: Object.freeze({ max: 100 }),
    floors: Object.freeze({ min: 0 }),
    earningEvents: Object.freeze(['affliction_tick', 'cultivation_gained']),
    recoveryBoundaries: Object.freeze(['encounter_end', 'long_rest'])
  }),
  entry({
    classId: 'pyrofiend',
    className: 'Pyrofiend',
    domain: 'infernoVeil',
    resourceId: 'infernoVeil',
    resourceTypes: ['inferno_veil', 'inferno_ascend', 'inferno_descend', 'inferno_required'],
    label: 'Inferno Veil',
    shortLabel: 'Veil',
    caps: Object.freeze({ max: PYRO_VEIL_MAX }),
    floors: Object.freeze({ min: 0 }),
    earningEvents: Object.freeze(['veil_ascend']),
    recoveryBoundaries: Object.freeze(['debt_call_cool', 'long_rest']),
    privacy: Object.freeze({
      ledgerVisibility: 'public',
      privateKeys: Object.freeze(['processedOwnTurns']),
      publicKeys: Object.freeze(['type', 'current', 'max', 'ring', 'debtCall'])
    })
  }),
  entry({
    classId: 'spellguard',
    className: 'Spellguard',
    domain: 'arcaneEnergyPoints',
    resourceId: 'arcaneEnergyPoints',
    resourceTypes: ['aep', 'arcane_energy_points'],
    label: 'Arcane Energy Points',
    shortLabel: 'AEP',
    caps: Object.freeze({ max: 100 }),
    floors: Object.freeze({ min: 0 }),
    earningEvents: Object.freeze(['magic_intercepted']),
    recoveryBoundaries: Object.freeze(['short_rest', 'long_rest'])
  }),
  entry({
    classId: 'totemist',
    className: 'Totemist',
    domain: 'totemicAttunement',
    resourceId: 'totemic_attunement',
    resourceTypes: ['totemic_attunement'],
    label: 'Totemic Attunement',
    shortLabel: 'Totems',
    caps: Object.freeze({ max: 4 }),
    floors: Object.freeze({ min: 0 }),
    earningEvents: Object.freeze(['totem_placed', 'conduit_linked']),
    recoveryBoundaries: Object.freeze(['encounter_end', 'long_rest'])
  }),
  entry({
    classId: 'toxicologist',
    className: 'Toxicologist',
    domain: 'toxinVialsContraptions',
    resourceId: 'toxinVialsContraptions',
    resourceTypes: ['vials', 'toxin_vials', 'contraption_parts'],
    label: 'Toxin Vials & Contraptions',
    shortLabel: 'Vials',
    caps: Object.freeze({ max: 6 }),
    floors: Object.freeze({ min: 0 }),
    earningEvents: Object.freeze(['vial_brewed', 'part_salvaged']),
    recoveryBoundaries: Object.freeze(['short_rest', 'long_rest'])
  }),
  entry({
    classId: 'warden',
    className: 'Warden',
    domain: 'vengeancePoints',
    resourceId: 'vengeance-points',
    resourceTypes: ['tension', 'vengeance_points_generate', 'vengeance_points_cost'],
    label: 'Tension',
    shortLabel: 'Tension',
    caps: Object.freeze({ max: 10 }),
    floors: Object.freeze({ min: 0 }),
    earningEvents: Object.freeze(['attack_taken', 'evasion']),
    recoveryBoundaries: Object.freeze(['encounter_end', 'long_rest'])
  }),
  entry({
    classId: 'witch_doctor',
    className: 'Witch Doctor',
    domain: 'bogTallow',
    resourceId: 'bog_tallow',
    resourceTypes: ['bog_tallow', 'voodoo_essence'],
    label: 'Bog Tallow',
    shortLabel: 'Tallow',
    caps: Object.freeze({ max: 8 }),
    floors: Object.freeze({ min: 0 }),
    earningEvents: Object.freeze(['hex_harvested']),
    recoveryBoundaries: Object.freeze(['long_rest'])
  })
]);

const CLASS_RESOURCE_CATALOG = Object.freeze(
  Object.fromEntries(CLASS_RESOURCE_CATALOG_LIST.map((item) => [item.classId, item]))
);

// ── Built-in 4 Signed Adapters ───────────────────────────────────────────────

const elementalSpheresAdapter = {
  contractVersion: ADAPTER_CONTRACT_VERSION,
  domain: 'elementalSpheres',
  classId: 'arcanoneer',
  className: 'Arcanoneer',
  label: 'Elemental Spheres',
  shortLabel: 'Spheres',
  signed: true,
  approvalRef: 'p9-m4b-arcanoneer-spheres',
  allowClientSync: true,
  autoResetOnEncounterEnd: false,
  supportsWizardAuthoring: false,
  caps: Object.freeze({ max: ARCANONEER_SPHERE_MAX }),
  floors: Object.freeze({ min: 0 }),
  earningEvents: Object.freeze(['sphere_rolled', 'cast_gain']),
  recoveryBoundaries: Object.freeze(['long_rest', 'combat_reset', 'short_rest', 'encounter_end']),
  privacy: Object.freeze({
    ledgerVisibility: 'public',
    privateKeys: Object.freeze([]),
    publicKeys: Object.freeze(['type', 'spheres', 'current', 'max'])
  }),
  validateState(value) {
    keys(value, ['type', 'spheres']);
    if (value.type !== 'elementalSpheres' || !Array.isArray(value.spheres) ||
        value.spheres.length > ARCANONEER_SPHERE_MAX || value.spheres.some((item) => !ELEMENTS.includes(item))) {
      fail('invalid_class_payment');
    }
    return value;
  },
  validatePrice(price) {
    keys(price, ['costs', 'gains']);
    for (const list of [price.costs, price.gains]) {
      if (!Array.isArray(list) || list.length > 35 || list.some((item) => !ELEMENTS.includes(item))) {
        fail('invalid_class_payment');
      }
    }
    return price;
  },
  evaluateCast({ before, price, strictCapacity = false } = {}) {
    elementalSpheresAdapter.validateState(before);
    elementalSpheresAdapter.validatePrice(price);
    const items = [...before.spheres];
    for (const cost of price.costs) {
      const idx = items.indexOf(cost);
      if (idx < 0) {
        return {
          ok: false,
          affordable: false,
          code: 'insufficient_class_resource',
          reason: `Requires Elemental Spheres (${price.costs.join(', ') || 'recipe'}); current class state cannot pay.`,
          before: clone(before),
          after: clone(before),
          price: clone(price),
          castEffect: { bonusDamage: 0, summary: '' }
        };
      }
      items.splice(idx, 1);
    }
    const next = [...items, ...price.gains];
    const after = { type: 'elementalSpheres', spheres: next.slice(0, ARCANONEER_SPHERE_MAX) };
    const delta = price.gains.length - price.costs.length;
    if (strictCapacity && after.spheres.length - before.spheres.length !== delta) {
      return {
        ok: false,
        affordable: false,
        code: 'class_payment_capacity',
        reason: 'The complete gain does not fit; this composed payment stays manual. Nothing was applied.',
        before: clone(before),
        after,
        price: clone(price),
        castEffect: { bonusDamage: 0, summary: '' }
      };
    }
    return {
      ok: true,
      affordable: true,
      before: clone(before),
      after,
      price: clone(price),
      castEffect: { bonusDamage: 0, summary: '' },
      disclosure: {
        player: elementalSpheresAdapter.formatPriceNote({ domain: 'elementalSpheres', price }),
        gm: elementalSpheresAdapter.formatPriceNote({ domain: 'elementalSpheres', price }),
        beforePublic: elementalSpheresAdapter.publicValue(before),
        afterPublic: elementalSpheresAdapter.publicValue(after)
      }
    };
  },
  evaluateEarningEvent({ before, event } = {}) {
    elementalSpheresAdapter.validateState(before);
    keys(event, ['kind', 'spheres']);
    if (!['sphere_rolled', 'cast_gain'].includes(event.kind)) {
      fail('invalid_class_payment', `Unsupported elementalSpheres event kind '${event.kind}'.`);
    }
    if (!Array.isArray(event.spheres) || event.spheres.length < 1 || event.spheres.length > ARCANONEER_SPHERE_MAX ||
        event.spheres.some((item) => !ELEMENTS.includes(item))) {
      fail('invalid_class_payment', 'Sphere earning event requires 1..12 valid element names.');
    }
    const nextSpheres = [...before.spheres, ...event.spheres].slice(0, ARCANONEER_SPHERE_MAX);
    const after = { type: 'elementalSpheres', spheres: nextSpheres };
    return {
      ok: true,
      changed: canonical(after) !== canonical(before),
      before: clone(before),
      after,
      capped: before.spheres.length + event.spheres.length > ARCANONEER_SPHERE_MAX
    };
  },
  evaluateRecoveryEvent({ before, recovery } = {}) {
    elementalSpheresAdapter.validateState(before);
    keys(recovery, ['boundary']);
    if (!['long_rest', 'combat_reset', 'short_rest', 'encounter_end'].includes(recovery.boundary)) {
      fail('invalid_class_payment', `Unsupported elementalSpheres recovery boundary '${recovery.boundary}'.`);
    }
    const clears = recovery.boundary === 'long_rest' || recovery.boundary === 'combat_reset';
    const after = { type: 'elementalSpheres', spheres: clears ? [] : [...before.spheres] };
    return {
      ok: true,
      changed: canonical(after) !== canonical(before),
      before: clone(before),
      after
    };
  },
  canApplyEvent({ isGM, uid, ownerUid } = {}) {
    return Boolean(isGM || (uid && ownerUid && uid === ownerUid));
  },
  canApplyRecovery({ isGM, uid, ownerUid } = {}) {
    return Boolean(isGM || (uid && ownerUid && uid === ownerUid));
  },
  publicValue(value) {
    return { type: 'elementalSpheres', spheres: [...value.spheres], current: value.spheres.length, max: ARCANONEER_SPHERE_MAX };
  },
  mirrorToCharacterResource(token, value) {
    const spheres = Array.isArray(value.spheres) ? [...value.spheres] : [];
    const existingMax = Number.isSafeInteger(token?.character?.classResource?.max) && token.character.classResource.max > 0
      ? token.character.classResource.max
      : ARCANONEER_SPHERE_MAX;
    return {
      ...(token?.character?.classResource || {}),
      ...clone(value),
      spheres,
      current: spheres.length,
      max: Number.isSafeInteger(value.max) && value.max > 0 ? value.max : existingMax
    };
  },
  mirrorToMemberCharacter(member, value) {
    return { ...(member.character?.classResource || {}), ...clone(value), current: Array.isArray(value.spheres) ? value.spheres.length : 0, max: ARCANONEER_SPHERE_MAX };
  },
  projectCharacterResource(value) {
    if (!value || value.type !== 'elementalSpheres' || !Array.isArray(value.spheres)) return null;
    const max = Number.isSafeInteger(value.max) && value.max > 0 ? value.max : ARCANONEER_SPHERE_MAX;
    return { spheres: value.spheres.filter(isScalar), current: value.spheres.length, max };
  },
  projectTokenClassPayment(homeValue, outCharacter) {
    if (!homeValue || homeValue.type !== 'elementalSpheres') return null;
    const spheres = Array.isArray(homeValue.spheres) ? homeValue.spheres.filter(isScalar) : [];
    const existingMax = Number.isSafeInteger(outCharacter?.classResource?.max) && outCharacter.classResource.max > 0
      ? outCharacter.classResource.max
      : (Number.isSafeInteger(homeValue.max) && homeValue.max > 0 ? homeValue.max : ARCANONEER_SPHERE_MAX);
    return {
      ...(outCharacter?.classResource || {}),
      type: 'elementalSpheres',
      spheres,
      current: spheres.length,
      max: existingMax
    };
  },
  formatPriceNote(payment) {
    const p = payment?.price;
    if (!p || !Array.isArray(p.costs) || !Array.isArray(p.gains)) return '';
    return ` · ${p.costs.length} Elemental Sphere${p.costs.length === 1 ? '' : 's'} spent (${p.costs.join(', ') || 'none'}); ${p.gains.length} gained (${p.gains.join(', ') || 'none'})`;
  },
  describeState(value) {
    if (!value) return '';
    return `${(value.spheres || []).join(', ') || 'no spheres'} (${value.current ?? value.spheres?.length ?? 0}/${ARCANONEER_SPHERE_MAX})`;
  }
};

const musicalNotesAdapter = {
  contractVersion: ADAPTER_CONTRACT_VERSION,
  domain: 'musicalNotes',
  classId: 'minstrel',
  className: 'Minstrel',
  label: 'Musical Notes',
  shortLabel: 'Notes',
  signed: true,
  approvalRef: 'p9-m4b-minstrel-notes',
  allowClientSync: true,
  autoResetOnEncounterEnd: false,
  supportsWizardAuthoring: false,
  caps: Object.freeze({ max: MINSTREL_BANK_MAX, perPitchMax: MINSTREL_PITCH_MAX }),
  floors: Object.freeze({ min: 0, perPitchMin: 0 }),
  earningEvents: Object.freeze(['note_earned', 'cast_gain']),
  recoveryBoundaries: Object.freeze(['out_of_combat_decay', 'long_rest', 'combat_reset', 'short_rest', 'encounter_end']),
  privacy: Object.freeze({
    ledgerVisibility: 'owner-private',
    privateKeys: Object.freeze(['notes']),
    publicKeys: Object.freeze(['type', 'current', 'max'])
  }),
  validateState(value) {
    keys(value, ['type', 'notes']);
    if (value.type !== 'musicalNotes' || !Array.isArray(value.notes) || value.notes.length !== 7 ||
        value.notes.some((item) => !isInt(item, 0, MINSTREL_PITCH_MAX))) {
      fail('invalid_class_payment');
    }
    return value;
  },
  validatePrice(price) {
    keys(price, ['costs', 'gains']);
    for (const list of [price.costs, price.gains]) {
      if (!Array.isArray(list) || list.length > MINSTREL_BANK_MAX || list.some((item) => !PITCHES.includes(item))) {
        fail('invalid_class_payment');
      }
    }
    if (price.costs.length > 0 && price.gains.length > 0) {
      fail('invalid_class_payment');
    }
    return price;
  },
  evaluateCast({ before, price, strictCapacity = false } = {}) {
    musicalNotesAdapter.validateState(before);
    musicalNotesAdapter.validatePrice(price);
    const items = before.notes.flatMap((count, idx) => Array(count).fill(PITCHES[idx]));
    for (const cost of price.costs) {
      const idx = items.indexOf(cost);
      if (idx < 0) {
        return {
          ok: false,
          affordable: false,
          code: 'insufficient_class_resource',
          reason: `Requires Musical Notes (${price.costs.join(', ') || 'recipe'}); current class state cannot pay.`,
          before: clone(before),
          after: clone(before),
          price: clone(price),
          castEffect: { bonusDamage: 0, summary: '' }
        };
      }
      items.splice(idx, 1);
    }
    const next = [...items, ...price.gains];
    const nextNotes = PITCHES.map((pitch) => Math.min(MINSTREL_PITCH_MAX, next.filter((item) => item === pitch).length));
    const after = { type: 'musicalNotes', notes: nextNotes };
    const beforeSum = before.notes.reduce((a, b) => a + b, 0);
    const afterSum = nextNotes.reduce((a, b) => a + b, 0);
    const delta = price.gains.length - price.costs.length;
    if (strictCapacity && afterSum - beforeSum !== delta) {
      return {
        ok: false,
        affordable: false,
        code: 'class_payment_capacity',
        reason: 'The complete gain does not fit; this composed payment stays manual. Nothing was applied.',
        before: clone(before),
        after,
        price: clone(price),
        castEffect: { bonusDamage: 0, summary: '' }
      };
    }
    return {
      ok: true,
      affordable: true,
      before: clone(before),
      after,
      price: clone(price),
      castEffect: { bonusDamage: 0, summary: '' },
      disclosure: {
        player: musicalNotesAdapter.formatPriceNote({ domain: 'musicalNotes', price }),
        gm: musicalNotesAdapter.formatPriceNote({ domain: 'musicalNotes', price }),
        beforePublic: musicalNotesAdapter.publicValue(before),
        afterPublic: musicalNotesAdapter.publicValue(after)
      }
    };
  },
  evaluateEarningEvent({ before, event } = {}) {
    musicalNotesAdapter.validateState(before);
    keys(event, ['kind', 'notes']);
    if (!['note_earned', 'cast_gain'].includes(event.kind)) {
      fail('invalid_class_payment', `Unsupported musicalNotes event kind '${event.kind}'.`);
    }
    if (!Array.isArray(event.notes) || event.notes.length < 1 || event.notes.length > MINSTREL_BANK_MAX ||
        event.notes.some((item) => !PITCHES.includes(item))) {
      fail('invalid_class_payment', 'Musical note earning event requires 1..35 valid pitch numerals (I..VII).');
    }
    const counts = [...before.notes];
    let capped = false;
    for (const pitch of event.notes) {
      const idx = PITCHES.indexOf(pitch);
      if (counts[idx] >= MINSTREL_PITCH_MAX) capped = true;
      counts[idx] = Math.min(MINSTREL_PITCH_MAX, counts[idx] + 1);
    }
    const after = { type: 'musicalNotes', notes: counts };
    return {
      ok: true,
      changed: canonical(after) !== canonical(before),
      before: clone(before),
      after,
      capped
    };
  },
  evaluateRecoveryEvent({ before, recovery } = {}) {
    musicalNotesAdapter.validateState(before);
    keys(recovery, ['boundary', 'pitch']);
    if (!['out_of_combat_decay', 'long_rest', 'combat_reset', 'short_rest', 'encounter_end'].includes(recovery.boundary)) {
      fail('invalid_class_payment', `Unsupported musicalNotes recovery boundary '${recovery.boundary}'.`);
    }
    let nextNotes = [...before.notes];
    if (recovery.boundary === 'out_of_combat_decay') {
      if (!PITCHES.includes(recovery.pitch)) {
        fail('invalid_class_payment', 'Out-of-combat note decay requires a valid pitch numeral (I..VII).');
      }
      const idx = PITCHES.indexOf(recovery.pitch);
      nextNotes[idx] = Math.max(0, nextNotes[idx] - 1);
    } else if (recovery.boundary === 'long_rest' || recovery.boundary === 'combat_reset') {
      nextNotes = [0, 0, 0, 0, 0, 0, 0];
    }
    const after = { type: 'musicalNotes', notes: nextNotes };
    return {
      ok: true,
      changed: canonical(after) !== canonical(before),
      before: clone(before),
      after
    };
  },
  canApplyEvent({ isGM, uid, ownerUid } = {}) {
    return Boolean(isGM || (uid && ownerUid && uid === ownerUid));
  },
  canApplyRecovery({ isGM, uid, ownerUid } = {}) {
    return Boolean(isGM || (uid && ownerUid && uid === ownerUid));
  },
  publicValue(value) {
    return { type: 'musicalNotes', current: value.notes.reduce((sum, count) => sum + count, 0), max: MINSTREL_BANK_MAX };
  },
  mirrorToCharacterResource(token, value) {
    const notes = Array.isArray(value.notes) ? [...value.notes] : [0, 0, 0, 0, 0, 0, 0];
    const current = notes.reduce((sum, count) => sum + (Number.isSafeInteger(count) ? count : 0), 0);
    return {
      ...(token?.character?.classResource || {}),
      ...clone(value),
      notes,
      current,
      max: MINSTREL_BANK_MAX
    };
  },
  mirrorToMemberCharacter(member, value) {
    return { ...(member.character?.classResource || {}), ...clone(value) };
  },
  projectCharacterResource(value) {
    if (!value || value.type !== 'musicalNotes' || !Array.isArray(value.notes) || value.notes.length !== 7) return null;
    let total = 0;
    for (const count of value.notes) {
      if (!Number.isSafeInteger(count) || count < 0 || count > MINSTREL_PITCH_MAX) return null;
      total += count;
    }
    return { current: total, max: MINSTREL_BANK_MAX };
  },
  projectTokenClassPayment(homeValue, outCharacter) {
    if (!homeValue || homeValue.type !== 'musicalNotes' || !Array.isArray(homeValue.notes) || homeValue.notes.length !== 7) return null;
    let total = 0;
    for (const count of homeValue.notes) {
      if (!Number.isSafeInteger(count) || count < 0 || count > MINSTREL_PITCH_MAX) return null;
      total += count;
    }
    return {
      ...(outCharacter?.classResource || {}),
      type: 'musicalNotes',
      current: total,
      max: MINSTREL_BANK_MAX
    };
  },
  formatPriceNote(payment) {
    const p = payment?.price;
    if (!p || !Array.isArray(p.costs) || !Array.isArray(p.gains)) return '';
    return ` · ${p.costs.length} Musical Notes spent (${p.costs.join(', ') || 'none'}); ${p.gains.length} gained (${p.gains.join(', ') || 'none'})`;
  },
  describeState(value, { viewer = 'public' } = {}) {
    if (!value) return '';
    if (viewer === 'owner' && Array.isArray(value.notes)) {
      return PITCHES.map((pitch, idx) => `${pitch}×${value.notes[idx]}`).join(' ');
    }
    const current = Array.isArray(value.notes) ? value.notes.reduce((sum, count) => sum + count, 0) : (value.current ?? '?');
    return `${current}/${value.max ?? MINSTREL_BANK_MAX}`;
  }
};

const devotionGaugeAdapter = {
  contractVersion: ADAPTER_CONTRACT_VERSION,
  domain: 'devotionGauge',
  classId: 'martyr',
  className: 'Martyr',
  label: 'Devotion',
  shortLabel: 'Devotion',
  signed: true,
  approvalRef: 'p9-m4b-martyr-devotion',
  allowClientSync: true,
  autoResetOnEncounterEnd: false,
  supportsWizardAuthoring: false,
  caps: Object.freeze({ max: MARTYR_DEVOTION_MAX, damageBankMax: MARTYR_DAMAGE_MAX }),
  floors: Object.freeze({ min: 0, damageBankMin: 0 }),
  earningEvents: Object.freeze(['damage_taken', 'devotion_gain']),
  recoveryBoundaries: Object.freeze(['long_rest', 'encounter_end', 'combat_reset', 'short_rest']),
  privacy: Object.freeze({
    ledgerVisibility: 'owner-private',
    privateKeys: Object.freeze(['damage', 'earnedLevels', 'spentLevels', 'bonusLevels']),
    publicKeys: Object.freeze(['type', 'current', 'max'])
  }),
  validateState(value) {
    keys(value, ['type', 'current', 'max', 'damage', 'earnedLevels', 'spentLevels', 'bonusLevels']);
    const { current, max, damage, earnedLevels, spentLevels, bonusLevels } = value;
    if (value.type !== 'devotionGauge' || max !== MARTYR_DEVOTION_MAX || !isInt(current, 0, MARTYR_DEVOTION_MAX) ||
        typeof damage !== 'number' || !Number.isFinite(damage) || damage < 0 || damage > MARTYR_DAMAGE_MAX ||
        earnedLevels !== martyrLevelForDamage(damage) || !isInt(bonusLevels, 0, MARTYR_DEVOTION_MAX) ||
        !isInt(spentLevels, 0, earnedLevels + bonusLevels) || current !== earnedLevels + bonusLevels - spentLevels) {
      fail('invalid_class_payment');
    }
    return value;
  },
  validatePrice(price) {
    keys(price, ['cost', 'gain', 'required']);
    if (!isInt(price.cost, 0, MARTYR_DEVOTION_MAX) || !isInt(price.gain, 0, MARTYR_DEVOTION_MAX) ||
        !isInt(price.required, 0, MARTYR_DEVOTION_MAX)) {
      fail('invalid_class_payment');
    }
    return price;
  },
  evaluateCast({ before, price, strictCapacity = false } = {}) {
    devotionGaugeAdapter.validateState(before);
    devotionGaugeAdapter.validatePrice(price);
    const needed = Math.max(price.cost, price.required);
    if (before.current < needed) {
      return {
        ok: false,
        affordable: false,
        code: 'insufficient_class_resource',
        reason: `Requires Devotion ${needed}; current class state cannot pay.`,
        before: clone(before),
        after: clone(before),
        price: clone(price),
        castEffect: { bonusDamage: 0, summary: '' }
      };
    }
    const afterConsume = before.current - price.cost;
    const spent = before.spentLevels + price.cost;
    const delta = Math.min(MARTYR_DEVOTION_MAX, afterConsume + price.gain) - afterConsume;
    const restored = Math.min(spent, delta);
    const bonusAdded = delta - restored;
    const after = {
      type: 'devotionGauge',
      current: afterConsume + delta,
      max: MARTYR_DEVOTION_MAX,
      damage: before.damage,
      earnedLevels: before.earnedLevels,
      spentLevels: spent - restored,
      bonusLevels: before.bonusLevels + bonusAdded
    };
    if (strictCapacity && after.current - before.current !== price.gain - price.cost) {
      return {
        ok: false,
        affordable: false,
        code: 'class_payment_capacity',
        reason: 'The complete gain does not fit; this composed payment stays manual. Nothing was applied.',
        before: clone(before),
        after,
        price: clone(price),
        castEffect: { bonusDamage: 0, summary: '' }
      };
    }
    return {
      ok: true,
      affordable: true,
      before: clone(before),
      after,
      price: clone(price),
      castEffect: { bonusDamage: 0, summary: '' },
      disclosure: {
        player: devotionGaugeAdapter.formatPriceNote({ domain: 'devotionGauge', price }),
        gm: devotionGaugeAdapter.formatPriceNote({ domain: 'devotionGauge', price }),
        beforePublic: devotionGaugeAdapter.publicValue(before),
        afterPublic: devotionGaugeAdapter.publicValue(after)
      }
    };
  },
  evaluateEarningEvent({ before, event } = {}) {
    devotionGaugeAdapter.validateState(before);
    keys(event, ['kind', 'amount']);
    if (!['damage_taken', 'devotion_gain'].includes(event.kind)) {
      fail('invalid_class_payment', `Unsupported devotionGauge event kind '${event.kind}'.`);
    }
    if (event.kind === 'damage_taken') {
      if (typeof event.amount !== 'number' || !Number.isFinite(event.amount) || event.amount < 0 || event.amount > MARTYR_DAMAGE_MAX) {
        fail('invalid_class_payment', 'Martyr damage_taken earning event requires a finite amount 0..150.');
      }
      const nextDamage = Math.min(MARTYR_DAMAGE_MAX, before.damage + event.amount);
      const earnedLevels = martyrLevelForDamage(nextDamage);
      const bonusLevels = Math.min(before.bonusLevels, Math.max(0, MARTYR_DEVOTION_MAX - earnedLevels + before.spentLevels));
      const current = Math.max(0, Math.min(MARTYR_DEVOTION_MAX, earnedLevels + bonusLevels - before.spentLevels));
      const after = {
        type: 'devotionGauge',
        current,
        max: MARTYR_DEVOTION_MAX,
        damage: nextDamage,
        earnedLevels,
        spentLevels: before.spentLevels,
        bonusLevels
      };
      return {
        ok: true,
        changed: canonical(after) !== canonical(before),
        before: clone(before),
        after,
        capped: before.damage + event.amount > MARTYR_DAMAGE_MAX
      };
    }
    if (!isInt(event.amount, 0, MARTYR_DEVOTION_MAX)) {
      fail('invalid_class_payment', 'Martyr devotion_gain event requires an integer amount 0..6.');
    }
    const delta = Math.min(MARTYR_DEVOTION_MAX, before.current + event.amount) - before.current;
    const restored = Math.min(before.spentLevels, delta);
    const bonusAdded = delta - restored;
    const after = {
      type: 'devotionGauge',
      current: before.current + delta,
      max: MARTYR_DEVOTION_MAX,
      damage: before.damage,
      earnedLevels: before.earnedLevels,
      spentLevels: before.spentLevels - restored,
      bonusLevels: before.bonusLevels + bonusAdded
    };
    return {
      ok: true,
      changed: canonical(after) !== canonical(before),
      before: clone(before),
      after,
      capped: before.current + event.amount > MARTYR_DEVOTION_MAX
    };
  },
  evaluateRecoveryEvent({ before, recovery } = {}) {
    devotionGaugeAdapter.validateState(before);
    keys(recovery, ['boundary']);
    if (!['long_rest', 'encounter_end', 'combat_reset', 'short_rest'].includes(recovery.boundary)) {
      fail('invalid_class_payment', `Unsupported devotionGauge recovery boundary '${recovery.boundary}'.`);
    }
    const resets = recovery.boundary !== 'short_rest';
    const after = resets
      ? { type: 'devotionGauge', current: 0, max: MARTYR_DEVOTION_MAX, damage: 0, earnedLevels: 0, spentLevels: 0, bonusLevels: 0 }
      : clone(before);
    return {
      ok: true,
      changed: canonical(after) !== canonical(before),
      before: clone(before),
      after
    };
  },
  canApplyEvent({ isGM, uid, ownerUid, event } = {}) {
    if (event?.kind === 'damage_taken') return Boolean(isGM);
    return Boolean(isGM || (uid && ownerUid && uid === ownerUid));
  },
  canApplyRecovery({ isGM, uid, ownerUid } = {}) {
    return Boolean(isGM || (uid && ownerUid && uid === ownerUid));
  },
  publicValue(value) {
    return { type: 'devotionGauge', current: value.current, max: MARTYR_DEVOTION_MAX };
  },
  mirrorToCharacterResource(token, value) {
    return { ...(token?.character?.classResource || {}), ...clone(value) };
  },
  mirrorToMemberCharacter(member, value) {
    return { ...(member.character?.classResource || {}), ...clone(value) };
  },
  derivePublicTotal(value, { requireMatchingCurrent = false } = {}) {
    if (!value || value.type !== 'devotionGauge') return null;
    if (requireMatchingCurrent ? value.max !== MARTYR_DEVOTION_MAX : (value.max !== undefined && value.max !== MARTYR_DEVOTION_MAX)) return null;
    const { damage, earnedLevels, spentLevels, bonusLevels } = value;
    if (typeof damage !== 'number' || !Number.isFinite(damage) || damage < 0 || damage > MARTYR_DAMAGE_MAX) return null;
    if (!Number.isSafeInteger(earnedLevels) || earnedLevels !== martyrLevelForDamage(damage)) return null;
    if (!Number.isSafeInteger(bonusLevels) || bonusLevels < 0 || bonusLevels > MARTYR_DEVOTION_MAX) return null;
    if (!Number.isSafeInteger(spentLevels) || spentLevels < 0 || spentLevels > earnedLevels + bonusLevels) return null;
    const derivedCurrent = earnedLevels + bonusLevels - spentLevels;
    if (!Number.isSafeInteger(derivedCurrent) || derivedCurrent < 0 || derivedCurrent > MARTYR_DEVOTION_MAX) return null;
    if (requireMatchingCurrent && value.current !== derivedCurrent) return null;
    return { current: derivedCurrent, max: MARTYR_DEVOTION_MAX };
  },
  projectCharacterResource(value) {
    return devotionGaugeAdapter.derivePublicTotal(value);
  },
  projectTokenClassPayment(homeValue, outCharacter) {
    if (!homeValue || homeValue.type !== 'devotionGauge') return null;
    const derived = devotionGaugeAdapter.derivePublicTotal(homeValue, { requireMatchingCurrent: true });
    if (!derived) return null;
    return {
      ...(outCharacter?.classResource || {}),
      type: 'devotionGauge',
      current: derived.current,
      max: derived.max
    };
  },
  formatPriceNote(payment) {
    const p = payment?.price;
    if (!p || !isInt(p.cost, 0, MARTYR_DEVOTION_MAX) || !isInt(p.gain, 0, MARTYR_DEVOTION_MAX) || !isInt(p.required, 0, MARTYR_DEVOTION_MAX)) {
      return '';
    }
    return ` · Devotion cost ${p.cost} (requires ${p.required}), gain ${p.gain}`;
  },
  describeState(value, { viewer = 'public' } = {}) {
    if (!value) return '';
    if (viewer === 'owner' && value.spentLevels !== undefined) {
      return `Devotion ${value.current}/${MARTYR_DEVOTION_MAX} (spent ${value.spentLevels}, damage bank ${value.damage})`;
    }
    return `Devotion ${value.current ?? '?'}/${MARTYR_DEVOTION_MAX}`;
  }
};

const hunterFlowAdapter = {
  contractVersion: ADAPTER_CONTRACT_VERSION,
  domain: 'hunterFlow',
  classId: 'hunter',
  className: 'Hunter',
  label: 'Hunter Flow',
  shortLabel: 'Flow',
  signed: true,
  approvalRef: hunterFlow.QUICK_DRAW_APPROVAL_REF,
  allowClientSync: false,
  autoResetOnEncounterEnd: true,
  supportsWizardAuthoring: true,
  caps: Object.freeze({ max: hunterFlow.FLOW_MAX }),
  floors: Object.freeze({ min: hunterFlow.FLOW_MIN }),
  earningEvents: Object.freeze(['flow_check', 'non_reduction']),
  recoveryBoundaries: Object.freeze(['encounter_end', 'long_rest', 'combat_reset', 'short_rest']),
  privacy: Object.freeze({
    ledgerVisibility: 'owner-private',
    privateKeys: Object.freeze(['legacyHunterEvidence']),
    publicKeys: Object.freeze(['type', 'current', 'min', 'max', 'sharedWithCompanion'])
  }),
  defaultHome() {
    return { type: 'hunterFlow', flow: hunterFlow.FLOW_START };
  },
  validateState(value) {
    keys(value, ['type', 'flow']);
    if (value.type !== 'hunterFlow' || !isInt(value.flow, hunterFlow.FLOW_MIN, hunterFlow.FLOW_MAX)) {
      fail('invalid_class_payment');
    }
    return value;
  },
  validatePrice(price) {
    keys(price, ['kind']);
    if (price.kind !== 'flow-check') fail('invalid_class_payment');
    return price;
  },
  evaluateCast({ before, price, castInput, roll, hit } = {}) {
    hunterFlowAdapter.validateState(before);
    hunterFlowAdapter.validatePrice(price);
    if (castInput === undefined || castInput === null) {
      return {
        ok: true,
        affordable: true,
        pendingCastInput: true,
        before: clone(before),
        after: clone(before),
        price: clone(price),
        castEffect: {
          bonusDamage: 0,
          bonusDamageOnHit: hunterFlow.QUICK_DRAW_SLICE_POLICY.bonusDamageOnHit,
          bonusDamageType: hunterFlow.QUICK_DRAW_SLICE_POLICY.bonusDamageType,
          summary: `Pre-roll Flow ${before.flow}/${hunterFlow.FLOW_MAX}: roll 2d6 (doubles -> +${hunterFlow.QUICK_DRAW_SLICE_POLICY.bonusDamageOnHit} stabbing on hit & Flow +1; diff <= ${before.flow} -> +${hunterFlow.QUICK_DRAW_SLICE_POLICY.bonusDamageOnHit} stabbing on hit; diff > ${before.flow} -> ordinary & Flow -1).`
        },
        disclosure: {
          player: ` · 2d6 Flow check (pre-roll Flow ${before.flow}/${hunterFlow.FLOW_MAX})`,
          gm: ` · 2d6 Flow check (pre-roll Flow ${before.flow}/${hunterFlow.FLOW_MAX})`,
          beforePublic: hunterFlowAdapter.publicValue(before),
          afterPublic: hunterFlowAdapter.publicValue(before)
        }
      };
    }
    const flowFaces = hunterFlow.validateFlowCheckRoll(castInput);
    const baseTotal = Number.isSafeInteger(roll?.total) ? roll.total : 0;
    const effectiveHit = typeof hit === 'boolean' ? hit : true;
    const quickOutcome = hunterFlow.resolveQuickDrawOutcome({
      preRollFlow: before.flow,
      flowDice: flowFaces,
      hit: effectiveHit,
      baseRollTotal: baseTotal
    });
    const flowRes = quickOutcome.flowResult;
    const after = { type: 'hunterFlow', flow: flowRes.postRollFlow };
    return {
      ok: true,
      affordable: true,
      pendingCastInput: false,
      before: clone(before),
      after,
      price: clone(price),
      flowResult: flowRes,
      castEffect: {
        bonusDamage: quickOutcome.bonusDamage,
        bonusDamageType: hunterFlow.QUICK_DRAW_SLICE_POLICY.bonusDamageType,
        expectedAmount: quickOutcome.expectedDamage,
        hit: effectiveHit,
        outcome: flowRes.outcome,
        bonusActivated: flowRes.flowBonusActivated,
        summary: `Flow ${before.flow} -> ${after.flow} (${flowRes.outcome}; ${flowRes.flowBonusActivated ? `+${hunterFlow.QUICK_DRAW_SLICE_POLICY.bonusDamageOnHit} stabbing on hit` : 'ordinary effect only'})`
      },
      disclosure: {
        player: hunterFlowAdapter.formatPriceNote({ domain: 'hunterFlow', before, after, price }),
        gm: hunterFlowAdapter.formatPriceNote({ domain: 'hunterFlow', before, after, price }),
        beforePublic: hunterFlowAdapter.publicValue(before),
        afterPublic: hunterFlowAdapter.publicValue(after)
      }
    };
  },
  evaluateEarningEvent({ before, event } = {}) {
    hunterFlowAdapter.validateState(before);
    keys(event, ['kind', 'eventType', 'flowCheck']);
    if (event.kind === 'non_reduction') {
      const nonRed = hunterFlow.applyNonReductionEvent({ currentFlow: before.flow, eventType: event.eventType });
      return {
        ok: true,
        changed: false,
        before: clone(before),
        after: { type: 'hunterFlow', flow: nonRed.postEventFlow },
        reason: nonRed.reason
      };
    }
    if (event.kind === 'flow_check') {
      const flowFaces = hunterFlow.validateFlowCheckRoll(event.flowCheck);
      const flowRes = hunterFlow.resolveFlowRoll({ preRollFlow: before.flow, dice: flowFaces });
      const after = { type: 'hunterFlow', flow: flowRes.postRollFlow };
      return {
        ok: true,
        changed: canonical(after) !== canonical(before),
        before: clone(before),
        after,
        flowResult: flowRes,
        capped: flowRes.clamped
      };
    }
    fail('invalid_class_payment', `Unsupported hunterFlow event kind '${event.kind}'.`);
  },
  evaluateRecoveryEvent({ before, recovery } = {}) {
    hunterFlowAdapter.validateState(before);
    keys(recovery, ['boundary']);
    if (!['encounter_end', 'long_rest', 'combat_reset', 'short_rest'].includes(recovery.boundary)) {
      fail('invalid_class_payment', `Unsupported hunterFlow recovery boundary '${recovery.boundary}'.`);
    }
    const resets = recovery.boundary !== 'short_rest';
    const after = { type: 'hunterFlow', flow: resets ? hunterFlow.FLOW_START : before.flow };
    return {
      ok: true,
      changed: canonical(after) !== canonical(before),
      before: clone(before),
      after
    };
  },
  canApplyEvent({ isGM } = {}) {
    return isGM === true;
  },
  canApplyRecovery({ isGM } = {}) {
    return isGM === true;
  },
  publicValue(value) {
    return {
      type: 'hunterFlow',
      current: value.flow,
      min: hunterFlow.FLOW_MIN,
      max: hunterFlow.FLOW_MAX,
      sharedWithCompanion: true
    };
  },
  mirrorToCharacterResource(token, value) {
    const prev = token?.character?.classResource || {};
    const companion = prev.state?.companion ? clone(prev.state.companion) : null;
    const legacy = hunterFlow.carryLegacyEvidence(prev);
    return {
      type: hunterFlow.FLOW_RESOURCE_TYPE,
      current: value.flow,
      min: hunterFlow.FLOW_MIN,
      max: hunterFlow.FLOW_MAX,
      sharedWithCompanion: true,
      state: hunterFlow.createSharedFlowState({ flow: value.flow, companion, resetBoundaryPolicy: 'encounter-end-1' }),
      ...legacy
    };
  },
  mirrorToMemberCharacter() {
    // Hunter Flow uses hunterFlowSheets.mirrorCommittedFlow(room) to strip nested state/legacy snapshots.
    return null;
  },
  projectCharacterResource() {
    return null;
  },
  projectTokenClassPayment(homeValue) {
    if (!homeValue || homeValue.type !== 'hunterFlow') return null;
    return null;
  },
  formatPriceNote(payment) {
    if (!payment || payment.domain !== 'hunterFlow') return '';
    const before = payment.before?.flow ?? payment.beforePublic?.current;
    const after = payment.after?.flow ?? payment.afterPublic?.current;
    return ` · 2d6 Flow check (Flow ${before ?? '?'} → ${after ?? '?'})`;
  },
  describeState(value) {
    if (!value) return '';
    return `Flow ${value.flow ?? value.current ?? '?'}/${hunterFlow.FLOW_MAX}`;
  }
};

// ── Adapter Registry (Published for A35-A37) ─────────────────────────────────

const ADAPTER_REGISTRY = new Map();

function validateAdapterDefinition(adapter) {
  if (!adapter || typeof adapter !== 'object' || Array.isArray(adapter)) {
    fail('invalid_class_adapter', 'Adapter must be an object.');
  }
  if (typeof adapter.domain !== 'string' || !adapter.domain.trim()) {
    fail('invalid_class_adapter', 'Adapter.domain must be a non-empty string.');
  }
  if (typeof adapter.classId !== 'string' || !adapter.classId.trim()) {
    fail('invalid_class_adapter', 'Adapter.classId must be a non-empty string.');
  }
  if (typeof adapter.label !== 'string' || !adapter.label.trim()) {
    fail('invalid_class_adapter', 'Adapter.label must be a non-empty string.');
  }
  if (typeof adapter.signed !== 'boolean') {
    fail('invalid_class_adapter', 'Adapter.signed must be a boolean.');
  }
  if (adapter.signed && (typeof adapter.approvalRef !== 'string' || !adapter.approvalRef.trim())) {
    fail('invalid_class_adapter', 'Signed adapters require a non-empty approvalRef.');
  }
  const requiredFns = [
    'validateState',
    'validatePrice',
    'evaluateCast',
    'evaluateEarningEvent',
    'evaluateRecoveryEvent',
    'publicValue',
    'mirrorToCharacterResource',
    'formatPriceNote',
    'describeState'
  ];
  for (const fn of requiredFns) {
    if (typeof adapter[fn] !== 'function') {
      fail('invalid_class_adapter', `Adapter '${adapter.domain}' is missing required function '${fn}'.`);
    }
  }
  if (!adapter.privacy || !['public', 'owner-private'].includes(adapter.privacy.ledgerVisibility)) {
    fail('invalid_class_adapter', `Adapter '${adapter.domain}' requires privacy.ledgerVisibility ('public' | 'owner-private').`);
  }
  return true;
}

function registerClassResourceAdapter(adapter) {
  validateAdapterDefinition(adapter);
  const previous = ADAPTER_REGISTRY.get(adapter.domain) || null;
  ADAPTER_REGISTRY.set(adapter.domain, adapter);
  return {
    domain: adapter.domain,
    unregister() {
      if (ADAPTER_REGISTRY.get(adapter.domain) === adapter) {
        if (previous) ADAPTER_REGISTRY.set(adapter.domain, previous);
        else ADAPTER_REGISTRY.delete(adapter.domain);
      }
    }
  };
}

registerClassResourceAdapter(elementalSpheresAdapter);
registerClassResourceAdapter(musicalNotesAdapter);
registerClassResourceAdapter(devotionGaugeAdapter);
registerClassResourceAdapter(hunterFlowAdapter);

function getAdapter(domain) {
  return ADAPTER_REGISTRY.get(domain) || null;
}

function getSignedAdapter(domain) {
  const adapter = ADAPTER_REGISTRY.get(domain);
  return adapter && adapter.signed === true ? adapter : null;
}

function getAdapterForClass(classNameOrId) {
  const normalized = normalizeClassId(classNameOrId);
  const resolved = RETIRED_CLASS_ALIASES[normalized] || normalized;
  for (const adapter of ADAPTER_REGISTRY.values()) {
    if (adapter.classId === resolved || adapter.classId === normalized) {
      return adapter;
    }
  }
  return null;
}

function listAdapters({ signedOnly = false } = {}) {
  const all = Array.from(ADAPTER_REGISTRY.values());
  return signedOnly ? all.filter((item) => item.signed === true) : all;
}

function getSignedDomains() {
  return Array.from(ADAPTER_REGISTRY.values())
    .filter((item) => item.signed === true)
    .map((item) => item.domain);
}

function getCatalogEntryForClass(classNameOrId) {
  const normalized = normalizeClassId(classNameOrId);
  const resolved = RETIRED_CLASS_ALIASES[normalized] || normalized;
  return CLASS_RESOURCE_CATALOG[resolved] || null;
}

function listClassResourceDescriptors() {
  return CLASS_RESOURCE_CATALOG_LIST.map((base) => {
    const registered = getAdapter(base.domain) || getAdapterForClass(base.classId);
    if (!registered) return base;
    return Object.freeze({
      ...base,
      signed: registered.signed === true,
      approvalRef: registered.approvalRef || base.approvalRef,
      allowClientSync: registered.allowClientSync === true,
      autoResetOnEncounterEnd: registered.autoResetOnEncounterEnd === true,
      privacy: registered.privacy || base.privacy
    });
  });
}

// ── Shared Runtime Dispatch (Preview = Settlement) ───────────────────────────

function requireSignedAdapter(domain) {
  const adapter = getSignedAdapter(domain);
  if (!adapter) {
    fail('unsupported_class_payment', `Class resource domain '${domain || ''}' is not signed for automated execution.`);
  }
  return adapter;
}

function validateValue(domain, value) {
  return requireSignedAdapter(domain).validateState(value);
}

function validatePrice(domain, price) {
  return requireSignedAdapter(domain).validatePrice(price);
}

function evaluateCast(domain, params) {
  return requireSignedAdapter(domain).evaluateCast(params);
}

function conserve(domain, before, after, price, options = {}) {
  const adapter = requireSignedAdapter(domain);
  adapter.validateState(before);
  adapter.validateState(after);
  adapter.validatePrice(price);
  const result = adapter.evaluateCast({
    before,
    price,
    strictCapacity: options.strictCapacity === true,
    castInput: options.castInput,
    roll: options.roll,
    hit: options.hit
  });
  if (!result.ok) {
    fail(result.code || 'insufficient_class_resource', result.reason);
  }
  if (!result.pendingCastInput && canonical(result.after) !== canonical(after)) {
    fail('class_payment_mismatch');
  }
  return true;
}

function evaluateEarningEvent(domain, params) {
  return requireSignedAdapter(domain).evaluateEarningEvent(params);
}

function evaluateRecoveryEvent(domain, params) {
  return requireSignedAdapter(domain).evaluateRecoveryEvent(params);
}

function publicValue(domain, value) {
  return requireSignedAdapter(domain).publicValue(value);
}

function hasValidClassPayment(payment) {
  if (!payment) return true;
  if (!payment.domain || !payment.price) return false;
  const adapter = getSignedAdapter(payment.domain);
  if (!adapter) return false;
  try {
    adapter.validatePrice(payment.price);
    return true;
  } catch (_) {
    return false;
  }
}

function formatClassPriceNote(payment) {
  if (!payment || !hasValidClassPayment(payment)) return '';
  const adapter = getSignedAdapter(payment.domain);
  return adapter ? adapter.formatPriceNote(payment) : '';
}

function describeClassState(value, options = {}) {
  if (!value) return '';
  const adapter = getSignedAdapter(value.type);
  if (adapter) return adapter.describeState(value, options);
  return `${value.current ?? '?'}/${value.max ?? '?'}`;
}

function buildCostDisclosure({ price = null, classPayment = null, viewer = 'public' } = {}) {
  const ap = Number.isSafeInteger(price?.ap) ? price.ap : 0;
  const mana = Number.isSafeInteger(price?.mana) ? price.mana : 0;
  const baseLine = `${ap} AP · ${mana} mana`;
  if (!classPayment) {
    return { baseLine, classLine: '', fullLine: baseLine, stateTransition: '', privacyNote: '' };
  }
  const adapter = getSignedAdapter(classPayment.domain);
  const classLine = adapter ? adapter.formatPriceNote(classPayment) : '';
  const beforeState = viewer === 'owner' && classPayment.before ? classPayment.before : classPayment.beforePublic;
  const afterState = viewer === 'owner' && classPayment.after ? classPayment.after : classPayment.afterPublic;
  const stateTransition = beforeState && afterState
    ? `${describeClassState(beforeState, { viewer })} → ${describeClassState(afterState, { viewer })}`
    : '';
  const privacyNote = adapter?.privacy?.ledgerVisibility === 'owner-private'
    ? (viewer === 'owner'
      ? `Private ${adapter.label} ledger stays owner-only; GM and table see only the public count.`
      : `Public ${adapter.label} summary only; individual ledger fields remain owner-private.`)
    : '';
  return {
    baseLine,
    classLine,
    fullLine: `${baseLine}${classLine}`,
    stateTransition,
    privacyNote
  };
}

// ── Outbound Privacy Projection Helpers ──────────────────────────────────────

function clampPyroInteger(value, max, fallback = 0) {
  if (value === null || value === undefined || value === '') return fallback;
  const num = Number(value);
  return Number.isFinite(num) ? Math.max(0, Math.min(max, Math.trunc(num))) : fallback;
}

function deriveInfernoVeilPublicProjection(value) {
  if (!value || typeof value !== 'object') return null;
  if (!['infernoVeil', 'inferno_veil', 'inferno-veil'].includes(value.type)) return null;
  const current = clampPyroInteger(value.current ?? value.infernoLevel ?? value.level, PYRO_VEIL_MAX, 0);
  const ring = current === 0 ? 0 : current <= 3 ? 1 : current <= 6 ? 2 : 3;
  const call = value.debtCall && typeof value.debtCall === 'object' ? value.debtCall : {};
  const processedCount = Array.isArray(call.processedOwnTurns)
    ? new Set(call.processedOwnTurns.filter((id) => typeof id === 'string' && id.trim())).size
    : 0;
  const latched = current === PYRO_VEIL_MAX || call.latched === true || call.expired === true ||
    ['called', 'expired'].includes(call.status) || processedCount > 0;
  const turnsRemaining = !latched
    ? PYRO_DEBT_CALL_TURNS
    : (call.expired === true || call.status === 'expired')
      ? 0
      : Math.min(
        clampPyroInteger(call.turnsRemaining, PYRO_DEBT_CALL_TURNS, PYRO_DEBT_CALL_TURNS),
        Math.max(0, PYRO_DEBT_CALL_TURNS - processedCount)
      );
  const expired = latched && turnsRemaining === 0;
  return {
    type: 'infernoVeil',
    current,
    max: PYRO_VEIL_MAX,
    ring,
    debtCall: {
      latched,
      turnsRemaining,
      expired,
      status: !latched ? 'inactive' : expired ? 'expired' : 'called'
    }
  };
}

function projectCharacterClassResource(value, out) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  const adapter = getSignedAdapter(value.type);
  if (adapter && typeof adapter.projectCharacterResource === 'function') {
    const derived = adapter.projectCharacterResource(value);
    if (derived) Object.assign(out, derived);
    return out;
  }
  if (['infernoVeil', 'inferno_veil', 'inferno-veil'].includes(value.type)) {
    const derived = deriveInfernoVeilPublicProjection(value);
    if (derived) Object.assign(out, derived);
  }
  return out;
}

function projectTokenClassPayment(home, outCharacter) {
  if (!home || home.version !== 1 || !outCharacter) return null;
  const adapter = getSignedAdapter(home.domain);
  if (!adapter || typeof adapter.projectTokenClassPayment !== 'function') return null;
  if (home.value?.type !== home.domain) return null;
  return adapter.projectTokenClassPayment(home.value, outCharacter);
}

function projectPublicPayment(payment) {
  if (!payment || !['sync', 'spell', 'event', 'recovery'].includes(payment.mode)) return null;
  const adapter = getSignedAdapter(payment.domain);
  if (!adapter) return null;
  const out = { mode: payment.mode, domain: payment.domain, public: {} };
  const allowedKeys = Array.isArray(adapter.privacy?.publicKeys)
    ? adapter.privacy.publicKeys
    : ['type', 'current', 'max', 'min'];
  for (const key of allowedKeys) {
    const val = payment.public?.[key];
    if (val === undefined) continue;
    if (typeof val === 'string' || (typeof val === 'number' && Number.isFinite(val)) || typeof val === 'boolean') {
      out.public[key] = val;
    } else if (Array.isArray(val)) {
      const filtered = val.filter(isScalar);
      if (payment.domain === 'elementalSpheres') {
        out.public[key] = filtered.filter((item) => ELEMENTS.includes(item));
      } else {
        out.public[key] = filtered;
      }
    }
  }
  return out;
}

/**
 * Shared boundary reset for signed adapters that opt into `autoResetOnEncounterEnd`
 * (e.g. Hunter Flow 1..4 -> 1 on encounter end, plus any future A35-A37 adapters).
 */
function resetRoomResourcesForBoundary(gameState, boundary = 'encounter_end') {
  if (!gameState || typeof gameState !== 'object') return 0;
  let count = 0;
  count += hunterFlow.resetRoomHunterFlow(gameState);

  const adapters = listAdapters({ signedOnly: true }).filter(
    (adapter) => adapter.domain !== 'hunterFlow' && adapter.autoResetOnEncounterEnd === true
  );
  if (!adapters.length) return count;

  const visitToken = (token) => {
    const domain = token?.state?.classPayment?.domain;
    if (!domain) return;
    const adapter = adapters.find((item) => item.domain === domain);
    if (!adapter) return;
    try {
      const res = adapter.evaluateRecoveryEvent({ before: token.state.classPayment.value, recovery: { boundary } });
      if (res?.ok && res.changed) {
        token.state.classPayment = { version: 1, domain, value: clone(res.after) };
        if (token.character) {
          token.character.classResource = adapter.mirrorToCharacterResource(token, res.after);
        }
        count += 1;
      }
    } catch (_) { /* keep malformed legacy records untouched */ }
  };

  for (const map of Object.values(gameState.maps || {})) {
    for (const token of Object.values(map?.characterTokens || {})) visitToken(token);
  }
  for (const token of Object.values(gameState.characterTokens || {})) visitToken(token);
  return count;
}

module.exports = {
  ADAPTER_CONTRACT_VERSION,
  ELEMENTS,
  PITCHES,
  MARTYR_THRESHOLDS,
  MARTYR_DEVOTION_MAX,
  MARTYR_DAMAGE_MAX,
  ARCANONEER_SPHERE_MAX,
  MINSTREL_PITCH_MAX,
  MINSTREL_BANK_MAX,
  CANONICAL_30_CLASSES,
  RETIRED_CLASS_ALIASES,
  CLASS_RESOURCE_CATALOG,
  normalizeClassId,
  martyrLevelForDamage,
  validateAdapterDefinition,
  registerClassResourceAdapter,
  getAdapter,
  getSignedAdapter,
  getAdapterForClass,
  listAdapters,
  getSignedDomains,
  getCatalogEntryForClass,
  listClassResourceDescriptors,
  validateValue,
  validatePrice,
  evaluateCast,
  conserve,
  evaluateEarningEvent,
  evaluateRecoveryEvent,
  publicValue,
  hasValidClassPayment,
  formatClassPriceNote,
  describeClassState,
  buildCostDisclosure,
  deriveInfernoVeilPublicProjection,
  projectCharacterClassResource,
  projectTokenClassPayment,
  projectPublicPayment,
  resetRoomResourcesForBoundary
};
