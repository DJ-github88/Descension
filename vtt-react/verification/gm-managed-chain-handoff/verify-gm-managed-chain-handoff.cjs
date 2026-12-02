'use strict';

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

const VTT_ROOT = 'D:\\VTT\\vtt-react';
const ISO_BUILD_DIR = 'D:\\AppData\\Temp\\opencode\\gm-handoff-build-out';
const BUILD_DIR = process.env.VTT_BUILD_DIR || (fs.existsSync(path.join(ISO_BUILD_DIR, 'index.html')) ? ISO_BUILD_DIR : path.join(VTT_ROOT, 'build'));
const SERVER_ROOT = 'D:\\VTT\\server';
const RAILWAY = 'descension-mythrill.up.railway.app';

require(path.join(VTT_ROOT, 'verification/p7/preload.cjs'));
const vreq = require('module').createRequire(path.join(VTT_ROOT, 'package.json'));
const { chromium } = vreq('playwright');
const { createProductionStackServer } = require(path.join(SERVER_ROOT, 'tests/helpers/productionStackServer'));
const actors = require(path.join(SERVER_ROOT, 'services/actorConsequences'));
const authoredAbility = require(path.join(SERVER_ROOT, 'shared/services/authoredAbility'));

const VERIFY_LOG = 'D:\\AppData\\Temp\\opencode\\gm-handoff-verify.log';
try { fs.unlinkSync(VERIFY_LOG); } catch (_) {}
const log = (...args) => {
  const line = `[${new Date().toISOString()}] ${args.map(v => (typeof v === 'string' ? v : JSON.stringify(v))).join(' ')}`;
  try { fs.appendFileSync(VERIFY_LOG, line + '\n'); } catch (_) {}
  process.stdout.write(line + '\n');
};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const clone = value => JSON.parse(JSON.stringify(value));
const ack = (socket, event, payload) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(Error(`ACK timeout ${event}`)), 10000);
  socket.emit(event, payload, reply => {
    clearTimeout(timer);
    resolve(reply);
  });
});

async function until(fn, label, timeout = 30000) {
  const started = Date.now();
  let lastError = null;
  for (;;) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (err) {
      lastError = err;
    }
    if (Date.now() - started > timeout) {
      throw Error(`Timed out waiting for ${label}${lastError ? `: ${lastError.message}` : ''}`);
    }
    await sleep(150);
  }
}

