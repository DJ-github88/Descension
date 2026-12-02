'use strict';
/* global S, __socket, __actors, __outbound, __inbound, __req, __registerSpells */
// B41 combined browser case: a player authors a three-target Chain in the Spell Wizard, the GM admits it,
// the owner casts it (ordered preview + tied-target choice), the GM confirms Hit and settles every target,
// and the caster pays exactly once. Real production build, real socket stack, two Chromium clients.
// Helpers marked "from accept-journey" are copied verbatim from ../player-wizard-gm-review/accept-journey.cjs.

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { start: startRoomHost, STAGE_ROOT, BUILD_DIR, clone, resolveFirst } = require('../player-wizard-gm-review/room-host.cjs');

const { chromium } = require(resolveFirst([
  path.join(STAGE_ROOT, 'vtt-react/node_modules/playwright'),
  'D:\\VTT\\vtt-react\\node_modules\\playwright'
]));

const EVIDENCE_DIR = path.resolve(process.env.EVIDENCE_DIR || 'D:\\VTT\\handoff\\b41-chain-flow-20261130\\evidence\\browser');
fs.mkdirSync(EVIDENCE_DIR, { recursive: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const saveEvidence = (name, data) => {
  const full = path.join(EVIDENCE_DIR, name);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, typeof data === 'string' ? data : JSON.stringify(data, null, 2));
  return full;
};


// ── from accept-journey ──

const waitUntil = async (fn, attempts = 80, delayMs = 150) => {
  for (let i = 0; i < attempts; i += 1) {
    const val = await fn();
    if (val) return val;
    await sleep(delayMs);
  }
  return fn();
};

const book = (page) => page.getByRole('dialog', { name: 'Spellbook', exact: true });
const ownerDialog = (page) => page.getByRole('dialog', { name: 'Supported spell cast', exact: true });
const clockUI = (page) => page.getByRole('region', { name: 'Authenticated turn expiry', exact: true });
const reviewGroup = (page, spellName) => page.getByRole('group', { name: `GM review for ${spellName}`, exact: true });
const gmQueue = (page) => page.getByRole('region', { name: 'GM review requests', exact: true });


async function setupRouteAndErrorHooks(page, uid, networkRefusals, pageErrors, consoleErrors) {
  if (page.__acceptanceHooksInstalled) return;
  page.__acceptanceHooksInstalled = true;

  page.on('console', (msg) => {
    if (msg.type() === 'error' && !/Failed to load resource|fonts\.|firebase|net::ERR/i.test(msg.text())) {
      consoleErrors.push({ uid, text: msg.text().slice(0, 1500) });
      if (consoleErrors.length <= 10) console.error('[console.error]', uid, msg.text().slice(0, 400));
    }
  });
  page.on('pageerror', (err) => {
    if (!/Failed to fetch|blockedbyclient|Loading chunk/i.test(String(err.message))) {
      pageErrors.push({ uid, message: err.message, stack: err.stack });
    }
  });

  const proto = Object.getPrototypeOf(page.locator('body'));
  if (!proto.__acceptancePatched) {
    proto.__acceptancePatched = true;
    const origClick = proto.click;
    proto.click = async function (options = {}) {
      try {
        return await origClick.call(this, { timeout: 20000, ...options });
      } catch (err) {
        if (options.force || !/not stable|intercepts pointer/.test(String(err.message))) throw err;
        return origClick.call(this, { ...options, force: true });
      }
    };
  }

  await page.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com') {
      return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
    }
    if (u.hostname === 'cdnjs.cloudflare.com') {
      return route.fulfill({ status: 200, contentType: 'application/octet-stream', body: '' });
    }
    if (u.hostname === 'firebaseinstallations.googleapis.com') {
      networkRefusals.push({ uid, origin: u.origin, fixture: 'firebase-installations' });
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          name: 'projects/mythrill-ff7c6/installations/fixture-fid',
          fid: 'fixture-fid',
          refreshToken: 'fixture-refresh-token',
          authToken: { token: 'fixture-token', expiresIn: '604800s' }
        })
      });
    }
    if (/(googleapis\.com|firebaseio\.com|firebaseapp\.com)$/.test(u.hostname)) {
      networkRefusals.push({ uid, origin: u.origin, fixture: 'mock-200' });
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    }
    if (/up\.railway\.app$/.test(u.hostname)) {
      return route.abort();
    }
    return route.continue();
  });
}


