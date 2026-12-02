import { getStore } from './storeRegistry';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { createScopedStoreStorage, registerScopedStoreEngine } from '../persistence/scopedStoreStorage';
import useGameStore from './gameStore';
import useAuthStore from './authStore';
import { COMPREHENSIVE_ITEMS } from '../data/items/index.js';
import { saveUserItem, loadUserItems } from '../services/firebase/userItemsService';
import { createInventoryItem } from '../utils/equipmentUtils';

// Constants
export const BASE_CATEGORY = {
  id: 'all-items',
  name: 'All Items',
  parentId: null,
  icon: 'Container/Bag/adventurer-backpack-gear',
  isBaseCategory: true
};

// Item types
export const ITEM_TYPES = {
 WEAPON: 'weapon',
 ARMOR: 'armor',
 ACCESSORY: 'accessory',
 CONSUMABLE: 'consumable',
 CONTAINER: 'container',
 MISCELLANEOUS: 'miscellaneous',
 RECIPE: 'recipe',
 CURRENCY: 'currency'
};

// Item rarities
export const ITEM_RARITIES = {
 COMMON: 'common',
 UNCOMMON: 'uncommon',
 RARE: 'rare',
 EPIC: 'epic',
 LEGENDARY: 'legendary',
 ARTIFACT: 'artifact'
};

// Version for complete items (increment when items change)
const COMPREHENSIVE_ITEMS_VERSION = 12;
const STATIC_ITEM_ID_SET = new Set((COMPREHENSIVE_ITEMS || []).map(i => i.id));

const CATEGORY_ICON_MIGRATION = {
 'inv_sword_04': 'Weapons/Swords/sword-basic-japanese-golden-guard-pommel',
 'inv_axe_09': 'Weapons/Axe/axe-brown-handle-beige-blade',
 'inv_mace_01': 'Weapons/Mace/mace-fire-key-red-orange-yellow-flame-head',
 'inv_weapon_shortblade_01': 'Weapons/Throwing Knife/throwing-knife-beige-blade-brown-handle-pommel',
 'inv_weapon_bow_08': 'Weapons/Bows/bow-brown-limb-tips-recurve',
 'inv_staff_01': 'Weapons/Staff/staff-magical-fire-sun-burst-eight-pointed-star',
 'inv_spear_01': 'Weapons/Polearm/polearm-halberd-axe-blade-spike-tan-metallic-guard',
 'inv_misc_lute_01': 'Instruments/Lute/lute-orange-golden-octagonal',
 'inv_misc_orb_01': 'Weapons/Wand/wand-basic-bow-curved-light-beige-simple',
 'inv_weapon_crossbow_01': 'Weapons/Crossbow/crossbow-bow-arrow-fire-gradient-red-orange-yellow',
 'inv_chest_plate06': 'Armor/Chest/chest-bronze-breastplate',
 'inv_chest_cloth_07': 'Armor/Chest/chest-belted-brown-robe',
 'inv_chest_leather_01': 'Armor/Chest/chest-reinforced-leather-cuirass',
 'inv_chest_chain_15': 'Armor/Chest/chest-bone-plated-vest',
 'inv_jewelry_ring_03': 'Armor/Finger/finger-ancient-bronze-ring',
 'inv_jewelry_necklace_03': 'Armor/Neck/archery-pendant',
 'inv_misc_cape_02': 'Armor/Cloak/beige-brown-collared-cloak',
 'inv_potion_51': 'Misc/Profession Resources/Alchemy/Red/red-potion-classic-shape',
 'inv_misc_food_15': 'Misc/Profession Resources/Cooking/Food/Other/bread-loaf-rustic-artisan-slashes',
 'inv_scroll_03': 'Misc/Books/book-scroll-rolled-red-wax-seal',
 'inv_potion_17': 'Misc/Profession Resources/Alchemy/Dark Green/dark-green-potion-vial-elongated-cylindrical-label-parchment',
 'inv_misc_bag_10': 'Container/Bag/adventurer-backpack-gear',
 'inv_misc_rope_01': 'Container/Bag/adventurer-backpack-gear',
 'inv_misc_food_08': 'Misc/Profession Resources/Cooking/Food/Other/bread-loaf-rustic-artisan-slashes',
 'inv_stone_grindingstone_01': 'Misc/Profession Resources/Mining/resource-ore-rock-blue-teal-brown-beige',
 'inv_ore_copper_01': 'Misc/Profession Resources/Mining/resource-ore-cluster-orange-red-veins',
 'inv_misc_gem_emerald_02': 'Misc/Profession Resources/Gems/resource-teal-gem-rhombus-diamond-faceted',
 'inv_fabric_linen_01': 'Misc/Profession Resources/Farming/resource-pile-flour-sand-powder-tan',
 'inv_misc_herb_01': 'Misc/Profession Resources/Gems/resource-crystal-shards-teal-beige-faceted',
 'trade_blacksmithing': 'Misc/Profession Resources/Blacksmithing/resource-bar-ingot-brick-brown-orange',
 'trade_alchemy': 'Misc/Profession Resources/Alchemy/Red/red-potion-classic-shape',
 'trade_tailoring': 'Misc/Profession Resources/Tailoring/resource-spotted-fabric-leather-blue-dots',
 'trade_leatherworking': 'Misc/Profession Resources/Tailoring/resource-spotted-fabric-leather-blue-dots',
 'trade_engraving': 'Misc/Profession Resources/Gems/resource-purple-gem-crystal-shiny',
 'trade_engineering': 'Weapons/Shovel/shovel-beige-blade-brown-handle-simple',
 'inv_misc_gem_01': 'Misc/Profession Resources/Gems/Ruby',
 'inv_box_01': 'Container/Chest/house-chest',
 'trade_mining': 'Misc/Profession Resources/Mining/resource-ore-rock-blue-teal-brown-beige'
};