async function joinNormally(browser, host, { uid, charId, charName }) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await ctx.newPage();
  const state = { outbound: [], pageErrors: [], consoleErrors: [] };
  page.on('pageerror', err => state.pageErrors.push(err.message));
  page.on('console', msg => { if (msg.type() === 'error') state.consoleErrors.push(msg.text()); });

  // Keep Socket.IO on local proxied HTTP polling and block all external network access.
  await page.routeWebSocket(/(descension-mythrill\.up\.railway\.app|(localhost|127\.0\.0\.1):3001)/, ws => ws.close());
  await page.route('**/*', async route => {
    const req = route.request();
    const u = new URL(req.url());
    const backendUrl = new URL(host.backend.url());
    const hostOrigin = new URL(host.url).origin;
    if (u.hostname === RAILWAY || ((u.hostname === 'localhost' || u.hostname === '127.0.0.1') && u.port === '3001')) {
      if (u.pathname === '/health') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: { 'access-control-allow-origin': '*' },
          body: JSON.stringify({ status: 'ok' })
        });
      }
      if (req.method() === 'POST' && u.pathname.startsWith('/socket.io/')) {
        const pd = req.postData() || '';
        const events = [...pd.matchAll(/42\d*\["([a-z_]+)"/g)].map(m => m[1]);
        for (const ev of events) state.outbound.push({ at: Date.now(), event: ev });
      }
      const target = `${backendUrl.origin}${u.pathname}${u.search}`;
      try {
        const res = await route.fetch({ url: target });
        const headers = {
          ...res.headers(),
          'access-control-allow-origin': hostOrigin,
          'access-control-allow-credentials': 'true'
        };
        const body = await res.body();
        return await route.fulfill({ status: res.status(), headers, body });
      } catch (_) {
        return route.abort().catch(() => {});
      }
    }
    if (u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com') {
      return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
    }
    if (u.hostname === 'firebaseinstallations.googleapis.com') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          name: 'projects/x/installations/fid',
          fid: 'fid',
          refreshToken: 'r',
          authToken: { token: 't', expiresIn: '604800s' }
        })
      });
    }
    if (/(googleapis\.com|firebaseio\.com|firebaseapp\.com)$/.test(u.hostname)) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    }
    return route.continue();
  });

  await page.goto(`${host.url}/game`);
  await page.locator('.action-slot').first().waitFor({ timeout: 60000 });
  const consent = page.getByRole('dialog', { name: /Analytics.*Privacy Consent/ });
  if (await consent.count()) await consent.getByRole('button', { name: /Decline/i }).click();

  await page.evaluate(async ({ nextUid, nextCharId, nextCharName }) => {
    const chunkKey = Object.keys(window).find(k => k.startsWith('webpackChunk'));
    window[chunkKey].push([[99400 + Math.floor(Math.random() * 1000)], {}, r => { window.__req = r; }]);
    const moduleWith = snippet => {
      const pair = Object.entries(window.__req.m).find(([, fn]) => fn.toString().includes(snippet));
      if (!pair) throw Error(`Missing compiled module: ${snippet}`);
      return window.__req(pair[0]);
    };
    window.__registry = moduleWith('registerStore:');
    window.S = name => window.__registry.getStore(name);
    window.__actors = moduleWith('acceptRecoveredActorSnapshot:');
    window.S('characterStore').setState(s => ({ ...s, currentCharacterId: nextCharId, id: nextCharId, name: nextCharName }));
    window.S('authStore').setState({
      user: { uid: nextUid, email: `${nextUid}@test.local`, displayName: nextCharName, isGuest: false, providerId: 'password', getIdToken: async () => nextUid },
      isAuthenticated: true,
      isLoading: false
    });
    await new Promise(resolve => setTimeout(resolve, 500));
    window.history.pushState({}, '', '/multiplayer');
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, { nextUid: uid, nextCharId: charId, nextCharName: charName });

  await page.evaluate(() => {
    const pair = Object.entries(window.__req.m).find(([, fn]) => fn.toString().includes('using local session tracking'));
    if (pair) {
      const mod = window.__req(pair[0]);
      const svc = Object.values(mod).find(v => v && typeof v === 'object' && typeof v.startSession === 'function');
      if (svc) svc.isConfigured = false;
    }
  });

  try {
    const roomInput = page.getByRole('textbox', { name: 'Room ID:' });
    await roomInput.waitFor({ state: 'visible', timeout: 60000 });
    await roomInput.fill(host.room.id);
  } catch (err) {
    const diag = await page.evaluate(() => ({
      url: window.location.href,
      title: document.title,
      text: (document.body?.innerText || '').slice(0, 600)
    })).catch(() => ({}));
    throw Error(`Lobby missing Room ID for ${uid}: url=${diag.url} pageErrors=${JSON.stringify(state.pageErrors)} consoleErrors=${JSON.stringify(state.consoleErrors)} body=${JSON.stringify(diag.text)} (${err.message})`);
  }
  const enter = page.getByRole('button', { name: /Enter Portal/ });
  await until(() => enter.isEnabled(), `${uid} lobby connected`, 45000);
  await enter.click();
  const cont = page.locator('.unified-continue-btn').or(page.getByRole('button', { name: /^(Continue|Enter|Enter Realm|Continue to Game)/ }));
  for (let i = 0; i < 150; i += 1) {
    if (await cont.count() && await cont.first().isVisible().catch(() => false)) await cont.first().click().catch(() => {});
    if (await page.evaluate(() => window.S('gameStore').getState().isInMultiplayer === true && !!window.S('gameStore').getState().multiplayerRoom?.id)) break;
    await sleep(200);
  }
  await until(() => page.evaluate(() => window.S('gameStore').getState().isInMultiplayer === true && !!window.S('gameStore').getState().multiplayerRoom?.id), `${uid} joined room`, 45000);
  await sleep(2500);
  return { ctx, page, state, uid };
}

async function openCombatTab(page) {
  if (!(await page.locator('.combat-tab-content').isVisible().catch(() => false))) {
    await page.keyboard.press('h');
    await page.getByRole('dialog', { name: 'Community' }).waitFor({ timeout: 15000 });
    const chatBtn = page.getByRole('button', { name: /CHAT/i }).first();
    await chatBtn.hover();
    await chatBtn.click();
    await page.getByRole('button', { name: 'Combat', exact: true }).click();
    await page.locator('.combat-tab-content').waitFor({ state: 'visible', timeout: 10000 });
  }
}