async function connectClient(page, host, uid, {
  isGM = false,
  pcId = null,
  character = null,
  mode = 'initial',
  outboundLog = [],
  inboundLog = []
}) {
  if (mode === 'initial') {
    await page.goto(`${host.url}/game`);
    await page.locator('.action-slot').first().waitFor({ timeout: 60000 });
    const consent = page.getByRole('dialog', { name: /Analytics.*Privacy Consent/ });
    if (await consent.count()) {
      await consent.getByRole('button', { name: /Decline/i }).click();
    }
    await page.addScriptTag({ url: `${host.url}/integration-io.js` });
  } else if (mode === 'reload') {
    outboundLog.push(...(await page.evaluate(() => window.__outbound || []).catch(() => [])));
    inboundLog.push(...(await page.evaluate(() => window.__inbound || []).catch(() => [])));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('.action-slot').first().waitFor({ timeout: 60000 });
    const consent = page.getByRole('dialog', { name: /Analytics.*Privacy Consent/ });
    if (await consent.count()) {
      await consent.getByRole('button', { name: /Decline/i }).click();
    }
    await page.addScriptTag({ url: `${host.url}/integration-io.js` });
  }

  return page.evaluate(async ({ uid, isGM, pcId, character, mode }) => {
    const fixture = await fetch('/integration-fixture.json').then((r) => r.json());
    const fnBy = (mod, name, snippet) => {
      if (mod && typeof mod[name] === 'function') return mod[name];
      return Object.values(mod || {}).find((f) => typeof f === 'function' && f.toString().includes(snippet));
    };

    if (mode === 'socket_reconnect') {
      const custodySnapshot = () => Object.fromEntries(
        Object.keys(localStorage)
          .filter((k) => k.includes('spell') || k.includes('p9') || k.includes('authoredReviewRequests'))
          .sort()
          .map((k) => [k, localStorage.getItem(k)])
      );
      const custodyBefore = custodySnapshot();
      window.__socket.disconnect();
      await new Promise((r) => setTimeout(r, 150));
      window.__socket.connect();
      await new Promise((resolve, reject) => {
        window.__socket.once('connect', resolve);
        window.__socket.once('connect_error', reject);
      });
      const rejoined = new Promise((resolve, reject) => {
        window.__socket.once('room_joined', resolve);
        window.__socket.once('room_error', (err) => reject(Error(JSON.stringify(err))));
      });
      window.__socket.emit('join_room', { roomId: fixture.roomId, playerName: uid, password: '' });
      await rejoined;
      await new Promise((r) => setTimeout(r, 500));
      const snapRes = await window.__actors.refreshActorSnapshot();
      if (!snapRes.success) throw Error('reconnect refreshActorSnapshot failed: ' + JSON.stringify(snapRes));
      const custodyAfter = custodySnapshot();
      return {
        custodyUnchanged: JSON.stringify(custodyBefore) === JSON.stringify(custodyAfter),
        listenersCount: window.__socket.listeners('room_joined').length
      };
    }

    const key = Object.keys(window).find((k) => k.startsWith('webpackChunk'));
    window[key].push([[99421 + Math.floor(Math.random() * 10000)], {}, (r) => { window.__req = r; }]);
    const moduleWith = (text) => {
      const pair = Object.entries(window.__req.m).find(([, f]) => f.toString().includes(text));
      if (!pair) throw Error('Missing compiled module: ' + text);
      return window.__req(pair[0]);
    };
    window.__registry = moduleWith('registerStore:');
    window.S = (name) => window.__registry.getStore(name);
    window.__actors = moduleWith('acceptRecoveredActorSnapshot:');
    window.__spell = moduleWith('An unresolved spell approval is retained; check or withdraw it first.');
    window.__registerSpells = fnBy(window.__spell, 'registerSpellConsequenceHandlers', 'actor_spell_pending');
    window.__refreshAuthored = fnBy(window.__spell, 'refreshAuthoredAbilities', 'actor_authored_list');
    window.__refreshApprovals = fnBy(window.__spell, 'refreshSpellApprovals', 'actor_spell_list');
    window.__restoreOwner = fnBy(window.__spell, 'restoreOwnerStatus', 'latest?.approval');
    window.__registerRoomJoined = Object.values(moduleWith('[roomRejoin] subscriber failed')).find(
      (fn) => typeof fn === 'function' && fn.toString().includes('room_joined')
    );
    if (!window.__registerSpells) throw Error('Missing compiled spell registration');
    if (!window.__registerRoomJoined) throw Error('Missing compiled registerRoomJoinedListener');

    window.S('authStore').getState().setUser({ uid, displayName: uid, getIdToken: async () => uid });
    await new Promise((r) => setTimeout(r, 800));

    window.__socket = window.io(fixture.backendUrl, { transports: ['websocket'], forceNew: true, auth: { token: uid } });
    await new Promise((resolve, reject) => {
      window.__socket.once('connect', resolve);
      window.__socket.once('connect_error', reject);
    });

    window.__outbound = [];
    window.__inbound = [];
    window.__socket.onAny((event, payload) => {
      if (/^authored_review_/.test(event)) {
        window.__inbound.push({
          event,
          status: payload?.request?.status || null,
          requestId: payload?.request?.requestId || null,
          ts: Date.now()
        });
      }
    });
    const origEmit = window.__socket.emit.bind(window.__socket);
    window.__socket.emit = (event, ...args) => {
      window.__outbound.push({ event, payload: args[0], ts: Date.now() });
      return origEmit(event, ...args);
    };

    window.__registerRoomJoined(window.__socket);
    const joined = new Promise((resolve, reject) => {
      window.__socket.once('room_joined', resolve);
      window.__socket.once('room_error', (err) => reject(Error(JSON.stringify(err))));
    });
    window.__socket.emit('join_room', { roomId: fixture.roomId, playerName: uid, password: '' });
    await joined;

    window.S('gameStore').setState({
      isInMultiplayer: true,
      isGMMode: isGM,
      currentPlayer: { id: uid, userId: uid },
      multiplayerRoom: { id: fixture.roomId },
      multiplayerSocket: window.__socket,
      cameraX: 0,
      cameraY: 0,
      zoomLevel: 1,
      playerZoom: 1,
      dynamicFogEnabled: false,
      gridType: 'square',
      gridSize: 50,
      feetPerTile: 5
    });
    window.S('mapStore').setState({ currentMapId: fixture.mapId });

    window.__actors.registerActorHandlers({ socket: window.__socket });
    window.__registerSpells({ socket: window.__socket });

    const snapRes = await window.__actors.refreshActorSnapshot();
    if (!snapRes.success) throw Error('refreshActorSnapshot failed: ' + JSON.stringify(snapRes));
    window.S('mapStore').setState({ currentMapId: fixture.mapId });

    if (character && pcId) {
      const store = window.S('characterStore');
      const slp = (ms) => new Promise((r) => setTimeout(r, ms));
      for (let i = 0; i < 150 && !(store.getState().currentCharacterId && !store.getState().isLoading); i += 1) {
        await slp(100);
      }
      for (let stable = 0, last = null; stable < 5;) {
        const st = store.getState();
        const k = `${st.currentCharacterId}|${st.characters.length}|${!!st.isLoading}`;
        stable = k === last ? stable + 1 : 0;
        last = k;
        await slp(100);
      }
      store.setState({ characters: [character] });
      window.S('gameStore').setState({ isInMultiplayer: false });
      store.getState().loadCharacter(character.id);
      window.S('gameStore').setState({ isInMultiplayer: true });
      const selected = window.__actors.selectOwnerAttachment(fixture.refs[pcId]);
      if (!selected.success) throw Error('selectOwnerAttachment failed: ' + JSON.stringify(selected));
      const snapRes2 = await window.__actors.refreshActorSnapshot();
      if (!snapRes2.success) throw Error('post-select refreshActorSnapshot failed: ' + JSON.stringify(snapRes2));
      window.S('mapStore').setState({ currentMapId: fixture.mapId });
    }

    if (window.__refreshAuthored) await window.__refreshAuthored();
    if (window.__refreshApprovals) await window.__refreshApprovals();
    if (pcId && window.__restoreOwner) window.__restoreOwner();
    return { listenersCount: window.__socket.listeners('room_joined').length };
  }, { uid, isGM, pcId, character, mode });
}


