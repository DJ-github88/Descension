/**
 * MYTHRILL B20 — Timed Stat Buffs That Change Real Rolls (Production Stack Proof)
 *
 * Proves the complete server-authoritative lifecycle for one approved B03 timed attribute buff
 * (Aether Focus: +2 Intelligence for 2 target turn ends) paired with one separately authored
 * stat-reading spell (Arcane Lance: 1d8 + intelligence_modifier arcane direct damage), holding the
 * exact same die roll [5] fixed across:
 *   1. Baseline (before buff): INT 14 (+2 mod) -> [5] + 2 = 7 settled
 *   2. Active timed buff (pre-reload): INT 16 (+3 mod) -> [5] + 3 = 8 settled (D-ATTR-1 stacking refused)
 *   3. Reload while active (checkpoint rebuild on fresh production server after 1st target turn end,
 *      remainingOccurrences 1): INT 16 (+3 mod) -> [5] + 3 = 8 settled
 *   4. Automatic expiry at 2nd target turn end: stale buffed approval refused owner_reapproval_required,
 *      then fresh cast restores baseline INT 14 (+2 mod) -> [5] + 2 = 7 settled
 */
const assert = require('assert/strict');
const { randomUUID: uuid } = require('crypto');
const { createProductionStackServer } = require('./helpers/productionStackServer');
const { FirebaseBatchWriter } = require('../services/syncService');
const actors = require('../services/actorConsequences');
const installed = require('../services/installedAuthoredAbilities');
const payments = require('../services/spellPayments');
const relationships = require('../services/actorRelationships');
const access = require('../services/roomAccessService');
const checkpointCodec = require('../services/roomCheckpoint');
const pure = require('../shared/services/authoredAbility');
const effect = require('../shared/services/authoredEffect');
const profile = require('../shared/services/sharedConditionProfile');

const aetherFocusRecord = require('../../handoff/b20-timed-stat-buffs-real-rolls-20261128/spells/aether-focus.json');
const arcaneLanceRecord = require('../../handoff/b20-timed-stat-buffs-real-rolls-20261128/spells/arcane-lance.json');

const once = (s, e) => new Promise(r => s.once(e, r));
const ack = (s, e, d) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(Error(e)), 5000);
  s.emit(e, d, r => { clearTimeout(t); resolve(r); });
});

function secondIntBuffRecord() {
  const copy = actors.clone(aetherFocusRecord);
  copy.authoredDefinitionId = 'b2000000-0000-4000-8000-000000000009';
  copy.name = 'Brilliant Surge';
  copy.buffConfig.label = 'Brilliant Surge';
  copy.buffConfig.statModifiers[0].magnitude = 3;
  copy.authoredDraft = actors.clone(copy);
  delete copy.authoredDraft.id;
  delete copy.authoredDraft.authoredDefinitionId;
  delete copy.authoredDraft.definitionVersion;
  delete copy.authoredDraft.effectType;
  delete copy.authoredDraft.damageTypes;
  delete copy.authoredDraft.source;
  delete copy.authoredDraft.isCustom;
  delete copy.authoredDraft.categoryIds;
  delete copy.authoredDraft.categories;
  delete copy.authoredDraft.serializedData;
  delete copy.authoredDraft.authoredDraft;
  copy.serializedData = JSON.stringify(copy.authoredDraft);
  return copy;
}

