'use strict';
/* global window, document */

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const { httpGetBuffer, withTimeout, killProcessTree, resolveBrowserPid } = require('./runtime-and-cleanup.cjs');
const creatureRecipe = require('./creature-recipe.cjs');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clone = (v) => JSON.parse(JSON.stringify(v));
const uuid = () => crypto.randomUUID();
const once = (s, e) => new Promise((r) => s.once(e, r));
const ack = (s, e, d) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error(`ACK timeout: ${e}`)), 15000);
  s.emit(e, d, (res) => { clearTimeout(t); resolve(res); });
});

async function waitUntil(fn, timeout = 15000, msg = 'condition') {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const val = await fn();
    if (val) return val;
    await sleep(100);
  }
  throw new Error(`Timed out waiting for ${msg} after ${timeout}ms`);
}

async function clickNormal(locator, counter) {
  await locator.waitFor({ state: 'visible', timeout: 15000 });
  await locator.scrollIntoViewIfNeeded();
  await locator.click();
  if (counter) counter.count += 1;
}

async function activateButton(locator) {
  await locator.waitFor({ state: 'visible', timeout: 15000 });
  await locator.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' })).catch(() => {});
  await locator.focus();
  await locator.press('Enter');
}

function loadStageServerModules(stageRoot, repoRoot) {
  // Isolate external test runs from workspace dotenv/cloud credentials.
  if (!Module._x04DotenvBlocked) {
    Module._x04DotenvBlocked = true;
    const origLoad = Module._load;
    Module._load = function patchedLoad(request) {
      if (request === 'dotenv') return { config: () => ({ parsed: {} }) };
      return origLoad.apply(this, arguments);
    };
    for (const key of Object.keys(process.env)) {
      if (/^(GOOGLE_|FIREBASE_SERVICE_ACCOUNT|FIREBASE_PRIVATE_KEY|FIREBASE_CLIENT_EMAIL)/.test(key)) {
        delete process.env[key];
      }
    }
  }
  if (!Module._x04PathsPatched) {
    Module._x04PathsPatched = true;
    const extraPaths = [
      path.join(repoRoot, 'server', 'node_modules'),
      path.join(repoRoot, 'vtt-react', 'node_modules')
    ];
    const origNodeModulePaths = Module._nodeModulePaths;
    Module._nodeModulePaths = function patchedNodeModulePaths(from) {
      const paths = origNodeModulePaths.call(this, from);
      for (const p of extraPaths) {
        if (!paths.includes(p)) paths.push(p);
      }
      return paths;
    };
  }
  process.env.NODE_ENV = 'test';

  const serverRoot = path.join(stageRoot, 'server');
  return {
    serverRoot,
    createProductionStackServer: require(path.join(serverRoot, 'tests', 'helpers', 'productionStackServer')).createProductionStackServer,
    FirebaseBatchWriter: require(path.join(serverRoot, 'services', 'syncService')).FirebaseBatchWriter,
    roomCheckpoint: require(path.join(serverRoot, 'services', 'roomCheckpoint')),
    projection: require(path.join(serverRoot, 'services', 'actorProjection')),
    actors: require(path.join(serverRoot, 'services', 'actorConsequences')),
    relationships: require(path.join(serverRoot, 'services', 'actorRelationships')),
    definitions: require(path.join(serverRoot, 'services', 'installedDefinitionRegistry')),
    authoredAbility: require(path.join(serverRoot, 'shared', 'services', 'authoredAbility'))
  };
}

function makeRoomFixtures() {
  const gridSettings = { gridType: 'square', gridSize: 50, feetPerTile: 5, gridOffsetX: 0, gridOffsetY: 0 };
  const kaelChar = {
    id: 'char-kael',
    name: 'Kael',
    class: 'Arcanoneer',
    race: 'Human',
    level: 5,
    stats: { strength: 16, agility: 16, constitution: 14, intelligence: 16, spirit: 14, charisma: 12 },
    health: { current: 40, max: 40 },
    mana: { current: 15, max: 15 },
    actionPoints: { current: 4, max: 4 },
    tempHealth: 0,
    tempMana: 0,
    tempActionPoints: 0,
    movementSpeed: 30,
    speed: 30,
    equipment: {
      mainHand: {
        id: 'item-kael-sword',
        name: 'Ashforged Longsword',
        type: 'weapon',
        subtype: 'sword',
        weaponType: 'sword',
        discipline: 'sword',
        weaponStats: { baseDamage: { diceCount: 1, diceType: 'd8', damageType: 'slicing' } }
      }
    },
    classResource: { type: 'elementalSpheres', spheres: ['arcane', 'arcane', 'rime', 'ember'] },
    class_spells: { known_spells: [] }
  };

  const bramChar = {
    id: 'char-bram',
    name: 'Bram',
    class: 'Martyr',
    race: 'Human',
    level: 5,
    stats: { strength: 12, agility: 10, constitution: 14, intelligence: 12, spirit: 14, charisma: 12 },
    health: { current: 26, max: 30 },
    mana: { current: 10, max: 10 },
    actionPoints: { current: 4, max: 4 },
    tempHealth: 0,
    tempMana: 0,
    tempActionPoints: 0,
    movementSpeed: 30,
    speed: 30,
    equipment: {
      offHand: { id: 'item-bram-bulwark', name: 'Oaken Bulwark', type: 'shield', subtype: 'SHIELD', durability: 'd8', maxDurability: 'd8' }
    },
    class_spells: { known_spells: [] }
  };

  const ashclawTok = {
    id: 'enemy-ashclaw',
    creatureId: 'gm-only-ashclaw-marauder',
    name: 'Ashclaw Marauder',
    size: 'medium',
    position: { x: 225, y: 125 },
    gridPosition: { col: 4, row: 2 },
    stats: { maxHp: 60, maxMana: 0, maxAP: 6, maxActionPoints: 6, agility: 12, speed: 30, gmNotes: 'PRIVATE_GM_NOTE_ASHCLAW' },
    state: {
      customName: 'Ashclaw Marauder',
      currentHp: 60,
      maxHp: 60,
      currentMana: 0,
      currentActionPoints: 6,
      tempHealth: 0,
      tempMana: 0,
      tempActionPoints: 0,
      hiddenFromPlayers: false,
      conditions: []
    }
  };

  const veiledTok = {
    id: 'enemy-veiled',
    creatureId: 'gm-only-veiled-lurker',
    name: 'Veiled Lurker',
    size: 'medium',
    position: { x: 325, y: 175 },
    gridPosition: { col: 6, row: 3 },
    isHidden: true,
    stats: { maxHp: 35, maxMana: 0, maxAP: 4, maxActionPoints: 4, agility: 14, speed: 30, gmNotes: 'PRIVATE_GM_NOTE_VEILED' },
    state: {
      customName: 'Veiled Lurker',
      currentHp: 35,
      maxHp: 35,
      currentMana: 0,
      currentActionPoints: 4,
      tempHealth: 0,
      hiddenFromPlayers: true,
      isHidden: true,
      conditions: []
    }
  };

  return { gridSettings, kaelChar, bramChar, ashclawTok, veiledTok };
}

async function seedPlaytestRoom(mods, { includeBram = true, roomPrefix = 'x04-playtest' } = {}) {
  const { createProductionStackServer, FirebaseBatchWriter, roomCheckpoint, projection, actors, relationships } = mods;
  const { gridSettings, kaelChar, bramChar, ashclawTok, veiledTok } = makeRoomFixtures();

  const characterOwners = { 'char-kael': 'app-owner' };
  const members = ['app-gm', 'app-owner'];
  if (includeBram) {
    characterOwners['char-bram'] = 'app-ally';
    members.push('app-ally');
  }

  const writer = new FirebaseBatchWriter(60000, 50, {
    shouldPersist: () => true,
    persist: async () => ({ outcome: 'confirmed' })
  });
  const backend = createProductionStackServer({
    debounceMs: 40,
    characterOwners,
    firebaseBatchWriter: writer
  });
  await backend.start();
  for (const uid of members) backend.registerAuthToken(uid, uid);
  for (const ev of [
    'actor_bind', 'actor_snapshot', 'actor_consequence', 'actor_authored_admit',
    'actor_authored_review_request', 'actor_authored_review_list', 'actor_authored_review_decide',
    'actor_spell_approve', 'actor_spell_withdraw', 'actor_spell_decline', 'actor_spell_list', 'actor_spell_prepare_creature',
    'actor_authored_list', 'actor_authored_revoke', 'token_created',
    'actor_block_offer', 'actor_block_approve', 'actor_block_withdraw', 'actor_block_decline',
    'actor_block_list', 'actor_blocking_view', 'actor_relationship_set', 'actor_relationship_list',
    'actor_trigger_list', 'actor_placed_effect_list', 'actor_placed_effect_place',
    'actor_placed_effect_reveal', 'actor_placed_effect_remove', 'token_moved', 'character_moved',
    'combat_started', 'combat_ended', 'combat_turn_changed',
    'actor_turn_boundary', 'join_room', 'request_full_sync'
  ]) {
    backend.setEventLimits(ev, { maxPerMinute: 25000, maxPerSecond: 25000 });
  }

  const roomId = `${roomPrefix}-${Date.now()}`;
  const mapId = 'x04-hall';
  const gmSock = backend.connect({ token: 'app-gm' });
  await once(gmSock, 'connect');
  await backend.seedRoom(gmSock.id, {
    persistentRoomId: roomId,
    gmUserId: 'app-gm',
    members,
    name: 'X04 Playtest Hall',
    gmName: 'GM'
  });

  const live = () => backend.rooms.get(roomId);
  const room = live();
  room.gameState.gridType = 'square';
  room.gameState.gridSize = 50;
  room.gameState.feetPerTile = 5;
  room.gameState.gridSettings = clone(gridSettings);

  const hall = {
    ...clone(room.gameState.maps.default),
    id: mapId,
    name: 'X04 Playtest Hall',
    gridType: 'square',
    gridSize: 50,
    feetPerTile: 5,
    gridOffsetX: 0,
    gridOffsetY: 0,
    gridSettings: clone(gridSettings),
    tokens: {},
    creatures: {},
    characterTokens: {}
  };
  room.gameState.maps[mapId] = hall;
  room.gameState.defaultMapId = mapId;

  const pcKaelTok = {
    id: 'pc-kael', characterId: kaelChar.id, name: kaelChar.name, ownerUserId: 'app-owner', isPlayerToken: true,
    mapId, position: { x: 125, y: 125 }, size: 'medium', character: clone(kaelChar), state: { conditions: [] }
  };
  hall.characterTokens[pcKaelTok.id] = pcKaelTok;

  let pcBramTok = null;
  if (includeBram) {
    pcBramTok = {
      id: 'pc-bram', characterId: bramChar.id, name: bramChar.name, ownerUserId: 'app-ally', isPlayerToken: true,
      mapId, position: { x: 125, y: 175 }, size: 'medium', character: clone(bramChar), state: { conditions: [] }
    };
    hall.characterTokens[pcBramTok.id] = pcBramTok;
  }

  const ashTok = { ...clone(ashclawTok), mapId };
  const veilTok = { ...clone(veiledTok), mapId };
  hall.tokens[ashTok.id] = ashTok;
  hall.tokens[veilTok.id] = veilTok;

  const preMirrors = roomCheckpoint.deriveRootMirrors(room.gameState.maps);
  room.gameState.tokens = preMirrors.tokens;
  room.gameState.characterTokens = preMirrors.characterTokens;

  const bindPc = async (tok, ownerUid, charId) => {
    const r = await ack(gmSock, 'actor_bind', {
      roomId, ref: { kind: 'character', roomId, mapId, tokenId: tok.id, ownerUid, characterId: charId }, snapshotHash: actors.hash(tok)
    });
    assert.equal(r?.success, true, JSON.stringify(r));
    return r.ref;
  };
  const bindCreature = async (tok) => {
    const r = await ack(gmSock, 'actor_bind', {
      roomId, ref: { kind: 'creature', roomId, mapId, tokenId: tok.id }, snapshotHash: actors.hash(tok)
    });
    assert.equal(r?.success, true, JSON.stringify(r));
    return r.ref;
  };

  const kaelRef = await bindPc(pcKaelTok, 'app-owner', kaelChar.id);
  const bramRef = includeBram ? await bindPc(pcBramTok, 'app-ally', bramChar.id) : null;
  const ashclawRef = await bindCreature(ashTok);
  await bindCreature(veilTok);

  const setRel = async (a, b, value) => {
    const r = await ack(gmSock, 'actor_relationship_set', {
      version: 1, roomId, commandId: uuid(), actionEpoch: actors.epoch(live()),
      baseCommitSequence: actors.ledger(live()).commitSequence, pairs: [{ a, b }], value,
      expectedRelationshipRevision: relationships.revision(live())
    });
    assert.equal(r?.success, true, JSON.stringify(r));
  };
  await setRel(kaelRef, ashclawRef, 'enemy');
  if (bramRef) {
    await setRel(bramRef, ashclawRef, 'enemy');
    await setRel(kaelRef, bramRef, 'ally');
    await setRel(bramRef, kaelRef, 'ally');
  }

  const mirrors = roomCheckpoint.deriveRootMirrors(room.gameState.maps);
  room.gameState.tokens = mirrors.tokens;
  room.gameState.characterTokens = mirrors.characterTokens;
  projection.advance(room, room.gameState);
  writer.queueWrite(roomId, room.gameState, true);
  await writer.flush(roomId);

  const snapServer = () => {
    const r = live();
    const k = actors.locate(r, kaelRef).token;
    const a = actors.locate(r, ashclawRef).token;
    const b = bramRef ? actors.locate(r, bramRef).token : null;
    return {
      kael: {
        hp: k.character.health.current,
        maxHp: k.character.health.max,
        ap: k.character.actionPoints.current,
        maxAp: k.character.actionPoints.max,
        mana: k.character.mana.current,
        maxMana: k.character.mana.max
      },
      bram: b ? {
        hp: b.character.health.current,
        maxHp: b.character.health.max,
        ap: b.character.actionPoints.current,
        maxAp: b.character.actionPoints.max,
        mana: b.character.mana.current,
        maxMana: b.character.mana.max
      } : null,
      ashclaw: {
        hp: a.state.currentHp,
        maxHp: a.state.maxHp,
        ap: a.state.currentActionPoints,
        maxAp: a.state.maxAP ?? a.stats?.maxAP
      },
      combat: r.gameState.combat ? {
        isActive: Boolean(r.gameState.combat.isActive),
        round: r.gameState.combat.round,
        currentTurnIndex: r.gameState.combat.currentTurnIndex
      } : null,
      receiptCount: actors.ledger(r).receipts.length
    };
  };

  return {
    backend,
    gmSock,
    roomId,
    mapId,
    kaelChar,
    bramChar,
    kaelRef,
    bramRef,
    ashclawRef,
    live,
    snapServer
  };
}

function partitionLocalAssetErrors(errors, repoRoot) {
  const repoPublicDir = path.join(repoRoot, 'vtt-react', 'public');
  const blocking = [];
  const upstreamMissingIcons = [];
  for (const err of errors) {
    if (err && err.status === 404 && typeof err.path === 'string' && err.path.startsWith('/assets/icons/')) {
      try {
        const rel = decodeURIComponent(err.path.slice(1)).split('/').join(path.sep);
        const full = path.resolve(repoPublicDir, rel);
        if (full.toLowerCase().startsWith(repoPublicDir.toLowerCase() + path.sep) && !fs.existsSync(full)) {
          upstreamMissingIcons.push(err);
          continue;
        }
      } catch (_) {}
    }
    blocking.push(err);
  }
  return { blocking, upstreamMissingIcons };
}