async function openBook(page, tabName = null) {
  if (!(await book(page).count()) || !(await book(page).isVisible())) {
    const charCat = page.locator('button.wow-nav-category-header[title^="Character"]').first();
    if (await charCat.count() && await charCat.isVisible()) {
      await charCat.click();
      const sbFlyout = page.locator('button.wow-nav-flyout-item[title^="Spellbook"]').first();
      await sbFlyout.waitFor({ state: 'visible', timeout: 10000 });
      await sbFlyout.click();
    } else {
      const charBtn = page.getByRole('button', { name: 'Character', exact: true });
      if (await charBtn.count()) await charBtn.click();
      else await page.locator('button', { hasText: /^\s*Character\s*$/ }).first().click();
      const sbBtn = page.getByRole('button', { name: 'Spellbook S', exact: true });
      if (await sbBtn.count()) await sbBtn.click();
      else await page.locator('button', { hasText: /Spellbook/ }).first().click();
    }
    await book(page).waitFor({ state: 'visible', timeout: 15000 });
  }
  await book(page).locator('.loading-wrapper').waitFor({ state: 'detached', timeout: 10000 }).catch(() => {});
  if (tabName) {
    const tab = book(page).getByRole('button', { name: tabName, exact: true });
    await tab.waitFor({ state: 'visible', timeout: 10000 });
    await tab.click();
  }
}

async function closeBook(page) {
  if (!(await book(page).count())) return;
  const closeBtn = book(page).getByRole('button', { name: 'Close', exact: true });
  if (await closeBtn.count()) {
    await closeBtn.first().focus();
    await closeBtn.first().press('Enter');
  } else {
    await page.keyboard.press('Escape');
  }
  await book(page).waitFor({ state: 'hidden', timeout: 10000 }).catch(() => {});
}

async function resetWizard(page) {
  const cancelEdit = book(page).getByRole('button', { name: /Cancel Edit/i });
  if (await cancelEdit.count() && await cancelEdit.isVisible()) {
    await cancelEdit.click();
    const discard = page.getByRole('button', { name: /Discard Changes/i });
    await discard.waitFor({ timeout: 10000 });
    await discard.click();
    await sleep(300);
    return;
  }
  const reset = book(page).getByTitle('Reset Wizard');
  if (await reset.count() && await reset.isVisible()) {
    await reset.click();
    const confirm = page.getByRole('button', { name: 'Reset Wizard', exact: true });
    await confirm.waitFor({ timeout: 10000 });
    await confirm.click();
    await sleep(300);
  }
}

