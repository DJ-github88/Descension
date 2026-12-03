import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';

import spellDisplayNamesData from '../../data/spellDisplayNames.json';
import {
  SPELL_DISPLAY_NAME_TABLE,
  getSpellDisplayEntry,
  getSpellDisplayName,
  matchesSpellDisplaySearch,
  getSpellLegacyName
} from '../spellDisplayNames';
import { CLASS_DATA_MAP } from '../../data/classSpellGenerator';
import { ARCANONEER_DATA } from '../../data/classes/arcanoneerData';
import { CANONICAL_30_CLASSES, getCatalogEntryForClass } from '../../services/classResourceRuntime';
import {
  resolveOriginalSpell,
  supportSpell,
  recordRoll,
  buildApproval,
  definitionHash,
  sha256Hex
} from '../../services/spellConsequence';
import { resolveSpellMapEffect } from '../../data/spellMapEffects';
import { buildFeed } from '../../services/acceptedResultFeed';
import { searchSpells, sortSpells } from '../../components/spellcrafting-wizard/core/utils/libraryManager';
import CompactSpellCard from '../../components/spellcrafting-wizard/components/common/CompactSpellCard';
import SpellCardHeader from '../../components/spellcrafting-wizard/components/common/SpellCardHeader';
import p9Definitions from '../../../../server/shared/data/p9AbilityDefinitions.json';
import catalogueProfiles from '../../data/catalogueAbilityProfiles.json';
import classEffectProfiles from '../../data/classEffectProfiles.json';

jest.mock('../../store/itemStore', () => {
  const state = { items: [] };
  const hook = sel => (sel ? sel(state) : state);
  hook.getState = () => state;
  return { __esModule: true, default: hook };
});

jest.mock('../../store/inventoryStore', () => {
  const state = { items: [] };
  const hook = sel => (sel ? sel(state) : state);
  hook.getState = () => state;
  return { __esModule: true, default: hook };
});

jest.mock('../../store/characterStore', () => {
  const state = { class: 'Arcanoneer', stats: { intelligence: 16 }, equipment: {} };
  const hook = sel => (sel ? sel(state) : state);
  hook.getState = () => state;
  return { __esModule: true, default: hook };
});

const CANONICAL_CLASS_NAMES = CANONICAL_30_CLASSES.map(c => getCatalogEntryForClass(c)?.className).filter(Boolean);

function canonicalStringify(value) {
  const sort = val => (
    Array.isArray(val)
      ? val.map(sort)
      : val && typeof val === 'object'
        ? Object.fromEntries(Object.keys(val).sort().map(k => [k, sort(val[k])]))
        : val
  );
  return JSON.stringify(sort(value));
}