async function openAndAttachClients(browser, specs) {
  // 1. Open and load all browser pages in parallel (cuts 3-client setup time substantially).
  const loadedClients = await Promise.all(specs.map(async (opts) => {
    const viewport = opts.viewport || { width: 1440, height: 1000 };
    const context = await browser.newContext({ viewport, reducedMotion: 'reduce', acceptDownloads: true });
    const page = await context.newPage();
    const pageErrors = [];
    const localAssetErrors = [];
    const loadedAssets = {};

    page.on('pageerror', (err) => pageErrors.push(`${opts.displayName}:${err.message || String(err)}`));
    page.on('response', async (resp) => {
      try {
        const u = new URL(resp.url());
        if (!u.origin.startsWith(opts.staticUrl)) return;
        const p = u.pathname === '/' ? '/index.html' : u.pathname;
        if (resp.status() >= 400) {
          localAssetErrors.push({ role: opts.displayName, path: p, status: resp.status() });
        }
        if (p === '/index.html' || p.startsWith('/static/')) {
          const body = await resp.body();
          loadedAssets[p] = {
            status: resp.status(),
            bytes: body.length,
            sha256: crypto.createHash('sha256').update(body).digest('hex')
          };
        }
      } catch (_) {}
    });

    await page.route('**/*', (route) => {
      const reqUrl = route.request().url();
      const backendWs = opts.backendUrl.replace(/^http/i, 'ws');
      if (reqUrl.startsWith(opts.staticUrl) || reqUrl.startsWith(opts.backendUrl) || reqUrl.startsWith(backendWs) || reqUrl.startsWith('data:') || reqUrl.startsWith('blob:')) {
        return route.continue();
      }
      let parsed;
      try { parsed = new URL(reqUrl); } catch (_) { return route.abort(); }
      if (parsed.hostname === 'fonts.googleapis.com' || parsed.hostname === 'fonts.gstatic.com') {
        return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
      }
      if (parsed.hostname === 'cdnjs.cloudflare.com') {
        return route.fulfill({ status: 200, contentType: 'application/octet-stream', body: '' });
      }
      if (parsed.hostname === 'firebaseinstallations.googleapis.com') {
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
      if (/identitytoolkit\.googleapis\.com$/i.test(parsed.hostname)) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ kind: 'identitytoolkit#GetAccountInfoResponse', users: [{ localId: opts.uid, email: `${opts.uid}@proof.local`, displayName: opts.displayName, emailVerified: true }] })
        });
      }
      if (/securetoken\.googleapis\.com$/i.test(parsed.hostname)) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ access_token: 'fixture-token', expires_in: '3600', token_type: 'Bearer', user_id: opts.uid }) });
      }
      if (/(googleapis\.com|firebaseio\.com|firebaseapp\.com|localhost)$/.test(parsed.hostname)) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
      }
      return route.abort();
    });

    await page.goto(`${opts.staticUrl}/game?e2e=${opts.uid}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => Boolean(window.webpackChunkvtt_react && document.querySelector('#root')?.children.length), null, { timeout: 60000 });
    await page.waitForFunction(() => !document.querySelector('.unified-transition-overlay'), null, { timeout: 30000 }).catch(() => {});
    await page.locator('.action-slot').first().waitFor({ state: 'visible', timeout: 60000 });
    const consent = page.getByRole('dialog', { name: /Analytics.*Privacy Consent/i });
    if (await consent.count()) await consent.getByRole('button', { name: /Decline/i }).click().catch(() => {});
    const declineBtn = page.locator('button[aria-label="Decline analytics tracking"]').first();
    if (await declineBtn.isVisible().catch(() => false)) await declineBtn.click().catch(() => {});
    const hasIo = await page.evaluate(() => typeof window.io === 'function');
    if (!hasIo) await page.addScriptTag({ url: `${opts.staticUrl}/integration-io.js` });

    return { opts, context, page, pageErrors, localAssetErrors, loadedAssets };
  }));

  // 2. Attach sockets sequentially (GM -> players) so room_joined / partyStore state stays deterministic.
  for (const c of loadedClients) {
    c.attachDiag = await attachLoadedPageClient(c.page, c.opts);
  }
  return loadedClients;
}

async function attachLoadedPageClient(page, opts) {
  const attachDiag = await page.evaluate(async (cfg) => {
    const chunkArr = window.webpackChunkvtt_react;
    let req = null;
    chunkArr.push([[`__x04_${Date.now()}_${Math.random().toString(36).slice(2)}`], {}, (r) => { req = r; }]);

    const findCachedExport = (pred) => {
      for (const mod of Object.values(req.c || {})) {
        const exp = mod?.exports;
        if (exp && pred(exp)) return exp;
      }
      return null;
    };
    const findModByCode = (snippet, pred = () => true) => {
      for (const [id, fn] of Object.entries(req.m)) {
        if (typeof fn === 'function' && fn.toString().includes(snippet)) {
          let exp;
          try { exp = req(id); } catch (_) { continue; }
          if (exp && pred(exp)) return exp;
        }
      }
      return null;
    };
    const fnBy = (m, name, hint) => {
      if (m && typeof m[name] === 'function') return m[name];
      const f = m && Object.values(m).find((v) => typeof v === 'function' && (!hint || v.toString().includes(hint)));
      if (!f) throw new Error(`Function not found: ${name} (${hint})`);
      return f;
    };

    // Dynamically ensure silentRoomHydration async chunk is loaded even if chunk IDs shift across builds.
    let hydrationMod = findCachedExport((e) => typeof e?.applyRoomSnapshot === 'function')
      || findModByCode('retiredPeriodicTicks', (e) => Object.values(e || {}).some((v) => typeof v === 'function' && v.toString().includes('actorProjection')));
    if (!hydrationMod && typeof req.e === 'function') {
      await req.e(4773).catch(() => {});
      hydrationMod = findCachedExport((e) => typeof e?.applyRoomSnapshot === 'function')
        || findModByCode('retiredPeriodicTicks', (e) => Object.values(e || {}).some((v) => typeof v === 'function' && v.toString().includes('actorProjection')));
      if (!hydrationMod && typeof req.u === 'function') {
        const chunkIds = [...new Set([...req.u.toString().matchAll(/\b(\d+):/g)].map((m) => Number(m[1])))];
        for (const cid of chunkIds) {
          await req.e(cid).catch(() => {});
          hydrationMod = findCachedExport((e) => typeof e?.applyRoomSnapshot === 'function')
            || findModByCode('retiredPeriodicTicks', (e) => Object.values(e || {}).some((v) => typeof v === 'function' && v.toString().includes('actorProjection')));
          if (hydrationMod) break;
        }
      }
    }

    const isRegistry = (exp) => typeof exp.getStore === 'function' && typeof exp.registerStore === 'function';
    const registryMod = findCachedExport(isRegistry) || findModByCode('registerStore', isRegistry);
    const getStore = (k) => registryMod.getStore(k);

    const authStore = getStore('authStore');
    const gameStore = getStore('gameStore');
    const characterStore = getStore('characterStore');
    const characterTokenStore = getStore('characterTokenStore');
    const mapStore = getStore('mapStore');
    const creatureStore = getStore('creatureStore');
    const combatStore = getStore('combatStore')
      || findCachedExport((e) => typeof e?.default?.getState === 'function' && Array.isArray(e.default.getState()?.turnOrder) && typeof e.default.getState()?.isInCombat === 'boolean')?.default
      || findModByCode('combatTimeline', (e) => typeof e?.default?.getState === 'function' && Array.isArray(e.default.getState()?.turnOrder))?.default;
    const chatStore = getStore('chatStore');
    const targetingStore = getStore('targetingStore');
    const partyStore = getStore('partyStore');
    const spellbookStore = getStore('spellbookStore');

    const actorMod = findCachedExport((e) => typeof e.selectOwnerAttachment === 'function' && typeof e.prepareActorCommand === 'function')
      || findModByCode('selectOwnerAttachment', (e) => typeof e.selectOwnerAttachment === 'function');
    const spellMod = findCachedExport((e) => e && typeof e === 'object' && Object.values(e).some((v) => typeof v === 'function' && v.toString().includes('actor_authored_list')))
      || findModByCode('actor_authored_list');
    const condMod = findCachedExport((e) => typeof e.bindSharedConditions === 'function' && typeof e.refreshEffectLifecycle === 'function')
      || findModByCode('condition_context_unavailable');
    const strikeMod = findCachedExport((e) => e && typeof e === 'object' && Object.values(e).some((v) => typeof v === 'function' && v.toString().includes('actor_strike_pending')))
      || findModByCode('actor_strike_pending');
    const blockMod = findCachedExport((e) => e && typeof e === 'object' && Object.values(e).some((v) => typeof v === 'function' && v.toString().includes('actor_block_offered')))
      || findModByCode('actor_block_offered');
    const trigMod = findCachedExport((e) => e && typeof e === 'object' && Object.values(e).some((v) => typeof v === 'function' && v.toString().includes('actor_trigger_list')))
      || findModByCode('actor_trigger_list');
    const rejoinMod = findCachedExport((e) => e && typeof e === 'object' && Object.values(e).some((v) => typeof v === 'function' && v.toString().includes('[roomRejoin] subscriber failed')))
      || findModByCode('registerRoomJoinedListener');
    const combatHandlersMod = findCachedExport((e) => e && typeof e === 'object' && Object.values(e).some((v) => typeof v === 'function' && v.toString().includes('combat_state_sync') && v.toString().includes('combat_started') && !v.toString().includes('useEffect')))
      || findModByCode('combat_state_sync', (e) => e && Object.values(e).some((v) => typeof v === 'function' && v.toString().includes('combat_started') && !v.toString().includes('useEffect')));
    const tokenHandlersMod = findModByCode('token_create_confirmed', (e) => e && Object.values(e).some((v) => typeof v === 'function' && v.toString().includes('character_token_created') && !v.toString().includes('useEffect')));
    const partyHandlersMod = findModByCode('party_invitation_accepted', (e) => e && Object.values(e).some((v) => typeof v === 'function' && v.toString().includes('party_member_added') && !v.toString().includes('useEffect')));
    const charHandlersMod = findModByCode('character_resource_updated', (e) => e && Object.values(e).some((v) => typeof v === 'function' && v.toString().includes('character_resource_updated') && !v.toString().includes('useEffect')));

    const applyRoomSnapshotFn = hydrationMod && (hydrationMod.applyRoomSnapshot
      || Object.values(hydrationMod).find((v) => typeof v === 'function' && v.toString().includes('actorProjection')));
    const deliveryMod = findCachedExport((e) => typeof e?.captureActorDelivery === 'function' && typeof e?.currentActorDelivery === 'function')
      || findModByCode('actor_projection_order_missing', (e) => Object.values(e || {}).some((v) => typeof v === 'function' && v.toString().includes('accountGeneration')));
    const captureActorDeliveryFn = deliveryMod && (deliveryMod.captureActorDelivery
      || Object.values(deliveryMod).find((v) => {
        if (typeof v !== 'function') return false;
        const s = v.toString();
        return s.includes('accountGeneration') && s.includes('multiplayerRoom') && !s.includes('room===') && !s.includes('actor_projection_order_missing') && !s.includes('actorRecoverySnapshot');
      }));
    const spellStorage = findCachedExport((e) => typeof e?.loadSpellLibraryData === 'function')
      || findModByCode('loadSpellLibraryData', (e) => typeof e?.loadSpellLibraryData === 'function');
    const handoffMod = findModByCode('idleWaiters');
    const whenHandoffIdle = handoffMod && Object.values(handoffMod).find((v) => typeof v === 'function' && v.toString().includes('idleWaiters'));

    const getSavedSpells = () => {
      const out = [];
      try {
        const d = spellStorage?.loadSpellLibraryData?.();
        out.push(...(d?.data?.spells || d?.spells || []));
      } catch (_) {}
      try { out.push(...(spellbookStore?.getState?.()?.spells || [])); } catch (_) {}
      try {
        for (let i = 0; i < window.localStorage.length; i += 1) {
          const k = window.localStorage.key(i);
          const raw = window.localStorage.getItem(k);
          if (!raw || raw[0] !== '{') continue;
          const parsed = JSON.parse(raw);
          const arr = parsed?.payload?.data?.spells || parsed?.data?.spells || parsed?.spells;
          if (Array.isArray(arr)) out.push(...arr);
        }
      } catch (_) {}
      return out;
    };

    window.__x04Probe = {
      getStore, authStore, gameStore, characterStore, characterTokenStore, mapStore,
      creatureStore, combatStore, chatStore, targetingStore, partyStore, spellbookStore,
      getSavedSpells,
      findSavedSpell: (name) => getSavedSpells().find((s) => s && s.name === name) || null,
      roomJoinedPayload: null
    };

    const userObj = {
      uid: cfg.uid,
      email: `${cfg.uid}@proof.local`,
      displayName: cfg.displayName,
      isGuest: false,
      isAnonymous: false,
      getIdToken: async () => cfg.token
    };
    const authSvcMod = findModByCode('Firebase Auth not configured - authentication disabled');
    const authSvc = authSvcMod ? (authSvcMod.default || Object.values(authSvcMod).find((v) => v && typeof v.getCurrentUser === 'function')) : null;
    if (authSvc) authSvc.currentUser = userObj;
    authStore.getState().setUser(userObj);
    if (typeof whenHandoffIdle === 'function') {
      await Promise.race([whenHandoffIdle(), new Promise((r) => setTimeout(r, 8000))]);
    }

    try { window.__x04Socket?.disconnect(); } catch (_) {}
    const socket = window.io(cfg.backendUrl, {
      transports: ['websocket', 'polling'],
      forceNew: true,
      reconnection: false,
      auth: { token: cfg.token, name: cfg.displayName }
    });
    window.__x04Socket = socket;
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('socket connect timeout')), 15000);
      socket.once('connect', () => { clearTimeout(t); resolve(); });
      socket.once('connect_error', reject);
    });

    const regRoom = rejoinMod && Object.values(rejoinMod).find((v) => typeof v === 'function' && v.toString().includes('room_joined'));
    if (typeof regRoom === 'function') regRoom(socket);

    const joinRes = await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('join_room timeout')), 15000);
      socket.once('room_joined', (p) => { clearTimeout(t); resolve(p); });
      socket.once('gm:joined', (p) => { clearTimeout(t); resolve(p); });
      socket.once('room_error', (e) => { clearTimeout(t); reject(new Error(JSON.stringify(e))); });
      socket.emit('join_room', {
        roomId: cfg.roomId,
        playerName: cfg.displayName,
        password: '',
        ...(cfg.character ? { character: cfg.character } : {})
      });
    });
    window.__x04Probe.roomJoinedPayload = joinRes;

    const myPlayerObj = {
      id: joinRes?.player?.id || socket.id,
      userId: cfg.uid,
      name: cfg.displayName,
      isGM: Boolean(cfg.isGM)
    };
    const isGMRef = { current: Boolean(cfg.isGM) };
    const currentPlayerRef = { current: myPlayerObj };

    if (cfg.character) {
      const charDeadline = Date.now() + 3000;
      while (characterStore.getState().isLoading === true && Date.now() < charDeadline) {
        await new Promise((r) => setTimeout(r, 100));
      }
      await new Promise((r) => setTimeout(r, 100));
      characterStore.setState({
        ...cfg.character,
        characters: [cfg.character],
        currentCharacterId: cfg.character.id,
        activeCharacterId: cfg.character.id,
        currentCharacter: cfg.character,
        isLoading: false
      });
    }

    if (!cfg.preserveDefaultHudLayout) {
      targetingStore?.getState().setTargetHUDPosition?.({ x: 420, y: 72 });
    }
    gameStore.setState({
      isInMultiplayer: true,
      isGMMode: Boolean(cfg.isGM),
      multiplayerRoom: joinRes.room || { id: cfg.roomId, gmId: 'app-gm', name: 'X04 Playtest Hall' },
      multiplayerSocket: socket,
      currentPlayer: myPlayerObj,
      cameraX: 160,
      cameraY: 140,
      zoomLevel: 1,
      playerZoom: 1,
      dynamicFogEnabled: false,
      gridType: 'square',
      gridSize: 50,
      feetPerTile: 5
    });

    const joinGameState = joinRes?.room?.gameState || joinRes?.gameState || null;
    if (typeof applyRoomSnapshotFn !== 'function') {
      throw new Error('silentRoomHydration.applyRoomSnapshot module not found in webpack');
    }
    const actorCtx = typeof captureActorDeliveryFn === 'function' ? captureActorDeliveryFn(socket) : {};
    const hydrationResult = applyRoomSnapshotFn({
      roomId: cfg.roomId,
      context: { ...actorCtx, room: gameStore.getState().multiplayerRoom, roomId: cfg.roomId },
      correlated: true,
      gameState: joinGameState,
      activeMapId: cfg.mapId,
      scope: 'room'
    });
    if (!hydrationResult?.applied) {
      throw new Error(`applyRoomSnapshot refused: ${JSON.stringify(hydrationResult)}`);
    }

    if (partyStore && joinRes?.room) {
      const r = joinRes.room;
      const roomPlayers = Array.isArray(r.players) ? r.players : Object.values(r.players || {});
      const allMembers = [];
      if (r.gm) allMembers.push({ ...r.gm, isGM: true, isConnected: true });
      for (const pl of roomPlayers) {
        if (!pl || (r.gm && pl.id === r.gm.id)) continue;
        allMembers.push({ ...pl, isGM: Boolean(pl.isGM), isConnected: pl.isConnected !== false });
      }
      partyStore.setState({
        currentParty: { id: r.id || cfg.roomId, name: r.name || 'X04 Playtest Hall' },
        partyMembers: allMembers,
        isInParty: true
      });
    }

    chatStore.getState().setCombatSyncSocket(socket, cfg.roomId);
    const regCombat = combatHandlersMod && (combatHandlersMod.registerCombatHandlers || Object.values(combatHandlersMod).find((v) => typeof v === 'function' && v.toString().includes('combat_state_sync') && v.toString().includes('combat_started') && !v.toString().includes('useEffect')));
    if (typeof regCombat === 'function') regCombat({ socket, currentPlayer: myPlayerObj, currentPlayerRef, addNotification: chatStore.getState().addNotification });
    const regToken = tokenHandlersMod && (tokenHandlersMod.registerTokenHandlers || Object.values(tokenHandlersMod).find((v) => typeof v === 'function' && v.toString().includes('character_token_created') && !v.toString().includes('useEffect')));
    if (typeof regToken === 'function') {
      regToken({
        socket, isGMRef, currentPlayerRef,
        updateCreatureTokenPosition: creatureStore?.getState?.()?.updateTokenPosition || (() => {}),
        addNotification: chatStore.getState().addNotification,
        setPendingControlOffer: () => {},
        tokenUpdateThrottleRef: { current: new Map() },
        updateBatchRef: { current: [] },
        batchTimeoutRef: { current: null },
        GM_THROTTLE_MS: 33,
        PLAYER_THROTTLE_MS: 33,
        useDeltaSyncTokensRef: { current: Boolean(joinRes?.room?.deltaSyncCapabilities?.tokens) }
      });
    } else {
      // Production Webpack scope-hoists MultiplayerApp's handlers into its lazy chunk; bind real stores directly.
      const applyTokenLifecycle = (data) => {
        if (!data?.actorSnapshot) return;
        const context = { ...actorCtx, room: gameStore.getState().multiplayerRoom, roomId: gameStore.getState().multiplayerRoom?.id };
        if (fnBy(actorMod, 'applyActorLifecycle', 'actorSnapshot')(data, context) === false) {
          fnBy(actorMod, 'refreshActorSnapshot', 'actor_snapshot')();
        }
      };
      for (const ev of ['token_created', 'tokens_delta', 'token_removed', 'token_dismissed', 'character_token_created', 'character_token_removed']) {
        socket.on(ev, applyTokenLifecycle);
      }
      socket.on('token_moved', (data) => {
        const curMap = mapStore?.getState?.()?.currentMapId || 'default';
        const tokMap = data?.mapId || data?.token?.mapId || 'default';
        if (tokMap !== curMap) return;
        const id = data?.tokenId || data?.id || data?.creatureId;
        if (!id || !data?.position) return;
        const cTok = creatureStore?.getState?.()?.creatureTokens?.find((t) => t.id === id || t.creatureId === id);
        if (cTok) {
          creatureStore.getState().updateTokenPosition(cTok.id, { ...data.position, isSyncEvent: true });
        } else {
          const pTok = characterTokenStore?.getState?.()?.characterTokens?.find((t) => t.id === id);
          if (pTok) characterTokenStore.getState().addCharacterTokenFromServer?.(pTok.id, data.position, pTok.playerId, pTok.mapId);
        }
      });
    }
    const regParty = partyHandlersMod && (partyHandlersMod.registerPartyHandlers || Object.values(partyHandlersMod).find((v) => typeof v === 'function' && v.toString().includes('party_member_added') && !v.toString().includes('useEffect')));
    if (typeof regParty === 'function') {
      regParty({
        socket, setIsGM: () => {}, currentPlayerRef,
        getActiveCharacter: () => characterStore.getState().currentCharacter,
        addPartyMember: partyStore?.getState?.()?.addPartyMember || (() => {})
      });
    }
    socket.on('player_joined', (data) => {
      if (!data || !data.player) return;
      const isCurrent = data.player.id === currentPlayerRef.current?.id || data.player.socketId === socket?.id || (data.player.userId && data.player.userId === cfg.uid);
      if (isCurrent) return;
      const member = {
        id: data.player.id,
        socketId: data.player.socketId || data.player.id,
        userId: data.player.userId,
        name: data.player.character?.name || data.player.name,
        isGM: Boolean(data.player.isGM),
        isConnected: true,
        character: {
          ...(data.player.character?.id ? { id: data.player.character.id } : {}),
          class: data.player.character?.class || 'Unknown',
          level: data.player.character?.level || 1,
          health: data.player.character?.health || { current: 45, max: 50 },
          mana: data.player.character?.mana || { current: 45, max: 50 },
          actionPoints: data.player.character?.actionPoints || { current: 1, max: 3 },
          race: data.player.character?.race || 'Unknown',
          subrace: data.player.character?.subrace || '',
          raceDisplayName: data.player.character?.raceDisplayName || 'Unknown',
          tokenSettings: data.player.character?.tokenSettings || {},
          lore: data.player.character?.lore || {}
        }
      };
      partyStore?.getState?.()?.addPartyMember?.(member);
    });
    const regChar = charHandlersMod && (charHandlersMod.registerCharacterHandlers || Object.values(charHandlersMod).find((v) => typeof v === 'function' && v.toString().includes('character_resource_updated') && !v.toString().includes('useEffect')));
    if (typeof regChar === 'function') {
      regChar({
        socket, currentPlayerRef,
        updatePartyMember: partyStore?.getState?.()?.updatePartyMember || (() => {}),
        addUser: () => {}, setConnectedPlayers: () => {},
        addNotification: chatStore.getState().addNotification
      });
    }

    fnBy(actorMod, 'registerActorHandlers', 'actor_proposal_pending')({ socket });
    fnBy(spellMod, 'registerSpellConsequenceHandlers', 'actor_spell_pending')({ socket });
    fnBy(condMod, 'bindSharedConditions', 'actor_consequence_accepted')(socket);
    fnBy(strikeMod, 'registerWeaponStrikeHandlers', 'actor_strike_pending')({ socket });
    fnBy(blockMod, 'registerBlockingHandlers', 'actor_block_offered')({ socket });
    if (trigMod) {
      const regTrig = Object.values(trigMod).find((v) => typeof v === 'function' && v.toString().includes('actor_trigger_changed'));
      if (typeof regTrig === 'function') regTrig({ socket });
    }

    socket.on('character_updated', (data) => {
      if (data?.actorSnapshot) {
        if (!fnBy(actorMod, 'applyActorLifecycle', 'actorSnapshot')(data)) {
          fnBy(actorMod, 'refreshActorSnapshot', 'actor_snapshot')();
        }
      }
      if (data?.effectLifecycle !== undefined || data?.combat) {
        try {
          if (data.effectLifecycle !== undefined) combatStore.setState({ effectLifecycle: data.effectLifecycle });
          fnBy(condMod, 'refreshEffectLifecycle', 'turn-lifecycle')();
        } catch (_) {}
      }
    });

    const withStepTimeout = (promise, ms, label) => Promise.race([
      Promise.resolve(promise),
      new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms))
    ]);

    let snap1Res = await withStepTimeout(fnBy(actorMod, 'refreshActorSnapshot', 'actor_snapshot')(), 15000, 'refreshActorSnapshot(1)');
    if (!snap1Res?.success) {
      snap1Res = await withStepTimeout(fnBy(actorMod, 'refreshActorSnapshot', 'actor_snapshot')(), 15000, 'refreshActorSnapshot(1-retry)');
    }
    if (cfg.attachRef) {
      if (cfg.character && characterStore.getState().currentCharacterId !== cfg.character.id) {
        characterStore.setState({
          ...cfg.character,
          characters: [cfg.character],
          currentCharacterId: cfg.character.id,
          activeCharacterId: cfg.character.id,
          currentCharacter: cfg.character,
          isLoading: false
        });
      }
      const sel = fnBy(actorMod, 'selectOwnerAttachment', 'active_attachment_selected')(cfg.attachRef);
      if (!sel?.success) {
        const diag = {
          snap1Res: snap1Res ? { success: snap1Res.success, code: snap1Res.code, error: snap1Res.error } : null,
          attachRef: cfg.attachRef,
          authUid: authStore.getState().user?.uid || null,
          roomId: gameStore.getState().multiplayerRoom?.id || null,
          curCharId: characterStore.getState().currentCharacterId || null,
          charTokens: (characterTokenStore.getState().characterTokens || []).map((t) => ({
            id: t.id, ownerUserId: t.ownerUserId, charId: t.character?.id, contract: t.state?.actorContract || null
          })),
          hydrationResult,
          actorStatus: gameStore.getState().actorConsequenceStatus || null
        };
        throw new Error(`selectOwnerAttachment failed: ${JSON.stringify(sel)} diag=${JSON.stringify(diag)}`);
      }
      await withStepTimeout(fnBy(actorMod, 'refreshActorSnapshot', 'actor_snapshot')(), 15000, 'refreshActorSnapshot(2)');
    }
    await withStepTimeout(fnBy(spellMod, 'refreshAuthoredAbilities', 'actor_authored_list')(), 15000, 'refreshAuthoredAbilities');
    await withStepTimeout(fnBy(spellMod, 'refreshSpellApprovals', 'actor_spell_list')(), 15000, 'refreshSpellApprovals');
    await withStepTimeout(fnBy(condMod, 'refreshEffectLifecycle', 'turn-lifecycle')(), 15000, 'refreshEffectLifecycle');

    return {
      hydrationResult,
      currentMapId: mapStore?.getState?.()?.currentMapId ?? null,
      combatInCombat: combatStore?.getState?.()?.isInCombat ?? null
    };
  }, opts);

  if (!opts.preserveDefaultHudLayout) {
    const tlBtn = page.locator('button.timeline-toggle').first();
    if (await tlBtn.isVisible().catch(() => false)) {
      if ((await tlBtn.getAttribute('aria-expanded')) === 'true') await clickNormal(tlBtn).catch(() => {});
    }
    const aclBtn = page.locator('button.acl-toggle').first();
    if (await aclBtn.isVisible().catch(() => false)) {
      if ((await aclBtn.getAttribute('aria-expanded')) === 'false') await clickNormal(aclBtn).catch(() => {});
    }
  }
  return attachDiag;
}

async function moveCombatTrackerAside(page) {
  const handle = page.locator('.combat-timeline-window-compact .timeline-header').first();
  if (await handle.isVisible().catch(() => false)) {
    const box = await handle.boundingBox();
    if (box) {
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(360, 18, { steps: 6 });
      await page.mouse.up();
    }
  }
}

async function openAdmittedSpell(ownerPage, spellName, counter) {
  const admDetails = ownerPage.locator('details.p9-admitted').filter({ hasText: 'Admitted abilities' }).first();
  if (!(await admDetails.evaluate((el) => el.open))) {
    await clickNormal(admDetails.locator('summary').first(), counter);
  }
  const admReg = ownerPage.getByRole('region', { name: 'Admitted abilities', exact: true });
  await clickNormal(admReg.getByRole('button', { name: 'Refresh admitted abilities', exact: true }), counter);
  const row = admReg.locator('.p9-admitted-row').filter({
    has: ownerPage.locator('strong').filter({ hasText: new RegExp(`^${spellName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) })
  }).first();
  await row.waitFor({ state: 'visible', timeout: 10000 });
  await clickNormal(row.getByRole('button', { name: 'Use admitted ability', exact: true }), counter);
  const dlg = ownerPage.getByRole('dialog', { name: 'Supported spell cast', exact: true });
  await dlg.waitFor({ state: 'visible', timeout: 10000 });
  return dlg;
}

async function checkHiddenPrivacy(page, mapId, roomId) {
  const veiledCanvasCount = await page.locator('.creature-token').filter({ hasText: 'Veiled Lurker' }).count();
  const storeHasHidden = await page.evaluate(() => {
    const defs = window.__x04Probe.creatureStore?.getState?.()?.creatures || [];
    const cToks = window.__x04Probe.creatureStore?.getState?.()?.creatureTokens || [];
    return defs.some((c) => c?.id === 'gm-only-veiled-lurker' || c?.name === 'Veiled Lurker') ||
      cToks.some((t) => t?.id === 'enemy-veiled' || t?.name === 'Veiled Lurker');
  });
  const playerSnap = await page.evaluate(async (rId) => new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('actor_snapshot timeout')), 10000);
    window.__x04Socket.emit('actor_snapshot', { roomId: rId }, (res) => { clearTimeout(t); resolve(res); });
  }), roomId);
  const snapshotLeaked = Boolean(playerSnap?.maps?.[mapId]?.tokens?.['enemy-veiled']) ||
    JSON.stringify(playerSnap || {}).includes('Veiled Lurker');
  return { veiledCanvasCount, storeHasHidden, snapshotLeaked };
}

function assertBundleLoadedOnClients(clients, mainJsUrlPath, expectedSha256) {
  for (const c of clients) {
    const rec = c.loadedAssets[mainJsUrlPath];
    assert.ok(rec && rec.status === 200, `${c.opts.displayName} missing ${mainJsUrlPath}`);
    assert.equal(rec.sha256, expectedSha256, `${c.opts.displayName} main.js SHA-256 mismatch`);
  }
}

async function readPartyHudVials(page, actorName) {
  return page.evaluate((name) => {
    const parseOf = (s) => {
      const m = String(s || '').match(/(\d+)\s+of\s+(\d+)/i);
      return m ? `${m[1]}/${m[2]}` : s;
    };
    const re = new RegExp(`^${name} Health:`, 'i');
    const frames = Array.from(document.querySelectorAll('.party-member-frame'));
    const frame = frames.find((f) => Array.from(f.querySelectorAll('[aria-label]')).some((el) => re.test(el.getAttribute('aria-label') || '')));
    if (!frame) return null;
    const vial = (cls) => {
      const m = frame.querySelector(`.party-corner-mount.${cls} [aria-label]`);
      return parseOf(m?.getAttribute('aria-label') || '');
    };
    return { hp: vial('mount-health'), ap: vial('mount-ap'), mana: vial('mount-mana') };
  }, actorName);
}

async function settleEmberCastOnGm(gmPage, spellName, dmgValue, counter) {
  const gmSpellSection = gmPage.locator('section.p9-gm').first();
  const gmCard = gmSpellSection.locator('article.p9-gm-card').filter({ hasText: spellName }).last();
  await gmCard.waitFor({ state: 'visible', timeout: 15000 });
  await clickNormal(gmCard.getByRole('checkbox').first(), counter);
  const finalDmgInput = gmCard.getByLabel(/^Final damage/i).first();
  await finalDmgInput.waitFor({ state: 'visible', timeout: 10000 });
  await finalDmgInput.fill(String(dmgValue));
  const verdictSel = gmCard.locator('label', { hasText: 'Listed defense verdict' }).locator('select').first();
  if (await verdictSel.isVisible().catch(() => false)) {
    await verdictSel.selectOption('not-applicable');
  }
  await clickNormal(gmCard.getByRole('button', { name: 'Accept one consequence', exact: true }), counter);
}

async function teardownJourneyContexts({ clients = [], gmSock = null, backend = null, timeoutMs = 8000 }) {
  const t0 = Date.now();
  const errors = [];
  for (const c of clients) {
    try {
      await c.page.evaluate(() => { try { window.__x04Socket?.disconnect(); } catch (_) {} }).catch(() => {});
      await withTimeout(c.context.close(), timeoutMs, `${c.opts.displayName}.context.close`);
    } catch (err) {
      errors.push(`${c.opts.displayName}.context.close: ${err.message}`);
    }
  }
  try { gmSock?.disconnect(); } catch (_) {}
  if (backend) {
    try {
      backend.httpServer?.closeAllConnections?.();
      await withTimeout(backend.stop(), timeoutMs, 'backend.stop');
    } catch (err) {
      errors.push(`backend.stop: ${err.message}`);
    }
  }
  return { cleanupMs: Date.now() - t0, errors };
}

function assertInsideViewport(box, vw, vh, label) {
  assert.ok(box, `${label}: expected visible bounding box inside ${vw}x${vh}`);
  assert.ok(box.width > 0 && box.height > 0, `${label}: expected non-empty bounding box, got ${JSON.stringify(box)}`);
  assert.ok(
    box.x >= -0.5 && box.y >= -0.5 && (box.x + box.width) <= vw + 0.5 && (box.y + box.height) <= vh + 0.5,
    `${label}: bounding box ${JSON.stringify(box)} escapes ${vw}x${vh} viewport`
  );
}

