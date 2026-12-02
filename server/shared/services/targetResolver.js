/** MYTHRILL B40/X04 — Shared Candidate & Target Validation Interface (`target-resolver:v1`).
 *
 * Pure CommonJS module shared between client (`vtt-react/src/services/targetResolver.js`)
 * and server (`server/shared/services/targetResolver.js` via `sync-shared.js`).
 *
 * Constraints:
 *   - Pure CommonJS, zero object/array spread syntax (`...`).
 *   - Zero RNG, zero store/network dependencies, zero state mutation.
 *   - Privacy-first: hidden tokens (`hidden === true || visible === false || isTokenHidden(token)`)
 *     are stripped strictly BEFORE reading names, HP, positions, footprints, or relationships,
 *     and never appear in `legalCandidates`, `excluded`, `edgeCandidates`, `manualCandidates`, or `issues`.
 *
 * X04 signed AREA_CONE rule: a 90° cone originates at the caster's centre, reaches the authored
 * `rangeFeet`, and includes a target whose centre is inside or exactly on the cone boundary.
 * Walls / line-of-effect remain GM-adjudicated.
 */
const { canonical, sha256Hex } = require('./canonicalHash');
const damageSettlement = require('./damageSettlement');
const directSave = require('./directSave');
const saveBranch = require('./saveBranch');
const authoredEffect = require('./authoredEffect');

const CONTRACT = 'target-resolver:v1';
const MAX_MULTI_TARGETS = 8;
const MAX_AREA_TARGETS = 8;
const EPSILON_RANGE = 1e-6;
const EPSILON_ORIGIN = 1e-8;

const CONE_ANGLE_DEGREES = 90;
const APPROVED_SHAPES = Object.freeze(['circle', 'line', 'square', 'cone']);
const UNRULED_SHAPES = Object.freeze([]);
const MANUAL_SHAPES = Object.freeze(['cube', 'sphere', 'cylinder', 'wall', 'trail']);
const APPROVED_RANGE_MODES = Object.freeze(['self', 'self_centered', 'touch', 'melee', 'ranged']);
const MANUAL_RANGE_MODES = Object.freeze(['sight', 'unlimited']);
const APPROVED_RESTRICTIONS = Object.freeze(['self', 'enemy', 'ally', 'any', 'location']);
const APPROVED_SELECTION_METHODS = Object.freeze(['manual', 'lowest_health', 'highest_health', 'nearest', 'farthest']);
const RANKED_SELECTION_METHODS = Object.freeze(['lowest_health', 'highest_health', 'nearest', 'farthest']);
const OPEN_DECISIONS = Object.freeze({
  LOS_G2_WALLS: 'LOS_G2_WALLS',
  ALLY_CONSENT_MULTI_PC: 'ALLY_CONSENT_MULTI_PC',
  G1B_LARGE_CASTER: 'G1B_LARGE_CASTER',
  CQ_EMPTY_RESTRICTIONS: 'CQ_EMPTY_RESTRICTIONS'
});

const REF_KEYS = Object.freeze(['kind', 'roomId', 'mapId', 'tokenId', 'instanceId', 'ownerUid', 'characterId']);

const CREATURE_SIZE_FOOTPRINTS = Object.freeze({
  tiny: Object.freeze({ width: 1, height: 1 }),
  small: Object.freeze({ width: 1, height: 1 }),
  medium: Object.freeze({ width: 1, height: 1 }),
  large: Object.freeze({ width: 2, height: 2 }),
  huge: Object.freeze({ width: 3, height: 3 }),
  gargantuan: Object.freeze({ width: 4, height: 4 }),
  colossal: Object.freeze({ width: 5, height: 5 })
});

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    const keys = Object.keys(value);
    for (let i = 0; i < keys.length; i += 1) {
      deepFreeze(value[keys[i]]);
    }
  }
  return value;
}

function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

// ── Geometry & Privacy Helpers ──────────────────────────────────────────────

function isTokenHidden(token) {
  if (!token || typeof token !== 'object') return false;
  return Boolean(
    token.hiddenFromPlayers === true ||
    token.isHidden === true ||
    (token.state && (token.state.hiddenFromPlayers === true || token.state.isHidden === true))
  );
}

function refKey(ref) {
  if (!ref || typeof ref !== 'object') return '';
  return sha256Hex(canonical(ref));
}

function sameRef(a, b) {
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  return refKey(a) === refKey(b);
}

function refOfToken(token) {
  const contract = token && token.state && token.state.actorContract;
  if (!contract || contract.version !== 1 || !contract.kind || !contract.roomId || !contract.mapId || !contract.tokenId) {
    return null;
  }
  const ref = {};
  for (let i = 0; i < REF_KEYS.length; i += 1) {
    const k = REF_KEYS[i];
    if (contract[k] !== undefined) {
      ref[k] = contract[k];
    }
  }
  return ref;
}

function normalizeRestriction(raw) {
  if (Array.isArray(raw)) {
    if (raw.length === 0) return null;
    if (raw.length > 1) return null;
    return normalizeRestriction(raw[0]);
  }
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;
  if (trimmed === 'enemies') return 'enemy';
  if (trimmed === 'allies') return 'ally';
  if (APPROVED_RESTRICTIONS.includes(trimmed)) return trimmed;
  return trimmed;
}

function planarDistanceFeet(posA, posB, gridMetrics) {
  if (!posA || !posB || !gridMetrics) return null;
  const ax = posA.x;
  const ay = posA.y;
  const bx = posB.x;
  const by = posB.y;
  const gridSize = gridMetrics.gridSize;
  const feetPerTile = gridMetrics.feetPerTile;
  if (![ax, ay, bx, by, gridSize, feetPerTile].every(Number.isFinite) || gridSize <= 0 || feetPerTile <= 0) {
    return null;
  }
  return (Math.hypot(bx - ax, by - ay) / gridSize) * feetPerTile;
}

function footprintFromSize(size) {
  if (typeof size !== 'string') return null;
  return CREATURE_SIZE_FOOTPRINTS[size.trim().toLowerCase()] || null;
}

function catalogCreatureForToken(token, creatures) {
  if (!token || !token.creatureId || !creatures) return null;
  if (Array.isArray(creatures)) {
    for (let i = 0; i < creatures.length; i += 1) {
      if (creatures[i] && creatures[i].id === token.creatureId) return creatures[i];
    }
    return null;
  }
  if (typeof creatures === 'object' && Object.prototype.hasOwnProperty.call(creatures, token.creatureId)) {
    return creatures[token.creatureId] || null;
  }
  return null;
}

function tokenFootprintForArea(token, creatures) {
  if (token && token.footprint && Number.isSafeInteger(token.footprint.width) && Number.isSafeInteger(token.footprint.height) &&
      token.footprint.width > 0 && token.footprint.width <= 5 && token.footprint.height > 0 && token.footprint.height <= 5) {
    return { width: token.footprint.width, height: token.footprint.height };
  }
  const direct = footprintFromSize(token && token.size) || footprintFromSize(token && token.stats && token.stats.size);
  if (direct) return direct;
  const found = catalogCreatureForToken(token, creatures);
  const catSize = footprintFromSize(found && found.size);
  if (catSize) return catSize;
  return CREATURE_SIZE_FOOTPRINTS.medium;
}

