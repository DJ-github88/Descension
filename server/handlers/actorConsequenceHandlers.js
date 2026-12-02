const actors = require('../services/actorConsequences');
const access = require('../services/roomAccessService');
const payments = require('../services/spellPayments');
const blocks = require('../services/blockApprovals');
const privateHoldings = require('../services/privateHoldings');
const proposals = new WeakMap();
// P12B-r1 (§3.9): stale creature or piece state no longer closes an approval (recorded rolls are kept for
// carry-forward, GM revalidation or void). Only bindings that can never apply are closed, with the offer.
const UNCONSUMABLE = ['critical_bypasses_armor', 'actor_binding_conflict', 'secondary_attachment', 'actor_not_found'];

function registerActorConsequenceHandlers(ctx) {
  const { socket, rooms, players, io, validateRoomMembership, authorityService, firebaseBatchWriter: writer, firebaseService, parties, userToParty } = ctx;
  const sessionUid = (room, player, socketId) => player.userId ||
    (player.isGM && room.gm?.id === player.id && room.gm?.socketId === socketId ? room.gmId : null);
  const respond = (ack, result) => { if (typeof ack === 'function') {ack(result);} else {socket.emit('actor_consequence_result', result);} };
  const context = roomId => {
    const membership = validateRoomMembership(socket, roomId);
    if (!socket.data?.authenticated || !membership.valid || !socket.data.userId) {actors.fail('forbidden');}
    const { room, player } = membership;
    if (room.id !== roomId || players.get(socket.id) !== player || sessionUid(room, player, socket.id) !== socket.data.userId) {actors.fail('actor_binding_conflict');}
    if (!entitledSession(room, socket.id, player)) {actors.fail('forbidden');}
    return { room, player, uid: socket.data.userId, isGM: player.isGM === true, token: room.authorityToken, socketId: socket.id, socketRef: socket };
  };
  const current = captured => {
    const now = context(captured.room.id);
    if (rooms.get(captured.room.id) !== captured.room || now.room !== captured.room || now.player !== captured.player || now.uid !== captured.uid || now.isGM !== captured.isGM ||
      (authorityService && !authorityService.validateCurrent(captured.token))) {actors.fail('room_binding_changed');}
    return now;
  };
  const confirm = async captured => {
    if (!authorityService || !captured.token) {actors.fail('room_authority_unavailable');}
    const check = await authorityService.assertCurrent(captured.token, { backendCheck: true });
    if (!check.ok) {actors.fail(check.code || 'room_authority_lost');}
    current(captured);
  };
  // PC bundles must not carry either owner's authority across a canonical ownership change.
  // Reuse binding's resolver; room token ownership alone can lag the character record.
  const confirmPcBundleOwners = async(captured, approval) => {
    const self = approval?.source?.kind === 'character' && approval?.target?.kind === 'character' && actors.hash(approval.source) === actors.hash(approval.target);
    const offerBound = approval?.triggerOfferId !== undefined;
    const refs = [];
    if (require('../shared/services/authoredEffect').isEffect(approval) && approval.source?.kind === 'character' && approval.target?.kind === 'character') {refs.push(...(self ? [approval.source] : [approval.source, approval.target]));}
    else if (require('../shared/services/authoredAbility').isTwoTarget(approval) && approval.source?.kind === 'character') {
      refs.push(approval.source);
      if (approval.targets?.[1]?.kind === 'character') refs.push(approval.targets[1]);
    }
    else if (offerBound && approval.source?.kind === 'character') {refs.push(approval.source, ...(approval.target?.kind === 'character' ? [approval.target] : []));}
    else if (self) {refs.push(approval.source);}
    if (!refs.length) {return;}
    try {
      for (const ref of refs) {
        actors.locate(captured.room, ref);
        const owner = await firebaseService.getCharacterOwner(ref.characterId, { fresh: true });
        current(captured);
        if (!owner?.ok || owner.userId !== ref.ownerUid) actors.fail('actor_binding_conflict');
      }
      // Recheck the exact room bindings after the asynchronous resolver calls.
      for (const ref of refs) {actors.locate(captured.room, ref);}
    } catch (error) {
      current(captured);
      // Concurrent consumption wins over later ownership/binding failures. Callers still
      // verify the original receipt's requester and exact bytes before returning it.
      if (!payments.consumedReceipt(captured.room, approval.approvalId)) throw error;
    }
  };
  const confirmed = room => Math.max(room.checkpointRevision || 0, writer?.getStatus?.(room.id)?.confirmedRevision || 0);
  const liveOnly = room => room.isPermanent !== true && !room.persistentRoomId;
  const viewerFor = (room) => {
    const uid = socket.data?.userId || null;
    const member = players.get(socket.id);
    return { uid, isGM: member?.isGM === true && access.isOwningGm(room, uid), room };
  };
  const redactedReceiptStub = (room, receipt) => ({
    version: receipt?.version ?? 1,
    roomId: room.id,
    ...(typeof receipt?.commandId === 'string' ? { commandId: receipt.commandId } : {}),
    ...(typeof receipt?.admissionEpoch === 'string' ? { admissionEpoch: receipt.admissionEpoch } : {}),
    ...(Number.isSafeInteger(receipt?.commitSequence) ? { commitSequence: receipt.commitSequence } : {}),
    checkpointRevision: receipt?.checkpointRevision ?? null,
    readOnly: true
  });
  const resultFor = (room, receipt, viewer = null) => {
    const effectiveViewer = viewer || viewerFor(room);
    const projectedReceipt = access.projectReceiptForClient(receipt, effectiveViewer, room.gameState) || redactedReceiptStub(room, receipt);
    return {
      success: true,
      receipt: projectedReceipt,
      actorSnapshot: require('../services/actorProjection').snapshot(room, effectiveViewer),
      combat: actors.clone(room.gameState.combat || null),
      combatHash: actors.hash(room.gameState.combat || null),
      status: Number.isSafeInteger(receipt.checkpointRevision) && receipt.checkpointRevision > 0 && receipt.checkpointRevision <= confirmed(room) ? 'checkpoint-confirmed' : 'accepted-live',
      durability: receipt.checkpointRevision === null ? 'live-only' : 'checkpoint-eligible'
    };
  };
  const entitledSession = (room, sid, player) => {
    const peer = io.sockets.sockets.get(sid);
    if (rooms.get(room.id) !== room || player.roomId !== room.id || !peer?.data?.authenticated || sessionUid(room, player, sid) !== peer.data.userId) {return false;}
    // Production construction uses separate GM display/session objects.
    if (player.isGM) {return room.gm?.id === player.id && room.gm?.socketId === sid && peer.data.userId === room.gmId;}
    return room.players?.get(player.id) === player;
  };
  const deliver = (room, event, payload) => {
    let delivered = true;
    const rawCommandId = payload?.receipt?.commandId;
    const rawReceipt = rawCommandId
      ? (actors.ledger(room).receipts.find((entry) => entry.commandId === rawCommandId) || payload.receipt)
      : payload?.receipt;
    for (const [sid, player] of players) {
      if (!entitledSession(room, sid, player)) {continue;}
      const uid = sessionUid(room, player, sid);
      const viewer = { uid, isGM: player.isGM === true && access.isOwningGm(room, uid), room };
      const projectedPayload = payload && typeof payload === 'object' ? {
        ...payload,
        ...(rawReceipt ? { receipt: access.projectReceiptForClient(rawReceipt, viewer, room.gameState) || redactedReceiptStub(room, rawReceipt) } : {}),
        ...(payload.actorSnapshot ? { actorSnapshot: require('../services/actorProjection').snapshot(room, viewer) } : {})
      } : payload;
      try {io.to(sid).emit(event, projectedPayload);} catch (_) {delivered = false;}
    }
    return delivered;
  };
  const respondInstalled = (ack, result) => {
    try {respond(ack, result);} catch (_) { /* accepted/unknown delivery retains retry custody */ }
  };
  const publishInstalled = (room, event, result, ack, privateResult = null) => {
    const delivered = deliver(room, event, result);
    // Delivery cannot undo installed actors/receipt or become rejection.
    respondInstalled(ack, { ...(privateResult || result), delivery: delivered ? 'sent' : 'partial' });
  };
  const install = (room, next, after) => {
    room.gameState = next;
    // Mirrors are derived only for an exact owner/canonical character match.
    for (const map of Object.values(next.maps || {})) {
      for (const token of Object.values(map.characterTokens || {})) {
        const binding = token.state?.actorContract;
        if (!binding?.primary) {continue;}
        for (const player of new Set([...room.players.values(), room.gm].filter(Boolean))) {
          if (player.userId === binding.ownerUid && player.character?.id === binding.characterId) {
            player.character = { ...player.character, ...Object.fromEntries(['health', 'mana', 'actionPoints', 'tempHealth', 'tempMana', 'tempActionPoints'].map(key => [key, token.character[key]])) };
          }
        }
      }
    }
    if (typeof after === 'function') {after(room, next);}
  };
  const admit = (room, staged) => {
    if (liveOnly(room)) {
      // Temporary cooperation is explicitly process-memory-only: no writer
      // admission, checkpoint revision/confirmation or crash-durability claim.
      if (room.deleting || room.lifecycleState === 'quiescing' || room.lifecycleState === 'fenced' || !authorityService?.validateCurrent(room.authorityToken)) {actors.fail('room_authority_lost');}
      if (staged.receipt) {staged.receipt.checkpointRevision = null;}
      const validated = require('../services/roomCheckpoint').canonicalize(staged.next, 'gameState');
      if (validated.error) {actors.fail('CHECKPOINT_INVALID', validated.error);}
      if (actors.bytes(staged.next.actorConsequences?.receipts || []) > 512 * 1024) {actors.fail('receipt_capacity');}
      install(room, staged.next, staged.afterInstall);
      return;
    }
    if (!writer || typeof writer.admitConsequence !== 'function') {actors.fail('checkpoint_writer_unavailable');}
    const admission = writer.admitConsequence(room.id, revision => {
      if (staged.receipt) {staged.receipt.checkpointRevision = revision;}
      if (actors.bytes(staged.next.actorConsequences?.receipts || []) > 512 * 1024) {actors.fail('receipt_capacity');}
      return staged.next;
    }, next => install(room, next, staged.afterInstall), { authorityToken: room.authorityToken });
    if (!admission.queued) {actors.fail(admission.code || admission.reason || 'writer_admission_refused');}
  };
  const run = (event, action) => socket.on(event, ctx.requireAuth(async(data, ack) => {
    try {await action(data, ack);} catch (error) {
      respond(ack, { success: false, code: error.code || 'invalid_consequence', error: error.message, ...(error.details && typeof error.details === 'object' ? { details: error.details } : {}) });
    }
  }));

  run('actor_snapshot', async(data, ack) => {
    actors.keys(data, ['roomId']);
    const { room, uid, isGM } = context(data.roomId);
    const state = actors.ledger(room);
    respond(ack, { success: true, ...require('../services/actorProjection').snapshot(room, { uid, isGM, room }), actionEpoch: actors.epoch(room), commitSequence: state.commitSequence, replayFloor: state.replayFloor,
      combat: actors.clone(room.gameState.combat || null), combatHash: actors.hash(room.gameState.combat || null),
      bindings: Object.entries(room.gameState.maps || {}).flatMap(([mapId, map]) => ['tokens', 'creatures', 'characterTokens'].flatMap(field =>
        Object.entries(map[field] || {}).map(([tokenId, token]) => ({ mapId, tokenId, kind: field === 'characterTokens' ? 'character' : 'creature', snapshotHash: actors.hash(token) })))) });
  });
  const partySource = require('../services/partySource');
  const recruitment = require('../services/actorRecruitment');
  const companions = require('../services/companionRoster');
  const relationships = require('../services/actorRelationships');
  const relationshipCommand = require('../services/actorRelationshipCommand');
  const placement = require('../services/companionPlacement');
  const recruitmentPartySource = { resolve: (room, recipientUid) => partySource.resolve(room, recipientUid, { parties, userToParty }) };
  run('actor_recruit', async(request, ack) => {
    recruitment.validate(request);
    const captured = context(request.roomId);
    if (!captured.isGM) {actors.fail('forbidden');}
    const old = actors.knownReceipt(captured.room, captured.uid, request);
    if (old) {
      if (old.contentHash !== actors.hash(request)) {actors.fail('command_id_conflict');}
      respondInstalled(ack, { ...resultFor(captured.room, old), rosterEntry: recruitment.replayRoster(old) });
      return;
    }
    await confirm(captured);
    const afterConfirm = actors.knownReceipt(captured.room, captured.uid, request);
    if (afterConfirm) {
      if (afterConfirm.contentHash !== actors.hash(request)) {actors.fail('command_id_conflict');}
      respondInstalled(ack, { ...resultFor(captured.room, afterConfirm), rosterEntry: recruitment.replayRoster(afterConfirm) });
      return;
    }
    const staged = recruitment.stage(captured.room, captured.player, captured.uid, request, confirmed(captured.room),
      { partySource: recruitmentPartySource, relationships, roster: companions });
    staged.afterInstall = roomRef => require('./tokenHandlers').clearTokenControl(roomRef, staged.clearControl.tokenId, staged.clearControl.mapId);
    current(captured);
    admit(captured.room, staged);
    const result = { ...resultFor(captured.room, staged.receipt), rosterEntry: companions.projectEntry(staged.entry, false) };
    publishInstalled(captured.room, 'actor_consequence_accepted', result, ack,
      { ...result, rosterEntry: companions.projectEntry(staged.entry, true) });
    deliver(captured.room, 'actor_bound', { success: true, roomId: captured.room.id, actorSnapshot: require('../services/actorProjection').snapshot(captured.room) });
  });
  run('actor_recruit_recipients', async(data, ack) => {
    actors.keys(data, ['roomId']);
    const captured = context(data.roomId);
    if (!captured.isGM) {actors.fail('forbidden');}
    const recipients = [];
    for (const member of captured.room.players?.values?.() || []) {
      if (!member || member.isGM === true || typeof member.userId !== 'string' || !member.userId) {continue;}
      const party = recruitmentPartySource.resolve(captured.room, member.userId);
      if (!party || party.ok !== true) {continue;}
      recipients.push({
        uid: member.userId,
        playerId: member.id || null,
        name: member.name || null,
        characterName: member.characterName || member.character?.name || null,
        partyId: party.partyId,
        actorRef: party.recipientActorRef
      });
    }
    respond(ack, { success: true, roomId: captured.room.id, relationshipRevision: relationships.revision(captured.room),
      rosterRevision: companions.revision(captured.room), recipients });
  });
  run('actor_companion_list', async(data, ack) => {
    recruitment.validateList(data);
    const captured = context(data.roomId);
    const rosterRevision = companions.revision(captured.room);
    if (data.rosterRevision !== undefined && data.rosterRevision !== rosterRevision) {actors.fail('roster_revision_conflict');}
    respond(ack, { success: true, roomId: captured.room.id, rosterRevision, entries: companions.list(captured.room, captured.uid, captured.isGM) });
  });
  const replayPlacement = (roomRef, receipt) => {
    const replay = placement.replay(receipt);
    if (replay?.placement === 'inactive') {
      const result = resultFor(roomRef, receipt);
      return { ...result, success: false, code: replay.code || 'companion_inactive',
        placement: 'inactive', activeRef: null, rosterEntry: replay.rosterEntry || null, replay: true };
    }
    return { ...resultFor(roomRef, receipt), placement: replay?.placement || 'placed',
      activeRef: replay?.activeRef || null, rosterEntry: replay?.rosterEntry || null, replay: true };
  };
  const inactiveAck = (roomRef, entry) => ({ success: false, code: 'companion_inactive', roomId: roomRef.id,
    rosterEntry: companions.projectEntry(entry, false) });
  const publishInactive = (roomRef, staged, ack) => {
    const result = { ...resultFor(roomRef, staged.receipt), placement: 'inactive', activeRef: null,
      rosterEntry: companions.projectEntry(staged.entry, false) };
    publishInstalled(roomRef, 'actor_consequence_accepted', result, ack,
      { ...result, success: false, code: 'companion_inactive' });
  };
  const closeCompanionApprovals = (roomRef, ref) => {
    if (!ref) {return [];}
    const closed = placement.closeApprovals(roomRef, ref);
    for (const item of closed) {
      const payload = { roomId: roomRef.id, approvalId: item.approvalId, contentHash: item.contentHash, code: 'actor_removed' };
      if (item.ownerUid) {toUid(roomRef, item.ownerUid, 'actor_spell_closed', payload);}
      if (item.targetOwnerUid && item.targetOwnerUid !== item.ownerUid) {toUid(roomRef, item.targetOwnerUid, 'actor_spell_closed', payload);}
      toGm(roomRef, 'actor_spell_closed', payload);
    }
    return closed;
  };
  run('actor_companion_place', async(data, ack) => {
    placement.validatePlace(data);
    const captured = context(data.roomId);
    const old = actors.knownReceipt(captured.room, captured.uid, data);
    if (old) {
      if (old.contentHash !== actors.hash(data)) {actors.fail('command_id_conflict');}
      respondInstalled(ack, replayPlacement(captured.room, old));
      return;
    }
    const pre = placement.preflight(captured.room, captured.player, captured.uid, data);
    if (pre.mode === 'focus') {
      respond(ack, { success: true, roomId: captured.room.id, placement: 'focus',
        activeRef: pre.activeRef, rosterEntry: pre.rosterEntry });
      return;
    }
    await confirm(captured);
    const afterConfirm = actors.knownReceipt(captured.room, captured.uid, data);
    if (afterConfirm) {
      if (afterConfirm.contentHash !== actors.hash(data)) {actors.fail('command_id_conflict');}
      respondInstalled(ack, replayPlacement(captured.room, afterConfirm));
      return;
    }
    if (pre.mode === 'reconcile') {
      const reconciled = placement.stageReconciliation(captured.room, captured.player, captured.uid, data,
        confirmed(captured.room), 'place');
      current(captured);
      if (!reconciled.reconciled) {
        respondInstalled(ack, inactiveAck(captured.room, reconciled.entry));
        return;
      }
      admit(captured.room, reconciled);
      closeCompanionApprovals(captured.room, reconciled.reconciledRef);
      publishInactive(captured.room, reconciled, ack);
      return;
    }
    const staged = placement.stagePlacement(captured.room, captured.player, captured.uid, data, confirmed(captured.room));
    staged.afterInstall = roomRef => require('./tokenHandlers').clearTokenControl(roomRef, staged.clearControl.tokenId, staged.clearControl.mapId);
    current(captured);
    admit(captured.room, staged);
    const result = { ...resultFor(captured.room, staged.receipt), placement: 'placed',
      activeRef: staged.activeRef, rosterEntry: companions.projectEntry(staged.entry, false) };
    publishInstalled(captured.room, 'actor_consequence_accepted', result, ack,
      { ...result, rosterEntry: companions.projectEntry(staged.entry, captured.isGM === true) });
    deliver(captured.room, 'token_created', { roomId: captured.room.id, tokenId: staged.activeRef.tokenId,
      mapId: staged.activeRef.mapId, actorSnapshot: require('../services/actorProjection').snapshot(captured.room) });
    deliver(captured.room, 'actor_bound', { success: true, roomId: captured.room.id,
      actorSnapshot: require('../services/actorProjection').snapshot(captured.room) });
  });
  run('actor_companion_dismiss', async(data, ack) => {
    placement.validateDismiss(data);
    const captured = context(data.roomId);
    const old = actors.knownReceipt(captured.room, captured.uid, data);
    if (old) {
      if (old.contentHash !== actors.hash(data)) {actors.fail('command_id_conflict');}
      respondInstalled(ack, replayPlacement(captured.room, old));
      return;
    }
    await confirm(captured);
    const afterConfirm = actors.knownReceipt(captured.room, captured.uid, data);
    if (afterConfirm) {
      if (afterConfirm.contentHash !== actors.hash(data)) {actors.fail('command_id_conflict');}
      respondInstalled(ack, replayPlacement(captured.room, afterConfirm));
      return;
    }
    const staged = placement.stageDismissal(captured.room, captured.player, captured.uid, data, confirmed(captured.room));
    if (staged.alreadyInactive) {
      respondInstalled(ack, inactiveAck(captured.room, staged.entry));
      return;
    }
    if (staged.reconciled) {
      current(captured);
      admit(captured.room, staged);
      closeCompanionApprovals(captured.room, staged.reconciledRef);
      publishInactive(captured.room, staged, ack);
      return;
    }
    staged.afterInstall = roomRef => require('./tokenHandlers').clearTokenControl(roomRef, staged.clearControl.tokenId, staged.clearControl.mapId);
    current(captured);
    admit(captured.room, staged);
    closeCompanionApprovals(captured.room, staged.dismissedRef);
    const result = { ...resultFor(captured.room, staged.receipt), placement: 'available',
      activeRef: null, rosterEntry: companions.projectEntry(staged.entry, false) };
    publishInstalled(captured.room, 'actor_consequence_accepted', result, ack,
      { ...result, rosterEntry: companions.projectEntry(staged.entry, captured.isGM === true) });
    deliver(captured.room, 'token_dismissed', { roomId: captured.room.id, tokenId: staged.dismissedRef.tokenId,
      mapId: staged.dismissedRef.mapId, actorSnapshot: require('../services/actorProjection').snapshot(captured.room) });
    deliver(captured.room, 'actor_bound', { success: true, roomId: captured.room.id,
      actorSnapshot: require('../services/actorProjection').snapshot(captured.room) });
  });
  run('actor_relationship_list', async(data, ack) => {
    actors.keys(data, ['roomId', 'a', 'b']);
    const captured = context(data.roomId);
    actors.validateRef(data.a);
    actors.validateRef(data.b);
    if (data.a.roomId !== captured.room.id || data.b.roomId !== captured.room.id) {actors.fail('invalid_consequence');}
    const source = actors.locate(captured.room, data.a);
    if (!captured.isGM && !actors.permitted(captured.room, captured.player, captured.uid, data.a, source.token)) {actors.fail('forbidden');}
    const target = actors.locate(captured.room, data.b);
    const hidden = Boolean(target.token?.state?.hiddenFromPlayers || target.token?.hiddenFromPlayers || target.token?.state?.isHidden || target.token?.isHidden);
    if (!captured.isGM && hidden) {actors.fail('actor_not_found');}
    respond(ack, { success: true, roomId: captured.room.id, revision: relationships.revision(captured.room),
      value: relationships.get(captured.room, data.a, data.b) });
  });
  run('actor_relationship_set', async(request, ack) => {
    relationshipCommand.validate(request);
    const captured = context(request.roomId);
    if (!captured.isGM) {actors.fail('forbidden');}
    const old = actors.knownReceipt(captured.room, captured.uid, request);
    if (old) {
      if (old.contentHash !== actors.hash(request)) {actors.fail('command_id_conflict');}
      const plan = relationshipCommand.receiptPlan(old);
      respondInstalled(ack, { ...resultFor(captured.room, old), relationshipRevision: plan.revision,
        relationshipValue: plan.value });
      return;
    }
    await confirm(captured);
    const afterConfirm = actors.knownReceipt(captured.room, captured.uid, request);
    if (afterConfirm) {
      if (afterConfirm.contentHash !== actors.hash(request)) {actors.fail('command_id_conflict');}
      const plan = relationshipCommand.receiptPlan(afterConfirm);
      respondInstalled(ack, { ...resultFor(captured.room, afterConfirm), relationshipRevision: plan.revision,
        relationshipValue: plan.value });
      return;
    }
    const staged = relationshipCommand.stage(captured.room, captured.player, captured.uid, request,
      confirmed(captured.room));
    current(captured);
    admit(captured.room, staged);
    const result = { ...resultFor(captured.room, staged.receipt), relationshipRevision: staged.revision,
      relationshipValue: request.value };
    respondInstalled(ack, result);
    // The GM acknowledgement carries the authority detail; every entitled session only needs the
    // monotonic revision so cached relationship reads can be invalidated without receiving pair refs.
    deliver(captured.room, 'actor_relationship_updated', { roomId: captured.room.id, revision: staged.revision });
  });
  run('actor_turn_boundary', async(data, ack) => {
    const lifecycle = require('../services/sharedEffectLifecycle');
    lifecycle.validate(data);
    const captured = context(data.roomId);
    if (!captured.isGM) {actors.fail('turn_gm_required');}
    const old = actors.knownReceipt(captured.room, captured.uid, data);
    if (old) {respondInstalled(ack, resultFor(captured.room, old)); return;}
    await confirm(captured);
    // A racing identical request may have committed while authority was checked.
    const afterConfirm = actors.knownReceipt(captured.room, captured.uid, data);
    if (afterConfirm) {respondInstalled(ack, resultFor(captured.room, afterConfirm)); return;}
    const priorCombat = captured.room.gameState?.combat;
    const outgoingRef = data.mode === 'advance' ? priorCombat?.turnOrder?.[priorCombat.currentTurnIndex]?.actorRef || null : null;
    const staged = lifecycle.stage(captured.room, captured.player, captured.uid, data, confirmed(captured.room));
    current(captured);
    admit(captured.room, staged);
    const result = resultFor(captured.room, staged.receipt);
    publishInstalled(captured.room, 'actor_consequence_accepted', result, ack);
    deliver(captured.room, 'combat_state_sync', { combat: result.combat });
    if (data.mode === 'advance') {
      try {
        const liveCombat = captured.room.gameState?.combat;
        const incomingRef = liveCombat?.turnOrder?.[liveCombat.currentTurnIndex]?.actorRef || null;
        require('../services/passiveTurnTrigger').evaluateTurnBoundary(captured.room, {
          combatId: liveCombat?.effectLifecycle?.id || null,
          sequence: liveCombat?.effectLifecycle?.sequence || null,
          round: liveCombat?.round ?? null,
          outgoingRef,
          incomingRef
        }, { io, players, rooms, firebaseBatchWriter: writer });
      } catch (_) { /* Turn-boundary passives must not fail committed turn transitions */ }
    }
  });
  // C1-C7=A: one authoritative GM-only roster transaction. C8=B is separate and not implemented here.
  run('actor_combat_roster', async(data, ack) => {
    const roster = require('../services/combatRoster');
    roster.validate(data);
    const captured = context(data.roomId);
    if (!captured.isGM) {actors.fail('turn_gm_required');}
    const notifyClosures = closed => {
      for (const item of closed) {
        const payload = { roomId: captured.room.id, approvalId: item.approvalId, contentHash: item.contentHash, code: 'actor_removed' };
        if (item.ownerUid) {toUid(captured.room, item.ownerUid, 'actor_spell_closed', payload);}
        if (item.targetOwnerUid && item.targetOwnerUid !== item.ownerUid) {toUid(captured.room, item.targetOwnerUid, 'actor_spell_closed', payload);}
        toGm(captured.room, 'actor_spell_closed', payload);
      }
    };
    const closeMissing = () => {
      if (data.op !== 'leave' || (data.targetState ?? 'bound') !== 'missing') {return [];}
      try {
        const closed = roster.closeApprovalsForRef(captured.room, data.target, 'actor_removed');
        notifyClosures(closed);
        return closed;
      } catch (_) {return [];} // best-effort live-only cleanup; the roster change is already installed
    };
    const old = actors.knownReceipt(captured.room, captured.uid, data);
    if (old) {
      if (old.contentHash !== actors.hash(data)) {actors.fail('command_id_conflict');}
      closeMissing();
      respondInstalled(ack, { ...resultFor(captured.room, old), replay: true,
        rosterChange: old.adjudication ? roster.publicRosterChange(JSON.parse(old.adjudication.chosenResult)) : null });
      return;
    }
    await confirm(captured);
    const afterConfirm = actors.knownReceipt(captured.room, captured.uid, data);
    if (afterConfirm) {
      if (afterConfirm.contentHash !== actors.hash(data)) {actors.fail('command_id_conflict');}
      closeMissing();
      respondInstalled(ack, { ...resultFor(captured.room, afterConfirm), replay: true,
        rosterChange: afterConfirm.adjudication ? roster.publicRosterChange(JSON.parse(afterConfirm.adjudication.chosenResult)) : null });
      return;
    }
    const staged = roster.stage(captured.room, captured.player, captured.uid, data, confirmed(captured.room));
    current(captured);
    admit(captured.room, staged);
    closeMissing();
    const result = { ...resultFor(captured.room, staged.receipt), rosterChange: roster.publicRosterChange(staged.rosterChange) };
    publishInstalled(captured.room, 'actor_consequence_accepted', result, ack);
    deliver(captured.room, 'combat_state_sync', { combat: result.combat });
  });
  const manualRuling = require('../services/manualRuling');
  run('actor_manual_ruling', async(request, ack) => {
    manualRuling.validate(request);
    const captured = context(request.roomId);
    if (!captured.isGM) {actors.fail('forbidden');}
    const old = actors.knownReceipt(captured.room, captured.uid, request);
    if (old) {
      if (old.contentHash !== actors.hash(request)) {actors.fail('command_id_conflict');}
      respondInstalled(ack, { ...resultFor(captured.room, old), replay: true });
      return;
    }
    await confirm(captured);
    const afterConfirm = actors.knownReceipt(captured.room, captured.uid, request);
    if (afterConfirm) {
      if (afterConfirm.contentHash !== actors.hash(request)) {actors.fail('command_id_conflict');}
      respondInstalled(ack, { ...resultFor(captured.room, afterConfirm), replay: true });
      return;
    }
    const staged = manualRuling.stage(captured.room, captured.player, captured.uid, request, confirmed(captured.room));
    current(captured);
    admit(captured.room, staged);
    const result = resultFor(captured.room, staged.receipt);
    publishInstalled(captured.room, 'actor_consequence_accepted', result, ack);
  });
  // M5: GM resolution of one due periodic tick (apply with retained roll, or dismiss). Same custody as the boundary.
  run('actor_periodic_resolve', async(data, ack) => {
    const lifecycle = require('../services/sharedEffectLifecycle');
    lifecycle.validateResolve(data);
    const captured = context(data.roomId);
    if (!captured.isGM) {actors.fail('turn_gm_required');}
    const old = actors.knownReceipt(captured.room, captured.uid, data);
    if (old) {respondInstalled(ack, resultFor(captured.room, old)); return;}
    await confirm(captured);
    const staged = lifecycle.resolveTick(captured.room, captured.player, captured.uid, data, confirmed(captured.room));
    current(captured);
    admit(captured.room, staged);
    const result = resultFor(captured.room, staged.receipt);
    publishInstalled(captured.room, 'actor_consequence_accepted', result, ack);
    deliver(captured.room, 'combat_state_sync', { combat: result.combat });
  });
  // P14-A1: A1a plans, P7 authority/admission/install. No parallel persistence owner.
  run('actor_authored_list', async(data, ack) => {
    actors.keys(data, ['roomId']);
    const captured = context(data.roomId);
    await confirm(captured);
    respond(ack, { success: true, roomId: captured.room.id, ...require('../services/installedAuthoredAbilities').list(captured.room),
      ...(captured.isGM ? { creatureSources: require('../services/installedAuthoredAbilities').creatureSources(captured.room) } : {}),
      durability: liveOnly(captured.room) ? 'live-only' : 'checkpoint-eligible' });
  });
  // Shared GM registry change for actor_authored_admit/revoke and GM review approval (same
  // compiler, same planner, same authority checks, same admission/install).
  const changeRegistry = async(captured, data, operation) => {
    const installed = require('../services/installedAuthoredAbilities'), definitions = require('../services/installedDefinitionRegistry');
    const before = installed.registry(captured.room);
    if ((actors.ledger(captured.room).authoredSourceAdmissions || []).some(e => e.requestId === data.requestId)) actors.fail('REQUEST_ID_CONFLICT');
    const request = { roomId: data.roomId, requestId: data.requestId, expectedRegistryRevision: data.expectedRegistryRevision };
    if (operation === 'admit') {
      const mapped = require('../shared/services/authoredAbility').definitionFromWizard(data.record, { roomId: data.roomId, definitionVersion: data.definitionVersion, classId: data.classId });
      if (!mapped.ok) {actors.fail(mapped.code, mapped.reason);}
      const compiled = definitions.compileDefinition(mapped.definition);
      if (!compiled.ok) {actors.fail(compiled.code, compiled.path);}
      request.definition = compiled.canonicalDefinition; request.expectedDefinitionHash = compiled.definitionHash;
    } else {request.definitionRef = data.definitionRef;}
    const planner = definitions.createDefinitionRegistry({ authorize: async() => {
      await confirm(captured);
      if (!current(captured).isGM) {actors.fail('forbidden');}
      return { ok: true, roomId: captured.room.id, uid: captured.uid, gmUid: captured.room.gmId, principalBound: true, authorityCurrent: true, rulesetId: 'prism', rulesetVersion: 'cr-a1a-pilot-1' };
    } });
    const plan = await (operation === 'admit' ? planner.planAdmit(before, request) : planner.planRevoke(before, request));
    if (!plan.ok) {actors.fail(plan.code, plan.path);}
    current(captured);
    if ((actors.ledger(captured.room).authoredSourceAdmissions || []).some(e => e.requestId === data.requestId)) actors.fail('REQUEST_ID_CONFLICT');
    if (actors.hash(installed.registry(captured.room)) !== actors.hash(before)) {actors.fail('REVISION_CONFLICT');}
    if (plan.kind === 'transition') {
      const next = actors.clone(captured.room.gameState); next.authoredSpellRegistry = actors.clone(plan.nextRegistry);
      admit(captured.room, { next });
    }
    return plan;
  };
  for (const operation of ['admit', 'revoke']) {
    run(`actor_authored_${operation}`, async(input, ack) => {
      actors.keys(input, operation === 'admit' ? ['roomId', 'requestId', 'expectedRegistryRevision', 'record', 'definitionVersion', 'classId', 'source', 'expectedSourceRevision', 'itemGranted'] : ['roomId', 'requestId', 'expectedRegistryRevision', 'definitionRef']);
      if (actors.bytes(input) > 128 * 1024) {actors.fail('authored_record_capacity');}
      const data = actors.clone(input), captured = context(data.roomId);
      if (!captured.isGM) {actors.fail('forbidden');}
      if (data.itemGranted !== undefined && typeof data.itemGranted !== 'boolean') {actors.fail('invalid_consequence');}
      const installed = require('../services/installedAuthoredAbilities'), definitions = require('../services/installedDefinitionRegistry');
      if (operation === 'admit' && data.source) {
        if (data.record !== undefined || data.classId !== undefined || data.itemGranted !== undefined) actors.fail('invalid_consequence');
        const staged = await installed.planCreatureAdmission(captured.room, captured.uid, data, async() => {
          await confirm(captured);
          if (!current(captured).isGM) actors.fail('forbidden');
          return { ok: true, roomId: captured.room.id, uid: captured.uid, gmUid: captured.room.gmId, principalBound: true, authorityCurrent: true, rulesetId: 'prism', rulesetVersion: 'cr-a1a-pilot-1' };
        });
        current(captured);
        if (staged.next) {
          admit(captured.room, staged);
          // A6: admission advances this actor's revision. Observers need its public before-state
          // for exact-revision self-healing feedback; use the existing lifecycle projection channel.
          deliver(captured.room, 'actor_bound', { success: true, roomId: captured.room.id, actorSnapshot: require('../services/actorProjection').snapshot(captured.room) });
        }
        respondInstalled(ack, { success: true, roomId: captured.room.id, definitionRef: staged.definitionRef, ...installed.list(captured.room),
          creatureSources: installed.creatureSources(captured.room), actorSnapshot: require('../services/actorProjection').snapshot(captured.room), status: liveOnly(captured.room) ? 'admitted live-only' : 'admitted-live / checkpoint pending' });
        return;
      }
      const before = installed.registry(captured.room);
      if ((actors.ledger(captured.room).authoredSourceAdmissions || []).some(e => e.requestId === data.requestId)) actors.fail('REQUEST_ID_CONFLICT');
      const priorItem = (actors.ledger(captured.room).authoredItemAdmissions || []).find(e => e.requestId === data.requestId);
      if (priorItem && (priorItem.gmUid !== captured.uid || operation !== 'admit' || data.itemGranted !== true)) actors.fail('REQUEST_ID_CONFLICT');
      const request = { roomId: data.roomId, requestId: data.requestId, expectedRegistryRevision: data.expectedRegistryRevision };
      if (operation === 'admit') {
        const mapped = require('../shared/services/authoredAbility').definitionFromWizard(data.record, { roomId: data.roomId, definitionVersion: data.definitionVersion, classId: data.classId });
        if (!mapped.ok) {actors.fail(mapped.code, mapped.reason);}
        const compiled = definitions.compileDefinition(mapped.definition);
        if (!compiled.ok) {actors.fail(compiled.code, compiled.path);}
        request.definition = compiled.canonicalDefinition; request.expectedDefinitionHash = compiled.definitionHash;
      } else {request.definitionRef = data.definitionRef;}
      const planner = definitions.createDefinitionRegistry({ authorize: async() => {
        await confirm(captured);
        if (!current(captured).isGM) {actors.fail('forbidden');}
        return { ok: true, roomId: captured.room.id, uid: captured.uid, gmUid: captured.room.gmId, principalBound: true, authorityCurrent: true, rulesetId: 'prism', rulesetVersion: 'cr-a1a-pilot-1' };
      } });
      const plan = await (operation === 'admit' ? planner.planAdmit(before, request) : planner.planRevoke(before, request));
      if (!plan.ok) {actors.fail(plan.code, plan.path);}
      current(captured);
      if ((actors.ledger(captured.room).authoredSourceAdmissions || []).some(e => e.requestId === data.requestId)) actors.fail('REQUEST_ID_CONFLICT');
      const latestLedger = actors.ledger(captured.room);
      const latestPriorItem = (latestLedger.authoredItemAdmissions || []).find(e => e.requestId === data.requestId);
      if (latestPriorItem && (latestPriorItem.gmUid !== captured.uid || operation !== 'admit' || data.itemGranted !== true)) actors.fail('REQUEST_ID_CONFLICT');
      if (operation === 'admit' && data.itemGranted === true && plan.kind !== 'transition' && !latestPriorItem) actors.fail('REQUEST_ID_CONFLICT');
      if (actors.hash(installed.registry(captured.room)) !== actors.hash(before)) {actors.fail('REVISION_CONFLICT');}
      if (plan.kind === 'transition') {
        const next = actors.clone(captured.room.gameState); next.authoredSpellRegistry = actors.clone(plan.nextRegistry);
        if (operation === 'admit' && data.itemGranted === true) {
          const priorLedger = actors.clone(latestLedger);
          const itemHistory = priorLedger.authoredItemAdmissions || [];
          if (itemHistory.length >= 256) actors.fail('admission_capacity');
          next.actorConsequences = { ...priorLedger, authoredItemAdmissions: [...itemHistory, { requestId: data.requestId, gmUid: captured.uid, definitionRef: actors.clone(plan.definitionRef) }] };
        }
        admit(captured.room, { next });
      }
      respondInstalled(ack, { success: true, roomId: captured.room.id, definitionRef: plan.definitionRef,
        ...installed.list(captured.room), status: `${operation === 'revoke' ? 'revoked' : 'admitted'}${liveOnly(captured.room) ? ' live-only' : '-live / checkpoint pending'}` });
      if (plan.kind === 'transition') {
        deliver(captured.room, 'actor_authored_updated', { roomId: captured.room.id, revision: installed.registry(captured.room).revision });
      }
      if (operation === 'revoke' && plan.kind === 'transition') {
        const passives = require('../services/passiveActivation');
        const affected = (passives.stored(captured.room)?.activations || [])
          .filter(item => item?.definitionRef && actors.hash(item.definitionRef) === actors.hash(plan.definitionRef));
        if (affected.length) {
          toGm(captured.room, 'actor_passive_changed', { roomId: captured.room.id });
          for (const uid of new Set(affected.map(item => item.target?.ownerUid).filter(u => typeof u === 'string' && u !== captured.room.gmId))) {
            toUid(captured.room, uid, 'actor_passive_changed', { roomId: captured.room.id });
          }
        }
      }
    });
  }
  // GM review requests: a signed-in player privately sends one exact saved Wizard revision to the
  // current room GM. Approval runs changeRegistry('admit') with the server's frozen copy only.
  const reviews = require('../services/authoredReviewRequests');
  const deliverReview = (room, requesterUid, event, entry) => {
    for (const [sid, member] of players) {
      if (!entitledSession(room, sid, member)) {continue;}
      const forGM = member.isGM === true;
      if (!forGM && sessionUid(room, member, sid) !== requesterUid) {continue;}
      try {io.to(sid).emit(event, { roomId: room.id, request: reviews.view(entry, { forGM }) });} catch (_) { /* list recovers */ }
    }
  };
  run('authored_review_submit', async(input, ack) => {
    if (actors.bytes(input) > 128 * 1024) {actors.fail('authored_record_capacity');}
    const data = actors.clone(input), captured = context(data?.roomId);
    if (captured.isGM) {actors.fail('authored_review_gm_admits_directly');}
    await confirm(captured);
    const installed = require('../services/installedAuthoredAbilities');
    const { entry, replay } = reviews.submit(captured.room, { uid: captured.uid, player: captured.player, registryEntries: installed.registry(captured.room).definitions }, data);
    if (!replay) {deliverReview(captured.room, captured.uid, 'authored_review_pending', entry);}
    respond(ack, { success: true, roomId: captured.room.id, replay, request: reviews.view(entry, { forGM: false }) });
  });
  run('authored_review_list', async(data, ack) => {
    actors.keys(data, ['roomId']);
    const captured = context(data.roomId);
    respond(ack, { success: true, roomId: captured.room.id, requests: reviews.list(captured.room, { uid: captured.uid, isGM: captured.isGM }) });
  });
  run('authored_review_decide', async(input, ack) => {
    reviews.validateDecision(input);
    const data = actors.clone(input), captured = context(data.roomId);
    if (!captured.isGM) {actors.fail('forbidden');}
    const installed = require('../services/installedAuthoredAbilities');
    const entry = reviews.get(captured.room, data.requestId);
    const settled = () => {
      deliverReview(captured.room, entry.requesterUid, 'authored_review_updated', entry);
      respondInstalled(ack, { success: true, roomId: captured.room.id, request: reviews.view(entry, { forGM: true }), definitionRef: entry.definitionRef,
        ...installed.list(captured.room), status: entry.status === 'approved' ? `admitted${liveOnly(captured.room) ? ' live-only' : '-live / checkpoint pending'}` : 'declined' });
    };
    if (entry.status !== 'pending') {
      if ((entry.status === 'approved') !== (data.decision === 'approve')) {actors.fail('authored_review_already_decided');}
      settled();
      return;
    }
    if (data.decision === 'decline') {
      // An approve attempt may already be in the registry; never decline over it.
      if (entry.admissionRequestId) {actors.fail('authored_review_approval_in_progress');}
      await confirm(captured);
      if (entry.status !== 'pending' || entry.admissionRequestId) {actors.fail('authored_review_already_decided');}
      reviews.markDeclined(entry, data.reason);
      settled();
      return;
    }
    const landed = reviews.settledAdmission(captured.room, entry);
    if (landed) {
      reviews.markApproved(entry, landed);
    } else {
      const admission = reviews.admissionInput(captured.room, entry, data.expectedRegistryRevision, installed.registry(captured.room).definitions, () => require('crypto').randomUUID());
      const plan = await changeRegistry(captured, admission, 'admit');
      reviews.markApproved(entry, plan.definitionRef);
      if (plan.kind === 'transition') {
        deliver(captured.room, 'actor_authored_updated', { roomId: captured.room.id, revision: installed.registry(captured.room).revision });
      }
    }
    settled();
  });
  run('actor_bind', async(data, ack) => {
    actors.keys(data, ['roomId', 'ref', 'snapshotHash', 'selection', 'replacePrimaryRef']);
    if (!/^[0-9a-f]{64}$/.test(data.snapshotHash || '') || (data.selection !== undefined && !['root', 'nested'].includes(data.selection))) {actors.fail('invalid_consequence');}
    if (data.replacePrimaryRef) {actors.validateRef(data.replacePrimaryRef);}
    const captured = context(data.roomId);
    const { room, player, uid } = captured;
    const original = actors.locate(room, data.ref, false);
    if (actors.hash(original.token) !== data.snapshotHash) {actors.fail('stale_actor_revision');}
    if (!actors.permitted(room, player, uid, data.ref, original.token)) {actors.fail('forbidden');}
    if (data.ref.kind === 'character') {
      if (original.token.ownerUserId !== data.ref.ownerUid || original.token.character?.id !== data.ref.characterId) {actors.fail('actor_binding_conflict');}
      const owner = await firebaseService.getCharacterOwner(data.ref.characterId);
      current(captured);
      if (!owner?.ok || owner.userId !== data.ref.ownerUid) {actors.fail('actor_binding_conflict');}
    }
    await confirm(captured);
    const latest = actors.locate(room, data.ref, false);
    if (latest.token !== original.token || latest.field !== original.field || actors.hash(latest.token) !== data.snapshotHash ||
      !actors.permitted(room, captured.player, uid, data.ref, latest.token)) {actors.fail('stale_actor_revision');}
    if (latest.token.state?.actorContract) {actors.fail(latest.token.state.actorContract.version === 1 ? 'already_bound' : 'unsupported_actor_contract');}
    if (latest.token.id !== data.ref.tokenId) {actors.fail('legacy_reconciliation_required');}
    const validated = require('../services/roomCheckpoint').canonicalize(room.gameState, 'gameState');
    if (validated.error) {actors.fail('CHECKPOINT_INVALID', validated.error);}
    const next = actors.clone(room.gameState);
    const invalidated = [];
    const token = next.maps[data.ref.mapId][latest.field][data.ref.tokenId];
    if (latest.field === 'creatures') {
      next.maps[data.ref.mapId].tokens = next.maps[data.ref.mapId].tokens || {};
      next.maps[data.ref.mapId].tokens[data.ref.tokenId] = token;
      delete next.maps[data.ref.mapId].creatures[data.ref.tokenId];
      token.state = { ...token.state, actorRecovery: { original: actors.clone(latest.token), selection: 'map-creatures-explicit' } };
    }
    if (data.ref.kind === 'character') {
      for (const map of Object.values(next.maps)) {
        for (const sibling of Object.values(map.characterTokens || {})) {
          const old = sibling.state?.actorContract;
          if (old?.primary && old.ownerUid === data.ref.ownerUid && old.characterId === data.ref.characterId) {
            if (actors.hash(actors.refFor(old)) !== actors.hash(data.replacePrimaryRef)) {actors.fail('primary_attachment_exists');}
            old.primary = false; old.instanceId = require('crypto').randomUUID(); old.revision += 1;
            invalidated.push({ roomId: room.id, mapId: old.mapId, ref: actors.refFor(old), token: access.projectTokenForClient(sibling) });
          }
        }
      }
    }
    token.state = token.state || {};
    if (actors.own(token.state, 'classPayment')) {
      // A new incarnation never inherits an unverified class home; retain it as recovery data.
      token.state.actorRecovery = { ...token.state.actorRecovery, priorClassPayment: actors.clone(token.state.classPayment) };
      delete token.state.classPayment;
    }
    if (actors.own(token.state, 'equipmentBlocking')) {
      // P12B: a new incarnation never inherits a blocking declaration; the owner reconciles it from recovery.
      token.state.actorRecovery = { ...token.state.actorRecovery, priorBlocking: actors.clone(token.state.equipmentBlocking) };
      delete token.state.equipmentBlocking;
    }
    if (actors.own(token, 'conditions')) {
      token.state.actorRecovery = { ...token.state.actorRecovery, rootConditions: actors.clone(token.conditions) };
      if (actors.own(token.state, 'conditions') && actors.hash(token.conditions) !== actors.hash(token.state.conditions) && !data.selection) {actors.fail('legacy_reconciliation_required');}
      if (data.selection === 'root' || !actors.own(token.state, 'conditions')) {token.state.conditions = actors.clone(token.conditions);}
      delete token.conditions;
    }
    if (data.ref.kind === 'creature') {
      const differing = ['currentHp', 'currentMana', 'currentActionPoints', 'tempHealth', 'tempMana', 'tempActionPoints'].some(key => actors.own(token, key) && actors.own(token.state, key) && token[key] !== token.state[key]);
      if (differing && !['root', 'nested'].includes(data.selection)) {actors.fail('legacy_reconciliation_required');}
      if (differing) {token.state.actorRecovery = { original: actors.clone(latest.token), selection: data.selection };}
      for (const key of ['currentHp', 'currentMana', 'currentActionPoints', 'tempHealth', 'tempMana', 'tempActionPoints']) {
        if (actors.own(token, key) && (data.selection === 'root' || !actors.own(token.state, key))) {token.state[key] = token[key];}
      }
    }
    const binding = { version: 1, ...data.ref, instanceId: require('crypto').randomUUID(), revision: 0,
      ...(data.ref.kind === 'character' ? { primary: true } : {}), bindingProvenance: { boundBy: uid, snapshotHash: data.snapshotHash, selection: data.selection || 'unambiguous' } };
    token.state.actorContract = binding;
    if (token.state.conditions && !Array.isArray(token.state.conditions)) {
      token.state.actorRecovery = { ...token.state.actorRecovery, legacyConditionShape: actors.clone(token.state.conditions) };
      token.state.conditions = [{ name: 'Legacy conditions require reconciliation', legacyRaw: actors.clone(token.state.conditions) }];
    }
    const legacy = (token.state.conditions || []).filter(record => record.version !== 1 || !record.recordId || actors.hash(record.target) !== actors.hash(actors.refFor(binding)));
    if (legacy.length) {
      token.state.actorRecovery = { ...token.state.actorRecovery, legacyConditions: actors.clone(legacy) };
      token.state.conditions = (token.state.conditions || []).map((record, index) => record.version === 1 && record.recordId && actors.hash(record.target) === actors.hash(actors.refFor(binding)) ? record : {
        ...actors.publicCondition(record), version: 1, id: `legacy-${binding.instanceId}-${index}`, recordId: `legacy-${binding.instanceId}-${index}`,
        name: record.name || 'Legacy manual condition', originalName: record.name || 'Legacy manual condition', type: ['buff', 'debuff'].includes(record.type) ? record.type : 'marker',
        kind: 'legacy-manual', target: actors.refFor(binding), targetId: binding.tokenId, targetType: binding.kind, sharedTiming: 'manual',
        durationType: record.durationType || 'manual', source: typeof record.source === 'string' && record.source ? record.source : 'explicit-legacy-binding', legacyRaw: actors.clone(record)
      });
    }
    const values = actors.resources(token, data.ref.kind);
    for (const pool of Object.values(values)) {
      if (![pool.current, pool.temp, pool.max].every(value => typeof value === 'number' && Number.isFinite(value) && value >= 0) || pool.current > pool.max) {actors.fail('legacy_reconciliation_required');}
    }
    // Bound common-pool snapshots use the same explicit zero temps as receipts.
    // Otherwise first delivery materializes zero while an equal-revision
    // snapshot omits it and spuriously conflicts with the accepted projection.
    for (const [pool, [, , tempKey]] of Object.entries(actors.POOLS)) {
      (data.ref.kind === 'character' ? token.character : token.state)[tempKey] = values[pool].temp;
    }
    if (data.ref.kind === 'creature') {
      token.state.maxHp = values.hp.max; token.state.maxMana = values.mana.max; token.state.maxAP = values.ap.max;
      token.state.maxActionPoints = values.ap.max; // Existing HUD display alias, not a second owner.
    }
    const state = actors.ledger(room);
    next.actorConsequences = { ...actors.clone(state), admissionEpoch: actors.epoch(room) };
    const mirrors = require('../services/roomCheckpoint').deriveRootMirrors(next.maps);
    next.tokens = mirrors.tokens; next.characterTokens = mirrors.characterTokens;
    require('../services/actorProjection').advance(room, next);
    admit(room, { next });
    const payload = { success: true, roomId: room.id, actorSnapshot: require('../services/actorProjection').snapshot(room), ref: actors.refFor(binding), revision: 0, mapId: data.ref.mapId, token: access.projectTokenForClient(token), invalidated,
      durability: liveOnly(room) ? 'live-only' : 'checkpoint-eligible' };
    publishInstalled(room, 'actor_bound', payload, ack);
  });
  run('actor_consequence', async(command, ack) => {
    const captured = context(command.roomId);
    actors.validateCommand(command);
    const old = actors.knownReceipt(captured.room, captured.uid, command);
    if (old) {
      if (old.contentHash !== actors.hash(command)) {actors.fail('command_id_conflict');}
      respondInstalled(ack, resultFor(captured.room, old)); return;
    }
    await confirm(captured);
    let staged;
    try {
      const approved = command.approval && payments.get(captured.room, command.approval.approvalId)?.approval;
      if (approved) await confirmPcBundleOwners(captured, approved);
      staged = actors.stage(captured.room, captured.player, captured.uid, command,
        { kind: captured.player.isGM ? 'gm' : 'controller', authorizerUid: captured.uid }, confirmed(captured.room));
    } catch (error) {
      if (captured.player.isGM && require('../services/riposteExecution').isCommand(command)) {require('../services/riposteExecution').refused(captured.room, command);}
      // B42: an unfulfilled material or V/S requirement closes the exact
      // approval with the same reason the owner and GM are shown; nothing was paid.
      if (command.approval && ['material_requirement_unmet', 'verbal_component_blocked', 'somatic_component_blocked', 'component_requirement_unmet'].includes(error.code)) {
        // The GM confirming a cast is not entitled to the caster's private
        // holdings count. Keep the requirement spec and exact reason; strip the
        // owner-private availability before the error ACK leaves this handler.
        if (error.details && error.details.missing) {
          const missing = error.details.missing;
          error.details = { ...error.details, missing: {
            definitionId: missing.definitionId,
            name: missing.name,
            required: missing.required,
            consumeOnCast: missing.consumeOnCast
          } };
        }
        closeApproval(captured.room, command.approval.approvalId, error.code, error.message);
      }
      // P9: a changed class home invalidates the owner's approved price/typed result.
      if (error.code === 'owner_reapproval_required' && command.approval) {closeApproval(captured.room, command.approval.approvalId, 'owner_reapproval_required');}
      // A38: an item-granted approval whose item became ineligible cannot resolve later even if re-equipped.
      if (command.approval && require('../shared/services/itemAbilityEligibility').ITEM_GRANT_INELIGIBLE_CODES.includes(error.code)) {closeApproval(captured.room, command.approval.approvalId, error.code, error.message);}
      // Attribute revalidation: a strike whose striker attribute records changed is closed for explicit owner reapproval.
      if (error.code === 'owner_reapproval_required' && command.approval && strikes.get(captured.room, command.approval.approvalId)) {closeStrike(captured.room, command.approval.approvalId, 'owner_reapproval_required');}
      // P12B: a changed declaration invalidates the owner's approved piece/roll.
      // Review note 8: an approval that can never be consumed is closed instead of blocking re-declaration.
      if (command.approval && blocks.get(captured.room, command.approval.approvalId) && UNCONSUMABLE.includes(error.code)) {
        const entry = blocks.get(captured.room, command.approval.approvalId);
        closeBlock(captured.room, command.approval.approvalId, 'invalidated');
        closeOfferFor(captured.room, entry.approval.attack.commandId, 'invalidated', entry.approval);
      }
      throw error;
    }
    if (staged.existing) {respondInstalled(ack, resultFor(captured.room, staged.existing)); return;}
    try {admit(captured.room, staged);} catch (error) {
      if (require('../services/riposteExecution').isCommand(command) && !actors.knownReceipt(captured.room, captured.uid, command)) {require('../services/riposteExecution').refused(captured.room, command);}
      throw error;
    }
    // Approval consumption is synchronous with installation (no await between).
    if (staged.approved) {(staged.binder || payments).close(captured.room, staged.approved.approval.approvalId, 'consumed');}
    if (staged.materialUpdate?.changed) {pushPrivateInventoryUpdate(captured.room, staged.materialUpdate);}
    if (staged.binder === blocks) {blocks.closeOffer(captured.room, command.commandId, 'consumed', staged.approved.approval);}
    pushBlocking(captured.room, staged.receipt);
    for (const actor of staged.receipt.actors) {
      if (actor.equipmentWear?.broken === true) {
        const brokenItemApprovals = payments.invalidateIneligibleItemApprovals(captured.room, actor.ref);
        for (const item of brokenItemApprovals) {
          closeApproval(captured.room, item.approvalId, item.code, item.reason);
        }
      }
    }
    // Repair N2: the legacy room mirror takes the class home only when this command changed it.
    const classRuntime = require('../shared/services/classResourceRuntime');
    for (const actor of staged.receipt.actors) {
      if (!actor.classPayment) {continue;}
      const home = actors.locate(captured.room, actor.ref).token.state.classPayment;
      const adapter = classRuntime.getSignedAdapter(home?.domain);
      for (const member of new Set([...captured.room.players.values(), captured.room.gm].filter(Boolean))) {
        if (member.userId === actor.ref.ownerUid && member.character?.id === actor.ref.characterId) {
          // Room-authoritative adapters (e.g. Hunter Flow) use dedicated sheet mirrors, never generic client merges.
          if (home.domain === 'hunterFlow' || (adapter && adapter.allowClientSync === false)) {continue;}
          const mirrored = typeof adapter?.mirrorToMemberCharacter === 'function'
            ? adapter.mirrorToMemberCharacter(member, home.value)
            : { ...(member.character.classResource || {}), ...actors.clone(home.value) };
          if (mirrored) {
            member.character = { ...member.character, classResource: mirrored };
          }
        }
      }
    }
    require('../services/hunterFlowSheets').mirrorCommittedFlow(captured.room);
    // Approved cast trigger (T1-T6 follow_up_after_damage) -> P13B-W eight-second declaration window.
    // Opens strictly after the originating cast's atomic payment+damage P7 receipt installs (after_damage).
    let castReactionWindow = null;
    if (captured.isGM && captured.uid === captured.room.gmId && staged.approved && staged.binder === payments) {
      try {
        const castTrigger = require('../services/committedTriggers').afterDamageReactionTrigger(captured.room, staged.receipt);
        if (castTrigger) {
          const { collector } = require('../services/reactionWindows');
          const rawId = actors.hash(['cast-reaction-window:v1', captured.room.id, staged.receipt.commandId, staged.receipt.commitSequence]);
          const requestId = `${rawId.slice(0, 8)}-${rawId.slice(8, 12)}-${rawId.slice(12, 16)}-${rawId.slice(16, 20)}-${rawId.slice(20, 32)}`;
          castReactionWindow = collector.open(captured.room, { uid: captured.uid, gm: true }, {
            roomId: captured.room.id,
            requestId,
            epoch: collector.epochOf(captured.room),
            trigger: { causeId: castTrigger.causeId, moment: castTrigger.moment, occurrence: castTrigger.occurrence, basis: castTrigger.basis },
            source: castTrigger.source,
            invited: castTrigger.invited,
            gmCommit: { refs: [], note: '' }
          });
        }
      } catch (err) {
        // The P7 receipt is already admitted and its approval consumed: no collector error may turn this into a failed ACK.
        // Expected live-only refusals stay silent; anything else is logged and the cast result is still published.
        if (!['window_capacity_manual', 'window_unavailable', 'window_binding_unavailable', 'trigger_occurrence_exists'].includes(err?.code)) {
          console.warn('[cast-reaction-window] collection not opened after admitted receipt', err?.code || err?.message);
        }
        castReactionWindow = null;
      }
    }
    const result = resultFor(captured.room, staged.receipt);
    publishInstalled(captured.room, 'actor_consequence_accepted', result, ack);
    if (castReactionWindow?.fresh) {
      toGm(captured.room, 'reaction_window_changed', { roomId: captured.room.id });
      for (const ref of castReactionWindow.window.invited) {
        if (ref.ownerUid && ref.ownerUid !== captured.room.gmId) {
          toUid(captured.room, ref.ownerUid, 'reaction_window_changed', { roomId: captured.room.id });
        }
      }
    }
  });
  const toUid = (room, uid, event, payload) => {
    for (const [sid, member] of players) {
      if ((member.userId === uid || (member.isGM && room.gmId === uid)) && entitledSession(room, sid, member)) {io.to(sid).emit(event, payload);}
    }
  };
  const toGm = (room, event, payload) => {
    for (const [sid, member] of players) {if (member.isGM && entitledSession(room, sid, member)) {io.to(sid).emit(event, payload);}}
  };
  const resolveCharacterOwnerUid = async (room, characterId) => {
    const cid = privateHoldings.normalizeCharacterId(characterId);
    if (!cid) return null;
    if (firebaseService && typeof firebaseService.getCharacterOwner === 'function') {
      const owner = await firebaseService.getCharacterOwner(cid);
      return owner?.ok && typeof owner.userId === 'string' && owner.userId ? owner.userId : null;
    }
    for (const map of Object.values(room?.gameState?.maps || {})) {
      for (const tok of Object.values(map?.characterTokens || {})) {
        const tokCid = tok?.characterId || tok?.character?.id || tok?.state?.actorContract?.characterId;
        if (tokCid === cid) {
          const tokOwner = tok?.ownerUserId || tok?.state?.actorContract?.ownerUid || null;
          if (tokOwner) return tokOwner;
        }
      }
    }
    for (const member of room?.players?.values?.() || []) {
      if (member?.character?.id === cid && member.userId) return member.userId;
    }
    return room?.gameState?.privateHoldings?.[cid]?.ownerUserId || null;
  };
  const pushPrivateInventoryUpdate = (room, update) => {
    if (!room || !update || !update.holdings) return;
    toUid(room, update.ownerUserId, 'actor_inventory_updated', {
      roomId: room.id,
      holdings: {
        ...actors.clone(update.holdings),
        contractVersion: privateHoldings.CONTRACT_VERSION,
        accessMode: 'owner',
        readOnly: false
      }
    });
    if (room.gmId && room.gmId !== update.ownerUserId && privateHoldings.hasActiveGmShare(room, update.characterId, room.gmId, update.ownerUserId)) {
      toGm(room, 'actor_inventory_updated', {
        roomId: room.id,
        holdings: {
          ...actors.clone(update.holdings),
          contractVersion: privateHoldings.CONTRACT_VERSION,
          accessMode: 'shared-gm',
          readOnly: true
        }
      });
    }
  };
  const interruptActionWindows = (room, causeIds) => {
    const interrupted = require('../services/reactionWindows').collector.interruptByCauses(room, causeIds);
    for (const w of interrupted) {
      toGm(room, 'reaction_window_changed', { roomId: room.id });
      for (const ref of w.invited) {
        if (ref.ownerUid && ref.ownerUid !== room.gmId) {toUid(room, ref.ownerUid, 'reaction_window_changed', { roomId: room.id });}
      }
    }
  };
  const closeApproval = (room, approvalId, code, reason = null) => {
    const entry = payments.get(room, approvalId);
    if (!entry) {return false;}
    const exactReason = typeof reason === 'string' && reason.trim() ? reason : null;
    payments.close(room, approvalId, code, exactReason);
    if (code !== 'consumed') {interruptActionWindows(room, [approvalId]);}
    const approval = entry.approval;
    const includeContext = !!(exactReason || approval?.itemGrant || require('../shared/services/itemAbilityEligibility').ITEM_GRANT_INELIGIBLE_CODES.includes(code));
    const payload = {
      roomId: room.id,
      approvalId,
      contentHash: entry.contentHash,
      code,
      ...(exactReason ? { reason: exactReason } : {}),
      ...(includeContext && approval?.spell?.name ? { spellName: approval.spell.name } : {}),
      ...(includeContext && approval?.itemGrant ? { itemGrant: actors.clone(approval.itemGrant) } : {}),
      ...(includeContext && approval?.source ? { source: actors.clone(approval.source) } : {})
    };
    if (approval?.source?.ownerUid) {toUid(room, approval.source.ownerUid, 'actor_spell_closed', payload);}
    toGm(room, 'actor_spell_closed', payload);
    const consentTarget = payments.consentTargetRef(approval);
    if (entry.targetPolicy && consentTarget?.ownerUid) toUid(room, consentTarget.ownerUid, 'actor_spell_closed', payload);
    return true;
  };
  // Shared trigger foundation v1 (diagnostic): same session fence, writer admission and receipt publication as above.
  require('./committedTriggerHandlers').registerCommittedTriggerHandlers({ run, context, current, confirm, confirmed, liveOnly, admit, resultFor, respond, respondInstalled, publishInstalled, toUid, toGm });
  // First playable passive activation v1 (Heightened Senses +2 flat initiative, fail-closed until creator approval).
  require('./passiveHandlers').registerPassiveHandlers({ run, context, current, confirm, confirmed, liveOnly, admit, writer, resultFor, respond, respondInstalled, publishInstalled, toUid, toGm });
  // Shared placed-effect foundation v1 (traps, inscriptions, totems — unarmed in production until PE1-PE4 creator approval).
  require('./placedEffectHandlers').registerPlacedEffectHandlers({ run, context, current, confirm, confirmed, liveOnly, admit, writer, resultFor, respond, respondInstalled, publishInstalled, deliver, toUid, toGm });
  // P9 owner approval: the owner authorizes their own price/typed result; the GM
  // later adjudicates the cross-actor outcome through one strict actor_consequence.
  for (const event of ['actor_spell_approve', 'actor_spell_prepare_creature']) run(event, async(approval, ack) => {
    const creature = event === 'actor_spell_prepare_creature';
    (creature ? payments.validateCreatureApproval : payments.validateApproval)(approval);
    approval = actors.clone(approval);
    const captured = context(approval.roomId);
    const { room, player, uid } = captured;
    if (creature ? !captured.isGM || uid !== approval.sourceAuthority.gmUid : uid !== approval.source.ownerUid) {actors.fail('forbidden');}
    const contentHash = actors.hash(approval);
    const consumed = payments.consumedReceipt(room, approval.approvalId);
    if (consumed) {
      if (consumed.authorization.approvalHash !== contentHash || (creature ? consumed.submitterUid !== uid : consumed.source?.ownerUid !== uid)) {actors.fail('command_id_conflict');}
      respondInstalled(ack, resultFor(room, consumed)); return;
    }
    const existing = payments.get(room, approval.approvalId);
    if (existing) {
      if (existing.contentHash !== contentHash) {actors.fail('command_id_conflict');}
      if (!creature) {respond(ack, { success: false, code: 'awaiting_gm', approvalId: approval.approvalId, contentHash }); return;}
    }
    if (payments.closedCode(room, approval.approvalId)) {
      // A consumed approval whose receipt was pruned cannot be re-registered or re-confirmed.
      actors.fail(payments.closedCode(room, approval.approvalId) === 'consumed' ? 'retry_window_expired' : `approval_${payments.closedCode(room, approval.approvalId)}`);
    }
    if (approval.actionEpoch !== actors.epoch(room)) {actors.fail('outcome_unknown');}
    payments.checkWindow(room, approval);
    if (!creature && uid !== approval.source.ownerUid) {actors.fail('forbidden');}
    const source = actors.locate(room, approval.source);
    if (!creature && (!actors.permitted(room, player, uid, approval.source, source.token) || source.token.ownerUserId !== uid)) {actors.fail('forbidden');}
    payments.checkAgainstRoom(room, approval);
    const selfState = payments.selfState(room, approval);
    await confirm(captured);
    await confirmPcBundleOwners(captured, approval);
    const afterReceipt = payments.consumedReceipt(room, approval.approvalId);
    if (afterReceipt) {
      if (afterReceipt.authorization.approvalHash !== contentHash || (creature ? afterReceipt.submitterUid !== uid : afterReceipt.source?.ownerUid !== uid)) {actors.fail('command_id_conflict');}
      respondInstalled(ack, resultFor(room, afterReceipt)); return;
    }
    const latest = actors.locate(room, approval.source);
    if (!creature && (!actors.permitted(room, captured.player, uid, approval.source, latest.token) || latest.token.ownerUserId !== uid)) {actors.fail('forbidden');}
    payments.checkAgainstRoom(room, approval);
    if (selfState !== payments.selfState(room, approval)) actors.fail('creature_revalidation_required');
    const afterPending = payments.get(room, approval.approvalId);
    if (afterPending) {
      if (afterPending.contentHash !== contentHash) {actors.fail('command_id_conflict');}
      if (selfState) afterPending.selfState = selfState; // Explicit same-face revalidation only.
      respond(ack, { success: false, code: 'awaiting_gm', approvalId: approval.approvalId, contentHash }); return;
    }
    const closed = payments.closedCode(room, approval.approvalId);
    if (closed) {actors.fail(closed === 'consumed' ? 'retry_window_expired' : `approval_${closed}`);}
    if (approval.actionEpoch !== actors.epoch(room)) {actors.fail('outcome_unknown');}
    payments.checkWindow(room, approval);
    const entry = payments.add(room, { approval: actors.clone(approval), contentHash, ownerUid: uid, ...(selfState ? { selfState } : {}) });
    // M3A: beneficial content aimed at a player character always asks that character's owner. The record is server-derived, never an owner/client flag.
    if (payments.targetConsent(entry.approval) === 'required') {
      payments.ensureTargetPolicy(entry, room.gmId);
      const consentTarget = payments.consentTargetRef(entry.approval);
      toUid(room, consentTarget.ownerUid, 'actor_spell_target_pending', { roomId: room.id, proposal: payments.targetProposal(entry) });
    }
    toGm(room, 'actor_spell_pending', { roomId: room.id, approval: payments.gmProjection(entry), contentHash, submitterUid: uid, ...(entry.targetPolicy ? { targetProposal: payments.targetProposal(entry) } : {}) });
    respond(ack, { success: false, code: 'awaiting_gm', approvalId: approval.approvalId, contentHash });
  });
  run('actor_spell_withdraw', async(data, ack) => {
    actors.keys(data, ['roomId', 'approvalId', 'approval']);
    const { room, uid, isGM } = context(data.roomId);
    const consumed = payments.consumedReceipt(room, data.approvalId);
    if (consumed) {
      if (consumed.source?.kind === 'creature' ? !isGM || consumed.submitterUid !== uid : consumed.source?.ownerUid !== uid) {actors.fail('forbidden');}
      respondInstalled(ack, resultFor(room, consumed)); return;
    }
    const entry = payments.get(room, data.approvalId);
    if (!entry) {
      const closed = payments.closedEntry(room, data.approvalId);
      if (data.approval?.source?.kind === 'character' && closed?.code === 'withdrawn') {
        payments.validateApproval(data.approval);
        if (closed.ownerUid !== uid || data.approval.source.ownerUid !== uid || data.approval.approvalId !== data.approvalId || data.approval.roomId !== room.id) actors.fail('forbidden');
        if (closed.contentHash !== actors.hash(data.approval)) actors.fail('command_id_conflict');
        respond(ack, { success: true, code: 'withdrawn', approvalId: data.approvalId, contentHash: closed.contentHash }); return;
      }
      if (data.approval && closed?.code === 'withdrawn') {
        payments.validateCreatureApproval(data.approval);
        if (!isGM || closed.ownerUid !== uid || data.approval.sourceAuthority.gmUid !== uid || data.approval.approvalId !== data.approvalId || data.approval.roomId !== room.id) actors.fail('forbidden');
        if (closed.contentHash !== actors.hash(data.approval)) actors.fail('command_id_conflict');
        respond(ack, { success: true, code: 'withdrawn', approvalId: data.approvalId, contentHash: closed.contentHash }); return;
      }
      if (data.approval && !payments.closedCode(room, data.approvalId)) {
        payments.validateCreatureApproval(data.approval);
        if (!isGM || data.approval.sourceAuthority.gmUid !== uid || data.approval.approvalId !== data.approvalId || data.approval.roomId !== room.id) actors.fail('forbidden');
        if (data.approval.actionEpoch !== actors.epoch(room)) actors.fail('outcome_unknown');
        payments.checkWindow(room, data.approval);
        payments.close(room, data.approvalId, 'withdrawn', { contentHash: actors.hash(data.approval), ownerUid: uid });
        respond(ack, { success: true, code: 'withdrawn', approvalId: data.approvalId, contentHash: actors.hash(data.approval) }); return;
      }
      actors.fail(payments.closedCode(room, data.approvalId) ? `approval_${payments.closedCode(room, data.approvalId)}` : 'outcome_unknown');
    }
    if (entry.approval.source.kind === 'creature' ? !isGM || entry.ownerUid !== uid : entry.approval.source.ownerUid !== uid) {actors.fail('forbidden');}
    closeApproval(room, data.approvalId, 'withdrawn');
    respond(ack, { success: true, code: 'withdrawn', approvalId: data.approvalId, contentHash: entry.contentHash });
  });
  run('actor_spell_decline', async(data, ack) => {
    actors.keys(data, ['roomId', 'approvalId']);
    const captured = context(data.roomId);
    if (!captured.player.isGM) {actors.fail('forbidden');}
    const consumed = payments.consumedReceipt(captured.room, data.approvalId);
    if (consumed) {respondInstalled(ack, resultFor(captured.room, consumed)); return;}
    if (!payments.get(captured.room, data.approvalId)) {
      const closed = payments.closedEntry(captured.room, data.approvalId);
      const detail = closed ? payments.closedDetail(captured.room, data.approvalId) : null;
      if (closed && require('../shared/services/itemAbilityEligibility').ITEM_GRANT_INELIGIBLE_CODES.includes(closed.code)) {
        actors.fail(`approval_${closed.code}`, closed.reason || detail?.reason || undefined);
      }
      actors.fail('outcome_unknown');
    }
    closeApproval(captured.room, data.approvalId, 'declined');
    respond(ack, { success: true, code: 'declined', approvalId: data.approvalId });
  });
  run('actor_spell_list', async(data, ack) => {
    actors.keys(data, ['roomId', 'approvalId']);
    if (data.approvalId !== undefined && (typeof data.approvalId !== 'string' || !data.approvalId || data.approvalId.length > 128)) {actors.fail('invalid_spell_approval');}
    const { room, player, uid } = context(data.roomId);
    const pending = [];
    for (const entry of [...(payments.pendingFor(room, uid) ? [payments.pendingFor(room, uid)] : [])]) {pending.push({ approval: actors.clone(entry.approval), contentHash: entry.contentHash, own: true });}
    if (player.isGM) {
      for (const entry of payments.listAll(room)) {pending.push({ approval: payments.gmProjection(entry), contentHash: entry.contentHash, submitterUid: entry.ownerUid, targetProposal: payments.targetProposal(entry) });}
    }
    const targetProposals = payments.listAll(room).filter(e => {
      const targetRef = payments.consentTargetRef(e.approval);
      return targetRef?.ownerUid === uid && targetRef?.characterId === player.character?.id && e.targetPolicy?.mode === 'voluntary';
    }).map(payments.targetProposal);
    let closedApproval = null, consumedReceipt = null;
    if (data.approvalId && !payments.get(room, data.approvalId)) {
      const consumed = payments.consumedReceipt(room, data.approvalId);
      if (consumed && (consumed.source?.ownerUid === uid || (consumed.source?.kind === 'creature' && player.isGM && consumed.submitterUid === uid) || player.isGM)) {
        consumedReceipt = resultFor(room, consumed);
      } else {
        const closed = payments.closedEntry(room, data.approvalId);
        const detail = closed ? payments.closedDetail(room, data.approvalId) : null;
        if (closed && (closed.ownerUid === uid || player.isGM)) {
          const reason = closed.reason || detail?.reason || null;
          const hasStaleContext = !!(reason || detail?.itemGrant);
          closedApproval = {
            roomId: room.id,
            approvalId: data.approvalId,
            contentHash: closed.contentHash ?? null,
            code: closed.code,
            ...(reason ? { reason } : {}),
            ...(hasStaleContext && detail?.spellName ? { spellName: detail.spellName } : {}),
            ...(detail?.itemGrant ? { itemGrant: detail.itemGrant } : {})
          };
        }
      }
    }
    const recentClosed = player.isGM ? payments.recentClosedForGm(room) : undefined;
    respond(ack, { success: true, roomId: room.id, pending, targetProposals, ...(closedApproval ? { closedApproval } : {}), ...(consumedReceipt ? { consumedReceipt } : {}), ...(recentClosed ? { recentClosed } : {}) });
  });
  run('actor_spell_target_designate', async(data, ack) => {
    actors.keys(data, ['roomId', 'approvalId', 'contentHash']);
    const captured = context(data.roomId), { room } = captured;
    if (!captured.isGM) actors.fail('forbidden');
    const entry = payments.get(room, data.approvalId);
    if (!entry || entry.contentHash !== data.contentHash || payments.targetConsent(entry.approval) === 'none') actors.fail('target_proposal_changed');
    await confirm(captured);
    if (payments.get(room, data.approvalId) !== entry) actors.fail('outcome_unknown');
    payments.checkAgainstRoom(room, entry.approval);
    if (entry.targetPolicy && entry.targetPolicy.gmUid !== room.gmId) actors.fail('target_proposal_changed');
    payments.ensureTargetPolicy(entry, captured.uid);
    const proposal = payments.targetProposal(entry);
    const consentTarget = payments.consentTargetRef(entry.approval);
    toUid(room, consentTarget.ownerUid, 'actor_spell_target_pending', { roomId: room.id, proposal });
    respond(ack, { success: true, proposal });
  });
  run('actor_spell_target_respond', async(data, ack) => {
    actors.keys(data, ['roomId', 'approvalId', 'proposalId', 'termsHash', 'target', 'accept']);
    if (typeof data.accept !== 'boolean') actors.fail('invalid_target_response');
    const captured = context(data.roomId), { room, uid, player } = captured;
    const receiptConsentTarget = receipt => receipt?.target || (Array.isArray(receipt?.targets) ? receipt.targets[1] : null);
    const consumed = payments.consumedReceipt(room, data.approvalId);
    if (consumed) {
      const p = consumed.targetAcceptance, target = receiptConsentTarget(consumed);
      if (target?.ownerUid !== uid || target?.characterId !== player.character?.id || actors.hash(target) !== actors.hash(data.target)) actors.fail('forbidden');
      if (!p || p.proposalId !== data.proposalId || p.termsHash !== data.termsHash) actors.fail('target_proposal_changed');
      respondInstalled(ack, resultFor(room, consumed)); return;
    }
    const entry = payments.get(room, data.approvalId), p = entry?.targetPolicy;
    if (!entry && payments.closedCode(room, data.approvalId) === 'consumed') actors.fail('retry_window_expired');
    if (!p || p.mode !== 'voluntary' || p.gmUid !== room.gmId || p.proposalId !== data.proposalId || p.termsHash !== data.termsHash) actors.fail('target_proposal_changed');
    const exactOwner = () => {
      const t = payments.consentTargetRef(entry.approval);
      if (!t || t.ownerUid !== uid || player.character?.id !== t.characterId || actors.hash(t) !== actors.hash(data.target) || actors.locate(room, t).token.ownerUserId !== uid) actors.fail('forbidden');
    };
    exactOwner(); await confirm(captured); await confirmPcBundleOwners(captured, entry.approval);
    const afterReceipt = payments.consumedReceipt(room, data.approvalId);
    if (afterReceipt) {
      const accepted = afterReceipt.targetAcceptance, target = receiptConsentTarget(afterReceipt);
      if (target?.ownerUid !== uid || target?.characterId !== player.character?.id || actors.hash(target) !== actors.hash(data.target)) actors.fail('forbidden');
      if (!accepted || accepted.proposalId !== data.proposalId || accepted.termsHash !== data.termsHash) actors.fail('target_proposal_changed');
      respondInstalled(ack, resultFor(room, afterReceipt)); return;
    }
    exactOwner();
    if (payments.get(room, data.approvalId) !== entry || entry.targetPolicy !== p || p.gmUid !== room.gmId || p.bindingHash !== actors.hash(payments.targetTerms(entry))) actors.fail('target_proposal_changed');
    if (entry.approval.actionEpoch !== actors.epoch(room)) actors.fail('outcome_unknown');
    if (!data.accept && require('../shared/services/authoredAbility').isTwoTarget(entry.approval)) {
      // B33: declining the allied-PC consent closes the whole cast before either effect, with zero spend.
      closeApproval(room, data.approvalId, 'declined');
      respond(ack, { success: true, code: 'declined', approvalId: data.approvalId });
      return;
    }
    if (data.accept && p.withdrawn) actors.fail('target_acceptance_withdrawn');
    if (data.accept) p.acceptedUid = uid;
    else { delete p.acceptedUid; p.withdrawn = true; }
    toGm(room, 'actor_spell_pending', { roomId: room.id, approval: payments.gmProjection(entry), contentHash: entry.contentHash, targetProposal: payments.targetProposal(entry) });
    respond(ack, { success: true, proposal: payments.targetProposal(entry) });
  });
  run('actor_propose', async(command, ack) => {
    actors.validateCommand(command);
    // Repair B1: owner spell approvals are consumed only by the GM's direct consequence.
    if (command.approval || command.actors.some(actor => actor.classPayment)) {actors.fail('approval_requires_gm');}
    // P12B: declarations are the owner's direct command; wear is only the GM's approval-bound command.
    if (command.actors.some(actor => actor.blockingDeclaration || actor.equipmentWear)) {actors.fail('blocking_owner_required');}
    const captured = context(command.roomId);
    const { room, player, uid } = captured;
    const old = actors.knownReceipt(room, uid, command);
    if (old) {respondInstalled(ack, resultFor(room, old)); return;}
    const sourceRef = command.source || command.actors[0].ref;
    const source = actors.locate(room, sourceRef);
    const sourceAuthorized = actors.permitted(room, player, uid, sourceRef, source.token);
    if (command.actors.length > 1 && !sourceAuthorized) {actors.fail('forbidden');}
    if (command.actionEpoch !== actors.epoch(room)) {actors.fail('outcome_unknown');}
    await confirm(captured);
    if (sourceAuthorized && !actors.permitted(room, player, uid, sourceRef, actors.locate(room, sourceRef).token)) {actors.fail('forbidden');}
    let pending = proposals.get(room);
    if (!pending) {pending = new Map(); proposals.set(room, pending);}
    const matching = Array.from(pending.values()).find(entry => entry.captured.uid === uid && entry.command.commandId === command.commandId);
    if (matching && matching.contentHash !== actors.hash(command)) {actors.fail('command_id_conflict');}
    if (!matching && (pending.size >= 32 || actors.bytes(Array.from(pending.values()).map(entry => entry.command).concat(command)) > 512 * 1024)) {actors.fail('proposal_capacity');}
    const proposal = matching || { proposalId: require('crypto').randomUUID(), contentHash: actors.hash(command), command: actors.clone(command), captured, sourceRef, sourceAuthorized };
    pending.set(proposal.proposalId, proposal);
    const payload = { success: false, code: 'awaiting_authorization', proposalId: proposal.proposalId, contentHash: proposal.contentHash, command: proposal.command, submitterUid: uid };
    for (const [sid, member] of players) {
      if (member.isGM && entitledSession(room, sid, member)) {io.to(sid).emit('actor_proposal_pending', payload);}
    }
    respond(ack, { success: false, code: payload.code, proposalId: proposal.proposalId, contentHash: proposal.contentHash });
  });
  run('actor_adjudicate', async(data, ack) => {
    actors.keys(data, ['roomId', 'proposalId', 'contentHash']);
    const captured = context(data.roomId);
    if (!captured.player.isGM) {actors.fail('forbidden');}
    const { room } = captured;
    const old = actors.ledger(room).receipts.find(receipt => receipt.authorization.proposalId === data.proposalId);
    if (old) {
      if (old.contentHash !== data.contentHash) {actors.fail('command_id_conflict');}
      respondInstalled(ack, resultFor(room, old)); return;
    }
    const proposal = proposals.get(room)?.get(data.proposalId);
    if (!proposal) {actors.fail('outcome_unknown');}
    if (proposal.contentHash !== data.contentHash) {actors.fail('command_id_conflict');}
    await confirm(captured);
    if (!captured.player.isGM) {actors.fail('forbidden');}
    const owner = proposal.captured;
    if (owner.room !== room || players.get(owner.socketId) !== owner.player || sessionUid(room, owner.player, owner.socketId) !== owner.uid ||
      owner.socketRef.data?.userId !== owner.uid || !owner.socketRef.data?.authenticated ||
      !entitledSession(room, owner.socketId, owner.player) ||
      (proposal.sourceAuthorized && !actors.permitted(room, owner.player, owner.uid, proposal.sourceRef, actors.locate(room, proposal.sourceRef).token))) {actors.fail('forbidden');}
    const staged = actors.stage(room, captured.player, owner.uid, proposal.command,
      { kind: proposal.sourceAuthorized ? 'controller-proposal-gm' : 'member-proposal-gm', authorizerUid: captured.uid, proposalId: proposal.proposalId }, confirmed(room));
    if (staged.existing) {respondInstalled(ack, resultFor(room, staged.existing)); return;}
    admit(room, staged);
    proposals.get(room).delete(data.proposalId);
    const result = resultFor(room, staged.receipt);
    publishInstalled(room, 'actor_consequence_accepted', result, ack);
  });
  run('actor_recovery', async(data, ack) => {
    actors.keys(data, ['roomId', 'ref', 'locator']);
    if (!!data.ref === !!data.locator) {actors.fail('invalid_consequence');}
    const { room, player, uid } = context(data.roomId);
    let token;
    if (data.locator) {
      actors.keys(data.locator, ['kind', 'mapId', 'tokenId']);
      if (!['creature', 'character'].includes(data.locator.kind) || typeof data.locator.mapId !== 'string' || typeof data.locator.tokenId !== 'string' ||
        !actors.own(room.gameState.maps, data.locator.mapId)) {actors.fail('actor_not_found');}
      const map = room.gameState.maps[data.locator.mapId];
      const field = data.locator.kind === 'character' ? 'characterTokens' : 'tokens';
      if (!actors.own(map[field], data.locator.tokenId)) {actors.fail('actor_not_found');}
      token = map[field][data.locator.tokenId];
    } else {token = actors.locate(room, data.ref, true, true).token;}
    // P4 owner-private recovery: GM privilege alone is not private-data consent.
    if (token.ownerUserId ? token.ownerUserId !== uid : !player.isGM) {actors.fail('forbidden');}
    const validated = require('../services/roomCheckpoint').canonicalize(token, 'recovery');
    if (validated.error) {actors.fail('unsupported_actor_contract', validated.error);}
    const recovery = actors.clone({ actorRecovery: token.state?.actorRecovery || null, conditions: token.state?.conditions || [], rawToken: token });
    // Owner-private recovery is not permission to disclose a concealed attacker.
    const redact = value => {
      if (!value || typeof value !== 'object') return value;
      if (value.target?.kind === 'character' && require('../shared/services/authoredCondition').namedRecord(value)) return actors.publicCondition(value);
      return Array.isArray(value) ? value.map(redact) : Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redact(v)]));
    };
    respond(ack, { success: true, recovery: redact(recovery) });
  });
  // P12A owner strike approvals (contract revision 3a §2.6): the same owner-approval flow as P9
  // over the strike registry. Only the GM's direct actor_consequence consumes an entry.
  const strikes = require('../services/strikeApprovals');
  const riposte = require('../services/riposteExecution');
  const closeStrike = (room, approvalId, code) => {
    const entry = strikes.get(room, approvalId);
    if (!entry) {return false;}
    strikes.close(room, approvalId, code);
    if (code !== 'consumed') {interruptActionWindows(room, [approvalId]);}
    const payload = { roomId: room.id, approvalId, contentHash: entry.contentHash, code };
    const event = riposte.isApproval(entry.approval) ? 'actor_riposte_closed' : 'actor_strike_closed';
    toUid(room, entry.approval.source.ownerUid, event, payload); toGm(room, event, payload);
    return true;
  };
  const ownsSource = (room, player, uid, approval) => {
    const source = actors.locate(room, approval.source);
    if (!actors.permitted(room, player, uid, approval.source, source.token) || source.token.ownerUserId !== uid) {actors.fail('forbidden');}
  };
  run('actor_strike_approve', async(approval, ack) => {
    strikes.validateApproval(approval);
    const captured = context(approval.roomId);
    const { room, player, uid } = captured;
    const contentHash = actors.hash(approval);
    const consumed = strikes.consumedReceipt(room, approval.approvalId);
    if (consumed) {
      if (consumed.authorization.approvalHash !== contentHash || consumed.source?.ownerUid !== uid) {actors.fail('command_id_conflict');}
      respondInstalled(ack, resultFor(room, consumed)); return;
    }
    const existing = strikes.get(room, approval.approvalId);
    if (existing) {
      if (existing.contentHash !== contentHash) {actors.fail('command_id_conflict');}
      respond(ack, { success: false, code: 'awaiting_gm', approvalId: approval.approvalId, contentHash }); return;
    }
    if (strikes.closedCode(room, approval.approvalId)) {
      actors.fail(strikes.closedCode(room, approval.approvalId) === 'consumed' ? 'retry_window_expired' : `approval_${strikes.closedCode(room, approval.approvalId)}`);
    }
    if (strikes.foreignId(room, approval.approvalId)) {actors.fail('command_id_conflict');}
    if (approval.actionEpoch !== actors.epoch(room)) {actors.fail('outcome_unknown');}
    strikes.checkWindow(room, approval);
    if (uid !== approval.source.ownerUid) {actors.fail('forbidden');}
    ownsSource(room, player, uid, approval);
    strikes.checkAgainstRoom(room, approval);
    await confirm(captured);
    ownsSource(room, captured.player, uid, approval);
    // Authority checks yield: another request may have registered, closed or consumed this ID.
    const afterAwait = strikes.consumedReceipt(room, approval.approvalId);
    if (afterAwait) {
      if (afterAwait.authorization.approvalHash !== contentHash || afterAwait.source?.ownerUid !== uid) {actors.fail('command_id_conflict');}
      respondInstalled(ack, resultFor(room, afterAwait)); return;
    }
    const pending = strikes.get(room, approval.approvalId);
    if (pending) {
      if (pending.contentHash !== contentHash) {actors.fail('command_id_conflict');}
      respond(ack, { success: false, code: 'awaiting_gm', approvalId: approval.approvalId, contentHash }); return;
    }
    const closed = strikes.closedCode(room, approval.approvalId);
    if (closed) {actors.fail(closed === 'consumed' ? 'retry_window_expired' : `approval_${closed}`);}
    if (strikes.foreignId(room, approval.approvalId)) {actors.fail('command_id_conflict');}
    if (approval.actionEpoch !== actors.epoch(room)) {actors.fail('outcome_unknown');}
    strikes.checkWindow(room, approval);
    strikes.checkAgainstRoom(room, approval);
    const entry = strikes.add(room, { approval: actors.clone(approval), contentHash, ownerUid: uid });
    toGm(room, riposte.isApproval(approval) ? 'actor_riposte_pending' : 'actor_strike_pending', { roomId: room.id, approval: actors.clone(entry.approval), contentHash, submitterUid: uid });
    respond(ack, { success: false, code: 'awaiting_gm', approvalId: approval.approvalId, contentHash });
  });
  run('actor_strike_withdraw', async(data, ack) => {
    actors.keys(data, ['roomId', 'approvalId']);
    const { room, uid } = context(data.roomId);
    const consumed = strikes.consumedReceipt(room, data.approvalId);
    if (consumed) {
      if (consumed.source?.ownerUid !== uid) {actors.fail('forbidden');}
      respondInstalled(ack, resultFor(room, consumed)); return;
    }
    const entry = strikes.get(room, data.approvalId);
    if (!entry) {actors.fail(strikes.closedCode(room, data.approvalId) ? `approval_${strikes.closedCode(room, data.approvalId)}` : 'outcome_unknown');}
    if (entry.approval.source.ownerUid !== uid) {actors.fail('forbidden');}
    closeStrike(room, data.approvalId, 'withdrawn');
    respond(ack, { success: true, code: 'withdrawn', approvalId: data.approvalId, contentHash: entry.contentHash });
  });
  run('actor_strike_decline', async(data, ack) => {
    actors.keys(data, ['roomId', 'approvalId']);
    const captured = context(data.roomId);
    if (!captured.player.isGM) {actors.fail('forbidden');}
    const consumed = strikes.consumedReceipt(captured.room, data.approvalId);
    if (consumed) {respondInstalled(ack, resultFor(captured.room, consumed)); return;}
    if (!strikes.get(captured.room, data.approvalId)) {actors.fail('outcome_unknown');}
    closeStrike(captured.room, data.approvalId, 'declined');
    respond(ack, { success: true, code: 'declined', approvalId: data.approvalId });
  });
  run('actor_strike_list', async(data, ack) => {
    actors.keys(data, ['roomId', 'capability']);
    if (data.capability !== undefined && data.capability !== riposte.CAPABILITY) {actors.fail('invalid_strike_approval');}
    const { room, player, uid } = context(data.roomId);
    const pending = [];
    const selected = strikes.listAll(room).filter(e => riposte.isApproval(e.approval) === (data.capability === riposte.CAPABILITY));
    for (const own of selected.filter(e => e.approval.source.ownerUid === uid)) {pending.push({ approval: actors.clone(own.approval), contentHash: own.contentHash, own: true });}
    if (player.isGM) {
      for (const entry of selected) {pending.push({ approval: actors.clone(entry.approval), contentHash: entry.contentHash, submitterUid: entry.ownerUid });}
    }
    respond(ack, { success: true, roomId: room.id, pending });
  });

  const notifyRiposte = (room, opportunity) => {
    toGm(room, 'actor_riposte_changed', { roomId: room.id });
    toUid(room, opportunity.source.ownerUid, 'actor_riposte_changed', { roomId: room.id });
  };
  run('actor_riposte_parent', async(data, ack) => {
    const c = context(data.roomId); if (!c.player.isGM) {actors.fail('forbidden');} await confirm(c);
    respond(ack, { success: true, roomId: c.room.id, parent: riposte.registerParent(c.room, c.uid, data) });
  });
  run('actor_riposte_offer', async(data, ack) => {
    const c = context(data.roomId); if (!c.player.isGM) {actors.fail('forbidden');}
    await confirm(c);
    const result = riposte.offer(c.room, c.uid, data);
    if (result.receipt) {respondInstalled(ack, resultFor(c.room, result.receipt)); return;}
    respond(ack, { success: true, roomId: c.room.id, opportunity: riposte.project(c.room, result.opportunity, true), fresh: result.fresh });
    notifyRiposte(c.room, result.opportunity);
    if (result.fresh) {
      toUid(c.room, result.opportunity.source.ownerUid, 'reaction_window_changed', { roomId: c.room.id });
      toGm(c.room, 'reaction_window_changed', { roomId: c.room.id });
    }
  });
  run('actor_riposte_list', async(data, ack) => {
    actors.keys(data, ['roomId']); const c = context(data.roomId); await confirm(c);
    respond(ack, { success: true, roomId: c.room.id, viewerRole: c.player.isGM ? 'gm' : 'owner', actionEpoch: actors.epoch(c.room), opportunities: riposte.list(c.room, { uid: c.uid, gm: c.player.isGM }) });
  });
  for (const event of ['actor_riposte_cancel', 'actor_riposte_revalidate']) {
    run(event, async(data, ack) => {
      actors.keys(data, ['roomId', 'opportunityId']); const c = context(data.roomId);
      if (!c.player.isGM) {actors.fail('forbidden');} await confirm(c);
      const p = riposte.get(c.room, data.opportunityId); if (!p) {actors.fail('riposte_opportunity_unavailable');}
      const receipt = riposte.receipt(c.room, p.id);
      if (receipt) {respondInstalled(ack, resultFor(c.room, receipt)); return;}
      if (event === 'actor_riposte_revalidate' && p.attempt && p.attempt.status !== 'refused') {actors.fail('riposte_attempt_unknown');}
      if (p.approvalId && strikes.get(c.room, p.approvalId)) {closeStrike(c.room, p.approvalId, event === 'actor_riposte_cancel' ? 'declined' : 'revalidated');}
      const next = event === 'actor_riposte_cancel' ? riposte.cancel(c.room, p.id) : riposte.revalidate(c.room, p.id);
      respond(ack, { success: true, roomId: c.room.id, opportunity: riposte.project(c.room, next, true) }); notifyRiposte(c.room, next);
    });
  }

  // ── P12B blocking (frozen contract revision 4 §3) ─────────────────────────
  // Declarations are owner/GM-scoped: never in the general token projection or other members' events.
  function pushBlocking(room, receipt) {
    for (const actor of receipt?.actors || []) {
      if (!actor.blocking && !actor.equipmentWear) {continue;}
      let declaration = null;
      try {declaration = blocks.scopedView(actors.locate(room, actor.ref).token);} catch (_) {continue;}
      const payload = { roomId: room.id, ref: actors.clone(actor.ref), declaration, commitSequence: receipt.commitSequence };
      toUid(room, actor.ref.ownerUid, 'actor_blocking_changed', payload);
      if (room.gmId !== actor.ref.ownerUid) {toGm(room, 'actor_blocking_changed', payload);}
    }
  }
  /** §3.9 R4: the offer closes with its recorded outcome; owner and GM are told, nobody may roll it again. */
  function closeOfferFor(room, commandId, code, approval = null) {
    const tombstone = blocks.closeOffer(room, commandId, code, approval);
    if (!tombstone) {return null;}
    if (code !== 'consumed') {interruptActionWindows(room, [commandId, ...(approval?.approvalId ? [approval.approvalId] : [])]);}
    const payload = { roomId: room.id, commandId, code, closed: actors.clone(tombstone) };
    toUid(room, tombstone.target.ownerUid, 'actor_block_offer_closed', payload);
    if (room.gmId !== tombstone.target.ownerUid) {toGm(room, 'actor_block_offer_closed', payload);}
    return tombstone;
  }
  function closeBlock(room, approvalId, code) {
    const entry = blocks.get(room, approvalId);
    if (!entry) {return false;}
    blocks.close(room, approvalId, code);
    if (code !== 'consumed') {interruptActionWindows(room, [approvalId]);}
    const payload = { roomId: room.id, approvalId, contentHash: entry.contentHash, code };
    toUid(room, entry.approval.target.ownerUid, 'actor_block_closed', payload); toGm(room, 'actor_block_closed', payload);
    return true;
  }
  const ownsTarget = (room, player, uid, ref) => {
    const target = actors.locate(room, ref);
    if (!actors.permitted(room, player, uid, ref, target.token) || target.token.ownerUserId !== uid) {actors.fail('forbidden');}
    return target;
  };
  run('actor_blocking_view', async(data, ack) => {
    actors.keys(data, ['roomId', 'ref']);
    const { room, player, uid } = context(data.roomId);
    actors.validateRef(data.ref);
    if (data.ref.kind !== 'character') {actors.fail('invalid_consequence');}
    if (!player.isGM && uid !== data.ref.ownerUid) {actors.fail('forbidden');}
    const located = actors.locate(room, data.ref);
    if (!player.isGM) {ownsTarget(room, player, uid, data.ref);}
    respond(ack, { success: true, roomId: room.id, ref: actors.refFor(located.contract), contractRevision: located.contract.revision, declaration: blocks.scopedView(located.token),
      commitSequence: actors.ledger(room).commitSequence });
  });
  run('actor_block_offer', async(data, ack) => {
    actors.keys(data, ['roomId', 'commandId', 'attack']);
    data = actors.clone(data);
    const captured = context(data.roomId);
    if (!captured.player.isGM) {actors.fail('forbidden');}
    blocks.validateAttack(data.attack);
    const { room } = captured;
    if (data.attack.source.roomId !== room.id) {actors.fail('invalid_block_offer');}
    const check = (recordMiss = false) => {
      actors.assertCanAct(room, data.attack.source);
      const source = actors.locate(room, data.attack.source);
      if (source.contract.revision !== data.attack.sourceRevision) {actors.fail('stale_actor_revision');}
      if (data.attack.authored && actors.locate(room, data.attack.target).contract.revision !== data.attack.authored.targetRevision) actors.fail('stale_actor_revision');
      blocks.checkOfferTarget(room, data.attack, recordMiss ? data.commandId : null);
    };
    check(false);
    await confirm(captured);
    if (!captured.player.isGM) {actors.fail('forbidden');}
    check(true);
    const offer = blocks.addOffer(room, data.commandId, data.attack, blocks.sourceBaseline(room, data.attack.source));
    const payload = { roomId: room.id, commandId: offer.commandId, attack: actors.clone(offer.attack), attackHash: offer.attackHash };
    toUid(room, data.attack.target.ownerUid, 'actor_block_offered', { ...payload, attack: blocks.ownerAttack(offer.attack) });
    respond(ack, { success: true, ...payload });
  });
  run('actor_block_approve', async(approval, ack) => {
    blocks.validateApproval(approval);
    approval = actors.clone(approval);
    const captured = context(approval.roomId);
    const { room, player, uid } = captured;
    if (uid !== approval.target.ownerUid) {actors.fail('forbidden');}
    const contentHash = actors.hash(approval);
    const settled = () => {
      const consumed = blocks.consumedReceipt(room, approval.approvalId);
      if (consumed) {
        if (consumed.authorization.approvalHash !== contentHash || consumed.target?.ownerUid !== uid) {actors.fail('command_id_conflict');}
        respondInstalled(ack, resultFor(room, consumed)); return true;
      }
      const existing = blocks.get(room, approval.approvalId);
      if (existing) {
        if (existing.contentHash !== contentHash) {actors.fail('command_id_conflict');}
        respond(ack, { success: false, code: 'awaiting_gm', approvalId: approval.approvalId, contentHash }); return true;
      }
      const closed = blocks.closedCode(room, approval.approvalId);
      if (closed) {actors.fail(closed === 'consumed' ? 'retry_window_expired' : `approval_${closed}`);}
      if (blocks.foreignId(room, approval.approvalId)) {actors.fail('command_id_conflict');}
      if (approval.actionEpoch !== actors.epoch(room)) {actors.fail('outcome_unknown');}
      blocks.checkWindow(room, approval);
      return false;
    };
    if (settled()) {return;}
    if (uid !== approval.target.ownerUid) {actors.fail('forbidden');}
    ownsTarget(room, player, uid, approval.target);
    blocks.checkAgainstRoom(room, approval);
    await confirm(captured);
    // Authority checks yield: another request may have registered, closed or consumed this ID.
    ownsTarget(room, captured.player, uid, approval.target);
    if (settled()) {return;}
    blocks.checkAgainstRoom(room, approval);
    const entry = blocks.add(room, { approval: actors.clone(approval), contentHash, ownerUid: uid });
    toGm(room, 'actor_block_pending', { roomId: room.id, approval: actors.clone(entry.approval), contentHash, submitterUid: uid });
    respond(ack, { success: false, code: 'awaiting_gm', approvalId: approval.approvalId, contentHash });
  });
  run('actor_block_withdraw', async(data, ack) => {
    actors.keys(data, ['roomId', 'approvalId', 'commandId']);
    const { room, uid } = context(data.roomId);
    if (data.commandId && !data.approvalId) {
      const offer = blocks.getOffer(room, data.commandId) || blocks.closedOffer(room, data.commandId);
      if (!offer) actors.fail('outcome_unknown');
      const target = offer.attack?.target || offer.target;
      if (target.ownerUid !== uid) actors.fail('forbidden');
      if (blocks.listAll(room).some(e => e.approval.attack.commandId === data.commandId)) actors.fail('approval_pending');
      closeOfferFor(room, data.commandId, 'withdrawn');
      respond(ack, { success: true, code: 'withdrawn', commandId: data.commandId }); return;
    }
    const consumed = blocks.consumedReceipt(room, data.approvalId);
    if (consumed) {
      if (consumed.target?.ownerUid !== uid) {actors.fail('forbidden');}
      respondInstalled(ack, resultFor(room, consumed)); return;
    }
    const entry = blocks.get(room, data.approvalId);
    if (!entry) {actors.fail(blocks.closedCode(room, data.approvalId) ? `approval_${blocks.closedCode(room, data.approvalId)}` : 'outcome_unknown');}
    if (entry.approval.target.ownerUid !== uid) {actors.fail('forbidden');}
    closeBlock(room, data.approvalId, 'withdrawn');
    closeOfferFor(room, entry.approval.attack.commandId, 'withdrawn', entry.approval);
    respond(ack, { success: true, code: 'withdrawn', approvalId: data.approvalId, contentHash: entry.contentHash });
  });
  run('actor_block_decline', async(data, ack) => {
    actors.keys(data, ['roomId', 'approvalId', 'commandId', 'attack']);
    const captured = context(data.roomId);
    if (!captured.player.isGM) {actors.fail('forbidden');}
    const { room } = captured;
    if (data.approvalId !== undefined) {
      const consumed = blocks.consumedReceipt(room, data.approvalId);
      if (consumed) {respondInstalled(ack, resultFor(room, consumed)); return;}
      const entry = blocks.get(room, data.approvalId);
      if (!entry) {actors.fail('outcome_unknown');}
      closeBlock(room, data.approvalId, 'declined');
      closeOfferFor(room, entry.approval.attack.commandId, 'voided', entry.approval);
      respond(ack, { success: true, code: 'declined', approvalId: data.approvalId }); return;
    }
    // Withdraw an unapproved offer; an approval naming it can no longer register.
    if (typeof data.commandId !== 'string') {actors.fail('invalid_consequence');}
    if (blocks.listAll(room).some(entry => entry.approval.attack.commandId === data.commandId)) {actors.fail('approval_pending');}
    if (!blocks.getOffer(room, data.commandId) && !blocks.closedOffer(room, data.commandId)) {
      const receipt = actors.ledger(room).receipts.find(r => r.commandId === data.commandId);
      if (receipt) {
        if (receipt.submitterUid !== captured.uid) actors.fail('forbidden');
        respondInstalled(ack, resultFor(room, receipt)); return;
      }
      // A5 positive closure of retained never-registered bytes. This creates only the existing
      // offer tombstone, never action authority. Old epochs/unknown-pruned windows cannot renew it.
      if (!data.attack?.authored) actors.fail('outcome_unknown');
      blocks.validateAttack(data.attack);
      const a = data.attack.authored.attempt;
      if (a.sourceAuthority.gmUid !== captured.uid || a.roomId !== room.id) actors.fail('forbidden');
      if (a.actionEpoch !== actors.epoch(room)) actors.fail('outcome_unknown');
      payments.checkWindow(room, a);
      blocks.addOffer(room, data.commandId, data.attack);
    }
    closeOfferFor(room, data.commandId, 'withdrawn_by_gm');
    respond(ack, { success: true, code: 'offer_closed', commandId: data.commandId });
  });
  run('actor_block_list', async(data, ack) => {
    actors.keys(data, ['roomId']);
    const { room, player, uid } = context(data.roomId);
    const pending = [], offered = [];
    const own = blocks.pendingFor(room, uid);
    if (own) {pending.push({ approval: actors.clone(own.approval), contentHash: own.contentHash, own: true });}
    for (const offer of blocks.listOffers(room)) {
      if (player.isGM || offer.attack.target.ownerUid === uid) {offered.push({ commandId: offer.commandId, attack: player.isGM ? actors.clone(offer.attack) : blocks.ownerAttack(offer.attack), attackHash: offer.attackHash });}
    }
    if (player.isGM) {
      for (const entry of blocks.listAll(room)) {pending.push({ approval: actors.clone(entry.approval), contentHash: entry.contentHash, submitterUid: entry.ownerUid });}
    }
    // §3.9 R4: recorded outcomes of closed offers, for the GM and the target's owner only.
    const closedOffers = blocks.listClosedOffers(room, value => player.isGM || value.target.ownerUid === uid);
    respond(ack, { success: true, roomId: room.id, pending, offered, closedOffers });
  });
  run('actor_inventory_view', async(data, ack) => {
    actors.keys(data, ['roomId', 'characterId']);
    if (!privateHoldings.normalizeCharacterId(data.characterId)) {
      actors.fail('invalid_character_id', 'Invalid characterId.');
    }
    const captured = context(data.roomId);
    const ownerUid = await resolveCharacterOwnerUid(captured.room, data.characterId);
    current(captured);
    if (!ownerUid) {
      actors.fail('PRIVATE_DATA_FORBIDDEN', 'Character ownership could not be verified.');
    }
    const preAccess = privateHoldings.canViewHoldings(captured.room, data.characterId, ownerUid, captured.uid);
    if (!preAccess.allowed) {
      actors.fail('PRIVATE_DATA_FORBIDDEN', 'Access to private inventory holdings is forbidden.');
    }
    await confirm(captured);
    const holdings = privateHoldings.projectHoldingsForViewer(captured.room, data.characterId, ownerUid, captured.uid);
    respond(ack, { success: true, roomId: captured.room.id, holdings });
  });
  run('actor_inventory_sync', async(data, ack) => {
    actors.keys(data, ['roomId', 'characterId', 'items', ...(data && Object.prototype.hasOwnProperty.call(data, 'expectedRevision') ? ['expectedRevision'] : [])]);
    if (!privateHoldings.normalizeCharacterId(data.characterId)) {
      actors.fail('invalid_character_id', 'Invalid characterId.');
    }
    const captured = context(data.roomId);
    const ownerUid = await resolveCharacterOwnerUid(captured.room, data.characterId);
    current(captured);
    if (!ownerUid || ownerUid !== captured.uid) {
      actors.fail('forbidden', 'Only the character owner may mutate private inventory holdings.');
    }
    await confirm(captured);
    const next = actors.clone(captured.room.gameState);
    const stagedMut = privateHoldings.stageOwnerMutation(captured.room, next, {
      characterId: data.characterId,
      ownerUid,
      actorUid: captured.uid,
      items: data.items,
      expectedRevision: data.expectedRevision
    });
    admit(captured.room, { next });
    if (stagedMut.changed) {
      pushPrivateInventoryUpdate(captured.room, {
        characterId: data.characterId,
        ownerUserId: ownerUid,
        changed: true,
        holdings: stagedMut.holdings
      });
    }
    const holdings = privateHoldings.projectHoldingsForViewer(captured.room, data.characterId, ownerUid, captured.uid);
    respond(ack, { success: true, roomId: captured.room.id, holdings });
  });
}
module.exports = { registerActorConsequenceHandlers };
