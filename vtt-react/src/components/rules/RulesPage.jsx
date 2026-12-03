import React, { useState, useMemo, useEffect, useRef, Suspense, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { sanitizeHtml } from '../../utils/sanitizeHtml';
import { useNavigate, useLocation, useParams } from 'react-router-dom';



import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';



import {



  faSkull, faCrosshairs, faMagic, faAtom, faClock, faDice, faShield,



  faMountain, faGavel, faEye, faShieldAlt, faMoon, faCross, faYinYang,


  faWind, faScroll, faBiohazard, faFlask, faMusic, faSun, faFire,


    faDove, faBolt, faHourglassHalf, faSeedling



} from '@fortawesome/free-solid-svg-icons';



import { RULES_CATEGORIES, getRuleContent, searchRulesIndex } from '../../data/rulesData';
import { withClassHeritageMetadata } from '../../data/classHeritageRegistry';
import useGameData from '../../hooks/useGameData';



import BackgroundsDisplay from './BackgroundsDisplay';



import SkillsDisplay from './SkillsDisplay';



import LanguagesDisplay from './LanguagesDisplay';



import WeaponsRulesDisplay from './WeaponsRulesDisplay';



import SpellIconTooltip from './SpellIconTooltip';



import SkillAbilityIconTooltip from './SkillAbilityIconTooltip';



import AdvancedTravelDisplay from './AdvancedTravelDisplay';



import '../spellcrafting-wizard/styles/pathfinder/main.css';



import '../spellcrafting-wizard/styles/pathfinder/components/cards.css';



import './RulesPage.css';



import './components/rules-components.css';



import './ClassOriginsDisplay.css';



import RulesHeroBanner from './components/RulesHeroBanner';



import RulesSectionCard from './components/RulesSectionCard';






import LoreLink from '../common/LoreLink';



import { autoLinkTerminology } from '../../utils/loreAutoLinker';
import useAuthStore from '../../store/authStore';



import RulesSummaryBox from './components/RulesSummaryBox';



import RulesQuickTiles from './components/RulesQuickTiles';







// Lazy load RaceSelector for better performance



const RaceSelector = React.lazy(() => import('./RaceSelector'));



const BestiaryDisplay = React.lazy(() => import('./BestiaryDisplay'));



const TimelineDisplay = React.lazy(() => import('./TimelineDisplay'));



const LexiconDisplay = React.lazy(() => import('./LexiconDisplay'));



const DramatisPersonaeDisplay = React.lazy(() => import('./DramatisPersonaeDisplay'));



const ClassOriginsDisplay = React.lazy(() => import('./ClassOriginsDisplay'));

// Classes views are heavy (backdrop art + registered class data sets) — load on demand.
const ClassesDisplay = React.lazy(() => import('./ClassesDisplay'));

const ClassDetailDisplay = React.lazy(() => import('./ClassDetailDisplay'));

const SEARCH_FILTERS = [
  { id: 'all', label: 'All', icon: 'fas fa-globe' },
  { id: 'rules', label: 'Laws & Lore', icon: 'fas fa-book' },
  { id: 'lore', label: 'Lore', icon: 'fas fa-landmark' },
  { id: 'combat', label: 'Combat', icon: 'fas fa-shield-alt' },
  { id: 'classes', label: 'Classes', icon: 'fas fa-hat-wizard' },
  { id: 'magic', label: 'Magic', icon: 'fas fa-magic' },
  { id: 'gm', label: 'GM & Play', icon: 'fas fa-gavel' },
  { id: 'bestiary', label: 'Bestiary', icon: 'fas fa-dragon' },
  { id: 'lexicon', label: 'Lexicon', icon: 'fas fa-spell-check' },
  { id: 'equipment', label: 'Equipment', icon: 'fas fa-hammer' },
  { id: 'travel', label: 'Travel', icon: 'fas fa-compass' }
];

const highlightSearchMatch = (text, query) => {
  if (!text || !query || query.trim().length < 2) return text;
  const terms = query.trim().toLowerCase().split(/\s+/).filter(t => t.length >= 2);
  if (terms.length === 0) return text;

  const escaped = terms.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const regex = new RegExp(`(${escaped})`, 'gi');
  const parts = String(text).split(regex);

  return parts.map((part, i) => {
    const isMatch = terms.some(t => part.toLowerCase() === t.toLowerCase());
    return isMatch ? <mark key={i} className="rules-search-match">{part}</mark> : part;
  });
};










// PERFORMANCE OPTIMIZATION: Lazy load class data files on demand instead of importing all at once



// This reduces initial bundle size significantly since class data files are large



export const CLASS_DATA_LOADERS = {



  'Pyrofiend': () => import('../../data/classes/pyrofiendData').then(m => m.PYROFIEND_DATA),



  'Minstrel': () => import('../../data/classes/minstrelData').then(m => m.MINSTREL_DATA),



  'Chronarch': () => import('../../data/classes/chronarchData').then(m => m.CHRONARCH_DATA),



  'Martyr': () => import('../../data/classes/martyrData').then(m => m.MARTYR_DATA),



  'False Prophet': () => import('../../data/classes/falseProphetData').then(m => m.FALSE_PROPHET_DATA),



  'Inquisitor': () => import('../../data/classes/inquisitorData').then(m => m.INQUISITOR_DATA),



  'Harbinger': () => import('../../data/classes/harbingerData').then(m => m.HARBINGER_DATA),



  'Gambit': () => import('../../data/classes/gambitData').then(m => m.GAMBIT_DATA),



  'Deathcaller': () => import('../../data/classes/deathcallerData').then(m => m.DEATHCALLER_DATA),
  'Lichborne': () => import('../../data/classes/lichborneData').then(m => m.LICHBORNE_DATA),

  // Revenant remains a separate consolidated class; CR-1 restores Deathcaller
  // and Lichborne as standalone options.
  'Revenant': () => import('../../data/classes/revenantData').then(m => m.REVENANT_DATA),


  'Plaguebringer': () => import('../../data/classes/plaguebringerData').then(m => m.PLAGUEBRINGER_DATA),


  'Spellguard': () => import('../../data/classes/spellguardData').then(m => m.SPELLGUARD_DATA),



  'Animist': () => import('../../data/classes/animistData').then(m => m.ANIMIST_DATA),


  'Arcanoneer': () => import('../../data/classes/arcanoneerData').then(m => m.ARCANONEER_DATA),


  'Shaper': () => import('../../data/classes/shaperData').then(m => m.SHAPER_DATA),



  'Berserker': () => import('../../data/classes/berserkerData').then(m => m.BERSERKER_DATA),



  // 'Dreadnaught' removed (absorbed into Martyr as Ironclad specialization)



  // 'Titan' removed (absorbed into Warden as Monolith specialization)



  'Toxicologist': () => import('../../data/classes/toxicologistData').then(m => m.TOXICOLOGIST_DATA),

  'Crusader': () => import('../../data/classes/crusaderData').then(m => m.CRUSADER_DATA),

  // RI-1 bounded amendment: the class detail view loads class data through this
  // map; without this single entry the Chaos Weaver detail cannot resolve its
  // projected spells/pools and would fail acceptance checks #3/#4.
  'Chaos Weaver': () => import('../../data/classes/chaosWeaverIntegration').then(m => m.CHAOS_WEAVER_DATA),
  'Gambler': () => import('../../data/classes/gamblerData').then(m => m.GAMBLER_DATA),
  'Fate Weaver': () => import('../../data/classes/fateWeaverData').then(m => m.FATE_WEAVER_DATA),
  'Doomsayer': () => import('../../data/classes/doomsayerData').then(m => m.DOOMSAYER_DATA),
  'Oracle': () => import('../../data/classes/oracleData').then(m => m.ORACLE_DATA),
  'Druid': () => import('../../data/classes/druidData').then(m => m.DRUID_DATA),
  'Hunter': () => import('../../data/classes/hunterData').then(m => m.HUNTER_DATA),
  'Covenbane': () => import('../../data/classes/covenbaneData').then(m => m.COVENBANE_DATA),
  'Exorcist': () => import('../../data/classes/exorcistData').then(m => m.EXORCIST_DATA),
  'Dreadnaught': () => import('../../data/classes/dreadnaughtData').then(m => m.DREADNAUGHT_DATA),
  'Bladedancer': () => import('../../data/classes/bladedancerData').then(m => m.BLADEDANCER_DATA),
  'Inscriptor': () => import('../../data/classes/inscriptorData').then(m => m.INSCRIPTOR_DATA),
  'Totemist': () => import('../../data/classes/totemistData').then(m => m.TOTEMIST_DATA),
  'Witch Doctor': () => import('../../data/classes/witchDoctorData').then(m => m.WITCH_DOCTOR_DATA),
  'WitchDoctor': () => import('../../data/classes/witchDoctorData').then(m => m.WITCH_DOCTOR_DATA),

  'Lunarch': () => import('../../data/classes/lunarchData').then(m => m.LUNARCH_DATA),
  'Nereid Myrathil Apex': () => import('../../data/classes/index').then(m => m.DEEPLING_MYRATHIL_APEX_DATA),
  'Nereid Myrathil Animist': () => import('../../data/classes/index').then(m => m.DEEPLING_MYRATHIL_ANIMIST_DATA),
  'Nereid Myrathil Augur': () => import('../../data/classes/index').then(m => m.DEEPLING_MYRATHIL_AUGUR_DATA),



  'Apex': () => import('../../data/classes/apexData').then(m => m.APEX_DATA),



  'Warden': () => import('../../data/classes/wardenData').then(m => m.WARDEN_DATA),



  // 'Oracle' removed (absorbed into Augur as Seer specialization)



  'Augur': () => import('../../data/classes/augurData').then(m => m.AUGUR_DATA),



  // Add other classes as they are created



};

const publicUrl = process.env.PUBLIC_URL || '';








// Cache for loaded class data to avoid re-loading



const classDataCache = new Map();







// Map of class names to their FontAwesome icons



export const CLASS_ICON_MAP = {
  'Chronarch': faClock,
  'Gambit': faDice,
  'Chaos Weaver': faDice,
  'Gambler': faDice,
  'Fate Weaver': faScroll,
  'Deathcaller': faSkull,
  'Lichborne': faSkull,



  'Arcanoneer': faAtom,



  'Berserker': faSkull,



  'Shaper': faYinYang,



  'Harbinger': faHourglassHalf,



  'Doomsayer': faBolt,



  'Oracle': faEye,



  'Druid': faSeedling,



  'Hunter': faCrosshairs,
  'Covenbane': faCrosshairs,
  'Exorcist': faCross,
  'Dreadnaught': faShieldAlt,
  'Bladedancer': faWind,
  'Inscriptor': faScroll,
  'Totemist': faMountain,
  'Witch Doctor': faSkull,
  'WitchDoctor': faSkull,



  'Inquisitor': faGavel,






  // 'Dreadnaught' removed (absorbed into Martyr as Ironclad specialization)








  'False Prophet': faEye,



  'Gambit (Threads)': faMagic,






  'Apex': faMoon,



  'Animist': faWind,




  'Revenant': faSkull,



  'Lunarch': faMoon,



  'Martyr': faCross,



  'Minstrel': faMusic,



  // 'Oracle' icon removed (absorbed into Augur)



  'Plaguebringer': faBiohazard,
  'Crusader': faCross,



  'Pyrofiend': faFire,



  'Spellguard': faShieldAlt,



  // 'Titan' removed (absorbed into Warden as Monolith specialization)



  'Toxicologist': faFlask,



  'Warden': faGavel,



  'Animist': faWind,



  'Augur': faDove,



};







// Helper to convert plural class names in link text to singular valid class names



const normalizeClassName = (text) => {



  const trimmed = text.trim();



  if (CLASS_ICON_MAP[trimmed]) return trimmed;



  if (trimmed.endsWith('es')) {



    const singular = trimmed.slice(0, -2);



    if (CLASS_ICON_MAP[singular]) return singular;



  }



  if (trimmed.endsWith('s')) {



    const singular = trimmed.slice(0, -1);



    if (CLASS_ICON_MAP[singular]) return singular;



  }



  return null;



};







// Helper to process markdown content inside blocks (paragraphs, lists, etc.)
const escapeHtml = (value) => String(value)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

// Only allow safe schemes for external links (blocks javascript:, data:, etc.)
const isSafeUrl = (url) => /^(https?:|mailto:|#|\/)/i.test(String(url || '').trim());

const processMarkdownContent = (text) => {
  if (!text) return text;

  // Split into paragraphs by double newlines
  const paragraphs = text.split('\n\n');
  const processedParagraphs = paragraphs.map(pText => {
    let p = pText.trim();
    if (!p) return '';

    // Handle list lines
    if (p.startsWith('- ') || p.startsWith('• ')) {
      // Split by newline and process each list item
      const items = p.split('\n').map(item => {
        let cleanItem = item.replace(/^[\u2022\-]\s*/, '').trim();
        // Process bold, italic, links inside list item
        cleanItem = cleanItem.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
        cleanItem = cleanItem.replace(/\*(.*?)\*/g, '<em>$1</em>');
        cleanItem = cleanItem.replace(/\[(.*?)\]\((.*?)\)/g, (match, linkText, url) => {
          const safeText = escapeHtml(linkText);
          if (url.includes('/') && !/^[a-z]+:/i.test(url)) {
            const [pagePart, anchorPart] = url.split('#');
            const [cat, sub] = pagePart.split('/');
            const href = `/codex/${escapeHtml(cat)}/${escapeHtml(sub)}${anchorPart ? `#${escapeHtml(anchorPart)}` : ''}`;
            const anchorAttr = anchorPart ? ` data-anchor="${escapeHtml(anchorPart)}"` : '';
            return `<a href="${href}" class="rules-link" data-category="${escapeHtml(cat)}" data-subcategory="${escapeHtml(sub)}"${anchorAttr}>${safeText}</a>`;
          }
          if (!isSafeUrl(url)) {
            return safeText;
          }
          return `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" class="rules-external-link">${safeText}</a>`;
        });
        return `<li>${cleanItem}</li>`;
      }).join('');
      return `<ul>${items}</ul>`;
    }

    // Check if this paragraph is a standalone header (starts and ends with ** and no other ** inside)
    const isStandaloneHeader = p.startsWith('**') && p.endsWith('**') && !p.slice(2, -2).includes('**');

    // Process bold, italic, and links
    p = p.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
    p = p.replace(/\*(.*?)\*/g, '<em>$1</em>');
    p = p.replace(/\[(.*?)\]\((.*?)\)/g, (match, linkText, url) => {
      const safeText = escapeHtml(linkText);
      if (url.includes('/') && !/^[a-z]+:/i.test(url)) {
        const [pagePart, anchorPart] = url.split('#');
        const [cat, sub] = pagePart.split('/');
        const href = `/codex/${escapeHtml(cat)}/${escapeHtml(sub)}${anchorPart ? `#${escapeHtml(anchorPart)}` : ''}`;
        const anchorAttr = anchorPart ? ` data-anchor="${escapeHtml(anchorPart)}"` : '';
        return `<a href="${href}" class="rules-link" data-category="${escapeHtml(cat)}" data-subcategory="${escapeHtml(sub)}"${anchorAttr}>${safeText}</a>`;
      }
      if (!isSafeUrl(url)) {
        return safeText;
      }
      return `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" class="rules-external-link">${safeText}</a>`;
    });

    // Replace single newlines with <br>
    p = p.replace(/\n/g, '<br>');

    if (isStandaloneHeader) {
      return `<p class="rules-standalone-header">${p}</p>`;
    }
    return `<p>${p}</p>`;
  });

  return processedParagraphs.filter(p => p !== '').join('');
};

// Simple markdown processor for basic formatting with internal link support
const processMarkdown = (text) => {
  if (!text) return text;

  // Normalize line endings first
  let processed = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  // Split lines and group into blockquote and standard text blocks
  const lines = processed.split('\n');
  const blocks = [];
  let currentBlock = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const isQuote = line.startsWith('>');

    if (currentBlock === null) {
      currentBlock = {
        type: isQuote ? 'blockquote' : 'text',
        lines: [isQuote ? line.replace(/^>\s?/, '') : line]
      };
    } else if (currentBlock.type === 'blockquote' && isQuote) {
      currentBlock.lines.push(line.replace(/^>\s?/, ''));
    } else if (currentBlock.type === 'text' && !isQuote) {
      currentBlock.lines.push(line);
    } else {
      blocks.push(currentBlock);
      currentBlock = {
        type: isQuote ? 'blockquote' : 'text',
        lines: [isQuote ? line.replace(/^>\s?/, '') : line]
      };
    }
  }
  if (currentBlock !== null) {
    blocks.push(currentBlock);
  }

  // Process each block individually
  const processedBlocks = blocks.map(block => {
    const content = block.lines.join('\n');
    if (block.type === 'blockquote') {
      return `<blockquote>${processMarkdownContent(content)}</blockquote>`;
    } else {
      return processMarkdownContent(content);
    }
  });

  let result = processedBlocks.join('');

  // Auto-link all recognised LORE_DICTIONARY terms after all markdown is processed
  result = autoLinkTerminology(result);

  return result;
};







// High-performance parser that converts static HTML strings with embedded <LoreLink> or <a> tags into active React components



const InteractiveRulesContent = ({ contentHtml, handleClassClick, handleSubcategoryClick }) => {



  const parsedElements = useMemo(() => {



    if (!contentHtml) return null;







    try {



      const parser = new DOMParser();



      // Wrap contentHtml in a wrapper div to ensure it parses as a single DOM fragment



      const doc = parser.parseFromString(`<div>${contentHtml}</div>`, 'text/html');



      const rootDiv = doc.body.firstChild;







      const renderDomNode = (node, keyVal) => {



        if (node.nodeType === 3) { // Node.TEXT_NODE



          return node.nodeValue;



        }







        if (node.nodeType === 1) { // Node.ELEMENT_NODE



          const tagName = node.tagName.toLowerCase();







          // Check if it's our custom LoreLink tag



          if (tagName === 'lorelink') {



            const termId = node.getAttribute('termid');



            const children = Array.from(node.childNodes).map((child, index) =>



              renderDomNode(child, `lore-child-${index}`)



            );



            return (



              <LoreLink key={keyVal} termId={termId}>



                {children}



              </LoreLink>



            );



          }







          // Check if it's our custom internal rules-link



          if (tagName === 'a' && node.className.includes('rules-link')) {



            const cat = node.getAttribute('data-category');



            const sub = node.getAttribute('data-subcategory');



            const children = Array.from(node.childNodes).map((child, index) =>



              renderDomNode(child, `link-child-${index}`)



            );



            const anchor = node.getAttribute('data-anchor') || null;
            const href = node.getAttribute('href') || `/codex/${cat}/${sub}${anchor ? `#${anchor}` : ''}`;

            return (
              <a
                key={keyVal}
                href={href}
                className="rules-link clickable-link"
                style={{ cursor: 'pointer', color: '#d4af37', fontWeight: '600' }}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (sub === 'classes') {
                    const className = normalizeClassName(node.textContent);
                    if (className) {
                      handleClassClick(className);
                    } else {
                      handleSubcategoryClick(cat, sub, null, null, anchor);
                    }
                  } else {
                    handleSubcategoryClick(cat, sub, null, null, anchor);
                  }
                }}
              >
                {children}
              </a>
            );
          }







          // For standard HTML tags, map them to React elements



          const attribs = {};



          for (const attr of node.attributes) {



            let name = attr.name;



            if (name === 'class') name = 'className';



            // convert style string to react style object if present



            if (name === 'style') {



              const styleObj = {};



              attr.value.split(';').forEach(style => {



                const parts = style.split(':');



                if (parts.length >= 2) {



                  const k = parts[0].trim();



                  const v = parts.slice(1).join(':').trim();



                  const camelKey = k.replace(/-./g, x => x[1].toUpperCase());



                  styleObj[camelKey] = v;



                }



              });



              attribs.style = styleObj;



              continue;



            }



            attribs[name] = attr.value;



          }



          attribs.key = keyVal;







          const children = Array.from(node.childNodes).map((child, index) =>



            renderDomNode(child, `${tagName}-child-${index}`)



          );







          return React.createElement(tagName, attribs, ...children);



        }







        return null;



      };







      // Return the children of our root wrapper div



      return Array.from(rootDiv.childNodes).map((child, index) =>



        renderDomNode(child, `root-${index}`)



      );



    } catch (error) {



      console.error("DOMParser rendering error:", error);



      // Fallback in case of parse failures



      return <div dangerouslySetInnerHTML={{ __html: sanitizeHtml(contentHtml) }} />;



    }



  }, [contentHtml, handleClassClick, handleSubcategoryClick]);







  if (!contentHtml) return null;







  return <div className="rules-content-interactive">{parsedElements}</div>;



};







