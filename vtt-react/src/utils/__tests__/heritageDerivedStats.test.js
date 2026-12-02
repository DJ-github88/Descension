import React from 'react';
import { render, screen } from '@testing-library/react';
import useCharacterStore from '../../store/characterStore';
import useCharacterTokenStore from '../../store/characterTokenStore';
import useCombatStore from '../../store/combatStore';
import useGameStore from '../../store/gameStore';
import useMapStore from '../../store/mapStore';
import useLevelEditorStore from '../../store/levelEditorStore';
import { registerStore } from '../../store/storeRegistry';
import { calculateDerivedStats } from '../characterUtils';
import * as racialDerivedStats from '../racialDerivedStats';
import { buildCharacterResourceSnapshot } from '../characterResourceSnapshot';
import { getDerivedStatBreakdown } from '../statCalculationBreakdown';
import { resolveCharacterCombatInitiative, resolveCharacterTokenSpeed } from '../conditionUtils';
import { resolveTargetDamageMitigation, processEffectTick } from '../../services/effectProcessingService';
import GeneralStatTooltip from '../../components/tooltips/GeneralStatTooltip';

jest.mock('../../services/subscriptionService', () => ({
  __esModule: true,
  default: {
    getSubscriptionStatus: jest.fn(async () => ({ tier: 'free' })),
    canCreateCharacter: jest.fn(async () => ({ canCreate: true, tierName: 'Free', limit: 10, currentCount: 0, isUnlimited: true }))
  }
}));

jest.mock('../../services/actorConsequenceService', () => ({
  inSharedRoom: jest.fn(() => false),
  refOf: jest.fn(() => null),
  roomResourceProjection: jest.fn(() => null),
  refreshActorSnapshot: jest.fn(async () => ({ success: true })),
  reconcileOwner: jest.fn(),
  routeTokenState: jest.fn(() => false)
}));

const BASE_STATS = { strength: 10, agility: 14, constitution: 10, intelligence: 10, spirit: 10, charisma: 10 };

const makeCharacterInput = (name, race, subrace, ancestry, overrides = {}) => ({
  name,
  race,
  subrace,
  ancestry,
  class: 'Arcanoneer',
  level: 1,
  baseStats: { ...BASE_STATS, ...(overrides.stats || {}) },
  stats: { ...BASE_STATS, ...(overrides.stats || {}) },
  statsModel: 'base+earned@1',
  equipment: overrides.equipment || {},
  health: overrides.health || { current: 50, max: 50 },
  mana: overrides.mana || { current: 50, max: 50 },
  traitConditions: overrides.traitConditions || {},
  inventory: { items: [], currency: { platinum: 0, gold: 0, silver: 0, copper: 0 }, encumbranceState: 'normal' }
});

