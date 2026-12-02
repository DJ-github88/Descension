/** P12B thin slice — pure rules, identity and command planning (frozen contract revision 4 §3).
 * Approved C1/D-E: the item's current authored die is its blocking die and wear track.
 * Criticals bypass armor; eligible shields apply usual DR and wear against criticals;
 * Hit/Evasion, non-physical damage, flat DR, resistances and conversion stay GM rulings; nothing here interprets them.
 */
import { EPSILON_RANGE, planarDistanceFeet } from './targetResolver';

export const CAPABILITY = 'p12b-block:v1';
export const ATTACK_CAPABILITY = 'p12b-attack:v1';
export const DEFINITION_ID = 'creature-attack-block';
export const DEFINITION_HASH = `${CAPABILITY}/${DEFINITION_ID}`;
export const LADDER = Object.freeze(['broken', 'd4', 'd6', 'd8', 'd10', 'd12', 'd20']);
export const SIZES = Object.freeze({ d4: 4, d6: 6, d8: 8, d10: 10, d12: 12, d20: 20 });
export const SLOTS = Object.freeze(['head', 'neck', 'shoulders', 'back', 'chest', 'shirt', 'tabard', 'wrists', 'mainHand', 'offHand', 'ranged',
  'trinket1', 'trinket2', 'ring1', 'ring2', 'feet', 'legs', 'waist', 'gloves']);
