import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import useCreatureAbilityQuickUse from '../CreatureAbilityQuickUse';
import EnhancedCreatureInspectView from '../../creature-wizard/components/common/EnhancedCreatureInspectView';
import AcceptedResultNarration from '../../combat/AcceptedResultNarration';
import useGameStore from '../../../store/gameStore';
import useCreatureStore from '../../../store/creatureStore';
import useCharacterTokenStore from '../../../store/characterTokenStore';
import useMapStore from '../../../store/mapStore';
import useChatStore from '../../../store/chatStore';
import { registerStore } from '../../../store/storeRegistry';
import { useWeaponStrikeStore, loadStrikeData } from '../../../services/weaponStrikeService';
import * as actorConsequenceService from '../../../services/actorConsequenceService';
import * as blockingService from '../../../services/blockingService';
import * as spellConsequenceService from '../../../services/spellConsequenceService';
import { useCombatFeedStore, resetCombatFeed } from '../../../services/acceptedResultFeed';
import { DATA_VERSIONS } from '../../../data/versions';

jest.mock('../../../utils/assetManager', () => ({
  getIconUrl: () => 'icon.png',
  getAbilityIconUrl: () => 'ability.png',
  getCustomIconUrl: () => 'custom.png',
  getCreatureTokenIconUrl: () => 'creature.png'
}));

jest.mock('../../../utils/InfiniteGridSystem', () => ({
  getGridSystem: jest.fn(() => ({
    worldToGrid: () => ({ x: 0, y: 0 }),
    gridToWorld: () => ({ x: 0, y: 0 })
  })),
  createGridSystem: jest.fn()
}));

jest.mock('../../spellcrafting-wizard/context/SpellLibraryContext', () => ({
  useSpellLibrary: () => ({
    spells: [],
    getSpellById: () => null
  })
}));

jest.mock('../../../services/weaponStrikeService', () => ({
  ...jest.requireActual('../../../services/weaponStrikeService'),
  loadStrikeData: jest.fn()
}));

jest.mock('../../../services/blockingService', () => ({
  ...jest.requireActual('../../../services/blockingService'),
  gmOfferBlock: jest.fn()
}));

jest.mock('../../../services/spellConsequenceService', () => ({
  ...jest.requireActual('../../../services/spellConsequenceService'),
  openCreatureAbility: jest.fn(),
  refreshAuthoredAbilities: jest.fn()
}));

jest.mock('../../../services/actorConsequenceService', () => ({
  ...jest.requireActual('../../../services/actorConsequenceService'),
  refreshActorSnapshot: jest.fn(),
  prepareActorCommand: jest.fn(),
  submitPreparedActorCommand: jest.fn(),
  applyAcceptedConsequence: jest.fn()
}));

const rakingClawRaw = {
  id: 'raking-claw',
  name: 'Raking Claw',
  description: 'Vicious slicing rake within 10 ft.',
  icon: 'Slashing/Axe Slash',
  spellType: 'ACTION',
  effectTypes: ['damage'],
  typeConfig: { school: 'slicing', icon: 'Slashing/Axe Slash', tags: [] },
  targetingConfig: { targetingType: 'single', rangeType: 'melee', rangeDistance: 10 },
  resourceCost: { actionPoints: 1, resourceTypes: [], resourceValues: {} },
  castingConfig: { actionPointCost: 1, castingTime: 'action' },
  resolution: 'DICE',
  damageConfig: { formula: '1d8+2', damageType: 'direct', elementType: 'slicing' }
};