async function getScopedLibrarySpells(page, uid) {
  return page.evaluate((expectedUid) => {
    const exactKey = Object.keys(localStorage).find((k) => k.includes(`:${expectedUid}:`) && k.endsWith(':library.spellData'));
    const key = exactKey || Object.keys(localStorage).find((k) => k.endsWith(':library.spellData'));
    if (!key) return { key: null, spells: [] };
    const parsed = JSON.parse(localStorage.getItem(key));
    return { key, spells: parsed?.payload?.data?.spells || [] };
  }, uid);
}

async function savedRecord(page, uid, name) {
  const lib = await getScopedLibrarySpells(page, uid);
  return lib.spells.find((s) => s.name === name) || null;
}

async function waitSpellRecord(page, uid, predicateFn, arg) {
  for (let i = 0; i < 80; i += 1) {
    const lib = await getScopedLibrarySpells(page, uid);
    const match = lib.spells.find((s) => predicateFn(s, arg));
    if (match) return match;
    await sleep(150);
  }
  throw Error('Timed out waiting for saved spell record in scoped storage');
}

async function findSpellRowInLibrary(page, name) {
  const rowLocator = book(page).locator(`[role="button"][aria-label="${name} details"]`);
  if (await rowLocator.count() && await rowLocator.first().isVisible()) {
    return rowLocator.first();
  }
  const prevBtn = book(page).getByRole('button', { name: 'Previous Page', exact: true });
  while (await prevBtn.count() && await prevBtn.isEnabled()) {
    await prevBtn.click();
    await sleep(150);
    if (await rowLocator.count() && await rowLocator.first().isVisible()) {
      return rowLocator.first();
    }
  }
  const nextBtn = book(page).getByRole('button', { name: 'Next Page', exact: true });
  while (await nextBtn.count() && await nextBtn.isEnabled()) {
    await nextBtn.click();
    await sleep(150);
    if (await rowLocator.count() && await rowLocator.first().isVisible()) {
      return rowLocator.first();
    }
  }
  throw Error(`Spell row "${name}" not found in Spell Library`);
}

async function openLibraryCard(page, name) {
  await openBook(page, 'Spell Library');
  const row = await findSpellRowInLibrary(page, name);
  await row.click();
  const detail = page.locator('.spell-detail-overlay');
  await detail.waitFor({ state: 'visible', timeout: 10000 });
  return detail;
}

async function closeLibraryCard(page) {
  const detail = page.locator('.spell-detail-overlay');
  if (await detail.count() && await detail.isVisible()) {
    const closeBtn = detail.getByRole('button', { name: 'Close', exact: true });
    if (await closeBtn.count()) await closeBtn.first().click({ timeout: 5000 }).catch(() => {});
    if (await detail.count() && await detail.isVisible()) await page.keyboard.press('Escape');
    await detail.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
  }
  await closeBook(page);
}

async function editSpellFromLibrary(page, name) {
  await openBook(page, 'Spell Library');
  const row = await findSpellRowInLibrary(page, name);
  await row.click({ button: 'right' });
  await page.getByText('Edit in Spell Wizard', { exact: true }).click();
  await book(page).locator('.edit-mode-text').waitFor({ state: 'visible', timeout: 10000 });
}


async function configureResources(page, apVal, manaVal) {
  const manaConfig = book(page).locator('.resource-cost-config').filter({ hasText: /Mana/i });
  if (!(await manaConfig.count())) {
    await book(page).getByTitle('Standard magical energy', { exact: true }).click();
  }
  const apConfig = book(page).locator('.resource-cost-config').filter({ hasText: /Action Points/i });
  if (!(await apConfig.count())) {
    await book(page).getByTitle('Basic action economy', { exact: true }).click();
  }

  const manaInput = book(page).locator('.resource-cost-config').filter({ hasText: /Mana/i }).getByRole('spinbutton').first();
  const apInput = book(page).locator('.resource-cost-config').filter({ hasText: /Action Points/i }).getByRole('spinbutton').first();
  await manaInput.fill('1');
  await manaInput.fill(String(manaVal));
  await apInput.fill('2');
  await apInput.fill(String(apVal));

  assert.equal(await manaInput.inputValue(), String(manaVal), `Expected Mana input ${manaVal}`);
  assert.equal(await apInput.inputValue(), String(apVal), `Expected Action Points input ${apVal}`);

  const summaryText = await book(page).locator('.resource-summary').innerText();
  assert.match(summaryText, new RegExp(`Action Points[\\s\\S]*?${apVal}`, 'i'), `Expected Action Points ${apVal} in summary: ${summaryText}`);
  if (manaVal > 0) {
    assert.match(summaryText, new RegExp(`Mana[\\s\\S]*?${manaVal}`, 'i'), `Expected Mana ${manaVal} in summary: ${summaryText}`);
  }
  return {
    manaInputValue: await manaInput.inputValue(),
    apInputValue: await apInput.inputValue(),
    summaryText
  };
}


async function openGmQueue(gm) {
  const details = gm.locator('details.p9-review-requests').first();
  const summary = gm.locator('details.p9-review-requests > summary').first();
  await details.waitFor({ state: 'attached', timeout: 15000 });
  if (!(await details.evaluate((el) => el.open))) await summary.click();
  return gmQueue(gm);
}