export const DAMAGE_TYPES = Object.freeze(['smashing', 'slicing', 'stabbing', 'ember', 'rime', 'storm', 'blight', 'sacred', 'wyrd', 'arcane', 'primal']);
export const PHYSICAL = Object.freeze(['smashing', 'slicing', 'stabbing']);
export const MANUAL = Object.freeze(['non-physical', 'critical-shield', 'evasion', 'flat-dr', 'resistance', 'conversion', 'other']);
export const MANUAL_LABELS = Object.freeze({
  'non-physical': 'Non-physical damage: equipment protects against physical damage by default; GM rules that this blocking die applies',
  'critical-shield': 'Critical against a shield: optional note (eligible shields apply their usual DR and wear rules against criticals)',
  evasion: 'Evasion / hit ruled by the GM', 'flat-dr': 'Flat DR ruled in the final amount', resistance: 'Resistance or vulnerability ruled in the final amount',
  conversion: 'Conversion / healing applied separately by the GM', other: 'Other GM ruling'
});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const ladderIndex = die => LADDER.indexOf(die);
export const stepDown = die => { const index = LADDER.indexOf(die); return index > 0 ? LADDER[index - 1] : null; };
export function kindOf(item) {
  if (!item || typeof item !== 'object') return null;
  if (String(item.subtype || '').toUpperCase() === 'SHIELD' || item.type === 'shield') return 'shield';
  return item.type === 'armor' ? 'armor' : null;
}
/** Private die of an item: its current authored die (C1). Non-ladder values are never converted. */
export function privateDie(item) {
  if (!item || typeof item !== 'object') return null;
  if (item.broken === true) return 'broken';
  const raw = item.durability ?? item.maxDurability;
  if (typeof raw !== 'string') return null;
  const die = raw.toLowerCase();
  return LADDER.includes(die) ? die : null;
}
/** Instance key without minting or migrating ids (contract §3.6). */
export function itemKeyFor(item, slot) {
  if (typeof item?.instanceId === 'string' && item.instanceId) return { itemKey: item.instanceId, keySource: 'instance' };
  if (typeof item?.id === 'string' && UUID.test(item.id)) return { itemKey: item.id, keySource: 'uuid' };
  return { itemKey: `${slot}:${item?.id}`, keySource: 'slot-legacy' };
}
/** Declarable pieces: equipped armor or shield with a ladder die and a shareable id. */
export function eligiblePieces(equipment = {}) {
  return SLOTS.flatMap(slot => {
    const item = equipment?.[slot], kind = kindOf(item), die = privateDie(item);
    if (!kind || !die || die === 'broken' || typeof item.id !== 'string' || !item.id || item.id.length > 120) return [];
    const name = typeof item.name === 'string' && item.name ? item.name.slice(0, 80) : item.id.slice(0, 80);
    return [{ slot, itemId: item.id, name, kind, currentDie: die, ...itemKeyFor(item, slot) }];
  });
}
export function declarationEntry(beforeRevision, mode, pieces) {
  if (!['block', 'none'].includes(mode)) throw Error('Choose blocking pieces or “Don’t block”.');
  if (mode === 'block' && !pieces.length) throw Error('Choose at least one blocking piece, or “Don’t block”.');
  return { beforeRevision, mode, pieces: mode === 'none' ? [] : pieces.map(({ slot, itemId, name, kind, currentDie }) => ({ slot, itemId, name, kind, currentDie })) };
}
/** First available piece as the server sees it: not broken and still in its shared slot. */
export function firstAvailable(declaration, sharedEquipment) {
  if (!declaration || declaration.version !== 1 || declaration.mode !== 'block') return null;
  return declaration.pieces.find(piece => !piece.broken && sharedEquipment?.[piece.slot]?.id === piece.itemId && kindOf(sharedEquipment[piece.slot]) === piece.kind) || null;
}
export function holdsDefending(token) {
  return require('./sharedConditionProfile').holdsDefending(token);
}
export function deriveWear(kind, beforeDie, face, defending) {
  const wears = !require('./sharedConditionProfile').preventsBlockingWear(defending) && (kind === 'armor' ? face <= 2 : face === 1);
  const afterDie = wears ? stepDown(beforeDie) : beforeDie;
  return { afterDie, broken: afterDie === 'broken' };
}
export function recordBlockFace(mode, die, face, random = Math.random) {
  const size = SIZES[die];
  if (!size) throw Error('Unsupported blocking die.');
  const value = mode === 'digital' ? Math.floor(random() * size) + 1 : Number(face);
  if (!Number.isSafeInteger(value) || value < 1 || value > size) throw Error(`Enter one face from 1 to ${size}.`);
  return { mode, faces: [value] };
}
/** GM attack facts; the hit is declared by the GM (Evasion is GM-adjudicated). */
export function buildAttack({ source, target, sourceRevision, ability, roll, outcome, damageType, proposedDamage, apCost, rangeFeet }) {
  const faces = String(roll?.faces ?? '').split(/[\s,]+/).filter(Boolean).map(Number);
  const attack = { capability: ATTACK_CAPABILITY, source, target, sourceRevision, ability: { id: ability?.id || null, name: String(ability?.name || '').trim().slice(0, 80) },
    roll: { mode: roll?.mode === 'digital' ? 'digital' : 'physical', dice: String(roll?.dice || '').trim(), faces }, outcome, damageType, proposedDamage: Number(proposedDamage), apCost: Number(apCost),
    ...(rangeFeet !== undefined && rangeFeet !== null && Number.isFinite(Number(rangeFeet)) && Number(rangeFeet) > 0 ? { rangeFeet: Number(rangeFeet) } : {}) };
  if (!attack.ability.name) throw Error('Name the creature attack.');
  if (!/^[0-9dD+\- ]{1,40}$/.test(attack.roll.dice)) throw Error('Record the attack dice, for example 2d8+5.');
  if (!faces.length || faces.length > 20 || faces.some(face => !Number.isSafeInteger(face) || face < 1 || face > 1000)) throw Error('Record the attack faces.');
  if (!['hit', 'critical'].includes(outcome)) throw Error('The GM declares a hit or a critical.');
  if (!DAMAGE_TYPES.includes(damageType)) throw Error('Choose the damage type.');
  if (!Number.isSafeInteger(attack.proposedDamage) || attack.proposedDamage < 0 || attack.proposedDamage > 100000) throw Error('Proposed damage must be a whole number.');
  if (!Number.isSafeInteger(attack.apCost) || attack.apCost < 0 || attack.apCost > 20) throw Error('AP cost must be 0–20 (authored card cost).');
  if (attack.rangeFeet !== undefined && (!Number.isSafeInteger(attack.rangeFeet) || attack.rangeFeet < 1 || attack.rangeFeet > 300)) throw Error('Range must be 1–300 ft.');
  return attack;
}
export function checkAttackRange({ attack, sourceToken, targetToken, gridMetrics }) {
  const rangeFeet = Number(attack?.authored?.targeting?.rangeFeet ?? attack?.rangeFeet);
  if (!Number.isFinite(rangeFeet) || rangeFeet <= 0) {
    return { ok: true, applicable: false };
  }
  if (!sourceToken || !targetToken || !gridMetrics) {
    return { ok: true, applicable: false };
  }
  const sPos = sourceToken.position;
  const tPos = targetToken.position;
  if (![sPos?.x, sPos?.y, tPos?.x, tPos?.y].every(Number.isFinite)) {
    return { ok: true, applicable: false };
  }
  const distanceFeet = planarDistanceFeet({ x: Number(sPos.x), y: Number(sPos.y) }, { x: Number(tPos.x), y: Number(tPos.y) }, gridMetrics);
  if (distanceFeet === null) {
    return { ok: true, applicable: false };
  }
  return {
    ok: distanceFeet <= rangeFeet + EPSILON_RANGE,
    applicable: true,
    distanceFeet,
    rangeFeet
  };
}
export const requiredManual = attack => (!PHYSICAL.includes(attack.damageType) ? ['non-physical'] : []);
const tempFirst = (current, temp, amount) => {
  if (amount > current + temp) throw Error('Insufficient resources for this commit.');
  const fromTemp = Math.min(temp, amount);
  return { current: current - (amount - fromTemp), temp: temp - fromTemp };
};
/** Server-checked consumption plan: [creature {ap}, character {hp, equipmentWear}] under the offer's command ID. */
export function planBlockCommand({ offer, entry, sourceToken, targetToken, declaration, names, manual = [], finalAmount, reason = '', revalidation = null, targetRevalidation = null }) {
  const { approval, contentHash } = entry;
  if (approval.attack.commandId !== offer.commandId || approval.attack.attackHash !== offer.attackHash) throw Error('The approval names a different attack.');
  const piece = approval.blocking ? firstAvailable(declaration, targetToken.character?.equipment) : null;
  if (approval.blocking && (!piece || declaration.revision !== approval.blocking.revision || piece.slot !== approval.blocking.slot || piece.itemId !== approval.blocking.itemId || piece.currentDie !== approval.blocking.die)) {
    // P12B-r1 (§3.9 R3): the recorded face is never re-read on another die and never re-rolled.
    const error = Error(`The recorded block (face ${approval.roll.faces[0]} on ${approval.blocking.slot} ${approval.blocking.die}) no longer matches the current piece${piece ? ` (${piece.slot} ${piece.currentDie})` : ' (unavailable)'}. The recorded face is kept: void the block roll and resolve HP by hand.`);
    error.code = piece ? 'block_revalidation_required' : 'block_piece_unavailable';
    throw error;
  }
  if (offer.attack.outcome === 'critical' && piece?.kind === 'armor') throw Error('Criticals go around armor: no block roll. Resolve HP without a block.');
  const required = piece ? requiredManual(offer.attack) : [];
  const categories = manual.map(item => item.category);
  if (required.some(category => !categories.includes(category))) throw Error('A GM ruling is required for this branch.');
  const face = approval.roll?.faces[0] ?? null, defending = holdsDefending(targetToken), reduction = piece ? require('./sharedConditionProfile').blockingReduction(face, defending) : 0;
  const afterBlock = Math.max(0, offer.attack.proposedDamage - reduction);
  const amount = finalAmount === undefined || finalAmount === '' ? afterBlock : Number(finalAmount);
  const authoredEffect = require('./authoredEffect'), attempt = offer.attack.authored?.attempt, bundle = !!attempt && authoredEffect.isEffect(attempt);
  const healing = !!attempt && authoredEffect.directKindOf(attempt) === 'healing';
  if (healing && amount !== offer.attack.proposedDamage) throw Error('Healing amount changed: close this offer and request owner acceptance again with the retained source roll.');
  if (!Number.isSafeInteger(amount) || amount < 0 || amount > 100000) throw Error('Final HP damage must be a whole number.');
  if (amount !== afterBlock && !String(reason).trim()) throw Error(`Explain the change from ${afterBlock}.`);
  const sourceAp = { current: sourceToken.state.currentActionPoints, temp: sourceToken.state.tempActionPoints || 0 };
  const hpPool = { current: targetToken.character.health.current, temp: targetToken.character.tempHealth || 0 };
  const fromTemp = Math.min(hpPool.temp, amount);
  const hp = healing ? { current: Math.min(targetToken.character.health.max, hpPool.current + amount), temp: hpPool.temp }
    : { current: Math.max(0, hpPool.current - (amount - fromTemp)), temp: hpPool.temp - fromTemp };
  const { afterDie, broken } = piece ? deriveWear(piece.kind, piece.currentDie, face, defending) : {};
  const price = offer.attack.authored?.attempt.price || { ap: offer.attack.apCost, mana: 0 }, payment = {};
  if (price.ap > 0) payment.ap = tempFirst(sourceAp.current, sourceAp.temp, price.ap);
  if (price.mana > 0) payment.mana = tempFirst(sourceToken.state.currentMana, sourceToken.state.tempMana || 0, price.mana);
  if (!Object.keys(payment).length) payment.ap = tempFirst(sourceAp.current, sourceAp.temp, 0);
  // M3A: a composed bundle's rider is derived from the target's current conditions (A11 add/refresh), never typed by the GM.
  const riderPlan = bundle ? authoredEffect.conditionPlan(attempt, targetToken.state.conditions || []) : null;
  if (riderPlan?.refused) { const error = Error(riderPlan.refused.message); error.code = riderPlan.refused.code; throw error; }
  const currentRevision = sourceToken.state.actorContract.revision;
  const targetRevision = targetToken.state.actorContract.revision;
  if (offer.attack.authored && targetRevision !== offer.attack.authored.targetRevision && !targetRevalidation) {
    const error = Error('The target changed. Explicitly revalidate this target context with the retained original faces.'); error.code = 'target_revalidation_required'; throw error;
  }
  const chosen = { capability: CAPABILITY, approvalId: approval.approvalId, gmConfirmed: true, names: { source: String(names.source).slice(0, 60), target: String(names.target).slice(0, 60) },
    attack: offer.attack, block: piece ? { slot: piece.slot, name: piece.name, kind: piece.kind, die: piece.currentDie, face, defending, reduction } : null, afterBlock,
    manual: piece ? manual.map(item => ({ category: item.category, note: String(item.note || '').slice(0, 300) })) : [], ...(bundle ? { combination: riderPlan.combination } : {}) };
  if (revalidation && (!offer.attack.authored || currentRevision !== offer.attack.sourceRevision)) {
    // §3.9 R2: the GM states why the recorded rolls still stand after the creature changed.
    const why = String(revalidation.reason || '').trim();
    if (!why) throw Error('Say why the recorded rolls still stand.');
    if (currentRevision === offer.attack.sourceRevision) throw Error('The creature has not changed since the offer; no revalidation is needed.');
    chosen.revalidation = { fromRevision: offer.attack.sourceRevision, toRevision: currentRevision, reason: why.slice(0, 300) };
  }
  if (targetRevalidation && offer.attack.authored && targetRevision !== offer.attack.authored.targetRevision) {
    const why = String(targetRevalidation.reason || '').trim();
    if (!why) throw Error('Explain why the target context still permits this retained proposal.');
    chosen.targetRevalidation = { fromRevision: offer.attack.authored.targetRevision, toRevision: targetRevision, reason: why.slice(0, 300) };
  }
  return {
    commandId: offer.commandId,
    entries: [
      // §3.9 R1: the creature's current revision; AP from its current pools (temp first).
      { ref: approval.source, expectedRevision: currentRevision, finalResources: payment },
      { ref: approval.target, expectedRevision: targetToken.state.actorContract.revision, finalResources: { hp }, ...(bundle ? { conditions: riderPlan.ops } : {}),
        ...(piece ? { equipmentWear: { slot: piece.slot, itemId: piece.itemId, blockingRevision: declaration.revision, beforeDie: piece.currentDie, afterDie, broken } } : {}) }],
    extra: { source: approval.source, target: approval.target, approval: { approvalId: approval.approvalId, contentHash },
      adjudication: { definitionId: DEFINITION_ID, definitionVersionOrHash: DEFINITION_HASH, chosenResult: JSON.stringify(chosen), finalAmount: amount, adjustmentReason: String(reason).trim() } },
    preview: { face, defending, reduction, afterBlock, amount, afterDie, broken, piece }
  };
}
/** Receipt view for a committed block (public data only). */
export function blockReceipt(result) {
  const receipt = result?.receipt, adjudication = receipt?.adjudication;
  if (!result?.success || receipt?.version !== 1 || adjudication?.definitionId !== DEFINITION_ID || adjudication.definitionVersionOrHash !== DEFINITION_HASH) return null;
  try {
    const chosen = JSON.parse(adjudication.chosenResult);
    const target = receipt.actors.find(actor => actor.ref?.kind === 'character');
    if (!target || chosen.capability !== CAPABILITY) return null;
    return { receipt, chosen, wear: target.equipmentWear, target: target.ref, approvalId: chosen.approvalId };
  } catch (_) { return null; }
}
/** Minimal public result text: only committed values; manual rulings are named, never implied. */
export function acceptedBlockText(result) {
  const view = blockReceipt(result);
  if (!view) return null;
  const { chosen, wear, receipt } = view;
  const source = receipt.actors.find(actor => actor.ref.kind === 'creature');
   const wearText = !wear ? 'No equipment block or wear' : wear.afterDie === wear.beforeDie ? `${wear.name} blocked ${chosen.block.reduction} (no wear${wear.defending ? ', Defending' : ''})`
    : `${wear.name} blocked ${chosen.block.reduction}; worn ${wear.beforeDie} → ${wear.broken ? 'broken' : wear.afterDie}`;
  const rulings = chosen.manual.length ? ` GM rulings: ${chosen.manual.map(item => item.category).join(', ')}.` : '';
  // P12B-r1 (§3.9 R2, review finding 3): the GM's revalidation is part of the public result.
  const revalidated = chosen.revalidation ? ` GM confirmed the recorded rolls after the attacker changed: ${chosen.revalidation.reason}.` : '';
   const healing = (chosen.attack.authored?.direct || chosen.attack.authored?.kind || (chosen.attack.authored?.attempt && require('./authoredEffect').directKindOf(chosen.attack.authored.attempt))) === 'healing';
   const bundle = chosen.attack.authored?.bundle, effects = require('./authoredEffect');
   const rider = bundle ? ` Also applied: ${effects.conditionLabel(bundle.condition)} · ${bundle.timing.durationText} — ${effects.policyText(bundle.timing.expiryPolicy, bundle.timing.occurrences)}.${chosen.combination ? ` ${effects.combinationText(chosen.combination, bundle.condition)}.` : ''}` : '';
   const manaCost = Number(chosen.attack.authored?.attempt?.price?.mana || 0);
   const spendParts = [...(chosen.attack.apCost ? [`AP −${chosen.attack.apCost}`] : []), ...(manaCost ? [`Mana −${manaCost}`] : [])];
   const spendText = source && spendParts.length ? ` (${spendParts.join(', ')})` : '';
   return `Accepted: ${chosen.names.target} ${healing ? 'receives' : 'takes'} ${receipt.adjudication.finalAmount} ${healing ? 'healing' : 'HP'} from ${chosen.names.source}'s ${chosen.attack.ability.name}${spendText}. ${wearText}.${rider}${rulings}${revalidated}`;
}

