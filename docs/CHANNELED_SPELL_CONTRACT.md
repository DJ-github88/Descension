# Channeled Spell Contract (`authored-channeled:v1`)

Stable wire, persistence, and combat execution contract for Wizard-authored channeled spells in Mythrill VTT (Prism runtime). Other Neon jobs and UI consumers should reuse these exact field names, condition keys, socket events, and receipt structures.

---

## B44 Per-Tick Channel Formulas — Exact Save Format (DeepSeek Editor Lane)

Wizard records using per-tick channel formulas MUST store them in `channelingConfig.perRoundFormulas` identically across the **outer library record**, **`authoredDraft`**, and **`serializedData`**.

```json
"channelingConfig": {
  "type": "channeled",
  "maxDuration": 3,
  "durationUnit": "turns",
  "tickFrequency": "START_OF_TURN",
  "concentrationDC": 12,
  "dcType": "CONSTITUTION",
  "interruptible": true,
  "movementAllowed": false,
  "breakEffect": "none",
  "costValue": 0,
  "costTrigger": "none",
  "perRoundFormulas": {
    "dot_damage": [
      { "round": 1, "formula": "1d4", "description": "Round 1 damage" },
      { "round": 2, "formula": "1d6", "description": "Round 2 damage" },
      { "round": 3, "formula": "2d6+1", "description": "Round 3 damage" }
    ]
  }
}
```

### Exact Save & Validation Rules
1. **Effect Key:**
   - When `effectTypes` is `["damage"]`: canonical key is `"dot_damage"` (compiler also accepts single-key alias `"damage"` when `"dot_damage"` is absent; never both; healing keys refused).
   - When `effectTypes` is `["healing"]`: canonical key is `"hot_healing"` (compiler also accepts single-key alias `"healing"` when `"hot_healing"` is absent; never both; damage keys refused).
   - Exactly one key must be present when `perRoundFormulas` is non-empty.
2. **Array Length:** MUST equal `typeConfig.maxChannelDuration` (`1..10`).
3. **Entry Shape:** Each element at index `i` (`0..maxChannelDuration - 1`) is a plain object with allowed keys `["round", "formula", "description", "areaInfo"]`:
   - `round`: exact integer `i + 1` (strictly 1-indexed sequential `1..maxChannelDuration`).
   - `formula`: compact plain dice notation `NdM`, `NdM+K`, or `NdM-K` with **no whitespace** (`1 <= N <= 50`, `2 <= M <= 100`, `1 <= K <= 10000`, no attribute scaling).
   - `description`: optional string (`<= 300` characters).
   - `areaInfo`: omitted or `null` (any non-null value is refused).
4. **Tick 1 Agreement:** `damageConfig.formula` (or `healingConfig.formula`) MUST equal Tick 1's formula (`perRoundFormulas[key][0].formula`) so Step 3, card headers, and Tick 1 never disagree.
5. **Flat Channels Unchanged:** Omitting `perRoundFormulas` or setting `perRoundFormulas: {}` preserves flat single-formula channeled spells byte-identically (`tickEffect.formulas` omitted).

### Step 8 Editor Behavior (this lane)
- Approved single-effect damage or healing channels render exactly one input per scheduled tick (`Tick 1..maxChannelDuration`).
- The editor writes only the canonical key (`dot_damage` / `hot_healing`) with sequential `round` values; aliases are normalized on edit.
- Editing Tick 1 updates `damageConfig.formula` / `healingConfig.formula`; editing that effect formula rewrites Tick 1, so the two never disagree.
- Duration changes trim or extend the sequence to exactly the authored duration, preserving authored values and filling new ticks with the last authored formula.
- Opening a flat record never creates `perRoundFormulas`; the sequence appears only after an explicit tick edit or a duration change on an already-authored sequence.

---

## 1. Capability Identity & Hash Domain
- **Capability ID:** `authored-channeled:v1`
- **Schema Version:** `10`
- **Compiler Version:** `p14-channeled-1`
- **Canonical Hash Domain:** `mythrill:authored-channeled:v1\n` + `stableStringify(canonicalDefinition)`
- **Condition Origin:** `shared-condition:channeled-tick:v1` (`conditionKey: 'channeled-tick'`, `source: 'authored-effect:channeled'`)

---

