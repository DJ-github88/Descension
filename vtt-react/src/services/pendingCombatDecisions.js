import { useSpellConsequenceStore } from './spellConsequenceService';
import { useBlockingStore } from './blockingService';
import * as equipmentBlocking from './equipmentBlocking';
import { refOf } from './actorConsequenceService';
import { sameExactRef } from './featherSlash';
import { installedEntries } from './authoredAbilityRegistry';
import { actionId } from './authoredAbility';
import { EPSILON_RANGE, planarDistanceFeet } from './targetResolver';

export const OPEN_PENDING_DECISION_EVENT = 'mythrill:open-pending-decision';

const keyOf = ref => (ref ? `${ref.kind || 'unknown'}:${ref.mapId || ''}:${ref.tokenId || ''}` : '');

const tokenDisplayName = (token, ref, creatureDefs = null) => {
  if (token) {
    return (
      token.state?.customName ||
      token.customName ||
      token.character?.name ||
      token.name ||
      token.creature?.name ||
      (Array.isArray(creatureDefs) ? creatureDefs.find(c => c && c.id === token.creatureId)?.name : creatureDefs?.[token.creatureId]?.name) ||
      token.id ||
      ref?.tokenId ||
      'Unknown'
    );
  }
  return ref?.tokenId || 'Unknown';
};

const findTokenByRef = (tokens, ref) => {
  if (!ref || !Array.isArray(tokens)) return null;
  return (
    tokens.find(token => {
      const candidate = refOf(token);
      if (!candidate) return false;
      if (ref.instanceId && candidate.instanceId) {
        return sameExactRef(candidate, ref);
      }
      return keyOf(candidate) === keyOf(ref);
    }) || null
  );
};

const entryMatchesRef = (entry, targetRef) => {
  if (!entry || !targetRef) return false;
  if (entry.actorRef) {
    if (targetRef.instanceId && entry.actorRef.instanceId) {
      return sameExactRef(entry.actorRef, targetRef);
    }
    return keyOf(entry.actorRef) === keyOf(targetRef);
  }
  return Boolean(entry.tokenId && targetRef.tokenId && entry.tokenId === targetRef.tokenId);
};

const VALID_VALIDITY = {
  valid: true,
  status: 'valid',
  reasonCode: null,
  code: null,
  label: null,
  detail: null,
  reason: null,
  distanceFeet: null,
  rangeFeet: null
};

const makeInvalidValidity = ({ code, label, detail, distanceFeet = null, rangeFeet = null }) => ({
  valid: false,
  status: 'invalid',
  reasonCode: code,
  code,
  label,
  detail,
  reason: detail,
  distanceFeet,
  rangeFeet
});

/**
 * Evaluates live attack validity using A32 range & encounter-membership rules where integrated.
 */
