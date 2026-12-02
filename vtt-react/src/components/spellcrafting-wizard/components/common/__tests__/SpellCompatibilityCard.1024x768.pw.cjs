const fs = require('fs');
const path = require('path');
const Module = require('module');
const babel = require(path.resolve(__dirname, '../../../../../../node_modules/@babel/core'));
const React = require(path.resolve(__dirname, '../../../../../../node_modules/react'));
const ReactDOMServer = require(path.resolve(__dirname, '../../../../../../node_modules/react-dom/server'));
const { chromium } = require(path.resolve(__dirname, '../../../../../../node_modules/playwright'));

const SRC_ROOT = path.resolve(__dirname, '../../../../../');
const OUT_DIR = 'C:\\Users\\Daniel\\.gemini\\antigravity\\brain\\5f1aeb30-f97b-43ec-96bb-fa211609f61c\\scratch';

// Safe minimal Node shims only for modules imported transitively by canonicalSpellSave
if (typeof globalThis.localStorage === 'undefined') {
  globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {}, clear: () => {} };
}
if (typeof globalThis.window === 'undefined') {
  globalThis.window = { localStorage: globalThis.localStorage, addEventListener: () => {}, removeEventListener: () => {} };
}

const origLoad = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
  if (/\.css$/i.test(request)) return {};
  if (/^firebase(\/|$)/.test(request)) return {};
  if (request.endsWith('firebase/userSpellService')) return {};
  return origLoad.apply(this, arguments);
};

const transformJs = (moduleObj, filename) => {
  const normalized = path.resolve(filename);
  if (!normalized.startsWith(SRC_ROOT)) {
    return origLoadJs(moduleObj, filename);
  }
  const source = fs.readFileSync(normalized, 'utf8');
  const compiled = babel.transformSync(source, {
    filename: normalized,
    presets: [
      [require.resolve('@babel/preset-env', { paths: [path.resolve(__dirname, '../../../../../../node_modules')] }), { targets: { node: 'current' }, modules: 'commonjs' }],
      [require.resolve('@babel/preset-react', { paths: [path.resolve(__dirname, '../../../../../../node_modules')] }), { runtime: 'classic' }]
    ],
    babelrc: false,
    configFile: false
  });
  return moduleObj._compile(compiled.code, normalized);
};

const origLoadJs = require.extensions['.js'];
require.extensions['.js'] = transformJs;
require.extensions['.jsx'] = transformJs;
require.extensions['.css'] = () => ({});

const SpellCompatibilityCard = require('../SpellCompatibilityCard').default;
const { EFFECT_CAPABILITY } = require('../../../../../services/authoredAbility');
const cardCss = fs.readFileSync(path.resolve(__dirname, '../SpellCompatibilityCard.css'), 'utf8');

const ID = '33333333-3333-4333-8333-333333333333';
const wrap = (d) => ({
  ...JSON.parse(JSON.stringify(d)),
  id: `rec-${d.name}`,
  authoredDefinitionId: ID,
  authoredDraft: JSON.parse(JSON.stringify(d))
});

const TWO_TARGET_SPELL = wrap({
  name: 'Ashen Mercy',
  description: 'Sears one foe at range and closes one ally’s wounds by touch.',
  spellType: 'ACTION',
  typeConfig: { school: 'ember', castTimeType: 'IMMEDIATE' },
  effectTypes: ['damage', 'healing'],
  damageConfig: { damageType: 'direct', elementType: 'ember', formula: '1d8', resolution: 'DICE' },
  healingConfig: { healingType: 'direct', formula: '1d6', resolution: 'DICE' },
  targetingMode: 'effect',
  targetingConfig: {
    targetingType: 'single',
    maxTargets: 1,
    rangeType: 'touch',
    rangeDistance: 5,
    targetRestrictions: ['any']
  },
  effectTargeting: {
    damage: {
      targetingType: 'single',
      maxTargets: 1,
      rangeType: 'ranged',
      rangeDistance: 45,
      targetRestrictions: ['enemy']
    },
    healing: {
      targetingType: 'single',
      maxTargets: 1,
      rangeType: 'touch',
      rangeDistance: 5,
      targetRestrictions: ['ally']
    }
  },
  resourceCost: { actionPoints: 1, mana: 0 }
});

const MANUAL_GM_STEP_SPELL = wrap({
  name: 'Hobbling Ember',
  description: 'Chilling strike that slows on a failed save.',
  spellType: 'ACTION',
  typeConfig: { castTimeType: 'IMMEDIATE', school: 'rime' },
  effectTypes: ['damage', 'control'],
  damageConfig: { damageType: 'direct', elementType: 'rime', formula: '1d6+2', resolution: 'DICE' },
  controlConfig: {
    authoredCondition: {
      profile: EFFECT_CAPABILITY,
      effect: 'movement',
      movementFeet: -10,
      label: 'Hobbled',
      expiryPolicy: 'gm-manual',
      durationText: 'Until the embers cool',
      gmNote: 'PRIVATE-GM-NOTE do not display',
      save: { ability: 'constitution', dc: 12, outcome: 'negates' }
    }
  },
  targetingConfig: {
    targetingType: 'single',
    rangeType: 'ranged',
    rangeDistance: 30,
    maxTargets: 1,
    targetRestrictions: ['enemy']
  },
  resourceCost: { actionPoints: 1, mana: 2 }
});

const ctx = { roomId: 'room-secret-7', classId: 'arcanoneer', shared: true, gm: false };