function getFootprintTiles(ax, ay, footprint) {
  const f = footprint || { width: 1, height: 1 };
  const width = Math.max(1, Math.floor(typeof f === 'number' ? f : (f.width || 1)));
  const height = Math.max(1, Math.floor(typeof f === 'number' ? f : (f.height || 1)));
  const minDx = -Math.floor(width / 2);
  const minDy = -Math.floor(height / 2);
  const tiles = [];
  for (let dy = 0; dy < height; dy += 1) {
    for (let dx = 0; dx < width; dx += 1) {
      tiles.push({ x: ax + minDx + dx, y: ay + minDy + dy });
    }
  }
  return tiles;
}

function occupiedGridCells(position, footprint, gridSize, offsetX, offsetY) {
  const ox = offsetX === undefined ? 0 : offsetX;
  const oy = offsetY === undefined ? 0 : offsetY;
  if (!position || ![position.x, position.y, gridSize, ox, oy].every(Number.isFinite) || gridSize <= 0 ||
      !footprint || ![footprint.width, footprint.height].every(function (n) { return Number.isSafeInteger(n) && n > 0 && n <= 5; })) {
    return null;
  }
  const x = Math.floor((position.x - ox) / gridSize);
  const y = Math.floor((position.y - oy) / gridSize);
  if (Math.abs(position.x - (ox + (x + 0.5) * gridSize)) > gridSize * EPSILON_ORIGIN ||
      Math.abs(position.y - (oy + (y + 0.5) * gridSize)) > gridSize * EPSILON_ORIGIN) {
    return null;
  }
  return getFootprintTiles(x, y, footprint);
}

function circleCellOverlap(origin, radiusPx, cell, gridSize, offsetX, offsetY) {
  const ox = offsetX === undefined ? 0 : offsetX;
  const oy = offsetY === undefined ? 0 : offsetY;
  if (![origin && origin.x, origin && origin.y, radiusPx, cell && cell.x, cell && cell.y, gridSize, ox, oy].every(Number.isFinite) ||
      radiusPx <= 0 || gridSize <= 0) {
    return 'manual';
  }
  const x = ox + cell.x * gridSize;
  const y = oy + cell.y * gridSize;
  const distance = Math.hypot(
    origin.x - Math.max(x, Math.min(origin.x, x + gridSize)),
    origin.y - Math.max(y, Math.min(origin.y, y + gridSize))
  );
  const epsilon = gridSize * EPSILON_ORIGIN;
  return distance < radiusPx - epsilon ? 'candidate' : distance <= radiusPx + epsilon ? 'edge' : 'outside';
}

function lineCellOverlap(origin, target, lengthPx, widthPx, cell, gridSize, offsetX, offsetY) {
  const ox = offsetX === undefined ? 0 : offsetX;
  const oy = offsetY === undefined ? 0 : offsetY;
  if (![origin && origin.x, origin && origin.y, target && target.x, target && target.y, lengthPx, widthPx, cell && cell.x, cell && cell.y, gridSize, ox, oy].every(Number.isFinite) ||
      lengthPx <= 0 || widthPx <= 0 || gridSize <= 0) {
    return 'manual';
  }
  const dx = target.x - origin.x;
  const dy = target.y - origin.y;
  const dist = Math.hypot(dx, dy);
  const epsilon = gridSize * EPSILON_ORIGIN;
  if (dist <= epsilon) return 'manual';
  const ux = dx / dist;
  const uy = dy / dist;
  const vx = -uy;
  const vy = ux;
  const halfW = widthPx / 2;
  const x0 = ox + cell.x * gridSize;
  const y0 = oy + cell.y * gridSize;
  const x1 = x0 + gridSize;
  const y1 = y0 + gridSize;

  const l0x = origin.x + vx * halfW, l0y = origin.y + vy * halfW;
  const l1x = origin.x - vx * halfW, l1y = origin.y - vy * halfW;
  const endX = origin.x + ux * lengthPx, endY = origin.y + uy * lengthPx;
  const l2x = endX - vx * halfW, l2y = endY - vy * halfW;
  const l3x = endX + vx * halfW, l3y = endY + vy * halfW;

  const minLx = Math.min(l0x, l1x, l2x, l3x);
  const maxLx = Math.max(l0x, l1x, l2x, l3x);
  const minLy = Math.min(l0y, l1y, l2y, l3y);
  const maxLy = Math.max(l0y, l1y, l2y, l3y);

  const overlapX = Math.min(maxLx, x1) - Math.max(minLx, x0);
  const overlapY = Math.min(maxLy, y1) - Math.max(minLy, y0);

  const c0dx = x0 - origin.x, c0dy = y0 - origin.y;
  const c1dx = x1 - origin.x, c1dy = y0 - origin.y;
  const c2dx = x1 - origin.x, c2dy = y1 - origin.y;
  const c3dx = x0 - origin.x, c3dy = y1 - origin.y;

  const u0 = c0dx * ux + c0dy * uy, u1 = c1dx * ux + c1dy * uy, u2 = c2dx * ux + c2dy * uy, u3 = c3dx * ux + c3dy * uy;
  const v0 = c0dx * vx + c0dy * vy, v1 = c1dx * vx + c1dy * vy, v2 = c2dx * vx + c2dy * vy, v3 = c3dx * vx + c3dy * vy;

  const overlapU = Math.min(lengthPx, Math.max(u0, u1, u2, u3)) - Math.max(0, Math.min(u0, u1, u2, u3));
  const overlapV = Math.min(halfW, Math.max(v0, v1, v2, v3)) - Math.max(-halfW, Math.min(v0, v1, v2, v3));

  const minOverlap = Math.min(overlapX, overlapY, overlapU, overlapV);
  if (minOverlap < -epsilon) return 'outside';
  if (minOverlap <= epsilon) return 'edge';
  return 'candidate';
}

/** X04 signed AREA_CONE: target-centre test against a circular sector.
 *  The apex is the caster centre, the aperture is fixed at 90°, and the radial reach is the
 *  authored range. A centre exactly on either ray or the far arc is included (boundary-inclusive).
 *  Cell-edge contact rules (G3/G3a) do not apply to cone recipient selection. */
