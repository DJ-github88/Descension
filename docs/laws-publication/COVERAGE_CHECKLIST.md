# Prism Rulebook & VTT Guide — Laws Coverage Checklist

**Stage / Verified Build Checked:** `laws-prism-rulebook-20261130` branched from `x04-consolidated-wave-20261130` HEAD `f0781459d579630ea8e8d5a9f8280fdd1423213b` (consolidating X04 wave `9360c8790f88479ef38d04f442104a32d74fb51f` + Slice 8 PlacedEffectOverlay menu fix).

Every approved rule and VTT workflow has an explicit home in `vtt-react/public/data/rules.json` with a stable direct URL (`/codex/<category>/<subcategory>#<rule-id>`).

---

## Entry Point 1: First Session Walkthrough

| Requirement | Laws Destination | Rule ID / Anchor | Status |
|---|---|---|---|
| GM & player joining a room | `getting-started/quick-start` | `#joining-the-room` | Planned |
| Bringing a character onto the map & reading HUD | `getting-started/quick-start` | `#bringing-your-character-onto-the-map` | Planned |
| Starting combat, initiative & resources | `getting-started/quick-start` | `#starting-combat-and-reading-resources` | Planned |
| Moving, taking an action, resolving hit/save, ending turn | `getting-started/quick-start` | `#moving-acting-resolving-and-ending-your-turn` | Planned |
| Creating a simple spell in Wizard, sharing & GM approval | `getting-started/quick-start` | `#creating-sharing-and-approving-a-spell` | Planned |
| Casting from usual controls & reading the result | `getting-started/quick-start` | `#casting-your-spell-and-reading-the-result` | Planned |
| One continuous sample encounter throughout | `getting-started/quick-start` | All sections (Branvig & Sera vs. Ash-Stalker) | Planned |
| One-page table cheat sheet | `getting-started/first-table` | `#your-turn`, `#when-you-are-hit`, `#your-pack`, `#tracking-your-class`, `#example-fight-branvig-in-the-grove` | Planned |

---

## Entry Point 2: Full Rules Reference

### A. Characters & Adventuring
| Topic | Laws Destination | Rule ID / Anchor |
|---|---|---|
| Attributes & modifiers | `core-rules/character-statistics` | `#the-six-pillars-of-mortality`, `#attribute-checks-and-modifiers` |
| Skills & proficiencies | `character-creation/skills` | `#skills-and-proficiencies` |
| Dice & formulas | `core-rules/dice-system` | `#the-ladder-of-trials`, `#dice-formulas-and-criticals`, `#advantage-and-disadvantage` |
| Checks & Push Your Luck | `core-rules/dice-system`, `core-rules/push-your-luck` | `#the-ladder-of-trials`, `#reaching-beyond-limits` |
| Character creation | `character-creation/creation-overview`, `getting-started/your-first-character` | `#creation-overview` |
| Advancement & milestones | `professions-advancement/experience`, `professions-advancement/attributes-advancement`, `professions-advancement/milestones` | `#experience`, `#attributes-advancement` |
| Ancestry (Races & Subraces) | `character-creation/races` | `#races` (incl. 4 AP baseline note) |
| Talents | `magic-system/talents` | `#talent-trees`, `#talent-points` |
| Equipment & Durability/Repair | `equipment-system/weapons`, `core-rules/durability-repair` | `#dice-based-durability-system`, `#the-art-of-repair` |
| Inventory & Encumbrance (15×5 grid, private holdings) | `core-rules/inventory-encumbrance` | `#the-spatial-grid`, `#encumbrance-zones`, `#private-inventory-holdings` |
| Rest & Recovery | `combat-system/resting` | `#core-rest` |
| Rules Glossary (A–Z Prism vocabulary) | `core-rules/glossary` | `#combat-and-defense-terms`, `#magic-and-wizard-terms`, `#multiplayer-and-gm-terms`, `#quick-lookup-table` |

### B. Combat & the Map
| Topic | Laws Destination | Rule ID / Anchor |
|---|---|---|
| Initiative & Turn Order | `combat-system/combat-basics` | `#initiative-and-turn-order` |
| Encounter Start & End / Two-Fight Recovery | `combat-system/combat-basics` | `#encounter-start-and-end` |
| AP (4 AP baseline), Mana & Temporary Pools | `combat-system/combat-basics` | `#action-points-and-temporary-pools` |
| Movement, Slows/Buffs (A41), Range, Legal Targets, Areas & 90° Cone, Visibility | `combat-system/token-movement` | `#movement-and-effective-speed`, `#range-areas-and-legal-targets`, `#visibility-and-line-of-sight` |
| Attacks, Natural 1 Miss & Evasion | `combat-system/attacks-damage` | `#attack-resolution-and-evasion` |
| Blocking, Shields, Wear & Defend (1 AP) | `combat-system/attacks-damage` | `#blocking-shields-wear-and-defend` |
| Equipment DR vs Flat DR, Typed Resistances, Vulnerabilities & **Exact A43 Order of Operations** (Worked Hit) | `combat-system/attacks-damage` | `#damage-order-of-operations` |
| Critical Hits (bypassing armor, shields still rolling DR & wearing on 1, piercing crits) | `combat-system/critical-hits` | `#critical-hit-system` |
| Typed Resistances, Vulnerabilities & Wards | `combat-system/damage-modifiers` | `#damage-modifier-system`, `#wards-and-flat-dr` |
| Saves & Periodic Rider Saves (D-SV2) | `combat-system/combat-conditions` | `#saves-and-periodic-saves` |
| Reactions (8-second window, hidden declarations, Parry → Riposte, Raise Shield → Shield Bash) | `combat-system/reactions` | `#reaction-windows-and-hidden-declarations`, `#parry-riposte-and-follow-ups` |
| HP, Temp HP, Conscious Dying & Stabilization | `combat-system/death-dying` | `#dying-rules` |
| Conditions (Canonical Stunned, Speed/Attribute/Flat-DR modifiers, Expiry) | `combat-system/combat-conditions` | `#condition-system`, `#wards-and-ongoing-effects` |
| VTT Combat Tracker & Live Controls | `combat-system/combat-tracker` | `#what-the-vtt-resolves-today` |

