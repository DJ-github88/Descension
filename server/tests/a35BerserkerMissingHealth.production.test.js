const assert = require('assert/strict');
const { randomUUID: uuid } = require('crypto');
const { createProductionStackServer } = require('./helpers/productionStackServer');
const { FirebaseBatchWriter } = require('../services/syncService');
const actors = require('../services/actorConsequences');
const installed = require('../services/installedAuthoredAbilities');
const payments = require('../services/spellPayments');
const pure = require('../shared/services/authoredAbility');
const catalogue = require('../shared/services/catalogueAbility.cjs');
const roomAccess = require('../services/roomAccessService');
const relationships = require('../services/actorRelationships');

const RECORD = require('./fixtures/berserkerDeathsDoorCleave.json');
const RECORD_HASH = '55776b47955360877325e00e9a065e3f305271b77a3efc0a7c5993a6167ea7a7';
const ack = (s, event, data) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(Error(event)), 5000);
  s.emit(event, data, result => { clearTimeout(timer); resolve(result); });
});
const once = (s, event) => new Promise(resolve => s.once(event, resolve));

describe('A35 signed Berserker action: ordinary class record -> Action Bar -> roll -> GM', function() {
  this.timeout(20000);
  let server, room, gm, owner, pc, foe, writer;

  beforeEach(async() => {
    writer = new FirebaseBatchWriter(60000, 50, { shouldPersist: () => true, persist: async() => ({ outcome: 'confirmed' }) });
    server = createProductionStackServer({ firebaseBatchWriter: writer });
    await server.start();
    for (const event of ['actor_bind', 'actor_consequence', 'actor_spell_approve', 'actor_authored_admit', 'actor_relationship_set']) {
      server.setEventLimits(event, { maxPerMinute: 2000, maxPerSecond: 2000 });
    }
    const gmUid = server.nextUserId(), ownerUid = server.nextUserId();
    server.registerAuthToken('gm', gmUid);
    server.registerAuthToken('owner', ownerUid);
    gm = server.connect({ token: 'gm' });
    await once(gm, 'connect');
    room = await server.seedRoom(gm.id, { gmUserId: gmUid });
    owner = server.connect({ token: 'owner' });
    await once(owner, 'connect');
    const joined = once(owner, 'room_joined');
    owner.emit('join_room', { roomId: room.id, playerName: 'owner', password: '' });
    await joined;
    server.setCharacterOwner('c', ownerUid);
    const map = room.gameState.maps.default;
    map.tokens.foe = { id: 'foe', stats: { maxHp: 100, maxMana: 0, maxAP: 4 },
      state: { currentHp: 70, currentMana: 0, currentActionPoints: 4, tempHealth: 2, conditions: [] } };
    map.characterTokens.pc = { id: 'pc', ownerUserId: ownerUid, character: {
      id: 'c', name: 'Berserker', class: 'Berserker', stats: { strength: 18 },
      health: { current: 23, max: 40 }, mana: { current: 5, max: 5 }, actionPoints: { current: 4, max: 4 },
      tempHealth: 9, tempMana: 0, tempActionPoints: 0
    }, state: { conditions: [] } };
    pc = (await ack(gm, 'actor_bind', { roomId: room.id,
      ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'pc', ownerUid, characterId: 'c' },
      snapshotHash: actors.hash(map.characterTokens.pc) })).ref;
    foe = (await ack(gm, 'actor_bind', { roomId: room.id,
      ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: 'foe' },
      snapshotHash: actors.hash(map.tokens.foe) })).ref;
    const relation = await ack(gm, 'actor_relationship_set', { version: 1, roomId: room.id, commandId: uuid(),
      actionEpoch: actors.epoch(room), baseCommitSequence: actors.ledger(room).commitSequence,
      pairs: [{ a: pc, b: foe }], value: 'enemy', expectedRelationshipRevision: relationships.revision(room) });
    assert.equal(relation.success, true, JSON.stringify(relation));

    const prepared = catalogue.catalogueDraft(RECORD, 'berserker', { authoredDefinitionId: uuid(), id: 'catalogue-berserker-deaths-door' });
    assert.equal(prepared.ok, true, prepared.reason);
    const admitted = await ack(gm, 'actor_authored_admit', {
      roomId: room.id, requestId: uuid(), expectedRegistryRevision: installed.registry(room).revision,
      record: prepared.draft, definitionVersion: 1, classId: 'berserker'
    });
    assert.equal(admitted.success, true, JSON.stringify(admitted));
  });

  afterEach(async() => { owner?.disconnect(); gm?.disconnect(); await server?.stop(); });

  const token = ref => actors.locate(room, ref).token;
  const projected = ref => roomAccess.projectTokenForClient(actors.locate(room, ref).token);

  function actionEntry() {
    return installed.list(room).entries.find(entry => entry.canonicalDefinition.catalogueSource?.spellId === RECORD.id);
  }

  function approval() {
    const entry = actionEntry();
    assert.ok(entry, 'the signed class action is admitted through its ordinary class record');
    assert.equal(entry.descriptor.capabilityId, pure.HEALTH_CAPABILITY);
    assert.deepEqual(entry.descriptor.price, { ap: 1, mana: 0 });
    const hp = token(pc).character.health;
    const rollHealth = { current: hp.current, max: hp.max };
    const reading = pure.readHealthFormula(entry.canonicalDefinition.effect.formula, {}, rollHealth);
    assert.equal(reading.supported, true, JSON.stringify(reading));
    return {
      version: 1, roomId: room.id, approvalId: uuid(), actionEpoch: actors.epoch(room),
      baseCommitSequence: actors.ledger(room).commitSequence, source: pc, target: foe,
      spell: { definitionId: pure.actionId(entry.definitionRef),
        definitionHash: `${pure.HEALTH_CAPABILITY}/${entry.definitionRef.definitionHash}`,
        name: entry.canonicalDefinition.name, kind: 'damage', damageTypes: entry.canonicalDefinition.effect.damageTypes },
      roll: { mode: 'physical', dice: [{ sides: 8, faces: [4] }], constant: reading.constant, reading: reading.reading, total: reading.constant + 4 },
      rollAttributes: {}, rollHealth,
      formulaSourceRevision: token(pc).state.actorContract.revision,
      formulaSourceHash: actors.hash({ character: projected(pc).character, conditions: projected(pc).state?.conditions || [] }),
      price: entry.descriptor.price, classPayment: null
    };
  }

  async function approve(action) {
    const before = actors.clone(room.gameState);
    const result = await ack(owner, 'actor_spell_approve', action);
    assert.equal(result.code, 'awaiting_gm', JSON.stringify(result));
    assert.deepEqual(room.gameState, before);
    return result.contentHash;
  }

  function command(action, contentHash) {
    const source = actors.resources(token(pc), 'character');
    const target = actors.resources(token(foe), 'creature');
    const amount = action.roll.total;
    return {
      version: 1, roomId: room.id, commandId: uuid(), actionEpoch: actors.epoch(room),
      baseCommitSequence: actors.ledger(room).commitSequence, source: pc, target: foe,
      approval: { approvalId: action.approvalId, contentHash },
      actors: [
        { ref: pc, expectedRevision: token(pc).state.actorContract.revision,
          finalResources: {
            ap: payments.tempFirst(source.ap.current, source.ap.temp, action.price.ap),
            ...(action.price.mana > 0 ? { mana: payments.tempFirst(source.mana.current, source.mana.temp, action.price.mana) } : {})
          } },
        { ref: foe, expectedRevision: token(foe).state.actorContract.revision,
          finalResources: { hp: { current: Math.max(0, target.hp.current - Math.max(0, amount - target.hp.temp)),
            temp: Math.max(0, target.hp.temp - amount) } } }
      ],
      adjudication: { definitionId: action.spell.definitionId, definitionVersionOrHash: action.spell.definitionHash,
        chosenResult: JSON.stringify({ capability: pure.HEALTH_CAPABILITY, approvalId: action.approvalId, roll: action.roll,
          rollHealth: action.rollHealth, kind: 'damage', damageTypes: action.spell.damageTypes, gmConfirmed: true }),
        finalAmount: amount, adjustmentReason: '' }
    };
  }

  it('uses the caster current/max base HP at two totals; preview and settled receipt agree', async() => {
    assert.equal(actors.hash(RECORD), RECORD_HASH);
    assert.equal(catalogue.profileFor({ classId: 'berserker', spellId: RECORD.id, recordHash: RECORD_HASH }).ok, true);

    const first = approval();
    assert.equal(first.roll.total, 8);
    assert.match(first.roll.reading, /base HP 23\/40; missing 17 ÷ 4, rounded down; temp HP excluded/);
    const firstReceipt = await ack(gm, 'actor_consequence', command(first, await approve(first)));
    assert.equal(firstReceipt.success, true, JSON.stringify(firstReceipt));
    assert.equal(JSON.parse(firstReceipt.receipt.adjudication.chosenResult).roll.total, first.roll.total);
    assert.equal(token(foe).state.currentHp, 64);
    assert.equal(token(foe).state.tempHealth, 0);
    assert.equal(token(pc).character.actionPoints.current, 3);
    assert.equal(token(pc).character.mana.current, 5, 'the signed action is 0 Mana');
    assert.equal(token(pc).character.tempHealth, 9, 'temporary HP never feeds or pays the formula');

    token(pc).character.health = { current: 19, max: 40 };
    const second = approval();
    assert.equal(second.roll.total, 9);
    assert.match(second.roll.reading, /base HP 19\/40; missing 21 ÷ 4, rounded down/);
    const secondReceipt = await ack(gm, 'actor_consequence', command(second, await approve(second)));
    assert.equal(secondReceipt.success, true, JSON.stringify(secondReceipt));
    assert.equal(JSON.parse(secondReceipt.receipt.adjudication.chosenResult).roll.total, second.roll.total);
    assert.equal(token(foe).state.currentHp, 55);
    assert.equal(token(pc).character.actionPoints.current, 2);
    assert.equal(token(pc).character.mana.current, 5);
  });

  it('an HP change while the cast is pending requires fresh approval and spends nothing', async() => {
    const action = approval();
    const contentHash = await approve(action);
    token(pc).character.health.current = 18;
    const before = actors.clone(room.gameState);
    const refused = await ack(gm, 'actor_consequence', command(action, contentHash));
    assert.equal(refused.success, false, JSON.stringify(refused));
    assert.equal(refused.code, 'owner_reapproval_required', JSON.stringify(refused));
    assert.deepEqual(room.gameState, before);
    assert.equal(token(pc).character.actionPoints.current, 4);
    assert.equal(token(pc).character.mana.current, 5);
    assert.equal(token(foe).state.currentHp, 70);

    const fresh = approval();
    assert.equal(fresh.roll.total, 9);
    const settled = await ack(gm, 'actor_consequence', command(fresh, await approve(fresh)));
    assert.equal(settled.success, true, JSON.stringify(settled));
    assert.equal(token(foe).state.currentHp, 63);
    assert.equal(token(pc).character.actionPoints.current, 3);
    assert.equal(token(pc).character.mana.current, 5);
  });
});