## 2. Wizard & Library Record Fields
Saved library records store both top-level presentation fields and `authoredDraft` (+ regenerated `serializedData` JSON) with matching executable sections and preserved `authoredDefinitionId` (UUID):

- **`spellType`:** `'CHANNELED'`
- **`typeConfig`:**
  - `maxChannelDuration`: integer `1..10` (total number of scheduled ticks = channel lifetime in caster turns)
  - `durationUnit`: `'TURNS'`
  - `tickFrequency`: `'START_OF_TURN' | 'END_OF_TURN'`
  - `interruptible`: `true` (default/settled)
  - `movementAllowed`: `false` (default/settled)
  - `breakEffect`: `'none'` (default/settled)
  - `concentrationDC` (optional integer `5..20`) & `dcType` (optional `'CONSTITUTION' | 'STRENGTH' | 'AGILITY' | 'INTELLIGENCE' | 'SPIRIT' | 'CHARISMA'`; both must be present together or both omitted)
  - `school`, `icon`, `tags`, `element` (no `secondaryElement`, non-zero `castTime` disallowed)
- **`channelingConfig`** (optional/when Step 8 visited — must agree with `typeConfig` and carry zero per-tick sustain cost):
  - `type`: `'channeled' | 'sustained' | 'drain'`
  - `maxDuration`: matches `typeConfig.maxChannelDuration`
  - `durationUnit`: `'turns' | 'TURNS'`
  - `tickFrequency`: matches `typeConfig.tickFrequency`
  - `concentrationDC` / `dcType` (if set, must match `typeConfig`)
  - `interruptible`: `true`, `movementAllowed`: `false`, `breakEffect`: `'none'`
  - `costValue`: `0` (or omitted), `costTrigger`: `'none'` (or omitted), optional `perRoundFormulas` (see B44 exact save format above; omit or `{}` for flat ticks)
- **`effectTypes`:** strictly `['damage']` OR `['healing']` (`effectsMap` agrees)
  - `damageConfig`: `damageType: 'direct'`, `resolution: 'DICE'`, `formula`: plain `NdM` or `NdM±K`, `elementType` / single `damageTypes` element in `sharedConditionProfile.PERIODIC.damageTypes`, `hasDotEffect: false`, `canCrit: false`, `savingThrow: false`
  - OR `healingConfig`: `healingType: 'direct'`, `resolution: 'DICE'`, `formula`: plain `NdM` or `NdM±K`, `hasHotEffect: false`, `hasShieldEffect: false`, `canCrit: false`, `savingThrow: false`
- **`targetingConfig`:**
  - `targetingType`: `'single'`, `maxTargets`: `1`
  - `rangeType`: `'ranged' | 'melee' | 'touch'`
  - `rangeDistance`: integer `1..300` (feet)
  - `targetRestrictions`: `['enemy'] | ['ally'] | ['any']` (one creature restriction; `'self'` disallowed)
  - `selectionMethod` / `targetSelectionMethod`: `'manual'` (or omitted)
  - `movementBehavior`: `'static'` (or omitted)
- **`resourceCost`:** upfront payment at channel start (`actionPoints`: `0..20`, `mana`: `0..10000`, temp pools count first; no components or formulas).

---

## 3. Compiled Definition Schema (`schemaVersion: 10`)
Produced by `authoredAbility.definitionFromWizard` and admitted by `installedDefinitionRegistry.compileDefinition`:

```json
{
  "schemaVersion": 10,
  "capability": "authored-channeled:v1",
  "scope": { "roomId": "<roomId>" },
  "definitionId": "<uuid>",
  "definitionVersion": 1,
  "name": "<spell name>",
  "description": "<description>",
  "binding": { "rulesetId": "prism", "rulesetVersion": "cr-a1a-pilot-1", "classId": "<classId>" },
  "spellType": "CHANNELED",
  "targeting": { "kind": "single", "maxTargets": 1, "rangeFeet": 30, "restriction": "enemy" },
  "resourceCost": { "actionPoints": 2, "mana": 10 },
  "tickEffect": { "kind": "damage", "formula": "1d4", "formulas": ["1d4", "1d6", "2d6+1"], "damageTypes": ["arcane"] },
  "channel": {
    "maxChannelDuration": 3,
    "durationUnit": "TURNS",
    "tickFrequency": "START_OF_TURN",
    "timing": "authored-caster-start-count",
    "occurrences": 3,
    "rangeFeet": 30,
    "interruptible": true,
    "movementAllowed": false,
    "breakEffect": "none",
    "concentrationDC": 12,
    "dcType": "CONSTITUTION"
  },
  "timing": {
    "expiryPolicy": "authored-caster-start-count",
    "occurrences": 3,
    "durationText": "Channel up to 3 caster turns (30 ft)",
    "gmNote": "GM resolves each due tick with its roll and records manual interruption if concentration breaks."
  }
}
```
- `tickEffect.formulas` is included iff `channelingConfig.perRoundFormulas` is authored (array of `maxChannelDuration` `NdM(±K)` strings where `formulas[0] === tickEffect.formula`). Omitted for flat channels.
- `occurrences` is included iff `maxChannelDuration >= 2`. Single-tick (`1`) uses `authored-caster-next-start` / `authored-caster-next-end`.
- `concentrationDC` and `dcType` are omitted if not configured in the Wizard.

