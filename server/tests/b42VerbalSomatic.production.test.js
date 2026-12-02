/**
 * MYTHRILL B42 — Approved Verbal & Somatic component checks.
 *
 * Proves the shared B42 hook (`checkVerbalSomaticRequirements`) refuses before
 * payment/effects at owner approval and again at GM confirmation, and that a
 * condition applied while a matching cast is pending closes the approval with
 * the exact reason shown to the owner and GM.
 */
const assert = require('assert/strict');
const { randomUUID: uuid } = require('crypto');
const { createProductionStackServer } = require('./helpers/productionStackServer');
const { FirebaseBatchWriter } = require('../services/syncService');
const actors = require('../services/actorConsequences');
const installed = require('../services/installedAuthoredAbilities');
const payments = require('../services/spellPayments');
const relationships = require('../services/actorRelationships');
const pure = require('../shared/services/authoredAbility');
const material = require('../shared/services/spellMaterialPolicy');
const authoredChanneled = require('../shared/services/authoredChanneled');

const baseRecord = require('../../handoff/b20-timed-stat-buffs-real-rolls-20261128/spells/arcane-lance.json');
const baseChannel = require('../../handoff/b14-channeling-from-wizard-20261127/evidence/verdant-lifeline-export.json').data.spells[0];

const once = (s, e) => new Promise(r => s.once(e, r));
const ack = (s, e, d) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(Error(e)), 5000);
  s.emit(e, d, r => { clearTimeout(t); resolve(r); });
});

function recordWith(component, label) {
  const record = actors.clone(baseRecord);
  record.authoredDefinitionId = uuid();
  record.name = `B42 ${label} Lance`;
  record.description = `B42 ${label} component proof.`;
  record.damageConfig.formula = '1d8';
  delete record.damageConfig.elementType;
  record.authoredDraft.name = record.name;
  record.authoredDraft.description = record.description;
  record.authoredDraft.damageConfig.formula = '1d8';
  delete record.authoredDraft.damageConfig.elementType;
  record.resourceCost = { actionPoints: 1, mana: 2, components: [component] };
  record.authoredDraft.resourceCost = { actionPoints: 1, mana: 2, components: [component] };
  record.serializedData = JSON.stringify(record.authoredDraft);
  return record;
}

function channelRecordWith(component) {
  const record = actors.clone(baseChannel);
  record.authoredDefinitionId = uuid();
  record.name = 'B42 Channeled Word';
  record.description = 'B42 channel initiation proof.';
  record.targetingConfig.targetRestrictions = ['enemy'];
  record.authoredDraft.name = record.name;
  record.authoredDraft.description = record.description;
  record.authoredDraft.targetingConfig.targetRestrictions = ['enemy'];
  record.resourceCost.components = [component];
  record.authoredDraft.resourceCost.components = [component];
  record.serializedData = JSON.stringify(record.authoredDraft);
  return record;
}

