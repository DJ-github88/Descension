const runtime = require('../classResourceRuntime');
const wizardInterface = require('../classResourceWizardInterface');
const {
  planClassPayment,
  evaluateClassCast,
  hasValidClassPayment,
  formatClassPriceNote,
  buildCostDisclosure,
  describeClassPublic
} = require('../spellConsequence');

describe('MYTHRILL A34 | classResourceRuntime & classResourceWizardInterface', () => {
  test('catalogs all 30 canonical classes and normalizes retired aliases', () => {
    expect(runtime.CANONICAL_30_CLASSES).toHaveLength(30);
    const descriptors = runtime.listClassResourceDescriptors();
    expect(descriptors).toHaveLength(30);

    const signed = descriptors.filter((d) => d.signed);
    expect(signed.map((d) => d.domain).sort()).toEqual([
      'devotionGauge',
      'elementalSpheres',
      'hunterFlow',
      'musicalNotes'
    ]);

    expect(runtime.normalizeClassId('False Prophet')).toBe('false_prophet');
    expect(runtime.normalizeClassId('Witch-Doctor')).toBe('witch_doctor');
    expect(runtime.getCatalogEntryForClass('shaper')?.classId).toBe('druid');
    expect(runtime.getCatalogEntryForClass('inquisitor')?.classId).toBe('covenbane');
  });

  test('fails closed on unsigned domains including infernoVeil and other 25 pending classes', () => {
    expect(() => runtime.validateValue('infernoVeil', { type: 'infernoVeil', current: 3 }))
      .toThrow(/not signed/i);
    expect(() => runtime.evaluateCast('infernoVeil', { before: {}, price: {} }))
      .toThrow(/not signed/i);
    expect(() => runtime.evaluateEarningEvent('rage', { before: {}, event: {} }))
      .toThrow(/not signed/i);
    expect(() => runtime.evaluateRecoveryEvent('chaosCharge', { before: {}, recovery: {} }))
      .toThrow(/not signed/i);
    expect(runtime.getSignedAdapter('infernoVeil')).toBeNull();
    expect(runtime.hasValidClassPayment({ domain: 'infernoVeil', price: { cost: 1 } })).toBe(false);
  });

  test('shares exact evaluateCast calculation between preview (planClassPayment) and settlement (conserve)', () => {
    // 1. Arcanoneer Elemental Spheres
    const arcBefore = { type: 'elementalSpheres', spheres: ['ember', 'arcane'] };
    const arcPrice = { costs: ['ember'], gains: ['rime'] };
    const arcPreview = planClassPayment(
      { resourceCost: { spheres: ['ember'] }, sphereGenerate: ['rime'] },
      arcBefore,
      'arcanoneer'
    );
    const arcRuntime = evaluateClassCast('elementalSpheres', { before: arcBefore, price: arcPrice });
    expect(arcPreview.affordable).toBe(true);
    expect(arcPreview.classPayment.after).toEqual(arcRuntime.after);
    expect(() => runtime.conserve('elementalSpheres', arcPreview.classPayment.before, arcPreview.classPayment.after, arcPrice))
      .not.toThrow();

    // 2. Minstrel Musical Notes (cost-only cast and gain-only cast)
    const minBefore = { type: 'musicalNotes', notes: [1, 1, 0, 0, 0, 0, 0] };
    const minSpendPreview = planClassPayment(
      { resourceCost: { resourceValues: { note_I: -1 } } },
      { ...minBefore },
      'minstrel'
    );
    const minRuntime = evaluateClassCast('musicalNotes', { before: minBefore, price: { costs: ['I'], gains: [] } });
    expect(minSpendPreview.affordable).toBe(true);
    expect(minSpendPreview.domain).toBe('musicalNotes');
    expect(minSpendPreview.classPayment.after).toEqual(minRuntime.after);
    expect(() => runtime.conserve('musicalNotes', minSpendPreview.classPayment.before, minSpendPreview.classPayment.after, { costs: ['I'], gains: [] }))
      .not.toThrow();

    const minGainPreview = planClassPayment(
      { resourceCost: { resourceValues: { note_III: 1 } } },
      { ...minBefore },
      'minstrel'
    );
    const minGainRuntime = evaluateClassCast('musicalNotes', { before: minBefore, price: { costs: [], gains: ['III'] } });
    expect(minGainPreview.affordable).toBe(true);
    expect(minGainPreview.classPayment.after).toEqual(minGainRuntime.after);
    expect(() => runtime.conserve('musicalNotes', minGainPreview.classPayment.before, minGainPreview.classPayment.after, { costs: [], gains: ['III'] }))
      .not.toThrow();

    // 3. Martyr Devotion Gauge
    const marBefore = { type: 'devotionGauge', current: 2, max: 6, damage: 20, earnedLevels: 2, spentLevels: 0, bonusLevels: 0 };
    const marPreview = planClassPayment(
      { resourceCost: { actionPoints: 0, mana: 0 }, devotionCost: 2, devotionGain: 1, devotionRequired: 2 },
      marBefore,
      'martyr'
    );
    const marRuntime = evaluateClassCast('devotionGauge', { before: marBefore, price: { cost: 2, gain: 1, required: 2 } });
    expect(marPreview.affordable).toBe(true);
    expect(marPreview.classPayment.after).toEqual(marRuntime.after);
    expect(() => runtime.conserve('devotionGauge', marPreview.classPayment.before, marPreview.classPayment.after, { cost: 2, gain: 1, required: 2 }))
      .not.toThrow();

    // Insufficient affordability matches
    const badPreview = planClassPayment(
      { resourceCost: { actionPoints: 0, mana: 0 }, devotionCost: 5, devotionGain: 0, devotionRequired: 5 },
      marBefore,
      'martyr'
    );
    const badRuntime = evaluateClassCast('devotionGauge', { before: marBefore, price: { cost: 5, gain: 0, required: 5 } });
    expect(badPreview.affordable).toBe(false);
    expect(badRuntime.affordable).toBe(false);
  });

  test('supports earning events, caps/floors, recovery boundaries, and Hunter Flow 2d6 cast effects', () => {
    // Martyr earning damage_taken (cap 150) & long_rest recovery
    const d1 = runtime.evaluateEarningEvent('devotionGauge', {
      before: { type: 'devotionGauge', current: 1, max: 6, damage: 10, earnedLevels: 1, spentLevels: 0, bonusLevels: 0 },
      event: { kind: 'damage_taken', amount: 35 }
    });
    expect(d1.after).toEqual({ type: 'devotionGauge', current: 3, max: 6, damage: 45, earnedLevels: 3, spentLevels: 0, bonusLevels: 0 });
    const dCap = runtime.evaluateEarningEvent('devotionGauge', {
      before: d1.after,
      event: { kind: 'damage_taken', amount: 140 }
    });
    expect(dCap.capped).toBe(true);
    expect(dCap.after.damage).toBe(150);
    expect(dCap.after.current).toBe(6);
    const dReset = runtime.evaluateRecoveryEvent('devotionGauge', {
      before: dCap.after,
      recovery: { boundary: 'long_rest' }
    });
    expect(dReset.after.current).toBe(0);
    expect(dReset.after.damage).toBe(0);

    // Minstrel per-pitch cap 5 & out_of_combat_decay
    const mEarn = runtime.evaluateEarningEvent('musicalNotes', {
      before: { type: 'musicalNotes', notes: [5, 0, 0, 0, 0, 0, 0] },
      event: { kind: 'note_earned', notes: ['I', 'II'] }
    });
    expect(mEarn.capped).toBe(true);
    expect(mEarn.after.notes).toEqual([5, 1, 0, 0, 0, 0, 0]);
    const mDecay = runtime.evaluateRecoveryEvent('musicalNotes', {
      before: mEarn.after,
      recovery: { boundary: 'out_of_combat_decay', pitch: 'II' }
    });
    expect(mDecay.after.notes).toEqual([5, 0, 0, 0, 0, 0, 0]);

    // Hunter Flow 2d6 check: doubles +2 & Flow +1 (cap 4); miss keeps Flow updates with +0 dmg
    const flowHit = evaluateClassCast('hunterFlow', {
      before: { type: 'hunterFlow', flow: 3 },
      price: { kind: 'flow-check' },
      castInput: { mode: 'digital', dice: [{ sides: 6, faces: [4, 4] }] },
      roll: { total: 5 },
      hit: true
    });
    expect(flowHit.after.flow).toBe(4);
    expect(flowHit.castEffect.bonusDamage).toBe(2);
    expect(flowHit.castEffect.expectedAmount).toBe(7);

    const flowMiss = evaluateClassCast('hunterFlow', {
      before: { type: 'hunterFlow', flow: 1 },
      price: { kind: 'flow-check' },
      castInput: { mode: 'digital', dice: [{ sides: 6, faces: [1, 6] }] },
      roll: { total: 5 },
      hit: false
    });
    expect(flowMiss.after.flow).toBe(1); // floor 1
    expect(flowMiss.castEffect.expectedAmount).toBe(0);
  });

  test('enforces individual ledger privacy in public projections and cost disclosures', () => {
    const martyrPayment = {
      mode: 'spell',
      domain: 'devotionGauge',
      public: { type: 'devotionGauge', current: 1, max: 6, damage: 45, spentLevels: 2 }
    };
    const projectedMartyr = runtime.projectPublicPayment(martyrPayment);
    expect(projectedMartyr.public).toEqual({ type: 'devotionGauge', current: 1, max: 6 });

    const minstrelPayment = {
      mode: 'event',
      domain: 'musicalNotes',
      public: { type: 'musicalNotes', current: 3, max: 35, notes: [1, 2, 0, 0, 0, 0, 0] }
    };
    const projectedMinstrel = runtime.projectPublicPayment(minstrelPayment);
    expect(projectedMinstrel.public).toEqual({ type: 'musicalNotes', current: 3, max: 35 });

    const martyrCharOut = {};
    runtime.projectCharacterClassResource({
      type: 'devotionGauge',
      current: 99,
      max: 6,
      damage: 20,
      earnedLevels: 2,
      spentLevels: 0,
      bonusLevels: 0
    }, martyrCharOut);
    expect(martyrCharOut).toEqual({ current: 2, max: 6 });

    const hunterCharOut = {};
    runtime.projectCharacterClassResource({
      type: 'hunterFlow',
      current: 2,
      min: 1,
      max: 4,
      legacyHunterEvidence: { secret: 'hide-me' }
    }, hunterCharOut);
    expect(hunterCharOut.legacyHunterEvidence).toBeUndefined();

    const ownerDisclosure = buildCostDisclosure({
      price: { ap: 1, mana: 0 },
      classPayment: {
        domain: 'devotionGauge',
        price: { cost: 2, gain: 1, required: 2 },
        before: { type: 'devotionGauge', current: 2, max: 6, damage: 20, earnedLevels: 2, spentLevels: 0, bonusLevels: 0 },
        after: { type: 'devotionGauge', current: 1, max: 6, damage: 20, earnedLevels: 2, spentLevels: 2, bonusLevels: 1 },
        beforePublic: { type: 'devotionGauge', current: 2, max: 6 },
        afterPublic: { type: 'devotionGauge', current: 1, max: 6 }
      },
      viewer: 'owner'
    });
    expect(ownerDisclosure.stateTransition).toContain('spent 2, damage bank 20');
    expect(ownerDisclosure.privacyNote).toMatch(/owner-only/i);

    const gmDisclosure = buildCostDisclosure({
      price: { ap: 1, mana: 0 },
      classPayment: {
        domain: 'devotionGauge',
        price: { cost: 2, gain: 1, required: 2 },
        beforePublic: { type: 'devotionGauge', current: 2, max: 6 },
        afterPublic: { type: 'devotionGauge', current: 1, max: 6 }
      },
      viewer: 'public'
    });
    expect(gmDisclosure.stateTransition).toBe('Devotion 2/6 → Devotion 1/6');
    expect(gmDisclosure.privacyNote).toMatch(/owner-private/i);
    expect(describeClassPublic({ type: 'hunterFlow', flow: 3 })).toBe('Flow 3/4');
    expect(hasValidClassPayment({ domain: 'devotionGauge', price: { cost: 1, gain: 0, required: 1 } })).toBe(true);
    expect(formatClassPriceNote({ domain: 'devotionGauge', price: { cost: 2, gain: 1, required: 2 } })).toBe(' · Devotion cost 2 (requires 2), gain 1');
  });

  test('allows A35-A37 dynamic signed adapter registration and exposes 30-class Wizard interface', () => {
    const step5 = wizardInterface.getStep5Descriptors({ activeClassId: 'berserker' });
    expect(step5).toHaveLength(30);
    expect(step5.find((d) => d.classId === 'berserker')?.active).toBe(true);
    expect(wizardInterface.buildWizardClassResourceDisclosure(
      { resourceCost: { classResource: { classId: 'berserker', cost: 10 } } }
    ).signed).toBe(false);

    const reg = runtime.registerClassResourceAdapter({
      domain: 'solarMomentum',
      classId: 'lunarch',
      className: 'Lunarch',
      label: 'Solar Momentum',
      shortLabel: 'Momentum',
      signed: true,
      approvalRef: 'a35-lunarch-mock',
      allowClientSync: true,
      autoResetOnEncounterEnd: true,
      caps: { max: 5 },
      floors: { min: 0 },
      privacy: { ledgerVisibility: 'owner-private', privateKeys: ['secretPhase'], publicKeys: ['type', 'current', 'max'] },
      validateState(val) {
        if (!val || val.type !== 'solarMomentum' || !Number.isSafeInteger(val.current) || val.current < 0 || val.current > 5) {
          const e = new Error('bad solarMomentum'); e.code = 'invalid_class_payment'; throw e;
        }
        return val;
      },
      validatePrice(price) {
        if (!price || !Number.isSafeInteger(price.cost) || price.cost < 0 || price.cost > 5) {
          const e = new Error('bad solarMomentum price'); e.code = 'invalid_class_payment'; throw e;
        }
        return price;
      },
      evaluateCast({ before, price }) {
        this.validateState(before);
        this.validatePrice(price);
        if (before.current < price.cost) {
          return { ok: false, affordable: false, code: 'insufficient_class_resource', reason: 'Need more Solar Momentum.', before, after: before, price };
        }
        const after = { ...before, current: before.current - price.cost };
        return { ok: true, affordable: true, before, after, price };
      },
      evaluateEarningEvent({ before, event }) {
        const next = Math.min(5, before.current + (event.amount || 0));
        const after = { ...before, current: next };
        return { ok: true, changed: next !== before.current, before, after, capped: before.current + (event.amount || 0) > 5 };
      },
      evaluateRecoveryEvent({ before, recovery }) {
        const after = recovery.boundary === 'encounter_end' ? { type: 'solarMomentum', current: 0, secretPhase: 'dawn' } : before;
        return { ok: true, changed: after.current !== before.current, before, after };
      },
      publicValue(val) {
        return { type: 'solarMomentum', current: val.current, max: 5 };
      },
      mirrorToCharacterResource(token, val) {
        return { ...(token?.character?.classResource || {}), ...val, max: 5 };
      },
      formatPriceNote(payment) {
        return payment?.price ? ` · Momentum cost ${payment.price.cost}` : '';
      },
      describeState(val) {
        return val ? `Momentum ${val.current ?? '?'}/5` : '';
      }
    });

    try {
      expect(runtime.getSignedDomains()).toContain('solarMomentum');
      expect(evaluateClassCast('solarMomentum', { before: { type: 'solarMomentum', current: 3, secretPhase: 'noon' }, price: { cost: 2 } }).after.current).toBe(1);
      const pub = runtime.projectPublicPayment({ mode: 'event', domain: 'solarMomentum', public: { type: 'solarMomentum', current: 3, max: 5, secretPhase: 'noon' } });
      expect(pub.public).toEqual({ type: 'solarMomentum', current: 3, max: 5 });

      const fakeState = {
        maps: {
          m1: {
            characterTokens: {
              t1: {
                state: { classPayment: { version: 1, domain: 'solarMomentum', value: { type: 'solarMomentum', current: 4, secretPhase: 'noon' } } },
                character: { classResource: { current: 4, max: 5 } }
              }
            }
          }
        }
      };
      expect(runtime.resetRoomResourcesForBoundary(fakeState, 'encounter_end')).toBe(1);
      expect(fakeState.maps.m1.characterTokens.t1.state.classPayment.value.current).toBe(0);
    } finally {
      reg.unregister();
    }
    expect(runtime.getSignedDomains()).not.toContain('solarMomentum');
  });
});
