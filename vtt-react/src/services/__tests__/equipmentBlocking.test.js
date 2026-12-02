/** P12B pure rules and GM command planning (frozen contract revision 4 §3.4–3.5). */
import { deriveWear, stepDown, firstAvailable, buildAttack, planBlockCommand, acceptedBlockText, blockReceipt, recordBlockFace, declarationEntry, requiredManual, DEFINITION_HASH } from '../equipmentBlocking';

const ref = (kind, tokenId) => ({ kind, roomId: 'room', mapId: 'map', tokenId, instanceId: `${tokenId}-inc`, ...(kind === 'character' ? { ownerUid: 'owner', characterId: 'ilsa' } : {}) });
const pcRef = ref('character', 'pc'), foeRef = ref('creature', 'foe');
const equipment = { chest: { id: 'weathered-hide', name: 'Weathered Hide', type: 'armor' }, offHand: { id: 'buckler', name: 'Oak Buckler', type: 'armor', subtype: 'SHIELD' } };
const declaration = { version: 1, revision: 3, mode: 'block', pieces: [
  { slot: 'chest', itemId: 'weathered-hide', name: 'Weathered Hide', kind: 'armor', currentDie: 'd8', broken: false },
  { slot: 'offHand', itemId: 'buckler', name: 'Oak Buckler', kind: 'shield', currentDie: 'd8', broken: false }] };
const attack = (extra = {}) => buildAttack({ source: foeRef, target: pcRef, sourceRevision: 4, ability: { name: 'Raking Claw' }, roll: { mode: 'physical', dice: '1d10', faces: '7' },
  outcome: 'hit', damageType: 'slicing', proposedDamage: 7, apCost: 2, ...extra });
const offerOf = a => ({ commandId: '11111111-1111-4111-8111-111111111111', attack: a, attackHash: 'a'.repeat(64) });
const entryOf = (offer, face, blocking = { revision: 3, slot: 'chest', itemId: 'weathered-hide', die: 'd8' }) => ({ contentHash: 'c'.repeat(64),
  approval: { approvalId: '22222222-2222-4222-8222-222222222222', source: foeRef, target: pcRef, attack: { commandId: offer.commandId, attackHash: offer.attackHash }, blocking, roll: { mode: 'physical', faces: [face] } } });
const sourceToken = { state: { currentActionPoints: 3, tempActionPoints: 1, actorContract: { revision: 4 } } };
const targetToken = (conditions = []) => ({ character: { equipment, health: { current: 30 }, tempHealth: 2 }, state: { conditions, actorContract: { revision: 9 } } });

