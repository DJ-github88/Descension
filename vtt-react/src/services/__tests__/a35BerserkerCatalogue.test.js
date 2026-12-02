import { CLASS_DATA_MAP } from '../../data/classSpellGenerator';
import { catalogueDraft, verifyDefinition } from '../catalogueAbility.cjs';
import { definitionFromWizard } from '../authoredAbility';
import { replaceAuthoredRegistry } from '../authoredAbilityRegistry';
import { registerStore } from '../../store/storeRegistry';
import { supportSpell, recordRoll, buildApproval } from '../spellConsequence';
import { selectOwnerAttachment } from '../actorConsequenceService';
import { canonical, sha256Hex } from '../canonicalHash';
import useGameStore from '../../store/gameStore';
import useAuthStore from '../../store/authStore';
import useCharacterStore from '../../store/characterStore';
import useCharacterTokenStore from '../../store/characterTokenStore';
import useCreatureStore from '../../store/creatureStore';
import useConditionStore from '../../store/conditionStore';

jest.mock('../../persistence/scopedConsumer', () => ({ ...jest.requireActual('../../persistence/scopedConsumer'), captureOwnerGuard: () => ({ ok: true, isCurrent: () => true }) }));

const ROOM = 'r', MAP = 'm', UID = 'u', CHARACTER_ID = 'c';
const SOURCE = { kind: 'character', roomId: ROOM, mapId: MAP, tokenId: 'pc', instanceId: 'pc-instance', ownerUid: UID, characterId: CHARACTER_ID };
const TARGET = { kind: 'creature', roomId: ROOM, mapId: MAP, tokenId: 'foe', instanceId: 'foe-instance' };
const RECORD_HASH = '55776b47955360877325e00e9a065e3f305271b77a3efc0a7c5993a6167ea7a7';

const record = () => CLASS_DATA_MAP.Berserker.spells.find(spell => spell.id === 'berserk_deaths_door_cleave');
const stats = { strength: 18, agility: 10, constitution: 14, intelligence: 10, spirit: 10, charisma: 10 };
const character = () => ({ class: 'Berserker', stats, currentCharacterId: CHARACTER_ID,
  health: { current: 23, max: 40 }, mana: { current: 5, max: 5 }, actionPoints: { current: 4, max: 4 } });
const sourceToken = hp => ({
  id: 'pc', mapId: MAP, ownerUserId: UID,
  character: { id: CHARACTER_ID, name: 'Berserker', class: 'Berserker', stats, health: { ...hp }, tempHealth: 9,
    mana: { current: 5, max: 5 }, actionPoints: { current: 4, max: 4 } },
  state: { conditions: [], actorContract: { version: 1, ...SOURCE, revision: 2, primary: true } }
});
const targetToken = () => ({
  id: 'foe', mapId: MAP,
  state: { currentHp: 70, tempHealth: 2, conditions: [], actorContract: { version: 1, ...TARGET, revision: 1 } }
});

function install(hp = { current: 23, max: 40 }) {
  useCharacterTokenStore.setState({ characterTokens: [sourceToken(hp)] });
  expect(selectOwnerAttachment(SOURCE).success).toBe(true);
}

function approveAt(hp) {
  const support = supportSpell(record(), character());
  const roll = recordRoll('physical', support.reading, [[4]]);
  const approval = buildApproval({ support, tokens: [sourceToken(hp), targetToken()], sourceRef: SOURCE, targetRef: TARGET,
    roomId: ROOM, mapId: MAP, actionEpoch: 'e', baseCommitSequence: 0, roll, approvalId: `a-${hp.current}` });
  return { support, approval };
}

beforeAll(async() => {
  for (const store of [useCharacterStore, useConditionStore, useCharacterTokenStore, useCreatureStore, useGameStore, useAuthStore]) await store.persist?.rehydrate?.();
  await new Promise(resolve => setTimeout(resolve, 0));
});

beforeEach(() => {
  for (const [name, store] of [['characterStore', useCharacterStore], ['conditionStore', useConditionStore], ['characterTokenStore', useCharacterTokenStore],
    ['creatureStore', useCreatureStore], ['gameStore', useGameStore], ['authStore', useAuthStore]]) registerStore(name, store);
  useAuthStore.setState({ user: { uid: UID } });
  useCharacterStore.setState({ ...character() });
  useGameStore.setState({ isInMultiplayer: true, multiplayerRoom: { id: ROOM } });
  useConditionStore.setState({ activeBuffs: [], activeDebuffs: [] });
  useCreatureStore.setState({ creatureTokens: [], tokens: [] });
  install();
});

