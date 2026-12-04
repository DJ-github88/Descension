import React, { useEffect, useState } from 'react';
import useGameStore from '../../store/gameStore';
import useCharacterStore from '../../store/characterStore';
import { itemAbilitySupport, projectedItemAbility, matchingItemVersions } from '../../services/itemAuthoredAbility';
import { isEquippableItem, evaluateClientItemAccess } from '../../services/itemAbilityEligibility';
import { getSlotDisplayName } from '../../utils/equipmentUtils';
import { actionId, definitionSummary } from '../../services/authoredAbility';
import { refreshAuthoredAbilities, routeSpellCast, useSpellConsequenceStore } from '../../services/spellConsequenceService';
import AuthoredAdmission from '../spellcrafting-wizard/components/library/AuthoredAdmission';
import './ItemAbility.css';

/** Saved snapshot only; opens the incumbent P9 panel with copy-bound eligibility.
 *  `template` marks an unowned item-library entry: it may be admitted by the GM but never used from here —
 *  use belongs to a concrete owned inventory instance (and equipped copy for equippable items). */
export default function ItemAbilityAccess({ item, template = false }) {
  const roomId = useGameStore(s => s.multiplayerRoom?.id);
  const equipment = useCharacterStore(s => s.equipment);
  const entries = useSpellConsequenceStore(s => s.authoredRoomId === roomId ? s.authoredEntries : null) || [];
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [selected, setSelected] = useState('');
  const association = item?.authoredAbility || null;
  const matches = React.useMemo(
    () => (association ? matchingItemVersions(association, entries, roomId) : []),
    [association, entries, roomId]
  );
  useEffect(() => {
    if (selected && !matches.some(e => !e.revoked && actionId(e.definitionRef) === selected)) {
      setSelected('');
    }
  }, [selected, matches]);
  if (!association) return null;
  const support = itemAbilitySupport(association);
  const projected = !support.ok ? projectedItemAbility(association) : null;
  const equippable = isEquippableItem(item);
  const access = !template
    ? evaluateClientItemAccess({ item, equipment })
    : { eligible: false, mode: equippable ? 'equipped' : 'owned', slot: null, grant: null, code: null, reason: null };
  const locationTag = template
    ? 'Template'
    : equippable
      ? (access.eligible && access.slot ? `Equipped: ${getSlotDisplayName(access.slot)}` : 'Unequipped')
      : 'Owned';
  const activeMatches = matches.filter(e => !e.revoked);
  const matchedDef = activeMatches[0]?.canonicalDefinition || matches[0]?.canonicalDefinition || null;
  const effectiveDef = support.ok ? support.definition : matchedDef;
  const abilityDisplayName = association.record?.name || effectiveDef?.name || projected?.abilityName || association.abilityName || 'preserved ability';
  const abilityStatusText = support.ok
    ? `Supported immediate ${definitionSummary(support.definition)} · ${support.definition.resourceCost.actionPoints} AP / ${support.definition.resourceCost.mana} mana · ${support.definition.targeting.rangeFeet} ft · ${support.definition.targeting.restriction}`
    : effectiveDef
      ? `Supported admitted ${definitionSummary(effectiveDef)} · ${effectiveDef.resourceCost?.actionPoints ?? 0} AP / ${effectiveDef.resourceCost?.mana ?? 0} mana · ${effectiveDef.targeting?.rangeFeet ?? 0} ft · ${effectiveDef.targeting?.restriction ?? 'any'}`
      : projected
        ? `Synced item ability: ${projected.abilityName || projected.definitionId} (${projected.capability}) — refresh or select an admitted version below.`
        : `Unsupported/manual — ${support.reason}`;
  return <details className="item-ability"><summary>{item.customName || item.name} — {abilityDisplayName} <span className="item-ability-location-tag">({locationTag})</span></summary>
    <section aria-label={`Item ability for ${item.name}`}>
      <p>{abilityStatusText}</p>
      <p>{equippable
        ? 'Equipment-granted action tied to this specific item copy. Equip this item to grant access; unequipping removes access and cancels pending confirmation. Admission and owner approval spend nothing; accepted execution pays and applies the admitted result once.'
        : 'Owned-item action tied to this specific item copy. Admission and owner approval spend nothing; accepted execution pays and applies the admitted result once.'}</p>
      {association.librarySpellId && <p>Preserved library snapshot; later library edits or deletion do not replace this content.</p>}
      {support.ok && <AuthoredAdmission spell={association.record} itemGranted={equippable} />}
      {template && <p>Library template. Use this ability from an owned copy in a character inventory; the template itself cannot cast.</p>}
      <button type="button" disabled={busy} onClick={async () => { setBusy(true); try { const r = await refreshAuthoredAbilities(); setMessage(r.success ? 'Admission refreshed. Select an exact saved version below.' : `Admission unavailable (${r.code}).`); } catch (e) { setMessage(e.message); } finally { setBusy(false); } }}>Refresh item ability admission</button>
      {!template && equippable && !access.eligible && <p role="status">{access.reason || 'Equip this item to grant access to its ability.'}</p>}
      {!template && access.eligible && access.mode === 'equipped' && <p>Equipped in {getSlotDisplayName(access.slot)} · tied to this specific item copy.</p>}
      {!template && access.eligible && access.grant && (
        <button
          type="button"
          disabled={busy || (matches.length > 0 && activeMatches.length === 0)}
          onClick={() => {
            const chosenId = selected || (activeMatches.length === 1 ? actionId(activeMatches[0].definitionRef) : access.grant.definitionId);
            window.dispatchEvent(new CustomEvent('mythrill:assign-action-slot', {
              detail: {
                id: chosenId,
                name: abilityDisplayName,
                icon: association.record?.icon || item.icon || null,
                description: association.record?.description || effectiveDef?.description || '',
                itemId: item.id,
                slotName: access.slot,
                itemGrant: access.grant,
                source: 'equipped_item'
              }
            }));
            setMessage(`Added ${association.record?.name || effectiveDef?.name || projected?.abilityName || item.name} to Action Bar.`);
          }}
        >
          Add to Action Bar
        </button>
      )}
      {!template && access.eligible && !matches.length && <p>Not loaded or changed since admission. Refresh; the GM must admit this exact saved definition before use.</p>}
      {!template && access.eligible && !!matches.length && <><label>Saved ability version<select value={selected} onChange={e => setSelected(e.target.value)}><option value="">Choose version and class binding</option>{matches.map(e => <option key={actionId(e.definitionRef)} value={actionId(e.definitionRef)} disabled={e.revoked}>Version {e.definitionRef.definitionVersion} · {e.canonicalDefinition.binding.classId} · {e.revoked ? 'Revoked' : 'Admitted'}</option>)}</select></label>
        <button type="button" disabled={busy || !matches.some(e => !e.revoked && actionId(e.definitionRef) === selected)} onClick={() => {
          const origin = {
            producer: `item: ${item.customName || item.name}`,
            itemId: item.id,
            ...(access.grant ? { itemGrant: access.grant } : {})
          };
          if (!routeSpellCast({ id: selected }, origin)) setMessage('Unavailable for your current owner PC/class binding or item eligibility. Select your primary attachment and check admission. Nothing was spent.');
        }}>Use item ability</button></>}
      {message && <p role="status">{message}</p>}
      <p>Pending, accepted, failed and unknown results appear in the shared ability panel. Closing this item does not discard the original roll or attempt. Check the original request when its outcome is unknown.</p>
    </section>
  </details>;
}