# Mythrill A34 — Shared Class Resource Adapter & Wizard Interface (`class-resource-adapter:v1`)

Published for **A35–A37** class resource implementation tracks.

## 1. Purpose & Authority Boundary

A34 establishes one shared runtime (`vtt-react/src/services/classResourceRuntime.js`, mirrored to `server/shared/services/classResourceRuntime.js`) and one Wizard integration contract (`vtt-react/src/services/classResourceWizardInterface.js`, mirrored to `server/shared/services/classResourceWizardInterface.js`) across all **30 canonical classes**.

- **Signed ground-truth paths (4):**
  1. `hunterFlow` (`hunter`) — Checkpoint 25 Flow `1..4`, Quick Draw 2d6 check, non-reduction events, encounter-end reset to `1`.
  2. `devotionGauge` (`martyr`) — Devotion tiers `0..6`, damage bank `0..150`, spend/restore/bonus ledger, owner-private internals.
  3. `musicalNotes` (`minstrel`) — 7-pitch bank (`I..VII`, `0..5` per pitch, `35` max), out-of-combat decay, owner-private pitch counts.
  4. `elementalSpheres` (`arcanoneer`) — 8-element sphere bank (cap `12`), spend/gain/rolled events, public spheres array.
- **Fail-closed default for the remaining 26 classes:** All 30 classes are present in `CLASS_RESOURCE_CATALOG` and visible in the Wizard Step 5/7 integration interface, with `signed: false` until A35–A37 registers and signs their adapters. Any attempt to execute, sync, earn, or recover an unsigned domain fails closed with `unsupported_class_payment`.

---

## 2. Adapter Contract (`class-resource-adapter:v1`)

Register a class adapter via `registerClassResourceAdapter(adapter)` in `classResourceRuntime.js`.

Required adapter fields and methods:
- `domain` (`string`): canonical server/client class payment domain (e.g. `'timeShardsStrain'`).
- `classId` (`string`): canonical class ID from `CANONICAL_30_CLASSES`.
- `label` (`string`): human-readable resource name.
- `signed` (`boolean`) and `approvalRef` (`string`, required when `signed === true`).
- `allowClientSync` (`boolean`): `true` if owner `mode: 'sync'` is permitted, `false` if room-authoritative only (like `hunterFlow`).
- `autoResetOnEncounterEnd` (`boolean`): `true` if `combat_ended` / `combat_started` resets the resource via `evaluateRecoveryEvent(..., { boundary: 'encounter_end' })`.
- `privacy`: `{ ledgerVisibility: 'public' | 'owner-private', privateKeys: string[], publicKeys: string[] }`.
- `validateState(value)`: validates strict JSON shape and throws `{ code: 'invalid_class_payment' }` on mismatch.
- `validatePrice(price)`: validates cast price shape and throws `{ code: 'invalid_class_payment' }` on mismatch.
- `evaluateCast({ before, price, strictCapacity, castInput, roll, hit })`: **single shared calculation** used by both client preview (`spellConsequence.js`) and server settlement (`spellPayments.js`). Returns `{ ok, affordable, before, after, price, castEffect, disclosure, code?, reason? }`.
- `evaluateEarningEvent({ before, event })`: deterministic earning/non-reduction transition enforcing caps and floors. Returns `{ ok, changed, before, after, capped?, reason? }`.
- `evaluateRecoveryEvent({ before, recovery })`: deterministic rest/decay/encounter-end recovery transition. Returns `{ ok, changed, before, after }`.
- `canApplyEvent({ isGM, uid, ownerUid, event })` / `canApplyRecovery({ isGM, uid, ownerUid, recovery })`: authorization predicate.
- `publicValue(value)`: returns strictly public fields only (never private ledger internals).
- `mirrorToCharacterResource(token, value)`: projects committed state onto `token.character.classResource` for server state.
- `formatPriceNote(payment)` / `describeState(value, { viewer })`: player and GM cost disclosure formatting.

---

## 3. Authoritative Earning & Recovery Settlement (Idempotency)

