/**
 * Berserker Class Data
 *
 * Complete class information for the Berserker - the Overdrive Vanguard.
 * A high-risk, relentless warrior who pushes physical stamina past all normal thresholds.
 */

export const BERSERKER_DATA = {
 restrictions: {
  "allowedSubraces": [
    "skald_human",
    "thrask_solari",
    "morgh_groven"
   ],
  "hardBlocks": [
   "mimir",
   "neth",
   "astril",
   "merryn_human",
   "ordan_human"
  ],
  "narrativeUnlock": true,
  "justification": "Requires Hunger Pact lineage (Skald) or deliberate Rage adoption (Ashen). Mimir are too identity-fragile to sustain the emotional singularity. Athien can't suppress their contract-nature. Ordu reject self-destruction over migration."
 },

 /**
 * Subrace Variants, how each allowed subrace *lives* the Berserker path differently.
 * The Rage mechanic is universal; what the Heat *means*, where it comes from,
 * and how the practitioner is received by their own people is not. A Skald who ignites
 * is performing a liturgy. An Ashen who ignites is arguing with a mountain. A Groven
 * who ignites is reawakening the alchemy their ancestors bled to escape.
 */
 subraceVariants: {
 skald_human: {
  subraceName: 'Skald',
  title: 'The Hunger-Pact Sworn',
  reframe: `The <LoreLink termId="skald">Skald</LoreLink> did not invent the Rage, they *inherited* it. During the three-winter blizzard that broke the old Nordhalla, the ancestors of the Bloodhammer line consumed their own fallen so the bloodline could persist through the cold. That act did not merely scar their history. It entered their marrow. When a Skald Berserker ignites, they do not simply burn, they relive the feast. Every surge of <LoreLink termId="rage">Rage</LoreLink> carries the copper taste of kin-blood, the ancestral memory of eating the dead so the living could march another mile. The Skald do not consider this shameful. They consider it sacred: the consumed did not die, they were carried. A Skald Berserker's rage is a liturgy, and the liturgy is never finished.`,
  signatureAbility: {
  name: 'Hunger-Pact Ignition',
  description: `Rage builds faster in the presence of the dying. Standing near a falling ally, a Skald Berserker ignites quicker, the ancestral reflex demanding they consume or be consumed. The dead feed the living, one more mile through the cold.`
  },
  currentCrisisAngle: `The Unbound schism cuts deepest among the Skald, because the argument is theological, not tactical. To a Pact-sworn elder of the <LoreLink termId="frozen_archive">Frozen Archive</LoreLink>, an Unbound Berserker is not merely unauthorized, they are a blasphemy against the dead they did not eat. They burn hot with none of the lineage-respect that sanctifies the act. The Skald Council's execution order was not cruelty; it was doctrine. The Unbound settlement forming in Emberspire's deep tunnels is, to the Pact-sworn, a heretical church.`,
  signatureQuote: {
  text: '"They call it rage. It is not rage. It is every grandparent I ever ate, reminding me why I am still here."',
  speaker: 'Torra Bloodhammer',
  context: 'To a Pact-sworn initiate who asked why the Heat makes her weep'
  }
 },

  thrask_solari: {
   subraceName: 'Ashen - Thyrm',
  title: 'The Caldera-Forged',
  reframe: `The <LoreLink termId="solari">Ashen</LoreLink> did not inherit the Hunger Pact, they stole it. When the Bloodhammer clans descended into the <LoreLink termId="harath_vault">Harath-Vault</LoreLink> tunnels, the Ashen rangers who shared those volcanic darks watched the Skald ignite and wanted the fire for themselves. They could not eat their dead, Solari dead are committed to the Vault in sacred silence. So they found another door: geothermal resonance. An Ashen Berserker's Rage is drawn not from ancestry but from the caldera itself. They do not taste kin-blood when they burn; they taste sulfur, basalt-dust, and the deep thermal hum of <LoreLink termId="emberspire">Emberspire</LoreLink>. Their fury is tectonic, not memorial. Where the Skald rage is a song to the dead, the Ashen rage is an argument with the mountain.`,
  signatureAbility: {
  name: 'Caldera-Draw',
  description: `Rage rises faster near geothermal vents, magma-fractures, and the <LoreLink termId="sols_breath">Sol's Breath</LoreLink>'s residual warmth. An Ashen Berserker fighting on volcanic terrain ignites with terrifying speed, and slides toward Metabolic Burnout just as fast. The mountain gives freely, and takes freely.`
  },
  currentCrisisAngle: `The Ashen largely ignore the Unbound schism, it is a Skald argument about Skald ancestry, and the Ashen never signed the Pact to begin with. But the Ashen carry a quieter, worse crisis of their own: the caldera's vents are cooling as Sol's prison dims. An Ashen Berserker who could once draw limitless Heat from the mountain now finds the well running dry. Some have begun, in desperation, to seek out Scathrach's deeper vents, the ones the Pyrofiends whisper about, trading geothermal fire for something far more expensive.`,
  signatureQuote: {
  text: '"The Skald burn for their dead. I burn because the mountain told me to. Ask me which one of us sleeps better when the vent goes cold."',
  speaker: 'Vareth Cinder-Kin',
  context: 'An Ashen arena-champion, to a Pact-sworn Skald who accused him of theft'
  }
 },

 morgh_groven: {
  subraceName: 'Morgh Groven',
  title: 'The Vat-Woken',
  reframe: `The <LoreLink termId="groven">Morgh Groven</LoreLink> were never meant to rage. The <LoreLink termId="deep_alchemists">Fex Deep Alchemists</LoreLink> engineered the <LoreLink termId="thrumm">Thrumm</LoreLink> root-stock for docility, the one trait that made them perfect vat-subjects. When the first Groven shattered their containment vessels in the <LoreLink termId="vat_breakers_guild">Vat-Breakers' revolt</LoreLink>, they discovered something the Alchemists had accidentally bred into them: the regenerative Thrumm biology, supercharged by a thousand years of alchemical saturation, could be pushed past its design limit. A Morgh Berserker does not burn blood, they burn the dormant alchemy still circulating in their stone-scaled veins. The serums that were meant to make them obedient instead make them, when ignited, catastrophically free. Their Rage tastes of reagents and old Thrumm grief.`,
  signatureAbility: {
  name: 'Vat-Overclock',
  description: `Rage builds from the Groven's regenerative biology fighting itself. Each wound the Groven regenerates dumps waste-heat into serum-saturated blood, meaning a Morgh Berserker ignites fastest when they are being *healed*, the opposite of every other tradition. The alchemy that was meant to suppress them becomes, under pressure, the engine of their liberation.`
  },
  currentCrisisAngle: `The Morgh Groven Berserkers are few, and feared by their own kind. The Vat-Breakers' Guild considers Vat-Overclock a desecration, re-igniting the very alchemy their ancestors bled to escape. Worse, word has reached the sealed laboratories beneath <LoreLink termId="frostmaw_holdfast">Frostmaw Holdfast</LoreLink>. To the Deep Alchemists, a Groven Berserker is not a threat, it is a successful prototype, generations overdue for retrieval. The Vat-Woken who vanish from the Ancestor-Spans are not, the Guild suspects, running. They are being collected.`,
  signatureQuote: {
  text: '"They made us to kneel. The serum forgot its purpose before I did. When I burn, I burn the leash they wrote into my blood."',
  speaker: 'Gareth Anvil-Born',
  context: 'The first Vat-Woken, three days before he vanished from the lower sumps'
  }
 },

  },

 id: "berserker",
  classResource: {
    type: "rage",
    base: 0,
    max: 100,
    generationNote: "Generated by taking damage, attacking, and suffering pain. Grants pain immunity at 21+ Rage.",
    criticalThresholds: { painImmunity: 21, frenzy: 60, burnout: 100 },
    mechanicsNote: "Reaching 100 Rage triggers Burnout, causing self-collapse and exhaustion. Must manage heat through Rage spenders."
  },
 name: "Berserker",
 icon: "fas fa-skull",
 role: "Damage",
 damageTypes: ["smashing", "stabbing", "slicing"],

 // Overview section (Oppressive & Tragic Lore)
 livingOrder: {
 orderName: 'The Bloodhammer Line',
 founder: {
  name: '<LoreLink termId="grum-bloodhammer">Grum Bloodhammer</LoreLink>',
  status: `Dead, ages now. His forge still burns in the <LoreLink termId="emberspire">Emberspire</LoreLink> tunnels, tended by a single elderly Berserker who has not spoken in sixty years.`,
  note: `The first to weaponize the Rage. He did not ignite it first  -  the Hunger Pact was always in Skald blood. But Grum was the first to survive turning a survival reflex into a weapon. The Skald who stayed in Nordhalla tell it differently: they say he was sacrificed by his lords to test whether a man could burn and stand. The disagreement is theological and unresolved.`
 },
 currentLeader: {
  name: '<LoreLink termId="hark-ash-hammer">Blood-Priest Hark Ash-Hammer</LoreLink>',
  title: 'Keeper of the First Forge',
  characterization: `A Pact-sworn Skald elder who has maintained the Forge of <LoreLink termId="grum-bloodhammer">Grum</LoreLink> for forty years. He personally countersigned the Skald Council's execution order against the Unbound, and has not slept soundly since. He carries <LoreLink termId="grum-bloodhammer">Grum</LoreLink>'s original hammer, too heavy for any living Berserker to lift, which he considers the point of carrying it.`
 },
 headquarters: { name: 'The Harath-Vault Arenas', locationId: 'harath_vault' },
 crisisConnection: `Hark signed the Unbound execution order and leads the hunt for the deep-tunnel settlement. Privately, he is troubled: the Unbound ignite *without* the Pact, which means the Hunger Pact was never the source of the Heat, only the leash. If the Unbound are right, Hark has spent forty years enforcing a lie. He has not said this aloud. The hammer grows heavier each year.`
 },

 worldFriction: [
 { region: 'bryngloom-forest', location: 'atropolis', status: 'banned', consequence: 'Berserkers are outlawed within Atropolis as rabid beasts, a volatile Rage burst in the silver law-chambers would be catastrophic. Any identified Berserker is denied entry at the Toll-Dikes and arrested on sight.', workaround: 'Travel cold and masked; register as a laborer or forge-hand. A Berserker who has not ignited in days is nearly indistinguishable from a scarred Ashen smith, until the Heat rises.' },
 { region: 'sundale', location: 'harath_vault', status: 'celebrated', consequence: 'In the Harath-Vault arenas, Berserkers are champion-entertainers and sacred survivors. Arena victors receive lodging, patrons, and legal immunity within Sundale for the duration of their winning streak.' },
 { region: 'nordhalla', location: 'frozen_archive', status: 'distrusted', consequence: 'The Skald elders of the Frozen Archive claim jurisdiction over who may carry the Hunger Pact; an Unbound Berserker in Nordhalla faces execution without trial.' },
  { region: 'cragjaw-peaks', status: 'tolerated', consequence: 'Fex miners value Berserkers as biological heavy excavators who can ignore the cold-chill. However, House Tesshan requires them to wear steam-dampening shackles inside the keeps to prevent accidental rage explosions.', workaround: 'Berserkers work in the deep sumps where Jarl Tesshan\'s guards rarely patrol, selling their muscle-power directly to Clan-Free forge-masters.' }
 ],

 overview: {
 title: "The Berserker",
 subtitle: "The Blood-Fueled Berserker",
 illustration: "/assets/images/classes/berserker_skald_raider.jpg",
 illustrationCaption: "Skald Human Berserker — The Hunger-Pact Sworn (Vanguard), lunging across glacial crags with boiling copper-heat handaxes.",
 illustrations: [
  { url: "/assets/images/classes/berserker_skald_raider.jpg", subraceId: "skald_human", caption: "Skald Human Berserker — The Hunger-Pact Sworn (Vanguard), lunging across glacial crags with boiling copper-heat handaxes." },
  { url: "/assets/images/classes/berserker_skald_elder.jpg", subraceId: "skald_human", caption: "Skald Human Berserker — The Hunger-Pact Sworn (Bloodhammer Elder), clad in mammoth furs hefting an ancestral greataxe." },
  { url: "/assets/images/classes/berserker_morgh_groven.jpg", subraceId: "morgh_groven", caption: "Morgh Groven Berserker — The Vat-Woken, shattering alchemical brass shackles with boiling fissure-vein rage." },
  { url: "/assets/images/classes/berserker_waste_solari.jpg", subraceId: "thrask_solari", caption: "Ashen Berserker — The Caldera-Forged, channeling tectonic magma resonance with an obsidian pollaxe." }
 ],
 originStory: `Born not from rage but from memory  -  the Hunger Winter, three years of absolute cold following House Skalvyr's Glacier Bargain. The price of halting the glaciers was not merely eternal winter. The price was the land freezing solid. Nothing grew. Nothing hunted. Nothing survived except what the Skald carried in their own bodies. The ancestors consumed their dead to persist. They did not do this as ritual. They did it because the alternative was the end of their bloodline. The children who survived that winter were born with the Hunger Pact in their veins  -  the physiological memory of starvation, passed down through generations. When recalled, it literally boils the blood.

This is the Rage. It is not a magical rage or a barbarian fury. It is the body remembering a time when it should have died and refusing to let that happen again. Every Berserker carries their ancestors' last meal in their blood  -  and that meal was family.

The first to weaponize it was Grum the Iron-Smith. During the Bloodhammer migration south  -  when Torra Bloodhammer abandoned Nordhalla's frozen keeps and led the Skald clans through the Cragjaw into <LoreLink termId="sundale">Sundale</LoreLink>'s volcanic tunnels  -  Grum was working the forge when an ice-wyrm burst through the cooling vents. He did not choose the fury. The fury recognized a threat to the bloodline and ignited itself. His veins boiled, his tendons snapped, and he killed the wyrm with his bare hands. Afterward, he could not stand for three days. The Rage had never been meant for combat  -  it was a survival reflex. Grum was the first to survive turning it into a weapon. The Skald who stayed in Nordhalla  -  the ones who refused the migration  -  tell the story differently. They say Grum was sacrificed by his lords as a test. They say the Rage is not a gift but a curse, a sign that the Hunger Pact has been dishonored by making it a weapon instead of a memory. The disagreement has never been resolved.

From the Skald, the Rage spread through contact  -  never independently re-discovered, always learned. The Ashen encountered it when the Bloodhammer migration reached Sundale; Ashen forge-workers watched Skald warriors ignite during a volcanic vent-collapse and asked to learn. Lacking the Hunger Pact's ancestral memory, they substituted the mountain's geothermal heat. The Solari learned it from Ashen forge-workers in Sundale, substituting religious ecstasy for the fire they could not inherit. The Morgh Groven absorbed it during the Toll Wars, when Groven bridge-tenders and Skald caravans fought side by side against Draskar raids  -  their alchemical serum residue igniting as a parallel mechanism, not the Pact itself. Four peoples, one fire, four different fuel sources: ancestral memory, geothermal resonance, religious faith, and alchemical residue.

Today, a Berserker\u2019s muscles literally tear themselves from the bone to swing harder. Their heart is a ticking engine of self-destruction. In the civilized plazas of <LoreLink termId="atropolis">Atropolis</LoreLink>, they are banned as rabid beasts. But in the arenas of the <LoreLink termId="harath_vault">Harath-Vault</LoreLink>, they are celebrated as the ultimate survivors of a world that tried to freeze them.

As a Berserker, you carry the Hunger Pact in your veins  -  or the substitute your people found to survive without it. The world sees a savage. Your ancestors see a promise kept. Let your blood boil. Let the cold world watch you burn.

Native only to Skald. Any other people named or implied above walk this path only as a rare, individually qualified exception, not a native tradition.`,

 quickOverview: {
    title: "Class Overview",
    content: `**Who they are**: The Berserker is an unstoppable, near-death juggernaut fueled by ancestral starvation and physical suffering. You don't fight with calm discipline; you awaken the Hunger Pact in your veins, transforming your own body into a self-destructive war engine that hits harder the closer you are to dying.

**The hook**: Your signature mechanic is **Death's Door**: when your health drops below 30%, your strikes completely bypass all enemy physical resistances and Damage Reduction (DR). You thrive in the danger zone, turning what would be a fatal wound into an apocalyptic counter-assault.

**The resource bar & costs**: Your resource bar is **Rage** (0–100+), generated every time you land a strike or take damage. As your Rage climbs through escalating tiers, your melee damage, speed, and critical threat scale aggressively. Above 20 Rage, Battle-Trance kicks in—granting fear immunity while locking out outside healing. If you push past 100 Rage, you suffer Metabolic Burnout, taking self-inflicted thermal damage.

**Bring one for**: Apocalyptic near-death damage output that turns certain defeat into mutual annihilation—no other class hits harder at the edge of the grave.`,
    roleplayIdentity: {
      title: "Roleplay Identity",
      content: "Practitioners carry a profound cultural and physical responsibility, marked by their tradition's unique legacy and societal perceptions."
    },
    combatRole: {
      title: "Combat Role",
      content: "Unstoppable execute juggernaut who converts pain into Rage (0-100), bypassing all enemy resistances when critically wounded below 30% HP."
    },
    playstyle: {
      title: "Playstyle & Turn 1 Flow",
      content: "**Your Turn 1 in Combat**:\n1. **Charge into Melee**: Strike with `Hemorrhagic Strike` or `Skull Splitter` to ignite Rage.\n2. **Enter Battle-Trance**: Note that above 20 Rage, outside healing is locked out—your survival is in your own hands.\n3. **Dump Heat at 80+**: Spend high Rage on massive cleaves before exceeding 100 to avoid Metabolic Burnout."
    }
  },

  description: `The Berserker represents the raw survival of flesh and bone. They do not wield magic; they push their own anatomy past its limits through pure adrenaline and boiling fury. As their Rage rises, their muscles strain beyond human tolerance to swing harder. This physiological meltdown grants terrifying strength but rapidly burns their metabolic reserves, leading toward inevitable systemic collapse.`,

 roleplayIdentity: {
  title: "Roleplay Identity",
  content: `**HISTORY: THE GENESIS**
The Berserker's calling originates from the Hunger Winter  -  three years of absolute cold following House Skalvyr's Glacier Bargain, during which nothing grew, nothing hunted, and nothing survived except what the Skald carried in their own bodies. The ancestors consumed their dead to persist, and the children who survived were born with the Hunger Pact in their veins: the physiological memory of starvation, passed down through generations. When recalled, it literally boils the blood.

The first to weaponize it was Grum the Iron-Smith during the Bloodhammer migration south  -  when Torra Bloodhammer led the Skald clans out of Nordhalla's frozen keeps through the Cragjaw into <LoreLink termId="sundale">Sundale</LoreLink>'s volcanic tunnels. An ice-wyrm burst through the cooling vents into Grum's forge. He did not choose the fury. The fury recognized a threat to the bloodline and ignited itself. He killed the wyrm with his bare hands. Afterward, he could not stand for three days. The Rage had never been meant for combat. Grum was the first to survive turning it into a weapon.

**CITIES & CIVIL RECEPTION**
Berserkers are completely outlawed within the silver law-chambers and administrative halls of <LoreLink termId="atropolis">Atropolis</LoreLink>, where their volatile fury is viewed as a threat to public order. However, they are highly celebrated in the geothermal arenas of the <LoreLink termId="harath_vault">Harath-Vault</LoreLink> and the frontier keeps of the Skald, where their high-stamina survival engine is viewed as a sacred gift.

**RACES & CULTURAL AFFILIATION**
The Hunger Pact is a Skald inheritance. The Ashen learned it via the Bloodhammer and substitute geothermal heat, and the Morgh Groven convert a Toll-war regenerative serum into Rage. Any other people walk this path only as a rare, individually qualified exception.
**NOTABLE FIGURES**
* **Grum the Iron-Smith**: The smith who was the first to weaponize the Rage, killing an ice-wyrm with his bare hands when the Hunger Pact ignited in defense of the bloodline.
* **Torra Bloodhammer**: The chieftain who led the Bloodhammer clans out of Nordhalla's frozen keeps into the geothermal vaults of Sundale, bringing the Hunger Pact south.`
 },

 signatureQuote: {
  text: '"The world tried to freeze me. I chose to burn instead. Ask my enemies which temperature hurts more."',
  speaker: 'Torra Bloodhammer',
  context: 'Spoken to the Skald Council before leading the Bloodhammer migration into the volcanic deeps'
 },

 philosophy: {
  coreTenet: 'Survival is not passive. It is not endurance, patience, or faith. It is the willingness to destroy yourself before the world does it for you. A Berserker does not fight to win, they fight because stillness is death.',
  relationship: 'The Rage is not rage in the emotional sense. It is a physiological state, the body\'s last-ditch survival protocol, normally reserved for mothers lifting boulders off their children. Berserkers have learned to trigger this state at will, and to endure its consequences. The Heat does not make them angry. It makes them efficient.',
  paradox: 'The Berserker is simultaneously the most vulnerable and most dangerous combatant on any battlefield. At full health, they are merely dangerous. At the edge of death, with their Rage at critical levels, they become unstoppable, because the body, convinced it is dying, stops holding anything back. The paradox is that they must nearly die to truly live.'
 },

 currentCrisis: `The Hunger Pact is changing. For centuries, the Rage required the Pact ritual  -  the generational teaching that awakened the ancestral memory of starvation. But in the past decade, a new generation of Berserkers has emerged whose Rage ignites spontaneously, without the ritual, without the teaching. The elders call them "Unbound" and consider them abominations. The Unbound's existence suggests something terrifying: the physiological memory of the Hunger Winter is now strong enough to survive without generational instruction. The Pact was never the source of the Heat  -  only the leash.

Tensions erupted into violence at the last Harath-Vault arena, when an Unbound Berserker who had never undergone the Pact ritual defeated three Pact-sworn champions in succession. The Skald Council declared the match invalid and ordered the Unbound executed. The Unbound escaped, and now there are rumors of an Unbound settlement forming in the deep volcanic tunnels  -  Berserkers who ignite without permission, the memory of starvation too powerful to require permission anymore.`,

 meaningfulTradeoffs: `To be a Berserker is to accept that your body is a temporary resource. Every fight shortens your lifespan. Every activation of the Rage cooks your internal organs a little more. Veteran Berserkers die young, not in battle, but in their sleep, when their hearts finally give out after years of thermal stress. They know this. They do not fear it. They fear being too weak to fight when the time comes. Berserkers measure their lives not in years but in worthy opponents, and they consider a death from organ failure to be the only truly shameful end.`,

 classSpecificLocations: [
  {
  name: 'The Harath-Vault Arenas',
  locationId: 'harath_vault',
  description: 'A network of geothermal arenas carved into the volcanic tunnels beneath Sundale. Here, Berserkers compete in ritual combat, not for glory, but to test their Rage thresholds against worthy opponents. The arenas are heated by exposed magma vents, which Berserkers claim helps them maintain the Heat between fights.',
  purpose: 'Training, competition, and rite of passage, a Berserker is not considered blooded until they have won a match in the Vault',
  status: 'Active, but the Unbound schism has poisoned the atmosphere, with Pact-sworn Berserkers refusing to face Unbound opponents'
  },
  {
  name: 'The Forge of Grum',
  locationId: 'emberspire_caldera',
  description: 'The original blacksmith\'s forge where Grum the Iron-Smith first experienced the Rage. The forge is still lit, the same coal-seam that burned before the sun was buried continues to smolder. Berserkers make pilgrimage here to press their bare hands against the anvil and feel the residual heat of the first transformation.',
  purpose: 'Pilgrimage site and initiation ground, some Berserkers claim the Forge speaks to them, offering cryptic advice',
  status: 'Active, maintained by a single elderly Berserker who has tended the coals for sixty years without speaking a word'
  },
  {
  name: 'The Long Table',
  locationId: 'long_table',
  description: 'A slab of basalt in the Bloodhammer Sump, planed flat by three centuries of use, where the surviving clans of the three-winter blizzard ate their dead so the line could march another mile. The table is never empty: each clan keeps a standing invitation for any Skald Berserker who completes the three-night fast, and the dawn meal eaten here is the only one the Pact-sworn consider fully honest. The names of the eaten are carved around the rim, in order, and there are more names than there are spaces to carve them.',
  purpose: 'Origin table of the Hunger Pact, pilgrimage and three-night fast, where the Bloodhammer line keeps its founding debt',
  status: 'Active, and the table has been set for a fourth guest for two winters, an Unbound one, and the Pact-sworn cannot agree whether to seat them or break the plates'
  },
  {
  name: 'The Unbound Deep',
  locationId: 'unbound_deep',
  description: 'A settlement in the deep volcanic tunnels beneath Emberspire, in warm galleries the Pyrofiends abandoned, where Berserkers who ignite without the Hunger Pact live under sentence of execution. They call themselves the Unbound, and they are not a mob: they hold drills, keep a rough archive, and argue theology in the dark. Their claim is simple and unbearable, they burn, therefore the Rage was never the Pact\'s gift, and the Skald Council has spent centuries guarding a leash and calling it a sacrament.',
  purpose: 'Heretical settlement and refuge, the living question at the centre of the Berserker schism',
  status: 'Growing, and hunted: the Council\'s execution order is still in force, and the tunnels are deep enough that every side has lost people in them'
  },
  {
  name: 'The Collection Sumps',
  locationId: 'collection_sumps',
  description: 'A sealed annex of the Deep Alchemist laboratories beneath Frostmaw Holdfast where Vat-Woken who vanish from the Ancestor-Spans are taken. The rooms are clean, the restraints are rated for Morgh mass, and the notes on the walls are unhurried: serum load, ignition threshold, recovery time, retrieval cost. To the Alchemists, a Groven Berserker is not a deserter or a threat. It is a successful prototype, generations overdue for audit.',
  purpose: 'Retrieval site and research annex, where the Vat-Breakers\' revolt comes looking for its missing',
  status: 'Active and quiet, the Vat-Breakers\' Guild has posted a standing bounty on any map of the annex, and no one has collected it'
  }
 ],

 combatRole: {
  title: "The Death's Door Execute",
  content: `The Berserker is the ultimate "Why Bring Me?" execute engine. When their own health is critically low (below 30% HP), their survival instinct turns apocalyptic. Their boiling blood reaches such extreme temperatures that their strikes **completely bypass all physical resistances** of their enemies. They turn near-death into unmitigated destruction.

However, their weaknesses are absolute and exploitable:

**Weaknesses**:
- Battle-Trance Healing Lockout: while Raging (Rage over 20) your accelerated metabolism rejects outside magical healing  -  you solo your own survival until your Rage cools below 21.
- Zero Recovery: no self-heal, no lifesteal, none  -  every HP lost is gone until you stop raging and rest.
- DoT Bait: Bleed and Poison silently drain you while you are in your trance; a stacking DoT will kill you before you notice the toll.
- Metabolic Burnout: push Rage past 100 and you have one round to dump it, or take 2d6 unresistable damage and crash to 0 Heat.
- Pain Starvation: two full rounds without dealing melee damage and the rage turns inward (mind decay)  -  kiting and hard CC shut you down.
- Death's-Door Gamble: your peak damage requires being under 30 percent HP  -  misjudge the threshold and you simply die.
`,
 },

 playstyle: {
   title: "Strategic Self-Inflicted Strain",
  content: `Managing the Berserker is a dance of attrition.
  
**The Sweet Spot (41-80 Rage)**: You hit with terrifying force and gain massive combat bonuses, but the thermal pressure is mounting.

**The Danger Zone (81-100 Rage)**: Your strikes tear your own bone structure. If your Rage exceeds 100, you have exactly one round to spend it below the threshold, or your heart suffers **Metabolic Burnout**, dealing 2d6 unresistable damage and dropping your Rage to 0. Entering active masteries allows temporary overdrive states (101-150+) to unleash absolute catastrophe.

**Agonizing Recoil**: Every level 1-10 ability requires a toll of flesh. Attacks generate Rage but inflict physical self-damage or agonizing self-debuffs. Violence is your only oxygen; if you go two full rounds without dealing melee damage, you enter **Pain Starvation**, causing your rage to turn inward and decay your mind.`,
 },

 immersiveCombatExample: {
  title: "Combat Example: The Tragic Toll",
  content: `**The Setup**: You stand before an ironclad Golem in a decaying crypt. Your heart rate is normal, your Rage is at 0. Your greataxe is heavy, dragging in the dirt.

**Turn 1 - Splintering the Flesh (Rage: 0 -> 12)**
*You heave your axe with both hands, muscles tearing as you force the blade forward.*
- **Action**: Cast **Hemorrhagic Strike** -> Hit!
- **Rage**: Gain +12 Rage (now at 12).
- **Recoil**: Take 1d4 smashing damage (tendons snapping).
*The pain doesn't register as a warning, it is a chemical trigger. The blood in your neck begins to sizzle.*

**Turn 2 - Boiling the Veins (Rage: 12 -> 35)**
*You unlock your boiling veins, allowing the crimson fire to circulate. The Golem swings its heavy stone fist, striking your ribs.*
- **Action**: Activate **Boiling Veins** stance.
- **Golem Attack**: Hit! Take 12 damage.
- **Battle-Trance Triggers**: Your Rage is now 35 (Frenzied State). The Golem's follow-up hit hurts, but you laugh—a fierce, rattling roar. You enter Battle-Trance (immune to fear); the friendly Priest's healing spell washes over you, but your hyper-accelerated metabolism burns through it with **no effect**.
- **Self-Damage**: Lose 1 HP at the start of your turn.

**Turn 3 - Death's Door (Rage: 35 ? 78)**
*Your health is down to 25%. You are at Death's Door. Your vision is a tunnel of red. The Golem's high physical resistance has ignored your allies' strikes, but you swing with desperate, apocalyptic force.*
- **Action**: Cast **Frenzied Slash** ? Hit!
- **Why Bring Me?**: Because you are under 30% HP, your strike completely bypasses the Golem's stone resistance!
- **Damage**: Deal 45 unmitigated smashing damage.
- **Rage**: Spend 8 Rage (drops to 27) but gain +15 Rage on hit (ends at 42 - Primal State).
- **Recoil**: Take 1d4 smashing damage.
*The Golem cracks, granite sundering under a strike that should have been physically impossible for a mortal frame. You stand blind with fury, your heart hammering a tragic dirge.*`,
 },
 },

 // Starting Equipment
 equipment: {
 title: "Starting Equipment",
 choices: [
  {
  name: "Shattered Greataxe Path",
  icon: "Slashing/Cross Slash",
  items: [
   "Shattered Greataxe (2d12 slicing, weighted with lead)",
   "Corrugated Hide Wraps (Durability 2, Active DR +1, max Agility +2)",
   "2 Crude Throwing Cleavers (1d6 slicing, range 20/60)",
  ],
  description: "Maximum single-strike mutilation. Designed to deliver devastating blows at the cost of your own skeletal integrity.",
  },
  {
  name: "Dual Sinew-Wrapped Warhammers Path",
  icon: "Bludgeoning/Mortal Strike",
  items: [
   "Two Sinew-Wrapped Warhammers (1d10 smashing each, wrapped in hardened leather)",
   "Heavy Splinted Bracers (Durability 3, Active DR +1, max Agility +2)",
   "2 Sinew-Bound Throwing Spikes (1d6 stabbing, range 20/60)",
  ],
  description: "More strikes per round to rapidly boil your Rage, forcing rapid transitions into paint-numbed states.",
  },
 ],
 standardGear: [
  "Warrior's Pack ( backpack, salt rations x10, cauterizing iron, torches x5, waterskin, hempen rope 50ft )",
  "1d10 x 5 rusted copper pieces",
 ],
 notes: "Ranged weapons are an insult to the meat. You cannot wield bows or crossbows; your rage requires close-quarters mutilation.",
 },

 creationSteps: [
 {
  step: 1,
  title: "Accept the Curse",
  description: "Choose your Specialization: Savage (pure devastation), Juggernaut (shattered resilience), or Warlord (tyrannical command).",
 },
 {
  step: 2,
  title: "Select Your Instrument",
  description: "Choose the heavy Shattered Greataxe (massive recoil) or Dual Sinew-Wrapped Warhammers (frequent self-harm).",
 },
 {
  step: 3,
  title: "Bind Your Stance",
  description: "Toggle Calloused Hide (+2 Durability, build Rage on pain) or Boiling Veins (+1d4 ember/smashing damage, constant HP drain).",
 },
 {
  step: 4,
  title: "Embrace Metabolic Burnout",
  description: "Understand that you cannot heal. Learn to manage your Rage to avoid Overheat, which ruptures your heart.",
 },
 ],

 // Resource System Config
 resourceSystem: {
 title: "Rage: The Boiling Kettle",
   subtitle: "How Your Resource Works (Beginner's Guide)",
 description: `**1. What is it? (The Boiling Kettle)**
Rage (0–100+) is thermal battle-fury coursing through your veins. As you deal and take damage, your Rage rises through escalating power tiers (Smoldering -> Frenzied -> Primal -> Carnage -> Cataclysm), boosting your melee attack rolls, movement speed, and physical damage.

**2. How do I build it?**
- Strike enemies with melee attacks (+1d6 to +2d6 Rage).
- Take damage from enemy attacks (+1d4 Rage).
- Score a critical hit or slay a foe (+1d8 to +2d6 Rage).

**3. How do I spend it & what is the catch?**
- Spend Rage on devastating cleaves, bone-crushing slams, and executes that bypass enemy physical resistances when you are below 30% HP (Death's Door).
- **The Catch (Battle-Trance & Outside Healing Lockout)**:
  - When your Rage reaches **21 or higher**, you enter a focused **Battle-Trance**. You become immune to fear and panic, but your hyper-accelerated metabolism rejects foreign magic—**allies cannot heal you with spells or potions while you are above 20 Rage**. You must solo your survival using your own defensive momentum or spend Rage to cool down.
  - If Rage exceeds **100**, you suffer **Metabolic Burnout**: you have exactly 1 turn to spend Rage below 100, or your body overheats, dealing 2d6 unresistable damage and resetting Rage to 0.`,
 
 cards: [
  {
  title: "Rage (0-100)",
  stats: "Thermal Scale",
  details: "Rage represented as boiling blood. Built by striking, self-inflicted strain, and taking damage. Exceeding 100 triggers Metabolic Burnout.",
  },
 ],

 generationTable: {
  headers: ["Action", "Rage Change", "Flesh Toll / Recoil"],
  rows: [
  ["Cast Melee Ability", "+1d6", "Deals 1d4 smashing damage to self"],
  ["Taking Damage", "+1d4", "Pain translates directly into heat"],
  ["Critical Hit", "+2d6", "Splinters bones, high thermal spike"],
  ["Kill Enemy", "+1d8", "Cruor adrenaline surge"],
  ["Passivity (1 turn without attack)", "-10 per round", "Cold blood leads to Pain Starvation"],
  ["Metabolic Burnout (101+ Heat)", "Reset to 0", "Ruptures heart, deals 2d6 unresistable damage"],
  ],
 },

 usage: {
  momentum: "Rage costs range from 5 to 100. Pushing higher unlocks stronger states, but every ability deals recoil damage to your own frame.",
  flourish: "Battle-Trance: While Rage is 21 or higher, you enter a focused combat trance. You are immune to fear/panic, but your accelerated metabolism prevents outside healing spells or potions from affecting you until your Rage cools below 21.",
 },

 overheatRules: {
  title: "Metabolic Burnout",
  content: `When your Rage exceeds 100, you enter the Obliteration State. Your organs are cooking from within.
  
**You have EXACTLY ONE ROUND** to spend your Rage below 101. If you fail:
- Your heart seizes: take **2d6 unresistable damage** (ignores all shields and Damage Reduction (DR)).
- Your Rage **resets to 0** (complete metabolic exhaustion).
- You are **Stunned for 1 round** as your body suffers systemic shock.

*Note: High-level overdrive masteries temporarily bypass instant burnout to allow access to higher thresholds.*`,
 },

 rageStatesTable: {
  title: "Rage Thresholds",
   headers: ["State", "Heat Range", "Unlocked Mechanics", "Strain / Penalty"],
  rows: [
  ["Smoldering", "0-20", "Basic strikes available. You feel the cold chill of mortality.", "None"],
  ["Frenzied", "21-40", "+1 melee attack roll, +5 ft movement.", "Battle-Trance begins: Immune to fear; outside healing locked out."],
  ["Primal", "41-60", "+2 melee attack rolls, +2 damage.", "Durability Dice reduced by -2. Muscles begin to snap."],
  ["Carnage", "61-80", "+3 melee attack rolls, +4 damage.", "Durability Dice reduced by -4, Agility check disadvantage."],
  ["Cataclysm", "81-100", "+4 melee attack rolls, +6 damage, immune to fear.", "Durability Dice reduced by -6, miss recoil increases by 1d4."],
  ["Obliteration", "101-124", "+5 melee attack rolls, +8 damage, crits cleave.", "Durability Dice reduced by -8, take 1d6 self-damage per turn."],
  ["Annihilation", "125-149", "+6 melee attack rolls, +10 damage, +15 ft movement.", "Durability Dice reduced by -10, take 1d10 self-damage per turn."],
  ["Apocalypse", "150+", "+8 melee attack rolls, +15 damage, immune to all conditions.", "Durability Dice reduced to 0, take 2d6 self-damage per turn, no defense possible."],
  ],
 },
 },

 // Specializations
 specializations: {
 title: "Specializations",
 subtitle: "Three Paths of the Hunger Pact",
 description: "Choose the manner in which your body breaks to claim victory.",
 specs: [
  {
  id: "savage",
  name: "Savage",
  icon: "Utility/Empowered Warrior",
  color: "#8B0000",
  theme: "Ancestral Starvation & Frenzied Execute",
  description: "The Savage is a whirlwind of pure, self-destructive violence. They refuse to defend themselves, pushing their Rage to catastrophic levels to shatter enemy Damage Reduction with raw, overwhelming impact.",
  playstyle: "High-heat offensive fury, aggressive self-damage, and massive near-death executes.",
  strengths: [
   "Accelerated Rage generation from every wound you inflict or suffer.",
   "Devastating damage scaling when fighting on the brink of death (below 30% HP).",
  ],
  weaknesses: [
   "Complete lack of defensive barriers or Durability preservation.",
   "Extremely susceptible to sudden Metabolic Burnout (Overheat).",
  ],
  keyAbilities: [
   "Savage Strike: A devastating overhead blow that unleashes raw kinetic impact.",
   "Reckless Abandon: Instantly trigger a surge of Rage by splitting your own flesh.",
  ],
  specPassive: {
   name: "Unbridled Adrenaline",
   description: "You generate Rage 50% faster. When your Health drops below 30%, your strikes completely bypass enemy physical resistances, tearing through defenses like paper.",
  },
  },
  {
  id: "juggernaut",
  name: "The Caldera-Forged",
  icon: "Utility/Shield",
  color: "#4169E1",
  theme: "Geothermal Iron Skin & Thermal Soak",
  description: "The Juggernaut turns physical trauma into a weapon. Instead of falling, they force their wounds to calcify into dense plates of grey scar tissue, turning enemy strikes into temporary layers of structural defense.",
  playstyle: "Defensive rage scaling, converting raw damage taken into heavy temporary barriers.",
  strengths: [
   "Converts high Rage into thick layers of temporary, protective scar tissue.",
   "Halved Durability penalties from high-heat states compared to other Berserkers.",
  ],
  weaknesses: [
   "Lower immediate damage output in exchange for structural durability.",
   "Slightly reduced movement speed due to rigid, calcified skin.",
  ],
  keyAbilities: [
   "Calloused Barrier: Instantly calcify your current Rage into a protective shield of bone and scar.",
   "Bone Spines: Shatter your protective calluses outward to impale nearby attackers.",
  ],
  specPassive: {
   name: "Shattered Resilience",
   description: "Your Rage decays half as fast. Every time you are struck by a physical attack, your skin calcifies, granting a layer of temporary Grit shields to absorb the next blow.",
  },
  },
  {
  id: "warlord",
  name: "The Unbound Blood-Chanter",
  icon: "Utility/Powerful Warrior",
  color: "#DAA520",
  theme: "Battlefield War-Roars & Momentum Conductor",
   description: "The Warlord is a commanding terror on the battlefield. They direct their physical suffering outward, transforming their bellows of effort into thunderous roars that demoralize foes and whip allies into a bloodthirsty frenzy.",
  playstyle: "Tactical support, area-of-effect crowd control, and amplifying team-wide aggression.",
  strengths: [
   "Amplified shout and roar radius, intimidating entire groups of enemies at once.",
   "Inspires allies to strike harder whenever you suffer recoil damage.",
  ],
  weaknesses: [
   "Lacks personal shields, relying on allies to capitalize on your openings.",
   "Longer breathing intervals required between high-exhaustion yells.",
  ],
  keyAbilities: [
   "Tyrant's Command: A deafening bellow that forces enemies to focus their attention on you.",
   "Dirge of Battle: A blood-spraying roar that whips nearby allies into a temporary combat frenzy.",
  ],
  specPassive: {
   name: "Sanguine Dictator",
   description: "Your war cries affect all targets within 30 feet. Whenever you take self-damage from your abilities, your nearby allies are galvanized, gaining bonus damage on their next strike.",
  },
  },
 ],
 },

 // Level 1-10 Meticulously Normalized Spell List
 spells: [

    // ===== NON-COMBAT & REACTION UTILITIES =====
    {
      id: "bsk_hunger_scent",
      name: "Hunger Scent",
      description: "Channel ancestral starvation to catch the scent of blood or wounded creatures up to 3 miles away. Reveals exact distance, direction, and whether the target is bleeding. Out of combat.",
      level: 1,
      spellType: "ACTION",
      icon: "Nature/Beast Mark",
      effectTypes: ["utility"],
      typeConfig: { school: "primal", icon: "Nature/Beast Mark", tags: ["utility", "tracking", "perception", "berserker"], castTime: 1, castTimeType: "IMMEDIATE" },
      targetingConfig: { targetingType: "self", rangeType: "self" },
      resourceCost: { actionPoints: 1, resourceTypes: ["health"], resourceValues: { health: 2 } },
      resolution: "NONE",
      utilityConfig: {
        utilityType: "perception",
        selectedEffects: [{ id: "hunger_scent_blood_trail", name: "Blood-Scent", description: "Catch the scent of blood or wounded creatures up to 3 miles away; learn exact distance, direction, and whether the target is bleeding.", mechanicsText: "Track blood or wounded creatures up to 3 miles; exact distance/direction; detects bleeding." }],
        duration: 0, durationUnit: "instant", concentration: false, power: "minor"
      },
      cooldownConfig: { cooldownType: "turn_based", cooldownValue: 0 },
      tags: ["utility", "tracking", "perception", "berserker"]
    },
    {
      id: "bsk_caldera_warmth",
      name: "Caldera Warmth",
      description: "Exhale boiling metabolic body heat to keep yourself and allies within 15ft warm and dry in blizzards, arctic temperatures, or freezing rains for 4 hours. Out of combat.",
      level: 1,
      spellType: "ACTION",
      icon: "Utility/Embraced by Fire",
      effectTypes: ["utility"],
      typeConfig: { school: "ember", icon: "Utility/Embraced by Fire", tags: ["utility", "environment", "survival", "berserker"], castTime: 1, castTimeType: "MINUTES" },
      targetingConfig: { targetingType: "area", rangeType: "self", areaType: "circle", areaSize: 15, targetRestrictions: ["ally", "self"] },
      resourceCost: { actionPoints: 1, resourceTypes: ["health"], resourceValues: { health: 4 } },
      resolution: "NONE",
      utilityConfig: {
        utilityType: "environment",
        selectedEffects: [{ id: "caldera_warmth_aura", name: "Caldera Aura", description: "You and allies within 15ft stay warm and dry in blizzards, arctic temperatures, or freezing rain for 4 hours. Out of combat.", mechanicsText: "Allies within 15ft: no mundane cold exposure for 4 hours." }],
        duration: 4, durationUnit: "hours", concentration: false, power: "minor"
      },
      cooldownConfig: { cooldownType: "turn_based", cooldownValue: 0 },
      tags: ["utility", "environment", "survival", "berserker"]
    },
    {
      id: "bsk_retaliatory_cleave",
      name: "Retaliatory Cleave",
      description: "REACTION: When hit in melee by an enemy, instantly retaliate with a vicious counter-cleave for smashing damage and ignite +10 Rage.",
      level: 2,
      spellType: "REACTION",
      icon: "Slashing/Slashing Cleave",
      effectTypes: ["damage"],
      typeConfig: { school: "smashing", icon: "Slashing/Slashing Cleave", tags: ["reaction", "melee", "damage", "berserker"], castTime: 0, castTimeType: "IMMEDIATE" },
      targetingConfig: { targetingType: "single", rangeType: "melee", rangeDistance: 5, targetRestrictions: ["enemy"] },
      resourceCost: { actionPoints: 0, resourceTypes: ["health"], resourceValues: { health: 3 } },
      cooldownConfig: { cooldownType: "turn_based", cooldownValue: 1 },
      damageConfig: { formula: "2d8 + strength", damageTypes: ["smashing"], resolution: "DICE" },
      tags: ["reaction", "melee", "damage", "berserker"]
    },
  

    // ===== EXPANDED BERSERKER MID-TIER SPELLS =====
    {
      id: "bsk_caldera_slam",
      name: "Caldera Slam",
      description: "Leap forward up to 20ft and slam your weapon into the ground, dealing smashing damage and knocking down adjacent enemies. Generates +15 Rage.",
      level: 4,
      spellType: "ACTION",
      icon: "Bludgeoning/Hammer Crush",
      effectTypes: ["damage", "control"],
      typeConfig: { school: "smashing", icon: "Bludgeoning/Hammer Crush", tags: ["damage", "aoe", "leap", "knockdown", "berserker"], castTime: 1, castTimeType: "IMMEDIATE" },
      targetingConfig: { targetingType: "area", rangeType: "ranged", rangeDistance: 20, areaType: "circle", areaSize: 10, targetRestrictions: ["enemy"] },
      resourceCost: { actionPoints: 2, resourceTypes: ["health"], resourceValues: { health: 5 }, classResource: { type: "rage", gain: 15 } },
      cooldownConfig: { cooldownType: "turn_based", cooldownValue: 1 },
      damageConfig: { formula: "3d10 + strength", damageTypes: ["smashing"], resolution: "DICE" },
      controlConfig: {
        controlType: "knockdown",
        duration: 1,
        durationUnit: "rounds",
        effects: [
          {
            id: "caldera_slam_knockdown",
            name: "Knocked Down",
            description: "Adjacent enemies are knocked down for 1 round.",
            config: { saveType: "strength", saveDC: 14, duration: 1, durationUnit: "rounds" }
          }
        ]
      },
      tags: ["damage", "aoe", "leap", "knockdown", "berserker"]
    },
    {
      id: "bsk_arterial_burst",
      name: "Arterial Surge",
      description: "Force adrenaline through your heart, gaining +2 AP and +10ft movement for 1 round. Generates +20 Rage. Suffer 1d6 self-damage.",
      level: 5,
      spellType: "ACTION",
      icon: "Utility/Empowered Warrior",
      effectTypes: ["buff"],
      typeConfig: { school: "smashing", icon: "Utility/Empowered Warrior", tags: ["buff", "self", "haste", "berserker"], castTime: 0, castTimeType: "IMMEDIATE" },
      targetingConfig: { targetingType: "self", rangeType: "self" },
      resourceCost: { actionPoints: 0, resourceTypes: ["health"], resourceValues: { health: 6 }, classResource: { type: "rage", gain: 20 } },
      resolution: "NONE",
      buffConfig: {
        buffType: "statEnhancement",
        effects: [{ id: "arterial_burst_overdrive", name: "Adrenal Overdrive", description: "+2 Action Points and +10ft movement for 1 round. You suffer 1d6 self-damage.", mechanicsText: "+2 AP, +10ft movement, 1 round; 1d6 self-damage." }],
        statModifiers: [
          { stat: "action_points", magnitude: 2, magnitudeType: "flat" },
          { stat: "movement_speed", magnitude: 10, magnitudeType: "flat" }
        ],
        durationValue: 1, durationType: "rounds", durationUnit: "rounds", concentrationRequired: false, canBeDispelled: true
      },
      cooldownConfig: { cooldownType: "turn_based", cooldownValue: 2 },
      tags: ["buff", "self", "haste", "berserker"]
    },
    {
      id: "bsk_unstoppable_onslaught",
      name: "Unstoppable Onslaught",
      description: "Charge through a 30ft line, striking all enemies in your path for slicing damage and ignoring all physical resistances and Damage Reduction (DR). Costs 30 Rage.",
      level: 7,
      spellType: "ACTION",
      icon: "Slashing/Slashing Cleave",
      effectTypes: ["damage"],
      typeConfig: { school: "slicing", icon: "Slashing/Slashing Cleave", tags: ["damage", "line", "pierce", "berserker"], castTime: 1, castTimeType: "IMMEDIATE" },
      targetingConfig: { targetingType: "line", rangeType: "self", areaSize: 30, targetRestrictions: ["enemy"] },
      resourceCost: { actionPoints: 2, resourceTypes: ["health"], resourceValues: { health: 10 }, classResource: { type: "rage", cost: 30 } },
      cooldownConfig: { cooldownType: "turn_based", cooldownValue: 2 },
      damageConfig: { formula: "6d8 + strength * 2", damageTypes: ["slicing"], resolution: "DICE" },
      tags: ["damage", "line", "pierce", "berserker"]
    },
  
 // ========================================
 // LEVEL 1 STARTING SPELLS (Flesh-Toll Starter Kit)
 // ========================================
 {
  id: "berserk_deaths_door_cleave",
  name: "Death's Door Cleave",
  description:
  "Draw strength from the wounds you carry. This cleave scales with your missing base HP, so it bites hardest when you are closest to death. Temporary HP never feeds the formula, and the action costs no Mana.",
  level: 1,
  spellType: "ACTION",
  icon: "Slashing/Cleave",

  typeConfig: {
  school: "smashing",
  icon: "Slashing/Cleave",
  tags: ["melee", "damage", "missing health", "berserker"],
  castTime: 1,
  castTimeType: "IMMEDIATE",
  },

  targetingConfig: {
  targetingType: "single",
  rangeType: "melee",
  rangeDistance: 5,
  targetRestrictions: ["enemy"],
  },

  resourceCost: {
  actionPoints: 1,
  mana: 0,
  resourceTypes: ["mana"],
  resourceValues: { mana: 0 },
  components: ["verbal", "somatic"],
  verbalText: "A raw, wounded snarl that forces the body past its last safe limit.",
  somaticText: "Swing low from the hip, letting the pain of the wound drive the blade through the enemy."
  },

  resolution: "DICE",
  effectTypes: ["damage"],

  damageConfig: {
  formula: "1d8 + caster_missing_health/4",
  damageTypes: ["slicing"],
  resolution: "DICE",
  description: "A vicious cleave that adds one quarter of the caster's missing base HP, rounded down."
  },

  cooldownConfig: {
  cooldownType: "turn_based",
  cooldownValue: 0,
  },

  tags: ["melee", "damage", "missing health", "berserker"],
 },
 {
  id: "berserk_hemorrhagic_strike",
  name: "Hemorrhagic Strike",
  description:
  "Heave your weapon with terrifying, uncontrolled force. Your muscles strain beyond their limit, dealing damage to yourself but building your Rage and tearing into your enemy.",
  level: 1,
  spellType: "ACTION",
  icon: "Slashing/Cross Slash",

  typeConfig: {
  school: "smashing",
  icon: "Slashing/Cross Slash",
  tags: ["melee", "damage", "rage generation", "starter", "self-damage"],
  castTime: 1,
  castTimeType: "IMMEDIATE",
  },

  targetingConfig: {
  targetingType: "single",
  rangeType: "melee",
  rangeDistance: 5,
  targetRestrictions: ["enemy"],
  },

  resourceCost: {
  actionPoints: 1,
  mana: 0,
  resourceTypes: ["mana", "rage_generation"],
  resourceValues: { mana: 0, rage_generation: 6 },
  classResource: { type: "rage", cost: -6 }, // Negative cost means generation
  components: ["verbal", "somatic"],
  verbalText: "A guttural, rattling gasp of raw exertion.",
  somaticText: "Heave your weapon back with explosive force, muscles visibly tearing as you force the blade forward."
  },

  resolution: "DICE",
  effectTypes: ["damage", "debuff"],

  damageConfig: {
  formula: "1d12 + strength",
  damageTypes: ["smashing", "stabbing", "slicing"],
  resolution: "DICE",
   description: "A brutal, devastating swing. Deals massive smashing damage, but the recoil snaps your own muscle fibers.",
  },

  debuffConfig: {
  debuffType: "statusEffect",
  effects: [
   {
   id: "self_laceration",
   name: "Self-Laceration",
   description: "Your tendons strain from the swing.",
   mechanicsText: "Take 1d4 smashing damage to self",
   statModifier: {
    stat: "health",
    magnitude: "-1d4",
    magnitudeType: "dice",
    formula: "-1d4"
   },
   },
  ],
  durationType: "instant",
  durationValue: 0,
  durationUnit: "instant",
  canBeDispelled: false,
  },

  triggerConfig: {
  triggers: [
   {
   id: "self_laceration_trigger",
   name: "Self-Laceration",
   triggerType: "on_cast",
   action: "Take 1d4 smashing damage to self upon swinging."
   }
  ]
  },

  cooldownConfig: {
  cooldownType: "turn_based",
  cooldownValue: 0,
  },

  tags: ["melee", "damage", "rage generation", "starter", "self-damage", "berserker"],

  rollableTable: {
  enabled: true,
  tableName: "Hemorrhagic Ruin",
  description: "Your desperate swinging causes unpredictable biological tears.",
  diceFormula: "1d20",
  resolutionType: "DICE",
  resolutionConfig: { diceType: "d20" },
  entries: [
   { range: { min: 1, max: 2 }, customName: "Tendon Rupture", effect: "Your shoulder dislocates. Take 1d6 damage and your next attack has disadvantage." },
   { range: { min: 3, max: 5 }, customName: "Shallow Gash", effect: "Normal damage. You take 1d4 recoil damage." },
   { range: { min: 6, max: 10 }, customName: "Savage Rent", effect: "Deal +1d6 smashing damage. You take 1d4 recoil." },
    { range: { min: 11, max: 15 }, customName: "Boiling Spray", effect: "Your boiling blood sprays the target. Deal +1d6 ember damage. Gain +2 additional Rage." },
    { range: { min: 16, max: 18 }, customName: "Deep Sunder", effect: "Deal +2d6 damage. Target is inflicted with Bleeding (1d4 damage/round for 2 rounds). Take 1d4 recoil." },
    { range: { min: 19, max: 20 }, customName: "Rage Meltdown", effect: "Apocalyptic swing. bypasses all Durability and DR. Deal +3d6 damage and gain +1d8 Rage. Take 2d4 recoil." },
  ],
  },
 },

 {
  id: "berserk_calloused_hide",
  name: "Calloused Hide",
  description:
  "Toggle a defensive posture: scar tissue hardens against strikes and feeds Rage when hit, but the rigid skin slows you and leaves you highly vulnerable to bleeding.",
  level: 1,
  spellType: "PASSIVE",
  icon: "Utility/Deflecting Shield",

  typeConfig: {
  school: "smashing",
  icon: "Utility/Deflecting Shield",
  tags: ["defense", "buff", "stance", "toggleable", "starter"],
  toggleable: true,
  exclusiveGroup: "berserker_stance",
  },

  targetingConfig: {
  targetingType: "self",
  rangeType: "self",
  },

  resourceCost: {
  actionPoints: 0,
  mana: 0,
  resourceTypes: ["mana"],
  resourceValues: { mana: 0 },
  components: ["somatic"],
  somaticText: "Flex your muscles until the skin splits, forcing thick, grey scar tissue to encase your torso like overlapping plates."
  },

  resolution: "NONE",
  effectTypes: ["buff"],

  buffConfig: {
  buffType: "statEnhancement",
  effects: [
   {
    id: "calloused_skin",
    name: "Calloused Skin",
    description: "Gain +2 Durability. Every time an enemy hits you with a melee attack, gain +1d4 Rage.",
    },
   {
   id: "rigid_flesh_drawback",
   name: "Rigid Flesh",
   description: "Your rigid flesh makes you slow and highly vulnerable to bleeding.",
   mechanicsText: "-5 ft Movement Speed, +2 damage taken from Bleed and Poison",
   statModifier: {
    stat: "movement_speed",
    magnitude: -5,
    magnitudeType: "flat",
   },
   },
  ],
  durationValue: 0,
  durationType: "permanent",
  durationUnit: "permanent",
  concentrationRequired: false,
  canBeDispelled: false,
  },

  triggerConfig: {
  triggers: [
   {
   id: "stance_on_hit",
   name: "Pain-Driven Heat",
   triggerType: "passive",
   action: "When hit by an enemy melee attack, gain +1d4 Rage."
   }
  ]
  },

  cooldownConfig: {
  cooldownType: "turn_based",
  cooldownValue: 0,
  },

  tags: ["defense", "buff", "stance", "toggleable", "starter", "berserker"],
 },

 {
  id: "berserk_boiling_veins",
  name: "Boiling Veins",
  description:
  "Toggle a terrifying offensive stance: melee attacks deal bonus ember/smashing and boil adrenaline rapidly, but your vessels rupture, burning your own life away each turn.",
  level: 1,
  spellType: "PASSIVE",
  icon: "Slashing/Bloody Slash",

  typeConfig: {
  school: "ember",
  icon: "Slashing/Bloody Slash",
  tags: ["damage", "buff", "stance", "toggleable", "starter", "self-damage"],
  toggleable: true,
  exclusiveGroup: "berserker_stance",
  },

  targetingConfig: {
  targetingType: "self",
  rangeType: "self",
  },

  resourceCost: {
  actionPoints: 0,
  mana: 0,
  resourceTypes: ["mana"],
  resourceValues: { mana: 0 },
  components: ["somatic"],
  somaticText: "Pound your chest over your heart until your veins bulge black and steam rises from your breath."
  },

  resolution: "NONE",
  effectTypes: ["buff"],

  buffConfig: {
  buffType: "statEnhancement",
  effects: [
   {
   id: "boiling_blood_strike",
   name: "Boiling Blood Strike",
   description: "Your melee attacks deal +1d4 bonus ember/smashing damage and generate +2 additional Rage on hit.",
   mechanicsText: "+1d4 bonus ember/smashing damage, +2 Rage on hit",
   statModifier: {
    stat: "damage",
    magnitude: "1d4",
    magnitudeType: "flat",
   },
   },
   {
   id: "vessel_rupture",
   name: "Vessel Rupture",
   description: "You lose 1 HP at the start of each of your turns as your boiling blood scorches your internal pathways.",
   mechanicsText: "Lose 1 HP at start of your turn",
   statModifier: {
    stat: "health",
    magnitude: -1,
    magnitudeType: "flat",
   },
   },
  ],
  durationValue: 0,
  durationType: "permanent",
  durationUnit: "permanent",
  concentrationRequired: false,
  canBeDispelled: false,
  },

  triggerConfig: {
  triggers: [
   {
   id: "boiling_veins_tick",
   name: "Vessel Rupture",
   triggerType: "start_of_turn",
   action: "Lose 1 HP as boiling blood scorches internal pathways."
   },
   {
   id: "boiling_veins_hit",
   name: "Boiling Blood Strike",
   triggerType: "on_hit",
   action: "Add +1d4 bonus ember/smashing damage and generate +2 Rage."
   }
  ]
  },

  cooldownConfig: {
  cooldownType: "turn_based",
  cooldownValue: 0,
  },

  tags: ["damage", "buff", "stance", "toggleable", "starter", "self-damage", "berserker"],
 },

 {
  id: "berserker_metabolic_burnout",
  name: "Metabolic Burnout & Death's Door",
  description:
  "CLASS PASSIVE. No self-healing or lifesteal. At 21+ Rage you enter pain-numbed frenzy and cannot receive ally healing; below 30% HP you reach Death's Door and attacks bypass physical resistances.",
  level: 1,
  spellType: "PASSIVE",
  icon: "General/Rage",
  effectTypes: ["passive", "debuff"],
  typeConfig: {
  school: "smashing",
  icon: "General/Rage",
  tags: ["passive", "berserker", "class-passive", "restriction", "weakness"],
  },
  targetingConfig: { targetingType: "self" },
  resourceCost: {
  actionPoints: 0,
  mana: 0,
  components: ["somatic"],
  somaticText: "The black veins of your anatomical corruption swell and pulse beneath your skin, hard and cold as stone."
  },
  resolution: "AUTOMATIC",
  debuffConfig: {
    debuffType: "statusEffect",
    effects: [
      {
        id: "no_self_heal",
        name: "Metabolic Burnout",
        description: "Permanent Biological Restriction",
        mechanicsText: "Cannot receive self-healing or lifesteal under any circumstances."
      },
      {
        id: "pain_numbed_frenzy",
        name: "Pain-Numbed Frenzy",
        description: "At 21+ Rage",
        mechanicsText: "Cannot receive healing from allies."
      },
      {
        id: "deaths_door",
        name: "Death's Door",
        description: "Below 30% HP",
        mechanicsText: "Your attacks completely bypass enemy physical resistances."
      }
    ],
    durationValue: 0,
    durationType: "permanent",
    durationUnit: "permanent"
  },
  triggerConfig: {
  triggers: [
   {
   id: "pain_numbed_frenzy",
   name: "Pain-Numbed Frenzy",
   triggerType: "passive",
   action: "While Rage is 21 or higher, you cannot receive healing from allies."
   },
   {
   id: "deaths_door",
   name: "Death's Door",
   triggerType: "passive",
   action: "When HP falls below 30%, attacks completely bypass enemy physical resistances."
   }
  ]
  },
  tags: ["passive", "berserker", "class-passive", "restriction", "starter"],
 },

 // ========================================
 // LEVEL 2 SPELLS (Frenzied Aggression)
 // ========================================
 {
  id: "berserk_frenzied_slash",
  name: "Frenzied Slash",
  description:
  "Swing in a wider, reckless arc. It consumes a portion of your Rage to shred the target, but the strain forces your own veins to leak.",
  level: 1,
  spellType: "ACTION",
  icon: "Slashing/Cleave",

  typeConfig: {
  school: "smashing",
  icon: "Slashing/Cleave",
  tags: ["melee", "damage", "rage cost", "self-damage", "starter", "level 1"],
  castTime: 1,
  castTimeType: "IMMEDIATE",
  },

  targetingConfig: {
  targetingType: "single",
  rangeType: "melee",
  rangeDistance: 5,
  targetRestrictions: ["enemy"],
  },

  resourceCost: {
  actionPoints: 1,
  mana: 0,
  resourceTypes: ["mana", "rage_cost"],
  resourceValues: { mana: 0, rage_cost: 8 },
  classResource: { type: "rage", cost: 8 },
  components: ["somatic"],
  somaticText: "Twist your torso past normal alignment, snapping muscle binds to unleash a wider greataxe sweep."
  },

  resolution: "DICE",
  effectTypes: ["damage", "debuff"],

  damageConfig: {
  formula: "2d6 + strength",
  damageTypes: ["smashing", "stabbing", "slicing"],
  resolution: "DICE",
  },

  debuffConfig: {
  debuffType: "statusEffect",
  effects: [
   {
   id: "muscle_leak",
   name: "Muscle Leak",
   description: "Your own muscle fibers leak from high pressure.",
   mechanicsText: "Take 1d4 smashing damage to self; target is inflicted with Bleeding (1d6/round for 2 rounds)",
   statModifier: {
    stat: "health",
    magnitude: "-1d4",
    magnitudeType: "dice",
    formula: "-1d4"
   },
   },
  ],
  durationType: "rounds",
  durationValue: 2,
  durationUnit: "rounds",
  canBeDispelled: false,
  },

  triggerConfig: {
  triggers: [
   {
   id: "frenzied_slash_recoil",
   name: "Vascular Recoil",
   triggerType: "on_cast",
   action: "Take 1d4 smashing damage to self as vascular pressure spikes."
   },
   {
   id: "frenzied_slash_bleed",
   name: "Arterial Shred",
   triggerType: "on_hit",
   action: "Target is inflicted with Bleeding, taking 1d6 damage per round for 2 rounds."
   }
  ]
  },

  cooldownConfig: {
  cooldownType: "turn_based",
  cooldownValue: 0,
  },

  tags: ["melee", "damage", "rage cost", "self-damage", "berserker"],
 },

 {
  id: "berserk_sanguine_howl",
  name: "Sanguine Howl",
  description:
  "Shout with such terrifying volume that your own lungs bleed. The visible shockwave shatters enemy resolve while sending your allies into a desperate frenzy.",
  level: 2,
  spellType: "ACTION",
  icon: "Utility/Overlords Command",

  typeConfig: {
  school: "smashing",
  icon: "Utility/Overlords Command",
  tags: ["aoe", "debuff", "buff", "shout", "rage cost"],
  castTime: 1,
  castTimeType: "IMMEDIATE",
  },

  targetingConfig: {
  targetingType: "area",
  rangeType: "self_centered",
  aoeShape: "circle",
  aoeParameters: { radius: 30 },
  targetRestrictions: ["any"],
  },

  resourceCost: {
  actionPoints: 1,
  mana: 0,
  resourceTypes: ["mana", "rage_cost"],
  resourceValues: { mana: 0, rage_cost: 10 },
  classResource: { type: "rage", cost: 10 },
  components: ["verbal", "somatic"],
  verbalText: "A blood-choked, chest-vibrating roar of pure anatomical madness.",
  somaticText: "Expand your ribcage past its capacity, spraying a fine crimson mist from your lungs as you bellow."
  },

  resolution: "SAVE",
  effectTypes: ["debuff", "buff"],

  debuffConfig: {
  debuffType: "statusEffect",
  effects: [
   {
   id: "terrorized",
   name: "Terrorized",
   description: "Enemies within 30 ft are Frightened (disadvantage on attack rolls) for 2 rounds. DC 14 Spirit save negates.",
   mechanicsText: "Enemies in 30 ft are Frightened (disadvantage on attack rolls) for 2 rounds"
   },
  ],
  savingThrow: {
   ability: "spirit",
   difficultyClass: 14,
   saveOutcome: "negates",
  },
  durationType: "rounds",
  durationValue: 2,
  durationUnit: "rounds",
  },

  buffConfig: {
  buffType: "statEnhancement",
  effects: [
   {
   id: "sanguine_ferocity",
   name: "Sanguine Ferocity",
   description: "Allies within 30 ft gain a +2 bonus to physical attack rolls for 2 rounds. You take 1d4 sonic damage from lung hemorrhaging.",
   mechanicsText: "Allies within 30 ft gain a +2 bonus to physical attack rolls; you take 1d4 sonic damage to self"
   },
  ],
  durationType: "rounds",
  durationValue: 2,
  durationUnit: "rounds",
  },

  triggerConfig: {
  triggers: [
   {
   id: "sanguine_howl_recoil",
   name: "Lung Hemorrhage",
   triggerType: "on_cast",
   action: "Take 1d4 sonic self-damage from internal lung hemorrhaging."
   },
   {
   id: "sanguine_howl_intimidate",
   name: "Intimidating Shockwave",
   triggerType: "on_cast",
   action: "Enemies within 30 ft must make a DC 14 Spirit save or become Frightened for 2 rounds."
   },
   {
   id: "sanguine_howl_ferocity",
   name: "Inspirational Bloodspray",
   triggerType: "on_cast",
   action: "Allies within 30 ft gain +2 to physical attacks as they witness your struggle."
   }
  ]
  },

  cooldownConfig: {
  cooldownType: "turn_based",
  cooldownValue: 3,
  },

  tags: ["aoe", "debuff", "buff", "shout", "rage cost", "berserker"],
 },

 // ========================================
 // LEVEL 3 SPELLS (Bone-Shattering Impact)
 // ========================================
 {
  id: "berserk_ruptured_leap",
  name: "Ruptured Leap",
  description:
  "Catapult your frame through the air and land with enough violence to sunder the earth. The impact shatters your own tibia, generating intense heat while leaving your foes crushed and broken.",
  level: 3,
  spellType: "ACTION",
  icon: "Utility/Speed Dash",

  typeConfig: {
  school: "smashing",
  icon: "Utility/Speed Dash",
  tags: ["aoe", "damage", "control", "rage generation", "self-damage"],
  castTime: 1,
  castTimeType: "IMMEDIATE",
  },

  targetingConfig: {
  targetingType: "area",
  rangeType: "ranged",
  rangeDistance: 30,
  aoeShape: "circle",
  aoeParameters: { radius: 15 },
  targetRestrictions: ["enemy"],
  },

  resourceCost: {
  actionPoints: 2,
  mana: 0,
  resourceTypes: ["mana", "rage_generation"],
  resourceValues: { mana: 0, rage_generation: 15 },
  classResource: { type: "rage", cost: -15 },
  components: ["somatic"],
  somaticText: "Push off with bone-splintering power, jumping up to 30 ft and crashing down feet-first into the earth."
  },

  resolution: "DICE",
  effectTypes: ["damage", "control", "debuff"],

  damageConfig: {
  formula: "2d8 + strength",
  damageTypes: ["smashing", "stabbing", "slicing"],
  resolution: "DICE",
  },

  controlConfig: {
  controlType: "knockdown",
  effects: [
   {
   id: "crushed_ground",
   name: "Crushed Ground",
   description: "Enemies in the landing zone are knocked prone. DC 14 Agility save negates.",
   config: {
    saveType: "agility",
    saveDC: 14,
   },
   },
  ],
  duration: 0,
  durationUnit: "instant",
  },

  debuffConfig: {
  debuffType: "statusEffect",
  effects: [
   {
   id: "shattered_tibia",
   name: "Shattered Tibia",
   description: "The violent landing crushes your own bone structure.",
   mechanicsText: "Take 1d6 smashing damage and -15 ft movement speed for 1 round",
   statModifier: {
    stat: "movement_speed",
    magnitude: -15,
    magnitudeType: "flat",
   },
   },
  ],
  durationType: "rounds",
  durationValue: 1,
  durationUnit: "rounds",
  },

  triggerConfig: {
  triggers: [
   {
   id: "ruptured_leap_recoil",
   name: "Shattered Tibia",
   triggerType: "on_cast",
   action: "Take 1d6 physical self-damage upon landing."
   },
   {
   id: "ruptured_leap_impact",
   name: "Tectonic Crash",
   triggerType: "on_cast",
   action: "Enemies in landing zone are knocked prone unless they pass a DC 14 Agility save."
   }
  ]
  },

  cooldownConfig: {
  cooldownType: "turn_based",
  cooldownValue: 3,
  },

  tags: ["aoe", "damage", "control", "rage generation", "self-damage", "berserker"],
 },

 {
  id: "berserk_pain_starvation",
  name: "Pain Starvation",
  description:
  "CLASS WEAKNESS. Going 2 full rounds without dealing melee damage causes adrenaline withdrawal: Rage decays 10 per round and you have disadvantage on Dodge and Agility checks.",
  level: 3,
  spellType: "PASSIVE",
  icon: "Exhausted",
  effectTypes: ["passive", "debuff"],
  typeConfig: {
  school: "smashing",
  icon: "Exhausted",
  tags: ["passive", "weakness", "berserker"],
  },
  targetingConfig: { targetingType: "self" },
  resourceCost: {
  actionPoints: 0,
  mana: 0,
  components: ["somatic"],
  somaticText: "Your limbs tremble and twitch uncontrollably as your metabolic rage freezes, starved of violence."
  },
  resolution: "AUTOMATIC",
  debuffConfig: {
    debuffType: "statusEffect",
    effects: [
      {
        id: "adrenaline_withdrawal",
        name: "Adrenaline Withdrawal",
        description: "After 2 rounds without dealing melee damage",
        mechanicsText: "Rage decays by 10 per round. Disadvantage on Dodge and Agility checks until melee damage is dealt."
      }
    ],
    durationValue: 0,
    durationType: "permanent",
    durationUnit: "permanent"
  },
  triggerConfig: {
  triggers: [
   {
   id: "pain_starvation_decay",
   name: "Adrenaline Withdrawal",
   triggerType: "end_of_turn",
   action: "If no melee damage was dealt to an enemy for 2 rounds, Rage decays by 10 per round and you suffer disadvantage on Dodge/Agility checks."
   }
  ]
  },
  tags: ["passive", "weakness", "berserker"],
 },

 // ========================================
  // LEVEL 4 SPELLS (Peak Self-Sacrifice)
 // ========================================
 {
  id: "berserk_carnage_strike",
  name: "Carnage Strike",
  description:
  "A reckless overhead cleave that splits flesh and plating alike. Your shoulder partially dislocates, but the target's physical resistance is completely ignored if they are already wounded.",
  level: 4,
  spellType: "ACTION",
  icon: "Bludgeoning/Mortal Strike",

  typeConfig: {
  school: "smashing",
  icon: "Bludgeoning/Mortal Strike",
  tags: ["melee", "damage", "execute", "rage cost", "self-damage"],
  castTime: 1,
  castTimeType: "IMMEDIATE",
  },

  targetingConfig: {
  targetingType: "single",
  rangeType: "melee",
  rangeDistance: 5,
  targetRestrictions: ["enemy"],
  },

  resourceCost: {
  actionPoints: 2,
  mana: 0,
  resourceTypes: ["mana", "rage_cost"],
  resourceValues: { mana: 0, rage_cost: 20 },
  classResource: { type: "rage", cost: 20 },
  components: ["somatic"],
  somaticText: "Raise your heavy weapon overhead with locking joints, bringing it down like a falling guillotine."
  },

  resolution: "DICE",
  effectTypes: ["damage", "debuff"],

  damageConfig: {
  formula: "3d12 + strength",
  damageTypes: ["smashing", "stabbing", "slicing"],
  resolution: "DICE",
  },

  debuffConfig: {
  debuffType: "statusEffect",
  effects: [
   {
   id: "shoulder_dislocation",
   name: "Shoulder Dislocation",
   description: "Your shoulder pops under the load.",
   mechanicsText: "Take 1d8 smashing damage and you cannot take Reactions for 1 round",
   statModifier: {
    stat: "health",
    magnitude: "-1d8",
    magnitudeType: "dice",
    formula: "-1d8"
   },
   },
  ],
  durationType: "rounds",
  durationValue: 1,
  durationUnit: "rounds",
  },

  triggerConfig: {
  triggers: [
   {
   id: "carnage_strike_recoil",
   name: "Shoulder Dislocation",
   triggerType: "on_cast",
   action: "Take 1d8 physical self-damage and lose your reaction for 1 round."
   },
   {
   id: "carnage_strike_execute",
   name: "Durability Shatter",
   triggerType: "on_hit",
   action: "If the target is wounded, completely ignore their physical resistances."
   }
  ]
  },

  cooldownConfig: {
  cooldownType: "turn_based",
  cooldownValue: 2,
  },

  tags: ["melee", "damage", "execute", "rage cost", "self-damage", "berserker"],
 },

 {
  id: "berserk_raging_defense",
  name: "Raging Defense",
  description:
   "Force your mind to block out the damage of your ruined frame. You gain massive temporary endurance, but the sheer physical exertion leaves you slow to react.",
  level: 4,
  spellType: "ACTION",
  icon: "Utility/Shield",

  typeConfig: {
  school: "smashing",
  icon: "Utility/Shield",
  tags: ["buff", "temp hp", "defense", "rage cost"],
  castTime: 1,
  castTimeType: "IMMEDIATE",
  },

  targetingConfig: {
  targetingType: "self",
  rangeType: "self",
  },

  resourceCost: {
  actionPoints: 1,
  mana: 0,
  resourceTypes: ["mana", "rage_cost"],
  resourceValues: { mana: 0, rage_cost: 25 },
  classResource: { type: "rage", cost: 25 },
  components: ["somatic"],
  somaticText: "Clench your fists until your fingernails cut your palms, ignoring the severity of current wounds."
  },

  resolution: "DICE",
  effectTypes: ["buff", "debuff"],

  buffConfig: {
  buffType: "statEnhancement",
  effects: [
   {
   id: "rage_resilience",
   name: "Rage Resilience",
   description: "Gain 3d8 + Constitution modifier temporary HP (NOT healing). Lasts 3 rounds.",
   mechanicsText: "Gain 3d8 + Constitution modifier temporary HP (Grit shield) for 3 rounds",
   statModifier: {
    stat: "temporary_hp",
    magnitude: "3d8",
    magnitudeType: "dice",
   },
   },
  ],
  durationType: "rounds",
  durationValue: 3,
  durationUnit: "rounds",
  },

  debuffConfig: {
  debuffType: "statusEffect",
  effects: [
   {
   id: "resilience_exhaustion",
   name: "Exertion Fatigue",
   description: "Your Agility is reduced by 2 for 3 rounds due to muscular locking.",
   mechanicsText: "-2 Agility for 3 rounds",
   statModifier: {
    stat: "agility",
    magnitude: -2,
    magnitudeType: "flat",
   },
   },
  ],
  durationType: "rounds",
  durationValue: 3,
  durationUnit: "rounds",
  },

  triggerConfig: {
  triggers: [
   {
   id: "raging_defense_shield",
   name: "Endurance Lock",
   triggerType: "on_cast",
   action: "Gain 3d8 + Constitution modifier Grit temporary HP (does not count as healing)."
   },
   {
   id: "raging_defense_exhaustion",
   name: "Muscular Stiffness",
   triggerType: "on_cast",
   action: "Your joints lock, reducing Agility by 2 for 3 rounds."
   }
  ]
  },

  cooldownConfig: {
  cooldownType: "turn_based",
  cooldownValue: 4,
  },

  tags: ["buff", "temp hp", "defense", "rage cost", "berserker"],
 },

 // ========================================
 // LEVEL 5 SPELLS (Threshold of Collapse)
 // ========================================
 {
  id: "berserk_cataclysmic_blow",
  name: "Cataclysmic Blow",
  description:
  "Slam your weapon forward with catastrophic force, sundering bones and sending the target flying. The impact reverberates through your own forearms, shattering your skeletal structural integrity.",
  level: 5,
  spellType: "ACTION",
  icon: "Bludgeoning/Mortal Strike",

  typeConfig: {
  school: "smashing",
  icon: "Bludgeoning/Mortal Strike",
  tags: ["melee", "damage", "control", "rage cost", "self-damage"],
  castTime: 1,
  castTimeType: "IMMEDIATE",
  },

  targetingConfig: {
  targetingType: "single",
  rangeType: "melee",
  rangeDistance: 5,
  targetRestrictions: ["enemy"],
  },

  resourceCost: {
  actionPoints: 3,
  mana: 0,
  resourceTypes: ["mana", "rage_cost"],
  resourceValues: { mana: 0, rage_cost: 35 },
  classResource: { type: "rage", cost: 35 },
  components: ["verbal", "somatic"],
  verbalText: "A deafening, beast-like bellow that ruptures vocal cords.",
  somaticText: "Slam your heavy weapon forward, letting the kinetic recoil sunder the flesh of your forearms."
  },

  resolution: "DICE",
  effectTypes: ["damage", "control", "debuff"],

  damageConfig: {
  formula: "4d10 + strength",
  damageTypes: ["smashing", "stabbing", "slicing"],
  resolution: "DICE",
  },

  controlConfig: {
  controlType: "knockdown",
  effects: [
   {
   id: "cataclysmic_shatter",
   name: "Bone Shatter",
   description: "Target is knocked back 15 ft and is Stunned for 1 round. DC 16 Constitution save negates the Stun.",
   config: {
    distance: 15,
    saveType: "constitution",
    saveDC: 16,
   },
   },
  ],
  duration: 1,
  durationUnit: "rounds",
  },

  debuffConfig: {
  debuffType: "statusEffect",
  effects: [
   {
   id: "forearm_splinters",
   name: "Forearm Splinters",
   description: "The violent shockwave cracks your own radius.",
   mechanicsText: "Take 2d6 smashing damage and -2 on attack rolls for 1 round",
   statModifier: {
    stat: "attack_rolls",
    magnitude: -2,
    magnitudeType: "flat",
   },
   },
  ],
  durationType: "rounds",
  durationValue: 1,
  durationUnit: "rounds",
  },

  triggerConfig: {
  triggers: [
   {
   id: "cataclysmic_blow_recoil",
   name: "Forearm Fracture",
   triggerType: "on_cast",
   action: "Take 2d6 physical self-damage and your attack rolls suffer a -2 penalty for 1 round."
   },
   {
   id: "cataclysmic_blow_shatter",
   name: "Concussive Impact",
   triggerType: "on_hit",
   action: "Target is knocked back 15 ft and Stunned for 1 round unless they pass a DC 16 Constitution save."
   }
  ]
  },

  cooldownConfig: {
  cooldownType: "turn_based",
  cooldownValue: 3,
  },

  tags: ["melee", "damage", "control", "rage cost", "self-damage", "berserker"],
 },

 {
  id: "berserk_unstoppable_force",
  name: "Unstoppable Force",
  description:
  "Force boiling adrenaline to lethal pressures: instantly rip free of all movement restraints and become immune to slows and paralysis, but your blood vessels burst, draining your life.",
  level: 5,
  spellType: "ACTION",
  icon: "Utility/Empowered Warrior",

  typeConfig: {
  school: "smashing",
  icon: "Utility/Empowered Warrior",
  tags: ["buff", "mobility", "rage cost", "self-damage"],
  castTime: 1,
  castTimeType: "IMMEDIATE",
  },

  targetingConfig: {
  targetingType: "self",
  rangeType: "self",
  },

  resourceCost: {
  actionPoints: 1,
  mana: 0,
  resourceTypes: ["mana", "rage_cost"],
  resourceValues: { mana: 0, rage_cost: 20 },
  classResource: { type: "rage", cost: 20 },
  components: ["somatic"],
  somaticText: "Rip and tear off any physical restraints or bonds with raw, bloody muscular force."
  },

  resolution: "NONE",
  effectTypes: ["buff", "debuff"],

  buffConfig: {
  buffType: "movementBuff",
  effects: [
   {
   id: "unrestrained",
   name: "Unrestrained Flow",
   description: "Immune to Slowed, Restrained, and Paralyzed. Movement speed is increased by 10 ft. Lasts 3 rounds.",
   mechanicsText: "Immune to Slowed, Restrained, and Paralyzed; +10 ft movement speed for 3 rounds",
   statModifier: {
    stat: "movement_speed",
    magnitude: 10,
    magnitudeType: "flat",
   },
   },
  ],
  durationType: "rounds",
  durationValue: 3,
  durationUnit: "rounds",
  },

  debuffConfig: {
  debuffType: "statusEffect",
  effects: [
   {
   id: "vascular_leak",
   name: "Vascular Burst",
   description: "Take 1d6 ember/smashing damage at the start of each of your turns as your veins burst.",
   mechanicsText: "Take 1d6 ember/smashing damage to self at start of turn for 3 rounds",
   statModifier: {
    stat: "health",
    magnitude: "-1d6",
    magnitudeType: "dice",
    formula: "-1d6"
   },
   },
  ],
  durationType: "rounds",
  durationValue: 3,
  durationUnit: "rounds",
  },

  triggerConfig: {
  triggers: [
   {
   id: "unstoppable_force_purge",
   name: "Restraint Purge",
   triggerType: "on_cast",
   action: "Instantly clear all Slowed, Restrained, and Paralyzed conditions from yourself."
   },
   {
   id: "unstoppable_force_leak",
   name: "Vascular Recoil",
   triggerType: "start_of_turn",
   action: "Take 1d6 ember/smashing damage to self at the start of each of your turns for 3 rounds."
   }
  ]
  },

  cooldownConfig: {
  cooldownType: "turn_based",
  cooldownValue: 4,
  },

  tags: ["buff", "mobility", "rage cost", "self-damage", "berserker"],
 },

 // ========================================
 // LEVEL 6 SPELLS (The Ultimate Execute)
 // ========================================
 {
  id: "berserk_obliterating_strike",
  name: "Obliterating Strike",
  description:
  "The ultimate Death's Door execute: channel your dying vitality into one slash that bypasses all damage resistances and shields. At critically low HP it splits the physical world.",
  level: 6,
  spellType: "ACTION",
  icon: "Slashing/Cleave",

  typeConfig: {
  school: "smashing",
  icon: "Slashing/Cleave",
  tags: ["melee", "damage", "execute", "rage cost", "self-damage"],
  castTime: 1,
  castTimeType: "IMMEDIATE",
  },

  targetingConfig: {
  targetingType: "single",
  rangeType: "melee",
  rangeDistance: 5,
  targetRestrictions: ["enemy"],
  },

  resourceCost: {
  actionPoints: 2,
  mana: 0,
  resourceTypes: ["mana", "rage_cost"],
  resourceValues: { mana: 0, rage_cost: 50 },
  classResource: { type: "rage", cost: 50 },
  components: ["verbal", "somatic"],
  verbalText: "A hoarse scream of absolute finality that bursts capillaries in your eyes.",
  somaticText: "Put every ounce of your structural momentum into a shattering, two-handed downward slash, ignoring the warning crunch of your shoulder joints."
  },

  resolution: "DICE",
  effectTypes: ["damage", "debuff"],

  damageConfig: {
  formula: "5d12 + strength",
  damageTypes: ["smashing", "stabbing", "slicing"],
  resolution: "DICE",
  },

  debuffConfig: {
  debuffType: "statusEffect",
  effects: [
   {
   id: "skeletal_fracture",
   name: "Skeletal Fracture",
   description: "Your own bones splinter from the strike. Take 3d6 smashing damage. If you were below 30% HP, this attack deals double damage (10d12 + Strength) and completely annihilates non-boss enemies.",
   mechanicsText: "Take 3d6 smashing damage; deals 2x damage and pulverizes non-bosses if under 30% HP",
   statModifier: {
    stat: "health",
    magnitude: "-3d6",
    magnitudeType: "dice",
    formula: "-3d6"
   }
   },
  ],
  durationType: "instant",
  durationValue: 0,
  durationUnit: "instant",
  },

  triggerConfig: {
  triggers: [
   {
   id: "obliterating_recoil",
   name: "Skeletal Recoil",
   triggerType: "on_cast",
   action: "Take 3d6 physical self-damage upon execution."
   },
   {
   id: "obliterating_execute",
   name: "Death's Door Pulverize",
   triggerType: "on_hit",
   action: "If you are below 30% HP, this attack deals double damage and completely pulverizes non-boss enemies."
   }
  ]
  },

  cooldownConfig: {
  cooldownType: "turn_based",
  cooldownValue: 5,
  },

  tags: ["melee", "damage", "execute", "rage cost", "self-damage", "berserker"],
 },

 {
  id: "berserk_wrath_berserker",
  name: "Wrath of the Berserker",
  description:
  "Enter a terrifying state where your heart pumps like a war drum. Your attack speed is doubled, but the systemic strain scorches your frame from within.",
  level: 6,
  spellType: "ACTION",
  icon: "General/Rage",

  typeConfig: {
  school: "smashing",
  icon: "General/Rage",
  tags: ["buff", "rage cost", "self-damage"],
  castTime: 1,
  castTimeType: "IMMEDIATE",
  },

  targetingConfig: {
  targetingType: "self",
  rangeType: "self",
  },

  resourceCost: {
  actionPoints: 1,
  mana: 0,
  resourceTypes: ["mana", "rage_cost"],
  resourceValues: { mana: 0, rage_cost: 40 },
  classResource: { type: "rage", cost: 40 },
  components: ["verbal", "somatic"],
  verbalText: "A rapid, chest-vibrating hyperventilation that rises into an animalistic screech.",
  somaticText: "Beat your chest rhythmically like a hammer, forcing your pulse to accelerate to terrifying, lethal speeds."
  },

  resolution: "NONE",
  effectTypes: ["buff", "debuff"],

  buffConfig: {
  buffType: "statEnhancement",
  effects: [
   {
   id: "heart_overdrive",
   name: "Heart Overdrive",
   description: "Gain +1 extra action point per turn. All attack rolls have advantage. Lasts 3 rounds.",
   mechanicsText: "+1 extra action point per turn, advantage on all attack rolls for 3 rounds",
   statModifier: {
    stat: "action_points",
    magnitude: 1,
    magnitudeType: "flat",
   },
   },
  ],
  durationType: "rounds",
  durationValue: 3,
  durationUnit: "rounds",
  },

  debuffConfig: {
  debuffType: "statusEffect",
  effects: [
   {
   id: "cardiac_strain",
   name: "Cardiac Strain",
   description: "Take 1d8 smashing damage at the start of your turn. You cannot be targeted by friendly healing spells.",
   mechanicsText: "Take 1d8 smashing damage to self at start of turn; cannot be healed by allies",
   statModifier: {
    stat: "health",
    magnitude: "-1d8",
    magnitudeType: "dice",
    formula: "-1d8"
   }
   },
  ],
  durationType: "rounds",
  durationValue: 3,
  durationUnit: "rounds",
  },

  triggerConfig: {
  triggers: [
   {
   id: "wrath_cardiac_strain",
   name: "Cardiac Recoil",
   triggerType: "start_of_turn",
   action: "Take 1d8 smashing damage at the start of your turn for 3 rounds."
   },
   {
   id: "wrath_healing_block",
   name: "Sanguine Isolation",
   triggerType: "passive",
   action: "You cannot be targeted by friendly healing spells during this rage."
   }
  ]
  },

  cooldownConfig: {
  cooldownType: "turn_based",
  cooldownValue: 6,
  },

  tags: ["buff", "rage cost", "self-damage", "berserker"],
 },

 // ========================================
 // LEVEL 7 SPELLS (Unmitigated Bloodletting)
 // ========================================
 {
  id: "berserk_blood_frenzy",
  name: "Blood Frenzy",
  description:
  "Toggle a tragic state where you paint the arena in your own boiling blood. Your attacks spray boiling liquid, dealing intense bonus damage, but the vascular pressure slowly leaks your life away.",
  level: 7,
  spellType: "STATE",
  icon: "Necrotic/Blood Skull",

  typeConfig: {
  school: "ember",
  icon: "Necrotic/Blood Skull",
  tags: ["buff", "damage", "toggleable", "rage cost", "self-damage"],
  toggleable: true,
  exclusiveGroup: "berserker_stance",
  castTime: 1,
  castTimeType: "IMMEDIATE",
  },

  targetingConfig: {
  targetingType: "self",
  rangeType: "self",
  },

  resourceCost: {
  actionPoints: 1,
  mana: 0,
  resourceTypes: ["mana", "rage_cost"],
  resourceValues: { mana: 0, rage_cost: 30 },
  classResource: { type: "rage", cost: 30 },
  components: ["somatic"],
  somaticText: "Slash your own forearms before entering battle, letting your pressurized, boiling blood spray over your weapons."
  },

  resolution: "NONE",
  effectTypes: ["buff", "debuff"],

  buffConfig: {
  buffType: "statEnhancement",
  effects: [
   {
   id: "boiling_blood_spray",
   name: "Boiling Blood Spray",
   description: "All melee attacks deal +2d6 bonus ember/smashing damage. bypasses 50% of enemy Durability and DR.",
   mechanicsText: "Melee attacks deal +2d6 bonus ember/smashing damage and bypass 50% Durability and DR",
   statModifier: {
    stat: "damage",
    magnitude: "2d6",
    magnitudeType: "flat",
   },
   },
  ],
  durationType: "permanent",
  durationUnit: "permanent",
  },

  debuffConfig: {
  debuffType: "statusEffect",
  effects: [
   {
   id: "arterial_hemorrhage",
   name: "Arterial Hemorrhage",
   description: "You cannot receive healing from any source. You take 2 HP bleeding damage at the end of each round.",
   mechanicsText: "Cannot receive healing from any source; take 2 smashing damage at end of round",
   statModifier: {
    stat: "health",
    magnitude: -2,
    magnitudeType: "flat",
    formula: "-2"
   }
   },
  ],
  durationType: "permanent",
  durationUnit: "permanent",
  },

  triggerConfig: {
  triggers: [
   {
   id: "blood_frenzy_spray",
   name: "Arterial Stance",
   triggerType: "passive",
   action: "melee attacks deal +2d6 bonus ember/smashing damage and bypass 50% of enemy Durability and DR while active."
   },
   {
   id: "blood_frenzy_leak",
   name: "Slow Bleed",
   triggerType: "end_of_round",
   action: "Take 2 HP physical self-damage at the end of each round."
   }
  ]
  },

  cooldownConfig: {
  cooldownType: "turn_based",
  cooldownValue: 0,
  },

  tags: ["buff", "damage", "toggleable", "rage cost", "self-damage", "berserker"],
 },

 // ========================================
 // LEVEL 8 SPELLS (Denying the Grave)
 // ========================================
 {
  id: "berserk_immortal_rage",
  name: "Immortal Rage",
  description:
  "Refuse death: lock your muscular structure, ignoring mortal injuries. You cannot die or fall unconscious and cannot drop below 1 HP, but the toll is catastrophic when the rage fades.",
  level: 8,
  spellType: "ACTION",
  icon: "Necrotic/Drain Soul",

  typeConfig: {
  school: "smashing",
  icon: "Necrotic/Drain Soul",
  tags: ["buff", "immortality", "rage cost", "self-damage"],
  castTime: 1,
  castTimeType: "IMMEDIATE",
  },

  targetingConfig: {
  targetingType: "self",
  rangeType: "self",
  },

  resourceCost: {
  actionPoints: 3,
  mana: 0,
  resourceTypes: ["mana", "rage_cost"],
  resourceValues: { mana: 0, rage_cost: 60 },
  classResource: { type: "rage", cost: 60 },
  components: ["verbal", "somatic"],
  verbalText: "A continuous, furious, white-hot shriek of raw defiance.",
  somaticText: "Lock your joints and bones completely, ignoring structural breaks to keep fighting."
  },

  resolution: "NONE",
  effectTypes: ["buff", "debuff"],

  buffConfig: {
  buffType: "statusEffectBuff",
  effects: [
   {
   id: "death_defied",
   name: "Death Defied",
   description: "Immune to death and lethal damage. HP cannot drop below 1. Lasts 3 rounds.",
   mechanicsText: "Immune to death and lethal damage; HP cannot drop below 1 for 3 rounds"
   },
  ],
  durationValue: 3,
  durationType: "rounds",
  durationUnit: "rounds",
  },

  debuffConfig: {
  debuffType: "statusEffect",
  effects: [
   {
   id: "lethal_exhaustion",
   name: "Lethal Exhaustion",
   description: "When this state ends, your body collapses: take 5d6 unresistable exhaustion damage and you are Stunned for 1 round.",
   mechanicsText: "Take 5d6 unresistable damage and Stunned for 1 round when rage ends",
   statModifier: {
    stat: "health",
    magnitude: "-5d6",
    magnitudeType: "dice",
    formula: "-5d6"
   }
   },
  ],
  durationType: "rounds",
  durationValue: 3,
  durationUnit: "rounds",
  },

  triggerConfig: {
  triggers: [
   {
   id: "immortal_rage_defy",
   name: "Grave Defiance",
   triggerType: "passive",
   action: "You cannot die, fall unconscious, or drop below 1 HP for 3 rounds."
   },
   {
   id: "immortal_rage_fallout",
   name: "Lethal Backlash",
   triggerType: "on_fade",
   action: "When the effect ends, take 5d6 unresistable physical exhaustion damage and be Stunned for 1 round."
   }
  ]
  },

  cooldownConfig: {
  cooldownType: "turn_based",
  cooldownValue: 8,
  },

  tags: ["buff", "immortality", "rage cost", "self-damage", "berserker"],
 },

 {
  id: "berserk_earthshaker_slam",
  name: "Earthshaker Slam",
  description:
  "Slam your heavy arms into the earth with massive force. The seismic shockwave drags enemies toward your position while fracturing your own wrists.",
  level: 8,
  spellType: "ACTION",
  icon: "Bludgeoning/Mortal Strike",

  typeConfig: {
  school: "smashing",
  icon: "Bludgeoning/Mortal Strike",
  tags: ["aoe", "damage", "control", "rage cost", "self-damage"],
  castTime: 1,
  castTimeType: "IMMEDIATE",
  },

  targetingConfig: {
  targetingType: "area",
  rangeType: "self_centered",
  aoeShape: "circle",
  aoeParameters: { radius: 30 },
  targetRestrictions: ["enemy"],
  },

  resourceCost: {
  actionPoints: 3,
  mana: 0,
  resourceTypes: ["mana", "rage_cost"],
  resourceValues: { mana: 0, rage_cost: 50 },
  classResource: { type: "rage", cost: 50 },
  components: ["verbal", "somatic"],
  verbalText: "A chest-shaking, window-rattling roar of destruction.",
  somaticText: "Leap slightly and slam both heavy weapons or fists straight into the ground with bone-shattering force."
  },

  resolution: "SAVE",
  effectTypes: ["damage", "control", "debuff"],

  damageConfig: {
  formula: "5d8 + strength",
  damageTypes: ["smashing", "stabbing", "slicing"],
  resolution: "DICE",
  savingThrow: {
   ability: "constitution",
   difficultyClass: 18,
   saveOutcome: "half_damage",
  },
  },

  controlConfig: {
  controlType: "forcedMovement",
  effects: [
   {
   id: "seismic_drag",
   name: "Seismic Drag",
   description: "Enemies are dragged 15 ft toward you by the fracturing ground.",
   config: {
    distance: 15,
    movementType: "pull",
   },
   },
  ],
  duration: 0,
  durationUnit: "instant",
  },

  debuffConfig: {
  debuffType: "statusEffect",
  effects: [
   {
   id: "fractured_wrists",
   name: "Fractured Wrists",
   description: "Your own wrists crack under the impact. Take 2d6 smashing damage and your melee attacks have disadvantage next turn.",
   mechanicsText: "Take 2d6 smashing damage and disadvantage on melee attacks next turn",
   statModifier: {
    stat: "health",
    magnitude: "-2d6",
    magnitudeType: "dice",
    formula: "-2d6"
   }
   },
  ],
  durationType: "rounds",
  durationValue: 1,
  durationUnit: "rounds",
  },

  triggerConfig: {
  triggers: [
   {
   id: "earthshaker_wrists",
   name: "Wrist Fracture",
   triggerType: "on_cast",
   action: "Take 2d6 physical self-damage upon slam."
   },
   {
   id: "earthshaker_pull",
   name: "Seismic Pull",
   triggerType: "on_hit",
   action: "Drag all affected enemies 15 ft toward you."
   }
  ]
  },

  cooldownConfig: {
  cooldownType: "turn_based",
  cooldownValue: 5,
  },

  tags: ["aoe", "damage", "control", "rage cost", "self-damage", "berserker"],
 },

 // ========================================
 // LEVEL 9 SPELLS (Apocalyptic Exertion)
 // ========================================
 {
  id: "berserk_primal_cataclysm",
  name: "Primal Cataclysm",
  description:
  "Strike the ground, tearing your own muscle to unleash a 25ft shockwave: 6d10 + Strength smashing to nearby foes (DC 19 Con half). You suffer 4d6 smashing and lose 4 Durability for 2 rounds.",
  level: 9,
  spellType: "ACTION",
  icon: "Arcane/Missile",

  typeConfig: {
  school: "smashing",
  icon: "Arcane/Missile",
  tags: ["aoe", "damage", "rage cost", "self-damage"],
  castTime: 1,
  castTimeType: "IMMEDIATE",
  },

  targetingConfig: {
  targetingType: "area",
  rangeType: "self_centered",
  aoeShape: "circle",
  aoeParameters: { radius: 25 },
  targetRestrictions: ["enemy"],
  },

  resourceCost: {
  actionPoints: 4,
  mana: 0,
  resourceTypes: ["mana", "rage_cost"],
  resourceValues: { mana: 0, rage_cost: 70 },
  classResource: { type: "rage", cost: 70 },
  components: ["verbal", "somatic"],
  verbalText: "A blood-spitting, guttural roar of explosive release.",
  somaticText: "Force your adrenaline past its ceiling, driving your weapons into the earth with massive force."
  },

  resolution: "SAVE",
  effectTypes: ["damage", "debuff"],

  damageConfig: {
  formula: "6d10 + strength",
  damageTypes: ["smashing", "stabbing", "slicing"],
  resolution: "DICE",
  savingThrow: {
   ability: "constitution",
   difficultyClass: 19,
   saveOutcome: "half_damage",
  },
  },

  debuffConfig: {
  debuffType: "statusEffect",
  effects: [
   {
   id: "systemic_muscle_tear",
    name: "Systemic Tear",
    description: "Your muscular system begins to fail. Take 4d6 smashing damage and your Durability is reduced by 4 for 2 rounds.",
    mechanicsText: "Take 4d6 smashing damage and -4 Durability for 2 rounds",
    },
  ],
  durationType: "rounds",
  durationValue: 2,
  durationUnit: "rounds",
  },

  triggerConfig: {
  triggers: [
   {
   id: "cataclysm_muscle_tear",
   name: "Systemic Rip",
   triggerType: "on_cast",
   action: "Take 4d6 physical self-damage and suffer -4 Durability for 2 rounds."
   }
  ]
  },

  cooldownConfig: {
  cooldownType: "turn_based",
  cooldownValue: 6,
  },

  tags: ["aoe", "damage", "rage cost", "self-damage", "berserker"],
 },

 {
  id: "berserk_veterans_resolve",
  name: "Veteran's Resolve",
  description:
   "Focus intense pain into deadly accuracy: melee attacks gain a flat damage bonus, but the frenzy demands constant aggression; a turn without attacking collapses your focus.",
  level: 9,
  spellType: "ACTION",
  icon: "General/Rage",

  typeConfig: {
  school: "smashing",
  icon: "General/Rage",
  tags: ["buff", "rage cost", "self-damage"],
  castTime: 1,
  castTimeType: "IMMEDIATE",
  },

  targetingConfig: {
  targetingType: "self",
  rangeType: "self",
  },

  resourceCost: {
  actionPoints: 1,
  mana: 0,
  resourceTypes: ["mana", "rage_cost"],
  resourceValues: { mana: 0, rage_cost: 45 },
  classResource: { type: "rage", cost: 45 },
  components: ["somatic"],
  somaticText: "Close your eyes briefly in the blood spray, focusing every fiber of your muscle memory into pure murder."
  },

  resolution: "NONE",
  effectTypes: ["buff", "debuff"],

  buffConfig: {
  buffType: "statEnhancement",
  effects: [
   {
   id: "fatal_precision",
   name: "Fatal Precision",
   description: "Your melee attacks deal +10 flat smashing damage. Lasts 3 rounds.",
   mechanicsText: "Melee attacks deal +10 flat smashing damage for 3 rounds",
   statModifier: {
    stat: "damage",
    magnitude: 10,
    magnitudeType: "flat",
   },
   },
  ],
  durationValue: 3,
  durationType: "rounds",
  durationUnit: "rounds",
  },

  debuffConfig: {
  debuffType: "statusEffect",
  effects: [
   {
   id: "precision_strain",
   name: "Precision Strain",
   description: "Take 1d10 smashing damage at the end of each round. If you go a turn without attacking, this effect ends immediately.",
   mechanicsText: "Take 1d10 smashing damage at end of turn; buff ends early if no attacks are made",
   statModifier: {
    stat: "health",
    magnitude: "-1d10",
    magnitudeType: "dice",
    formula: "-1d10"
   }
   },
  ],
  durationValue: 3,
  durationType: "rounds",
  durationUnit: "rounds",
  },

  triggerConfig: {
  triggers: [
   {
   id: "precision_end_damage",
   name: "Precision Backlash",
   triggerType: "end_of_turn",
   action: "Take 1d10 physical self-damage at the end of each turn for 3 rounds."
   },
   {
   id: "precision_attack_check",
   name: "Aggression Keep",
   triggerType: "passive",
   action: "If you do not make a melee attack on your turn, this stance ends instantly."
   }
  ]
  },

  cooldownConfig: {
  cooldownType: "turn_based",
  cooldownValue: 5,
  },

  tags: ["buff", "rage cost", "self-damage", "berserker"],
 },

 // ========================================
 // LEVEL 10 SPELLS (The Meltdown Apex)
 // ========================================
 {
  id: "berserk_cataclysmic_fury",
  name: "Cataclysmic Fury",
  description:
  "The ultimate explosion of Rage. Release every ounce of accumulated adrenaline in a catastrophic blast. The pressure nearly ruptures your heart, but turns all nearby life into ash.",
  level: 10,
  spellType: "ACTION",
  icon: "Fire/Fiery Comet",

  typeConfig: {
  school: "smashing",
  icon: "Fire/Fiery Comet",
  tags: ["aoe", "damage", "execute", "rage cost", "self-damage"],
  castTime: 1,
  castTimeType: "IMMEDIATE",
  },

  targetingConfig: {
  targetingType: "area",
  rangeType: "self_centered",
  aoeShape: "circle",
  aoeParameters: { radius: 30 },
  targetRestrictions: ["enemy"],
  },

  resourceCost: {
  actionPoints: 4,
  mana: 0,
  resourceTypes: ["mana", "rage_cost"],
  resourceValues: { mana: 0, rage_cost: 90 },
  classResource: { type: "rage", cost: 90 },
  components: ["verbal", "somatic"],
  verbalText: "A world-ending, blood-choked screech of catastrophic fury.",
  somaticText: "Force all Rage outward in a thermal, seismic blast that literally cracks your own breastbone."
  },

  resolution: "SAVE",
  effectTypes: ["damage", "debuff"],

  damageConfig: {
  formula: "8d12 + strength",
  damageTypes: ["smashing", "stabbing", "slicing"],
  resolution: "DICE",
  savingThrow: {
   ability: "constitution",
   difficultyClass: 20,
   saveOutcome: "half_damage",
  },
  },

  debuffConfig: {
  debuffType: "statusEffect",
  effects: [
   {
   id: "cardiac_rupture",
   name: "Cardiac Rupture",
   description: "Your heart wall tears under the load. Take 5d8 unresistable smashing damage.",
   mechanicsText: "Take 5d8 unresistable smashing damage to self",
   statModifier: {
    stat: "health",
    magnitude: "-5d8",
    magnitudeType: "dice",
    formula: "-5d8"
   }
   },
  ],
  durationType: "instant",
  durationValue: 0,
  durationUnit: "instant",
  },

  triggerConfig: {
  triggers: [
   {
   id: "cardiac_rupture_recoil",
   name: "Aortic Rupture",
   triggerType: "on_cast",
   action: "Take 5d8 unresistable smashing damage to self upon execution."
   }
  ]
  },

  cooldownConfig: {
  cooldownType: "encounter",
  cooldownValue: 1,
  },

  tags: ["aoe", "damage", "execute", "rage cost", "self-damage", "berserker"],

  rollableTable: {
  enabled: true,
  tableName: "Cataclysmic Aftermath",
  description: "Your final explosion of rage creates a catastrophic shockwave on the physical plane.",
  diceFormula: "1d20",
  resolutionType: "DICE",
  resolutionConfig: { diceType: "d20" },
  entries: [
   { range: { min: 1, max: 2 }, customName: "Cardiac Rupture", effect: "Your heart ruptures completely. Take 8d8 smashing damage and you are Stunned for 2 rounds." },
   { range: { min: 3, max: 5 }, customName: "Systemic Collapse", effect: "Normal damage. You collapse to 1 HP. Your Rage is reset to 0." },
   { range: { min: 6, max: 12 }, customName: "Scorched Earth", effect: "All affected enemies are knocked prone and take +2d6 ember damage. You take normal self-damage." },
   { range: { min: 13, max: 17 }, customName: "Boiling Shockwave", effect: "All affected enemies take +4d6 ember damage. Area is ignited (1d8 ember/round for 3 rounds)." },
   { range: { min: 18, max: 20 }, customName: "Ragnarok Manifest", effect: "The blast sunders the room. All enemies take double damage (16d12 + Strength). Non-bosses are pulverized completely. You heal to full HP from pure adrenaline, and all your abilities are reset. Self-damage is completely bypassed." },
  ],
  },
 },

 {
  id: "berserk_battle_incarnate",
  name: "Battle Incarnate",
  description:
  "Transform into an unstoppable colossus: boiling blood hardens into living stone, replacing all Rage state bonuses. The transformation is absolute; you cannot dodge, block, or retreat, only attack.",
  level: 10,
  spellType: "ACTION",
  icon: "Bludgeoning/Blood Punch",

  typeConfig: {
  school: "smashing",
  icon: "Bludgeoning/Blood Punch",
  tags: ["transformation", "buff", "rage cost", "self-damage"],
  castTime: 1,
  castTimeType: "IMMEDIATE",
  },

  targetingConfig: {
  targetingType: "self",
  rangeType: "self",
  },

  resourceCost: {
  actionPoints: 4,
  mana: 0,
  resourceTypes: ["mana", "rage_cost"],
  resourceValues: { mana: 0, rage_cost: 80 },
  classResource: { type: "rage", cost: 80 },
  components: ["verbal", "somatic"],
  verbalText: "A booming, monotonous roar of singular, murderous focus.",
  somaticText: "Tense your entire body, locking your arms and shoulders into heavy war-harness posture as grey scar-plates cement over your joints."
  },

  resolution: "NONE",
  effectTypes: ["transformation", "debuff"],

  transformationConfig: {
  transformationtype: "smashing",
  targetType: "self",
  duration: 3,
  durationUnit: "rounds",
  power: "major",
  newForm: "Battle Incarnate",
  description: "Transform into war itself. Your standard Rage thresholds are replaced by absolute combat perfection.",
  grantedAbilities: [
   {
   id: "incarnate_strike_bonus",
   name: "Incarnate Fury",
   description: "+10 flat damage on all physical attacks. All attacks have advantage.",
   },
   {
   id: "incarnate_resilience",
   name: "Unyielding Husk",
   description: "+4 Durability and +4 DR. Complete immunity to all conditions.",
   },
  ],
  },

  debuffConfig: {
  debuffType: "statusEffect",
  effects: [
   {
   id: "no_retreat",
   name: "No Retreat",
   description: "You cannot take defensive actions, disengage, or move away from enemies. You take 2d8 smashing damage when the transformation ends.",
   mechanicsText: "No retreat/defensive actions allowed; take 2d8 smashing damage when transformation ends",
   statModifier: {
    stat: "health",
    magnitude: "-2d8",
    magnitudeType: "dice",
    formula: "-2d8"
   }
   },
  ],
  durationType: "rounds",
  durationValue: 3,
  durationUnit: "rounds",
  },

  triggerConfig: {
  triggers: [
   {
   id: "incarnate_no_retreat",
   name: "Murder Stance",
   triggerType: "passive",
   action: "You are locked in place and cannot disengage, dodge, block, or retreat."
   },
   {
   id: "incarnate_burnout",
   name: "Transformation Fatigue",
   triggerType: "on_fade",
   action: "Take 2d8 physical self-damage when the form ends."
   }
  ]
  },

  cooldownConfig: {
  cooldownType: "encounter",
  cooldownValue: 1,
  },

  tags: ["transformation", "buff", "rage cost", "self-damage", "berserker"],
 },

 {
  id: "berserk_primal_apex",
  name: "Primal Apex",
  description:
  "Unlock the pinnacle of anatomical destruction, forcing your metabolic rate up 500%. Nearby enemies tremble before a walking force of ruin, but your muscles burn off the bone.",
  level: 10,
  spellType: "ACTION",
  icon: "General/Fiery Rage",

  typeConfig: {
  school: "smashing",
  icon: "General/Fiery Rage",
  tags: ["transformation", "buff", "rage cost", "self-damage"],
  castTime: 1,
  castTimeType: "IMMEDIATE",
  },

  targetingConfig: {
  targetingType: "self",
  rangeType: "self",
  },

  resourceCost: {
  actionPoints: 4,
  mana: 0,
  resourceTypes: ["mana", "rage_cost"],
  resourceValues: { mana: 0, rage_cost: 100 },
  classResource: { type: "rage", cost: 100 },
  components: ["verbal", "somatic"],
  verbalText: "An ear-splitting, primal scream of unmatched predatory dominance.",
  somaticText: "Rupture every capillary in your eyes and face, turning your vision blood-red as you force your body beyond its mechanical limits."
  },

  resolution: "NONE",
  effectTypes: ["transformation", "debuff"],

  transformationConfig: {
  transformationtype: "smashing",
  targetType: "self",
  duration: 3,
  durationUnit: "rounds",
  power: "major",
  newForm: "Primal Apex",
  description: "Become the absolute predator. You burn away your remaining life to force complete physical domination.",
  grantedAbilities: [
   {
   id: "apex_devastation",
   name: "+15 Damage Bonus",
   description: "All physical attacks deal +15 flat damage. Critical range is expanded to 18-20.",
   },
   {
   id: "apex_stone_flesh",
   name: "Predator Resilience",
   description: "Gain 50% damage resistance to all damage types. Immune to all control conditions.",
   },
  ],
  },

  debuffConfig: {
  debuffType: "statusEffect",
  effects: [
   {
   id: "predator_burnout",
   name: "Predator Burnout",
   description: "You take 4d8 unresistable physical exhaustion damage when the transformation ends, and you are Exhausted (disadvantage on all rolls) for 2 rounds.",
   mechanicsText: "Take 4d8 unresistable damage and Exhausted (disadvantage on all rolls) for 2 rounds when form ends",
   statModifier: {
    stat: "health",
    magnitude: "-4d8",
    magnitudeType: "dice",
    formula: "-4d8"
   }
   },
  ],
  durationType: "rounds",
  durationValue: 3,
  durationUnit: "rounds",
  },

  triggerConfig: {
  triggers: [
   {
   id: "predator_apex_burnout",
   name: "Overheat Fallout",
   triggerType: "on_fade",
   action: "Take 4d8 unresistable smashing damage and suffer the Exhausted condition for 2 rounds."
   }
  ]
  },

  cooldownConfig: {
  cooldownType: "encounter",
  cooldownValue: 1,
  },

  tags: ["transformation", "buff", "rage cost", "self-damage", "berserker"],
 },

  {
  "id": "berserk_roar_unyielding",
  "name": "Roar of the Unyielding",
  "description": "Let loose a chest-rumbling, low-frequency battle growl. The sheer acoustic shockwave snuffs nearby torches, cracks brittle glassware, and asserts your absolute dominance over local beasts.",
  "level": 1,
  "spellType": "ACTION",
  "icon": "Utility/Shout",
  "typeConfig": {
   "school": "smashing",
   "icon": "Utility/Shout",
   "tags": [
   "utility",
   "roleplay",
   "berserker"
   ],
   "castTime": 1,
   "castTimeType": "IMMEDIATE"
  },
  "targetingConfig": {
   "targetingType": "area",
   "rangeType": "self_centered",
   "aoeShape": "circle",
   "aoeParameters": {
   "radius": 15
   },
   "targetRestrictions": []
  },
  "resourceCost": {
   "actionPoints": 1,
   "resourceTypes": [],
   "resourceValues": {},
   "components": [
   "verbal"
   ],
   "verbalText": "A deep, guttural, earth-shaking growl of raw battle-fury."
  },
  "resolution": "NONE",
  "effectTypes": [
   "buff"
  ],
  "buffConfig": {
   "buffType": "custom",
   "effects": [
   {
    "id": "roar_unyielding_intimidation",
    "name": "Unyielding Presence",
    "description": "Gain advantage on all Intimidation checks for 10 minutes. Weak wild animals are frightened and flee the area.",
    "mechanicsText": "Advantage on Intimidation checks. Harmless wild beasts flee."
   }
   ],
   "durationValue": 10,
   "durationType": "minutes",
   "durationUnit": "minutes"
  },
  "cooldownConfig": {
   "cooldownType": "turn_based",
   "cooldownValue": 0
  },
  "tags": [
   "utility",
   "roleplay",
   "berserker"
  ]
  },
  // ===== NON-COMBAT / BODY-FORGE UTILITY (the all-combat class, in non-combat scenes) =====
  {
   "id": "berserk_pain_blind",
   "name": "Pain-Blind",
   "description": "Pain immunity is not a state; it is what you are. No pain registers, and you shrug off fear-pain. The cost: you cannot gauge your own wounds without being told or checked. Out of combat.",
   "level": 1,
   "spellType": "ACTION",
   "icon": "Utility/Shout",
   "typeConfig": { "school": "smashing", "icon": "Utility/Shout", "tags": ["utility","roleplay","social","berserker"], "castTime": 1, "castTimeType": "IMMEDIATE" },
   "targetingConfig": { "targetingType": "self", "rangeType": "self" },
   "resourceCost": { "actionPoints": 0, "resourceTypes": [], "resourceValues": {}, "components": ["somatic"] },
   "resolution": "NONE",
   "effectTypes": ["utility"],
   "utilityConfig": {
    "utilityType": "social",
    "selectedEffects": [ { "id": "pain_blind_steadfast", "name": "Pain-Blind", "description": "Immune to pain-based interrogation/torture and advantage on saves vs fear. You cannot feel your own injuries and do not know your current HP/wounds unless examined  -  a danger in long attrition.", "mechanicsText": "Immune to pain interrogation; advantage vs fear; cannot self-assess wounds." } ],
    "duration": 1, "durationUnit": "hours", "concentration": false, "power": "minor"
   },
   "cooldownConfig": { "cooldownType": "turn_based", "cooldownValue": 0 },
   "tags": ["utility","roleplay","social","berserker"]
  },
  {
   "id": "berserk_boiled_blood_constitution",
   "name": "Boiled-Blood Constitution",
   "description": "Your blood runs hotter than forge-steel: ignore environmental heat and cold exposure, resist frostbite and heat exhaustion, and walk barefoot over coals or frost. Out of combat.",
   "level": 1,
   "spellType": "ACTION",
   "icon": "Fire/Volcanic Corruption",
   "typeConfig": { "school": "smashing", "icon": "Fire/Volcanic Corruption", "tags": ["utility","exploration","berserker"], "castTime": 1, "castTimeType": "IMMEDIATE" },
   "targetingConfig": { "targetingType": "self", "rangeType": "self" },
   "resourceCost": { "actionPoints": 1, "resourceTypes": ["mana"], "resourceValues": { "mana": 3 }, "components": ["somatic"], "somaticText": "Breathe deep and let the forge-heat circulate to your skin" },
    "resolution": "NONE",
    "effectTypes": ["utility"],
    "utilityConfig": {
     "utilityType": "environment",
     "selectedEffects": [ { "id": "boiled_blood_hardy", "name": "Forge-Tempered", "description": "For 8 hours ignore mundane heat/cold exposure (blizzards, caldera floors, deserts), take no environmental exhaustion from temperature, and cross coals/frost unharmed. Does not stop magical fire/frost damage in combat.", "mechanicsText": "Ignore heat/cold exposure 8 hours; no temp exhaustion." } ],
     "duration": 8, "durationUnit": "hours", "concentration": false, "power": "minor"
    },
   "cooldownConfig": { "cooldownType": "turn_based", "cooldownValue": 0 },
   "tags": ["utility","exploration","berserker"]
  },
  {
   "id": "berserk_forge_touched_hands",
   "name": "Forge-Touched Hands",
   "description": "Seize non-magical metal (shackles, a lock, a bar, a chain) and let your forge-hot grip warp it: bend, break, or prise it apart, palms blistered. Enchanted metal resists. Out of combat.",
   "level": 2,
   "spellType": "ACTION",
   "icon": "Fire/Volcanic Corruption",
   "typeConfig": { "school": "smashing", "icon": "Fire/Volcanic Corruption", "tags": ["utility","exploration","infiltration","berserker"], "castTime": 1, "castTimeType": "IMMEDIATE" },
   "targetingConfig": { "targetingType": "single", "rangeType": "touch", "rangeDistance": 0 },
   "resourceCost": { "actionPoints": 1, "resourceTypes": ["mana"], "resourceValues": { "mana": 6 }, "components": ["somatic"], "somaticText": "Grip the metal and pour heat from your palms until it sags", "classResource": { "type": "rage", "cost": 8 } },
   "resolution": "AUTOMATIC",
   "effectTypes": ["utility"],
   "utilityConfig": {
    "utilityType": "demolition",
    "selectedEffects": [ { "id": "forge_touched_warp", "name": "Warp Metal", "description": "Bend, break, or prise open one non-magical metal object (shackles, lock, chain, bar, thin gate) with bare hands. Take 1d4 self-damage from blistering. Enchanted metal or large reinforced structures resist.", "mechanicsText": "Break one non-magical metal object; 1d4 self-damage." } ],
    "power": "moderate"
   },
   "cooldownConfig": { "cooldownType": "turn_based", "cooldownValue": 1 },
   "tags": ["utility","exploration","infiltration","berserker"]
  },
  {
   "id": "berserk_unbroken_will",
   "name": "Unbroken Will",
   "description": "The instinct behind your Rage will not let you kneel: advantage against charm, fear, and domination; no magic can force you to grovel, confess, or surrender. Restraint still works. Out of combat.",
   "level": 3,
   "spellType": "ACTION",
   "icon": "Utility/Empowered Warrior",
   "typeConfig": { "school": "smashing", "icon": "Utility/Empowered Warrior", "tags": ["utility","roleplay","social","berserker"], "castTime": 1, "castTimeType": "IMMEDIATE" },
   "targetingConfig": { "targetingType": "self", "rangeType": "self" },
   "resourceCost": { "actionPoints": 1, "resourceTypes": ["mana"], "resourceValues": { "mana": 6 }, "components": ["verbal","somatic"], "verbalText": "A single flat statement: I do not kneel" },
   "resolution": "NONE",
   "effectTypes": ["utility"],
   "utilityConfig": {
    "utilityType": "social",
    "selectedEffects": [ { "id": "unbroken_will_steadfast", "name": "Unbroken", "description": "For 1 hour gain advantage vs charm, fear, sleep, and domination, and immunity to any effect that would force you to grovel, confess, or willingly surrender. Restraint and imprisonment still work; only your will cannot be bent.", "mechanicsText": "Advantage vs charm/fear/sleep/domination; can't be forced willing, 1 hour." } ],
    "duration": 1, "durationUnit": "hours", "concentration": false, "power": "moderate"
   },
   "cooldownConfig": { "cooldownType": "turn_based", "cooldownValue": 1 },
   "tags": ["utility","roleplay","social","berserker"]
  },
  {
    "id": "berserk_skull_cleaver",
    "name": "Skull Cleaver",
    "description": "Bring your weapon crashing down onto the target's crown with concussive violence. Deals 2d8 + Str smashing damage and leaves the target dazed for 1 round, reducing their next attack roll by -2.",
    "level": 2,
    "spellType": "ACTION",
    "icon": "Combat/Crushing Blow",
    "typeConfig": {
      "school": "smashing",
      "icon": "Combat/Crushing Blow",
      "tags": [
        "smashing",
        "damage",
        "control",
        "berserker"
      ],
      "castTime": 1,
      "castTimeType": "IMMEDIATE"
    },
    "targetingConfig": {
      "targetingType": "single",
      "rangeType": "melee",
      "rangeDistance": 5,
      "targetRestrictions": [
        "enemies"
      ]
    },
    "resourceCost": {
      "actionPoints": 2,
      "classResource": {
        "type": "rage",
        "cost": -15
      }
    },
    "resolution": "DICE",
    "effectTypes": [
      "damage",
      "control"
    ],
    "damageConfig": {
      "formula": "2d8 + strength",
      "damageTypes": ["smashing"],
      "resolution": "DICE"
    },
    "controlConfig": {
      "controlType": "daze",
      "duration": 1,
      "durationUnit": "rounds",
      "effects": [
        {
          "id": "skull_cleaver_daze",
          "name": "Dazed",
          "description": "The target's next attack roll is reduced by -2.",
          "config": { "duration": 1, "durationUnit": "rounds" }
        }
      ]
    },
    "cooldownConfig": {
      "cooldownType": "turn_based",
      "cooldownValue": 1
    },
    "tags": [
      "smashing",
      "damage",
      "control",
      "berserker"
    ]
  },
  {
    "id": "berserk_rending_flurry",
    "name": "Rending Flurry",
    "description": "Unleash a savage flurry of wild hacks, carving deep gouges into the target. Deals 3d6 + Str slicing damage and inflicts bleeding (1d6 slicing per round for 2 rounds). Spends 20 Rage.",
    "level": 3,
    "spellType": "ACTION",
    "icon": "Combat/Brutal Slash",
    "typeConfig": {
      "school": "slicing",
      "icon": "Combat/Brutal Slash",
      "tags": [
        "slicing",
        "damage",
        "dot",
        "berserker"
      ],
      "castTime": 1,
      "castTimeType": "IMMEDIATE"
    },
    "targetingConfig": {
      "targetingType": "single",
      "rangeType": "melee",
      "rangeDistance": 5,
      "targetRestrictions": [
        "enemies"
      ]
    },
    "resourceCost": {
      "actionPoints": 2,
      "classResource": {
        "type": "rage",
        "cost": 20
      }
    },
    "resolution": "DICE",
    "effectTypes": [
      "damage",
      "debuff"
    ],
    "damageConfig": {
      "formula": "3d6 + strength",
      "damageTypes": ["slicing"],
      "resolution": "DICE"
    },
    "debuffConfig": {
      "debuffType": "damageOverTime",
      "effects": [
        {
          "id": "rending_flurry_bleed",
          "name": "Bleeding",
          "description": "Take 1d6 slicing damage per round for 2 rounds.",
          "mechanicsText": "1d6 slicing per round for 2 rounds."
        }
      ],
      "durationValue": 2,
      "durationUnit": "rounds"
    },
    "cooldownConfig": {
      "cooldownType": "turn_based",
      "cooldownValue": 1
    },
    "tags": [
      "slicing",
      "damage",
      "dot",
      "berserker"
    ]
  },
  {
    "id": "berserk_intimidating_shout",
    "name": "Intimidating Shout",
    "description": "Bellow a gut-wrenching war roar that paralyzes weaker resolve. Enemies within 20ft must make a Willpower save or become shaken for 2 rounds (-2 on attack rolls and ability checks). Generates 15 Rage.",
    "level": 3,
    "spellType": "ACTION",
    "icon": "Utility/Fierce Roar",
    "typeConfig": {
      "school": "smashing",
      "icon": "Utility/Fierce Roar",
      "tags": [
        "control",
        "debuff",
        "shout",
        "berserker"
      ],
      "castTime": 1,
      "castTimeType": "IMMEDIATE"
    },
    "targetingConfig": {
      "targetingType": "area",
      "rangeType": "self_centered",
      "aoeShape": "circle",
      "aoeParameters": {
        "radius": 20
      },
      "targetRestrictions": [
        "enemies"
      ]
    },
    "resourceCost": {
      "actionPoints": 1,
      "classResource": {
        "type": "rage",
        "cost": -15
      }
    },
    "resolution": "SAVE",
    "effectTypes": [
      "control",
      "debuff"
    ],
    "controlConfig": {
      "controlType": "shaken",
      "duration": 2,
      "durationUnit": "rounds",
      "effects": [
        {
          "id": "intimidating_shout_shaken",
          "name": "Shaken",
          "description": "Enemies within 20ft that fail a Willpower save are shaken for 2 rounds.",
          "config": { "saveType": "spirit", "saveDC": 14, "duration": 2, "durationUnit": "rounds" }
        }
      ]
    },
    "debuffConfig": {
      "debuffType": "statusEffect",
      "effects": [
        {
          "id": "intimidating_shout_resolve",
          "name": "Broken Resolve",
          "description": "Shaken: -2 on attack rolls and ability checks for 2 rounds.",
          "mechanicsText": "-2 attacks/checks, 2 rounds."
        }
      ],
      "statPenalties": [
        { "stat": "attack_and_saves", "magnitude": -2, "magnitudeType": "flat" }
      ],
      "savingThrow": { "ability": "spirit", "difficultyClass": 14, "saveOutcome": "negates" },
      "durationValue": 2,
      "durationUnit": "rounds"
    },
    "cooldownConfig": {
      "cooldownType": "turn_based",
      "cooldownValue": 2
    },
    "tags": [
      "control",
      "debuff",
      "shout",
      "berserker"
    ]
  },
  {
    "id": "berserk_blood_frenzy_rush",
    "name": "Blood Frenzy Rush",
    "description": "Purge all movement-impairing slows and roots, gain +15ft speed for 1 round, and make your next melee attack deal +1d8 extra damage. Spends 15 Rage.",
    "level": 4,
    "spellType": "ACTION",
    "icon": "Utility/Sprint",
    "typeConfig": {
      "school": "smashing",
      "icon": "Utility/Sprint",
      "tags": [
        "buff",
        "utility",
        "cleanse",
        "mobility",
        "berserker"
      ],
      "castTime": 1,
      "castTimeType": "IMMEDIATE"
    },
    "targetingConfig": {
      "targetingType": "self",
      "rangeType": "self"
    },
    "resourceCost": {
      "actionPoints": 1,
      "classResource": {
        "type": "rage",
        "cost": 15
      }
    },
    "resolution": "NONE",
    "effectTypes": [
      "buff",
      "utility"
    ],
    "buffConfig": {
      "buffType": "movementBuff",
      "effects": [
        {
          "id": "blood_frenzy_adrenal_sprint",
          "name": "Adrenal Sprint",
          "description": "+15ft movement speed for 1 round; your next melee attack deals +1d8 extra damage.",
          "mechanicsText": "+15ft movement, next melee +1d8, 1 round."
        }
      ],
      "statModifiers": [
        { "stat": "movement_speed", "magnitude": 15, "magnitudeType": "flat" }
      ],
      "durationValue": 1,
      "durationType": "rounds",
      "durationUnit": "rounds"
    },
    "utilityConfig": {
      "utilityType": "cleanse",
      "selectedEffects": [
        {
          "id": "blood_frenzy_hindrance_purge",
          "name": "Hindrance Purge",
          "description": "Instantly remove all movement-impairing slows and roots.",
          "mechanicsText": "Purge slows/roots."
        }
      ],
      "duration": 0,
      "durationUnit": "instant",
      "concentration": false,
      "power": "minor"
    },
    "cooldownConfig": {
      "cooldownType": "turn_based",
      "cooldownValue": 2
    },
    "tags": [
      "buff",
      "utility",
      "cleanse",
      "mobility",
      "berserker"
    ]
  },
  {
    "id": "berserk_bone_shatter",
    "name": "Bone Shatter",
    "description": "Drive your weapon into a joint with catastrophic weight. Deals 3d10 + Str smashing damage and shatters the target's physical resistance, reducing their Durability by -2 for 2 rounds. Spends 35 Rage.",
    "level": 5,
    "spellType": "ACTION",
    "icon": "Combat/Armor Shatter",
    "typeConfig": {
      "school": "smashing",
      "icon": "Combat/Armor Shatter",
      "tags": [
        "smashing",
        "damage",
        "debuff",
        "berserker"
      ],
      "castTime": 1,
      "castTimeType": "IMMEDIATE"
    },
    "targetingConfig": {
      "targetingType": "single",
      "rangeType": "melee",
      "rangeDistance": 5,
      "targetRestrictions": [
        "enemies"
      ]
    },
    "resourceCost": {
      "actionPoints": 2,
      "classResource": {
        "type": "rage",
        "cost": 35
      }
    },
    "resolution": "DICE",
    "effectTypes": [
      "damage",
      "debuff"
    ],
    "damageConfig": {
      "formula": "3d10 + strength",
      "damageTypes": ["smashing"],
      "resolution": "DICE"
    },
    "debuffConfig": {
      "debuffType": "statReduction",
      "effects": [
        {
          "id": "bone_shatter_splintered",
          "name": "Splintered",
          "description": "Physical resistance shattered: Durability reduced by -2 for 2 rounds.",
          "mechanicsText": "Durability -2 for 2 rounds."
        }
      ],
      "statPenalties": [
        { "stat": "durability", "magnitude": -2, "magnitudeType": "flat" }
      ],
      "durationValue": 2,
      "durationUnit": "rounds"
    },
    "cooldownConfig": {
      "cooldownType": "turn_based",
      "cooldownValue": 2
    },
    "tags": [
      "smashing",
      "damage",
      "debuff",
      "berserker"
    ]
  },
  {
    "id": "berserk_war_cry_dominance",
    "name": "War Cry of Dominance",
    "description": "Echo an imperious challenge that bolsters allies and shakes foes. All allies within 30ft gain +2 to damage rolls for 2 rounds, while all adjacent enemies are knocked back 10ft. Spends 25 Rage.",
    "level": 6,
    "spellType": "ACTION",
    "icon": "Buff/Battle Roar",
    "typeConfig": {
      "school": "smashing",
      "icon": "Buff/Battle Roar",
      "tags": [
        "buff",
        "control",
        "shout",
        "berserker"
      ],
      "castTime": 1,
      "castTimeType": "IMMEDIATE"
    },
    "targetingConfig": {
      "targetingType": "area",
      "rangeType": "self_centered",
      "aoeShape": "circle",
      "aoeParameters": {
        "radius": 30
      },
      "targetRestrictions": [
        "any"
      ]
    },
    "resourceCost": {
      "actionPoints": 1,
      "classResource": {
        "type": "rage",
        "cost": 25
      }
    },
    "resolution": "NONE",
    "effectTypes": [
      "buff",
      "control"
    ],
    "buffConfig": {
      "buffType": "damageIncrease",
      "effects": [
        {
          "id": "war_cry_dominance_allies",
          "name": "Dominance",
          "description": "Allies within 30ft gain +2 to damage rolls for 2 rounds.",
          "mechanicsText": "+2 damage rolls for allies within 30ft, 2 rounds."
        }
      ],
      "statModifiers": [
        { "stat": "damage", "magnitude": 2, "magnitudeType": "flat" }
      ],
      "durationValue": 2,
      "durationType": "rounds",
      "durationUnit": "rounds"
    },
    "controlConfig": {
      "controlType": "knockback",
      "duration": 0,
      "durationUnit": "instant",
      "effects": [
        {
          "id": "war_cry_knockback",
          "name": "Knocked Back",
          "description": "Adjacent enemies are pushed 10ft away.",
          "config": { "distance": 10, "movementType": "push" }
        }
      ]
    },
    "cooldownConfig": {
      "cooldownType": "turn_based",
      "cooldownValue": 3
    },
    "tags": [
      "buff",
      "control",
      "shout",
      "berserker"
    ]
  },
  {
    "id": "berserk_cleaving_cyclone",
    "name": "Cleaving Cyclone",
    "description": "Whirl in a vicious 360-degree sweep with your heavy armaments. Deals 4d8 + Str slicing damage to all enemies within 10ft, generating 10 Rage per enemy hit. Spends 40 Rage.",
    "level": 6,
    "spellType": "ACTION",
    "icon": "Combat/Whirlwind Attack",
    "typeConfig": {
      "school": "slicing",
      "icon": "Combat/Whirlwind Attack",
      "tags": [
        "slicing",
        "damage",
        "aoe",
        "berserker"
      ],
      "castTime": 1,
      "castTimeType": "IMMEDIATE"
    },
    "targetingConfig": {
      "targetingType": "area",
      "rangeType": "self_centered",
      "aoeShape": "circle",
      "aoeParameters": {
        "radius": 10
      },
      "targetRestrictions": [
        "enemies"
      ]
    },
    "resourceCost": {
      "actionPoints": 2,
      "classResource": {
        "type": "rage",
        "cost": 40
      }
    },
    "resolution": "DICE",
    "effectTypes": [
      "damage"
    ],
    "damageConfig": {
      "formula": "4d8 + strength",
      "damageTypes": ["slicing"],
      "resolution": "DICE"
    },
    "cooldownConfig": {
      "cooldownType": "turn_based",
      "cooldownValue": 2
    },
    "tags": [
      "slicing",
      "damage",
      "aoe",
      "berserker"
    ]
  },
  {
    "id": "berserk_titanic_endurance",
    "name": "Titanic Endurance",
    "description": "Refuse mortality: gain temporary HP equal to 25% of max HP, cleanse all bleed and poison effects, and become immune to stun for 2 rounds. Spends 30 Rage.",
    "level": 7,
    "spellType": "ACTION",
    "icon": "Defense/Hardened Flesh",
    "typeConfig": {
      "school": "smashing",
      "icon": "Defense/Hardened Flesh",
      "tags": [
        "defense",
        "buff",
        "cleanse",
        "berserker"
      ],
      "castTime": 1,
      "castTimeType": "IMMEDIATE"
    },
    "targetingConfig": {
      "targetingType": "self",
      "rangeType": "self"
    },
    "resourceCost": {
      "actionPoints": 1,
      "classResource": {
        "type": "rage",
        "cost": 30
      }
    },
    "resolution": "NONE",
    "effectTypes": [
      "buff",
      "defense",
      "cleanse"
    ],
    "buffConfig": {
      "buffType": "temporaryHP",
      "effects": [
        {
          "id": "titanic_endurance_reserve",
          "name": "Titanic Reserve",
          "description": "Gain temporary HP equal to 25% of your max HP and become immune to stun for 2 rounds.",
          "mechanicsText": "Temp HP = 25% max HP; stun immunity for 2 rounds."
        }
      ],
      "statModifiers": [
        { "stat": "maxHp", "magnitude": 25, "magnitudeType": "percentage" }
      ],
      "durationValue": 2,
      "durationType": "rounds",
      "durationUnit": "rounds"
    },
    "cooldownConfig": {
      "cooldownType": "encounter",
      "cooldownValue": 1
    },
    "tags": [
      "defense",
      "buff",
      "cleanse",
      "berserker"
    ]
  },
  {
    "id": "berserk_spine_breaker",
    "name": "Spine Breaker",
    "description": "Seize an enemy and smash them over your knee: 5d8 + Str smashing and pinned, incapacitated until the end of their next turn. Spends 50 Rage.",
    "level": 7,
    "spellType": "ACTION",
    "icon": "Combat/Brutal Tackle",
    "typeConfig": {
      "school": "smashing",
      "icon": "Combat/Brutal Tackle",
      "tags": [
        "smashing",
        "damage",
        "control",
        "berserker"
      ],
      "castTime": 1,
      "castTimeType": "IMMEDIATE"
    },
    "targetingConfig": {
      "targetingType": "single",
      "rangeType": "melee",
      "rangeDistance": 5,
      "targetRestrictions": [
        "enemies"
      ]
    },
    "resourceCost": {
      "actionPoints": 2,
      "classResource": {
        "type": "rage",
        "cost": 50
      }
    },
    "resolution": "DICE",
    "effectTypes": [
      "damage",
      "control"
    ],
    "damageConfig": {
      "formula": "5d8 + strength",
      "damageTypes": ["smashing"],
      "resolution": "DICE"
    },
    "controlConfig": {
      "controlType": "incapacitation",
      "duration": 1,
      "durationUnit": "rounds",
      "effects": [
        {
          "id": "spine_breaker_pinned",
          "name": "Pinned",
          "description": "The target is pinned and incapacitated until the end of their next turn.",
          "config": { "duration": 1, "durationUnit": "rounds" }
        }
      ]
    },
    "cooldownConfig": {
      "cooldownType": "turn_based",
      "cooldownValue": 3
    },
    "tags": [
      "smashing",
      "damage",
      "control",
      "berserker"
    ]
  },
  {
    "id": "berserk_juggernaut_charge",
    "name": "Juggernaut Charge",
    "description": "Charge up to 40ft in a straight line as a living battering ram: knock all creatures in your path prone and deal 4d10 smashing to the target at the charge's end. Spends 45 Rage.",
    "level": 8,
    "spellType": "ACTION",
    "icon": "Combat/Juggernaut Charge",
    "typeConfig": {
      "school": "smashing",
      "icon": "Combat/Juggernaut Charge",
      "tags": [
        "smashing",
        "damage",
        "control",
        "mobility",
        "berserker"
      ],
      "castTime": 1,
      "castTimeType": "IMMEDIATE"
    },
    "targetingConfig": {
      "targetingType": "line",
      "rangeType": "line",
      "rangeDistance": 40,
      "targetRestrictions": [
        "enemies"
      ]
    },
    "resourceCost": {
      "actionPoints": 2,
      "classResource": {
        "type": "rage",
        "cost": 45
      }
    },
    "resolution": "DICE",
    "effectTypes": [
      "damage",
      "control"
    ],
    "damageConfig": {
      "formula": "4d10 + strength",
      "damageTypes": ["smashing"],
      "resolution": "DICE"
    },
    "controlConfig": {
      "controlType": "knockdown",
      "duration": 1,
      "durationUnit": "rounds",
      "effects": [
        {
          "id": "juggernaut_charge_prone",
          "name": "Knocked Prone",
          "description": "All creatures in the charge path are knocked prone for 1 round.",
          "config": { "saveType": "strength", "saveDC": 14, "duration": 1, "durationUnit": "rounds" }
        }
      ]
    },
    "cooldownConfig": {
      "cooldownType": "turn_based",
      "cooldownValue": 2
    },
    "tags": [
      "smashing",
      "damage",
      "control",
      "mobility",
      "berserker"
    ]
  },
  {
    "id": "berserk_blood_boil_aura",
    "name": "Blood Boil Aura",
    "description": "Project unbearable visceral heat: enemies within 25ft take 2d8 ember at the start of their turns, and your weapon strikes ignite for an extra 2d6 ember for 3 rounds. Spends 35 Rage.",
    "level": 8,
    "spellType": "ACTION",
    "icon": "Fire/Ember Storm",
    "typeConfig": {
      "school": "ember",
      "icon": "Fire/Ember Storm",
      "tags": [
        "ember",
        "buff",
        "debuff",
        "berserker"
      ],
      "castTime": 1,
      "castTimeType": "IMMEDIATE"
    },
    "targetingConfig": {
      "targetingType": "area",
      "rangeType": "self_centered",
      "aoeShape": "circle",
      "aoeParameters": {
        "radius": 25
      },
      "targetRestrictions": [
        "any"
      ]
    },
    "resourceCost": {
      "actionPoints": 1,
      "classResource": {
        "type": "rage",
        "cost": 35
      }
    },
    "resolution": "NONE",
    "effectTypes": [
      "buff",
      "debuff"
    ],
    "buffConfig": {
      "buffType": "damageIncrease",
      "effects": [
        {
          "id": "blood_boil_weapon_ignite",
          "name": "Boiling Strikes",
          "description": "Your weapon strikes ignite foes for an extra 2d6 ember damage for 3 rounds.",
          "mechanicsText": "+2d6 ember on weapon strikes, 3 rounds."
        }
      ],
      "durationValue": 3,
      "durationType": "rounds",
      "durationUnit": "rounds"
    },
    "debuffConfig": {
      "debuffType": "damageOverTime",
      "effects": [
        {
          "id": "blood_boil_aura_burn",
          "name": "Blood Boil",
          "description": "At the start of each of their turns, enemies within 25ft take 2d8 ember damage.",
          "mechanicsText": "2d8 ember at turn start while inside the 25ft aura."
        }
      ],
      "durationValue": 3,
      "durationUnit": "rounds"
    },
    "cooldownConfig": {
      "cooldownType": "encounter",
      "cooldownValue": 1
    },
    "tags": [
      "fire",
      "buff",
      "debuff",
      "berserker"
    ]
  },
  {
    "id": "berserk_world_render",
    "name": "World Render",
    "description": "Slam the ground with cataclysmic power, fracturing a 30ft cone: 6d10 smashing to all targets and the terrain becomes jagged difficult ground. Spends 60 Rage.",
    "level": 9,
    "spellType": "ACTION",
    "icon": "Earth/Fissure",
    "typeConfig": {
      "school": "smashing",
      "icon": "Earth/Fissure",
      "tags": [
        "smashing",
        "damage",
        "control",
        "aoe",
        "berserker"
      ],
      "castTime": 1,
      "castTimeType": "IMMEDIATE"
    },
    "targetingConfig": {
      "targetingType": "cone",
      "rangeType": "cone",
      "aoeParameters": {
        "length": 30
      },
      "targetRestrictions": [
        "enemies"
      ]
    },
    "resourceCost": {
      "actionPoints": 3,
      "classResource": {
        "type": "rage",
        "cost": 60
      }
    },
    "resolution": "DICE",
    "effectTypes": [
      "damage",
      "control"
    ],
    "damageConfig": {
      "formula": "6d10 + strength",
      "damageTypes": ["smashing"],
      "resolution": "DICE"
    },
    "controlConfig": {
      "controlType": "zone",
      "duration": 3,
      "durationUnit": "rounds",
      "effects": [
        {
          "id": "world_render_jagged_ground",
          "name": "Jagged Ground",
          "description": "The 30ft cone becomes jagged difficult terrain for 3 rounds.",
          "config": { "zoneType": "difficult_terrain", "duration": 3, "durationUnit": "rounds" }
        }
      ]
    },
    "cooldownConfig": {
      "cooldownType": "encounter",
      "cooldownValue": 1
    },
    "tags": [
      "smashing",
      "damage",
      "control",
      "aoe",
      "berserker"
    ]
  },
  {
    "id": "berserk_indomitable_spirit",
    "name": "Indomitable Spirit",
    "description": "Enter raw survival instinct for 2 rounds: cannot be stunned, slowed, paralyzed, or charmed, and damage that would drop you below 1 HP leaves you at 1 HP instead. Spends 40 Rage.",
    "level": 9,
    "spellType": "ACTION",
    "icon": "Buff/Titan Resolve",
    "typeConfig": {
      "school": "smashing",
      "icon": "Buff/Titan Resolve",
      "tags": [
        "buff",
        "defense",
        "cleanse",
        "berserker"
      ],
      "castTime": 1,
      "castTimeType": "IMMEDIATE"
    },
    "targetingConfig": {
      "targetingType": "self",
      "rangeType": "self"
    },
    "resourceCost": {
      "actionPoints": 1,
      "classResource": {
        "type": "rage",
        "cost": 40
      }
    },
    "resolution": "NONE",
    "effectTypes": [
      "buff",
      "defense"
    ],
    "buffConfig": {
      "buffType": "death_prevention",
      "effects": [
        {
          "id": "indomitable_spirit_unbroken",
          "name": "Indomitable",
          "description": "Cannot be stunned, slowed, paralyzed, or charmed. Damage that would reduce you below 1 HP leaves you at 1 HP instead.",
          "mechanicsText": "Immune to stun/slow/paralyze/charm; leaves you at 1 HP instead of dropping, 2 rounds."
        }
      ],
      "durationValue": 2,
      "durationType": "rounds",
      "durationUnit": "rounds"
    },
    "cooldownConfig": {
      "cooldownType": "long_rest",
      "cooldownValue": 1
    },
    "tags": [
      "buff",
      "defense",
      "cleanse",
      "berserker"
    ]
  },
  {
    "id": "berserk_avatar_of_slaughter",
    "name": "Avatar of Slaughter",
    "description": "Ascend to unkillable fury for 3 rounds: melee attacks ignore armor and damage reduction, deal +3d10 smashing per strike, and you regenerate 20 HP at the start of each turn. Spends 80 Rage.",
    "level": 10,
    "spellType": "ACTION",
    "icon": "Transformation/God of War",
    "typeConfig": {
      "school": "smashing",
      "icon": "Transformation/God of War",
      "tags": [
        "transformation",
        "buff",
        "ultimate",
        "berserker"
      ],
      "castTime": 1,
      "castTimeType": "IMMEDIATE"
    },
    "targetingConfig": {
      "targetingType": "self",
      "rangeType": "self"
    },
    "resourceCost": {
      "actionPoints": 3,
      "classResource": {
        "type": "rage",
        "cost": 80
      }
    },
    "resolution": "NONE",
    "effectTypes": [
      "transformation",
      "buff"
    ],
    "buffConfig": {
      "buffType": "damageIncrease",
      "effects": [
        {
          "id": "avatar_of_slaughter_armor_breaker",
          "name": "Armor-Breaker",
          "description": "Melee attacks ignore all armor and damage reduction and deal an additional 3d10 smashing damage per strike.",
          "mechanicsText": "Ignore armor/DR; +3d10 smashing per melee strike."
        },
        {
          "id": "avatar_of_slaughter_regen",
          "name": "Slaughter's Renewal",
          "description": "Regenerate 20 HP at the start of each of your turns.",
          "mechanicsText": "Regenerate 20 HP at turn start."
        }
      ],
      "durationValue": 3,
      "durationType": "rounds",
      "durationUnit": "rounds"
    },
    "transformationConfig": {
      "transformationType": "physical",
      "targetType": "self",
      "newForm": "Avatar of Slaughter",
      "description": "Ascend to the mythical pinnacle of unkillable fury: armor and damage reduction are ignored, strikes carry +3d10 smashing, and you regenerate 20 HP at the start of each turn.",
      "duration": 3,
      "durationUnit": "rounds",
      "power": "ultimate",
      "concentration": false,
      "maintainEquipment": true,
      "grantedAbilities": [
        {
          "id": "avatar_armor_breaker",
          "name": "Armor-Breaker",
          "description": "Melee attacks ignore all armor and damage reduction and deal +3d10 smashing damage."
        },
        {
          "id": "avatar_slaughter_regen",
          "name": "Slaughter's Renewal",
          "description": "Regenerate 20 HP at the start of each turn."
        }
      ]
    },
    "cooldownConfig": {
      "cooldownType": "long_rest",
      "cooldownValue": 1
    },
    "tags": [
      "transformation",
      "buff",
      "ultimate",
      "berserker"
    ]
  }
  ],
  // Spell pools for level-based spell selection
  spellPools: {
  1: ["bsk_hunger_scent", "bsk_caldera_warmth", "berserk_hemorrhagic_strike", "berserk_deaths_door_cleave", "berserk_calloused_hide", "berserk_boiling_veins",
   "berserk_frenzied_slash", "berserk_roar_unyielding", "berserk_pain_blind", "berserk_boiled_blood_constitution"],
  2: ["bsk_retaliatory_cleave", "berserk_sanguine_howl", "berserk_forge_touched_hands", "berserk_skull_cleaver"],
  3: ["berserk_ruptured_leap", "berserk_unbroken_will", "berserk_rending_flurry", "berserk_intimidating_shout"],
  4: ["bsk_caldera_slam", "berserk_carnage_strike", "berserk_raging_defense", "berserk_blood_frenzy_rush"],
  5: ["bsk_arterial_burst", "berserk_cataclysmic_blow", "berserk_unstoppable_force", "berserk_bone_shatter"],
  6: ["berserk_obliterating_strike", "berserk_wrath_berserker", "berserk_war_cry_dominance", "berserk_cleaving_cyclone"],
  7: ["bsk_unstoppable_onslaught", "berserk_blood_frenzy", "berserk_titanic_endurance", "berserk_spine_breaker"],
  8: ["berserk_immortal_rage", "berserk_earthshaker_slam", "berserk_juggernaut_charge", "berserk_blood_boil_aura"],
  9: ["berserk_primal_cataclysm", "berserk_veterans_resolve", "berserk_world_render", "berserk_indomitable_spirit"],
  10: ["berserk_cataclysmic_fury", "berserk_battle_incarnate", "berserk_primal_apex", "berserk_avatar_of_slaughter"],
  },
};