const cinderLanceAssociation = {
  schemaVersion: 1,
  librarySpellId: null,
  record: {
    name: 'Cinder Lance',
    description: 'Hurls an ember lance up to 30 ft.',
    spellType: 'ACTION',
    typeConfig: { castTimeType: 'IMMEDIATE', school: 'ember' },
    effectTypes: ['damage'],
    targetingConfig: { targetingType: 'single', rangeType: 'ranged', rangeDistance: 30, maxTargets: 1, targetRestrictions: ['any'] },
    resourceCost: { actionPoints: 2, mana: 3 },
    damageConfig: { damageType: 'direct', elementType: 'ember', formula: '1d6+2', resolution: 'DICE' },
    authoredDefinitionId: 'def-cinder-lance',
    authoredDraft: {
      name: 'Cinder Lance',
      description: 'Hurls an ember lance up to 30 ft.',
      spellType: 'ACTION',
      typeConfig: { castTimeType: 'IMMEDIATE', school: 'ember' },
      effectTypes: ['damage'],
      targetingConfig: { targetingType: 'single', rangeType: 'ranged', rangeDistance: 30, maxTargets: 1, targetRestrictions: ['any'] },
      resourceCost: { actionPoints: 2, mana: 3 },
      damageConfig: { damageType: 'direct', elementType: 'ember', formula: '1d6+2', resolution: 'DICE' }
    }
  }
};

const ashfangCreature = {
  id: 'ashfang-stalker',
  name: 'Ashfang Stalker',
  type: 'beast',
  size: 'medium',
  description: 'Custom ember-tainted predator.',
  isCustom: true,
  stats: {
    maxHp: 45,
    currentHp: 45,
    maxMana: 12,
    currentMana: 12,
    maxActionPoints: 4,
    currentActionPoints: 4,
    armorClass: 13
  },
  abilities: [rakingClawRaw],
  authoredAbility: cinderLanceAssociation
};

const sourceRef = {
  kind: 'creature',
  roomId: 'room-x04',
  mapId: 'map-1',
  tokenId: 'tok-ashfang',
  instanceId: 'inst-ashfang'
};

const pcRef = {
  kind: 'character',
  roomId: 'room-x04',
  mapId: 'map-1',
  tokenId: 'tok-lyra',
  instanceId: 'inst-lyra',
  ownerUid: 'uid-player-1',
  characterId: 'char-lyra'
};

const targetCreatureRef = {
  kind: 'creature',
  roomId: 'room-x04',
  mapId: 'map-1',
  tokenId: 'tok-construct',
  instanceId: 'inst-construct'
};

const hiddenRef = {
  kind: 'creature',
  roomId: 'room-x04',
  mapId: 'map-1',
  tokenId: 'tok-hidden',
  instanceId: 'inst-hidden'
};

const sourceToken = {
  id: 'tok-ashfang',
  creatureId: 'ashfang-stalker',
  mapId: 'map-1',
  position: { x: 0, y: 0 },
  authoredAbility: cinderLanceAssociation,
  state: {
    customName: 'Ashfang Stalker',
    currentHp: 45,
    maxHp: 45,
    currentMana: 12,
    maxMana: 12,
    currentActionPoints: 4,
    tempActionPoints: 0,
    tempMana: 0,
    maxAP: 4,
    actorContract: { version: 1, ...sourceRef, revision: 3 }
  }
};

const pcToken = {
  id: 'tok-lyra',
  mapId: 'map-1',
  ownerUserId: 'uid-player-1',
  position: { x: 100, y: 0 }, // 2 tiles * 5 ft = 10 ft
  character: {
    id: 'char-lyra',
    name: 'Lyra',
    health: { current: 28, max: 32 },
    tempHealth: 0
  },
  state: {
    actorContract: { version: 1, ...pcRef, primary: true, revision: 5 }
  }
};

const targetCreatureToken = {
  id: 'tok-construct',
  creatureId: 'iron-construct',
  mapId: 'map-1',
  position: { x: 50, y: 0 }, // 1 tile * 5 ft = 5 ft
  state: {
    customName: 'Ironbark Construct',
    currentHp: 30,
    maxHp: 30,
    tempHealth: 5,
    conditions: [
      { id: 'cond-dr', recordId: 'cond-dr', name: 'Barkskin Ward', effects: { damageReduction: 2 } }
    ],
    actorContract: { version: 1, ...targetCreatureRef, revision: 7 }
  }
};

const hiddenToken = {
  id: 'tok-hidden',
  creatureId: 'shadow-imp',
  mapId: 'map-1',
  hiddenFromPlayers: true,
  position: { x: 50, y: 0 },
  state: {
    customName: 'Hidden Stalker',
    currentHp: 12,
    maxHp: 12,
    actorContract: { version: 1, ...hiddenRef, revision: 1 }
  }
};