async function dropSpellOnActionSlot(page, slotIndex, spellRecord) {
  const payload = {
    ...spellRecord,
    id: spellRecord.id,
    name: spellRecord.name,
    icon: spellRecord?.typeConfig?.icon || spellRecord?.icon || 'inv_misc_questionmark',
    cooldown: spellRecord.cooldown || 0,
    level: spellRecord.level || 1,
    spellType: spellRecord.spellType || 'ACTION',
    type: 'spell'
  };
  const slot = page.locator('.action-bar-assembly .action-slot').nth(slotIndex);
  await slot.evaluate((el, dataObj) => {
    const data = new DataTransfer();
    data.setData('application/json', JSON.stringify(dataObj));
    const event = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'dataTransfer', { value: data });
    el.dispatchEvent(event);
  }, payload);
  await slot.getByAltText(spellRecord.name, { exact: true }).waitFor({ timeout: 10000 });
}

function buildChainWizardSpell(jumpsCount, name = `${jumpsCount}-Jump Storm Chain`) {
  const propagation = {
    method: 'chain',
    behavior: 'nearest',
    parameters: {
      count: jumpsCount,
      range: 25,
      decay: 20
    }
  };
  const draft = {
    id: `chain-${jumpsCount}-saved-1`,
    name,
    description: `Arcs lightning through ${jumpsCount} jumps; resolved manually when exceeding signed 2-jump scope.`,
    spellType: 'ACTION',
    typeConfig: {
      school: 'storm',
      icon: 'Lightning/Lightning Bolt',
      castTimeType: 'IMMEDIATE',
      tags: []
    },
    targetingConfig: {
      targetingType: 'single',
      rangeType: 'ranged',
      rangeDistance: 40,
      targetRestrictions: ['enemy'],
      maxTargets: 1,
      selectionMethod: 'manual'
    },
    propagation: clone(propagation),
    effectTypes: ['damage'],
    damageConfig: {
      damageType: 'direct',
      elementType: 'storm',
      formula: '2d6+4',
      damageTypes: ['storm'],
      resolution: 'DICE'
    },
    resourceCost: {
      actionPoints: 2,
      mana: 8,
      resourceTypes: ['mana'],
      resourceValues: { mana: 8 }
    }
  };
  return {
    ...clone(draft),
    authoredDefinitionId: randomUUID(),
    authoredDraft: clone(draft)
  };
}

function buildControlSparkBoltSpell() {
  return {
    id: 'arc_spark_bolt',
    name: 'Marrow-Piercing Slug',
    description: 'Weaves a crystallized soul-shard of pure force, discharging a bone-shattering bolt.',
    level: 1,
    spellType: 'ACTION',
    icon: 'Arcane/Ebon Blaze'
  };
}