test('wear: armor 1–2, shield 1, none while Defending; ladder d20 → d12 … d4 → broken', () => {
  expect(deriveWear('armor', 'd8', 2, false)).toEqual({ afterDie: 'd6', broken: false });
  expect(deriveWear('armor', 'd8', 3, false).afterDie).toBe('d8');
  expect(deriveWear('shield', 'd8', 2, false).afterDie).toBe('d8');
  expect(deriveWear('shield', 'd8', 1, false).afterDie).toBe('d6');
  expect(deriveWear('armor', 'd8', 1, true).afterDie).toBe('d8');
  expect(stepDown('d20')).toBe('d12');
  expect(deriveWear('armor', 'd4', 1, false)).toEqual({ afterDie: 'broken', broken: true });
});
test('A5 healing binds accepted amount, pays authored mana/AP zeros, caps HP without block or wear', () => {
  const a = attack(); a.authored = { attempt: { spell: { kind: 'healing' }, price: { ap: 0, mana: 0 } }, targetRevision: 9 }; a.proposedDamage = 100;
  const offer = offerOf(a), entry = entryOf(offer, 2); entry.approval.blocking = null; entry.approval.roll = null;
  const target = targetToken(); target.character.health.max = 40;
  const input = { offer, entry, sourceToken, targetToken: target, declaration: null, names: { source: 'Creature', target: 'PC' } };
  const plan = planBlockCommand(input);
  expect(plan.entries[0].finalResources).toEqual({ ap: { current: 3, temp: 1 } });
  expect(plan.entries[1].finalResources.hp).toEqual({ current: 40, temp: 2 }); expect(plan.entries[1].equipmentWear).toBeUndefined();
  expect(JSON.parse(plan.extra.adjudication.chosenResult).block).toBeNull();
  expect(() => planBlockCommand({ ...input, finalAmount: 99 })).toThrow(/acceptance again/);
});
test('A5 target changes demand explicit same-face revalidation, never a fresh block face', () => {
  const a = attack(); a.authored = { attempt: { spell: { kind: 'damage' }, price: { ap: 1, mana: 3 } }, targetRevision: 8 };
  const offer = offerOf(a), entry = entryOf(offer, 2), input = { offer, entry, sourceToken: { state: { ...sourceToken.state, currentMana: 4, tempMana: 1 } }, targetToken: targetToken(), declaration, names: { source: 'Creature', target: 'PC' } };
  expect(() => planBlockCommand(input)).toThrow(/target changed/);
  const plan = planBlockCommand({ ...input, targetRevalidation: { reason: 'Reviewed canonical condition expiry; original face stands' } });
  expect(JSON.parse(plan.extra.adjudication.chosenResult).block.face).toBe(2);
  expect(plan.entries[0].finalResources.mana).toEqual({ current: 2, temp: 0 });
});
test('first available skips broken pieces and pieces no longer in their shared slot', () => {
  expect(firstAvailable(declaration, equipment).slot).toBe('chest');
  expect(firstAvailable({ ...declaration, pieces: [{ ...declaration.pieces[0], broken: true }, declaration.pieces[1]] }, equipment).slot).toBe('offHand');
  expect(firstAvailable(declaration, { offHand: equipment.offHand }).slot).toBe('offHand');
  expect(firstAvailable({ ...declaration, mode: 'none', pieces: [] }, equipment)).toBeNull();
  expect(() => declarationEntry(0, 'block', [])).toThrow();
  expect(declarationEntry(2, 'none', [{ slot: 'chest' }])).toEqual({ beforeRevision: 2, mode: 'none', pieces: [] });
});
test('block face recording: digital and physical within the die', () => {
  expect(recordBlockFace('digital', 'd8', null, () => 0.99)).toEqual({ mode: 'digital', faces: [8] });
  expect(recordBlockFace('physical', 'd8', '2')).toEqual({ mode: 'physical', faces: [2] });
  expect(() => recordBlockFace('physical', 'd8', '9')).toThrow();
});
test('plan: one command under the offer command ID — creature AP, target HP and the derived wear', () => {
  const offer = offerOf(attack());
  const plan = planBlockCommand({ offer, entry: entryOf(offer, 2), sourceToken, targetToken: targetToken(), declaration, names: { source: 'Grimmstalk', target: 'Ilsa' } });
  expect(plan.commandId).toBe(offer.commandId);
  expect(plan.entries[0]).toEqual({ ref: foeRef, expectedRevision: 4, finalResources: { ap: { current: 2, temp: 0 } } });
  expect(plan.entries[1]).toEqual({ ref: pcRef, expectedRevision: 9, finalResources: { hp: { current: 27, temp: 0 } },
    equipmentWear: { slot: 'chest', itemId: 'weathered-hide', blockingRevision: 3, beforeDie: 'd8', afterDie: 'd6', broken: false } });
  expect(plan.extra.adjudication).toMatchObject({ definitionVersionOrHash: DEFINITION_HASH, finalAmount: 5, adjustmentReason: '' });
  const chosen = JSON.parse(plan.extra.adjudication.chosenResult);
  expect(chosen.block).toEqual({ slot: 'chest', name: 'Weathered Hide', kind: 'armor', die: 'd8', face: 2, defending: false, reduction: 2 });
  expect(JSON.stringify(chosen).includes('weathered-hide')).toBe(false); // no item id in public adjudication text
});
test('plan: Defending doubles the face; adjustments need a reason; stale declarations are refused', () => {
  const offer = offerOf(attack());
  const defending = [{ version: 1, conditionKey: 'defending' }];
  const plan = planBlockCommand({ offer, entry: entryOf(offer, 1), sourceToken, targetToken: targetToken(defending), declaration, names: { source: 'G', target: 'I' } });
  expect(plan.preview).toMatchObject({ reduction: 2, afterBlock: 5, afterDie: 'd8' });
  expect(() => planBlockCommand({ offer, entry: entryOf(offer, 2), sourceToken, targetToken: targetToken(), declaration, names: { source: 'G', target: 'I' }, finalAmount: 4 })).toThrow(/Explain/);
  expect(() => planBlockCommand({ offer, entry: entryOf(offer, 2, { revision: 2, slot: 'chest', itemId: 'weathered-hide', die: 'd8' }), sourceToken, targetToken: targetToken(), declaration, names: { source: 'G', target: 'I' } })).toThrow(/recorded face is kept/);
});
test('P12B-r1: a changed piece is a GM ruling (never re-read or re-rolled); the creature plan uses its current revision', () => {
  const offer = offerOf(attack());
  const worn = { ...declaration, revision: 4, pieces: [{ ...declaration.pieces[0], currentDie: 'd6' }, declaration.pieces[1]] };
  let error;
  try { planBlockCommand({ offer, entry: entryOf(offer, 7), sourceToken, targetToken: targetToken(), declaration: worn, names: { source: 'G', target: 'I' } }); } catch (e) { error = e; }
  expect(error.code).toBe('block_revalidation_required');
  expect(error.message).toMatch(/face 7 on chest d8/);
  expect(error.message).not.toMatch(/roll again/);
  try { planBlockCommand({ offer, entry: entryOf(offer, 7), sourceToken, targetToken: targetToken(), declaration: { ...declaration, pieces: [] , mode: 'none' }, names: { source: 'G', target: 'I' } }); } catch (e) { error = e; }
  expect(error.code).toBe('block_piece_unavailable');
  const moved = { state: { ...sourceToken.state, currentActionPoints: 1, actorContract: { revision: 6 } } };
  const plan = planBlockCommand({ offer, entry: entryOf(offer, 3), sourceToken: moved, targetToken: targetToken(), declaration, names: { source: 'G', target: 'I' } });
  expect(plan.entries[0]).toEqual({ ref: foeRef, expectedRevision: 6, finalResources: { ap: { current: 0, temp: 0 } } });
  expect('revalidation' in JSON.parse(plan.extra.adjudication.chosenResult)).toBe(false);
  expect(() => planBlockCommand({ offer, entry: entryOf(offer, 3), sourceToken: moved, targetToken: targetToken(), declaration, names: { source: 'G', target: 'I' }, revalidation: { reason: '  ' } })).toThrow(/why/);
  const confirmed = planBlockCommand({ offer, entry: entryOf(offer, 3), sourceToken: moved, targetToken: targetToken(), declaration, names: { source: 'G', target: 'I' }, revalidation: { reason: 'Already swinging' } });
  expect(JSON.parse(confirmed.extra.adjudication.chosenResult).revalidation).toEqual({ fromRevision: 4, toRevision: 6, reason: 'Already swinging' });
  expect(() => planBlockCommand({ offer, entry: entryOf(offer, 3), sourceToken, targetToken: targetToken(), declaration, names: { source: 'G', target: 'I' }, revalidation: { reason: 'x' } })).toThrow(/no revalidation/);
});
test('critical bypasses armor; eligible shield applies usual DR and wear on criticals; non-physical requires ruling', () => {
  const crit = offerOf(attack({ outcome: 'critical' }));
  expect(() => planBlockCommand({ offer: crit, entry: entryOf(crit, 3), sourceToken, targetToken: targetToken(), declaration, names: { source: 'G', target: 'I' } })).toThrow(/around armor/);
  const shieldFirst = { ...declaration, pieces: [declaration.pieces[1], declaration.pieces[0]] };
  const entry = entryOf(crit, 1, { revision: 3, slot: 'offHand', itemId: 'buckler', die: 'd8' });
  expect(planBlockCommand({ offer: crit, entry, sourceToken, targetToken: targetToken(), declaration: shieldFirst, names: { source: 'G', target: 'I' } }).preview).toMatchObject({ reduction: 1, afterBlock: 6, afterDie: 'd6', broken: false });
  expect(planBlockCommand({ offer: crit, entry: entryOf(crit, 2, { revision: 3, slot: 'offHand', itemId: 'buckler', die: 'd8' }), sourceToken, targetToken: targetToken(), declaration: shieldFirst, names: { source: 'G', target: 'I' } }).preview).toMatchObject({ reduction: 2, afterBlock: 5, afterDie: 'd8', broken: false });
  expect(requiredManual(attack({ outcome: 'critical' }))).toEqual([]);
  expect(requiredManual(attack({ damageType: 'ember' }))).toEqual(['non-physical']);
  expect(() => buildAttack({ source: foeRef, target: pcRef, sourceRevision: 1, ability: { name: 'x' }, roll: { dice: '1d6', faces: '3' }, outcome: 'miss', damageType: 'slicing', proposedDamage: 3, apCost: 0 })).toThrow();
});
test('accepted text states only committed values and names manual rulings', () => {
  const offer = offerOf(attack());
  const plan = planBlockCommand({ offer, entry: entryOf(offer, 2), sourceToken, targetToken: targetToken(), declaration, names: { source: 'Grimmstalk', target: 'Ilsa' }, manual: [{ category: 'flat-dr', note: '' }] });
  const result = { success: true, receipt: { version: 1, roomId: 'room', commandId: offer.commandId, acceptedAt: 1, adjudication: plan.extra.adjudication,
    actors: [{ ref: foeRef }, { ref: pcRef, equipmentWear: { slot: 'chest', name: 'Weathered Hide', kind: 'armor', beforeDie: 'd8', afterDie: 'd6', broken: false, naturalFace: 2, defending: false, blockingRevision: 3 } }] } };
  expect(blockReceipt(result).wear.afterDie).toBe('d6');
  expect(acceptedBlockText(result)).toBe("Accepted: Ilsa takes 5 HP from Grimmstalk's Raking Claw (AP −2). Weathered Hide blocked 2; worn d8 → d6. GM rulings: flat-dr.");
});

