/**
 * Item-ability wiring in the REAL InventoryWindow (handoff/item-ability-combat + A38).
 * Real: InventoryWindow, ItemAbilityAccess, ItemWizard, itemAuthoredAbility, itemAbilityEligibility,
 *       inventoryStore, characterStore equipItem/unequipItem, InventoryWindow context-menu "Equip",
 *       spellConsequenceService store, definitionFromWizard.
 * Mocked explicitly: routeSpellCast / refreshAuthoredAbilities (spied), AuthoredAdmission, conditionStore (empty stub).
 */
import React from 'react';
import { render, screen, fireEvent, within, act, waitFor, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
import InventoryWindow from '../InventoryWindow';
import ItemWizard from '../../item-generation/ItemWizard';
import useInventoryStore from '../../../store/inventoryStore';
import useCharacterStore from '../../../store/characterStore';
import useGameStore from '../../../store/gameStore';
import { registerStore, getStore } from '../../../store/storeRegistry';
import * as service from '../../../services/spellConsequenceService';
import { newItemAbility, editItemAbility } from '../../../services/itemAuthoredAbility';
import { buildItemGrantForEquipped } from '../../../services/itemAbilityEligibility';
import { definitionFromWizard, actionId } from '../../../services/authoredAbility';

jest.mock('../../../services/spellConsequenceService', () => {
  const actual = jest.requireActual('../../../services/spellConsequenceService');
  return { ...actual, routeSpellCast: jest.fn(() => true), refreshAuthoredAbilities: jest.fn(async () => ({ success: true })) };
});
jest.mock('../../spellcrafting-wizard/components/library/AuthoredAdmission', () => () => <div data-testid="admission" />);
beforeAll(() => { Object.defineProperty(global, 'crypto', { value: require('crypto').webcrypto, configurable: true }); });

const ROOM = 'room-1', DEF = 'd2398809-d3cf-4931-b8f6-24e5a382e1a5';
const values = { name: 'Amulet Mending', description: 'w', kind: 'healing', formula: '1d8+1', damageType: 'arcane', ap: 1, mana: 2, range: 30, restriction: 'ally' };
const association = editItemAbility(newItemAbility(DEF), values);
const mapped = definitionFromWizard(association.record, { roomId: ROOM, definitionVersion: 1, classId: 'arcanoneer' });
const entry = { canonicalDefinition: mapped.definition, revoked: false, definitionRef: { roomId: ROOM, definitionId: DEF, definitionVersion: 1, definitionHash: 'h' } };
const AMULET = { id: 'inv-amulet', name: 'Ward Amulet', type: 'accessory', subtype: 'amulet', width: 1, height: 1, quantity: 1, position: { row: 0, col: 0 }, authoredAbility: association };

const DEF2 = '5b0e3d4a-1111-4222-8333-944455556666';
const values2 = { name: 'Ember Pulse', description: 'w', kind: 'damage', formula: '1d6+2', damageType: 'ember', ap: 1, mana: 2, range: 30, restriction: 'enemy' };
const association2 = editItemAbility(newItemAbility(DEF2), values2);
const mapped2 = definitionFromWizard(association2.record, { roomId: ROOM, definitionVersion: 1, classId: 'arcanoneer' });
const entry2 = { canonicalDefinition: mapped2.definition, revoked: false, definitionRef: { roomId: ROOM, definitionId: DEF2, definitionVersion: 1, definitionHash: 'h2' } };
const cards = () => document.querySelectorAll('.item-ability');
let previousCondition;

beforeEach(() => {
  service.routeSpellCast.mockClear();
  previousCondition = getStore('conditionStore');
  registerStore('conditionStore', { getState: () => ({ getActiveEffects: () => [] }) });
  useGameStore.setState({ multiplayerRoom: { id: ROOM } });
  service.useSpellConsequenceStore.setState({ authoredRoomId: ROOM, authoredEntries: [entry] });
  useCharacterStore.setState({
    equipment: { ...useCharacterStore.getState().equipment, neck: null, ring1: null, ring2: null }
  });
  useInventoryStore.setState({ items: [JSON.parse(JSON.stringify(AMULET))] });
});
afterEach(() => registerStore('conditionStore', previousCondition));

function useFromCard(name, targetEntry = entry) {
  const card = screen.getByText(new RegExp(`${name} —`)).closest('details');
  fireEvent.click(within(card).getByText(new RegExp(`${name} —`)));
  fireEvent.change(within(card).getByLabelText('Saved ability version'), { target: { value: actionId(targetEntry.definitionRef) } });
  fireEvent.click(within(card).getByRole('button', { name: 'Use item ability' }));
}
async function equipThroughContextMenu() {   // the shared context menu runs its item handler after an 80 ms press animation
  fireEvent.contextMenu(document.querySelector('[draggable="true"]'));
  fireEvent.click(screen.getByText('Equip'));
  await waitFor(() => expect(useCharacterStore.getState().equipment.neck).toBeTruthy());
}

test('unequipped equippable item in backpack shows equip requirement and does not allow Use until equipped', () => {
  render(<InventoryWindow />);
  expect(screen.getByRole('region', { name: 'Inventory item abilities' })).toBeInTheDocument();
  expect(cards()).toHaveLength(1);
  const card = screen.getByText(/Ward Amulet —/).closest('details');
  fireEvent.click(within(card).getByText(/Ward Amulet —/));
  expect(within(card).getByText(/Equip this item to grant access to its ability/)).toBeInTheDocument();
  expect(within(card).queryByLabelText('Saved ability version')).toBeNull();
  expect(within(card).queryByRole('button', { name: 'Use item ability' })).toBeNull();
  expect(service.routeSpellCast).not.toHaveBeenCalled();
});

test('equip through real context-menu grants access tied to exact copy; remount preserves; unequip removes access', async () => {
  const { unmount } = render(<InventoryWindow />);
  await equipThroughContextMenu();
  const st = useCharacterStore.getState();
  expect(st.equipment.neck?.id).toBe('inv-amulet');
  expect(useInventoryStore.getState().items.find(i => i.id === 'inv-amulet')).toBeUndefined();
  expect(cards()).toHaveLength(1);
  expect(st.equipment.neck.authoredAbility).toEqual(association);
  useFromCard('Ward Amulet');
  expect(service.routeSpellCast).toHaveBeenCalledTimes(1);
  expect(service.routeSpellCast).toHaveBeenCalledWith(
    { id: actionId(entry.definitionRef) },
    {
      producer: 'item: Ward Amulet',
      itemId: 'inv-amulet',
      itemGrant: buildItemGrantForEquipped(st.equipment.neck, 'neck')
    }
  );

  // Remount/reconnect preserves equipped access
  unmount();
  service.routeSpellCast.mockClear();
  render(<InventoryWindow />);
  expect(cards()).toHaveLength(1);
  useFromCard('Ward Amulet');
  expect(service.routeSpellCast).toHaveBeenCalledTimes(1);

  // Unequip removes access immediately
  act(() => {
    const back = useCharacterStore.getState().unequipItem('neck');
    useInventoryStore.getState().addItem(back);
  });
  expect(useCharacterStore.getState().equipment.neck).toBeNull();
  expect(useInventoryStore.getState().items.filter(i => i.id === 'inv-amulet')).toHaveLength(1);
  expect(cards()).toHaveLength(1);
  const cardAfterUnequip = screen.getByText(/Ward Amulet —/).closest('details');
  expect(within(cardAfterUnequip).getByText(/Equip this item to grant access to its ability/)).toBeInTheDocument();
  expect(within(cardAfterUnequip).queryByRole('button', { name: 'Use item ability' })).toBeNull();
});

test('no associated item anywhere: no section is rendered and nothing can route', () => {
  useInventoryStore.setState({ items: [{ ...AMULET, authoredAbility: undefined }] });
  render(<InventoryWindow />);
  expect(screen.queryByRole('region', { name: 'Inventory item abilities' })).toBeNull();
  expect(service.routeSpellCast).not.toHaveBeenCalled();
});

test('two same-named equipped items each bind their own exact copy, slot, and ability version', () => {
  const ring1Item = { id: 'ring-copy-1', name: 'Emberbrand Signet', type: 'accessory', subtype: 'RING', slots: ['ring'], width: 1, height: 1, isEquipped: true, authoredAbility: association };
  const ring2Item = { id: 'ring-copy-2', name: 'Emberbrand Signet', type: 'accessory', subtype: 'RING', slots: ['ring'], width: 1, height: 1, isEquipped: true, authoredAbility: association2 };
  service.useSpellConsequenceStore.setState({ authoredRoomId: ROOM, authoredEntries: [entry, entry2] });
  useInventoryStore.setState({ items: [] });
  useCharacterStore.setState({
    equipment: { ...useCharacterStore.getState().equipment, ring1: ring1Item, ring2: ring2Item }
  });

  render(<InventoryWindow />);
  expect(screen.getByRole('region', { name: 'Inventory item abilities' })).toBeInTheDocument();
  expect(cards()).toHaveLength(2);

  const card1 = screen.getByText(/Emberbrand Signet — Amulet Mending/).closest('details');
  const card2 = screen.getByText(/Emberbrand Signet — Ember Pulse/).closest('details');

  fireEvent.click(within(card1).getByText(/Emberbrand Signet — Amulet Mending/));
  fireEvent.click(within(card2).getByText(/Emberbrand Signet — Ember Pulse/));

  const select1 = within(card1).getByLabelText('Saved ability version');
  const select2 = within(card2).getByLabelText('Saved ability version');

  const options1 = Array.from(select1.querySelectorAll('option')).map(o => o.value);
  expect(options1).toContain(actionId(entry.definitionRef));
  expect(options1).not.toContain(actionId(entry2.definitionRef));

  const options2 = Array.from(select2.querySelectorAll('option')).map(o => o.value);
  expect(options2).toContain(actionId(entry2.definitionRef));
  expect(options2).not.toContain(actionId(entry.definitionRef));

  fireEvent.change(select2, { target: { value: actionId(entry2.definitionRef) } });
  fireEvent.click(within(card2).getByRole('button', { name: 'Use item ability' }));

  expect(service.routeSpellCast).toHaveBeenCalledTimes(1);
  expect(service.routeSpellCast).toHaveBeenCalledWith(
    { id: actionId(entry2.definitionRef) },
    {
      producer: 'item: Emberbrand Signet',
      itemId: 'ring-copy-2',
      itemGrant: buildItemGrantForEquipped(ring2Item, 'ring2')
    }
  );
});

test('unsupported, unadmitted, and refused routes stay blocked without bypassing admission', () => {
  const unsuppAssoc = newItemAbility('unsupported-def');
  unsuppAssoc.record.authoredDraft.effectTypes.push('debuff');
  unsuppAssoc.record.effectTypes.push('debuff');
  unsuppAssoc.record.authoredDraft.debuffConfig = unsuppAssoc.record.debuffConfig = { enabled: true, custom: { keep: 'all' } };
  const unsuppItem = { ...AMULET, id: 'unsupp-item', name: 'Curious Relic', isEquipped: true, authoredAbility: unsuppAssoc };

  const unadmittedAssoc = editItemAbility(newItemAbility(DEF2), values2);
  const unadmittedItem = { ...AMULET, id: 'unadmitted-item', name: 'Silent Bell', type: 'accessory', subtype: 'RING', slots: ['ring'], isEquipped: true, authoredAbility: unadmittedAssoc };

  service.useSpellConsequenceStore.setState({ authoredRoomId: ROOM, authoredEntries: [entry] });
  useInventoryStore.setState({ items: [] });
  useCharacterStore.setState({
    equipment: { ...useCharacterStore.getState().equipment, neck: unsuppItem, ring1: unadmittedItem }
  });

  render(<InventoryWindow />);
  expect(cards()).toHaveLength(2);

  const unsuppCard = screen.getByText(/Curious Relic —/).closest('details');
  fireEvent.click(within(unsuppCard).getByText(/Curious Relic —/));
  expect(within(unsuppCard).getByText(/Unsupported\/manual/)).toBeInTheDocument();
  expect(within(unsuppCard).queryByLabelText('Saved ability version')).toBeNull();
  expect(within(unsuppCard).queryByRole('button', { name: 'Use item ability' })).toBeNull();

  const unadmittedCard = screen.getByText(/Silent Bell —/).closest('details');
  fireEvent.click(within(unadmittedCard).getByText(/Silent Bell —/));
  expect(within(unadmittedCard).getByText(/Not loaded or changed since admission/)).toBeInTheDocument();
  expect(within(unadmittedCard).queryByRole('button', { name: 'Use item ability' })).toBeNull();

  service.routeSpellCast.mockReturnValueOnce(false);
  const admittedItem = { ...AMULET, id: 'admitted-item', isEquipped: true };
  useCharacterStore.setState({
    equipment: { ...useCharacterStore.getState().equipment, neck: admittedItem, ring1: null }
  });

  cleanup();
  render(<InventoryWindow />);
  useFromCard('Ward Amulet');
  expect(service.routeSpellCast).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('status')).toHaveTextContent(
    /Unavailable for your current owner PC\/class binding or item eligibility\. Select your primary attachment and check admission\. Nothing was spent\./
  );
});