export function evaluateAttackValidity({
  offer,
  sourceToken = null,
  targetToken = null,
  gridSize = 50,
  feetPerTile = 5,
  combat = null,
  hasTokenUniverse = false,
  checkAttackRangeFn = null
} = {}) {
  if (!offer?.attack) {
    return VALID_VALIDITY;
  }
  if (hasTokenUniverse) {
    if (!targetToken) {
      return makeInvalidValidity({
        code: 'target_missing',
        label: 'Target unavailable',
        detail: 'Target token is no longer on the active map.'
      });
    }
    if (!sourceToken) {
      return makeInvalidValidity({
        code: 'source_missing',
        label: 'Attacker unavailable',
        detail: 'Attacking creature token is no longer on the active map.'
      });
    }
  }

  if (
    offer.attack.authored &&
    combat?.isActive === true &&
    Array.isArray(combat.turnOrder) &&
    combat.turnOrder.some(entry => Boolean(entry?.actorRef))
  ) {
    const targetInOrder = combat.turnOrder.some(entry => entryMatchesRef(entry, offer.attack.target));
    if (!targetInOrder) {
      return makeInvalidValidity({
        code: 'target_left_encounter',
        label: 'Target left encounter',
        detail: 'The target left the active combat encounter before confirmation. Nothing was applied or spent.'
      });
    }
    const sourceInOrder = combat.turnOrder.some(entry => entryMatchesRef(entry, offer.attack.source));
    if (!sourceInOrder) {
      return makeInvalidValidity({
        code: 'source_left_encounter',
        label: 'Attacker left encounter',
        detail: 'The attacking creature left the active combat encounter before confirmation. Nothing was applied or spent.'
      });
    }
  }

  const configuredRangeFeet = Number(offer.attack?.authored?.targeting?.rangeFeet ?? offer.attack?.rangeFeet);
  let rangeStatus;
  if (typeof checkAttackRangeFn === 'function') {
    rangeStatus = checkAttackRangeFn({
      offer,
      attack: offer.attack,
      sourceToken,
      targetToken,
      gridSize,
      feetPerTile,
      gridMetrics: { gridSize, feetPerTile }
    });
  } else if (
    Number.isFinite(configuredRangeFeet) &&
    configuredRangeFeet > 0 &&
    offer.attack.source?.mapId &&
    offer.attack.target?.mapId &&
    offer.attack.source.mapId !== offer.attack.target.mapId
  ) {
    rangeStatus = {
      applicable: true,
      ok: false,
      outOfRange: true,
      crossMap: true,
      distanceFeet: Infinity,
      rangeFeet: configuredRangeFeet
    };
  } else {
    rangeStatus = equipmentBlocking.checkAttackRange({
      attack: offer.attack,
      sourceToken,
      targetToken,
      gridMetrics: { gridSize, feetPerTile }
    });
  }

  const outOfRange = Boolean(rangeStatus?.applicable && (rangeStatus.outOfRange === true || rangeStatus.ok === false));
  if (outOfRange) {
    const authoredPrefix = offer.attack?.authored ? 'authored ' : '';
    const distText = Number.isFinite(rangeStatus.distanceFeet) ? `${rangeStatus.distanceFeet.toFixed(1)} ft` : null;
    const detail = rangeStatus.message || (
      rangeStatus.crossMap
        ? `Target is on another map, outside the ${authoredPrefix}${rangeStatus.rangeFeet} ft range. Nothing was applied or spent.`
        : distText
          ? `Target is ${distText} away, outside the ${authoredPrefix}${rangeStatus.rangeFeet} ft range. Nothing was applied or spent.`
          : `Target is outside the ${authoredPrefix}${rangeStatus.rangeFeet} ft range. Nothing was applied or spent.`
    );
    return makeInvalidValidity({
      code: 'target_out_of_range',
      label: 'Out of range',
      detail,
      distanceFeet: rangeStatus.distanceFeet ?? null,
      rangeFeet: rangeStatus.rangeFeet ?? null
    });
  }

  return {
    ...VALID_VALIDITY,
    distanceFeet: rangeStatus?.distanceFeet ?? null,
    rangeFeet: rangeStatus?.rangeFeet ?? null
  };
}

