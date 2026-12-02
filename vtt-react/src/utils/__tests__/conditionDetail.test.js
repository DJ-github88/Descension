import {
  canonical,
  makeMovementRecord
} from '../../services/sharedConditionProfile';
import { instanceKey, positionKey } from '../../services/sharedEffectTiming';
import { projectOngoingEffects } from '../../services/ongoingEffectsProjection';
import { conditionDetail } from '../conditionDetail';

const ROOM = 'room-condition-detail';
const MAP = 'arena';
const COMBAT_ID = 'c0000000-0000-4000-8000-000000000021';
const RECORD_ID = 'a0000000-0000-4000-8000-000000000021';
const DEF_ID = 'd0000000-0000-4000-8000-000000000021';

const pcRef = { kind: 'character', roomId: ROOM, mapId: MAP, tokenId: 'pc', instanceId: 'pc-instance', ownerUid: 'uid-owner', characterId: 'char-1' };
const targetRef = { kind: 'creature', roomId: ROOM, mapId: MAP, tokenId: 'target', instanceId: 'target-instance' };
const otherRef = { kind: 'creature', roomId: ROOM, mapId: MAP, tokenId: 'other', instanceId: 'other-instance' };

const condition = makeMovementRecord(targetRef, RECORD_ID, {
  sourceOccurrence: `authored-effect:${RECORD_ID}`,
  timing: 'authored-target-end-count',
  occurrences: 2,
  sourceActor: pcRef,
  authoredDuration: '2 target turn ends',
  feet: -15,
  label: 'Galebind Drag',
  effectDefinition: `authored:${DEF_ID}:1:${'a'.repeat(64)}`
});

const targetToken = {
  id: 'target',
  name: 'Target',
  stats: { speed: 30 },
  state: { conditions: [condition] }
};

const otherTokens = [
  { id: 'pc', name: 'Caster', character: { id: 'char-1' }, state: { conditions: [] } },
  { id: 'other', name: 'Other', stats: { speed: 30 }, state: { conditions: [] } }
];

const baseCombat = (sequence = 0) => ({
  isActive: true,
  round: 1,
  currentTurnIndex: 0,
  turnOrder: [
    { tokenId: 'pc', name: 'Caster', actorRef: pcRef },
    { tokenId: 'target', name: 'Target', actorRef: targetRef },
    { tokenId: 'other', name: 'Other', actorRef: otherRef }
  ],
  effectLifecycle: {
    version: 1,
    id: COMBAT_ID,
    sequence,
    positionKey: positionKey({
      isActive: true,
      currentTurnIndex: 0,
      round: 1,
      turnOrder: [
        { actorRef: pcRef },
        { actorRef: targetRef },
        { actorRef: otherRef }
      ]
    }),
    schedules: {
      [instanceKey(targetRef, RECORD_ID)]: {
        combatId: COMBAT_ID,
        ref: targetRef,
        recordId: RECORD_ID,
        recordKey: canonical(condition),
        dueSequence: 5,
        occurrences: 2,
        period: 3,
        boundary: 'end'
      }
    }
  }
});

const project = (combat, target = targetToken) => projectOngoingEffects({
  combat,
  isInCombat: true,
  isInMultiplayer: true,
  clockPhase: 'ready',
  characterTokens: [otherTokens[0]],
  creatureTokens: [target, otherTokens[1]],
  isGMMode: false
});

describe('token condition detail / Galebind Drag regression', () => {
  test('shows the committed movement change and advances the actual turn-boundary expiry across advance, reload, and expiry', () => {
    const before = conditionDetail(condition, { token: targetToken, combat: baseCombat(0) });
    expect(before.changes.map(change => change.text)).toContain('Movement speed 15 ft now (base 30 ft, −15 ft)');
    expect(before.timing.text).toBe("Expires at the end of the target's 2nd upcoming turn (boundary 5)");
    expect(before.timing.detail).toBe('2 of 2 target-turn ends remaining · next at boundary 2');

    // The same display helper covers a flat ward and the named Slow condition as well as a Snare-style movement rider.
    expect(conditionDetail({ name: 'Aegis Ward', effects: { damageReduction: 3 } }).changes.map(change => change.text))
      .toContain('Flat DR +3');
    const slowedToken = { id: 'target', stats: { speed: 30 }, state: { conditions: [{ id: 'slowed', name: 'Slowed', type: 'debuff' }] } };
    expect(conditionDetail({ id: 'slowed', name: 'Slowed' }, { token: slowedToken }).changes.map(change => change.text))
      .toContain('Movement speed 15 ft now (base 30 ft, Slowed)');
    expect(conditionDetail({ name: 'Snared', effects: { movementSpeed: -10 } }).changes.map(change => change.text))
      .toContain('Movement speed −10 ft');

    // The same viewer projection the token HUD reads: timing advances at the first target turn end.
    let projected = project(baseCombat(2));
    expect(projected.effects).toHaveLength(1);
    expect(projected.effects[0].changes).toContain('Movement speed 15 ft now (base 30 ft, −15 ft)');
    expect(projected.effects[0].remainingText).toBe('1 of 2 target-turn end remaining');
    expect(projected.effects[0].nextOccurrenceText).toBe('Next occurrence: target turn end (boundary 5)');
    expect(projected.effects[0].finalExpiryText).toBe('Final expiry: this next occurrence (boundary 5)');

    // Reload/checkpoint rebuild restores the same schedule and therefore the same display.
    projected = project(JSON.parse(JSON.stringify(baseCombat(2))), JSON.parse(JSON.stringify(targetToken)));
    expect(projected.effects[0].remainingText).toBe('1 of 2 target-turn end remaining');
    expect(projected.effects[0].expiryText).toBe("Expires at the end of the target's 2nd upcoming turn (boundary 5)");

    // The committed record disappears at expiry; no stale detail remains.
    const expired = { ...targetToken, state: { ...targetToken.state, conditions: [] } };
    expect(project(baseCombat(5), expired).effects).toHaveLength(0);

    // Concealed actors stay private: a non-GM viewer gets no effect detail at all.
    const hidden = { ...targetToken, hiddenFromPlayers: true };
    expect(project(baseCombat(0), hidden).effects).toHaveLength(0);
  });
});