test('A28 ItemWizard -> addItemFromLibrary -> Equip to Ring 1 -> Use -> Unequip end-to-end UI flow', () => {
  const onComplete = jest.fn();
  render(
    <ItemWizard
      onComplete={onComplete}
      initialData={{
        id: 'tmpl-emberbrand-signet',
        name: 'Emberbrand Signet',
        type: 'accessory',
        subtype: 'RING',
        slots: ['ring'],
        authoredAbility: association2
      }}
      isEditing
    />
  );
  fireEvent.click(screen.getByRole('button', { name: /Appearance/ }));
  fireEvent.click(screen.getByRole('button', { name: /Create Item|Save|Update/ }));
  expect(onComplete).toHaveBeenCalledTimes(1);
  const authoredTemplate = onComplete.mock.calls[0][0];
  cleanup();

  service.useSpellConsequenceStore.setState({ authoredRoomId: ROOM, authoredEntries: [entry2] });
  useInventoryStore.setState({ items: [] });
  act(() => {
    useInventoryStore.getState().addItemFromLibrary(authoredTemplate, { quantity: 1 });
  });
  const ownedCopy = useInventoryStore.getState().items[0];
  expect(ownedCopy.stackable).toBe(false);
  expect(ownedCopy.originalItemStoreId).toBe(authoredTemplate.id);

  render(<InventoryWindow />);
  const cardBeforeEquip = screen.getByText(/Emberbrand Signet — Ember Pulse/).closest('details');
  fireEvent.click(within(cardBeforeEquip).getByText(/Emberbrand Signet — Ember Pulse/));
  expect(within(cardBeforeEquip).getByText(/Equip this item to grant access to its ability/)).toBeInTheDocument();

  act(() => {
    const res = useCharacterStore.getState().equipItem(ownedCopy, 'ring1');
    expect(res.success).toBe(true);
    useInventoryStore.getState().removeItem(ownedCopy.id);
  });

  useFromCard('Emberbrand Signet', entry2);
  expect(service.routeSpellCast).toHaveBeenCalledTimes(1);
  const worn = useCharacterStore.getState().equipment.ring1;
  expect(service.routeSpellCast).toHaveBeenCalledWith(
    { id: actionId(entry2.definitionRef) },
    {
      producer: 'item: Emberbrand Signet',
      itemId: ownedCopy.id,
      itemGrant: buildItemGrantForEquipped(worn, 'ring1')
    }
  );

  act(() => {
    const back = useCharacterStore.getState().unequipItem('ring1');
    useInventoryStore.getState().addItem(back);
  });
  expect(within(screen.getByText(/Emberbrand Signet — Ember Pulse/).closest('details')).queryByRole('button', { name: 'Use item ability' })).toBeNull();
});