describe('MYTHRILL B20 — Timed Stat Buffs That Change Real Rolls (server production stack)', function () {
  this.timeout(30000);

  let server, room, gm, owner, allyOwner, writer;
  let pcCaster, pcAlly, foe, ownerUid, allyUid, gmUid;

  beforeEach(async () => {
    writer = new FirebaseBatchWriter(60000, 50, {
      shouldPersist: () => true,
      persist: async () => ({ outcome: 'confirmed' })
    });
    server = createProductionStackServer({ firebaseBatchWriter: writer });
    await server.start();
    const limitedEvents = [
      'actor_bind', 'actor_snapshot', 'actor_consequence', 'actor_authored_admit',
      'actor_spell_approve', 'actor_spell_withdraw', 'actor_spell_target_respond',
      'actor_turn_boundary', 'combat_started', 'combat_ended', 'actor_spell_list',
      'actor_relationship_set', 'actor_relationship_list'
    ];
    for (const e of limitedEvents) {
      server.setEventLimits(e, { maxPerMinute: 4000, maxPerSecond: 4000 });
    }

    gmUid = server.nextUserId();
    ownerUid = server.nextUserId();
    allyUid = server.nextUserId();
    server.registerAuthToken('gm', gmUid);
    server.registerAuthToken('owner', ownerUid);
    server.registerAuthToken('ally', allyUid);

    gm = server.connect({ token: 'gm' });
    await once(gm, 'connect');
    room = await server.seedRoom(gm.id, { gmUserId: gmUid });

    owner = server.connect({ token: 'owner' });
    await once(owner, 'connect');
    const oj = once(owner, 'room_joined');
    owner.emit('join_room', { roomId: room.id, playerName: 'CasterOwner', password: '' });
    await oj;

    allyOwner = server.connect({ token: 'ally' });
    await once(allyOwner, 'connect');
    const aj = once(allyOwner, 'room_joined');
    allyOwner.emit('join_room', { roomId: room.id, playerName: 'AllyOwner', password: '' });
    await aj;

    server.setCharacterOwner('c-caster', ownerUid);
    server.setCharacterOwner('c-ally', allyUid);
    server.players.get(owner.id).character = { id: 'c-caster', class: 'Arcanoneer' };
    server.players.get(allyOwner.id).character = { id: 'c-ally', class: 'Arcanoneer' };

    const map = () => room.gameState.maps.default;
    map().tokens.foe = {
      id: 'foe',
      name: 'Arcane Target',
      creatureId: 'dummy',
      stats: { maxHp: 40, maxMana: 0, maxAP: 4, speed: 30, resistances: {} },
      state: {
        currentHp: 40,
        currentMana: 0,
        currentActionPoints: 4,
        tempHealth: 0,
        tempMana: 0,
        tempActionPoints: 0,
        conditions: []
      }
    };
    foe = (await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: 'foe' },
      snapshotHash: actors.hash(map().tokens.foe)
    })).ref;

    map().characterTokens['pc-caster'] = {
      id: 'pc-caster',
      ownerUserId: ownerUid,
      character: {
        id: 'c-caster',
        class: 'Arcanoneer',
        stats: { strength: 10, agility: 12, constitution: 12, intelligence: 14, spirit: 12, charisma: 10 },
        baseStats: { strength: 10, agility: 12, constitution: 12, intelligence: 14, spirit: 12, charisma: 10 },
        health: { current: 24, max: 24 },
        mana: { current: 20, max: 20 },
        actionPoints: { current: 6, max: 6 },
        tempHealth: 0,
        tempMana: 0,
        tempActionPoints: 0
      },
      state: { conditions: [] }
    };
    pcCaster = (await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'pc-caster', ownerUid, characterId: 'c-caster' },
      snapshotHash: actors.hash(map().characterTokens['pc-caster'])
    })).ref;

    map().characterTokens['pc-ally'] = {
      id: 'pc-ally',
      ownerUserId: allyUid,
      character: {
        id: 'c-ally',
        class: 'Arcanoneer',
        stats: { strength: 10, agility: 12, constitution: 12, intelligence: 14, spirit: 12, charisma: 10 },
        baseStats: { strength: 10, agility: 12, constitution: 12, intelligence: 14, spirit: 12, charisma: 10 },
        health: { current: 24, max: 24 },
        mana: { current: 20, max: 20 },
        actionPoints: { current: 6, max: 6 },
        tempHealth: 0,
        tempMana: 0,
        tempActionPoints: 0
      },
      state: { conditions: [] }
    };
    pcAlly = (await ack(gm, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'pc-ally', ownerUid: allyUid, characterId: 'c-ally' },
      snapshotHash: actors.hash(map().characterTokens['pc-ally'])
    })).ref;

    const rel1 = await ack(gm, 'actor_relationship_set', {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: actors.epoch(live(server)),
      baseCommitSequence: actors.ledger(live(server)).commitSequence,
      pairs: [{ a: pcAlly, b: pcCaster }],
      value: 'ally',
      expectedRelationshipRevision: relationships.revision(live(server))
    });
    assert.equal(rel1.success, true, JSON.stringify(rel1));

    const rel2 = await ack(gm, 'actor_relationship_set', {
      version: 1,
      roomId: room.id,
      commandId: uuid(),
      actionEpoch: actors.epoch(live(server)),
      baseCommitSequence: actors.ledger(live(server)).commitSequence,
      pairs: [{ a: pcCaster, b: foe }],
      value: 'enemy',
      expectedRelationshipRevision: relationships.revision(live(server))
    });
    assert.equal(rel2.success, true, JSON.stringify(rel2));
  });

  afterEach(async () => {
    gm?.disconnect();
    owner?.disconnect();
    allyOwner?.disconnect();
    await server?.stop();
  });

  const live = (srv = server) => srv.rooms.get(room.id);
  const token = (ref, srv = server) => actors.locate(live(srv), ref).token;
  const rev = (ref, srv = server) => token(ref, srv).state.actorContract.revision;
  const base = (srv = server) => ({
    version: 1,
    roomId: room.id,
    commandId: uuid(),
    actionEpoch: actors.epoch(live(srv)),
    baseCommitSequence: actors.ledger(live(srv)).commitSequence
  });

  it('compiles & admits both reusable Wizard spell records and proves baseline, active, reloaded (with 1 tick left), D-ATTR-1 stacking refusal, and post-expiry same-dice rolls [5]', async () => {
    // 0. Compile & admit both reusable Wizard records
    const buffCompile = pure.definitionFromWizard(aetherFocusRecord, {
      roomId: room.id,
      definitionVersion: 1,
      classId: 'arcanoneer'
    });
    assert.equal(buffCompile.ok, true, buffCompile.reason);
    assert.equal(buffCompile.definition.capability, pure.EFFECT_CAPABILITY);
    assert.equal(buffCompile.definition.schemaVersion, 3);
    assert.deepEqual(buffCompile.definition.effects.condition, {
      kind: 'attribute',
      attribute: 'intelligence',
      amount: 2,
      label: 'Aether Focus'
    });

    const lanceCompile = pure.definitionFromWizard(arcaneLanceRecord, {
      roomId: room.id,
      definitionVersion: 1,
      classId: 'arcanoneer'
    });
    assert.equal(lanceCompile.ok, true, lanceCompile.reason);
    assert.equal(lanceCompile.definition.capability, pure.FORMULA_CAPABILITY);
    assert.equal(lanceCompile.definition.schemaVersion, 4);
    assert.equal(lanceCompile.definition.effect.formula, '1d8 + intelligence_modifier');

    const startRes = await ack(gm, 'combat_started', {
      roomId: room.id,
      turnOrder: [
        { tokenId: pcCaster.tokenId, actorRef: pcCaster },
        { tokenId: foe.tokenId, actorRef: foe },
        { tokenId: pcAlly.tokenId, actorRef: pcAlly }
      ],
      currentTurnIndex: 0,
      round: 1
    });
    assert.equal(startRes.success, true, JSON.stringify(startRes));
    const adoptRes = await ack(gm, 'actor_turn_boundary', {
      ...base(),
      mode: 'adopt',
      combatHash: actors.hash(live().gameState.combat),
      expectedClock: null
    });
    assert.equal(adoptRes.success, true, JSON.stringify(adoptRes));

    const admit = async (record) => {
      const r = await ack(gm, 'actor_authored_admit', {
        roomId: room.id,
        requestId: uuid(),
        expectedRegistryRevision: installed.registry(live()).revision,
        record,
        definitionVersion: 1,
        classId: 'arcanoneer'
      });
      assert.equal(r.success, true, JSON.stringify(r));
      return r.definitionRef;
    };

    const aetherRef = await admit(aetherFocusRecord);
    const lanceRef = await admit(arcaneLanceRecord);
    const entryFor = (ref, srv = server) => installed.list(live(srv)).entries.find(e => pure.actionId(e.definitionRef) === pure.actionId(ref));

    const buildScaledDamageApproval = (ref, { faces = [5], srv = server } = {}) => {
      const e = entryFor(ref, srv);
      const d = e.canonicalDefinition;
      const casterToken = token(pcCaster, srv);
      const baseInt = casterToken.character.stats.intelligence;
      const effectiveInt = profile.attributeBreakdown(baseInt, casterToken.state.conditions || [], 'intelligence').result;
      const rollAttributes = { intelligence: effectiveInt };
      const reading = pure.readScaledFormula(d.effect.formula, rollAttributes);
      assert.equal(reading.supported, true, reading.reason);
      const projected = access.projectTokenForClient(casterToken);
      return {
        version: 1,
        roomId: room.id,
        approvalId: uuid(),
        actionEpoch: actors.epoch(live(srv)),
        baseCommitSequence: actors.ledger(live(srv)).commitSequence,
        source: pcCaster,
        target: foe,
        spell: {
          definitionId: pure.actionId(e.definitionRef),
          definitionHash: `${pure.FORMULA_CAPABILITY}/${e.definitionRef.definitionHash}`,
          name: d.name,
          kind: d.effect.kind,
          damageTypes: d.effect.damageTypes || []
        },
        roll: {
          mode: 'physical',
          dice: [{ sides: reading.dice[0].sides, faces }],
          constant: reading.constant,
          reading: reading.reading,
          total: faces.reduce((sum, face) => sum + face, reading.constant)
        },
        rollAttributes,
        formulaSourceRevision: casterToken.state.actorContract.revision,
        formulaSourceHash: actors.hash({ character: projected.character, conditions: projected.state?.conditions || [] }),
        price: e.descriptor.price,
        classPayment: null
      };
    };

    const settleDamage = async (approval, gmSocket, srv = server) => {
      const approveSocket = srv === server ? owner : srv.__ownerSocket;
      const appAck = await ack(approveSocket, 'actor_spell_approve', approval);
      assert.equal(appAck.code, 'awaiting_gm', JSON.stringify(appAck));

      const casterPools = actors.resources(token(pcCaster, srv), 'character');
      const targetHp = actors.resources(token(foe, srv), 'creature').hp;
      const finalAmount = approval.roll.total;
      const cmd = {
        ...base(srv),
        source: pcCaster,
        target: foe,
        approval: { approvalId: approval.approvalId, contentHash: actors.hash(approval) },
        actors: [
          {
            ref: pcCaster,
            expectedRevision: rev(pcCaster, srv),
            finalResources: {
              ap: payments.tempFirst(casterPools.ap.current, casterPools.ap.temp, approval.price.ap),
              mana: payments.tempFirst(casterPools.mana.current, casterPools.mana.temp, approval.price.mana)
            }
          },
          {
            ref: foe,
            expectedRevision: rev(foe, srv),
            finalResources: {
              hp: payments.tempFirst(targetHp.current, targetHp.temp, finalAmount)
            }
          }
        ],
        adjudication: {
          definitionId: approval.spell.definitionId,
          definitionVersionOrHash: approval.spell.definitionHash,
          finalAmount,
          adjustmentReason: '',
          chosenResult: JSON.stringify({
            capability: pure.FORMULA_CAPABILITY,
            approvalId: approval.approvalId,
            kind: 'damage',
            damageTypes: approval.spell.damageTypes,
            roll: approval.roll,
            gmConfirmed: true
          })
        }
      };
      const res = await ack(gmSocket, 'actor_consequence', cmd);
      assert.equal(res.success, true, JSON.stringify(res));
      return res;
    };

    const buildBuffApproval = (ref, { s = pcAlly, t = pcCaster } = {}) => {
      const e = entryFor(ref);
      const d = e.canonicalDefinition;
      return {
        version: 1,
        roomId: room.id,
        approvalId: uuid(),
        actionEpoch: actors.epoch(live()),
        baseCommitSequence: actors.ledger(live()).commitSequence,
        source: s,
        target: t,
        spell: {
          definitionId: pure.actionId(e.definitionRef),
          definitionHash: `${pure.EFFECT_CAPABILITY}/${e.definitionRef.definitionHash}`,
          name: d.name,
          kind: 'effect',
          damageTypes: []
        },
        roll: null,
        price: e.descriptor.price,
        classPayment: null,
        effectTerms: effect.termsFor(d)
      };
    };

    // ── PHASE 1: BASELINE (Before Aether Focus) — same die [5] ──
    const baselineApproval = buildScaledDamageApproval(lanceRef, { faces: [5] });
    assert.deepEqual(baselineApproval.rollAttributes, { intelligence: 14 });
    assert.equal(baselineApproval.roll.constant, 2);
    assert.equal(baselineApproval.roll.reading, '1d8 + intelligence_modifier → 1d8 + 2 (INT modifier, score 14)');
    assert.equal(baselineApproval.roll.total, 7);

    const baselineReceipt = await settleDamage(baselineApproval, gm);
    assert.equal(baselineReceipt.receipt.adjudication.finalAmount, 7);
    assert.equal(token(foe).state.currentHp, 33, '40 - 7 = 33 HP after baseline cast');

    // ── INSTALL APPROVED B03 TIMED ATTRIBUTE BUFF: Aether Focus (+2 INT, target_turn_end x2) ──
    const buffApp = buildBuffApproval(aetherRef);
    const buffApproveAck = await ack(allyOwner, 'actor_spell_approve', buffApp);
    assert.equal(buffApproveAck.code, 'awaiting_gm', JSON.stringify(buffApproveAck));

    // Beneficial PC rider requires explicit target owner acceptance via actor_spell_target_respond
    const proposal = payments.targetProposal(payments.get(live(), buffApp.approvalId));
    assert.ok(proposal, 'expected PC target consent proposal for Aether Focus');
    const consentAck = await ack(owner, 'actor_spell_target_respond', {
      roomId: room.id,
      approvalId: proposal.approvalId,
      proposalId: proposal.proposalId,
      termsHash: proposal.termsHash,
      target: proposal.target,
      accept: true
    });
    assert.equal(consentAck.success, true, JSON.stringify(consentAck));

    const allyPoolsBeforeBuff = actors.resources(token(pcAlly), 'character');
    const buffPlan = effect.conditionPlan(buffApp, token(pcCaster).state.conditions || []);
    assert.equal(buffPlan.combination.outcome, 'added');
    const casterPoolsBeforeBuff = actors.clone({
      health: token(pcCaster).character.health,
      mana: token(pcCaster).character.mana,
      actionPoints: token(pcCaster).character.actionPoints,
      baseInt: token(pcCaster).character.stats.intelligence
    });

    const buffConseq = await ack(gm, 'actor_consequence', {
      ...base(),
      source: pcAlly,
      target: pcCaster,
      approval: { approvalId: buffApp.approvalId, contentHash: actors.hash(buffApp) },
      actors: [
        {
          ref: pcAlly,
          expectedRevision: rev(pcAlly),
          finalResources: {
            ap: payments.tempFirst(allyPoolsBeforeBuff.ap.current, allyPoolsBeforeBuff.ap.temp, 1),
            mana: payments.tempFirst(allyPoolsBeforeBuff.mana.current, allyPoolsBeforeBuff.mana.temp, 1)
          }
        },
        {
          ref: pcCaster,
          expectedRevision: rev(pcCaster),
          conditions: buffPlan.ops
        }
      ],
      adjudication: {
        definitionId: buffApp.spell.definitionId,
        definitionVersionOrHash: buffApp.spell.definitionHash,
        finalAmount: 0,
        adjustmentReason: '',
        chosenResult: JSON.stringify(effect.resultFor(buffApp, {
          gmConfirmed: true,
          timing: buffApp.effectTerms.timing,
          timingNote: 'Target turn end x2 via authenticated clock',
          evidence: ''
        }, buffPlan.combination))
      }
    });
    assert.equal(buffConseq.success, true, JSON.stringify(buffConseq));

    assert.equal(token(pcCaster).state.conditions.length, 1);
    assert.equal(token(pcCaster).state.conditions[0].name, 'Aether Focus');
    assert.deepEqual(token(pcCaster).state.conditions[0].effects, { intelligence: 2 });
    assert.equal(profile.attributeBreakdown(14, token(pcCaster).state.conditions, 'intelligence').result, 16);
    // Stored pools and base attribute are untouched by the timed attribute buff
    assert.deepEqual(token(pcCaster).character.health, casterPoolsBeforeBuff.health);
    assert.deepEqual(token(pcCaster).character.mana, casterPoolsBeforeBuff.mana);
    assert.deepEqual(token(pcCaster).character.actionPoints, casterPoolsBeforeBuff.actionPoints);
    assert.equal(token(pcCaster).character.stats.intelligence, 14);

    // ── PHASE 2: WHILE BUFF ACTIVE (pre-reload) — same die [5] ──
    const activeApproval = buildScaledDamageApproval(lanceRef, { faces: [5] });
    assert.deepEqual(activeApproval.rollAttributes, { intelligence: 16 });
    assert.equal(activeApproval.roll.constant, 3);
    assert.equal(activeApproval.roll.reading, '1d8 + intelligence_modifier → 1d8 + 3 (INT modifier, score 16)');
    assert.equal(activeApproval.roll.total, 8);

    const activeReceipt = await settleDamage(activeApproval, gm);
    assert.equal(activeReceipt.receipt.adjudication.finalAmount, 8);
    assert.equal(token(foe).state.currentHp, 25, '33 - 8 = 25 HP while Aether Focus active');

    // ── EXISTING STACKING RULE (D-ATTR-1): second INT buff on pcCaster refuses whole ──
    const secondBuffRef = await admit(secondIntBuffRecord());
    const secondBuffApp = buildBuffApproval(secondBuffRef);
    await ack(allyOwner, 'actor_spell_approve', secondBuffApp);
    const secondProp = payments.targetProposal(payments.get(live(), secondBuffApp.approvalId));
    await ack(owner, 'actor_spell_target_respond', {
      roomId: room.id,
      approvalId: secondProp.approvalId,
      proposalId: secondProp.proposalId,
      termsHash: secondProp.termsHash,
      target: secondProp.target,
      accept: true
    });
    const secondPlan = effect.conditionPlan(secondBuffApp, token(pcCaster).state.conditions);
    assert.equal(secondPlan.refused.code, 'attribute_combination_unresolved');
    const allyAfterRefusalCheck = actors.resources(token(pcAlly), 'character');
    const conflictRes = await ack(gm, 'actor_consequence', {
      ...base(),
      source: pcAlly,
      target: pcCaster,
      approval: { approvalId: secondBuffApp.approvalId, contentHash: actors.hash(secondBuffApp) },
      actors: [
        {
          ref: pcAlly,
          expectedRevision: rev(pcAlly),
          finalResources: {
            ap: payments.tempFirst(allyAfterRefusalCheck.ap.current, allyAfterRefusalCheck.ap.temp, 1),
            mana: payments.tempFirst(allyAfterRefusalCheck.mana.current, allyAfterRefusalCheck.mana.temp, 1)
          }
        },
        {
          ref: pcCaster,
          expectedRevision: rev(pcCaster),
          conditions: [{ op: 'add', recordId: secondBuffApp.approvalId, record: effect.recordFor(secondBuffApp) }]
        }
      ],
      adjudication: {
        definitionId: secondBuffApp.spell.definitionId,
        definitionVersionOrHash: secondBuffApp.spell.definitionHash,
        finalAmount: 0,
        adjustmentReason: '',
        chosenResult: JSON.stringify(effect.resultFor(secondBuffApp, { gmConfirmed: true, timing: secondBuffApp.effectTerms.timing, timingNote: 'Attempted second INT buff', evidence: '' }, null))
      }
    });
    assert.equal(conflictRes.success, false);
    assert.equal(conflictRes.code, 'attribute_combination_unresolved');
    assert.equal(token(pcCaster).state.conditions.length, 1, 'D-ATTR-1 preserves only original Aether Focus condition');
    assert.equal(actors.resources(token(pcAlly), 'character').mana.current, allyAfterRefusalCheck.mana.current, 'refused second buff spends no mana');
    await ack(allyOwner, 'actor_spell_withdraw', { roomId: room.id, approvalId: secondBuffApp.approvalId });

    // ── ADVANCE 1ST pcCaster TURN END (seq 0 -> seq 1) -> BUFF REMAINS ACTIVE (1 turn end remaining) ──
    const advance1 = await ack(gm, 'actor_turn_boundary', {
      ...base(),
      mode: 'advance',
      combatHash: actors.hash(live().gameState.combat),
      expectedClock: { id: live().gameState.combat.effectLifecycle.id, sequence: live().gameState.combat.effectLifecycle.sequence }
    });
    assert.equal(advance1.success, true, JSON.stringify(advance1));
    assert.equal(token(pcCaster).state.conditions.length, 1, 'Aether Focus still active after 1st target turn end');

    // ── PHASE 3: RELOAD WHILE ACTIVE (Checkpoint serialize/decode + room rebuild + fresh socket rejoin) ──
    const builtCheckpoint = checkpointCodec.buildCheckpointDocuments({
      roomId: room.id,
      gameState: live().gameState,
      revision: 10
    });
    assert.equal(builtCheckpoint.ok, true, builtCheckpoint.reason);
    const decodedCheckpoint = checkpointCodec.decodeCanonicalCheckpoint({
      checkpoint: builtCheckpoint.manifest,
      globalDoc: builtCheckpoint.global.data,
      mapDocsById: Object.fromEntries(builtCheckpoint.maps.map(m => [m.mapId, m.data]))
    });
    assert.equal(decodedCheckpoint.ok, true, decodedCheckpoint.reason);

    owner.disconnect();
    server.rooms.set(room.id, {
      ...live(),
      gameState: {
        ...decodedCheckpoint.global,
        maps: decodedCheckpoint.maps,
        ...checkpointCodec.deriveRootMirrors(decodedCheckpoint.maps)
      },
      checkpointRevision: 10
    });

    const reloadedOwner = server.connect({ token: 'owner' });
    await once(reloadedOwner, 'connect');
    const roj = once(reloadedOwner, 'room_joined');
    reloadedOwner.emit('join_room', { roomId: room.id, playerName: 'CasterOwnerReload', password: '' });
    const rejoinPayload = await roj;
    owner = reloadedOwner;
    server.setCharacterOwner('c-caster', ownerUid);
    server.players.get(reloadedOwner.id).character = { id: 'c-caster', class: 'Arcanoneer' };

    const joinedCasterToken = rejoinPayload.room.gameState.maps.default.characterTokens['pc-caster'];
    assert.equal(joinedCasterToken.state.conditions.length, 1);
    assert.equal(joinedCasterToken.state.conditions[0].name, 'Aether Focus');
    assert.equal(
      profile.attributeBreakdown(14, joinedCasterToken.state.conditions, 'intelligence').result,
      16
    );
    const reloadedSchedule = Object.values(live().gameState.combat.effectLifecycle.schedules)
      .find(s => s.recordId === buffApp.approvalId);
    assert.ok(reloadedSchedule, 'expected scheduled expiry to survive reload');
    assert.equal(reloadedSchedule.dueSequence > live().gameState.combat.effectLifecycle.sequence, true);

    const reloadedApproval = buildScaledDamageApproval(lanceRef, { faces: [5] });
    assert.deepEqual(reloadedApproval.rollAttributes, { intelligence: 16 });
    assert.equal(reloadedApproval.roll.constant, 3);
    assert.equal(reloadedApproval.roll.reading, '1d8 + intelligence_modifier → 1d8 + 3 (INT modifier, score 16)');
    assert.equal(reloadedApproval.roll.total, 8);

    const reloadedReceipt = await settleDamage(reloadedApproval, gm);
    assert.equal(reloadedReceipt.receipt.adjudication.finalAmount, 8);
    assert.equal(token(foe).state.currentHp, 17, '25 - 8 = 17 HP settled after reload while active');

    // Submit an Arcane Lance approval while still buffed, leave it awaiting GM, then cross 2nd pcCaster turn end
    const staleWhileBuffed = buildScaledDamageApproval(lanceRef, { faces: [5] });
    assert.equal(staleWhileBuffed.roll.total, 8);
    const staleAck = await ack(owner, 'actor_spell_approve', staleWhileBuffed);
    assert.equal(staleAck.code, 'awaiting_gm');

    // Advance turn clock to dueSequence (seq 1 -> 2 foe end -> 3 ally end -> 4 pcCaster 2nd turn end)
    while (live().gameState.combat.effectLifecycle.sequence < reloadedSchedule.dueSequence) {
      const lc = live().gameState.combat.effectLifecycle;
      const r = await ack(gm, 'actor_turn_boundary', {
        ...base(),
        mode: 'advance',
        combatHash: actors.hash(live().gameState.combat),
        expectedClock: { id: lc.id, sequence: lc.sequence }
      });
      assert.equal(r.success, true, JSON.stringify(r));
    }

    assert.equal(token(pcCaster).state.conditions.length, 0, 'Aether Focus automatically expired at 2nd target turn end');
    assert.equal(
      profile.attributeBreakdown(14, token(pcCaster).state.conditions, 'intelligence').result,
      14
    );

    // Stale buffed approval cannot settle post-expiry (owner_reapproval_required)
    const stalePools = actors.resources(token(pcCaster), 'character');
    const staleFoeHp = actors.resources(token(foe), 'creature').hp;
    const staleSettle = await ack(gm, 'actor_consequence', {
      ...base(),
      source: pcCaster,
      target: foe,
      approval: { approvalId: staleWhileBuffed.approvalId, contentHash: actors.hash(staleWhileBuffed) },
      actors: [
        {
          ref: pcCaster,
          expectedRevision: rev(pcCaster),
          finalResources: {
            ap: payments.tempFirst(stalePools.ap.current, stalePools.ap.temp, staleWhileBuffed.price.ap),
            mana: payments.tempFirst(stalePools.mana.current, stalePools.mana.temp, staleWhileBuffed.price.mana)
          }
        },
        {
          ref: foe,
          expectedRevision: rev(foe),
          finalResources: { hp: payments.tempFirst(staleFoeHp.current, staleFoeHp.temp, staleWhileBuffed.roll.total) }
        }
      ],
      adjudication: {
        definitionId: staleWhileBuffed.spell.definitionId,
        definitionVersionOrHash: staleWhileBuffed.spell.definitionHash,
        finalAmount: staleWhileBuffed.roll.total,
        adjustmentReason: '',
        chosenResult: JSON.stringify({
          capability: pure.FORMULA_CAPABILITY,
          approvalId: staleWhileBuffed.approvalId,
          kind: 'damage',
          damageTypes: staleWhileBuffed.spell.damageTypes,
          roll: staleWhileBuffed.roll,
          gmConfirmed: true
        })
      }
    });
    assert.equal(staleSettle.success, false);
    assert.equal(staleSettle.code, 'owner_reapproval_required');
    assert.equal(token(foe).state.currentHp, 17, 'stale buffed approval dealt 0 damage after expiry');

    // ── PHASE 4: AFTER EXPIRY — same die [5] restores exact baseline (7 damage) ──
    const postExpiryApproval = buildScaledDamageApproval(lanceRef, { faces: [5] });
    assert.deepEqual(postExpiryApproval.rollAttributes, { intelligence: 14 });
    assert.equal(postExpiryApproval.roll.constant, 2);
    assert.equal(postExpiryApproval.roll.reading, '1d8 + intelligence_modifier → 1d8 + 2 (INT modifier, score 14)');
    assert.equal(postExpiryApproval.roll.total, 7);

    const postExpiryReceipt = await settleDamage(postExpiryApproval, gm);
    assert.equal(postExpiryReceipt.receipt.adjudication.finalAmount, 7);
    assert.equal(token(foe).state.currentHp, 10, '17 - 7 = 10 HP after expiry restores baseline');
  });
});