function conePointOverlap(origin, aim, rangePx, angleDegrees, point, epsilon) {
  const eps = Number.isFinite(epsilon) ? Math.abs(epsilon) : EPSILON_ORIGIN;
  if (!origin || !aim || !point ||
      ![origin.x, origin.y, aim.x, aim.y, rangePx, angleDegrees, point.x, point.y].every(Number.isFinite) ||
      rangePx <= 0 || angleDegrees <= 0 || angleDegrees > 180) {
    return 'manual';
  }
  const aimX = aim.x - origin.x;
  const aimY = aim.y - origin.y;
  const aimDistance = Math.hypot(aimX, aimY);
  if (aimDistance <= eps) return 'manual';

  const dx = point.x - origin.x;
  const dy = point.y - origin.y;
  const distance = Math.hypot(dx, dy);
  if (distance > rangePx + eps) return 'outside';
  if (distance <= eps) return 'candidate';

  const cosine = (dx * aimX + dy * aimY) / (distance * aimDistance);
  const halfAngle = (angleDegrees * Math.PI / 180) / 2;
  // Boundary-inclusive with a tiny cosine tolerance for exact 45° grid diagonals.
  return cosine >= Math.cos(halfAngle) - 1e-9 ? 'candidate' : 'outside';
}

function coneContainsPoint(origin, aim, rangePx, point, epsilon) {
  return conePointOverlap(origin, aim, rangePx, CONE_ANGLE_DEGREES, point, epsilon) === 'candidate';
}

function squareCellOverlap(origin, sizePx, cell, gridSize, offsetX, offsetY) {
  const ox = offsetX === undefined ? 0 : offsetX;
  const oy = offsetY === undefined ? 0 : offsetY;
  if (![origin && origin.x, origin && origin.y, sizePx, cell && cell.x, cell && cell.y, gridSize, ox, oy].every(Number.isFinite) ||
      sizePx <= 0 || gridSize <= 0) {
    return 'manual';
  }
  const half = sizePx / 2;
  const sx0 = origin.x - half;
  const sy0 = origin.y - half;
  const sx1 = origin.x + half;
  const sy1 = origin.y + half;
  const cx0 = ox + cell.x * gridSize;
  const cy0 = oy + cell.y * gridSize;
  const cx1 = cx0 + gridSize;
  const cy1 = cy0 + gridSize;
  const overlapX = Math.min(sx1, cx1) - Math.max(sx0, cx0);
  const overlapY = Math.min(sy1, cy1) - Math.max(sy0, cy0);
  const minOverlap = Math.min(overlapX, overlapY);
  const epsilon = gridSize * EPSILON_ORIGIN;
  if (minOverlap < -epsilon) return 'outside';
  if (minOverlap <= epsilon) return 'edge';
  return 'candidate';
}

function evaluateAreaCellOverlap(shape, params, cell, gridMetrics) {
  if (!gridMetrics || !Number.isFinite(gridMetrics.gridSize) || gridMetrics.gridSize <= 0 ||
      !Number.isFinite(gridMetrics.feetPerTile) || gridMetrics.feetPerTile <= 0) {
    return 'manual';
  }
  const gridSize = gridMetrics.gridSize;
  const feetPerTile = gridMetrics.feetPerTile;
  const offsetX = gridMetrics.offsetX === undefined ? 0 : gridMetrics.offsetX;
  const offsetY = gridMetrics.offsetY === undefined ? 0 : gridMetrics.offsetY;
  if (shape === 'circle') {
    const radiusPx = params && Number.isFinite(params.radiusPx)
      ? params.radiusPx
      : (params && Number.isFinite(params.radiusFeet) ? (params.radiusFeet / feetPerTile) * gridSize : NaN);
    return circleCellOverlap(params && params.origin, radiusPx, cell, gridSize, offsetX, offsetY);
  }
  if (shape === 'line') {
    const lengthPx = params && Number.isFinite(params.lengthPx)
      ? params.lengthPx
      : (params && Number.isFinite(params.lengthFeet) ? (params.lengthFeet / feetPerTile) * gridSize : NaN);
    const widthPx = params && Number.isFinite(params.widthPx)
      ? params.widthPx
      : (params && Number.isFinite(params.widthFeet) ? (params.widthFeet / feetPerTile) * gridSize : NaN);
    return lineCellOverlap(params && params.origin, params && params.aim, lengthPx, widthPx, cell, gridSize, offsetX, offsetY);
  }
  if (shape === 'square') {
    const sizePx = params && Number.isFinite(params.sizePx)
      ? params.sizePx
      : (params && Number.isFinite(params.sizeFeet) ? (params.sizeFeet / feetPerTile) * gridSize : NaN);
    return squareCellOverlap(params && params.origin, sizePx, cell, gridSize, offsetX, offsetY);
  }
  return 'manual';
}

// ── Internal Result Builders ────────────────────────────────────────────────

function emptyResolution(ok, code, reason, issues) {
  return deepFreeze({
    contract: CONTRACT,
    ok: Boolean(ok),
    code: code || null,
    reason: reason || null,
    legalCandidates: [],
    rankedCandidates: [],
    sortedCandidates: [],
    tied: false,
    metricValue: null,
    excluded: [],
    edgeCandidates: [],
    manualCandidates: [],
    issues: Array.isArray(issues) ? issues : [],
    capacityExceeded: false
  });
}

function failOpenChecks(spec, world) {
  if (!isPlainObject(spec)) {
    return { code: 'invalid_targeting_spec', reason: 'Targeting specification must be an object.' };
  }
  if (spec.requiresLineOfSight === true) {
    return {
      code: 'line_of_sight_ruling_required',
      reason: 'Line-of-sight / wall blocking (' + OPEN_DECISIONS.LOS_G2_WALLS + ') awaits creator ruling; resolve manually.'
    };
  }
  if (spec.aoeShape !== undefined && spec.aoeShape !== null && spec.aoeShape !== '') {
    if (UNRULED_SHAPES.includes(spec.aoeShape)) {
      return {
        code: 'area_shape_ruling_required',
        reason: 'Area shape "' + spec.aoeShape + '" awaits creator ruling; resolve manually.'
      };
    }
    if (MANUAL_SHAPES.includes(spec.aoeShape) || !APPROVED_SHAPES.includes(spec.aoeShape)) {
      return {
        code: 'unsupported_area_shape',
        reason: 'Area shape "' + spec.aoeShape + '" stays GM-manual.'
      };
    }
  }
  if (spec.rangeMode !== undefined && spec.rangeMode !== null && spec.rangeMode !== '') {
    if (MANUAL_RANGE_MODES.includes(spec.rangeMode) || !APPROVED_RANGE_MODES.includes(spec.rangeMode)) {
      return {
        code: 'manual_range_mode_required',
        reason: 'Range mode "' + spec.rangeMode + '" stays GM-manual.'
      };
    }
  }
  if (spec.selectionMethod !== undefined && spec.selectionMethod !== null && spec.selectionMethod !== '') {
    if (!APPROVED_SELECTION_METHODS.includes(spec.selectionMethod)) {
      return {
        code: 'unsupported_selection_method',
        reason: 'Selection method "' + spec.selectionMethod + '" stays GM-manual.'
      };
    }
  }
  const hasExplicitRestriction = spec.restriction !== undefined || spec.targetRestrictions !== undefined;
  const restriction = normalizeRestriction(spec.restriction !== undefined ? spec.restriction : spec.targetRestrictions);
  if (hasExplicitRestriction && (!restriction || !APPROVED_RESTRICTIONS.includes(restriction))) {
    if (!restriction) {
      return {
        code: 'empty_target_restrictions',
        reason: 'Empty target restrictions (' + OPEN_DECISIONS.CQ_EMPTY_RESTRICTIONS + ') stay GM-manual.'
      };
    }
    return {
      code: 'unsupported_target_restriction',
      reason: 'Target restriction "' + restriction + '" stays GM-manual.'
    };
  }
  if (spec.mode === 'area') {
    const gm = world && world.gridMetrics;
    if (gm && gm.gridType && gm.gridType !== 'square') {
      return {
        code: 'manual_area_geometry_required',
        reason: 'Area geometry automation requires a calibrated square grid.'
      };
    }
    if (spec.aoeShape === 'circle' && world && world.sourceToken) {
      const fp = tokenFootprintForArea(world.sourceToken, world.creatures);
      if (fp.width > 1 || fp.height > 1) {
        return {
          code: 'manual_area_geometry_required',
          reason: 'Large / multi-cell caster origin range (' + OPEN_DECISIONS.G1B_LARGE_CASTER + ') awaits creator settlement; resolve manually.'
        };
      }
    }
  }
  return null;
}