---

## 4. Authoritative Condition Record & C4 Caster-Anchored Schedule
Installed on the target creature (`approval.target.kind === 'creature'`):
- **`effectOrigin`:** `'shared-condition:channeled-tick:v1'`
- **`conditionKey`:** `'channeled-tick'`
- **`sourceEntityId`:** `'authored-effect:' + approvalId`
- **`sourceActor`:** exact bound `ActorRef` of caster
- **`target`:** exact bound `ActorRef` of creature target
- **`clockBoundary`:** `'authored-caster-next-start' | 'authored-caster-next-end' | 'authored-caster-start-count' | 'authored-caster-end-count'`
- **`clockOccurrences`:** integer `2..10` when counted (`undefined` when 1)
- **Channeled-only metadata (`CHANNELED_CONDITION_FIELDS`):**
  - `channelRangeFeet` (`1..300`)
  - `channelInterruptible` (`true`)
  - `channelMovementAllowed` (`false`)
  - `channelBreakEffect` (`'none'`)
  - Optional `channelTickFormulas` (array of `NdM(±K)` strings matching `tickEffect.formulas` when per-tick formulas are authored)
  - Optional `concentrationDC` (`5..20`) and `dcType`
- **C4 Schedule Entry (`combat.effectLifecycle.schedules[instanceKey(target, recordId)]`):**
  - Anchored to **caster**: `anchorRef` = `sourceActor`, `ref` = `target`, `channeled: true`, `nextTickIndex` = 1-based index of the next due tick (`1..occurrences`, persisted across restart).
  - Ticks fall on strictly upcoming **caster** turn boundaries (a caster turn already in progress is not counted for `END_OF_TURN`).

---

## 5. Combat Socket Events & Receipt Structures
1. **`actor_authored_admit`:** Admits compiled `schemaVersion: 10` definition (supports both PC class-bound spells and creature `authoredAbility`).
2. **`actor_spell_approve` / `actor_spell_prepare_creature`:**
   - Payload carries `spell: { ..., kind: 'channeled', damageTypes }`, `roll: null`, `classPayment: null`, `channelTerms: { tickEffect, channel, timing }`.
   - Enforces creature-only distinct target, source-relative relationship (`enemy`/`ally`/`any`), active-channel exclusivity across targets (`caster_already_channeling`), and initial range (`target_out_of_range`).
3. **`actor_consequence` (Channel Start Commit):**
   - Pays AP/mana upfront (temp first).
   - Installs target condition (`op: 'add'`, or `[op: 'remove', op: 'add']` when replacing same caster + same target) and installs C4 caster-anchored schedule atomically.
   - `adjudication.chosenResult` JSON carries `{ capability: 'authored-channeled:v1', kind: 'channeled', conditionInstanceId, tickEffect, channel, resolution, combination }`.
4. **`token_moved` (through `MovementDebouncer`):**
   - Updates authoritative `token.position` (`x, y`) on room map state.