describe('spellDisplayNames reconciled display layer', () => {
  test('every reconciled entry resolves to an official spell or matrix entry with matching legacyName and 0 cross-class collisions', () => {
    const entries = Object.entries(SPELL_DISPLAY_NAME_TABLE);
    expect(entries).toHaveLength(24);
    expect(entries.length).toBe(Object.keys(spellDisplayNamesData.byDefinitionId).length);

    const canonicalById = new Map();
    const allOfficialNames = new Map();

    expect(CANONICAL_CLASS_NAMES).toHaveLength(30);

    for (const className of CANONICAL_CLASS_NAMES) {
      const classData = CLASS_DATA_MAP[className];
      const spells = classData?.spells || classData?.exampleSpells || [];
      for (const spell of spells) {
        if (!spell?.id || !spell?.name) continue;
        canonicalById.set(spell.id, spell);
        const key = spell.name.toLowerCase();
        if (!allOfficialNames.has(key)) allOfficialNames.set(key, []);
        allOfficialNames.get(key).push(spell.id);
      }
    }
    for (const matrixEntry of ARCANONEER_DATA.combinationMatrix?.entries || []) {
      canonicalById.set(matrixEntry.id, matrixEntry);
      const key = matrixEntry.name.toLowerCase();
      if (!allOfficialNames.has(key)) allOfficialNames.set(key, []);
      allOfficialNames.get(key).push(matrixEntry.id);
    }

    const pinnedIds = new Set([
      ...(p9Definitions.entries || []).map(e => e.definitionId),
      ...(catalogueProfiles.profiles || []).map(p => p.spellId),
      ...(classEffectProfiles.profiles || []).map(p => p.spellId)
    ]);

    for (const [defId, entry] of entries) {
      expect(pinnedIds.has(defId)).toBe(false);
      const rawRecord = canonicalById.get(defId);
      expect(rawRecord).toBeDefined();
      expect(rawRecord.name).toBe(entry.legacyName);
      expect(entry.displayName).toBeTruthy();
      expect(entry.displayName).not.toBe(entry.legacyName);

      // Must not collide with any other official spell across the 30 classes + matrix
      const collisions = (allOfficialNames.get(entry.displayName.toLowerCase()) || []).filter(id => id !== defId);
      expect(collisions).toEqual([]);
    }
  });

  test('all 7 published definition hashes and raw canonical names remain 100% intact', () => {
    for (const entry of p9Definitions.entries) {
      const className = entry.classId.charAt(0).toUpperCase() + entry.classId.slice(1);
      const raw = resolveOriginalSpell(className, entry.definitionId);
      expect(raw).not.toBeNull();
      expect(raw.name).toBe(entry.name);
      expect(definitionHash(raw)).toBe(entry.definitionHash);
      expect(sha256Hex(canonicalStringify(raw))).toBe(entry.recordHash);
    }

    expect(p9Definitions.entries.find(e => e.definitionId === 'arc_spark_bolt').definitionHash)
      .toBe('p9-spell:v1/599898d64f316c34af68f1e94fa0aa4aa5c8c6f30ad1483eaf16eda444f243ca');

    for (const profile of catalogueProfiles.profiles) {
      const className = profile.classId.charAt(0).toUpperCase() + profile.classId.slice(1);
      const raw = resolveOriginalSpell(className, profile.spellId);
      expect(raw).not.toBeNull();
      expect(raw.name).toBe(profile.name);
      expect(sha256Hex(canonicalStringify(raw))).toBe(profile.recordHash);
    }

    for (const profile of classEffectProfiles.profiles) {
      const className = profile.classId.charAt(0).toUpperCase() + profile.classId.slice(1);
      const raw = resolveOriginalSpell(className, profile.spellId);
      expect(raw).not.toBeNull();
      expect(raw.name).toBe(profile.name);
      expect(sha256Hex(canonicalStringify(raw))).toBe(profile.recordHash);
    }
  });

  test('older saved reconciled spell renders current canon name, matches both queries, and preserves custom Wizard edits', () => {
    const olderSavedSlot = {
      id: 'pb_necrotic_burst',
      name: 'Necrotic Burst',
      level: 4,
      spellType: 'ACTION',
      description: 'Detonate the blighted decay in a host.'
    };
    const untouchedSibling = {
      id: 'pb_virulent_spores',
      name: 'Virulent Spores',
      level: 1,
      spellType: 'ACTION',
      description: 'Scatter blight spores.'
    };

    expect(getSpellDisplayName(olderSavedSlot)).toBe('Blight Burst');
    expect(getSpellLegacyName('pb_necrotic_burst')).toBe('Necrotic Burst');
    expect(olderSavedSlot.name).toBe('Necrotic Burst');

    expect(matchesSpellDisplaySearch(olderSavedSlot, 'necrotic burst')).toBe(true);
    expect(matchesSpellDisplaySearch(olderSavedSlot, 'blight burst')).toBe(true);
    expect(searchSpells({ spells: [olderSavedSlot, untouchedSibling] }, 'blight burst')).toEqual([olderSavedSlot]);
    expect(searchSpells({ spells: [olderSavedSlot, untouchedSibling] }, 'necrotic burst')).toEqual([olderSavedSlot]);

    const sorted = sortSpells([untouchedSibling, olderSavedSlot], { field: 'name', direction: 'asc' });
    expect(sorted.map(s => s.id)).toEqual(['pb_necrotic_burst', 'pb_virulent_spores']);

    const customWizardCopy = {
      id: 'pb_necrotic_burst',
      name: "Vespera's Custom Burst"
    };
    expect(getSpellDisplayName(customWizardCopy)).toBe("Vespera's Custom Burst");
    expect(getSpellDisplayEntry({ catalogueSource: { recordId: 'arc_divine_healing' } })?.displayName).toBe('Sacred Ward');
    expect(getSpellDisplayEntry('catalogue-warden_glaive_storm')?.displayName).toBe('Glaive Storm');
  });

  test('older saved P9 arc_spark_bolt opens, casts with identical hash, keeps map effect by definitionId, and supports display override', () => {
    const room = 'room-compat-1';
    const map = 'map-compat-1';
    const pcRef = {
      kind: 'character',
      roomId: room,
      mapId: map,
      tokenId: 'pc-1',
      instanceId: 'inc-pc-1',
      ownerUid: 'owner-1',
      characterId: 'ilse'
    };
    const foeRef = {
      kind: 'creature',
      roomId: room,
      mapId: map,
      tokenId: 'foe-1',
      instanceId: 'inc-foe-1'
    };
    const tokens = [
      {
        id: 'pc-1',
        mapId: map,
        ownerUserId: 'owner-1',
        character: {
          id: 'ilse',
          name: 'Ilse',
          health: { current: 24, max: 30 },
          mana: { current: 12, max: 30 },
          actionPoints: { current: 3, max: 4 },
          tempHealth: 0,
          tempMana: 0,
          tempActionPoints: 0
        },
        state: { actorContract: { version: 1, ...pcRef, revision: 1, primary: true } }
      },
      {
        id: 'foe-1',
        mapId: map,
        state: {
          currentHp: 40,
          maxHp: 40,
          tempHealth: 0,
          actorContract: { version: 1, ...foeRef, revision: 1 }
        }
      }
    ];
    const olderSavedArcSlot = {
      type: 'spell',
      id: 'arc_spark_bolt',
      name: 'Marrow-Piercing Slug'
    };
    const arcanoneer = {
      class: 'Arcanoneer',
      classResource: { type: 'elementalSpheres', spheres: ['arcane', 'arcane'] },
      stats: { strength: 10, agility: 11, constitution: 12, intelligence: 16, spirit: 12, charisma: 10 }
    };

    const support = supportSpell(olderSavedArcSlot, arcanoneer);
    expect(support.supported).toBe(true);
    expect(support.definitionId).toBe('arc_spark_bolt');
    expect(support.name).toBe('Marrow-Piercing Slug');
    expect(support.definitionHash).toBe('p9-spell:v1/599898d64f316c34af68f1e94fa0aa4aa5c8c6f30ad1483eaf16eda444f243ca');

    const roll = recordRoll('physical', support.reading, [[5]]);
    const approval = buildApproval({
      support,
      tokens,
      sourceRef: pcRef,
      targetRef: foeRef,
      roomId: room,
      mapId: map,
      actionEpoch: 'epoch-1',
      baseCommitSequence: 1,
      roll,
      approvalId: '00000000-0000-4000-8000-000000000042'
    });
    expect(approval.spell.definitionId).toBe('arc_spark_bolt');
    expect(approval.spell.name).toBe('Marrow-Piercing Slug');
    expect(approval.spell.definitionHash).toBe(support.definitionHash);

    // Simulate future creator approval of Focal Bolt display override without altering hash or effect attachment
    const previewOverride = {
      arc_spark_bolt: {
        displayName: 'Focal Bolt',
        legacyName: 'Marrow-Piercing Slug'
      }
    };
    expect(getSpellDisplayName(approval.spell, '', previewOverride)).toBe('Focal Bolt');

    const receiptWithNewName = {
      version: 1,
      roomId: room,
      commandId: 'cmd-compat-1',
      source: pcRef,
      target: foeRef,
      adjudication: {
        definitionId: 'arc_spark_bolt',
        definitionVersionOrHash: support.definitionHash,
        chosenResult: JSON.stringify({
          capability: 'p9-spell:v1',
          spellName: 'Marrow-Piercing Slug',
          kind: 'damage'
        })
      },
      actors: [
        { ref: pcRef, beforeRevision: 1, finalResources: { hp: { current: 24, temp: 0 }, mana: { current: 8, temp: 0 }, ap: { current: 2, temp: 0 } } },
        { ref: foeRef, beforeRevision: 1, finalResources: { hp: { current: 31, temp: 0 } } }
      ]
    };
    const resolvedEffect = resolveSpellMapEffect(receiptWithNewName);
    expect(resolvedEffect).toMatchObject({ id: 'arcane-impact-burst', kind: 'burst' });
  });

  test('UI card and combat feed render reconciled display name without mutating stored record', () => {
    const legacySpell = {
      id: 'pb_necrotic_burst',
      name: 'Necrotic Burst',
      level: 4,
      spellType: 'ACTION',
      effectTypes: ['damage'],
      damageConfig: { damageTypes: ['blight'], formula: '4d6' }
    };

    const noop = () => {};
    render(
      <>
        <CompactSpellCard
          spell={legacySpell}
          isSelected={false}
          isDraggable={false}
          className=""
          getRarityClass={() => 'common'}
          getSpellIcon={() => '/assets/icons/abilities/Necrotic/Necrotic Wither.png'}
          handleClick={noop}
          handleKeyDown={noop}
          handleDragStart={noop}
          handleMouseEnter={noop}
          handleMouseMove={noop}
          handleMouseLeave={noop}
          showTooltip={false}
        />
        <SpellCardHeader
          spell={legacySpell}
          variant="library"
          getSpellIcon={() => '/assets/icons/abilities/Necrotic/Necrotic Wither.png'}
          formatCastTime={() => '1 AP'}
          formatRange={() => '45 ft'}
          formatTargetingType={() => 'Area'}
          formatPropagation={() => null}
          formatTypeSpecificBullets={() => []}
          formatResourceCosts={() => '1 AP'}
          formatSpellComponents={() => []}
          getDamageTypes={() => ['blight']}
        />
      </>
    );

    expect(screen.getAllByText('Blight Burst')).toHaveLength(2);
    expect(screen.queryByText('Necrotic Burst')).toBeNull();
    expect(legacySpell.name).toBe('Necrotic Burst');

    const room = 'room-feed-1';
    const map = 'map-feed-1';
    const pcRef = { kind: 'character', roomId: room, mapId: map, tokenId: 'pc', instanceId: 'i-pc', ownerUid: 'u1', characterId: 'c1' };
    const foeRef = { kind: 'creature', roomId: room, mapId: map, tokenId: 'foe', instanceId: 'i-foe' };
    const before = {
      [`character|${room}|${map}|pc|i-pc`]: { revision: 1, name: 'Vespera', pools: { hp: { current: 30, temp: 0 }, mana: { current: 20, temp: 0 }, ap: { current: 4, temp: 0 } } },
      [`creature|${room}|${map}|foe|i-foe`]: { revision: 1, name: 'Bog Stalker', pools: { hp: { current: 40, temp: 0 }, mana: { current: 0, temp: 0 }, ap: { current: 3, temp: 0 } } }
    };
    const feed = buildFeed({
      result: {
        success: true,
        receipt: {
          version: 1,
          roomId: room,
          commandId: 'cmd-feed-1',
          commitSequence: 2,
          source: pcRef,
          target: foeRef,
          adjudication: {
            definitionId: 'pb_necrotic_burst',
            definitionVersionOrHash: 'authored-immediate:v1/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
            chosenResult: JSON.stringify({ spellName: 'Necrotic Burst', kind: 'damage' })
          },
          actors: [
            { ref: pcRef, beforeRevision: 1, finalResources: { hp: { current: 30, temp: 0 }, mana: { current: 11, temp: 0 }, ap: { current: 3, temp: 0 } } },
            { ref: foeRef, beforeRevision: 1, finalResources: { hp: { current: 28, temp: 0 }, mana: { current: 0, temp: 0 }, ap: { current: 3, temp: 0 } } }
          ]
        }
      },
      before,
      viewer: { reportable: () => true, rendered: () => true },
      live: true
    });

    expect(feed.narration.text).toContain('Blight Burst');
    expect(feed.narration.text).not.toContain('Necrotic Burst');
  });
});