function candidateHpValue(c) {
  if (Number.isSafeInteger(c.currentHp) && c.currentHp >= 0) return c.currentHp;
  const tok = c.token;
  if (!tok) return null;
  if (c.kind === 'character' && tok.character && tok.character.health && Number.isSafeInteger(tok.character.health.current) && tok.character.health.current >= 0) {
    return tok.character.health.current;
  }
  if (tok.state && Number.isSafeInteger(tok.state.currentHp) && tok.state.currentHp >= 0) {
    return tok.state.currentHp;
  }
  return null;
}

function candidateRefFrom(c) {
  if (c && c.ref && typeof c.ref === 'object') return c.ref;
  if (c && c.token) return refOfToken(c.token);
  return null;
}

function candidateNameFrom(c, ref) {
  if (typeof c.name === 'string' && c.name) return c.name;
  const tok = c && c.token;
  if (tok) {
    if (tok.character && typeof tok.character.name === 'string' && tok.character.name) return tok.character.name;
    if (tok.state && typeof tok.state.customName === 'string' && tok.state.customName) return tok.state.customName;
    if (typeof tok.name === 'string' && tok.name) return tok.name;
    if (typeof tok.id === 'string' && tok.id) return tok.id;
  }
  return (ref && ref.tokenId) || 'Unknown';
}

// ── Candidate Resolution ────────────────────────────────────────────────────