// Define complete categories for organizing items
const COMPREHENSIVE_CATEGORIES = [
 BASE_CATEGORY,

 // Main Weapons Category
 {
  id: 'weapons',
  name: 'Weapons',
  icon: 'Weapons/Swords/sword-basic-japanese-golden-guard-pommel',
  isBaseCategory: false,
  parentId: null
 },
 {
  id: 'weapons-swords',
  name: 'Swords',
  icon: 'Weapons/Swords/sword-basic-japanese-golden-guard-pommel',
  isBaseCategory: false,
  parentId: 'weapons'
 },
 {
  id: 'weapons-axes',
  name: 'Axes',
  icon: 'Weapons/Axe/axe-brown-handle-beige-blade',
  isBaseCategory: false,
  parentId: 'weapons'
 },
 {
  id: 'weapons-maces',
  name: 'Maces & Hammers',
  icon: 'Weapons/Mace/mace-fire-key-red-orange-yellow-flame-head',
  isBaseCategory: false,
  parentId: 'weapons'
 },
 {
  id: 'weapons-daggers',
  name: 'Daggers',
  icon: 'Weapons/Throwing Knife/throwing-knife-beige-blade-brown-handle-pommel',
  isBaseCategory: false,
  parentId: 'weapons'
 },
 {
  id: 'weapons-bows',
  name: 'Bows & Crossbows',
  icon: 'Weapons/Bows/bow-brown-limb-tips-recurve',
  isBaseCategory: false,
  parentId: 'weapons'
 },
 {
  id: 'weapons-staves',
  name: 'Staves & Wands',
  icon: 'Weapons/Staff/staff-magical-fire-sun-burst-eight-pointed-star',
  isBaseCategory: false,
  parentId: 'weapons'
 },
 {
  id: 'weapons-polearms',
  name: 'Polearms',
  icon: 'Weapons/Polearm/polearm-halberd-axe-blade-spike-tan-metallic-guard',
  isBaseCategory: false,
  parentId: 'weapons'
 },
 {
  id: 'weapons-instruments',
  name: 'Instruments',
  icon: 'Instruments/Lute/lute-orange-golden-octagonal',
  isBaseCategory: false,
  parentId: 'weapons'
 },
 {
  id: 'weapons-focus-items',
  name: 'Focus Items',
  icon: 'Weapons/Wand/wand-basic-bow-curved-light-beige-simple',
  isBaseCategory: false,
  parentId: 'weapons'
 },
 {
  id: 'weapons-rapiers',
  name: 'Rapiers',
  icon: 'Weapons/Rapier/rapier-curved-blade-tan-beige-brown-hilt-classic',
  isBaseCategory: false,
  parentId: 'weapons'
 },
 {
  id: 'weapons-katanas',
  name: 'Katanas',
  icon: 'Weapons/Swords/sword-basic-japanese-golden-guard-pommel',
  isBaseCategory: false,
  parentId: 'weapons'
 },
 {
  id: 'weapons-sabers',
  name: 'Sabers',
  icon: 'Weapons/Saber/saber-curved-blade-light-beige-brown-d-guard-naval',
  isBaseCategory: false,
  parentId: 'weapons'
 },
 {
  id: 'weapons-sickles',
  name: 'Sickles',
  icon: 'Weapons/Sickles/sickle-bow-fire-red-orange-jagged-spiky-green-brown-grip-gems',
  isBaseCategory: false,
  parentId: 'weapons'
 },
 {
  id: 'weapons-flails',
  name: 'Flails',
  icon: 'Weapons/Flail/flail-brown-handle-chain-spiked-balls',
  isBaseCategory: false,
  parentId: 'weapons'
 },
 {
  id: 'weapons-fist-weapons',
  name: 'Fist Weapons',
  icon: 'Weapons/Fist Weapon/fist-weapon-claw-brown-green-red-blades',
  isBaseCategory: false,
  parentId: 'weapons'
 },
 {
  id: 'weapons-crossbows',
  name: 'Crossbows',
  icon: 'Weapons/Crossbow/crossbow-bow-arrow-fire-gradient-red-orange-yellow',
  isBaseCategory: false,
  parentId: 'weapons'
 },
 {
  id: 'weapons-thrown',
  name: 'Thrown Weapons',
  icon: 'Weapons/Throwing Knife/throwing-knife-beige-blade-brown-handle-pommel',
  isBaseCategory: false,
  parentId: 'weapons'
 },
 {
  id: 'weapons-blowguns',
  name: 'Blowguns',
  icon: 'Weapons/Blowgun/blowgun-fiery-enchanted-staff',
  isBaseCategory: false,
  parentId: 'weapons'
 },
 {
  id: 'weapons-slings',
  name: 'Slings',
  icon: 'Weapons/Sling/sling-ampersand-symbol-fire-orange-red-striped',
  isBaseCategory: false,
  parentId: 'weapons'
 },
 {
  id: 'weapons-halberds',
  name: 'Halberds',
  icon: 'Weapons/Halberd/halberd-axe-blade-spike-hammer-rear',
  isBaseCategory: false,
  parentId: 'weapons'
 },
 {
  id: 'weapons-scythes',
  name: 'Scythes',
  icon: 'Weapons/Scythe/scythe-curved-blade-dark-brown-handle-textured',
  isBaseCategory: false,
  parentId: 'weapons'
 },
 {
  id: 'weapons-warhammers',
  name: 'Warhammers',
  icon: 'Weapons/Warhammer/warhammer-bronze-brown-tan-outline-circular-detail',
  isBaseCategory: false,
  parentId: 'weapons'
 },

 // Main Armor Category
 {
  id: 'armor',
  name: 'Armor',
  icon: 'Armor/Chest/chest-bronze-breastplate',
  isBaseCategory: false,
  parentId: null
 },
 {
  id: 'armor-cloth',
  name: 'Cloth Armor',
  icon: 'Armor/Chest/chest-belted-brown-robe',
  isBaseCategory: false,
  parentId: 'armor'
 },
 {
  id: 'armor-leather',
  name: 'Leather Armor',
  icon: 'Armor/Chest/chest-reinforced-leather-cuirass',
  isBaseCategory: false,
  parentId: 'armor'
 },
 {
  id: 'armor-mail',
  name: 'Mail Armor',
  icon: 'Armor/Chest/chest-bone-plated-vest',
  isBaseCategory: false,
  parentId: 'armor'
 },
 {
  id: 'armor-plate',
  name: 'Plate Armor',
  icon: 'Armor/Chest/chest-bronze-breastplate',
  isBaseCategory: false,
  parentId: 'armor'
 },

 // Accessories Category
 {
  id: 'accessories',
  name: 'Accessories',
  icon: 'Armor/Finger/finger-ancient-bronze-ring',
  isBaseCategory: false,
  parentId: null
 },
 {
  id: 'accessories-rings',
  name: 'Rings',
  icon: 'Armor/Finger/finger-ancient-bronze-ring',
  isBaseCategory: false,
  parentId: 'accessories'
 },
 {
  id: 'accessories-amulets',
  name: 'Amulets & Necklaces',
  icon: 'Armor/Neck/archery-pendant',
  isBaseCategory: false,
  parentId: 'accessories'
 },
 {
  id: 'accessories-trinkets',
  name: 'Trinkets',
  icon: 'Misc/Profession Resources/Gems/Oval Gem',
  isBaseCategory: false,
  parentId: 'accessories'
 },
 {
  id: 'accessories-cloaks',
  name: 'Cloaks',
  icon: 'Armor/Cloak/beige-brown-collared-cloak',
  isBaseCategory: false,
  parentId: 'accessories'
 },

 // Consumables Category
 {
  id: 'consumables',
  name: 'Consumables',
  icon: 'Misc/Profession Resources/Alchemy/Red/red-potion-classic-shape',
  isBaseCategory: false,
  parentId: null
 },
 {
  id: 'consumables-potions',
  name: 'Potions',
  icon: 'Misc/Profession Resources/Alchemy/Red/red-potion-classic-shape',
  isBaseCategory: false,
  parentId: 'consumables'
 },
 {
  id: 'consumables-food',
  name: 'Food & Drink',
  icon: 'Misc/Profession Resources/Cooking/Food/Other/bread-loaf-rustic-artisan-slashes',
  isBaseCategory: false,
  parentId: 'consumables'
 },
 {
  id: 'consumables-scrolls',
  name: 'Scrolls',
  icon: 'Misc/Books/book-scroll-rolled-red-wax-seal',
  isBaseCategory: false,
  parentId: 'consumables'
 },
 {
  id: 'consumables-poisons',
  name: 'Poisons',
  icon: 'Misc/Profession Resources/Alchemy/Dark Green/dark-green-potion-vial-elongated-cylindrical-label-parchment',
  isBaseCategory: false,
  parentId: 'consumables'
 },

 // Tools Category
 {
  id: 'tools',
  name: 'Tools & Equipment',
  icon: 'Container/Bag/adventurer-backpack-gear',
  isBaseCategory: false,
  parentId: null
 },
 {
  id: 'tools-crafting',
  name: 'Crafting Tools',
  icon: 'Weapons/Pickaxe/pickaxe-brown-handle-tan-head-two-pronged-basic',
  isBaseCategory: false,
  parentId: 'tools'
 },
 {
  id: 'tools-adventuring',
  name: 'Adventuring Gear',
  icon: 'Container/Bag/adventurer-backpack-gear',
  isBaseCategory: false,
  parentId: 'tools'
 },

 // Recipes Category
 {
  id: 'recipes',
  name: 'Recipes',
  icon: 'Misc/Books/book-scroll-rolled-red-wax-seal',
  isBaseCategory: false,
  parentId: null
 },
 {
  id: 'recipes-blacksmithing',
  name: 'Blacksmithing',
  icon: 'Misc/Profession Resources/Blacksmithing/resource-bar-ingot-brick-brown-orange',
  isBaseCategory: false,
  parentId: 'recipes'
 },
 {
  id: 'recipes-alchemy',
  name: 'Alchemy',
  icon: 'Misc/Profession Resources/Alchemy/Red/red-potion-classic-shape',
  isBaseCategory: false,
  parentId: 'recipes'
 },
 {
  id: 'recipes-tailoring',
  name: 'Tailoring',
  icon: 'Misc/Profession Resources/Farming/resource-pile-flour-sand-powder-tan',
  isBaseCategory: false,
  parentId: 'recipes'
 },
 {
  id: 'recipes-leatherworking',
  name: 'Leatherworking',
  icon: 'Misc/Profession Resources/Tailoring/resource-spotted-fabric-leather-blue-dots',
  isBaseCategory: false,
  parentId: 'recipes'
 },
 {
  id: 'recipes-cooking',
  name: 'Cooking',
  icon: 'Misc/Profession Resources/Cooking/Food/Other/bread-loaf-rustic-artisan-slashes',
  isBaseCategory: false,
  parentId: 'recipes'
 },
 {
  id: 'recipes-enchanting',
  name: 'Enchanting',
  icon: 'Misc/Profession Resources/Gems/resource-purple-gem-crystal-shiny',
  isBaseCategory: false,
  parentId: 'recipes'
 },
 {
  id: 'recipes-engineering',
  name: 'Engineering',
  icon: 'Weapons/Shovel/shovel-beige-blade-brown-handle-simple',
  isBaseCategory: false,
  parentId: 'recipes'
 },
 {
  id: 'recipes-jewelcrafting',
  name: 'Jewelcrafting',
  icon: 'Misc/Profession Resources/Gems/Ruby',
  isBaseCategory: false,
  parentId: 'recipes'
 },
 {
  id: 'recipes-masonry',
  name: 'Masonry',
  icon: 'Misc/Profession Resources/Mining/resource-ore-rock-blue-teal-brown-beige',
  isBaseCategory: false,
  parentId: 'recipes'
 },

 // Trade Goods Category
 {
  id: 'trade-goods',
  name: 'Trade Goods',
  icon: 'Misc/Profession Resources/Mining/resource-ore-cluster-orange-red-veins',
  isBaseCategory: false,
  parentId: null
 },
 {
  id: 'trade-goods-ores',
  name: 'Ores & Metals',
  icon: 'Misc/Profession Resources/Mining/resource-ore-cluster-orange-red-veins',
  isBaseCategory: false,
  parentId: 'trade-goods'
 },
 {
  id: 'trade-goods-gems',
  name: 'Gems & Stones',
  icon: 'Misc/Profession Resources/Gems/resource-teal-gem-rhombus-diamond-faceted',
  isBaseCategory: false,
  parentId: 'trade-goods'
 },
 {
  id: 'trade-goods-cloth',
  name: 'Cloth & Leather',
  icon: 'Misc/Profession Resources/Farming/resource-pile-flour-sand-powder-tan',
  isBaseCategory: false,
  parentId: 'trade-goods'
 },
 {
  id: 'trade-goods-reagents',
  name: 'Reagents & Herbs',
  icon: 'Misc/Profession Resources/Gems/resource-crystal-shards-teal-beige-faceted',
  isBaseCategory: false,
  parentId: 'trade-goods'
 },
 {
  id: 'materials-enchanting',
  name: 'Enchanting Materials',
  icon: 'Misc/Profession Resources/Gems/resource-purple-gem-crystal-shiny',
  isBaseCategory: false,
  parentId: 'trade-goods'
 },
 {
  id: 'materials-tailoring',
  name: 'Tailoring Materials',
  icon: 'Misc/Profession Resources/Farming/resource-pile-flour-sand-powder-tan',
  isBaseCategory: false,
  parentId: 'trade-goods'
 },
 {
  id: 'materials-leatherworking',
  name: 'Leatherworking Materials',
  icon: 'Misc/Profession Resources/Tailoring/resource-spotted-fabric-leather-blue-dots',
  isBaseCategory: false,
  parentId: 'trade-goods'
 },
 {
  id: 'materials-cooking',
  name: 'Cooking Materials',
  icon: 'Misc/Profession Resources/Cooking/Food/Other/bread-loaf-rustic-artisan-slashes',
  isBaseCategory: false,
  parentId: 'trade-goods'
 },
 {
  id: 'materials-engineering',
  name: 'Engineering Materials',
  icon: 'Misc/Profession Resources/Mining/resource-ore-chunk-teal-brown-patches',
  isBaseCategory: false,
  parentId: 'trade-goods'
 },
 {
  id: 'materials-jewelcrafting',
  name: 'Jewelcrafting Materials',
  icon: 'Misc/Profession Resources/Gems/Ruby',
  isBaseCategory: false,
  parentId: 'trade-goods'
 },
 {
  id: 'materials-mining',
  name: 'Mining Materials',
  icon: 'Misc/Profession Resources/Mining/resource-ore-rock-blue-teal-brown-beige',
  isBaseCategory: false,
  parentId: 'trade-goods'
 },
 {
  id: 'containers',
  name: 'Containers',
  icon: 'Container/Chest/house-chest',
  isBaseCategory: false,
  parentId: null
 },
 {
  id: 'containers-bags',
  name: 'Bags & Pouches',
  icon: 'Container/Bag/adventurer-backpack-gear',
  isBaseCategory: false,
  parentId: 'containers'
 },
 {
  id: 'containers-chests',
  name: 'Chests & Boxes',
  icon: 'Container/Chest/house-chest',
  isBaseCategory: false,
  parentId: 'containers'
 }
];