### C. Spell Wizard & Casting
| Topic | Laws Destination | Rule ID / Anchor |
|---|---|---|
| Exact Spell Wizard Step-by-Step Walkthrough (in UI order) | `magic-system/spellcrafting-wizard` | `#wizard-steps-in-order` |
| Save, Share, Export/Import, GM Review & Room Admission | `magic-system/spellcrafting-wizard` | `#save-share-import-and-gm-approval` |
| Casting from Usual Controls (Action Bar & Admitted Abilities) | `magic-system/spellcrafting-wizard` | `#casting-from-usual-controls` |
| Costs & Components (AP, Mana, Temp Pools, V/S/M, Reusable Focuses vs Consumed Ingredients) | `magic-system/spellcasting` | `#costs-and-components` |
| Cooldowns, Effect-Specific Targeting, Areas, Multi-Target, Chain (PROP-CHAIN-1), Ally Consent (B33) | `magic-system/spellcasting` | `#targeting-areas-chain-and-consent` |
| Saves, Prerequisites (Required State), Triggers (B38/B39), Riders, Rollable Outcomes & Passives | `magic-system/spellcasting` | `#saves-triggers-prerequisites-and-passives` |
| Traps (PE1–PE4), Healing, Buffs, Staged Spells (AMH), Summons & Transformations | `magic-system/spellcasting` | `#traps-healing-buffs-staged-summons-and-forms` |
| Channeled Spells (3-Tick Channel Worked Example, Per-Tick Formulas, Break & Concentration Checks) | `magic-system/spellcasting` | `#channeled-spells-and-interruption` |
| Expiry, Interruption & Resuming Pending Decisions After Reconnect (A40) | `magic-system/spellcasting` | `#expiry-interruption-and-reconnect` |

### D. All 30 Classes
| Topic | Laws Destination | Rule ID / Anchor |
|---|---|---|
| All 30 Canonical Classes Roster (+ 7 Preserved Retired/Legacy note) | `character-creation/classes`, `getting-started/how-mythrill-plays` | `#thirty-classes-of-prism` |
| Core Resource Pools (HP, Mana, AP, Temp Pools) | `magic-system/magic-resources` | `#core-resource-pools` |
| Signed Playable Loop Classes (Worked Turns & Live HUD): Hunter, Arcanoneer, Martyr, Minstrel, Druid, Berserker | `magic-system/magic-resources` | `#signed-playable-class-loops` |
| All 30 Class Entries (Resource/State, Generation, Usage, Reset, HUD, VTT Status) — Cohorts 1–10, 11–20, 21–30 | `magic-system/magic-resources` | `#classes-1-to-10`, `#classes-11-to-20`, `#classes-21-to-30` |

### E. GM & Multiplayer Play
| Topic | Laws Destination | Rule ID / Anchor |
|---|---|---|
| Approvals, Allied-PC Consent, Declines & Zero-Spend Refusals | `gm-multiplayer/approvals-and-consent` | `#spell-and-strike-approvals`, `#allied-pc-consent` |
| Hidden Actors, Viewer Projection, Per-Player Trap Reveals (PE3) & Private Inventory Grants | `gm-multiplayer/visibility-and-traps` | `#hidden-actors-and-visibility`, `#per-player-trap-reveals` |
| Pending Decisions HUD, Reconnect Resume (A40) & Result History (B46) | `gm-multiplayer/pending-decisions-and-history` | `#pending-decisions-and-reconnect`, `#result-history-and-viewer-visibility` |
| Where a GM Goes to Make a Ruling During Play | `gm-multiplayer/gm-rulings-during-play` | `#making-rulings-during-play`, `#manual-takeover-and-open-rules` |

### F. UI & Verification Features
| Feature | Implementation File(s) |
|---|---|
| Stable direct links to individual rules (`#rule-id`) + copy-link button | `RulesPage.jsx`, `RulesSectionCard.jsx`, `RulesPage.css` |
| Cross-links between related rules (`[Label](cat/sub#rule-id)`) | `RulesPage.jsx` |
| Full search indexing (sections, rule IDs, glossary, table rows, GM & Multiplayer filter) | `rulesData.js`, `RulesPage.jsx` |
| Keyboard navigation (Ctrl+K, `/`, arrows on search & section tabs, Escape, focus rings) | `RulesPage.jsx`, `RulesPage.css` |
| Narrow-screen layout (375px responsive tables, wrapping tabs, no horizontal overflow) | `RulesPage.css`, `rules-components.css` |