const htmlCards = ReactDOMServer.renderToStaticMarkup(
  React.createElement(
    'main',
    { className: 'stage' },
    React.createElement(SpellCompatibilityCard, { record: TWO_TARGET_SPELL, context: ctx }),
    React.createElement(SpellCompatibilityCard, { record: MANUAL_GM_STEP_SPELL, context: ctx })
  )
);

const fullHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>SpellCompatibilityCard 1024x768 Check</title>
<style>
  html, body {
    margin: 0;
    padding: 0;
    background: #1f1912;
    color: #2b2116;
  }
  .stage {
    box-sizing: border-box;
    width: 100%;
    max-width: 1024px;
    margin: 0 auto;
    padding: 16px;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 16px;
    align-items: start;
  }
  ${cardCss}
</style>
</head>
<body>${htmlCards}</body>
</html>`;

(async () => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  let browser;
  try {
    try {
      browser = await chromium.launch({ channel: 'chrome', headless: true });
    } catch (_) {
      browser = await chromium.launch({ headless: true });
    }
    const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    const pageErrors = [];
    const consoleErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.setContent(fullHtml, { waitUntil: 'load' });

    const assertLayout = async () => page.evaluate(() => {
      const docOverflow = document.documentElement.scrollWidth > document.documentElement.clientWidth;
      const cards = Array.from(document.querySelectorAll('.spell-compat-card'));
      const cardReports = cards.map((card, index) => {
        const rect = card.getBoundingClientRect();
        const facts = Array.from(card.querySelectorAll('[data-compat-facts="true"] dt')).map((el) => el.textContent.trim());
        const effectRows = Array.from(card.querySelectorAll('[data-compat-effect-row]')).map((row) => {
          const eff = row.querySelector('[data-compat-effect-cell="effect"]').getBoundingClientRect();
          const tgt = row.querySelector('[data-compat-effect-cell="target"]').getBoundingClientRect();
          const trg = row.querySelector('[data-compat-effect-cell="trigger"]').getBoundingClientRect();
          return {
            rowId: row.getAttribute('data-compat-effect-row'),
            sideBySide: eff.right <= tgt.left + 1 && tgt.right <= trg.left + 1,
            topAligned: Math.abs(eff.top - tgt.top) < 4 && Math.abs(tgt.top - trg.top) < 4,
            effWidth: eff.width,
            tgtWidth: tgt.width,
            trgWidth: trg.width
          };
        });
        const details = card.querySelector('[data-compat-details="true"]');
        return {
          index,
          title: card.querySelector('.scc-title')?.textContent?.trim(),
          state: card.getAttribute('data-compat-state'),
          left: rect.left,
          right: rect.right,
          width: rect.width,
          height: rect.height,
          overflowX: card.scrollWidth > card.clientWidth,
          facts,
          effectRows,
          detailsOpen: Boolean(details?.open)
        };
      });
      const cardsOverlap = cards.length === 2
        ? cards[0].getBoundingClientRect().right > cards[1].getBoundingClientRect().left + 1
        : false;
      return { docOverflow, cardsOverlap, cardReports };
    });

    const closedReport = await assertLayout();
    const closedShot = path.join(OUT_DIR, 'compat-card-1024x768-closed.png');
    await page.screenshot({ path: closedShot, fullPage: true });

    const summaries = page.locator('[data-compat-details="true"] > summary');
    const summaryCount = await summaries.count();
    for (let i = 0; i < summaryCount; i += 1) {
      await summaries.nth(i).click();
    }

    const openReport = await assertLayout();
    const openShot = path.join(OUT_DIR, 'compat-card-1024x768-open.png');
    await page.screenshot({ path: openShot, fullPage: true });

    const assertPass = (report, expectOpen) => {
      if (report.docOverflow) throw new Error('Document horizontal overflow detected at 1024x768');
      if (report.cardsOverlap) throw new Error('Cards overlapped horizontally at 1024x768');
      if (report.cardReports.length !== 2) throw new Error(`Expected 2 cards, got ${report.cardReports.length}`);
      for (const c of report.cardReports) {
        if (c.overflowX) throw new Error(`Card "${c.title}" overflowed horizontally`);
        if (c.left < 0 || c.right > 1024) throw new Error(`Card "${c.title}" exceeded 1024px bounds (${c.left}..${c.right})`);
        if (c.facts.join(',') !== 'When,Who,Cost,Result,Ends') {
          throw new Error(`Card "${c.title}" missing When/Who/Cost/Result/Ends: ${c.facts.join(',')}`);
        }
        if (c.effectRows.length < 2) {
          throw new Error(`Card "${c.title}" expected >= 2 effect rows, got ${c.effectRows.length}`);
        }
        for (const r of c.effectRows) {
          if (!r.sideBySide || !r.topAligned) {
            throw new Error(`Card "${c.title}" row "${r.rowId}" not aligned side-by-side: ${JSON.stringify(r)}`);
          }
        }
        if (c.detailsOpen !== expectOpen) {
          throw new Error(`Card "${c.title}" detailsOpen=${c.detailsOpen}, expected ${expectOpen}`);
        }
      }
    };

    assertPass(closedReport, false);
    assertPass(openReport, true);
    if (pageErrors.length || consoleErrors.length) {
      throw new Error(`Browser errors: page=${JSON.stringify(pageErrors)}, console=${JSON.stringify(consoleErrors)}`);
    }

    console.log(JSON.stringify({
      ok: true,
      viewport: '1024x768',
      closedShot,
      openShot,
      closedReport,
      openReport
    }, null, 2));
  } finally {
    if (browser) await browser.close();
  }
})();