5. **`actor_turn_boundary` (`mode: 'advance'`):**
   - Evaluates channel continuity **before** `occurrenceAt` / tick recording:
     - Checks caster presence (`caster_unavailable`), caster `Stunned` (`caster_stunned`), caster `hp.current <= 0` (`caster_down`), and live planar range `hypot(dx, dy) / gridSize * feetPerTile <= channelRangeFeet + 1e-6` (`target_out_of_range`).
     - Broken channels remove the target condition (and C4 schedule), emit `{ recordId, ref, sourceActor, reason, sequence, distanceFeet?, rangeFeet? }` in `receipt.adjudication.chosenResult.endedChannels`, and record **0 ticks** on that boundary and all later turns.
   - Continuing channels reaching a scheduled caster boundary record one entry in `combat.effectLifecycle.dueTicks[tickId]` (`{ tickId, combatId, sequence, occurrence, of, final, ref, recordId, recordHash, effectDefinition, label, tick, rollPolicy: 'each-tick', channeled: true, sourceActor }`), where `tick.formula` is resolved for `occurrence` (`channelTickFormulas[occurrence - 1]` when per-tick formulas are authored), and persist the incremented `nextTickIndex` (`occurrence + 1`) on the C4 schedule across checkpoint restarts (alongside any unresolved `dueTicks` pending roll obligations).
   - Final tick removes condition + C4 schedule and emits `endedChannels` with `reason: 'completed'`. Subsequent turn advances record **0 extra ticks**.
6. **`actor_periodic_resolve` (`mode: 'apply' | 'dismiss'`):**
   - Resolves or dismisses one `dueTicks` obligation (`channeled: true`).
   - Any earlier open tick of a channel that was interrupted or broken early (`endedChannels` reason other than `'completed'`, or GM condition removal via `actor_consequence`) fails `apply` with `periodic_tick_stale` and must be dismissed manually.
7. **`actor_consequence` Damage to Channeling Caster -> `receipt.concentrationChecks`:**
   - Whenever any actor loses HP (`(beforeHp.current + beforeHp.temp) - (afterHp.current + afterHp.temp) > 0`) while holding `sourceActor` of one or more active channels in `next.maps`, the accepted receipt (and public receipt projection) attaches read-only:
     ```json
     "concentrationChecks": [
       {
         "caster": { "...ActorRef" },
         "target": { "...ActorRef" },
         "recordId": "<conditionId>",
         "spellName": "<spellName>",
         "damageTaken": 5,
         "concentrationDC": 12,
         "dcType": "CONSTITUTION",
         "resolution": "gm_manual"
       }
     ]
     ```
   - GM interrupts manually by submitting `actor_consequence` removing `recordId` from the target.

---

## 6. Refusal & Error Codes
- `target_out_of_range` — target exceeds `channelRangeFeet` at approval or commit
- `caster_already_channeling` — caster already holds an active channel on a different target
- `channeled_target_unsupported` / `invalid_spell_approval` — target is not a distinct creature (e.g., PC or self: `invalid_spell_approval` at `actor_spell_approve` shape validation, `channeled_target_unsupported` in `conditionPlan`, `installedAuthoredAbilities`, and `actorConsequences`)
- `channeled_combination_unresolved` — target already holds a channel from a different caster
- `effect_schedule_unavailable` — no active authenticated combat clock or caster missing from turn roster
- `periodic_tick_stale` — open tick's channel was interrupted or broken before resolution (dismiss only)
- `unsupported_wizard_record` — Wizard draft hits an undecided/unsupported channeling rule

---

## 7. Explicitly Undecided Channel Rules (Fail-Closed / Manual)
1. **Mid-turn drag break vs turn-boundary check** (settled here: continuity range checked at start + each `actor_turn_boundary`, not mid-move rollback).
2. **Permanent break vs pause/skip out-of-range** (settled here: permanent removal on out-of-range break).
3. **Automated concentration roll & DC scaling formula** (settled here: read-only `receipt.concentrationChecks` hint; GM records interruption manually).
4. **Cast-turn end tick vs strictly-next caster turn** (settled here: strictly-upcoming caster turns; turn already in progress is skipped for `END_OF_TURN`).
5. **Per-tick sustain resource cost** (`costTrigger !== 'none'` or `costValue > 0` refused by compiler).
6. **Automatic break on caster movement** (`movementAllowed: true` refused by compiler; manual GM enforcement for standing still).
7. **Uninterruptible channels, non-`none` `breakEffect`, `ROUNDS`/`MINUTES`/`CONTINUOUS` cadence, `power_up`/`persistent`/`area_expand` channeling types, non-null `perRoundFormulas` `areaInfo`, AoE/multi-target/PC-target channels** (all refused by compiler).
8. **Single-command cross-target switch** (must interrupt/end active channel before channeling a different target).