// Function to categorize items with complete categories
const categorizeItems = (items) => {
 const itemCategories = {};

 items.forEach(item => {
  const categories = [BASE_CATEGORY.id]; // Always include base category
  const normalizedSubtype = String(item.subtype || '').toUpperCase();
  const itemNameLower = (item.name || '').toLowerCase();

  // Add specific categories based on item type and subtype
  switch (item.type) {
   case 'weapon':
    categories.push('weapons');
    // Add subcategory based on weapon subtype
    switch (normalizedSubtype) {
     case 'SWORD':
     case 'GREATSWORD':
      categories.push('weapons-swords');
      break;
     case 'AXE':
     case 'GREATAXE':
      categories.push('weapons-axes');
      break;
     case 'MACE':
      categories.push('weapons-maces');
      break;
     case 'MAUL':
      categories.push('weapons-maces');
      categories.push('weapons-warhammers');
      break;
     case 'DAGGER':
      categories.push('weapons-daggers');
      break;
     case 'BOW':
      categories.push('weapons-bows');
      break;
     case 'CROSSBOW':
      categories.push('weapons-bows');
      categories.push('weapons-crossbows');
      break;
     case 'STAFF':
     case 'WAND':
      categories.push('weapons-staves');
      break;
     case 'POLEARM':
     case 'SPEAR':
     case 'JOUSTING_SPEAR':
      categories.push('weapons-polearms');
      break;
     case 'HALBERD':
      categories.push('weapons-halberds');
      break;
     case 'SCYTHE':
      categories.push('weapons-scythes');
      break;
     case 'HARP':
     case 'LUTE':
     case 'FLUTE':
     case 'DRUM':
     case 'HORN':
     case 'VIOLIN':
     case 'GUITAR':
      categories.push('weapons-instruments');
      break;
     case 'TOME':
     case 'SPHERE':
     case 'TOTEM':
     case 'IDOL':
      categories.push('weapons-focus-items');
      break;
     case 'RAPIER':
      categories.push('weapons-rapiers');
      break;
     case 'KATANA':
      categories.push('weapons-katanas');
      break;
     case 'SABER':
      categories.push('weapons-sabers');
      break;
     case 'SICKLE':
      categories.push('weapons-sickles');
      break;
     case 'FLAIL':
      categories.push('weapons-flails');
      break;
     case 'FIST_WEAPON':
      categories.push('weapons-fist-weapons');
      break;
     case 'THROWN':
     case 'BOOMERANG':
     case 'CHAKRAM':
     case 'SHURIKEN':
     case 'DART':
      categories.push('weapons-thrown');
      break;
     case 'BLOWGUN':
      categories.push('weapons-blowguns');
      break;
     case 'SLING':
      categories.push('weapons-slings');
      break;
      case 'WARHAMMER':
      case 'MAIN_HAND_MACE':
       categories.push('weapons-warhammers');
       break;
      default:
       break;
     }
     break;
    case 'armor':
    categories.push('armor');
    // Add subcategory based on armor subtype
    switch (normalizedSubtype) {
     case 'CLOTH':
     case 'CHEST':
      if (item.slots && item.slots.includes('chest') && itemNameLower.includes('robe')) {
       categories.push('armor-cloth');
      } else if (item.slots && item.slots.includes('chest')) {
       categories.push('armor-cloth');
      }
      break;
     case 'LEATHER':
      categories.push('armor-leather');
      break;
     case 'MAIL':
      categories.push('armor-mail');
      break;
     case 'PLATE':
      categories.push('armor-plate');
      break;
     case 'RING':
      categories.push('accessories', 'accessories-rings');
      break;
     case 'AMULET':
     case 'NECKLACE':
      categories.push('accessories', 'accessories-amulets');
      break;
     case 'TRINKET':
      categories.push('accessories', 'accessories-trinkets');
      break;
      case 'CLOAK':
       categories.push('accessories', 'accessories-cloaks');
       break;
      default:
       break;
     }
     break;
    case 'consumable':
    categories.push('consumables');
    switch (normalizedSubtype) {
     case 'POTION':
      if (itemNameLower.includes('poison')) {
       categories.push('consumables-poisons');
      } else {
       categories.push('consumables-potions');
      }
      break;
     case 'FOOD':
     case 'DRINK':
      categories.push('consumables-food');
      break;
     case 'SCROLL':
      categories.push('consumables-scrolls');
      break;
      case 'POISON':
       categories.push('consumables-poisons');
       break;
      default:
       break;
     }
     break;
    case 'accessory':
    categories.push('accessories');
    // Add subcategory based on accessory subtype
    switch (normalizedSubtype) {
     case 'RING':
      categories.push('accessories-rings');
      break;
     case 'AMULET':
     case 'NECKLACE':
      categories.push('accessories-amulets');
      break;
     case 'TRINKET':
      categories.push('accessories-trinkets');
      break;
     case 'CLOAK':
      categories.push('accessories-cloaks');
      break;
      case 'CROWN':
      case 'BELT':
       // Add these to general accessories for now
       break;
      default:
       break;
     }
     break;
    case 'container':
    categories.push('containers');
    switch (normalizedSubtype) {
     case 'BAG':
     case 'POUCH':
      categories.push('containers-bags');
      break;
     case 'CHEST':
     case 'BOX':
      categories.push('containers-chests');
      break;
     default:
      categories.push('containers-chests');
      break;
    }
    break;
   case 'recipe':
    categories.push('recipes');
    // Add profession subcategory
    if (item.requiredProfession) {
     const profession = item.requiredProfession.toLowerCase();
     categories.push(`recipes-${profession}`);
    }
    break;
   case 'miscellaneous':
    switch (normalizedSubtype) {
     case 'TRADE_GOODS':
      categories.push('trade-goods');
      if (itemNameLower.includes('ore') || itemNameLower.includes('metal')) {
       categories.push('trade-goods-ores');
      } else if (itemNameLower.includes('cloth') || itemNameLower.includes('leather') || itemNameLower.includes('silk')) {
       categories.push('trade-goods-cloth');
      } else if (itemNameLower.includes('herb') || itemNameLower.includes('reagent') || itemNameLower.includes('spice')) {
       categories.push('trade-goods-reagents');
      } else if (itemNameLower.includes('gem') || itemNameLower.includes('stone') || itemNameLower.includes('pearl') || itemNameLower.includes('amber') || itemNameLower.includes('ivory')) {
       categories.push('trade-goods-gems');
      }
      // Add profession categories based on professions field
      if (item.professions && Array.isArray(item.professions)) {
       item.professions.forEach(prof => {
        const profLower = prof.toLowerCase();
        if (profLower === 'enchanting') categories.push('materials-enchanting');
        if (profLower === 'alchemy') categories.push('materials-alchemy');
        if (profLower === 'blacksmithing') categories.push('materials-blacksmithing');
        if (profLower === 'tailoring') categories.push('materials-tailoring');
        if (profLower === 'leatherworking') categories.push('materials-leatherworking');
        if (profLower === 'cooking') categories.push('materials-cooking');
        if (profLower === 'engineering') categories.push('materials-engineering');
        if (profLower === 'jewelcrafting') categories.push('materials-jewelcrafting');
        if (profLower === 'mining') categories.push('materials-mining');
       });
      }
      break;
     case 'CRAFTING':
      categories.push('trade-goods');
      if (itemNameLower.includes('gem') || itemNameLower.includes('stone')) {
       categories.push('trade-goods-gems');
      }
      // Add profession categories based on professions field
      if (item.professions && Array.isArray(item.professions)) {
       item.professions.forEach(prof => {
        const profLower = prof.toLowerCase();
        if (profLower === 'enchanting') categories.push('materials-enchanting');
        if (profLower === 'alchemy') categories.push('materials-alchemy');
        if (profLower === 'blacksmithing') categories.push('materials-blacksmithing');
        if (profLower === 'tailoring') categories.push('materials-tailoring');
        if (profLower === 'leatherworking') categories.push('materials-leatherworking');
        if (profLower === 'cooking') categories.push('materials-cooking');
        if (profLower === 'engineering') categories.push('materials-engineering');
        if (profLower === 'jewelcrafting') categories.push('materials-jewelcrafting');
        if (profLower === 'mining') categories.push('materials-mining');
       });
      }
      break;
     case 'REAGENT':
      categories.push('trade-goods');
      categories.push('trade-goods-reagents');
      // Add profession categories based on professions field
      if (item.professions && Array.isArray(item.professions)) {
       item.professions.forEach(prof => {
        const profLower = prof.toLowerCase();
        if (profLower === 'enchanting') categories.push('materials-enchanting');
        if (profLower === 'alchemy') categories.push('materials-alchemy');
        if (profLower === 'blacksmithing') categories.push('materials-blacksmithing');
        if (profLower === 'tailoring') categories.push('materials-tailoring');
        if (profLower === 'leatherworking') categories.push('materials-leatherworking');
        if (profLower === 'cooking') categories.push('materials-cooking');
        if (profLower === 'engineering') categories.push('materials-engineering');
        if (profLower === 'jewelcrafting') categories.push('materials-jewelcrafting');
        if (profLower === 'mining') categories.push('materials-mining');
       });
      }
      break;
     case 'QUEST':
      // Quest items don't go into trade goods
      break;
     case 'KEY':
      // Keys are their own category
      break;
     case 'JUNK':
      // Junk items don't go into trade goods
      break;
     case 'TOOL':
      categories.push('tools');
      if (itemNameLower.includes('craft')) {
       categories.push('tools-crafting');
      } else {
       categories.push('tools-adventuring');
      }
      // Add profession categories based on professions field
      if (item.professions && Array.isArray(item.professions)) {
       item.professions.forEach(prof => {
        const profLower = prof.toLowerCase();
        if (profLower === 'enchanting') categories.push('materials-enchanting');
        if (profLower === 'alchemy') categories.push('materials-alchemy');
        if (profLower === 'blacksmithing') categories.push('materials-blacksmithing');
        if (profLower === 'tailoring') categories.push('materials-tailoring');
        if (profLower === 'leatherworking') categories.push('materials-leatherworking');
        if (profLower === 'cooking') categories.push('materials-cooking');
        if (profLower === 'engineering') categories.push('materials-engineering');
        if (profLower === 'jewelcrafting') categories.push('materials-jewelcrafting');
        if (profLower === 'mining') categories.push('materials-mining');
       });
       }
       break;
      default:
       break;
     }
     break;
    default:
     break;
   }

   itemCategories[item.id] = categories;
 });

 return itemCategories;
};