describe('MYTHRILL B42 — Approved Verbal & Somatic checks', function () {
  this.timeout(20000);

  describe('1. Shared policy hook', () => {
    it('uses the exact approved reasons and only blocks a matching component', () => {
      const silenced = [{ id: 'silenced', name: 'Silenced' }];
      const bound = [{ id: 'boundHands', name: 'Bound Hands' }];

      const verbal = material.checkVerbalSomaticRequirements({ components: ['verbal'], conditions: silenced });
      assert.equal(verbal.ok, false);
      assert.equal(verbal.code, 'verbal_component_blocked');
      assert.equal(verbal.reason, material.SILENCED_REASON);
      assert.match(verbal.reason, /Silenced.*verbal component/);

      const somatic = material.checkVerbalSomaticRequirements({ components: ['somatic'], conditions: bound });
      assert.equal(somatic.ok, false);
      assert.equal(somatic.code, 'somatic_component_blocked');
      assert.equal(somatic.reason, material.BOUND_HANDS_REASON);
      assert.match(somatic.reason, /Bound Hands.*somatic component/);

      assert.equal(material.checkVerbalSomaticRequirements({ components: ['somatic'], conditions: silenced }).ok, true);
      assert.equal(material.checkVerbalSomaticRequirements({ components: ['verbal'], conditions: bound }).ok, true);
      assert.deepEqual(material.checkVerbalSomaticRequirements({ components: ['verbal', 'somatic'], conditions: [] }).checked, ['verbal', 'somatic']);
    });

    it('reads catalogue-backed V/S requirements without changing the pinned executable projection', () => {
      const definition = {
        resourceCost: { actionPoints: 1, mana: 2 },
        catalogueSource: { record: { resourceCost: { components: ['somatic'] } } }
      };
      assert.deepEqual(material.componentsOf(definition), ['somatic']);
      assert.equal(material.checkVerbalSomaticRequirements({ definition, conditions: [{ id: 'boundHands' }] }).code, 'somatic_component_blocked');
    });

    it('reports both reasons when both matching conditions apply', () => {
      const result = material.checkVerbalSomaticRequirements({
        components: ['verbal', 'somatic'],
        conditions: [{ id: 'silenced' }, { id: 'bound-hands' }]
      });
      assert.equal(result.ok, false);
      assert.equal(result.code, 'component_requirement_unmet');
      assert.match(result.reason, /Silenced/);
      assert.match(result.reason, /Bound Hands/);
    });
  });

  describe('2. Server approval and confirmation', () => {
    let server, room, gm, owner, writer;
    let pcCaster, foe, ownerUid, gmUid;

    beforeEach(async () => {
      writer = new FirebaseBatchWriter(60000, 50, { shouldPersist: () => true, persist: async () => ({ outcome: 'confirmed' }) });
      server = createProductionStackServer({ firebaseBatchWriter: writer });
      await server.start();
      for (const event of ['actor_bind', 'actor_snapshot', 'actor_consequence', 'actor_authored_admit', 'actor_spell_approve', 'actor_spell_list', 'actor_relationship_set']) {
        server.setEventLimits(event, { maxPerMinute: 4000, maxPerSecond: 4000 });
      }
      gmUid = server.nextUserId();
      ownerUid = server.nextUserId();
      server.registerAuthToken('gm', gmUid);
      server.registerAuthToken('owner', ownerUid);
      gm = server.connect({ token: 'gm' });
      await once(gm, 'connect');
      room = await server.seedRoom(gm.id, { gmUserId: gmUid });
      owner = server.connect({ token: 'owner' });
      await once(owner, 'connect');
      const joined = once(owner, 'room_joined');
      owner.emit('join_room', { roomId: room.id, playerName: 'B42 Caster', password: '' });
      await joined;
      server.setCharacterOwner('c-b42', ownerUid);
      server.players.get(owner.id).character = { id: 'c-b42', class: 'Arcanoneer' };

      const map = () => room.gameState.maps.default;
      map().tokens.foe = {
        id: 'foe', name: 'B42 Target', creatureId: 'dummy', position: { x: 50, y: 50 },
        stats: { maxHp: 40, maxMana: 0, maxAP: 4, speed: 30, resistances: {} },
        state: { currentHp: 40, currentMana: 0, currentActionPoints: 4, tempHealth: 0, tempMana: 0, tempActionPoints: 0, conditions: [] }
      };
      foe = (await ack(gm, 'actor_bind', {
        roomId: room.id,
        ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: 'foe' },
        snapshotHash: actors.hash(map().tokens.foe)
      })).ref;
      map().characterTokens['pc-b42'] = {
        id: 'pc-b42', ownerUserId: ownerUid, position: { x: 50, y: 50 },
        character: {
          id: 'c-b42', class: 'Arcanoneer',
          stats: { strength: 10, agility: 12, constitution: 12, intelligence: 14, spirit: 12, charisma: 10 },
          baseStats: { strength: 10, agility: 12, constitution: 12, intelligence: 14, spirit: 12, charisma: 10 },
          health: { current: 24, max: 24 }, mana: { current: 20, max: 20 }, actionPoints: { current: 6, max: 6 },
          tempHealth: 0, tempMana: 0, tempActionPoints: 0
        },
        state: { conditions: [] }
      };
      pcCaster = (await ack(gm, 'actor_bind', {
        roomId: room.id,
        ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'pc-b42', ownerUid, characterId: 'c-b42' },
        snapshotHash: actors.hash(map().characterTokens['pc-b42'])
      })).ref;
      const relationship = await ack(gm, 'actor_relationship_set', {
        version: 1, roomId: room.id, commandId: uuid(),
        actionEpoch: actors.epoch(room), baseCommitSequence: actors.ledger(room).commitSequence,
        pairs: [{ a: pcCaster, b: foe }], value: 'enemy',
        expectedRelationshipRevision: relationships.revision(room)
      });
      assert.equal(relationship.success, true, JSON.stringify(relationship));
    });

    afterEach(async () => {
      gm?.disconnect();
      owner?.disconnect();
      await server?.stop();
    });

    const live = () => server.rooms.get(room.id);
    const token = ref => actors.locate(live(), ref).token;
    const rev = ref => token(ref).state.actorContract.revision;
    const base = () => ({
      version: 1, roomId: room.id, commandId: uuid(),
      actionEpoch: actors.epoch(live()), baseCommitSequence: actors.ledger(live()).commitSequence
    });

    async function admit(record) {
      const result = await ack(gm, 'actor_authored_admit', {
        roomId: room.id, requestId: uuid(), expectedRegistryRevision: installed.registry(live()).revision,
        record, definitionVersion: 1, classId: 'arcanoneer'
      });
      assert.equal(result.success, true, JSON.stringify(result));
      return result.definitionRef;
    }

    const entryFor = ref => installed.list(live()).entries.find(entry => pure.actionId(entry.definitionRef) === pure.actionId(ref));

    function approvalFor(entry) {
      const d = entry.canonicalDefinition;
      const reading = pure.readFormula(d.effect.formula);
      return {
        version: 1, roomId: room.id, approvalId: uuid(), actionEpoch: actors.epoch(live()),
        baseCommitSequence: actors.ledger(live()).commitSequence,
        source: pcCaster, target: foe,
        spell: {
          definitionId: pure.actionId(entry.definitionRef),
          definitionHash: `${pure.CAPABILITY}/${entry.definitionRef.definitionHash}`,
          name: d.name, kind: d.effect.kind, damageTypes: d.effect.damageTypes || []
        },
        roll: { mode: 'physical', dice: [{ sides: reading.dice[0].sides, faces: [5] }], constant: reading.constant, reading: reading.reading, total: 5 + reading.constant },
        price: entry.descriptor.price, classPayment: null
      };
    }

    function channelApprovalFor(entry) {
      const d = entry.canonicalDefinition;
      return {
        version: 1, roomId: room.id, approvalId: uuid(), actionEpoch: actors.epoch(live()),
        baseCommitSequence: actors.ledger(live()).commitSequence,
        source: pcCaster, target: foe,
        spell: {
          definitionId: pure.actionId(entry.definitionRef),
          definitionHash: `${pure.CHANNELED_CAPABILITY}/${entry.definitionRef.definitionHash}`,
          name: d.name, kind: 'channeled', damageTypes: []
        },
        roll: null, price: entry.descriptor.price, classPayment: null,
        channelTerms: authoredChanneled.termsFor(d)
      };
    }

    function consequenceFor(approval) {
      const sourcePools = actors.resources(token(pcCaster), 'character');
      const targetHp = actors.resources(token(foe), 'creature').hp;
      return {
        ...base(), source: pcCaster, target: foe,
        approval: { approvalId: approval.approvalId, contentHash: actors.hash(approval) },
        actors: [
          { ref: pcCaster, expectedRevision: rev(pcCaster), finalResources: {
            ap: payments.tempFirst(sourcePools.ap.current, sourcePools.ap.temp, approval.price.ap),
            mana: payments.tempFirst(sourcePools.mana.current, sourcePools.mana.temp, approval.price.mana)
          } },
          { ref: foe, expectedRevision: rev(foe), finalResources: {
            hp: payments.tempFirst(targetHp.current, targetHp.temp, approval.roll.total)
          } }
        ],
        adjudication: {
          definitionId: approval.spell.definitionId,
          definitionVersionOrHash: approval.spell.definitionHash,
          finalAmount: approval.roll.total,
          adjustmentReason: '',
          chosenResult: JSON.stringify({
            capability: pure.CAPABILITY, approvalId: approval.approvalId, kind: 'damage',
            damageTypes: approval.spell.damageTypes, roll: approval.roll, gmConfirmed: true
          })
        }
      };
    }

    async function applyCondition(conditionKey, name) {
      const id = uuid();
      const record = {
        version: 1, id, recordId: id, conditionKey, originalName: name, name,
        type: 'debuff', kind: 'effect', target: pcCaster, targetId: pcCaster.tokenId, targetType: 'character',
        source: 'manual', sharedTiming: 'manual', durationType: 'manual', effects: {}, isMagical: false, stackable: false,
        hasOverTimeEffect: false, description: `${name} applied while the cast is pending.`
      };
      const result = await ack(gm, 'actor_consequence', {
        ...base(),
        actors: [{ ref: pcCaster, expectedRevision: rev(pcCaster), conditions: [{ op: 'add', recordId: id, record }] }],
        adjudication: { definitionId: 'gm-condition', definitionVersionOrHash: 'gm-condition', finalAmount: 0, adjustmentReason: '', chosenResult: JSON.stringify({ conditionKey, operation: 'add', recordId: id }) }
      });
      assert.equal(result.success, true, JSON.stringify(result));
      return id;
    }

    async function pending(record) {
      const ref = await admit(record);
      const entry = entryFor(ref);
      assert.deepEqual(entry.descriptor.components, record.resourceCost.components);
      assert.deepEqual(entry.canonicalDefinition.resourceCost.components, record.resourceCost.components);
      const approval = approvalFor(entry);
      const approved = await ack(owner, 'actor_spell_approve', approval);
      assert.equal(approved.code, 'awaiting_gm', JSON.stringify(approved));
      return approval;
    }

    async function refusedWhilePending(record, conditionKey, name, expectedCode, expectedReason) {
      const approval = await pending(record);
      await applyCondition(conditionKey, name);
      const before = actors.clone(live().gameState);
      const receiptsBefore = actors.ledger(live()).receipts.length;
      const closedForOwner = once(owner, 'actor_spell_closed');
      const closedForGm = once(gm, 'actor_spell_closed');
      const result = await ack(gm, 'actor_consequence', consequenceFor(approval));
      assert.equal(result.success, false, JSON.stringify(result));
      assert.equal(result.code, expectedCode, JSON.stringify(result));
      assert.equal(result.error, expectedReason);
      const [ownerEvent, gmEvent] = await Promise.all([closedForOwner, closedForGm]);
      assert.equal(ownerEvent.code, expectedCode);
      assert.equal(ownerEvent.reason, expectedReason);
      assert.equal(gmEvent.code, expectedCode);
      assert.equal(gmEvent.reason, expectedReason);
      assert.deepEqual(live().gameState, before, 'no payment, HP change, condition or receipt was committed');
      assert.equal(actors.ledger(live()).receipts.length, receiptsBefore);
      assert.equal(payments.consumedReceipt(live(), approval.approvalId), null);
      const list = await ack(owner, 'actor_spell_list', { roomId: room.id, approvalId: approval.approvalId });
      assert.equal(list.success, true);
      assert.equal(list.closedApproval.code, expectedCode);
      assert.equal(list.closedApproval.reason, expectedReason);
    }

    it('owner approval is refused when the matching condition is already present', async () => {
      const ref = await admit(recordWith('verbal', 'Approval'));
      const entry = entryFor(ref);
      await applyCondition('silenced', 'Silenced');
      const receiptsBefore = actors.ledger(live()).receipts.length;
      const approval = approvalFor(entry);
      const result = await ack(owner, 'actor_spell_approve', approval);
      assert.equal(result.success, false, JSON.stringify(result));
      assert.equal(result.code, 'verbal_component_blocked', JSON.stringify(result));
      assert.equal(result.error, material.SILENCED_REASON);
      assert.equal(payments.get(live(), approval.approvalId), null);
      assert.equal(actors.ledger(live()).receipts.length, receiptsBefore);
    });

    it('Silenced blocks a pending verbal cast before payment and effects', async () => {
      await refusedWhilePending(recordWith('verbal', 'Silenced'), 'silenced', 'Silenced', 'verbal_component_blocked', material.SILENCED_REASON);
    });

    it('Bound Hands blocks a pending somatic cast before payment and effects', async () => {
      await refusedWhilePending(recordWith('somatic', 'Bound'), 'boundHands', 'Bound Hands', 'somatic_component_blocked', material.BOUND_HANDS_REASON);
    });

    it('a channel checks the same requirement at initiation, not on each later tick', async () => {
      const ref = await admit(channelRecordWith('verbal'));
      const entry = entryFor(ref);
      const approval = channelApprovalFor(entry);
      const approved = await ack(owner, 'actor_spell_approve', approval);
      assert.equal(approved.code, 'awaiting_gm', JSON.stringify(approved));
      await applyCondition('silenced', 'Silenced');
      const before = actors.clone(live().gameState);
      const cmd = {
        ...base(), source: pcCaster, target: foe,
        approval: { approvalId: approval.approvalId, contentHash: actors.hash(approval) },
        actors: [
          { ref: pcCaster, expectedRevision: rev(pcCaster), finalResources: { ap: { current: actors.resources(token(pcCaster), 'character').ap.current, temp: 0 } } },
          { ref: foe, expectedRevision: rev(foe), finalResources: { hp: { current: actors.resources(token(foe), 'creature').hp.current, temp: 0 } } }
        ],
        adjudication: {
          definitionId: approval.spell.definitionId, definitionVersionOrHash: approval.spell.definitionHash,
          finalAmount: 0, adjustmentReason: '', chosenResult: '{}'
        }
      };
      const result = await ack(gm, 'actor_consequence', cmd);
      assert.equal(result.success, false, JSON.stringify(result));
      assert.equal(result.code, 'verbal_component_blocked', JSON.stringify(result));
      assert.equal(result.error, material.SILENCED_REASON);
      assert.deepEqual(live().gameState, before, 'channel initiation paid nothing and installed no channel record');
      assert.equal(token(foe).state.conditions.filter(record => record.conditionKey === 'channeled-tick').length, 0);
    });

    it('a mismatched condition does not block, and the same cast pays and lands once', async () => {
      const approval = await pending(recordWith('somatic', 'Mismatch'));
      await applyCondition('silenced', 'Silenced');
      const receiptsBefore = actors.ledger(live()).receipts.length;
      const sourceBefore = actors.resources(token(pcCaster), 'character');
      const hpBefore = actors.resources(token(foe), 'creature').hp;
      const result = await ack(gm, 'actor_consequence', consequenceFor(approval));
      assert.equal(result.success, true, JSON.stringify(result));
      const sourceAfter = actors.resources(token(pcCaster), 'character');
      const hpAfter = actors.resources(token(foe), 'creature').hp;
      assert.equal(sourceAfter.ap.current, sourceBefore.ap.current - approval.price.ap);
      assert.equal(sourceAfter.mana.current, sourceBefore.mana.current - approval.price.mana);
      assert.equal(hpAfter.current, hpBefore.current - approval.roll.total);
      assert.equal(actors.ledger(live()).receipts.length, receiptsBefore + 1);
    });
  });
});
