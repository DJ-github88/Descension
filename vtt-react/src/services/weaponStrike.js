/** Frozen P12A: basic single-die PC strike. Proficiency interpretation and undecided defenses stay manual. */
import { getWeaponAttackAttribute } from '../utils/weaponIntegration';
import { isKnownWeaponType, resolveWeaponRank } from '../utils/weaponProficiency';
import { getWeaponArchetype, getWeaponSimpleTable, WEAPON_TYPE_TIERS } from '../constants/weaponTypeSimpleTables';
import { canonical, depleteTempFirst, exactActor } from './featherSlash';
import { combatAttributes } from './combatAttributes';
import { afterTier, classifyTypedDefenses, calculateDamageBreakdown } from './damageSettlement';

export { afterTier };

export const CAPABILITY = 'p12a-strike:v1';
export const STRIKE_AP = 2;
export const RANK_DIE = Object.freeze({ UNTRAINED: 4, NOVICE: 6, TRAINED: 8, APPRENTICE: 10, ADEPT: 12, EXPERT: 20, MASTER: 20 });
export const DAMAGE_TYPES = Object.freeze(['smashing', 'slicing', 'stabbing', 'ember', 'rime', 'storm', 'blight', 'sacred', 'wyrd', 'arcane', 'primal']);
export const FIXED_TEXT = Object.freeze({
  'proficiency-deferred': 'Proficiency outcome deferred: resolve it at the table and note it in chat.',
  'weapon-critical': 'Critical hit: the weapon-specific condition from Laws › Attacks & Damage (for example Bleed or Stun).',
  'weapon-fumble': 'Natural 1: weapon durability damage and any critical-miss follow-up (Laws).',
  ammunition: 'Ammunition use is not tracked by the VTT.'
});
export const OPEN_PROFICIENCY = '[Open: whether a modifier is added, whether the die explodes, and how the result maps onto faces 1–20. The GM picks the outcome.]';
export const producerSlot = action => ({ mh_standard_attack: 'mainHand', ranged_standard_attack: 'ranged', universal_attack: 'mainHand' })[action?.id] || null;
const manual = reason => ({ supported: false, reason: `Manual action — ${reason}` });
const normalizeType = value => typeof value === 'string' ? value.toLowerCase().replace(/[_-]+/g, ' ').trim() : '';
export function strictWeaponType(item) {
  if (!item) return 'unarmed';
  return [item.discipline, item.weaponType, item.subtype].map(normalizeType).find(isKnownWeaponType) || null;
}
export function supportStrike(action, character, ownerType) {
  const slot = producerSlot(action);
  if (!slot) return manual('only basic main-hand, ranged and universal Attack are supported.');
  const item = character.equipment?.[slot] || null;
  if (!item && slot === 'ranged') return manual('no ranged weapon equipped.');
  const damage = item?.weaponStats?.baseDamage;
  if (item && (!damage || Number(damage.diceCount ?? 1) !== 1 || !/^d?\d+$/i.test(String(damage.diceType)))) return manual('this weapon does not have exactly one damage die.');
  const die = item ? Number(String(damage.diceType).replace(/^d/i, '')) : 4;
  if (!Number.isInteger(die) || die < 2 || die > 100) return manual('unsupported damage die.');
  const itemType = strictWeaponType(item), weaponType = itemType || (isKnownWeaponType(ownerType) ? ownerType : null);
  if (['thrown', 'boomerang', 'chakram', 'shuriken', 'dart'].includes(weaponType) || normalizeType(item?.subtype) === 'thrown' || item?.properties?.thrown === true) return manual('thrown weapons require table resolution.');
  const attribute = slot === 'ranged' ? 'agility' : getWeaponAttackAttribute(item);
  const score = combatAttributes(character)[attribute];
  const damageType = item ? damage.damageType : 'smashing';
  if (!Number.isInteger(score) || score < 0 || score > 100 || !/^[a-z]{2,20}$/.test(damageType || '')) return manual('weapon damage type or sheet attribute needs reconciliation.');
  if (item && (typeof item.id !== 'string' || !item.id || item.id.length > 120)) return manual('weapon needs an exact item ID.');
  const rank = resolveWeaponRank({ ...character, weaponType });
  return { supported: true, needsType: !weaponType, weapon: { slot, itemId: item?.id || null, name: String(item?.name || 'Unarmed').slice(0, 80),
    weaponType, typeSource: itemType ? 'item' : 'owner', die, damageType, attribute, score, modifier: Math.floor((score - 10) / 2) },
    proficiency: weaponType ? { weaponType, rank: rank.key, rankSource: rank.source, die: RANK_DIE[rank.key], table: getWeaponArchetype(weaponType) } : null };
}
export function recordFaces(mode, die, faces, proficiency = false) {
  if (!['physical', 'digital'].includes(mode) || !Array.isArray(faces) || !faces.length || faces.length > (proficiency ? 4 : 20) || faces.some(f => !Number.isInteger(f) || f < 1 || f > die)) throw Error('Enter valid raw die faces.');
  if (!proficiency && (faces[0] === 1 ? faces.length !== 1 : faces.slice(0, -1).some(f => f !== die) || (faces.at(-1) === die && faces.length < 20))) throw Error('Record each top-face continuation, ending below the top (maximum 20 faces). Natural 1 records one face.');
  return { mode, faces: [...faces] };
}
export function digitalRoll(die, proficiency = false, rng = Math.random) {
  const faces = [];
  do { faces.push(1 + Math.floor(rng() * die)); } while (!proficiency && faces.at(-1) === die && faces.length < 20);
  return recordFaces('digital', die, faces, proficiency);
}
export function derive(weapon, roll) {
  if (roll.faces[0] === 1) return { rollOutcome: 'miss', proposed: 0 };
  if (roll.faces[0] === weapon.die) return { rollOutcome: 'critical', proposed: roll.faces.reduce((sum, face) => sum + face, 0) };
  return { rollOutcome: 'hit', proposed: Math.max(0, roll.faces[0] + weapon.modifier) };
}
export function buildApproval({ support, source, target, actionEpoch, baseCommitSequence, approvalId, roll, proficiencyRoll }) {
  if (!support?.supported || support.needsType) throw Error('Choose the actual weapon type before approving.');
  if (!source || !target || source.kind !== 'character' || target.kind !== 'creature' || source.roomId !== target.roomId || source.mapId !== target.mapId) throw Error('Select one exact bound creature on your source map.');
  return { version: 1, roomId: source.roomId, approvalId, actionEpoch, baseCommitSequence, source, target, weapon: support.weapon,
    roll: recordFaces(roll.mode, support.weapon.die, roll.faces), proficiency: { ...support.proficiency, roll: recordFaces(proficiencyRoll.mode, support.proficiency.die, proficiencyRoll.faces, true) }, price: { ap: STRIKE_AP } };
}
/** Only bundled, unedited published tiers, eligible physical equipment DR, and lone numeric flat DR are automated in the signed order. No prose is executed. */
export function classifyDefenses({ approval, target, loaded, bundled, abilities = [], equipmentBlock = null }) {
  const { proposed, rollOutcome } = derive(approval.weapon, approval.roll);
  const classified = classifyTypedDefenses({
    proposed,
    damageTypes: [approval.weapon.damageType],
    rollOutcome,
    target,
    loaded,
    bundled,
    abilities,
    equipmentBlock,
    bundledDataLoaded: true
  });
  return {
    automated: classified.automated,
    afterDefense: classified.afterDefense,
    manual: classified.manual,
    obsolete: classified.obsolete,
    ...(classified.equipmentStatus ? { equipmentStatus: classified.equipmentStatus } : {})
  };
}
export function proficiencyChoice(weaponType, choice, reason = '') {
  if (choice === 'deferred') return { kind: 'deferred' };
  if (choice === 'none' && reason.trim()) return { kind: 'none', reason: reason.trim().slice(0, 300) };
  const face = Number(choice), table = getWeaponSimpleTable(weaponType), tier = WEAPON_TYPE_TIERS[face];
  if (!Number.isInteger(face) || !tier || !table[face]) throw Error('Choose a proficiency face, no outcome with a reason, or deferred.');
  return { kind: 'face', face, text: table[face], tier: `${tier.name} (${tier.delta})` };
}
export function notApplied(approval, choice) {
  const result = [], { rollOutcome } = derive(approval.weapon, approval.roll);
  if (choice.kind === 'face') result.push({ source: 'proficiency-face', text: `Face ${choice.face} (${approval.proficiency.table})` });
  if (choice.kind === 'deferred') result.push({ source: 'proficiency-deferred', text: FIXED_TEXT['proficiency-deferred'] });
  if (rollOutcome === 'critical') result.push({ source: 'weapon-critical', text: FIXED_TEXT['weapon-critical'] });
  if (rollOutcome === 'miss') result.push({ source: 'weapon-fumble', text: FIXED_TEXT['weapon-fumble'] });
  if (approval.weapon.slot === 'ranged') result.push({ source: 'ammunition', text: FIXED_TEXT.ammunition });
  return result;
}
export const nameOf = token => String(token?.character?.name || token?.state?.customName || token?.name || token?.id || 'Unknown').slice(0, 60);
export function planStrikeCommand({ approval, contentHash, tokens, defense, choice, verdict, note = '', finalAmount, reason = '' }) {
  const source = exactActor(tokens, approval.source, approval.roomId, approval.source.mapId), target = exactActor(tokens, approval.target, approval.roomId, approval.source.mapId);
  if (!source || !target) throw Error('Exact source or target is stale or missing.');
  const derived = derive(approval.weapon, approval.roll);
  if (!Number.isInteger(finalAmount) || finalAmount < 0 || finalAmount > 100000 || (derived.rollOutcome === 'miss' && finalAmount !== 0)) throw Error('Final damage must be 0–100000; a miss must remain zero.');
  if (finalAmount !== defense.afterDefense && !reason.trim()) throw Error('A changed final amount requires a reason.');
  if (reason.length > 2000 || note.length > 300) throw Error('Ruling text exceeds its bound.');
  if (defense.manual.length && !['not-applicable', 'applied-in-final'].includes(verdict)) throw Error('Choose one verdict for the listed defenses.');
  if (!choice) throw Error('A manual proficiency ruling is required.');
  const categories = [...new Set(defense.manual.map(item => item.source))];
  const defenseRecord = {
    damageType: approval.weapon.damageType,
    automated: defense.automated,
    afterDefense: defense.afterDefense,
    manual: categories,
    ruling: categories.length ? { verdict, note } : null
  };
  const breakdown = calculateDamageBreakdown({
    route: 'weapon-strike',
    damageTypes: [approval.weapon.damageType],
    roll: approval.roll,
    rollOutcome: derived.rollOutcome,
    proposed: derived.proposed,
    defense,
    gmFinalAmount: finalAmount,
    adjustmentReason: reason,
    beforeHp: { current: target.state.currentHp, temp: target.state.tempHealth || 0 }
  });
  const chosen = { capability: CAPABILITY, approvalId: approval.approvalId, gmConfirmed: true, names: { source: nameOf(source), target: nameOf(target) },
    weapon: approval.weapon, roll: approval.roll, proficiencyRecord: approval.proficiency, ...derived, proficiency: choice,
    defense: defenseRecord, settlement: breakdown.settlement, notApplied: notApplied(approval, choice) };
  const ap = depleteTempFirst(source.character.actionPoints.current, source.character.tempActionPoints || 0, STRIKE_AP, true);
  const hp = breakdown.finalHp;
  return { entries: [{ ref: approval.source, expectedRevision: source.state.actorContract.revision, finalResources: { ap } },
    { ref: approval.target, expectedRevision: target.state.actorContract.revision, finalResources: { hp } }],
    extra: { source: approval.source, target: approval.target, approval: { approvalId: approval.approvalId, contentHash },
      adjudication: { definitionId: 'basic-weapon-strike', definitionVersionOrHash: `${CAPABILITY}/basic-weapon-strike`, chosenResult: JSON.stringify(chosen), finalAmount, adjustmentReason: reason } },
    breakdown };
}
export function strikeReceipt(result) {
  const receipt = result?.receipt;
  if (receipt?.authorization?.kind !== 'owner-approval-gm' || receipt.adjudication?.definitionVersionOrHash !== `${CAPABILITY}/basic-weapon-strike`) return null;
  try { const recorded = JSON.parse(receipt.adjudication.chosenResult); return recorded.capability === CAPABILITY ? { receipt, recorded } : null; } catch (_) { return null; }
}
export function acceptedText(result) {
  const view = strikeReceipt(result);
  if (!view) return '';
  const { recorded: r, receipt } = view;
  const effects = r.notApplied.map(e => e.source === 'proficiency-face' ? `${e.text}: ${r.proficiency.tier} — ${r.proficiency.text}` : e.text);
  const poolNote = r.rollOutcome !== 'miss' && r.settlement && r.settlement.tempHpAbsorbed > 0
    ? ` (${r.settlement.tempHpAbsorbed} temp HP absorbed, ${r.settlement.baseHpLost} base HP lost)`
    : '';
  return `Accepted: AP −2 (${r.names.source}), ${r.rollOutcome === 'miss' ? 'Miss — HP unchanged' : `HP damage ${receipt.adjudication.finalAmount}${poolNote} (${r.names.target})`}. Only AP/HP committed.${effects.length ? ` Not applied by the VTT: ${effects.join('; ')}` : ''}`;
}
