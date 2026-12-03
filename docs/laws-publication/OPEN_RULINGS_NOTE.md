# Maintainer Note — Remaining Open & Conflicting Rulings

Collected during the Prism Rulebook & VTT Guide publication pass against `x04-consolidated-wave-20261130` (`f0781459d579630ea8e8d5a9f8280fdd1423213b`). Every approved chapter is published in Laws; items below remain clearly marked as GM-ruled until signed.

---

## 1. Combat & Defense Rulings

1. **Evasion source, cap, stacking, and formula attacks (`D-EV-SRC`, `D-F1`, `D-F2`)**
   - **Question:** Where does a character's persistent Evasion value live in room state, what is the maximum Evasion (e.g., half die size, top face always hits), do extra missed faces count as fumbles, and how does Evasion apply to multi-die/formula/Wizard attacks?
   - **Recommended answer:** Store Evasion as an explicit room-state modifier; cap total Evasion so the die's top face always hits; only a natural `1` counts as a fumble; Evasion applies to single-die weapon/spell attack rolls and does not apply to automatic-hit or save-only spells.

2. **Flat DR on critical hits & stacking (`D-D`, `D-DR-1`, `D-DR-2`)**
   - **Question:** Does flat DR still subtract on a critical hit, how do multiple flat DR sources combine, and is negative flat DR (vulnerability penalty) allowed?
   - **Recommended answer:** Flat DR still applies on critical hits unless an effect (such as a piercing critical or Riposte) explicitly lowers or ignores it; multiple flat DR sources take the highest single value rather than stacking; express extra damage taken through typed Vulnerabilities rather than negative flat DR.

3. **Non-physical equipment DR exceptions (`D-C`) & obsolete AC/to-hit text (`D-G`, `D-H`)**
   - **Question:** Which enchanted or warded armor pieces can roll equipment DR against non-physical damage, what is the standard generic creature Defend value, and how should legacy weapon/creature texts referencing AC or `+N to hit` be rewritten?
   - **Recommended answer:** Keep equipment DR physical-only by default unless an item explicitly lists a non-physical tag; give generic creature Defend a flat `2` DR (or `1 AP` double-DR on shield-bearing creatures); rewrite the 23 weapon outcome faces and 90 creature lines to Prism's Evasion/DR vocabulary.

4. **Reactions: unexecuted fees, resolution order, own-turn triggers, Raise Shield & Parry details (`D13-1..5`, `D13-8`, `D13-12`)**
   - **Question:** Does a declared reaction that never executes (e.g., cancelled by an earlier Counterspell) refund its AP/mana? What is the fixed multi-reaction resolution order? Can you react during your own turn? How does Raise Shield wear under the face-1 shield rule? Does Parry compare the attacker's die face or total, and who wins ties?
   - **Recommended answer:** Refund AP/mana if a declared reaction never executes; resolve simultaneous declarations in fixed order: **cancel/negate → redirect → avoid → absorb**; allow reactions to enemy triggers on your own turn; align Raise Shield to wear only on a natural `1` on its d8 roll; have Parry compare totals with ties going to the defender.

5. **Line of Sight, Elevation & Multi-Cell Origins (`G2`, `G6`, `G1b`)**
   - **Question:** Does Line of Sight trace center-to-center or corner-to-corner, how do wall corners/elevation affect areas and cones, and which cell anchors a Large+ caster's cone/line?
   - **Recommended answer:** Trace center-to-center with wall-blocking on solid segments; treat elevation as GM-adjudicated until 3D height rules lock; anchor Large+ caster cones/lines from any chosen perimeter face/corner of the caster's footprint.

6. **Creature resistance data conflicts & damage conversion (`D-A`, `D-B`, `D-I`, `D-J`, `MIXED_DAMAGE`)**
   - **Question:** How should off-tier library resistances (`10%`, `20%`, `30%`, `40%`, `75%`) and mixed-type damage resolve, and when does lifesteal/conversion read damage?
   - **Recommended answer:** Normalize all resistances to the three published tiers (`Guarded −25%`, `Resistant −50%`, `Immune −100%`), split mixed damage into typed components before applying tiers, and compute lifesteal from final post-mitigation HP lost.

---

## 2. Spell Wizard & Casting Rulings

7. **Multi-PC & hostile-PC consent in AoE, Multi-Target, Chain, and Two-Target (`ALLY_CONSENT_MULTI_PC`, `pc_target_save_unsupported`)**
   - **Question:** How should consent and saves work when an AoE, multi-target, chain, or hostile two-target spell includes one or more player characters?
   - **Recommended answer:** Keep voluntary ally consent for beneficial PC-targeted slots; for hostile PC targets, route through the target PC's Save/Blocking/Reaction flow rather than voluntary consent.