function assertBoxesNoOverlap(boxes, pairsToCheck, contextLabel = '') {
  const prefix = contextLabel ? `${contextLabel}: ` : '';
  for (const [kA, kB] of pairsToCheck) {
    const a = boxes[kA];
    const b = boxes[kB];
    if (!a || !b) continue;
    const ox = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
    const oy = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
    assert.ok(
      ox <= 0.5 || oy <= 0.5,
      `${prefix}UI overlap between "${kA}" (${JSON.stringify(a)}) and "${kB}" (${JSON.stringify(b)}): intersect ${ox.toFixed(1)}x${oy.toFixed(1)}`
    );
  }
}

async function collectFightUiBoxes(page, vw = 1280, vh = 720, requiredKeys = []) {
  const boxes = await page.evaluate(() => {
    const pick = (sel, textMatch) => {
      const els = Array.from(document.querySelectorAll(sel));
      const el = textMatch ? els.find((n) => (n.textContent || '').includes(textMatch)) : els[0];
      if (!el) return null;
      const st = window.getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') return null;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return null;
      return { x: r.left, y: r.top, width: r.width, height: r.height };
    };
    const out = {
      timeline: pick('.combat-timeline-window-compact'),
      nextTurn: pick('.combat-timeline-window-compact button.next-turn'),
      endCombat: pick('.combat-timeline-window-compact button.end-combat'),
      acl: pick('.actor-consequence-layer'),
      targetHud: pick('.target-frame'),
      actionBar: pick('.action-bar-assembly'),
      reactionOverlay: pick('.rw-overlay'),
      peoBar: pick('.peo-bar'),
      tpoBar: pick('.tpo-bar'),
      arnBanner: pick('.arn-banner'),
      kaelToken: pick('.character-token', 'Kael'),
      bramToken: pick('.character-token', 'Bram'),
      ashclawToken: pick('.creature-token', 'Ashclaw Marauder')
    };
    const partyFrames = Array.from(document.querySelectorAll('.party-member-frame:not(.target-frame-style)'));
    partyFrames.forEach((f, i) => {
      const st = window.getComputedStyle(f);
      if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') return;
      const r = f.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        out[`partyFrame${i}`] = { x: r.left, y: r.top, width: r.width, height: r.height };
      }
    });
    return out;
  });

  for (const key of requiredKeys) {
    assert.ok(boxes[key], `Expected "${key}" to be visible in Fight UI layout`);
  }
  for (const [key, box] of Object.entries(boxes)) {
    if (box) assertInsideViewport(box, vw, vh, key);
  }
  return boxes;
}

function fightUiOverlapPairs(boxes, includeTokenPairs = true) {
  const partyKeys = Object.keys(boxes).filter((k) => k.startsWith('partyFrame'));
  const pairs = [
    ['timeline', 'acl'],
    ['timeline', 'targetHud'],
    ['timeline', 'actionBar'],
    ['timeline', 'reactionOverlay'],
    ['nextTurn', 'reactionOverlay'],
    ['endCombat', 'reactionOverlay'],
    ['nextTurn', 'acl'],
    ['endCombat', 'acl'],
    ['acl', 'targetHud'],
    ['acl', 'actionBar'],
    ['acl', 'reactionOverlay'],
    ['targetHud', 'actionBar'],
    ['targetHud', 'reactionOverlay'],
    ['reactionOverlay', 'actionBar'],
    ['peoBar', 'actionBar'],
    ['tpoBar', 'actionBar'],
    ['arnBanner', 'actionBar'],
    ['arnBanner', 'reactionOverlay']
  ];
  for (let i = 0; i < partyKeys.length; i += 1) {
    const pk = partyKeys[i];
    pairs.push([pk, 'timeline'], [pk, 'acl'], [pk, 'targetHud'], [pk, 'actionBar'], [pk, 'reactionOverlay']);
    for (let j = i + 1; j < partyKeys.length; j += 1) {
      pairs.push([pk, partyKeys[j]]);
    }
  }
  if (includeTokenPairs) {
    for (const tk of ['kaelToken', 'bramToken', 'ashclawToken']) {
      pairs.push(
        [tk, 'timeline'],
        [tk, 'acl'],
        [tk, 'targetHud'],
        [tk, 'actionBar'],
        [tk, 'reactionOverlay']
      );
      for (const pk of partyKeys) pairs.push([tk, pk]);
    }
  }
  return pairs;
}

async function worldToScreen(page, wx, wy) {
  return page.evaluate(({ x, y }) => {
    if (window.gridSystem && typeof window.gridSystem.worldToScreen === 'function') {
      const pt = window.gridSystem.worldToScreen(x, y, window.innerWidth, window.innerHeight);
      if (pt && Number.isFinite(pt.x) && Number.isFinite(pt.y)) return pt;
    }
    const gs = window.__x04Probe?.gameStore?.getState?.();
    const zoom = (gs?.zoomLevel || 1) * (gs?.playerZoom || 1);
    const camX = gs?.cameraX || 0;
    const camY = gs?.cameraY || 0;
    return {
      x: (x - camX) * zoom + window.innerWidth / 2,
      y: (y - camY) * zoom + window.innerHeight / 2
    };
  }, { x: wx, y: wy });
}

async function dragTokenByPointer(page, tokenLocator, deltaScreenX, deltaScreenY, counter) {
  await tokenLocator.waitFor({ state: 'visible', timeout: 15000 });
  const box = await tokenLocator.boundingBox();
  assert.ok(box, 'Token bounding box must exist before pointer drag');
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const to = { x: from.x + deltaScreenX, y: from.y + deltaScreenY };
  await page.mouse.move(from.x, from.y);
  await sleep(60);
  await page.mouse.down();
  await sleep(80);
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await sleep(80);
  await page.mouse.up();
  await sleep(150);
  const stillActive = await page.evaluate(() => Boolean(window.tokenInteractionActive));
  assert.equal(stillActive, false, 'window.tokenInteractionActive must be false after token drag ends');
  let confirmedMovementDialog = false;
  const confirmBtn = page.locator('.movement-confirmation-dialog button.movement-button.confirm').first();
  if (await confirmBtn.waitFor({ state: 'visible', timeout: 500 }).then(() => true).catch(() => false)) {
    await clickNormal(confirmBtn, counter);
    confirmedMovementDialog = true;
  }
  return { from, to, confirmedMovementDialog };
}

async function assertNoExitConfirmation(page, contextLabel = '') {
  const exitCount = await page.locator('.exit-game-dialog-overlay, .exit-game-dialog').count();
  assert.equal(exitCount, 0, `${contextLabel}: unexpected Exit Game confirmation dialog appeared`);
}

async function runCombatJourney({ stageRoot, repoRoot, browser, staticUrl, identity, outputDir }) {
  const shotDir = path.join(outputDir, 'screenshots');
  fs.mkdirSync(shotDir, { recursive: true });
  const mods = loadStageServerModules(stageRoot, repoRoot);
  const setupT0 = Date.now();
  const seed = await seedPlaytestRoom(mods, { includeBram: false, roomPrefix: 'x04-combat' });
  const { backend, gmSock, roomId, mapId, kaelChar, kaelRef, live, snapServer } = seed;
  const counter = { count: 0 };
  let clients = [];

  try {
    // Admit canonical single-target Ember Bolt so combat focuses directly on combat start -> cast -> GM settle -> end combat.
    const draft = {
      name: 'Ember Bolt',
      description: 'Hurls a bolt of ember flame at an enemy.',
      spellType: 'ACTION',
      typeConfig: { school: 'ember', castTimeType: 'IMMEDIATE' },
      effectTypes: ['damage'],
      effectsMap: { damage: true },
      damageConfig: {
        formula: '1d8 + 2',
        damageType: 'direct',
        resolution: 'DICE',
        elementType: 'ember',
        secondaryElementType: null,
        savingThrow: false,
        savingThrowConfig: { enabled: false },
        hasDotEffect: false,
        criticalConfig: { enabled: false },
        chanceOnHitConfig: { enabled: false }
      },
      targetingConfig: {
        rangeType: 'ranged',
        rangeDistance: 60,
        targetingType: 'single',
        maxTargets: 1,
        selectionMethod: 'manual',
        targetRestrictions: ['enemy']
      },
      targetingMode: 'unified',
      propagation: null,
      resourceCost: {
        components: [],
        materialComponents: '',
        actionPoints: 1,
        mana: 2,
        resourceTypes: ['actionPoints', 'mana'],
        resourceValues: { actionPoints: 1, mana: 2 }
      },
      triggerConfig: {
        global: { logicType: 'AND', compoundTriggers: [] },
        effectTriggers: {},
        conditionalEffects: {},
        buffDebuffTriggers: {},
        requiredConditions: { enabled: false, logicType: 'AND', conditions: [] },
        triggerRole: { mode: 'CONDITIONAL' }
      },
      cooldownConfig: {},
      durationConfig: {},
      trapConfig: {},
      channelingConfig: {}
    };
    const rawSpell = {
      ...draft,
      id: `ember-bolt-combat-${Date.now()}`,
      authoredDefinitionId: uuid(),
      authoredDraft: draft
    };
    const mapped = mods.authoredAbility.definitionFromWizard(clone(rawSpell), { roomId, definitionVersion: 1, classId: 'arcanoneer' });
    assert.equal(mapped.ok, true, `definitionFromWizard failed: ${JSON.stringify(mapped)}`);
    const compiled = mods.definitions.compileDefinition(mapped.definition);
    assert.equal(compiled.ok, true, `compileDefinition failed: ${JSON.stringify(compiled)}`);
    const admitRes = await ack(gmSock, 'actor_authored_admit', {
      roomId,
      requestId: uuid(),
      expectedRegistryRevision: 0,
      record: rawSpell,
      definitionVersion: 1,
      classId: 'arcanoneer'
    });
    assert.equal(admitRes?.success, true, `actor_authored_admit failed: ${JSON.stringify(admitRes)}`);

    clients = await openAndAttachClients(browser, [
      { staticUrl, backendUrl: backend.url(), roomId, mapId, token: 'app-gm', uid: 'app-gm', displayName: 'GM', isGM: true },
      { staticUrl, backendUrl: backend.url(), roomId, mapId, token: 'app-owner', uid: 'app-owner', displayName: 'Kael', isGM: false, character: kaelChar, attachRef: kaelRef }
    ]);
    const [gm, kael] = clients;
    assertBundleLoadedOnClients(clients, identity.mainJs.urlPath, identity.mainJs.sha256);

    const testSetupMs = Date.now() - setupT0;
    const journeyT0 = Date.now();

    // 1. Visibility & privacy canary
    await Promise.all([
      gm.page.locator('.creature-token').filter({ hasText: 'Ashclaw Marauder' }).first().waitFor({ state: 'visible', timeout: 15000 }),
      kael.page.locator('.creature-token').filter({ hasText: 'Ashclaw Marauder' }).first().waitFor({ state: 'visible', timeout: 15000 }),
      gm.page.locator('.creature-token').filter({ hasText: 'Veiled Lurker' }).first().waitFor({ state: 'visible', timeout: 15000 })
    ]);
    const privacy = await checkHiddenPrivacy(kael.page, mapId, roomId);
    assert.deepEqual(privacy, { veiledCanvasCount: 0, storeHasHidden: false, snapshotLeaked: false }, `Hidden creature leaked to Kael: ${JSON.stringify(privacy)}`);

    // 2. GM starts combat
    const navCombat = gm.page.locator('[title^="Combat Initiator"]').first();
    if (await navCombat.count() && await navCombat.isVisible()) await clickNormal(navCombat, counter);
    else { await gm.page.locator('body').click({ position: { x: 700, y: 500 } }); await gm.page.keyboard.press('x'); }
    await gm.page.getByRole('button', { name: /^Begin Combat \(0\)$/ }).waitFor({ timeout: 15000 });
    const combatList = gm.page.getByRole('list', { name: 'Available combatants' });
    for (const cname of ['Kael', 'Ashclaw Marauder']) {
      await clickNormal(combatList.locator('.discovery-item:not(.ineligible)').filter({ hasText: cname }).first(), counter);
    }
    await gm.page.getByLabel('Initiative for Kael', { exact: true }).fill('15');
    await gm.page.getByLabel('Initiative for Ashclaw Marauder', { exact: true }).fill('10');
    await clickNormal(gm.page.getByRole('button', { name: /^Begin Combat \(2\)$/ }).first(), counter);
    await waitUntil(() => live().gameState.combat?.isActive === true, 15000, 'combat active');
    await Promise.all([moveCombatTrackerAside(gm.page), moveCombatTrackerAside(kael.page)]);

    // 3. Kael casts Ember Bolt via UI -> GM confirms consequence
    const receiptsBefore = snapServer().receiptCount;
    const castDlg = await openAdmittedSpell(kael.page, 'Ember Bolt', counter);
    const targetSel = castDlg.locator('label', { hasText: /^Target/ }).locator('select').first();
    const ashOpt = await targetSel.evaluate((el) => Array.from(el.options).find((o) => o.textContent.includes('Ashclaw Marauder'))?.value || '');
    assert.ok(ashOpt, 'Ashclaw Marauder option missing in Supported spell cast');
    await targetSel.selectOption(ashOpt);
    await castDlg.getByLabel('d8 face 1', { exact: true }).fill('6');
    await clickNormal(castDlg.getByRole('button', { name: 'Record physical roll', exact: true }), counter);
    await clickNormal(castDlg.getByRole('button', { name: 'Approve price and send to GM', exact: true }), counter);
    await castDlg.getByText(/Awaiting GM/i).first().waitFor({ state: 'visible', timeout: 10000 });

    await settleEmberCastOnGm(gm.page, 'Ember Bolt', 8, counter);
    await waitUntil(() => snapServer().receiptCount === receiptsBefore + 1, 15000, 'Ember Bolt receipt');
    await castDlg.getByText(/Accepted and paid/i).first().waitFor({ state: 'visible', timeout: 10000 });
    await clickNormal(castDlg.getByRole('button', { name: 'Close', exact: true }), counter);

    const afterCast = snapServer();
    assert.equal(afterCast.kael.ap, 3, 'Kael AP 4 -> 3');
    assert.equal(afterCast.kael.mana, 13, 'Kael Mana 15 -> 13');
    assert.equal(afterCast.ashclaw.hp, 52, 'Ashclaw HP 60 -> 52');

    // 4. GM ends combat cleanly
    await clickNormal(gm.page.locator('.combat-timeline-window-compact button.end-combat').first(), counter);
    await waitUntil(() => live().gameState.combat?.isActive === false, 15000, 'combat ended');

    await gm.page.screenshot({ path: path.join(shotDir, 'combat-settled.png') });
    const pageErrors = clients.flatMap((c) => c.pageErrors);
    const { blocking: localAssetErrors, upstreamMissingIcons } = partitionLocalAssetErrors(
      clients.flatMap((c) => c.localAssetErrors),
      repoRoot
    );
    assert.equal(pageErrors.length, 0, `pageErrors: ${JSON.stringify(pageErrors)}`);
    assert.equal(localAssetErrors.length, 0, `localAssetErrors: ${JSON.stringify(localAssetErrors)}`);

    const journeyMs = Date.now() - journeyT0;
    const td = await teardownJourneyContexts({ clients, gmSock, backend });
    clients = [];
    if (td.errors.length > 0) throw new Error(`Combat teardown failed: ${td.errors.join('; ')}`);

    return {
      id: 'combat',
      passed: true,
      testSetupMs,
      journeyMs,
      cleanupMs: td.cleanupMs,
      normalClickCount: counter.count,
      pageErrorCount: 0,
      localAssetErrorCount: 0,
      bundleSha256: identity.mainJs.sha256,
      screenshot: path.join(shotDir, 'combat-settled.png'),
      details: {
        kaelAfterCast: afterCast.kael,
        ashclawAfterCast: afterCast.ashclaw,
        combatEnded: true,
        privacy,
        ...(upstreamMissingIcons.length ? { upstreamMissingIcons } : {})
      }
    };
  } finally {
    if (clients.length > 0) {
      await teardownJourneyContexts({ clients, gmSock, backend }).catch(() => {});
    }
  }
}

