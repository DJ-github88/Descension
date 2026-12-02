/**
 * MYTHRILL A39 — Talent and Heritage Signed Ability Grants (production stack)
 *
 * Verifies:
 * 1. A22 + A25 client projection & secondary token attachment guards for talents,
 *    primarySpecialization, and ancestry.
 * 2. Exact Wizard execution paths (`authored-immediate:v1`, `authored-immediate:v2`,
 *    `authored-effect:v1`, primary-pc-healing target consent, Devotion/MusicalNotes)
 *    for all 8 signed grants (4 talent + 4 heritage).
 * 3. Selection sensitivity (learned rank, prerequisites, ancestry picks & legacy null),
 *    fail-closed unsupported rank refusal, and commit-stage `grant_eligibility_changed`
 *    with zero AP/mana/class-resource/HP/condition mutation.
 * 4. Canonical checkpoint serialization and socket reconnect continuity.
 */
const assert = require('assert/strict');
const { randomUUID: uuid } = require('crypto');
const { createProductionStackServer } = require('./helpers/productionStackServer');
const { FirebaseBatchWriter } = require('../services/syncService');
const codec = require('../services/roomCheckpoint');
const actors = require('../services/actorConsequences');
const payments = require('../services/spellPayments');
const relationships = require('../services/actorRelationships');
const roomAccess = require('../services/roomAccessService');
const grantRuntime = require('../shared/services/grantAbilityRuntime');
const pure = require('../shared/services/authoredAbility');
const effect = require('../shared/services/authoredEffect');

const ack = (client, event, payload) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`ack timeout: ${event}`)), 5000);
  client.emit(event, payload, result => { clearTimeout(timer); resolve(result); });
});
const once = (client, event) => new Promise(resolve => client.once(event, resolve));

