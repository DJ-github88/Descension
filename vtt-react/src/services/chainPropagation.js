/** MYTHRILL B41 — Shared Chain Propagation Hop Resolver & Decay Arithmetic (`authored-chain:v1`).
 *
 * Reuses B40's `targetResolver` for each hop so visibility, relationship, same-map,
 * distinct-creature, and range checks are identical across single-target and per-hop chain resolution.
 *
 * Pure CommonJS, zero object/array spread syntax (`...`), zero RNG, zero store/network deps.
 */
const { canonical, sha256Hex } = require('./canonicalHash');
const targetResolver = require('./targetResolver');
const chainPolicy = require('./chainPropagationPolicy');

/** The falloff amount for one hop, from the ORIGINAL roll total only: floor(total x (1 - decay)^hop), rounded down once.
 * It never reads an earlier target's defended or applied amount; each target's own defenses are resolved afterwards, per target. */
function hopProposedAmount(baseTotal, hopIndex, decayPercent) {
  if (!Number.isSafeInteger(baseTotal) || baseTotal < 0) {
    throw Error('Base roll total must be a nonnegative whole number.');
  }
  if (!Number.isSafeInteger(hopIndex) || hopIndex < 0) {
    throw Error('Hop index must be a nonnegative whole number.');
  }
  if (!Number.isSafeInteger(decayPercent) || decayPercent < 0 || decayPercent > chainPolicy.MAX_DECAY_PERCENT) {
    throw Error('Decay percent must be a whole number from 0 to ' + chainPolicy.MAX_DECAY_PERCENT + '.');
  }
  if (hopIndex > chainPolicy.MAX_CHAIN_JUMPS) {
    throw Error('Hop index exceeds the Chain limit of ' + chainPolicy.MAX_CHAIN_JUMPS + ' additional targets.');
  }
  if (hopIndex === 0 || decayPercent === 0) return baseTotal;
  let numerator = baseTotal;
  let denominator = 1;
  for (let i = 0; i < hopIndex; i += 1) {
    numerator *= (100 - decayPercent);
    denominator *= 100;
  }
  if (!Number.isSafeInteger(numerator)) throw Error('Base roll total is too large for exact Chain falloff.');
  return (numerator - (numerator % denominator)) / denominator;
}

/** What one hop is expected to carry, given whether the GM recorded the primary target as hit. A primary miss stops the chain:
 * no later target is reached and each carries 0. A hit always continues, including a hit that temporary HP absorbed in full or that
 * defenses reduced to 0 - only the GM's explicit primary Hit/Miss decides, never the amount applied to HP. */
function hopExpectation(baseTotal, hopIndex, decayPercent, primaryHit) {
  if (hopIndex > 0 && primaryHit !== true) return { reached: false, proposedAmount: 0 };
  return { reached: true, proposedAmount: hopProposedAmount(baseTotal, hopIndex, decayPercent) };
}

function validChainSpec(chainSpec) {
  if (!chainSpec || typeof chainSpec !== 'object' || Array.isArray(chainSpec)) {
    return { ok: false, code: 'invalid_spell_approval', reason: 'Chain terms are missing or invalid.' };
  }
  if (chainSpec.method !== undefined && chainSpec.method !== 'chain') {
    return { ok: false, code: 'invalid_spell_approval', reason: 'Only chain propagation is supported.' };
  }
  if (!chainPolicy.APPROVED_BEHAVIORS.includes(chainSpec.behavior)) {
    return { ok: false, code: 'unsupported_chain_behavior', reason: 'Chain behavior "' + chainSpec.behavior + '" stays GM-managed: ' + chainPolicy.OUT_OF_SCOPE_REASON };
  }
  if (!Number.isSafeInteger(chainSpec.primaryRangeFeet) || chainSpec.primaryRangeFeet < 1 || chainSpec.primaryRangeFeet > 300) {
    return { ok: false, code: 'invalid_spell_approval', reason: 'Primary range must be 1..300 ft.' };
  }
  if (!Number.isSafeInteger(chainSpec.hopRangeFeet) || chainSpec.hopRangeFeet < 1 || chainSpec.hopRangeFeet > 300) {
    return { ok: false, code: 'invalid_spell_approval', reason: 'Chain hop range must be 1..300 ft.' };
  }
  if (!Number.isSafeInteger(chainSpec.maxJumps) || chainSpec.maxJumps < 1 || chainSpec.maxJumps > chainPolicy.MAX_CHAIN_JUMPS) {
    return { ok: false, code: 'chain_target_capacity_exceeded', reason: 'Chain additional target count must be 1..' + chainPolicy.MAX_CHAIN_JUMPS + '; more stays GM-managed.' };
  }
  if (!Number.isSafeInteger(chainSpec.decayPercent) || chainSpec.decayPercent < 0 || chainSpec.decayPercent > chainPolicy.MAX_DECAY_PERCENT) {
    return { ok: false, code: 'invalid_spell_approval', reason: 'Chain decay must be 0..' + chainPolicy.MAX_DECAY_PERCENT + '%.' };
  }
  if (!chainPolicy.APPROVED_RESTRICTIONS.includes(chainSpec.restriction)) {
    return { ok: false, code: 'unsupported_target_restriction', reason: 'Chain targets enemies only; other restrictions stay GM-managed.' };
  }
  return { ok: true };
}