function resolveCandidates(spec, world) {
  const safeWorld = world || {};
  const openFailure = failOpenChecks(spec, safeWorld);
  if (openFailure) {
    return emptyResolution(false, openFailure.code, openFailure.reason, [openFailure]);
  }

  const restriction = normalizeRestriction(
    spec.restriction !== undefined ? spec.restriction : (spec.targetRestrictions !== undefined ? spec.targetRestrictions : 'any')
  ) || 'any';
  const selectionMethod = spec.selectionMethod || 'manual';
  const mode = spec.mode || 'single';
  const actorKinds = Array.isArray(spec.actorKinds) && spec.actorKinds.length > 0 ? spec.actorKinds : ['creature'];
  const allowSelf = spec.allowSelf === true || restriction === 'self';
  const sourceRef = safeWorld.sourceRef || (safeWorld.sourceToken ? refOfToken(safeWorld.sourceToken) : null);
  const sourceKey = sourceRef ? refKey(sourceRef) : '';
  const gridMetrics = safeWorld.gridMetrics || null;
  const originPos = spec.originPos || safeWorld.originPos || safeWorld.areaOrigin || (safeWorld.sourceToken && safeWorld.sourceToken.position) || null;
  const rangeFeet = spec.rangeFeet;

  const excludeKeySet = new Set();
  if (Array.isArray(spec.excludeKeys)) {
    for (let i = 0; i < spec.excludeKeys.length; i += 1) {
      if (typeof spec.excludeKeys[i] === 'string' && spec.excludeKeys[i]) {
        excludeKeySet.add(spec.excludeKeys[i]);
      }
    }
  }
  if (Array.isArray(spec.excludeRefs)) {
    for (let i = 0; i < spec.excludeRefs.length; i += 1) {
      const k = refKey(spec.excludeRefs[i]);
      if (k) excludeKeySet.add(k);
    }
  }

  if (mode === 'area') {
    if (!originPos || !Number.isFinite(originPos.x) || !Number.isFinite(originPos.y) ||
        !gridMetrics || !Number.isFinite(gridMetrics.gridSize) || gridMetrics.gridSize <= 0 ||
        !Number.isFinite(gridMetrics.feetPerTile) || gridMetrics.feetPerTile <= 0) {
      const msg = 'Valid origin and calibrated square grid metrics are required for area candidate resolution.';
      return emptyResolution(false, 'manual_area_geometry_required', msg, [{ code: 'manual_area_geometry_required', reason: msg }]);
    }
    if (spec.aoeShape === 'line' || spec.aoeShape === 'cone') {
      const aim = spec.aimPos || safeWorld.areaTarget || null;
      if (!aim || !Number.isFinite(aim.x) || !Number.isFinite(aim.y) ||
          Math.hypot(aim.x - originPos.x, aim.y - originPos.y) <= gridMetrics.gridSize * EPSILON_ORIGIN) {
        const msg = (spec.aoeShape === 'cone' ? 'Cone' : 'Line') + ' placement requires a non-zero aim direction.';
        return emptyResolution(false, 'area_direction_required', msg, [{ code: 'area_direction_required', reason: msg }]);
      }
    }
  } else if (rangeFeet !== undefined && rangeFeet !== null && rangeFeet > 0) {
    if (!originPos || !Number.isFinite(originPos.x) || !Number.isFinite(originPos.y) ||
        !gridMetrics || !Number.isFinite(gridMetrics.gridSize) || gridMetrics.gridSize <= 0 ||
        !Number.isFinite(gridMetrics.feetPerTile) || gridMetrics.feetPerTile <= 0) {
      const msg = 'Caster/anchor and grid coordinates are required to verify range.';
      return emptyResolution(false, 'manual_targeting_geometry_required', msg, [{ code: 'manual_targeting_geometry_required', reason: msg }]);
    }
  }

  const rawCandidates = Array.isArray(safeWorld.candidates) ? safeWorld.candidates : [];
  const legal = [];
  const excluded = [];
  const edgeCandidates = [];
  const manualCandidates = [];
  const issues = [];

  for (let i = 0; i < rawCandidates.length; i += 1) {
    const c = rawCandidates[i];
    // Privacy-first: strip hidden / non-visible tokens strictly BEFORE reading name, HP, position, footprint, or relationship.
    if (!c || c.hidden === true || c.visible === false || isTokenHidden(c.token)) {
      continue;
    }

    const candRef = candidateRefFrom(c);
    const key = (typeof c.key === 'string' && c.key) ? c.key : (candRef ? refKey(candRef) : '');
    if (!key) continue;

    if (excludeKeySet.has(key)) {
      continue;
    }

    const kind = c.kind || (candRef && candRef.kind) || (c.token && c.token.character ? 'character' : 'creature');
    const name = candidateNameFrom(c, candRef);
    const isSelf = Boolean(sourceKey && key === sourceKey);

    // Self / Distinct filter
    if (restriction === 'self') {
      if (!isSelf) {
        excluded.push({ ref: candRef, key: key, name: name, code: 'authored_target_mismatch', reason: 'Self-targeted ability excludes other actors.' });
        continue;
      }
    } else if (isSelf && !allowSelf) {
      excluded.push({ ref: candRef, key: key, name: name, code: 'source_in_targets', reason: 'Caster cannot target self with this ability.' });
      continue;
    }

    // Same-map check
    if (sourceRef && candRef && (candRef.roomId !== sourceRef.roomId || candRef.mapId !== sourceRef.mapId)) {
      excluded.push({ ref: candRef, key: key, name: name, code: 'cross_map_target', reason: 'Target is not on the caster map.' });
      continue;
    }

    // Actor kind filter
    if (!actorKinds.includes(kind)) {
      excluded.push({ ref: candRef, key: key, name: name, code: 'unsupported_target_kind', reason: 'Actor kind "' + kind + '" is not eligible.' });
      continue;
    }

    // Relationship filter
    let relationship = c.relationship;
    if (!relationship && typeof safeWorld.getRelationship === 'function' && sourceRef && candRef) {
      relationship = safeWorld.getRelationship(sourceRef, candRef);
    }
    if (!relationship) relationship = 'neutral';
    if ((restriction === 'enemy' || restriction === 'ally') && !isSelf && relationship !== restriction) {
      excluded.push({
        ref: candRef,
        key: key,
        name: name,
        code: 'target_relationship_mismatch',
        reason: 'Requires relationship "' + restriction + '" (currently "' + relationship + '").'
      });
      continue;
    }

    const pos = c.position || (c.token && c.token.position) || null;
    const currentHp = candidateHpValue(c);
    let distFeet = null;

    if (mode === 'area') {
      if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) {
        manualCandidates.push({ ref: candRef, key: key, name: name, code: 'manual_area_geometry_required', reason: 'Target token has no valid grid position.' });
        continue;
      }
      if (spec.aoeShape === 'cone') {
        // X04: centre-membership, boundary-inclusive. Footprint/cell contact never widens the cone.
        const aim = spec.aimPos || safeWorld.areaTarget || null;
        const rangePx = Number.isFinite(spec.rangePx)
          ? spec.rangePx
          : (Number.isFinite(spec.rangeFeet) ? (spec.rangeFeet / gridMetrics.feetPerTile) * gridMetrics.gridSize : NaN);
        const state = conePointOverlap(originPos, aim, rangePx, CONE_ANGLE_DEGREES, pos, gridMetrics.gridSize * EPSILON_ORIGIN);
        if (state === 'candidate') {
          distFeet = planarDistanceFeet(originPos, pos, gridMetrics);
        } else if (state === 'manual') {
          manualCandidates.push({ ref: candRef, key: key, name: name, code: 'manual_area_geometry_required', reason: 'Cone geometry requires a valid origin, aim direction and range.' });
          continue;
        } else {
          excluded.push({ ref: candRef, key: key, name: name, code: 'outside_area', reason: 'Target centre is outside the 90° cone.' });
          continue;
        }
      } else {
        const footprint = c.footprint || tokenFootprintForArea(c.token || c, safeWorld.creatures);
        const cells = occupiedGridCells(pos, footprint, gridMetrics.gridSize, gridMetrics.offsetX, gridMetrics.offsetY);
        if (!cells) {
          manualCandidates.push({ ref: candRef, key: key, name: name, code: 'manual_area_geometry_required', reason: 'Target token is off-grid or has an unsupported footprint.' });
          continue;
        }
        const shapeParams = Object.assign(
          { origin: originPos },
          spec.aoeShape === 'circle' ? { radiusFeet: spec.radiusFeet, radiusPx: spec.radiusPx } : {},
          spec.aoeShape === 'line' ? { aim: spec.aimPos || safeWorld.areaTarget, lengthFeet: spec.lengthFeet, widthFeet: spec.widthFeet, lengthPx: spec.lengthPx, widthPx: spec.widthPx } : {},
          spec.aoeShape === 'square' ? { sizeFeet: spec.sizeFeet, sizePx: spec.sizePx } : {}
        );
        const states = cells.map(function (cell) {
          return evaluateAreaCellOverlap(spec.aoeShape, shapeParams, cell, gridMetrics);
        });
        if (states.includes('candidate')) {
          distFeet = planarDistanceFeet(originPos, pos, gridMetrics);
        } else if (states.includes('manual')) {
          manualCandidates.push({ ref: candRef, key: key, name: name, code: 'manual_area_geometry_required', reason: 'Overlap geometry requires GM ruling.' });
          continue;
        } else if (states.includes('edge')) {
          edgeCandidates.push({ ref: candRef, key: key, name: name, code: 'edge_contact_excluded', reason: 'Corner/edge contact only (G3a positive overlap required).' });
          continue;
        } else {
          excluded.push({ ref: candRef, key: key, name: name, code: 'outside_area', reason: 'Target is outside the placed area.' });
          continue;
        }
      }
    } else if (rangeFeet !== undefined && rangeFeet !== null && rangeFeet > 0) {
      distFeet = planarDistanceFeet(originPos, pos, gridMetrics);
      if (distFeet === null) {
        manualCandidates.push({ ref: candRef, key: key, name: name, code: 'manual_targeting_geometry_required', reason: 'Target token is missing valid coordinates.' });
        continue;
      }
      if (distFeet > rangeFeet + EPSILON_RANGE) {
        excluded.push({
          ref: candRef,
          key: key,
          name: name,
          code: 'target_out_of_range',
          reason: 'Target is ' + distFeet.toFixed(1) + ' ft away (range ' + rangeFeet + ' ft).'
        });
        continue;
      }
    } else if (originPos && pos) {
      distFeet = planarDistanceFeet(originPos, pos, gridMetrics);
    }

    if ((selectionMethod === 'lowest_health' || selectionMethod === 'highest_health') && currentHp === null) {
      manualCandidates.push({ ref: candRef, key: key, name: name, code: 'manual_targeting_geometry_required', reason: 'Target base HP is unavailable for deterministic HP ranking.' });
      continue;
    }
    if ((selectionMethod === 'nearest' || selectionMethod === 'farthest') && distFeet === null) {
      manualCandidates.push({ ref: candRef, key: key, name: name, code: 'manual_targeting_geometry_required', reason: 'Target distance is unavailable for deterministic distance ranking.' });
      continue;
    }

    legal.push({
      ref: candRef,
      key: key,
      kind: kind,
      name: name,
      relationship: relationship,
      position: pos ? { x: pos.x, y: pos.y } : null,
      currentHp: currentHp,
      distanceFeet: distFeet
    });
  }

  let sortedCandidates = legal.slice();
  let rankedCandidates = legal.slice();
  let tied = false;
  let metricValue = null;

  if (RANKED_SELECTION_METHODS.includes(selectionMethod) && legal.length > 0) {
    sortedCandidates = legal.slice().sort(function (a, b) {
      let diff = 0;
      if (selectionMethod === 'lowest_health') diff = a.currentHp - b.currentHp;
      else if (selectionMethod === 'highest_health') diff = b.currentHp - a.currentHp;
      else if (selectionMethod === 'nearest') diff = a.distanceFeet - b.distanceFeet;
      else if (selectionMethod === 'farthest') diff = b.distanceFeet - a.distanceFeet;
      if (Math.abs(diff) > (selectionMethod === 'nearest' || selectionMethod === 'farthest' ? EPSILON_RANGE : 0)) {
        return diff < 0 ? -1 : 1;
      }
      return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
    });

    const best = sortedCandidates[0];
    if (selectionMethod === 'lowest_health' || selectionMethod === 'highest_health') {
      metricValue = best.currentHp;
      rankedCandidates = sortedCandidates.filter(function (c) { return c.currentHp === metricValue; });
    } else {
      metricValue = best.distanceFeet;
      rankedCandidates = sortedCandidates.filter(function (c) {
        return Math.abs(c.distanceFeet - metricValue) <= EPSILON_RANGE;
      });
    }
    tied = rankedCandidates.length > 1;
  }

  const maxCap = Number.isSafeInteger(spec.maxTargets) && spec.maxTargets > 0 ? spec.maxTargets : MAX_MULTI_TARGETS;
  const capacityExceeded = mode === 'area' && legal.length > Math.min(maxCap, MAX_AREA_TARGETS);
  if (capacityExceeded) {
    issues.push({
      code: 'area_target_capacity_exceeded',
      reason: 'Eligible targets (' + legal.length + ') exceed capacity limit (' + Math.min(maxCap, MAX_AREA_TARGETS) + ').'
    });
  }

  return deepFreeze({
    contract: CONTRACT,
    ok: true,
    code: null,
    reason: null,
    legalCandidates: legal,
    rankedCandidates: rankedCandidates,
    sortedCandidates: sortedCandidates,
    tied: tied,
    metricValue: metricValue,
    excluded: excluded,
    edgeCandidates: edgeCandidates,
    manualCandidates: manualCandidates,
    issues: issues,
    capacityExceeded: capacityExceeded
  });
}