describe('A39 Talent & Heritage Signed Grants (registered production stack)', function() {
  this.timeout(25000);

  describe('A22 + A25 projection & secondary token rejection', () => {
    it('projects bounded learned talents & primarySpecialization cleanly and strips invalid/URL payloads', () => {
      const projected = roomAccess.projectCharacterForClient({
        id: 'martyr-1',
        name: 'Seraphine',
        class: 'Martyr',
        primarySpecialization: 'zealot',
        talents: {
          zl_t1_sols_judgment: 2,
          rdm_t1_lay_on_hands: 1,
          bad_zero: 0,
          bad_neg: -1,
          bad_nested: { rank: 2 },
          bad_url: 'https://evil.example/payload',
          bad_high: 99
        },
        ancestry: null
      });
      assert.equal(projected.primarySpecialization, 'zealot');
      assert.deepEqual(projected.talents, {
        zl_t1_sols_judgment: 2,
        rdm_t1_lay_on_hands: 1
      });
      assert.equal(projected.ancestry, null);

      const resetProjected = roomAccess.projectCharacterForClient({
        id: 'martyr-1',
        class: 'Martyr',
        talents: {}
      });
      assert.deepEqual(resetProjected.talents, {});
    });

    it('rejects talents and primarySpecialization writes targeting a secondary token with secondary_attachment', async() => {
      const writer = new FirebaseBatchWriter(60000, 50, { shouldPersist: () => true, persist: async() => ({ outcome: 'confirmed' }) });
      const server = createProductionStackServer({ firebaseBatchWriter: writer });
      await server.start();
      const gmUid = server.nextUserId();
      const ownerUid = server.nextUserId();
      server.registerAuthToken('gm', gmUid);
      server.registerAuthToken('owner', ownerUid);

      for (const event of ['actor_bind', 'actor_snapshot', 'actor_consequence']) {
        server.setEventLimits(event, { maxPerMinute: 20000, maxPerSecond: 20000 });
      }
      const gm = server.connect({ token: 'gm' });
      await once(gm, 'connect');
      const room = await server.seedRoom(gm.id, { gmUserId: gmUid, persistentRoomId: uuid() });

      const owner = server.connect({ token: 'owner' });
      await once(owner, 'connect');
      const joined = once(owner, 'room_joined');
      owner.emit('join_room', { roomId: room.id, playerName: 'Owner', password: '' });
      await joined;
      server.setCharacterOwner('sera', ownerUid);
      server.players.get(owner.id).character = { id: 'sera', class: 'Martyr' };

      const map = room.gameState.maps.default;
      const primary = {
        id: 'pc-primary',
        ownerUserId: ownerUid,
        character: {
          id: 'sera',
          name: 'Seraphine',
          class: 'Martyr',
          talents: { zl_t1_sols_judgment: 1 },
          health: { current: 20, max: 20 },
          mana: { current: 10, max: 10 },
          actionPoints: { current: 4, max: 4 }
        },
        state: { conditions: [] }
      };
      const secondary = {
        id: 'pc-secondary',
        ownerUserId: ownerUid,
        character: {
          id: 'sera',
          name: 'Seraphine Mirror',
          class: 'Martyr',
          health: { current: 20, max: 20 },
          mana: { current: 10, max: 10 },
          actionPoints: { current: 4, max: 4 }
        },
        state: { conditions: [] }
      };
      map.characterTokens['pc-primary'] = primary;
      map.characterTokens['pc-secondary'] = secondary;

      const pRef = (await ack(gm, 'actor_bind', {
        roomId: room.id,
        ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'pc-primary', ownerUid, characterId: 'sera' },
        snapshotHash: actors.hash(primary)
      })).ref;
      assert.ok(pRef);
      const secRes = await ack(gm, 'actor_bind', {
        roomId: room.id,
        ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'pc-secondary', ownerUid, characterId: 'sera' },
        snapshotHash: actors.hash(secondary),
        replacePrimaryRef: pRef
      });
      assert.equal(secRes.success, true, JSON.stringify(secRes));

      const before = actors.clone(room.gameState);
      const deniedTalents = await ack(owner, 'character_token_updated', {
        roomId: room.id,
        mapId: 'default',
        tokenId: 'pc-primary',
        character: { id: 'sera', talents: { zl_t1_sols_judgment: 2 } }
      });
      assert.equal(deniedTalents.success, false);
      assert.equal(deniedTalents.code, 'secondary_attachment');

      const deniedSpec = await ack(owner, 'character_token_updated', {
        roomId: room.id,
        mapId: 'default',
        tokenId: 'pc-primary',
        character: { id: 'sera', primarySpecialization: 'zealot' }
      });
      assert.equal(deniedSpec.success, false);
      assert.equal(deniedSpec.code, 'secondary_attachment');
      assert.deepEqual(room.gameState, before);

      owner.disconnect();
      gm.disconnect();
      writer.stop?.();
      await server.stop();
    });
  });

  describe('Wizard-path execution, rechecks, and reconnect across all 8 signed grants', () => {
    let server, writer, gm, owner, ally, gmUid, ownerUid, allyUid, room, clients;

    beforeEach(async() => {
      writer = new FirebaseBatchWriter(60000, 50, { shouldPersist: () => true, persist: async() => ({ outcome: 'confirmed' }) });
      server = createProductionStackServer({ firebaseBatchWriter: writer });
      await server.start();
      clients = [];

      for (const event of [
        'actor_bind', 'actor_snapshot', 'actor_consequence',
        'actor_spell_approve', 'actor_spell_withdraw', 'actor_spell_decline',
        'actor_spell_target_designate', 'actor_spell_target_respond',
        'actor_spell_list', 'actor_relationship_set', 'actor_recovery',
        'actor_turn_boundary', 'combat_started', 'combat_ended',
        'character_updated', 'character_token_updated', 'request_room_checkpoint'
      ]) {
        server.setEventLimits(event, { maxPerMinute: 20000, maxPerSecond: 20000 });
      }

      gmUid = server.nextUserId();
      ownerUid = server.nextUserId();
      allyUid = server.nextUserId();
      server.registerAuthToken('gm', gmUid);
      server.registerAuthToken('owner', ownerUid);
      server.registerAuthToken('ally', allyUid);

      gm = server.connect({ token: 'gm' });
      clients.push(gm);
      await once(gm, 'connect');
      room = await server.seedRoom(gm.id, { gmUserId: gmUid, persistentRoomId: uuid() });

      for (const [tok, name] of [['owner', 'Owner'], ['ally', 'Ally']]) {
        const c = server.connect({ token: tok });
        clients.push(c);
        await once(c, 'connect');
        const joined = once(c, 'room_joined');
        c.emit('join_room', { roomId: room.id, playerName: name, password: '' });
        await joined;
        if (tok === 'owner') {owner = c;}
        else {ally = c;}
      }
    });

    afterEach(async() => {
      for (const c of clients) {c.disconnect();}
      writer.stop?.();
      await server.stop();
    });

    const live = () => server.rooms.get(room.id);
    const token = ref => actors.locate(live(), ref).token;
    const rev = ref => actors.locate(live(), ref).contract.revision;
    const projected = ref => roomAccess.projectTokenForClient(token(ref));

    async function bindPc(id, tokenId, uid, charObj) {
      server.setCharacterOwner(charObj.id, uid);
      const sock = uid === ownerUid ? owner : ally;
      server.players.get(sock.id).character = { id: charObj.id, class: charObj.class };
      const t = { id: tokenId, ownerUserId: uid, character: charObj, state: { conditions: [] } };
      live().gameState.maps.default.characterTokens[tokenId] = t;
      const res = await ack(gm, 'actor_bind', {
        roomId: room.id,
        ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId, ownerUid: uid, characterId: charObj.id },
        snapshotHash: actors.hash(t)
      });
      assert.equal(res.success, true, JSON.stringify(res));
      return res.ref;
    }

    async function bindFoe(tokenId = 'foe') {
      const f = {
        id: tokenId,
        creatureId: 'slag_dummy',
        stats: { maxHp: 80, maxMana: 20, maxAP: 4, speed: 30 },
        state: { currentHp: 60, tempHealth: 0, currentMana: 0, tempMana: 0, currentActionPoints: 2, tempActionPoints: 0, conditions: [] }
      };
      live().gameState.maps.default.tokens[tokenId] = f;
      const res = await ack(gm, 'actor_bind', {
        roomId: room.id,
        ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId },
        snapshotHash: actors.hash(f)
      });
      assert.equal(res.success, true, JSON.stringify(res));
      return res.ref;
    }

    async function syncClassHome(pcRef, client, domain, value) {
      const r = await ack(client, 'actor_consequence', {
        version: 1,
        roomId: room.id,
        commandId: uuid(),
        actionEpoch: actors.epoch(live()),
        baseCommitSequence: actors.ledger(live()).commitSequence,
        actors: [{
          ref: pcRef,
          expectedRevision: rev(pcRef),
          classPayment: { mode: 'sync', before: null, after: { domain, value } }
        }]
      });
      assert.equal(r.success, true, JSON.stringify(r));
    }

    function buildGrantApproval(grantId, sourceRef, targetRef, { faces = [4], classPayment = null } = {}) {
      const src = token(sourceRef);
      const resolved = grantRuntime.resolveGrantEntryForCharacter(grantId, {
        roomId: room.id,
        character: src.character,
        stage: 'approval'
      });
      assert.equal(resolved.ok, true, JSON.stringify(resolved));
      const { entry } = resolved;
      const d = entry.canonicalDefinition;
      const desc = entry.descriptor;
      const defId = pure.actionId(entry.definitionRef);
      const defHash = `${desc.capabilityId}/${entry.definitionRef.definitionHash}`;

      if (desc.capabilityId === pure.EFFECT_CAPABILITY) {
        const direct = d.effects.direct;
        const r = pure.readFormula(direct.formula);
        return {
          version: 1,
          roomId: room.id,
          approvalId: uuid(),
          actionEpoch: actors.epoch(live()),
          baseCommitSequence: actors.ledger(live()).commitSequence,
          source: sourceRef,
          target: targetRef,
          spell: { definitionId: defId, definitionHash: defHash, name: d.name, kind: 'effect', damageTypes: direct.damageTypes || [] },
          roll: { mode: 'physical', dice: [{ sides: r.dice[0].sides, faces }], constant: r.constant, reading: r.reading, total: faces.reduce((a, b) => a + b, r.constant) },
          price: desc.price,
          classPayment,
          effectTerms: effect.termsFor(d)
        };
      }

      if (desc.capabilityId === pure.FORMULA_CAPABILITY) {
        const attrs = src.character.stats || {};
        const names = pure.formulaAttributes(d.effect.formula);
        const rollAttrs = Object.fromEntries(names.map(n => [n, attrs[n] ?? 10]));
        const r = pure.readScaledFormula(d.effect.formula, rollAttrs);
        const proj = projected(sourceRef);
        return {
          version: 1,
          roomId: room.id,
          approvalId: uuid(),
          actionEpoch: actors.epoch(live()),
          baseCommitSequence: actors.ledger(live()).commitSequence,
          source: sourceRef,
          target: targetRef,
          spell: { definitionId: defId, definitionHash: defHash, name: d.name, kind: d.effect.kind, damageTypes: d.effect.damageTypes || [] },
          roll: { mode: 'physical', dice: [{ sides: r.dice[0].sides, faces }], constant: r.constant, reading: r.reading, total: faces.reduce((a, b) => a + b, r.constant) },
          rollAttributes: rollAttrs,
          formulaSourceRevision: src.state.actorContract.revision,
          formulaSourceHash: actors.hash({ character: proj.character, conditions: proj.state?.conditions || [] }),
          price: desc.price,
          classPayment
        };
      }

      const r = pure.readFormula(d.effect.formula);
      return {
        version: 1,
        roomId: room.id,
        approvalId: uuid(),
        actionEpoch: actors.epoch(live()),
        baseCommitSequence: actors.ledger(live()).commitSequence,
        source: sourceRef,
        target: targetRef,
        spell: { definitionId: defId, definitionHash: defHash, name: d.name, kind: d.effect.kind, damageTypes: d.effect.damageTypes || [] },
        roll: { mode: 'physical', dice: [{ sides: r.dice[0].sides, faces }], constant: r.constant, reading: r.reading, total: faces.reduce((a, b) => a + b, r.constant) },
        price: desc.price,
        classPayment: null
      };
    }

    function buildCommandForApproval(approval, contentHash, amountOverride = null) {
      const src = token(approval.source);
      const tgt = token(approval.target);
      const pools = actors.resources(src, 'character');
      const finalRes = {};
      if (approval.price.ap > 0) {finalRes.ap = payments.tempFirst(pools.ap.current, pools.ap.temp, approval.price.ap);}
      if (approval.price.mana > 0) {finalRes.mana = payments.tempFirst(pools.mana.current, pools.mana.temp, approval.price.mana);}
      if (!Object.keys(finalRes).length) {finalRes.ap = payments.tempFirst(pools.ap.current, pools.ap.temp, 0);}

      const srcEntry = {
        ref: approval.source,
        expectedRevision: rev(approval.source),
        finalResources: finalRes,
        ...(approval.classPayment ? { classPayment: { mode: 'spell', domain: approval.classPayment.domain, approvalHash: contentHash } } : {})
      };

      const total = amountOverride ?? approval.roll.total;
      const targetHp = actors.resources(tgt, approval.target.kind).hp;

      if (approval.effectTerms) {
        const hpAfter = {
          current: Math.max(0, targetHp.current - Math.max(0, total - targetHp.temp)),
          temp: Math.max(0, targetHp.temp - total)
        };
        const resolved = { gmConfirmed: true, timing: approval.effectTerms.timing, timingNote: 'GM ruling: exact target in range', evidence: 'GM table check' };
        const plan = effect.conditionPlan(approval, tgt.state.conditions || []);
        return {
          version: 1,
          roomId: room.id,
          commandId: uuid(),
          actionEpoch: actors.epoch(live()),
          baseCommitSequence: actors.ledger(live()).commitSequence,
          source: approval.source,
          target: approval.target,
          approval: { approvalId: approval.approvalId, contentHash },
          actors: [
            srcEntry,
            {
              ref: approval.target,
              expectedRevision: rev(approval.target),
              finalResources: { hp: hpAfter },
              conditions: plan.ops || [{ op: 'add', recordId: approval.approvalId, record: effect.recordFor(approval) }]
            }
          ],
          adjudication: {
            definitionId: approval.spell.definitionId,
            definitionVersionOrHash: approval.spell.definitionHash,
            finalAmount: total,
            adjustmentReason: '',
            chosenResult: JSON.stringify(effect.resultFor(approval, resolved, plan.combination || null))
          }
        };
      }

      const hpAfter = approval.spell.kind === 'healing'
        ? { current: Math.min(targetHp.max, targetHp.current + total), temp: targetHp.temp }
        : { current: Math.max(0, targetHp.current - Math.max(0, total - targetHp.temp)), temp: Math.max(0, targetHp.temp - total) };

      const capability = String(approval.spell.definitionHash || '').split('/')[0] || 'p9-spell:v1';
      return {
        version: 1,
        roomId: room.id,
        commandId: uuid(),
        actionEpoch: actors.epoch(live()),
        baseCommitSequence: actors.ledger(live()).commitSequence,
        source: approval.source,
        target: approval.target,
        approval: { approvalId: approval.approvalId, contentHash },
        actors: [
          srcEntry,
          { ref: approval.target, expectedRevision: rev(approval.target), finalResources: { hp: hpAfter } }
        ],
        adjudication: {
          definitionId: approval.spell.definitionId,
          definitionVersionOrHash: approval.spell.definitionHash,
          finalAmount: total,
          adjustmentReason: '',
          chosenResult: JSON.stringify({
            capability,
            approvalId: approval.approvalId,
            roll: approval.roll,
            kind: approval.spell.kind,
            damageTypes: approval.spell.damageTypes,
            gmConfirmed: true,
            ...(approval.spell.kind === 'healing' && approval.target.kind === 'character'
              ? { actualHealing: hpAfter.current - targetHp.current }
              : {})
          })
        }
      };
    }

    it('Sol\'s Judgment (primary talent grant): executes R1 & R2 via authored-immediate:v2 + Devotion, refuses R0/R3, and blocks stale pending rank shift cleanly', async() => {
      const pcRef = await bindPc('sera', 'pc-sera', ownerUid, {
        id: 'sera',
        name: 'Seraphine',
        class: 'Martyr',
        primarySpecialization: 'zealot',
        stats: { spirit: 14 },
        talents: {},
        health: { current: 30, max: 30 },
        mana: { current: 20, max: 20 },
        actionPoints: { current: 5, max: 5 },
        tempHealth: 0,
        tempMana: 0,
        tempActionPoints: 0,
        classResource: { type: 'devotionGauge', current: 3, max: 6 }
      });
      const foeRef = await bindFoe();
      await ack(gm, 'actor_relationship_set', {
        version: 1,
        roomId: room.id,
        commandId: uuid(),
        actionEpoch: actors.epoch(live()),
        baseCommitSequence: actors.ledger(live()).commitSequence,
        pairs: [{ a: pcRef, b: foeRef }],
        value: 'enemy',
        expectedRelationshipRevision: relationships.revision(live())
      });
      const ledger0 = { type: 'devotionGauge', current: 3, max: 6, damage: 0, earnedLevels: 0, spentLevels: 0, bonusLevels: 3 };
      await syncClassHome(pcRef, owner, 'devotionGauge', ledger0);

      // R0 unlearned -> refused before even submitting signed grant entry
      const compiledSolsR1 = grantRuntime.compileGrantEntry(
        grantRuntime.getGrantSpec('talent-spell-zl_t1_sols_judgment'),
        { roomId: room.id, classId: 'martyr', rank: 1 }
      );
      const manualAttempt = {
        version: 1,
        roomId: room.id,
        approvalId: uuid(),
        actionEpoch: actors.epoch(live()),
        baseCommitSequence: actors.ledger(live()).commitSequence,
        source: pcRef,
        target: foeRef,
        spell: {
          definitionId: pure.actionId(compiledSolsR1.definitionRef),
          definitionHash: `${pure.FORMULA_CAPABILITY}/${compiledSolsR1.definitionRef.definitionHash}`,
          name: 'Sol\'s Judgment',
          kind: 'damage',
          damageTypes: ['sacred']
        },
        roll: { mode: 'physical', dice: [{ sides: 8, faces: [5] }], constant: 0, reading: '1d8', total: 5 },
        rollAttributes: {},
        formulaSourceRevision: actors.locate(live(), pcRef).contract.revision,
        formulaSourceHash: actors.hash({ character: projected(pcRef).character, conditions: projected(pcRef).state?.conditions || [] }),
        price: { ap: 1, mana: 0 },
        classPayment: { domain: 'devotionGauge', before: ledger0, after: { ...ledger0, current: 2, spentLevels: 1 }, price: { cost: 1, gain: 0, required: 1 } }
      };
      const beforeR0 = actors.clone(live().gameState);
      const resR0 = await ack(owner, 'actor_spell_approve', manualAttempt);
      assert.equal(resR0.success, false);
      assert.equal(resR0.code, 'grant_not_eligible');
      assert.deepEqual(live().gameState, beforeR0);

      // Learn Rank 1 -> approve + GM accept -> deals 1d8 sacred, spends 1 AP & 1 Devotion
      token(pcRef).character.talents = { zl_t1_sols_judgment: 1 };
      const ledgerR1After = { ...ledger0, current: 2, spentLevels: 1 };
      const appR1 = buildGrantApproval('talent-spell-zl_t1_sols_judgment', pcRef, foeRef, {
        faces: [6],
        classPayment: { domain: 'devotionGauge', before: ledger0, after: ledgerR1After, price: { cost: 1, gain: 0, required: 1 } }
      });
      const regR1 = await ack(owner, 'actor_spell_approve', appR1);
      assert.equal(regR1.code, 'awaiting_gm', JSON.stringify(regR1));
      const cmdR1 = buildCommandForApproval(appR1, regR1.contentHash);
      const accR1 = await ack(gm, 'actor_consequence', cmdR1);
      assert.equal(accR1.success, true, JSON.stringify(accR1));
      assert.equal(token(foeRef).state.currentHp, 54);
      assert.equal(token(pcRef).character.actionPoints.current, 4);
      assert.equal(token(pcRef).state.classPayment.value.current, 2);

      // Rank 1 pending -> upgrade to Rank 2 before GM accept -> commit fails with grant_eligibility_changed & ZERO mutation
      const ledgerPendingBefore = actors.clone(token(pcRef).state.classPayment.value);
      const appPending = buildGrantApproval('talent-spell-zl_t1_sols_judgment', pcRef, foeRef, {
        faces: [5],
        classPayment: { domain: 'devotionGauge', before: ledgerPendingBefore, after: { ...ledgerPendingBefore, current: 1, spentLevels: 2 }, price: { cost: 1, gain: 0, required: 1 } }
      });
      const regPending = await ack(owner, 'actor_spell_approve', appPending);
      assert.equal(regPending.code, 'awaiting_gm');
      const cmdPending = buildCommandForApproval(appPending, regPending.contentHash);

      token(pcRef).character.talents = { zl_t1_sols_judgment: 2 };
      const beforeShift = actors.clone(live().gameState);
      const commitAfterShift = await ack(gm, 'actor_consequence', cmdPending);
      assert.equal(commitAfterShift.success, false);
      assert.equal(commitAfterShift.code, 'grant_eligibility_changed');
      assert.deepEqual(live().gameState, beforeShift);

      // Withdraw the stale pending R1 approval before submitting R2
      const withdrawRes = await ack(owner, 'actor_spell_withdraw', {
        roomId: room.id,
        approvalId: appPending.approvalId,
        approval: appPending
      });
      assert.equal(withdrawRes.success, true, JSON.stringify(withdrawRes));

      // Now prepare & accept Rank 2 (2d6 sacred)
      const appR2 = buildGrantApproval('talent-spell-zl_t1_sols_judgment', pcRef, foeRef, {
        faces: [4, 5],
        classPayment: { domain: 'devotionGauge', before: ledgerPendingBefore, after: { ...ledgerPendingBefore, current: 1, spentLevels: 2 }, price: { cost: 1, gain: 0, required: 1 } }
      });
      const regR2 = await ack(owner, 'actor_spell_approve', appR2);
      assert.equal(regR2.code, 'awaiting_gm', JSON.stringify(regR2));
      const accR2 = await ack(gm, 'actor_consequence', buildCommandForApproval(appR2, regR2.contentHash));
      assert.equal(accR2.success, true, JSON.stringify(accR2));
      assert.equal(token(foeRef).state.currentHp, 45);
      assert.equal(token(pcRef).character.actionPoints.current, 3);
      assert.equal(token(pcRef).state.classPayment.value.current, 1);

      // Rank 3 -> unsupported rank fails closed cleanly
      token(pcRef).character.talents = { zl_t1_sols_judgment: 3 };
      const r3Check = grantRuntime.resolveGrantEntryForCharacter('talent-spell-zl_t1_sols_judgment', {
        roomId: room.id,
        character: token(pcRef).character,
        stage: 'approval'
      });
      assert.equal(r3Check.ok, false);
      assert.equal(r3Check.code, 'grant_rank_unsupported');
    });

    it('Remaining 3 talent grants: Lay on Hands (PC heal + consent), Sacred Mending (prereq + flat +2), Sonic Lance (Minstrel Notes)', async() => {
      // Martyr + Ally Martyr for Lay on Hands & Sacred Mending
      const pcRef = await bindPc('sera', 'pc-sera', ownerUid, {
        id: 'sera',
        name: 'Seraphine',
        class: 'Martyr',
        stats: { spirit: 12 },
        talents: { rdm_t2_cure_wounds: 1 }, // missing prerequisite rdm_t1_lay_on_hands!
        health: { current: 30, max: 30 },
        mana: { current: 20, max: 20 },
        actionPoints: { current: 5, max: 5 },
        tempHealth: 0,
        tempMana: 0,
        tempActionPoints: 0,
        classResource: { type: 'devotionGauge', current: 3, max: 6 }
      });
      const allyRef = await bindPc('elara', 'pc-elara', allyUid, {
        id: 'elara',
        name: 'Elara',
        class: 'Martyr',
        health: { current: 10, max: 30 },
        mana: { current: 10, max: 10 },
        actionPoints: { current: 4, max: 4 },
        tempHealth: 0,
        tempMana: 0,
        tempActionPoints: 0
      });
      const ledger0 = { type: 'devotionGauge', current: 3, max: 6, damage: 0, earnedLevels: 0, spentLevels: 0, bonusLevels: 3 };
      await syncClassHome(pcRef, owner, 'devotionGauge', ledger0);
      await ack(gm, 'actor_relationship_set', {
        version: 1,
        roomId: room.id,
        commandId: uuid(),
        actionEpoch: actors.epoch(live()),
        baseCommitSequence: actors.ledger(live()).commitSequence,
        pairs: [{ a: pcRef, b: allyRef }],
        value: 'ally',
        expectedRelationshipRevision: relationships.revision(live())
      });

      // Prereq missing on client/server check
      assert.equal(
        grantRuntime.resolveGrantEntryForCharacter('talent-spell-rdm_t2_cure_wounds', {
          roomId: room.id,
          character: token(pcRef).character,
          stage: 'approval'
        }).code,
        'grant_not_eligible'
      );

      // Learn prereq rdm_t1_lay_on_hands -> cast Lay on Hands R1 + Sacred Mending R2 (2d6 + 2)
      token(pcRef).character.talents = { rdm_t1_lay_on_hands: 1, rdm_t2_cure_wounds: 2 };
      const l1After = { ...ledger0, current: 2, spentLevels: 1 };
      const appLoh = buildGrantApproval('talent-spell-rdm_t1_lay_on_hands', pcRef, allyRef, {
        faces: [5],
        classPayment: { domain: 'devotionGauge', before: ledger0, after: l1After, price: { cost: 1, gain: 0, required: 1 } }
      });
      const regLoh = await ack(owner, 'actor_spell_approve', appLoh);
      assert.equal(regLoh.code, 'awaiting_gm', JSON.stringify(regLoh));
      const propLoh = payments.targetProposal(payments.get(live(), appLoh.approvalId));
      assert.equal((await ack(ally, 'actor_spell_target_respond', {
        roomId: room.id,
        approvalId: propLoh.approvalId,
        proposalId: propLoh.proposalId,
        termsHash: propLoh.termsHash,
        target: allyRef,
        accept: true
      })).success, true);
      const accLoh = await ack(gm, 'actor_consequence', buildCommandForApproval(appLoh, regLoh.contentHash));
      assert.equal(accLoh.success, true, JSON.stringify(accLoh));
      assert.equal(token(allyRef).character.health.current, 15);

      // Sacred Mending R2: 2d6 + 2, then test prereq drop while pending
      const l2Before = actors.clone(token(pcRef).state.classPayment.value);
      const l2After = { ...l2Before, current: 1, spentLevels: 2 };
      const appCmDrop = buildGrantApproval('talent-spell-rdm_t2_cure_wounds', pcRef, allyRef, {
        faces: [3, 4],
        classPayment: { domain: 'devotionGauge', before: l2Before, after: l2After, price: { cost: 1, gain: 0, required: 1 } }
      });
      assert.equal(appCmDrop.roll.total, 9);
      const regCmDrop = await ack(owner, 'actor_spell_approve', appCmDrop);
      assert.equal(regCmDrop.code, 'awaiting_gm');
      const propCmDrop = payments.targetProposal(payments.get(live(), appCmDrop.approvalId));
      await ack(ally, 'actor_spell_target_respond', {
        roomId: room.id,
        approvalId: propCmDrop.approvalId,
        proposalId: propCmDrop.proposalId,
        termsHash: propCmDrop.termsHash,
        target: allyRef,
        accept: true
      });
      const cmdCmDrop = buildCommandForApproval(appCmDrop, regCmDrop.contentHash);
      delete token(pcRef).character.talents.rdm_t1_lay_on_hands;
      const beforeDrop = actors.clone(live().gameState);
      const resCmDrop = await ack(gm, 'actor_consequence', cmdCmDrop);
      assert.equal(resCmDrop.success, false);
      assert.equal(resCmDrop.code, 'grant_eligibility_changed');
      assert.deepEqual(live().gameState, beforeDrop);

      // Sonic Lance (Minstrel, 2d8 storm, 4 mana, +notes V & I)
      const wrenRef = await bindPc('wren', 'pc-wren', ownerUid, {
        id: 'wren',
        name: 'Wren',
        class: 'Minstrel',
        stats: { spirit: 14, charisma: 14 },
        talents: { cc_t1_sonic_lance: 1 },
        health: { current: 24, max: 24 },
        mana: { current: 12, max: 20 },
        actionPoints: { current: 4, max: 4 },
        tempHealth: 0,
        tempMana: 0,
        tempActionPoints: 0,
        classResource: { type: 'musicalNotes', notes: [0, 0, 0, 0, 0, 0, 0], current: 0, max: 35 }
      });
      const foeRef = await bindFoe('foe2');
      await ack(gm, 'actor_relationship_set', {
        version: 1,
        roomId: room.id,
        commandId: uuid(),
        actionEpoch: actors.epoch(live()),
        baseCommitSequence: actors.ledger(live()).commitSequence,
        pairs: [{ a: wrenRef, b: foeRef }],
        value: 'enemy',
        expectedRelationshipRevision: relationships.revision(live())
      });
      const notesBefore = { type: 'musicalNotes', notes: [0, 0, 0, 0, 0, 0, 0] };
      const notesAfter = { type: 'musicalNotes', notes: [1, 0, 0, 0, 1, 0, 0] };
      await syncClassHome(wrenRef, owner, 'musicalNotes', notesBefore);

      const appSl = buildGrantApproval('talent-spell-cc_t1_sonic_lance', wrenRef, foeRef, {
        faces: [6, 5],
        classPayment: { domain: 'musicalNotes', before: notesBefore, after: notesAfter, price: { costs: [], gains: ['V', 'I'] } }
      });
      const regSl = await ack(owner, 'actor_spell_approve', appSl);
      assert.equal(regSl.code, 'awaiting_gm', JSON.stringify(regSl));
      const accSl = await ack(gm, 'actor_consequence', buildCommandForApproval(appSl, regSl.contentHash));
      assert.equal(accSl.success, true, JSON.stringify(accSl));
      assert.equal(token(foeRef).state.currentHp, 49);
      assert.equal(token(wrenRef).character.mana.current, 8);
      assert.deepEqual(token(wrenRef).state.classPayment.value.notes, [1, 0, 0, 0, 1, 0, 0]);
    });

    it('Slag-Cast (primary heritage grant): executes 1d6 ember + -10 ft target-next-end via authored-effect:v1, refuses non-picks, and blocks pending ancestry shift', async() => {
      const pcRef = await bindPc('fex', 'pc-fex', ownerUid, {
        id: 'fex',
        name: 'Cinder',
        class: 'Pyrofiend',
        race: 'Drall',
        subrace: 'drall_fexric',
        ancestry: null,
        health: { current: 28, max: 28 },
        mana: { current: 10, max: 10 },
        actionPoints: { current: 4, max: 4 },
        tempHealth: 0,
        tempMana: 0,
        tempActionPoints: 0
      });
      const foeRef = await bindFoe();
      assert.equal((await ack(gm, 'combat_started', {
        roomId: room.id,
        turnOrder: [
          { tokenId: pcRef.tokenId, actorRef: pcRef },
          { tokenId: foeRef.tokenId, actorRef: foeRef }
        ],
        currentTurnIndex: 0,
        round: 1
      })).success, true);
      assert.equal((await ack(gm, 'actor_turn_boundary', {
        version: 1,
        roomId: room.id,
        commandId: uuid(),
        actionEpoch: actors.epoch(live()),
        baseCommitSequence: actors.ledger(live()).commitSequence,
        mode: 'adopt',
        combatHash: actors.hash(live().gameState.combat),
        expectedClock: null
      })).success, true);

      // Legacy ancestry: null is NOT eligible for non-legacy Slag-Cast
      assert.equal(
        grantRuntime.resolveGrantEntryForCharacter('drall_slag_cast', {
          roomId: room.id,
          character: token(pcRef).character,
          stage: 'approval'
        }).code,
        'grant_not_eligible'
      );

      // Pick Drall Fexric 'rig' -> approve + GM accept -> 1d6=[4] ember + -10 ft Slag-Cast condition
      token(pcRef).character.ancestry = { heritageId: 'drall_fexric', picks: { flesh: 'drall_iron_flesh', rig: 'drall_slag_cast' } };
      const app = buildGrantApproval('drall_slag_cast', pcRef, foeRef, { faces: [4] });
      const reg = await ack(owner, 'actor_spell_approve', app);
      assert.equal(reg.code, 'awaiting_gm', JSON.stringify(reg));
      const cmd = buildCommandForApproval(app, reg.contentHash);
      const acc = await ack(gm, 'actor_consequence', cmd);
      assert.equal(acc.success, true, JSON.stringify(acc));
      assert.equal(token(foeRef).state.currentHp, 56);
      const cond = token(foeRef).state.conditions.find(c => c.name === 'Slag-Cast');
      assert.ok(cond, 'expected Slag-Cast movement condition on target');
      assert.equal(cond.effects.movementSpeed, -10);

      // Pending Slag-Cast refused with zero mutation when ancestry drops 'rig' before GM confirm
      const app2 = buildGrantApproval('drall_slag_cast', pcRef, foeRef, { faces: [5] });
      const reg2 = await ack(owner, 'actor_spell_approve', app2);
      assert.equal(reg2.code, 'awaiting_gm');
      const cmd2 = buildCommandForApproval(app2, reg2.contentHash);
      token(pcRef).character.ancestry = { heritageId: 'drall_fexric', picks: { flesh: 'drall_iron_flesh', rig: 'drall_spark_vent' } };
      const beforeShift = actors.clone(live().gameState);
      const commit2 = await ack(gm, 'actor_consequence', cmd2);
      assert.equal(commit2.success, false);
      assert.equal(commit2.code, 'grant_eligibility_changed');
      assert.deepEqual(live().gameState, beforeShift);
    });

    it('Remaining 3 heritage grants + checkpoint/reconnect continuity', async() => {
      // 1. Tethered Mimir legacy null + Glass-Shard Volley (1d4 + agility storm)
      const mimirRef = await bindPc('mimir-1', 'pc-mimir', ownerUid, {
        id: 'mimir-1',
        name: 'Talia',
        class: 'Spellguard',
        race: 'Mimir',
        subrace: 'tethered_mimir',
        ancestry: null, // legacy-eligible
        stats: { agility: 16 },
        health: { current: 24, max: 24 },
        mana: { current: 10, max: 10 },
        actionPoints: { current: 4, max: 4 },
        tempHealth: 0,
        tempMana: 0,
        tempActionPoints: 0
      });
      const foeRef = await bindFoe();
      await ack(gm, 'actor_relationship_set', {
        version: 1,
        roomId: room.id,
        commandId: uuid(),
        actionEpoch: actors.epoch(live()),
        baseCommitSequence: actors.ledger(live()).commitSequence,
        pairs: [{ a: mimirRef, b: foeRef }],
        value: 'enemy',
        expectedRelationshipRevision: relationships.revision(live())
      });
      const appVolley = buildGrantApproval('glass_shard_volley_mistwoven', mimirRef, foeRef, { faces: [3] });
      assert.equal(appVolley.roll.total, 3 + 16);
      const regVolley = await ack(owner, 'actor_spell_approve', appVolley);
      assert.equal(regVolley.code, 'awaiting_gm', JSON.stringify(regVolley));
      assert.equal((await ack(gm, 'actor_consequence', buildCommandForApproval(appVolley, regVolley.contentHash))).success, true);
      assert.equal(token(foeRef).state.currentHp, 41);

      // 2. Clean Vreken Crypt-Pulse (1d8 + spirit ally PC heal)
      const vrekenRef = await bindPc('vrek-1', 'pc-vrek', ownerUid, {
        id: 'vrek-1',
        name: 'Oren',
        class: 'Lichborne',
        race: 'Vreken',
        subrace: 'clean_vreken',
        ancestry: { heritageId: 'clean_vreken', picks: { bone: 'vreken_fungal_bone', song: 'crypt_pulse_clean' } },
        stats: { spirit: 14 },
        health: { current: 24, max: 24 },
        mana: { current: 10, max: 10 },
        actionPoints: { current: 4, max: 4 },
        tempHealth: 0,
        tempMana: 0,
        tempActionPoints: 0
      });
      const allyRef = await bindPc('ally-1', 'pc-ally', allyUid, {
        id: 'ally-1',
        name: 'Bram',
        class: 'Martyr',
        health: { current: 12, max: 30 },
        mana: { current: 10, max: 10 },
        actionPoints: { current: 4, max: 4 },
        tempHealth: 0,
        tempMana: 0,
        tempActionPoints: 0
      });
      await ack(gm, 'actor_relationship_set', {
        version: 1,
        roomId: room.id,
        commandId: uuid(),
        actionEpoch: actors.epoch(live()),
        baseCommitSequence: actors.ledger(live()).commitSequence,
        pairs: [{ a: vrekenRef, b: allyRef }],
        value: 'ally',
        expectedRelationshipRevision: relationships.revision(live())
      });
      const appPulse = buildGrantApproval('crypt_pulse_clean', vrekenRef, allyRef, { faces: [5] });
      assert.equal(appPulse.roll.total, 5 + 14);
      const regPulse = await ack(owner, 'actor_spell_approve', appPulse);
      assert.equal(regPulse.code, 'awaiting_gm', JSON.stringify(regPulse));
      const propPulse = payments.targetProposal(payments.get(live(), appPulse.approvalId));
      await ack(ally, 'actor_spell_target_respond', {
        roomId: room.id,
        approvalId: propPulse.approvalId,
        proposalId: propPulse.proposalId,
        termsHash: propPulse.termsHash,
        target: allyRef,
        accept: true
      });
      assert.equal((await ack(gm, 'actor_consequence', buildCommandForApproval(appPulse, regPulse.contentHash))).success, true);
      assert.equal(token(allyRef).character.health.current, 30);

      // 3. Velun Neth Pact-Flame (2d6 wyrd via authored-immediate:v1) + talent sync + checkpoint + reconnect
      const velunChar = {
        id: 'velun-1',
        name: 'Nethra',
        class: 'Martyr',
        race: 'Velun',
        subrace: 'velun_neth',
        primarySpecialization: 'zealot',
        talents: { zl_t1_sols_judgment: 1 },
        ancestry: { heritageId: 'velun_neth', picks: { brand: 'velun_oath_brand', flame: 'pact_flame_velun' } },
        health: { current: 24, max: 24 },
        mana: { current: 10, max: 10 },
        actionPoints: { current: 4, max: 4 },
        tempHealth: 0,
        tempMana: 0,
        tempActionPoints: 0
      };
      const velunRef = await bindPc('velun-1', 'pc-velun', ownerUid, velunChar);
      await ack(gm, 'actor_relationship_set', {
        version: 1,
        roomId: room.id,
        commandId: uuid(),
        actionEpoch: actors.epoch(live()),
        baseCommitSequence: actors.ledger(live()).commitSequence,
        pairs: [{ a: velunRef, b: foeRef }],
        value: 'enemy',
        expectedRelationshipRevision: relationships.revision(live())
      });
      const appFlame = buildGrantApproval('pact_flame_velun', velunRef, foeRef, { faces: [5, 4] });
      assert.equal(appFlame.roll.total, 9);
      const regFlame = await ack(owner, 'actor_spell_approve', appFlame);
      assert.equal(regFlame.code, 'awaiting_gm', JSON.stringify(regFlame));
      assert.equal((await ack(gm, 'actor_consequence', buildCommandForApproval(appFlame, regFlame.contentHash))).success, true);
      assert.equal(token(foeRef).state.currentHp, 32);

      // Canonical checkpoint round-trip preserves talents, primarySpecialization & ancestry
      const built = codec.buildCheckpointDocuments({
        roomId: room.id,
        revision: 1,
        gameState: live().gameState,
        provenance: { source: 'test' }
      });
      assert.equal(built.ok, true, JSON.stringify(built));
      const mapDocsById = Object.fromEntries(built.maps.map(d => [d.mapId, d.data]));
      const decoded = codec.decodeCanonicalCheckpoint({
        checkpoint: built.manifest,
        globalDoc: built.global.data,
        mapDocsById
      });
      assert.equal(decoded.ok, true, JSON.stringify(decoded));
      const restored = codec.hydrateSnapshotToGameState(decoded);
      const restoredChar = restored.maps.default.characterTokens['pc-velun'].character;
      assert.deepEqual(restoredChar.talents, { zl_t1_sols_judgment: 1 });
      assert.equal(restoredChar.primarySpecialization, 'zealot');
      assert.deepEqual(restoredChar.ancestry, { heritageId: 'velun_neth', picks: { brand: 'velun_oath_brand', flame: 'pact_flame_velun' } });

      // Simulate reconnect + actor_snapshot preserving talents, primarySpecialization & ancestry
      owner.disconnect();
      const reconnected = server.connect({ token: 'owner' });
      clients.push(reconnected);
      await once(reconnected, 'connect');
      const rejoined = once(reconnected, 'room_joined');
      reconnected.emit('join_room', { roomId: room.id, playerName: 'Nethra', password: '' });
      await rejoined;
      const snapPost = await ack(reconnected, 'actor_snapshot', { roomId: room.id });
      assert.equal(snapPost.success, true);
      const joinedTok = snapPost.maps.default.characterTokens['pc-velun'];
      assert.deepEqual(joinedTok.character.talents, { zl_t1_sols_judgment: 1 });
      assert.equal(joinedTok.character.primarySpecialization, 'zealot');
      assert.deepEqual(joinedTok.character.ancestry, { heritageId: 'velun_neth', picks: { brand: 'velun_oath_brand', flame: 'pact_flame_velun' } });

      // Cast Pact-Flame again after reconnect!
      const appPostReconnect = buildGrantApproval('pact_flame_velun', velunRef, foeRef, { faces: [6, 6] });
      const regPost = await ack(reconnected, 'actor_spell_approve', appPostReconnect);
      assert.equal(regPost.code, 'awaiting_gm', JSON.stringify(regPost));
      assert.equal((await ack(gm, 'actor_consequence', buildCommandForApproval(appPostReconnect, regPost.contentHash))).success, true);
      assert.equal(token(foeRef).state.currentHp, 20);
    });
  });
});
