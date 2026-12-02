const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { randomUUID: uuid } = require('crypto');

const pure = require('../shared/services/authoredAbility');
const registry = require('../services/installedDefinitionRegistry');
const payments = require('../services/spellPayments');

function loadShippedChainPolicyFromDisk() {
  const shippedPath = path.resolve(__dirname, '../shared/services/chainPropagationPolicy.js');
  const source = fs.readFileSync(shippedPath, 'utf8');
  const sandbox = { module: { exports: {} }, exports: {}, Object, Number };
  vm.runInNewContext(source, sandbox, { filename: shippedPath });
  return sandbox.module.exports;
}

/** The signed PROP-CHAIN-1 profile, typed here independently of the module so a drifting scope cannot pass silently. */
const SIGNED = {
  effect: 'immediate-damage',
  primaryTarget: 'one-visible-enemy-in-range',
  nextTarget: 'nearest-eligible-visible-enemy',
  additionalTargets: 'up-to-2',
  hopRangeAnchor: 'previous-target',
  distinctTargetsOnly: true,
  exactTies: 'gm-decides',
  roll: 'one-roll',
  payment: 'one-payment',
  falloff: 'floor-of-original-roll-per-hop',
  defenses: 'resolved-per-target-after-falloff',
  primaryMiss: 'stops-chain',
  hitAbsorbedByTemporaryHp: 'chain-continues',
  changedTargetOrder: 'fresh-owner-approval-roll-retained-zero-spend-on-refusal'
};

function wizardDraft(propagation, restriction = 'enemy') {
  return {
    name: 'Arcane Chain',
    description: 'Chain test',
    spellType: 'ACTION',
    typeConfig: { castTimeType: 'IMMEDIATE', school: 'storm' },
    effectTypes: ['damage'],
    damageConfig: { damageType: 'direct', elementType: 'storm', damageTypes: ['storm'], formula: '2d6', resolution: 'DICE' },
    targetingConfig: { targetingType: 'single', rangeType: 'ranged', rangeDistance: 30, targetRestrictions: [restriction], maxTargets: 1, selectionMethod: 'manual' },
    propagation,
    resourceCost: { actionPoints: 1, mana: 4 }
  };
}
const asRecord = draft => ({ ...JSON.parse(JSON.stringify(draft)), authoredDefinitionId: uuid(), authoredDraft: JSON.parse(JSON.stringify(draft)) });
const chainOf = (behavior, count) => ({ method: 'chain', behavior, parameters: { count, range: 20, decay: 0 } });
const wizard = (record) => pure.definitionFromWizard(record, { roomId: 'room-signed', definitionVersion: 1, classId: 'arcanoneer' });

function approvalFor({ kind = 'damage', chainTerms = {} } = {}) {
  return {
    version: 1,
    roomId: 'room-signed',
    approvalId: uuid(),
    actionEpoch: 'epoch-1',
    baseCommitSequence: 0,
    source: { kind: 'character', roomId: 'room-signed', mapId: 'default', tokenId: 'pc', instanceId: 'i0', ownerUid: 'u1', characterId: 'c1' },
    targets: [{ kind: 'creature', roomId: 'room-signed', mapId: 'default', tokenId: 'f1', instanceId: 'i1' }],
    chainTerms: { primaryRangeFeet: 30, restriction: 'enemy', method: 'chain', behavior: 'nearest', maxJumps: 2, hopRangeFeet: 20, decayPercent: 0, ...chainTerms },
    spell: { definitionId: 'authored:x:1:y', definitionHash: `authored-chain:v1/${'a'.repeat(64)}`, name: 'Arcane Chain', kind, damageTypes: ['storm'] },
    roll: { mode: 'digital', dice: [{ sides: 6, faces: [4, 5] }], constant: 0, reading: '2d6', total: 9 },
    price: { ap: 1, mana: 4 },
    classPayment: null
  };
}

