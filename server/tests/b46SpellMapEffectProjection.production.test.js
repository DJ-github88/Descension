const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createProductionStackServer } = require('./helpers/productionStackServer');
const actors = require('../services/actorConsequences');
const access = require('../services/roomAccessService');
const sharedConditionProfile = require('../shared/services/sharedConditionProfile');
const p9Defs = require('../shared/data/p9AbilityDefinitions.json');

const arcEntry = p9Defs.entries.find((entry) => entry.definitionId === 'arc_spark_bolt');
assert.ok(arcEntry, 'arc_spark_bolt definition must exist in p9AbilityDefinitions.json');

const spheres = (list) => ({ type: 'elementalSpheres', spheres: list });

const connected = (socket, timeoutMs = 12000) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('timeout waiting for connect')), timeoutMs);
  socket.once('connect', () => { clearTimeout(timer); resolve(); });
  socket.once('connect_error', (err) => { clearTimeout(timer); reject(err); });
});

const ack = (socket, event, payload, timeoutMs = 4000) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`ack timeout for "${event}"`)), timeoutMs);
  socket.emit(event, payload, (response) => { clearTimeout(timer); resolve(response); });
});

function makeRollForEntry(entry) {
  const dice = entry.dice.map((group) => ({ sides: group.sides, faces: Array.from({ length: group.count }, () => group.sides) }));
  const diceLabel = entry.dice.map((group) => `${group.count}d${group.sides}`).join(' + ');
  const diceTotal = dice.reduce((sum, group) => sum + group.faces.reduce((s, face) => s + face, 0), 0);
  if (entry.constantRule === 'intelligence_div_4') {
    const constant = 2;
    return {
      mode: 'digital',
      dice,
      constant,
      total: diceTotal + constant,
      reading: `${diceLabel} + intelligence/4 → ${diceLabel} + ${constant} (INT 8 ÷ 4, rounded down)`
    };
  }
  if (entry.constantRule === 'spirit_score') {
    const constant = 2;
    return {
      mode: 'digital',
      dice,
      constant,
      total: diceTotal + constant,
      reading: `${diceLabel} + spirit → ${diceLabel} + ${constant} (SPI score)`
    };
  }
  return { mode: 'digital', dice, constant: 0, total: diceTotal, reading: diceLabel };
}