async function openAdmittedAbility(page, spellName) {
  if (await ownerDialog(page).count()) {
    await ownerDialog(page).getByRole('button', { name: 'Close', exact: true }).first().click().catch(() => {});
    await ownerDialog(page).waitFor({ state: 'detached' }).catch(() => {});
  }
  const details = page.locator('details.p9-admitted').filter({ hasText: 'Admitted abilities' }).first();
  const summary = page.locator('details.p9-admitted > summary').filter({ hasText: 'Admitted abilities' }).first();
  const isOpen = await details.evaluate((el) => el.open).catch(() => false);
  if (!isOpen) await summary.click();
  const admittedRegion = page.getByRole('region', { name: 'Admitted abilities', exact: true });
  await admittedRegion.getByRole('button', { name: 'Refresh admitted abilities', exact: true }).click();
  const row = admittedRegion.locator('.p9-admitted-row').filter({ hasText: spellName }).first();
  await row.waitFor({ state: 'visible', timeout: 15000 });
  const rowText = await row.innerText();
  await row.getByRole('button', { name: 'Use admitted ability', exact: true }).click();
  const od = ownerDialog(page);
  await od.waitFor({ state: 'visible', timeout: 15000 });
  return { dialog: od, rowText };
}


async function selectTargetByName(page, targetDisplayName) {
  const sel = ownerDialog(page).locator('select').first();
  await sel.waitFor({ state: 'visible', timeout: 10000 });
  const optVal = await sel.evaluate((el, name) => {
    const opt = Array.from(el.options).find((o) => (o.textContent || '').includes(name));
    return opt ? opt.value : '';
  }, targetDisplayName);
  assert.ok(optVal, `Expected target option containing "${targetDisplayName}"`);
  await sel.selectOption(optVal);
}



const SPELL = {
  name: 'Forked Cinder',
  description: 'A bolt of ember that leaps to the nearest foes.',
  school: 'Ember',
  damageFormula: '2d6+4',
  faces: [5, 4],
  total: 13,
  hop1: 10, // floor(13 * 0.8)
  hop2: 8, // floor(13 * 0.64)
  ap: 1,
  mana: 3,
  extraTargets: 2,
  hopRangeFeet: 25,
  decayPercent: 20
};

// Alpha is the primary. Beta and Gamma are exactly 10 ft from Alpha: a tie at hop 1. Gamma's temp HP absorbs a whole hit.
const CREATURES = [
  { id: 'A1', customName: 'Target Alpha', x: 400, y: 300, hp: 30, maxHp: 40, temp: 4 },
  { id: 'B1', customName: 'Target Beta', x: 500, y: 300, hp: 30, maxHp: 40, temp: 4 },
  { id: 'G1', customName: 'Target Gamma', x: 300, y: 300, hp: 30, maxHp: 40, temp: 20 }
];

const applyDamage = ({ hp, temp }, amount) => {
  const absorbed = Math.min(temp, amount);
  return { hp: hp - (amount - absorbed), temp: temp - absorbed };
};