export const PROTECTION_RESULT_SCHEMA = 'mythrill-a03-protection-wear:v1';

export const A03_RULE_REFERENCES = Object.freeze({
  favoredSelection: 'Laws (rules.json combat-system/attacks-damage, getting-started/quick-start) & P12B-thin rev 4 §3.1–3.2 (HQ 2026-10-16): owner declares/changes favored piece and ordered backups (or "Don\'t block") on their own turn in active combat, or anytime out of combat.',
  authoredDie: 'Creator Decision C1/D-E (HQ 2026-10-16, MYTHRILL_P12_CREATOR_DECISIONS.md): item\'s current authored die (durability, or maxDurability while unworn) is its blocking die and wear track (d20 -> d12 -> d10 -> d8 -> d6 -> d4 -> broken).',
  backupSelection: 'Laws & P12B-thin §3.4–3.5 / P12B-r1 rev 5 §3.9 R3 (HQ 2026-10-17): first available non-broken piece still equipped in its declared slot blocks; post-roll loss stays pending for GM void (S1 open); crit vs armor does not auto-handoff to backup shield (C3 open).',
  wearAndBreakage: 'Laws (rules.json core-rules/durability-repair, attacks-damage) & P12B-thin §3.5, §3.7: natural die face wears armor on 1–2 and shields only on 1; below d4 -> broken, auto-unequips to pack (inert if pack full), cannot be re-equipped until mended to d4, and loses all magical enchantments/attributes.',
  defendDurationAndProtection: 'Laws & P14-C1 / P14-C4 (universal-defend:v1): 1 AP Action on own turn; until the start of the PC\'s strictly next turn, blocking DR rolls count double (face * 2) and never wear the piece.',
  raiseShieldOpen: 'Laws (rules.json combat-system/reactions & attacks-damage [Open]) & Batch 1 D13-4: Raise Shield (1 AP Reaction, d8 before armor) wording and wear remain open and GM-adjudicated.',
  flatDrCoexistence: 'B03 / P14 Flat DR (shared-condition:damage-reduction:v1): positive flat DR (+1..+20) is separate from equipment DR, never wears, is never doubled by Defend, and is applied via GM "flat-dr" ruling under open mitigation order D-B.'
});

