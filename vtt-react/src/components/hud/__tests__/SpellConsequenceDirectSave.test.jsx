/** Direct-damage save (handoff/direct-damage-save/CONTRACT.md) on the merged HUD panel: the GM records the table's save outcome on the
 * Direct Damage part; the panel shows the exact amount the shared rule will apply and sends only the pre-save final and the branch.
 * Scaffolding copied from SpellConsequenceHierarchy.test.jsx (same mocks). */
import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import SpellConsequenceHost from '../SpellConsequencePanel';
import useGameStore from '../../../store/gameStore';
import useCharacterStore from '../../../store/characterStore';
import useCharacterTokenStore from '../../../store/characterTokenStore';
import useCreatureStore from '../../../store/creatureStore';
import { useSpellConsequenceStore } from '../../../services/spellConsequenceService';
import { useWeaponStrikeStore } from '../../../services/weaponStrikeService';
import { useTriggerOfferStore } from '../../../services/triggerOfferService';
import { usePassiveActivationStore } from '../../../services/passiveActivationService';
import { definitionFromWizard, actionId, CAPABILITY } from '../../../services/authoredAbility';
import { classifySpellDefenses, planSpellCommand } from '../../../services/spellConsequence';
import { breakdownFromReceipt } from '../../../services/damageSettlement';

jest.mock('../../../services/spellConsequence', () => ({
  ...jest.requireActual('../../../services/spellConsequence'),
  supportSpell: jest.fn(() => ({
    supported: true,
    kind: 'damage',
    name: 'Arcane Bolt',
    definitionId: 'spell-1',
    definitionHash: 'h1',
    damageTypes: ['arcane'],
    reading: { reading: '1d8 + 4', dice: [{ count: 1, sides: 8 }], constant: 4 },
    price: { ap: 1, mana: 4 },
    cooldown: { value: 0, type: 'none' },
    payment: { affordable: true, domain: 'none', classPayment: null },
    raw: { targetingConfig: { rangeDistance: 30, rangeType: 'ranged' } }
  }))
}));

jest.mock('../../../services/spellConsequenceService', () => {
  const { create } = require('zustand');
  const store = create(() => ({
    owner: null,
    ownerStatus: null,
    gmPending: {},
    gmStatus: {},
    targetProposals: [],
    authoredEntries: [],
    authoredRoomId: 'room-1',
    draftVersion: 0,
    registryRevision: 0,
    relationshipRevision: 0,
    relationshipRevisions: {}
  }));
  return {
    useSpellConsequenceStore: store,
    ownerSource: jest.fn(() => ({ ref: null, token: null, error: 'none' })),
    restoreOwnerStatus: jest.fn(),
    refreshAuthoredAbilities: jest.fn().mockResolvedValue({ success: true }),
    refreshSpellApprovals: jest.fn().mockResolvedValue({ success: true }),
    retainedTargetResponses: jest.fn(() => []),
    loadSpellDraft: jest.fn(() => null),
    loadDiscardedSpellDrafts: jest.fn(() => []),
    spellDraftContext: jest.fn(() => ({ characterId: 'pc-1', spellId: 'spell-1' })),
    saveSpellDraft: jest.fn(),
    discardSpellDraft: jest.fn(),
    closeOwnerPanel: jest.fn(),
    sendSpellApproval: jest.fn(),
    checkSpellApproval: jest.fn(),
    withdrawSpellApproval: jest.fn(),
    reapproveSpell: jest.fn(),
    gmAcceptSpell: jest.fn(),
    gmDeclineSpell: jest.fn(),
    gmCheckSpellCommand: jest.fn(),
    markSpellReconciled: jest.fn(),
    gmConditionResolution: jest.fn(() => null),
    saveGmConditionResolution: jest.fn(),
    changeAuthoredAdmission: jest.fn(),
    routeSpellCast: jest.fn(() => true),
    creatureAttempt: jest.fn(() => null),
    saveCreatureRoll: jest.fn(),
    prepareCreatureAbility: jest.fn(),
    cancelCreatureAbility: jest.fn(),
    revalidateCreatureContext: jest.fn(),
    saveCreatureResolution: jest.fn(),
    designateVoluntaryCondition: jest.fn(),
    respondToVoluntaryCondition: jest.fn(),
    readTargetRelationship: jest.fn()
  };
});

jest.mock('../../../services/weaponStrikeService', () => {
  const { create } = require('zustand');
  return {
    useWeaponStrikeStore: create(() => ({
      owner: null,
      ownerStatus: null,
      gmPending: {},
      gmStatus: {},
      data: null,
      dataError: null
    })),
    loadStrikeData: jest.fn(() => Promise.resolve())
  };
});