// ── Target Consent ──────────────────────────────────────────────────────────

function evaluateTargetConsent(spec, sourceRef, targetRefs) {
  const safeSpec = spec || {};
  const mode = safeSpec.mode || 'single';
  const refs = Array.isArray(targetRefs) ? targetRefs : (targetRefs ? [targetRefs] : []);
  const pcRefs = refs.filter(function (r) { return r && r.kind === 'character'; });
  const nonSelfPcRefs = pcRefs.filter(function (r) { return !sourceRef || !sameRef(sourceRef, r); });

  if (mode === 'multi' && nonSelfPcRefs.length > 0) {
    return deepFreeze({
      ok: false,
      mode: 'refused-multi-pc',
      code: 'multi_target_character_consent_ruling_required',
      reason: 'Multi-target spells affecting player characters (' + OPEN_DECISIONS.ALLY_CONSENT_MULTI_PC + ') await creator ruling; keep manual.'
    });
  }

  if (mode === 'two-target') {
    const disallowed = safeSpec.allowSelfHealing === true ? nonSelfPcRefs : pcRefs;
    if (disallowed.length > 0) {
      return deepFreeze({
        ok: false,
        mode: 'refused-split-pc',
        code: 'two_target_character_consent_ruling_required',
        reason: 'Two-target split spells affecting other player characters (' + OPEN_DECISIONS.ALLY_CONSENT_MULTI_PC + ') await creator ruling; keep manual.'
      });
    }
  }

  if ((mode === 'area' || mode === 'chain') && pcRefs.length > 0) {
    return deepFreeze({
      ok: false,
      mode: 'refused-area-pc',
      code: 'unsupported_area_target_kind',
      reason: (mode === 'chain' ? 'Chain' : 'Area') + ' execution supports creature targets only; player character targets are excluded.'
    });
  }

  if (nonSelfPcRefs.length === 0) {
    return deepFreeze({ ok: true, mode: 'none', code: null, reason: null });
  }

  if (safeSpec.effectTerms) {
    const consent = authoredEffect.pcConsent(safeSpec.effectTerms, (sourceRef && sourceRef.kind) || 'character');
    if (!consent.ok) {
      return deepFreeze({ ok: false, mode: 'refused-single-pc', code: consent.code, reason: consent.message });
    }
    return deepFreeze({
      ok: true,
      mode: consent.acceptanceRequired ? 'required' : 'designatable',
      code: null,
      reason: null
    });
  }

  if (safeSpec.isCondition) {
    return deepFreeze({ ok: true, mode: 'designatable', code: null, reason: null });
  }
  if (safeSpec.isFormulaHealing) {
    return deepFreeze({ ok: true, mode: 'required', code: null, reason: null });
  }
  return deepFreeze({ ok: true, mode: 'none', code: null, reason: null });
}

// ── Target Selection Validation ─────────────────────────────────────────────

const DRIFT_CODES = new Set([
  'target_out_of_range',
  'actor_not_found',
  'target_relationship_mismatch',
  'stale_area_placement',
  'outside_area',
  'target_not_lowest_hp',
  'target_not_ranked_winner',
  'no_eligible_target_in_range',
  'area_origin_out_of_range',
  'area_target_capacity_exceeded'
]);

function validationFailure(stage, reapprovalOnDrift, code, reason, cause) {
  if (stage === 'commit' && reapprovalOnDrift && DRIFT_CODES.has(code)) {
    return deepFreeze({
      ok: false,
      code: 'owner_reapproval_required',
      underlyingCode: code,
      reason: reason,
      cause: cause || code
    });
  }
  return deepFreeze({
    ok: false,
    code: code,
    underlyingCode: code,
    reason: reason,
    cause: cause || code
  });
}