const getThemeColor = (theme) => {



  const colors = {



    mechanic: '#d4af37', combat: '#dc143c', narrative: '#8b4513',



    danger: '#c0392b', nature: '#228b22', arcane: '#9b59b6',



    undead: '#7d3c98', trade: '#c9a227', social: '#e67e22'



  };



  return colors[theme] || colors.narrative;



};







// Rotating Tips Component



const RotatingTips = React.memo(({ tips }) => {



  const [currentIndex, setCurrentIndex] = useState(0);



  const [isVisible, setIsVisible] = useState(true);







  useEffect(() => {



    if (!tips || tips.length === 0) return;







    const showDuration = 4000; // Show each tip for 4 seconds



    const fadeDuration = 500; // Fade transition takes 0.5 seconds







    const cycle = () => {



      // Fade out



      setIsVisible(false);



      



      setTimeout(() => {



        // Change tip



        setCurrentIndex((prev) => (prev + 1) % tips.length);



        // Fade in



        setIsVisible(true);



      }, fadeDuration);



    };







    const interval = setInterval(cycle, showDuration + fadeDuration);







    return () => clearInterval(interval);



  }, [tips]);







  if (!tips || tips.length === 0) return null;







  const currentTip = tips[currentIndex];







  return (



    <div className="rotating-tips-container">



      <div className={`rotating-tip ${isVisible ? 'visible' : 'hidden'}`}>



        <span className="rotating-tip-label">{currentTip.label}</span>



        <span className="rotating-tip-description">{currentTip.description}</span>



      </div>



      <div className="rotating-tips-indicator">



        {tips.map((_, idx) => (



          <span



            key={idx}



            className={`tip-dot ${idx === currentIndex ? 'active' : ''}`}



          />



        ))}



      </div>



    </div>



  );



});