jest.mock('../../../services/triggerOfferService', () => {
  const { create } = require('zustand');
  return {
    useTriggerOfferStore: create(() => ({
      projection: { roomId: 'room-1', viewerRole: 'gm', revision: 1, obligations: [], listeners: [] },
      loading: false,
      error: null,
      message: '',
      declined: [],
      setupRequest: null
    })),
    refreshTriggerLedger: jest.fn(),
    registerTriggerOfferHandlers: jest.fn(() => () => {}),
    registerFollowUp: jest.fn(),
    registerComponentWatch: jest.fn(),
    revokeTriggerListener: jest.fn(),
    dismissTriggerOffer: jest.fn(),
    declineTriggerOffer: jest.fn(),
    clearTriggerRegistrationSetup: jest.fn(),
    primaryPcSources: jest.fn(() => [
      { ref: { kind: 'character', roomId: 'room-1', mapId: 'm', tokenId: 'pc-1', instanceId: 'i-1' }, label: 'Ilse' }
    ]),
    FOLLOWUP_PREDICATE: { occurrence: 'immediate-damage', role: 'source', evidence: 'baseHpLost' },
    HEALING_FOLLOWUP_PREDICATE: { occurrence: 'immediate-healing', role: 'source', evidence: 'hpRestored' }
  };
});

jest.mock('../../../services/passiveActivationService', () => {
  const { create } = require('zustand');
  return {
    usePassiveActivationStore: create(() => ({
      projection: { success: true, roomId: 'room-1', viewerRole: 'gm', revision: 1, activations: [] },
      loading: false,
      error: null,
      message: ''
    })),
    refreshPassiveLedger: jest.fn(),
    registerPassiveHandlers: jest.fn(() => () => {}),
    activatePassive: jest.fn(),
    revokePassive: jest.fn(),
    primaryPcTargets: jest.fn(() => [
      {
        ref: { kind: 'character', roomId: 'room-1', mapId: 'm', tokenId: 'pc-1', instanceId: 'i-1' },
        label: 'Ilse',
        eligibility: { ok: true, rank: 'NOVICE', skillId: 'perception', minRank: 'NOVICE' }
      }
    ])
  };
});

const pcRef = { kind: 'character', roomId: 'room-1', mapId: 'm', tokenId: 'pc-1', instanceId: 'i-1' };
const foeRef = { kind: 'creature', roomId: 'room-1', mapId: 'm', tokenId: 'foe-1', instanceId: 'i-2' };

beforeEach(() => {
  jest.clearAllMocks();
  const scs = jest.requireMock('../../../services/spellConsequenceService');
  scs.ownerSource.mockReturnValue({ ref: null, token: null, error: 'none' });
  scs.retainedTargetResponses.mockReturnValue([]);
  scs.refreshAuthoredAbilities.mockResolvedValue({ success: true });
  scs.refreshSpellApprovals.mockResolvedValue({ success: true });
  scs.loadSpellDraft.mockReturnValue(null);
  scs.loadDiscardedSpellDrafts.mockReturnValue([]);
  scs.spellDraftContext.mockReturnValue({ characterId: 'pc-1', spellId: 'spell-1' });
  scs.routeSpellCast.mockReturnValue(true);
  scs.creatureAttempt.mockReturnValue(null);
  scs.gmConditionResolution.mockReturnValue(null);
  const tos = jest.requireMock('../../../services/triggerOfferService');
  tos.registerTriggerOfferHandlers.mockReturnValue(() => {});
  tos.primaryPcSources.mockReturnValue([
    { ref: { kind: 'character', roomId: 'room-1', mapId: 'm', tokenId: 'pc-1', instanceId: 'i-1' }, label: 'Ilse' }
  ]);
  const pas = jest.requireMock('../../../services/passiveActivationService');
  pas.registerPassiveHandlers.mockReturnValue(() => {});
  pas.primaryPcTargets.mockReturnValue([
    {
      ref: { kind: 'character', roomId: 'room-1', mapId: 'm', tokenId: 'pc-1', instanceId: 'i-1' },
      label: 'Ilse',
      eligibility: { ok: true, rank: 'NOVICE', skillId: 'perception', minRank: 'NOVICE' }
    }
  ]);
  jest.requireMock('../../../services/spellConsequence').supportSpell.mockReturnValue({
    supported: true,
    kind: 'damage',
    name: 'Arcane Bolt',
    definitionId: 'spell-1',
    definitionHash: 'h1',
    damageTypes: ['arcane'],
    reading: { reading: '1d8 + 4', dice: [{ count: 1, sides: 8 }], constant: 4 },
    price: { ap: 1, mana: 4 },
    cooldown: { value: 0, type: 'none' },
    payment: { affordable: true, domain: 'none', classPayment: null },
    raw: { targetingConfig: { rangeDistance: 30, rangeType: 'ranged' } }
  });
  useGameStore.setState({
    isInMultiplayer: true,
    isGMMode: true,
    multiplayerRoom: { id: 'room-1' },
    multiplayerSocket: { on: jest.fn(), off: jest.fn() },
    gridSize: 50,
    feetPerTile: 5
  });
  useCharacterStore.setState({ currentCharacterId: 'pc-1' });
  useCharacterTokenStore.setState({
    characterTokens: [{ id: 'pc-1', mapId: 'm', name: 'Ilse', character: { id: 'pc-1', name: 'Ilse', health: { current: 30, max: 30 } }, state: { conditions: [], actorContract: pcRef } }]
  });
  useCreatureStore.setState({
    creatures: [],
    creatureTokens: [{ id: 'foe-1', mapId: 'm', name: 'Alpha', state: { currentHp: 20, maxHp: 20, conditions: [], actorContract: foeRef } }]
  });
  const wss = jest.requireMock('../../../services/weaponStrikeService');
  wss.loadStrikeData.mockResolvedValue();
  useWeaponStrikeStore.setState({ data: null, dataError: null });
  useSpellConsequenceStore.setState({
    owner: null,
    ownerStatus: null,
    gmPending: {},
    gmStatus: {},
    targetProposals: [],
    authoredEntries: [],
    authoredRoomId: 'room-1'
  });
  useTriggerOfferStore.setState({
    projection: { roomId: 'room-1', viewerRole: 'gm', revision: 1, obligations: [], listeners: [] },
    declined: [],
    setupRequest: null
  });
  usePassiveActivationStore.setState({
    projection: { success: true, roomId: 'room-1', viewerRole: 'gm', revision: 1, activations: [] },
    error: null,
    message: ''
  });
});