function validateSelectedTargets(spec, selectedRefs, world) {
  const safeWorld = world || {};
  const stage = safeWorld.stage || 'approval';
  const reapprovalOnDrift = !(spec && spec.reapprovalOnDrift === false);
  const openFailure = failOpenChecks(spec, safeWorld);
  if (openFailure) {
    return deepFreeze({
      ok: false,
      code: openFailure.code,
      underlyingCode: openFailure.code,
      reason: openFailure.reason,
      cause: openFailure.code
    });
  }

  const refs = Array.isArray(selectedRefs) ? selectedRefs : [];
  const sourceRef = safeWorld.sourceRef || (safeWorld.sourceToken ? refOfToken(safeWorld.sourceToken) : null);
  const mode = spec.mode || 'single';
  const restriction = normalizeRestriction(
    spec.restriction !== undefined ? spec.restriction : (spec.targetRestrictions !== undefined ? spec.targetRestrictions : 'any')
  ) || 'any';
  const selectionMethod = spec.selectionMethod || 'manual';
  const allowSelf = spec.allowSelf === true || restriction === 'self';
  const actorKinds = Array.isArray(spec.actorKinds) && spec.actorKinds.length > 0 ? spec.actorKinds : ['creature'];
  const minTargets = Number.isSafeInteger(spec.minTargets) ? spec.minTargets : 1;
  const rawMax = Number.isSafeInteger(spec.maxTargets) ? spec.maxTargets : (mode === 'single' ? 1 : MAX_MULTI_TARGETS);
  const capMax = Math.min(rawMax, MAX_MULTI_TARGETS);

  const consent = evaluateTargetConsent(spec, sourceRef, refs);
  if (!consent.ok) {
    return deepFreeze({
      ok: false,
      code: consent.code,
      underlyingCode: consent.code,
      reason: consent.reason,
      cause: consent.code
    });
  }

  if (refs.length < minTargets) {
    return validationFailure(stage, reapprovalOnDrift, 'authored_target_mismatch', 'Select at least ' + minTargets + ' target(s).', 'min_targets');
  }
  if (refs.length > capMax) {
    const capCode = mode === 'area' ? 'area_target_capacity_exceeded' : 'target_capacity_exceeded';
    return validationFailure(stage, reapprovalOnDrift, capCode, 'Selected target count exceeds limit of ' + capMax + '.', capCode);
  }

  // Structural & visibility checks on each selected ref
  const rawCandidates = Array.isArray(safeWorld.candidates) ? safeWorld.candidates : [];
  const candidateByKey = new Map();
  for (let i = 0; i < rawCandidates.length; i += 1) {
    const c = rawCandidates[i];
    if (!c) continue;
    const r = candidateRefFrom(c);
    const k = (typeof c.key === 'string' && c.key) ? c.key : (r ? refKey(r) : '');
    if (k) candidateByKey.set(k, c);
  }

  const seenKeys = new Set();
  for (let i = 0; i < refs.length; i += 1) {
    const tRef = refs[i];
    if (!tRef || typeof tRef !== 'object') {
      return validationFailure(stage, reapprovalOnDrift, 'invalid_spell_approval', 'Selected target reference is invalid.', 'invalid_ref');
    }
    const tKey = refKey(tRef);
    if (seenKeys.has(tKey)) {
      return validationFailure(stage, reapprovalOnDrift, 'duplicate_target_actor', 'Duplicate target actor refused.', 'duplicate_target_actor');
    }
    seenKeys.add(tKey);

    if (sourceRef && sameRef(sourceRef, tRef)) {
      if (!allowSelf) {
        return validationFailure(stage, reapprovalOnDrift, 'source_in_targets', 'Caster cannot be included in selected targets.', 'source_in_targets');
      }
    } else if (restriction === 'self') {
      return validationFailure(stage, reapprovalOnDrift, 'authored_target_mismatch', 'Self-targeted ability cannot target another actor.', 'self_only');
    }

    if (sourceRef && (tRef.roomId !== sourceRef.roomId || tRef.mapId !== sourceRef.mapId)) {
      const mapCode = mode === 'area' ? 'cross_map_area_target' : 'cross_map_target';
      return validationFailure(stage, reapprovalOnDrift, mapCode, 'Target must be on the caster map.', mapCode);
    }

    if (!actorKinds.includes(tRef.kind)) {
      const kindCode = mode === 'area' ? 'unsupported_area_target_kind' : 'unsupported_target_kind';
      return validationFailure(stage, reapprovalOnDrift, kindCode, 'Unsupported target actor kind.', kindCode);
    }

    const cand = candidateByKey.get(tKey);
    // Hidden/missing targets ALWAYS fail as actor_not_found without mentioning "hidden", token name, or tokenId.
    if (!cand || cand.hidden === true || cand.visible === false || isTokenHidden(cand.token)) {
      return validationFailure(
        stage,
        reapprovalOnDrift,
        'actor_not_found',
        'Selected target is unavailable on the current map.',
        'actor_unavailable'
      );
    }
  }

  // Evaluate full legal pool using the exact same shared filter pipeline
  const resolved = resolveCandidates(spec, safeWorld);
  if (!resolved.ok) {
    return validationFailure(stage, reapprovalOnDrift, resolved.code, resolved.reason, resolved.code);
  }

  const legalMap = new Map();
  for (let i = 0; i < resolved.legalCandidates.length; i += 1) {
    legalMap.set(resolved.legalCandidates[i].key, resolved.legalCandidates[i]);
  }
  const excludedMap = new Map();
  for (let i = 0; i < resolved.excluded.length; i += 1) {
    excludedMap.set(resolved.excluded[i].key, resolved.excluded[i]);
  }
  const manualMap = new Map();
  for (let i = 0; i < resolved.manualCandidates.length; i += 1) {
    manualMap.set(resolved.manualCandidates[i].key, resolved.manualCandidates[i]);
  }
  const edgeMap = new Map();
  for (let i = 0; i < resolved.edgeCandidates.length; i += 1) {
    edgeMap.set(resolved.edgeCandidates[i].key, resolved.edgeCandidates[i]);
  }

  for (let i = 0; i < refs.length; i += 1) {
    const tKey = refKey(refs[i]);
    if (!legalMap.has(tKey)) {
      const ex = excludedMap.get(tKey);
      if (ex) {
        return validationFailure(stage, reapprovalOnDrift, ex.code, ex.reason, ex.code);
      }
      const man = manualMap.get(tKey);
      if (man) {
        return validationFailure(stage, reapprovalOnDrift, man.code, man.reason, man.code);
      }
      const edge = edgeMap.get(tKey);
      if (edge) {
        return validationFailure(stage, reapprovalOnDrift, 'stale_area_placement', edge.reason, 'edge_contact_excluded');
      }
      return validationFailure(stage, reapprovalOnDrift, 'authored_target_mismatch', 'Selected target is not eligible.', 'not_legal');
    }
  }

  // Area completeness check: all legal targets inside the placed area must be included (within capacity)
  if (mode === 'area' && spec.requireCompleteArea !== false) {
    if (resolved.capacityExceeded) {
      return validationFailure(stage, reapprovalOnDrift, 'area_target_capacity_exceeded', 'Technical limit of creature targets in the placed area exceeded.', 'area_target_capacity_exceeded');
    }
    for (let i = 0; i < resolved.legalCandidates.length; i += 1) {
      if (!seenKeys.has(resolved.legalCandidates[i].key)) {
        return validationFailure(
          stage,
          reapprovalOnDrift,
          'stale_area_placement',
          'Authoritative area resolution found eligible creature targets omitted from the request.',
          'incomplete_area_targets'
        );
      }
    }
  }

  // Deterministic ranking winner check
  if (RANKED_SELECTION_METHODS.includes(selectionMethod)) {
    if (resolved.legalCandidates.length === 0) {
      return validationFailure(stage, reapprovalOnDrift, 'no_eligible_target_in_range', 'No eligible target found within range.', 'no_eligible_target_in_range');
    }
    const winnerKeys = new Set(resolved.rankedCandidates.map(function (c) { return c.key; }));
    for (let i = 0; i < refs.length; i += 1) {
      if (!winnerKeys.has(refKey(refs[i]))) {
        if (selectionMethod === 'lowest_health') {
          return validationFailure(
            stage,
            reapprovalOnDrift,
            'target_not_lowest_hp',
            'Selected target does not have the lowest base HP among eligible targets in range.',
            'target_not_lowest_hp'
          );
        }
        return validationFailure(
          stage,
          reapprovalOnDrift,
          'target_not_ranked_winner',
          'Selected target does not match the deterministic "' + selectionMethod + '" ranking among eligible targets in range.',
          'target_not_ranked_winner'
        );
      }
    }
  }

  return deepFreeze({
    ok: true,
    code: null,
    underlyingCode: null,
    reason: null,
    cause: null,
    resolved: resolved
  });
}