async function authorChainSpell(page, uid, spec) {
  await openBook(page, 'Spell Wizard');
  await resetWizard(page);
  await book(page).getByRole('textbox', { name: 'Spell Name * *', exact: true }).fill(spec.name);
  await book(page).getByRole('textbox', { name: 'Description * *', exact: true }).fill(spec.description);
  await book(page).getByText(spec.school, { exact: true }).click();

  const nav = book(page).getByRole('navigation', { name: 'Spell wizard steps' });
  await nav.getByRole('button', { name: /Spell Type$/ }).click();
  await book(page).getByRole('heading', { name: 'ACTION', exact: true }).click();
  await book(page).getByLabel('Action timing', { exact: true }).selectOption('IMMEDIATE');

  await nav.getByRole('button', { name: /^3 Effects$/ }).click();
  await book(page).getByRole('heading', { name: 'Damage', exact: true }).click();
  await book(page).locator('.damage-effects-container').getByRole('textbox').first().fill(spec.damageFormula);

  await nav.getByRole('button', { name: /Targeting & Propagation$/ }).click();
  await book(page).getByText('Single Target', { exact: true }).click();
  await book(page).getByText('Ranged', { exact: true }).click();
  const slider = book(page).getByRole('slider').first();
  await slider.focus();
  await slider.press('Home');
  for (let i = 0; i < 6; i += 1) await slider.press('ArrowRight');
  await book(page).locator('.range-value').filter({ hasText: '30 ft' }).waitFor({ state: 'visible', timeout: 5000 });

  // Chain targets enemies only: Enemies selected, every other restriction off.
  const card = (name) => book(page).locator('.targeting-option-card').filter({
    has: page.locator('.targeting-option-name', { hasText: new RegExp(`^${name}$`) })
  }).first();
  const isSelected = async (name) => /\bselected\b/.test((await card(name).getAttribute('class')) || '');
  if (!(await isSelected('Enemies'))) await card('Enemies').click();
  for (const other of ['Any Target', 'Allies', 'Self']) {
    if (await card(other).count() && await isSelected(other)) await card(other).click();
  }
  assert.equal(await isSelected('Enemies'), true, 'Enemies restriction selected');

  const propagation = book(page).locator('[data-compat-anchor="propagation"]').first();
  await propagation.getByText('Chain Effect').first().click();
  const behavior = book(page).locator('.propagation-behavior').first();
  await behavior.waitFor({ state: 'visible', timeout: 10000 });
  await behavior.locator('.targeting-option-name', { hasText: /^Nearest Target$/ }).first().click();
  const param = (label) => book(page).locator('.param-group').filter({ hasText: label }).first();
  await param(/Number of Additional Targets/i).locator('input[type="range"]').fill(String(spec.extraTargets));
  await param(/Maximum Range \(feet\)/i).locator('input[type="range"]').fill(String(spec.hopRangeFeet));
  await param(/Effect Decay \(%\)/i).locator('input[type="range"]').fill(String(spec.decayPercent));
  await param(/Maximum Range \(feet\)/i).locator('.range-value', { hasText: `${spec.hopRangeFeet} ft` }).waitFor({ state: 'visible', timeout: 5000 });

  await nav.getByRole('button', { name: /Resources$/ }).click();
  const resourceUi = await configureResources(page, spec.ap, spec.mana);

  await nav.getByRole('button', { name: /Review$/ }).click();
  await book(page).locator('.review-spell-preview').waitFor({ state: 'visible', timeout: 10000 });
  const badge = (await book(page).locator('.review-spell-preview .pf-propagation-badge').first().innerText()).trim();
  assert.match(badge, new RegExp(`Chain Effect \\(Nearest\\) - x${spec.extraTargets}, ${spec.hopRangeFeet}ft, ${spec.decayPercent}% decay`));
  const reviewText = await book(page).locator('.step10-review-container').innerText();

  const saveBtn = book(page).locator('.review-actions .save-button').first();
  if (await saveBtn.count()) await saveBtn.click();
  else await book(page).getByRole('button', { name: /Save to Library/i }).first().click();
  const saved = await waitSpellRecord(page, uid, (s, targetName) => s.name === targetName && Boolean(s.authoredDefinitionId), spec.name);
  return { saved, badge, reviewText, resourceUi };
}