test('P12B-r1: the public result names a GM revalidation', () => {
  const offer = offerOf(attack());
  const moved = { state: { ...sourceToken.state, actorContract: { revision: 6 } } };
  const plan = planBlockCommand({ offer, entry: entryOf(offer, 3), sourceToken: moved, targetToken: targetToken(), declaration, names: { source: 'G', target: 'I' }, revalidation: { reason: 'Already swinging' } });
  const result = { success: true, receipt: { version: 1, adjudication: plan.extra.adjudication, actors: [{ ref: foeRef }, { ref: pcRef, equipmentWear: { name: 'Weathered Hide', beforeDie: 'd8', afterDie: 'd8', broken: false } }] } };
  expect(acceptedBlockText(result)).toMatch(/GM confirmed the recorded rolls after the attacker changed: Already swinging\./);
});

// ---- M3A: a placed creature's composed bundle on a primary PC rides the same owner response and one atomic command ----
describe('M3A composed bundle on a PC (planBlockCommand)', () => {
  const { isEffect, conditionPlan } = require('../authoredEffect'), { isStunned, isMovementModifier } = require('../sharedConditionProfile');
  const bundleAttempt = (condition, direct = { kind: 'damage', formula: '1d6+2', damageTypes: ['slicing'] }) => ({ version: 1, approvalId: '33333333-3333-4333-8333-333333333333', source: foeRef, target: pcRef,
    spell: { definitionId: `authored:55555555-5555-4555-8555-555555555555:1:${'e'.repeat(64)}`, definitionHash: `authored-effect:v1/${'d'.repeat(64)}`, name: 'Bog Lash', kind: 'effect', damageTypes: direct.kind === 'damage' ? ['slicing'] : [] }, price: { ap: 1, mana: 0 },
    roll: { mode: 'physical', dice: [{ sides: 6, faces: [5] }], constant: 2, total: 7, reading: '1d6+2' },
    effectTerms: { direct, condition, timing: { expiryPolicy: 'target-next-end', durationText: 'Until the bog drains', gmNote: 'x' } } });
  const plan = (attempt, conditions = [], extra = {}) => {
    const a = attack(); a.authored = { attempt, targetRevision: 9 }; if (attempt.effectTerms.direct.kind === 'healing') a.damageType = 'healing';
    const offer = offerOf(a), entry = entryOf(offer, 2); entry.approval.blocking = null; entry.approval.roll = null;
    const target = targetToken(conditions); target.character.health.max = 40;
    return planBlockCommand({ offer, entry, sourceToken, targetToken: target, declaration: null, names: { source: 'Creature', target: 'PC' }, ...extra });
  };
  test('Stunned rider is derived into the target actor entry with the temp-first damage; the GM cannot type it', () => {
    const attempt = bundleAttempt({ kind: 'stunned' }); expect(isEffect(attempt)).toBe(true);
    const p = plan(attempt), chosen = JSON.parse(p.extra.adjudication.chosenResult);
    expect(p.entries[1].finalResources.hp).toEqual({ current: 25, temp: 0 }); expect(p.entries[1].conditions).toHaveLength(1);
    expect(p.entries[1].conditions[0].op).toBe('add'); expect(isStunned(p.entries[1].conditions[0].record)).toBe(true); expect(chosen.combination).toBeNull();
  });
  test('movement rider adds, then refreshes (one remove + one add) when the same exact source repeats; the combination is bound in the chosen result', () => {
    const attempt = bundleAttempt({ kind: 'movement', feet: -10, label: 'Bogged' });
    const first = plan(attempt), record = first.entries[1].conditions[0].record; expect(isMovementModifier(record)).toBe(true); expect(JSON.parse(first.extra.adjudication.chosenResult).combination.outcome).toBe('added');
    const again = { ...attempt, approvalId: '44444444-4444-4444-8444-444444444444' }, second = plan(again, [record]);
    expect(second.entries[1].conditions.map(op => op.op)).toEqual(['remove', 'add']); expect(JSON.parse(second.extra.adjudication.chosenResult).combination.outcome).toBe('refreshed');
    expect(conditionPlan(again, [record]).combination).toEqual(JSON.parse(second.extra.adjudication.chosenResult).combination);
  });
  test('healing + beneficial movement still binds the accepted amount and states the rider in the public text', () => {
    const attempt = bundleAttempt({ kind: 'movement', feet: 10, label: 'Sprightly' }, { kind: 'healing', formula: '2d4' }); attempt.spell.damageTypes = [];
    const a = attack(); a.authored = { attempt, targetRevision: 9 }; a.damageType = 'healing'; a.proposedDamage = 100;
    const offer = offerOf(a), entry = entryOf(offer, 2); entry.approval.blocking = null; entry.approval.roll = null; const target = targetToken(); target.character.health.max = 40;
    const input = { offer, entry, sourceToken, targetToken: target, declaration: null, names: { source: 'Creature', target: 'PC' } };
    expect(() => planBlockCommand({ ...input, finalAmount: 99 })).toThrow(/acceptance again/);
    const p = planBlockCommand(input); expect(p.entries[1].finalResources.hp).toEqual({ current: 40, temp: 2 }); expect(p.entries[1].equipmentWear).toBeUndefined();
    const receipt = { version: 1, adjudication: { definitionId: 'creature-attack-block', definitionVersionOrHash: DEFINITION_HASH, finalAmount: 10, chosenResult: JSON.stringify({ ...JSON.parse(p.extra.adjudication.chosenResult),
      attack: { ability: { name: 'Sprite Tonic' }, apCost: 1, authored: { kind: 'effect', direct: 'healing', bundle: { condition: attempt.effectTerms.condition, timing: attempt.effectTerms.timing } } } }) },
      actors: [{ ref: foeRef }, { ref: pcRef }] };
    expect(acceptedBlockText({ success: true, receipt })).toMatch(/receives 10 healing[\s\S]*Also applied: Sprightly \(movement \+10 ft\)/);
  });
});