// ── Per-Target Defense & Save Settlement Projection ─────────────────────────

function resolvePerTargetDefenses(effectSpec, targetEntries) {
  const spec = effectSpec || {};
  const entries = Array.isArray(targetEntries) ? targetEntries : [];
  const kind = spec.kind || 'damage';
  const damageTypes = Array.isArray(spec.damageTypes) ? spec.damageTypes : [];
  const directSaveTerm = spec.directSave || null;
  const riderSaveTerm = spec.riderSave || null;
  const out = [];

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i] || {};
    const ref = entry.ref || null;
    const key = entry.key || (ref ? refKey(ref) : String(i));
    const proposedAmount = Number.isSafeInteger(entry.proposedAmount) ? entry.proposedAmount : 0;
    const beforeHp = entry.beforeHp || { current: 0, temp: 0, max: 0 };

    let defense = null;
    let afterDefense = proposedAmount;
    if (kind === 'damage' && entry.token) {
      defense = damageSettlement.classifyTypedDefenses({
        proposed: proposedAmount,
        damageTypes: damageTypes,
        rollOutcome: entry.rollOutcome || 'hit',
        target: entry.token,
        loaded: entry.loaded,
        bundled: entry.bundled,
        abilities: entry.abilities || [],
        bundledDataLoaded: entry.bundledDataLoaded !== false
      });
      afterDefense = defense.afterDefense;
    }

    const gmFinalAmount = Number.isSafeInteger(entry.gmFinalAmount) ? entry.gmFinalAmount : afterDefense;
    const branch = entry.saveBranch || null;

    let appliedAmount = gmFinalAmount;
    if (kind === 'damage' && directSaveTerm && branch) {
      appliedAmount = directSave.appliedAmount(directSaveTerm, branch, gmFinalAmount);
    }

    let conditionApplies = true;
    if (riderSaveTerm && branch) {
      conditionApplies = saveBranch.applies(riderSaveTerm, branch, riderSaveTerm.scope || 'condition');
    }

    let hpSettlement;
    if (kind === 'damage') {
      const settled = damageSettlement.settleHpPools(beforeHp, appliedAmount);
      hpSettlement = {
        final: settled.final,
        tempHpAbsorbed: settled.tempHpAbsorbed,
        baseHpLost: settled.baseHpLost,
        hpRestored: 0
      };
    } else {
      const cur = Number.isSafeInteger(beforeHp.current) ? beforeHp.current : 0;
      const tmp = Number.isSafeInteger(beforeHp.temp) ? beforeHp.temp : 0;
      const max = Number.isSafeInteger(beforeHp.max) ? beforeHp.max : cur;
      const nextCur = Math.min(max, cur + appliedAmount);
      hpSettlement = {
        final: { current: nextCur, temp: tmp },
        tempHpAbsorbed: 0,
        baseHpLost: 0,
        hpRestored: Math.max(0, nextCur - cur)
      };
    }

    out.push({
      key: key,
      ref: ref,
      proposedAmount: proposedAmount,
      defense: defense,
      afterDefense: afterDefense,
      gmFinalAmount: gmFinalAmount,
      saveBranch: branch,
      appliedAmount: appliedAmount,
      conditionApplies: conditionApplies,
      hpSettlement: hpSettlement
    });
  }

  return deepFreeze(out);
}

module.exports = {
  CONTRACT: CONTRACT,
  MAX_MULTI_TARGETS: MAX_MULTI_TARGETS,
  MAX_AREA_TARGETS: MAX_AREA_TARGETS,
  EPSILON_RANGE: EPSILON_RANGE,
  EPSILON_ORIGIN: EPSILON_ORIGIN,
  CONE_ANGLE_DEGREES: CONE_ANGLE_DEGREES,
  APPROVED_SHAPES: APPROVED_SHAPES,
  UNRULED_SHAPES: UNRULED_SHAPES,
  MANUAL_SHAPES: MANUAL_SHAPES,
  APPROVED_RANGE_MODES: APPROVED_RANGE_MODES,
  MANUAL_RANGE_MODES: MANUAL_RANGE_MODES,
  APPROVED_RESTRICTIONS: APPROVED_RESTRICTIONS,
  APPROVED_SELECTION_METHODS: APPROVED_SELECTION_METHODS,
  OPEN_DECISIONS: OPEN_DECISIONS,
  isTokenHidden: isTokenHidden,
  sameRef: sameRef,
  refKey: refKey,
  refOfToken: refOfToken,
  normalizeRestriction: normalizeRestriction,
  planarDistanceFeet: planarDistanceFeet,
  tokenFootprintForArea: tokenFootprintForArea,
  occupiedGridCells: occupiedGridCells,
  circleCellOverlap: circleCellOverlap,
  lineCellOverlap: lineCellOverlap,
  conePointOverlap: conePointOverlap,
  coneContainsPoint: coneContainsPoint,
  squareCellOverlap: squareCellOverlap,
  evaluateAreaCellOverlap: evaluateAreaCellOverlap,
  resolveCandidates: resolveCandidates,
  evaluateTargetConsent: evaluateTargetConsent,
  validateSelectedTargets: validateSelectedTargets,
  resolvePerTargetDefenses: resolvePerTargetDefenses
};