function resolveChainSequence(chainSpec, primaryRef, world) {
  if (!chainPolicy.approved()) {
    return { ok: false, code: 'chain_propagation_unapproved', reason: chainPolicy.UNAPPROVED_REASON };
  }
  const specCheck = validChainSpec(chainSpec);
  if (!specCheck.ok) return specCheck;

  const safeWorld = world || {};
  const sourcePos = safeWorld.sourceToken && safeWorld.sourceToken.position;
  const hop0Spec = {
    mode: 'single',
    originPos: sourcePos,
    rangeMode: 'ranged',
    rangeFeet: chainSpec.primaryRangeFeet,
    restriction: chainSpec.restriction,
    actorKinds: ['creature'],
    selectionMethod: 'manual',
    minTargets: 1,
    maxTargets: 1
  };
  const hop0Validation = targetResolver.validateSelectedTargets(hop0Spec, [primaryRef], safeWorld);
  if (!hop0Validation.ok) {
    return {
      ok: false,
      code: hop0Validation.code,
      underlyingCode: hop0Validation.underlyingCode,
      reason: hop0Validation.reason,
      cause: hop0Validation.cause
    };
  }

  let primaryCandidate = null;
  const legalHop0 = hop0Validation.resolved.legalCandidates;
  for (let i = 0; i < legalHop0.length; i += 1) {
    if (targetResolver.sameRef(legalHop0[i].ref, primaryRef)) {
      primaryCandidate = legalHop0[i];
      break;
    }
  }
  if (!primaryCandidate) {
    return { ok: false, code: 'authored_target_mismatch', reason: 'Primary chain target is not legal.' };
  }

  const hops = [
    {
      hopIndex: 0,
      ref: primaryCandidate.ref,
      key: primaryCandidate.key,
      name: primaryCandidate.name,
      position: primaryCandidate.position,
      currentHp: primaryCandidate.currentHp,
      distanceFeet: primaryCandidate.distanceFeet,
      tied: false,
      tiedRefs: []
    }
  ];
  const visitedRefs = [primaryCandidate.ref];
  const maxTotalTargets = Math.min(1 + chainSpec.maxJumps, chainPolicy.MAX_CHAIN_TARGETS);
  const submitted = Array.isArray(safeWorld.submittedTargets) ? safeWorld.submittedTargets : null;

  for (let h = 1; h < maxTotalTargets; h += 1) {
    const prevPos = hops[hops.length - 1].position;
    if (!prevPos || !Number.isFinite(prevPos.x) || !Number.isFinite(prevPos.y)) {
      return {
        ok: false,
        code: 'manual_targeting_geometry_required',
        reason: 'Previous chain target is missing valid grid coordinates for the next hop.'
      };
    }

    const hopSpec = {
      mode: 'single',
      originPos: prevPos,
      rangeMode: 'ranged',
      rangeFeet: chainSpec.hopRangeFeet,
      restriction: chainSpec.restriction,
      actorKinds: ['creature'],
      selectionMethod: chainSpec.behavior,
      excludeRefs: visitedRefs
    };
    const hopRes = targetResolver.resolveCandidates(hopSpec, safeWorld);
    if (!hopRes.ok) {
      return { ok: false, code: hopRes.code, underlyingCode: hopRes.code, reason: hopRes.reason };
    }
    if (!hopRes.legalCandidates.length) {
      break;
    }

    let chosen = hopRes.rankedCandidates[0];
    if (hopRes.tied && submitted && submitted[h]) {
      for (let k = 0; k < hopRes.rankedCandidates.length; k += 1) {
        if (targetResolver.sameRef(hopRes.rankedCandidates[k].ref, submitted[h])) {
          chosen = hopRes.rankedCandidates[k];
          break;
        }
      }
    }

    hops.push({
      hopIndex: h,
      ref: chosen.ref,
      key: chosen.key,
      name: chosen.name,
      position: chosen.position,
      currentHp: chosen.currentHp,
      distanceFeet: chosen.distanceFeet,
      // Exact ties are the GM's to decide: every equally-ranked eligible target at this hop, in resolver order.
      tied: hopRes.tied === true,
      tiedRefs: hopRes.tied === true ? hopRes.rankedCandidates.map(function (c) { return c.ref; }) : []
    });
    visitedRefs.push(chosen.ref);
  }

  const targetRefs = hops.map(function (hop) { return hop.ref; });
  return {
    ok: true,
    hops: hops,
    targetRefs: targetRefs,
    orderHash: sha256Hex(canonical(targetRefs))
  };
}

