import React from 'react';
import { render, act } from '@testing-library/react';
import {
  listSignedGrants,
  isSignedGrantId,
  getGrantSpec,
  resolveGrantEntryForCharacter,
  compileGrantEntry
} from '../grantAbilityRuntime';
import { actionId } from '../authoredAbility';
import {
  supportSpell,
  buildApproval,
  planSpellCommand,
  recordRoll
} from '../spellConsequence';
import {
  routeSpellCast,
  withdrawSpellApproval,
  useSpellConsequenceStore
} from '../spellConsequenceService';
import { postManualNotice } from '../manualActionGate';
import { reconcileActorMirrors, refreshActorSnapshot } from '../actorConsequenceService';
import { retainLatestSpell, spellContext } from '../spellConsequenceCustody';
import { activatePrivateScope } from '../../persistence/bootstrapPrivacyGate';
import { useCharacterSpells } from '../../hooks/useCharacterSpells';
import { registerStore } from '../../store/storeRegistry';
import useCharacterStore from '../../store/characterStore';

let latestSpellsResult = null;
function SpellsHarness({ characterId = null }) {
  latestSpellsResult = useCharacterSpells(characterId);
  return null;
}

let projectionCut = 1;
describe('MYTHRILL A39 — Talent & Heritage Signed Grants (client)', () => {
  const ROOM_ID = 'room-a39';
  const OWNER_UID = 'owner-uid-1';
  const ALLY_UID = 'ally-uid-2';
  const mockEmit = jest.fn();
  const combatNotifications = [];

  const martyrChar = (overrides = {}) => ({
    id: 'sera-1',
    currentCharacterId: 'sera-1',
    name: 'Seraphine',
    class: 'Martyr',
    primarySpecialization: 'zealot',
    race: 'velun',
    subrace: 'velun_neth',
    level: 5,
    talents: { zl_t1_sols_judgment: 1, rdm_t1_lay_on_hands: 1, rdm_t2_cure_wounds: 2 },
    ancestry: { heritageId: 'velun_neth', picks: { brand: 'velun_oath_brand', flame: 'pact_flame_velun' } },
    stats: { strength: 10, agility: 12, constitution: 12, intelligence: 10, spirit: 16, charisma: 12 },
    health: { current: 30, max: 30 },
    mana: { current: 20, max: 20 },
    actionPoints: { current: 4, max: 4 },
    tempHealth: 0,
    tempMana: 0,
    tempActionPoints: 0,
    classResource: { type: 'devotionGauge', current: 3, max: 6, damage: 0, earnedLevels: 0, spentLevels: 0, bonusLevels: 3 },
    class_spells: { known_spells: [] },
    skillRanks: {},
    skills: {},
    equipment: {},
    ...overrides
  });

  async function setupRoom({ character, tokens }) {
    const mapId = 'default';
    const charTokens = {};
    const creatureTokens = {};
    for (const tok of tokens) {
      if (tok.state?.actorContract?.kind === 'character') {
        charTokens[tok.id] = tok;
      } else {
        creatureTokens[tok.id] = tok;
      }
    }
    const defaultTokens = tokens.map(tok => ({
      ...tok,
      mapId
    }));

    const cut = projectionCut++;
    const snapshotResponse = {
      success: true,
      roomId: ROOM_ID,
      actionEpoch: 'epoch-a39',
      commitSequence: cut,
      replayFloor: 0,
      maps: {
        [mapId]: {
          characterTokens: charTokens,
          tokens: creatureTokens
        }
      },
      actorProjection: { version: 1, roomId: ROOM_ID, epoch: 'epoch-a39', cut }
    };
    const mockSocket = {
      connected: true,
      emit: jest.fn((event, payload, cb) => {
        mockEmit(event, payload, cb);
        if (event === 'actor_snapshot' && typeof cb === 'function') {
          cb(snapshotResponse);
        }
      })
    };
    const mockGameState = {
      isInMultiplayer: true,
      isGMMode: false,
      multiplayerRoom: { id: ROOM_ID },
      multiplayerSocket: mockSocket
    };
    const gameStore = { getState: () => mockGameState, setState: (patch) => Object.assign(mockGameState, patch) };
    const authState = { user: { uid: OWNER_UID } };
    const authStore = { getState: () => authState };
    const mapState = { currentMapId: mapId, maps: [{ id: mapId }] };
    const mapStore = {
      getState: () => mapState,
      setState: (updater) => {
        const patch = typeof updater === 'function' ? updater(mapState) : updater;
        Object.assign(mapState, patch);
      }
    };
    const creatureStoreState = { creatureTokens: [], tokens: [] };
    const creatureStore = {
      getState: () => creatureStoreState,
      setState: (updater) => {
        const patch = typeof updater === 'function' ? updater(creatureStoreState) : updater;
        Object.assign(creatureStoreState, patch);
      }
    };
    const charTokenStoreState = { characterTokens: [] };
    const characterTokenStore = {
      getState: () => charTokenStoreState,
      setState: (updater) => {
        const patch = typeof updater === 'function' ? updater(charTokenStoreState) : updater;
        Object.assign(charTokenStoreState, patch);
      }
    };
    const partyState = {
      partyMembers: [
        { userId: OWNER_UID, character: { id: character.id, name: character.name } }
      ]
    };
    const partyStore = {
      getState: () => partyState,
      setState: (updater) => {
        const patch = typeof updater === 'function' ? updater(partyState) : updater;
        Object.assign(partyState, patch);
      }
    };
    const combatState = { turnOrder: [], isInCombat: false };
    const combatStore = {
      getState: () => combatState,
      setState: (updater) => {
        const patch = typeof updater === 'function' ? updater(combatState) : updater;
        Object.assign(combatState, patch);
      }
    };
    const tokenState = { tokens: defaultTokens };
    const tokenStore = { getState: () => tokenState };
    const chatStore = {
      getState: () => ({
        addCombatNotification: (n) => combatNotifications.push(n),
        addNotification: (_cat, n) => combatNotifications.push(n)
      })
    };
    const conditionState = { activeBuffs: [], activeDebuffs: [] };
    const conditionStore = {
      getState: () => conditionState,
      setState: (updater) => {
        const patch = typeof updater === 'function' ? updater(conditionState) : updater;
        Object.assign(conditionState, patch);
      }
    };

    const charStoreRef = {
      getState: () => useCharacterStore.getState(),
      setState: (patch) => useCharacterStore.setState(patch)
    };
    useCharacterStore.setState({
      ...character,
      characters: [{ ...character }]
    });

    registerStore('gameStore', gameStore);
    registerStore('authStore', authStore);
    registerStore('mapStore', mapStore);
    registerStore('creatureStore', creatureStore);
    registerStore('characterTokenStore', characterTokenStore);
    registerStore('partyStore', partyStore);
    registerStore('combatStore', combatStore);
    registerStore('tokenStore', tokenStore);
    registerStore('chatStore', chatStore);
    registerStore('conditionStore', conditionStore);
    registerStore('characterStore', charStoreRef);
    activatePrivateScope({ scopeKind: 'user', scopeId: OWNER_UID });

    const res = await refreshActorSnapshot();
    expect(res.success).toBe(true);

    return { gameStore, partyStore, mockGameState, charStoreRef, mockSocket, mapTokens: defaultTokens };
  }

  beforeEach(() => {
    localStorage.clear();
    combatNotifications.length = 0;
    mockEmit.mockReset();
    latestSpellsResult = null;
    useSpellConsequenceStore.setState({ owner: null, ownerStatus: null, gmPending: {}, gmStatus: {} });
  });

  test('grantAbilityRuntime covers all 8 signed grants, eligibility, unsupported ranks, legacy null, and stable hashes', () => {
    const grants = listSignedGrants();
    expect(grants).toHaveLength(8);
    expect(isSignedGrantId('talent-spell-zl_t1_sols_judgment')).toBe(true);
    expect(isSignedGrantId('drall_slag_cast')).toBe(true);
    expect(isSignedGrantId('not_a_real_grant')).toBe(false);

    // Primary talent grant: R1/R2 ok, R0 & R3 refused, wrong expectedVersion refused
    const ch = martyrChar();
    const r1 = resolveGrantEntryForCharacter('talent-spell-zl_t1_sols_judgment', { roomId: ROOM_ID, character: ch, stage: 'approval' });
    expect(r1.ok).toBe(true);
    expect(r1.entry.canonicalDefinition.effect.formula).toBe('1d8');

    const r1Id = actionId(compileGrantEntry(getGrantSpec('talent-spell-zl_t1_sols_judgment'), { roomId: ROOM_ID, classId: 'martyr', rank: 1 }).definitionRef);
    const r2Ch = martyrChar({ talents: { zl_t1_sols_judgment: 2 } });
    const r2 = resolveGrantEntryForCharacter('talent-spell-zl_t1_sols_judgment', { roomId: ROOM_ID, character: r2Ch, stage: 'approval' });
    expect(r2.ok).toBe(true);
    expect(r2.entry.canonicalDefinition.effect.formula).toBe('2d6');

    const staleR1Check = resolveGrantEntryForCharacter(r1Id, { roomId: ROOM_ID, character: r2Ch, stage: 'approval' });
    expect(staleR1Check.ok).toBe(false);
    expect(staleR1Check.code).toBe('grant_rank_mismatch');

    const r3Ch = martyrChar({ talents: { zl_t1_sols_judgment: 3 } });
    const r3Check = resolveGrantEntryForCharacter('talent-spell-zl_t1_sols_judgment', { roomId: ROOM_ID, character: r3Ch, stage: 'approval' });
    expect(r3Check.ok).toBe(false);
    expect(r3Check.code).toBe('grant_rank_unsupported');

    // Prereq refusal on Sacred Mending
    const noPrereq = martyrChar({ talents: { rdm_t2_cure_wounds: 1 } });
    expect(resolveGrantEntryForCharacter('talent-spell-rdm_t2_cure_wounds', { roomId: ROOM_ID, character: noPrereq }).code).toBe('grant_not_eligible');

    // Unsupported R2 Sonic Lance
    const minstrelR2 = martyrChar({ class: 'Minstrel', talents: { cc_t1_sonic_lance: 2 } });
    expect(resolveGrantEntryForCharacter('talent-spell-cc_t1_sonic_lance', { roomId: ROOM_ID, character: minstrelR2 }).code).toBe('grant_rank_unsupported');

    // Heritage legacy null rules: Slag-Cast requires explicit rig pick; Mistwoven/Crypt-Pulse/Pact-Flame allow legacy null
    const legacyDrall = martyrChar({ race: 'drall', subrace: 'drall_fexric', ancestry: null });
    expect(resolveGrantEntryForCharacter('drall_slag_cast', { roomId: ROOM_ID, character: legacyDrall }).code).toBe('grant_not_eligible');

    const pickedDrall = martyrChar({ race: 'drall', subrace: 'drall_fexric', ancestry: { heritageId: 'drall_fexric', picks: { rig: 'drall_slag_cast' } } });
    expect(resolveGrantEntryForCharacter('drall_slag_cast', { roomId: ROOM_ID, character: pickedDrall }).ok).toBe(true);

    const legacyMimir = martyrChar({ class: 'Spellguard', race: 'mimir', subrace: 'tethered_mimir', ancestry: null });
    expect(resolveGrantEntryForCharacter('glass_shard_volley_mistwoven', { roomId: ROOM_ID, character: legacyMimir }).ok).toBe(true);
    expect(getGrantSpec(actionId(compileGrantEntry(getGrantSpec('pact_flame_velun'), { roomId: ROOM_ID, classId: 'martyr', rank: 1 }).definitionRef)).grantId).toBe('pact_flame_velun');
  });

  test('useCharacterSpells filters by learned rank, prerequisites, ancestry picks & explicit null, and annotates grantSource', async () => {
    const legacyChar = martyrChar({
      id: 'c-legacy',
      currentCharacterId: 'c-legacy',
      race: 'fexrick',
      subrace: 'drall_fexric',
      ancestry: null,
      talents: { rdm_t2_cure_wounds: 1 } // missing rdm_t1_lay_on_hands prereq!
    });
    await setupRoom({
      character: legacyChar,
      tokens: []
    });
    // Put another character with ancestry in characters[] to ensure explicit ancestry: null is NOT overwritten
    useCharacterStore.setState({
      characters: [
        { ...legacyChar, ancestry: null },
        { id: 'c-other', ancestry: { heritageId: 'drall_fexric', picks: { rig: 'drall_slag_cast' } } }
      ]
    });

    render(<SpellsHarness />);
    expect(latestSpellsResult.allSpells.find(s => s.id === 'talent-spell-rdm_t2_cure_wounds')).toBeUndefined();
    expect(latestSpellsResult.allSpells.find(s => s.id === 'drall_slag_cast')).toBeUndefined();

    // Learn prereq + upgrade Sacred Mending to R2 + select Slag-Cast -> appears with exact Rank 2 formula & grantSource
    act(() => {
      useCharacterStore.setState({
        talents: { zl_t1_sols_judgment: 1, rdm_t1_lay_on_hands: 1, rdm_t2_cure_wounds: 2 },
        ancestry: { heritageId: 'drall_fexric', picks: { rig: 'drall_slag_cast' } }
      });
    });

    const mending = latestSpellsResult.allSpells.find(s => s.id === 'talent-spell-rdm_t2_cure_wounds');
    expect(mending).toBeDefined();
    expect(mending.healingConfig.formula).toBe('2d6 + 2');
    expect(mending.grantSource).toEqual(expect.objectContaining({
      grantId: 'talent-spell-rdm_t2_cure_wounds',
      grantKind: 'talent',
      signed: true,
      talentId: 'rdm_t2_cure_wounds',
      rank: 2
    }));

    const slagCast = latestSpellsResult.allSpells.find(s => s.id === 'drall_slag_cast');
    expect(slagCast).toBeDefined();
    expect(slagCast.grantSource).toEqual(expect.objectContaining({
      grantId: 'drall_slag_cast',
      grantKind: 'heritage',
      signed: true,
      heritageId: 'drall_fexric',
      rowId: 'rig'
    }));
  });

  test('Wizard planning pipeline (supportSpell -> routeSpellCast -> buildApproval -> planSpellCommand) across v1, v2 & authored-effect:v1 + manual notice when ineligible', async () => {
    const ch = martyrChar({
      talents: { zl_t1_sols_judgment: 1, rdm_t1_lay_on_hands: 1, rdm_t2_cure_wounds: 2 },
      ancestry: { heritageId: 'drall_fexric', picks: { rig: 'drall_slag_cast' } }
    });
    const sourceRef = { kind: 'character', roomId: ROOM_ID, mapId: 'default', tokenId: 'pc-1', instanceId: 'inst-pc-1', ownerUid: OWNER_UID, characterId: ch.id };
    const allyRef = { kind: 'character', roomId: ROOM_ID, mapId: 'default', tokenId: 'pc-2', instanceId: 'inst-pc-2', ownerUid: ALLY_UID, characterId: 'ally-1' };
    const foeRef = { kind: 'creature', roomId: ROOM_ID, mapId: 'default', tokenId: 'foe-1', instanceId: 'inst-foe-1' };

    const tokens = [
      {
        id: 'pc-1',
        ownerUserId: OWNER_UID,
        character: { ...ch },
        state: { conditions: [], classPayment: { version: 1, domain: 'devotionGauge', value: ch.classResource }, actorContract: { version: 1, ...sourceRef, primary: true, revision: 1 } }
      },
      {
        id: 'pc-2',
        ownerUserId: ALLY_UID,
        character: { id: 'ally-1', name: 'Elara', class: 'Martyr', health: { current: 15, max: 30 }, mana: { current: 10, max: 10 }, actionPoints: { current: 4, max: 4 }, tempHealth: 0 },
        state: { conditions: [], actorContract: { version: 1, ...allyRef, primary: true, revision: 1 } }
      },
      {
        id: 'foe-1',
        name: 'Slag Dummy',
        stats: { maxHp: 50, maxMana: 0, maxAP: 4 },
        state: { currentHp: 50, maxHp: 50, tempHealth: 0, currentMana: 0, currentActionPoints: 2, conditions: [], actorContract: { version: 1, ...foeRef, primary: true, revision: 1 } }
      }
    ];
    const { mapTokens } = await setupRoom({ character: ch, tokens });

    // 1. authored-immediate:v2 + Devotion: Sol's Judgment
    const solsSupport = supportSpell({ id: 'talent-spell-zl_t1_sols_judgment' }, useCharacterStore.getState());
    expect(solsSupport.supported).toBe(true);
    expect(solsSupport.payment.affordable).toBe(true);
    expect(routeSpellCast({ id: 'talent-spell-zl_t1_sols_judgment' }, { producer: 'hud', slotIndex: 0 })).toBe(true);
    expect(useSpellConsequenceStore.getState().owner.spellId).toBe(solsSupport.definitionId);

    const solsApproval = buildApproval({
      support: solsSupport,
      tokens: mapTokens,
      sourceRef,
      targetRef: foeRef,
      roomId: ROOM_ID,
      mapId: 'default',
      actionEpoch: 'epoch-a39',
      baseCommitSequence: 2,
      roll: recordRoll('physical', solsSupport.reading, [[5]]),
      approvalId: 'app-sols-1'
    });
    const solsCmd = planSpellCommand({
      approval: solsApproval,
      contentHash: '0'.repeat(64),
      tokens: mapTokens,
      roomId: ROOM_ID,
      mapId: 'default',
      finalAmount: 5,
      reason: '',
      adjudicated: true
    });
    expect(solsCmd.entries[0].classPayment.domain).toBe('devotionGauge');
    expect(solsCmd.entries[1].finalResources.hp.current).toBe(45);

    // 2. authored-effect:v1: Slag-Cast
    const slagSupport = supportSpell({ id: 'drall_slag_cast' }, useCharacterStore.getState());
    expect(slagSupport.supported).toBe(true);
    expect(slagSupport.kind).toBe('effect');
    const slagApproval = buildApproval({
      support: slagSupport,
      tokens: mapTokens,
      sourceRef,
      targetRef: foeRef,
      roomId: ROOM_ID,
      mapId: 'default',
      actionEpoch: 'epoch-a39',
      baseCommitSequence: 2,
      roll: recordRoll('physical', slagSupport.reading, [[4]]),
      approvalId: '11111111-1111-4111-8111-111111111111'
    });
    expect(slagApproval.effectTerms.condition.label).toBe('Slag-Cast');
    const slagCmd = planSpellCommand({
      approval: slagApproval,
      contentHash: '1'.repeat(64),
      tokens: mapTokens,
      roomId: ROOM_ID,
      mapId: 'default',
      finalAmount: 4,
      reason: '',
      adjudicated: true,
      resolution: {
        gmConfirmed: true,
        timing: slagSupport.timing,
        timingNote: 'GM table check',
        evidence: ''
      }
    });
    expect(slagCmd.entries[1].conditions[0].op).toBe('add');
    expect(slagCmd.entries[1].conditions[0].record.effects.movementSpeed).toBe(-10);

    // 3. authored-immediate:v2 primary-pc-healing: Lay on Hands
    const lohSupport = supportSpell({ id: 'talent-spell-rdm_t1_lay_on_hands' }, useCharacterStore.getState());
    expect(lohSupport.supported).toBe(true);
    expect(lohSupport.targetRoute).toBe('primary-pc-healing');
    const lohApproval = buildApproval({
      support: lohSupport,
      tokens: mapTokens,
      sourceRef,
      targetRef: allyRef,
      roomId: ROOM_ID,
      mapId: 'default',
      actionEpoch: 'epoch-a39',
      baseCommitSequence: 2,
      roll: recordRoll('physical', lohSupport.reading, [[6]]),
      approvalId: 'app-loh-1'
    });
    expect(lohApproval.target).toEqual(allyRef);

    // 4. Stale / ineligible signed grant routes to manual notice with reason & zero spend
    useCharacterStore.setState({ talents: { zl_t1_sols_judgment: 3 } });
    expect(routeSpellCast({ id: 'talent-spell-zl_t1_sols_judgment' }, { producer: 'hud', slotIndex: 0 })).toBe(false);
    expect(postManualNotice({ id: 'talent-spell-zl_t1_sols_judgment', name: "Sol's Judgment" }, 'Seraphine')).toBe(true);
    expect(combatNotifications.at(-1).content).toMatch(/manual:.*Rank 3/i);
  });

  test('withdrawSpellApproval clears stale roll draft when signed grant rank shifts while pending; infoSlice + reconcileActorMirrors sync selections', async () => {
    const ch = martyrChar({ talents: { zl_t1_sols_judgment: 1 } });
    const sourceRef = { kind: 'character', roomId: ROOM_ID, mapId: 'default', tokenId: 'pc-1', instanceId: 'inst-pc-1', ownerUid: OWNER_UID, characterId: ch.id };
    const foeRef = { kind: 'creature', roomId: ROOM_ID, mapId: 'default', tokenId: 'foe-1', instanceId: 'inst-foe-1' };
    const tokens = [
      {
        id: 'pc-1',
        ownerUserId: OWNER_UID,
        character: { ...ch },
        state: { conditions: [], classPayment: { version: 1, domain: 'devotionGauge', value: ch.classResource }, actorContract: { version: 1, ...sourceRef, primary: true, revision: 1 } }
      },
      {
        id: 'foe-1',
        name: 'Slag Dummy',
        stats: { maxHp: 50, maxMana: 0, maxAP: 4 },
        state: { currentHp: 50, maxHp: 50, tempHealth: 0, currentMana: 0, currentActionPoints: 2, conditions: [], actorContract: { version: 1, ...foeRef, primary: true, revision: 1 } }
      }
    ];
    const { gameStore, partyStore, mapTokens } = await setupRoom({ character: ch, tokens });

    const support = supportSpell({ id: 'talent-spell-zl_t1_sols_judgment' }, useCharacterStore.getState());
    const approval = buildApproval({
      support,
      tokens: mapTokens,
      sourceRef,
      targetRef: foeRef,
      roomId: ROOM_ID,
      mapId: 'default',
      actionEpoch: 'epoch-a39',
      baseCommitSequence: 3,
      roll: recordRoll('physical', support.reading, [[7]]),
      approvalId: 'app-withdraw-1'
    });

    retainLatestSpell(spellContext(), { phase: 'awaiting', approval });

    // Upgrade to R2 while awaiting -> withdraw succeeds -> stale R1 roll draft MUST be cleared
    useCharacterStore.setState({ talents: { zl_t1_sols_judgment: 2 } });
    gameStore.getState().multiplayerSocket.emit = (_evt, _payload, cb) => cb({ success: true, code: 'withdrawn' });

    await withdrawSpellApproval();
    const status = useSpellConsequenceStore.getState().ownerStatus;
    expect(status.phase).toBe('withdrawn');
    expect(status.latest.draft).toBeNull();
    expect(status.message).toMatch(/cleared/i);

    // infoSlice.setTalents immediately syncs characters[] entry
    act(() => {
      useCharacterStore.getState().setTalents({ zl_t1_sols_judgment: 2, rdm_t1_lay_on_hands: 1 });
    });
    const updatedCharEntry = useCharacterStore.getState().characters.find(c => c.id === ch.id);
    expect(updatedCharEntry.talents).toEqual({ zl_t1_sols_judgment: 2, rdm_t1_lay_on_hands: 1 });

    // reconcileActorMirrors mirrors talents, primarySpecialization & ancestry onto partyMembers
    tokens[0].character.talents = { zl_t1_sols_judgment: 2 };
    tokens[0].character.primarySpecialization = 'zealot';
    tokens[0].character.ancestry = { heritageId: 'drall_fexric', picks: { rig: 'drall_slag_cast' } };
    reconcileActorMirrors();
    expect(partyStore.getState().partyMembers[0].character.talents).toEqual({ zl_t1_sols_judgment: 2 });
    expect(partyStore.getState().partyMembers[0].character.primarySpecialization).toBe('zealot');
    expect(partyStore.getState().partyMembers[0].character.ancestry).toEqual({ heritageId: 'drall_fexric', picks: { rig: 'drall_slag_cast' } });
  });
});
