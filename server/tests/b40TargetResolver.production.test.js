const assert = require('assert/strict');
const { randomUUID: uuid } = require('crypto');
const { createProductionStackServer } = require('./helpers/productionStackServer');
const { FirebaseBatchWriter } = require('../services/syncService');
const actors = require('../services/actorConsequences');
const installed = require('../services/installedAuthoredAbilities');
const relationships = require('../services/actorRelationships');
const targetResolver = require('../shared/services/targetResolver');
const clientTargetResolver = require('../../vtt-react/src/services/targetResolver');
const pure = require('../shared/services/authoredAbility');

const once = (s, e) => new Promise(r => s.once(e, r));
const ack = (s, e, d) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(Error(e)), 5000);
  s.emit(e, d, r => { clearTimeout(t); resolve(r); });
});

describe('MYTHRILL B40 — Shared Target Resolver & Live Cast Route Wiring', function () {
  this.timeout(20000);

  describe('1. Pure targetResolver contract (target-resolver:v1)', () => {
    const gridMetrics = { gridType: 'square', gridSize: 50, feetPerTile: 5, offsetX: 0, offsetY: 0 };
    const pcRef = { kind: 'character', roomId: 'r1', mapId: 'default', tokenId: 'pc', ownerUid: 'u1', characterId: 'c1' };
    const sourceToken = { id: 'pc', position: { x: 25, y: 25 }, state: { actorContract: { version: 1, ...pcRef } } };

    const mkCreature = (id, x, y, hp, rel, extra = {}) => {
      const ref = { kind: 'creature', roomId: 'r1', mapId: 'default', tokenId: id, instanceId: `inst-${id}` };
      const token = {
        id,
        name: extra.name || `Creature ${id}`,
        position: { x, y },
        hiddenFromPlayers: Boolean(extra.hiddenFromPlayers),
        isHidden: Boolean(extra.isHidden),
        state: {
          currentHp: hp,
          maxHp: 50,
          tempHealth: extra.tempHealth || 0,
          hiddenFromPlayers: Boolean(extra.stateHidden),
          isHidden: Boolean(extra.stateIsHidden),
          actorContract: { version: 1, ...ref }
        }
      };
      return {
        key: targetResolver.refKey(ref),
        ref,
        kind: 'creature',
        token,
        position: token.position,
        currentHp: hp,
        hidden: targetResolver.isTokenHidden(token) || Boolean(extra.hidden),
        visible: extra.visible !== undefined ? extra.visible : true,
        relationship: rel
      };
    };

    it('matches client and server mirrors and freezes constants & results', () => {
      assert.equal(targetResolver.CONTRACT, 'target-resolver:v1');
      assert.equal(clientTargetResolver.CONTRACT, 'target-resolver:v1');
      assert.equal(Object.isFrozen(targetResolver.APPROVED_SHAPES), true);
      assert.equal(Object.isFrozen(targetResolver.OPEN_DECISIONS), true);
    });

    it('strips hidden tokens strictly BEFORE reading names/HP/relationship and excludes them from all output lists', () => {
      const hiddenSecret = mkCreature('secret-goblin', 75, 25, 1, 'enemy', {
        name: 'Secret Assassin',
        hiddenFromPlayers: true
      });
      const visibleFoe = mkCreature('foe1', 125, 25, 12, 'enemy', { name: 'Goblin Scout' });
      const ally = mkCreature('ally1', 75, 25, 3, 'ally', { name: 'Allied Guard' });
      const farFoe = mkCreature('far1', 525, 25, 2, 'enemy', { name: 'Distant Archer' });

      const res = targetResolver.resolveCandidates({
        mode: 'single',
        rangeMode: 'ranged',
        rangeFeet: 20,
        restriction: 'enemy',
        selectionMethod: 'lowest_health'
      }, {
        sourceRef: pcRef,
        sourceToken,
        gridMetrics,
        candidates: [hiddenSecret, visibleFoe, ally, farFoe]
      });

      assert.equal(res.ok, true);
      assert.equal(Object.isFrozen(res), true);
      assert.equal(res.legalCandidates.length, 1);
      assert.equal(res.legalCandidates[0].ref.tokenId, 'foe1');
      assert.equal(res.rankedCandidates[0].ref.tokenId, 'foe1');
      assert.equal(res.metricValue, 12);

      const serialized = JSON.stringify(res);
      assert.equal(serialized.includes('secret-goblin'), false);
      assert.equal(serialized.includes('Secret Assassin'), false);

      // Selecting hidden target directly fails with actor_not_found without leaking "hidden" or token name/id
      const val = targetResolver.validateSelectedTargets({
        mode: 'single',
        rangeMode: 'ranged',
        rangeFeet: 20,
        restriction: 'enemy',
        selectionMethod: 'manual'
      }, [hiddenSecret.ref], {
        stage: 'approval',
        sourceRef: pcRef,
        sourceToken,
        gridMetrics,
        candidates: [hiddenSecret, visibleFoe]
      });
      assert.equal(val.ok, false);
      assert.equal(val.code, 'actor_not_found');
      assert.equal(/hidden|secret/i.test(val.reason), false);
    });

    it('implements the signed 90° caster cone (centre membership, boundary-inclusive, authored range) and keeps other open decisions fail-closed', () => {
      const baseWorld = { sourceRef: pcRef, sourceToken, gridMetrics, candidates: [] };
      const aim = { x: 275, y: 25 }; // due East from the caster at (25, 25)
      const mkConeCreature = (id, x, y, extra = {}) => mkCreature(id, x, y, 10, 'enemy', extra);

      // 15-ft reach: near centre, exact 45° boundary (14.14 ft), outside the ray, beyond range, hidden inside.
      const near = mkConeCreature('near', 75, 25);
      const edge = mkConeCreature('edge', 125, 125);
      const outAngle = mkConeCreature('out-angle', 125, 175);
      const beyond = mkConeCreature('beyond', 225, 25);
      const hidden = mkConeCreature('hidden-edge', 125, 125, { hiddenFromPlayers: true, name: 'Secret Cone Lurker' });
      const cone = targetResolver.resolveCandidates({
        mode: 'area', aoeShape: 'cone', rangeFeet: 15, aimPos: aim, restriction: 'enemy', maxTargets: 8
      }, { sourceRef: pcRef, sourceToken, gridMetrics, candidates: [near, edge, outAngle, beyond, hidden] });
      assert.equal(cone.ok, true, JSON.stringify(cone));
      assert.deepEqual(cone.legalCandidates.map(c => c.ref.tokenId).sort(), ['edge', 'near']);
      assert.equal(cone.excluded.find(c => c.ref.tokenId === 'beyond').code, 'outside_area');
      assert.equal(cone.excluded.find(c => c.ref.tokenId === 'out-angle').code, 'outside_area');
      assert.equal(JSON.stringify(cone).includes('Secret Cone Lurker'), false);
      assert.equal(targetResolver.coneContainsPoint({ x: 25, y: 25 }, aim, 150, { x: 125, y: 125 }, 1e-8), true);
      assert.equal(targetResolver.coneContainsPoint({ x: 25, y: 25 }, aim, 150, { x: 225, y: 25 }, 1e-8), false);

      // A changed target set at commit requires fresh owner approval before any spend.
      const movedEdge = mkConeCreature('edge', 125, 175);
      const drift = targetResolver.validateSelectedTargets({
        mode: 'area', aoeShape: 'cone', rangeFeet: 15, aimPos: aim, restriction: 'enemy', maxTargets: 8
      }, [edge.ref], {
        stage: 'commit', sourceRef: pcRef, sourceToken, gridMetrics, candidates: [near, movedEdge, beyond]
      });
      assert.equal(drift.ok, false);
      assert.equal(drift.code, 'owner_reapproval_required');
      assert.equal(drift.underlyingCode, 'outside_area');

      assert.equal(targetResolver.resolveCandidates({ mode: 'single', requiresLineOfSight: true, restriction: 'enemy' }, baseWorld).code, 'line_of_sight_ruling_required');
      assert.equal(targetResolver.resolveCandidates({ mode: 'single', rangeMode: 'sight', restriction: 'enemy' }, baseWorld).code, 'manual_range_mode_required');
      assert.equal(targetResolver.resolveCandidates({ mode: 'single', restriction: [] }, baseWorld).code, 'empty_target_restrictions');

      const otherPc = { kind: 'character', roomId: 'r1', mapId: 'default', tokenId: 'pc2', ownerUid: 'u2', characterId: 'c2' };
      const multiConsent = targetResolver.evaluateTargetConsent({ mode: 'multi' }, pcRef, [otherPc]);
      assert.equal(multiConsent.ok, false);
      assert.equal(multiConsent.code, 'multi_target_character_consent_ruling_required');

      const areaConsent = targetResolver.evaluateTargetConsent({ mode: 'area' }, pcRef, [otherPc]);
      assert.equal(areaConsent.ok, false);
      assert.equal(areaConsent.code, 'unsupported_area_target_kind');
    });

    it('supports deterministic ranking (nearest, farthest, lowest_health, highest_health) with ties and commit drift -> owner_reapproval_required', () => {
      const f1 = mkCreature('f1', 75, 25, 20, 'enemy');  // 5 ft
      const f2 = mkCreature('f2', 125, 25, 8, 'enemy');  // 10 ft
      const f3 = mkCreature('f3', 125, 75, 15, 'enemy'); // ~11.18 ft
      const f4 = mkCreature('f4', 25, 75, 30, 'enemy');  // 5 ft (ties f1 on distance)

      const nearest = targetResolver.resolveCandidates({
        mode: 'single', rangeMode: 'ranged', rangeFeet: 20, restriction: 'enemy', selectionMethod: 'nearest'
      }, { sourceRef: pcRef, sourceToken, gridMetrics, candidates: [f1, f2, f3, f4] });
      assert.equal(nearest.tied, true);
      assert.equal(nearest.rankedCandidates.length, 2);

      const farthest = targetResolver.resolveCandidates({
        mode: 'single', rangeMode: 'ranged', rangeFeet: 20, restriction: 'enemy', selectionMethod: 'farthest'
      }, { sourceRef: pcRef, sourceToken, gridMetrics, candidates: [f1, f2, f3, f4] });
      assert.equal(farthest.tied, false);
      assert.equal(farthest.rankedCandidates[0].ref.tokenId, 'f3');

      const highestHp = targetResolver.resolveCandidates({
        mode: 'single', rangeMode: 'ranged', rangeFeet: 20, restriction: 'enemy', selectionMethod: 'highest_health'
      }, { sourceRef: pcRef, sourceToken, gridMetrics, candidates: [f1, f2, f3, f4] });
      assert.equal(highestHp.rankedCandidates[0].ref.tokenId, 'f4');

      // On commit stage, if approved target moved out of range -> owner_reapproval_required
      const f2Moved = mkCreature('f2', 525, 25, 8, 'enemy');
      const commitDrift = targetResolver.validateSelectedTargets({
        mode: 'single', rangeMode: 'ranged', rangeFeet: 20, restriction: 'enemy', selectionMethod: 'lowest_health'
      }, [f2.ref], { stage: 'commit', sourceRef: pcRef, sourceToken, gridMetrics, candidates: [f1, f2Moved] });
      assert.equal(commitDrift.ok, false);
      assert.equal(commitDrift.code, 'owner_reapproval_required');
      assert.equal(commitDrift.underlyingCode, 'target_out_of_range');
    });

    it('projects per-target defenses, saves, and HP pool settlement via resolvePerTargetDefenses', () => {
      const f1 = mkCreature('f1', 75, 25, 20, 'enemy', { tempHealth: 3 });
      f1.token.stats = { maxHp: 20, resistances: { ember: 25 } };
      const out = targetResolver.resolvePerTargetDefenses(
        {
          kind: 'damage',
          damageTypes: ['ember'],
          directSave: { scope: 'direct', ability: 'agility', dc: 14, outcome: 'halves' }
        },
        [{
          ref: f1.ref,
          token: f1.token,
          loaded: { resistances: { ember: 25 } },
          bundled: { resistances: { ember: 25 } },
          proposedAmount: 16,
          saveBranch: 'saved',
          beforeHp: { current: 20, temp: 3, max: 20 }
        }]
      );
      assert.equal(out.length, 1);
      // 16 with 25% ember resistance -> 12 -> saved halves (round down) -> 6 -> 3 temp absorbed, 3 base lost -> 17 current, 0 temp
      assert.equal(out[0].afterDefense, 12);
      assert.equal(out[0].appliedAmount, 6);
      assert.equal(out[0].hpSettlement.tempHpAbsorbed, 3);
      assert.equal(out[0].hpSettlement.baseHpLost, 3);
      assert.deepEqual(out[0].hpSettlement.final, { current: 17, temp: 0 });
    });
  });

  describe('2. Live server cast route integration (hidden creature exclusion on single-target PC casts)', () => {
    let server, room, gm, owner, writer, pc, visibleFoe, hiddenFoe, ownerUid;
    const live = () => server.rooms.get(room.id);

    beforeEach(async () => {
      writer = new FirebaseBatchWriter(60000, 50, { shouldPersist: () => true, persist: async () => ({ outcome: 'confirmed' }) });
      server = createProductionStackServer({ firebaseBatchWriter: writer });
      await server.start();
      for (const e of ['actor_bind', 'actor_authored_admit', 'actor_spell_approve', 'actor_relationship_set']) {
        server.setEventLimits(e, { maxPerMinute: 4000, maxPerSecond: 4000 });
      }
      const gmUid = server.nextUserId();
      ownerUid = server.nextUserId();
      server.registerAuthToken('gm', gmUid);
      server.registerAuthToken('owner', ownerUid);
      gm = server.connect({ token: 'gm' }); await once(gm, 'connect');
      room = await server.seedRoom(gm.id, { gmUserId: gmUid });
      owner = server.connect({ token: 'owner' }); await once(owner, 'connect');
      const oj = once(owner, 'room_joined');
      owner.emit('join_room', { roomId: room.id, playerName: 'owner', password: '' });
      await oj;

      server.setCharacterOwner('c1', ownerUid);
      server.players.get(owner.id).character = { id: 'c1', class: 'Arcanoneer' };
      const map = () => room.gameState.maps.default;
      map().gridSettings = { gridType: 'square', gridSize: 50, feetPerTile: 5, gridOffsetX: 0, gridOffsetY: 0 };

      map().characterTokens.pc = {
        id: 'pc',
        ownerUserId: ownerUid,
        position: { x: 25, y: 25 },
        character: {
          id: 'c1',
          class: 'Arcanoneer',
          health: { current: 20, max: 20 },
          tempHealth: 0,
          mana: { current: 10, max: 10 },
          tempMana: 0,
          actionPoints: { current: 4, max: 4 },
          tempActionPoints: 0
        },
        state: { conditions: [] }
      };
      map().tokens.vis = {
        id: 'vis',
        name: 'Visible Foe',
        position: { x: 75, y: 25 },
        stats: { maxHp: 20, maxMana: 0, maxAP: 4 },
        state: { currentHp: 20, tempHealth: 0, currentMana: 0, currentActionPoints: 4, conditions: [] }
      };
      map().tokens.hid = {
        id: 'hid',
        name: 'Hidden Lurker',
        position: { x: 75, y: 25 },
        hiddenFromPlayers: true,
        stats: { maxHp: 20, maxMana: 0, maxAP: 4 },
        state: { currentHp: 20, tempHealth: 0, currentMana: 0, currentActionPoints: 4, hiddenFromPlayers: true, conditions: [] }
      };

      pc = (await ack(gm, 'actor_bind', { roomId: room.id, ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'pc', ownerUid, characterId: 'c1' }, snapshotHash: actors.hash(map().characterTokens.pc) })).ref;
      visibleFoe = (await ack(gm, 'actor_bind', { roomId: room.id, ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: 'vis' }, snapshotHash: actors.hash(map().tokens.vis) })).ref;
      hiddenFoe = (await ack(gm, 'actor_bind', { roomId: room.id, ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: 'hid' }, snapshotHash: actors.hash(map().tokens.hid) })).ref;

      await ack(gm, 'actor_relationship_set', {
        version: 1,
        roomId: room.id,
        commandId: uuid(),
        actionEpoch: actors.epoch(live()),
        baseCommitSequence: actors.ledger(live()).commitSequence,
        pairs: [{ a: pc, b: visibleFoe }, { a: pc, b: hiddenFoe }],
        value: 'enemy',
        expectedRelationshipRevision: relationships.revision(live())
      });
    });

    afterEach(async () => {
      for (const s of [gm, owner]) s.disconnect();
      await server.stop();
    });

    it('rejects PC single-target approval aimed at a hidden creature with actor_not_found', async () => {
      const defId = uuid();
      const d = {
        name: 'Arcane Bolt',
        description: 'Plain bolt',
        spellType: 'ACTION',
        typeConfig: { castTimeType: 'IMMEDIATE', school: 'arcane' },
        effectTypes: ['damage'],
        damageConfig: { damageType: 'direct', elementType: 'arcane', damageTypes: ['arcane'], formula: '1d6', resolution: 'DICE' },
        targetingConfig: { targetingType: 'single', rangeType: 'ranged', rangeDistance: 30, targetRestrictions: ['enemy'], maxTargets: 1, selectionMethod: 'manual' },
        resourceCost: { actionPoints: 1, mana: 1 }
      };
      const record = { ...actors.clone(d), authoredDefinitionId: defId, authoredDraft: actors.clone(d) };
      const adm = await ack(gm, 'actor_authored_admit', {
        roomId: room.id,
        requestId: uuid(),
        expectedRegistryRevision: installed.registry(live()).revision,
        record,
        definitionVersion: 1,
        classId: 'arcanoneer'
      });
      assert.equal(adm.success, true, JSON.stringify(adm));
      const entry = installed.list(live()).entries.find(e => e.definitionRef.definitionId === defId);

      const mkApproval = target => ({
        version: 1,
        roomId: room.id,
        approvalId: uuid(),
        actionEpoch: actors.epoch(live()),
        baseCommitSequence: actors.ledger(live()).commitSequence,
        source: pc,
        target,
        spell: {
          definitionId: pure.actionId(entry.definitionRef),
          definitionHash: `${pure.CAPABILITY}/${entry.definitionRef.definitionHash}`,
          name: d.name,
          kind: 'damage',
          damageTypes: ['arcane']
        },
        roll: { mode: 'digital', dice: [{ sides: 6, faces: [4] }], constant: 0, reading: '1d6', total: 4 },
        price: { ap: 1, mana: 1 },
        classPayment: null
      });

      const hidRes = await ack(owner, 'actor_spell_approve', mkApproval(hiddenFoe));
      assert.equal(hidRes.success, false);
      assert.equal(hidRes.code, 'actor_not_found');

      const visRes = await ack(owner, 'actor_spell_approve', mkApproval(visibleFoe));
      assert.equal(visRes.code, 'awaiting_gm');
    });
  });
});