function evaluateSpellValidity({ entry, approval, roomId, allTokens, gridSize, feetPerTile }) {
  if (!approval?.source || !approval?.target || Array.isArray(approval.targets)) {
    return VALID_VALIDITY;
  }
  if (approval.areaSelection || approval.chainTargets || approval.channelTerms) {
    return VALID_VALIDITY;
  }
  if (sameExactRef(approval.source, approval.target) || keyOf(approval.source) === keyOf(approval.target)) {
    return VALID_VALIDITY;
  }
  const def =
    entry?.canonicalDefinition ||
    entry?.entry?.canonicalDefinition ||
    (approval.spell?.definitionId
      ? installedEntries(roomId).find(e => e?.definitionRef && actionId(e.definitionRef) === approval.spell.definitionId)?.canonicalDefinition
      : null) ||
    null;
  const targeting = def?.targeting || entry?.targeting || approval?.targeting || null;
  if (!targeting || targeting.aoeShape || targeting.targetingType === 'area' || def?.propagation || def?.tickEffect) {
    return VALID_VALIDITY;
  }
  const rangeFeet = Number(targeting.rangeFeet);
  if (!Number.isFinite(rangeFeet) || rangeFeet <= 0) {
    return VALID_VALIDITY;
  }
  if (approval.source.mapId && approval.target.mapId && approval.source.mapId !== approval.target.mapId) {
    return makeInvalidValidity({
      code: 'target_out_of_range',
      label: 'Out of range',
      detail: `Target is on another map, outside the ${rangeFeet} ft range. Nothing was applied or spent.`,
      distanceFeet: Infinity,
      rangeFeet
    });
  }
  const sourceToken = findTokenByRef(allTokens, approval.source);
  const targetToken = findTokenByRef(allTokens, approval.target);
  const sPos = sourceToken?.position;
  const tPos = targetToken?.position;
  if (![sPos?.x, sPos?.y, tPos?.x, tPos?.y].every(Number.isFinite)) {
    return VALID_VALIDITY;
  }
  const dist = planarDistanceFeet(
    { x: Number(sPos.x), y: Number(sPos.y) },
    { x: Number(tPos.x), y: Number(tPos.y) },
    { gridSize, feetPerTile }
  );
  if (dist === null) {
    return VALID_VALIDITY;
  }
  if (dist > rangeFeet + EPSILON_RANGE) {
    return makeInvalidValidity({
      code: 'target_out_of_range',
      label: 'Out of range',
      detail: `Target is ${dist.toFixed(1)} ft away, outside the ${rangeFeet} ft range. Nothing was applied or spent.`,
      distanceFeet: dist,
      rangeFeet
    });
  }
  return {
    ...VALID_VALIDITY,
    distanceFeet: dist,
    rangeFeet
  };
}

export function describeTerminalOutcome(code, kind = 'decision') {
  if (!code) return 'Settled or closed';
  const normalized = String(code).replace(/^approval_/, '');
  const map = {
    accepted: 'Settled',
    consumed: 'Settled',
    declined: 'Declined by GM',
    voided: 'Voided by GM',
    withdrawn: kind === 'block' ? 'Block roll withdrawn' : 'Withdrawn before acceptance',
    withdrawn_by_gm: 'Offer withdrawn by GM',
    combat_clock_changed: 'Expired (combat state changed)',
    retry_window_expired: 'Expired (retry window closed)',
    target_left_encounter: 'Invalidated (target left encounter)',
    source_left_encounter: 'Invalidated (attacker left encounter)',
    actor_removed: 'Invalidated (actor removed from encounter)',
    form_ended_before_confirmation: 'Invalidated (form ended)',
    definition_revoked: 'Invalidated (ability revoked)',
    owner_reapproval_required: 'Requires fresh owner approval',
    invalidated: 'Invalidated (could no longer apply)',
    item_not_equipped: 'Invalidated (granting item unequipped)',
    item_copy_mismatch: 'Invalidated (granting item copy swapped)',
    item_broken: 'Invalidated (granting item broke)',
    item_slot_disabled: 'Invalidated (granting item slot disabled)',
    item_ability_mismatch: 'Invalidated (item ability mismatch)',
    item_grant_required: 'Invalidated (item grant required)',
    item_grant_ineligible: 'Invalidated (granting item ineligible)'
  };
  return map[normalized] || `Closed (${normalized.replace(/_/g, ' ')})`;
}

const gmSpellTitle = approval => {
  if (!approval?.spell?.name) return 'Authored spell';
  return approval.spell.name;
};