const useItemStore = create(
  persist(
    (set, get) => ({
      // View state
      activeView: 'library', // 'library' or 'generation'

      // Item Library state
      items: [...COMPREHENSIVE_ITEMS],
      categories: [...COMPREHENSIVE_CATEGORIES], // Initialize with complete categories
      itemCategories: categorizeItems(COMPREHENSIVE_ITEMS), // Properly categorize items
      selectedItem: null,
      selectedCategory: BASE_CATEGORY.id, // Initialize with base category selected
      openContainers: new Set(), // Track which containers are open
      itemsVersion: COMPREHENSIVE_ITEMS_VERSION, // Track version for auto-updates

      // Item Generation state
      drawMode: false,
      editMode: false,
      selectedTiles: [], // Store as array for persistence
      previewItem: null,

      // Actions
      setActiveView: (view) => set({ activeView: view }),

      // Force reset to complete items (clears localStorage)
      resetToComprehensiveItems: () => {
        // Clear localStorage for this store
        localStorage.removeItem('item-store');

        // Reset to complete items
        set({
          items: [...COMPREHENSIVE_ITEMS],
          categories: [...COMPREHENSIVE_CATEGORIES],
          itemCategories: categorizeItems(COMPREHENSIVE_ITEMS),
          selectedItem: null,
          selectedCategory: BASE_CATEGORY.id,
          openContainers: new Set(),
          activeView: 'library',
          drawMode: false,
          editMode: false,
          selectedTiles: [],
          previewItem: null,
          itemsVersion: COMPREHENSIVE_ITEMS_VERSION
        });

        // Store reset to complete items
      },

      // Category actions
      addCategory: (categoryData) => set(state => {
        const newCategory = {
          id: Date.now().toString(),
          name: categoryData.name,
          parentId: categoryData.parentId,
          icon: categoryData.icon
        };
        return {
          categories: [...state.categories, newCategory]
        };
      }),

      editCategory: (categoryId, updates) => set(state => ({
        categories: state.categories.map(c =>
          c.id === categoryId && !c.isBaseCategory
            ? { ...c, ...updates }
            : c
        )
      })),

      deleteCategory: (categoryId) => set(state => {
        const category = state.categories.find(c => c.id === categoryId);
        if (category?.isBaseCategory) return state; // Don't delete base categories

        // Move items from deleted category to base category
        const newItemCategories = { ...state.itemCategories };
        Object.entries(state.itemCategories).forEach(([itemId, catId]) => {
          if (catId === categoryId) {
            newItemCategories[itemId] = BASE_CATEGORY.id;
          }
        });

        return {
          categories: state.categories.filter(c => c.id !== categoryId),
          itemCategories: newItemCategories
        };
      }),

      moveCategory: (categoryId, newParentId) => set(state => {
        const category = state.categories.find(c => c.id === categoryId);
        if (category?.isBaseCategory) return state; // Don't move base categories

        return {
          categories: state.categories.map(c =>
            c.id === categoryId ? { ...c, parentId: newParentId } : c
          )
        };
      }),

      selectCategory: (categoryId) => set({ selectedCategory: categoryId }),

      // Item actions
      addItem: (item, categories = null) => {
        const state = get();
        const currentUser = useAuthStore.getState().user;
        const newItem = {
          id: item.id || Date.now().toString(),
          ...item,
          ...(currentUser && !currentUser.isGuest ? { createdBy: currentUser.uid } : {}),
          ...(item.source !== 'built-in' && !item.isCustom ? { isCustom: true } : {})
        };

        // Always ensure BASE_CATEGORY.id is included, merged with auto-derived categories
        const categorySet = new Set([BASE_CATEGORY.id]);
        const derivedCategories = categorizeItems([newItem])[newItem.id] || [];
        derivedCategories.forEach(catId => {
          if (catId) {
            categorySet.add(catId);
          }
        });

        // Add additional categories if provided
        if (Array.isArray(categories)) {
          categories.forEach(catId => {
            if (catId) {
              categorySet.add(catId);
            }
          });
        } else if (categories) {
          categorySet.add(categories);
        }

        // Create new itemCategories state with the updated categories
        const newItemCategories = {
          ...state.itemCategories,
          [newItem.id]: Array.from(categorySet)
        };

        set({
          items: [...state.items, newItem],
          itemCategories: newItemCategories
        });

        // Sync with multiplayer
        get().syncItemUpdate('item_added', { item: newItem, categories: Array.from(categorySet) });

        // Save to Firebase for authenticated users
        if (newItem.createdBy) {
          get().saveItemToFirebase(newItem);
        }
      },

      updateItem: (itemId, updates) => {
        const state = get();
        const itemIndex = state.items.findIndex(item => item.id === itemId);
        if (itemIndex === -1) return;

        const updatedItems = [...state.items];
        updatedItems[itemIndex] = { ...updatedItems[itemIndex], ...updates };

        set({
          items: updatedItems,
          selectedItem: state.selectedItem?.id === itemId ? updatedItems[itemIndex] : state.selectedItem
        });

        // Sync with multiplayer
        get().syncItemUpdate('item_updated', { itemId, updates });
      },

      updateItemDurability: (itemId, newDurability) => {
        const state = get();
        let durabilityValue = newDurability;
        let isBroken = false;

        if (typeof newDurability === 'string') {
          const cleanDur = String(newDurability).toLowerCase();
          if (cleanDur === 'broken' || cleanDur === '0') {
            isBroken = true;
          }
        } else if (typeof newDurability === 'number') {
          const clamped = Math.max(0, newDurability);
          durabilityValue = clamped;
          if (clamped === 0) {
            isBroken = true;
          }
        }

        const updates = { durability: durabilityValue, broken: isBroken };

        // 1. Update in itemStore items (if exists)
        const item = state.items.find(i => i.id === itemId);
        if (item) {
          state.updateItem(itemId, updates);
          const currentUser = useAuthStore.getState().user;
          if (currentUser && !currentUser.isGuest) {
            state.saveItemToFirebase({ ...item, durability: durabilityValue, broken: isBroken });
          }
        }

        // 2. Update in inventoryStore (if exists)
        try {
          const useInventoryStore = getStore('inventoryStore');
          if (useInventoryStore) {
            const invState = useInventoryStore.getState();
            if (invState.items?.some(i => i.id === itemId)) {
              invState.updateItem(itemId, updates);
            }
          }
        } catch (e) {
          console.warn('Could not update durability in inventoryStore:', e);
        }

        // 3. Update in characterStore equipment (if equipped)
        let brokenStaysEquipped = false;
        try {
          const characterStore = getStore('characterStore');
          if (characterStore) {
            const charState = characterStore.getState();
            if (charState.updateEquippedItemDurability) {
              charState.updateEquippedItemDurability(itemId, durabilityValue, isBroken);
            } else if (charState.equipment && charState.updateEquipment) {
              for (const [slot, eqItem] of Object.entries(charState.equipment)) {
                if (eqItem && eqItem.id === itemId) {
                  charState.updateEquipment(slot, { ...eqItem, ...updates });
                  break;
                }
              }
            }

            // Laws: a broken item is moved to the pack. Add first and clear the slot only when the
            // pack accepted it: a full pack never deletes it (it stays equipped, broken and inert).
            if (isBroken) {
              const latest = characterStore.getState();
              const slot = Object.keys(latest.equipment || {}).find(key => latest.equipment[key]?.id === itemId);
              if (slot) {
                let added = false;
                try {
                  const useInventoryStore = getStore('inventoryStore');
                  added = useInventoryStore?.getState().addItem?.(createInventoryItem(latest.equipment[slot]))?.success === true;
                } catch (err) { added = false; }
                if (added) latest.unequipItem?.(slot);
                else brokenStaysEquipped = true;
              }
            }
          }
        } catch (e) {
          console.warn('Could not update durability in characterStore:', e);
        }

        if (isBroken && typeof window !== 'undefined') {
          try {
            const useNotificationStore = getStore('notificationStore');
            useNotificationStore?.getState().showError(
              brokenStaysEquipped ? `${item?.name || 'Item'} has broken. Your pack is full, so it stays equipped (inert) until you make room.` : `${item?.name || 'Item'} has broken!`,
              { title: 'Item Broken', duration: brokenStaysEquipped ? 6000 : 3000 }
            );
          } catch (e) {}
        }

        state.syncItemUpdate('item_updated', { itemId, updates });
      },

      removeItem: (itemId) => set(state => {
        const newItems = state.items.filter(item => item.id !== itemId);
        const newItemCategories = { ...state.itemCategories };
        delete newItemCategories[itemId];

        const newSelectedItem = state.selectedItem?.id === itemId ? null : state.selectedItem;

        return {
          items: newItems,
          itemCategories: newItemCategories,
          selectedItem: newSelectedItem
        };

      }),

      moveItem: (itemId, categoryId) => {
        set(state => ({
          itemCategories: {
            ...state.itemCategories,
            [itemId]: categoryId === BASE_CATEGORY.id ? [BASE_CATEGORY.id] : [BASE_CATEGORY.id, categoryId]
          }
        }));

        // Sync with multiplayer
        get().syncItemUpdate('item_moved', { itemId, categoryId });
      },

      selectItem: (item) => set({ selectedItem: item }),

      toggleContainerOpen: (containerId) => set(state => {
        // Ensure openContainers is a Set
        const currentOpenContainers = state.openContainers instanceof Set
          ? state.openContainers
          : new Set(Array.isArray(state.openContainers) ? state.openContainers : []);

        // Create a new Set to avoid mutating the original
        const newOpenContainers = new Set(currentOpenContainers);

        // Toggle the container state
        if (newOpenContainers.has(containerId)) {
          newOpenContainers.delete(containerId);
        } else {
          newOpenContainers.add(containerId);
        }

        return { openContainers: newOpenContainers };
      }),

      // Item Generation actions
      toggleDrawMode: () => set(state => ({
        drawMode: !state.drawMode,
        selectedTiles: [] // Reset tiles when toggling draw mode
      })),

      toggleEditMode: () => set(state => ({
        editMode: !state.editMode,
        selectedTiles: [] // Reset tiles when toggling edit mode
      })),

      addSelectedTile: (tileKey) => set(state => {
        const currentTiles = state.selectedTiles || [];
        if (!currentTiles.includes(tileKey)) {
          return { selectedTiles: [...currentTiles, tileKey] };
        }
        return state;
      }),

      removeSelectedTile: (tileKey) => set(state => {
        const currentTiles = state.selectedTiles || [];
        return {
          selectedTiles: currentTiles.filter(t => t !== tileKey)
        };
      }),

      clearSelectedTiles: () => set({ selectedTiles: [] }),

      setPreviewItem: (item) => set({ previewItem: item }),

      generateItem: (item) => {
        const state = get();
        const currentUser = useAuthStore.getState().user;
        const generatedId = item.id || (
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : Date.now().toString()
        );
        const newItem = {
          ...item,
          id: generatedId,
          selectedTiles: [...(state.selectedTiles || [])], // Store copy of selected tiles
          ...(currentUser && !currentUser.isGuest ? { createdBy: currentUser.uid } : {}),
          ...(item.source !== 'built-in' ? { isCustom: true } : {})
        };

        const derivedCategories = categorizeItems([newItem])[newItem.id] || [BASE_CATEGORY.id];
        const categorySet = new Set([BASE_CATEGORY.id, ...derivedCategories]);
        const itemCategoriesList = Array.from(categorySet);

        set(currentState => ({
          items: [...currentState.items, newItem],
          itemCategories: {
            ...currentState.itemCategories,
            [newItem.id]: itemCategoriesList
          },
          selectedTiles: [], // Clear selected tiles after generating item
          previewItem: null
        }));

        // Sync with multiplayer
        get().syncItemUpdate('item_added', { item: newItem, categories: itemCategoriesList });

        // Save to Firebase for authenticated users
        if (newItem.createdBy) {
          get().saveItemToFirebase(newItem);
        }

        return newItem;
      },

      loadUserItemsFromFirebase: async () => {
        const currentUser = useAuthStore.getState().user;
        if (!currentUser || currentUser.isGuest) return;

        try {
          const firebaseItems = await loadUserItems(currentUser.uid);
          if (!firebaseItems || firebaseItems.length === 0) return;

          const state = get();
          const existingIds = new Set(state.items.map(i => i.id));
          const newItems = firebaseItems.filter(fi => !existingIds.has(fi.id));
          const newCategories = { ...state.itemCategories };

          newItems.forEach(item => {
            const cats = item.itemCategories || [BASE_CATEGORY.id];
            newCategories[item.id] = Array.isArray(cats) ? cats : [cats];
          });

          if (newItems.length > 0) {
            set({
              items: [...state.items, ...newItems],
              itemCategories: newCategories
            });
          }
        } catch (error) {
          console.error('Error loading user items from Firebase:', error);
        }
      },

      saveItemToFirebase: async (item) => {
        const currentUser = useAuthStore.getState().user;
        if (!currentUser || currentUser.isGuest) return;

        try {
          await saveUserItem(currentUser.uid, item);
        } catch (error) {
          console.error('Error saving item to Firebase:', error);
        }
      },

      // Multiplayer Synchronization
      syncItemUpdate: (updateType, data) => {
        const gameStore = useGameStore.getState();
        if (gameStore.isInMultiplayer && gameStore.multiplayerSocket && gameStore.multiplayerSocket.connected) {
          gameStore.multiplayerSocket.emit('item_update', {
            type: updateType,
            data: data,
            timestamp: Date.now()
          });
        }
      }

    }),
    {
      name: 'item-store',
      partialize: (state) => ({
        // Only persist custom/user-created items, custom categories, and selection
        customItems: (state.items || []).filter(i => i && (!STATIC_ITEM_ID_SET.has(i.id) || i.isCustom)),
        customCategories: (state.categories || []).filter(c => c && !c.isBaseCategory && !COMPREHENSIVE_CATEGORIES.some(comp => comp.id === c.id)),
        itemsVersion: COMPREHENSIVE_ITEMS_VERSION,
        selectedCategory: state.selectedCategory || BASE_CATEGORY.id
      }),
      storage: (() => {
        // Wave B (final sweep): authored custom items/categories are persisted
        // in verified-owner scoped storage; the bundled public items/categories
        // stay public seed data merged on read. The legacy `item-store` raw
        // content is quarantined and never auto-adopted.
        const scoped = createScopedStoreStorage({ familyId: 'library.items' });
        registerScopedStoreEngine('library.items', scoped);
        return {
          getItem: (name) => {
            try {
              const raw = scoped.getItem(name);
              if (!raw || !raw.state) return null;
              // Version gate: an outdated public seed version yields defaults
              // without deleting the stored custom content.
              if (!raw.state.itemsVersion || raw.state.itemsVersion < COMPREHENSIVE_ITEMS_VERSION) {
                return null;
              }
              const savedCustomItems = raw.state.customItems ||
                (Array.isArray(raw.state.items) ? raw.state.items.filter(i => i && (!STATIC_ITEM_ID_SET.has(i.id) || i.isCustom)) : []);
              const mergedItems = [...COMPREHENSIVE_ITEMS, ...savedCustomItems];
              const savedCustomCategories = raw.state.customCategories ||
                (Array.isArray(raw.state.categories) ? raw.state.categories.filter(c => c && !c.isBaseCategory && !COMPREHENSIVE_CATEGORIES.some(comp => comp.id === c.id)) : []);
              const mergedCategories = [...COMPREHENSIVE_CATEGORIES, ...savedCustomCategories].map(cat => {
                if (cat.icon && CATEGORY_ICON_MIGRATION[cat.icon]) {
                  return { ...cat, icon: CATEGORY_ICON_MIGRATION[cat.icon] };
                }
                return cat;
              });
              return {
                state: {
                  items: mergedItems,
                  categories: mergedCategories,
                  itemCategories: categorizeItems(mergedItems),
                  selectedCategory: raw.state.selectedCategory || BASE_CATEGORY.id,
                  itemsVersion: COMPREHENSIVE_ITEMS_VERSION,
                  openContainers: new Set(),
                  selectedTiles: [],
                  drawMode: false,
                  editMode: false,
                  previewItem: null
                }
              };
            } catch (e) {
              console.warn('Error reading item-store from storage:', e);
              return null;
            }
          },
          setItem: (name, value) => {
            scoped.setItem(name, value);
          },
          // Authored scoped content is never deleted through persistence.
          removeItem: () => {}
        };
      })()
    }
  )
);

export default useItemStore;
