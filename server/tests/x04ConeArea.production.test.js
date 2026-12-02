const assert = require('assert/strict');
const { randomUUID: uuid } = require('crypto');
const { createProductionStackServer } = require('./helpers/productionStackServer');
const { FirebaseBatchWriter } = require('../services/syncService');
const actors = require('../services/actorConsequences');
const installed = require('../services/installedAuthoredAbilities');
const registry = require('../services/installedDefinitionRegistry');
const pure = require('../shared/services/authoredAbility');
const payments = require('../services/spellPayments');
const relationships = require('../services/actorRelationships');

const ack = (s, event, data) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(Error(event)), 5000);
  s.emit(event, data, r => { clearTimeout(t); resolve(r); });
});
const once = (s, event) => new Promise(resolve => s.once(event, resolve));

describe('MYTHRILL X04 — Approved Caster Cone', function () {
  this.timeout(20000);
  let server, room, gm, owner, gu, uid, pc, foes, writer;

  beforeEach(async () => {
    pure.setAreaRollProposalForTest(true);
    writer = new FirebaseBatchWriter(60000, 50, { shouldPersist: () => true, persist: async () => ({ outcome: 'confirmed' }) });
    server = createProductionStackServer({ firebaseBatchWriter: writer });
    await server.start();
    for (const e of ['actor_bind', 'actor_consequence', 'actor_spell_approve', 'actor_authored_admit', 'actor_relationship_set']) {
      server.setEventLimits(e, { maxPerMinute: 4000, maxPerSecond: 4000 });
    }
    gu = server.nextUserId();
    uid = server.nextUserId();
    server.registerAuthToken('gm', gu);
    server.registerAuthToken('owner', uid);

    gm = server.connect({ token: 'gm' });
    await once(gm, 'connect');
    room = await server.seedRoom(gm.id, { gmUserId: gu });

    owner = server.connect({ token: 'owner' });
    await once(owner, 'connect');
    const joined = once(owner, 'room_joined');
    owner.emit('join_room', { roomId: room.id, playerName: 'owner', password: '' });
    await joined;

    server.setCharacterOwner('c', uid);
    const map = room.gameState.maps.default;
    map.gridSettings = { gridType: 'square', gridSize: 50, feetPerTile: 5, gridOffsetX: 0, gridOffsetY: 0 };
    // Caster centre (125, 125); 15-ft cone due East.
    map.characterTokens.pc = {
      id: 'pc', ownerUserId: uid, position: { x: 125, y: 125 },
      character: {
        id: 'c', name: 'Lyra', class: 'Arcanoneer',
        stats: { intelligence: 18, spirit: 15 },
        health: { current: 20, max: 20 }, mana: { current: 10, max: 10 },
        actionPoints: { current: 4, max: 4 }, tempMana: 0, tempActionPoints: 0
      },
      state: { conditions: [] }
    };
    // near (5 ft East) and edge (10 ft East + 10 ft North = exact 45°, 14.14 ft) are inside;
    // beyond (20 ft East) is outside the authored 15-ft reach; hiddenInside is excluded by privacy.
    const specs = [
      ['near', { x: 175, y: 125 }],
      ['edge', { x: 225, y: 225 }],
      ['beyond', { x: 325, y: 125 }],
      ['hiddenInside', { x: 175, y: 125 }, true]
    ];
    foes = {};
    for (const [id, position, hidden] of specs) {
      map.tokens[id] = {
        id, name: `Cone ${id}`, position,
        ...(hidden ? { hiddenFromPlayers: true } : {}),
        stats: { maxHp: 30, maxMana: 0, maxAP: 4 },
        state: { currentHp: 20, currentMana: 0, currentActionPoints: 4, tempHealth: 0, conditions: [], ...(hidden ? { hiddenFromPlayers: true } : {}) }
      };
    }
    for (const [id] of specs) {
      const bound = await ack(gm, 'actor_bind', {
        roomId: room.id,
        ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: id },
        snapshotHash: actors.hash(room.gameState.maps.default.tokens[id])
      });
      assert.equal(bound.success, true, `${id}: ${JSON.stringify(bound)}`);
      foes[id] = bound.ref;
    }
    pc = (await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'pc', ownerUid: uid, characterId: 'c' },
      snapshotHash: actors.hash(room.gameState.maps.default.characterTokens.pc)
    })).ref;
    for (const id of ['near', 'edge', 'beyond', 'hiddenInside']) {
      const result = await ack(gm, 'actor_relationship_set', {
        version: 1, roomId: room.id, commandId: uuid(), actionEpoch: actors.epoch(room),
        baseCommitSequence: actors.ledger(room).commitSequence,
        pairs: [{ a: pc, b: foes[id] }], value: 'enemy', expectedRelationshipRevision: relationships.revision(room)
      });
      assert.equal(result.success, true, JSON.stringify(result));
    }
  });

  afterEach(async () => {
    pure.setAreaRollApprovalForTest(undefined);
    pure.setAreaRollProposalForTest(false);
    gm?.disconnect();
    owner?.disconnect();
    await server?.stop();
  });

  const token = ref => actors.locate(room, ref).token;

  function makeWizardConeRecord({ rangeFeet = 15, aoeType = 'cone', angle = 90 } = {}) {
    const d = {
      name: 'Caster Cone',
      description: 'A 90° cone from the caster centre using the authored range.',
      spellType: 'ACTION',
      typeConfig: { castTimeType: 'IMMEDIATE', school: 'arcane' },
      effectTypes: ['damage'],
      targetingConfig: {
        targetingType: 'area',
        aoeShape: 'cone',
        aoeType,
        aoeParameters: { range: rangeFeet, angle },
        rangeType: 'ranged',
        rangeDistance: rangeFeet,
        targetRestrictions: ['enemy'],
        maxTargets: 8
      },
      resourceCost: { actionPoints: 1, resourceTypes: ['mana'], resourceValues: { mana: 2 } },
      damageConfig: { damageType: 'direct', elementType: 'arcane', formula: '2d6', resolution: 'DICE' }
    };
    return Object.assign({}, actors.clone(d), { authoredDefinitionId: uuid(), authoredDraft: actors.clone(d) });
  }

  async function admitCone(opts = {}) {
    const record = makeWizardConeRecord(opts);
    const result = await ack(gm, 'actor_authored_admit', {
      roomId: room.id, requestId: uuid(), expectedRegistryRevision: installed.registry(room).revision,
      record, definitionVersion: 1, classId: 'arcanoneer'
    });
    assert.equal(result.success, true, JSON.stringify(result));
    return installed.list(room).entries.find(e => e.definitionRef.definitionId === record.authoredDefinitionId);
  }

  function buildConeApproval(e, targetRefs, { faces = [4, 5], areaOrigin = { x: 125, y: 125 }, areaTarget = { x: 275, y: 125 } } = {}) {
    const names = pure.formulaAttributes(e.canonicalDefinition.effect.formula);
    const projected = require('../services/roomAccessService').projectTokenForClient(token(pc));
    const rollAttributes = {};
    for (const n of names) rollAttributes[n] = projected.character.stats[n];
    const reading = pure.readScaledFormula(e.canonicalDefinition.effect.formula, rollAttributes);
    return {
      version: 1, roomId: room.id, approvalId: uuid(), actionEpoch: actors.epoch(room), baseCommitSequence: actors.ledger(room).commitSequence,
      source: pc, targets: targetRefs,
      spell: {
        definitionId: pure.actionId(e.definitionRef), definitionHash: `${pure.AREA_CAPABILITY}/${e.definitionRef.definitionHash}`,
        name: e.canonicalDefinition.name, kind: e.canonicalDefinition.effect.kind, damageTypes: e.canonicalDefinition.effect.damageTypes || []
      },
      areaTerms: e.canonicalDefinition.targeting, areaRollProcedure: pure.AREA_ROLL_PROCEDURE,
      areaOrigin, areaTarget,
      roll: { mode: 'physical', dice: [{ sides: 6, faces }], constant: reading.constant, reading: reading.reading, total: faces.reduce((a, b) => a + b, reading.constant) },
      ...(names.length ? { rollAttributes } : {}),
      formulaSourceRevision: token(pc).state.actorContract.revision,
      formulaSourceHash: actors.hash({ character: projected.character, conditions: projected.state?.conditions || [] }),
      price: e.descriptor.price, classPayment: null
    };
  }

  function buildAreaCommand(a, contentHash, outcomes) {
    const sourceRes = actors.resources(token(pc), 'character');
    const payment = {};
    if (a.price.ap > 0) payment.ap = payments.tempFirst(sourceRes.ap.current, sourceRes.ap.temp, a.price.ap);
    if (a.price.mana > 0) payment.mana = payments.tempFirst(sourceRes.mana.current, sourceRes.mana.temp, a.price.mana);
    if (!Object.keys(payment).length) payment.ap = payments.tempFirst(sourceRes.ap.current, sourceRes.ap.temp, 0);
    const actorsList = [{ ref: pc, expectedRevision: token(pc).state.actorContract.revision, finalResources: payment }];
    let totalFinalAmount = 0;
    for (let i = 0; i < a.targets.length; i++) {
      const tRes = actors.resources(token(a.targets[i]), 'creature');
      const finalAmount = outcomes[i].finalAmount;
      const fromTemp = Math.min(tRes.hp.temp, finalAmount);
      const hp = { current: Math.max(0, tRes.hp.current - (finalAmount - fromTemp)), temp: tRes.hp.temp - fromTemp };
      actorsList.push({ ref: a.targets[i], expectedRevision: token(a.targets[i]).state.actorContract.revision, finalResources: { hp } });
      totalFinalAmount += finalAmount;
    }
    return {
      version: 1, roomId: room.id, commandId: uuid(), actionEpoch: actors.epoch(room), baseCommitSequence: actors.ledger(room).commitSequence,
      source: pc, targets: a.targets, approval: { approvalId: a.approvalId, contentHash }, actors: actorsList,
      adjudication: {
        definitionId: a.spell.definitionId, definitionVersionOrHash: a.spell.definitionHash,
        chosenResult: JSON.stringify({
          capability: pure.AREA_CAPABILITY, approvalId: a.approvalId, kind: a.spell.kind,
          areaRollProcedure: pure.AREA_ROLL_PROCEDURE, roll: a.roll, damageTypes: a.spell.damageTypes,
          spellName: a.spell.name, sourceName: 'Lyra', areaTerms: a.areaTerms,
          targets: outcomes.map((o, idx) => ({ ref: a.targets[idx], finalAmount: o.finalAmount, adjustmentReason: o.adjustmentReason || '' })),
          gmConfirmed: true
        }),
        finalAmount: totalFinalAmount, adjustmentReason: ''
      }
    };
  }

  it('1. compiles the signed 90° cone from the authored range and rejects an invalid cone aoeType', () => {
    const valid = makeWizardConeRecord();
    const compiled = pure.definitionFromWizard(valid, { roomId: room.id, classId: 'arcanoneer', definitionVersion: 1 });
    assert.equal(compiled.ok, true, JSON.stringify(compiled));
    assert.deepEqual(compiled.definition.targeting, {
      kind: 'area', aoeShape: 'cone', rangeFeet: 15, maxTargets: 8, restriction: 'enemy'
    });
    assert.match(pure.definitionSummary(compiled.definition), /90° cone 15 ft/);
    const regChecked = registry.compileDefinition(compiled.definition);
    assert.equal(regChecked.ok, true, JSON.stringify(regChecked));
    const invalid = pure.definitionFromWizard(makeWizardConeRecord({ aoeType: 'sphere' }), { roomId: room.id, classId: 'arcanoneer', definitionVersion: 1 });
    assert.equal(invalid.ok, false);
    assert.match(invalid.reason, /cone aoeType invalid/);
  });

  it('2. authoritative cone: edge centre included, beyond range and hidden target refused, changed set requires fresh approval', async () => {
    const entry = await admitCone();
    // Beyond the authored reach is not part of the cone.
    const beyond = await ack(owner, 'actor_spell_approve', buildConeApproval(entry, [foes.near, foes.edge, foes.beyond]));
    assert.equal(beyond.success, false);
    assert.equal(beyond.code, 'stale_area_placement');
    // A hidden target never becomes an approval target and never leaks.
    const hidden = await ack(owner, 'actor_spell_approve', buildConeApproval(entry, [foes.near, foes.edge, foes.hiddenInside]));
    assert.equal(hidden.success, false);
    assert.equal(hidden.code, 'actor_not_found');
    assert.equal(/hiddenInside|Cone hiddenInside|hidden/i.test(hidden.reason || ''), false);
    // Omitting the exact 45° boundary target is an incomplete authoritative set.
    const omitted = await ack(owner, 'actor_spell_approve', buildConeApproval(entry, [foes.near]));
    assert.equal(omitted.success, false);
    assert.equal(omitted.code, 'stale_area_placement');
    // A non-caster apex is refused.
    const offApex = await ack(owner, 'actor_spell_approve', buildConeApproval(entry, [foes.near, foes.edge], { areaOrigin: { x: 175, y: 125 } }));
    assert.equal(offApex.success, false);
    assert.equal(offApex.code, 'area_origin_out_of_range');
    // Correct set: near + exact-boundary edge.
    const valid = buildConeApproval(entry, [foes.near, foes.edge]);
    const approved = await ack(owner, 'actor_spell_approve', valid);
    assert.equal(approved.code, 'awaiting_gm', JSON.stringify(approved));
    // The target set changes before GM confirmation: the cone no longer includes the edge target.
    token(foes.edge).position = { x: 175, y: 325 };
    const stale = await ack(gm, 'actor_consequence', buildAreaCommand(valid, approved.contentHash, [
      { ref: foes.near, finalAmount: 8, adjustmentReason: 'GM cone ruling' },
      { ref: foes.edge, finalAmount: 8, adjustmentReason: 'GM cone ruling' }
    ]));
    assert.equal(stale.success, false);
    assert.equal(stale.code, 'owner_reapproval_required');
    assert.equal(actors.resources(token(pc), 'character').mana.current, 10);
    assert.equal(actors.resources(token(foes.near), 'creature').hp.current, 20);
    // Re-approval with the stable set spends exactly once.
    const reapproved = buildConeApproval(entry, [foes.near]);
    const again = await ack(owner, 'actor_spell_approve', reapproved);
    assert.equal(again.code, 'awaiting_gm');
    const committed = await ack(gm, 'actor_consequence', buildAreaCommand(reapproved, again.contentHash, [{ ref: foes.near, finalAmount: 8, adjustmentReason: 'GM cone ruling' }]));
    assert.equal(committed.success, true, JSON.stringify(committed));
    assert.equal(actors.resources(token(pc), 'character').mana.current, 8);
    assert.equal(actors.resources(token(foes.near), 'creature').hp.current, 12);
  });
});