const findActiveReactionHold = (reactionWindows, ids) => {
  if (!Array.isArray(reactionWindows) || !ids?.length) return null;
  return (
    reactionWindows.find(
      w =>
        w &&
        w.status === 'open' &&
        ['targeting', 'before_roll', 'after_roll', 'on_hit'].includes(w.moment) &&
        ids.includes(w.trigger?.causeId)
    ) || null
  );
};

/**
 * Pure derivation of authorized pending combat decisions for the current viewer (GM or player).
 * Strictly enforces room scoping and viewer authorization (never exposes other players' private work).
 */
export function derivePendingCombatDecisions({
  roomId = null,
  isGM = false,
  uid = null,
  characterId = null,
  spellState = {},
  blockingState = {},
  characterTokens = [],
  creatureTokens = [],
  creatureDefs = null,
  gridSize = 50,
  feetPerTile = 5,
  combat = null,
  reactionWindows = [],
  checkAttackRangeFn = null
} = {}) {
  if (!roomId || !uid) return [];
  const allTokens = [...(characterTokens || []), ...(creatureTokens || [])];
  const hasTokenUniverse = allTokens.length > 0;
  const decisions = [];

  const gmStatusMap = spellState?.gmStatus || {};
  const blockGmStatusMap = blockingState?.gmStatus || {};
  const validValidity = VALID_VALIDITY;

  if (isGM) {
    // 1. Authored spells awaiting GM approval (PC and creature-source)
    for (const entry of Object.values(spellState?.gmPending || {})) {
      const approval = entry?.approval;
      if (!approval || approval.roomId !== roomId) continue;
      const approvalId = approval.approvalId;
      if (!approvalId) continue;
      const gmState = gmStatusMap[approvalId];
      if (gmState?.phase === 'accepted') continue;
      const targetProposal = entry.targetProposal || null;
      const isCreatureSource = approval.source?.kind === 'creature';
      const sourceToken = findTokenByRef(allTokens, approval.source);
      const sourceName = tokenDisplayName(sourceToken, approval.source, creatureDefs);
      const targetName = Array.isArray(approval.targets) && approval.targets.length > 0
        ? approval.targets.map(t => tokenDisplayName(findTokenByRef(allTokens, t), t, creatureDefs)).join(', ')
        : approval.target
          ? tokenDisplayName(findTokenByRef(allTokens, approval.target), approval.target, creatureDefs)
          : 'Area / Self';

      const waitingOnTarget = Boolean(targetProposal && !targetProposal.accepted && !targetProposal.withdrawn);
      const targetWithdrew = Boolean(targetProposal?.withdrawn);
      const unknownState = gmState?.phase === 'unknown';
      const unresolvedState = gmState?.phase === 'unresolved';
      const validity = evaluateSpellValidity({ entry, approval, roomId, allTokens, gridSize, feetPerTile });

      let whoActs = 'You (GM)';
      let statusLabel = 'Needs GM approval';
      let needsMyResponse = true;
      if (!validity.valid) {
        statusLabel = `Invalid — ${validity.label}`;
      } else if (unknownState) {
        statusLabel = 'Outcome unknown — check command';
      } else if (unresolvedState) {
        statusLabel = 'Unresolved — manual reconciliation';
      } else if (targetWithdrew) {
        statusLabel = 'Target withdrew — close attempt';
      } else if (waitingOnTarget) {
        whoActs = targetName;
        statusLabel = `Waiting on ${targetName} (target acceptance)`;
        needsMyResponse = false;
      }

      decisions.push({
        id: `gm-spell:${approvalId}`,
        category: 'spell',
        role: 'gm',
        approvalId,
        title: gmSpellTitle(approval),
        actorsText: `${sourceName} → ${targetName}`,
        whoActs,
        needsMyResponse,
        statusLabel,
        actionLabel: isCreatureSource ? 'Open creature action' : 'Open approval',
        validity,
        navigation: {
          panel: isCreatureSource ? 'creature-spell' : 'gm-spell',
          targetId: `spell:${approvalId}`,
          approvalId,
          actorRef: approval.source,
          spellName: gmSpellTitle(approval)
        }
      });
    }

    // 2. Creature attacks with owner block approval submitted -> awaiting GM confirmation
    const pendingCommandIds = new Set();
    for (const entry of Object.values(blockingState?.gmPending || {})) {
      const approval = entry?.approval;
      if (!approval || approval.roomId !== roomId) continue;
      const commandId = approval.attack?.commandId;
      if (commandId) pendingCommandIds.add(commandId);
      const offer = commandId ? blockingState?.gmOffers?.[commandId] : null;
      const status = commandId ? blockGmStatusMap[commandId] : null;
      if (status?.phase === 'accepted') continue;
      const sourceRef = offer?.attack?.source || approval.source;
      const targetRef = offer?.attack?.target || approval.target;
      const sourceToken = findTokenByRef(creatureTokens, sourceRef);
      const targetToken = findTokenByRef(characterTokens, targetRef);
      const sourceName = tokenDisplayName(sourceToken, sourceRef, creatureDefs);
      const targetName = tokenDisplayName(targetToken, targetRef, creatureDefs);
      const abilityName = offer?.attack?.ability?.name || 'Creature attack';
      const activeHold = findActiveReactionHold(reactionWindows, [commandId, approval.approvalId].filter(Boolean));
      const validity = offer
        ? evaluateAttackValidity({ offer, sourceToken, targetToken, gridSize, feetPerTile, combat, hasTokenUniverse, checkAttackRangeFn })
        : validValidity;

      let whoActs = 'You (GM)';
      let needsMyResponse = true;
      let statusLabel = 'Needs GM confirmation';
      if (!validity.valid) {
        statusLabel = `Invalid — ${validity.label} (GM ruling needed)`;
      } else if (activeHold) {
        whoActs = 'Reaction window';
        needsMyResponse = false;
        statusLabel = `Held by ${String(activeHold.moment || 'reaction').replace(/_/g, ' ')} window`;
      } else if (status?.phase === 'unknown') {
        statusLabel = 'Outcome unknown — check command';
      } else if (['revalidate', 'targetRevalidate', 'blockRuling'].includes(status?.phase)) {
        statusLabel = 'Needs GM ruling';
      }

      decisions.push({
        id: `gm-block-pending:${approval.approvalId}`,
        category: 'block',
        role: 'gm',
        approvalId: approval.approvalId,
        commandId,
        title: abilityName,
        actorsText: `${sourceName} → ${targetName}`,
        whoActs,
        needsMyResponse,
        statusLabel,
        actionLabel: 'Open confirmation',
        validity,
        navigation: {
          panel: 'gm-block-pending',
          targetId: `block-pending:${approval.approvalId}`,
          approvalId: approval.approvalId,
          commandId,
          abilityName
        }
      });
    }

    // 3. Creature attack offers awaiting target player's block response
    for (const offer of Object.values(blockingState?.gmOffers || {})) {
      if (!offer?.commandId || !offer?.attack || pendingCommandIds.has(offer.commandId)) continue;
      if (offer.attack.source?.roomId !== roomId) continue;
      const sourceToken = findTokenByRef(creatureTokens, offer.attack.source);
      const targetToken = findTokenByRef(characterTokens, offer.attack.target);
      const sourceName = tokenDisplayName(sourceToken, offer.attack.source, creatureDefs);
      const targetName = tokenDisplayName(targetToken, offer.attack.target, creatureDefs);
      const abilityName = offer.attack.ability?.name || 'Creature attack';
      const validity = evaluateAttackValidity({ offer, sourceToken, targetToken, gridSize, feetPerTile, combat, hasTokenUniverse, checkAttackRangeFn });

      decisions.push({
        id: `gm-block-offer:${offer.commandId}`,
        category: 'block',
        role: 'gm',
        commandId: offer.commandId,
        title: abilityName,
        actorsText: `${sourceName} → ${targetName}`,
        whoActs: targetName,
        needsMyResponse: false,
        statusLabel: validity.valid ? `Waiting on ${targetName} (block response)` : `Invalid — ${validity.label}`,
        actionLabel: 'Open offer',
        validity,
        navigation: {
          panel: 'gm-block-offer',
          targetId: `block-offer:${offer.commandId}`,
          commandId: offer.commandId,
          abilityName
        }
      });
    }
  } else {
    // Player view: strictly own target block offers, own pending spells, and own voluntary target proposals
    const ownerCustody = blockingState?.ownerCustody || null;

    // 1. Creature attack offers targeting this player's exact owned character
    for (const offer of Object.values(blockingState?.offers || {})) {
      if (!offer?.commandId || !offer?.attack) continue;
      if (offer.attack.source?.roomId !== roomId) continue;
      if (offer.attack.target?.ownerUid !== uid) continue;
      if (characterId && offer.attack.target?.characterId && offer.attack.target.characterId !== characterId) continue;

      const sourceToken = findTokenByRef(creatureTokens, offer.attack.source);
      const targetToken = findTokenByRef(characterTokens, offer.attack.target);
      const sourceName = tokenDisplayName(sourceToken, offer.attack.source, creatureDefs);
      const targetName = tokenDisplayName(targetToken, offer.attack.target, creatureDefs);
      const abilityName = offer.attack.ability?.name || 'Creature attack';
      const validity = evaluateAttackValidity({ offer, sourceToken, targetToken, gridSize, feetPerTile, combat, hasTokenUniverse, checkAttackRangeFn });

      const serverSubmitted = Boolean(blockingState?.ownPending?.[offer.commandId]);
      const custodySubmitted =
        ownerCustody?.approval?.attack?.commandId === offer.commandId &&
        ['awaiting', 'prepared', 'unknown'].includes(ownerCustody?.phase);
      const alreadySubmitted = serverSubmitted || custodySubmitted;

      decisions.push({
        id: `owner-block:${offer.commandId}`,
        category: 'block',
        role: 'player',
        commandId: offer.commandId,
        title: abilityName,
        actorsText: `${sourceName} → ${targetName}`,
        whoActs: alreadySubmitted ? 'GM' : 'You',
        needsMyResponse: !alreadySubmitted,
        statusLabel: !validity.valid
          ? `Invalid — ${validity.label}`
          : alreadySubmitted
            ? 'Waiting on GM confirmation'
            : 'Needs your block response',
        actionLabel: alreadySubmitted ? 'Open block status' : 'Open block panel',
        validity,
        navigation: {
          panel: 'owner-block',
          targetId: `block-offer:${offer.commandId}`,
          commandId: offer.commandId,
          abilityName
        }
      });
    }

    // 2. Own authored spell pending or requiring owner follow-up
    const ownPendingApproval =
      spellState?.ownPending?.approval?.roomId === roomId &&
      spellState.ownPending.approval.source?.ownerUid === uid &&
      spellState.ownPending.approval.source?.kind !== 'creature'
        ? spellState.ownPending.approval
        : null;

    const ownerStatus = spellState?.ownerStatus || null;
    const statusApproval =
      ownerStatus?.latest?.approval?.roomId === roomId &&
      ownerStatus.latest.approval.source?.ownerUid === uid &&
      ownerStatus.latest.approval.source?.kind !== 'creature'
        ? ownerStatus.latest.approval
        : null;

    const ownerRecoveryActive = Boolean(
      statusApproval && ['reapproval', 'unknown', 'unresolved', 'prepared'].includes(ownerStatus?.phase)
    );
    const spellApproval = ownerRecoveryActive ? statusApproval : ownPendingApproval;
    if (spellApproval) {
      const approvalId = spellApproval.approvalId;
      const sourceToken = findTokenByRef(allTokens, spellApproval.source);
      const sourceName = tokenDisplayName(sourceToken, spellApproval.source, creatureDefs);
      const targetName = Array.isArray(spellApproval.targets) && spellApproval.targets.length > 0
        ? spellApproval.targets.map(t => tokenDisplayName(findTokenByRef(allTokens, t), t, creatureDefs)).join(', ')
        : spellApproval.target
          ? tokenDisplayName(findTokenByRef(allTokens, spellApproval.target), spellApproval.target, creatureDefs)
          : 'Area / Self';
      const needsOwnerAction = ownerRecoveryActive;
      const statusLabel =
        ownerStatus?.phase === 'reapproval'
          ? 'Terms changed — re-approve spell'
          : ownerStatus?.phase === 'unknown' || ownerStatus?.phase === 'prepared'
            ? 'Outcome unknown — check spell'
            : ownerStatus?.phase === 'unresolved'
              ? 'Unresolved — reconcile with GM'
              : 'Waiting on GM approval';

      decisions.push({
        id: `owner-spell:${approvalId}`,
        category: 'spell',
        role: 'player',
        approvalId,
        title: gmSpellTitle(spellApproval),
        actorsText: `${sourceName} → ${targetName}`,
        whoActs: needsOwnerAction ? 'You' : 'GM',
        needsMyResponse: needsOwnerAction,
        statusLabel,
        actionLabel: needsOwnerAction ? 'Resume spell' : 'Open spell status',
        validity: validValidity,
        navigation: {
          panel: 'owner-spell',
          targetId: `spell:${approvalId}`,
          approvalId,
          spellId: spellApproval.spell?.definitionId,
          itemGrant: spellApproval.itemGrant || null,
          origin: ownerStatus?.latest?.origin || { producer: 'pending-decisions-hud', slotIndex: null }
        }
      });
    }

    // 3. Voluntary target spell consent proposals directed at this player's character
    for (const proposal of spellState?.targetProposals || []) {
      if (!proposal?.proposalId || proposal.withdrawn || proposal.accepted) continue;
      if (characterId && proposal.target?.characterId !== characterId) continue;
      if (proposal.target?.ownerUid && proposal.target.ownerUid !== uid) continue;
      const targetToken = findTokenByRef(characterTokens, proposal.target);
      const targetName = tokenDisplayName(targetToken, proposal.target, creatureDefs);
      const proposalAmount = proposal.healing?.proposedAmount;
      const amountText = Number.isFinite(proposalAmount) ? ` — healing ${proposalAmount}` : '';
      decisions.push({
        id: `target-consent:${proposal.proposalId}`,
        category: 'spell',
        role: 'player',
        approvalId: proposal.approvalId,
        proposalId: proposal.proposalId,
        title: proposal.twoTarget
          ? 'Two-target cast: damage + allied healing'
          : proposal.healing ? 'Healing proposal' : proposal.bundle ? 'Effect bundle proposal' : 'Voluntary condition proposal',
        actorsText: `${proposal.source || 'Caster'} → ${targetName}`,
        whoActs: 'You',
        needsMyResponse: true,
        statusLabel: proposal.twoTarget
          ? `Needs your decision${amountText} — accept settles both effects with one payment`
          : 'Needs your acceptance',
        actionLabel: proposal.twoTarget ? 'Review consent terms' : 'Open proposal',
        validity: validValidity,
        navigation: {
          panel: 'target-consent',
          targetId: `spell-target:${proposal.proposalId}`,
          proposalId: proposal.proposalId,
          twoTarget: proposal.twoTarget === true
        }
      });
    }
  }

  decisions.sort((a, b) => {
    if (a.needsMyResponse !== b.needsMyResponse) return a.needsMyResponse ? -1 : 1;
    if (a.validity.valid !== b.validity.valid) return !a.validity.valid ? -1 : 1;
    if (a.category !== b.category) return a.category === 'block' ? -1 : 1;
    return a.id.localeCompare(b.id);
  });

  return decisions;
}