async function runWizardJourney({ stageRoot, repoRoot, browser, staticUrl, identity, outputDir }) {
  const shotDir = path.join(outputDir, 'screenshots');
  fs.mkdirSync(shotDir, { recursive: true });
  const mods = loadStageServerModules(stageRoot, repoRoot);
  const setupT0 = Date.now();
  const seed = await seedPlaytestRoom(mods, { includeBram: true, roomPrefix: 'x04-wizard' });
  const { backend, gmSock, roomId, mapId, kaelChar, bramChar, kaelRef, bramRef, live, snapServer } = seed;
  const counter = { count: 0 };
  let clients = [];

  try {
    clients = await openAndAttachClients(browser, [
      { staticUrl, backendUrl: backend.url(), roomId, mapId, token: 'app-gm', uid: 'app-gm', displayName: 'GM', isGM: true },
      { staticUrl, backendUrl: backend.url(), roomId, mapId, token: 'app-owner', uid: 'app-owner', displayName: 'Kael', isGM: false, character: kaelChar, attachRef: kaelRef },
      { staticUrl, backendUrl: backend.url(), roomId, mapId, token: 'app-ally', uid: 'app-ally', displayName: 'Bram', isGM: false, character: bramChar, attachRef: bramRef }
    ]);
    const [gm, kael, bram] = clients;
    assertBundleLoadedOnClients(clients, identity.mainJs.urlPath, identity.mainJs.sha256);

    const testSetupMs = Date.now() - setupT0;
    const journeyT0 = Date.now();

    const spellbookWin = (page) => page.locator('.wow-window').filter({ has: page.locator('.spellbook-content') }).first();
    const openSpellbook = async (page) => {
      const existing = spellbookWin(page);
      if (await existing.isVisible().catch(() => false)) return existing;
      const direct = page.locator('button[title^="Spellbook"], button[data-original-title^="Spellbook"]').first();
      if (await direct.isVisible().catch(() => false)) {
        await clickNormal(direct, counter);
      } else {
        await clickNormal(page.locator('button[title^="Character ("], button[data-original-title^="Character ("]').first(), counter);
        await clickNormal(page.locator('.wow-nav-flyout-item').filter({ hasText: /Spellbook/i }).first(), counter);
      }
      await existing.waitFor({ state: 'visible', timeout: 15000 });
      await existing.locator('.loading-wrapper').waitFor({ state: 'detached', timeout: 15000 }).catch(() => {});
      return existing;
    };
    const closeSpellbook = async (page) => {
      const detailOverlay = page.locator('.spell-detail-overlay').first();
      if (await detailOverlay.isVisible().catch(() => false)) {
        const closeBtn = detailOverlay.getByRole('button', { name: 'Close', exact: true }).last();
        if (await closeBtn.isVisible().catch(() => false)) await activateButton(closeBtn).catch(() => {});
        await detailOverlay.waitFor({ state: 'detached', timeout: 8000 }).catch(() => {});
      }
      const existing = spellbookWin(page);
      if (!(await existing.isVisible().catch(() => false))) return;
      const dialogClose = page.getByRole('dialog', { name: 'Spellbook', exact: true }).getByRole('button', { name: 'Close', exact: true }).first();
      if (await dialogClose.isVisible().catch(() => false)) await activateButton(dialogClose);
      else await clickNormal(existing.locator('.wow-window-close, button[aria-label="Close"], button[title="Close"]').first(), counter);
      await existing.waitFor({ state: 'hidden', timeout: 10000 }).catch(() => {});
    };
    const clickWizardStep = async (page, name) => {
      const nav = page.getByRole('navigation', { name: 'Spell wizard steps' });
      await clickNormal(nav.getByRole('button', { name: new RegExp(name, 'i') }).first(), counter);
      await page.waitForFunction((pattern) => {
        const navEl = document.querySelector('nav[aria-label="Spell wizard steps"]');
        if (!navEl) return false;
        const re = new RegExp(pattern, 'i');
        return Array.from(navEl.querySelectorAll('button')).some((b) => re.test(b.textContent || '') && b.getAttribute('aria-current') === 'step');
      }, name, { timeout: 10000 });
    };
    const ensureResource = async (page, cardTitle, headerRegexStr, value) => {
      const block = page.locator('.resource-cost-config').filter({
        has: page.locator('.resource-type-name', { hasText: new RegExp(headerRegexStr, 'i') })
      }).first();
      if (!(await block.isVisible().catch(() => false))) {
        await clickNormal(page.locator('.resource-type-option').filter({
          has: page.locator('.resource-type-name', { hasText: new RegExp(`^${cardTitle}$`, 'i') })
        }).first(), counter);
        await block.waitFor({ state: 'visible', timeout: 10000 });
      }
      const input = block.locator('input.resource-input, input[type="number"]').first();
      await input.waitFor({ state: 'visible', timeout: 10000 });
      await input.fill(String(value));
    };
    const findCompactRow = async (book, spellName) => {
      await clickNormal(book.getByRole('button', { name: /Spell Library/i }).first(), counter);
      const trigger = book.locator('.wow-category-dropdown-trigger').first();
      if (await trigger.isVisible().catch(() => false)) {
        const txt = (await trigger.innerText().catch(() => '')).trim();
        if (!/^All Spells$/i.test(txt)) {
          await clickNormal(trigger, counter);
          const itemBtn = book.locator('.wow-category-dropdown-item').filter({ hasText: /^All Spells$/i }).first();
          if (await itemBtn.isVisible().catch(() => false)) await clickNormal(itemBtn, counter);
        }
      }
      const findRow = () => book.locator(`[role="button"][aria-label="${spellName} details"]`).first();
      if (await findRow().isVisible().catch(() => false)) return findRow();
      const prevBtn = book.getByRole('button', { name: 'Previous Page', exact: true }).first();
      const nextBtn = book.getByRole('button', { name: 'Next Page', exact: true }).first();
      for (let i = 0; i < 40 && !(await findRow().isVisible().catch(() => false)); i += 1) {
        if ((await prevBtn.count()) > 0 && (await prevBtn.isEnabled({ timeout: 400 }).catch(() => false))) await clickNormal(prevBtn, counter);
        else break;
      }
      for (let i = 0; i < 40 && !(await findRow().isVisible().catch(() => false)); i += 1) {
        if ((await nextBtn.count()) > 0 && (await nextBtn.isEnabled({ timeout: 400 }).catch(() => false))) await clickNormal(nextBtn, counter);
        else break;
      }
      const row = findRow();
      await row.waitFor({ state: 'visible', timeout: 15000 });
      return row;
    };

    // 1. Bram authors Shared Ember Bolt in Spell Wizard
    const spellName = 'Shared Ember Bolt';
    const bramBook = await openSpellbook(bram.page);
    await clickNormal(bramBook.getByRole('button', { name: /Spell Wizard/i }).first(), counter);

    await clickWizardStep(bram.page, 'Basic Info');
    await bram.page.getByPlaceholder('Enter a name for your spell').fill(spellName);
    await bram.page.getByPlaceholder('Describe what your spell does and how it appears').fill('Hurls a shared bolt of ember flame at a single enemy.');
    await clickNormal(bram.page.locator('.element-name', { hasText: /^Ember$/ }).first(), counter);

    await clickWizardStep(bram.page, 'Spell Type');
    const timingSel = bram.page.locator('#authoredActionTiming');
    if (!(await timingSel.isVisible().catch(() => false))) {
      await clickNormal(bram.page.locator('.spell-type-title', { hasText: /^ACTION$/i }).first(), counter);
      await timingSel.waitFor({ state: 'visible', timeout: 10000 });
    }
    await timingSel.selectOption('IMMEDIATE');

    await clickWizardStep(bram.page, 'Effects');
    await clickNormal(bram.page.locator('.selection-card-title, h4, h3, span, div', { hasText: /^Damage$/ }).first(), counter);
    const immDmg = bram.page.getByText('Immediate Damage', { exact: true }).first();
    if (await immDmg.isVisible().catch(() => false)) await clickNormal(immDmg, counter);
    await bram.page.getByLabel(/Damage formula/i).fill('1d8 + 2');

    const saveMechBtn = bram.page.locator('button.mechanics-config-button').filter({ hasText: /^Saving Throw/i }).first();
    await clickNormal(saveMechBtn, counter);
    const saveDialog = bram.page.locator('.mechanics-popup, .wow-window, [role="dialog"]').filter({ hasText: 'Saving Throw Configuration' }).first();
    await saveDialog.waitFor({ state: 'visible', timeout: 10000 });
    const enableSaveLabel = saveDialog.locator('label.wow-checkbox-label').filter({ hasText: 'Enable Saving Throw' }).first();
    const enableSaveCb = enableSaveLabel.locator('input[type="checkbox"]').first();
    if (await enableSaveCb.isChecked()) {
      await clickNormal(enableSaveLabel, counter);
    }
    assert.equal(await enableSaveCb.isChecked(), false, 'Enable Saving Throw must be unchecked');
    const closeSavePopup = saveDialog.locator('button[aria-label="Close"], button:has-text("Close"), button:has-text("Done"), .close-button').first();
    if (await closeSavePopup.isVisible().catch(() => false)) await clickNormal(closeSavePopup, counter);
    else await bram.page.keyboard.press('Escape');
    await saveDialog.waitFor({ state: 'hidden', timeout: 8000 }).catch(() => {});

    await clickWizardStep(bram.page, 'Targeting');
    await clickNormal(bram.page.locator('.targeting-option-name', { hasText: /^Single Target$/ }).first(), counter);
    await clickNormal(bram.page.locator('.targeting-option-card').filter({ has: bram.page.locator('.targeting-option-name', { hasText: /^Ranged$/ }) }).first(), counter);
    const rangeBox = bram.page.locator('.targeting-params').filter({ hasText: 'Range Distance (feet)' }).first();
    await rangeBox.locator('input[type="range"]').first().fill('60');
    await rangeBox.locator('.range-value', { hasText: /^60 ft$/ }).first().waitFor({ state: 'visible', timeout: 10000 });
    await clickNormal(bram.page.locator('.targeting-option-name', { hasText: /^Enemies$/ }).first(), counter);

    await clickWizardStep(bram.page, 'Resources');
    await ensureResource(bram.page, 'Action Points', 'Action Points', 1);
    await ensureResource(bram.page, 'Mana', '^Mana', 2);

    await clickWizardStep(bram.page, 'Review');
    const compatHost = bram.page.locator('.review-compat-card-host').first();
    await compatHost.waitFor({ state: 'visible', timeout: 10000 });
    const compatText = (await compatHost.innerText()).replace(/\s+/g, ' ').trim();
    assert.match(compatText, /1d8\s*\+\s*2/i);
    assert.match(compatText, /60\s*ft/i);

    await activateButton(bram.page.locator('.review-actions .save-button').first());
    await waitUntil(() => bram.page.evaluate((n) => Boolean(window.__x04Probe.findSavedSpell(n)?.authoredDefinitionId), spellName), 15000, 'Shared Ember Bolt saved on Bram');

    const savedBram = await bram.page.evaluate((n) => window.__x04Probe.findSavedSpell(n), spellName);
    const compiledBram = mods.authoredAbility.definitionFromWizard(clone(savedBram), { roomId, definitionVersion: 1, classId: 'arcanoneer' });
    assert.equal(compiledBram.ok, true);
    const hashBram = mods.definitions.compileDefinition(compiledBram.definition).definitionHash;

    // 2. Bram exports JSON -> Kael imports JSON -> byte-identical definitionHash
    const exportSpellFile = path.join(outputDir, 'shared-ember-bolt-export.json');
    await clickNormal(bramBook.getByRole('button', { name: /Spell Library/i }).first(), counter);
    const [dlSpell] = await Promise.all([
      bram.page.waitForEvent('download', { timeout: 25000 }),
      clickNormal(bramBook.locator('button[title="Export spells to a JSON file"], button:has-text("Export")').first(), counter)
    ]);
    await dlSpell.saveAs(exportSpellFile);
    await closeSpellbook(bram.page);

    const kaelBook = await openSpellbook(kael.page);
    await clickNormal(kaelBook.getByRole('button', { name: /Spell Library/i }).first(), counter);
    const kaelImportBtn = kaelBook.locator('button[title="Import spells from a JSON file"], button:has-text("Import")').first();
    await kaelImportBtn.waitFor({ state: 'visible', timeout: 15000 });
    const [fcSpell] = await Promise.all([
      kael.page.waitForEvent('filechooser', { timeout: 20000 }),
      clickNormal(kaelImportBtn, counter)
    ]);
    await fcSpell.setFiles(exportSpellFile);
    await waitUntil(() => kael.page.evaluate((n) => Boolean(window.__x04Probe.findSavedSpell(n)), spellName), 15000, 'Kael imported Shared Ember Bolt');

    const savedKael = await kael.page.evaluate((n) => window.__x04Probe.findSavedSpell(n), spellName);
    const compiledKael = mods.authoredAbility.definitionFromWizard(clone(savedKael), { roomId, definitionVersion: 1, classId: 'arcanoneer' });
    assert.equal(compiledKael.ok, true);
    const hashKael = mods.definitions.compileDefinition(compiledKael.definition).definitionHash;
    assert.equal(hashKael, hashBram, 'Shared Ember Bolt definitionHash mismatch between Bram and Kael');

    // 3. Kael requests GM review -> GM admits -> Kael equips on Action Bar
    const detailRow = await findCompactRow(kaelBook, spellName);
    await clickNormal(detailRow, counter);
    const detailOverlay = kael.page.locator('.spell-detail-overlay').first();
    await detailOverlay.waitFor({ state: 'visible', timeout: 10000 });
    const reviewGroup = kael.page.getByRole('group', { name: `GM review for ${spellName}`, exact: true });
    await reviewGroup.waitFor({ state: 'visible', timeout: 10000 });
    await reviewGroup.getByLabel('Class binding').selectOption('arcanoneer');
    await activateButton(reviewGroup.getByRole('button', { name: /^Request GM review/i }).first());
    await reviewGroup.getByText(/Sent privately to the GM|Awaiting GM review/i).first().waitFor({ state: 'visible', timeout: 10000 });
    await activateButton(detailOverlay.getByRole('button', { name: 'Close', exact: true }).last());
    await detailOverlay.waitFor({ state: 'detached', timeout: 10000 });

    const gmReviewDetails = gm.page.locator('details.p9-review-requests').first();
    await gmReviewDetails.waitFor({ state: 'attached', timeout: 15000 });
    if (!(await gmReviewDetails.evaluate((el) => el.open))) await clickNormal(gmReviewDetails.locator('summary').first(), counter);
    const gmReviewRegion = gm.page.getByRole('region', { name: 'GM review requests', exact: true });
    await clickNormal(gmReviewRegion.getByRole('button', { name: 'Refresh review requests', exact: true }), counter);
    const reviewCard = gm.page.locator(`article[aria-label="Review request for ${spellName}"][data-review-status="pending"]`).first();
    await reviewCard.waitFor({ state: 'visible', timeout: 15000 });
    await clickNormal(reviewCard.getByRole('button', { name: 'Approve and admit this exact revision', exact: true }), counter);
    await gm.page.locator(`article[aria-label="Review request for ${spellName}"][data-review-status="approved"]`)
      .getByText(/Approved — admitted as version/i).first().waitFor({ state: 'visible', timeout: 15000 });

    const rowToDrag = await findCompactRow(kaelBook, spellName);
    const emptySlot = kael.page.locator('.action-bar .action-slot.empty').first();
    await emptySlot.waitFor({ state: 'visible', timeout: 10000 });
    const targetSlotIndex = await emptySlot.getAttribute('data-slot-index');
    await rowToDrag.dragTo(emptySlot);
    const filledSlot = kael.page.locator(`.action-bar .action-slot.filled[data-slot-index="${targetSlotIndex}"][aria-label="${spellName}"]`).first();
    await filledSlot.waitFor({ state: 'visible', timeout: 10000 });
    await sleep(600);
    await closeSpellbook(kael.page);

    // 4. GM starts combat -> Kael casts Shared Ember Bolt directly from Action Bar -> GM settles
    const navCombat = gm.page.locator('[title^="Combat Initiator"]').first();
    if (await navCombat.count() && await navCombat.isVisible()) await clickNormal(navCombat, counter);
    else { await gm.page.locator('body').click({ position: { x: 700, y: 500 } }); await gm.page.keyboard.press('x'); }
    await gm.page.getByRole('button', { name: /^Begin Combat \(0\)$/ }).waitFor({ timeout: 15000 });
    const combatList = gm.page.getByRole('list', { name: 'Available combatants' });
    for (const cname of ['Kael', 'Bram', 'Ashclaw Marauder']) {
      await clickNormal(combatList.locator('.discovery-item:not(.ineligible)').filter({ hasText: cname }).first(), counter);
    }
    await gm.page.getByLabel('Initiative for Kael', { exact: true }).fill('15');
    await gm.page.getByLabel('Initiative for Bram', { exact: true }).fill('12');
    await gm.page.getByLabel('Initiative for Ashclaw Marauder', { exact: true }).fill('10');
    await clickNormal(gm.page.getByRole('button', { name: /^Begin Combat \(3\)$/ }).first(), counter);
    await waitUntil(() => live().gameState.combat?.isActive === true, 15000, 'combat active');
    await Promise.all([moveCombatTrackerAside(gm.page), moveCombatTrackerAside(kael.page), moveCombatTrackerAside(bram.page)]);

    const receiptsBefore = snapServer().receiptCount;
    await clickNormal(filledSlot, counter);
    let castDlg = kael.page.getByRole('dialog', { name: 'Supported spell cast', exact: true });
    let usedActionBarDirect = await castDlg.waitFor({ state: 'visible', timeout: 5000 }).then(() => true).catch(() => false);
    if (!usedActionBarDirect) {
      castDlg = await openAdmittedSpell(kael.page, spellName, counter);
    }

    const targetSel = castDlg.locator('label', { hasText: /^Target/ }).locator('select').first();
    const ashOpt = await targetSel.evaluate((el) => Array.from(el.options).find((o) => o.textContent.includes('Ashclaw Marauder'))?.value || '');
    assert.ok(ashOpt, 'Ashclaw Marauder option missing in Supported spell cast');
    await targetSel.selectOption(ashOpt);
    await castDlg.getByLabel('d8 face 1', { exact: true }).fill('6');
    await clickNormal(castDlg.getByRole('button', { name: 'Record physical roll', exact: true }), counter);
    await clickNormal(castDlg.getByRole('button', { name: 'Approve price and send to GM', exact: true }), counter);
    await castDlg.getByText(/Awaiting GM/i).first().waitFor({ state: 'visible', timeout: 10000 });

    await settleEmberCastOnGm(gm.page, spellName, 8, counter);
    await waitUntil(() => snapServer().receiptCount === receiptsBefore + 1, 15000, 'Shared Ember Bolt receipt');
    await castDlg.getByText(/Accepted and paid/i).first().waitFor({ state: 'visible', timeout: 10000 });
    await clickNormal(castDlg.getByRole('button', { name: 'Close', exact: true }), counter);

    const afterCast = snapServer();
    assert.equal(afterCast.kael.ap, 3);
    assert.equal(afterCast.kael.mana, 13);
    assert.equal(afterCast.ashclaw.hp, 52);

    await sleep(300);
    for (const c of clients) {
      const kaelHud = await readPartyHudVials(c.page, 'Kael');
      assert.deepEqual(kaelHud, { hp: '40/40', ap: '3/4', mana: '13/15' }, `${c.opts.displayName} Party HUD Kael mismatch: ${JSON.stringify(kaelHud)}`);
      const bramHud = await readPartyHudVials(c.page, 'Bram');
      assert.deepEqual(bramHud, { hp: '26/30', ap: '4/4', mana: '10/10' }, `${c.opts.displayName} Party HUD Bram mismatch: ${JSON.stringify(bramHud)}`);
    }

    await kael.page.screenshot({ path: path.join(shotDir, 'wizard-share-cast.png') });
    const pageErrors = clients.flatMap((c) => c.pageErrors);
    const { blocking: localAssetErrors, upstreamMissingIcons } = partitionLocalAssetErrors(
      clients.flatMap((c) => c.localAssetErrors),
      repoRoot
    );
    assert.equal(pageErrors.length, 0, `pageErrors: ${JSON.stringify(pageErrors)}`);
    assert.equal(localAssetErrors.length, 0, `localAssetErrors: ${JSON.stringify(localAssetErrors)}`);

    const journeyMs = Date.now() - journeyT0;
    const td = await teardownJourneyContexts({ clients, gmSock, backend });
    clients = [];
    if (td.errors.length > 0) throw new Error(`Wizard teardown failed: ${td.errors.join('; ')}`);

    return {
      id: 'wizard',
      passed: true,
      testSetupMs,
      journeyMs,
      cleanupMs: td.cleanupMs,
      normalClickCount: counter.count,
      pageErrorCount: 0,
      localAssetErrorCount: 0,
      bundleSha256: identity.mainJs.sha256,
      screenshot: path.join(shotDir, 'wizard-share-cast.png'),
      details: {
        byteIdenticalDefinitionHash: hashBram === hashKael,
        definitionHash: hashBram,
        usedActionBarDirect,
        kaelAfterCast: afterCast.kael,
        ashclawAfterCast: afterCast.ashclaw,
        ...(upstreamMissingIcons.length ? { upstreamMissingIcons } : {})
      }
    };
  } finally {
    if (clients.length > 0) {
      await teardownJourneyContexts({ clients, gmSock, backend }).catch(() => {});
    }
  }
}