function QuickUseHarness({ token = sourceToken, creature = ashfangCreature, ability = rakingClawRaw }) {
  const quickUse = useCreatureAbilityQuickUse({
    tokenId: token.id,
    creature,
    token
  });
  return (
    <div>
      <button
        type="button"
        onClick={() => quickUse.open({ id: ability.id, name: ability.name, apCost: 1, formula: ability.damageConfig?.formula, damageType: 'slicing', range: 10 }, null, ability)}
      >
        Open Ability
      </button>
      {quickUse.dialog}
    </div>
  );
}

describe('CreatureCombatControls & Inspect & Narration', () => {
  beforeEach(() => {
    Object.defineProperty(global, 'crypto', { value: require('crypto').webcrypto, configurable: true });
    registerStore('gameStore', useGameStore);
    registerStore('creatureStore', useCreatureStore);
    registerStore('characterTokenStore', useCharacterTokenStore);
    registerStore('chatStore', useChatStore);
    registerStore('authStore', { getState: () => ({ user: { uid: 'gm-uid' } }) });
    useGameStore.setState({
      isInMultiplayer: true,
      isGMMode: true,
      multiplayerRoom: { id: 'room-x04' },
      gridSize: 50,
      feetPerTile: 5,
      tokens: [],
      actorConsequenceStatus: null
    });
    useMapStore.setState({ currentMapId: 'map-1', maps: [{ id: 'map-1', name: 'Arena' }] });
    useCreatureStore.setState({
      creatures: [ashfangCreature],
      creatureTokens: [sourceToken, targetCreatureToken, hiddenToken],
      tokens: [sourceToken, targetCreatureToken, hiddenToken]
    });
    useCharacterTokenStore.setState({ characterTokens: [pcToken] });
    useChatStore.setState({ notifications: { social: [], combat: [], system: [] } });
    useWeaponStrikeStore.setState({ data: { creatures: [], abilities: {} }, dataError: null });
    resetCombatFeed('room-x04');

    loadStrikeData.mockResolvedValue(undefined);
    blockingService.gmOfferBlock.mockResolvedValue({ commandId: 'offer-cmd-1', attackHash: 'hash-1' });
    spellConsequenceService.openCreatureAbility.mockResolvedValue({ success: true });
    spellConsequenceService.refreshAuthoredAbilities.mockResolvedValue({ success: true });
    actorConsequenceService.refreshActorSnapshot.mockResolvedValue({ success: true });
    actorConsequenceService.prepareActorCommand.mockImplementation((entries, extra) => ({
      version: 1,
      roomId: 'room-x04',
      commandId: 'cmd-printed-1',
      actors: entries,
      ...extra
    }));
    actorConsequenceService.submitPreparedActorCommand.mockResolvedValue({
      success: true,
      delivery: 'live',
      receipt: {
        version: 1,
        roomId: 'room-x04',
        commandId: 'cmd-printed-1',
        submitterUid: 'gm-uid',
        acceptedAt: 1700000000000,
        source: sourceRef,
        target: targetCreatureRef,
        actors: [
          { ref: sourceRef, beforeRevision: 3, afterRevision: 4, finalResources: { ap: { current: 3, temp: 0 } } },
          { ref: targetCreatureRef, beforeRevision: 7, afterRevision: 8, finalResources: { hp: { current: 28, temp: 0 } } }
        ]
      }
    });
    actorConsequenceService.applyAcceptedConsequence.mockReturnValue(true);
  });

  afterEach(() => {
    cleanup();
    jest.clearAllMocks();
  });

  test('CreatureAbilityQuickUse routes Raking Claw against PC target through gmOfferBlock with rangeFeet 10 and apCost 1, excluding hidden/self', async () => {
    render(<QuickUseHarness />);
    fireEvent.click(screen.getByRole('button', { name: 'Open Ability' }));

    const targetSelect = screen.getByLabelText('Printed attack target');
    const optionTexts = Array.from(targetSelect.querySelectorAll('option')).map(opt => opt.textContent);
    expect(optionTexts.some(t => t.includes('Lyra (PC)') && t.includes('10 ft') && t.includes('within 10 ft'))).toBe(true);
    expect(optionTexts.some(t => t.includes('Ashfang Stalker'))).toBe(false);
    expect(optionTexts.some(t => t.includes('Hidden Stalker'))).toBe(false);

    fireEvent.change(targetSelect, { target: { value: 'character:tok-lyra' } });
    expect(screen.getByLabelText('PC resolution route')).toHaveValue('block-offer');

    fireEvent.change(screen.getByLabelText('Physical faces'), { target: { value: '6' } });
    expect(screen.getByLabelText('Roll total')).toHaveValue('8');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Offer block roll to PC' }));
    });

    await waitFor(() => expect(blockingService.gmOfferBlock).toHaveBeenCalledTimes(1));
    expect(blockingService.gmOfferBlock).toHaveBeenCalledWith({
      source: sourceRef,
      target: pcRef,
      ability: { id: 'raking-claw', name: 'Raking Claw' },
      roll: { mode: 'physical', dice: '1d8+2', faces: '6' },
      outcome: 'hit',
      damageType: 'slicing',
      proposedDamage: 8,
      apCost: 1,
      rangeFeet: 10
    });
  });

  test('CreatureAbilityQuickUse settles Raking Claw against Creature target via creature-printed-attack:v1 with DR + temp HP breakdown', async () => {
    const addNotificationSpy = jest.spyOn(useChatStore.getState(), 'addNotification');
    render(<QuickUseHarness />);
    fireEvent.click(screen.getByRole('button', { name: 'Open Ability' }));

    fireEvent.change(screen.getByLabelText('Printed attack target'), { target: { value: 'creature:tok-construct' } });
    fireEvent.change(screen.getByLabelText('Physical faces'), { target: { value: '7' } });
    expect(screen.getByLabelText('Roll total')).toHaveValue('9');

    // Automated flat DR (2) reduces 9 -> 7; custom creature requires manual defense verdict
    expect(screen.getByText(/Flat DR 2 \(9 → 7\)/)).toBeInTheDocument();
    expect(screen.getByText(/Custom creature: defenses not known to the VTT/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Manual defense verdict'), { target: { value: 'not-applicable' } });
    expect(screen.getByText(/5 temp HP absorbed \| 2 base HP lost \(30 -> 28 HP, 5 -> 0 temp\)/)).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm printed attack' }));
    });

    await waitFor(() => expect(actorConsequenceService.submitPreparedActorCommand).toHaveBeenCalledTimes(1));
    expect(actorConsequenceService.refreshActorSnapshot).toHaveBeenCalled();

    const [entries, extra] = actorConsequenceService.prepareActorCommand.mock.calls[0];
    expect(entries).toEqual([
      {
        ref: sourceRef,
        expectedRevision: 3,
        finalResources: { ap: { current: 3, temp: 0 } }
      },
      {
        ref: targetCreatureRef,
        expectedRevision: 7,
        finalResources: { hp: { current: 28, temp: 0 } }
      }
    ]);
    expect(extra.adjudication.definitionId).toBe('raking-claw');
    expect(extra.adjudication.definitionVersionOrHash).toBe('creature-printed-attack:v1');
    expect(extra.adjudication.finalAmount).toBe(7);

    const chosen = JSON.parse(extra.adjudication.chosenResult);
    expect(chosen).toMatchObject({
      capability: 'creature-printed-attack:v1',
      sourceRevision: 3,
      ability: { id: 'raking-claw', name: 'Raking Claw' },
      damageTypes: ['slicing'],
      rangeFeet: 10,
      apCost: 1,
      manaCost: 0,
      proposed: 9,
      defense: {
        damageType: 'slicing',
        automated: { kind: 'flatDr', amount: 2, recordId: 'cond-dr' },
        afterDefense: 7,
        manual: ['custom'],
        ruling: { verdict: 'not-applicable', note: '' }
      },
      settlement: {
        proposed: 9,
        afterDefense: 7,
        appliedAmount: 7,
        tempHpAbsorbed: 5,
        baseHpLost: 2,
        beforeHp: { current: 30, temp: 5 },
        finalHp: { current: 28, temp: 0 }
      }
    });

    expect(actorConsequenceService.applyAcceptedConsequence).toHaveBeenCalledTimes(1);
    expect(addNotificationSpy).toHaveBeenCalledWith(
      'combat',
      expect.objectContaining({
        type: 'combat',
        content: expect.stringContaining('Raking Claw')
      })
    );
  });

  test('CreatureAbilityQuickUse keeps offline noticeOnly fallback and Feather Slash intact', () => {
    useGameStore.setState({ isInMultiplayer: false, multiplayerRoom: null });
    const { rerender } = render(<QuickUseHarness />);
    fireEvent.click(screen.getByRole('button', { name: 'Open Ability' }));
    expect(screen.getByText(/Notice Only · No Automated Consequence/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    const featherRaw = {
      id: 'grimmstalk_feather_slash',
      name: 'Feather Slash',
      description: 'Slash',
      level: 1,
      spellType: 'ACTION',
      icon: 'ability_rogue_findweakness',
      typeConfig: { school: 'slicing', icon: 'ability_rogue_findweakness', tags: ['slicing'], castTime: 1, castTimeType: 'IMMEDIATE' },
      targetingConfig: { targetingType: 'single', rangeType: 'melee', rangeDistance: 10, targetRestrictions: ['enemies'] },
      resourceCost: { actionPoints: 1, mana: 0, components: ['somatic'] },
      cooldownConfig: { cooldownType: 'turn_based', cooldownValue: 0 },
      tags: [],
      effectTypes: ['damage'],
      damageConfig: { formula: '2d8 + 5', damageTypes: ['slicing'], resolution: 'DICE' },
      priorityRange: { min: 1, max: 11, resolution: 'DICE' }
    };
    const prevVersion = DATA_VERSIONS.abilities;
    DATA_VERSIONS.abilities = '1.4.0';
    act(() => {
      useGameStore.setState({ isInMultiplayer: true, multiplayerRoom: { id: 'room-x04' } });
    });
    const grimmToken = { ...sourceToken, creatureId: 'grimmstalk' };
    rerender(<QuickUseHarness token={grimmToken} creature={{ ...ashfangCreature, id: 'grimmstalk' }} ability={featherRaw} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open Ability' }));
    // Feather Slash never falls into printed-attack dialog
    expect(screen.queryByLabelText('Printed attack target')).not.toBeInTheDocument();
    DATA_VERSIONS.abilities = prevVersion;
  });

  test('CreatureAbilityQuickUse supports digital rolls, mana cost deduction, and direct PC settlement fallback after block refusal', async () => {
    blockingService.gmOfferBlock.mockRejectedValueOnce(new Error('Offer refused (no_blocking_piece).'));
    const emberClaw = {
      ...rakingClawRaw,
      id: 'ember-claw',
      name: 'Ember Claw',
      resourceCost: { actionPoints: 2, mana: 3 },
      damageConfig: { formula: '1d6+2', damageType: 'direct', elementType: 'ember' }
    };
    const rngSpy = jest.spyOn(Math, 'random').mockReturnValue(0.5); // 1d6 -> floor(0.5 * 6) + 1 = 4 -> total 6
    render(<QuickUseHarness ability={emberClaw} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open Ability' }));

    fireEvent.change(screen.getByLabelText('Printed attack target'), { target: { value: 'character:tok-lyra' } });
    fireEvent.click(screen.getByRole('button', { name: 'Roll digitally (1d6+2)' }));
    expect(screen.getByText(/Recorded digital roll: 1d6\+2 \[4\] = 6 ember/)).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Offer block roll to PC' }));
    });
    expect(screen.getByText(/Offer refused \(no_blocking_piece\)/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Switch to direct settlement (no block)' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm printed attack' }));
    });

    await waitFor(() => expect(actorConsequenceService.submitPreparedActorCommand).toHaveBeenCalledTimes(1));
    const [entries, extra] = actorConsequenceService.prepareActorCommand.mock.calls[0];
    expect(entries).toEqual([
      {
        ref: sourceRef,
        expectedRevision: 3,
        finalResources: {
          ap: { current: 2, temp: 0 },
          mana: { current: 9, temp: 0 }
        }
      },
      {
        ref: pcRef,
        expectedRevision: 5,
        finalResources: { hp: { current: 22, temp: 0 } }
      }
    ]);
    expect(extra.adjudication.definitionVersionOrHash).toBe('creature-printed-attack:v1');
    expect(extra.adjudication.finalAmount).toBe(6);
    rngSpy.mockRestore();
  });

  test('EnhancedCreatureInspectView renders Use for printed abilities and Use Authored Ability for placed token', async () => {
    const onUseAbility = jest.fn();
    const onOpenAuthoredAbility = jest.fn();
    const { unmount } = render(
      <EnhancedCreatureInspectView
        creature={ashfangCreature}
        token={sourceToken}
        isOpen={true}
        onClose={jest.fn()}
        onUseAbility={onUseAbility}
        onOpenAuthoredAbility={onOpenAuthoredAbility}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Abilities & Spells' }));

    const usePrintedBtn = screen.getByRole('button', { name: 'Use' });
    fireEvent.click(usePrintedBtn);
    expect(onUseAbility).toHaveBeenCalledWith(rakingClawRaw);

    const useAuthoredBtn = screen.getByRole('button', { name: 'Use Authored Ability' });
    fireEvent.click(useAuthoredBtn);
    expect(onOpenAuthoredAbility).toHaveBeenCalledWith(cinderLanceAssociation, sourceRef);
    unmount();

    // Without custom callbacks: opens QuickUse printed-attack dialog and calls openCreatureAbility(refOf(token))
    render(
      <EnhancedCreatureInspectView
        creature={ashfangCreature}
        token={sourceToken}
        isOpen={true}
        onClose={jest.fn()}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Abilities & Spells' }));

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Use Authored Ability' }));
    });
    expect(spellConsequenceService.openCreatureAbility).toHaveBeenCalledWith(sourceRef);

    fireEvent.click(screen.getByRole('button', { name: 'Use' }));
    expect(screen.getByRole('dialog', { name: 'Raking Claw adjudication' })).toBeInTheDocument();
  });

  test('AcceptedResultNarration displays item.arithmetic inside Result history', () => {
    useCombatFeedStore.setState({
      roomId: 'room-x04',
      floats: {},
      effectCues: {},
      narration: {
        current: null,
        waiting: [],
        grouped: 0,
        archived: 0,
        history: [
          {
            id: 'p13a:room-x04:cmd-1',
            phase: 'outcome',
            accepted: true,
            important: true,
            text: 'Ashfang Stalker’s Raking Claw hits Ironbark Construct. Ashfang Stalker AP −1; Ironbark Construct −2 HP, 5 absorbed.',
            arithmetic: 'Roll 9 slicing | Flat DR 2 -> 7 | 5 temp HP absorbed | 2 base HP lost (30 -> 28 HP, 5 -> 0 temp)'
          },
          {
            id: 'p13a:room-x04:cmd-2',
            phase: 'outcome',
            accepted: true,
            important: true,
            text: 'Lyra updates HP.',
            arithmetic: ''
          }
        ]
      }
    });

    render(<AcceptedResultNarration />);
    const historyDetails = screen.getByText('Result history (2)').closest('details');
    fireEvent.click(screen.getByText('Result history (2)'));

    expect(historyDetails).toHaveTextContent('Ashfang Stalker’s Raking Claw hits Ironbark Construct.');
    expect(historyDetails).toHaveTextContent('Roll 9 slicing | Flat DR 2 -> 7 | 5 temp HP absorbed | 2 base HP lost (30 -> 28 HP, 5 -> 0 temp)');
    expect(historyDetails.querySelectorAll('.arn-history-arithmetic')).toHaveLength(1);
  });
});