const RULES_ILLUSTRATIONS = [
  { subcategory: 'game-overview', sectionTitle: 'Core Principles', src: 'watercolor_sigil.png', alt: 'Sigil of Mythrill', caption: 'Fig 1.1: The Sigil of Mythrill', position: '' },
  { subcategory: 'dice-system', sectionTitle: 'The Ladder of Trials', src: 'watercolor_d20.png', alt: 'The Die of Trials', caption: 'Fig 1.2: The Die of Trials', position: 'left' },
  { subcategory: 'character-statistics', sectionTitle: 'The Six Pillars of Mortality', src: 'watercolor_seal.png', alt: 'The Seal of Capability', caption: 'Fig 1.3: The Seal of Capability', position: 'left' },
  { subcategory: 'inventory-encumbrance', sectionTitle: 'The Spatial Grid', src: 'watercolor_boots.png', alt: "Traveler's Gear", caption: "Fig 1.4: The Spatial Explorer's Ledger", position: '' },
  { subcategory: 'durability-repair', sectionTitle: 'Mortal Wear', src: 'watercolor_shield.png', alt: 'Reinforced Aegis', caption: 'Fig 1.5: A Fraying Vanguard', position: 'left' },
  { subcategory: 'core-mechanic', sectionTitle: 'The Rhythm of Action', src: 'watercolor_anvil.png', alt: "Smith's Anvil", caption: 'Fig 1.6: The Reclamation of Iron', position: '' },
  { subcategory: 'combat-overview', sectionTitle: 'The Dance of Death', src: 'watercolor_swords.png', alt: 'Crossed Steel', caption: 'Fig 1.7: The Clash of Steel', position: 'left' },
  { subcategory: 'action-economy', sectionTitle: 'The Fluid Scale', src: 'watercolor_scroll.png', alt: 'Battle Manuscript', caption: 'Fig 1.8: The Covenant of Adventuring', position: '' },
  { subcategory: 'game-sessions', sectionTitle: 'The Ebb and Flow of Drama', src: 'watercolor_map.png', alt: 'Pacing Map', caption: 'Fig 1.9: The Celestial Pathfinder', position: 'left' },
  { subcategory: 'magic-overview', sectionTitle: 'The Tapestry of Flux', src: 'watercolor_crystal.png', alt: 'Resonating Crystal', caption: 'Fig 1.10: The Resonance of Creation', position: '' },
  { subcategory: 'spell-schools', sectionTitle: 'The Disciplines of Aether', src: 'watercolor_skull.png', alt: 'Occult Relic', caption: 'Fig 1.11: The Crucible of Mortality', position: 'left' },
  { subcategory: 'resting', sectionTitle: 'The Solace of Rest', src: 'watercolor_wax_seal.png', alt: 'Seal of Solace', caption: 'Fig 1.12: The Embers of Solace', position: '' },
  { subcategory: 'weapons', sectionTitle: 'The Instruments of War', src: 'watercolor_axe.png', alt: 'War Cleaver', caption: 'Fig 1.13: The Cleaver of Runes', position: 'left' },
  { subcategory: 'armor', sectionTitle: 'The Bulwark of Flesh', src: 'watercolor_breastplate.png', alt: 'Knight Plate', caption: 'Fig 1.14: The Aegis of Iron', position: '' },
  { subcategory: 'magical-items', sectionTitle: 'Rarity Tiers', src: 'watercolor_crystal.png', alt: 'Resonating Crystal Focus', caption: 'Fig 1.15: The Focus of Leylines', position: 'left' },
  { subcategory: 'talents', sectionTitle: 'Talent Trees', src: 'watercolor_sigil.png', alt: 'Mystical Glyph', caption: 'Fig 1.16: The Glyph of Ascendancy', position: '' },
  { subcategory: 'travel-basics', sectionTitle: 'The Open Road', src: 'backgrounds/Mythril.jpeg', alt: 'Explorer World Map', caption: "Fig 1.17: The Cartographer's Ledger", position: 'left' },
  { subcategory: 'social-basics', sectionTitle: 'Core Social Skills', src: 'watercolor_seal.png', alt: 'Noble Wax Seal', caption: "Fig 1.18: The Faction's Decree", position: '' },
  { subcategory: 'creation-overview', sectionTitle: 'Introduction', src: 'watercolor_sigil.png', alt: 'Mystical Sigil', caption: 'Fig 1.19: The Glyph of Identity', position: '' },
  { subcategory: 'races', sectionTitle: 'Race System Overview', src: 'watercolor_crown.png', alt: 'Ancestral Crown', caption: 'Fig 1.20: The Crown of Heritage', position: 'left' },
  { subcategory: 'magic-overview', sectionTitle: "The Silence's Shadow", src: 'watercolor_void.png', alt: 'Arcane Silence Swirl', caption: "Fig 1.21: The Corruption's Embrace", position: 'left' },
  { subcategory: 'welcome', sectionTitle: 'What Is Mythrill?', src: 'backgrounds/Mythril.jpeg', alt: 'Explorer World Map', caption: "Fig 1.22: The Cartographer's Ledger", position: 'left' },
  { subcategory: 'professions', sectionTitle: 'Blacksmithing', src: 'watercolor_anvil.png', alt: 'Repairing on Anvil', caption: 'Fig 1.23: The Reclamation of Iron', position: 'left' },
  { subcategory: 'professions', sectionTitle: 'Alchemy', src: 'watercolor_flask.png', alt: 'Alchemical Flask', caption: "Fig 1.24: The Alchemist's Crucible", position: '' },
  { subcategory: 'dice-rolling-basics', sectionTitle: 'How Rolls Work on the VTT', src: 'watercolor_d20.png', alt: 'Magical d20 Polyhedral Die', caption: 'Fig 1.25: The Die of Destiny', position: 'left' },
  { subcategory: 'your-first-character', sectionTitle: 'Opening the Character Creation Wizard', src: 'watercolor_quill.png', alt: 'Quill and Inkwell', caption: "Fig 1.26: The Scribe's Ascent", position: '' },
  { subcategory: 'token-movement', sectionTitle: 'Tactical Movement on the Grid', src: 'watercolor_boots.png', alt: 'Medieval Travel Boots', caption: 'Fig 1.27: The Stride of Battle', position: 'left' },
  { subcategory: 'interface-overview', sectionTitle: 'The Main Play Area', src: 'watercolor_quill.png', alt: 'Table Quill and Scroll', caption: 'Fig 1.28: The Hearth of the Table', position: '' },
  { subcategory: 'combat-conditions', sectionTitle: 'Condition System', src: 'watercolor_shackles.png', alt: 'Rusted Shackles', caption: 'Fig 1.29: The Bonds of Battle', position: 'left' },
  { subcategory: 'how-mythrill-plays', sectionTitle: 'The Core Idea', src: 'watercolor_scales.png', alt: 'The Scales of Destiny', caption: 'Fig 1.30: The Scales of Destiny', position: '' }
];

// Rules Section Item Component



const RulesSectionItem = React.memo(({ section, idx, theme, selectedSubcategory, isLast, handleClassClick, handleSubcategoryClick, onCopyRuleLink }) => {



  const contentHtml = useMemo(() => {



    if (!section.content) return null;



    let processed = processMarkdown(section.content);







    // Inject transparent hand-drawn watercolor illustrations inline
    let illustrationHtml = '';
    const publicUrl = process.env.PUBLIC_URL || '';

    const illustrationConfig = RULES_ILLUSTRATIONS.find(item =>
      item.subcategory === selectedSubcategory &&
      section.title &&
      section.title.startsWith(item.sectionTitle)
    );

    if (illustrationConfig) {
      illustrationHtml = `
        <div class="rules-inline-art-container ${illustrationConfig.position || ''}">
          <img 
            src="${publicUrl}/assets/images/${illustrationConfig.src}" 
            alt="${illustrationConfig.alt}" 
            class="rules-inline-art"
            loading="lazy"
            onerror="this.closest('.rules-inline-art-container').style.display='none'"
          />
          <span class="rules-inline-art-caption">${illustrationConfig.caption}</span>
        </div>
      `;
    }

    if (illustrationHtml) {



      processed = illustrationHtml + processed;



    }







    return processed;



  }, [section.content, section.title, selectedSubcategory]);







  if (section.type === 'rotating-tips') {



    return (



      <>



        <div className="rules-section">



          {section.title && <h4 className="rules-section-title">{section.title}</h4>}



          <RotatingTips tips={section.tips} />



        </div>



        {!isLast && (



          <div className="rules-divider">
            <img 
              src={`${publicUrl}/assets/images/watercolor_sword_divider.png`} 
              alt="Section Divider" 
              className="rules-divider-img" 
            />
          </div>



        )}



      </>



    );



  }







  if (!contentHtml) return null;







  const renderedElement = (
    <RulesSectionCard
      id={`section-${idx}`}
      anchorId={section.id || null}
      onCopyLink={onCopyRuleLink}
      data-section-index={idx}
      title={section.title}
      theme={theme}
      short={false}
    >
      <InteractiveRulesContent
        contentHtml={contentHtml}
        handleClassClick={handleClassClick}
        handleSubcategoryClick={handleSubcategoryClick}
      />
    </RulesSectionCard>
  );







  return (



    <div id={`section-${idx}`} className="rules-section-wrapper" style={{ scrollMarginTop: '16px' }}>



      {renderedElement}



      {!isLast && (



        <div className="rules-divider">
          <img 
            src={`${publicUrl}/assets/images/watercolor_sword_divider.png`} 
            alt="Section Divider" 
            className="rules-divider-img" 
          />
        </div>



      )}



    </div>



  );



});







// Rules Table Component