describe('Group A heritage derived stats — sheet breakdown to combat roll, AP movement, and damage', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    registerStore('characterStore', useCharacterStore);
    registerStore('characterTokenStore', useCharacterTokenStore);
    registerStore('gameStore', useGameStore);
    registerStore('mapStore', useMapStore);
    registerStore('levelEditorStore', useLevelEditorStore);
    registerStore('authStore', { getState: () => ({ user: { uid: 'owner-uid' } }) });
    registerStore('creatureStore', { getState: () => ({ tokens: [], creatures: [] }) });
    registerStore('partyStore', { getState: () => ({ partyMembers: [], updatePartyMember: jest.fn() }) });
    registerStore('conditionStore', { getState: () => ({ decrementRoundBasedConditions: jest.fn(), getActiveEffects: () => ({}) }) });
    registerStore('chatStore', { getState: () => ({ addCombatNotification: jest.fn() }) });
    useLevelEditorStore.getState().clearWeatherEffects();
    useCombatStore.getState().forceResetCombat();
    useCombatStore.getState().resetMovementState();
    useCombatStore.getState().initializeStore();
    useCharacterTokenStore.setState({ characterTokens: [] });
    useGameStore.setState({
      isInMultiplayer: false,
      multiplayerRoom: null,
      multiplayerSocket: { id: 'sock-1', connected: false, emit: jest.fn() },
      currentPlayer: { id: 'player-1', name: 'Player 1' },
      feetPerTile: 5
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    delete window.gridSystem;
  });

  test('Priority 1 (Disadvantage sentinel): vat_hangover_groven never injects -99 initiative and rolls 2d20 keep-lowest only on first combat after long rest', async () => {
    const amordjinAncestry = {
      heritageId: 'ithran_groven',
      core: 'ithran_vat_knit_flesh',
      catalogVersion: 1,
      picks: { traversal: 'ithran_span_reach', reading: 'toll_keepers_eye', hunt: 'fiber_cord_snare_ithran' }
    };
    const char = await useCharacterStore.getState().createCharacter(
      makeCharacterInput('Amordjin Hangover Check', 'groven', 'ithran_groven', amordjinAncestry)
    );
    await useCharacterStore.getState().loadCharacter(char.id);
    const loadedStore = useCharacterStore.getState();

    // Base AGI 14 +3 (ithran_groven) = 17 (+3) + baseStats.initiative 2 = 5 (never -99 + 5 = -94!)
    expect(loadedStore.derivedStats.initiative).toBe(5);
    expect(loadedStore.derivedStats.initiativeRollMode).toBe('normal');

    const unmetBreakdown = getDerivedStatBreakdown('Initiative', {
      ...char,
      ancestry: amordjinAncestry,
      traitConditions: {}
    });
    expect(unmetBreakdown.racial).toBe(2);
    expect(unmetBreakdown.finalValue).toBe(5);
    expect(unmetBreakdown.rollMode).toBe('normal');

    // Condition unmet -> single 1d20 roll + 5
    useCharacterTokenStore.setState({
      characterTokens: [{ id: 'tok-amo', isPlayerToken: true, character: char, state: { conditions: [] } }]
    });
    const initRollSpy = jest.spyOn(racialDerivedStats, 'rollInitiativeWithMode');
    jest.spyOn(Math, 'random')
      .mockReturnValueOnce(0.85) // unmet roll = 18 -> 18 + 5 = 23
      .mockReturnValue(0.5);

    useCombatStore.getState().startCombat([useCharacterTokenStore.getState().characterTokens[0]], []);
    const unmetCombatant = useCombatStore.getState().turnOrder[0];
    expect(unmetCombatant.d20Roll).toBe(18);
    expect(unmetCombatant.initiativeMod).toBe(5);
    expect(unmetCombatant.initiative).toBe(23);
    expect(unmetCombatant.d20Rolls).toEqual([18]);
    expect(initRollSpy).toHaveBeenLastCalledWith(5, 'normal');

    // Condition met -> setTraitCondition('first_combat_after_long_rest', true) triggers 2d20 keep lowest
    useCombatStore.getState().forceResetCombat();
    useCharacterStore.getState().setTraitCondition('first_combat_after_long_rest', true);
    const updatedStore = useCharacterStore.getState();
    expect(updatedStore.derivedStats.initiative).toBe(5);
    expect(updatedStore.derivedStats.initiativeRollMode).toBe('disadvantage');

    const metBreakdown = getDerivedStatBreakdown('Initiative', updatedStore);
    expect(metBreakdown.finalValue).toBe(5);
    expect(metBreakdown.rollMode).toBe('disadvantage');

    const metToken = {
      id: 'tok-amo',
      isPlayerToken: true,
      character: { ...char, traitConditions: { first_combat_after_long_rest: true } },
      state: { conditions: [] }
    };
    useCharacterTokenStore.setState({ characterTokens: [metToken] });
    jest.restoreAllMocks();
    const metRollSpy = jest.spyOn(racialDerivedStats, 'rollInitiativeWithMode');
    jest.spyOn(Math, 'random')
      .mockReturnValueOnce(0.90) // met roll 1 = 19
      .mockReturnValueOnce(0.15) // met roll 2 = 4 -> min(19,4) + 5 = 9
      .mockReturnValue(0.5);
    useCombatStore.getState().startCombat([metToken], []);
    const metCombatant = useCombatStore.getState().turnOrder[0];
    expect(metRollSpy).toHaveBeenLastCalledWith(5, 'disadvantage');
    expect(metCombatant.initiativeMod).toBe(5);
    expect(metCombatant.d20Roll).toBe(4);
    expect(metCombatant.d20Rolls).toEqual([19, 4]);
    expect(metCombatant.initiativeRollMode).toBe('disadvantage');
    expect(metCombatant.initiative).toBe(9);

    // Legacy Amordjin (ancestry: null) also avoids -99 initiative and retains 40ft speed
    const legacyAmordjin = buildCharacterResourceSnapshot(makeCharacterInput('Legacy Amordjin', 'groven', 'ithran_groven', null));
    expect(legacyAmordjin.derivedStats.initiative).toBe(5);
    expect(legacyAmordjin.derivedStats.moveSpeed).toBe(40);

    // Other Group A roll-modifier traits: never corrupt numeric stats when unmet or met
    const korrSolari = calculateDerivedStats(BASE_STATS, {}, {}, 'normal', 0, { current: 50, max: 50 }, 'solari', 'korr_solari', undefined, null, {});
    expect(korrSolari.initiativeRollMode).toBe('disadvantage'); // vault_breath_solari always active
    expect(korrSolari.rollModifiers?.initiative?.mode).toBe('disadvantage');
    expect(korrSolari.initiative).toBe(1); // baseStats.initiative (-1) + AGI 14-2=12 (+1)... wait no -99, exact numeric modifier!
    expect(korrSolari.rollModifiers?.constitution_endurance).toBeUndefined(); // ash_lung humid-only unmet
    const korrHumid = calculateDerivedStats(BASE_STATS, {}, {}, 'normal', 0, { current: 50, max: 50 }, 'solari', 'korr_solari', undefined, null, { climate: 'humid' });
    expect(korrHumid.rollModifiers?.constitution_endurance?.mode).toBe('disadvantage');

    const veiledUnmet = calculateDerivedStats(BASE_STATS, {}, {}, 'normal', 0, { current: 50, max: 50 }, 'mimir', 'veiled_mimir', undefined, { heritageId: 'veiled_mimir', picks: {} }, {});
    expect(veiledUnmet.rollModifiers?.charisma).toBeUndefined();
    const veiledMaskless = calculateDerivedStats(BASE_STATS, {}, {}, 'normal', 0, { current: 50, max: 50 }, 'mimir', 'veiled_mimir', undefined, { heritageId: 'veiled_mimir', picks: {} }, { notWearingMask: true });
    expect(veiledMaskless.rollModifiers?.charisma?.mode).toBe('disadvantage');

    const kessenUnmet = calculateDerivedStats(BASE_STATS, {}, {}, 'normal', 0, { current: 50, max: 50 }, 'neth', 'kessen_neth', undefined, { heritageId: 'kessen_neth', picks: { sight: 'keepers_sight_kessen' } }, {});
    expect(kessenUnmet.rollModifiers?.spirit).toBeUndefined();
    expect(kessenUnmet.rollModifiers?.insight).toBeUndefined();
    const kessenCrowded = calculateDerivedStats(BASE_STATS, {}, {}, 'normal', 0, { current: 50, max: 50 }, 'neth', 'kessen_neth', undefined, { heritageId: 'kessen_neth', picks: { sight: 'keepers_sight_kessen' } }, { environmentDensity: 'crowded' });
    expect(kessenCrowded.rollModifiers?.spirit?.mode).toBe('disadvantage');
    expect(kessenCrowded.rollModifiers?.charisma?.mode).toBe('disadvantage');
    const kessenDetecting = calculateDerivedStats(BASE_STATS, {}, {}, 'normal', 0, { current: 50, max: 50 }, 'neth', 'kessen_neth', undefined, { heritageId: 'kessen_neth', picks: { sight: 'keepers_sight_kessen' } }, { activityType: 'detecting_deception' });
    expect(kessenDetecting.rollModifiers?.insight?.mode).toBe('advantage');
  });

  test('Priority 2 (Conditionals): storm_blood_shore, brackish_heritage_brook, and sump_acclimation_drall toggle cleanly between unmet and met and alter combat outcomes', async () => {
    window.gridSystem = {
      worldToGrid: (x, y) => ({ x: Math.round(x / 50), y: Math.round(y / 50) }),
      getGridState: () => ({ gridSize: 50 })
    };

    // 1) storm_blood_shore: weatherEffects toggles initiative from +3 (AGI 14 -> +2 + baseStats.init 1) to +5 (storm)
    const stormSelectedAncestry = {
      heritageId: 'shoreling_myrathil',
      core: 'amphibious_shore',
      catalogVersion: 1,
      picks: { weather: 'storm_blood_shore', voice: 'tide_tongue_shore', reef: 'corali_coral_hide' }
    };
    const stormUnselectedAncestry = {
      heritageId: 'shoreling_myrathil',
      core: 'amphibious_shore',
      catalogVersion: 1,
      picks: { weather: 'corali_squall_caller', voice: 'tide_tongue_shore', reef: 'corali_coral_hide' }
    };

    const shoreClear = makeCharacterInput('Corali Clear', 'myrathil', 'shoreling_myrathil', stormSelectedAncestry);
    expect(getDerivedStatBreakdown('Initiative', shoreClear)).toMatchObject({ baseValue: 2, racial: 1, finalValue: 3 });
    expect(resolveCharacterCombatInitiative({ character: shoreClear }).initiativeMod).toBe(3);

    // Activate storm weather in levelEditorStore
    useLevelEditorStore.getState().setWeatherEffect('storm', 100, true);
    expect(getDerivedStatBreakdown('Initiative', shoreClear)).toMatchObject({ baseValue: 2, racial: 3, racialLabel: 'Storm-Blooded (during storm conditions)', finalValue: 5 });

    const shoreUnselectedInput = makeCharacterInput('Corali Unselected', 'myrathil', 'shoreling_myrathil', stormUnselectedAncestry);
    expect(getDerivedStatBreakdown('Initiative', shoreUnselectedInput)).toMatchObject({ baseValue: 2, racial: 1, finalValue: 3 });

    jest.spyOn(Math, 'random').mockReturnValue(0.45); // d20 = 10
    useCombatStore.getState().startCombat([
      { id: 'tok-storm', isPlayerToken: true, character: shoreClear, state: { conditions: [] } },
      { id: 'tok-squall', isPlayerToken: false, character: shoreUnselectedInput, state: { conditions: [] } }
    ], []);
    const stormCombatant = useCombatStore.getState().turnOrder.find(c => c.tokenId === 'tok-storm');
    const squallCombatant = useCombatStore.getState().turnOrder.find(c => c.tokenId === 'tok-squall');
    expect(stormCombatant.initiativeMod).toBe(5);
    expect(stormCombatant.initiative).toBe(15);
    expect(squallCombatant.initiativeMod).toBe(3);
    expect(squallCombatant.initiative).toBe(13);
    useLevelEditorStore.getState().clearWeatherEffects();
    useCombatStore.getState().forceResetCombat();

    // 2) brackish_heritage_brook: 50% blight resistance always on + +5ft river speed (35ft = 1 AP for 35ft move vs 30ft = 2 AP on land)
    const brookAncestry = {
      heritageId: 'riverling_myrathil',
      core: 'amphibious_brook',
      catalogVersion: 1,
      picks: { blood: 'brackish_heritage_brook', face: 'mask_estuary_brook', lore: 'fresh_water_memory' }
    };
    const brookLand = await useCharacterStore.getState().createCharacter(
      makeCharacterInput('Ondine Land', 'myrathil', 'riverling_myrathil', brookAncestry)
    );
    expect(brookLand.movementSpeed).toBe(30);
    expect(brookLand.resistances.blight).toEqual({ level: 50, multiplier: 0.5 });

    // Real blight damage reduction: 12 -> 6
    const brookMitigated = resolveTargetDamageMitigation('tok-brook', 'player', 12, 'blight', { character: brookLand });
    expect(brookMitigated.finalAmount).toBe(6);

    const tokLand = { id: 'tok-brook-land', isPlayerToken: false, character: brookLand, state: { conditions: [] } };
    const brookRiver = { ...brookLand, traitConditions: { river_or_stream: true } };
    const tokRiver = { id: 'tok-brook-river', isPlayerToken: false, character: brookRiver, state: { conditions: [] } };
    expect(resolveCharacterTokenSpeed(tokLand)).toBe(30);
    expect(resolveCharacterTokenSpeed(tokRiver)).toBe(35);

    useCharacterTokenStore.setState({ characterTokens: [tokLand, tokRiver] });
    useCombatStore.getState().startCombat([tokLand, tokRiver], []);
    expect(useCombatStore.getState().validateMovement('tok-brook-land', { x: 0, y: 0 }, { x: 350, y: 0 }, [], 5)).toMatchObject({
      creatureSpeed: 30,
      additionalAPNeeded: 2
    });
    expect(useCombatStore.getState().validateMovement('tok-brook-river', { x: 0, y: 0 }, { x: 350, y: 0 }, [], 5)).toMatchObject({
      creatureSpeed: 35,
      additionalAPNeeded: 1
    });
    useCombatStore.getState().forceResetCombat();

    // 3) sump_acclimation_drall: blight immunity (0 damage) vs unselected + clean_surface_air -5ft speed only when met
    const drallSelectedAncestry = {
      heritageId: 'drall_fexric',
      core: 'still_air_sense_fexric',
      catalogVersion: 1,
      picks: { blood: 'sump_acclimation_drall', salvage: 'sump_salvage_drall', rig: 'jury_rig_drall' }
    };
    const drallUnselectedAncestry = {
      heritageId: 'drall_fexric',
      core: 'still_air_sense_fexric',
      catalogVersion: 1,
      picks: { blood: 'drall_sump_taste', salvage: 'sump_salvage_drall', rig: 'jury_rig_drall' }
    };
    const drallSump = await useCharacterStore.getState().createCharacter(
      makeCharacterInput('Drall Sump', 'fexrick', 'drall_fexric', drallSelectedAncestry)
    );
    expect(drallSump.movementSpeed).toBe(25);
    expect(drallSump.immunities).toContain('blight');
    expect(drallSump.resistances.blight).toEqual({ level: 0, multiplier: 0 });

    const blightImmuneHit = resolveTargetDamageMitigation('player', 'player', 14, 'blight', { character: drallSump });
    expect(blightImmuneHit).toMatchObject({ immune: true, multiplier: 0, finalAmount: 0 });

    const drallUnselected = makeCharacterInput('Drall Unselected', 'fexrick', 'drall_fexric', drallUnselectedAncestry);
    expect(resolveTargetDamageMitigation('tok-drall-un', 'token', 14, 'blight', { character: drallUnselected }).finalAmount).toBe(14);

    // Clean surface air condition met (-5ft -> 20ft) vs unmet (25ft)
    expect(getDerivedStatBreakdown('movement', { ...drallSump, traitConditions: {} }).finalValue).toBe('25 ft');
    expect(getDerivedStatBreakdown('movement', { ...drallSump, traitConditions: { clean_surface_air: true } })).toMatchObject({
      baseValue: 25,
      racial: -5,
      racialLabel: 'Sump-Acclimation (clean surface air)',
      finalValue: '20 ft'
    });
  });

  test('Priority 2 & 3 (Flat initiative & bare resistance + durability): first_alert_mistwoven, chronometric_intuition_kessen, starlight_resonance_vashir, morgh_stone_scales (no double-count), and legacy Morgh', async () => {
    // Flat initiative selected vs unselected into combatStore.startCombat
    // tethered_mimir: AGI 14+2=16 (+3), baseStats.initiative=4, First-Alert=+3 -> total 10 (unselected -> 7)
    const tetheredAlert = makeCharacterInput('Broken Alert', 'mimir', 'tethered_mimir', {
      heritageId: 'tethered_mimir',
      core: 'mote_mimir',
      picks: { senses: 'first_alert_mistwoven', reach: 'tethered_tether_leap', strike: 'glass_shard_volley_mistwoven' }
    });
    const tetheredUnselected = makeCharacterInput('Broken Storm', 'mimir', 'tethered_mimir', {
      heritageId: 'tethered_mimir',
      core: 'mote_mimir',
      picks: { senses: 'storm_glass_senses_mistwoven', reach: 'tethered_tether_leap', strike: 'glass_shard_volley_mistwoven' }
    });
    // kessen_neth: AGI 14+3=17 (+3), baseStats.initiative=3, Chronometric Intuition=+2 -> total 8
    const kessenIntuition = makeCharacterInput('Kessen Chrono', 'neth', 'kessen_neth', {
      heritageId: 'kessen_neth',
      core: 'pact_stillness_neth',
      picks: { ledger: 'chronometric_intuition_kessen', sight: 'returned_count_neth', thread: 'thread_snap_kessen' }
    });

    expect(getDerivedStatBreakdown('Initiative', tetheredAlert)).toMatchObject({ baseValue: 3, racial: 7, finalValue: 10 });
    expect(getDerivedStatBreakdown('Initiative', tetheredUnselected)).toMatchObject({ baseValue: 3, racial: 4, finalValue: 7 });
    expect(getDerivedStatBreakdown('Initiative', kessenIntuition)).toMatchObject({ baseValue: 3, racial: 5, finalValue: 8 });

    jest.spyOn(Math, 'random').mockReturnValue(0.45); // d20 = 10
    useCombatStore.getState().startCombat([
      { id: 'tok-alert', isPlayerToken: true, character: tetheredAlert, state: { conditions: [] } },
      { id: 'tok-storm', isPlayerToken: false, character: tetheredUnselected, state: { conditions: [] } },
      { id: 'tok-kessen', isPlayerToken: false, character: kessenIntuition, state: { conditions: [] } }
    ], []);
    const byId = Object.fromEntries(useCombatStore.getState().turnOrder.map(c => [c.tokenId, c]));
    expect(byId['tok-alert'].initiativeMod).toBe(10);
    expect(byId['tok-alert'].initiative).toBe(20);
    expect(byId['tok-storm'].initiativeMod).toBe(7);
    expect(byId['tok-storm'].initiative).toBe(17);
    expect(byId['tok-kessen'].initiativeMod).toBe(8);
    expect(byId['tok-kessen'].initiative).toBe(18);
    useCombatStore.getState().forceResetCombat();

    // Bare key: starlight_resonance_vashir -> 50% sacred resistance halves real DOT tick & mitigation
    const lumianSelected = await useCharacterStore.getState().createCharacter(
      makeCharacterInput('Lumian Star', 'astril', 'vashir_astril', {
        heritageId: 'vashir_astril',
        core: 'selunis_quest_astril',
        picks: { blood: 'starlight_resonance_vashir', light: 'star_burst_vashir', night: 'lumian_vigil_vashir' }
      })
    );
    const lumianUnselected = await useCharacterStore.getState().createCharacter(
      makeCharacterInput('Lumian Constellation', 'astril', 'vashir_astril', {
        heritageId: 'vashir_astril',
        core: 'selunis_quest_astril',
        picks: { blood: 'constellation_reading_vashir', light: 'star_burst_vashir', night: 'lumian_vigil_vashir' }
      })
    );
    expect(lumianSelected.resistances.sacred).toEqual({ level: 50, multiplier: 0.5 });
    expect(lumianUnselected.resistances.sacred).toEqual({ level: 100, multiplier: 1.0 });

    await useCharacterStore.getState().loadCharacter(lumianSelected.id);
    const sacredDotSelected = processEffectTick({
      name: 'Solar Brand',
      hasOverTimeEffect: true,
      overTimeType: 'damage',
      overTimeElement: 'sacred',
      overTimeFormula: '10'
    }, 'player', 'player');
    expect(sacredDotSelected).toMatchObject({ amount: 5, resistanceMultiplier: 0.5 });

    await useCharacterStore.getState().loadCharacter(lumianUnselected.id);
    const sacredDotUnselected = processEffectTick({
      name: 'Solar Brand',
      hasOverTimeEffect: true,
      overTimeType: 'damage',
      overTimeElement: 'sacred',
      overTimeFormula: '10'
    }, 'player', 'player');
    expect(sacredDotUnselected).toMatchObject({ amount: 10, resistanceMultiplier: 1.0 });

    // Bare key + inline durability: morgh_stone_scales -> createCharacter + loadCharacter never double-counts durability!
    const morghSelected = await useCharacterStore.getState().createCharacter(
      makeCharacterInput('Morgh Scales', 'groven', 'morgh_groven', {
        heritageId: 'morgh_groven',
        core: 'morgh_slow_knit_stone',
        picks: { bulwark: 'morgh_stone_scales', weight: 'ancestors_burden_morgh', force: 'chain_drive_morgh' }
      })
    );
    await useCharacterStore.getState().loadCharacter(morghSelected.id);
    const loadedMorgh = useCharacterStore.getState();
    expect(loadedMorgh.durability).toBe(1);
    expect(loadedMorgh.derivedStats.durability).toBe(1);
    expect(loadedMorgh.derivedStats.moveSpeed).toBe(25);
    // Morgh AGI 14-2=12 (+1), baseStats.initiative=-1 -> 0 (vat_hangover_groven -99 NOT subtracted!)
    expect(loadedMorgh.derivedStats.initiative).toBe(0);
    expect(loadedMorgh.resistances.smashing).toEqual({ level: 75, multiplier: 0.75 });
    expect(loadedMorgh.resistances.ember).toEqual({ level: 200, multiplier: 2.0 });

    // Real smashing hit (10 - 1 = 9; floor(9 * 0.75) = 6) and real ember hit (10 * 2.0 = 20)
    const smashingTick = processEffectTick({
      name: 'Stone Slam',
      hasOverTimeEffect: true,
      overTimeType: 'damage',
      overTimeElement: 'smashing',
      overTimeFormula: '10'
    }, 'player', 'player');
    const emberTick = processEffectTick({
      name: 'Cinder Burn',
      hasOverTimeEffect: true,
      overTimeType: 'damage',
      overTimeElement: 'ember',
      overTimeFormula: '10'
    }, 'player', 'player');
    expect(smashingTick).toMatchObject({ amount: 6, resistanceMultiplier: 0.75 });
    expect(emberTick).toMatchObject({ amount: 20, resistanceMultiplier: 2.0 });

    // Unselected Morgh: no Stone-Scales, no Ancestor's Burden
    const morghUnselected = await useCharacterStore.getState().createCharacter(
      makeCharacterInput('Morgh Wall', 'groven', 'morgh_groven', {
        heritageId: 'morgh_groven',
        core: 'morgh_slow_knit_stone',
        picks: { bulwark: 'bridge_wardens_wall', weight: 'morgh_load_bearer', force: 'chain_drive_morgh' }
      })
    );
    await useCharacterStore.getState().loadCharacter(morghUnselected.id);
    expect(useCharacterStore.getState().durability).toBe(0);
    expect(useCharacterStore.getState().derivedStats.moveSpeed).toBe(30);
    expect(resolveTargetDamageMitigation('player', 'player', 10, 'smashing').finalAmount).toBe(10);
    expect(resolveTargetDamageMitigation('player', 'player', 10, 'ember').finalAmount).toBe(10);

    // Legacy Morgh (ancestry: null) after create + load keeps durability 1 without double-counting, 25ft, resistances
    const legacyMorgh = await useCharacterStore.getState().createCharacter(
      makeCharacterInput('Legacy Morgh', 'groven', 'morgh_groven', null)
    );
    await useCharacterStore.getState().loadCharacter(legacyMorgh.id);
    expect(useCharacterStore.getState().durability).toBe(1);
    expect(useCharacterStore.getState().derivedStats.moveSpeed).toBe(25);
    expect(useCharacterStore.getState().derivedStats.initiative).toBe(0);
    expect(resolveTargetDamageMitigation('player', 'player', 10, 'smashing').finalAmount).toBe(6);
  });

  test('Priority 4 & tooltip sign fix: Heartwood, Brasskin vulnerabilities, Rope Runner climb, Korr swim=0, Deep-Glow darkvision cap=30, and GeneralStatTooltip minus formatting', async () => {
    // Heartwood Durability (-5ft, +1 durability) & GeneralStatTooltip never renders '+-5'
    const oakenInput = makeCharacterInput('Oaken Heart', 'florae', 'florae_unified', {
      heritageId: 'florae_unified',
      core: 'branch_arm_brawn_florae',
      picks: { body: 'heartwood_durability_oken', reach: 'canopy_reach_oken', root: 'deep_root_anchor_oken' }
    });
    const oakenBreakdown = getDerivedStatBreakdown('movement', oakenInput);
    expect(oakenBreakdown).toMatchObject({ baseValue: 30, racial: -5, finalValue: '25 ft' });
    render(<GeneralStatTooltip stat="Movement Speed" value={25} breakdown={oakenBreakdown} />);
    expect(screen.queryByText(/\+-5/)).not.toBeInTheDocument();
    expect(screen.getByText(/30 \(base\) -5/)).toBeInTheDocument();

    // Brasskin Fex: storm 200% + wyrd 125% preserved without storm overwrite
    const brasskin = await useCharacterStore.getState().createCharacter(
      makeCharacterInput('Brasskin', 'fexrick', 'kethrin_fexric', {
        heritageId: 'kethrin_fexric',
        core: 'still_air_sense_fexric',
        picks: { craft: 'guild_precision_kethrin', burst: 'neural_overclock_kethrin', secret: 'hoarded_secret_kethrin' }
      })
    );
    expect(brasskin.resistances.storm).toEqual({ level: 200, multiplier: 2.0 });
    expect(brasskin.resistances.wyrd).toEqual({ level: 125, multiplier: 1.25 });
    expect(resolveTargetDamageMitigation('tok-brass', 'token', 10, 'storm', { character: brasskin }).finalAmount).toBe(20);
    expect(resolveTargetDamageMitigation('tok-brass', 'token', 10, 'wyrd', { character: brasskin }).finalAmount).toBe(13);

    // Rope Runner climb speed selected vs unselected
    const ropeRunner = buildCharacterResourceSnapshot(makeCharacterInput('Rope Runner', 'mimir', 'tethered_mimir', {
      heritageId: 'tethered_mimir',
      core: 'mote_mimir',
      picks: { senses: 'first_alert_mistwoven', reach: 'rope_runner_mistwoven', strike: 'glass_shard_volley_mistwoven' }
    }));
    const noRope = buildCharacterResourceSnapshot(makeCharacterInput('No Rope', 'mimir', 'tethered_mimir', {
      heritageId: 'tethered_mimir',
      core: 'mote_mimir',
      picks: { senses: 'first_alert_mistwoven', reach: 'tethered_tether_leap', strike: 'glass_shard_volley_mistwoven' }
    }));
    expect(ropeRunner.derivedStats.climbSpeed).toBe(50);
    expect(noRope.derivedStats.climbSpeed).toBe(30);

    // Korr Solari: swimSpeed === 0 (deep_sink), speed === 15ft
    const korr = buildCharacterResourceSnapshot(makeCharacterInput('Korr', 'solari', 'korr_solari', null));
    expect(korr.derivedStats.swimSpeed).toBe(0);
    expect(korr.derivedStats.moveSpeed).toBe(15);

    // Bedel Mycellan: darkvision capped at 30 (never 30 + 30 = 60!)
    const bedel = buildCharacterResourceSnapshot(makeCharacterInput('Bedel', 'vreken', 'clean_vreken', {
      heritageId: 'clean_vreken',
      core: 'lantern_eyes_vreken',
      picks: { blood: 'deep_glow_blood_clean', song: 'crypt_chant_clean', sense: 'spore_sense_vreken' }
    }));
    expect(bedel.derivedStats.darkvision).toBe(30);

    // Amphibious swim speed & waterBreathing
    const deepling = buildCharacterResourceSnapshot(makeCharacterInput('Nereid', 'myrathil', 'deepling_myrathil', null));
    expect(deepling.derivedStats.waterBreathing).toBe(true);
    expect(deepling.derivedStats.swimSpeed).toBeGreaterThanOrEqual(25);

    // The Short Straw luck die/step does not pollute numeric combat stats
    const thalren = buildCharacterResourceSnapshot(makeCharacterInput('Tallyn', 'human', 'thalren_human', null));
    expect(thalren.derivedStats.initiative).toBe(2);
    expect(thalren.derivedStats.moveSpeed).toBe(30);
  });
});