function validateChainSelection(chainSpec, submittedTargets, world) {
  if (!chainPolicy.approved()) {
    return { ok: false, code: 'chain_propagation_unapproved', reason: chainPolicy.UNAPPROVED_REASON };
  }
  const specCheck = validChainSpec(chainSpec);
  if (!specCheck.ok) return specCheck;

  const safeWorld = world || {};
  const stage = safeWorld.stage || 'approval';
  const sourceRef = safeWorld.sourceRef || (safeWorld.sourceToken ? targetResolver.refOfToken(safeWorld.sourceToken) : null);

  if (!Array.isArray(submittedTargets) || submittedTargets.length < 1) {
    return { ok: false, code: 'authored_target_mismatch', reason: 'Select at least one primary creature target for the chain spell.' };
  }
  const maxTotalTargets = Math.min(1 + chainSpec.maxJumps, chainPolicy.MAX_CHAIN_TARGETS);
  if (submittedTargets.length > maxTotalTargets || submittedTargets.length > chainPolicy.MAX_CHAIN_TARGETS) {
    return {
      ok: false,
      code: 'chain_target_capacity_exceeded',
      reason: 'Submitted chain targets exceed the spell or technical limit (' + maxTotalTargets + ').'
    };
  }

  const candidateByKey = new Map();
  const rawCandidates = Array.isArray(safeWorld.candidates) ? safeWorld.candidates : [];
  for (let i = 0; i < rawCandidates.length; i += 1) {
    const c = rawCandidates[i];
    if (!c) continue;
    const r = c.ref || (c.token ? targetResolver.refOfToken(c.token) : null);
    const k = (typeof c.key === 'string' && c.key) ? c.key : (r ? targetResolver.refKey(r) : '');
    if (k) candidateByKey.set(k, c);
  }

  const seenKeys = new Set();
  for (let i = 0; i < submittedTargets.length; i += 1) {
    const tRef = submittedTargets[i];
    if (!tRef || typeof tRef !== 'object') {
      return { ok: false, code: 'invalid_spell_approval', reason: 'Chain target reference is invalid.' };
    }
    if (sourceRef && targetResolver.sameRef(sourceRef, tRef)) {
      return { ok: false, code: 'source_in_targets', reason: 'Caster cannot be included in chain targets.' };
    }
    if (tRef.kind !== 'creature') {
      return { ok: false, code: 'unsupported_area_target_kind', reason: 'Chain execution supports creature targets only; player character targets are excluded.' };
    }
    if (sourceRef && (tRef.roomId !== sourceRef.roomId || tRef.mapId !== sourceRef.mapId)) {
      return { ok: false, code: 'cross_map_target', reason: 'All chain targets must be on the caster map.' };
    }
    const tKey = targetResolver.refKey(tRef);
    if (seenKeys.has(tKey)) {
      return { ok: false, code: 'duplicate_target_actor', reason: 'Chain spells cannot revisit the same creature.' };
    }
    seenKeys.add(tKey);

    const cand = candidateByKey.get(tKey);
    if (!cand || cand.hidden === true || cand.visible === false || targetResolver.isTokenHidden(cand.token)) {
      if (stage === 'commit') {
        return {
          ok: false,
          code: 'owner_reapproval_required',
          underlyingCode: 'actor_not_found',
          reason: 'A selected chain target is no longer available on the map. Nothing was applied or spent; review targets and approve again.'
        };
      }
      return {
        ok: false,
        code: 'actor_not_found',
        reason: 'Selected target is unavailable on the current map.'
      };
    }
  }

  const seq = resolveChainSequence(
    chainSpec,
    submittedTargets[0],
    Object.assign({}, safeWorld, { submittedTargets: submittedTargets })
  );
  if (!seq.ok) return seq;

  let orderChanged = submittedTargets.length !== seq.targetRefs.length;
  if (!orderChanged) {
    for (let i = 0; i < submittedTargets.length; i += 1) {
      if (!targetResolver.sameRef(submittedTargets[i], seq.targetRefs[i])) {
        orderChanged = true;
        break;
      }
    }
  }

  if (orderChanged) {
    if (stage === 'commit') {
      return {
        ok: false,
        code: 'owner_reapproval_required',
        underlyingCode: 'chain_target_order_changed',
        reason: 'The chain target order or eligible targets changed after approval. Nothing was applied or spent; review the updated chain targets and approve again.'
      };
    }
    return {
      ok: false,
      code: 'chain_target_order_mismatch',
      reason: 'Submitted chain targets do not match the deterministic hop order for the current map state.'
    };
  }

  return seq;
}

module.exports = {
  hopProposedAmount: hopProposedAmount,
  hopExpectation: hopExpectation,
  validChainSpec: validChainSpec,
  resolveChainSequence: resolveChainSequence,
  validateChainSelection: validateChainSelection
};