async function main() {
  const report = { verdict: 'FAIL', startedAt: new Date().toISOString(), endedAt: null, spell: SPELL, buildDir: BUILD_DIR, steps: [], pageErrors: [], consoleErrors: [], networkRefusals: [] };
  const log = (text) => { console.log(`[b41-chain ${new Date().toISOString()}] ${text}`); };
  const step = async (id, fn) => {
    const entry = { id, passed: false };
    report.steps.push(entry);
    log(id);
    try { entry.details = await fn(); entry.passed = true; saveEvidence('progress.json', report); }
    catch (error) { entry.error = error.stack || String(error); report.failure = { id, error: entry.error }; saveEvidence('progress.json', report); throw error; }
  };

  const host = await startRoomHost({ creatureSpecs: CREATURES });
  report.buildIdentity = typeof host.buildIdentity === 'function' ? host.buildIdentity() : null;
  const launch = { headless: true };
  if (process.env.CHROME_PATH) launch.executablePath = process.env.CHROME_PATH;
  else if (process.env.PW_CHANNEL) launch.channel = process.env.PW_CHANNEL;
  const browser = await chromium.launch(launch);
  const pages = {};
  try {
    for (const [role, uid] of [['gm', 'acct-gm'], ['owner', 'acct-player-b']]) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce', acceptDownloads: true });
      pages[role] = await context.newPage();
      await setupRouteAndErrorHooks(pages[role], uid, report.networkRefusals, report.pageErrors, report.consoleErrors);
    }
    await connectClient(pages.gm, host, 'acct-gm', { isGM: true });
    await connectClient(pages.owner, host, 'acct-player-b', { isGM: false, pcId: 'pcB', character: host.makePcCharacter('ilse', 'Ilse') });

    let saved;
    await step('01 player authors a three-target Chain in the Spell Wizard', async () => {
      const result = await authorChainSpell(pages.owner, 'acct-player-b', SPELL);
      saved = result.saved;
      await pages.owner.screenshot({ path: path.join(EVIDENCE_DIR, '01-wizard-review.png') });
      await closeBook(pages.owner);
      return { badge: result.badge, resourceUi: result.resourceUi };
    });

    await step('02 player exports the spell; GM imports it and admits that exact saved version', async () => {
      // Review-request UI is not in this tree; the ordinary Library Export -> Import -> GM Admit path is.
      const exportedPath = path.join(EVIDENCE_DIR, 'player-exported-library.json');
      await openBook(pages.owner, 'Spell Library');
      const exportBtn = book(pages.owner).getByRole('button', { name: /Export$/ });
      const [download] = await Promise.all([
        pages.owner.waitForEvent('download', { timeout: 15000 }),
        exportBtn.first().click()
      ]);
      await download.saveAs(exportedPath);
      const exported = JSON.parse(fs.readFileSync(exportedPath, 'utf8'));
      assert.ok((exported?.data?.spells || []).some((entry) => entry.name === SPELL.name), 'Exported file holds the Chain spell');
      await closeBook(pages.owner);

      await openBook(pages.gm, 'Spell Library');
      const importBtn = book(pages.gm).getByRole('button', { name: /Import$/ });
      const [chooser] = await Promise.all([
        pages.gm.waitForEvent('filechooser', { timeout: 15000 }),
        importBtn.first().click()
      ]);
      await chooser.setFiles(exportedPath);
      await closeBook(pages.gm);
      await openLibraryCard(pages.gm, SPELL.name);
      const admission = pages.gm.getByRole('region', { name: `Room admission for ${SPELL.name}`, exact: true });
      await admission.waitFor({ state: 'visible', timeout: 15000 });
      await admission.getByRole('button', { name: 'Admit this saved version', exact: true }).click();
      await admission.getByText(/Admission accepted/).first().waitFor({ timeout: 15000 });
      await closeLibraryCard(pages.gm);
      const snap = host.snapshot();
      const admitted = snap.admittedVersions.find((entry) => entry.name === SPELL.name);
      assert.ok(admitted, 'Chain definition admitted');
      assert.equal(admitted.capabilityId, 'authored-chain:v1');
      return { capabilityId: admitted.capabilityId, version: admitted.version, effect: admitted.effect, resourceCost: admitted.resourceCost, hash: admitted.hash };
    });

    const before = host.snapshot();
    let ownerCard;
    await step('03 owner casts: ordered preview, tied target, one roll', async () => {
      const { dialog, rowText } = await openAdmittedAbility(pages.owner, SPELL.name);
      ownerCard = dialog;
      assert.match(rowText, new RegExp(`${SPELL.ap} AP\\s*[,/]?\\s*${SPELL.mana} mana`));
      await selectTargetByName(pages.owner, 'Target Alpha');
      const order = dialog.getByRole('group', { name: 'Chain target order', exact: true });
      await order.waitFor({ state: 'visible', timeout: 15000 });
      assert.match(await order.innerText(), /Exact tie at 10 ft among 2 eligible enemies/);

      await dialog.getByLabel('d6 face 1', { exact: true }).fill(String(SPELL.faces[0]));
      await dialog.getByLabel('d6 face 2', { exact: true }).fill(String(SPELL.faces[1]));
      await dialog.getByRole('button', { name: 'Record physical roll', exact: true }).click();
      const rollText = await dialog.locator('.p9-roll-result').innerText();
      assert.match(rollText, new RegExp(`\\[${SPELL.faces[0]}, ${SPELL.faces[1]}\\] \\+ 4 = ${SPELL.total}`));

      const approve = dialog.getByRole('button', { name: /^Approve one roll, one payment and \d+ ordered targets?$/ });
      await approve.waitFor({ state: 'visible', timeout: 10000 });
      assert.equal(await approve.isDisabled(), true, 'Approve stays disabled until the tied hop is chosen');
      assert.match(await order.innerText(), /Choose a tied target for hop 1 before approving/);

      const tieSelect = dialog.getByLabel(/^Tied target for hop 1/);
      const tieValue = await tieSelect.evaluate((el) => {
        const option = Array.from(el.options).find((o) => (o.textContent || '').includes('Target Gamma'));
        return option ? option.value : '';
      });
      assert.ok(tieValue, 'Target Gamma is offered as a tied target');
      await tieSelect.selectOption(tieValue);
      await approve.waitFor({ state: 'visible', timeout: 10000 });
      await pages.owner.waitForFunction(() => {
        const button = Array.from(document.querySelectorAll('button')).find((b) => /^Approve one roll, one payment and 3 ordered targets$/.test((b.textContent || '').trim()));
        return Boolean(button) && !button.disabled;
      }, null, { timeout: 15000 });
      const preview = await order.innerText();
      assert.match(preview, /Primary: Target Alpha/);
      assert.match(preview, /Hop 1: Target Gamma/);
      assert.match(preview, /Hop 2: Target Beta/);
      assert.match(preview, new RegExp(`proposed ${SPELL.total} if the primary is hit`));
      assert.match(preview, new RegExp(`proposed ${SPELL.hop1} if the primary is hit`));
      assert.match(preview, new RegExp(`proposed ${SPELL.hop2} if the primary is hit`));
      await pages.owner.screenshot({ path: path.join(EVIDENCE_DIR, '03-owner-ordered-preview.png') });
      await approve.click();
      await dialog.getByText(/Awaiting GM/).first().waitFor({ timeout: 15000 });
      const pending = host.snapshot();
      assert.deepEqual(pending.pcB, before.pcB, 'Approval spends nothing');
      assert.equal(pending.totalReceipts, before.totalReceipts, 'Approval records no receipt');
      return { rollText, preview };
    });

    await step('04 GM confirms Hit, rules the tie, settles each target; caster pays once', async () => {
      const gmCard = pages.gm.locator(`article[aria-label="Chain adjudication for ${SPELL.name}"]`).first();
      await gmCard.waitFor({ state: 'visible', timeout: 20000 });
      const header = await gmCard.locator('.p9-gm-card-head h4').innerText();
      assert.match(header, /\[Target Alpha → Target Gamma → Target Beta\]/);
      const confirm = gmCard.getByRole('button', { name: 'Confirm one chain consequence', exact: true });
      assert.equal(await confirm.isDisabled(), true, 'Confirm is disabled before Hit/Miss, tie ruling and adjudication');

      await gmCard.getByRole('radio', { name: /^Hit/ }).check();
      await gmCard.getByRole('checkbox', { name: /I adjudicated/ }).check();
      assert.equal(await confirm.isDisabled(), true, 'Confirm stays disabled while the tie is unruled');
      await gmCard.getByRole('group', { name: /Exact ties/ }).getByRole('radio', { name: /Target Gamma/ }).check();

      for (const name of ['Target Alpha', 'Target Gamma', 'Target Beta']) {
        await gmCard.locator(`input[aria-label="Final damage for ${name}"]`).waitFor({ state: 'visible', timeout: 10000 });
      }
      const verdicts = gmCard.getByLabel(/^Listed defense verdict for/);
      for (let i = 0; i < await verdicts.count(); i += 1) await verdicts.nth(i).selectOption('not-applicable');

      const proposed = { 'Target Alpha': SPELL.total, 'Target Gamma': SPELL.hop1, 'Target Beta': SPELL.hop2 };
      const finals = {};
      for (const name of Object.keys(proposed)) {
        const text = await gmCard.innerText();
        assert.match(text, new RegExp(`Falloff amount for this target: ${proposed[name]}`));
        finals[name] = Number(await gmCard.locator(`input[aria-label="Final damage for ${name}"]`).inputValue());
        assert.ok(Number.isSafeInteger(finals[name]) && finals[name] >= 0, `${name} final defaults to a whole amount`);
      }
      // GM adjudication: the last target gets a ruling that differs from the automated default.
      const adjusted = Math.max(0, finals['Target Beta'] - 1);
      if (adjusted !== finals['Target Beta']) {
        finals['Target Beta'] = adjusted;
        await gmCard.locator('input[aria-label="Final damage for Target Beta"]').fill(String(adjusted));
        await gmCard.locator('input[aria-label="Adjustment reason for Target Beta"]').fill('GM ruling: half cover from the pillar');
      }
      const cardText = await gmCard.innerText();
      assert.match(cardText, /Temporary HP absorbs all of this hit/, 'Gamma temp HP absorbs its whole hit and the chain still continues');
      saveEvidence('04-gm-card.txt', cardText);
      await pages.gm.screenshot({ path: path.join(EVIDENCE_DIR, '04-gm-card.png') });

      assert.equal(await confirm.isDisabled(), false, 'Confirm is available once every explicit choice is made');
      await confirm.click();
      assert.ok(await waitUntil(() => host.snapshot().spellReceipts.length >= 1, 120, 250), 'Chain receipt recorded');
      await ownerCard.getByText(/Accepted · /).first().waitFor({ timeout: 20000 });

      const after = host.snapshot();
      assert.equal(after.pcB.apTotal, before.pcB.apTotal - SPELL.ap, 'Action points paid exactly once');
      assert.equal(after.pcB.manaTotal, before.pcB.manaTotal - SPELL.mana, 'Mana paid exactly once');
      const approvals = new Set(after.spellReceipts.map((receipt) => receipt.approvalId));
      assert.equal(approvals.size, 1, 'One approval, one payment');
      for (const spec of CREATURES) {
        const start = { hp: spec.hp, temp: spec.temp };
        const name = spec.customName;
        const expected = applyDamage(start, finals[name]);
        assert.deepEqual({ hp: after.targets[spec.id].currentHp, temp: after.targets[spec.id].tempHealth }, expected, `${name} HP/temp after ${finals[name]} damage`);
      }
      await pages.owner.screenshot({ path: path.join(EVIDENCE_DIR, '04-owner-accepted.png') });
      return { finals, proposed, pcBBefore: before.pcB, pcBAfter: after.pcB, targets: after.targets, receiptCount: after.spellReceipts.length, lastReceipt: after.lastSpellReceipt };
    });

    await step('05 no page errors', async () => {
      assert.equal(report.pageErrors.length, 0, `Unexpected page errors: ${JSON.stringify(report.pageErrors)}`);
      return { pageErrors: 0, consoleErrors: report.consoleErrors.length };
    });
    report.verdict = 'PASS';
  } catch (error) {
    report.failure = report.failure || { error: error.stack || String(error) };
    for (const [role, page] of Object.entries(pages)) {
      await page.screenshot({ path: path.join(EVIDENCE_DIR, `failure-${role}.png`) }).catch(() => {});
      saveEvidence(`failure-${role}.aria.yml`, await page.locator('body').ariaSnapshot().catch(() => 'unavailable'));
    }
    throw error;
  } finally {
    report.endedAt = new Date().toISOString();
    report.finalSnapshot = host.snapshot();
    saveEvidence('result.json', report);
    await browser.close().catch(() => {});
    await host.stop().catch(() => {});
  }
}

if (require.main === module) main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