test('the ordinary Berserker class card reads live base HP at 23/40 and 19/40', () => {
  const def = record();
  expect(sha256Hex(canonical(def))).toBe(RECORD_HASH);
  const prepared = catalogueDraft(def, 'berserker', { authoredDefinitionId: '11111111-1111-4111-8111-111111111111', id: 'catalogue-berserker-deaths-door' });
  expect(prepared.ok).toBe(true);
  const mapped = definitionFromWizard(prepared.draft, { roomId: ROOM, classId: 'berserker', definitionVersion: 1 });
  expect(mapped.ok).toBe(true);
  expect(verifyDefinition(mapped.definition).ok).toBe(true);
  const compiled = require('../../../../server/services/installedDefinitionRegistry').compileDefinition(mapped.definition);
  expect(compiled.ok).toBe(true);
  replaceAuthoredRegistry(ROOM, [{ definitionRef: compiled.descriptor.definitionRef, canonicalDefinition: compiled.canonicalDefinition, descriptor: compiled.descriptor }]);

  const first = approveAt({ current: 23, max: 40 });
  expect(first.support.supported).toBe(true);
  expect(first.support.definitionHash.startsWith('authored-immediate:v3/')).toBe(true);
  expect(first.support.price).toEqual({ ap: 1, mana: 0 });
  expect(first.support.rollHealth).toEqual({ current: 23, max: 40 });
  expect(first.support.reading.constant).toBe(4);
  expect(first.support.reading.reading).toMatch(/base HP 23\/40; missing 17 ÷ 4, rounded down/);
  expect(first.approval).toMatchObject({ rollHealth: { current: 23, max: 40 }, price: { ap: 1, mana: 0 }, roll: { total: 8 } });
  expect(first.approval.formulaSourceRevision).toBe(2);
  expect(first.approval.formulaSourceHash).toMatch(/^[a-f0-9]{64}$/);

  install({ current: 19, max: 40 });
  const second = approveAt({ current: 19, max: 40 });
  expect(second.support.supported).toBe(true);
  expect(second.support.rollHealth).toEqual({ current: 19, max: 40 });
  expect(second.support.reading.constant).toBe(5);
  expect(second.support.reading.reading).toMatch(/base HP 19\/40; missing 21 ÷ 4, rounded down/);
  expect(second.approval).toMatchObject({ rollHealth: { current: 19, max: 40 }, price: { ap: 1, mana: 0 }, roll: { total: 9 } });
  expect(second.approval.roll.dice[0].faces).toEqual([4]);
});

test('a base-HP change while pending keeps the approved snapshot until fresh approval', () => {
  const prepared = catalogueDraft(record(), 'berserker', { authoredDefinitionId: '11111111-1111-4111-8111-111111111111', id: 'catalogue-berserker-deaths-door' });
  const mapped = definitionFromWizard(prepared.draft, { roomId: ROOM, classId: 'berserker', definitionVersion: 1 });
  const compiled = require('../../../../server/services/installedDefinitionRegistry').compileDefinition(mapped.definition);
  replaceAuthoredRegistry(ROOM, [{ definitionRef: compiled.descriptor.definitionRef, canonicalDefinition: compiled.canonicalDefinition, descriptor: compiled.descriptor }]);

  const pending = approveAt({ current: 23, max: 40 });
  install({ current: 18, max: 40 });
  const live = supportSpell(record(), character());
  expect(live.rollHealth).toEqual({ current: 18, max: 40 });
  expect(live.reading.constant).toBe(5);
  // The pending approval is not silently upgraded: it still carries the displayed 23/40 snapshot.
  expect(pending.approval.rollHealth).toEqual({ current: 23, max: 40 });
  expect(pending.approval.roll.total).toBe(8);
  expect(pending.approval.formulaSourceHash).not.toBe(buildApproval({ support: live, tokens: [sourceToken({ current: 18, max: 40 }), targetToken()],
    sourceRef: SOURCE, targetRef: TARGET, roomId: ROOM, mapId: MAP, actionEpoch: 'e', baseCommitSequence: 0,
    roll: recordRoll('physical', live.reading, [[4]]), approvalId: 'a-fresh' }).formulaSourceHash);
  const fresh = approveAt({ current: 18, max: 40 });
  expect(fresh.approval.rollHealth).toEqual({ current: 18, max: 40 });
  expect(fresh.approval.roll.total).toBe(9);
  expect(fresh.approval.roll.dice[0].faces).toEqual([4]);
});