describe('B46 settled spell map effect server projection & privacy', function () {
  this.timeout(25000);
  let server;
  let gmClient;
  let ownerClient;
  let observerClient;
  let gmUid;
  let ownerUid;
  let observerUid;
  let room;
  let pcRef;
  let foeRef;
  let hiddenFoeRef;

  const gmEvents = [];
  const ownerEvents = [];
  const observerEvents = [];

  const liveRoom = () => server.rooms.get(room.id);
  const revisionOf = (ref) => actors.locate(liveRoom(), ref).contract.revision;
  const poolsOf = (ref) => actors.resources(actors.locate(liveRoom(), ref).token, ref.kind);

  function buildInitialGameState() {
    return {
      defaultMapId: 'default',
      maps: {
        default: {
          id: 'default',
          name: 'Arena',
          characterTokens: {
            pc: {
              id: 'pc',
              name: 'Ilse',
              ownerUserId: ownerUid,
              character: {
                id: 'ilse',
                name: 'Ilse',
                class: 'Arcanoneer',
                health: { current: 24, max: 40 },
                mana: { current: 24, max: 30 },
                actionPoints: { current: 4, max: 4 },
                classResource: spheres(['arcane', 'arcane', 'ember', 'arcane', 'ember', 'storm'])
              },
              state: {
                currentHp: 24,
                maxHp: 40,
                currentMana: 24,
                maxMana: 30,
                currentActionPoints: 4,
                maxAP: 4
              }
            }
          },
          tokens: {
            foe: {
              id: 'foe',
              name: 'Ashbound Hound',
              creatureId: 'hound-tpl',
              state: {
                currentHp: 100,
                maxHp: 100,
                currentMana: 0,
                maxMana: 0,
                currentActionPoints: 3,
                maxAP: 3
              }
            },
            hiddenFoe: {
              id: 'hiddenFoe',
              name: 'Veiled Stalker',
              creatureId: 'stalker-tpl',
              hiddenFromPlayers: true,
              state: {
                hiddenFromPlayers: true,
                currentHp: 80,
                maxHp: 80,
                currentMana: 0,
                maxMana: 0,
                currentActionPoints: 3,
                maxAP: 3
              }
            }
          }
        }
      }
    };
  }

  function makeArcApproval({ targetRef, classBefore, classAfter }) {
    const roll = makeRollForEntry(arcEntry);
    return {
      version: 1,
      roomId: room.id,
      approvalId: crypto.randomUUID(),
      actionEpoch: actors.epoch(liveRoom()),
      baseCommitSequence: actors.ledger(liveRoom()).commitSequence,
      source: pcRef,
      target: targetRef,
      spell: {
        definitionId: arcEntry.definitionId,
        definitionHash: arcEntry.definitionHash,
        name: arcEntry.name,
        kind: arcEntry.kind,
        damageTypes: [...arcEntry.damageTypes]
      },
      roll,
      price: { ...arcEntry.price },
      classPayment: {
        domain: arcEntry.paymentDomain,
        before: classBefore,
        after: classAfter,
        price: arcEntry.classPrice
      }
    };
  }

  function makeGmArcCommand({ approval, approvalHash, commandId = crypto.randomUUID() }) {
    const pcPools = poolsOf(pcRef);
    const tgtPools = poolsOf(approval.target);
    const nextHp = Math.max(0, tgtPools.hp.current - approval.roll.total);
    return {
      version: 1,
      roomId: room.id,
      commandId,
      actionEpoch: actors.epoch(liveRoom()),
      baseCommitSequence: actors.ledger(liveRoom()).commitSequence,
      source: pcRef,
      target: approval.target,
      approval: {
        approvalId: approval.approvalId,
        contentHash: approvalHash
      },
      adjudication: {
        definitionId: arcEntry.definitionId,
        definitionVersionOrHash: arcEntry.definitionHash,
        chosenResult: JSON.stringify({
          capability: 'p9-spell:v1',
          approvalId: approval.approvalId,
          kind: arcEntry.kind,
          damageTypes: [...arcEntry.damageTypes],
          spellName: arcEntry.name,
          gmConfirmed: true,
          roll: approval.roll
        }),
        finalAmount: approval.roll.total,
        adjustmentReason: ''
      },
      actors: [
        {
          ref: pcRef,
          expectedRevision: revisionOf(pcRef),
          finalResources: {
            ap: { current: pcPools.ap.current - arcEntry.price.ap, temp: 0 },
            mana: { current: pcPools.mana.current - arcEntry.price.mana, temp: 0 }
          },
          classPayment: {
            mode: 'spell',
            domain: arcEntry.paymentDomain,
            approvalHash
          }
        },
        {
          ref: approval.target,
          expectedRevision: revisionOf(approval.target),
          finalResources: {
            hp: { current: nextHp, temp: 0 }
          }
        }
      ]
    };
  }

  before(async() => {
    server = createProductionStackServer({
      firebaseBatchWriter: {
        write: async() => {},
        flush: async() => {},
        getStatus: () => ({ confirmedRevision: 1 }),
        stop: () => {}
      }
    });
    await server.start();

    gmUid = server.nextUserId('gm');
    ownerUid = server.nextUserId('owner');
    observerUid = server.nextUserId('observer');

    server.registerAuthToken(`tok-${gmUid}`, gmUid);
    server.registerAuthToken(`tok-${ownerUid}`, ownerUid);
    server.registerAuthToken(`tok-${observerUid}`, observerUid);
    server.setCharacterOwner('ilse', ownerUid);

    gmClient = server.connect({ token: `tok-${gmUid}` });
    ownerClient = server.connect({ token: `tok-${ownerUid}` });
    observerClient = server.connect({ token: `tok-${observerUid}` });
    await Promise.all([connected(gmClient), connected(ownerClient), connected(observerClient)]);

    gmClient.on('actor_consequence_accepted', (payload) => gmEvents.push(payload));
    ownerClient.on('actor_consequence_accepted', (payload) => ownerEvents.push(payload));
    observerClient.on('actor_consequence_accepted', (payload) => observerEvents.push(payload));

    room = await server.seedRoom(gmClient.id, {
      name: 'B46 Projection Room',
      gmName: 'GM',
      gmUserId: gmUid,
      members: [ownerUid, observerUid],
      initialGameState: buildInitialGameState()
    });

    const attachPlayer = (id, sock, uid, name) => {
      const record = { id, socketId: sock.id, roomId: room.id, userId: uid, isGM: false, name, currentMapId: 'default' };
      room.players.set(id, record);
      server.players.set(sock.id, record);
      server.io.sockets.sockets.get(sock.id).join(room.id);
    };
    attachPlayer('pl-owner', ownerClient, ownerUid, 'Owner');
    attachPlayer('pl-observer', observerClient, observerUid, 'Observer');

    const map = liveRoom().gameState.maps.default;
    const pcBind = await ack(ownerClient, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'pc', ownerUid, characterId: 'ilse' },
      snapshotHash: actors.hash(map.characterTokens.pc)
    });
    assert.equal(pcBind.success, true, JSON.stringify(pcBind));
    pcRef = pcBind.ref;

    const foeBind = await ack(gmClient, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: 'foe' },
      snapshotHash: actors.hash(map.tokens.foe)
    });
    assert.equal(foeBind.success, true, JSON.stringify(foeBind));
    foeRef = foeBind.ref;

    const hiddenBind = await ack(gmClient, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: 'hiddenFoe' },
      snapshotHash: actors.hash(map.tokens.hiddenFoe)
    });
    assert.equal(hiddenBind.success, true, JSON.stringify(hiddenBind));
    hiddenFoeRef = hiddenBind.ref;

    const syncRes = await ack(ownerClient, 'actor_consequence', {
      version: 1,
      roomId: room.id,
      commandId: crypto.randomUUID(),
      actionEpoch: actors.epoch(liveRoom()),
      baseCommitSequence: actors.ledger(liveRoom()).commitSequence,
      actors: [{
        ref: pcRef,
        expectedRevision: revisionOf(pcRef),
        classPayment: {
          mode: 'sync',
          before: null,
          after: { domain: 'elementalSpheres', value: spheres(['arcane', 'arcane', 'ember', 'arcane']) }
        }
      }]
    });
    assert.equal(syncRes.success, true, JSON.stringify(syncRes));

    await new Promise((resolve) => setTimeout(resolve, 40));
    gmEvents.length = 0;
    ownerEvents.length = 0;
    observerEvents.length = 0;
  });

  after(async() => {
    gmClient?.disconnect();
    ownerClient?.disconnect();
    observerClient?.disconnect();
    if (server) {await server.stop();}
  });

  it('projects live settled arc_spark_bolt to GM, owner, and observer once; command retry does not duplicate', async() => {
    const approval = makeArcApproval({
      targetRef: foeRef,
      classBefore: spheres(['arcane', 'arcane', 'ember', 'arcane']),
      classAfter: spheres(['ember', 'arcane'])
    });
    const registered = await ack(ownerClient, 'actor_spell_approve', approval);
    assert.equal(registered.code, 'awaiting_gm');

    const cmd = makeGmArcCommand({ approval, approvalHash: registered.contentHash });
    const accepted = await ack(gmClient, 'actor_consequence', cmd);
    assert.equal(accepted.success, true, JSON.stringify(accepted));
    assert.equal(accepted.receipt.adjudication.definitionId, 'arc_spark_bolt');
    assert.equal(accepted.receipt.target.tokenId, 'foe');

    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(gmEvents.length, 1);
    assert.equal(ownerEvents.length, 1);
    assert.equal(observerEvents.length, 1);

    for (const ev of [gmEvents[0], ownerEvents[0], observerEvents[0]]) {
      assert.equal(ev.receipt.commandId, cmd.commandId);
      assert.equal(ev.receipt.target.tokenId, 'foe');
      assert.equal(ev.receipt.adjudication.definitionId, 'arc_spark_bolt');
    }

    const ledgerCountBeforeRetry = actors.ledger(liveRoom()).receipts.length;
    const retry = await ack(gmClient, 'actor_consequence', cmd);
    assert.equal(retry.success, true);
    assert.equal(retry.receipt.commitSequence, accepted.receipt.commitSequence);
    assert.equal(actors.ledger(liveRoom()).receipts.length, ledgerCountBeforeRetry);
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(observerEvents.length, 1, 'retry must not emit a duplicate broadcast');
  });

  it('refused cast produces zero broadcasts and zero ledger receipts', async() => {
    const resync = await ack(ownerClient, 'actor_consequence', {
      version: 1,
      roomId: room.id,
      commandId: crypto.randomUUID(),
      actionEpoch: actors.epoch(liveRoom()),
      baseCommitSequence: actors.ledger(liveRoom()).commitSequence,
      actors: [{
        ref: pcRef,
        expectedRevision: revisionOf(pcRef),
        classPayment: {
          mode: 'sync',
          before: { domain: 'elementalSpheres', value: spheres(['ember', 'arcane']) },
          after: { domain: 'elementalSpheres', value: spheres(['ember', 'arcane', 'arcane']) }
        }
      }]
    });
    assert.equal(resync.success, true, JSON.stringify(resync));

    const approvalValid = makeArcApproval({
      targetRef: foeRef,
      classBefore: spheres(['ember', 'arcane', 'arcane']),
      classAfter: spheres(['ember'])
    });
    const registered = await ack(ownerClient, 'actor_spell_approve', approvalValid);
    assert.equal(registered.code, 'awaiting_gm');

    const stunRecord = sharedConditionProfile.makeStunnedRecord(pcRef, crypto.randomUUID(), {
      timing: 'manual',
      sourceOccurrence: 'test:stun'
    });
    const stunAdjudication = {
      definitionId: sharedConditionProfile.STUNNED.definitionId,
      definitionVersionOrHash: sharedConditionProfile.STUNNED.origin
    };
    const applyStun = await ack(gmClient, 'actor_consequence', {
      version: 1,
      roomId: room.id,
      commandId: crypto.randomUUID(),
      actionEpoch: actors.epoch(liveRoom()),
      baseCommitSequence: actors.ledger(liveRoom()).commitSequence,
      adjudication: stunAdjudication,
      actors: [{
        ref: pcRef,
        expectedRevision: revisionOf(pcRef),
        conditions: [{ op: 'add', recordId: stunRecord.recordId, record: stunRecord }]
      }]
    });
    assert.equal(applyStun.success, true, JSON.stringify(applyStun));

    await new Promise((resolve) => setTimeout(resolve, 40));
    const gmAfterSetup = gmEvents.length;
    const obsAfterSetup = observerEvents.length;
    const ledgerAfterSetup = actors.ledger(liveRoom()).receipts.length;

    const cmd = makeGmArcCommand({ approval: approvalValid, approvalHash: registered.contentHash });
    const refused = await ack(gmClient, 'actor_consequence', cmd);
    assert.equal(refused.success, false);
    assert.equal(refused.code, 'actor_stunned');

    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(gmEvents.length, gmAfterSetup, 'refused cast must not broadcast to GM');
    assert.equal(observerEvents.length, obsAfterSetup, 'refused cast must not broadcast to observer');
    assert.equal(actors.ledger(liveRoom()).receipts.length, ledgerAfterSetup, 'refused cast must not record a receipt');

    const removeStun = await ack(gmClient, 'actor_consequence', {
      version: 1,
      roomId: room.id,
      commandId: crypto.randomUUID(),
      actionEpoch: actors.epoch(liveRoom()),
      baseCommitSequence: actors.ledger(liveRoom()).commitSequence,
      adjudication: stunAdjudication,
      actors: [{
        ref: pcRef,
        expectedRevision: revisionOf(pcRef),
        conditions: [{ op: 'remove', recordId: stunRecord.recordId }]
      }]
    });
    assert.equal(removeStun.success, true, JSON.stringify(removeStun));
    await ack(gmClient, 'actor_spell_decline', { roomId: room.id, approvalId: approvalValid.approvalId });
    await new Promise((resolve) => setTimeout(resolve, 40));
  });

  it('strips hidden target and spell adjudication from observer broadcasts while preserving GM visibility', async() => {
    gmEvents.length = 0;
    observerEvents.length = 0;

    const approval = makeArcApproval({
      targetRef: hiddenFoeRef,
      classBefore: spheres(['ember', 'arcane', 'arcane']),
      classAfter: spheres(['ember'])
    });
    const registered = await ack(ownerClient, 'actor_spell_approve', approval);
    assert.equal(registered.code, 'awaiting_gm');

    const cmd = makeGmArcCommand({ approval, approvalHash: registered.contentHash });
    const accepted = await ack(gmClient, 'actor_consequence', cmd);
    assert.equal(accepted.success, true, JSON.stringify(accepted));
    assert.equal(accepted.receipt.target.tokenId, 'hiddenFoe');
    assert.equal(accepted.receipt.adjudication.definitionId, 'arc_spark_bolt');

    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(gmEvents.length, 1);
    assert.equal(observerEvents.length, 1);

    const gmReceipt = gmEvents[0].receipt;
    assert.equal(gmReceipt.target.tokenId, 'hiddenFoe');
    assert.equal(gmReceipt.adjudication.definitionId, 'arc_spark_bolt');

    const observerReceipt = observerEvents[0].receipt;
    assert.equal(observerReceipt.commandId, cmd.commandId);
    assert.equal(observerReceipt.target, undefined, 'observer broadcast must strip hidden target');
    assert.equal(observerReceipt.adjudication, undefined, 'observer broadcast must strip hidden target spell adjudication');
    assert.ok(observerReceipt.actors.every((actor) => actor.ref.tokenId !== 'hiddenFoe'), 'hidden target actor entry must be omitted for observer');
    assert.equal(JSON.stringify(observerReceipt).includes('hiddenFoe'), false);
    assert.equal(JSON.stringify(observerReceipt).includes('arc_spark_bolt'), false);

    // When all actors in a receipt are hidden from the observer, projection collapses to readOnly stub.
    const allHiddenRaw = {
      version: 1,
      roomId: room.id,
      commandId: crypto.randomUUID(),
      submitterUid: gmUid,
      admissionEpoch: actors.epoch(liveRoom()),
      commitSequence: 999,
      checkpointRevision: 1,
      acceptedAt: Date.now(),
      authorization: { kind: 'gm', authorizerUid: gmUid },
      source: hiddenFoeRef,
      target: hiddenFoeRef,
      adjudication: {
        definitionId: 'arc_spark_bolt',
        definitionVersionOrHash: arcEntry.definitionHash,
        chosenResult: JSON.stringify({ capability: 'p9-spell:v1', spellName: arcEntry.name, kind: 'damage' }),
        finalAmount: 8,
        adjustmentReason: ''
      },
      actors: [{
        ref: hiddenFoeRef,
        beforeRevision: 1,
        afterRevision: 2,
        finalResources: { hp: { current: 60, temp: 0 } }
      }]
    };
    const obsAllHidden = access.projectReceiptForClient(allHiddenRaw, { uid: observerUid, isGM: false }, liveRoom().gameState);
    assert.equal(obsAllHidden.readOnly, true);
    assert.equal(obsAllHidden.actors, undefined);
    assert.equal(obsAllHidden.target, undefined);
    assert.equal(obsAllHidden.adjudication, undefined);
  });

  it('projects reload history via projectGameStateForClient cleanly per viewer', () => {
    const observerState = access.projectGameStateForClient(liveRoom().gameState, { uid: observerUid, isGM: false });
    const gmState = access.projectGameStateForClient(liveRoom().gameState, { uid: gmUid, isGM: true });

    const obsVisibleArc = observerState.actorConsequences.receipts.find(
      (receipt) => receipt.adjudication?.definitionId === 'arc_spark_bolt' && receipt.target?.tokenId === 'foe'
    );
    assert.ok(obsVisibleArc, 'observer reload retains visible settled arc_spark_bolt receipt');

    const obsHiddenLeak = observerState.actorConsequences.receipts.some(
      (receipt) => JSON.stringify(receipt).includes('hiddenFoe')
    );
    assert.equal(obsHiddenLeak, false, 'observer reload must never include hiddenFoe');

    const gmHiddenPresent = gmState.actorConsequences.receipts.some(
      (receipt) => receipt.target?.tokenId === 'hiddenFoe' && receipt.adjudication?.definitionId === 'arc_spark_bolt'
    );
    assert.equal(gmHiddenPresent, true, 'GM reload retains full settled receipt');
  });
});