8. **Channeled spell sustain costs, movement breaks & concentration DCs (`CHANNELED_SPELL_CONTRACT.md`)**
   - **Question:** Should channeled spells support per-tick mana/AP sustain costs, automatic break on movement when `movementAllowed: false`, and an automated concentration save formula when damaged?
   - **Recommended answer:** Keep upfront-only payment as the default, enforce `movementAllowed: false` by breaking the channel on confirmed movement, and set the concentration save DC to `max(10, floor(damageTaken / 2))` using Spirit or Constitution.

9. **Periodic-only saves & Mixed Stages (`AMH`) extensions**
   - **Question:** Should pure DoT/HoT spells and rider-only periodic effects support an initial save or per-tick saves, and should mixed stages allow `HoT → caster heal` or dice-based delayed summons?
   - **Recommended answer:** Allow an initial save on pure DoT/periodic riders (`negates` or `halves`); keep per-tick saves opt-in per spell; defer dice-based delayed summons until summon cap UX is unified.

10. **Custom Wizard class-resource costs (`WIZ-CLASS-COST-1`) & Material Step 5 lane merge (`B42`)**
    - **Question:** When can players author custom Wizard spells that spend/generate class resources beyond AP/Mana, and when are the `b42-verbal-somatic` and `b42-private-inventory-transaction` lanes merged into one build?
    - **Recommended answer:** Enable Wizard class-resource costs per-class only after each class's Class HQ packet is signed (starting with Hunter, Arcanoneer, Martyr, Minstrel, Pyrofiend); merge both B42 lanes together before exposing Material linking in the Step 5 Wizard UI.

---

## 3. Class HQ Rulings (All 30 Classes)

11. **Signed-loop follow-on rulings (Hunter, Arcanoneer, Martyr, Minstrel, Druid)**
    - **Question:** Lock `ARC-M1-FROST-TOUCH` (`review.classHq: null`) and `ARCA-BAG-1` (32-bead draw bag & Long Rest/combat-end reset); lock `encounter_end`/`combat_reset` for Arcanoneer, Martyr, and Minstrel; lock `MARTYR-CP34-1` (`d6`/`d12` self-sacrifice); lock `HUNTER-BATCH-A-1..3` (multi-target Flow); lock `DR-1..DR-5` (Druid form revert on combat end/rest/damage).
    - **Recommended answer:** Sign `ARC-M1-FROST-TOUCH` and standardize encounter-end behavior (Arcanoneer/Martyr/Minstrel preserve across Short Rest, clear on Long Rest; Hunter resets to `1` on encounter end and Long Rest; Druid forms persist until reverted, expired, or 0 HP).

12. **Next-up playable loops & held/hard-blocked classes (`PYRO-S1`, `D-C1..D-C3`, `DOOM-SLICE-1`, `DN-1..DN-4`, `CHRONO-Q1..Q4`)**
    - **Question:** Sign Pyrofiend `PYRO-S1a..e` (0–9 Inferno Veil, deterministic cooling, 3-own-turn Debt Call), Crusader `D-C1..D-C3` (`1d8` Conviction match `+2` sacred), Doomsayer `DOOM-SLICE-1` (`[L, H]` forecast & Havoc widening), Dreadnaught `DN-1..DN-4` (Burden deferral % & 50% cap), and Chronarch `CHRONO-Q1..Q4` (two-d12 Anchor/Present clock vs legacy Time Shards/Strain).
    - **Recommended answer:** Approve `PYRO-S1` and `D-C1..D-C3` first (smallest implementation gap), then `DOOM-SLICE-1`, and replace legacy `furnace_pressure`/`timeShardsStrain` keys once `DN-1..DN-4` and `CHRONO-Q1..Q4` are signed.

13. **Remaining 19 GM-managed classes & shared engine gates (`N6-CARDS`, `PE1..PE4` for Inscriptor/Totemist, `O1` combat hooks, `N5` custody/summons, Briefs 1–7)**
    - **Question:** Finalize card-engine rules (`N6-CARDS`: Fate Weaver, Gambler, Lichborne, Plaguebringer), armed placed-effect extension to Inscriptor ground marks and Totemist vessels (`PE1..PE4`), combat trigger hooks (`O1`: Berserker, Covenbane, Oracle, Spellguard), Witch Doctor in-world Marsh-Folk terminology (Brief 5), and per-class mechanical sign-off (`AN`, `BD`, `D-CW`, `DC`, `EXO`, `FP`, `LUNARCH`, `TOX`, `WD`, `WD-JUJU`).
    - **Recommended answer:** Keep all 24 unsigned classes clearly labeled as **GM-managed / Manual HUD** in Laws and the VTT until their respective Class HQ packets and shared engine gates (`N6-CARDS`, `O1`, `PE` extensions) are signed.