function findMatchingCard(containerSelector, cardSelector, needle) {
  if (typeof document === 'undefined') return null;
  const container = document.querySelector(containerSelector);
  if (!container) return null;
  const cards = Array.from(container.querySelectorAll(cardSelector));
  if (!cards.length) return container;
  if (needle) {
    const matched = cards.find(card => (card.querySelector('h4')?.textContent || card.textContent || '').includes(needle));
    if (matched) return matched;
  }
  return cards[0];
}

function focusDecisionElement(nav) {
  if (typeof document === 'undefined' || !nav) return false;
  let target = null;
  if (nav.panel === 'gm-spell') {
    target = findMatchingCard('.p9-gm', 'article.p9-gm-card', nav.spellName);
  } else if (nav.panel === 'gm-block-pending') {
    target = findMatchingCard('.p12b-gm', 'article[aria-label="Pending block roll"]', nav.abilityName);
  } else if (nav.panel === 'gm-block-offer') {
    target = findMatchingCard('.p12b-gm', 'article.p12-gm-card', nav.abilityName);
  } else if (nav.panel === 'owner-block') {
    target = findMatchingCard('.p12b-panel', 'article.p12-gm-card', nav.abilityName) || document.querySelector('.p12b-panel');
  } else if (nav.panel === 'owner-spell') {
    target = document.querySelector('.p9-panel');
  } else if (nav.panel === 'creature-spell') {
    target = document.querySelector('[aria-label="Creature ability action"]');
  } else if (nav.panel === 'target-consent') {
    const section = document.querySelector('section[aria-label="Target Stunned notices"]');
    const details = section?.closest('details');
    if (details) details.open = true;
    target = nav.proposalId ? document.getElementById(`p9-target-proposal-${nav.proposalId}`) : null;
    target = target || section || details;
  }
  if (!target) return false;
  try {
    if (typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  } catch (_) {}
  target.classList?.add('pcd-focus-highlight');
  setTimeout(() => {
    try {
      target.classList?.remove('pcd-focus-highlight');
    } catch (_) {}
  }, 1600);
  const focusable = target.querySelector?.('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])');
  if (focusable && typeof focusable.focus === 'function') {
    focusable.focus();
  } else if (typeof target.focus === 'function') {
    if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
    target.focus();
  }
  return true;
}

/**
 * Expands the combat adjudication layer, opens the existing panel for the pending decision,
 * and scrolls/focuses the exact decision card without duplicating settlement logic.
 */
export function openPendingCombatDecision(decision) {
  if (!decision?.navigation) return false;
  const nav = decision.navigation;
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(
        new CustomEvent(OPEN_PENDING_DECISION_EVENT, {
          detail: {
            decisionId: decision.id,
            panel: nav.panel,
            targetId: nav.targetId
          }
        })
      );
    } catch (_) {}
  }

  if (nav.panel === 'owner-block') {
    useBlockingStore.setState({ ownerOpen: true });
  } else if (nav.panel === 'owner-spell' && nav.spellId) {
    useSpellConsequenceStore.setState({
      owner: {
        spellId: nav.spellId,
        ...(nav.itemGrant ? { itemGrant: nav.itemGrant } : {}),
        origin: nav.origin || { producer: 'pending-decisions-hud', slotIndex: null }
      }
    });
  } else if (nav.panel === 'creature-spell') {
    const approvalId =
      nav.approvalId ||
      decision.approvalId ||
      (typeof decision.id === 'string' ? decision.id.replace(/^gm-spell:/, '') : null) ||
      null;
    useSpellConsequenceStore.setState({ creatureOpen: true, activeCreatureApprovalId: approvalId });
  }

  const runFocus = () => {
    if (!focusDecisionElement(nav)) {
      setTimeout(() => focusDecisionElement(nav), 60);
    }
  };
  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    window.requestAnimationFrame(runFocus);
  } else {
    setTimeout(runFocus, 0);
  }
  return true;
}