const RulesTable = React.memo(({ table, tableIdx, sectionTheme, selectedSubcategory, handleClassClick, currentPage, onPageChange }) => {



  // Check if this is the Skill-Based Abilities table



  const isSkillAbilitiesTable = table.title === 'Skill-Based Abilities' || 



                                (table.headers && table.headers.length > 0 && 



                                 table.headers[0] === 'Skill' && 



                                 table.headers.includes('Unlocks'));



  



  // Custom card layout for compact armor displays



  if (table.layout === 'armor-grid') {



    return (



      <div className="rules-table-container" key={table.title}>



        {table.title && <h5 className="rules-table-title">{table.title}</h5>}



        <div className="armor-grid">



          {table.rows.map((row, idx) => (



            <div className="armor-card" key={idx}>



              <h4>{row[0]}</h4>



              {row[1] && table.headers[1] && <p><strong>{table.headers[1]}:</strong> {row[1]}</p>}



              {row[2] && table.headers[2] && <p><strong>{table.headers[2]}:</strong> {row[2]}</p>}



              {row[3] && table.headers[3] && <p><strong>{table.headers[3]}:</strong> {row[3]}</p>}



            </div>



          ))}



        </div>



      </div>



    );



  }







  const rows = table?.rows || [];



  const clickableColumn = table.clickableColumn !== undefined ? table.clickableColumn : -1;



  



  // Pagination: Show rows per page (split between left and right)



  // Default rows per page across the full spread; tables can override via rowsPerPage



  const defaultRowsPerSide = 5;



  const requestedRowsPerPage = table.rowsPerPage || defaultRowsPerSide * 2;



  const rowsPerSide = Math.ceil(requestedRowsPerPage / 2);



  const rowsPerPage = rowsPerSide * 2; // normalize to even count for left/right split



  const totalPages = Math.max(Math.ceil(rows.length / rowsPerPage), 1);



  const maxPageIndex = Math.max(totalPages - 1, 0);



  const tablePage = Math.min(currentPage || 0, maxPageIndex);



  



  // Get rows for current page



  const startIdx = tablePage * rowsPerPage;



  const endIdx = startIdx + rowsPerPage;



  const pageRows = rows.slice(startIdx, endIdx);



  



  // Only split into two pages when the right side would be at least 75% full.



  // We force this to false to ensure a clean, high-readability single-page table layout



  const shouldSplit = false;







  const leftPageRows = pageRows;



  const rightPageRows = [];



  const hasRightPage = false;







  const renderTablePage = (rows, startRowIndex) => (



    <table className="rules-table">



      <thead>



        <tr>



          {table.headers.map((header, idx) => (



            <th key={idx}>{header}</th>



          ))}



        </tr>



      </thead>



      <tbody>



        {rows.map((row, rowIdx) => (



          <tr key={rowIdx + startRowIndex}>



            {row.map((cell, cellIdx) => {



              // Check if this is a clickable cell (for class names)



              const isClickable = cellIdx === clickableColumn && selectedSubcategory === 'classes';



              



              // Check if cell is a spell object



              const isSpellObject = cell && typeof cell === 'object' && cell.spellId;



              



              // Get class icon for class names



              const icon = !isSpellObject && CLASS_ICON_MAP[cell];



              



              return (



                <td



                  key={cellIdx}



                  className={isClickable ? 'clickable-cell' : ''}



                  onClick={isClickable ? () => handleClassClick(cell) : undefined}



                  style={isClickable ? { cursor: 'pointer', color: '#d4af37', fontWeight: '600' } : {}}



                >



                  {isSpellObject ? (



                    <>



                      {cell.prefix && <span style={{ marginRight: '4px', whiteSpace: 'nowrap' }}>{cell.prefix}</span>}



                      <SpellIconTooltip spellId={cell.spellId} />



                    </>



                  ) : (



                    <>



                      {isSkillAbilitiesTable && cellIdx === 0 && typeof cell === 'string' ? (



                        <>



                          <SkillAbilityIconTooltip skillName={cell} />



                          <span>{cell}</span>



                        </>



                      ) : (



                        <>



                          {icon && (



                            <FontAwesomeIcon icon={icon} className="class-cell-icon" aria-hidden="true" />



                          )}



                          {cell}



                        </>



                      )}



                    </>



                  )}



                </td>



              );



            })}



          </tr>



        ))}



      </tbody>



    </table>



  );







  const changeTablePage = (nextPage) => {



    const clamped = Math.min(Math.max(nextPage, 0), maxPageIndex);



    onPageChange(clamped);



  };







  const themeColor = getThemeColor(sectionTheme);



  // has-two-pages enables the book-spine ::before pseudo-element only when genuinely split



  const wrapperClass = `rules-table-wrapper ${!hasRightPage ? 'single-page' : 'has-two-pages'}`;







  return (



    <div className="rules-table-container rules-table-themed" key={table.title} style={{ '--table-theme-color': themeColor }}>



      {table.title && <h5 className="rules-table-title">{table.title}</h5>}



      {table.description && <p className="rules-table-description">{table.description}</p>}



      <div className={wrapperClass}>



        {/* Left Page */}



        <div className="rules-table-page-left">



          {renderTablePage(leftPageRows, startIdx)}



        </div>







        {/* Right Page */}



        {hasRightPage && (



          <div className="rules-table-page-right">



            {renderTablePage(rightPageRows, startIdx + rowsPerSide)}



          </div>



        )}



      </div>







      {/* Page Navigation */}



      {totalPages > 1 && (



        <div className="rules-table-pagination">



          <button



            className="rules-table-page-button"



            onClick={() => changeTablePage(tablePage - 1)}



            disabled={tablePage === 0}



            aria-label="Previous page"



          >



            <i className="fas fa-chevron-left"></i>



          </button>



          <span className="rules-table-page-indicator">



            Page {tablePage + 1} / {totalPages}



          </span>



          <button



            className="rules-table-page-button"



            onClick={() => changeTablePage(tablePage + 1)}



            disabled={tablePage >= totalPages - 1}



            aria-label="Next page"



          >



            <i className="fas fa-chevron-right"></i>



          </button>



        </div>



      )}



    </div>



  );



});







const GET_THEME_COLOR = (theme) => {



  const colors = {



    mechanic: '#8a1a10',



    combat: '#9c281a',



    narrative: '#6d4021',



    danger: '#a62424',



    nature: '#2a5c2d',



    arcane: '#5b2c80',



    undead: '#3d1c47',



    trade: '#997400',



    social: '#b25900'



  };



  return colors[theme] || '#6d4021';



};








const CODEX_CATEGORY_ALIASES = {
  travel: 'travel-exploration',
  exploration: 'travel-exploration',
  'travel-exploration': 'travel-exploration',
  lore: 'world-lore',
  'world-lore': 'world-lore',
  bestiary: 'world-lore',
  lexicon: 'world-lore',
  combat: 'combat-system',
  'combat-system': 'combat-system',
  magic: 'magic-system',
  'magic-system': 'magic-system',
  spells: 'magic-system',
  character: 'character-creation',
  'character-creation': 'character-creation',
  classes: 'character-creation',
  equipment: 'equipment-system',
  'equipment-system': 'equipment-system',
  items: 'equipment-system',
  core: 'core-rules',
  'core-rules': 'core-rules',
  rules: 'core-rules'
};

