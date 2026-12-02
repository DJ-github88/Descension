# MYTHRILL B42 — Private Inventory Holdings & Spell Component Interface (`spell-components:v1`, `private-inventory-holdings:v1`)

Published early for **DeepSeek Material Editor** and **DeepSeek V/S Check** lanes.

---

## 1. Approved Ruling & Policy Constants

- **Ruling ID:** `INT-40`
- **Approved Mode:** `INT-40=D_MATERIAL_LINKED_ATOMIC`
- **Focus Rule:** `reusable_when_consumeOnCast_false` — a reusable focus must be owned at approval and confirmation, and **stays owned** across casts (`0` consumption).
- **Ingredient Rule:** `consume_in_ap_mana_class_effect_commit_idempotent` — consumed ingredients are checked at approval and confirmation and deducted **atomically in the same server commit** as AP, mana, class payment, and effects, idempotently across retries and server restarts.
- **Shared Policy Module:** `vtt-react/src/services/spellMaterialPolicy.js` (mirrored to `server/shared/services/spellMaterialPolicy.js` via `node server/scripts/sync-shared.js`).

---

## 2. Wizard Draft Input Contract (`resourceCost`) — Material Editor Lane

When authoring a spell in Wizard Step 5 (`resourceCost`), the compiler reads:

- `components` *(optional array)*: unique subset of `['verbal', 'somatic', 'material']`.
- `verbalText`, `somaticText`, `materialText` *(optional strings, max 500 chars)*: tabletop advisory descriptions preserved on draft/card; never auto-consumed.
- Linked materials *(required whenever `'material'` is in `components` or `materialComponents` is non-empty)* — accepted in EITHER form:
  - **Form A (B37 array of IDs + refs):**
    ```js
    resourceCost: {
      actionPoints: 1,
      mana: 4,
      components: ['verbal', 'somatic', 'material'],
      materialComponents: ['38cbeb9d-c200-484a-be14-9338d6158c4c'],
      materialComponentRefs: [
        {
          id: '38cbeb9d-c200-484a-be14-9338d6158c4c',
          definitionId: '38cbeb9d-c200-484a-be14-9338d6158c4c',
          name: 'Sunfire Resin',
          consumeOnCast: true,      // REQUIRED explicit boolean (false = focus, true = ingredient)
          quantityPerCast: 1        // optional integer 1..100 (defaults to 1)
        }
      ]
    }
    ```
  - **Form B (structured entries in `materialComponents`):**
    ```js
    resourceCost: {
      actionPoints: 1,
      mana: 4,
      components: ['material'],
      materialComponents: [
        {
          definitionId: '38cbeb9d-c200-484a-be14-9338d6158c4c', // or `id`
          name: 'Sunfire Resin',
          consumeOnCast: true,
          quantityPerCast: 1
        }
      ]
    }
    ```

### Fail-Closed Validation Rules
1. `definitionId` must be a non-empty, non-whitespace token (`1..128` chars). Matching is **strictly by `definitionId`**, never by item `name`.
2. `consumeOnCast` must be an explicit boolean (`true` = consumed ingredient, `false` = reusable focus). Omitting `consumeOnCast` refuses fail-closed (`material_invalid_spec`).
3. `quantityPerCast` must be a safe integer `1..100` (defaults to `1` if omitted). For reusable focus (`consumeOnCast: false`), `quantityPerCast` is normally `1` (or required owned count `1..100`, never consumed).
4. Max `8` unique linked materials per spell (`MAX_MATERIALS_PER_SPELL = 8`). Duplicate `definitionId` entries refuse (`material_invalid_spec`).
5. Authoring `'material'` with only free-text `materialText` (or whitespace prose) and no linked `definitionId` refuses (`material_unlinked_manual` — spell stays GM-manual).
6. Creature sources never support linked material holdings (`unsupported_source_route`).

---

## 3. Canonical Definition & Descriptor Contract