async function runLawsJourney({ browser, staticUrl, identity, outputDir }) {
  const shotDir = path.join(outputDir, 'screenshots');
  fs.mkdirSync(shotDir, { recursive: true });
  const setupT0 = Date.now();

  const rulesResp = await httpGetBuffer(`${staticUrl}/data/rules.json`);
  assert.equal(rulesResp.status, 200, `GET /data/rules.json failed: HTTP ${rulesResp.status}`);
  const rulesJson = JSON.parse(rulesResp.body.toString('utf8'));
  const hasPrismRulebook = Array.isArray(rulesJson) &&
    rulesJson.some((c) => c.id === 'gm-multiplayer') &&
    Boolean(rulesJson.find((c) => c.id === 'core-rules')?.subcategories?.some((s) => s.id === 'glossary'));

  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  const mobileContext = await browser.newContext({ viewport: { width: 375, height: 812 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  const mobilePage = await mobileContext.newPage();

  const pageErrors = [];
  const localAssetErrors = [];
  const loadedAssets = {};

  for (const p of [page, mobilePage]) {
    p.on('pageerror', (err) => pageErrors.push(err.message || String(err)));
    p.on('response', async (resp) => {
      try {
        const u = new URL(resp.url());
        if (!u.origin.startsWith(staticUrl)) return;
        const pathname = u.pathname === '/' ? '/index.html' : u.pathname;
        if (resp.status() >= 400) {
          localAssetErrors.push({ path: pathname, status: resp.status() });
        }
        if (pathname === identity.mainJs.urlPath) {
          const body = await resp.body();
          loadedAssets[pathname] = {
            status: resp.status(),
            sha256: crypto.createHash('sha256').update(body).digest('hex')
          };
        }
      } catch (_) {}
    });
    await p.route('**/*', (route) => {
      const reqUrl = route.request().url();
      if (reqUrl.startsWith(staticUrl) || reqUrl.startsWith('data:') || reqUrl.startsWith('blob:')) {
        return route.continue();
      }
      return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
    });
  }

  const testSetupMs = Date.now() - setupT0;
  const journeyT0 = Date.now();
  const checks = [];

  try {
    // 1. Direct link: Quick Start
    await page.goto(`${staticUrl}/codex/getting-started/quick-start`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForSelector('.rules-section-card', { timeout: 30000 });
    const mainRec = loadedAssets[identity.mainJs.urlPath];
    assert.ok(mainRec && mainRec.status === 200, `Laws page did not load ${identity.mainJs.urlPath}`);
    assert.equal(mainRec.sha256, identity.mainJs.sha256, 'Laws main.js SHA-256 mismatch');
    const hasPrismAnchors = (await page.locator('.rules-section-anchor-btn').count()) > 0;

    const qsText = await page.locator('.rules-section-card').first().innerText();
    const qsOk = hasPrismRulebook
      ? (/Branvig/.test(qsText) && /Ash-Stalker/.test(qsText))
      : /The World Today|Frostwood Reach|Aex/i.test(qsText);
    assert.ok(qsOk, `Quick Start content unexpected: ${qsText.slice(0, 160)}`);
    checks.push({ check: 'Quick Start loads', ok: true, mode: hasPrismRulebook ? 'prism-rulebook' : 'baseline-codex' });

    // 2. Laws quick-search
    const searchTrigger = page.locator('.rules-quick-search-placeholder').first();
    if (await searchTrigger.isVisible().catch(() => false)) {
      await searchTrigger.click();
    } else {
      await page.keyboard.press('Control+k');
    }
    const searchInput = page.locator('.rules-search-input').first();
    await searchInput.waitFor({ state: 'visible', timeout: 5000 });
    await searchInput.fill(hasPrismRulebook ? 'three-tick channel' : 'action points');
    await page.waitForSelector('.rules-search-result-item', { timeout: 5000 });
    const firstResult = page.locator('.rules-search-result-item').first();
    const resText = await firstResult.innerText();
    assert.match(resText, hasPrismRulebook ? /Channel/i : /Action Points|Combat/i);
    await firstResult.click();
    await page.waitForSelector('.rules-section-card, .rules-main', { timeout: 10000 });
    await sleep(300);
    if (hasPrismRulebook && hasPrismAnchors) {
      const chText = await page.locator('.rules-section-card').first().innerText();
      assert.ok(page.url().includes('#channeled-spells-and-interruption') && /Rime Conduit/i.test(chText));
    } else if (hasPrismRulebook) {
      const targetText = await page.locator('.rules-main, .rules-content-area').first().innerText();
      assert.match(targetText, /Channel|Rime Conduit/i);
    } else {
      const targetText = await page.locator('.rules-main, .rules-content-area').first().innerText();
      assert.match(targetText, /Action Points|Combat Basics/i);
    }
    checks.push({ check: 'Laws search navigates to matching section', ok: true });

    // 3. Direct URLs
    const directChecks = hasPrismRulebook
      ? [
          { name: 'Damage order direct link', urlPath: '/codex/combat-system/attacks-damage#damage-order-of-operations', selector: '.rules-section-card', pattern: /Equipment DR.*Flat DR.*Typed Resistance/i, requireAnchorBtn: true },
          { name: 'Spell costs & components direct link', urlPath: '/codex/magic-system/spellcasting#costs-and-components', selector: '.rules-section-card', pattern: /Reusable Focus/i, requireAnchorBtn: true },
          { name: 'Class resources (all 30) direct link', urlPath: '/codex/magic-system/magic-resources#signed-playable-class-loops', selector: '.rules-section-card', pattern: /Hunter Flow/i, requireAnchorBtn: true },
          { name: 'Ward glossary direct link', urlPath: '/codex/core-rules/glossary#combat-and-defense-terms', selector: '.rules-section-card', pattern: /Aegis Ward/i, requireAnchorBtn: true },
          { name: 'GM & Multiplayer trap reveal direct link', urlPath: '/codex/gm-multiplayer/visibility-and-traps#per-player-trap-reveals', selector: '.rules-section-card', pattern: /Reveal → \[Player\]/, requireAnchorBtn: true }
        ]
      : [
          { name: 'Attacks & Damage direct link', urlPath: '/codex/combat-system/attacks-damage', selector: '.rules-section-card', pattern: /Unified Strike|Attack Resolution|Damage/i },
          { name: 'Spellcasting direct link', urlPath: '/codex/magic-system/spellcasting', selector: '.rules-section-card', pattern: /Casting a Spell|Mana|Spell/i },
          { name: 'Magic Resources direct link', urlPath: '/codex/magic-system/magic-resources', selector: '.rules-main, .rules-content-area', pattern: /Magic Resources|Core Resources|Mana/i }
        ];

    for (const c of directChecks) {
      const waitSel = (hasPrismRulebook && !hasPrismAnchors)
        ? '.rules-section-card, .rules-main, .rules-content-area'
        : c.selector;
      const readSel = (hasPrismRulebook && !hasPrismAnchors)
        ? '.rules-main, .rules-content-area'
        : c.selector;
      await page.goto(`${staticUrl}${c.urlPath}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForSelector(waitSel, { timeout: 20000 });
      if (hasPrismRulebook && !hasPrismAnchors) {
        await page.waitForSelector('.rules-section-card', { timeout: 10000 }).catch(() => {});
      }
      let txt = '';
      const initialWaitMs = (hasPrismRulebook && !hasPrismAnchors) ? 2500 : 10000;
      const deadline = Date.now() + initialWaitMs;
      while (Date.now() < deadline) {
        txt = await page.locator(readSel).first().innerText().catch(() => '');
        if (c.pattern.test(txt)) break;
        await sleep(250);
      }
      if (!c.pattern.test(txt) && hasPrismRulebook && !hasPrismAnchors) {
        const tabs = page.locator('.rpg-custom-tab');
        const tabCount = await tabs.count().catch(() => 0);
        for (let t = 0; t < tabCount && !c.pattern.test(txt); t += 1) {
          const tab = tabs.nth(t);
          const cls = (await tab.getAttribute('class').catch(() => '')) || '';
          if (cls.split(/\s+/).includes('active')) continue;
          await tab.click();
          const tabDeadline = Date.now() + 2500;
          while (Date.now() < tabDeadline) {
            txt = await page.locator(readSel).first().innerText().catch(() => '');
            if (c.pattern.test(txt)) break;
            await sleep(200);
          }
        }
      }
      assert.match(txt, c.pattern, `${c.name} text mismatch`);
      if (c.requireAnchorBtn && hasPrismAnchors) {
        assert.ok((await page.locator('.rules-section-anchor-btn').count()) > 0, `${c.name} missing anchor button`);
      }
      checks.push({ check: c.name, ok: true });
    }

    await page.screenshot({ path: path.join(shotDir, 'laws-codex.png') });

    // 4. Narrow screen 375x812 check
    await mobilePage.goto(`${staticUrl}/codex/combat-system/attacks-damage`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await mobilePage.waitForSelector('.rules-section-card', { timeout: 20000 });
    const overflow = await mobilePage.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth
    }));
    assert.ok(overflow.scrollWidth <= overflow.innerWidth + 4, `Mobile horizontal overflow: ${overflow.scrollWidth} > ${overflow.innerWidth}`);
    checks.push({ check: `Narrow screen (${overflow.scrollWidth}px <= ${overflow.innerWidth}px)`, ok: true });

    assert.equal(pageErrors.length, 0, `Laws pageErrors: ${JSON.stringify(pageErrors)}`);
    assert.equal(localAssetErrors.length, 0, `Laws localAssetErrors: ${JSON.stringify(localAssetErrors)}`);

    const journeyMs = Date.now() - journeyT0;
    const cT0 = Date.now();
    await context.close();
    await mobileContext.close();
    return {
      id: 'laws',
      passed: true,
      testSetupMs,
      journeyMs,
      cleanupMs: Date.now() - cT0,
      pageErrorCount: 0,
      localAssetErrorCount: 0,
      bundleSha256: identity.mainJs.sha256,
      screenshot: path.join(shotDir, 'laws-codex.png'),
      details: { hasPrismRulebook, hasPrismAnchors, checks }
    };
  } finally {
    await context.close().catch(() => {});
    await mobileContext.close().catch(() => {});
  }
}

async function runFightUiJourney({ stageRoot, repoRoot, browser, staticUrl, identity, outputDir }) {
  const shotDir = path.join(outputDir, 'screenshots');
  fs.mkdirSync(shotDir, { recursive: true });
  const mods = loadStageServerModules(stageRoot, repoRoot);
  const { actors } = mods;
  const placed = require(path.join(mods.serverRoot, 'services', 'placedEffect'));
  const setupT0 = Date.now();
  const seed = await seedPlaytestRoom(mods, { includeBram: true, roomPrefix: 'x04-fight-ui' });
  const { backend, gmSock, roomId, mapId, kaelChar, bramChar, kaelRef, bramRef, live, snapServer } = seed;
  const counter = { count: 0 };
  const viewport = { width: 1280, height: 720 };
  const trapWorldPos = { x: 225, y: 225 };
  let clients = [];

  try {
    // Admit 2 canonical abilities: Ember Bolt (single-target damage) + Frost Snare (trap).
    const emberDraft = {
      name: 'Ember Bolt',
      description: 'Hurls a bolt of ember flame at an enemy.',
      spellType: 'ACTION',
      typeConfig: { school: 'ember', castTimeType: 'IMMEDIATE' },
      effectTypes: ['damage'],
      effectsMap: { damage: true },
      damageConfig: {
        formula: '1d8 + 2',
        damageType: 'direct',
        resolution: 'DICE',
        elementType: 'ember',
        secondaryElementType: null,
        savingThrow: false,
        savingThrowConfig: { enabled: false },
        hasDotEffect: false,
        criticalConfig: { enabled: false },
        chanceOnHitConfig: { enabled: false }
      },
      targetingConfig: {
        rangeType: 'ranged',
        rangeDistance: 60,
        targetingType: 'single',
        maxTargets: 1,
        selectionMethod: 'manual',
        targetRestrictions: ['enemy']
      },
      targetingMode: 'unified',
      propagation: null,
      resourceCost: {
        components: [],
        materialComponents: '',
        actionPoints: 1,
        mana: 2,
        resourceTypes: ['actionPoints', 'mana'],
        resourceValues: { actionPoints: 1, mana: 2 }
      },
      triggerConfig: {
        global: { logicType: 'AND', compoundTriggers: [] },
        effectTriggers: {},
        conditionalEffects: {},
        buffDebuffTriggers: {},
        requiredConditions: { enabled: false, logicType: 'AND', conditions: [] },
        triggerRole: { mode: 'CONDITIONAL' }
      },
      cooldownConfig: {},
      durationConfig: {},
      trapConfig: {},
      channelingConfig: {}
    };
    const rawEmber = {
      ...emberDraft,
      id: `ember-bolt-fight-ui-${Date.now()}`,
      authoredDefinitionId: uuid(),
      authoredDraft: clone(emberDraft)
    };
    const mappedEmber = mods.authoredAbility.definitionFromWizard(clone(rawEmber), { roomId, definitionVersion: 1, classId: 'arcanoneer' });
    assert.equal(mappedEmber.ok, true, `Ember Bolt definitionFromWizard failed: ${JSON.stringify(mappedEmber)}`);
    const compiledEmber = mods.definitions.compileDefinition(mappedEmber.definition);
    assert.equal(compiledEmber.ok, true, `Ember Bolt compileDefinition failed: ${JSON.stringify(compiledEmber)}`);
    const admitEmber = await ack(gmSock, 'actor_authored_admit', {
      roomId,
      requestId: uuid(),
      expectedRegistryRevision: 0,
      record: rawEmber,
      definitionVersion: 1,
      classId: 'arcanoneer'
    });
    assert.equal(admitEmber?.success, true, `Ember Bolt actor_authored_admit failed: ${JSON.stringify(admitEmber)}`);

    const frostDraft = {
      name: 'Frost Snare',
      description: 'A concealed snare that slows the first trespasser who steps onto it.',
      level: 1,
      spellType: 'ACTION',
      typeConfig: { castTimeType: 'IMMEDIATE' },
      effectTypes: ['control'],
      controlConfig: {
        authoredCondition: {
          profile: mods.authoredAbility.EFFECT_CAPABILITY,
          effect: 'movement',
          movementFeet: -10,
          label: 'Snared',
          expiryPolicy: 'gm-manual',
          durationText: 'Until GM clears',
          gmNote: 'Manual placement timing.'
        }
      },
      targetingConfig: {
        targetingType: 'single',
        rangeType: 'ranged',
        rangeDistance: 30,
        maxTargets: 1,
        targetRestrictions: ['any']
      },
      resourceCost: { actionPoints: 1, mana: 2 }
    };
    const rawFrost = {
      ...frostDraft,
      id: `frost-snare-fight-ui-${Date.now()}`,
      authoredDefinitionId: uuid(),
      authoredDraft: clone(frostDraft)
    };
    const mappedFrost = mods.authoredAbility.definitionFromWizard(clone(rawFrost), { roomId, definitionVersion: 1, classId: 'arcanoneer' });
    assert.equal(mappedFrost.ok, true, `Frost Snare definitionFromWizard failed: ${JSON.stringify(mappedFrost)}`);
    const compiledFrost = mods.definitions.compileDefinition(mappedFrost.definition);
    assert.equal(compiledFrost.ok, true, `Frost Snare compileDefinition failed: ${JSON.stringify(compiledFrost)}`);
    const admitFrost = await ack(gmSock, 'actor_authored_admit', {
      roomId,
      requestId: uuid(),
      expectedRegistryRevision: 1,
      record: rawFrost,
      definitionVersion: 1,
      classId: 'arcanoneer'
    });
    assert.equal(admitFrost?.success, true, `Frost Snare actor_authored_admit failed: ${JSON.stringify(admitFrost)}`);

    // Launch GM, Kael, and Bram on 1280x720 using the real default HUD layout.
    clients = await openAndAttachClients(browser, [
      { staticUrl, backendUrl: backend.url(), roomId, mapId, token: 'app-gm', uid: 'app-gm', displayName: 'GM', isGM: true, viewport, preserveDefaultHudLayout: true },
      { staticUrl, backendUrl: backend.url(), roomId, mapId, token: 'app-owner', uid: 'app-owner', displayName: 'Kael', isGM: false, character: kaelChar, attachRef: kaelRef, viewport, preserveDefaultHudLayout: true },
      { staticUrl, backendUrl: backend.url(), roomId, mapId, token: 'app-ally', uid: 'app-ally', displayName: 'Bram', isGM: false, character: bramChar, attachRef: bramRef, viewport, preserveDefaultHudLayout: true }
    ]);
    const [gm, kael, bram] = clients;
    assertBundleLoadedOnClients(clients, identity.mainJs.urlPath, identity.mainJs.sha256);

    const testSetupMs = Date.now() - setupT0;
    const journeyT0 = Date.now();

    await Promise.all([
      gm.page.locator('.creature-token').filter({ hasText: 'Ashclaw Marauder' }).first().waitFor({ state: 'visible', timeout: 15000 }),
      kael.page.locator('.creature-token').filter({ hasText: 'Ashclaw Marauder' }).first().waitFor({ state: 'visible', timeout: 15000 }),
      bram.page.locator('.creature-token').filter({ hasText: 'Ashclaw Marauder' }).first().waitFor({ state: 'visible', timeout: 15000 }),
      gm.page.locator('.creature-token').filter({ hasText: 'Veiled Lurker' }).first().waitFor({ state: 'visible', timeout: 15000 })
    ]);
    const roomAccessMod = require(path.join(mods.serverRoot, 'services', 'roomAccessService'));
    const hiddenProbeMap = typeof roomAccessMod.projectMapDataForClient === 'function'
      ? roomAccessMod.projectMapDataForClient(
          { id: 'probe', tokens: { 'probe-hidden': { id: 'probe-hidden', state: { hiddenFromPlayers: true } } } },
          { isGM: false, uid: 'app-owner' }
        )
      : null;
    const serverFiltersHiddenTokens = Boolean(hiddenProbeMap && !hiddenProbeMap.tokens?.['probe-hidden']);
    const privacyByClient = {};
    for (const pcClient of [kael, bram]) {
      const privacy = await checkHiddenPrivacy(pcClient.page, mapId, roomId);
      privacyByClient[pcClient.opts.displayName] = { ...privacy, serverHiddenTokenFilterActive: serverFiltersHiddenTokens };
      if (serverFiltersHiddenTokens) {
        assert.deepEqual(privacy, { veiledCanvasCount: 0, storeHasHidden: false, snapshotLeaked: false }, `Hidden creature leaked to ${pcClient.opts.displayName}: ${JSON.stringify(privacy)}`);
      } else {
        assert.equal(privacy.veiledCanvasCount, 0, `Hidden creature rendered on canvas for ${pcClient.opts.displayName}: ${JSON.stringify(privacy)}`);
      }
    }

    // Beat 1 — Start Combat (Zero Window Dragging)
    const navCombat = gm.page.locator('[title^="Combat Initiator"]').first();
    if (await navCombat.count() && await navCombat.isVisible()) await clickNormal(navCombat, counter);
    else { await gm.page.locator('body').click({ position: { x: 640, y: 360 } }); await gm.page.keyboard.press('x'); }

    const beginZeroBtn = gm.page.getByRole('button', { name: /^Begin Combat \(0\)$/ }).first();
    await beginZeroBtn.waitFor({ state: 'visible', timeout: 15000 });
    assertInsideViewport(await beginZeroBtn.boundingBox(), viewport.width, viewport.height, 'Begin Combat (0)');

    const combatList = gm.page.getByRole('list', { name: 'Available combatants' });
    for (const cname of ['Kael', 'Bram', 'Ashclaw Marauder']) {
      await clickNormal(combatList.locator('.discovery-item:not(.ineligible)').filter({ hasText: cname }).first(), counter);
    }
    await gm.page.getByLabel('Initiative for Kael', { exact: true }).fill('15');
    await gm.page.getByLabel('Initiative for Bram', { exact: true }).fill('12');
    await gm.page.getByLabel('Initiative for Ashclaw Marauder', { exact: true }).fill('10');
    await clickNormal(gm.page.getByRole('button', { name: /^Begin Combat \(3\)$/ }).first(), counter);

    await waitUntil(() => live().gameState.combat?.isActive === true, 15000, 'combat active');
    await Promise.all(clients.map((c) => c.page.locator('.combat-timeline-window-compact').first().waitFor({ state: 'visible', timeout: 15000 })));
    assert.equal(
      await gm.page.locator('.combat-timeline-window-compact button.timeline-toggle').first().getAttribute('aria-expanded'),
      'true',
      'Beat 1: GM CombatTimeline must remain expanded by default'
    );

    const beat1GmBoxes = await collectFightUiBoxes(gm.page, viewport.width, viewport.height, ['timeline', 'nextTurn', 'endCombat', 'actionBar', 'kaelToken', 'bramToken', 'ashclawToken']);
    assertBoxesNoOverlap(beat1GmBoxes, fightUiOverlapPairs(beat1GmBoxes, true), 'Beat 1 GM');
    const beat1KaelBoxes = await collectFightUiBoxes(kael.page, viewport.width, viewport.height, ['timeline', 'actionBar', 'kaelToken', 'bramToken', 'ashclawToken']);
    assertBoxesNoOverlap(beat1KaelBoxes, fightUiOverlapPairs(beat1KaelBoxes, true), 'Beat 1 Kael');
    const beat1BramBoxes = await collectFightUiBoxes(bram.page, viewport.width, viewport.height, ['timeline', 'actionBar', 'kaelToken', 'bramToken', 'ashclawToken']);
    assertBoxesNoOverlap(beat1BramBoxes, fightUiOverlapPairs(beat1BramBoxes, true), 'Beat 1 Bram');
    await gm.page.screenshot({ path: path.join(shotDir, '01-combat-started-1280x720.png') });

    // Beat 2 — Targeting, Right-Click Context Menus & Trap Fixes (x04-17 + x04-18)
    const kaelAsh = kael.page.locator('.creature-token').filter({ hasText: 'Ashclaw Marauder' }).first();
    await kaelAsh.click({ button: 'right' });
    const ctxMenu = kael.page.locator('.context-menu-container').first();
    await ctxMenu.waitFor({ state: 'visible', timeout: 10000 });
    assertInsideViewport(await ctxMenu.boundingBox(), viewport.width, viewport.height, 'Beat 2 Kael Ashclaw context menu');

    await kael.page.keyboard.press('Escape');
    await waitUntil(async () => (await kael.page.locator('.context-menu-container').count()) === 0, 5000, 'Escape closes context menu');
    assert.equal(
      await kael.page.locator('.combat-timeline-window-compact button.timeline-toggle').first().getAttribute('aria-expanded'),
      'true',
      'Beat 2: CombatTimeline must stay expanded after Escape closes context menu'
    );
    await assertNoExitConfirmation(kael.page, 'Beat 2 Escape closes context menu');

    await kaelAsh.click({ button: 'right' });
    await ctxMenu.waitFor({ state: 'visible', timeout: 10000 });
    const tokenActionsBtn = ctxMenu.locator('.context-menu-button').filter({ hasText: /^Token Actions$/ }).first();
    await tokenActionsBtn.waitFor({ state: 'visible', timeout: 5000 });
    await tokenActionsBtn.hover();
    const targetMenuBtn = ctxMenu.locator('.context-menu-button').filter({ hasText: /^Target$/ }).first();
    await clickNormal(targetMenuBtn, counter);
    await kael.page.locator('.target-frame').first().waitFor({ state: 'visible', timeout: 10000 });

    const beat2KaelBoxes = await collectFightUiBoxes(kael.page, viewport.width, viewport.height, ['timeline', 'targetHud', 'actionBar', 'kaelToken', 'bramToken', 'ashclawToken']);
    assertBoxesNoOverlap(beat2KaelBoxes, fightUiOverlapPairs(beat2KaelBoxes, true), 'Beat 2 Kael TargetHUD');

    // GM places armed Frost Snare trap from PlacedEffectPanel onto open map tile (225, 225) at 5 ft radius.
    const pePanel = gm.page.getByTestId('placed-effect-panel');
    await pePanel.waitFor({ state: 'visible', timeout: 15000 });
    const ownerSel = pePanel.getByLabel('Placed effect owner', { exact: true });
    const kaelOwnerVal = await ownerSel.evaluate((el) => Array.from(el.options).find((o) => o.textContent.includes('Kael'))?.value || '');
    assert.ok(kaelOwnerVal, 'Placed effect owner option for Kael missing');
    await ownerSel.selectOption(kaelOwnerVal);

    await gm.page.waitForFunction(() => {
      const sel = document.querySelector('select[aria-label="Placed effect ability"]');
      return sel && Array.from(sel.options).some((o) => o.textContent.includes('Frost Snare'));
    }, null, { timeout: 10000 });
    const abilitySel = pePanel.getByLabel('Placed effect ability', { exact: true });
    const frostAbilityVal = await abilitySel.evaluate((el) => Array.from(el.options).find((o) => o.textContent.includes('Frost Snare'))?.value || '');
    assert.ok(frostAbilityVal, 'Placed effect ability option for Frost Snare missing');
    await abilitySel.selectOption(frostAbilityVal);
    await pePanel.getByLabel('Placed effect domain', { exact: true }).selectOption('trap');
    const radiusSel = pePanel.getByLabel('Placed effect radius', { exact: true });
    if (await radiusSel.isEnabled().catch(() => false)) {
      await radiusSel.selectOption('5');
    }
    const armCheckbox = pePanel.getByLabel('Arm placed effect on placement', { exact: true });
    await armCheckbox.waitFor({ state: 'visible', timeout: 10000 });
    if (!(await armCheckbox.isChecked())) await clickNormal(armCheckbox, counter);

    const beforePlaceSnap = snapServer();
    await clickNormal(pePanel.getByRole('button', { name: 'Place on map', exact: true }), counter);
    const peoBar = gm.page.locator('.peo-bar[aria-label="Map placement mode"]').first();
    await peoBar.waitFor({ state: 'visible', timeout: 10000 });
    const peoBoxes = await collectFightUiBoxes(gm.page, viewport.width, viewport.height, ['peoBar', 'actionBar']);
    assertBoxesNoOverlap(peoBoxes, [['peoBar', 'actionBar']], 'Beat 2 PEO Bar');

    const trapScreen = await worldToScreen(gm.page, trapWorldPos.x, trapWorldPos.y);
    assertInsideViewport({ x: trapScreen.x, y: trapScreen.y, width: 1, height: 1 }, viewport.width, viewport.height, 'Beat 2 trap screen point');
    await gm.page.locator('[data-testid="placed-effect-map-catcher"]').click({ position: { x: Math.round(trapScreen.x), y: Math.round(trapScreen.y) } });
    counter.count += 1;

    const placementId = await waitUntil(() => {
      const list = live().gameState[placed.LEDGER_KEY]?.placements || [];
      return list.length === 1 ? list[0].placementId : null;
    }, 10000, 'Frost Snare placement stored on server');
    await gm.page.getByTestId(`placed-marker-${placementId}`).waitFor({ state: 'visible', timeout: 10000 });

    const afterPlaceSnap = snapServer();
    assert.equal(afterPlaceSnap.kael.ap, beforePlaceSnap.kael.ap - 1, 'Armed Frost Snare placement charges 1 AP once');
    assert.equal(afterPlaceSnap.kael.mana, beforePlaceSnap.kael.mana - 2, 'Armed Frost Snare placement charges 2 Mana once');

    // GM real-pointer right-clicks trap marker -> verifies portal outside .peo-root + Reveal submenu lists both Kael & Bram -> reveals Kael only.
    const markerHit = gm.page.getByTestId(`placed-marker-hit-${placementId}`);
    await markerHit.waitFor({ state: 'visible', timeout: 10000 });
    const markerBox = await markerHit.boundingBox();
    assert.ok(markerBox, 'Trap marker hit box missing');
    await gm.page.mouse.move(markerBox.x + markerBox.width / 2, markerBox.y + markerBox.height / 2);
    await sleep(60);
    await gm.page.mouse.down({ button: 'right' });
    await gm.page.mouse.up({ button: 'right' });

    const unifiedMenu = gm.page.locator('.unified-context-menu').first();
    await unifiedMenu.waitFor({ state: 'visible', timeout: 10000 });
    assert.equal(
      await gm.page.locator('.peo-root .unified-context-menu').count(),
      0,
      'Beat 2: .unified-context-menu must portal directly to document.body outside .peo-root'
    );
    assertInsideViewport(await unifiedMenu.boundingBox(), viewport.width, viewport.height, 'Beat 2 unified trap context menu');

    const revealGroup = unifiedMenu.locator('.context-menu-group.has-submenu').filter({ hasText: 'Reveal' }).first();
    await revealGroup.waitFor({ state: 'visible', timeout: 5000 });
    const revealHeaderBox = await revealGroup.boundingBox();
    assert.ok(revealHeaderBox, 'Reveal submenu group box missing');
    await gm.page.mouse.move(revealHeaderBox.x + 24, revealHeaderBox.y + revealHeaderBox.height / 2);
    await sleep(200);

    const kaelRevealBtn = revealGroup.locator('.context-menu-button').filter({ hasText: /^\s*Kael\b/ }).first();
    const bramRevealBtn = revealGroup.locator('.context-menu-button').filter({ hasText: /^\s*Bram\b/ }).first();
    await kaelRevealBtn.waitFor({ state: 'visible', timeout: 5000 });
    await bramRevealBtn.waitFor({ state: 'visible', timeout: 5000 });
    const revealLabels = await revealGroup.locator('.context-menu-button').evaluateAll((els) => els.map((e) => e.textContent.trim()));
    assert.ok(revealLabels.some((l) => /^Kael/.test(l)) && revealLabels.some((l) => /^Bram/.test(l)), `Expected Kael and Bram in Reveal submenu, got ${JSON.stringify(revealLabels)}`);
    await gm.page.screenshot({ path: path.join(shotDir, '02-trap-context-menu-reveal.png') });

    const kaelRevBox = await kaelRevealBtn.boundingBox();
    assert.ok(kaelRevBox, 'Kael Reveal submenu button box missing');
    await gm.page.mouse.move(kaelRevBox.x + kaelRevBox.width / 2, kaelRevBox.y + kaelRevBox.height / 2, { steps: 6 });
    await sleep(80);
    await gm.page.mouse.down();
    await gm.page.mouse.up();
    counter.count += 1;

    await waitUntil(() => {
      const p = live().gameState[placed.LEDGER_KEY]?.placements?.[0];
      return Array.isArray(p?.revealedToUids) && p.revealedToUids.length === 1;
    }, 10000, 'trap revealed to Kael only');
    assert.deepEqual(live().gameState[placed.LEDGER_KEY].placements[0].revealedToUids, ['app-owner']);
    await kael.page.getByTestId(`placed-marker-${placementId}`).waitFor({ state: 'visible', timeout: 10000 });
    assert.equal(await bram.page.locator('[data-testid^="placed-marker-"]').count(), 0, 'Unrevealed Bram must see 0 trap markers');

    // Beat 3 — Token Movement & Map Targeting (TargetPickOverlay) -> Pending Decision + Keyboard Focus
    const kaelTokenLoc = kael.page.locator('.character-token').filter({ hasText: 'Kael' }).first();
    const ptKael0 = await worldToScreen(kael.page, 125, 125);
    const ptKael1 = await worldToScreen(kael.page, 175, 125);
    await dragTokenByPointer(kael.page, kaelTokenLoc, ptKael1.x - ptKael0.x, ptKael1.y - ptKael0.y, counter);
    await waitUntil(() => Math.abs(actors.locate(live(), kaelRef).token.position.x - 175) <= 10, 10000, 'Kael +5ft move reflected on server');

    const ashMapPt = await worldToScreen(kael.page, 225, 125);
    const beforeCastSnap = snapServer();
    const receiptsBeforeCast = beforeCastSnap.receiptCount;
    const castDlg = await openAdmittedSpell(kael.page, 'Ember Bolt', counter);
    await clickNormal(castDlg.getByRole('button', { name: 'Pick on map', exact: true }), counter);

    const tpoBar = kael.page.locator('.tpo-bar[aria-label="Target aiming advisory"]').first();
    await tpoBar.waitFor({ state: 'visible', timeout: 10000 });
    const tpoBoxes = await collectFightUiBoxes(kael.page, viewport.width, viewport.height, ['tpoBar', 'actionBar']);
    assertBoxesNoOverlap(tpoBoxes, [['tpoBar', 'actionBar']], 'Beat 3 TPO Bar');

    await kael.page.locator('.tpo-catcher').click({ position: { x: Math.round(ashMapPt.x), y: Math.round(ashMapPt.y) } });
    counter.count += 1;
    const useTargetBtn = tpoBar.getByRole('button', { name: 'Use target', exact: true });
    await waitUntil(() => useTargetBtn.isEnabled(), 5000, 'Use target button enabled after picking Ashclaw');
    await clickNormal(useTargetBtn, counter);

    await castDlg.waitFor({ state: 'visible', timeout: 10000 });
    const selectedTargetText = await castDlg.locator('label', { hasText: /^Target/ }).locator('select').first()
      .evaluate((el) => el.options[el.selectedIndex]?.textContent || '');
    assert.ok(selectedTargetText.includes('Ashclaw Marauder'), `Expected Ashclaw Marauder selected after map pick, got "${selectedTargetText}"`);
    const focusInsideDialog = await kael.page.evaluate(() => Boolean(document.activeElement?.closest?.('[role="dialog"][aria-label="Supported spell cast"]')));
    assert.equal(focusInsideDialog, true, 'Focus must return inside Supported spell cast dialog after Use target');

    await castDlg.getByLabel('d8 face 1', { exact: true }).fill('6');
    await clickNormal(castDlg.getByRole('button', { name: 'Record physical roll', exact: true }), counter);
    const approveBtn = castDlg.getByRole('button', { name: 'Approve price and send to GM', exact: true });
    await approveBtn.waitFor({ state: 'visible', timeout: 10000 });
    await approveBtn.focus();
    await kael.page.keyboard.press('Space');
    counter.count += 1;
    await castDlg.getByText(/Awaiting GM/i).first().waitFor({ state: 'visible', timeout: 10000 });
    assert.equal(await kael.page.locator('.chat-container, .chat-window, [aria-label="Chat"]').count(), 0, 'Space on Approve must not open Chat');

    await waitUntil(async () => (await gm.page.locator('[data-testid="pending-combat-decisions-hud"] [data-testid="pcd-item"][data-needs-response="true"]').count()) === 1, 10000, 'GM PendingCombatDecisionsHUD actionable item');
    assert.equal(await kael.page.locator('[data-testid="pending-combat-decisions-hud"] [data-testid="pcd-item"][data-needs-response="false"]').count(), 1, 'Kael shows 1 waiting decision');
    assert.equal(await kael.page.locator('[data-testid="pending-combat-decisions-hud"] [data-testid="pcd-item"][data-needs-response="true"]').count(), 0, 'Kael has 0 actionable decisions');
    assert.equal(await bram.page.locator('[data-testid="pending-combat-decisions-hud"] [data-testid="pcd-item"]').count(), 0, 'Bram shows 0 pending decisions');
    await clickNormal(castDlg.getByRole('button', { name: 'Close', exact: true }), counter);

    // Beat 4 — Reaction Window Simultaneously With Pending Decision & Combat Timeline
    const rwPrep = gm.page.locator('details.rw-prepare').first();
    await rwPrep.waitFor({ state: 'visible', timeout: 10000 });
    if (!(await rwPrep.evaluate((el) => el.open))) {
      await clickNormal(rwPrep.locator('summary').first(), counter);
    }

    const trigSourceSel = rwPrep.locator('label', { hasText: 'Trigger source' }).locator('select').first();
    const ashSourceVal = await trigSourceSel.evaluate((el) => Array.from(el.options).find((o) => o.textContent.includes('Ashclaw Marauder'))?.value || '');
    assert.ok(ashSourceVal, 'Reaction Trigger source missing Ashclaw Marauder');
    const camBeforeArrow = await gm.page.evaluate(() => ({
      x: window.__x04Probe.gameStore.getState().cameraX,
      y: window.__x04Probe.gameStore.getState().cameraY
    }));
    await trigSourceSel.focus();
    await gm.page.keyboard.press('ArrowDown');
    const camAfterArrow = await gm.page.evaluate(() => ({
      x: window.__x04Probe.gameStore.getState().cameraX,
      y: window.__x04Probe.gameStore.getState().cameraY
    }));
    assert.deepEqual(camAfterArrow, camBeforeArrow, 'ArrowDown inside <select> must not pan camera');
    await trigSourceSel.selectOption(ashSourceVal);

    const eligibleFieldset = rwPrep.locator('fieldset', { hasText: 'GM-attested eligible owners (private)' }).first();
    for (const pcName of ['Kael', 'Bram']) {
      const cb = eligibleFieldset.locator('label', { hasText: pcName }).locator('input[type="checkbox"]').first();
      if (!(await cb.isChecked())) await clickNormal(cb, counter);
    }
    const sealNoneCb = rwPrep.getByLabel('Seal no GM declarations', { exact: true });
    assert.equal(await sealNoneCb.isChecked(), true, 'Seal no GM declarations must be checked');
    await clickNormal(rwPrep.getByRole('button', { name: 'Seal GM choices and open 8 seconds', exact: true }), counter);

    const bramOverlay = bram.page.locator('.rw-overlay').first();
    await bramOverlay.waitFor({ state: 'visible', timeout: 10000 });
    const bramCardInput = bramOverlay.getByLabel('Card ID or GM-agreed reference', { exact: true });
    await bramCardInput.fill('manual:guard');
    const bramNotesArea = bramOverlay.getByLabel('Private correction / notes', { exact: true });
    await clickNormal(bramNotesArea, counter);
    await bram.page.keyboard.type('c b x');
    const bramFocusAndModals = await bram.page.evaluate(() => ({
      activeTag: document.activeElement?.tagName || null,
      activeVal: document.activeElement?.value || null,
      dialogCount: document.querySelectorAll('[role="dialog"]').length
    }));
    assert.equal(bramFocusAndModals.activeTag, 'TEXTAREA', 'Focus must remain in Bram private notes textarea after typing c b x');
    assert.equal(bramFocusAndModals.activeVal, 'c b x');
    assert.equal(bramFocusAndModals.dialogCount, 0, 'Typing c b x in reaction notes must not open navigation dialogs');
    await clickNormal(bramOverlay.getByRole('button', { name: 'Declare privately', exact: true }), counter);
    await bramOverlay.getByRole('button', { name: 'Record private correction', exact: true }).waitFor({ state: 'visible', timeout: 10000 });

    await Promise.all([
      gm.page.locator('.rw-overlay').first().waitFor({ state: 'visible', timeout: 10000 }),
      kael.page.locator('.rw-overlay').first().waitFor({ state: 'visible', timeout: 10000 })
    ]);
    const [beat4GmBoxes, beat4KaelBoxes, beat4BramBoxes] = await Promise.all([
      collectFightUiBoxes(gm.page, viewport.width, viewport.height, ['timeline', 'nextTurn', 'endCombat', 'acl', 'actionBar', 'reactionOverlay', 'kaelToken', 'bramToken', 'ashclawToken']),
      collectFightUiBoxes(kael.page, viewport.width, viewport.height, ['timeline', 'targetHud', 'actionBar', 'reactionOverlay', 'kaelToken', 'bramToken', 'ashclawToken']),
      collectFightUiBoxes(bram.page, viewport.width, viewport.height, ['timeline', 'actionBar', 'reactionOverlay', 'kaelToken', 'bramToken', 'ashclawToken'])
    ]);
    assertBoxesNoOverlap(beat4GmBoxes, fightUiOverlapPairs(beat4GmBoxes, true), 'Beat 4 GM');
    assertBoxesNoOverlap(beat4KaelBoxes, fightUiOverlapPairs(beat4KaelBoxes, true), 'Beat 4 Kael');
    assertBoxesNoOverlap(beat4BramBoxes, fightUiOverlapPairs(beat4BramBoxes, true), 'Beat 4 Bram');
    await gm.page.screenshot({ path: path.join(shotDir, '03-reaction-window-and-pending-decision.png') });

    // GM settles Kael's pending Ember Bolt without moving CombatTimeline or minimizing .rw-overlay.
    await settleEmberCastOnGm(gm.page, 'Ember Bolt', 8, counter);
    await waitUntil(() => snapServer().receiptCount === receiptsBeforeCast + 1, 15000, 'Ember Bolt settlement receipt');

    const afterCastSnap = snapServer();
    assert.equal(afterCastSnap.ashclaw.hp, 52, 'Ashclaw HP 60 -> 52');
    assert.equal(afterCastSnap.kael.ap, beforeCastSnap.kael.ap - 1, 'Kael AP decremented by 1 for Ember Bolt');
    assert.equal(afterCastSnap.kael.mana, beforeCastSnap.kael.mana - 2, 'Kael Mana decremented by 2 for Ember Bolt');

    await gm.page.locator('.arn-banner').first().waitFor({ state: 'visible', timeout: 10000 });
    const arnBoxes = await collectFightUiBoxes(gm.page, viewport.width, viewport.height, ['arnBanner', 'actionBar', 'reactionOverlay']);
    assertBoxesNoOverlap(arnBoxes, [['arnBanner', 'actionBar'], ['arnBanner', 'reactionOverlay']], 'Beat 4 AcceptedResultNarration');

    // Wait for 8s window auto-close via A17 polling (no manual refresh button click).
    await waitUntil(async () => gm.page.locator('[aria-label="GM private review"]').filter({ hasText: 'manual:guard' }).isVisible().catch(() => false), 15000, '8s reaction window auto-close showing manual:guard');

    // Beat 5 — Turn Advance + Trap Trigger Drag + End Combat
    await clickNormal(gm.page.locator('.combat-timeline-window-compact button.next-turn').first(), counter);
    await waitUntil(() => live().gameState.combat?.currentTurnIndex === 1, 10000, 'combat turn index advanced 0 -> 1 (Bram)');

    await gm.page.locator('.rw-overlay button.rw-minimize-toggle').first().focus();
    await gm.page.keyboard.press('Escape');
    await waitUntil(async () => (await gm.page.locator('.rw-overlay .rw-minimize-toggle').first().getAttribute('aria-expanded')) === 'false', 5000, 'Escape minimizes .rw-overlay');
    assert.equal(
      await gm.page.locator('.combat-timeline-window-compact button.timeline-toggle').first().getAttribute('aria-expanded'),
      'true',
      'Beat 5: CombatTimeline stays expanded when Escape minimizes .rw-overlay'
    );
    await assertNoExitConfirmation(gm.page, 'Beat 5 Escape minimizes .rw-overlay');

    // Bram drags onto unrevealed Frost Snare trap -> triggers once, applies Snared, auto-disarms, zero double-charge.
    const bramTokenLoc = bram.page.locator('.character-token').filter({ hasText: 'Bram' }).first();
    const bramBox = await bramTokenLoc.boundingBox();
    assert.ok(bramBox, 'Bram token bounding box missing');
    const bramTrapScreen = await worldToScreen(bram.page, trapWorldPos.x, trapWorldPos.y);
    const receiptsBeforeTrigger = snapServer().receiptCount;
    await dragTokenByPointer(
      bram.page,
      bramTokenLoc,
      bramTrapScreen.x - (bramBox.x + bramBox.width / 2),
      bramTrapScreen.y - (bramBox.y + bramBox.height / 2),
      counter
    );

    await waitUntil(() => {
      const r = live();
      const p = r.gameState[placed.LEDGER_KEY]?.placements?.[0];
      const bramTok = actors.locate(r, bramRef).token;
      return p?.state === 'disarmed' && (bramTok.state?.conditions || []).some((c) => c.name === 'Snared');
    }, 15000, 'Bram trap trigger disarms trap and applies Snared');

    const placementAfterTrigger = live().gameState[placed.LEDGER_KEY].placements[0];
    const bramConds = actors.locate(live(), bramRef).token.state.conditions;
    const snaredCond = bramConds.find((c) => c.name === 'Snared');
    assert.equal(placementAfterTrigger.disarmedReason, 'triggered');
    assert.equal(placementAfterTrigger.armed, false);
    assert.deepEqual(snaredCond?.effects, { movementSpeed: -10 });
    assert.equal(snapServer().receiptCount, receiptsBeforeTrigger + 1, 'Trap trigger writes exactly 1 receipt');
    assert.equal(snapServer().kael.ap, afterCastSnap.kael.ap, 'Trigger must not double-charge Kael AP');
    assert.equal(snapServer().kael.mana, afterCastSnap.kael.mana, 'Trigger must not double-charge Kael Mana');

    await clickNormal(gm.page.locator('.combat-timeline-window-compact button.end-combat').first(), counter);
    await waitUntil(() => live().gameState.combat?.isActive === false, 15000, 'combat ended');

    await gm.page.screenshot({ path: path.join(shotDir, '04-turn-advanced-and-settled.png') });
    const pageErrors = clients.flatMap((c) => c.pageErrors);
    const { blocking: localAssetErrors, upstreamMissingIcons } = partitionLocalAssetErrors(
      clients.flatMap((c) => c.localAssetErrors),
      repoRoot
    );
    assert.equal(pageErrors.length, 0, `pageErrors: ${JSON.stringify(pageErrors)}`);
    assert.equal(localAssetErrors.length, 0, `localAssetErrors: ${JSON.stringify(localAssetErrors)}`);

    const journeyMs = Date.now() - journeyT0;
    const td = await teardownJourneyContexts({ clients, gmSock, backend });
    clients = [];
    if (td.errors.length > 0) throw new Error(`Fight-UI teardown failed: ${td.errors.join('; ')}`);

    return {
      id: 'fight-ui',
      passed: true,
      testSetupMs,
      journeyMs,
      cleanupMs: td.cleanupMs,
      normalClickCount: counter.count,
      forcedClicks: 0,
      movedUnrelatedWindows: 0,
      pageErrorCount: 0,
      localAssetErrorCount: 0,
      bundleSha256: identity.mainJs.sha256,
      screenshots: [
        path.join(shotDir, '01-combat-started-1280x720.png'),
        path.join(shotDir, '02-trap-context-menu-reveal.png'),
        path.join(shotDir, '03-reaction-window-and-pending-decision.png'),
        path.join(shotDir, '04-turn-advanced-and-settled.png')
      ],
      details: {
        viewport,
        trapWorldPos,
        privacy: privacyByClient,
        trapPlacementCostDelta: {
          ap: afterPlaceSnap.kael.ap - beforePlaceSnap.kael.ap,
          mana: afterPlaceSnap.kael.mana - beforePlaceSnap.kael.mana
        },
        kaelAfterCast: afterCastSnap.kael,
        ashclawAfterCast: afterCastSnap.ashclaw,
        bramSnared: snaredCond,
        trapDisarmedReason: placementAfterTrigger.disarmedReason,
        combatEnded: true,
        ...(upstreamMissingIcons.length ? { upstreamMissingIcons } : {})
      }
    };
  } finally {
    if (clients.length > 0) {
      await teardownJourneyContexts({ clients, gmSock, backend }).catch(() => {});
    }
  }
}

async function runCreatureJourney({ stageRoot, repoRoot, browser, staticUrl, identity, outputDir }) {
  const shotDir = path.join(outputDir, 'screenshots');
  fs.mkdirSync(shotDir, { recursive: true });
  const mods = loadStageServerModules(stageRoot, repoRoot);
  const setupT0 = Date.now();
  const seed = await seedPlaytestRoom(mods, { includeBram: true, roomPrefix: 'x04-creature' });
  const { backend, gmSock, roomId, mapId, bramChar, bramRef, live } = seed;
  const recipe = creatureRecipe.CREATURE_RECIPE;
  const counter = { count: 0 };
  let clients = [];

  const wizard = (page) => page.locator('.creature-wizard-layout');
  const libraryWin = (page) => page.locator('.library-window').first();
  const openBestiary = async (page) => {
    const toolsBtn = page.getByRole('button', { name: 'Tools', exact: true }).first();
    await clickNormal(toolsBtn, counter);
    const libItem = page.getByRole('button', { name: /^Library(?:\s+L)?$/ }).first();
    await clickNormal(libItem, counter);
    await clickNormal(page.getByRole('button', { name: 'Open Bestiary', exact: true }), counter);
    await libraryWin(page).waitFor({ state: 'visible', timeout: 15000 });
  };
  const closeLibrary = async (page) => {
    for (let i = 0; i < 4; i += 1) {
      const btn = libraryWin(page).getByRole('button', { name: 'Close', exact: true }).last();
      if (!(await btn.isVisible().catch(() => false))) break;
      await btn.click().catch(() => {});
      await sleep(120);
    }
  };
  const saveCreatureWizard = async (page) => {
    await clickNormal(wizard(page).getByRole('button', { name: '5 Shop Config', exact: true }), counter);
    await clickNormal(wizard(page).getByRole('button', { name: /^Save Creature/ }), counter);
    await wizard(page).waitFor({ state: 'detached', timeout: 15000 });
  };
  const findCreatureTokensByName = (name) => Object.values(live().gameState.maps[mapId].tokens || {})
    .filter((t) => (t?.name === name || t?.state?.customName === name));
  const moveCreatureTokenServerAndClient = async (tokenId, pos) => {
    gmSock.emit('token_moved', { roomId, mapId, tokenId, position: pos });
    await waitUntil(() => {
      const t = live().gameState.maps[mapId].tokens?.[tokenId];
      return t?.position && Math.abs(t.position.x - pos.x) <= 1 && Math.abs(t.position.y - pos.y) <= 1;
    }, 10000, `server token ${tokenId} move`);
    let lastStates = [];
    try {
      await waitUntil(async () => {
        for (const c of clients) {
          const st = await c.page.evaluate(({ id, targetPos }) => {
            const toks = window.__x04Probe?.creatureStore?.getState?.()?.creatureTokens || [];
            const tok = toks.find((x) => x.id === id);
            return {
              hasTok: Boolean(tok),
              tokenCount: toks.length,
              currentMapId: window.__x04Probe?.mapStore?.getState?.()?.currentMapId || null,
              pos: tok?.position || null,
              ok: Boolean(tok?.position && Math.abs(tok.position.x - targetPos.x) <= 1 && Math.abs(tok.position.y - targetPos.y) <= 1)
            };
          }, { id: tokenId, targetPos: pos }).catch((e) => ({ ok: false, error: e.message }));
          if (!st.ok) await c.page.bringToFront().catch(() => {});
        }
        lastStates = await Promise.all(clients.map((c) => c.page.evaluate(({ id, targetPos }) => {
          const toks = window.__x04Probe?.creatureStore?.getState?.()?.creatureTokens || [];
          const tok = toks.find((x) => x.id === id);
          return {
            hasTok: Boolean(tok),
            tokenCount: toks.length,
            currentMapId: window.__x04Probe?.mapStore?.getState?.()?.currentMapId || null,
            pos: tok?.position || null,
            ok: Boolean(tok?.position && Math.abs(tok.position.x - targetPos.x) <= 1 && Math.abs(tok.position.y - targetPos.y) <= 1)
          };
        }, { id: tokenId, targetPos: pos }).catch((e) => ({ ok: false, error: e.message }))));
        return lastStates.every((s) => s.ok);
      }, 10000, `client token ${tokenId} move sync`);
    } catch (err) {
      throw new Error(`${err.message} (clientStates=${JSON.stringify(clients.map((c, idx) => ({ role: c.opts.displayName, ...lastStates[idx] })))})`);
    }
    await clients[0].page.bringToFront().catch(() => {});
  };
  const ensureHistoryOpen = async (page) => {
    const historyDetails = page.locator('details.arn-history').first();
    await historyDetails.waitFor({ state: 'visible', timeout: 10000 });
    if (!(await historyDetails.evaluate((el) => el.open))) {
      await clickNormal(historyDetails.locator('summary').first(), counter);
    }
  };
  const openTokenInspect = async (page, tokenId) => {
    await page.waitForFunction((id) => Array.from(document.querySelectorAll('.creature-token')).some((el) => {
      const k = Object.keys(el).find((key) => key.startsWith('__reactFiber'));
      for (let f = k ? el[k] : null; f; f = f.return) {
        if (f.memoizedProps?.tokenId === id) {
          el.dataset.x04CreatureTok = id;
          return true;
        }
      }
      return false;
    }), tokenId, { timeout: 15000 });
    const tokLoc = page.locator(`[data-x04-creature-tok="${tokenId}"]`).first();
    await tokLoc.click({ button: 'right' });
    const tokenActionsBtn = page.getByRole('button', { name: /Token Actions/ }).first();
    await tokenActionsBtn.waitFor({ state: 'visible', timeout: 10000 });
    await tokenActionsBtn.hover();
    await clickNormal(page.getByText('Inspect', { exact: true }).last(), counter);
    const inspectWin = page.locator('.wow-window').filter({ has: page.locator('.creature-inspect-container') }).last();
    await inspectWin.waitFor({ state: 'visible', timeout: 15000 });
    const abBtn = inspectWin.getByRole('button', { name: 'Abilities & Spells', exact: true }).first();
    await abBtn.focus();
    await abBtn.press('Enter');
    return inspectWin;
  };
  const closeInspect = async (page) => {
    for (let i = 0; i < 3; i += 1) {
      const win = page.locator('.wow-window').filter({ has: page.locator('.creature-inspect-container') }).last();
      if (!(await win.isVisible().catch(() => false))) break;
      await win.getByRole('button', { name: 'Close', exact: true }).last().click().catch(() => {});
      await sleep(100);
    }
  };
  const snapCopies = (copy1Id, copy2Id) => {
    const r = live();
    const map = r.gameState.maps[mapId];
    const t1 = map.tokens[copy1Id];
    const t2 = map.tokens[copy2Id];
    const b = map.characterTokens['pc-bram'];
    const cd = r.gameState.authoredCooldowns?.entries || [];
    return {
      copy1: {
        hp: t1.state.currentHp, maxHp: t1.state.maxHp,
        mana: t1.state.currentMana, maxMana: t1.state.maxMana,
        ap: t1.state.currentActionPoints, maxAp: t1.state.maxAP ?? t1.stats.maxActionPoints,
        rev: t1.state.actorContract?.revision ?? null,
        pos: t1.position ? { ...t1.position } : null
      },
      copy2: {
        hp: t2.state.currentHp, maxHp: t2.state.maxHp,
        mana: t2.state.currentMana, maxMana: t2.state.maxMana,
        ap: t2.state.currentActionPoints, maxAp: t2.state.maxAP ?? t2.stats.maxActionPoints,
        rev: t2.state.actorContract?.revision ?? null,
        pos: t2.position ? { ...t2.position } : null
      },
      bram: {
        hp: b.character.health.current,
        maxHp: b.character.health.max,
        offHandDie: b.character.equipment?.offHand?.durability || null
      },
      cooldownCount: cd.length,
      receiptCount: mods.actors.ledger(r).receipts.length
    };
  };

  try {
    clients = await openAndAttachClients(browser, [
      { staticUrl, backendUrl: backend.url(), roomId, mapId, token: 'app-gm', uid: 'app-gm', displayName: 'GM', isGM: true },
      { staticUrl, backendUrl: backend.url(), roomId, mapId, token: 'app-ally', uid: 'app-ally', displayName: 'Bram', isGM: false, character: bramChar, attachRef: bramRef }
    ]);
    const [gm, bram] = clients;
    assertBundleLoadedOnClients(clients, identity.mainJs.urlPath, identity.mainJs.sha256);

    const testSetupMs = Date.now() - setupT0;
    const journeyT0 = Date.now();

    // Ensure Bram stays visible to both sessions cleanly before authoring
    await bram.page.locator('.character-token').filter({ hasText: 'Bram' }).first().waitFor({ state: 'visible', timeout: 15000 });

    // ── Track 1: Authoring, Persistence, Reopen, Place 2 Copies ────────────────────────────────
    await openBestiary(gm.page);
    await clickNormal(libraryWin(gm.page).getByRole('button', { name: 'Create New', exact: true }), counter);
    await wizard(gm.page).waitFor({ state: 'visible', timeout: 15000 });
    await wizard(gm.page).locator('#creature-name').fill(recipe.name);

    await clickNormal(wizard(gm.page).getByRole('button', { name: '2 Statistics', exact: true }), counter);
    await clickNormal(wizard(gm.page).locator('button.stats-tab').filter({ hasText: /^Combat$/i }).first(), counter);
    await wizard(gm.page).locator('#stat-maxHp').fill(String(recipe.stats.maxHp));
    await wizard(gm.page).locator('#stat-maxMana').fill(String(recipe.stats.maxMana));
    await wizard(gm.page).locator('#stat-maxActionPoints').fill(String(recipe.stats.maxActionPoints));
    assert.equal(await wizard(gm.page).locator('#stat-currentHp').inputValue(), String(recipe.stats.currentHp));

    await clickNormal(wizard(gm.page).getByRole('button', { name: '3 Abilities', exact: true }), counter);

    // Attach printed attack (Raking Claw: 1d8+2 slicing, 10 ft, 1 AP, 0 Mana)
    await clickNormal(wizard(gm.page).locator('button.create-basic-ability-btn').first(), counter);
    const bac = gm.page.locator('.basic-ability-creator-modal').first();
    await bac.waitFor({ state: 'visible', timeout: 10000 });
    await bac.locator('#ability-name').fill(recipe.printedAttack.name);
    await bac.locator('#ability-description').fill(recipe.printedAttack.description);
    await clickNormal(bac.locator('button.pf-tab').filter({ hasText: /^Effects$/ }).first(), counter);
    await bac.locator('#damage-formula').fill(recipe.printedAttack.formula);
    await bac.locator('#element-type').selectOption(recipe.printedAttack.elementType);
    await clickNormal(bac.locator('button.pf-tab').filter({ hasText: /^Target$/ }).first(), counter);
    await bac.locator('label', { hasText: 'Range (Feet)' }).locator('..').locator('input').first().fill(String(recipe.printedAttack.rangeDistance));
    await clickNormal(bac.locator('button.pf-tab').filter({ hasText: /^Costs$/ }).first(), counter);
    await bac.locator('label', { hasText: 'Action Points' }).locator('..').locator('input').first().fill(String(recipe.printedAttack.actionPoints));
    await bac.locator('label', { hasText: 'Mana Cost' }).locator('..').locator('input').first().fill(String(recipe.printedAttack.mana));
    await clickNormal(bac.getByRole('button', { name: 'Create Ability', exact: true }), counter);
    await bac.waitFor({ state: 'detached', timeout: 10000 });

    // Attach P14-A4 authored ability (Cinder Lance: 1d6+2 ember, 30 ft, 2 AP, 3 Mana, 'any')
    await clickNormal(wizard(gm.page).getByRole('button', { name: 'Add activated ability', exact: true }), counter);
    await wizard(gm.page).getByLabel('Ability name', { exact: true }).fill(recipe.authoredAbility.name);
    await wizard(gm.page).getByRole('combobox', { name: 'Effect', exact: true }).selectOption('damage');
    await wizard(gm.page).getByLabel('Formula', { exact: true }).fill(recipe.authoredAbility.formula);
    await wizard(gm.page).getByLabel('AP price', { exact: true }).fill(String(recipe.authoredAbility.actionPoints));
    await wizard(gm.page).getByLabel('Mana price', { exact: true }).fill(String(recipe.authoredAbility.mana));
    await wizard(gm.page).getByLabel('Range (ft)', { exact: true }).fill(String(recipe.authoredAbility.rangeDistance));
    await wizard(gm.page).getByRole('combobox', { name: 'One target', exact: true }).selectOption(recipe.authoredAbility.targetRestrictions[0]);
    await clickNormal(wizard(gm.page).getByRole('button', { name: 'Keep ability on creature', exact: true }), counter);
    await saveCreatureWizard(gm.page);

    // Search & Reopen in Library to verify full persistence across Save -> Reopen
    await gm.page.locator('.creature-library').getByPlaceholder('Search...', { exact: true }).fill(recipe.name);
    const ashCard = gm.page.locator('.creature-card-wrapper').filter({ hasText: recipe.name }).first();
    await ashCard.waitFor({ state: 'visible', timeout: 10000 });
    await ashCard.click({ button: 'right' });
    await clickNormal(gm.page.getByText('Edit', { exact: true }).last(), counter);
    await wizard(gm.page).waitFor({ state: 'visible', timeout: 15000 });
    await clickNormal(wizard(gm.page).getByRole('button', { name: '2 Statistics', exact: true }), counter);
    await clickNormal(wizard(gm.page).locator('button.stats-tab').filter({ hasText: /^Combat$/i }).first(), counter);
    assert.equal(await wizard(gm.page).locator('#stat-maxHp').inputValue(), '45');
    assert.equal(await wizard(gm.page).locator('#stat-maxMana').inputValue(), '12');
    assert.equal(await wizard(gm.page).locator('#stat-maxActionPoints').inputValue(), '4');
    await clickNormal(wizard(gm.page).getByRole('button', { name: '3 Abilities', exact: true }), counter);
    await wizard(gm.page).getByText(recipe.printedAttack.name).first().waitFor({ state: 'visible', timeout: 10000 });
    await clickNormal(wizard(gm.page).getByRole('button', { name: 'Edit activated ability', exact: true }), counter);
    assert.equal(await wizard(gm.page).getByLabel('Ability name', { exact: true }).inputValue(), recipe.authoredAbility.name);
    await clickNormal(wizard(gm.page).getByRole('button', { name: 'Cancel ability edit', exact: true }), counter);
    await saveCreatureWizard(gm.page);

    // Place two copies onto the active map via Library's normal "Place on Map" control
    await gm.page.locator('.creature-library').getByPlaceholder('Search...', { exact: true }).fill(recipe.name);
    const placeBtn = gm.page.getByRole('button', { name: `Place ${recipe.name} on Map`, exact: true }).first();
    await clickNormal(placeBtn, counter);
    await waitUntil(() => findCreatureTokensByName(recipe.name).length === 1, 15000, 'first copy placed on server');
    await clickNormal(placeBtn, counter);
    await waitUntil(() => findCreatureTokensByName(recipe.name).length === 2, 15000, 'second copy placed on server');
    await closeLibrary(gm.page);

    const [copy1Tok, copy2Tok] = findCreatureTokensByName(recipe.name);
    const copy1Id = copy1Tok.id;
    const copy2Id = copy2Tok.id;
    assert.notEqual(copy1Id, copy2Id, 'Two placed copies must have distinct token IDs');
    assert.equal(copy1Tok.abilities?.length, 1);
    assert.equal(copy2Tok.abilities?.length, 1);
    assert.notEqual(copy1Tok.abilities, copy2Tok.abilities);

    // Wait for both copies to sync across all connected clients and exit local echo window before moving
    await waitUntil(async () => {
      const present = await Promise.all(clients.map((c) => c.page.evaluate((ids) => {
        const toks = window.__x04Probe?.creatureStore?.getState?.()?.creatureTokens || [];
        return ids.every((id) => toks.some((t) => t.id === id));
      }, [copy1Id, copy2Id]).catch(() => false)));
      return present.every(Boolean);
    }, 10000, 'both placed copies present in all client stores');
    await sleep(250);

    // Place Copy 1 adjacent to Bram (125,175 -> 5 ft away at 175,175) and Copy 2 within 10 ft of Copy 1 (275,175)
    await moveCreatureTokenServerAndClient(copy1Id, { x: 175, y: 175 });
    await moveCreatureTokenServerAndClient(copy2Id, { x: 275, y: 175 });

    // Bind & admit Cinder Lance on Copy 1 and Copy 2 via real Inspect UI
    for (const tokId of [copy1Id, copy2Id]) {
      const inspectWin = await openTokenInspect(gm.page, tokId);
      const region = inspectWin.getByRole('region', { name: 'Creature activated ability', exact: true });
      await region.waitFor({ state: 'visible', timeout: 10000 });
      const bindBtn = region.getByRole('button', { name: 'Bind this placed creature', exact: true });
      if (await bindBtn.count()) await clickNormal(bindBtn, counter);
      await clickNormal(region.getByRole('button', { name: 'Refresh room admission', exact: true }), counter);
      const admitBtn = region.getByRole('button', { name: 'Admit for this creature', exact: true });
      if (await admitBtn.count() && await admitBtn.isVisible().catch(() => false)) {
        await clickNormal(admitBtn, counter);
      }
      await region.getByText(/Admitted for immediate damage\/healing/).waitFor({ state: 'visible', timeout: 10000 });
      await inspectWin.getByRole('button', { name: 'Use', exact: true }).first().waitFor({ state: 'visible', timeout: 10000 });
      await closeInspect(gm.page);
    }

    const afterPlacementSnap = snapCopies(copy1Id, copy2Id);
    assert.equal(afterPlacementSnap.copy1.hp, 45);
    assert.equal(afterPlacementSnap.copy1.mana, 12);
    assert.equal(afterPlacementSnap.copy1.ap, 4);
    assert.equal(afterPlacementSnap.copy2.hp, 45);
    assert.equal(afterPlacementSnap.copy2.mana, 12);
    assert.equal(afterPlacementSnap.copy2.ap, 4);
    assert.equal(afterPlacementSnap.cooldownCount, 0);
    await gm.page.screenshot({ path: path.join(shotDir, '01-authored-and-two-copies-placed.png') });

    // ── Track 2: Combat — Printed Attack + Authored Ability ──────────────────────────────────
    // 2a. Bram declares Oaken Bulwark (d8 shield) via Blocking HUD
    const bramBlockingChip = bram.page.locator('button.p12b-chip').first();
    await clickNormal(bramBlockingChip, counter);
    await clickNormal(bram.page.getByRole('button', { name: /Add Oaken Bulwark/ }).first(), counter);
    await clickNormal(bram.page.getByRole('button', { name: 'Save blocking declaration', exact: true }), counter);
    await waitUntil(() => Boolean(live().gameState.maps[mapId].characterTokens['pc-bram']?.state?.equipmentBlocking?.pieces?.length), 10000, 'Bram Oaken Bulwark declaration saved');

    // Copy 1 uses printed Raking Claw (1d8+2 slicing, 10 ft, 1 AP) on Bram -> Block Offer -> Confirm DR
    const receiptsBeforePrinted = snapCopies(copy1Id, copy2Id).receiptCount;
    const inspect1Printed = await openTokenInspect(gm.page, copy1Id);
    await clickNormal(inspect1Printed.getByRole('button', { name: 'Use', exact: true }).first(), counter);
    const clawDlg = gm.page.getByRole('dialog', { name: `${recipe.printedAttack.name} adjudication`, exact: true });
    await clawDlg.waitFor({ state: 'visible', timeout: 10000 });
    const targetSel = clawDlg.getByLabel('Printed attack target', { exact: true });
    await targetSel.selectOption('character:pc-bram');
    await clawDlg.getByLabel('Physical faces', { exact: true }).fill('6');
    await clickNormal(clawDlg.getByRole('button', { name: 'Record physical roll', exact: true }), counter);
    await clickNormal(clawDlg.getByRole('button', { name: 'Offer block roll to PC', exact: true }), counter);
    await clawDlg.getByText(/Block roll offered to PC owner/).waitFor({ state: 'visible', timeout: 10000 });
    await clickNormal(clawDlg.getByRole('button', { name: 'Close', exact: true }), counter);
    await closeInspect(gm.page);

    const bramCard = bram.page.locator('article.p12-gm-card').filter({ hasText: recipe.printedAttack.name }).first();
    await bramCard.waitFor({ state: 'visible', timeout: 10000 });
    await bramCard.getByLabel(/Physical face/i).first().check();
    await bramCard.getByLabel(/Natural face/i).fill('3');
    await clickNormal(bramCard.getByRole('button', { name: 'Approve block roll', exact: true }), counter);

    const gmBlockCard = gm.page.locator('section.p12b-gm article.p12-gm-card').filter({ hasText: recipe.printedAttack.name }).first();
    await gmBlockCard.waitFor({ state: 'visible', timeout: 15000 });
    await clickNormal(gmBlockCard.getByRole('button', { name: 'Confirm and apply', exact: true }), counter);
    await waitUntil(() => snapCopies(copy1Id, copy2Id).receiptCount === receiptsBeforePrinted + 1, 15000, 'Printed attack + block settlement committed');

    const afterPrintedSnap = snapCopies(copy1Id, copy2Id);
    assert.equal(afterPrintedSnap.copy1.ap, 3, 'Copy 1 AP 4 -> 3 after Raking Claw');
    assert.equal(afterPrintedSnap.copy1.mana, 12, 'Copy 1 Mana unchanged on 0-mana printed attack');
    assert.equal(afterPrintedSnap.copy2.ap, 4, 'Copy 2 AP must remain isolated (4)');
    assert.equal(afterPrintedSnap.bram.hp, 21, 'Bram HP 26 -> 21 after 8 slicing - 3 Oaken Bulwark DR = 5');

    // 2b. Copy 1 casts authored Cinder Lance (1d6+2 ember, 30 ft, 2 AP, 3 Mana) on Copy 2 -> DR breakdown & history
    const receiptsBeforeCinder = afterPrintedSnap.receiptCount;
    const inspect1Auth = await openTokenInspect(gm.page, copy1Id);
    await clickNormal(inspect1Auth.getByRole('button', { name: 'Use for this creature', exact: true }), counter);
    const cinderDlg = gm.page.getByRole('dialog', { name: 'Creature ability action', exact: true });
    await cinderDlg.waitFor({ state: 'visible', timeout: 10000 });
    await cinderDlg.getByRole('combobox', { name: 'Creature or primary PC target', exact: true }).selectOption(`creature:${mapId}:${copy2Id}`);
    await cinderDlg.getByLabel('d6 face 1', { exact: true }).fill('4');
    await clickNormal(cinderDlg.getByRole('button', { name: 'Record physical roll', exact: true }), counter);
    await clickNormal(cinderDlg.getByRole('button', { name: 'Validate source, target and retained roll', exact: true }), counter);
    await cinderDlg.getByRole('button', { name: 'Confirm one creature consequence', exact: true }).waitFor({ state: 'visible', timeout: 10000 });

    assert.equal(snapCopies(copy1Id, copy2Id).copy1.ap, 3, 'Preparing Cinder Lance must spend zero AP before confirm');
    const verdictSelect = cinderDlg.locator('label', { hasText: 'Listed defense verdict' }).locator('select').first();
    if (await verdictSelect.isVisible().catch(() => false)) {
      await verdictSelect.selectOption('not-applicable');
    }
    await cinderDlg.getByRole('checkbox').check();
    await cinderDlg.getByLabel('Final damage', { exact: true }).fill('6');
    await cinderDlg.getByText(/6 base HP lost \(45 -> 39 HP/).waitFor({ state: 'visible', timeout: 10000 });
    await clickNormal(cinderDlg.getByRole('button', { name: 'Confirm one creature consequence', exact: true }), counter);
    await cinderDlg.getByText(/^Accepted ·/).waitFor({ state: 'visible', timeout: 15000 });
    await clickNormal(cinderDlg.getByRole('button', { name: 'Finish or explicitly cancel (keep evidence)', exact: true }), counter);
    await cinderDlg.waitFor({ state: 'detached', timeout: 10000 });
    await closeInspect(gm.page);

    const afterAuthoredSnap = snapCopies(copy1Id, copy2Id);
    assert.equal(afterAuthoredSnap.receiptCount, receiptsBeforeCinder + 1, 'Cinder Lance settles in one receipt');
    assert.equal(afterAuthoredSnap.copy1.ap, 1, 'Copy 1 AP 3 -> 1 after Cinder Lance (2 AP)');
    assert.equal(afterAuthoredSnap.copy1.mana, 9, 'Copy 1 Mana 12 -> 9 after Cinder Lance (3 Mana)');
    assert.equal(afterAuthoredSnap.copy2.hp, 39, 'Copy 2 HP 45 -> 39 after 6 ember damage');
    assert.equal(afterAuthoredSnap.copy2.ap, 4, 'Copy 2 AP remains independent (4)');
    assert.equal(afterAuthoredSnap.cooldownCount, 0, 'Cooldowns remain unset per P14-A4 creature contract');

    await ensureHistoryOpen(gm.page);
    const historyArithmetic = gm.page.locator('.arn-history-arithmetic').filter({ hasText: '45 -> 39 HP' }).first();
    await historyArithmetic.waitFor({ state: 'visible', timeout: 10000 });
    await gm.page.screenshot({ path: path.join(shotDir, '02-printed-and-authored-combat-settled.png') });

    // ── Track 3: Recovery — Pending Reload -> Out of Range Zero Spend -> Fresh Legal Settlement ──
    const inspect2Pending = await openTokenInspect(gm.page, copy2Id);
    await clickNormal(inspect2Pending.getByRole('button', { name: 'Use for this creature', exact: true }), counter);
    const pendingDlg = gm.page.getByRole('dialog', { name: 'Creature ability action', exact: true });
    await pendingDlg.waitFor({ state: 'visible', timeout: 10000 });
    await pendingDlg.getByRole('combobox', { name: 'Creature or primary PC target', exact: true }).selectOption(`creature:${mapId}:${copy1Id}`);
    await pendingDlg.getByLabel('d6 face 1', { exact: true }).fill('5');
    await clickNormal(pendingDlg.getByRole('button', { name: 'Record physical roll', exact: true }), counter);
    await clickNormal(pendingDlg.getByRole('button', { name: 'Validate source, target and retained roll', exact: true }), counter);
    await pendingDlg.getByRole('button', { name: 'Confirm one creature consequence', exact: true }).waitFor({ state: 'visible', timeout: 10000 });
    await clickNormal(pendingDlg.getByRole('button', { name: 'Close creature action', exact: true }), counter);
    await closeInspect(gm.page);

    const beforeReloadSnap = snapCopies(copy1Id, copy2Id);
    const pendingEntriesBeforeReload = mods.actors && require(path.join(stageRoot, 'server', 'services', 'spellPayments')).listAll(live());
    const pendingCinder = pendingEntriesBeforeReload.find((e) => e.approval?.source?.tokenId === copy2Id);
    assert.ok(pendingCinder, 'Copy 2 Cinder Lance must be pending on server before reload');

    // Full GM browser reload (clears ephemeral React state and tests server pending restoration)
    await gm.page.goto(`${staticUrl}/game?e2e=app-gm`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await gm.page.waitForFunction(() => Boolean(window.webpackChunkvtt_react && document.querySelector('#root')?.children.length), null, { timeout: 60000 });
    await gm.page.waitForFunction(() => !document.querySelector('.unified-transition-overlay'), null, { timeout: 30000 }).catch(() => {});
    await gm.page.locator('.action-slot').first().waitFor({ state: 'visible', timeout: 60000 });
    const hasIoAfterReload = await gm.page.evaluate(() => typeof window.io === 'function');
    if (!hasIoAfterReload) await gm.page.addScriptTag({ url: `${staticUrl}/integration-io.js` });
    await attachLoadedPageClient(gm.page, gm.opts);

    // Resume via PendingCombatDecisionsHUD
    const pcdHud = gm.page.getByTestId('pending-combat-decisions-hud');
    await pcdHud.waitFor({ state: 'visible', timeout: 15000 });
    const pendingItem = pcdHud.locator('[data-testid="pcd-item"]').filter({ hasText: recipe.authoredAbility.name }).first();
    await pendingItem.waitFor({ state: 'visible', timeout: 10000 });
    await clickNormal(pendingItem.locator('[data-testid="pcd-open-btn"]').first(), counter);

    const resumedDlg = gm.page.getByRole('dialog', { name: 'Creature ability action', exact: true });
    await resumedDlg.waitFor({ state: 'visible', timeout: 10000 });
    await resumedDlg.getByRole('button', { name: 'Confirm one creature consequence', exact: true }).waitFor({ state: 'visible', timeout: 10000 });

    // Move Copy 1 out of 30 ft range (Copy 2 at 275,175 -> Copy 1 to 675,175 = 40 ft > 30 ft) BEFORE confirmation
    await moveCreatureTokenServerAndClient(copy1Id, { x: 675, y: 175 });
    await waitUntil(async () => (await pendingItem.getAttribute('data-validity')) === 'target_out_of_range', 10000, 'Pending HUD marks target_out_of_range');
    await resumedDlg.getByText(/beyond the ability's 30 ft range/).waitFor({ state: 'visible', timeout: 10000 });
    const confirmOorBtn = resumedDlg.getByRole('button', { name: 'Confirm one creature consequence', exact: true });
    assert.equal(await confirmOorBtn.isDisabled(), true, 'Out-of-range pending action must disable confirmation in CreaturePanel');
    await gm.page.screenshot({ path: path.join(shotDir, '03-pending-reloaded-out-of-range-blocked.png') });

    // Prove authoritative server enforcement too: direct actor_consequence via live GM socket fails target_out_of_range with ZERO spend/effect
    const oorCmd = {
      version: 1,
      roomId,
      commandId: uuid(),
      actionEpoch: mods.actors.epoch(live()),
      baseCommitSequence: mods.actors.ledger(live()).commitSequence,
      source: pendingCinder.approval.source,
      target: pendingCinder.approval.target,
      approval: { approvalId: pendingCinder.approval.approvalId, contentHash: pendingCinder.contentHash },
      adjudication: {
        definitionId: pendingCinder.approval.spell.definitionId,
        definitionVersionOrHash: pendingCinder.approval.spell.definitionHash,
        chosenResult: JSON.stringify({
          capability: mods.authoredAbility.CAPABILITY,
          approvalId: pendingCinder.approval.approvalId,
          roll: pendingCinder.approval.roll,
          kind: 'damage',
          damageTypes: ['ember'],
          spellName: recipe.authoredAbility.name,
          sourceName: recipe.name,
          targetName: recipe.name,
          gmConfirmed: true,
          defense: { damageType: 'ember', automated: null, afterDefense: 7, manual: [], ruling: null },
          settlement: {
            tempHpAbsorbed: 0,
            baseHpLost: 7,
            appliedAmount: 7,
            beforeHp: { current: beforeReloadSnap.copy1.hp, temp: 0 },
            finalHp: { current: Math.max(0, beforeReloadSnap.copy1.hp - 7), temp: 0 }
          }
        }),
        finalAmount: 7,
        adjustmentReason: ''
      },
      actors: [
        { ref: pendingCinder.approval.source, expectedRevision: beforeReloadSnap.copy2.rev, finalResources: { ap: { current: 2, temp: 0 }, mana: { current: 9, temp: 0 } } },
        { ref: pendingCinder.approval.target, expectedRevision: beforeReloadSnap.copy1.rev, finalResources: { hp: { current: Math.max(0, beforeReloadSnap.copy1.hp - 7), temp: 0 } } }
      ]
    };
    const oorServerRes = await gm.page.evaluate(async (payload) => new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('ACK timeout: gm.page actor_consequence')), 15000);
      window.__x04Socket.emit('actor_consequence', payload, (res) => { clearTimeout(t); resolve(res); });
    }), oorCmd);
    assert.equal(oorServerRes?.success, false);
    assert.equal(oorServerRes?.code, 'target_out_of_range');

    const afterOorSnap = snapCopies(copy1Id, copy2Id);
    assert.equal(afterOorSnap.copy2.ap, beforeReloadSnap.copy2.ap, 'Out-of-range failure must spend zero AP');
    assert.equal(afterOorSnap.copy2.mana, beforeReloadSnap.copy2.mana, 'Out-of-range failure must spend zero Mana');
    assert.equal(afterOorSnap.copy1.hp, beforeReloadSnap.copy1.hp, 'Out-of-range failure must deal zero HP');
    assert.equal(afterOorSnap.receiptCount, beforeReloadSnap.receiptCount, 'Out-of-range failure must write zero receipts');

    // Cancel stale pending action, move back within 30 ft, submit fresh legal Cinder Lance, settle ONCE
    await clickNormal(resumedDlg.getByRole('button', { name: 'Finish or explicitly cancel (keep evidence)', exact: true }), counter);
    await resumedDlg.waitFor({ state: 'detached', timeout: 10000 });
    await moveCreatureTokenServerAndClient(copy1Id, { x: 225, y: 175 });

    const inspect2Fresh = await openTokenInspect(gm.page, copy2Id);
    await clickNormal(inspect2Fresh.getByRole('button', { name: 'Use for this creature', exact: true }), counter);
    const freshDlg = gm.page.getByRole('dialog', { name: 'Creature ability action', exact: true });
    await freshDlg.waitFor({ state: 'visible', timeout: 10000 });
    await freshDlg.getByRole('combobox', { name: 'Creature or primary PC target', exact: true }).selectOption(`creature:${mapId}:${copy1Id}`);
    await freshDlg.getByLabel('d6 face 1', { exact: true }).fill('3');
    await clickNormal(freshDlg.getByRole('button', { name: 'Record physical roll', exact: true }), counter);
    await clickNormal(freshDlg.getByRole('button', { name: 'Validate source, target and retained roll', exact: true }), counter);
    await freshDlg.getByRole('button', { name: 'Confirm one creature consequence', exact: true }).waitFor({ state: 'visible', timeout: 10000 });
    const freshVerdict = freshDlg.locator('label', { hasText: 'Listed defense verdict' }).locator('select').first();
    if (await freshVerdict.isVisible().catch(() => false)) {
      await freshVerdict.selectOption('not-applicable');
    }
    await freshDlg.getByRole('checkbox').check();
    await freshDlg.getByLabel('Final damage', { exact: true }).fill('5');
    await clickNormal(freshDlg.getByRole('button', { name: 'Confirm one creature consequence', exact: true }), counter);
    await freshDlg.getByText(/^Accepted ·/).waitFor({ state: 'visible', timeout: 15000 });
    await clickNormal(freshDlg.getByRole('button', { name: 'Finish or explicitly cancel (keep evidence)', exact: true }), counter);
    await freshDlg.waitFor({ state: 'detached', timeout: 10000 });
    await closeInspect(gm.page);

    const finalSnap = snapCopies(copy1Id, copy2Id);
    assert.equal(finalSnap.copy2.ap, 2, 'Copy 2 AP 4 -> 2 after fresh Cinder Lance (single spend)');
    assert.equal(finalSnap.copy2.mana, 9, 'Copy 2 Mana 12 -> 9 after fresh Cinder Lance (single spend)');
    assert.equal(finalSnap.copy1.hp, 40, 'Copy 1 HP 45 -> 40 after 5 ember damage settled once');
    assert.equal(finalSnap.receiptCount, beforeReloadSnap.receiptCount + 1, 'Fresh legal action wrote exactly 1 receipt');
    await ensureHistoryOpen(gm.page);
    await gm.page.locator('.arn-history-arithmetic').filter({ hasText: '45 -> 40 HP' }).first().waitFor({ state: 'visible', timeout: 10000 });
    await gm.page.screenshot({ path: path.join(shotDir, '04-fresh-legal-action-settled-once.png') });

    const pageErrors = clients.flatMap((c) => c.pageErrors);
    const { blocking: localAssetErrors } = partitionLocalAssetErrors(clients.flatMap((c) => c.localAssetErrors), repoRoot);
    assert.equal(pageErrors.length, 0, `Creature journey pageErrors: ${JSON.stringify(pageErrors)}`);
    assert.equal(localAssetErrors.length, 0, `Creature journey localAssetErrors: ${JSON.stringify(localAssetErrors)}`);

    const journeyMs = Date.now() - journeyT0;
    const td = await teardownJourneyContexts({ clients, gmSock, backend });
    clients = [];
    if (td.errors.length > 0) throw new Error(`Creature journey teardown failed: ${td.errors.join('; ')}`);

    return {
      id: 'creature',
      passed: true,
      testSetupMs,
      journeyMs,
      cleanupMs: td.cleanupMs,
      normalClickCount: counter.count,
      pageErrorCount: 0,
      localAssetErrorCount: 0,
      bundleSha256: identity.mainJs.sha256,
      screenshots: [
        path.join(shotDir, '01-authored-and-two-copies-placed.png'),
        path.join(shotDir, '02-printed-and-authored-combat-settled.png'),
        path.join(shotDir, '03-pending-reloaded-out-of-range-blocked.png'),
        path.join(shotDir, '04-fresh-legal-action-settled-once.png')
      ],
      details: {
        copy1Id,
        copy2Id,
        afterPlacementSnap,
        afterPrintedSnap,
        afterAuthoredSnap,
        afterOorSnap,
        finalSnap
      }
    };
  } finally {
    if (clients.length > 0) {
      await teardownJourneyContexts({ clients, gmSock, backend }).catch(() => {});
    }
  }
}

async function runMaterialJourney({ stageRoot, repoRoot, browser, staticUrl, identity, outputDir }) {
  const shotDir = path.join(outputDir, 'screenshots');
  fs.mkdirSync(shotDir, { recursive: true });
  const mods = loadStageServerModules(stageRoot, repoRoot);
  const roomAccess = require(path.join(stageRoot, 'server', 'services', 'roomAccessService'));
  const spellPayments = require(path.join(stageRoot, 'server', 'services', 'spellPayments'));
  const setupT0 = Date.now();
  const seed = await seedPlaytestRoom(mods, { includeBram: true, roomPrefix: 'x04-material' });
  const { backend, gmSock, roomId, mapId, kaelChar, kaelRef, live } = seed;
  const counter = { count: 0 };
  let clients = [];
  let ownerSock = null;
  let bystanderSock = null;
  const FOCUS_DEF_ID = 'focus-ruby-lens-v1';
  const REAGENT_DEF_ID = 'reagent-sulfur-pinch-v1';
  const SPELL_NAME = 'Ruby Shard Blast';
  const FOCUS_STACK_ID = 'focus-ruby-lens-stack';
  const REAGENT_STACK_ID = 'reagent-sulfur-pinch-stack';

  try {
    // 1. Owner-only private holdings: Ruby Lens x1 reusable focus + Sulfur Pinch x5 ingredients.
    ownerSock = backend.connect({ token: 'app-owner' });
    await once(ownerSock, 'connect');
    let joinedOwner = once(ownerSock, 'room_joined');
    ownerSock.emit('join_room', { roomId, playerName: 'Kael', password: '' });
    await joinedOwner;
    const seeded = await ack(ownerSock, 'actor_inventory_sync', {
      roomId,
      characterId: kaelChar.id,
      items: [
        { id: FOCUS_STACK_ID, definitionId: FOCUS_DEF_ID, name: 'Ruby Lens', quantity: 1 },
        { id: REAGENT_STACK_ID, definitionId: REAGENT_DEF_ID, name: 'Sulfur Pinch', quantity: 5 }
      ]
    });
    assert.equal(seeded?.success, true, `inventory seed failed: ${JSON.stringify(seeded)}`);

    bystanderSock = backend.connect({ token: 'app-ally' });
    await once(bystanderSock, 'connect');
    const joinedBystander = once(bystanderSock, 'room_joined');
    bystanderSock.emit('join_room', { roomId, playerName: 'Bram', password: '' });
    await joinedBystander;

    // 2. GM admits a damage spell with a reusable focus + consumed reagent linked through B42.
    const draft = {
      name: SPELL_NAME,
      description: 'Immediate ember shard blast using a reusable ruby lens focus and two sulfur pinches.',
      spellType: 'ACTION',
      typeConfig: { school: 'ember', castTimeType: 'IMMEDIATE' },
      effectTypes: ['damage'],
      effectsMap: { damage: true },
      damageConfig: {
        formula: '1d6 + 2',
        damageType: 'direct',
        resolution: 'DICE',
        elementType: 'ember',
        secondaryElementType: null,
        savingThrow: false,
        savingThrowConfig: { enabled: false },
        hasDotEffect: false,
        criticalConfig: { enabled: false },
        chanceOnHitConfig: { enabled: false }
      },
      targetingConfig: {
        rangeType: 'ranged',
        rangeDistance: 30,
        targetingType: 'single',
        maxTargets: 1,
        selectionMethod: 'manual',
        targetRestrictions: ['enemy']
      },
      targetingMode: 'unified',
      propagation: null,
      resourceCost: {
        components: ['somatic', 'material'],
        materialComponents: [
          { definitionId: FOCUS_DEF_ID, name: 'Ruby Lens', consumeOnCast: false, quantityPerCast: 1 },
          { definitionId: REAGENT_DEF_ID, name: 'Sulfur Pinch', consumeOnCast: true, quantityPerCast: 2 }
        ],
        actionPoints: 1,
        mana: 1,
        resourceTypes: ['actionPoints', 'mana'],
        resourceValues: { actionPoints: 1, mana: 1 }
      },
      triggerConfig: {
        global: { logicType: 'AND', compoundTriggers: [] },
        effectTriggers: {},
        conditionalEffects: {},
        buffDebuffTriggers: {},
        requiredConditions: { enabled: false, logicType: 'AND', conditions: [] },
        triggerRole: { mode: 'CONDITIONAL' }
      },
      cooldownConfig: {},
      durationConfig: {},
      trapConfig: {},
      channelingConfig: {}
    };
    const rawSpell = {
      ...draft,
      id: `ruby-shard-${Date.now()}`,
      authoredDefinitionId: uuid(),
      authoredDraft: draft
    };
    const mapped = mods.authoredAbility.definitionFromWizard(clone(rawSpell), { roomId, definitionVersion: 1, classId: 'arcanoneer' });
    assert.equal(mapped.ok, true, `definitionFromWizard failed: ${JSON.stringify(mapped)}`);
    const compiled = mods.definitions.compileDefinition(mapped.definition);
    assert.equal(compiled.ok, true, `compileDefinition failed: ${JSON.stringify(compiled)}`);
    const admitRes = await ack(gmSock, 'actor_authored_admit', {
      roomId,
      requestId: uuid(),
      expectedRegistryRevision: 0,
      record: rawSpell,
      definitionVersion: 1,
      classId: 'arcanoneer'
    });
    assert.equal(admitRes?.success, true, `actor_authored_admit failed: ${JSON.stringify(admitRes)}`);

    clients = await openAndAttachClients(browser, [
      { staticUrl, backendUrl: backend.url(), roomId, mapId, token: 'app-gm', uid: 'app-gm', displayName: 'GM', isGM: true },
      { staticUrl, backendUrl: backend.url(), roomId, mapId, token: 'app-owner', uid: 'app-owner', displayName: 'Kael', isGM: false, character: kaelChar, attachRef: kaelRef }
    ]);
    const [gm, kael] = clients;
    assertBundleLoadedOnClients(clients, identity.mainJs.urlPath, identity.mainJs.sha256);

    const testSetupMs = Date.now() - setupT0;
    const journeyT0 = Date.now();

    const kaelToken = () => mods.actors.locate(live(), kaelRef).token;
    const ledger = () => mods.actors.ledger(live());
    const enemyToken = () => live().gameState.maps[mapId].tokens['enemy-ashclaw'];
    const snapState = () => {
      const k = kaelToken();
      const a = enemyToken();
      return {
        kael: { ap: k.character.actionPoints.current, apMax: k.character.actionPoints.max, mana: k.character.mana.current, maxMana: k.character.mana.max, hp: k.character.health.current },
        ashclaw: { hp: a.state.currentHp },
        receiptCount: ledger().receipts.length
      };
    };
    const ownerItems = async () => {
      const r = await ack(ownerSock, 'actor_inventory_view', { roomId, characterId: kaelChar.id });
      assert.equal(r?.success, true, `owner inventory view failed: ${JSON.stringify(r)}`);
      return r.holdings.items;
    };
    const pageAck = (page, event, payload) => page.evaluate(({ ev, data }) => new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`ack timeout: ${ev}`)), 15000);
      window.__x04Socket.emit(ev, data, (res) => { clearTimeout(t); resolve(res); });
    }), { ev: event, data: payload });
    const qtyOf = (items, defId) => items.filter((i) => i.definitionId === defId).reduce((s, i) => s + (i.quantity || 0), 0);
    const openCast = async () => {
      const dlg = await openAdmittedSpell(kael.page, SPELL_NAME, counter);
      const targetSel = dlg.locator('label', { hasText: /^Target/ }).locator('select').first();
      const ashOpt = await targetSel.evaluate((el) => Array.from(el.options).find((o) => o.textContent.includes('Ashclaw Marauder'))?.value || '');
      assert.ok(ashOpt, 'Ashclaw Marauder option missing in Supported spell cast');
      await targetSel.selectOption(ashOpt);
      return dlg;
    };

    // 3. GM starts combat so the ordinary AP/mana payment path is live.
    const navCombat = gm.page.locator('[title^="Combat Initiator"]').first();
    if (await navCombat.count() && await navCombat.isVisible()) await clickNormal(navCombat, counter);
    else { await gm.page.locator('body').click({ position: { x: 700, y: 500 } }); await gm.page.keyboard.press('x'); }
    await gm.page.getByRole('button', { name: /^Begin Combat \(0\)$/ }).waitFor({ timeout: 15000 });
    const combatList = gm.page.getByRole('list', { name: 'Available combatants' });
    for (const cname of ['Kael', 'Ashclaw Marauder']) {
      await clickNormal(combatList.locator('.discovery-item:not(.ineligible)').filter({ hasText: cname }).first(), counter);
    }
    await gm.page.getByLabel('Initiative for Kael', { exact: true }).fill('15');
    await gm.page.getByLabel('Initiative for Ashclaw Marauder', { exact: true }).fill('10');
    await clickNormal(gm.page.getByRole('button', { name: /^Begin Combat \(2\)$/ }).first(), counter);
    await waitUntil(() => live().gameState.combat?.isActive === true, 15000, 'combat active');
    await Promise.all([moveCombatTrackerAside(gm.page), moveCombatTrackerAside(kael.page)]);

    // 4. First cast via ordinary player button -> ordinary GM button.
    const receiptsBefore = snapState().receiptCount;
    const preFirst = snapState();
    const firstDlg = await openCast();
    await firstDlg.getByLabel('d6 face 1', { exact: true }).fill('4');
    await clickNormal(firstDlg.getByRole('button', { name: 'Record physical roll', exact: true }), counter);
    const preApproval = snapState();
    await clickNormal(firstDlg.getByRole('button', { name: 'Approve price and send to GM', exact: true }), counter);
    await firstDlg.getByText(/Awaiting GM/i).first().waitFor({ state: 'visible', timeout: 15000 });

    // Nothing is paid while approval is pending.
    assert.deepEqual(snapState(), preApproval, 'Pre-approval must not spend AP/mana or change effects');
    const pendingFirstEntry = spellPayments.listAll(live()).filter((e) => e.approval?.source?.tokenId === 'pc-kael');
    assert.equal(pendingFirstEntry.length, 1, `First approval must be pending: ${JSON.stringify(pendingFirstEntry)}`);
    assert.deepEqual(
      (pendingFirstEntry[0].approval.materials || []).map((m) => ({ definitionId: m.definitionId, consumeOnCast: m.consumeOnCast, quantityPerCast: m.quantityPerCast })),
      [
        { definitionId: FOCUS_DEF_ID, consumeOnCast: false, quantityPerCast: 1 },
        { definitionId: REAGENT_DEF_ID, consumeOnCast: true, quantityPerCast: 2 }
      ],
      'Player approval must carry the linked material spec to the server'
    );
    const pendingFirst = await ownerItems();
    assert.equal(qtyOf(pendingFirst, REAGENT_DEF_ID), 5, 'Sulfur Pinch must remain 5 while first approval is pending');
    assert.equal(qtyOf(pendingFirst, FOCUS_DEF_ID), 1, 'Ruby Lens focus must remain owned while first approval is pending');

    const gmCard = gm.page.locator('section.p9-gm article.p9-gm-card').filter({ hasText: SPELL_NAME }).last();
    await gmCard.waitFor({ state: 'visible', timeout: 15000 });
    const gmCardText = (await gmCard.innerText()).replace(/\s+/g, ' ').trim();
    await gm.page.screenshot({ path: path.join(shotDir, '01-first-cast-awaiting-gm.png') });

    await gm.page.evaluate(() => {
      window.__materialProbe = [];
      const socket = window.__x04Socket;
      if (!socket) return;
      for (const ev of ['actor_spell_closed', 'actor_consequence_accepted', 'actor_spell_pending']) {
        socket.on(ev, (payload) => window.__materialProbe.push({ ev, payload }));
      }
    });
    await settleEmberCastOnGm(gm.page, SPELL_NAME, 6, counter);
    try {
      await waitUntil(() => snapState().receiptCount === receiptsBefore + 1, 15000, 'first material cast receipt');
    } catch (err) {
      const diag = {
        probe: await gm.page.evaluate(() => window.__materialProbe || []).catch(() => []),
        pending: spellPayments.listAll(live()).map((e) => ({ approvalId: e.approval?.approvalId, materials: e.approval?.materials, source: e.approval?.source })),
        holdings: live().gameState.privateHoldings,
        receiptCount: (live().gameState.actorConsequences?.receipts || []).length,
        gmSectionText: await gm.page.locator('section.p9-gm').first().innerText().catch(() => ''),
        playerDialogText: await firstDlg.innerText().catch(() => ''),
        state: snapState()
      };
      throw new Error(`${err.message} DIAG=${JSON.stringify(diag)}`);
    }
    await firstDlg.getByText(/Accepted and paid/i).first().waitFor({ state: 'visible', timeout: 10000 });
    await clickNormal(firstDlg.getByRole('button', { name: 'Close', exact: true }), counter);

    const afterFirst = snapState();
    assert.equal(afterFirst.kael.ap, preFirst.kael.ap - 1, 'Exactly 1 AP must be paid once');
    assert.equal(afterFirst.kael.mana, preFirst.kael.mana - 1, 'Exactly 1 mana must be paid once');
    assert.equal(afterFirst.ashclaw.hp, preFirst.ashclaw.hp - 6, 'Exactly one accepted damage effect must apply');
    assert.equal(afterFirst.receiptCount, receiptsBefore + 1, 'One cast must write exactly one receipt');

    const itemsAfterFirst = await ownerItems();
    assert.equal(qtyOf(itemsAfterFirst, FOCUS_DEF_ID), 1, 'Ruby Lens must stay owned after the cast');
    assert.equal(qtyOf(itemsAfterFirst, REAGENT_DEF_ID), 3, 'Sulfur Pinch must drop 5 -> 3');

    const internalReceipts = live().gameState.actorConsequences?.receipts || [];
    const committedReceipt = internalReceipts[internalReceipts.length - 1];
    assert.ok(committedReceipt?.materialTransaction, 'Server commit must contain the private material transaction');
    assert.equal(committedReceipt.materialTransaction.deductions?.[0]?.instanceId, REAGENT_STACK_ID, 'Server-private deduction must name the owner stack id');
    assert.equal(committedReceipt.materialTransaction.deductions?.[0]?.beforeQuantity, 5);
    assert.equal(committedReceipt.materialTransaction.deductions?.[0]?.afterQuantity, 3);
    const publicCommitted = mods.actors.publicReceipt(committedReceipt);
    assert.equal('materialTransaction' in publicCommitted, false, 'Public receipt must strip the private material transaction');
    const publicConsumed = publicCommitted.materialsConsumed || [];
    assert.deepEqual(publicConsumed, [{ definitionId: REAGENT_DEF_ID, name: 'Sulfur Pinch', quantityConsumed: 2 }], `Public receipt materials mismatch: ${JSON.stringify(publicConsumed)}`);

    // 5. Privacy: stack ids and remaining quantities never reach GM/bystander/public projection.
    const gmView = await pageAck(gm.page, 'actor_inventory_view', { roomId, characterId: kaelChar.id });
    assert.equal(gmView?.success, false, 'Unshared GM must not read owner private holdings');
    assert.equal(gmView?.code, 'PRIVATE_DATA_FORBIDDEN');
    const bystanderSockView = await ack(bystanderSock, 'actor_inventory_view', { roomId, characterId: kaelChar.id });
    assert.equal(bystanderSockView?.success, false, 'Bystander must not read owner private holdings');
    assert.equal(bystanderSockView?.code, 'PRIVATE_DATA_FORBIDDEN');
    const gmProjection = roomAccess.projectGameStateForClient(live().gameState, { uid: 'app-gm', isGM: true, room: live() });
    assert.equal('privateHoldings' in gmProjection, false, 'Projection must strip privateHoldings');
    const projectedJson = JSON.stringify(gmProjection);
    const projectionLeaksStackId = projectedJson.includes(REAGENT_STACK_ID);
    const projectionLeaksQuantities = /beforeQuantity|afterQuantity|materialTransaction/.test(projectedJson);
    assert.equal(projectionLeaksStackId, false, 'Projection must not expose private stack ids');
    assert.equal(projectionLeaksQuantities, false, 'Projection must not expose remaining quantities');

    // 6. Reload, then the result history still shows one payment + consumed reagents only.
    await kael.page.goto(`${staticUrl}/game?e2e=app-owner`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await kael.page.waitForFunction(() => Boolean(window.webpackChunkvtt_react && document.querySelector('#root')?.children.length), null, { timeout: 60000 });
    await kael.page.waitForFunction(() => !document.querySelector('.unified-transition-overlay'), null, { timeout: 30000 }).catch(() => {});
    await kael.page.locator('.action-slot').first().waitFor({ state: 'visible', timeout: 60000 });
    if (!(await kael.page.evaluate(() => typeof window.io === 'function'))) {
      await kael.page.addScriptTag({ url: `${staticUrl}/integration-io.js` });
    }
    await attachLoadedPageClient(kael.page, kael.opts);

    const history = kael.page.locator('details.arn-history').first();
    await history.waitFor({ state: 'visible', timeout: 15000 });
    if (!(await history.evaluate((el) => el.open))) await clickNormal(history.locator('summary').first(), counter);
    const historySummary = (await history.locator('summary').first().innerText()).replace(/\s+/g, ' ').trim();
    assert.match(historySummary, /Result history \(1\)/, `Unexpected history after reload: ${historySummary}`);
    const historyTextBeforeExpand = await history.innerText();
    assert.equal((historyTextBeforeExpand.match(/Paid:/g) || []).length, 1, `Expected exactly one payment row after reload: ${historyTextBeforeExpand}`);
    assert.match(historyTextBeforeExpand, /Paid: 1 AP, 1 mana/);
    const historyDetails = history.locator('details.arn-history-details').first();
    if (!(await historyDetails.evaluate((el) => el.open))) await clickNormal(historyDetails.locator('summary').first(), counter);
    await historyDetails.getByText('Materials consumed', { exact: true }).waitFor({ state: 'visible', timeout: 10000 });
    await historyDetails.getByText('Sulfur Pinch ×2', { exact: true }).waitFor({ state: 'visible', timeout: 10000 });
    const historyDetailsText = await historyDetails.innerText();
    assert.equal(/reagent-sulfur-pinch-stack|beforeQuantity|afterQuantity|Ruby Lens/.test(historyDetailsText), false, `History leaked private material detail: ${historyDetailsText}`);
    await kael.page.screenshot({ path: path.join(shotDir, '02-history-after-reload.png') });

    // 7. Second cast waits for GM approval, then the owner removes the reagent.
    const receiptsBeforeSecond = snapState().receiptCount;
    const secondDlg = await openCast();
    await secondDlg.getByLabel('d6 face 1', { exact: true }).fill('3');
    await clickNormal(secondDlg.getByRole('button', { name: 'Record physical roll', exact: true }), counter);
    const preSecondApproval = snapState();
    await clickNormal(secondDlg.getByRole('button', { name: 'Approve price and send to GM', exact: true }), counter);
    await secondDlg.getByText(/Awaiting GM/i).first().waitFor({ state: 'visible', timeout: 15000 });

    const pendingSecond = spellPayments.listAll(live()).filter((e) => e.approval?.source?.tokenId === 'pc-kael');
    assert.equal(pendingSecond.length, 1, `Second approval must be pending before removal: ${JSON.stringify(pendingSecond)}`);
    assert.deepEqual(snapState(), preSecondApproval, 'Pending second approval must not spend AP/mana');

    const removed = await ack(ownerSock, 'actor_inventory_sync', {
      roomId,
      characterId: kaelChar.id,
      items: [{ id: FOCUS_STACK_ID, definitionId: FOCUS_DEF_ID, name: 'Ruby Lens', quantity: 1 }]
    });
    assert.equal(removed?.success, true, `Ingredient removal failed: ${JSON.stringify(removed)}`);
    const itemsAfterRemoval = await ownerItems();
    assert.equal(qtyOf(itemsAfterRemoval, REAGENT_DEF_ID), 0, 'Sulfur Pinch must be removed before confirmation');

    await settleEmberCastOnGm(gm.page, SPELL_NAME, 5, counter);
    let refusalText = null;
    try {
      const refusal = gm.page.getByText(/Missing required reagent|No payment was recorded|material_requirement_unmet/i).first();
      await refusal.waitFor({ state: 'visible', timeout: 15000 });
      refusalText = (await refusal.innerText()).replace(/\s+/g, ' ').trim();
    } catch (_) {}
    await waitUntil(() => spellPayments.listAll(live()).filter((e) => e.approval?.source?.tokenId === 'pc-kael').length === 0, 10000, 'stale second approval closed');
    await gm.page.screenshot({ path: path.join(shotDir, '03-second-cast-refused-zero-spend.png') });

    const afterRefusal = snapState();
    assert.deepEqual(afterRefusal.kael, preSecondApproval.kael, 'Refused confirmation must spend zero AP/mana');
    assert.equal(afterRefusal.ashclaw.hp, preSecondApproval.ashclaw.hp, 'Refused confirmation must apply zero effects');
    assert.equal(afterRefusal.receiptCount, receiptsBeforeSecond, 'Refused confirmation must write zero receipts');
    const itemsAfterRefusal = await ownerItems();
    assert.equal(qtyOf(itemsAfterRefusal, FOCUS_DEF_ID), 1, 'Ruby Lens must remain owned after the refusal');
    assert.equal(qtyOf(itemsAfterRefusal, REAGENT_DEF_ID), 0, 'Removed reagent must not be re-created by the refusal');
    const stillHistory = await kael.page.locator('details.arn-history').first().innerText();
    assert.match(stillHistory, /Result history \(1\)/, 'Refused cast must not add a history entry');
    assert.equal((stillHistory.match(/Paid:/g) || []).length, 1, 'Refused cast must not add a second payment row');

    const pageErrors = clients.flatMap((c) => c.pageErrors);
    const { blocking: localAssetErrors } = partitionLocalAssetErrors(clients.flatMap((c) => c.localAssetErrors), repoRoot);
    assert.equal(pageErrors.length, 0, `Material journey pageErrors: ${JSON.stringify(pageErrors)}`);
    assert.equal(localAssetErrors.length, 0, `Material journey localAssetErrors: ${JSON.stringify(localAssetErrors)}`);

    const journeyMs = Date.now() - journeyT0;
    const td = await teardownJourneyContexts({ clients, gmSock, backend });
    clients = [];
    try { ownerSock?.disconnect(); } catch (_) {}
    try { bystanderSock?.disconnect(); } catch (_) {}
    ownerSock = null;
    bystanderSock = null;
    if (td.errors.length > 0) throw new Error(`Material journey teardown failed: ${td.errors.join('; ')}`);

    return {
      id: 'material',
      passed: true,
      testSetupMs,
      journeyMs,
      cleanupMs: td.cleanupMs,
      normalClickCount: counter.count,
      pageErrorCount: 0,
      localAssetErrorCount: 0,
      bundleSha256: identity.mainJs.sha256,
      screenshots: [
        path.join(shotDir, '01-first-cast-awaiting-gm.png'),
        path.join(shotDir, '02-history-after-reload.png'),
        path.join(shotDir, '03-second-cast-refused-zero-spend.png')
      ],
      details: {
        spellName: SPELL_NAME,
        gmCardText,
        beforeFirst: preFirst,
        afterFirst,
        historyAfterReload: historyTextBeforeExpand,
        historyMaterialsDetail: historyDetailsText,
        pendingSecondBeforeRemoval: pendingSecond.length,
        refusalText,
        afterRefusal,
        holdingsAfterFirst: itemsAfterFirst.map((i) => ({ id: i.instanceId || i.id, definitionId: i.definitionId, quantity: i.quantity })),
        holdingsAfterRefusal: itemsAfterRefusal.map((i) => ({ id: i.instanceId || i.id, definitionId: i.definitionId, quantity: i.quantity })),
        privacy: {
          gmViewCode: gmView?.code,
          bystanderViewCode: bystanderSockView?.code,
          projectionHasPrivateHoldings: 'privateHoldings' in gmProjection,
          projectionLeaksStackId,
          projectionLeaksQuantities
        },
        publicMaterialsConsumed: publicConsumed,
        internalDeduction: committedReceipt.materialTransaction.deductions
      }
    };
  } finally {
    if (clients.length > 0) {
      await teardownJourneyContexts({ clients, gmSock, backend }).catch(() => {});
    }
    try { ownerSock?.disconnect(); } catch (_) {}
    try { bystanderSock?.disconnect(); } catch (_) {}
  }
}

async function runSelectedJourneys({
  journeys,
  stageRoot,
  repoRoot,
  buildDir,
  stagePublicDir,
  identity,
  staticUrl,
  outputDir
}) {
  if (!journeys || journeys.length === 0) {
    return { browser: null, browserPid: null, results: [], totalJourneyMs: 0, browserLaunchMs: 0 };
  }
  const playwrightPath = path.join(repoRoot, 'vtt-react', 'node_modules', 'playwright');
  const { chromium } = require(playwrightPath);

  const launchT0 = Date.now();
  const browser = await chromium.launch({ headless: true });
  const browserLaunchMs = Date.now() - launchT0;
  const browserPid = resolveBrowserPid(browser);

  const results = [];
  const totalT0 = Date.now();
  for (const name of journeys) {
    const jOut = path.join(outputDir, name);
    fs.mkdirSync(jOut, { recursive: true });
    let outcome;
    try {
      if (name === 'combat') {
        outcome = await runCombatJourney({ stageRoot, repoRoot, browser, staticUrl, identity, outputDir: jOut });
      } else if (name === 'wizard') {
        outcome = await runWizardJourney({ stageRoot, repoRoot, browser, staticUrl, identity, outputDir: jOut });
      } else if (name === 'laws') {
        outcome = await runLawsJourney({ browser, staticUrl, identity, outputDir: jOut });
      } else if (name === 'fight-ui') {
        outcome = await runFightUiJourney({ stageRoot, repoRoot, browser, staticUrl, identity, outputDir: jOut });
      } else if (name === 'creature') {
        outcome = await runCreatureJourney({ stageRoot, repoRoot, browser, staticUrl, identity, outputDir: jOut });
      } else if (name === 'material') {
        outcome = await runMaterialJourney({ stageRoot, repoRoot, browser, staticUrl, identity, outputDir: jOut });
      } else {
        throw new Error(`Unsupported journey: ${name}`);
      }
      results.push(outcome);
    } catch (err) {
      results.push({
        id: name,
        passed: false,
        error: err.stack || err.message || String(err),
        bundleSha256: identity.mainJs.sha256
      });
      break;
    }
  }

  return {
    browser,
    browserPid,
    browserLaunchMs,
    results,
    totalJourneyMs: Date.now() - totalT0
  };
}

module.exports = {
  runSelectedJourneys,
  killProcessTree
};