async function main() {
  assert.ok(fs.existsSync(path.join(BUILD_DIR, 'index.html')), `Missing production build at ${BUILD_DIR}`);

  const backend = createProductionStackServer({ characterOwners: { ilse: 'acct-player' } });
  await backend.start();
  backend.registerAuthToken('acct-gm', 'acct-gm');
  backend.registerAuthToken('acct-player', 'acct-player');
  for (const ev of ['actor_manual_ruling', 'actor_snapshot', 'actor_bind', 'actor_spell_approve', 'actor_consequence', 'actor_authored_admit', 'combat_log']) {
    backend.setEventLimits(ev, { maxPerMinute: 2000, maxPerSecond: 200 });
  }

  const seed = backend.connect({ token: 'acct-gm' });
  await new Promise(resolve => seed.once('connect', resolve));
  const room = await backend.seedRoom(seed.id, { gmUserId: 'acct-gm', gmName: 'GM' });

  const creatureList = JSON.parse(fs.readFileSync(path.join(VTT_ROOT, 'public/data/creatures.json'), 'utf8'));
  const baseCreature = clone(creatureList.find(c => c.id === 'grimmstalk') || creatureList[0]);
  const map = room.gameState.maps.default;
  map.gridSettings = { ...(map.gridSettings || {}), gridType: 'square', gridSize: 50, gridOffsetX: 0, gridOffsetY: 0, viewMode: '2d' };
  map.viewMode = '2d';
  map.dynamicFogEnabled = false;
  map.respectLineOfSight = false;

  const creature = (id, name, hp, temp, max, x, y) => ({
    id,
    creatureId: baseCreature.id,
    name,
    mapId: 'default',
    stats: { ...(clone(baseCreature.stats || {})), maxHp: max, armor: 12 },
    position: { x, y },
    state: {
      customName: name,
      currentHp: hp,
      tempHealth: temp,
      currentMana: 0,
      tempMana: 0,
      currentActionPoints: 2,
      tempActionPoints: 0,
      maxHp: max,
      maxMana: 10,
      maxAP: 4,
      conditions: [],
      hiddenFromPlayers: false,
      isHidden: false
    }
  });

  map.tokens.g1 = creature('g1', 'Ash Goblin', 25, 2, 25, 225, 125);
  map.tokens.g2 = creature('g2', 'Ash Goblin', 18, 0, 18, 325, 125);
  map.tokens.a1 = creature('a1', 'Lantern Ward', 15, 0, 30, 275, 225);
  map.characterTokens.pc1 = {
    id: 'pc1',
    mapId: 'default',
    ownerUserId: 'acct-player',
    playerId: 'acct-player',
    name: 'Ilse',
    position: { x: 125, y: 125 },
    character: {
      id: 'ilse',
      name: 'Ilse',
      class: 'Arcanoneer',
      level: 3,
      stats: { strength: 10, agility: 12, constitution: 10, intelligence: 16, spirit: 10, charisma: 10 },
      classResource: { type: 'elementalSpheres', spheres: ['arcane', 'arcane', 'ember'], current: 3, max: 12 },
      health: { current: 24, max: 40 },
      mana: { current: 10, max: 30 },
      actionPoints: { current: 4, max: 5 },
      tempHealth: 0,
      tempMana: 3,
      tempActionPoints: 1
    },
    state: {
      conditions: [],
      classPayment: {
        version: 1,
        domain: 'elementalSpheres',
        value: { type: 'elementalSpheres', spheres: ['arcane', 'arcane', 'ember'] }
      }
    }
  };
  room.gameState.tokens = clone(map.tokens);
  room.gameState.characterTokens = clone(map.characterTokens);

  const refs = {};
  for (const id of ['g1', 'g2', 'a1']) {
    refs[id] = (await ack(seed, 'actor_bind', {
      roomId: room.id,
      ref: { kind: 'creature', roomId: room.id, mapId: 'default', tokenId: id },
      snapshotHash: actors.hash(map.tokens[id])
    })).ref;
  }
  refs.pc1 = (await ack(seed, 'actor_bind', {
    roomId: room.id,
    ref: { kind: 'character', roomId: room.id, mapId: 'default', tokenId: 'pc1', ownerUid: 'acct-player', characterId: 'ilse' },
    snapshotHash: actors.hash(map.characterTokens.pc1)
  })).ref;
  for (const [k, v] of Object.entries(refs)) assert.ok(v && v.instanceId, `bound ${k}`);

  // ── 1. Signed Chain automation scope remains capped at 2 jumps ─────────────
  const chain2 = buildChainWizardSpell(2, 'Two-Jump Signed Chain');
  const chain4 = buildChainWizardSpell(4, 'Four-Jump Storm Chain');
  const compiled2 = authoredAbility.definitionFromWizard(clone(chain2), { roomId: room.id, definitionVersion: 1, classId: 'arcanoneer' });
  const compiled4 = authoredAbility.definitionFromWizard(clone(chain4), { roomId: room.id, definitionVersion: 1, classId: 'arcanoneer' });
  assert.equal(compiled2.ok, true, `2-jump Chain still compiles: ${compiled2.reason || ''}`);
  assert.equal(compiled2.definition.capability, 'authored-chain:v1');
  assert.equal(compiled4.ok, false, '4-jump Chain fails closed');
  assert.match(compiled4.reason || '', /Chain runs up to 2/i);

  const admit4 = await ack(seed, 'actor_authored_admit', { roomId: room.id, spell: chain4 });
  assert.notEqual(admit4?.ok, true, 'Server refuses admitting 4-jump Chain');
  log('1. Signed Chain scope verified (2-jump compiles, 4-jump refused)');
  seed.disconnect();

  const srv = () => {
    const pcToken = actors.locate(room, refs.pc1).token;
    const pc = pcToken.character;
    const g1 = actors.locate(room, refs.g1).token.state;
    const g2 = actors.locate(room, refs.g2).token.state;
    const a1 = actors.locate(room, refs.a1).token.state;
    return {
      receipts: actors.ledger(room).receipts.length,
      pc: {
        ap: pc.actionPoints.current,
        tempAp: pc.tempActionPoints,
        mana: pc.mana.current,
        tempMana: pc.tempMana,
        hp: pc.health.current,
        spheres: [...(pcToken.state?.classPayment?.value?.spheres || [])]
      },
      g1: { hp: g1.currentHp, temp: g1.tempHealth },
      g2: { hp: g2.currentHp, temp: g2.tempHealth },
      a1: { hp: a1.currentHp, temp: a1.tempHealth }
    };
  };

  const mime = {
    '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
    '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2',
    '.mp3': 'audio/mpeg', '.webp': 'image/webp'
  };
  const PUBLIC_DIR = path.join(VTT_ROOT, 'public');
  const server = http.createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const url = new URL(req.url, 'http://localhost');
    const rel = '.' + decodeURIComponent(url.pathname);
    let file = path.resolve(BUILD_DIR, rel);
    if (!file.startsWith(BUILD_DIR + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      const pubFile = path.resolve(PUBLIC_DIR, rel);
      if (pubFile.startsWith(PUBLIC_DIR + path.sep) && fs.existsSync(pubFile) && !fs.statSync(pubFile).isDirectory()) {
        file = pubFile;
      } else {
        file = path.join(BUILD_DIR, 'index.html');
      }
    }
    res.setHeader('Content-Type', mime[path.extname(file)] || 'application/octet-stream');
    fs.createReadStream(file).pipe(res);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const host = { backend, room, url: `http://127.0.0.1:${server.address().port}` };

  const browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
  let gm;
  let player;

  try {
    gm = await joinNormally(browser, host, { uid: 'acct-gm', charId: 'gm-char', charName: 'GM' });
    player = await joinNormally(browser, host, { uid: 'acct-player', charId: 'ilse', charName: 'Ilse' });

    await player.page.evaluate(async () => {
      await window.__actors.refreshActorSnapshot();
      window.S('characterStore').setState({
        currentCharacterId: 'ilse',
        id: 'ilse',
        name: 'Ilse',
        class: 'Arcanoneer',
        level: 3,
        stats: { strength: 10, agility: 12, constitution: 10, intelligence: 16, spirit: 10, charisma: 10 },
        classResource: { type: 'elementalSpheres', spheres: ['arcane', 'arcane', 'ember'], current: 3, max: 12 },
        health: { current: 24, max: 40 },
        mana: { current: 10, max: 30 },
        actionPoints: { current: 4, max: 5 }
      });
      const tok = window.S('characterTokenStore').getState().characterTokens.find(t => t.id === 'pc1');
      const c = tok?.state?.actorContract;
      const ref = c ? { kind: c.kind, roomId: c.roomId, mapId: c.mapId, tokenId: c.tokenId, instanceId: c.instanceId, ownerUid: c.ownerUid, characterId: c.characterId } : null;
      if (ref) window.__actors.selectOwnerAttachment(ref);
    });
    await gm.page.evaluate(() => window.__actors.refreshActorSnapshot());
    await until(async () => (await player.page.locator('.creature-token').count()) >= 3, 'creature tokens rendered on player map', 15000);

    // Seed both spells into player's Action Bar slots 0 (4-jump Chain) and 1 (arc_spark_bolt control).
    const controlSpell = buildControlSparkBoltSpell();
    await dropSpellOnActionSlot(player.page, 0, chain4);
    await dropSpellOnActionSlot(player.page, 1, controlSpell);

    // ── 2. Player triggers 4-jump Chain from normal Action Bar entry point ─
    const seedState = srv();
    log('seedState before manual notice', seedState);
    await player.page.locator('.action-bar-assembly .action-slot').nth(0).click();
    const confirmDlg = player.page.locator('.spell-cast-confirmation-dialog');
    await confirmDlg.waitFor({ state: 'visible', timeout: 10000 });
    assert.equal(await player.page.getByRole('dialog', { name: 'Supported spell cast' }).count(), 0, '4-jump Chain must not enter P9');

    const draftBox = confirmDlg.locator('[data-testid="manual-spell-draft-summary"]');
    await draftBox.waitFor({ state: 'visible', timeout: 5000 });
    const draftBoxText = await draftBox.innerText();
    for (const token of ['40 ft', '4 jumps', '25 ft', 'nearest', '20%', '2d6+4', '2 AP', '8 Mana']) {
      assert.ok(draftBoxText.includes(token), `Player draft summary missing "${token}": ${draftBoxText}`);
    }

    await confirmDlg.getByRole('button', { name: 'Post manual notice', exact: true }).click();
    await confirmDlg.waitFor({ state: 'detached', timeout: 10000 }).catch(() => {});

    assert.deepEqual(srv(), seedState, 'Posting manual notice spends zero resources on server');
    assert.equal(await player.page.getByRole('button', { name: 'Record ruling' }).count(), 0, 'Player never sees Record ruling');
    log('2. Player-to-GM 4-jump Chain handoff verified with zero spend');

    // ── 3. GM HUD queue + CombatTab + Cancel + Confirm + Result history ─────
    const gmQueue = gm.page.locator('section[aria-label="GM manual ruling queue"]');
    await gmQueue.waitFor({ state: 'visible', timeout: 15000 });
    const gmQueueText = await gmQueue.innerText();
    for (const token of ['Four-Jump Storm Chain', '40 ft', '4 jumps', '25 ft', '20%', '2d6+4', '2 AP', '8 Mana']) {
      assert.ok(gmQueueText.includes(token), `GM HUD queue missing "${token}": ${gmQueueText}`);
    }

    await openCombatTab(gm.page);
    const chainRow = gm.page.locator('.combat-tab-content .chat-message').filter({ hasText: 'Four-Jump Storm Chain' }).first();
    await chainRow.waitFor({ state: 'visible', timeout: 10000 });
    assert.ok((await chainRow.innerText()).includes('4 jumps'), 'CombatTab row includes inline draft');

    // Open via HUD queue Record ruling, check portal uniqueness, draft preservation, prefills, and Cancel
    await gmQueue.getByRole('button', { name: 'Record ruling', exact: true }).first().click();
    const rulingDialogs = gm.page.getByRole('dialog', { name: 'Record GM ruling' });
    await rulingDialogs.first().waitFor({ state: 'visible', timeout: 10000 });
    assert.equal(await rulingDialogs.count(), 1, 'Single-mount Record GM ruling dialog');
    const dlg = rulingDialogs.first();

    const submittedDraft = await dlg.locator('dl[aria-label="Submitted spell draft"]').innerText();
    for (const token of ['40 ft', '4 jumps', '25 ft', '20%', '2d6+4', '2 AP', '8 Mana']) {
      assert.ok(submittedDraft.includes(token), `GM dialog draft missing "${token}": ${submittedDraft}`);
    }
    assert.equal(await dlg.getByLabel('AP cost', { exact: true }).inputValue(), '2');
    assert.equal(await dlg.getByLabel('Mana cost', { exact: true }).inputValue(), '8');
    assert.equal(await dlg.getByLabel('Effect type', { exact: true }).inputValue(), 'damage');
    assert.equal(await dlg.getByLabel('Target', { exact: true }).inputValue(), '');
    assert.equal(await dlg.getByLabel('Result amount', { exact: true }).inputValue(), '');

    await dlg.getByRole('button', { name: 'Cancel', exact: true }).click();
    await dlg.waitFor({ state: 'detached', timeout: 5000 });
    assert.equal(gm.state.outbound.filter(o => o.event === 'actor_manual_ruling').length, 0, 'Cancel emits 0 actor_manual_ruling');
    assert.deepEqual(srv(), seedState, 'Cancel leaves server untouched');
    assert.ok(await chainRow.getByRole('button', { name: 'Record ruling', exact: true }).isVisible(), 'Record ruling stays available after Cancel');

    // Open again via CombatTab row, choose g1, enter 11 damage, and Confirm ruling
    await chainRow.getByRole('button', { name: 'Record ruling', exact: true }).click();
    await dlg.waitFor({ state: 'visible', timeout: 5000 });

    const casterSel = dlg.getByLabel('Caster', { exact: true });
    const casterOpt = await casterSel.locator('option').filter({ hasText: 'Ilse' }).first().getAttribute('value');
    await casterSel.selectOption(casterOpt);

    const targetSel = dlg.getByLabel('Target', { exact: true });
    const targetOpt = await targetSel.locator('option').filter({ hasText: 'g1' }).first().getAttribute('value');
    await targetSel.selectOption(targetOpt);

    await dlg.getByLabel('Result amount', { exact: true }).fill('11');
    await dlg.getByLabel('GM note', { exact: true }).fill('Four-jump storm chain resolved at table');
    await dlg.getByRole('button', { name: 'Confirm ruling', exact: true }).click();
    await dlg.waitFor({ state: 'detached', timeout: 15000 });
    log('3a. GM Confirm ruling submitted');

    await until(() => srv().receipts === 1, '1 manual ruling receipt committed', 15000);
    const afterManual = srv();
    log('afterManual state', afterManual);
    assert.deepEqual({
      ap: afterManual.pc.ap,
      tempAp: afterManual.pc.tempAp,
      mana: afterManual.pc.mana,
      tempMana: afterManual.pc.tempMana,
      hp: afterManual.pc.hp
    }, {
      ap: 3,
      tempAp: 0,
      mana: 5,
      tempMana: 0,
      hp: 24
    }, `Temp-first 2 AP (1 temp + 1 current) and 8 Mana (3 temp + 5 current) deducted (actual=${JSON.stringify(afterManual.pc)}, seed=${JSON.stringify(seedState.pc)})`);
    assert.deepEqual(afterManual.g1, { hp: 16, temp: 0 }, 'Temp-first 11 damage (2 temp + 9 current) on g1');
    assert.deepEqual(afterManual.g2, { hp: 18, temp: 0 }, 'g2 untouched');
    assert.deepEqual(afterManual.a1, { hp: 15, temp: 0 }, 'a1 untouched');

    await until(async () => (await chainRow.innerText()).includes('Ruling recorded'), 'CombatTab shows Ruling recorded', 10000);
    await until(async () => (await gmQueue.count()) === 0 || !(await gmQueue.innerText()).includes('Four-Jump Storm Chain'), 'HUD queue clears recorded item', 10000);
    await gm.page.locator('.combat-tab-content .chat-message').filter({ hasText: 'GM Ruling' }).first().waitFor({ state: 'visible', timeout: 10000 });

    for (const p of [gm.page, player.page]) {
      const hist = p.locator('details.arn-history');
      await hist.waitFor({ state: 'visible', timeout: 10000 });
      await until(async () => (await hist.locator('summary').innerText()).includes('Result history (1)'), 'Result history (1) visible', 10000);
      await hist.locator('summary').click();
      const itemsText = await hist.locator('ol').innerText();
      assert.ok(itemsText.includes('GM ruling'), `Missing "GM ruling" in Result history: ${itemsText}`);
      assert.ok(itemsText.includes('Four-Jump Storm Chain'), `Missing spell name in Result history: ${itemsText}`);
      assert.ok(itemsText.includes('Ash Goblin'), `Missing target name in Result history: ${itemsText}`);
      assert.ok(itemsText.includes('11'), `Missing result amount in Result history: ${itemsText}`);
    }
    log('3. GM Cancel + Confirm manual ruling and Result history (1) verified');

    // ── 4. Control — Ordinary supported spell (arc_spark_bolt) via P9 ───────
    await player.page.locator('.action-bar-assembly .action-slot').nth(1).click();
    assert.equal(await confirmDlg.count(), 0, 'Ordinary arc_spark_bolt skips SpellCastConfirmation');
    const ownerDlg = player.page.getByRole('dialog', { name: 'Supported spell cast' });
    await ownerDlg.waitFor({ state: 'visible', timeout: 10000 });

    const p9TargetSelect = ownerDlg.locator('select').filter({ has: player.page.locator('option', { hasText: 'g1' }) }).first();
    const p9G1Value = await p9TargetSelect.locator('option').filter({ hasText: 'g1' }).first().getAttribute('value');
    assert.ok(p9G1Value, 'Ash Goblin g1 selectable in P9 OwnerPanel');
    await p9TargetSelect.selectOption(p9G1Value);

    await ownerDlg.getByRole('button', { name: /Roll 1d8 once/i }).click();
    const rollText = await ownerDlg.locator('.p9-roll-result').innerText();
    const rolledMatch = rollText.match(/=\s*(\d+)/);
    assert.ok(rolledMatch, `Parsed rolled total from "${rollText}"`);
    const rolledTotal = Number(rolledMatch[1]);

    await ownerDlg.getByRole('button', { name: 'Approve price and send to GM', exact: true }).click();
    await ownerDlg.locator('.p9-status').waitFor({ state: 'visible', timeout: 10000 });

    const gmP9 = gm.page.locator('section[aria-label="Spell adjudication"]');
    const sparkCard = gmP9.locator('article.p9-gm-card').filter({ hasText: 'Marrow-Piercing Slug' }).first();
    await sparkCard.waitFor({ state: 'visible', timeout: 15000 });

    await sparkCard.getByLabel('I adjudicated legality, range, defense and mitigation', { exact: true }).check();
    const verdictSel = sparkCard.getByLabel('Listed defense verdict', { exact: true });
    if (await verdictSel.count()) {
      await verdictSel.selectOption('not-applicable');
    }
    const finalInput = sparkCard.getByLabel(/Final damage/i);
    const currentFinal = await finalInput.inputValue();
    const finalDamage = currentFinal === '' ? rolledTotal : Number(currentFinal);
    if (currentFinal === '') {
      await finalInput.fill(String(finalDamage));
    }

    await sparkCard.getByRole('button', { name: 'Accept one consequence', exact: true }).click();
    await until(() => {
      const list = actors.ledger(room).receipts;
      return list.some(r => r.approval?.spell?.name === 'Marrow-Piercing Slug' || r.adjudication?.chosenResult?.includes('Marrow-Piercing Slug'));
    }, 'arc_spark_bolt P9 receipt committed', 15000);

    const afterControl = srv();
    log('afterControl state', afterControl);
    assert.deepEqual(afterControl.pc, {
      ap: 2,
      tempAp: 0,
      mana: 1,
      tempMana: 0,
      hp: 24,
      spheres: ['ember']
    }, `arc_spark_bolt paid 1 AP, 4 Mana, and 2 arcane spheres (actual=${JSON.stringify(afterControl.pc)})`);
    assert.equal(afterControl.g1.hp, Math.max(0, 16 - finalDamage), 'arc_spark_bolt damaged g1');

    for (const p of [gm.page, player.page]) {
      const hist = p.locator('details.arn-history');
      await until(async () => {
        const text = await hist.locator('ol').innerText().catch(() => '');
        return text.includes('Four-Jump Storm Chain') && text.includes('Marrow-Piercing Slug');
      }, 'Result history displays both manual ruling and control spell', 15000);
      const summaryText = await hist.locator('summary').innerText();
      const listText = await hist.locator('ol').innerText();
      assert.match(summaryText, /Result history \(\d+\)/);
      assert.ok(listText.includes('Four-Jump Storm Chain'), 'Result history retains GM manual ruling');
      assert.ok(listText.includes('Marrow-Piercing Slug'), 'Result history contains ordinary control spell');
    }
    log('4. Ordinary supported arc_spark_bolt P9 control flow and Result history (2) verified');

    assert.deepEqual(gm.state.pageErrors, [], `GM pageerrors: ${gm.state.pageErrors.join('; ')}`);
    assert.deepEqual(player.state.pageErrors, [], `Player pageerrors: ${player.state.pageErrors.join('; ')}`);
    log('RESULT PASS');
  } finally {
    if (gm) await gm.ctx.close().catch(() => {});
    if (player) await player.ctx.close().catch(() => {});
    await browser.close().catch(() => {});
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    await Promise.race([
      new Promise(resolve => server.close(resolve)),
      sleep(3000)
    ]);
    await Promise.race([backend.stop(), sleep(3000)]);
  }
}

main()
  .then(() => {
    process.exit(0);
  })
  .catch(err => {
    const msg = err?.stack || err?.message || String(err);
    try { fs.appendFileSync(VERIFY_LOG, `RESULT FAIL ${msg}\n`); } catch (_) {}
    console.error('RESULT FAIL', err);
    process.exit(1);
  });