- **Zero-regression guarantee:** When NO components or materials are authored, `canonicalDefinition.resourceCost` remains strictly `{ actionPoints, mana }` with no extra keys, keeping all existing definition hashes 100% byte-identical.
- When components and/or materials are authored:
  - `canonicalDefinition.resourceCost.components`: canonical ordered array subset of `['verbal', 'somatic', 'material']`.
  - `canonicalDefinition.resourceCost.materials`: array of `{ definitionId, name, consumeOnCast, quantityPerCast }`.
  - `descriptor.price`: `{ ap, mana }`.
  - `descriptor.components`: optional array matching `canonicalDefinition.resourceCost.components`.
  - `descriptor.materials`: optional array matching `canonicalDefinition.resourceCost.materials`.

---

## 4. V/S Check Extension Seam — DeepSeek V/S Lane

Exposed from `spellMaterialPolicy.js` (`vtt-react/src/services/spellMaterialPolicy.js` & `server/shared/services/spellMaterialPolicy.js`):

```js
registerVerbalSomaticChecker(fn)
checkVerbalSomaticRequirements({ components, definition, sourceToken, conditions, stage })
```

- **Default behavior:** Returns `{ ok: true, checked: components.filter(c => c === 'verbal' || c === 'somatic'), advisory: true }`.
- **DeepSeek V/S lane integration:** Register a checker accepting `{ components, definition, sourceToken, conditions, stage }` (`stage`: `'approval' | 'commit'`) and returning:
  - `{ ok: true, checked: [...] }` when V/S requirements are satisfied, or
  - `{ ok: false, code: 'verbal_component_blocked' | 'somatic_component_blocked' | 'component_requirement_unmet', reason: '...' }` to refuse approval/confirmation cleanly with zero spend/effects.
- `installedAuthoredAbilities.checkApproval` invokes `checkVerbalSomaticRequirements` at both `'approval'` and `'commit'` whenever `descriptor.components` is non-empty.

---

## 5. Server-Authoritative Owner-Private Holdings (`private-inventory-holdings:v1`)

- **Storage Home:** `room.gameState.privateHoldings[characterId]`:
  ```json
  {
    "version": 1,
    "characterId": "char-id",
    "ownerUid": "uid",
    "revision": 0,
    "updatedAt": 0,
    "items": [
      {
        "instanceId": "item-copy-uuid",
        "definitionId": "def-uuid",
        "name": "Sunfire Resin",
        "quantity": 2
      }
    ]
  }
  ```
- **Item Definition ID Resolution (`getOwnedItemDefinitionId`):** Resolves `item.definitionId || item.originalItemStoreId || item.originalItemId || item.id`. Never falls back to `item.name`.
- **Focus vs Ingredient Evaluation:**
  - `consumeOnCast: false` (focus): satisfied by matching `definitionId` in `privateHoldings[characterId].items` OR non-broken `token.character.equipment` slots (`sum(quantity) >= quantityPerCast`). **Never mutated/consumed.**
  - `consumeOnCast: true` (ingredient): satisfied by matching `definitionId` stacks in `privateHoldings[characterId].items` (`sum(quantity) >= quantityPerCast`). Deducted deterministically (sorted by `instanceId` ascending), removing stacks that reach `0`.
- **Privacy & Existing H14 Sharing Permissions:**
  - `privateHoldings` is **protected** in `actorConsequences.js` (`PROTECTED`, `authorityMetadataPath`, `preserveImportedActorMetadata`) and **stripped** from `roomAccessService.projectGameStateForClient` (`room_joined`, `request_full_sync`, `actor_snapshot`).
  - **Viewing (`actor_inventory_view`):** `{ roomId, characterId }` -> returns `{ success: true, version, characterId, ownerUid, revision, updatedAt, items, readOnly, sharedWithGm }` ONLY to:
    1. Verified character owner (`readOnly: false, sharedWithGm: false`), or
    2. Current room GM holding an active H14 `room.inventoryShares[characterId]` consent grant (`readOnly: true, sharedWithGm: true`).
    All other callers receive `PRIVATE_DATA_FORBIDDEN`.
  - **Owner Sync (`actor_inventory_sync`):** `{ roomId, characterId, mode: 'replace' | 'add' | 'remove' | 'set_quantity', items?, item?, instanceId?, quantity?, expectedHoldingsRevision?, commandId? }` -> owner-only (verified via `firebaseService.getCharacterOwner(characterId, { fresh: true })`), durably checkpointed, and pushed via `'actor_inventory_updated'` ONLY to owner's entitled sockets and active H14-shared GM (`readOnly: true, sharedWithGm: true`).
  - **Legacy `inventory_update`:** Continues existing owner + H14 GM delivery AND synchronizes `room.gameState.privateHoldings[characterId]` when `inventoryData.items` is an array.
  - **`inventory_share_grant` / `inventory_share_revoke`:** Unchanged H14 endpoints control GM read-only access to `actor_inventory_view` and `actor_inventory_updated`.

