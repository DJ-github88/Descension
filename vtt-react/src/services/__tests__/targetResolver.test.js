const targetResolver = require('../targetResolver');
const chainPolicy = require('../chainPropagationPolicy');
const chainPropagation = require('../chainPropagation');

describe('MYTHRILL B40/B41 — Client targetResolver & chainPropagation pure modules', () => {
  const gridMetrics = { gridType: 'square', gridSize: 50, feetPerTile: 5, offsetX: 0, offsetY: 0 };
  const pcRef = { kind: 'character', roomId: 'r1', mapId: 'default', tokenId: 'pc', ownerUid: 'u1', characterId: 'c1' };
  const sourceToken = { id: 'pc', position: { x: 25, y: 25 }, state: { actorContract: { version: 1, ...pcRef } } };

  function makeCandidate(id, x, y, hp, rel, hidden = false) {
    const ref = { kind: 'creature', roomId: 'r1', mapId: 'default', tokenId: id, instanceId: `inst-${id}` };
    const token = {
      id,
      name: `Foe ${id}`,
      position: { x, y },
      hiddenFromPlayers: hidden,
      state: { currentHp: hp, maxHp: 30, hiddenFromPlayers: hidden, actorContract: { version: 1, ...ref } }
    };
    return {
      key: targetResolver.refKey(ref),
      ref,
      kind: 'creature',
      token,
      position: token.position,
      currentHp: hp,
      hidden,
      relationship: rel
    };
  }

  test('targetResolver filters hidden tokens strictly before reading names/HP/relationship and ranks deterministically', () => {
    const hiddenClose = makeCandidate('hid', 75, 25, 1, 'enemy', true);
    const farLow = makeCandidate('far', 175, 25, 4, 'enemy', false);
    const nearHigh = makeCandidate('near', 125, 25, 20, 'enemy', false);

    const nearest = targetResolver.resolveCandidates({
      mode: 'single',
      rangeMode: 'ranged',
      rangeFeet: 25,
      restriction: 'enemy',
      selectionMethod: 'nearest'
    }, { sourceRef: pcRef, sourceToken, gridMetrics, candidates: [hiddenClose, farLow, nearHigh] });

    expect(nearest.ok).toBe(true);
    expect(nearest.legalCandidates.map(c => c.ref.tokenId)).toEqual(['far', 'near']);
    expect(nearest.rankedCandidates[0].ref.tokenId).toBe('near');
    expect(JSON.stringify(nearest)).not.toContain('hid');
  });

  test('X04 caster cone: 90° from the caster centre, authored reach, boundary-inclusive target centres, hidden stripped', () => {
    const aim = { x: 275, y: 25 };
    const near = makeCandidate('near', 75, 25, 10, 'enemy');
    const edge = makeCandidate('edge', 125, 125, 10, 'enemy');
    const outAngle = makeCandidate('outAngle', 100, 125, 10, 'enemy');
    const beyond = makeCandidate('beyond', 225, 25, 10, 'enemy');
    const hidden = makeCandidate('hid-cone', 125, 125, 10, 'enemy', true);
    const res = targetResolver.resolveCandidates({
      mode: 'area', aoeShape: 'cone', rangeFeet: 15, aimPos: aim, restriction: 'enemy', maxTargets: 8
    }, { sourceRef: pcRef, sourceToken, gridMetrics, candidates: [near, edge, outAngle, beyond, hidden] });
    expect(res.ok).toBe(true);
    expect(res.legalCandidates.map(c => c.ref.tokenId).sort()).toEqual(['edge', 'near']);
    expect(res.excluded.find(c => c.ref.tokenId === 'beyond').code).toBe('outside_area');
    expect(res.excluded.find(c => c.ref.tokenId === 'outAngle').code).toBe('outside_area');
    expect(JSON.stringify(res)).not.toContain('hid-cone');
    expect(targetResolver.coneContainsPoint({ x: 25, y: 25 }, aim, 150, { x: 125, y: 125 }, 1e-8)).toBe(true);
    expect(targetResolver.coneContainsPoint({ x: 25, y: 25 }, aim, 150, { x: 225, y: 25 }, 1e-8)).toBe(false);
    const drift = targetResolver.validateSelectedTargets({
      mode: 'area', aoeShape: 'cone', rangeFeet: 15, aimPos: aim, restriction: 'enemy', maxTargets: 8
    }, [edge.ref], { stage: 'commit', sourceRef: pcRef, sourceToken, gridMetrics,
      candidates: [near, makeCandidate('edge', 100, 175, 10, 'enemy'), beyond] });
    expect(drift.code).toBe('owner_reapproval_required');
    expect(drift.underlyingCode).toBe('outside_area');
  });

  test('targetResolver supports squareCellOverlap G3/G3a boundary check', () => {
    const origin = { x: 100, y: 100 };
    const sizePx = 100; // covers [50..150] x [50..150]
    expect(targetResolver.squareCellOverlap(origin, sizePx, { x: 1, y: 1 }, 50, 0, 0)).toBe('candidate');
    // Touching cell [150..200] on edge x=150 -> 'edge' (G3a)
    expect(targetResolver.squareCellOverlap(origin, sizePx, { x: 3, y: 1 }, 50, 0, 0)).toBe('edge');
    // Distant cell -> 'outside'
    expect(targetResolver.squareCellOverlap(origin, sizePx, { x: 4, y: 4 }, 50, 0, 0)).toBe('outside');
  });

  test('chainPropagationPolicy enforces the signed PROP-CHAIN-1 scope fail-closed', () => {
    expect(chainPolicy.POLICY.creatorApproval).toEqual({
      reference: 'PROP-CHAIN-1',
      date: '2026-11-29',
      scope: chainPolicy.SIGNED_SCOPE
    });
    expect(chainPolicy.approved()).toBe(true);
    expect(chainPolicy.inScope({ behavior: 'nearest', maxJumps: 2, restriction: 'enemy' }, 'damage').ok).toBe(true);
    expect(chainPolicy.inScope({ behavior: 'nearest', maxJumps: 3, restriction: 'enemy' }, 'damage')).toMatchObject({
      ok: false,
      code: 'chain_target_capacity_exceeded'
    });
    expect(chainPolicy.inScope({ behavior: 'random', maxJumps: 2, restriction: 'enemy' }, 'damage')).toMatchObject({
      ok: false,
      code: 'unsupported_chain_behavior'
    });
    expect(chainPolicy.inScope({ behavior: 'nearest', maxJumps: 2, restriction: 'ally' }, 'damage')).toMatchObject({
      ok: false,
      code: 'unsupported_target_restriction'
    });
    expect(chainPolicy.inScope({ behavior: 'nearest', maxJumps: 2, restriction: 'enemy' }, 'healing')).toMatchObject({
      ok: false,
      code: 'unsupported_chain_effect'
    });
  });

  test('hopProposedAmount applies 0% and non-zero floor-per-hop decay cleanly', () => {
    expect(chainPropagation.hopProposedAmount(12, 0, 0)).toBe(12);
    expect(chainPropagation.hopProposedAmount(12, 1, 0)).toBe(12);
    expect(chainPropagation.hopProposedAmount(12, 2, 0)).toBe(12);

    // 25% decay: 12 -> floor(12 * 0.75) = 9 -> floor(9 * 0.75) = 6
    expect(chainPropagation.hopProposedAmount(12, 0, 25)).toBe(12);
    expect(chainPropagation.hopProposedAmount(12, 1, 25)).toBe(9);
    expect(chainPropagation.hopProposedAmount(12, 2, 25)).toBe(6);
  });

  test('validateChainSelection accepts signed in-scope chains and refuses out-of-scope parameters fail-closed', () => {
    const f1 = makeCandidate('f1', 75, 25, 20, 'enemy');
    const inScopeRes = chainPropagation.validateChainSelection({
      primaryRangeFeet: 30,
      restriction: 'enemy',
      method: 'chain',
      behavior: 'nearest',
      maxJumps: 2,
      hopRangeFeet: 20,
      decayPercent: 0
    }, [f1.ref], { sourceRef: pcRef, sourceToken, gridMetrics, candidates: [f1] });

    expect(inScopeRes.ok).toBe(true);

    const overCapRes = chainPropagation.validateChainSelection({
      primaryRangeFeet: 30,
      restriction: 'enemy',
      method: 'chain',
      behavior: 'nearest',
      maxJumps: 3,
      hopRangeFeet: 20,
      decayPercent: 0
    }, [f1.ref], { sourceRef: pcRef, sourceToken, gridMetrics, candidates: [f1] });

    expect(overCapRes.ok).toBe(false);
    expect(overCapRes.code).toBe('chain_target_capacity_exceeded');

    const randomBehaviorRes = chainPropagation.validateChainSelection({
      primaryRangeFeet: 30,
      restriction: 'enemy',
      method: 'chain',
      behavior: 'random',
      maxJumps: 2,
      hopRangeFeet: 20,
      decayPercent: 0
    }, [f1.ref], { sourceRef: pcRef, sourceToken, gridMetrics, candidates: [f1] });

    expect(randomBehaviorRes.ok).toBe(false);
    expect(randomBehaviorRes.code).toBe('unsupported_chain_behavior');
  });
});