describe('MYTHRILL B41 — Signed PROP-CHAIN-1 Scope Boundary (shipped policy)', function () {
  this.timeout(10000);

  it('the shipped policy records PROP-CHAIN-1 as signed with exactly the signed scope', () => {
    const shipped = loadShippedChainPolicyFromDisk();
    assert.equal(shipped.POLICY.creatorApproval.reference, 'PROP-CHAIN-1');
    assert.equal(shipped.POLICY.creatorApproval.date, '2026-11-29');
    assert.equal(shipped.POLICY.creatorApproval.testOnly, undefined);
    assert.equal(JSON.stringify(shipped.POLICY.creatorApproval.scope), JSON.stringify(SIGNED));
    assert.equal(shipped.approved(), true);
    assert.equal(shipped.CONTRACT, 'authored-chain:v1');
    assert.equal(shipped.DECISION, 'PROP-CHAIN-1');
    assert.equal(shipped.MAX_CHAIN_JUMPS, 2);
    assert.equal(shipped.MAX_CHAIN_TARGETS, 3);
    assert.deepEqual(Array.from(shipped.APPROVED_BEHAVIORS), ['nearest']);
    assert.deepEqual(Array.from(shipped.APPROVED_RESTRICTIONS), ['enemy']);
    assert.deepEqual(Array.from(shipped.APPROVED_EFFECT_KINDS), ['damage']);
    assert.equal(Object.isFrozen(shipped.POLICY.creatorApproval), true);
    assert.equal(Object.isFrozen(shipped.POLICY.creatorApproval.scope), true);
  });

  it('a three-target Chain inside the signed scope compiles, admits and validates', () => {
    for (const count of [1, 2]) {
      const compiled = wizard(asRecord(wizardDraft(chainOf('nearest', count))));
      assert.equal(compiled.ok, true, `count ${count}: ${compiled.reason}`);
      assert.deepEqual(compiled.definition.propagation, { method: 'chain', behavior: 'nearest', maxJumps: count, hopRangeFeet: 20, decayPercent: 0 });
      const admitted = registry.compileDefinition(compiled.definition);
      assert.equal(admitted.ok, true, `count ${count}: ${admitted.code}`);
    }
    assert.doesNotThrow(() => payments.validateApproval(approvalFor()));
  });

  it('everything outside the signed scope is refused as GM-managed before admission or payment', () => {
    const outside = [
      ['four additional targets', wizardDraft(chainOf('nearest', 4)), /this spell asks for 4/],
      ['three additional targets', wizardDraft(chainOf('nearest', 3)), /this spell asks for 3/],
      ['farthest', wizardDraft(chainOf('farthest', 2)), /nearest visible enemy only/],
      ['lowest_health', wizardDraft(chainOf('lowest_health', 2)), /nearest visible enemy only/],
      ['highest_health', wizardDraft(chainOf('highest_health', 2)), /nearest visible enemy only/],
      ['ally', wizardDraft(chainOf('nearest', 2), 'ally'), /enemies only/],
      ['any', wizardDraft(chainOf('nearest', 2), 'any'), /enemies only/]
    ];
    for (const [label, draft, why] of outside) {
      const compiled = wizard(asRecord(draft));
      assert.equal(compiled.ok, false, label);
      assert.match(compiled.reason, /^propagation/, label);
      assert.match(compiled.reason, why, label);
    }

    const defn = (over, effect) => ({
      schemaVersion: 12, capability: 'authored-chain:v1', scope: { roomId: 'room-signed' }, definitionId: uuid(), definitionVersion: 1,
      name: 'Arcane Chain', description: '', binding: { rulesetId: 'prism', rulesetVersion: 'cr-a1a-pilot-1', classId: 'arcanoneer' },
      spellType: 'ACTION', castTimeType: 'IMMEDIATE',
      targeting: { kind: 'single', maxTargets: 1, rangeFeet: 30, restriction: 'enemy' },
      propagation: { method: 'chain', behavior: 'nearest', maxJumps: 2, hopRangeFeet: 20, decayPercent: 0 },
      resourceCost: { actionPoints: 1, mana: 4 },
      effect: effect || { kind: 'damage', formula: '2d6', damageTypes: ['storm'] },
      ...over
    });
    assert.equal(registry.compileDefinition(defn({})).ok, true);
    assert.equal(registry.compileDefinition(defn({ propagation: { method: 'chain', behavior: 'nearest', maxJumps: 4, hopRangeFeet: 20, decayPercent: 0 } })).code, 'CHAIN_TARGET_CAPACITY_EXCEEDED');
    assert.equal(registry.compileDefinition(defn({ propagation: { method: 'chain', behavior: 'lowest_health', maxJumps: 2, hopRangeFeet: 20, decayPercent: 0 } })).code, 'CHAIN_OUTSIDE_SIGNED_SCOPE');
    assert.equal(registry.compileDefinition(defn({ targeting: { kind: 'single', maxTargets: 1, rangeFeet: 30, restriction: 'ally' } })).code, 'CHAIN_OUTSIDE_SIGNED_SCOPE');
    assert.equal(registry.compileDefinition(defn({}, { kind: 'healing', formula: '2d6' })).code, 'CHAIN_OUTSIDE_SIGNED_SCOPE');

    assert.throws(() => payments.validateApproval(approvalFor({ kind: 'healing' })), /GM-managed/);
    assert.throws(() => payments.validateApproval(approvalFor({ chainTerms: { maxJumps: 4 } })));
    assert.throws(() => payments.validateApproval(approvalFor({ chainTerms: { behavior: 'farthest' } })));
    assert.throws(() => payments.validateApproval(approvalFor({ chainTerms: { restriction: 'ally' } })));
  });
});