/**
 * Structured A03 protection and durability wear result for downstream A05 final damage resolution.
 * Preserves all open rules fail-closed without mutating base stats or double-subtracting flat DR.
 */
export function buildEquipmentProtectionResult({
  declaration = null,
  equipment = null,
  attack = null,
  piece = undefined,
  face = null,
  rollMode = 'digital',
  defending = false,
  activeFlatDrRecords = [],
  manual = [],
  finalAmount = undefined,
  receipt = null,
  unavailableReason = null
} = {}) {
  const conditionProfile = require('./sharedConditionProfile');
  const proposedDamage = Number.isSafeInteger(attack?.proposedDamage) ? attack.proposedDamage : 0;
  const damageType = attack?.damageType || null;
  const outcome = attack?.outcome || 'hit';
  const isPhysical = !damageType || PHYSICAL.includes(damageType);

  let selectedPiece = piece;
  if (selectedPiece === undefined) {
    selectedPiece = equipment ? firstAvailable(declaration, equipment) : (declaration?.pieces?.find(p => !p?.broken) || null);
  }

  let declaredIndex = -1;
  if (selectedPiece && Array.isArray(declaration?.pieces)) {
    declaredIndex = declaration.pieces.findIndex(p => p.slot === selectedPiece.slot && p.itemId === selectedPiece.itemId);
  }
  const role = !selectedPiece ? 'none' : declaredIndex > 0 ? 'backup' : 'favored';

  let derivedUnavailableReason = unavailableReason;
  if (!selectedPiece && !derivedUnavailableReason) {
    if (declaration?.mode === 'none') derivedUnavailableReason = 'owner-declined';
    else if (!declaration || !Array.isArray(declaration.pieces) || declaration.pieces.length === 0) derivedUnavailableReason = 'no-declaration';
    else derivedUnavailableReason = 'all-declared-pieces-unavailable';
  }

  const normalizedManual = Array.isArray(manual)
    ? manual.map(entry => ({ category: entry.category, note: String(entry.note || '').slice(0, 300) }))
    : [];
  const equipmentApplies = isPhysical || normalizedManual.some(entry => entry.category === 'non-physical');
  const bypassCriticalArmor = Boolean(selectedPiece && selectedPiece.kind === 'armor' && outcome === 'critical');
  const validFace = selectedPiece && equipmentApplies && !bypassCriticalArmor && Number.isSafeInteger(face) && face >= 1 && face <= (SIZES[selectedPiece.currentDie] || 0);
  const blockDefending = Boolean(defending);
  const equipmentDr = validFace ? conditionProfile.blockingReduction(face, blockDefending) : 0;
  const afterEquipmentBlock = Math.max(0, proposedDamage - equipmentDr);
  const wearInfo = validFace ? deriveWear(selectedPiece.kind, selectedPiece.currentDie, face, blockDefending) : null;

  const flatDrEntries = (Array.isArray(activeFlatDrRecords) ? activeFlatDrRecords : [])
    .map(record => {
      if (!record || typeof record !== 'object') return null;
      const parsed = conditionProfile.damageReductionModifierOf?.(record);
      const amount = parsed?.amount ?? record.effects?.damageReduction ?? record.amount;
      if (!Number.isSafeInteger(amount) || amount <= 0) return null;
      return {
        recordId: record.recordId || record.id || null,
        label: record.name || record.label || 'Flat DR',
        amount,
        source: record.source || 'authored-effect:damage-reduction'
      };
    })
    .filter(Boolean);

  const flatDrTotal = flatDrEntries.reduce((sum, entry) => sum + entry.amount, 0);
  const flatDrRulingApplied = normalizedManual.some(entry => entry.category === 'flat-dr');

  const openRules = [];
  if (flatDrTotal > 0) openRules.push('D-B:mitigation-order');
  if (damageType && !isPhysical && selectedPiece) openRules.push('D-C:equipment-dr-non-physical');
  if (bypassCriticalArmor) openRules.push('C3:critical-bypass-armor-no-backup-handoff');
  if (derivedUnavailableReason === 'post-roll-unavailable') openRules.push('S1:post-roll-unavailable-piece');

  const resolvedFinal = finalAmount !== undefined && finalAmount !== null && finalAmount !== ''
    ? Number(finalAmount)
    : (receipt?.adjudication?.finalAmount !== undefined ? receipt.adjudication.finalAmount : afterEquipmentBlock);

  return {
    schema: PROTECTION_RESULT_SCHEMA,
    owner: 'A03',
    handoffTo: 'A05',
    selection: {
      mode: declaration?.mode || (selectedPiece ? 'block' : 'none'),
      declarationRevision: declaration?.revision ?? null,
      role,
      selectedPiece: selectedPiece ? {
        slot: selectedPiece.slot,
        itemId: selectedPiece.itemId,
        name: selectedPiece.name,
        kind: selectedPiece.kind,
        currentDie: selectedPiece.currentDie,
        declaredIndex
      } : null,
      unavailableReason: derivedUnavailableReason,
      criticalBypassesArmor: bypassCriticalArmor
    },
    roll: {
      rolled: Boolean(validFace),
      mode: validFace ? rollMode : null,
      die: selectedPiece?.currentDie || null,
      naturalFace: validFace ? face : null,
      defending: blockDefending,
      defendDuration: blockDefending ? 'until-next-own-turn-start' : null,
      multiplier: blockDefending ? 2 : 1,
      doubled: Boolean(validFace && blockDefending),
      equipmentDr
    },
    wear: wearInfo && selectedPiece ? {
      applied: true,
      slot: selectedPiece.slot,
      itemId: selectedPiece.itemId,
      name: selectedPiece.name,
      kind: selectedPiece.kind,
      beforeDie: selectedPiece.currentDie,
      afterDie: wearInfo.afterDie,
      worn: wearInfo.afterDie !== selectedPiece.currentDie,
      broken: wearInfo.broken,
      wearFaces: selectedPiece.kind === 'armor' ? [1, 2] : [1],
      preventedByDefending: blockDefending,
      packAction: wearInfo.broken ? 'auto-unequip-add-first-inert-if-full' : null
    } : {
      applied: false,
      worn: false,
      broken: false
    },
    spellProtectionCoexistence: {
      activeEffects: flatDrEntries,
      flatDrTotal,
      doubledByDefend: false,
      wearsEquipment: false,
      autoSubtractedInAfterBlock: false,
      gmManualRulingRequired: flatDrTotal > 0,
      flatDrRulingApplied,
      openRule: flatDrTotal > 0 ? 'D-B:mitigation-order' : null
    },
    damageHandoff: {
      proposedDamage,
      damageType,
      outcome,
      equipmentDr,
      afterEquipmentBlock,
      flatDrTotal,
      afterEquipmentAndFlatDrPreview: flatDrTotal > 0 && isPhysical && outcome !== 'critical'
        ? Math.max(0, afterEquipmentBlock - flatDrTotal)
        : null,
      finalAmount: Number.isFinite(resolvedFinal) ? resolvedFinal : afterEquipmentBlock,
      manualRulings: normalizedManual
    },
    replay: receipt ? {
      commandId: receipt.commandId || null,
      approvalId: receipt.authorization?.proposalId || null,
      commitSequence: receipt.commitSequence ?? null
    } : null,
    openRules,
    ruleReferences: {
      favoredSelection: A03_RULE_REFERENCES.favoredSelection,
      authoredDie: A03_RULE_REFERENCES.authoredDie,
      backupSelection: A03_RULE_REFERENCES.backupSelection,
      wearAndBreakage: A03_RULE_REFERENCES.wearAndBreakage,
      defendDurationAndProtection: A03_RULE_REFERENCES.defendDurationAndProtection,
      raiseShieldOpen: A03_RULE_REFERENCES.raiseShieldOpen,
      flatDrCoexistence: A03_RULE_REFERENCES.flatDrCoexistence
    }
  };
}

/**
 * Derive a structured A03 -> A05 handoff payload directly from an accepted P12B production receipt.
 */
export function buildEquipmentProtectionResultFromReceipt(result, { declaration = null, targetToken = null } = {}) {
  const view = blockReceipt(result);
  if (!view) return null;
  const { receipt, chosen, wear } = view;
  const conditionProfile = require('./sharedConditionProfile');
  const activeFlatDrRecords = targetToken ? conditionProfile.damageReductionRecordsFor(targetToken) : [];
  const block = chosen.block;
  const piece = block ? {
    slot: block.slot,
    itemId: wear?.itemId || block.slot,
    name: block.name,
    kind: block.kind,
    currentDie: wear?.beforeDie || block.die
  } : null;
  return buildEquipmentProtectionResult({
    declaration,
    attack: chosen.attack,
    piece,
    face: block?.face ?? null,
    rollMode: 'receipt',
    defending: Boolean(block?.defending),
    activeFlatDrRecords,
    manual: chosen.manual || [],
    finalAmount: receipt.adjudication?.finalAmount,
    receipt
  });
}