const saveTerms = { scope: 'direct', ability: 'agility', dc: 15, outcome: 'halves' };
const pending = () => ({ 'app-ds': { approval: { approvalId: 'app-ds', roomId: 'room-1', source: pcRef, target: foeRef,
  spell: { name: 'Ember Half Lance', kind: 'damage', damageTypes: ['ember'], definitionId: 'spell-1', definitionHash: 'authored-immediate:v1/' + 'b'.repeat(64) },
  roll: { mode: 'physical', dice: [{ sides: 6, faces: [4, 2] }], constant: 3, total: 9, reading: '2d6+3' }, price: { ap: 1, mana: 3 }, classPayment: null, saveTerms }, targetProposal: null } });

test('GM direct-damage save: names the Direct Damage part, requires a recorded outcome, previews floor(9/2) = 4 and sends the pre-save final with the branch', () => {
  useSpellConsequenceStore.setState({ gmPending: pending() });
  const { container } = render(<SpellConsequenceHost />);
  const card = container.querySelector('.p9-gm-card');
  expect(card).toBeTruthy();
  expect(card.textContent).toMatch(/changes only this Direct Damage part/);
  expect(card.textContent).toMatch(/half the GM's final amount, rounded down/);
  expect(screen.getByText('Needs GM action')).toBeInTheDocument();
  const confirm = screen.getByRole('button', { name: 'Confirm recorded outcome' });
  fireEvent.click(screen.getByRole('checkbox', { name: /I adjudicated legality/ }));
  fireEvent.change(screen.getByLabelText(/^Final damage before the save/), { target: { value: '9' } });
  expect(confirm).toBeDisabled(); // no outcome recorded yet
  const radios = screen.getAllByRole('radio');
  expect(radios.map(r => r.parentElement.textContent)).toEqual([expect.stringMatching(/^ ?Target saves \(Agility DC 15/), expect.stringMatching(/^ ?Target fails \(Agility DC 15/)]);
  fireEvent.click(radios[0]);
  expect(screen.getByText(/Direct Damage applied:/).textContent).toMatch(/Direct Damage applied: 4 \(temporary HP first\), from your final amount 9/);
  expect(confirm).not.toBeDisabled();
  fireEvent.click(confirm);
  const { gmAcceptSpell } = jest.requireMock('../../../services/spellConsequenceService');
  expect(gmAcceptSpell).toHaveBeenCalledWith('app-ds', expect.objectContaining({ finalAmount: 9, branch: 'saved', adjudicated: true }));
  fireEvent.click(radios[1]);
  expect(screen.getByText(/Direct Damage applied:/).textContent).toMatch(/Direct Damage applied: 9 \(temporary HP first\)\./);
});

const aegisPending = () => ({ 'app-b18': { approval: { approvalId: 'app-b18', roomId: 'room-1', source: pcRef, target: foeRef,
  spell: { name: 'Ember Half Lance', kind: 'damage', damageTypes: ['ember'], definitionId: 'spell-1', definitionHash: 'authored-immediate:v1/' + 'c'.repeat(64) },
  roll: { mode: 'physical', dice: [{ sides: 6, faces: [6, 6] }], constant: 3, total: 15, reading: '2d6+3' }, price: { ap: 1, mana: 3 }, classPayment: null, saveTerms }, targetProposal: null } });

test('A13 / B18: DirectSaveOutcome matches shared Damage breakdown for Aegis Ward +3 prefill and clears cleanly without snapping back', () => {
  useCreatureStore.setState({
    creatures: [],
    creatureTokens: [{
      id: 'foe-1',
      mapId: 'm',
      name: 'Alpha',
      state: {
        currentHp: 20,
        maxHp: 20,
        tempHealth: 3,
        conditions: [{ id: 'aegis-ward', recordId: 'rec-aegis-1', name: 'Aegis Ward', effects: { damageReduction: 3 } }],
        actorContract: { version: 1, ...foeRef, revision: 1 }
      }
    }]
  });
  useSpellConsequenceStore.setState({ gmPending: aegisPending() });
  render(<SpellConsequenceHost />);

  const finalInput = screen.getByLabelText(/^Final damage before the save/);
  expect(finalInput).toHaveValue(12);

  const radios = screen.getAllByRole('radio');
  fireEvent.click(radios[0]);

  expect(screen.getByText(/Direct Damage applied:/).textContent).toBe(
    'Direct Damage applied: 6 (temporary HP first), from your final amount 12. 3 temp HP absorbed, 3 base HP lost (20 → 17 HP, 3 → 0 temp).'
  );
  expect(screen.getByText(/Damage breakdown:/).parentElement.textContent).toBe(
    'Damage breakdown: Roll 15 ember | Flat DR 3 -> 12 | Saved (halved) -> 6 | 3 temp HP absorbed | 3 base HP lost (20 -> 17 HP, 3 -> 0 temp)'
  );

  fireEvent.change(finalInput, { target: { value: '' } });
  expect(finalInput).toHaveValue(null);
  expect(screen.queryByText(/Direct Damage applied:/)).not.toBeInTheDocument();
  expect(screen.queryByText(/Damage breakdown:/)).not.toBeInTheDocument();
});

test('A13 / B18: untouched Final and DirectSaveOutcome preview track live defense changes (unwarded -> Aegis Ward +3 -> Guarded -25% once bundled data loads)', () => {
  const emberCreature = { id: 'cre-ember', name: 'Ember Alpha', resistances: { ember: 25 }, vulnerabilities: {} };
  useCreatureStore.setState({
    creatures: [],
    creatureTokens: [{
      id: 'foe-1',
      mapId: 'm',
      creatureId: 'cre-ember',
      name: 'Ember Alpha',
      state: { currentHp: 20, maxHp: 20, tempHealth: 3, conditions: [], actorContract: { version: 1, ...foeRef, revision: 1 } }
    }]
  });
  useSpellConsequenceStore.setState({ gmPending: aegisPending() });
  render(<SpellConsequenceHost />);

  const finalInput = screen.getByLabelText(/^Final damage before the save/);
  expect(finalInput).toHaveValue(null);

  const radios = screen.getAllByRole('radio');
  fireEvent.click(radios[0]);
  expect(screen.queryByText(/Direct Damage applied:/)).not.toBeInTheDocument();

  act(() => {
    useCreatureStore.setState({
      creatures: [],
      creatureTokens: [{
        id: 'foe-1',
        mapId: 'm',
        creatureId: 'cre-ember',
        name: 'Ember Alpha',
        state: {
          currentHp: 20,
          maxHp: 20,
          tempHealth: 3,
          conditions: [{ id: 'aegis-ward', recordId: 'rec-aegis-1', name: 'Aegis Ward', effects: { damageReduction: 3 } }],
          actorContract: { version: 1, ...foeRef, revision: 1 }
        }
      }]
    });
  });

  expect(finalInput).toHaveValue(12);
  expect(screen.getByText(/Direct Damage applied:/).textContent).toBe(
    'Direct Damage applied: 6 (temporary HP first), from your final amount 12. 3 temp HP absorbed, 3 base HP lost (20 → 17 HP, 3 → 0 temp).'
  );

  act(() => {
    useCreatureStore.setState({
      creatures: [emberCreature],
      creatureTokens: [{
        id: 'foe-1',
        mapId: 'm',
        creatureId: 'cre-ember',
        name: 'Ember Alpha',
        state: {
          currentHp: 20,
          maxHp: 20,
          tempHealth: 3,
          conditions: [{ id: 'aegis-ward', recordId: 'rec-aegis-1', name: 'Aegis Ward', effects: { damageReduction: 3 } }],
          actorContract: { version: 1, ...foeRef, revision: 1 }
        }
      }]
    });
    useWeaponStrikeStore.setState({
      data: { creatures: [emberCreature], abilities: {} }
    });
  });

  expect(finalInput).toHaveValue(9);
  expect(screen.getByText(/Direct Damage applied:/).textContent).toBe(
    'Direct Damage applied: 4 (temporary HP first), from your final amount 9. 3 temp HP absorbed, 1 base HP lost (20 → 19 HP, 3 → 0 temp).'
  );
  expect(screen.getByText(/Damage breakdown:/).parentElement.textContent).toBe(
    'Damage breakdown: Roll 15 ember | Flat DR 3 -> 12 | Guarded (−25%) -> 9 | Saved (halved) -> 4 | 3 temp HP absorbed | 1 base HP lost (20 -> 19 HP, 3 -> 0 temp)'
  );
});

describe('B18 Same-Roll 3-Target UI + planSpellCommand + breakdownFromReceipt Parity', () => {
  const buildEmberHalfLanceRecord = () => {
    const savingThrowConfig = {
      enabled: true,
      savingThrowType: 'agility',
      difficultyClass: 15,
      partialEffect: true,
      partialEffectFormula: 'damage/2',
      directDamageFormula: 'damage/2',
      dotDamageFormula: 'dot_damage/2',
      damageFormula: '2d6+3',
      dotFormula: '',
      damageType: 'direct',
      hasDotEffect: false
    };
    const draft = {
      name: 'Ember Half Lance',
      description: 'B18 direct-damage half-on-save spell',
      level: 1,
      spellType: 'ACTION',
      resolution: 'DICE',
      effectTypes: ['damage'],
      effectsMap: { damage: true },
      typeConfig: { school: 'ember', icon: 'Fire/Bolt', castTimeType: 'IMMEDIATE', tags: ['attack'] },
      damageConfig: {
        damageType: 'direct',
        formula: '2d6+3',
        elementType: 'ember',
        damageTypes: ['ember'],
        resolution: 'DICE',
        savingThrowConfig,
        savingThrow: 'agility',
        difficultyClass: 15,
        partialEffect: true,
        partialEffectFormula: 'damage/2'
      },
      targetingConfig: {
        targetingType: 'single',
        rangeType: 'ranged',
        rangeDistance: 30,
        targetRestrictions: ['enemy'],
        maxTargets: 1,
        selectionMethod: 'manual'
      },
      resourceCost: { actionPoints: 1, mana: 3, components: [] },
      durationConfig: { durationType: 'instant' },
      cooldownConfig: { cooldownType: 'none', cooldownValue: 0 }
    };
    return {
      ...JSON.parse(JSON.stringify(draft)),
      authoredDraft: JSON.parse(JSON.stringify(draft)),
      authoredDefinitionId: 'b18-ember-half-lance'
    };
  };

  const canonPcRef = { ...pcRef, ownerUid: 'owner-1', characterId: 'pc-1' };

  const makePcToken = () => ({
    id: 'pc-1',
    mapId: 'm',
    name: 'Ilse',
    ownerUserId: 'owner-1',
    character: {
      id: 'pc-1',
      name: 'Ilse',
      health: { current: 30, max: 30 },
      tempHealth: 0,
      actionPoints: { current: 6, max: 6 },
      tempActionPoints: 0,
      mana: { current: 20, max: 20 },
      tempMana: 0
    },
    state: { conditions: [], actorContract: { version: 1, ...canonPcRef, revision: 1, primary: true } }
  });

  const makeCompiledApproval = (compiled, approvalId, targetRef) => {
    const defHash = 'd'.repeat(64);
    return {
      version: 1,
      approvalId,
      roomId: 'room-1',
      actionEpoch: 1,
      baseCommitSequence: 0,
      source: canonPcRef,
      target: targetRef,
      spell: {
        name: compiled.definition.name,
        kind: compiled.definition.effect.kind,
        damageTypes: compiled.definition.effect.damageTypes,
        definitionId: actionId({
          definitionId: compiled.definition.definitionId,
          definitionVersion: compiled.definition.definitionVersion,
          definitionHash: defHash
        }),
        definitionHash: `${CAPABILITY}/${defHash}`
      },
      roll: { mode: 'digital', dice: [{ sides: 6, faces: [6, 6] }], constant: 3, total: 15, reading: '2d6+3' },
      price: { ap: compiled.definition.resourceCost.actionPoints, mana: compiled.definition.resourceCost.mana },
      classPayment: null,
      saveTerms: compiled.definition.save
    };
  };

  const receiptForPlan = (plan, commandId) => ({
    receipt: {
      commandId,
      authorization: { kind: 'owner-approval-gm' },
      adjudication: plan.extra.adjudication
    }
  });

  test('compiles Ember Half Lance via definitionFromWizard with Agility DC 15 halves save', () => {
    const compiled = definitionFromWizard(buildEmberHalfLanceRecord(), {
      roomId: 'room-1',
      definitionVersion: 1,
      classId: 'pyrofiend'
    });
    expect(compiled.ok).toBe(true);
    expect(compiled.definition.save).toEqual({
      scope: 'direct',
      ability: 'agility',
      dc: 15,
      outcome: 'halves'
    });
  });

  test('same roll (15 ember, saved) across Unwarded, Aegis Ward +3, and Ward + Guarded (-25%) matches UI preview, gmAcceptSpell, planSpellCommand, and breakdownFromReceipt', async() => {
    const compiled = definitionFromWizard(buildEmberHalfLanceRecord(), {
      roomId: 'room-1',
      definitionVersion: 1,
      classId: 'pyrofiend'
    });
    expect(compiled.ok).toBe(true);
    const { gmAcceptSpell } = jest.requireMock('../../../services/spellConsequenceService');
    const pcToken = makePcToken();
    const contentHash = 'e'.repeat(64);

    // 1. Unwarded target: 20 HP, 3 temp HP -> GM enters 15 -> saved halves -> 7 applied (3 temp absorbed, 4 base lost -> 16 HP, 0 temp)
    const unwardedRef = { kind: 'creature', roomId: 'room-1', mapId: 'm', tokenId: 'foe-unwarded', instanceId: 'i-unwarded' };
    const foeUnwarded = {
      id: 'foe-unwarded',
      mapId: 'm',
      name: 'Foe Unwarded',
      state: { currentHp: 20, maxHp: 20, tempHealth: 3, conditions: [], actorContract: { version: 1, ...unwardedRef, revision: 1 } }
    };
    const appUnwarded = makeCompiledApproval(compiled, 'app-b18-unwarded', unwardedRef);
    useCharacterTokenStore.setState({ characterTokens: [pcToken] });
    useCreatureStore.setState({ creatures: [], creatureTokens: [foeUnwarded] });
    useSpellConsequenceStore.setState({ gmPending: { [appUnwarded.approvalId]: { approval: appUnwarded, targetProposal: null } } });

    const { unmount: unmountUnwarded } = render(<SpellConsequenceHost />);
    fireEvent.click(screen.getByRole('checkbox', { name: /I adjudicated legality/ }));
    fireEvent.change(screen.getByLabelText(/^Final damage before the save/), { target: { value: '15' } });
    fireEvent.click(screen.getAllByRole('radio')[0]);
    expect(screen.getByText(/Direct Damage applied:/).textContent).toBe(
      'Direct Damage applied: 7 (temporary HP first), from your final amount 15. 3 temp HP absorbed, 4 base HP lost (20 → 16 HP, 3 → 0 temp).'
    );
    await act(async() => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm recorded outcome' }));
    });
    expect(gmAcceptSpell).toHaveBeenCalledWith('app-b18-unwarded', expect.objectContaining({ finalAmount: 15, branch: 'saved' }));

    const defUnwarded = classifySpellDefenses({ approval: appUnwarded, target: foeUnwarded, loaded: null, bundled: null, abilities: [], bundledDataLoaded: false });
    const planUnwarded = planSpellCommand({
      approval: appUnwarded,
      contentHash,
      tokens: [pcToken, foeUnwarded],
      roomId: 'room-1',
      mapId: 'm',
      finalAmount: 15,
      reason: '',
      adjudicated: true,
      branch: 'saved',
      defense: defUnwarded
    });
    const receiptUnwarded = breakdownFromReceipt(receiptForPlan(planUnwarded, 'cmd-unwarded'));
    expect(planUnwarded.breakdown).toMatchObject({ appliedAmount: 7, tempHpAbsorbed: 3, baseHpLost: 4, finalHp: { current: 16, temp: 0 } });
    expect(receiptUnwarded).toMatchObject({ appliedAmount: 7, tempHpAbsorbed: 3, baseHpLost: 4, finalHp: { current: 16, temp: 0 } });
    unmountUnwarded();

    // 2. Ward alone (B03 Aegis Ward +3 flat DR): prefilled 12 -> saved halves -> 6 applied (3 temp absorbed, 3 base lost -> 17 HP, 0 temp)
    jest.clearAllMocks();
    const wardRef = { kind: 'creature', roomId: 'room-1', mapId: 'm', tokenId: 'foe-ward', instanceId: 'i-ward' };
    const foeWard = {
      id: 'foe-ward',
      mapId: 'm',
      name: 'Foe Ward',
      state: {
        currentHp: 20,
        maxHp: 20,
        tempHealth: 3,
        conditions: [{ id: 'ward-aegis', recordId: 'ward-aegis', name: 'Aegis Ward', effects: { damageReduction: 3 } }],
        actorContract: { version: 1, ...wardRef, revision: 1 }
      }
    };
    const appWard = makeCompiledApproval(compiled, 'app-b18-ward', wardRef);
    useCreatureStore.setState({ creatures: [], creatureTokens: [foeWard] });
    useSpellConsequenceStore.setState({ gmPending: { [appWard.approvalId]: { approval: appWard, targetProposal: null } } });

    const { unmount: unmountWard } = render(<SpellConsequenceHost />);
    expect(screen.getByLabelText(/^Final damage before the save/)).toHaveValue(12);
    fireEvent.click(screen.getByRole('checkbox', { name: /I adjudicated legality/ }));
    fireEvent.click(screen.getAllByRole('radio')[0]);
    expect(screen.getByText(/Direct Damage applied:/).textContent).toBe(
      'Direct Damage applied: 6 (temporary HP first), from your final amount 12. 3 temp HP absorbed, 3 base HP lost (20 → 17 HP, 3 → 0 temp).'
    );
    await act(async() => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm recorded outcome' }));
    });
    expect(gmAcceptSpell).toHaveBeenCalledWith(
      'app-b18-ward',
      expect.objectContaining({
        finalAmount: 12,
        branch: 'saved',
        defense: expect.objectContaining({
          automated: { kind: 'flatDr', amount: 3, recordId: 'ward-aegis' },
          afterDefense: 12,
          manual: []
        })
      })
    );

    const defWard = classifySpellDefenses({ approval: appWard, target: foeWard, loaded: null, bundled: null, abilities: [], bundledDataLoaded: false });
    const planWard = planSpellCommand({
      approval: appWard,
      contentHash,
      tokens: [pcToken, foeWard],
      roomId: 'room-1',
      mapId: 'm',
      finalAmount: 12,
      reason: '',
      adjudicated: true,
      branch: 'saved',
      defense: defWard
    });
    const receiptWard = breakdownFromReceipt(receiptForPlan(planWard, 'cmd-ward'));
    expect(planWard.breakdown).toMatchObject({ appliedAmount: 6, tempHpAbsorbed: 3, baseHpLost: 3, finalHp: { current: 17, temp: 0 } });
    expect(receiptWard).toMatchObject({ appliedAmount: 6, tempHpAbsorbed: 3, baseHpLost: 3, finalHp: { current: 17, temp: 0 } });
    unmountWard();

    // 3. Ward + relevant resistance (Aegis Ward +3 + Guarded -25% ember): signed order automates Flat DR 3 -> 12 -> Guarded (-25%) -> 9 -> saved halves -> 4 (3 temp absorbed, 1 base lost -> 19 HP, 0 temp)
    jest.clearAllMocks();
    const emberCreature = { id: 'cre-ember-coexist', name: 'Ember Coexist', resistances: { ember: 25 }, vulnerabilities: {} };
    const coexistRef = { kind: 'creature', roomId: 'room-1', mapId: 'm', tokenId: 'foe-coexist', instanceId: 'i-coexist' };
    const foeCoexist = {
      id: 'foe-coexist',
      mapId: 'm',
      creatureId: 'cre-ember-coexist',
      name: 'Foe Coexist',
      state: {
        currentHp: 20,
        maxHp: 20,
        tempHealth: 3,
        conditions: [{ id: 'ward-aegis', recordId: 'ward-aegis', name: 'Aegis Ward', effects: { damageReduction: 3 } }],
        actorContract: { version: 1, ...coexistRef, revision: 1 }
      }
    };
    const appCoexist = makeCompiledApproval(compiled, 'app-b18-coexist', coexistRef);
    useCreatureStore.setState({ creatures: [emberCreature], creatureTokens: [foeCoexist] });
    useWeaponStrikeStore.setState({ data: { creatures: [emberCreature], abilities: {} } });
    useSpellConsequenceStore.setState({ gmPending: { [appCoexist.approvalId]: { approval: appCoexist, targetProposal: null } } });

    const { container, rerender, unmount: unmountCoexist } = render(<SpellConsequenceHost />);
    const card = container.querySelector('.p9-gm-card');
    expect(card.textContent).toContain('Flat DR 3 -> Guarded (−25%): 15 → 9');
    expect(screen.queryByLabelText(/^Listed defense verdict/)).not.toBeInTheDocument();

    const confirmBtn = screen.getByRole('button', { name: 'Confirm recorded outcome' });
    fireEvent.click(screen.getByRole('checkbox', { name: /I adjudicated legality/ }));
    fireEvent.click(screen.getAllByRole('radio')[0]);

    expect(screen.getByLabelText(/^Final damage before the save/)).toHaveValue(9);
    expect(screen.getByText(/Direct Damage applied:/).textContent).toBe(
      'Direct Damage applied: 4 (temporary HP first), from your final amount 9. 3 temp HP absorbed, 1 base HP lost (20 → 19 HP, 3 → 0 temp).'
    );

    rerender(<SpellConsequenceHost />);
    expect(screen.getByLabelText(/^Final damage before the save/)).toHaveValue(9);
    expect(screen.getByText(/Direct Damage applied:/).textContent).toBe(
      'Direct Damage applied: 4 (temporary HP first), from your final amount 9. 3 temp HP absorbed, 1 base HP lost (20 → 19 HP, 3 → 0 temp).'
    );
    expect(confirmBtn).not.toBeDisabled();
    await act(async() => {
      fireEvent.click(confirmBtn);
    });

    expect(gmAcceptSpell).toHaveBeenCalledWith(
      'app-b18-coexist',
      expect.objectContaining({
        finalAmount: 9,
        branch: 'saved',
        reason: '',
        defense: expect.objectContaining({
          automated: {
            kind: 'signedOrder',
            steps: [
              { kind: 'flatDr', amount: 3, recordId: 'ward-aegis' },
              { kind: 'resistance', percent: 25 }
            ]
          },
          afterDefense: 9,
          manual: []
        })
      })
    );

    const defCoexist = classifySpellDefenses({
      approval: appCoexist,
      target: foeCoexist,
      loaded: emberCreature,
      bundled: emberCreature,
      abilities: [],
      bundledDataLoaded: true
    });
    const planCoexist = planSpellCommand({
      approval: appCoexist,
      contentHash,
      tokens: [pcToken, foeCoexist],
      roomId: 'room-1',
      mapId: 'm',
      finalAmount: 9,
      reason: '',
      adjudicated: true,
      branch: 'saved',
      defense: defCoexist
    });
    const receiptCoexistResult = receiptForPlan(planCoexist, 'cmd-coexist');
    const receiptCoexist = breakdownFromReceipt(receiptCoexistResult);
    expect(planCoexist.breakdown).toMatchObject({ appliedAmount: 4, tempHpAbsorbed: 3, baseHpLost: 1, finalHp: { current: 19, temp: 0 } });
    expect(receiptCoexist).toMatchObject({ appliedAmount: 4, tempHpAbsorbed: 3, baseHpLost: 1, finalHp: { current: 19, temp: 0 } });
    expect(JSON.parse(receiptCoexistResult.receipt.adjudication.chosenResult).defense.ruling).toBeNull();
    unmountCoexist();
  });

  test('absorbed-only temp HP check (tempHealth: 5 on signed coexistence, appliedAmount: 4) agrees across preview, planSpellCommand, and breakdownFromReceipt', () => {
    const compiled = definitionFromWizard(buildEmberHalfLanceRecord(), {
      roomId: 'room-1',
      definitionVersion: 1,
      classId: 'pyrofiend'
    });
    const pcToken = makePcToken();
    const emberCreature = { id: 'cre-ember-abs', name: 'Ember Absorbed', resistances: { ember: 25 }, vulnerabilities: {} };
    const coexistRef = { kind: 'creature', roomId: 'room-1', mapId: 'm', tokenId: 'foe-abs', instanceId: 'i-abs' };
    const foeAbsorbed = {
      id: 'foe-abs',
      mapId: 'm',
      creatureId: 'cre-ember-abs',
      name: 'Foe Absorbed',
      state: {
        currentHp: 20,
        maxHp: 20,
        tempHealth: 5,
        conditions: [{ id: 'ward-aegis', recordId: 'ward-aegis', name: 'Aegis Ward', effects: { damageReduction: 3 } }],
        actorContract: { version: 1, ...coexistRef, revision: 1 }
      }
    };
    const appAbs = makeCompiledApproval(compiled, 'app-b18-abs', coexistRef);
    useCharacterTokenStore.setState({ characterTokens: [pcToken] });
    useCreatureStore.setState({ creatures: [emberCreature], creatureTokens: [foeAbsorbed] });
    useWeaponStrikeStore.setState({ data: { creatures: [emberCreature], abilities: {} } });
    useSpellConsequenceStore.setState({ gmPending: { [appAbs.approvalId]: { approval: appAbs, targetProposal: null } } });

    render(<SpellConsequenceHost />);
    fireEvent.click(screen.getByRole('checkbox', { name: /I adjudicated legality/ }));
    fireEvent.click(screen.getAllByRole('radio')[0]);

    expect(screen.getByLabelText(/^Final damage before the save/)).toHaveValue(9);
    expect(screen.getByText(/Direct Damage applied:/).textContent).toBe(
      'Direct Damage applied: 4 (temporary HP first), from your final amount 9. 4 temp HP absorbed, 0 base HP lost (20 → 20 HP, 5 → 1 temp).'
    );

    const defAbs = classifySpellDefenses({
      approval: appAbs,
      target: foeAbsorbed,
      loaded: emberCreature,
      bundled: emberCreature,
      abilities: [],
      bundledDataLoaded: true
    });
    const planAbs = planSpellCommand({
      approval: appAbs,
      contentHash: 'f'.repeat(64),
      tokens: [pcToken, foeAbsorbed],
      roomId: 'room-1',
      mapId: 'm',
      finalAmount: 9,
      reason: '',
      adjudicated: true,
      branch: 'saved',
      defense: defAbs
    });
    const receiptAbs = breakdownFromReceipt(receiptForPlan(planAbs, 'cmd-abs'));
    expect(planAbs.breakdown).toMatchObject({
      appliedAmount: 4,
      tempHpAbsorbed: 4,
      baseHpLost: 0,
      absorbedOnly: true,
      qualifiesDamageTrigger: false,
      finalHp: { current: 20, temp: 1 }
    });
    expect(receiptAbs).toMatchObject({
      appliedAmount: 4,
      tempHpAbsorbed: 4,
      baseHpLost: 0,
      absorbedOnly: true,
      qualifiesDamageTrigger: false,
      finalHp: { current: 20, temp: 1 }
    });
  });
});