Earning events (`mode: 'event'`) and recovery transitions (`mode: 'recovery'`) execute through `actor_consequence` and `actorConsequences.stage`:

- Every submission carries a `commandId` (UUID), `actionEpoch`, `baseCommitSequence`, and `expectedRevision` (CAS).
- Repeating the same `commandId` with identical bytes returns the original committed `receipt` via `knownReceipt` without re-applying the earn or recovery.
- Reusing a `commandId` with different bytes fails with `command_id_conflict`.
- Stale actor revision fails with `stale_actor_revision`; stale `before` class home fails with `stale_class_state`.
- Pending spell approvals block concurrent `event`/`recovery` mutations (`class_payment_pending`).

### DTO Shapes

```js
// Earning Event (mode: 'event')
{
  ref: pcRef,
  expectedRevision: rev,
  classPayment: {
    mode: 'event',
    domain: 'devotionGauge',
    event: { kind: 'damage_taken', amount: 20 },
    before: currentHomeValue, // or null if adapter defines defaultHome()
    after: evaluated.after
  }
}

// Recovery Event (mode: 'recovery')
{
  ref: pcRef,
  expectedRevision: rev,
  classPayment: {
    mode: 'recovery',
    domain: 'hunterFlow',
    recovery: { boundary: 'encounter_end' },
    before: currentHomeValue, // or null if adapter defines defaultHome()
    after: evaluated.after
  }
}
```

---

## 4. Wizard Integration Interface (`class-resource-wizard:v1`)

`classResourceWizardInterface.js` exposes:
- `getStep5Descriptors({ activeClassId, mechanicsConfig, selectedResources })`
- `getStep7Descriptors({ activeClassId, mechanicsConfig, resourceCost })`
- `extractWizardClassResourceConfig(draft)`
- `buildWizardClassResourceDisclosure(draft, { classId })`
- `normalizeStep5ClassResourcePatch(classId, inputs)`
- `normalizeStep7ClassResourcePatch(classId, inputs)`

Generic Step 5 (`Step5Resources.jsx`) and Step 7 (`Step7Mechanics.jsx`) render controls directly from these descriptors without per-class JSX forks.

---

## 5. Privacy Rules for Individual Class Ledgers

- Outbound room projections (`roomAccessService.projectCharacterForClient`, `projectTokenForClient`, `actorConsequences.publicReceipt`, `spellPayments.gmProjection`) **must never expose** `privateKeys` of any `owner-private` ledger:
  - **Martyr (`devotionGauge`)**: `damage`, `earnedLevels`, `spentLevels`, `bonusLevels` are stripped from GM/observer views; only `{ type: 'devotionGauge', current, max: 6 }` crosses the room boundary.
  - **Minstrel (`musicalNotes`)**: `notes` (7-pitch counts) is stripped; only `{ type: 'musicalNotes', current, max: 35 }` crosses the room boundary.
  - **Hunter (`hunterFlow`)**: `legacyHunterEvidence` and internal `state` are stripped from observers; public projection exposes `{ type: 'hunterFlow', current, min: 1, max: 4, sharedWithCompanion: true }`.
  - **Owner recovery (`actor_recovery`)**: remains the sole owner-private channel returning the full committed token state.

---

## 6. Checklist for A35–A37 Tracks

1. Implement the class's pure adapter object conforming to `class-resource-adapter:v1` (`validateState`, `validatePrice`, `evaluateCast`, `evaluateEarningEvent`, `evaluateRecoveryEvent`, `publicValue`, `mirrorToCharacterResource`, `formatPriceNote`, `describeState`, `privacy`).
2. Set `signed: true` with a recorded `approvalRef` in `classResourceRuntime.js` (and register via `registerClassResourceAdapter` or built-in list) and update its entry in `CLASS_RESOURCE_CATALOG`.
3. Run `cd server && npm run sync:shared` and verify `sharedModulesSync.test.js` passes.
4. Add production server tests for cast preview=settlement parity, earning/recovery idempotency, and GM/observer privacy redaction.