// RI-7 legacy-roster integration: explicit progression policy. Existing
// Berserker characters keep their known spells; new characters choose three
// level-1 options and one optional per level. No random/automatic top-up.
export const BERSERKER_PROGRESSION_POLICY = {
  classId: 'berserker', rulesetVersion: 'legacy-roster-integrated', levelCap: 10,
  startingSpellPicks: 3, optionalPicksPerLevel: 1, allowEarlierUnchosen: true,
  grantedCoreSpellIds: [], randomizeStartingSpells: false, autoTopUpOnLoad: false,
  talentActivesAreGrants: false, manualOnly: true
};

BERSERKER_DATA.progression = {
  levelCap: 10,
  policy: BERSERKER_PROGRESSION_POLICY,
  levels: Array.from({ length: 10 }, (_, index) => {
    const level = index + 1;
    return {
      level,
      newChoiceIds: Array.isArray(BERSERKER_DATA.spellPools?.[level]) ? [...BERSERKER_DATA.spellPools[level]] : [],
      optionalPicks: 1,
      talentBudget: level * 5
    };
  })
};

export const BERSERKER_MANIFEST = {
  contentLock: 'RI-7 Berserker legacy-roster content lock',
  classId: 'berserker', displayName: 'Berserker',
  authoredSpells: BERSERKER_DATA.spells.length,
  spellPoolCounts: Object.fromEntries(Array.from({ length: 10 }, (_, index) => {
    const level = index + 1;
    return [level, Array.isArray(BERSERKER_DATA.spellPools?.[level]) ? BERSERKER_DATA.spellPools[level].length : 0];
  })),
  treeIds: ['savage', 'juggernaut', 'warlord'],
  resource: 'rage', progression: BERSERKER_PROGRESSION_POLICY,
  nativeAccess: BERSERKER_DATA.restrictions?.allowedSubraces || [],
  legacyIdsPreserved: true, automaticConversion: false, manualOnly: true
};