---

## 6. Atomic Cast Approval, Confirmation & Idempotency Contract

1. **Approval (`actor_spell_approve`):**
   - Carries optional `materials` array matching `descriptor.materials` by canonical hash.
   - Re-checks `privateHoldings` + `equipment` (`stage: 'approval'`). Refuses immediately with `material_requirement_unmet` (`details: { definitionId, name, required, consumeOnCast }`) if missing/insufficient. The owner reads their own owned quantity through the entitled holdings view; a confirming GM never receives the caster's private count.
   - `gmProjection(entry)` exposes only the spell's required `materials` spec, never the caster's private holdings.
2. **Confirmation (`actor_consequence` -> `spellPayments.bindCommand` -> `actorConsequences.stage`):**
   - Re-checks linked item & current quantity at confirmation (`stage: 'commit'`) across all spell families.
   - If an ingredient (or focus) was removed or dropped below `quantityPerCast` while approval was pending:
     - Refuses with `material_requirement_unmet` (and closes the stale pending approval, emitting `actor_spell_closed` with `code: 'material_requirement_unmet'`).
     - **Zero spend & zero effects:** AP, mana, class payment, HP, conditions, holdings, and receipt ledger remain untouched.
     - Re-adding the ingredient later cannot revive the closed approval (`approval_material_requirement_unmet`).
   - On valid confirmation: `applySpellMaterialCommit` deducts consumed ingredients on `next.privateHoldings[characterId]` **inside the exact same staged checkpoint snapshot** as AP, mana, class payment, and effects, and records `receipt.materialTransaction` in `next.actorConsequences.receipts`.
   - Post-install: pushes `'actor_inventory_updated'` privately to owner + active H14-shared GM.
3. **Public Receipt (`actorConsequences.publicReceipt`):**
   - Strips `receipt.materialTransaction` (internal revisions, stack IDs, and remaining holdings).
   - Emits only `materialsConsumed: [{ definitionId, name, quantity }]` when ingredients were consumed (omitted for focus-only or non-material casts).
4. **Repeat & Restart Idempotency:**
   - Replaying the same `actor_consequence` `commandId` returns the original persisted receipt without re-entering `stage` or deducting holdings again.
   - Replaying or resubmitting the same `approvalId` under a new `commandId` (even after server restart from checkpoint under a new `actionEpoch`) fails with `approval_consumed` via `consumedReceipt(room, approvalId)` persisted in `actorConsequences.receipts`, guaranteeing an ingredient can never be consumed twice.

---

## 7. V/S Lane Implementation Status (2026-11-30)

The approved V/S lane is implemented independently of section 5/6 material holdings/consumption:

- `vtt-react/src/services/spellMaterialPolicy.js` + `server/shared/services/spellMaterialPolicy.js` provide `registerVerbalSomaticChecker` and `checkVerbalSomaticRequirements`.
- `installedAuthoredAbilities.checkApproval` invokes the hook at `stage: 'approval'` and `stage: 'commit'` for every admitted definition with V/S components.
- Silenced → `verbal_component_blocked`; Bound Hands → `somatic_component_blocked`; both → `component_requirement_unmet`. Each result carries an exact `reason`.
- Compiler support is limited to `resourceCost.components: ['verbal' | 'somatic']`; **material** remains fail-closed (`UNSUPPORTED_SHAPE`) until the linked-material owner installs section 5/6. Definitions without components keep their existing canonical bytes and hashes.
- Channeled spells are checked when the channel is initiated (the commit path), not on every later tick.
- Refusals close the stale approval with the V/S code/reason and broadcast it to the owner and GM; no payment, effect, condition, or channel record is staged.

Proof: `server/tests/b42VerbalSomatic.production.test.js` (8 passing). Handoff: `handoff/b42-verbal-somatic-20261130/HANDOFF.md`.
