/**
 * Rollback boundary for PROP-CHAIN-1: if the signed approval were ever removed, Chain must fail closed again.
 *
 * The shipped policy now carries the signature, so this file needs the test-only policy-swap loader
 * (`--require tests/helpers/chainPropagationTestLoader.cjs`) to represent "not signed". It never runs against production policy.
 */
const assert = require('assert/strict');
const { randomUUID: uuid } = require('crypto');

const pure = require('../shared/services/authoredAbility');
const registry = require('../services/installedDefinitionRegistry');
const payments = require('../services/spellPayments');
const chainTestPolicy = require('./helpers/chainPropagationTestPolicy');

describe('MYTHRILL B41 — Unsigned PROP-CHAIN-1 Fails Closed (loader only)', function () {
  this.timeout(10000);

  before(function () {
    chainTestPolicy.requirePolicySwapLoader(this, 'Requires --require tests/helpers/chainPropagationTestLoader.cjs');
  });
  afterEach(() => chainTestPolicy.resetChainPolicyForTest());

  it('with the approval removed, the Wizard, registry and approval path all refuse a Chain before admission or payment', () => {
    chainTestPolicy.setChainApprovedForTest(false);
    const draft = {
      name: 'Arcane Chain', description: 'Chain test', spellType: 'ACTION',
      typeConfig: { castTimeType: 'IMMEDIATE', school: 'storm' }, effectTypes: ['damage'],
      damageConfig: { damageType: 'direct', elementType: 'storm', damageTypes: ['storm'], formula: '2d6', resolution: 'DICE' },
      targetingConfig: { targetingType: 'single', rangeType: 'ranged', rangeDistance: 30, targetRestrictions: ['enemy'], maxTargets: 1, selectionMethod: 'manual' },
      propagation: { method: 'chain', behavior: 'nearest', parameters: { count: 2, range: 20, decay: 0 } },
      resourceCost: { actionPoints: 1, mana: 4 }
    };
    const record = { ...JSON.parse(JSON.stringify(draft)), authoredDefinitionId: uuid(), authoredDraft: JSON.parse(JSON.stringify(draft)) };
    const compiled = pure.definitionFromWizard(record, { roomId: 'room-unsigned', definitionVersion: 1, classId: 'arcanoneer' });
    assert.equal(compiled.ok, false);
    assert.match(compiled.reason, /propagation/i);

    const regCompiled = registry.compileDefinition({
      schemaVersion: 12, capability: 'authored-chain:v1', scope: { roomId: 'room-unsigned' }, definitionId: uuid(), definitionVersion: 1,
      name: 'Arcane Chain', description: '', binding: { rulesetId: 'prism', rulesetVersion: 'cr-a1a-pilot-1', classId: 'arcanoneer' },
      spellType: 'ACTION', castTimeType: 'IMMEDIATE',
      targeting: { kind: 'single', maxTargets: 1, rangeFeet: 30, restriction: 'enemy' },
      propagation: { method: 'chain', behavior: 'nearest', maxJumps: 2, hopRangeFeet: 20, decayPercent: 0 },
      resourceCost: { actionPoints: 1, mana: 4 },
      effect: { kind: 'damage', formula: '2d6', damageTypes: ['storm'] }
    });
    assert.equal(regCompiled.ok, false);
    assert.equal(regCompiled.code, 'CHAIN_PROPAGATION_UNAPPROVED');

    assert.throws(() => payments.validateApproval({
      version: 1, roomId: 'room-unsigned', approvalId: uuid(), actionEpoch: 'epoch-1', baseCommitSequence: 0,
      source: { kind: 'character', roomId: 'room-unsigned', mapId: 'default', tokenId: 'pc', instanceId: 'i0', ownerUid: 'u1', characterId: 'c1' },
      targets: [{ kind: 'creature', roomId: 'room-unsigned', mapId: 'default', tokenId: 'f1', instanceId: 'i1' }],
      chainTerms: { primaryRangeFeet: 30, restriction: 'enemy', method: 'chain', behavior: 'nearest', maxJumps: 2, hopRangeFeet: 20, decayPercent: 0 },
      spell: { definitionId: 'authored:x:1:y', definitionHash: `authored-chain:v1/${'a'.repeat(64)}`, name: 'Arcane Chain', kind: 'damage', damageTypes: ['storm'] },
      roll: { mode: 'digital', dice: [{ sides: 6, faces: [4, 5] }], constant: 0, reading: '2d6', total: 9 },
      price: { ap: 1, mana: 4 }, classPayment: null
    }), /PROP-CHAIN-1/i);
  });
});