const RulesPage = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const params = useParams();

  const updateCodexUrl = useCallback((categoryId, subcategoryId, classDetail = null, anchor = null) => {
    const hashSuffix = anchor ? `#${encodeURIComponent(anchor)}` : '';
    const isCodexRoute = location.pathname.startsWith('/codex');
    const isRulesRoute = location.pathname.startsWith('/rules');
    if (isCodexRoute) {
      if (classDetail) {
        navigate(`/codex/classes/${encodeURIComponent(classDetail)}`, { replace: false });
      } else {
        navigate(`/codex/${categoryId}/${subcategoryId}${hashSuffix}`, { replace: false });
      }
    } else if (isRulesRoute) {
      if (classDetail) {
        navigate(`/rules/classes/${encodeURIComponent(classDetail)}`, { replace: false });
      } else {
        navigate(`/rules/${categoryId}/${subcategoryId}${hashSuffix}`, { replace: false });
      }
    } else {
      navigate(`/?section=rules&category=${categoryId}&sub=${subcategoryId}${classDetail ? `&class=${encodeURIComponent(classDetail)}` : ''}${hashSuffix}`, { replace: false });
    }
  }, [location.pathname, navigate]);

  const [selectedCategory, setSelectedCategory] = useState(() => {
    if (params?.category) {
      return CODEX_CATEGORY_ALIASES[params.category.toLowerCase()] || params.category;
    }
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      const cat = sp.get('category');
      if (cat) return CODEX_CATEGORY_ALIASES[cat.toLowerCase()] || cat;
    }
    return 'core-rules';
  });

  const [selectedSubcategory, setSelectedSubcategory] = useState(() => {
    if (params?.subcategory) return params.subcategory;
    if (params?.category?.toLowerCase() === 'bestiary') return 'bestiary';
    if (params?.category?.toLowerCase() === 'lexicon') return 'lexicon';
    if (params?.category?.toLowerCase() === 'classes') return 'classes';
    if (params?.category && (CODEX_CATEGORY_ALIASES[params.category.toLowerCase()] || params.category) === 'travel-exploration') return 'wilderness-survival';
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      return sp.get('sub') || 'game-overview';
    }
    return 'game-overview';
  });

  const [selectedClassDetail, setSelectedClassDetail] = useState(() => {
    if (params?.classId) return params.classId;
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      return sp.get('class') || null;
    }
    return null;
  });

  // Sync state when location.search or route params change (e.g. browser Back / Forward buttons)
  useEffect(() => {
    const sp = new URLSearchParams(location.search);
    const cat = params?.category || sp.get('category');
    const sub = params?.subcategory || sp.get('sub');
    const cls = params?.classId || sp.get('class');

    if (cat) {
      const resolvedCat = CODEX_CATEGORY_ALIASES[cat.toLowerCase()] || cat;
      setSelectedCategory(resolvedCat);
      if (!sub) {
        if (cat.toLowerCase() === 'bestiary') setSelectedSubcategory('bestiary');
        else if (cat.toLowerCase() === 'lexicon') setSelectedSubcategory('lexicon');
        else if (cat.toLowerCase() === 'classes') setSelectedSubcategory('classes');
        else if (resolvedCat === 'travel-exploration') setSelectedSubcategory('wilderness-survival');
      }
    }
    if (sub) {
      setSelectedSubcategory(sub);
    }
    if (cls !== undefined) {
      setSelectedClassDetail(cls || null);
    }
  }, [location.search, params?.category, params?.subcategory, params?.classId]);



  const [activeTab, setActiveTab] = useState(null);



  const [popoutCategory, setPopoutCategory] = useState(null);



  const [popoutPosition, setPopoutPosition] = useState({ top: 0, left: 0 });



  const [tablePages, setTablePages] = useState({});



  const [loadedClassData, setLoadedClassData] = useState(null);



  const [isLoadingClassData, setIsLoadingClassData] = useState(false);



  const buttonRefs = useRef({});

  // Last visited topic per tome (Laws vs Lore) for the switcher
  const lastTomeTopicRef = useRef({
    laws: { categoryId: 'core-rules', subcategoryId: 'game-overview' },
    lore: { categoryId: 'world-lore', subcategoryId: 'introduction' }
  });



  const [activeSectionTab, setActiveSectionTab] = useState(0);


  const [showSearch, setShowSearch] = useState(false);
  const { data: rulesCategories, isLoading: rulesLoading } = useGameData('rules');
  const { data: loreData } = useGameData('lore');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFilter, setSearchFilter] = useState('all');
  const [searchResults, setSearchResults] = useState([]);
  const [selectedResultIndex, setSelectedResultIndex] = useState(0);
  const [showRulesBrowse, setShowRulesBrowse] = useState(false);
  const [browseCategory, setBrowseCategory] = useState(null);
  const searchInputRef = useRef(null);
  const searchModalRef = useRef(null);

  // Search functionality
  const openSearch = useCallback((initialQuery = '') => {
    setShowSearch(true);
    setSearchQuery(initialQuery);
    setSelectedResultIndex(0);
    if (initialQuery.trim().length >= 2) {
      setSearchResults(searchRulesIndex(initialQuery, searchFilter));
    } else {
      setSearchResults([]);
    }
    requestAnimationFrame(() => {
      searchInputRef.current?.focus();
      if (initialQuery) {
        searchInputRef.current?.select();
      }
    });
  }, [searchFilter]);

  const closeSearch = useCallback(() => {
    setShowSearch(false);
    setSearchQuery('');
    setSearchResults([]);
    setSelectedResultIndex(0);
  }, []);

  const handleSearchChange = useCallback((e) => {
    const val = e.target.value;
    setSearchQuery(val);
    setSelectedResultIndex(0);
    if (val.trim().length >= 2) {
      setSearchResults(searchRulesIndex(val, searchFilter));
    } else {
      setSearchResults([]);
    }
  }, [searchFilter]);

  const handleFilterChange = useCallback((filter) => {
    setSearchFilter(filter);
    setSelectedResultIndex(0);
    if (searchQuery.trim().length >= 2) {
      setSearchResults(searchRulesIndex(searchQuery, filter));
    }
  }, [searchQuery]);

  const handleSearchResultClick = useCallback((result) => {
    if (!result) return;
    closeSearch();

    let targetSubcategory = result.subcategoryId;
    if (result.categoryId === 'world-lore' && result.subcategoryId === 'regions') {
      targetSubcategory = 'regional-overview';
    }

    lastTomeTopicRef.current[result.categoryId === 'world-lore' ? 'lore' : 'laws'] = {
      categoryId: result.categoryId,
      subcategoryId: targetSubcategory
    };

    setSelectedCategory(result.categoryId);
    setSelectedSubcategory(targetSubcategory);
    setSelectedClassDetail(result.classId || null);
    setActiveTab(result.tabId || null);
    setActiveSectionTab(result.sectionIndex !== null && result.sectionIndex >= 0 ? result.sectionIndex : 0);

    updateCodexUrl(result.categoryId, targetSubcategory, result.classId || null, result.sectionId || null);

    // Smooth scroll and pulse highlight the target
    requestAnimationFrame(() => {
      setTimeout(() => {
        let targetEl = null;

        if (result.sectionIndex !== null && result.sectionIndex >= 0) {
          targetEl = document.getElementById(`section-${result.sectionIndex}`) ||
                     document.querySelector(`[data-section-index="${result.sectionIndex}"]`);
        }

        if (!targetEl && result.displayTitle) {
          const titleEls = Array.from(document.querySelectorAll('.rules-section-card-title, .rules-section-title, h2, h3, h4, .lexicon-term-title, .bestiary-card-name'));
          const cleanTitle = result.displayTitle.toLowerCase().trim();
          targetEl = titleEls.find(el => el.textContent.toLowerCase().includes(cleanTitle))?.closest('.rules-section-card, .rules-section, .lexicon-card, .bestiary-card, .rules-summary-box, article');
        }

        if (!targetEl && result.termId) {
          targetEl = document.getElementById(`term-${result.termId}`) || document.querySelector(`[data-term-id="${result.termId}"]`);
        }

        if (targetEl) {
          targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
          targetEl.classList.remove('rules-search-target-highlight');
          void targetEl.offsetWidth; // trigger reflow
          targetEl.classList.add('rules-search-target-highlight');
          setTimeout(() => {
            if (targetEl) targetEl.classList.remove('rules-search-target-highlight');
          }, 3000);
        } else {
          const mainEl = document.querySelector('.rules-main') || document.querySelector('.rules-content-area');
          if (mainEl) mainEl.scrollTop = 0;
        }
      }, 240);
    });
  }, [closeSearch, navigate]);

  const handleSearchKeyDown = useCallback((e) => {
    if (e.key === 'Escape') {
      closeSearch();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedResultIndex(prev => Math.min(prev + 1, Math.max(0, searchResults.length - 1)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedResultIndex(prev => Math.max(prev - 1, 0));
    } else if (e.key === 'Enter' && searchResults.length > 0) {
      e.preventDefault();
      const target = searchResults[selectedResultIndex] || searchResults[0];
      handleSearchResultClick(target);
    }
  }, [searchResults, selectedResultIndex, closeSearch, handleSearchResultClick]);

  // Global shortcut Ctrl+K and / to open search
  useEffect(() => {
    const handleGlobalKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        openSearch();
      } else if (e.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) {
        e.preventDefault();
        openSearch();
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [openSearch]);

  // Close search modal on outside click or Escape
  useEffect(() => {
    if (!showSearch) return;

    const handleKey = (e) => {
      if (e.key === 'Escape') closeSearch();
    };

    const handleClickOutside = (e) => {
      if (searchModalRef.current && !searchModalRef.current.contains(e.target)) {
        closeSearch();
      }
    };

    document.addEventListener('keydown', handleKey);
    document.addEventListener('mousedown', handleClickOutside);

    return () => {
      document.removeEventListener('keydown', handleKey);
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [showSearch, closeSearch]);







  // Lazy load class data when a class is selected



  useEffect(() => {



    if (!selectedClassDetail) {



      setLoadedClassData(null);



      return;



    }







    // Check cache first



    if (classDataCache.has(selectedClassDetail)) {



      setLoadedClassData(classDataCache.get(selectedClassDetail));



      return;



    }







    // Load class data



    const loader = CLASS_DATA_LOADERS[selectedClassDetail];



    if (!loader) {



      setLoadedClassData(null);



      return;



    }







    setIsLoadingClassData(true);



    loader()



      .then(data => {



        const enriched = data ? withClassHeritageMetadata(data.variantName || data.name || selectedClassDetail, data) : null;
        classDataCache.set(selectedClassDetail, enriched);



        setLoadedClassData(enriched);



      })



      .catch(error => {



        console.error(`Failed to load class data for ${selectedClassDetail}:`, error);



        setLoadedClassData(null);



      })



      .finally(() => {



        setIsLoadingClassData(false);



      });



  }, [selectedClassDetail]);







  // Handle subcategory selection



  // Sync stable rule anchor (#rule-id) in URL hash to active section/tab and scroll into view
  useEffect(() => {
    if (!location.hash || !rulesCategories || rulesCategories.length === 0) return;
    const anchor = decodeURIComponent(location.hash.replace(/^#/, '')).trim();
    if (!anchor) return;

    const cat = rulesCategories.find(c => c.id === selectedCategory);
    const sub = cat?.subcategories?.find(s => s.id === selectedSubcategory);
    if (!sub?.content) return;

    const validSections = (sub.content.sections || []).filter(s => s && s.type !== 'rotating-tips' && (s.content || s.title));
    const secIdx = validSections.findIndex(s => s.id === anchor);
    if (secIdx >= 0) {
      setActiveSectionTab(secIdx);
    } else if (sub.content.tabs) {
      const directTab = sub.content.tabs.find(t => t.id === anchor);
      if (directTab) {
        setActiveTab(directTab.id);
        setActiveSectionTab(0);
      } else {
        for (const t of sub.content.tabs) {
          const tSecs = (t.sections || []).filter(s => s && s.type !== 'rotating-tips' && (s.content || s.title));
          const tIdx = tSecs.findIndex(s => s.id === anchor);
          if (tIdx >= 0) {
            setActiveTab(t.id);
            setActiveSectionTab(tIdx);
            break;
          }
        }
      }
    }

    requestAnimationFrame(() => {
      setTimeout(() => {
        const el = document.getElementById(anchor) || document.querySelector(`[data-rule-id="${anchor}"]`);
        if (el) {
          el.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
          el.classList.remove('rules-search-target-highlight');
          void el.offsetWidth;
          el.classList.add('rules-search-target-highlight');
          setTimeout(() => el.classList.remove('rules-search-target-highlight'), 2400);
        }
      }, 160);
    });
  }, [location.hash, selectedCategory, selectedSubcategory, rulesCategories]);

  const handleCopyRuleLink = useCallback((anchorId) => {
    if (!anchorId) return;
    updateCodexUrl(selectedCategory, selectedSubcategory, null, anchorId);
    if (typeof window !== 'undefined' && navigator?.clipboard?.writeText) {
      const origin = window.location.origin;
      const basePath = location.pathname.startsWith('/rules')
        ? `/rules/${selectedCategory}/${selectedSubcategory}`
        : `/codex/${selectedCategory}/${selectedSubcategory}`;
      navigator.clipboard.writeText(`${origin}${basePath}#${encodeURIComponent(anchorId)}`).catch(() => {});
    }
  }, [selectedCategory, selectedSubcategory, location.pathname, updateCodexUrl]);

  const handleSubcategoryClick = (categoryId, subcategoryId, sectionIndex = null, tabId = null, anchor = null) => {
    // Map legacy or shorthand subcategory IDs to correct ones
    let targetSubcategory = subcategoryId;
    if (categoryId === 'world-lore' && subcategoryId === 'regions') {
      targetSubcategory = 'regional-overview';
    }

    // Remember the last topic per tome so the Laws/Lore switcher can return to it
    lastTomeTopicRef.current[categoryId === 'world-lore' ? 'lore' : 'laws'] = {
      categoryId,
      subcategoryId: targetSubcategory
    };

    setSelectedCategory(categoryId);
    setSelectedSubcategory(targetSubcategory);
    setSelectedClassDetail(null);
    setActiveTab(tabId);
    setActiveSectionTab(sectionIndex !== null && sectionIndex >= 0 ? sectionIndex : 0);
    setShowSearch(false);

    // Push URL search query so browser Back and Forward buttons navigate between topics
    updateCodexUrl(categoryId, targetSubcategory, null, anchor);







    // Scroll to section if specified, otherwise scroll content to top



    if (sectionIndex !== null && sectionIndex >= 0) {



      requestAnimationFrame(() => {



        setTimeout(() => {



          const contentArea = document.querySelector('.rules-content-area');



          const sectionEl = document.getElementById(`section-${sectionIndex}`);



          if (contentArea && sectionEl) {



            const top = sectionEl.offsetTop - 24;



            contentArea.scrollTo({ top, behavior: 'smooth' });



          }



        }, 180);



      });



    } else {



      const mainEl = document.querySelector('.rules-main');



      if (mainEl) mainEl.scrollTop = 0;



    }



  };







  // Handle breadcrumb navigation



  // Which tome the current topic belongs to — Lore is the world-lore category, everything else is Laws.
  const activeTome = selectedCategory === 'world-lore' ? 'lore' : 'laws';

  const handleTomeChange = (tome) => {
    if (tome === activeTome) return;
    const target = lastTomeTopicRef.current[tome] || lastTomeTopicRef.current.laws;
    handleSubcategoryClick(target.categoryId, target.subcategoryId);
  };

  const handleBreadcrumbClick = (breadcrumbType) => {



    if (breadcrumbType === 'rules') {



      // Navigate to the active tome's overview



      if (activeTome === 'lore') {

        handleSubcategoryClick('world-lore', 'introduction');

      } else {

        handleSubcategoryClick('core-rules', 'game-overview');

      }



    } else if (breadcrumbType === 'character-creation') {



      // Navigate to character creation overview



      handleSubcategoryClick('character-creation', 'creation-overview');



    }



  };







  // Handle class detail selection
  const handleClassClick = (className) => {
    setSelectedCategory('character-creation');
    setSelectedSubcategory('classes');
    setSelectedClassDetail(className);

    // Push class detail to browser history so Back button goes back to classes list
    updateCodexUrl('character-creation', 'classes', className);
  };

  // Handle back to classes list
  const handleBackToClasses = () => {
    setSelectedClassDetail(null);
    updateCodexUrl('character-creation', 'classes');
  };

  // Handle internal rules link clicks for interactive navigation



  const handleContentClick = useCallback((e) => {



    const link = e.target.closest('.rules-link');



    if (link) {



      e.preventDefault();



      const category = link.getAttribute('data-category');
      const subcategory = link.getAttribute('data-subcategory');
      const anchor = link.getAttribute('data-anchor') || null;



      if (subcategory === 'classes') {



        const className = normalizeClassName(link.textContent);



        if (className) {



          handleClassClick(className);



          const mainEl = document.querySelector('.rules-main');



          if (mainEl) {



            mainEl.scrollTop = 0;



          }



          return;



        }



      }



      if (category && subcategory) {
        handleSubcategoryClick(category, subcategory, null, null, anchor);



        const mainEl = document.querySelector('.rules-main');



        if (mainEl) {



          mainEl.scrollTop = 0;



        }



      }



    }



  }, []);







  // Get current content



  const currentContent = useMemo(() => {

    return getRuleContent(selectedCategory, selectedSubcategory);

  }, [selectedCategory, selectedSubcategory, rulesCategories]);



  // Get breadcrumbs

  const breadcrumbs = useMemo(() => {

    const category = (rulesCategories || []).find(c => c.id === selectedCategory);

    const subcategory = category?.subcategories.find(s => s.id === selectedSubcategory);

    return {

      category: category?.name || '',

      subcategory: subcategory?.name || ''

    };

  }, [selectedCategory, selectedSubcategory, rulesCategories]);



  // Categories for the active tome. The Lore tome renders its topics directly in
  // the rail (see loreCategory), so only the Laws categories are mapped as popout groups.
  const filteredCategories = useMemo(() => {

    const all = rulesCategories || [];

    if (activeTome === 'lore') return [];

    return all.filter(c => c.id !== 'world-lore');

  }, [rulesCategories, activeTome]);

  const loreCategory = useMemo(
    () => (rulesCategories || []).find(c => c.id === 'world-lore') || null,
    [rulesCategories]
  );

  // Browse sheet keeps a single World Lore entry per tome.
  const browseCategories = useMemo(
    () => (activeTome === 'lore' ? (loreCategory ? [loreCategory] : []) : filteredCategories),
    [activeTome, loreCategory, filteredCategories]
  );

  // Lore that lives outside this compendium: account codex, campaigns, journal and books.
  const loreArchives = useMemo(() => ([
    { id: 'world-codex', label: 'World Codex', icon: 'fas fa-atlas', tab: 'maps' },
    { id: 'campaign-chronicles', label: 'Campaign Chronicles', icon: 'fas fa-scroll', tab: 'campaigns' },
    { id: 'journal', label: 'Journal', icon: 'fas fa-feather-alt', tab: 'journal' },
    { id: 'books', label: 'Books', icon: 'fas fa-book-bookmark', tab: 'books' }
  ]), []);

  const { isAuthenticated } = useAuthStore();
  const canOpenAccountLore = isAuthenticated;







  // Reset table pagination when the viewed content changes



  useEffect(() => {



    setTablePages({});



  }, [currentContent]);







  // Render a table



  const renderTable = (table, tableIdx, sectionTheme = 'narrative') => {



    const tableKey = table.id || table.title || `table-${tableIdx}`;



    const currentPage = tablePages[tableKey] || 0;



    



    return (



      <RulesTable



        key={tableKey}



        table={table}



        tableIdx={tableIdx}



        sectionTheme={sectionTheme}



        selectedSubcategory={selectedSubcategory}



        handleClassClick={handleClassClick}



        currentPage={currentPage}



        onPageChange={(nextPage) => {



          setTablePages(prev => ({



            ...prev,



            [tableKey]: nextPage



          }));



        }}



      />



    );



  };







  // Render content sections



  const renderSections = (sections, sectionTheme) => {



    if (!sections) return null;



    const theme = sectionTheme || 'narrative';







    const currentSubcategory = (rulesCategories || [])



      .find(cat => cat.id === selectedCategory)



      ?.subcategories?.find(sub => sub.id === selectedSubcategory);







    // Filter out sections that are just rotating tips or have no content



    const validSections = sections.filter(s => s.type !== 'rotating-tips' && (s.content || s.title));



    const tipsSections = sections.filter(s => s.type === 'rotating-tips');







    // Render active tabbed section



    let renderedSections = null;



    if (validSections.length <= 1 || currentSubcategory?.disableSectionTabs) {



      renderedSections = validSections.map((section, idx) => (



        <RulesSectionItem



          key={idx}



          section={section}



          idx={idx}



          theme={theme}



          selectedSubcategory={selectedSubcategory}



          isLast={idx === validSections.length - 1}



          handleClassClick={handleClassClick}
          handleSubcategoryClick={handleSubcategoryClick}
          onCopyRuleLink={handleCopyRuleLink}
        />



      ));



    } else {



      const activeIdx = activeSectionTab < validSections.length ? activeSectionTab : 0;



      const activeSection = validSections[activeIdx];



      renderedSections = (



        <div className="page-fade-in" key={activeIdx}>



          <RulesSectionItem



            section={activeSection}



            idx={activeIdx}



            theme={theme}



            selectedSubcategory={selectedSubcategory}



            isLast={true}



            handleClassClick={handleClassClick}
            handleSubcategoryClick={handleSubcategoryClick}
            onCopyRuleLink={handleCopyRuleLink}
          />



        </div>



      );



    }







    // Render rotating tips at the bottom if present



    return (



      <>



        {renderedSections}



        {tipsSections.map((section, idx) => (



          <RulesSectionItem



            key={`tip-${idx}`}



            section={section}



            idx={idx}



            theme={theme}



            selectedSubcategory={selectedSubcategory}



            isLast={idx === tipsSections.length - 1}



            handleClassClick={handleClassClick}
            handleSubcategoryClick={handleSubcategoryClick}
            onCopyRuleLink={handleCopyRuleLink}
          />



        ))}



      </>



    );



  };







  // Render tabbed content



  const renderTabbedContent = (tabs, sectionTheme) => {



    const currentTab = activeTab || tabs[0].id;



    const currentTabData = tabs.find(t => t.id === currentTab);







    return (



      <div className="rules-tabs-container">



        <div className="rules-tabs">



          {tabs.map(tab => (



            <button



              key={tab.id}



              className={`rules-tab ${currentTab === tab.id ? 'active' : ''}`}



              onClick={() => setActiveTab(tab.id)}



            >



              {tab.name}



            </button>



          ))}



        </div>



        <div className="rules-tab-content">



          {currentTabData?.description && (



            <div className="rules-tab-description" dangerouslySetInnerHTML={{ __html: sanitizeHtml(processMarkdown(currentTabData.description)) }} />



          )}



          {currentTabData?.sections && renderSections(currentTabData.sections, sectionTheme)}



          {currentTabData?.tables && currentTabData.tables.map((t, i) => renderTable(t, i, sectionTheme))}



        </div>



      </div>



    );



  };







  // Render main content



  const renderContent = () => {



    if (!currentContent) {



      return (



        <div className="rules-no-content">



          <i className="fas fa-book-open"></i>



          <p>Select a topic from the sidebar to view rules</p>



        </div>



      );



    }







    // Check if this subcategory should use a custom component



    const currentCategory = (rulesCategories || [])



      .find(cat => cat.id === selectedCategory);



    const currentSubcategory = currentCategory



      ?.subcategories?.find(sub => sub.id === selectedSubcategory);







    // If viewing a class detail page



    if (selectedClassDetail && selectedSubcategory === 'classes') {



      return (



        <div className="rules-content-area class-detail-view">
          {isLoadingClassData ? (



            <div className="rules-loading">



              <i className="fas fa-spinner fa-spin"></i>



              <p>Loading tradition data...</p>



            </div>



          ) : loadedClassData ? (

            <Suspense fallback={
              <div className="rules-loading">
                <i className="fas fa-spinner fa-spin"></i>
                <p>Loading tradition data...</p>
              </div>
            }>
              <ClassDetailDisplay 
                classData={loadedClassData} 
                onBack={handleBackToClasses} 
                onSelectClass={handleClassClick}
              />
            </Suspense>

          ) : (



            <div className="rules-no-content">



              <i className="fas fa-exclamation-triangle"></i>



              <p>Tradition data for {selectedClassDetail} is not yet available.</p>



              <p>This tradition will be added in a future update.</p>



            </div>



          )}



        </div>



      );



    }







    // Determine if using custom component



    const isUsingCustomComponent = currentSubcategory?.useCustomComponent;



    const sectionTheme = currentSubcategory?.theme || 'narrative';







    return (



      <div className={`rules-content-area ${isUsingCustomComponent ? 'custom-component-view' : ''}`}>
        <RulesHeroBanner



          title={currentContent.title}



          subtitle={currentContent.description}



          badge={breadcrumbs.category?.toUpperCase()}



          badgeIcon={currentSubcategory?.icon || currentCategory?.icon || 'fas fa-book-open'}



          theme={sectionTheme}



          quickTiles={currentSubcategory?.quickFacts}



        />







        {/* Antique Scribe's Index Tabs Bar */}



        {!isUsingCustomComponent && !currentSubcategory?.disableSectionTabs && currentContent.sections && currentContent.sections.length > 1 && (() => {



          const validSections = currentContent.sections.filter(s => s.title && s.type !== 'rotating-tips' && (s.content || s.title));



          if (validSections.length <= 1) return null;



          return (



            <div className="rpg-tabs-bar">



              {validSections.map((section, idx) => {



                const displayTitle = section.title.split(':')[0].split('(')[0].replace(/this rulebook/i, '').trim();



                return (



                  <React.Fragment key={idx}>



                    {idx > 0 && <span className="rpg-tab-divider">✦</span>}



                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeSectionTab === idx}
                      className={`rpg-custom-tab ${activeSectionTab === idx ? 'active' : ''}`}
                      onClick={() => {
                        setActiveSectionTab(idx);
                        if (section.id) {
                          updateCodexUrl(selectedCategory, selectedSubcategory, null, section.id);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'Home' || e.key === 'End') {
                          e.preventDefault();
                          const nextIdx = e.key === 'ArrowRight'
                            ? (idx + 1) % validSections.length
                            : e.key === 'ArrowLeft'
                              ? (idx - 1 + validSections.length) % validSections.length
                              : e.key === 'Home' ? 0 : validSections.length - 1;
                          setActiveSectionTab(nextIdx);
                          const nextSec = validSections[nextIdx];
                          if (nextSec?.id) {
                            updateCodexUrl(selectedCategory, selectedSubcategory, null, nextSec.id);
                          }
                          const tabs = e.currentTarget.parentElement?.querySelectorAll('button.rpg-custom-tab');
                          tabs?.[nextIdx]?.focus();
                        }
                      }}
                      title={section.title}
                    >
                      <span className="rpg-tab-label">{displayTitle}</span>
                    </button>



                  </React.Fragment>



                );



              })}



            </div>



          );



        })()}











        {/* Quick reference tiles */}



        {!isUsingCustomComponent && currentSubcategory?.quickFacts && (



          <RulesQuickTiles tiles={currentSubcategory.quickFacts} />



        )}







        {/* Summary box */}



        {!isUsingCustomComponent && currentSubcategory?.summary && (



          <RulesSummaryBox items={currentSubcategory.summary} />



        )}







        {!isUsingCustomComponent && currentContent.sections && renderSections(currentContent.sections, sectionTheme)}







        {/* Custom component: Classes grid replaces the old table */}



        {currentSubcategory?.useCustomComponent && selectedSubcategory === 'classes' && !selectedClassDetail && (
          <Suspense fallback={
            <div className="rules-loading">
              <i className="fas fa-spinner fa-spin"></i>
              <p>Loading classes...</p>
            </div>
          }>
            <ClassesDisplay onSelectClass={handleClassClick} />
          </Suspense>
        )}



        {currentSubcategory?.useCustomComponent && selectedSubcategory === 'races' && (



          <Suspense fallback={



            <div className="rules-loading">



              <i className="fas fa-spinner fa-spin"></i>



              <p>Loading race selector...</p>



            </div>



          }>



            <RaceSelector />



          </Suspense>



        )}



        {currentSubcategory?.useCustomComponent && selectedSubcategory === 'character-backgrounds' && (



          <BackgroundsDisplay />



        )}



        {currentSubcategory?.useCustomComponent && selectedSubcategory === 'skills' && (



          <SkillsDisplay variant="advanced" />



        )}



        {currentSubcategory?.useCustomComponent && selectedSubcategory === 'weapons' && (



          <WeaponsRulesDisplay />



        )}



        {currentSubcategory?.useCustomComponent && selectedSubcategory === 'languages' && (



          <LanguagesDisplay />



        )}



        {currentSubcategory?.useCustomComponent && selectedSubcategory === 'advanced-travel' && (



          <AdvancedTravelDisplay />



        )}



        {currentSubcategory?.useCustomComponent && selectedSubcategory === 'timeline' && (



          <Suspense fallback={



            <div className="rules-loading">



              <i className="fas fa-spinner fa-spin"></i>



              <p>Loading timeline...</p>



            </div>



          }>



            <TimelineDisplay />



          </Suspense>



        )}



        {currentSubcategory?.useCustomComponent && selectedSubcategory === 'bestiary' && (



          <Suspense fallback={



            <div className="rules-loading">



              <i className="fas fa-spinner fa-spin"></i>



              <p>Loading bestiary...</p>



            </div>



          }>



            <BestiaryDisplay />



          </Suspense>



        )}



        {currentSubcategory?.useCustomComponent && selectedSubcategory === 'lexicon' && (



          <Suspense fallback={



            <div className="rules-loading">



              <i className="fas fa-spinner fa-spin"></i>



              <p>Loading lexicon...</p>



            </div>



          }>



            <LexiconDisplay />



          </Suspense>



        )}



        {currentSubcategory?.useCustomComponent && selectedSubcategory === 'dramatis-personae' && (



          <Suspense fallback={



            <div className="rules-loading">



              <i className="fas fa-spinner fa-spin"></i>



              <p>Loading notable figures...</p>



            </div>



          }>



            <DramatisPersonaeDisplay />



          </Suspense>



        )}



        {currentSubcategory?.useCustomComponent && selectedSubcategory === 'class-origins' && (



          <Suspense fallback={



            <div className="rules-loading">



              <i className="fas fa-spinner fa-spin"></i>



              <p>Loading class origins...</p>



            </div>



          }>



            <ClassOriginsDisplay />



          </Suspense>



        )}











        {/* Render tables */}



        {!isUsingCustomComponent && currentContent.tables && currentContent.tables.map((table, idx) => renderTable(table, idx, sectionTheme))}







        {/* Render tabs if present (only if not using custom component) */}



        {!currentSubcategory?.useCustomComponent && currentContent.tabs && renderTabbedContent(currentContent.tabs, sectionTheme)}

        {/* Archival colophon folio marker at natural end of text */}
        <div className="rules-folio-footer">
          <span className="rules-folio-footer-text">✦ Mythrill VTT Codex • Folio LXXVI ✦</span>
        </div>



      </div>



    );



  };







  // Close popout when clicking outside and recalculate position on scroll/resize



  useEffect(() => {



    if (!popoutCategory) return;







    const handleClickOutside = (event) => {



      // Don't close if clicking on the button that opened it or the popout itself



      if (event.target.closest('.rules-nav-popout') || event.target.closest('.rules-nav-category-btn')) {



        return;



      }



      setPopoutCategory(null);



    };







    let rafId = 0;

    const updatePopoutPosition = () => {



      // Recalculate position on resize to keep popout visible



      const categoryId = popoutCategory;



      const button = buttonRefs.current[categoryId];



      if (button) {



        const rect = button.getBoundingClientRect();



        const category = filteredCategories.find(c => c.id === categoryId);



        const subCount = category ? category.subcategories.length : 8;



        const popoutWidth = 300;



        const popoutHeight = Math.min(window.innerHeight - 120, 60 + subCount * 44);



        const gap = 12;



        const padding = 10;



        const headerHeight = 70; // Height of the header







        let left = rect.right + gap;



        let top = rect.top + rect.height / 2;







        if (left + popoutWidth > window.innerWidth - padding) {



          left = rect.left - popoutWidth - gap;



        }



        if (left < padding) {



          left = padding;



        }



        if (left + popoutWidth > window.innerWidth - padding) {



          left = window.innerWidth - popoutWidth - padding;



        }







        const halfHeight = popoutHeight / 2;



        // Ensure popout doesn't go under the header



        if (top - halfHeight < headerHeight + padding) {



          top = halfHeight + headerHeight + padding;



        } else if (top + halfHeight > window.innerHeight - padding) {



          top = window.innerHeight - halfHeight - padding;



        }







        setPopoutPosition(prev => (
          Math.abs(prev.top - top) < 1 && Math.abs(prev.left - left) < 1
            ? prev
            : { top, left }
        ));



      }



    };







    // The popout re-anchors on scroll/resize; batch those into a single
    // animation frame so raw scroll events do not re-render the codex.
    const handleResize = () => {
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        updatePopoutPosition();
      });
    };

    // Delay to avoid immediate closure when opening



    const timeoutId = setTimeout(() => {



      document.addEventListener('mousedown', handleClickOutside);



      document.addEventListener('touchstart', handleClickOutside);



      window.addEventListener('resize', handleResize);



      window.addEventListener('scroll', handleResize, { capture: true, passive: true });



    }, 10);







    return () => {



      clearTimeout(timeoutId);
      cancelAnimationFrame(rafId);



      document.removeEventListener('mousedown', handleClickOutside);



      document.removeEventListener('touchstart', handleClickOutside);



      window.removeEventListener('resize', handleResize);



      window.removeEventListener('scroll', handleResize, true);



    };



  }, [popoutCategory]);











  const renderTomeSwitcher = (variant) => (
    <div
      className={`rules-tome-switcher ${variant === 'mobile' ? 'rules-tome-switcher-mobile' : 'rules-tome-switcher-desktop'}`}
      role="group"
      aria-label="Laws and Lore"
    >
      <button
        type="button"
        aria-pressed={activeTome === 'laws'}
        className={`rules-tome-tab ${activeTome === 'laws' ? 'active' : ''}`}
        onClick={() => handleTomeChange('laws')}
        title="Laws — rules, systems, and character creation"
      >
        <i className="fas fa-scale-balanced"></i>
        <span className="rules-tome-label">Laws</span>
      </button>
      <span className="rules-tome-spine" aria-hidden="true">
        <i className="fas fa-book-open"></i>
      </span>
      <button
        type="button"
        aria-pressed={activeTome === 'lore'}
        className={`rules-tome-tab ${activeTome === 'lore' ? 'active' : ''}`}
        onClick={() => handleTomeChange('lore')}
        title="Lore — world, history, peoples, and bestiary"
      >
        <i className="fas fa-scroll"></i>
        <span className="rules-tome-label">Lore</span>
      </button>
    </div>
  );

  return (



    <div className="rules-page">



      {/* Sidebar Navigation - Always Collapsed */}



      <aside className="rules-sidebar collapsed">



        {/* Navigation Tree */}



        <nav className="rules-nav collapsed">



          {/* Search Trigger Button */}



          <div className="rules-sidebar-search-trigger">



            <button



              className="rules-search-trigger-btn"



              onClick={() => openSearch()}



              title="Search the Codex"



              aria-label="Search the Codex"



            >



              <i className="fas fa-search"></i>



            </button>



          </div>



          <button



            type="button"



            className="rules-browse-trigger"



            onClick={() => { setBrowseCategory(null); setShowRulesBrowse(true); }}



            title="Browse all sections"



            aria-label="Browse all sections"



          >



            <i className="fas fa-compass"></i>



            <span>Browse</span>



          </button>



          {/* Lore rail — one button per World Lore topic (14 topics used to hide
              behind a single globe button) plus the lore that lives elsewhere. */}
          {activeTome === 'lore' && (
            <>
              {(loreCategory?.subcategories || []).map(sub => (
                <div key={sub.id} className="rules-nav-category">
                  <button
                    type="button"
                    className={`rules-nav-category-btn ${selectedCategory === 'world-lore' && selectedSubcategory === sub.id && !selectedClassDetail ? 'active-category' : ''}`}
                    onClick={() => handleSubcategoryClick('world-lore', sub.id)}
                    title={sub.name}
                    aria-label={sub.name}
                    data-active={selectedCategory === 'world-lore' && selectedSubcategory === sub.id ? 'true' : 'false'}
                  >
                    <i className={`${sub.icon || 'fas fa-scroll'} rules-nav-icon`}></i>
                  </button>
                </div>
              ))}

              {canOpenAccountLore && (
                <>
                  <div className="rules-nav-divider" aria-hidden="true" />
                  {loreArchives.map(entry => (
                    <div key={entry.id} className="rules-nav-category">
                      <button
                        type="button"
                        className="rules-nav-category-btn rules-nav-archive-btn"
                        onClick={() => navigate(`/account?tab=${entry.tab}`)}
                        title={`${entry.label} — continues in your account`}
                        aria-label={entry.label}
                      >
                        <i className={`${entry.icon} rules-nav-icon`}></i>
                      </button>
                    </div>
                  ))}
                </>
              )}
            </>
          )}

          {filteredCategories.map(category => (



            <div key={category.id} className="rules-nav-category">



              <div style={{ position: 'relative' }}>



                <button



                  ref={(el) => (buttonRefs.current[category.id] = el)}



                  className={`rules-nav-category-btn ${selectedCategory === category.id ? 'active-category' : ''}`}



                  onClick={(e) => {



                    e.stopPropagation();



                    const button = e.currentTarget;



                    const rect = button.getBoundingClientRect();



                    const isMobile = window.innerWidth <= 768;



                    



                    if (isMobile) {



                      // On mobile, always show from bottom



                      setPopoutPosition({



                        top: window.innerHeight,



                        left: 0



                      });



                    } else {



                      // Desktop positioning logic



                      // Popout dimensions (dynamic & accurate)



                      const popoutWidth = 300; // max-width from CSS (240-300px)



                      const subCount = category.subcategories ? category.subcategories.length : 8;



                      const popoutHeight = Math.min(window.innerHeight - 120, 60 + subCount * 44);



                      const gap = 12;



                      const padding = 10; // minimum padding from screen edges



                      const headerHeight = 70; // Height of the header



                      



                      // Calculate desired position (to the right of button)



                      let left = rect.right + gap;



                      let top = rect.top + rect.height / 2;



                      



                      // Check if popout would go off right edge



                      if (left + popoutWidth > window.innerWidth) {



                        // If it would go off-screen, position it to the left of the button instead



                        left = rect.left - popoutWidth - gap;



                      }



                      



                      // Ensure it doesn't go off left edge either



                      if (left < padding) {



                        left = padding;



                      }



                      



                      // Ensure it doesn't go off right edge



                      if (left + popoutWidth > window.innerWidth - padding) {



                        left = window.innerWidth - popoutWidth - padding;



                      }



                      



                      // Check vertical bounds - keep popout centered on button but within viewport



                      // Ensure popout doesn't go under the header



                      const halfHeight = popoutHeight / 2;



                      if (top - halfHeight < headerHeight + padding) {



                        // Too close to top (or would go under header), adjust down



                        top = halfHeight + headerHeight + padding;



                      } else if (top + halfHeight > window.innerHeight - padding) {



                        // Too close to bottom, adjust up



                        top = window.innerHeight - halfHeight - padding;



                      }



                      



                      // Calculate position relative to viewport



                      setPopoutPosition({



                        top: top,



                        left: left



                      });



                    }



                    // Always show popout menu



                    setPopoutCategory(popoutCategory === category.id ? null : category.id);



                  }}



                  title={category.name}



                  data-active={selectedCategory === category.id ? 'true' : 'false'}



                >



                  <i className={`${category.icon || 'fas fa-circle'} rules-nav-icon`}></i>



                </button>




                {/* Popout orb menu - portaled to body to escape ancestor mask-image/overflow clipping
                    (.rules-nav.collapsed uses mask-image + overflow:hidden which would otherwise
                    trap a position:fixed descendant inside its 58px scrollable bar) */}




                {popoutCategory === category.id && createPortal(

                  <div className="rules-nav-popout-backdrop" onClick={() => setPopoutCategory(null)}>

                  <div

                    className="rules-nav-popout"



                    style={{



                      top: `${popoutPosition.top}px`,



                      left: `${popoutPosition.left}px`



                    }}

                    onClick={(e) => e.stopPropagation()}



                  >



                    <div className="rules-nav-popout-header">



                      <i className={category.icon}></i>



                      <span>{category.name}</span>



                    </div>



                    <div className="rules-nav-popout-body">



                      {category.subcategories.map(sub => (



                        <button



                          key={sub.id}



                          className={`rules-nav-popout-item ${



                            selectedCategory === category.id && selectedSubcategory === sub.id && !selectedClassDetail



                              ? 'active'



                              : ''



                          }`}



                          onClick={(e) => {



                            e.stopPropagation();



                            handleSubcategoryClick(category.id, sub.id);



                            setPopoutCategory(null);



                          }}



                        >



                          <i className={sub.icon}></i>



                          <span>{sub.name}</span>



                        </button>



                      ))}
                    </div>




                  </div>
                  </div>,
                  document.body

                )}




              </div>







            </div>



          ))}



        </nav>



        {/* The Two Tomes — Laws / Lore switcher (slim view toolbar) */}
        {renderTomeSwitcher('mobile')}

      </aside>







      {/* Main Content Area */}



      <main className="rules-main" onClick={handleContentClick}>

        {/* Top Navigation & Quick Search Bar */}
        <div className="rules-top-bar">
          <div className="rules-breadcrumbs">
            <button
              className={`rules-breadcrumb rules-breadcrumb-link rules-breadcrumb-tome tome-${activeTome}`}
              onClick={() => handleBreadcrumbClick('rules')}
              aria-label={`Navigate to ${activeTome === 'lore' ? 'Lore' : 'Laws'} overview`}
            >
              <i className={`fas ${activeTome === 'lore' ? 'fa-scroll' : 'fa-scale-balanced'}`}></i>
              {activeTome === 'lore' ? 'Lore' : 'Laws'}
            </button>
            <i className="fas fa-chevron-right"></i>
            {breadcrumbs.category === 'Character Creation' ? (
              <button
                className="rules-breadcrumb rules-breadcrumb-link"
                onClick={() => handleBreadcrumbClick('character-creation')}
                aria-label="Navigate to Character Creation overview"
              >
                {breadcrumbs.category}
              </button>
            ) : (
              <span className="rules-breadcrumb">{breadcrumbs.category}</span>
            )}
            <i className="fas fa-chevron-right"></i>
            {selectedClassDetail && selectedSubcategory === 'classes' ? (
              <button
                className="rules-breadcrumb rules-breadcrumb-link"
                onClick={handleBackToClasses}
                aria-label="Navigate to Classes list"
              >
                {breadcrumbs.subcategory}
              </button>
            ) : (
              <span className="rules-breadcrumb active">{breadcrumbs.subcategory}</span>
            )}
            {selectedClassDetail && selectedSubcategory === 'classes' && (
              <>
                <i className="fas fa-chevron-right"></i>
                <span className="rules-breadcrumb active">{selectedClassDetail}</span>
              </>
            )}
          </div>

          {/* The Two Tomes — Laws (mechanics) and Lore (world) */}
          {renderTomeSwitcher('desktop')}

          <div
            className="rules-header-quick-search"
            onClick={() => openSearch()}
            role="button"
            tabIndex={0}
            title="Search Codex (Ctrl + K)"
            aria-label="Search Codex"
          >
            <i className="fas fa-search"></i>
            <span className="rules-quick-search-placeholder">Search lore, rules, spells, classes...</span>
            <kbd className="rules-quick-search-shortcut">Ctrl K</kbd>
          </div>
        </div>

        {/* Content */}
        {renderContent()}
      </main>

      {/* Search Modal Overlay */}
      {showSearch && (
        <div className="rules-search-overlay">
          <div className="rules-search-modal" ref={searchModalRef}>
            <div className="rules-search-header">
              <h3 className="rules-search-title">
                <i className="fas fa-scroll"></i>
                Search the Mythrill Codex
              </h3>
              <button className="rules-search-close" onClick={closeSearch} aria-label="Close search">
                <i className="fas fa-times"></i>
              </button>
            </div>

            <div className="rules-search-body">
              <div className="rules-search-input-wrapper">
                <span className="rules-search-input-icon">
                  <i className="fas fa-search"></i>
                </span>
                <input
                  ref={searchInputRef}
                  type="text"
                  className="rules-search-input"
                  placeholder="Search rules, lore, creatures, combat, classes, terms..."
                  value={searchQuery}
                  onChange={handleSearchChange}
                  onKeyDown={handleSearchKeyDown}
                />
                {searchQuery && (
                  <button className="rules-search-input-clear" onClick={() => { setSearchQuery(''); setSearchResults([]); searchInputRef.current?.focus(); }} aria-label="Clear search">
                    <i className="fas fa-times"></i>
                  </button>
                )}
              </div>

              {/* Filter Chips Bar */}
              <div className="rules-search-filter-chips">
                {SEARCH_FILTERS.map(f => (
                  <button
                    key={f.id}
                    className={`rules-search-chip ${searchFilter === f.id ? 'active' : ''}`}
                    onClick={() => handleFilterChange(f.id)}
                  >
                    <i className={f.icon}></i>
                    <span>{f.label}</span>
                  </button>
                ))}
              </div>

              <div className="rules-search-results">
                {searchQuery.trim().length < 2 ? (
                  <div className="rules-search-hint">
                    <i className="fas fa-search"></i>
                    <p>Type at least 2 characters to search across all lore, mechanics, and rules</p>
                    <div className="rules-search-examples">
                      <span>Try searching:</span>
                      <button type="button" className="rules-search-example-pill" onClick={() => openSearch('keth')}>keth</button>
                      <button type="button" className="rules-search-example-pill" onClick={() => openSearch('range measurement')}>range measurement</button>
                      <button type="button" className="rules-search-example-pill" onClick={() => openSearch('difficulty die')}>difficulty die</button>
                      <button type="button" className="rules-search-example-pill" onClick={() => openSearch('first contract')}>first contract</button>
                    </div>
                  </div>
                ) : searchResults.length === 0 ? (
                  <div className="rules-search-empty">
                    <i className="fas fa-book-dead"></i>
                    <p>No records found matching "{searchQuery}" in {searchFilter === 'all' ? 'the codex' : searchFilter}</p>
                  </div>
                ) : (
                  <div className="rules-search-results-list">
                    {searchResults.map((result, idx) => (
                      <button
                        key={result.id}
                        className={`rules-search-result-item ${selectedResultIndex === idx ? 'selected' : ''}`}
                        onClick={() => handleSearchResultClick(result)}
                        onMouseEnter={() => setSelectedResultIndex(idx)}
                      >
                        <div className="rules-search-result-header">
                          <div className="rules-search-result-breadcrumb">
                            <span>{result.categoryName}</span>
                            {result.subcategoryName && (
                              <>
                                <i className="fas fa-chevron-right"></i>
                                <span>{result.subcategoryName}</span>
                              </>
                            )}
                            {result.tabName && (
                              <>
                                <i className="fas fa-chevron-right"></i>
                                <span className="rules-search-result-section">{result.tabName}</span>
                              </>
                            )}
                            {result.sectionTitle && result.sectionIndex >= 0 && !result.tabName && (
                              <>
                                <i className="fas fa-chevron-right"></i>
                                <span className="rules-search-result-section">{result.sectionTitle}</span>
                              </>
                            )}
                          </div>
                          {result.badge && (
                            <span
                              className="rules-search-badge"
                              style={{
                                backgroundColor: `${result.badgeColor || '#d4af37'}22`,
                                color: result.badgeColor || '#d4af37',
                                borderColor: `${result.badgeColor || '#d4af37'}55`
                              }}
                            >
                              {result.badge}
                            </span>
                          )}
                        </div>

                        <div className="rules-search-result-title">
                          {highlightSearchMatch(result.displayTitle, searchQuery)}
                        </div>

                        {result.snippet && (
                          <div className="rules-search-result-preview">
                            {highlightSearchMatch(result.snippet, searchQuery)}
                          </div>
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {searchResults.length > 0 && (
              <div className="rules-search-footer">
                <span>{searchResults.length} result{searchResults.length !== 1 ? 's' : ''} found</span>
                <span className="rules-search-footer-hint">
                  <kbd>↑</kbd> <kbd>↓</kbd> navigate <span className="footer-dot">•</span> <kbd>Enter</kbd> select <span className="footer-dot">•</span> <kbd>Esc</kbd> close
                </span>
              </div>
            )}
          </div>
        </div>
      )}

      {showRulesBrowse && createPortal(



        <div className="rules-browse-overlay" onClick={() => setShowRulesBrowse(false)}>



          <div className="rules-browse-sheet" onClick={(e) => e.stopPropagation()}>



            <div className="rules-browse-header">



              {browseCategory ? (



                <button



                  type="button"



                  className="rules-browse-back"



                  onClick={() => setBrowseCategory(null)}



                  aria-label="Back to categories"



                >



                  <i className="fas fa-chevron-left"></i>



                </button>



              ) : (



                <span className="rules-browse-title">



                  <i className="fas fa-compass"></i> Browse {activeTome === 'lore' ? 'the Lore' : 'the Laws'}



                </span>



              )}



              {browseCategory && (



                <span className="rules-browse-title">



                  <i className={browseCategory.icon}></i> {browseCategory.name}



                </span>



              )}



              <button



                type="button"



                className="rules-browse-close"



                onClick={() => setShowRulesBrowse(false)}



                aria-label="Close browse"



              >



                <i className="fas fa-xmark"></i>



              </button>



            </div>



            <div className="rules-browse-body">



              {!browseCategory ? (
                <>

                  {browseCategories.map(cat => (



                  <button



                    type="button"



                    key={cat.id}



                    className={`rules-browse-item ${selectedCategory === cat.id ? 'active' : ''}`}



                    onClick={() => setBrowseCategory(cat)}



                  >



                    <i className={cat.icon || 'fas fa-circle'}></i>



                    <span>{cat.name}</span>



                    <i className="fas fa-chevron-right rules-browse-chevron"></i>



                  </button>



                ))}



                {activeTome === 'lore' && canOpenAccountLore && (
                  <div className="rules-browse-archives">

                    <span className="rules-browse-archives-label">More lore across Mythrill</span>

                    {loreArchives.map(entry => (
                      <button
                        type="button"
                        key={entry.id}
                        className="rules-browse-item"
                        onClick={() => {
                          navigate(`/account?tab=${entry.tab}`);
                          setShowRulesBrowse(false);
                        }}
                      >

                        <i className={entry.icon}></i>

                        <span>{entry.label}</span>

                        <i className="fas fa-arrow-up-right-from-square rules-browse-chevron"></i>

                      </button>
                    ))}

                  </div>
                )}

                </>
              ) : (



                browseCategory.subcategories.map(sub => (



                  <button



                    type="button"



                    key={sub.id}



                    className={`rules-browse-item ${selectedCategory === browseCategory.id && selectedSubcategory === sub.id && !selectedClassDetail ? 'active' : ''}`}



                    onClick={() => {



                      handleSubcategoryClick(browseCategory.id, sub.id);



                      setShowRulesBrowse(false);



                      setBrowseCategory(null);



                    }}



                  >



                    <i className={sub.icon}></i>



                    <span>{sub.name}</span>



                  </button>



                ))



              )}



            </div>



          </div>



        </div>,



        document.body



      )}



    </div>



  );



};







export default RulesPage;




