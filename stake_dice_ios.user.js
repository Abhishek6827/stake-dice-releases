// ==UserScript==
// @name         Stake Dice Progression & Goal HUD (iOS Safari / Mobile / Desktop)
// @namespace    https://github.com/Abhishek6827/stake-dice-releases
// @version      5.2.19
// @description  Overlay Split View, responsive horizontal 3-col HUD, pauseable Universal Timer + Profit Rate, live-only device name dedup, and short Host Code sync.
// @match        *://*/*casino/games/*dice*
// @match        *://*/*casino/games/*roulette*
// @run-at       document-idle
// @updateURL    https://raw.githubusercontent.com/Abhishek6827/stake-dice-releases/main/stake_dice_ios.user.js
// @downloadURL  https://raw.githubusercontent.com/Abhishek6827/stake-dice-releases/main/stake_dice_ios.user.js
// @grant        GM.xmlHttpRequest
// @grant        GM_xmlHttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @connect      192.168.31.193
// @connect      trycloudflare.com
// @connect      *.trycloudflare.com
// @connect      ntfy.sh
// @connect      *
// ==/UserScript==

(function () {
  'use strict';
  if (window.__stakeDiceHudLoaded) return;
  window.__stakeDiceHudLoaded = true;

  const APP_VERSION = '5.2.19';

  // Unthrottled Web Worker timer (prevents Chrome 1000ms background/minimized tab timer throttling)
  const bgSleep = (() => {
    let worker = null;
    let workerOk = false;
    let seq = 0;
    const pending = new Map();
    const fallback = (ms) => new Promise((r) => setTimeout(r, ms));
    try {
      const code = 'self.onmessage=function(e){setTimeout(function(){self.postMessage(e.data.id);},e.data.ms);};';
      const blob = new Blob([code], { type: 'application/javascript' });
      const url = URL.createObjectURL(blob);
      worker = new Worker(url);
      URL.revokeObjectURL(url);
      worker.onmessage = (e) => {
        const fn = pending.get(e.data);
        if (fn) {
          pending.delete(e.data);
          fn();
        }
      };
      worker.onerror = () => {
        workerOk = false;
        const cbs = Array.from(pending.values());
        pending.clear();
        cbs.forEach((fn) => setTimeout(fn, 0));
      };
      workerOk = true;
    } catch (_) {
      workerOk = false;
    }
    return (ms) => {
      if (!workerOk || !worker) return fallback(ms);
      return new Promise((resolve) => {
        const id = ++seq;
        let done = false;
        let guard = null;
        const finish = () => {
          if (done) return;
          done = true;
          if (guard) clearTimeout(guard);
          pending.delete(id);
          resolve();
        };
        guard = setTimeout(finish, ms + 1500);
        pending.set(id, finish);
        try {
          worker.postMessage({ id, ms });
        } catch (_) {
          if (guard) clearTimeout(guard);
          pending.delete(id);
          workerOk = false;
          setTimeout(finish, ms);
        }
      });
    };
  })();
  const MANIFEST_URL = 'https://raw.githubusercontent.com/Abhishek6827/stake-dice-releases/main/stake_dice_version.json';
  const SCRIPT_URL = 'https://raw.githubusercontent.com/Abhishek6827/stake-dice-releases/main/stake_dice_ios.user.js';
  const DEFAULT_SYNC_URL = 'http://192.168.31.193:18765';
  const LOCAL_SYNC_URL = 'http://127.0.0.1:18765';
  const STORAGE_KEY = 'stake_dice_hud_v2_state';
  const PROFILE_ID_KEY = 'stake_dice_shared_identity_v1';
  const OPEN_TABS_KEY = 'stake_dice_open_tabs_v1';
  const TAB_SLOT_SESSION_KEY = 'stake_dice_tab_slot_v1';
  const TAB_HEARTBEAT_TTL_MS = 35000;
  const GAME_MODE_LABELS = {
    dice: 'Dice',
    roulette: 'Roulette (2-Doz)',
  };

  function normalizeGameMode(raw) {
    return String(raw || '').toLowerCase().includes('roulette') ? 'roulette' : 'dice';
  }

  function isRoulettePage() {
    return String(location.pathname || '').toLowerCase().includes('roulette');
  }

  function isRouletteActive() {
    return normalizeGameMode(cfg.gameMode) === 'roulette';
  }

  function numberToDozen(num) {
    const n = parseInt(num, 10);
    if (n >= 1 && n <= 12) return 1;
    if (n >= 13 && n <= 24) return 2;
    if (n >= 25 && n <= 36) return 3;
    return 0;
  }

  function pickLatestTwoDozens(historyTopFirst) {
    if (!Array.isArray(historyTopFirst) || historyTopFirst.length < 3) return null;
    const picked = [];
    for (const num of historyTopFirst) {
      const d = numberToDozen(num);
      if (d > 0 && !picked.includes(d)) {
        picked.push(d);
        if (picked.length === 2) return [picked[0], picked[1]];
      }
    }
    return null;
  }

  function pickTwoDistinctDozens(historyTopFirst) {
    if (!Array.isArray(historyTopFirst)) return null;
    const picked = [];
    for (const num of historyTopFirst) {
      const d = numberToDozen(num);
      if (d > 0 && !picked.includes(d)) {
        picked.push(d);
        if (picked.length === 2) return [picked[0], picked[1]];
      }
    }
    return null;
  }

  function resolveRouletteRoundDozens(historyTopFirst, scoutActive = false, lockedDozens = null, prevDozens = null) {
    if (Array.isArray(lockedDozens) && lockedDozens.length === 2) {
      return { mode: 'bet2', dozens: [lockedDozens[0], lockedDozens[1]], scoutActive: false };
    }
    if (scoutActive) {
      const p3 = pickLatestTwoDozens(historyTopFirst);
      if (p3) return { mode: 'bet2', dozens: [p3[0], p3[1]], scoutActive: false };
      return { mode: 'scout3', dozens: [1, 2, 3], scoutActive: true };
    }
    if (!Array.isArray(historyTopFirst) || historyTopFirst.length === 0) {
      return { mode: 'scout3', dozens: [1, 2, 3], scoutActive: true };
    }
    const pAny = pickTwoDistinctDozens(historyTopFirst);
    if (pAny) return { mode: 'bet2', dozens: [pAny[0], pAny[1]], scoutActive: false };
    if (Array.isArray(prevDozens) && prevDozens.length === 2) {
      return { mode: 'bet2', dozens: [prevDozens[0], prevDozens[1]], scoutActive: false };
    }
    let firstD = 0;
    for (const num of historyTopFirst) {
      const d = numberToDozen(num);
      if (d > 0) { firstD = d; break; }
    }
    if (firstD <= 0) return { mode: 'bet2', dozens: [1, 2], scoutActive: false };
    const secondD = firstD !== 2 ? 2 : 3;
    return { mode: 'bet2', dozens: [firstD, secondD], scoutActive: false };
  }

  function dozenLabel(d) {
    if (d === 1) return '1-12';
    if (d === 2) return '13-24';
    if (d === 3) return '25-36';
    return '0';
  }

  const RESET_DEFAULTS = {
    basePrice: '0.00011250',
    gameMult: '1.3944',
    lossMult: '4',
    maxSteps: 10,
    tier2MaxSteps: 0,
    maxTiers: 2,
    tierMult: '',
    lowBet: '0.1',
    enableStepZero: true,
    enableTier2StepZero: true,
    lowLossTrigger: 0,
    tier2LowLossOnly: false,
    tier2GateWait: false,
    seriesWaitB: false,
    seriesGuard: false,
    autoSwitchEnabled: false,
    autoSwitchBase: '10',
    autoSwitchSteps: 2,
    coldCapRounds: 0,
    maxSessionRounds: 0,
    switchAfterStep: 0,
    afterMult: '2',
    reloadAtStep: 10,
    reloadWaitSec: 10,
    maxRunMinutes: '0',
    deficitIgnore: '0',
    disableLoopOnReload: false,
    interval: 2.0,
    deepShiftStep: 0,
    deepPayout: '2.0',
    deepLossMult: '2.2',
    flipOnLosses: 0,
    winBrakePct: 0,
    jitterPct: 0,
    trailLockPct: 0,
    sideMode: 'off',
    sideVal: '5',
    sideFlipLow: true,
  };

  const SIDE_MODE_LABELS = {
    off: 'O/U: Fixed',
    rounds: 'O/U: Rounds',
    minutes: 'O/U: Mins',
  };

  function normalizeSideMode(raw) {
    const k = String(raw || '').toLowerCase();
    if (k.includes('round')) return 'rounds';
    if (k.includes('min') || k.includes('time')) return 'minutes';
    return 'off';
  }

  const STRATEGY_LABELS = {
    multiplier: 'Multiplier (4x / Custom)',
    tiered_recovery: 'Tiered Recovery (Multi-Tier)',
    wait_b_trigger: 'Wait-B Trigger (0.1 -> Step)',
    wait_b_aa: 'Wait-B on AA (2-Loss -> Low)',
    wait_b_dynamic: 'Wait-B Dynamic (O/U + Custom)',
    multi_series: 'Series (1-Loss Rotate)',
    dynamic_adaptive: 'Dynamic (Step + Live Guard)',
    fibonacci: 'Fibonacci (Low Risk)',
    dalembert: "D'Alembert (+1 Base)",
    paroli: 'Paroli (Win-Streak)',
  };

  function isTieredStrat(s) {
    return s === 'tiered_recovery' || s === 'wait_b_trigger' || s === 'wait_b_aa' || s === 'wait_b_dynamic' || s === 'multi_series' || s === 'dynamic_adaptive';
  }
  function isScoutStrat(s) {
    return s === 'wait_b_trigger' || s === 'wait_b_aa' || s === 'wait_b_dynamic' || s === 'multi_series' || s === 'dynamic_adaptive';
  }
  function hasStepZeroRepeat(s) {
    return s === 'wait_b_trigger' || s === 'wait_b_dynamic' || s === 'multi_series';
  }
  function lowLossTriggerCount(c = cfg, tier = null) {
    if (normalizeGameMode(c.gameMode) === 'roulette' || !hasStepZeroRepeat(c.strategy)) return 0;
    const n = Math.max(0, parseInt(c.lowLossTrigger || '0', 10) || 0);
    if (n <= 0) return 0;
    if (tier !== null && tier !== undefined && Boolean(c.tier2LowLossOnly) && (Number(tier) || 1) < 2) return 0;
    return n;
  }
  function holdStepForTier(c = cfg, tier = 1) {
    if (String(c.strategy || '') === 'paroli') return 0;
    const stepN = Math.max(1, parseInt(c.holdAtStep || '2', 10) || 2);
    if ((Number(tier) || 1) >= 2) return c.holdTier2Enabled ? stepN : 0;
    return c.holdEnabled ? stepN : 0;
  }

  function initialStepForStrategy(s, gm = cfg.gameMode, step0On = cfg.enableStepZero, tier = 1, t2Step0On = cfg.enableTier2StepZero, lowLossTrig = cfg.lowLossTrigger, t2LowLossOnly = cfg.tier2LowLossOnly) {
    if (normalizeGameMode(gm) === 'roulette' || !hasStepZeroRepeat(s)) return 1;
    const llActiveForTier = (parseInt(lowLossTrig || '0', 10) || 0) > 0 && (!Boolean(t2LowLossOnly) || (Number(tier) || 1) >= 2);
    if (llActiveForTier) return 1;
    if ((Number(tier) || 1) >= 2) return t2Step0On !== false ? 0 : 1;
    return step0On !== false ? 0 : 1;
  }
  function effectiveMaxSteps(c = cfg, tier = 1) {
    const baseS = Math.max(1, parseInt(c.maxSteps || '1', 10) || 1);
    if ((Number(tier) || 1) >= 2) {
      const t2S = Math.max(0, parseInt(c.tier2MaxSteps || '0', 10) || 0);
      if (t2S > 0) return t2S;
    }
    return baseS;
  }
  function isCustomDynamicStrat(s) {
    return s === 'dynamic_adaptive' || s === 'wait_b_dynamic';
  }

  function isEffectiveTiered(c = cfg) {
    return normalizeGameMode(c.gameMode) === 'roulette' || isTieredStrat(c.strategy);
  }
  function isEffectiveScout(c = cfg) {
    return normalizeGameMode(c.gameMode) !== 'roulette' && isScoutStrat(c.strategy);
  }

  function effectivePayoutStr(c = cfg, stepIndex = 1, isScout = false) {
    if (normalizeGameMode(c.gameMode) === 'roulette') return '3';
    const baseP = String(c.gameMult || '1.3944').trim() || '1.3944';
    if (isScout) return baseP;
    const deepStep = Math.max(0, parseInt(c.deepShiftStep || '0', 10) || 0);
    const step = (stepIndex | 0) <= 0 ? 1 : (stepIndex | 0);
    if (deepStep > 0 && step >= deepStep) {
      const dp = String(c.deepPayout || '2.0').trim();
      if ((parseFloat(dp) || 0) >= 1.02) return dp;
    }
    return baseP;
  }

  function computeJitteredMs(intervalSec, jitterPct) {
    const baseMs = Math.max(250, (parseFloat(intervalSec) || 2.0) * 1000);
    const jp = Math.max(0, Math.min(60, parseInt(jitterPct || '0', 10) || 0));
    if (jp <= 0) return baseMs;
    const factor = 1.0 + ((Math.random() * 2.0 - 1.0) * (jp / 100.0));
    return Math.max(250, Math.round(baseMs * factor));
  }

  function fib(n) {
    let a = 1, b = 1;
    for (let i = 1; i < n; i++) [a, b] = [b, a + b];
    return a;
  }

  function resolveDecimals(baseStr, mode) {
    if (mode === 'crypto8') return 8;
    if (mode === 'inr') return 0;
    const s = String(baseStr || '').trim();
    const idx = s.indexOf('.');
    return idx >= 0 ? Math.min(12, s.length - idx - 1) : 0;
  }

  function formatNum(val, dec) {
    const n = Number(val);
    if (!Number.isFinite(n)) return '0';
    return dec <= 0 ? String(Math.round(n)) : n.toFixed(dec);
  }

  function formatDuration(sec) {
    const t = Math.max(0, Math.floor(sec));
    const h = String(Math.floor(t / 3600)).padStart(2, '0');
    const m = String(Math.floor((t % 3600) / 60)).padStart(2, '0');
    const s = String(t % 60).padStart(2, '0');
    return `${h}:${m}:${s}`;
  }

  function computeStepStr(cfg, stepIndex, tier = 1) {
    const baseClean = String(cfg.basePrice || RESET_DEFAULTS.basePrice).trim();
    const base = parseFloat(baseClean) || 0;
    const mult = parseFloat(cfg.lossMult) || 1;
    const swStep = Math.max(0, parseInt(cfg.switchAfterStep || '0', 10) || 0);
    const afterMult = parseFloat(cfg.afterMult) || 2;
    const deepStep = normalizeGameMode(cfg.gameMode) === 'roulette' ? 0 : Math.max(0, parseInt(cfg.deepShiftStep || '0', 10) || 0);
    const deepMult = parseFloat(cfg.deepLossMult) || 2.2;
    const dec = resolveDecimals(baseClean, cfg.precision);
    const step = (stepIndex | 0) <= 0 ? 1 : (stepIndex | 0);

    function twoPhase(effBase) {
      if (deepStep > 0 && step >= deepStep) {
        if (deepStep <= 1) return effBase * Math.pow(deepMult, step - 1);
        const preLast = deepStep - 1;
        const preAmt = (swStep > 0 && preLast > swStep)
          ? effBase * Math.pow(mult, swStep - 1) * Math.pow(afterMult, preLast - swStep)
          : effBase * Math.pow(mult, preLast - 1);
        return preAmt * Math.pow(deepMult, step - deepStep + 1);
      }
      if (swStep > 0 && step > swStep) {
        return effBase * Math.pow(mult, swStep - 1) * Math.pow(afterMult, step - swStep);
      }
      return effBase * Math.pow(mult, step - 1);
    }

    if (isEffectiveTiered(cfg)) {
      const t = Math.max(1, tier | 0);
      if (t === 1 && step === 1) return baseClean;
      const rawTm = String(cfg.tierMult || '').trim();
      const tierMult = (rawTm && parseFloat(rawTm) > 0) ? parseFloat(rawTm) : mult;
      const effBase = base * Math.pow(tierMult, t - 1);
      return formatNum(twoPhase(effBase), dec);
    }
    if (step === 1) return baseClean;
    if (cfg.strategy === 'fibonacci') return formatNum(base * fib(step), dec);
    if (cfg.strategy === 'dalembert') return formatNum(base * step, dec);
    if (cfg.strategy === 'paroli') return formatNum(base * Math.pow(mult, step - 1), dec);
    return formatNum(twoPhase(base), dec);
  }

  function normalizeRoomKey(raw) {
    const clean = String(raw || 'default').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_');
    return clean || 'default';
  }

  function storageKeyForBucket(room, slot) {
    const r = normalizeRoomKey(room);
    const s = Math.max(1, parseInt(slot, 10) || 1);
    if (r === 'default' && s === 1) return STORAGE_KEY;
    return `${STORAGE_KEY}__r_${r}__s_${s}`;
  }

  function sharedIdentityKeyForBucket(room, slot) {
    const r = normalizeRoomKey(room);
    const s = Math.max(1, parseInt(slot, 10) || 1);
    if (r === 'default' && s === 1) return PROFILE_ID_KEY;
    return `${PROFILE_ID_KEY}__r_${r}__s_${s}`;
  }

  function readOpenTabsRegistry() {
    const now = Date.now();
    const out = {};
    try {
      const raw = JSON.parse(localStorage.getItem(OPEN_TABS_KEY) || '{}');
      if (raw && typeof raw === 'object') {
        for (const [tok, rec] of Object.entries(raw)) {
          if (rec && typeof rec === 'object' && (now - (Number(rec.ts) || 0)) <= TAB_HEARTBEAT_TTL_MS) {
            out[tok] = rec;
          }
        }
      }
    } catch {}
    return out;
  }

  function writeOpenTabsRegistry(reg) {
    try { localStorage.setItem(OPEN_TABS_KEY, JSON.stringify(reg)); } catch {}
  }

  const runtimeTabToken = `tab-${Math.random().toString(36).slice(2, 9)}-${Date.now().toString(36)}`;

  function resolveInitialTabMeta() {
    let ss = null;
    try {
      const rawSs = sessionStorage.getItem(TAB_SLOT_SESSION_KEY);
      if (rawSs) ss = JSON.parse(rawSs);
    } catch {}
    const reg = readOpenTabsRegistry();
    const ssToken = ss && ss.token ? String(ss.token) : '';
    const activeSlots = new Set();
    const usedNames = new Set();
    const usedDevIds = new Set();
    for (const [tok, rec] of Object.entries(reg)) {
      if (ssToken && tok === ssToken) continue;
      const sl = parseInt(rec.slot, 10) || 0;
      if (sl >= 1) activeSlots.add(sl);
      if (rec.dev) usedNames.add(String(rec.dev).trim());
      if (rec.devId) usedDevIds.add(String(rec.devId).trim());
    }
    const ssSlot = ss ? (parseInt(ss.slot, 10) || 0) : 0;
    const wasSameTab = Boolean(ss && ssSlot >= 1 && !activeSlots.has(ssSlot));
    let slot = ssSlot;
    if (!wasSameTab) {
      slot = 1;
      while (activeSlots.has(slot)) slot += 1;
    }
    const room = wasSameTab ? normalizeRoomKey(ss.room || 'default') : 'default';
    return { slot, room, wasSameTab, ss: ss || {}, usedNames, usedDevIds };
  }

  const initTabMeta = resolveInitialTabMeta();
  let currentTabSlot = initTabMeta.slot;
  let currentTabRoom = initTabMeta.room;

  function loadSharedIdentity(room = currentTabRoom, slot = currentTabSlot) {
    try {
      if (typeof GM_getValue === 'function') {
        const raw = GM_getValue(sharedIdentityKeyForBucket(room, slot), '');
        if (raw) {
          const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
          if (parsed && typeof parsed === 'object') return parsed;
        }
      }
    } catch {}
    return {};
  }

  function saveSharedIdentity(id, dName, customFlag, room = currentTabRoom, slot = currentTabSlot) {
    try {
      if (typeof GM_setValue === 'function') {
        GM_setValue(sharedIdentityKeyForBucket(room, slot), JSON.stringify({
          deviceId: String(id || ''),
          deviceName: String(dName || ''),
          customDeviceName: Boolean(customFlag),
        }));
      }
    } catch {}
  }

  function loadState(room = currentTabRoom, slot = currentTabSlot) {
    try {
      return JSON.parse(localStorage.getItem(storageKeyForBucket(room, slot)) || '{}');
    } catch {
      return {};
    }
  }

  function makeDefaultCfg(roomVal = 'default') {
    return {
      basePrice: RESET_DEFAULTS.basePrice,
      gameMult: RESET_DEFAULTS.gameMult,
      lossMult: RESET_DEFAULTS.lossMult,
      maxSteps: RESET_DEFAULTS.maxSteps,
      tier2MaxSteps: RESET_DEFAULTS.tier2MaxSteps,
      maxTiers: RESET_DEFAULTS.maxTiers,
      tierMult: RESET_DEFAULTS.tierMult,
      lowBet: RESET_DEFAULTS.lowBet,
      enableStepZero: RESET_DEFAULTS.enableStepZero,
      enableTier2StepZero: RESET_DEFAULTS.enableTier2StepZero,
      lowLossTrigger: RESET_DEFAULTS.lowLossTrigger,
      tier2LowLossOnly: RESET_DEFAULTS.tier2LowLossOnly,
      holdEnabled: false,
      holdTier2Enabled: false,
      tier2GateWait: false,
      seriesWaitB: false,
      seriesGuard: false,
      autoSwitchEnabled: false,
      autoSwitchBase: RESET_DEFAULTS.autoSwitchBase,
      autoSwitchSteps: RESET_DEFAULTS.autoSwitchSteps,
      holdAtStep: 2,
      coldCapRounds: RESET_DEFAULTS.coldCapRounds,
      maxSessionRounds: RESET_DEFAULTS.maxSessionRounds,
      switchAfterStep: RESET_DEFAULTS.switchAfterStep,
      afterMult: RESET_DEFAULTS.afterMult,
      reloadAtStep: RESET_DEFAULTS.reloadAtStep,
      reloadWaitSec: RESET_DEFAULTS.reloadWaitSec,
      maxRunMinutes: RESET_DEFAULTS.maxRunMinutes,
      disableLoopOnReload: false,
      deepShiftStep: RESET_DEFAULTS.deepShiftStep,
      deepPayout: RESET_DEFAULTS.deepPayout,
      deepLossMult: RESET_DEFAULTS.deepLossMult,
      flipOnLosses: RESET_DEFAULTS.flipOnLosses,
      winBrakePct: RESET_DEFAULTS.winBrakePct,
      jitterPct: RESET_DEFAULTS.jitterPct,
      trailLockPct: RESET_DEFAULTS.trailLockPct,
      sideMode: RESET_DEFAULTS.sideMode,
      sideVal: RESET_DEFAULTS.sideVal,
      sideFlipLow: RESET_DEFAULTS.sideFlipLow,
      isRecovery: false,
      minActiveEnabled: false,
      minActiveDevices: 2,
      collapsed: false,
      hidden: false,
      trackerMode: false,
      activeTab: 'overlay',
      interval: RESET_DEFAULTS.interval,
      profitGoal: '0.00500000',
      stopLoss: '0',
      deficitIgnore: RESET_DEFAULTS.deficitIgnore,
      precision: 'auto',
      strategy: 'multiplier',
      gameMode: isRoulettePage() ? 'roulette' : 'dice',
      syncUrl: '',
      syncRoom: roomVal || 'default',
      presetCode: String(currentTabSlot || 1),
      deviceName: '',
      customDeviceName: false,
    };
  }

  const sharedIdentity = loadSharedIdentity(currentTabRoom, currentTabSlot);
  const saved = loadState(currentTabRoom, currentTabSlot);
  const cfg = Object.assign(
    makeDefaultCfg(currentTabRoom),
    saved.cfg || {}
  );
  cfg.syncRoom = String(cfg.syncRoom || currentTabRoom || 'default').trim() || 'default';

  function detectDefaultDeviceName() {
    const ua = String(navigator.userAgent || '');
    if (/iPhone/i.test(ua)) return 'iPhone';
    if (/iPad/i.test(ua)) return 'iPad';
    if (/Android/i.test(ua)) {
      const m = ua.match(/Android[^;]*;\s*([^;)]+?)\s*(?:Build\/|\))/i);
      const cand = m ? m[1].trim() : '';
      if (cand && cand.toUpperCase() !== 'K' && !/^(Linux|U|wv|Android)$/i.test(cand)) {
        return cand.slice(0, 24);
      }
      return 'Android';
    }
    if (/Windows/i.test(ua)) return 'Win-Web';
    if (/Macintosh|Mac OS/i.test(ua)) return 'Mac-Web';
    return 'Mobile';
  }

  function defaultDeviceNameForSlot(slot = currentTabSlot, usedNames = null) {
    const base = detectDefaultDeviceName();
    const s = Math.max(1, parseInt(slot, 10) || 1);
    const used = usedNames instanceof Set ? usedNames : new Set();
    let cand = s <= 1 ? base : `${base} ${s}`;
    let n = Math.max(2, s);
    while (used.has(cand)) {
      cand = `${base} ${n}`;
      n += 1;
    }
    return cand.slice(0, 24);
  }

  function getDeviceDisplayName() {
    const cur = String(cfg.deviceName || '').trim();
    return cur || defaultDeviceNameForSlot(currentTabSlot);
  }

  if (initTabMeta.wasSameTab && initTabMeta.ss.customDeviceName && initTabMeta.ss.deviceName && !cfg.customDeviceName) {
    cfg.deviceName = String(initTabMeta.ss.deviceName).trim().slice(0, 24);
    cfg.customDeviceName = true;
  } else if (!cfg.customDeviceName && sharedIdentity.customDeviceName && sharedIdentity.deviceName) {
    cfg.deviceName = String(sharedIdentity.deviceName).trim().slice(0, 24);
    cfg.customDeviceName = true;
  } else if (!cfg.deviceName && sharedIdentity.deviceName && currentTabSlot <= 1) {
    cfg.deviceName = String(sharedIdentity.deviceName).trim().slice(0, 24);
  }
  if (!cfg.deviceName) {
    cfg.deviceName = defaultDeviceNameForSlot(currentTabSlot, initTabMeta.usedNames);
  } else if (!cfg.customDeviceName && initTabMeta.usedNames.has(String(cfg.deviceName).trim())) {
    cfg.deviceName = defaultDeviceNameForSlot(currentTabSlot, initTabMeta.usedNames);
  }
  if (!cfg.customDeviceName && navigator.userAgentData && typeof navigator.userAgentData.getHighEntropyValues === 'function') {
    navigator.userAgentData.getHighEntropyValues(['model']).then((uaInfo) => {
      const mdl = String((uaInfo && uaInfo.model) || '').trim();
      if (mdl && !cfg.customDeviceName) {
        const suffix = currentTabSlot >= 2 ? ` ${currentTabSlot}` : '';
        cfg.deviceName = `${mdl}${suffix}`.slice(0, 24);
        if (typeof saveState === 'function') saveState();
        if (typeof heartbeatTabRegistry === 'function') heartbeatTabRegistry();
        if (typeof trackerMode !== 'undefined' && trackerMode && typeof renderTracker === 'function') renderTracker();
      }
    }).catch(() => {});
  }
  let deviceId = saved.deviceId || sharedIdentity.deviceId || (
    currentTabSlot <= 1 && currentTabRoom === 'default'
      ? `mob-${Math.random().toString(36).slice(2, 10)}`
      : `tab${currentTabSlot}-${Math.random().toString(36).slice(2, 10)}`
  );
  if (initTabMeta.usedDevIds && initTabMeta.usedDevIds.has(deviceId)) {
    deviceId = `tab${currentTabSlot}-${Math.random().toString(36).slice(2, 10)}`;
    if (!cfg.customDeviceName) {
      cfg.deviceName = defaultDeviceNameForSlot(currentTabSlot, initTabMeta.usedNames);
    }
  }
  saveSharedIdentity(deviceId, cfg.deviceName, cfg.customDeviceName, cfg.syncRoom, currentTabSlot);

  const sess = Object.assign(
    {
      currentStep: initialStepForStrategy(cfg.strategy, cfg.gameMode),
      tier: 1,
      tierLossAccum: 0,
      recoveryDeficit: 0,
      holdStreakLoss: 0,
      holdUnlockedStep: 0,
      lastHoldPostMax: false,
      waitingHoldResume: false,
      holdCoverSeq: 0,
      holdAdvanceSeq: 0,
      holdToDefSeq: 0,
      waitingGateResume: false,
      gateWaitSeq: 0,
      waitingForB: false,
      waitingLowLoss: false,
      entryLowLossStreak: 0,
      entryLowConsecB: 0,
      scoutWinsRemaining: 0,
      scoutWinsTarget: 0,
      aaLossStreak: 0,
      rollingOutcomes: [],
      winBrakeActive: false,
      rollSide: 'over',
      sideRoundCount: 0,
      sideLastFlipActiveSec: 0,
      peakGoalProfit: 0,
      patTag: '',
      preSplitStrategy: '',
      rounds: 0,
      wins: 0,
      losses: 0,
      resets: 0,
      curLossStreak: 0,
      longestLossStreak: 0,
      allCurLossStreak: 0,
      allMaxLossStreak: 0,
      allCurWinStreak: 0,
      allMaxWinStreak: 0,
      allStreakConsecB: 0,
      waitingTurnResume: false,
      seriesTurnSeq: 0,
      autoSwitchSeq: 0,
      soloAutoSwOrig: null,
      maxStepTier: 0,
      maxStepNum: 0,
      maxStepBet: '',
      maxStepHits: 0,
      activeSeconds: 0,
      warmupElapsedSec: 0,
      timerBaseline: 0,
      timerCompleted: false,
      lastTimerStr: '',
      sessionProfit: 0,
      goalBaseline: 0,
      goalCompleted: false,
      lastGoalStr: '',
      startBalance: '',
      liveBalance: '',
      localProfit: 0,
      localGoalProfit: 0,
      localRounds: 0,
      localWins: 0,
      localLosses: 0,
      stepHits: {},
      tierStepHits: {},
      tierRealRounds: {},
      rDozens: null,
      rLastDozens: null,
      rScoutActive: false,
      syncResetSeq: 0,
      lastExecutedCmdSeq: 0,
      lastConfigSeq: -1,
      lastPatternSeq: -1,
      lastCmdSeq: -1,
      autoResumeAfterReload: false,
      waitingDeficitResume: false,
      recArmed: false,
      deficitWaitSeq: 0,
      deficitWakeSeq: 0,
      lastDeficitClearedSeq: 0,
      reloadWatchdogActive: false,
    },
    saved.sess || {}
  );
  // Never auto-start betting or restore armed waits on duplicated tabs or manual page loads;
  // allow single-use same-tab resume ONLY via short-lived localStorage token when previous tab token is not live.
  const reloadTokenKey = `sd_reload_resume_v1:${deviceId}`;
  function armSameTabReloadResume() {
    try {
      localStorage.setItem(reloadTokenKey, JSON.stringify({
        ts: Date.now(),
        prevTok: runtimeTabToken,
        slot: currentTabSlot,
        room: normalizeRoomKey(cfg.syncRoom || currentTabRoom),
      }));
    } catch {}
  }
  const isIntentionalSameTabReload = (() => {
    try {
      const rawTok = localStorage.getItem(reloadTokenKey);
      if (!rawTok) return false;
      localStorage.removeItem(reloadTokenKey);
      const rec = JSON.parse(rawTok);
      if (!rec || (Date.now() - (Number(rec.ts) || 0)) > 20000) return false;
      const reg = readOpenTabsRegistry();
      if (rec.prevTok && reg[String(rec.prevTok)]) return false;
      return true;
    } catch {}
    return false;
  })();
  Object.assign(sess, {
    lastConfigSeq: -1,
    lastPatternSeq: -1,
    lastCmdSeq: -1,
    autoResumeAfterReload: isIntentionalSameTabReload,
    reloadWatchdogActive: false,
    waitingTurnResume: false,
    waitingHoldResume: false,
    waitingGateResume: false,
    waitingDeficitResume: false,
    recArmed: false,
  });
  if (sess.holdUnlockedStep === undefined) {
    sess.holdUnlockedStep = sess.holdUnlockedStreak ? (Number(sess.currentStep) || 0) : 0;
  }
  if (sess.waitingForB && !(Number(sess.scoutWinsRemaining) > 0)) {
    sess.scoutWinsRemaining = 1;
    sess.scoutWinsTarget = 1;
  }
  sess.rollingOutcomes = [];
  sess.winBrakeActive = false;
  (() => {
    const minS = initialStepForStrategy(cfg.strategy, cfg.gameMode);
    if ((sess.currentStep | 0) < minS) sess.currentStep = minS;
  })();

  // DOM helpers for Stake Dice (cached refs prevent full-DOM reflow storms on mobile)
  let cachedBetInput = null;
  let cachedMultInput = null;
  let cachedBetBtn = null;
  let cachedPillsParent = null;
  let lastFallbackPillScan = 0;

  function findInputByLabel(regex) {
    const labels = Array.from(document.querySelectorAll('label, span, div'));
    for (const el of labels) {
      if (root.contains(el)) continue;
      if (el.children.length === 0 && regex.test((el.textContent || '').trim())) {
        let box = el.parentElement;
        for (let depth = 0; depth < 4 && box; depth++) {
          const inp = box.querySelector('input');
          if (inp && !root.contains(inp)) return inp;
          box = box.parentElement;
        }
      }
    }
    return null;
  }

  function findBetInput() {
    if (cachedBetInput && cachedBetInput.isConnected) return cachedBetInput;
    cachedBetInput =
      document.querySelector('input[data-testid="input-game-amount"]') ||
      findInputByLabel(/^\s*bet\s*amount\s*$/i) ||
      findInputByLabel(/bet\s*amount/i);
    return cachedBetInput;
  }

  function findMultiplierInput() {
    if (cachedMultInput && cachedMultInput.isConnected) return cachedMultInput;
    cachedMultInput =
      document.querySelector('input[data-testid="payout"]') ||
      document.querySelector('input[data-testid="multiplier-input"]') ||
      findInputByLabel(/^\s*multiplier\s*$/i);
    return cachedMultInput;
  }

  function isInsidePastBets(el) {
    return Boolean(el && el.closest && el.closest('.past-bets, [data-testid="past-bets"]'));
  }

  function detectDiceCurrentSide() {
    const condEl = document.querySelector('[data-test-dice-condition]');
    if (condEl && !root.contains(condEl)) {
      const cond = String(condEl.getAttribute('data-test-dice-condition') || '').toLowerCase();
      if (cond === 'above') return 'over';
      if (cond === 'below') return 'under';
    }
    const rev = document.querySelector('input[data-testid="reverse-roll"], button[data-testid="reverse-roll"], button[data-testid="reverse-button"]');
    if (rev && !root.contains(rev) && !isInsidePastBets(rev)) {
      const rt = String(rev.textContent || '').toLowerCase();
      if (rt.includes('under')) return 'under';
      if (rt.includes('over')) return 'over';
      const lbl = rev.closest('label');
      const lblTxt = String((lbl && lbl.textContent) || '').toLowerCase();
      if (lblTxt.includes('roll under')) return 'under';
      if (lblTxt.includes('roll over')) return 'over';
      const boxTxt = String((rev.parentElement && rev.parentElement.parentElement && rev.parentElement.parentElement.textContent) || '').toLowerCase();
      if (boxTxt.includes('roll under')) return 'under';
      if (boxTxt.includes('roll over')) return 'over';
    }
    const els = Array.from(document.querySelectorAll('label, span, button'));
    for (const el of els) {
      if (root.contains(el) || isInsidePastBets(el) || el.children.length > 1) continue;
      const t = String(el.textContent || '').trim();
      if (/^roll\s*under$/i.test(t)) return 'under';
      if (/^roll\s*over$/i.test(t)) return 'over';
    }
    return '';
  }

  function findRollSideToggleBtn() {
    const rev = document.querySelector('input[data-testid="reverse-roll"], button[data-testid="reverse-roll"], button[data-testid="reverse-button"]');
    if (rev && !root.contains(rev) && !isInsidePastBets(rev)) return rev;
    const btns = Array.from(document.querySelectorAll('button, input[type="button"]')).filter((el) => {
      if (root.contains(el) || isInsidePastBets(el)) return false;
      const t = String(el.textContent || '').trim();
      return /\broll\s*(over|under)\b/i.test(t) && t.length < 48;
    });
    if (btns.length) return btns[0];
    const lbls = Array.from(document.querySelectorAll('label, span')).filter((el) => {
      if (root.contains(el) || isInsidePastBets(el) || el.children.length > 2) return false;
      return /^roll\s*(over|under)$/i.test(String(el.textContent || '').trim());
    });
    for (const el of lbls) {
      const ownLbl = el.closest('label');
      if (ownLbl && !root.contains(ownLbl)) {
        const inner = ownLbl.querySelector('input[data-testid="reverse-roll"], input[type="button"], button');
        if (inner && !root.contains(inner) && !isInsidePastBets(inner)) return inner;
      }
      const footer = el.closest('.footer, [data-testid="dice-footer"]');
      if (footer && !root.contains(footer)) {
        const cand = footer.querySelector('input[data-testid="reverse-roll"], input[type="button"]');
        if (cand && !root.contains(cand) && !isInsidePastBets(cand)) return cand;
      }
    }
    return null;
  }

  async function syncDiceRollSide(wantSide) {
    const btn = findRollSideToggleBtn();
    if (!btn) return false;
    const curSide = detectDiceCurrentSide();
    if (curSide && curSide !== wantSide) {
      btn.click();
      await bgSleep(75);
      return true;
    }
    return false;
  }

  function findRouletteDozenBtn(d) {
    if (d === 1) return document.querySelector('button[data-testid="range0112"]');
    if (d === 2) return document.querySelector('button[data-testid="range1324"]');
    if (d === 3) return document.querySelector('button[data-testid="range2536"]');
    return null;
  }

  function findRouletteClearBtn() {
    return document.querySelector('button[data-testid="button-clear"]');
  }

  function findRouletteTotalInput() {
    return document.querySelector('input[data-testid="total-bet-amount-input"]');
  }

  function readRouletteHistory() {
    const box = document.querySelector('[data-testid="last-bets"]');
    if (!box) return { nums: [], topEl: null, count: 0 };
    const items = Array.from(box.children).map((el) => {
      const raw = String(el.textContent || '').trim();
      if (!/^\d{1,2}$/.test(raw)) return null;
      const n = parseInt(raw, 10);
      if (!Number.isFinite(n) || n < 0 || n > 36) return null;
      const rect = el.getBoundingClientRect ? el.getBoundingClientRect() : { top: 0 };
      return { n, el, top: Number(rect.top) || 0 };
    }).filter(Boolean);
    items.sort((a, b) => a.top - b.top);
    return {
      nums: items.map((x) => x.n),
      topEl: items.length ? items[0].el : null,
      count: items.length,
    };
  }

  function parseCurrencyNumber(raw) {
    const cleaned = String(raw || '').replace(/,/g, '');
    const m = cleaned.match(/[0-9]+(?:\.[0-9]+)?(?:e[+-]?[0-9]+)?/i);
    if (!m) return NaN;
    const v = parseFloat(m[0]);
    return Number.isFinite(v) ? v : NaN;
  }

  function parseChipLabelMult(raw) {
    const txt = String(raw || '').trim().toUpperCase();
    const m = txt.match(/^([0-9]+(?:\.[0-9]+)?)\s*([KMB])?$/);
    if (!m) return 0;
    const base = parseFloat(m[1]);
    if (!Number.isFinite(base) || base <= 0) return 0;
    const suf = m[2] || '';
    const factor = suf === 'K' ? 1000 : (suf === 'M' ? 1000000 : (suf === 'B' ? 1000000000 : 1));
    return Math.round(base * factor);
  }

  function getRouletteChips() {
    const rack = document.querySelector('[data-testid="chip-select"]');
    const rawBtns = rack
      ? Array.from(rack.querySelectorAll('button'))
      : Array.from(document.querySelectorAll('button[data-testid^="chip-select-"]'));
    const chips = [];
    for (const btn of rawBtns) {
      if (root.contains(btn)) continue;
      const tid = String(btn.getAttribute('data-testid') || '');
      let mult = parseChipLabelMult(btn.textContent);
      if (mult <= 0 && tid.startsWith('chip-select-')) {
        const suffix = tid.slice('chip-select-'.length);
        const parsedTid = parseChipLabelMult(suffix);
        if (parsedTid > 0) mult = parsedTid;
        else if (/1e[-+]?\d+/i.test(suffix)) mult = 1;
      }
      if (mult > 0) {
        const isDis = Boolean(btn.disabled || btn.getAttribute('disabled') !== null || btn.getAttribute('aria-disabled') === 'true');
        chips.push({ mult, btn, disabled: isDis });
      }
    }
    chips.sort((a, b) => b.mult - a.mult);
    return chips;
  }

  function readChipValueDisplay() {
    const rack = document.querySelector('[data-testid="chip-select"]');
    const scopes = [];
    if (rack && rack.parentElement) scopes.push(rack.parentElement);
    if (rack && rack.parentElement && rack.parentElement.parentElement) scopes.push(rack.parentElement.parentElement);
    for (const sc of scopes) {
      const candidates = Array.from(sc.querySelectorAll('div, span')).filter((el) => !rack.contains(el) && /chip\s*value/i.test(el.textContent || ''));
      // Pick the tightest element containing "Chip Value" and a numeric readout
      candidates.sort((a, b) => (a.textContent || '').length - (b.textContent || '').length);
      for (const el of candidates) {
        const cleaned = String(el.textContent || '').replace(/chip\s*value/ig, '').trim();
        const v = parseCurrencyNumber(cleaned);
        if (Number.isFinite(v) && v > 0) return v;
      }
    }
    return NaN;
  }

  async function detectBaseChipUnit(chips) {
    const sortedAsc = [...chips].sort((a, b) => a.mult - b.mult);
    const enabledSmallest = sortedAsc.find((c) => !c.disabled) || sortedAsc[0];
    if (enabledSmallest && !enabledSmallest.disabled && enabledSmallest.btn.getAttribute('data-selected') !== 'true') {
      enabledSmallest.btn.click();
      for (let i = 0; i < 6; i++) {
        await bgSleep(30);
        if (enabledSmallest.btn.getAttribute('data-selected') === 'true') break;
      }
    }
    const sel = chips.find((c) => c.btn.getAttribute('data-selected') === 'true') || enabledSmallest;
    const val = readChipValueDisplay();
    if (Number.isFinite(val) && val > 0 && sel && sel.mult > 0) {
      return val / sel.mult;
    }
    const dec = resolveDecimals(cfg.basePrice, cfg.precision);
    return dec > 0 ? Math.pow(10, -dec) : 1;
  }

  async function placeRouletteChipBet(dozens, perDozenAmt) {
    const totalInp = findRouletteTotalInput();
    const clearBtn = findRouletteClearBtn();
    const curTotal = totalInp ? parseCurrencyNumber(totalInp.value) : 0;
    if (Number.isFinite(curTotal) && curTotal > 0 && clearBtn) {
      clearBtn.click();
      await bgSleep(70);
    }
    const chips = getRouletteChips();
    if (!chips.length) {
      return { ok: false, err: 'Chip buttons missing inside chip-select' };
    }
    const chipUnit = await detectBaseChipUnit(chips);
    const targetUnits = Math.round(perDozenAmt / chipUnit);
    if (!Number.isFinite(targetUnits) || targetUnits <= 0) {
      return { ok: false, err: `Bet ${perDozenAmt} < 1 chip (${chipUnit})` };
    }
    const dozBtns = dozens.map((d) => findRouletteDozenBtn(d));
    if (dozBtns.some((b) => !b)) {
      return { ok: false, err: 'Roulette dozen buttons missing' };
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      const liveChips = getRouletteChips();
      let rem = targetUnits;
      let totalClicks = 0;
      const plan = [];
      for (const ch of liveChips) {
        if (ch.disabled) continue;
        const cnt = Math.floor(rem / ch.mult);
        if (cnt > 0) {
          plan.push({ m: ch.mult, cnt, cBtn: ch.btn });
          rem -= cnt * ch.mult;
          totalClicks += cnt * dozBtns.length;
        }
      }
      if (rem > 0) {
        const minEn = [...liveChips].reverse().find((c) => !c.disabled);
        const minAll = liveChips[liveChips.length - 1];
        const why = !minEn
          ? `All chips disabled (min=${minAll ? minAll.mult : '?'}, unit=${chipUnit})`
          : `Units=${targetUnits}, minChip=${minEn.mult}, rem=${rem}`;
        return { ok: false, err: `Insufficient chip denoms (${why})` };
      }
      if (totalClicks > 250) {
        return { ok: false, err: `Too many chip clicks (${totalClicks})` };
      }
      for (const item of plan) {
        if (item.cBtn.getAttribute('data-selected') !== 'true') {
          item.cBtn.click();
          await bgSleep(30);
        }
        for (let k = 0; k < item.cnt; k++) {
          for (const db of dozBtns) db.click();
          if (item.cnt > 8 && (k % 5 === 4)) await bgSleep(15);
        }
      }
      await bgSleep(70);
      const actualTotal = totalInp ? parseCurrencyNumber(totalInp.value) : NaN;
      const expectedTotal = perDozenAmt * dozBtns.length;
      const totalMatched = totalInp
        ? (Number.isFinite(actualTotal) && Math.abs(actualTotal - expectedTotal) <= chipUnit * 0.75)
        : true;
      if (totalMatched) {
        const betReadyAt = Date.now() + 500;
        let readyBtn = findBetButton();
        while (readyBtn && (readyBtn.disabled || readyBtn.getAttribute('aria-disabled') === 'true') && Date.now() < betReadyAt) {
          await bgSleep(40);
          readyBtn = findBetButton();
        }
        if (readyBtn && !readyBtn.disabled && readyBtn.getAttribute('aria-disabled') !== 'true') {
          return { ok: true, totalStake: expectedTotal };
        }
        return { ok: false, err: 'Bet button stayed disabled after chips' };
      }
      if (clearBtn) { clearBtn.click(); await bgSleep(70); }
    }
    return { ok: false, err: 'Total Bet mismatch after chip clicks' };
  }

  function findBetButton() {
    if (cachedBetBtn && cachedBetBtn.isConnected) return cachedBetBtn;
    cachedBetBtn =
      document.querySelector('button[data-testid="bet-button"]') ||
      Array.from(document.querySelectorAll('button')).find(
        (b) => !root.contains(b) && b.textContent && b.textContent.trim().toLowerCase() === 'bet'
      ) || null;
    return cachedBetBtn;
  }

  let cachedBalanceEl = null;
  let lastBalScanAt = 0;
  let lastCachedBalStr = '';

  function findLiveBalanceStr() {
    const parseBalText = (txt) => {
      const cleaned = String(txt || '').replace(/\s+/g, ' ').trim();
      const m = cleaned.match(/(?:[₹$€£₿]|\b(?:INR|USD|EUR|BTC|ETH|LTC|DOGE|TRX|USDT|USDC|SOL|XRP|BNB|BCH)\b)?\s*([0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]+)?|[0-9]+(?:\.[0-9]+)?)/i);
      if (!m || !m[1]) return '';
      const numStr = m[1].replace(/,/g, '');
      const val = parseFloat(numStr);
      return Number.isFinite(val) && val >= 0 ? numStr : '';
    };
    if (cachedBalanceEl && cachedBalanceEl.isConnected && !root.contains(cachedBalanceEl)) {
      const fast = parseBalText(cachedBalanceEl.textContent);
      if (fast) { lastCachedBalStr = fast; return fast; }
    }
    const nowMs = Date.now();
    if (nowMs - lastBalScanAt < 2500) return lastCachedBalStr;
    lastBalScanAt = nowMs;
    const sels = [
      '[data-testid="balance-toggle"] span',
      '[data-testid="balance-toggle"]',
      '[data-testid="wallet-balance"]',
      '[data-testid="coin-toggle"] span',
      '[data-testid="coin-toggle"]',
      'header [class*="balance"]',
    ];
    for (const s of sels) {
      const els = document.querySelectorAll(s);
      for (const el of els) {
        if (root.contains(el)) continue;
        const parsed = parseBalText(el.textContent);
        if (parsed) { cachedBalanceEl = el; lastCachedBalStr = parsed; return parsed; }
      }
    }
    const btns = document.querySelectorAll('header button, nav button, [data-testid="header"] button');
    for (const b of btns) {
      if (root.contains(b)) continue;
      const parsed = parseBalText(b.textContent);
      if (parsed && parsed.includes('.')) { cachedBalanceEl = b; lastCachedBalStr = parsed; return parsed; }
    }
    return lastCachedBalStr;
  }

  let lastHudInteractAt = 0;

  function setReactInput(input, valueStr) {
    if (!input) return false;
    const hudBusy = root.contains(document.activeElement) || (Date.now() - lastHudInteractAt < 2500);
    if (!hudBusy) {
      try { input.focus({ preventScroll: true }); } catch {}
    }
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, valueStr);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    if (!hudBusy) {
      try { input.blur(); } catch {}
    }
    return true;
  }

  function getPillGreen(el) {
    const candidates = [el, el.parentElement, el.parentElement && el.parentElement.parentElement];
    if (el.querySelectorAll) {
      candidates.push(...Array.from(el.querySelectorAll('button, div, span')).slice(0, 6));
    }
    for (const n of candidates) {
      if (!n || n === document.body || root.contains(n)) continue;
      const bg = getComputedStyle(n).backgroundColor || '';
      const m = bg.match(/[\d.]+/g);
      if (!m || m.length < 3) continue;
      const r = Number(m[0]), g = Number(m[1]), b = Number(m[2]);
      const a = m.length >= 4 ? Number(m[3]) : 1;
      if (a > 0.2 && g >= 135 && g - r >= 55 && g - b >= 55) return { isWin: true, bg };
    }
    return { isWin: false, bg: getComputedStyle(el).backgroundColor || '' };
  }

  function extractPillsFromContainer(c) {
    if (!c || !c.isConnected || root.contains(c)) return [];
    let row = c;
    if (row.children.length === 1 && row.children[0].children && row.children[0].children.length >= 2) {
      row = row.children[0];
    }
    const items = Array.from(row.children).filter((ch) => /^\d{1,3}\.\d{2}$/.test((ch.textContent || '').trim()));
    return items.length ? items : [];
  }

  function getLatestPillInfo() {
    let pills = extractPillsFromContainer(cachedPillsParent);
    if (!pills.length) {
      const sel = document.querySelector('[data-testid="past-bets"]') || document.querySelector('[class*="past-bets"], [class*="pastBets"]');
      pills = extractPillsFromContainer(sel);
      if (pills.length >= 2 && pills[0].parentElement) cachedPillsParent = pills[0].parentElement;
    }
    if (!pills.length) {
      const now = Date.now();
      if (now - lastFallbackPillScan < 140) return null;
      lastFallbackPillScan = now;
      const rawMatches = Array.from(document.querySelectorAll('button, div')).filter((el) => {
        if (root.contains(el) || el.children.length > 2) return false;
        const txt = (el.textContent || '').trim();
        if (!/^\d{1,3}\.\d{2}$/.test(txt)) return false;
        const r = el.getBoundingClientRect();
        return r.width > 20 && r.width < 95 && r.height > 14 && r.height < 48 && r.top > 40 && r.top < 340;
      });
      // Keep outer pill element when nested <button><div>38.71</div></button> both match
      pills = rawMatches.filter((el) => !rawMatches.some((other) => other !== el && other.contains(el)));
      if (pills.length >= 2 && pills[0].parentElement && pills[0].parentElement.children.length >= 2) {
        cachedPillsParent = pills[0].parentElement;
      }
    }
    if (!pills.length) return null;
    pills.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
    const last = pills[pills.length - 1];
    const { isWin, bg } = getPillGreen(last);
    return { sig: `${pills.length}:${last.textContent.trim()}:${bg}`, isWin };
  }

  // Build Floating Mobile-Friendly HUD
  const root = document.createElement('div');
  root.id = 'stake-dice-hud-ios';
  root.style.cssText = [
    'position:fixed', 'right:10px', 'bottom:10px', 'z-index:2147483647',
    'width:320px', 'max-width:95vw', 'display:flex', 'flex-direction:column',
    'background:#0b1220', 'color:#f8fafc', 'touch-action:manipulation',
    'border:1px solid #10b981', 'border-radius:10px', 'font-family:system-ui,sans-serif',
    'font-size:11px', 'box-shadow:0 8px 24px rgba(0,0,0,0.65)', 'overflow:hidden',
  ].join(';');

  root.innerHTML = `
    <div id="sd-hdr" style="display:flex;justify-content:space-between;align-items:center;background:#162238;padding:5px 6px;user-select:none;flex-shrink:0;gap:3px;">
      <span style="color:#34d399;font-weight:700;white-space:nowrap;font-size:10.5px;">SD v${APP_VERSION}</span>
      <div style="display:flex;gap:2px;font-size:9.5px;align-items:center;">
        <button id="sd-ovr" style="background:#059669;color:#fff;border:0;border-radius:4px;padding:2px 5px;font-weight:700;cursor:pointer;">Overlay</button>
        <button id="sd-inp" style="background:#1e293b;color:#cbd5e1;border:0;border-radius:4px;padding:2px 5px;font-weight:700;cursor:pointer;">Inputs</button>
        <button id="sd-trk" style="background:#0f766e;color:#ccfbf1;border:0;border-radius:4px;padding:2px 5px;font-weight:700;cursor:pointer;">Tracker</button>
        <button id="sd-upd" style="background:#1e293b;color:#cbd5e1;border:0;border-radius:4px;padding:2px 4px;font-weight:700;cursor:pointer;">Upd</button>
        <button id="sd-hide" style="background:#1e293b;color:#93c5fd;border:0;border-radius:4px;padding:2px 4px;font-weight:700;cursor:pointer;">${cfg.hidden ? 'Show' : 'Hide'}</button>
      </div>
    </div>
    <div id="sd-body" style="padding:7px;flex:1;min-height:0;box-sizing:border-box;overflow-y:auto;overscroll-behavior:contain;touch-action:pan-y;-webkit-overflow-scrolling:touch;display:${cfg.hidden ? 'none' : 'block'};">
      <div id="sd-main-view">
      <div id="sd-config-wrap">
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:4px;">
          <button id="sd-noreload" type="button" style="width:100%;background:${cfg.disableLoopOnReload ? '#d97706' : '#1e293b'};color:${cfg.disableLoopOnReload ? '#ffffff' : '#fbbf24'};border:1px solid #475569;padding:4px 6px;border-radius:4px;font-weight:700;cursor:pointer;">Reload Stop: ${cfg.disableLoopOnReload ? 'ON' : 'OFF'}</button>
          <button id="sd-rec" type="button" title="Recovery Device (Standby on Deficit=0, Auto-Wake Tier 1 when Deficit>0)" style="width:100%;background:${cfg.isRecovery ? '#db2777' : '#1e293b'};color:${cfg.isRecovery ? '#ffffff' : '#f472b6'};border:1px solid ${cfg.isRecovery ? '#f472b6' : '#475569'};padding:4px 6px;border-radius:4px;font-weight:700;cursor:pointer;">Recovery: ${cfg.isRecovery ? 'ON' : 'OFF'}</button>
        </div>
        <div style="display:flex;gap:6px;margin-top:4px;align-items:center;">
          <span style="color:#94a3b8;font-weight:700;">Game</span>
          <select id="sd-game" style="flex:1;background:#1e293b;color:#fbbf24;border:1px solid #334155;border-radius:4px;padding:3px 4px;font-weight:700;">
            ${Object.entries(GAME_MODE_LABELS).map(([k, v]) => `<option value="${k}" ${normalizeGameMode(cfg.gameMode) === k ? 'selected' : ''}>${v}</option>`).join('')}
          </select>
        </div>
        <div style="display:flex;gap:6px;margin-top:4px;align-items:center;">
          <span style="color:#94a3b8;font-weight:700;">Key</span>
          <input id="sd-room" value="${cfg.syncRoom || 'default'}" title="Room Key (must match Host Rm)" style="width:58px;background:#1e293b;color:#fbbf24;border:1px solid #334155;border-radius:4px;padding:3px 4px;font-weight:700;" />
          <button id="sd-sync-def" style="flex:1;background:#0f766e;color:#ccfbf1;border:0;border-radius:4px;padding:4px 8px;font-weight:700;cursor:pointer;">PC</button>
          <span id="sd-sync-st" style="color:#64748b;font-weight:700;min-width:40px;text-align:right;">Off</span>
        </div>
        <div style="display:flex;gap:4px;margin-top:4px;flex-wrap:wrap;align-items:center;">
          <select id="sd-strat" style="flex:1;min-width:130px;background:#1e293b;color:#a7f3d0;border:0;padding:4px;border-radius:4px;display:${isRouletteActive() ? 'none' : ''};">
            ${Object.entries(STRATEGY_LABELS).map(([k, v]) => `<option value="${k}" ${cfg.strategy === k ? 'selected' : ''}>${v}</option>`).join('')}
          </select>
          <label id="sd-tiers-wrap" style="display:${isEffectiveTiered() ? 'flex' : 'none'};align-items:center;gap:2px;color:#fb923c;font-weight:700;">
            Tiers <input id="sd-tiers" value="${cfg.maxTiers || 2}" style="width:28px;background:#1e293b;color:#fb923c;border:0;padding:3px;border-radius:4px;text-align:center;">
            <span style="color:#f472b6;margin-left:2px;">T.Mult</span> <input id="sd-tmult" value="${cfg.tierMult || ''}" placeholder="${cfg.lossMult || '4'}" style="width:34px;background:#1e293b;color:#f472b6;border:0;padding:3px;border-radius:4px;text-align:center;">
            <span style="color:#38bdf8;margin-left:2px;" title="Separate Max Steps for Tier 2+ (0/blank = same as Max Steps)">T2S</span> <input id="sd-t2steps" value="${cfg.tier2MaxSteps || ''}" placeholder="${cfg.maxSteps || '10'}" style="width:28px;background:#1e293b;color:#38bdf8;border:0;padding:3px;border-radius:4px;text-align:center;">
          </label>
          <label id="sd-low-wrap" style="display:${isEffectiveScout() ? 'flex' : 'none'};align-items:center;gap:2px;color:#34d399;font-weight:700;">
            Low <input id="sd-low" value="${cfg.lowBet || '0.1'}" style="width:46px;background:#1e293b;color:#34d399;border:0;padding:3px;border-radius:4px;text-align:center;">
          </label>
          <button id="sd-step0-btn" type="button" title="Toggle Tier 1 Step 0 base repeat (ON: 0->1->2, OFF: 1->2->3)" style="display:${(!isRouletteActive() && hasStepZeroRepeat(cfg.strategy)) ? 'inline-block' : 'none'};background:${cfg.enableStepZero !== false ? '#0f766e' : '#1e293b'};color:${cfg.enableStepZero !== false ? '#ccfbf1' : '#94a3b8'};border:1px solid #475569;padding:3px 6px;border-radius:4px;font-weight:700;cursor:pointer;">S0: ${cfg.enableStepZero !== false ? 'ON' : 'OFF'}</button>
          <button id="sd-t2step0-btn" type="button" title="Toggle Tier 2+ Step 0 base repeat (ON: 0->1->2, OFF: 1->2->3)" style="display:${(!isRouletteActive() && hasStepZeroRepeat(cfg.strategy)) ? 'inline-block' : 'none'};background:${cfg.enableTier2StepZero !== false ? '#0f766e' : '#1e293b'};color:${cfg.enableTier2StepZero !== false ? '#ccfbf1' : '#94a3b8'};border:1px solid #475569;padding:3px 6px;border-radius:4px;font-weight:700;cursor:pointer;">T2S0: ${cfg.enableTier2StepZero !== false ? 'ON' : 'OFF'}</button>
          <label id="sd-lowloss-wrap" title="Wait-B Low-Loss trigger (B->A = +1 loss, e.g. ABA=1 ABAABA=2; BB resets to 0; then Wait-B before Step 1). 0=Off" style="display:${(!isRouletteActive() && hasStepZeroRepeat(cfg.strategy)) ? 'flex' : 'none'};align-items:center;gap:2px;color:#fbbf24;font-weight:700;">
            LowL <input id="sd-lowloss" value="${cfg.lowLossTrigger || 0}" style="width:28px;background:#1e293b;color:#fbbf24;border:0;padding:3px;border-radius:4px;text-align:center;">
          </label>
          <button id="sd-t2ll-btn" type="button" title="Tier 2 Only LowL (ON: Tier 1 runs regular S0/Wait-B; LowL triggers on Tier 2+ only)" style="display:${(!isRouletteActive() && hasStepZeroRepeat(cfg.strategy)) ? 'inline-block' : 'none'};background:${cfg.tier2LowLossOnly ? '#b45309' : '#1e293b'};color:${cfg.tier2LowLossOnly ? '#fef3c7' : '#94a3b8'};border:1px solid #475569;padding:3px 6px;border-radius:4px;font-weight:700;cursor:pointer;">T2LL: ${cfg.tier2LowLossOnly ? 'ON' : 'OFF'}</button>
        </div>
        <div id="sd-series-opts" style="display:${(!isRouletteActive() && cfg.strategy === 'multi_series') ? 'flex' : 'none'};gap:4px;margin-top:4px;align-items:center;flex-wrap:wrap;">
          <button id="sd-serwb-btn" type="button" title="Series Wait-B: Require 1x WIN (B) Low bet before placing real bet" style="background:${cfg.seriesWaitB ? '#0f766e' : '#1e293b'};color:${cfg.seriesWaitB ? '#ccfbf1' : '#94a3b8'};border:1px solid #475569;padding:3px 6px;border-radius:4px;font-weight:700;cursor:pointer;">Wait-B: ${cfg.seriesWaitB ? 'ON' : 'OFF'}</button>
          <button id="sd-serguard-btn" type="button" title="Series Guard: Pause real bets on Low 0.1 whenever Win% <= 70% (no warmup)" style="background:${cfg.seriesGuard ? '#b45309' : '#1e293b'};color:${cfg.seriesGuard ? '#fef3c7' : '#94a3b8'};border:1px solid #475569;padding:3px 6px;border-radius:4px;font-weight:700;cursor:pointer;">Guard<=70%: ${cfg.seriesGuard ? 'ON' : 'OFF'}</button>
        </div>
        <div id="sd-autosw-wrap" style="display:${isEffectiveTiered() ? 'flex' : 'none'};gap:4px;margin-top:4px;align-items:center;">
          <button id="sd-autosw-btn" type="button" title="Auto Switch Base & Steps on Single-Device Tier 2 failure (set Goal=Deficit, restore after covered)" style="background:${cfg.autoSwitchEnabled ? '#7c3aed' : '#1e293b'};color:${cfg.autoSwitchEnabled ? '#ffffff' : '#c4b5fd'};border:1px solid #475569;padding:3px 8px;border-radius:4px;font-weight:700;cursor:pointer;">AutoSw: ${cfg.autoSwitchEnabled ? 'ON' : 'OFF'}</button>
          <span style="color:#94a3b8;font-size:10px;">(configure Base/Steps in Inputs tab)</span>
        </div>
        <div id="sd-hold-wrap" style="display:${(cfg.strategy !== 'paroli' && cfg.strategy !== 'multi_series') ? 'flex' : 'none'};gap:4px;margin-top:4px;align-items:center;flex-wrap:wrap;">
          <label title="Smart Hold before Step N (e.g. 2 = hold before Step 2 after Step 0+1 lose)" style="display:flex;align-items:center;gap:2px;color:#facc15;font-weight:700;">
            Hold@ <input id="sd-holdstep" value="${cfg.holdAtStep ?? 2}" style="width:28px;background:#1e293b;color:#facc15;border:0;padding:3px;border-radius:4px;text-align:center;">
          </label>
          <button id="sd-h1-btn" type="button" title="Toggle Smart Hold on Tier 1" style="background:${cfg.holdEnabled ? '#b45309' : '#1e293b'};color:${cfg.holdEnabled ? '#fef3c7' : '#94a3b8'};border:1px solid #475569;padding:3px 6px;border-radius:4px;font-weight:700;cursor:pointer;">H1: ${cfg.holdEnabled ? 'ON' : 'OFF'}</button>
          <button id="sd-t2h-btn" type="button" title="Toggle Smart Hold on Tier 2+" style="background:${cfg.holdTier2Enabled ? '#c2410c' : '#1e293b'};color:${cfg.holdTier2Enabled ? '#ffedd5' : '#94a3b8'};border:1px solid #475569;padding:3px 6px;border-radius:4px;font-weight:700;cursor:pointer;">T2H: ${cfg.holdTier2Enabled ? 'ON' : 'OFF'}</button>
          <button id="sd-t2gw-btn" type="button" title="Tier 2+ Gate Wait: Wait in WAIT-G (incl. LowL, NOT mid-streak) whenever any Tier 2+ peer is in GATE<=70 (ignores WARM)" style="background:${cfg.tier2GateWait ? '#d97706' : '#1e293b'};color:${cfg.tier2GateWait ? '#fef3c7' : '#94a3b8'};border:1px solid #475569;padding:3px 6px;border-radius:4px;font-weight:700;cursor:pointer;">T2GW: ${cfg.tier2GateWait ? 'ON' : 'OFF'}</button>
        </div>
        <div id="sd-side-wrap" style="display:${isRouletteActive() ? 'none' : 'flex'};gap:4px;margin-top:4px;align-items:center;">
          <select id="sd-sidemode" title="Mutual Exclusive Over/Under Mode (Off / Rounds / Mins)" style="flex:1;background:#1e293b;color:#c084fc;border:1px solid #334155;border-radius:4px;padding:3px;font-weight:700;">
            ${Object.entries(SIDE_MODE_LABELS).map(([k, v]) => `<option value="${k}" ${normalizeSideMode(cfg.sideMode) === k ? 'selected' : ''}>${v}</option>`).join('')}
          </select>
          <input id="sd-sideval" value="${cfg.sideVal ?? '5'}" title="Rounds count OR Minutes interval" style="width:44px;background:#1e293b;color:#f8fafc;border:0;padding:3px;border-radius:4px;text-align:center;" ${normalizeSideMode(cfg.sideMode) === 'off' ? 'disabled' : ''}>
          <button id="sd-sidelow" type="button" title="Also flip / count Low 0.1 Scout bets" style="background:${cfg.sideFlipLow ? '#7c3aed' : '#1e293b'};color:${cfg.sideFlipLow ? '#ffffff' : '#94a3b8'};border:1px solid #475569;padding:3px 6px;border-radius:4px;font-weight:700;cursor:pointer;">Low: ${cfg.sideFlipLow ? 'ON' : 'OFF'}</button>
        </div>
        <div id="sd-dyn-dice-wrap" style="display:${(!isRouletteActive() && isCustomDynamicStrat(cfg.strategy)) ? 'grid' : 'none'};grid-template-columns:1fr 1fr 1fr 1fr;gap:4px;margin-top:4px;">
          <label title="Deep Step Payout Shift start step (0 = Off)">Deep@ <input id="sd-dstep" value="${cfg.deepShiftStep ?? '0'}" style="width:100%;background:#1e293b;color:#38bdf8;border:0;padding:3px;border-radius:4px;"></label>
          <label title="Deep Step Game Multiplier (e.g. 2.0)">DeepX <input id="sd-dpayout" value="${cfg.deepPayout ?? '2.0'}" style="width:100%;background:#1e293b;color:#67e8f9;border:0;padding:3px;border-radius:4px;"></label>
          <label title="Deep Step Loss Multiplier (e.g. 2.2)">DMult <input id="sd-dmult" value="${cfg.deepLossMult ?? '2.2'}" style="width:100%;background:#1e293b;color:#a7f3d0;border:0;padding:3px;border-radius:4px;"></label>
          <label title="Flip Roll Over/Under every N losses (0 = Off)">Flip@ <input id="sd-flip" value="${cfg.flipOnLosses ?? '0'}" style="width:100%;background:#1e293b;color:#c084fc;border:0;padding:3px;border-radius:4px;"></label>
        </div>
        <div id="sd-dyn-guards-wrap" style="display:${(!isRouletteActive() && isCustomDynamicStrat(cfg.strategy)) ? 'grid' : 'none'};grid-template-columns:1fr 1fr;gap:4px;margin-top:4px;">
          <label title="Interval Jitter +/- % (0 = Off, e.g. 25)">Jit% <input id="sd-jit" value="${cfg.jitterPct ?? '0'}" style="width:100%;background:#1e293b;color:#93c5fd;border:0;padding:3px;border-radius:4px;"></label>
          <label title="Trailing Profit Lock % of peak profit (0 = Off, e.g. 75)">Trail% <input id="sd-trail" value="${cfg.trailLockPct ?? '0'}" style="width:100%;background:#1e293b;color:#fbbf24;border:0;padding:3px;border-radius:4px;"></label>
        </div>
        <div id="sd-wb-cap-wrap" style="display:${(!isRouletteActive() && (cfg.strategy === 'wait_b_trigger' || cfg.strategy === 'multi_series')) ? 'grid' : 'none'};grid-template-columns:1fr 1fr;gap:4px;margin-top:4px;">
          <label title="Cold Cap round (0 = Off, e.g. 200): if Win% <= 70% at this round, solo reset (keep deficit) & reload">Cold@ <input id="sd-coldcap" value="${cfg.coldCapRounds ?? 0}" style="width:100%;background:#1e293b;color:#38bdf8;border:0;padding:3px;border-radius:4px;"></label>
          <label title="Max Rounds cycle (0 = Off, e.g. 2000): at this round, solo reset (keep deficit) & reload">MaxRnd <input id="sd-maxrnd" value="${cfg.maxSessionRounds ?? 0}" style="width:100%;background:#1e293b;color:#f472b6;border:0;padding:3px;border-radius:4px;"></label>
        </div>
      </div>
      <div style="display:flex;gap:4px;margin-top:4px;">
        <button id="sd-start" style="flex:1;background:#059669;color:#fff;border:0;padding:6px;border-radius:5px;font-weight:700;">▶ START</button>
        <button id="sd-step1" style="background:#1e3a8a;color:#bfdbfe;border:0;padding:6px 8px;border-radius:5px;font-weight:700;">Step→1</button>
        <button id="sd-reset" style="background:#334155;color:#fca5a5;border:0;padding:6px 8px;border-radius:5px;font-weight:700;">Reset</button>
      </div>
      <div id="sd-status" style="color:#fbbf24;font-weight:600;margin-top:4px;font-size:11px;">Ready</div>
      <div id="sd-stats" style="background:#111c33;border-radius:6px;padding:5px;margin-top:4px;font-family:monospace;font-size:10px;line-height:1.45;"></div>
      <pre id="sd-prev" style="background:#090d16;border-radius:6px;padding:5px;margin:4px 0 0;font-size:10px;max-height:95px;overflow:auto;"></pre>
      </div>
      <div id="sd-inputs-view" style="display:none;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px;gap:4px;">
          <span style="color:#67e8f9;font-weight:700;">BET & PROGRESSION INPUTS</span>
          <div style="display:flex;gap:3px;align-items:center;">
            <span style="color:#fbbf24;font-size:10px;">My</span>
            <input id="sd-my-code" value="${cfg.presetCode || currentTabSlot}" title="Editable Code for this Tab" style="width:28px;background:#1e293b;color:#fbbf24;border:1px solid #334155;border-radius:4px;padding:2px 3px;text-align:center;font-weight:700;" />
            <span style="color:#94a3b8;font-size:10px;">From</span>
            <input id="sd-preset-code" placeholder="1" title="Copy inputs from Code (e.g. 1, 2)" style="width:28px;background:#1e293b;color:#67e8f9;border:1px solid #334155;border-radius:4px;padding:2px 3px;text-align:center;font-weight:700;" />
            <button id="sd-preset-load" type="button" style="background:#0284c7;color:#fff;border:0;border-radius:4px;padding:3px 6px;font-weight:700;cursor:pointer;">Sync</button>
          </div>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:5px;">
          <label>Base <input id="sd-base" value="${cfg.basePrice}" style="width:100%;background:#1e293b;color:#fff;border:0;padding:4px;border-radius:4px;"></label>
          <label id="sd-gmult-wrap" style="display:${isRouletteActive() ? 'none' : ''};">Game Mult <input id="sd-gmult" value="${cfg.gameMult}" style="width:100%;background:#1e293b;color:#67e8f9;border:0;padding:4px;border-radius:4px;"></label>
          <label>Loss Mult <input id="sd-mult" value="${cfg.lossMult}" style="width:100%;background:#1e293b;color:#fff;border:0;padding:4px;border-radius:4px;"></label>
          <label>Max Steps <input id="sd-steps" value="${cfg.maxSteps}" style="width:100%;background:#1e293b;color:#fff;border:0;padding:4px;border-radius:4px;"></label>
          <label>Switch @ Step <input id="sd-swstep" value="${cfg.switchAfterStep}" style="width:100%;background:#1e293b;color:#fff;border:0;padding:4px;border-radius:4px;"></label>
          <label>After Mult <input id="sd-amult" value="${cfg.afterMult}" style="width:100%;background:#1e293b;color:#fff;border:0;padding:4px;border-radius:4px;"></label>
          <label>Reload @ Step <input id="sd-rel" value="${cfg.reloadAtStep}" style="width:100%;background:#1e293b;color:#fff;border:0;padding:4px;border-radius:4px;"></label>
          <label>Reload Wait(s) <input id="sd-rwait" value="${cfg.reloadWaitSec ?? 10}" style="width:100%;background:#1e293b;color:#fff;border:0;padding:4px;border-radius:4px;"></label>
          <label>Interval(s) <input id="sd-int" value="${cfg.interval}" style="width:100%;background:#1e293b;color:#fff;border:0;padding:4px;border-radius:4px;"></label>
          <label>Goal <input id="sd-goal" value="${cfg.profitGoal}" style="width:100%;background:#1e293b;color:#fbbf24;border:0;padding:4px;border-radius:4px;"></label>
          <label>StopLoss <input id="sd-sl" value="${cfg.stopLoss}" style="width:100%;background:#1e293b;color:#fff;border:0;padding:4px;border-radius:4px;"></label>
          <label>Time(m) <input id="sd-time" value="${cfg.maxRunMinutes ?? '0'}" style="width:100%;background:#1e293b;color:#38bdf8;border:0;padding:4px;border-radius:4px;"></label>
          <label title="Auto-Switch temporary Base when Tier 2 fails">Sw Base <input id="sd-swbase" value="${cfg.autoSwitchBase ?? '10'}" style="width:100%;background:#1e293b;color:#c4b5fd;border:0;padding:4px;border-radius:4px;"></label>
          <label title="Auto-Switch temporary Max Steps when Tier 2 fails">Sw Steps <input id="sd-swsteps" value="${cfg.autoSwitchSteps ?? '2'}" style="width:100%;background:#1e293b;color:#c4b5fd;border:0;padding:4px;border-radius:4px;"></label>
          <label title="Ignore residual Deficit <= this value on win/tier end (0 = Off)" style="grid-column:span 2;color:#fb923c;">Ign Def &lt;= <input id="sd-defign" value="${cfg.deficitIgnore ?? '0'}" style="width:100%;background:#1e293b;color:#fb923c;border:0;padding:4px;border-radius:4px;"></label>
        </div>
      </div>
      <div id="sd-trk-view" style="display:none;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px;gap:4px;">
          <span style="color:#67e8f9;font-weight:700;">DEVICE TRACKER</span>
          <div style="display:flex;gap:4px;">
            <button id="sd-trk-name" style="background:#1e293b;color:#fbbf24;border:1px solid #475569;border-radius:4px;padding:3px 6px;font-weight:700;cursor:pointer;">✎ Name</button>
            <button id="sd-trk-reload" style="background:#0f766e;color:#ccfbf1;border:0;border-radius:4px;padding:3px 8px;font-weight:700;cursor:pointer;">↻ Reload</button>
          </div>
        </div>
        <div id="sd-trk-summary" style="background:#111c33;border:1px solid #10b981;border-radius:6px;padding:6px;margin-bottom:5px;font-family:monospace;font-size:10px;line-height:1.45;"></div>
        <div id="sd-trk-list" style="display:flex;flex-direction:column;gap:4px;max-height:300px;max-height:min(310px,62dvh);overflow-y:auto;overscroll-behavior:contain;touch-action:pan-y;-webkit-overflow-scrolling:touch;"></div>
      </div>
    </div>
  `;
  const mountHud = () => {
    if (document.body) document.body.appendChild(root);
    else window.addEventListener('DOMContentLoaded', () => { if (document.body) document.body.appendChild(root); }, { once: true });
  };
  mountHud();
  ['touchstart', 'pointerdown', 'mousedown', 'focusin'].forEach((ev) => {
    root.addEventListener(ev, () => { lastHudInteractAt = Date.now(); }, { passive: true });
  });

  const $ = (id) => root.querySelector(`#${id}`);
  let lastStatsHtml = '';
  let lastPrevText = '';
  let running = false;
  let starting = false;
  let roundInFlight = false;
  let manualBusy = false;
  let syncPollBusy = false;
  let turnMatchSinceMs = 0;
  let trackerMode = Boolean(cfg.trackerMode);
  let latestSnap = null;
  let reloadTimerToken = 0;
  let reloadWaitActive = false;
  let runStartedAt = null;
  let hidden = Boolean(cfg.hidden);
  let needsGameMult = true;
  let syncOnline = false;
  let syncDevs = 0;
  let syncErrStreak = 0;
  let syncReconnecting = false;
  let syncEpoch = 0;
  let lastHostOkAt = 0;
  let hostPausedResume = false;
  let hostPausedAt = 0;
  let resetClickGen = 0;
  let syncSessionElapsed = 0;
  let syncSessionRxMs = 0;
  let syncRunningDevices = 0;
  let pendingUpdateUrl = '';
  let lastAppliedStopReason = '';

  function cleanFloat(n) {
    const r = Math.round((Number(n) || 0) * 1e10) / 1e10;
    return Math.abs(r) <= 1e-10 ? 0 : r;
  }

  function formatProfitRate(profit, elapsedSec, dec = 2) {
    const sec = Number(elapsedSec) || 0;
    if (sec < 1) return '-';
    const p = Number(profit) || 0;
    const perMin = (p * 60) / sec;
    const perHr = (p * 3600) / sec;
    const fmtR = (v) => {
      const av = Math.abs(v);
      const d = (dec >= 3 && av < 1) ? Math.min(dec, 6) : (av >= 100 ? 0 : (av >= 10 ? 1 : Math.min(2, Math.max(1, dec))));
      const rounded = Number(v.toFixed(d));
      const sgn = rounded > 0 ? '+' : '';
      return `${sgn}${rounded.toFixed(d)}`;
    };
    return `${fmtR(perMin)}/m (${fmtR(perHr)}/hr)`;
  }

  function heartbeatTabRegistry() {
    const rKey = normalizeRoomKey(cfg.syncRoom || currentTabRoom);
    let reg = readOpenTabsRegistry();
    const otherSlots = new Set();
    const otherNames = new Set();
    const otherDevIds = new Set();
    let slotClash = false;
    let idClash = false;
    for (const [tok, rec] of Object.entries(reg)) {
      if (tok === runtimeTabToken || !rec || typeof rec !== 'object') continue;
      const oSlot = parseInt(rec.slot, 10) || 0;
      if (oSlot >= 1) otherSlots.add(oSlot);
      if (rec.dev) otherNames.add(String(rec.dev).trim());
      if (rec.devId) otherDevIds.add(String(rec.devId).trim());
      if (oSlot === currentTabSlot && tok < runtimeTabToken) slotClash = true;
      if (rec.devId && String(rec.devId) === deviceId && tok < runtimeTabToken) idClash = true;
    }
    if (slotClash || idClash) {
      if (slotClash) {
        let nextSl = 1;
        while (otherSlots.has(nextSl)) nextSl += 1;
        currentTabSlot = nextSl;
      }
      if (idClash || otherDevIds.has(deviceId)) {
        deviceId = `tab${currentTabSlot}-${Math.random().toString(36).slice(2, 10)}`;
      }
      if (!cfg.customDeviceName && (!cfg.deviceName || otherNames.has(String(cfg.deviceName).trim()))) {
        cfg.deviceName = defaultDeviceNameForSlot(currentTabSlot, otherNames);
      }
      try {
        localStorage.setItem(storageKeyForBucket(rKey, currentTabSlot), JSON.stringify({ cfg, sess, deviceId }));
      } catch {}
      saveSharedIdentity(deviceId, cfg.deviceName, cfg.customDeviceName, rKey, currentTabSlot);
      if ($('sd-my-code') && !$('sd-my-code').dataset.userEdited) {
        cfg.presetCode = String(currentTabSlot);
        $('sd-my-code').value = cfg.presetCode;
      }
    }
    const devLbl = String(cfg.deviceName || defaultDeviceNameForSlot(currentTabSlot, otherNames)).trim();
    reg = readOpenTabsRegistry();
    reg[runtimeTabToken] = {
      token: runtimeTabToken,
      slot: currentTabSlot,
      room: rKey,
      dev: devLbl,
      devId: deviceId,
      connected: Boolean(syncOnline && cfg.syncUrl),
      ts: Date.now(),
    };
    writeOpenTabsRegistry(reg);
    try {
      sessionStorage.setItem(TAB_SLOT_SESSION_KEY, JSON.stringify({
        slot: currentTabSlot,
        room: rKey,
        token: runtimeTabToken,
        deviceName: devLbl,
        customDeviceName: Boolean(cfg.customDeviceName),
      }));
    } catch {}
  }

  function releaseTabRegistry() {
    try {
      const reg = readOpenTabsRegistry();
      if (reg && reg[runtimeTabToken]) {
        delete reg[runtimeTabToken];
        writeOpenTabsRegistry(reg);
      }
    } catch {}
  }

  heartbeatTabRegistry();
  (async function tabHeartbeatLoop() {
    await bgSleep(120);
    while (true) {
      heartbeatTabRegistry();
      await bgSleep(4000);
    }
  })();
  window.addEventListener('beforeunload', releaseTabRegistry);
  window.addEventListener('pagehide', releaseTabRegistry);

  function saveState() {
    const rKey = normalizeRoomKey(cfg.syncRoom || currentTabRoom);
    currentTabRoom = rKey;
    try {
      localStorage.setItem(storageKeyForBucket(rKey, currentTabSlot), JSON.stringify({ cfg, sess, deviceId }));
    } catch {}
    saveSharedIdentity(deviceId, cfg.deviceName, cfg.customDeviceName, rKey, currentTabSlot);
    heartbeatTabRegistry();
  }

  const NTFY_BEACON_BASE = 'https://ntfy.sh';

  function rawFetchText(url, method, headers, bodyStr, timeoutMs) {
    return new Promise((resolve) => {
      let settled = false;
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const done = (val) => { if (!settled) { settled = true; clearTimeout(timer); resolve(val); } };
      const abortReq = () => { if (ctrl) { try { ctrl.abort(); } catch {} } done({ ok: false, text: '', error: 'timeout' }); };
      const timer = setTimeout(abortReq, timeoutMs + 200);
      bgSleep(timeoutMs + 250).then(() => { if (!settled) abortReq(); });
      fetch(url, { method, headers, body: bodyStr, signal: ctrl ? ctrl.signal : undefined })
        .then(async (r) => {
          if (settled) return;
          if (!r.ok) return done({ ok: false, text: '', error: `http ${r.status}` });
          done({ ok: true, text: (await r.text()) || '' });
        })
        .catch(() => done({ ok: false, text: '', error: 'fetch failed' }));
    });
  }

  function gmOnceText(gmReq, url, method, headers, bodyStr, timeoutMs) {
    return new Promise((resolve) => {
      let settled = false;
      const done = (val) => { if (!settled) { settled = true; clearTimeout(guard); resolve(val); } };
      const guard = setTimeout(() => done({ ok: false, text: '', error: 'timeout' }), timeoutMs + 300);
      bgSleep(timeoutMs + 350).then(() => { if (!settled) done({ ok: false, text: '', error: 'timeout' }); });
      try {
        gmReq({
          method,
          url,
          timeout: timeoutMs,
          headers,
          data: bodyStr,
          onload: (res) => {
            const st = Number(res && res.status) || 0;
            if (st >= 400 || (st === 0 && !(res && res.responseText))) {
              done({ ok: false, text: '', error: `http ${st}` });
            } else {
              done({ ok: true, text: (res && res.responseText) || '' });
            }
          },
          onerror: (err) => {
            const msg = (err && (err.error || err.statusText || (err.status ? `http ${err.status}` : ''))) || 'net error';
            done({ ok: false, text: '', error: String(msg).slice(0, 24) });
          },
          ontimeout: () => done({ ok: false, text: '', error: 'timeout' }),
        });
      } catch {
        done({ ok: false, text: '', error: 'gm exception' });
      }
    });
  }

  async function gmText(url, method = 'GET', bodyObj = null, timeoutMs = 2500, accept = 'application/json') {
    const gmReq = (typeof GM !== 'undefined' && GM.xmlHttpRequest) || (typeof GM_xmlhttpRequest !== 'undefined' && GM_xmlhttpRequest);
    const headers = bodyObj ? { 'Content-Type': 'application/json', Accept: accept } : { Accept: accept };
    const bodyStr = bodyObj ? JSON.stringify(bodyObj) : undefined;
    let gmErr = '';
    if (gmReq) {
      const gmRes = await gmOnceText(gmReq, url, method, headers, bodyStr, timeoutMs);
      if (gmRes.ok || !String(url).startsWith('https://')) return gmRes;
      gmErr = gmRes.error || 'gm err';
    }
    const fRes = await rawFetchText(url, method, headers, bodyStr, timeoutMs);
    if (!fRes.ok && gmErr) {
      return { ok: false, text: '', error: `${gmErr}/${fRes.error}` };
    }
    return fRes;
  }

  function makeActionId() {
    return `${deviceId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  }

  async function gmJson(url, method = 'GET', bodyObj = null, timeoutMs = 2500) {
    const effTimeout = String(url || '').startsWith('https://') ? Math.max(timeoutMs, 5500) : timeoutMs;
    const res = await gmText(url, method, bodyObj, effTimeout, 'application/json');
    if (!res.ok) return { ok: false, error: res.error || 'network error' };
    try { return JSON.parse(res.text || '{}'); }
    catch { return { ok: false, error: 'bad json' }; }
  }

  async function gmJsonRetry(url, method = 'GET', bodyObj = null, timeoutMs = 3500, attempts = 3) {
    let payload = bodyObj;
    if (String(method || 'GET').toUpperCase() === 'POST' && payload && typeof payload === 'object' && !payload.action_id) {
      payload = Object.assign({}, payload, { action_id: makeActionId() });
    }
    let lastRes = { ok: false, error: 'network error' };
    const nTries = Math.max(1, Number(attempts) || 1);
    for (let i = 0; i < nTries; i++) {
      lastRes = await gmJson(url, method, payload, timeoutMs);
      if (lastRes && lastRes.ok) return lastRes;
      const errStr = String((lastRes && lastRes.error) || '');
      if (errStr.includes('Wrong room key') || errStr === 'bad json' || errStr.startsWith('http 400')) {
        return lastRes;
      }
      if (i + 1 < nTries) await bgSleep(300 * (i + 1));
    }
    return lastRes;
  }

  function beaconTopicFor(seed, prefix = 'sddisc') {
    const bytes = new TextEncoder().encode(seed);
    let h1 = 0x811c9dc5, h2 = 0x9e3779b9;
    for (let i = 0; i < bytes.length; i++) {
      h1 = Math.imul(h1 ^ bytes[i], 0x01000193) >>> 0;
      h2 = Math.imul(h2 ^ (bytes[i] + 17), 0x01000193) >>> 0;
    }
    return `${prefix}_${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
  }

  function discoveryTopic(room) {
    const cleanRoom = String(room || '').trim() || 'default';
    return beaconTopicFor(`sd-beacon-v1|${DEFAULT_SYNC_URL.replace(/\/+$/, '')}|${cleanRoom}`, 'sddisc');
  }

  function lanDiscoveryTopic(room) {
    const cleanRoom = String(room || '').trim() || 'default';
    return beaconTopicFor(`sd-beacon-v1|${DEFAULT_SYNC_URL.replace(/\/+$/, '')}|__lan__|${cleanRoom}`, 'sdlan');
  }

  function extractLatestUrlMatching(ndjsonText, pattern) {
    const lines = String(ndjsonText || '').split(/\r?\n/);
    for (let i = lines.length - 1; i >= 0; i--) {
      const s = lines[i].trim();
      if (!s) continue;
      let obj;
      try { obj = JSON.parse(s); } catch { continue; }
      if (!obj || typeof obj !== 'object') continue;
      if (obj.event !== undefined && obj.event !== 'message') continue;
      const msg = String(obj.message || '').trim();
      if (!msg) continue;
      if (msg.toUpperCase() === 'OFF') return '';
      const m = msg.match(pattern);
      if (m) return m[0];
    }
    return '';
  }

  function extractLatestPublicUrl(ndjsonText) {
    return extractLatestUrlMatching(ndjsonText, /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
  }

  function extractLatestLanUrl(ndjsonText) {
    return extractLatestUrlMatching(ndjsonText, /http:\/\/[0-9]{1,3}(?:\.[0-9]{1,3}){3}:[0-9]{1,5}/i);
  }

  async function discoverBeaconUrl(topic, pattern) {
    const res = await gmText(`${NTFY_BEACON_BASE}/${topic}/json?poll=1&since=all`, 'GET', null, 4000, 'text/plain');
    return res.ok ? extractLatestUrlMatching(res.text, pattern) : '';
  }

  async function discoverPublicUrl(room) {
    return discoverBeaconUrl(discoveryTopic(room), /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
  }

  async function discoverLanUrl(room) {
    return discoverBeaconUrl(lanDiscoveryTopic(room), /http:\/\/[0-9]{1,3}(?:\.[0-9]{1,3}){3}:[0-9]{1,5}/i);
  }

  function cleanSyncBase(raw) {
    let s = String(raw || '').trim().replace(/\/+$/, '');
    if (s && !/^https?:\/\//i.test(s)) s = `http://${s}`;
    return s;
  }

  function updateReloadStopBtn() {
    const b = $('sd-noreload');
    if (!b) return;
    b.textContent = `Reload Stop: ${cfg.disableLoopOnReload ? 'ON' : 'OFF'}`;
    b.style.background = cfg.disableLoopOnReload ? '#d97706' : '#1e293b';
    b.style.color = cfg.disableLoopOnReload ? '#ffffff' : '#fbbf24';
  }

  function updateRecBtn() {
    const b = $('sd-rec');
    if (!b) return;
    b.textContent = `Recovery: ${cfg.isRecovery ? 'ON' : 'OFF'}`;
    b.style.background = cfg.isRecovery ? '#db2777' : '#1e293b';
    b.style.color = cfg.isRecovery ? '#ffffff' : '#f472b6';
    b.style.borderColor = cfg.isRecovery ? '#f472b6' : '#475569';
  }

  function updateSideLowBtn() {
    const b = $('sd-sidelow');
    if (!b) return;
    const isOff = normalizeSideMode(cfg.sideMode) === 'off';
    b.disabled = isOff;
    b.textContent = `Low: ${cfg.sideFlipLow ? 'ON' : 'OFF'}`;
    b.style.opacity = isOff ? '0.45' : '1';
    b.style.background = cfg.sideFlipLow ? '#7c3aed' : '#1e293b';
    b.style.color = cfg.sideFlipLow ? '#ffffff' : '#94a3b8';
  }

  function applyGameModeVisibility() {
    const isRlt = isRouletteActive();
    const isDyn = !isRlt && isCustomDynamicStrat(cfg.strategy);
    const sMode = normalizeSideMode(cfg.sideMode);
    if ($('sd-gmult-wrap')) $('sd-gmult-wrap').style.display = isRlt ? 'none' : '';
    if ($('sd-strat')) $('sd-strat').style.display = isRlt ? 'none' : '';
    if ($('sd-side-wrap')) $('sd-side-wrap').style.display = isRlt ? 'none' : 'flex';
    if ($('sd-sideval')) {
      $('sd-sideval').disabled = isRlt || sMode === 'off';
      $('sd-sideval').style.opacity = sMode === 'off' ? '0.45' : '1';
      $('sd-sideval').placeholder = sMode === 'minutes' ? 'Mins' : 'Rnds';
    }
    updateSideLowBtn();
    if ($('sd-dyn-dice-wrap')) $('sd-dyn-dice-wrap').style.display = isDyn ? 'grid' : 'none';
    if ($('sd-dyn-guards-wrap')) $('sd-dyn-guards-wrap').style.display = isDyn ? 'grid' : 'none';
    if ($('sd-wb-cap-wrap')) $('sd-wb-cap-wrap').style.display = (!isRlt && (cfg.strategy === 'wait_b_trigger' || cfg.strategy === 'multi_series')) ? 'grid' : 'none';
    if ($('sd-tiers-wrap')) $('sd-tiers-wrap').style.display = isEffectiveTiered() ? 'flex' : 'none';
    if ($('sd-low-wrap')) $('sd-low-wrap').style.display = isEffectiveScout() ? 'flex' : 'none';
    const showS0 = !isRlt && hasStepZeroRepeat(cfg.strategy);
    const llActive = lowLossTriggerCount(cfg) > 0;
    const t2llOnly = Boolean(cfg.tier2LowLossOnly);
    const s0Disabled = llActive && !t2llOnly;
    if ($('sd-step0-btn')) {
      $('sd-step0-btn').style.display = showS0 ? 'inline-block' : 'none';
      const s0On = !s0Disabled && cfg.enableStepZero !== false;
      $('sd-step0-btn').disabled = s0Disabled;
      $('sd-step0-btn').style.opacity = s0Disabled ? '0.45' : '1';
      $('sd-step0-btn').style.cursor = s0Disabled ? 'not-allowed' : 'pointer';
      $('sd-step0-btn').textContent = `S0: ${s0On ? 'ON' : 'OFF'}`;
      $('sd-step0-btn').style.background = s0On ? '#0f766e' : '#1e293b';
      $('sd-step0-btn').style.color = s0On ? '#ccfbf1' : '#94a3b8';
    }
    if ($('sd-t2step0-btn')) {
      $('sd-t2step0-btn').style.display = showS0 ? 'inline-block' : 'none';
      const t2On = !llActive && cfg.enableTier2StepZero !== false;
      $('sd-t2step0-btn').disabled = llActive;
      $('sd-t2step0-btn').style.opacity = llActive ? '0.45' : '1';
      $('sd-t2step0-btn').style.cursor = llActive ? 'not-allowed' : 'pointer';
      $('sd-t2step0-btn').textContent = `T2S0: ${t2On ? 'ON' : 'OFF'}`;
      $('sd-t2step0-btn').style.background = t2On ? '#0f766e' : '#1e293b';
      $('sd-t2step0-btn').style.color = t2On ? '#ccfbf1' : '#94a3b8';
    }
    if ($('sd-lowloss-wrap')) $('sd-lowloss-wrap').style.display = showS0 ? 'flex' : 'none';
    if ($('sd-t2ll-btn')) {
      $('sd-t2ll-btn').style.display = showS0 ? 'inline-block' : 'none';
      $('sd-t2ll-btn').textContent = `T2LL: ${t2llOnly ? 'ON' : 'OFF'}`;
      $('sd-t2ll-btn').style.background = t2llOnly ? '#b45309' : '#1e293b';
      $('sd-t2ll-btn').style.color = t2llOnly ? '#fef3c7' : '#94a3b8';
    }
    if ($('sd-hold-wrap')) $('sd-hold-wrap').style.display = (cfg.strategy !== 'paroli' && cfg.strategy !== 'multi_series') ? 'flex' : 'none';
    if ($('sd-series-opts')) $('sd-series-opts').style.display = (!isRlt && cfg.strategy === 'multi_series') ? 'flex' : 'none';
    if ($('sd-serwb-btn')) {
      const wbOn = Boolean(cfg.seriesWaitB);
      $('sd-serwb-btn').textContent = `Wait-B: ${wbOn ? 'ON' : 'OFF'}`;
      $('sd-serwb-btn').style.background = wbOn ? '#0f766e' : '#1e293b';
      $('sd-serwb-btn').style.color = wbOn ? '#ccfbf1' : '#94a3b8';
    }
    if ($('sd-serguard-btn')) {
      const gOn = Boolean(cfg.seriesGuard);
      $('sd-serguard-btn').textContent = `Guard<=70%: ${gOn ? 'ON' : 'OFF'}`;
      $('sd-serguard-btn').style.background = gOn ? '#b45309' : '#1e293b';
      $('sd-serguard-btn').style.color = gOn ? '#fef3c7' : '#94a3b8';
    }
    if ($('sd-autosw-wrap')) $('sd-autosw-wrap').style.display = isEffectiveTiered() ? 'flex' : 'none';
    if ($('sd-autosw-btn')) {
      const aswOn = Boolean(cfg.autoSwitchEnabled);
      $('sd-autosw-btn').textContent = `AutoSw: ${aswOn ? 'ON' : 'OFF'}`;
      $('sd-autosw-btn').style.background = aswOn ? '#7c3aed' : '#1e293b';
      $('sd-autosw-btn').style.color = aswOn ? '#ffffff' : '#c4b5fd';
    }
    if ($('sd-h1-btn')) {
      const h1On = Boolean(cfg.holdEnabled);
      $('sd-h1-btn').textContent = `H1: ${h1On ? 'ON' : 'OFF'}`;
      $('sd-h1-btn').style.background = h1On ? '#b45309' : '#1e293b';
      $('sd-h1-btn').style.color = h1On ? '#fef3c7' : '#94a3b8';
    }
    if ($('sd-t2h-btn')) {
      const t2hOn = Boolean(cfg.holdTier2Enabled);
      $('sd-t2h-btn').textContent = `T2H: ${t2hOn ? 'ON' : 'OFF'}`;
      $('sd-t2h-btn').style.background = t2hOn ? '#c2410c' : '#1e293b';
      $('sd-t2h-btn').style.color = t2hOn ? '#ffedd5' : '#94a3b8';
    }
    if ($('sd-t2gw-btn')) {
      const t2gwOn = Boolean(cfg.tier2GateWait);
      $('sd-t2gw-btn').textContent = `T2GW: ${t2gwOn ? 'ON' : 'OFF'}`;
      $('sd-t2gw-btn').style.background = t2gwOn ? '#d97706' : '#1e293b';
      $('sd-t2gw-btn').style.color = t2gwOn ? '#fef3c7' : '#94a3b8';
    }
  }

  function clearGuardsAndSplit() {
    sess.patTag = '';
    if (sess.preSplitStrategy) {
      cfg.strategy = sess.preSplitStrategy;
      if ($('sd-strat')) $('sd-strat').value = cfg.strategy;
      sess.preSplitStrategy = '';
    }
    cfg.deepShiftStep = 0; if ($('sd-dstep')) $('sd-dstep').value = '0';
    cfg.deepPayout = '2.0'; if ($('sd-dpayout')) $('sd-dpayout').value = '2.0';
    cfg.deepLossMult = '2.2'; if ($('sd-dmult')) $('sd-dmult').value = '2.2';
    cfg.flipOnLosses = 0; if ($('sd-flip')) $('sd-flip').value = '0';
    cfg.winBrakePct = 0; if ($('sd-brake')) $('sd-brake').value = '0';
    cfg.jitterPct = 0; if ($('sd-jit')) $('sd-jit').value = '0';
    cfg.trailLockPct = 0; if ($('sd-trail')) $('sd-trail').value = '0';
    applyGameModeVisibility();
  }

  function applyHostConfig(hc) {
    if (!hc || typeof hc !== 'object') return;
    if (hc.base_price !== undefined) { cfg.basePrice = String(hc.base_price); $('sd-base').value = cfg.basePrice; }
    if (hc.payout_multiplier !== undefined) { cfg.gameMult = String(hc.payout_multiplier); $('sd-gmult').value = cfg.gameMult; needsGameMult = true; }
    if (hc.loss_multiplier !== undefined) { cfg.lossMult = String(hc.loss_multiplier); $('sd-mult').value = cfg.lossMult; }
    if (hc.max_steps !== undefined) { cfg.maxSteps = Math.max(1, parseInt(hc.max_steps, 10) || 10); $('sd-steps').value = String(cfg.maxSteps); }
    if (hc.tier2_max_steps !== undefined) { cfg.tier2MaxSteps = Math.max(0, parseInt(hc.tier2_max_steps, 10) || 0); if ($('sd-t2steps')) $('sd-t2steps').value = cfg.tier2MaxSteps > 0 ? String(cfg.tier2MaxSteps) : ''; }
    if (hc.enable_step_zero !== undefined) { cfg.enableStepZero = Boolean(hc.enable_step_zero); }
    if (hc.enable_tier2_step_zero !== undefined) { cfg.enableTier2StepZero = Boolean(hc.enable_tier2_step_zero); }
    if (hc.low_loss_trigger !== undefined) { cfg.lowLossTrigger = Math.max(0, Math.min(50, parseInt(hc.low_loss_trigger, 10) || 0)); if ($('sd-lowloss')) $('sd-lowloss').value = String(cfg.lowLossTrigger); }
    if (hc.tier2_low_loss_only !== undefined) { cfg.tier2LowLossOnly = Boolean(hc.tier2_low_loss_only); }
    if (hc.hold_enabled !== undefined) { cfg.holdEnabled = Boolean(hc.hold_enabled); }
    if (hc.hold_tier2_enabled !== undefined) { cfg.holdTier2Enabled = Boolean(hc.hold_tier2_enabled); }
    if (hc.tier2_gate_wait !== undefined) { cfg.tier2GateWait = Boolean(hc.tier2_gate_wait); }
    if (hc.series_wait_b !== undefined) { cfg.seriesWaitB = Boolean(hc.series_wait_b); }
    if (hc.series_guard !== undefined) { cfg.seriesGuard = Boolean(hc.series_guard); }
    if (hc.auto_switch_enabled !== undefined) { cfg.autoSwitchEnabled = Boolean(hc.auto_switch_enabled); }
    if (hc.auto_switch_base !== undefined) { cfg.autoSwitchBase = String(hc.auto_switch_base ?? '10'); if ($('sd-swbase')) $('sd-swbase').value = cfg.autoSwitchBase; }
    if (hc.auto_switch_steps !== undefined) { cfg.autoSwitchSteps = Math.max(1, parseInt(hc.auto_switch_steps, 10) || 2); if ($('sd-swsteps')) $('sd-swsteps').value = String(cfg.autoSwitchSteps); }
    if (hc.hold_at_step !== undefined) { cfg.holdAtStep = Math.max(1, Math.min(30, parseInt(hc.hold_at_step, 10) || 2)); if ($('sd-holdstep')) $('sd-holdstep').value = String(cfg.holdAtStep); }
    if (hc.max_tiers !== undefined) { cfg.maxTiers = Math.max(1, parseInt(hc.max_tiers, 10) || 2); $('sd-tiers').value = String(cfg.maxTiers); }
    if (hc.tier_multiplier !== undefined) { cfg.tierMult = String(hc.tier_multiplier || '').trim(); $('sd-tmult').value = cfg.tierMult; }
    if (hc.low_bet !== undefined) { cfg.lowBet = String(hc.low_bet); $('sd-low').value = cfg.lowBet; }
    if (hc.cold_cap_rounds !== undefined) { cfg.coldCapRounds = Math.max(0, parseInt(hc.cold_cap_rounds, 10) || 0); if ($('sd-coldcap')) $('sd-coldcap').value = String(cfg.coldCapRounds); }
    if (hc.max_session_rounds !== undefined) { cfg.maxSessionRounds = Math.max(0, parseInt(hc.max_session_rounds, 10) || 0); if ($('sd-maxrnd')) $('sd-maxrnd').value = String(cfg.maxSessionRounds); }
    if (hc.switch_after_step !== undefined) { cfg.switchAfterStep = Math.max(0, parseInt(hc.switch_after_step, 10) || 0); $('sd-swstep').value = String(cfg.switchAfterStep); }
    if (hc.after_multiplier !== undefined) { cfg.afterMult = String(hc.after_multiplier); $('sd-amult').value = cfg.afterMult; }
    if (hc.deep_shift_step !== undefined) { cfg.deepShiftStep = Math.max(0, parseInt(hc.deep_shift_step, 10) || 0); if ($('sd-dstep')) $('sd-dstep').value = String(cfg.deepShiftStep); }
    if (hc.deep_payout !== undefined) { cfg.deepPayout = String(hc.deep_payout); if ($('sd-dpayout')) $('sd-dpayout').value = cfg.deepPayout; needsGameMult = true; }
    if (hc.deep_loss_multiplier !== undefined) { cfg.deepLossMult = String(hc.deep_loss_multiplier); if ($('sd-dmult')) $('sd-dmult').value = cfg.deepLossMult; }
    if (hc.flip_on_losses !== undefined) { cfg.flipOnLosses = Math.max(0, parseInt(hc.flip_on_losses, 10) || 0); if ($('sd-flip')) $('sd-flip').value = String(cfg.flipOnLosses); }
    if (hc.win_brake_pct !== undefined) { cfg.winBrakePct = Math.max(0, parseInt(hc.win_brake_pct, 10) || 0); if ($('sd-brake')) $('sd-brake').value = String(cfg.winBrakePct); }
    if (hc.jitter_pct !== undefined) { cfg.jitterPct = Math.max(0, parseInt(hc.jitter_pct, 10) || 0); if ($('sd-jit')) $('sd-jit').value = String(cfg.jitterPct); }
    if (hc.trail_lock_pct !== undefined) { cfg.trailLockPct = Math.max(0, parseInt(hc.trail_lock_pct, 10) || 0); if ($('sd-trail')) $('sd-trail').value = String(cfg.trailLockPct); }
    if (hc.side_mode !== undefined) { cfg.sideMode = normalizeSideMode(hc.side_mode); if ($('sd-sidemode')) $('sd-sidemode').value = cfg.sideMode; }
    if (hc.side_val !== undefined) { cfg.sideVal = String(hc.side_val ?? '5'); if ($('sd-sideval')) $('sd-sideval').value = cfg.sideVal; }
    if (hc.side_flip_low !== undefined) { cfg.sideFlipLow = Boolean(hc.side_flip_low); }
    if (hc.reload_at_step !== undefined) { cfg.reloadAtStep = Math.max(0, parseInt(hc.reload_at_step, 10) || 0); $('sd-rel').value = String(cfg.reloadAtStep); }
    if (hc.reload_wait_seconds !== undefined) { cfg.reloadWaitSec = Math.max(0, parseFloat(hc.reload_wait_seconds) || 0); $('sd-rwait').value = String(cfg.reloadWaitSec); }
    if (hc.max_run_minutes !== undefined) { cfg.maxRunMinutes = String(hc.max_run_minutes ?? '0'); if ($('sd-time')) $('sd-time').value = cfg.maxRunMinutes; }
    if (hc.disable_loop_on_reload !== undefined) { cfg.disableLoopOnReload = Boolean(hc.disable_loop_on_reload); updateReloadStopBtn(); }
    if (hc.min_active_enabled !== undefined) { cfg.minActiveEnabled = Boolean(hc.min_active_enabled); }
    if (hc.min_active_devices !== undefined) { cfg.minActiveDevices = Math.max(1, parseInt(hc.min_active_devices, 10) || 2); }
    if (hc.interval !== undefined) { cfg.interval = Math.max(0.4, parseFloat(hc.interval) || 2.0); $('sd-int').value = String(cfg.interval); }
    if (hc.profit_goal !== undefined) { cfg.profitGoal = String(hc.profit_goal); $('sd-goal').value = cfg.profitGoal; }
    if (hc.stop_loss !== undefined) { cfg.stopLoss = String(hc.stop_loss); $('sd-sl').value = cfg.stopLoss; }
    if (hc.deficit_ignore !== undefined) { cfg.deficitIgnore = String(hc.deficit_ignore ?? '0'); if ($('sd-defign')) $('sd-defign').value = cfg.deficitIgnore; }
    if (hc.precision_mode !== undefined) { cfg.precision = String(hc.precision_mode); }
    if (hc.strategy !== undefined) {
      cfg.strategy = String(hc.strategy);
      $('sd-strat').value = cfg.strategy;
    }
    if (hc.game_mode !== undefined) {
      cfg.gameMode = normalizeGameMode(hc.game_mode);
      if ($('sd-game')) $('sd-game').value = cfg.gameMode;
    }
    applyGameModeVisibility();
    const minStep = initialStepForStrategy(cfg.strategy, cfg.gameMode);
    if (!running && !sess.waitingTurnResume) {
      ensureWaitBTriggerGate();
      if (sess.rounds === 0 && !sess.waitingForB) sess.currentStep = minStep;
      else if ((sess.currentStep | 0) < minStep) sess.currentStep = minStep;
    }
    saveState();
  }

  function hasLiveHostProof() {
    if (latestSnap && latestSnap.ok && (Date.now() - lastHostOkAt) <= 20000) {
      const trk = Array.isArray(latestSnap.device_tracker) ? latestSnap.device_tracker : [];
      if (trk.some((r) => r && r.online && !r.is_host) || (Number(latestSnap.active_devices) || 0) >= 1) return true;
    }
    const rKey = normalizeRoomKey(cfg.syncRoom || currentTabRoom);
    const reg = readOpenTabsRegistry();
    for (const [tok, rec] of Object.entries(reg)) {
      if (tok === runtimeTabToken || !rec || typeof rec !== 'object') continue;
      if (normalizeRoomKey(rec.room) === rKey && rec.connected) return true;
    }
    return false;
  }

  function applyUniversalSnapshot(snap, allowStateMutate = true) {
    if (!snap || !snap.ok) {
      syncErrStreak += 1;
      const errMsg = snap && snap.error ? String(snap.error) : '';
      const isKeyErr = errMsg.includes('Wrong room key');
      if (!syncOnline || syncErrStreak >= 6 || isKeyErr) {
        syncOnline = false;
        const errTxt = errMsg ? ` (${errMsg.slice(0, 16)})` : '';
        $('sd-sync-st').textContent = isKeyErr ? 'KeyErr' : (cfg.syncUrl ? 'Err' : 'Off');
        $('sd-sync-st').title = cfg.syncUrl ? `Sync error${errTxt}` : '';
        $('sd-sync-st').style.color = isKeyErr ? '#f87171' : (cfg.syncUrl ? '#fb923c' : '#64748b');
        if (isKeyErr && !running) {
          hostPausedResume = false;
          hostPausedAt = 0;
          $('sd-status').textContent = 'Wrong Room Key — match Host Rm!';
        }
      }
      return false;
    }
    syncErrStreak = 0;
    syncOnline = true;
    lastHostOkAt = Date.now();
    latestSnap = snap;
    const se = Number(snap.session_elapsed) || 0;
    syncSessionElapsed = se > 0 ? se : 0;
    syncSessionRxMs = se > 0 ? Date.now() : 0;
    syncDevs = Number(snap.active_devices) || 0;
    const runDevs = Number(snap.running_devices) || 0;
    syncRunningDevices = runDevs;
    const srvNow = Number(snap.server_now) || 0;
    const isFreshTs = (tsVal) => {
      const tv = Number(tsVal) || 0;
      return srvNow > 0 && tv > 0 && (srvNow - tv) >= 0 && (srvNow - tv) <= 30.0;
    };
    const prevClrAtTop = Number(sess.lastDeficitClearedSeq) || 0;
    const hadActiveOrWaitAtTop = Boolean(
      running || starting || sess.waitingDeficitResume || sess.waitingHoldResume ||
      sess.waitingGateResume || sess.waitingTurnResume || sess.recArmed || sess.rScoutActive
    );
    if (snap.deficit_cleared_seq !== undefined) {
      sess.lastDeficitClearedSeq = Number(snap.deficit_cleared_seq) || 0;
    }
    $('sd-sync-st').textContent = cfg.minActiveEnabled ? `${runDevs}/${syncDevs}d` : `${syncDevs}d`;
    $('sd-sync-st').style.color = '#34d399';

    const cfgSeq = Number(snap.config_seq) || 0;
    if (Number(sess.lastConfigSeq) < 0 || sess.lastConfigSeq === undefined) {
      sess.lastConfigSeq = (cfgSeq > 0 && isFreshTs(snap.config_ts)) ? Math.max(0, cfgSeq - 1) : cfgSeq;
    } else if (cfgSeq === 0 && Number(sess.lastConfigSeq) > 0) {
      // Fresh Hub restart with no Sync Inputs yet -> reset cursors without overwriting local inputs
      sess.lastConfigSeq = 0;
      sess.syncResetSeq = 0;
      sess.deficitWakeSeq = 0;
      sess.lastDeficitClearedSeq = 0;
      sess.lastCmdSeq = -1;
    } else if (cfgSeq > 0 && cfgSeq < Number(sess.lastConfigSeq)) {
      // Host Hub restarted with lower sequence counters -> reset cursors and apply live Sync Inputs cleanly
      sess.lastConfigSeq = 0;
      sess.syncResetSeq = 0;
      sess.deficitWakeSeq = 0;
      sess.lastDeficitClearedSeq = 0;
      sess.lastCmdSeq = -1;
    }
    if (cfgSeq > Number(sess.lastConfigSeq)) {
      sess.lastConfigSeq = cfgSeq;
      if (snap.host_config && typeof snap.host_config === 'object' && Object.keys(snap.host_config).length > 0) {
        applyHostConfig(snap.host_config);
      }
    }

    const patSeq = Number(snap.pattern_seq) || 0;
    if (Number(sess.lastPatternSeq) < 0 || sess.lastPatternSeq === undefined) {
      sess.lastPatternSeq = (patSeq > 0 && isFreshTs(snap.pattern_ts)) ? Math.max(0, patSeq - 1) : patSeq;
    } else if (patSeq === 0 && Number(sess.lastPatternSeq) > 0) {
      sess.lastPatternSeq = 0;
    } else if (patSeq > 0 && patSeq < Number(sess.lastPatternSeq)) {
      sess.lastPatternSeq = 0;
    }
    if (patSeq > Number(sess.lastPatternSeq)) {
      sess.lastPatternSeq = patSeq;
      if (snap.assigned_pattern && typeof snap.assigned_pattern === 'object' && Object.keys(snap.assigned_pattern).length > 0) {
        if (!sess.preSplitStrategy && !sess.patTag) sess.preSplitStrategy = cfg.strategy;
        sess.patTag = String(snap.assigned_pattern.pat_tag || '').slice(0, 16);
        applyHostConfig(snap.assigned_pattern);
      }
    }

    const cmdSeq = Number(snap.cmd_seq) || 0;
    const remCmd = String(snap.remote_cmd || '').toUpperCase();
    if (Number(sess.lastCmdSeq) < 0 || sess.lastCmdSeq === undefined) {
      // Latch current Host cmdSeq on load/connect so newly opened/duplicated/reloaded tabs NEVER auto-bet from an older START
      sess.lastCmdSeq = cmdSeq;
    }
    if (cmdSeq > Number(sess.lastCmdSeq)) {
      sess.lastCmdSeq = cmdSeq;
      if (remCmd === 'STOP') {
        hostPausedResume = false;
        hostPausedAt = 0;
        sess.waitingDeficitResume = false;
        sess.waitingHoldResume = false;
        sess.waitingGateResume = false;
        sess.waitingTurnResume = false;
        sess.recArmed = false;
        sess.reloadWatchdogActive = false;
        sess.autoResumeAfterReload = false;
        if (running) running = false;
        refreshStartBtn();
        $('sd-status').textContent = 'Stopped by Host Remote STOP';
        saveState();
        if (trackerMode) renderTracker();
        return true;
      }
      saveState();
      if (remCmd === 'START' && !running && !starting && !sess.recArmed) {
        const turnDevS = String(snap.series_turn_device_id || '');
        const turnSeqS = Number(snap.series_turn_seq) || 0;
        if (cfg.strategy === 'multi_series') {
          sess.seriesTurnSeq = turnSeqS;
          if (isWaitBTriggerWinGateBlocked()) {
            sess.waitingTurnResume = false;
            ensureWaitBTriggerGate();
            $('sd-start').click();
            return true;
          }
          if ((turnDevS && turnDevS !== deviceId) || (!turnDevS && cfg.minActiveEnabled)) {
            sess.waitingTurnResume = true;
            $('sd-status').textContent = !turnDevS
              ? `WAIT-T: Waiting Min Run (${cfg.minActiveDevices} eligible >70%)...`
              : "WAIT-T: Peer's turn in Series mode";
            saveState();
            if (trackerMode) renderTracker();
            return true;
          }
          if (turnDevS === deviceId) {
            applySeriesTurnAssigned(
              Number(snap.series_tier) || 1,
              Number(snap.series_step),
              String(snap.series_tier_loss_accum || '0'),
              snap.series_ll_active,
              Number(snap.series_ll_streak) || 0,
              Number(snap.series_ll_consec_b) || 0
            );
          }
        }
        $('sd-start').click();
        return true;
      }
      if (remCmd === 'RELOAD_ALL') {
        if (cmdSeq !== (Number(sess.lastExecutedCmdSeq) || 0)) {
          sess.lastExecutedCmdSeq = cmdSeq;
          saveState();
          location.reload();
        }
        return true;
      }
      if (remCmd === 'MANUAL_BET') {
        const mBet = String(snap.manual_bet || '').trim();
        const mMult = String(snap.manual_mult || cfg.gameMult || '1.3944').trim();
        saveState();
        if (mBet && !running && !starting && !roundInFlight && !manualBusy) {
          runSingleManualBet(mBet, mMult);
        }
        return true;
      }
    }

    const minStep = initialStepForStrategy(cfg.strategy, cfg.gameMode);
    let triggerDeficitResume = false;
    let triggerResumeMsg = `Universal Deficit = 0! Auto-resuming Tier 1 Step ${minStep}...`;
    if (allowStateMutate) {
      const remSeq = Number(snap.reset_seq) || 0;
      if (remSeq < (Number(sess.syncResetSeq) || 0)) {
        sess.syncResetSeq = remSeq;
      }
      if (remSeq > (Number(sess.syncResetSeq) || 0)) {
        clearGuardsAndSplit();
        const resetMinStep = initialStepForStrategy(cfg.strategy, cfg.gameMode);
        Object.assign(sess, {
          currentStep: resetMinStep, tier: 1, waitingForB: false, waitingLowLoss: false, entryLowLossStreak: 0, entryLowConsecB: 0, scoutWinsRemaining: 0, scoutWinsTarget: 0, aaLossStreak: 0,
          rollingOutcomes: [], winBrakeActive: false, rollSide: 'over', sideRoundCount: 0, sideLastFlipActiveSec: 0, peakGoalProfit: 0, patTag: '', preSplitStrategy: '',
          tierLossAccum: 0, recoveryDeficit: 0,
          holdStreakLoss: 0, holdUnlockedStep: 0, lastHoldPostMax: false, waitingHoldResume: false, waitingGateResume: false, waitingTurnResume: false, seriesTurnSeq: 0, autoSwitchSeq: 0, soloAutoSwOrig: null,
          rounds: 0, wins: 0, losses: 0, resets: 0, curLossStreak: 0, longestLossStreak: 0,
          allCurLossStreak: 0, allMaxLossStreak: 0, allCurWinStreak: 0, allMaxWinStreak: 0, allStreakConsecB: 0,
          maxStepTier: 0, maxStepNum: 0, maxStepBet: '', maxStepHits: 0,
          activeSeconds: 0, warmupElapsedSec: 0, timerBaseline: 0, timerCompleted: false, lastTimerStr: '', sessionProfit: 0, goalBaseline: 0, goalCompleted: false, lastGoalStr: '',
          startBalance: findLiveBalanceStr() || '', liveBalance: findLiveBalanceStr() || '',
          localProfit: 0, localGoalProfit: 0, localRounds: 0, localWins: 0, localLosses: 0,
          stepHits: {}, tierStepHits: {}, tierRealRounds: {}, rDozens: null, rLastDozens: null, rScoutActive: false, syncResetSeq: remSeq, waitingDeficitResume: false, reloadWatchdogActive: false,
        });
        armLowLossEntry();
      }
      const prevLocalDef = Number(sess.recoveryDeficit) || 0;
      if (snap.universal_profit !== undefined) sess.sessionProfit = parseFloat(snap.universal_profit) || 0;
      if (snap.universal_deficit !== undefined) {
        const defVal = cleanFloat(Math.max(0, parseFloat(snap.universal_deficit) || 0));
        sess.recoveryDeficit = defVal;
      }
      if (snap.goal_baseline !== undefined) sess.goalBaseline = parseFloat(snap.goal_baseline) || 0;
      if (snap.goal_completed !== undefined) sess.goalCompleted = Boolean(snap.goal_completed);
      if (snap.last_goal_str !== undefined) sess.lastGoalStr = String(snap.last_goal_str || '');
      const defClrBump = snap.deficit_cleared_seq !== undefined && Number(snap.deficit_cleared_seq) > prevClrAtTop && sess.recoveryDeficit <= 0;
      if ((sess.tier >= 2 && sess.recoveryDeficit <= 0) || defClrBump) {
        sess.tier = 1;
        sess.currentStep = minStep;
        armScout(0);
        sess.aaLossStreak = 0;
        sess.tierLossAccum = 0;
        sess.holdStreakLoss = 0;
        sess.holdUnlockedStep = 0;
        armLowLossEntry();
        ensureWaitBTriggerGate();
      } else if (sess.recoveryDeficit > 0) {
        const snapT = snap.tier === undefined ? 2 : Math.max(1, parseInt(snap.tier || '1', 10) || 1);
        if (snapT >= 2) enterTier2FromDeficit(snapT);
      }
      if (!sess.waitingHoldResume && !running) {
        sess.holdCoverSeq = Math.max(Number(sess.holdCoverSeq) || 0, Number(snap.hold_cover_seq) || 0);
        sess.holdAdvanceSeq = Math.max(Number(sess.holdAdvanceSeq) || 0, Number(snap.hold_advance_seq) || 0);
        sess.holdToDefSeq = Math.max(Number(sess.holdToDefSeq) || 0, Number(snap.hold_to_def_seq) || 0);
      }
      if (!sess.waitingGateResume && !running) {
        sess.gateWaitSeq = Math.max(Number(sess.gateWaitSeq) || 0, Number(snap.gate_wait_release_seq) || 0);
      }
      if (!sess.waitingTurnResume || running) {
        turnMatchSinceMs = 0;
      }
      if (sess.waitingTurnResume && !running) {
        if (snap.stop_reason) {
          sess.waitingTurnResume = false;
          turnMatchSinceMs = 0;
          saveState();
        } else {
          const turnDev = String(snap.series_turn_device_id || '');
          const turnSeq = Number(snap.series_turn_seq) || 0;
          if (turnSeq < (Number(sess.seriesTurnSeq) || 0)) sess.seriesTurnSeq = 0;
          if (!snap.series_running && cfg.strategy !== 'multi_series') {
            sess.waitingTurnResume = false;
            turnMatchSinceMs = 0;
            saveState();
          } else if (turnDev === deviceId) {
            if (!turnMatchSinceMs) turnMatchSinceMs = Date.now();
            const seqAdvanced = turnSeq > (Number(sess.seriesTurnSeq) || 0);
            const persistentOwnTurn = Boolean(snap.series_running) && !starting && !roundInFlight && (Date.now() - turnMatchSinceMs) >= 900;
            if (seqAdvanced || persistentOwnTurn) {
              sess.waitingTurnResume = false;
              turnMatchSinceMs = 0;
              sess.seriesTurnSeq = turnSeq;
              applySeriesTurnAssigned(
                Number(snap.series_tier) || 1,
                Number(snap.series_step),
                String(snap.series_tier_loss_accum || '0'),
                snap.series_ll_active,
                Number(snap.series_ll_streak) || 0,
                Number(snap.series_ll_consec_b) || 0
              );
              saveState();
              triggerDeficitResume = true;
              triggerResumeMsg = `YOUR TURN! Series T${sess.tier} S${sess.currentStep}...`;
            }
          } else {
            turnMatchSinceMs = 0;
          }
        }
      } else if (
        running &&
        cfg.strategy === 'multi_series' &&
        cfg.syncUrl &&
        snap.series_running &&
        !isWaitBTriggerWinGateBlocked()
      ) {
        const turnDevRun = String(snap.series_turn_device_id || '');
        if ((turnDevRun && turnDevRun !== deviceId) || (!turnDevRun && Boolean(cfg.minActiveEnabled))) {
          running = false;
          sess.waitingTurnResume = true;
          sess.seriesTurnSeq = Number(snap.series_turn_seq) || 0;
          commitActiveElapsed(true);
          refreshStartBtn();
          $('sd-status').textContent = !turnDevRun
            ? `WAIT-T: Waiting Min Run (${cfg.minActiveDevices} eligible >70%)...`
            : 'WAIT-T: Turn rotated to peer';
          saveState();
        }
      }
      if (sess.waitingGateResume && !running) {
        if (snap.stop_reason) {
          sess.waitingGateResume = false;
          saveState();
        } else {
          const uDefG = parseFloat(snap.universal_deficit) || 0;
          const curGw = Number(snap.gate_wait_release_seq) || 0;
          if (curGw < (Number(sess.gateWaitSeq) || 0)) sess.gateWaitSeq = curGw;
          const tierDropG = ((sess.tier | 0) < 2 || uDefG <= 0);
          if (curGw > (Number(sess.gateWaitSeq) || 0) || tierDropG) {
            sess.waitingGateResume = false;
            sess.gateWaitSeq = curGw;
            saveState();
            triggerDeficitResume = true;
            triggerResumeMsg = tierDropG
              ? `Universal Deficit = 0! Resuming Tier 1 Step ${sess.currentStep}`
              : `All GATE<=70 peers cleared! Auto-resuming Tier ${sess.tier}...`;
          }
        }
      }
      if (sess.waitingHoldResume && !running) {
        if (snap.stop_reason) {
          sess.waitingHoldResume = false;
          saveState();
        } else {
          const uDefH = parseFloat(snap.universal_deficit) || 0;
          const curCov = Number(snap.hold_cover_seq) || 0;
          const curAdv = Number(snap.hold_advance_seq) || 0;
          const curHtd = Number(snap.hold_to_def_seq) || 0;
          if (curCov < (Number(sess.holdCoverSeq) || 0)) sess.holdCoverSeq = curCov;
          if (curAdv < (Number(sess.holdAdvanceSeq) || 0)) sess.holdAdvanceSeq = curAdv;
          if (curHtd < (Number(sess.holdToDefSeq) || 0)) sess.holdToDefSeq = curHtd;
          if (curHtd > (Number(sess.holdToDefSeq) || 0)) {
            sess.waitingHoldResume = false;
            sess.holdToDefSeq = curHtd;
            sess.deficitWaitSeq = Number(snap.deficit_cleared_seq) || 0;
            sess.deficitWakeSeq = Math.max(Number(sess.deficitWakeSeq) || 0, Number(snap.wake_seq) || 0);
            sess.waitingDeficitResume = true;
            applyHoldWaitDeficit();
            saveState();
            refreshStartBtn();
            $('sd-status').textContent = 'WAIT-H → WAIT-D (All devices failed Max Steps — waiting Univ Deficit = 0)';
            if (trackerMode) renderTracker();
            return true;
          }
          const tierDropH = (sess.tier >= 2 && uDefH <= 0);
          if (curCov > (Number(sess.holdCoverSeq) || 0) || tierDropH) {
            sess.waitingHoldResume = false;
            sess.holdCoverSeq = curCov;
            applyHoldCoverReset();
            saveState();
            triggerDeficitResume = true;
            triggerResumeMsg = tierDropH
              ? `Universal Deficit = 0! Resumed Tier 1 Step ${sess.currentStep}`
              : `Hold covered by peers! Auto-resuming Step ${sess.currentStep}...`;
          } else if (curAdv > (Number(sess.holdAdvanceSeq) || 0)) {
            sess.waitingHoldResume = false;
            sess.holdAdvanceSeq = curAdv;
            const snapTH = Number(snap.tier) || 1;
            applyHoldAdvanceUnlock(uDefH > 0 ? snapTH : null);
            saveState();
            triggerDeficitResume = true;
            triggerResumeMsg = (uDefH > 0 && (sess.tier | 0) >= 2)
              ? `All failed Tier — escalated to Tier ${sess.tier} Step ${sess.currentStep}!`
              : `All devices held — advancing together to Step ${sess.currentStep}!`;
          }
        }
      }
      if (sess.waitingDeficitResume && !running) {
        if (snap.stop_reason) {
          sess.waitingDeficitResume = false;
          saveState();
        } else {
          const uDef = parseFloat(snap.universal_deficit) || 0;
          const clrSeq = Number(snap.deficit_cleared_seq) || 0;
          const wakeSeq = Number(snap.wake_seq) || 0;
          if (clrSeq < (Number(sess.deficitWaitSeq) || 0)) sess.deficitWaitSeq = clrSeq;
          if (wakeSeq < (Number(sess.deficitWakeSeq) || 0)) sess.deficitWakeSeq = wakeSeq;
          const defCleared = uDef <= 0 || clrSeq > (Number(sess.deficitWaitSeq) || 0);
          const fifoWake = wakeSeq > (Number(sess.deficitWakeSeq) || 0);
          if (defCleared || fifoWake) {
            sess.waitingDeficitResume = false;
            sess.reloadWatchdogActive = false;
            if (fifoWake) sess.deficitWakeSeq = wakeSeq;
            const maxT = Math.max(1, parseInt(cfg.maxTiers || '2', 10) || 2);
            const snapTW = Math.min(maxT, Math.max(2, parseInt(snap.tier || '2', 10) || 2));
            const wakeTier = (fifoWake && !defCleared && isEffectiveTiered(cfg) && maxT >= 2) ? snapTW : 1;
            resetToTier1Step1(wakeTier);
            if (defCleared) sess.recoveryDeficit = 0;
            ensureWaitBTriggerGate();
            saveState();
            if (defCleared && cfg.isRecovery) {
              sess.recArmed = true;
              refreshStartBtn();
              $('sd-status').textContent = 'Universal Deficit = 0! Back to REC-WAIT standby';
              if (trackerMode) renderTracker();
              return true;
            }
            triggerDeficitResume = true;
            triggerResumeMsg = defCleared
              ? 'Universal Deficit = 0! Auto-resuming Tier 1 Step 1...'
              : `Min Run Guard: Woke oldest stopped -> Tier ${wakeTier} Step ${sess.currentStep}!`;
          }
        }
      }
    }
    if (!roundInFlight) {
      const aswSeqS = Number(snap.auto_switch_seq) || 0;
      if (aswSeqS < (Number(sess.autoSwitchSeq) || 0)) {
        sess.autoSwitchSeq = aswSeqS;
      } else if (aswSeqS > (Number(sess.autoSwitchSeq) || 0)) {
        sess.autoSwitchSeq = aswSeqS;
        if (snap.host_config && typeof snap.host_config === 'object') applyHostConfig(snap.host_config);
        if (snap.universal_profit !== undefined) sess.sessionProfit = parseFloat(snap.universal_profit) || 0;
        sess.goalCompleted = Boolean(snap.goal_completed);
        sess.lastGoalStr = cfg.profitGoal;
        sess.goalBaseline = snap.goal_baseline !== undefined ? (parseFloat(snap.goal_baseline) || 0) : sess.sessionProfit;
        resetToTier1Step1(1);
        sess.recoveryDeficit = 0;
        const wasWaitingAsw = Boolean(sess.waitingDeficitResume || sess.waitingHoldResume || sess.waitingGateResume || sess.waitingTurnResume);
        sess.waitingDeficitResume = false;
        sess.waitingHoldResume = false;
        sess.waitingGateResume = false;
        sess.waitingTurnResume = false;
        const msgAsw = snap.auto_switch_active
          ? `AutoSw ACTIVE → Base ${cfg.basePrice} / ${cfg.maxSteps}s (Goal ${snap.auto_switch_target || ''})`
          : 'AutoSw COMPLETE — Restored Original Base & Steps!';
        if (!running && !starting && !cfg.isRecovery && !snap.stop_reason && (snap.auto_switch_active || wasWaitingAsw)) {
          const turnDevAsw = String(snap.series_turn_device_id || '');
          if (cfg.strategy === 'multi_series' && turnDevAsw && turnDevAsw !== deviceId) {
            sess.waitingTurnResume = true;
            sess.seriesTurnSeq = Number(snap.series_turn_seq) || 0;
            $('sd-status').textContent = 'WAIT-T: AutoSw rotated turn';
          } else {
            triggerDeficitResume = true;
            triggerResumeMsg = `${msgAsw} Auto-starting...`;
          }
        } else {
          $('sd-status').textContent = msgAsw;
        }
      }
    }
    const liveDefNow = parseFloat(snap.universal_deficit) || 0;
    const stopTxtNow = String(snap.stop_reason || '');
    if (!stopTxtNow) lastAppliedStopReason = '';
    if (stopTxtNow) {
      const shouldShowStop = Boolean(hadActiveOrWaitAtTop || stopTxtNow !== lastAppliedStopReason);
      running = false;
      sess.waitingDeficitResume = false;
      sess.waitingHoldResume = false;
      sess.waitingGateResume = false;
      sess.waitingTurnResume = false;
      sess.recArmed = false;
      sess.reloadWatchdogActive = false;
      sess.autoResumeAfterReload = false;
      sess.rScoutActive = false;
      if (shouldShowStop) {
        lastAppliedStopReason = stopTxtNow;
        refreshStartBtn();
        saveState();
        $('sd-status').textContent = stopTxtNow;
      }
    } else if (running && cfg.isRecovery && liveDefNow <= 0) {
      enterRecWaitStandby('Universal Deficit = 0! Back to REC-WAIT standby');
      return true;
    } else if (!running && !starting && cfg.isRecovery && sess.recArmed && !sess.waitingDeficitResume && !sess.waitingHoldResume && !sess.autoResumeAfterReload && !reloadWaitActive && !snap.stop_reason && liveDefNow > 0 && (Number(snap.tier) || 1) >= 2) {
      const maxT = Math.max(1, parseInt(cfg.maxTiers || '2', 10) || 2);
      const snapTR = Math.min(maxT, Math.max(2, parseInt(snap.tier || '2', 10) || 2));
      const recTier = (isEffectiveTiered(cfg) && maxT >= 2) ? snapTR : 1;
      resetToTier1Step1(recTier);
      ensureWaitBTriggerGate();
      triggerDeficitResume = true;
      triggerResumeMsg = `Deficit > 0! Recovery Auto-Started (Tier ${recTier} Step ${sess.currentStep})...`;
    }
    if (triggerDeficitResume && !starting) {
      $('sd-status').textContent = triggerResumeMsg;
      bgSleep(50).then(() => { if (!running && !starting) startLoop(); });
    }
    if (trackerMode) renderTracker();
    return true;
  }

  const WAIT_B_TRIGGER_WIN_GATE_PCT = 70;
  const WAIT_B_TRIGGER_WARMUP_ROUNDS = 50;

  function soloWinStatsForGate() {
    const r = Math.max(0, Number(sess.rounds) || 0);
    const w = Math.max(0, Number(sess.wins) || 0);
    const l = Math.max(0, Number(sess.losses) || 0);
    const pct = r > 0 ? ((w * 100.0) / r).toFixed(1) : '0.0';
    return { r, w, l, pct };
  }

  function armLowLossEntry() {
    const n = lowLossTriggerCount(cfg, sess.tier);
    sess.entryLowLossStreak = 0;
    sess.entryLowConsecB = 0;
    if (n > 0) {
      armScout(0);
      sess.waitingLowLoss = true;
    } else {
      sess.waitingLowLoss = false;
    }
  }

  function isWaitBTriggerWinGateBlocked() {
    if (isRouletteActive()) return false;
    if (cfg.strategy === 'multi_series') {
      if (!cfg.seriesGuard) return false;
      const { r, w } = soloWinStatsForGate();
      if (r < WAIT_B_TRIGGER_WARMUP_ROUNDS) return true;
      return (w * 100) <= (WAIT_B_TRIGGER_WIN_GATE_PCT * r);
    }
    if (cfg.strategy !== 'wait_b_trigger' && lowLossTriggerCount(cfg, sess.tier) <= 0) return false;
    const { r, w } = soloWinStatsForGate();
    if (r < WAIT_B_TRIGGER_WARMUP_ROUNDS) return true;
    return (w * 100) <= (WAIT_B_TRIGGER_WIN_GATE_PCT * r);
  }

  function ensureWaitBTriggerGate() {
    const blocked = isWaitBTriggerWinGateBlocked();
    if (blocked) {
      if (sess.waitingLowLoss) sess.waitingLowLoss = false;
      if (!sess.waitingForB) armScout(1);
      return true;
    }
    const llN = lowLossTriggerCount(cfg, sess.tier);
    if (llN > 0) {
      if ((sess.currentStep | 0) <= 1 && !sess.waitingForB && !sess.waitingLowLoss && (Number(sess.entryLowLossStreak) || 0) < llN) {
        if (cfg.strategy === 'multi_series' && cfg.syncUrl) {
          sess.waitingLowLoss = true;
        } else {
          armLowLossEntry();
        }
      }
      return false;
    }
    if (sess.waitingLowLoss || (Number(sess.entryLowLossStreak) || 0) > 0 || (Number(sess.entryLowConsecB) || 0) > 0) {
      sess.waitingLowLoss = false;
      sess.entryLowLossStreak = 0;
      sess.entryLowConsecB = 0;
    }
    if ((Number(sess.rounds) || 0) === 0 && sess.waitingForB) {
      armScout(0);
    }
    return false;
  }

  function checkWaitBCycleReload() {
    if (isRouletteActive()) return '';
    if (cfg.strategy !== 'wait_b_trigger' && !(cfg.strategy === 'multi_series' && cfg.seriesGuard)) return '';
    const { r, w } = soloWinStatsForGate();
    const cold = Math.max(0, parseInt(cfg.coldCapRounds || '0', 10) || 0);
    if (cold > 0 && r === cold && (w * 100) <= (WAIT_B_TRIGGER_WIN_GATE_PCT * r)) {
      return `Cold Cap ${cold} (Win% <= 70%: ${w}/${r}) — solo reset & reloading...`;
    }
    const maxR = Math.max(0, parseInt(cfg.maxSessionRounds || '0', 10) || 0);
    if (maxR > 0 && r >= maxR) {
      return `Max Rounds ${maxR} reached (${w}/${r}) — solo reset & reloading...`;
    }
    return '';
  }

  function isInWarmup() {
    if (isRouletteActive()) return false;
    if (cfg.strategy === 'multi_series') {
      return Boolean(cfg.seriesGuard) && (Number(sess.rounds) || 0) < WAIT_B_TRIGGER_WARMUP_ROUNDS;
    }
    if (cfg.strategy !== 'wait_b_trigger' && lowLossTriggerCount(cfg, sess.tier) <= 0) return false;
    return (Number(sess.rounds) || 0) < WAIT_B_TRIGGER_WARMUP_ROUNDS;
  }

  function getLowLossInfo() {
    const n = lowLossTriggerCount(cfg, sess.tier);
    if (n <= 0) return '';
    if (isInWarmup()) return `${Number(sess.rounds) || 0}/${WAIT_B_TRIGGER_WARMUP_ROUNDS}`;
    const cur = Math.max(0, Number(sess.entryLowLossStreak) || 0);
    if (sess.waitingLowLoss) {
      return (Number(sess.entryLowConsecB) || 0) >= 1 ? `${cur}/${n}B` : `${cur}/${n}`;
    }
    if (sess.waitingForB && (sess.currentStep | 0) <= 1 && cur >= n) {
      return `${n}/${n}->B`;
    }
    return `${n}`;
  }

  function getGateState() {
    if (isWaitBTriggerWinGateBlocked()) {
      return isInWarmup() ? 'warm' : 'gate';
    }
    const n = lowLossTriggerCount(cfg, sess.tier);
    if (n > 0) {
      if (sess.waitingLowLoss) return 'lowl';
      if (sess.waitingForB && (sess.currentStep | 0) <= 1 && (Number(sess.entryLowLossStreak) || 0) >= n) return 'lowb';
    }
    return '';
  }

  function resetSoloKeepDeficit() {
    const minStep = initialStepForStrategy(cfg.strategy, cfg.gameMode);
    const liveBal = findLiveBalanceStr() || sess.liveBalance || '';
    const keptDeficit = cleanFloat(Math.max(0, Number(sess.recoveryDeficit) || 0));
    Object.assign(sess, {
      currentStep: minStep, tier: 1, waitingForB: false, waitingLowLoss: false, entryLowLossStreak: 0, entryLowConsecB: 0, scoutWinsRemaining: 0, scoutWinsTarget: 0, aaLossStreak: 0,
      rollingOutcomes: [], winBrakeActive: false, rollSide: 'over', sideRoundCount: 0, sideLastFlipActiveSec: 0, patTag: '',
      tierLossAccum: 0, recoveryDeficit: keptDeficit,
      holdStreakLoss: 0, holdUnlockedStep: 0, lastHoldPostMax: false, waitingHoldResume: false, waitingGateResume: false,
      rounds: 0, wins: 0, losses: 0, resets: 0, curLossStreak: 0,
      startBalance: sess.startBalance || liveBal, liveBalance: liveBal,
      localRounds: 0, localWins: 0, localLosses: 0,
      stepHits: {}, tierStepHits: {}, tierRealRounds: {}, rDozens: null, rLastDozens: null, rScoutActive: false,
      waitingDeficitResume: false, recArmed: false, reloadWatchdogActive: false,
    });
    ensureWaitBTriggerGate();
  }

  function armScout(nWins) {
    const n = Math.max(0, parseInt(nWins || 0, 10) || 0);
    if (n > 0) {
      sess.waitingForB = true;
      sess.scoutWinsTarget = n;
      sess.scoutWinsRemaining = n;
    } else {
      sess.waitingForB = false;
      sess.scoutWinsTarget = 0;
      sess.scoutWinsRemaining = 0;
    }
  }

  function updateRollingBrake(_won) {
    // 50-round rolling brake removed; fixed Wait-BB step/tier thresholds control double-B gating directly
    sess.rollingOutcomes = [];
    sess.winBrakeActive = false;
    return false;
  }

  function requiredScoutAfterLoss() {
    if (isRouletteActive()) return 0;
    if (cfg.strategy === 'dynamic_adaptive') {
      if (sess.tier >= 2 || sess.currentStep >= 5) return 2;
      if (sess.currentStep >= 3) return 1;
      return 0;
    }
    if (cfg.strategy === 'wait_b_dynamic') {
      return (sess.tier >= 2 || sess.currentStep >= 3) ? 2 : 1;
    }
    if (cfg.strategy === 'wait_b_trigger') return 1;
    if (cfg.strategy === 'multi_series') return cfg.seriesWaitB ? 1 : 0;
    if (cfg.strategy === 'wait_b_aa') {
      sess.aaLossStreak = (Number(sess.aaLossStreak) || 0) + 1;
      if (sess.aaLossStreak >= 2) {
        sess.aaLossStreak = 0;
        return 1;
      }
    }
    return 0;
  }

  function checkTrailingLock(dec) {
    const curGp = cleanFloat(sess.sessionProfit - sess.goalBaseline);
    if (curGp > (Number(sess.peakGoalProfit) || 0)) {
      sess.peakGoalProfit = curGp;
    }
    const pct = Math.max(0, Math.min(99, parseInt(cfg.trailLockPct || '0', 10) || 0));
    if (pct <= 0) return null;
    const base = Math.max(1e-8, parseFloat(cfg.basePrice) || 0);
    const goal = parseFloat(cfg.profitGoal) || 0;
    const activation = Math.max(base * 5, goal > 0 ? goal * 0.2 : base * 10);
    if ((Number(sess.peakGoalProfit) || 0) < activation) return null;
    const floor = sess.peakGoalProfit * (pct / 100.0);
    if (curGp <= floor) {
      sess.goalCompleted = true;
      return `TRAILING LOCK (+${formatNum(curGp, dec)} / Peak +${formatNum(sess.peakGoalProfit, dec)})`;
    }
    return null;
  }

  function checkAndApplySideTimeFlip(curActSec, isScout = false) {
    if (isRouletteActive()) return false;
    if (normalizeSideMode(cfg.sideMode) !== 'minutes') return false;
    if (isScout && !cfg.sideFlipLow) return false;
    const mins = parseFloat(cfg.sideVal) || 0;
    const limS = mins > 0 ? mins * 60.0 : 0;
    if (limS <= 0) return false;
    if ((curActSec - (Number(sess.sideLastFlipActiveSec) || 0)) >= limS) {
      sess.rollSide = sess.rollSide === 'under' ? 'over' : 'under';
      sess.sideLastFlipActiveSec = curActSec;
      sess.sideRoundCount = 0;
      return true;
    }
    return false;
  }

  function advanceSideOnRound(isScout = false) {
    if (isRouletteActive()) return false;
    if (normalizeSideMode(cfg.sideMode) !== 'rounds') return false;
    if (isScout && !cfg.sideFlipLow) return false;
    sess.sideRoundCount = (Number(sess.sideRoundCount) || 0) + 1;
    const need = Math.max(1, parseInt(cfg.sideVal || '1', 10) || 1);
    if (sess.sideRoundCount >= need) {
      sess.rollSide = sess.rollSide === 'under' ? 'over' : 'under';
      sess.sideRoundCount = 0;
      return true;
    }
    return false;
  }

  function hasOtherOnlinePeers() {
    if (!syncOnline || !latestSnap || !latestSnap.ok || !Array.isArray(latestSnap.device_tracker)) {
      return Boolean(syncOnline && syncDevs >= 2);
    }
    return latestSnap.device_tracker.some(
      (r) => r && r.online && String(r.device_id || '') !== deviceId && (Boolean(r.running) || Boolean(r.rec_wait) || Boolean(r.is_recovery))
    );
  }

  function hasOtherTier2GatePeers() {
    if (!syncOnline || !latestSnap || !latestSnap.ok || !Array.isArray(latestSnap.device_tracker)) return false;
    return latestSnap.device_tracker.some(
      (r) =>
        r &&
        r.online &&
        !r.is_host &&
        Boolean(r.running) &&
        String(r.device_id || '') !== deviceId &&
        (Number(r.tier) || 1) >= 2 &&
        String(r.gate_state || '').toLowerCase() === 'gate'
    );
  }

  function shouldEnterTier2GateWait() {
    if (!cfg.tier2GateWait || isRouletteActive() || (sess.tier | 0) < 2) return false;
    if (cfg.strategy === 'multi_series') return false;
    if (isWaitBTriggerWinGateBlocked()) return false;
    const initS = initialStepForStrategy(cfg.strategy, cfg.gameMode, cfg.enableStepZero, sess.tier, cfg.enableTier2StepZero);
    return (sess.currentStep | 0) <= initS;
  }

  function getLivePatTag() {
    const parts = [];
    if (sess.patTag) parts.push(String(sess.patTag));
    else if (cfg.strategy === 'dynamic_adaptive') parts.push('DYN');
    else if (cfg.strategy === 'wait_b_dynamic') parts.push('WB-DYN');
    if (sess.winBrakeActive) parts.push('BRK');
    if (sess.waitingForB && Number(sess.scoutWinsRemaining) >= 2) parts.push('BB');
    const sActive = normalizeSideMode(cfg.sideMode) !== 'off' || (parseInt(cfg.flipOnLosses || '0', 10) || 0) > 0;
    if (!isRouletteActive() && sActive) parts.push(sess.rollSide === 'under' ? 'U71' : 'O29');
    return parts.join('|').slice(0, 16);
  }

  function applyHoldCoverReset() {
    const effT = isEffectiveTiered(cfg) ? Math.max(1, sess.tier | 0) : 1;
    sess.currentStep = initialStepForStrategy(cfg.strategy, cfg.gameMode, cfg.enableStepZero, effT, cfg.enableTier2StepZero);
    armScout(0);
    sess.aaLossStreak = 0;
    sess.holdStreakLoss = 0;
    sess.holdUnlockedStep = 0;
    sess.lastHoldPostMax = false;
    if (effT <= 1) sess.tierLossAccum = 0;
    armLowLossEntry();
    ensureWaitBTriggerGate();
  }

  function applyHoldWaitDeficit() {
    const rstT = (sess.tier | 0) <= 1 ? 1 : (sess.tier | 0);
    sess.currentStep = initialStepForStrategy(cfg.strategy, cfg.gameMode, cfg.enableStepZero, rstT, cfg.enableTier2StepZero);
    armScout(0);
    sess.aaLossStreak = 0;
    sess.tierLossAccum = 0;
    sess.holdStreakLoss = 0;
    sess.holdUnlockedStep = 0;
    sess.lastHoldPostMax = false;
    armLowLossEntry();
  }

  function applyHoldAdvanceUnlock(targetTier = null) {
    const effMax = effectiveMaxSteps(cfg, sess.tier);
    const maxT = Math.max(1, parseInt(cfg.maxTiers || '2', 10) || 2);
    if (targetTier !== null && targetTier > (sess.tier | 0) && (sess.currentStep | 0) > effMax && isTieredStrat(cfg.strategy)) {
      sess.tier = Math.min(maxT, targetTier | 0);
      sess.currentStep = initialStepForStrategy(cfg.strategy, cfg.gameMode, cfg.enableStepZero, sess.tier, cfg.enableTier2StepZero);
      sess.tierLossAccum = 0;
      sess.holdStreakLoss = 0;
      sess.holdUnlockedStep = 0;
      sess.lastHoldPostMax = false;
      sess.aaLossStreak = 0;
      armLowLossEntry();
      ensureWaitBTriggerGate();
      return;
    }
    sess.holdUnlockedStep = Math.max(Number(sess.holdUnlockedStep) || 0, Number(sess.currentStep) || 1);
    sess.lastHoldPostMax = false;
    armScout(requiredScoutAfterLoss());
  }

  function requiredStreakBCount() {
    if (isRouletteActive()) return 0;
    if (sess.waitingForB && (Number(sess.scoutWinsTarget) || 0) >= 2) return 2;
    if (cfg.strategy === 'wait_b_dynamic') {
      return ((sess.tier | 0) >= 2 || (sess.currentStep | 0) >= 3) ? 2 : 1;
    }
    if (cfg.strategy === 'dynamic_adaptive') {
      if ((sess.tier | 0) >= 2 || (sess.currentStep | 0) >= 5) return 2;
      return (sess.currentStep | 0) >= 3 ? 1 : 0;
    }
    if (cfg.strategy === 'wait_b_trigger' || cfg.strategy === 'wait_b_aa') return 1;
    if (cfg.strategy === 'multi_series') return cfg.seriesWaitB ? 1 : 0;
    if (sess.waitingForB || lowLossTriggerCount(cfg, sess.tier) > 0) return 1;
    return 0;
  }

  function recordTierStepHit(tierNo, stepNo) {
    const tk = String(Math.max(1, parseInt(tierNo || 1, 10) || 1));
    const sk = String(Math.max(0, parseInt(stepNo || 0, 10) || 0));
    if (!sess.tierStepHits || typeof sess.tierStepHits !== 'object') sess.tierStepHits = {};
    if (!sess.tierRealRounds || typeof sess.tierRealRounds !== 'object') sess.tierRealRounds = {};
    if (!sess.tierStepHits[tk] || typeof sess.tierStepHits[tk] !== 'object') sess.tierStepHits[tk] = {};
    sess.tierStepHits[tk][sk] = (Number(sess.tierStepHits[tk][sk]) || 0) + 1;
    sess.tierRealRounds[tk] = (Number(sess.tierRealRounds[tk]) || 0) + 1;
  }

  function recordAllOutcomeStreak(won, reqB = null) {
    const rb = reqB === null ? requiredStreakBCount() : Math.max(0, reqB | 0);
    if (rb <= 0) {
      sess.allStreakConsecB = 0;
      if (won) {
        sess.allCurWinStreak = (Number(sess.allCurWinStreak) || 0) + 1;
        sess.allCurLossStreak = 0;
        sess.allMaxWinStreak = Math.max(Number(sess.allMaxWinStreak) || 0, sess.allCurWinStreak);
      } else {
        sess.allCurLossStreak = (Number(sess.allCurLossStreak) || 0) + 1;
        sess.allCurWinStreak = 0;
        sess.allMaxLossStreak = Math.max(Number(sess.allMaxLossStreak) || 0, sess.allCurLossStreak);
      }
      return;
    }
    let cb = Number(sess.allStreakConsecB) || 0;
    if (won) {
      cb += 1;
      sess.allStreakConsecB = cb;
      if (cb >= rb + 1) {
        sess.allCurWinStreak = (Number(sess.allCurWinStreak) || 0) + 1;
        sess.allCurLossStreak = 0;
        sess.allMaxWinStreak = Math.max(Number(sess.allMaxWinStreak) || 0, sess.allCurWinStreak);
      }
    } else {
      if (cb >= rb) {
        sess.allCurLossStreak = (Number(sess.allCurLossStreak) || 0) + 1;
        sess.allCurWinStreak = 0;
        sess.allMaxLossStreak = Math.max(Number(sess.allMaxLossStreak) || 0, sess.allCurLossStreak);
      }
      sess.allStreakConsecB = 0;
    }
  }

  function applySeriesTurnAssigned(targetTier = 1, targetStep = 0, targetAccum = '0', llActive = null, llStreak = 0, llConsecB = 0) {
    const maxT = Math.max(1, parseInt(cfg.maxTiers || '2', 10) || 2);
    const tEff = Math.max(1, Math.min(maxT, parseInt(targetTier || 1, 10) || 1));
    sess.tier = tEff;
    const initS = initialStepForStrategy(cfg.strategy, cfg.gameMode, cfg.enableStepZero, tEff, cfg.enableTier2StepZero);
    const maxS = effectiveMaxSteps(cfg, tEff);
    const sIn = (targetStep === undefined || targetStep === null || Number.isNaN(Number(targetStep))) ? initS : Number(targetStep);
    sess.currentStep = Math.max(initS, Math.min(maxS, sIn | 0));
    sess.tierLossAccum = tEff <= 1 ? Math.max(0, parseFloat(targetAccum) || 0) : 0;
    sess.aaLossStreak = 0;
    armScout(0);
    sess.entryLowLossStreak = Math.max(0, Number(llStreak) || 0);
    sess.entryLowConsecB = Math.max(0, Number(llConsecB) || 0);
    sess.waitingLowLoss = false;
    const llN = lowLossTriggerCount(cfg, tEff);
    if (llActive !== null && llActive !== undefined) {
      if (Boolean(llActive) && llN > 0) {
        sess.waitingLowLoss = true;
        armScout(0);
      } else if (cfg.strategy === 'multi_series' && cfg.seriesWaitB) {
        armScout(1);
      }
    } else if (sess.currentStep <= initS && llN > 0) {
      armLowLossEntry();
    } else if (cfg.strategy === 'multi_series' && cfg.seriesWaitB) {
      armScout(1);
    }
    ensureWaitBTriggerGate();
  }

  function enterTier2FromDeficit(targetTier = 2) {
    if (!isEffectiveTiered(cfg) || cfg.strategy === 'multi_series') return false;
    const maxT = Math.max(1, parseInt(cfg.maxTiers || '2', 10) || 2);
    const tgt = Math.min(maxT, Math.max(2, parseInt(targetTier || 2, 10) || 2));
    const curT = Math.max(1, sess.tier | 0);
    if (maxT < 2 || curT >= tgt || (Number(sess.recoveryDeficit) || 0) <= 0) return false;
    const initCur = initialStepForStrategy(cfg.strategy, cfg.gameMode, cfg.enableStepZero, curT, cfg.enableTier2StepZero);
    if ((curT <= 1 && (Number(sess.tierLossAccum) || 0) > 0) || (sess.currentStep | 0) > initCur) return false;
    sess.tier = tgt;
    sess.currentStep = initialStepForStrategy(cfg.strategy, cfg.gameMode, cfg.enableStepZero, tgt, cfg.enableTier2StepZero);
    sess.aaLossStreak = 0;
    if (!isRouletteActive()) {
      if (lowLossTriggerCount(cfg, sess.tier) > 0) {
        if (!sess.waitingLowLoss && !sess.waitingForB) armLowLossEntry();
      } else {
        sess.entryLowLossStreak = 0;
        sess.entryLowConsecB = 0;
        sess.waitingLowLoss = false;
      }
      ensureWaitBTriggerGate();
    } else {
      armScout(0);
    }
    return true;
  }

  function resetToTier1Step1(targetTier = 1) {
    const maxT = Math.max(1, parseInt(cfg.maxTiers || '2', 10) || 2);
    const tEff = Math.max(1, Math.min(maxT, parseInt(targetTier || 1, 10) || 1));
    sess.tier = tEff;
    sess.currentStep = initialStepForStrategy(cfg.strategy, cfg.gameMode, cfg.enableStepZero, tEff, cfg.enableTier2StepZero);
    armScout(0);
    sess.aaLossStreak = 0;
    sess.tierLossAccum = 0;
    sess.holdStreakLoss = 0;
    sess.holdUnlockedStep = 0;
    sess.rDozens = null;
    sess.rLastDozens = null;
    sess.rScoutActive = false;
    armLowLossEntry();
  }

  function isRecWaitState() {
    return Boolean(cfg.isRecovery && sess.recArmed && !running && !sess.waitingDeficitResume);
  }

  function refreshStartBtn() {
    if (running) {
      $('sd-start').textContent = '⏹ STOP';
      $('sd-start').style.background = '#dc2626';
    } else if (isRecWaitState()) {
      $('sd-start').textContent = '⏸ REC-WAIT';
      $('sd-start').style.background = '#b45309';
    } else {
      $('sd-start').textContent = '▶ START';
      $('sd-start').style.background = '#059669';
    }
  }

  function enterRecWaitStandby(msg = 'Universal Deficit = 0! Recovery Standby (REC-WAIT)') {
    running = false;
    sess.waitingDeficitResume = false;
    sess.reloadWatchdogActive = false;
    sess.autoResumeAfterReload = false;
    sess.recArmed = true;
    resetToTier1Step1();
    refreshStartBtn();
    $('sd-status').textContent = msg;
    saveState();
    if (trackerMode) renderTracker();
    if (cfg.syncUrl) {
      const bRec = captureLocalBalances();
      gmJson(buildSyncStateUrl(cfg.syncUrl, false, false, bRec), 'GET', null, 2000);
    }
  }

  function isNewerVer(remote, local) {
    const p = (v) => String(v || '').replace(/[^\d.]/g, '').split('.').filter(Boolean).map(Number);
    const r = p(remote), l = p(local);
    const n = Math.max(r.length, l.length);
    for (let i = 0; i < n; i++) {
      const a = r[i] || 0, b = l[i] || 0;
      if (a !== b) return a > b;
    }
    return false;
  }

  async function checkScriptUpdate(silent = true) {
    const info = await gmJson(`${MANIFEST_URL}?t=${Date.now()}`, 'GET', null, 4500);
    const remVer = String(info.script_version || info.version || '').trim();
    const dlUrl = String(info.script_url || SCRIPT_URL).trim();
    if (remVer && isNewerVer(remVer, APP_VERSION)) {
      pendingUpdateUrl = `${dlUrl}${dlUrl.includes('?') ? '&' : '?'}t=${Date.now()}`;
      $('sd-upd').textContent = `Upd v${remVer}`;
      $('sd-upd').style.background = '#059669';
      $('sd-upd').style.color = '#fff';
      if (!silent) {
        const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent || '');
        $('sd-status').textContent = isIOS
          ? `v${remVer} ready — tap Upd then aA > Userscripts > Install`
          : `Update v${remVer} ready — tap Upd v${remVer} to install!`;
      }
    } else if (!silent) {
      $('sd-status').textContent = info.error ? `Update check failed` : `Up to date (v${APP_VERSION})`;
    }
  }

  $('sd-upd').onclick = () => {
    if (pendingUpdateUrl) {
      window.open(pendingUpdateUrl, '_blank');
      return;
    }
    $('sd-status').textContent = 'Checking script update...';
    checkScriptUpdate(false);
  };

  let activeTab = String(cfg.activeTab || (trackerMode ? 'tracker' : 'overlay')).toLowerCase();
  if (activeTab !== 'inputs' && activeTab !== 'tracker') activeTab = 'overlay';
  trackerMode = activeTab === 'tracker';

  function applyCollapseLayout() {
    cfg.collapsed = false;
    if ($('sd-config-wrap')) $('sd-config-wrap').style.display = 'block';
    if ($('sd-prev')) $('sd-prev').style.maxHeight = '95px';
    if (trackerMode || activeTab === 'inputs') {
      root.style.maxHeight = '92vh';
      root.style.maxHeight = '92dvh';
    } else {
      root.style.maxHeight = '82vh';
      root.style.maxHeight = '82dvh';
    }
  }

  function setActiveTab(nextTab) {
    activeTab = (nextTab === 'inputs' || nextTab === 'tracker') ? nextTab : 'overlay';
    trackerMode = activeTab === 'tracker';
    cfg.activeTab = activeTab;
    cfg.trackerMode = trackerMode;
    if (hidden) {
      hidden = false;
      cfg.hidden = false;
      $('sd-body').style.display = 'block';
      $('sd-hide').textContent = 'Hide';
    }
    saveState();
    if ($('sd-main-view')) $('sd-main-view').style.display = activeTab === 'overlay' ? 'block' : 'none';
    if ($('sd-inputs-view')) $('sd-inputs-view').style.display = activeTab === 'inputs' ? 'block' : 'none';
    if ($('sd-trk-view')) $('sd-trk-view').style.display = activeTab === 'tracker' ? 'block' : 'none';
    if ($('sd-ovr')) {
      $('sd-ovr').style.background = activeTab === 'overlay' ? '#059669' : '#1e293b';
      $('sd-ovr').style.color = activeTab === 'overlay' ? '#fff' : '#cbd5e1';
    }
    if ($('sd-inp')) {
      $('sd-inp').style.background = activeTab === 'inputs' ? '#059669' : '#1e293b';
      $('sd-inp').style.color = activeTab === 'inputs' ? '#fff' : '#cbd5e1';
    }
    if ($('sd-trk')) {
      $('sd-trk').style.background = activeTab === 'tracker' ? '#059669' : '#0f766e';
      $('sd-trk').style.color = activeTab === 'tracker' ? '#fff' : '#ccfbf1';
    }
    applyCollapseLayout();
    if (trackerMode) {
      renderTracker();
      refreshTrackerNow();
    } else {
      render();
    }
  }

  if ($('sd-ovr')) $('sd-ovr').onclick = () => setActiveTab('overlay');
  if ($('sd-inp')) $('sd-inp').onclick = () => setActiveTab('inputs');

  $('sd-hide').onclick = () => {
    hidden = !hidden;
    cfg.hidden = hidden;
    saveState();
    $('sd-body').style.display = hidden ? 'none' : 'block';
    $('sd-hide').textContent = hidden ? 'Show' : 'Hide';
  };

  function captureLocalBalances() {
    const live = findLiveBalanceStr();
    if (live) {
      sess.liveBalance = live;
      if (!sess.startBalance) sess.startBalance = live;
    }
    return {
      live: String(live || sess.liveBalance || ''),
      start: String(sess.startBalance || live || ''),
    };
  }

  function getLocalStepMeta() {
    const isTiered = isEffectiveTiered();
    const effTier = isTiered ? (Number(sess.tier) || 1) : 1;
    const minStep = initialStepForStrategy(cfg.strategy, cfg.gameMode, cfg.enableStepZero, effTier, cfg.enableTier2StepZero);
    const step = Math.max(minStep, Number(sess.currentStep ?? minStep));
    return {
      step,
      tier: effTier,
      step_bet: computeStepStr(cfg, step, effTier),
      wait_b: Boolean(sess.waitingForB || sess.waitingLowLoss),
      pat_tag: getLivePatTag(),
    };
  }

  function buildSyncStateUrl(baseUrl, runFlag = null, waitDefFlag = null, bInfo = null) {
    const b = bInfo || captureLocalBalances();
    const m = getLocalStepMeta();
    const isRec = Boolean(cfg.isRecovery);
    const isRWait = isRecWaitState();
    let qs = `room=${encodeURIComponent(cfg.syncRoom || 'default')}&device_id=${encodeURIComponent(deviceId)}&device_name=${encodeURIComponent(getDeviceDisplayName())}`;
    if (runFlag !== null) qs += `&running=${runFlag ? '1' : '0'}`;
    if (waitDefFlag !== null) qs += `&wait_def=${waitDefFlag ? '1' : '0'}`;
    qs += `&wait_hold=${sess.waitingHoldResume ? '1' : '0'}&wait_gate=${sess.waitingGateResume ? '1' : '0'}&wait_turn=${sess.waitingTurnResume ? '1' : '0'}`;
    qs += `&is_recovery=${isRec ? '1' : '0'}&rec_wait=${isRWait ? '1' : '0'}`;
    qs += `&balance=${encodeURIComponent(b.live)}&start_bal=${encodeURIComponent(b.start)}`;
    qs += `&dev_rounds=${Number(sess.localRounds) || 0}&dev_wins=${Number(sess.localWins) || 0}&dev_losses=${Number(sess.localLosses) || 0}`;
    qs += `&all_max_loss=${Number(sess.allMaxLossStreak) || 0}&all_cur_loss=${Number(sess.allCurLossStreak) || 0}`;
    qs += `&all_max_win=${Number(sess.allMaxWinStreak) || 0}&all_cur_win=${Number(sess.allCurWinStreak) || 0}`;
    qs += `&step=${m.step}&tier=${m.tier}&step_bet=${encodeURIComponent(m.step_bet)}&wait_b=${m.wait_b ? '1' : '0'}`;
    qs += `&gate_state=${encodeURIComponent(getGateState() || 'run')}`;
    qs += `&ll_info=${encodeURIComponent(getLowLossInfo())}`;
    if ((Number(sess.maxStepTier) || 0) > 0) {
      qs += `&max_step_tier=${Number(sess.maxStepTier) || 0}&max_step_num=${Number(sess.maxStepNum) || 0}&max_step_bet=${encodeURIComponent(String(sess.maxStepBet || ''))}&max_step_hits=${Math.max(1, Number(sess.maxStepHits) || 1)}`;
    }
    if (m.pat_tag) qs += `&pat_tag=${encodeURIComponent(m.pat_tag)}`;
    const tLim = timerLimitSec();
    const tEl = tLim > 0 ? Math.min(tLim, timerElapsedSec(currentActiveSec(), running ? null : cfg.maxRunMinutes)) : 0;
    qs += `&timer_elapsed=${tEl.toFixed(1)}&timer_limit=${tLim.toFixed(1)}`;
    qs += `&reset_seq=${Math.max(0, Number(sess.syncResetSeq) || 0)}`;
    const stMsg = $('sd-status') ? String($('sd-status').textContent || '').trim().slice(0, 48) : '';
    if (stMsg) qs += `&dev_status=${encodeURIComponent(stMsg)}`;
    return `${String(baseUrl || '').replace(/\/+$/, '')}/sync/state?${qs}`;
  }

  function renderTracker() {
    if (!trackerMode) return;
    const dec = resolveDecimals(cfg.basePrice, cfg.precision);
    const goal = parseFloat(cfg.profitGoal) || 0;
    const bInfo = captureLocalBalances();
    const useSync = syncOnline && cfg.syncUrl && latestSnap && latestSnap.ok && Array.isArray(latestSnap.device_tracker);
    const mOff = getLocalStepMeta();
    const rows = useSync
      ? latestSnap.device_tracker.filter((r) => r.online && !r.is_host)
      : [{
          device_id: deviceId,
          device_name: getDeviceDisplayName(),
          is_host: false,
          is_recovery: Boolean(cfg.isRecovery),
          rec_wait: isRecWaitState(),
          online: true,
          running,
          wait_def: Boolean(sess.waitingDeficitResume),
          wait_hold: Boolean(sess.waitingHoldResume),
          wait_gate: Boolean(sess.waitingGateResume),
          wait_turn: Boolean(sess.waitingTurnResume),
          step: mOff.step,
          tier: mOff.tier,
          step_bet: mOff.step_bet,
          wait_b: mOff.wait_b,
          gate_state: getGateState(),
          ll_info: getLowLossInfo(),
          start_balance: bInfo.start,
          balance: bInfo.live,
          profit: String(sess.localProfit || 0),
          goal_profit: String(sess.localGoalProfit || 0),
          rounds: Number(sess.localRounds || 0),
          wins: Number(sess.localWins || 0),
          losses: Number(sess.localLosses || 0),
          timer_limit: timerLimitSec(),
          timer_elapsed: timerLimitSec() > 0 ? Math.min(timerLimitSec(), timerElapsedSec(currentActiveSec(), running ? null : cfg.maxRunMinutes)) : 0,
        }];
    const univP = useSync ? (parseFloat(latestSnap.universal_profit) || 0) : (Number(sess.localProfit) || 0);
    const univD = useSync ? Math.max(0, parseFloat(latestSnap.universal_deficit) || 0) : Math.max(0, Number(sess.recoveryDeficit) || 0);
    const baseP = useSync ? (parseFloat(latestSnap.goal_baseline) || 0) : 0;
    const prog = useSync ? (univP - baseP) : (Number(sess.localGoalProfit) || 0);
    const pct = goal > 0 ? Math.max(0, Math.min(100, (prog / goal) * 100)) : 0;
    const rem = goal > 0 ? Math.max(0, goal - prog) : 0;
    const runCnt = rows.filter((r) => r.online && r.running).length;
    const esc = (v) => String(v || '').replace(/[<>&"]/g, '');
    const acctRow = rows.find((r) => r.start_balance && r.balance);
    let acctLine = '';
    if (acctRow) {
      const nSb = parseFloat(String(acctRow.start_balance).replace(/,/g, ''));
      const nLb = parseFloat(String(acctRow.balance).replace(/,/g, ''));
      const netStr = (Number.isFinite(nSb) && Number.isFinite(nLb))
        ? ` (${nLb - nSb > 0 ? '+' : ''}${formatNum(nLb - nSb, dec)})`
        : '';
      acctLine = `<br>Acct: ${esc(acctRow.start_balance)} → <span style="color:#fbbf24;">${esc(acctRow.balance)}</span>${netStr}`;
    }
    const hqLen = useSync ? (Number(latestSnap.hold_queue_len) || 0) : 0;
    const hTot = useSync && hqLen > 0 ? esc(String(latestSnap.hold_total_rem || '0')) : '';
    const holdSumHtml = hqLen > 0 ? ` | <span style="color:#facc15;font-weight:700;">Hold: ${hTot} (${hqLen}h)</span>` : '';
    const roomSec = useSync
      ? ((syncSessionElapsed > 0)
        ? (syncRunningDevices > 0 && syncSessionRxMs > 0
          ? (syncSessionElapsed + Math.max(0, (Date.now() - syncSessionRxMs) / 1000))
          : syncSessionElapsed)
        : 0)
      : currentActiveSec();
    const rateStr = formatProfitRate(univP, roomSec, dec);
    const timeSumHtml = roomSec > 0 ? ` | <span style="color:#c084fc;font-weight:700;">Time: ${formatDuration(roomSec)}</span>` : '';
    const rateSumHtml = ` | <span style="color:#38bdf8;font-weight:700;">Rate: ${esc(rateStr)}</span>`;
    const stopBannerHtml = (useSync && latestSnap.stop_reason)
      ? `<br><span style="color:#f87171;font-weight:700;">🛑 ${esc(String(latestSnap.stop_reason))}</span>`
      : '';
    $('sd-trk-summary').innerHTML =
      `<span style="color:${prog >= 0 ? '#34d399' : '#f87171'};font-weight:700;">${useSync ? 'Univ' : 'Device'}: ${formatNum(univP, dec)}</span> | <span style="color:${univD > 0 ? '#fb923c' : '#94a3b8'};font-weight:700;">Def: ${formatNum(univD, dec)}</span>${holdSumHtml}${timeSumHtml}${rateSumHtml} | Run: ${runCnt}/${rows.length}<br>` +
      `Goal: ${goal > 0 ? `${formatNum(prog, dec)} / ${cfg.profitGoal} (${pct.toFixed(1)}%)` : 'Off'} | Rem: ${goal > 0 ? formatNum(rem, dec) : '-'}${acctLine}${stopBannerHtml}`;
    const trkRank = (r) => {
      if (!r.online) return 11;
      const sPos = (r.series_pos !== undefined && r.series_pos !== null) ? Number(r.series_pos) : -1;
      const gs = String(r.gate_state || '').toLowerCase();
      if (r.wait_def) return 5;
      if (sPos === 0 && gs !== 'warm' && gs !== 'gate') return 0;
      if (r.running) {
        if (gs === 'lowb') return 1;
        if (gs === 'lowl') return 2;
        if (gs === 'gate') return 3;
        if (gs === 'warm') return 4;
        return 0;
      }
      if (r.wait_turn && sPos >= 0) return 1;
      if (r.wait_gate) return 6;
      if (r.wait_hold) return 7;
      if (r.wait_turn) return 8;
      if (r.rec_wait) return 9;
      return 10;
    };
    const sortedRows = [...rows].sort((a, b) => {
      const ra = trkRank(a);
      const rb = trkRank(b);
      if (ra !== rb) return ra - rb;
      const sa = (a.series_pos !== undefined && a.series_pos !== null && Number(a.series_pos) >= 0) ? Number(a.series_pos) : 999999;
      const sb = (b.series_pos !== undefined && b.series_pos !== null && Number(b.series_pos) >= 0) ? Number(b.series_pos) : 999999;
      if (ra === 1 && sa !== sb) return sa - sb;
      if (Boolean(a.is_host) !== Boolean(b.is_host)) return a.is_host ? -1 : 1;
      return String(a.device_name || a.device_id || '').localeCompare(String(b.device_name || b.device_id || ''));
    });
    $('sd-trk-list').innerHTML = sortedRows.map((r) => {
      const did = esc(r.device_name || r.device_id || 'dev') + (r.is_host ? ' [H]' : '') + (r.is_recovery ? ' [REC]' : '');
      const rnds = Number(r.rounds) || 0;
      const gsR = String(r.gate_state || '').toLowerCase();
      const llRaw = String(r.ll_info || '').trim();
      const llDisp = esc(llRaw.replace('->B', '→B'));
      let stLbl = 'STOP';
      let stCol = '#f87171';
      if (!r.online) { stLbl = 'OFF'; stCol = '#64748b'; }
      else if (r.running && gsR === 'warm') { stLbl = `WARM ${rnds}/50`; stCol = '#38bdf8'; }
      else if (r.running && gsR === 'gate') { stLbl = 'GATE<=70'; stCol = '#fbbf24'; }
      else if (r.running && gsR === 'lowl') { stLbl = llDisp ? `LOW-L ${llDisp}` : 'LOW-L'; stCol = '#facc15'; }
      else if (r.running && gsR === 'lowb') { stLbl = llDisp ? `LL ${llDisp}` : 'LL→B'; stCol = '#2dd4bf'; }
      else if (r.running) { stLbl = (useSync && latestSnap.series_turn_device_id === r.device_id) ? 'TURN' : 'RUN'; stCol = '#34d399'; }
      else if (r.wait_def) { stLbl = 'WAIT-D'; stCol = '#fb923c'; }
      else if (r.wait_gate) { stLbl = 'WAIT-G'; stCol = '#fbbf24'; }
      else if (r.wait_hold) { const hr = esc(String(r.hold_rem || '').trim()); stLbl = hr ? `WAIT-H(${hr})` : 'WAIT-H'; stCol = '#facc15'; }
      else if (r.wait_turn) { const spT = (useSync && Number(r.series_pos) >= 1) ? `#${Number(r.series_pos)}` : ''; stLbl = `WAIT-T${spT}`; stCol = '#facc15'; }
      else if (r.rec_wait) { stLbl = 'REC-WAIT'; stCol = '#fbbf24'; }
      const sb = esc(r.start_balance || '-');
      const lb = esc(r.balance || '-');
      const dp = parseFloat(r.profit) || 0;
      const gp = parseFloat(r.goal_profit) || 0;
      const earnedVal = goal > 0 ? gp : dp;
      const dpTxt = `${earnedVal > 0 ? '+' : ''}${formatNum(earnedVal, dec)}`;
      const gpPct = goal > 0 ? ` (${((earnedVal / goal) * 100).toFixed(1)}% goal)` : '';
      const stNum = r.step != null ? Math.max(0, Number(r.step)) : 1;
      const trNum = Number(r.tier) || 1;
      const stBet = esc(String(r.step_bet || '').trim());
      const patTxt = esc(String(r.pat_tag || '').trim());
      const llTag = llDisp ? ` [LL:${llDisp}]` : '';
      const stepTag = `${trNum >= 2 ? `T${trNum} S${stNum}` : `S${stNum}`}${r.wait_b ? '(B)' : ''}${stBet ? ` • ${stBet}` : ''}${llTag}${patTxt ? ` [${patTxt}]` : ''}`;
      const wins = Number(r.wins) || 0;
      const losses = Number(r.losses) || 0;
      const winPct = rnds > 0 ? ((wins / rnds) * 100).toFixed(1) : '0.0';
      const dTlim = Number(r.timer_limit) || 0;
      const dTel = dTlim > 0 ? Math.min(dTlim, Number(r.timer_elapsed) || 0) : 0;
      const tmrHtml = dTlim > 0 ? ` | <span style="color:#c084fc;">Tmr:${formatDuration(dTel)}/${formatDuration(dTlim)}</span>` : '';
      return `<div style="background:#0f172a;border-left:3px solid ${stCol};border-radius:4px;padding:4px 6px;font-family:monospace;font-size:10px;line-height:1.28;flex-shrink:0;">` +
        `<div style="display:flex;justify-content:space-between;font-weight:700;gap:4px;"><span style="color:#e2e8f0;">${did} <span style="color:#38bdf8;">[${stepTag}]</span></span><span style="color:${stCol};white-space:nowrap;">${stLbl}</span></div>` +
        `<div style="color:#94a3b8;">Bal: ${sb} → <span style="color:#fbbf24;">${lb}</span> | R:${rnds}(${wins}/${losses}) <span style="color:#38bdf8;">W:${winPct}%</span>${tmrHtml}</div>` +
        `<div style="color:${earnedVal >= 0 ? '#34d399' : '#f87171'};font-weight:700;">Device Earned: ${dpTxt}${gpPct}</div>` +
        `</div>`;
    }).join('') || '<div style="color:#64748b;">No device data yet.</div>';
  }

  async function refreshTrackerNow() {
    const bInfo = captureLocalBalances();
    if (!cfg.syncUrl) {
      renderTracker();
      return;
    }
    $('sd-trk-reload').textContent = '...';
    try {
      const tOut = cfg.syncUrl.startsWith('https://') ? 4500 : 2500;
      const snap = await gmJson(buildSyncStateUrl(cfg.syncUrl, running, sess.waitingDeficitResume, bInfo), 'GET', null, tOut);
      if (snap && snap.ok) applyUniversalSnapshot(snap, !running);
      renderTracker();
    } finally {
      $('sd-trk-reload').textContent = '↻ Reload';
    }
  }

  function buildPresetPayload() {
    return {
      base_price: cfg.basePrice,
      payout_multiplier: cfg.gameMult,
      loss_multiplier: cfg.lossMult,
      max_steps: String(cfg.maxSteps),
      tier2_max_steps: String(cfg.tier2MaxSteps || 0),
      max_tiers: String(cfg.maxTiers),
      tier_multiplier: cfg.tierMult || '',
      low_bet: cfg.lowBet,
      enable_step_zero: Boolean(cfg.enableStepZero),
      enable_tier2_step_zero: Boolean(cfg.enableTier2StepZero !== false),
      low_loss_trigger: String(cfg.lowLossTrigger || 0),
      tier2_low_loss_only: Boolean(cfg.tier2LowLossOnly),
      hold_enabled: Boolean(cfg.holdEnabled),
      hold_tier2_enabled: Boolean(cfg.holdTier2Enabled),
      tier2_gate_wait: Boolean(cfg.tier2GateWait),
      series_wait_b: Boolean(cfg.seriesWaitB),
      series_guard: Boolean(cfg.seriesGuard),
      auto_switch_enabled: Boolean(cfg.autoSwitchEnabled),
      auto_switch_base: String(cfg.autoSwitchBase || '10'),
      auto_switch_steps: String(cfg.autoSwitchSteps || 2),
      hold_at_step: String(cfg.holdAtStep || 2),
      cold_cap_rounds: String(cfg.coldCapRounds || 0),
      max_session_rounds: String(cfg.maxSessionRounds || 0),
      switch_after_step: String(cfg.switchAfterStep || 0),
      after_multiplier: String(cfg.afterMult || '2'),
      reload_at_step: String(cfg.reloadAtStep || 0),
      reload_wait_seconds: String(cfg.reloadWaitSec || 10),
      max_run_minutes: String(cfg.maxRunMinutes || '0'),
      deep_shift_step: String(cfg.deepShiftStep || 0),
      deep_payout: String(cfg.deepPayout || '2.0'),
      deep_loss_multiplier: String(cfg.deepLossMult || '2.2'),
      flip_on_losses: String(cfg.flipOnLosses || 0),
      win_brake_pct: String(cfg.winBrakePct || 0),
      jitter_pct: String(cfg.jitterPct || 0),
      trail_lock_pct: String(cfg.trailLockPct || 0),
      side_mode: normalizeSideMode(cfg.sideMode),
      side_val: String(cfg.sideVal || '5'),
      side_flip_low: Boolean(cfg.sideFlipLow),
      disable_loop_on_reload: Boolean(cfg.disableLoopOnReload),
      min_active_enabled: Boolean(cfg.minActiveEnabled),
      min_active_devices: Number(cfg.minActiveDevices || 2),
      interval: String(cfg.interval || 2.0),
      profit_goal: String(cfg.profitGoal || '0'),
      stop_loss: String(cfg.stopLoss || '0'),
      deficit_ignore: String(cfg.deficitIgnore || '0'),
      precision_mode: cfg.precision || 'auto',
      strategy: cfg.strategy || 'multiplier',
      game_mode: cfg.gameMode || 'dice',
    };
  }

  let lastPubPresetSig = '';
  async function publishPresetToHub(force = false) {
    const base = cleanSyncBase(cfg.syncUrl);
    if (!base) return;
    const myCode = String(($('sd-my-code') ? $('sd-my-code').value : cfg.presetCode) || currentTabSlot || 1).trim();
    if (!myCode) return;
    const preset = buildPresetPayload();
    const sig = `${base}|${myCode.toLowerCase()}|${JSON.stringify(preset)}`;
    if (!force && sig === lastPubPresetSig) return;
    lastPubPresetSig = sig;
    await gmJson(`${base}/sync/preset`, 'POST', { code: myCode, preset }, base.startsWith('https://') ? 3500 : 1200);
  }

  $('sd-trk').onclick = () => {
    setActiveTab(trackerMode ? 'overlay' : 'tracker');
  };
  if ($('sd-preset-load')) {
    $('sd-preset-load').onclick = async () => {
      const code = String($('sd-preset-code') ? $('sd-preset-code').value : '').trim();
      if (!code) {
        $('sd-status').textContent = 'Enter Host Code (e.g. 1 or 2)';
        return;
      }
      $('sd-preset-load').textContent = '...';
      try {
        const bases = [];
        if (cfg.syncUrl) bases.push(cfg.syncUrl);
        [18765, 18767, 18769, 18771, 18773, 18775].forEach((p) => {
          const u = `http://127.0.0.1:${p}`;
          if (!bases.includes(u)) bases.push(u);
        });
        if (!bases.includes(DEFAULT_SYNC_URL)) bases.push(DEFAULT_SYNC_URL);
        let hit = null;
        for (const base of bases) {
          const tOut = base.startsWith('https://') ? 4500 : (base.includes('127.0.0.1') ? 550 : 1800);
          const res = await gmJson(`${cleanSyncBase(base)}/sync/preset?code=${encodeURIComponent(code)}`, 'GET', null, tOut);
          if (res && res.ok && res.preset) {
            hit = res;
            break;
          }
        }
        if (hit && hit.preset) {
          applyHostConfig(hit.preset);
          render();
          $('sd-status').textContent = `Synced inputs from Code ${code}!`;
        } else {
          $('sd-status').textContent = `Code "${code}" not found on Host`;
        }
      } finally {
        $('sd-preset-load').textContent = 'Sync';
      }
    };
  }
  $('sd-trk-name').onclick = () => {
    const next = prompt('Tracker Device Name (blank = auto):', getDeviceDisplayName());
    if (next === null) return;
    const clean = String(next).trim().slice(0, 24);
    if (clean) {
      cfg.deviceName = clean;
      cfg.customDeviceName = true;
    } else {
      cfg.customDeviceName = false;
      const regNow = readOpenTabsRegistry();
      const others = new Set(
        Object.entries(regNow)
          .filter(([t]) => t !== runtimeTabToken)
          .map(([, r]) => String((r && r.dev) || '').trim())
          .filter(Boolean)
      );
      cfg.deviceName = defaultDeviceNameForSlot(currentTabSlot, others);
    }
    saveState();
    renderTracker();
    refreshTrackerNow();
  };
  $('sd-trk-reload').onclick = async () => {
    syncEpoch += 1;
    $('sd-trk-reload').textContent = '...';
    if (cfg.syncUrl) {
      $('sd-status').textContent = 'Sending Reload All...';
      const relSnap = await gmJsonRetry(`${cfg.syncUrl}/sync/command`, 'POST', { room: cfg.syncRoom || 'default', command: 'RELOAD_ALL', action_id: makeActionId() }, 4000, 3);
      if (relSnap && relSnap.ok && relSnap.cmd_seq !== undefined) {
        sess.lastExecutedCmdSeq = Number(relSnap.cmd_seq) || 0;
      }
    }
    saveState();
    location.reload();
  };

  function syncInputs() {
    cfg.basePrice = $('sd-base').value.trim() || RESET_DEFAULTS.basePrice;
    cfg.gameMult = $('sd-gmult').value.trim() || RESET_DEFAULTS.gameMult;
    cfg.lossMult = $('sd-mult').value.trim() || RESET_DEFAULTS.lossMult;
    cfg.maxSteps = Math.max(1, parseInt($('sd-steps').value || String(RESET_DEFAULTS.maxSteps), 10) || RESET_DEFAULTS.maxSteps);
    cfg.tier2MaxSteps = Math.max(0, parseInt(($('sd-t2steps') ? $('sd-t2steps').value : cfg.tier2MaxSteps) || '0', 10) || 0);
    if ($('sd-t2steps')) $('sd-t2steps').placeholder = String(cfg.maxSteps);
    cfg.maxTiers = Math.max(1, Math.min(20, parseInt($('sd-tiers').value || String(RESET_DEFAULTS.maxTiers), 10) || RESET_DEFAULTS.maxTiers));
    cfg.tierMult = String($('sd-tmult').value || '').trim();
    $('sd-tmult').placeholder = cfg.lossMult || RESET_DEFAULTS.lossMult;
    cfg.lowBet = $('sd-low').value.trim() || RESET_DEFAULTS.lowBet;
    cfg.lowLossTrigger = Math.max(0, Math.min(50, parseInt(($('sd-lowloss') ? $('sd-lowloss').value : cfg.lowLossTrigger) || '0', 10) || 0));
    cfg.holdAtStep = Math.max(1, Math.min(30, parseInt(($('sd-holdstep') ? $('sd-holdstep').value : cfg.holdAtStep) || '2', 10) || 2));
    cfg.coldCapRounds = Math.max(0, parseInt(($('sd-coldcap') ? $('sd-coldcap').value : cfg.coldCapRounds) || '0', 10) || 0);
    cfg.maxSessionRounds = Math.max(0, parseInt(($('sd-maxrnd') ? $('sd-maxrnd').value : cfg.maxSessionRounds) || '0', 10) || 0);
    cfg.switchAfterStep = Math.max(0, parseInt($('sd-swstep').value || '0', 10) || 0);
    cfg.afterMult = $('sd-amult').value.trim() || RESET_DEFAULTS.afterMult;
    cfg.deepShiftStep = Math.max(0, parseInt(($('sd-dstep') ? $('sd-dstep').value : cfg.deepShiftStep) || '0', 10) || 0);
    cfg.deepPayout = String(($('sd-dpayout') ? $('sd-dpayout').value : cfg.deepPayout) || '2.0').trim() || '2.0';
    cfg.deepLossMult = String(($('sd-dmult') ? $('sd-dmult').value : cfg.deepLossMult) || '2.2').trim() || '2.2';
    cfg.flipOnLosses = Math.max(0, parseInt(($('sd-flip') ? $('sd-flip').value : cfg.flipOnLosses) || '0', 10) || 0);
    cfg.winBrakePct = Math.max(0, parseInt(($('sd-brake') ? $('sd-brake').value : cfg.winBrakePct) || '0', 10) || 0);
    cfg.jitterPct = Math.max(0, parseInt(($('sd-jit') ? $('sd-jit').value : cfg.jitterPct) || '0', 10) || 0);
    if ($('sd-sidemode')) cfg.sideMode = normalizeSideMode($('sd-sidemode').value);
    if ($('sd-sideval')) cfg.sideVal = String($('sd-sideval').value || '5').trim() || '5';
    cfg.trailLockPct = Math.max(0, parseInt(($('sd-trail') ? $('sd-trail').value : cfg.trailLockPct) || '0', 10) || 0);
    cfg.reloadAtStep = Math.max(0, parseInt($('sd-rel').value || '0', 10) || 0);
    cfg.reloadWaitSec = Math.max(0, Math.min(600, parseFloat($('sd-rwait').value || '10') || 0));
    cfg.maxRunMinutes = String(($('sd-time') ? $('sd-time').value : cfg.maxRunMinutes) ?? '0').trim() || '0';
    cfg.autoSwitchBase = String(($('sd-swbase') ? $('sd-swbase').value : cfg.autoSwitchBase) || '10').trim() || '10';
    cfg.autoSwitchSteps = Math.max(1, parseInt(($('sd-swsteps') ? $('sd-swsteps').value : cfg.autoSwitchSteps) || '2', 10) || 2);
    cfg.interval = Math.max(0.4, parseFloat($('sd-int').value || '2.0') || 2.0);
    cfg.profitGoal = $('sd-goal').value.trim() || '0';
    cfg.stopLoss = $('sd-sl').value.trim() || '0';
    cfg.deficitIgnore = String(($('sd-defign') ? $('sd-defign').value : cfg.deficitIgnore) ?? '0').trim() || '0';
    const prevStrat = cfg.strategy;
    const prevGame = cfg.gameMode;
    cfg.strategy = $('sd-strat').value;
    if ($('sd-game')) cfg.gameMode = normalizeGameMode($('sd-game').value);
    if (!running && (prevStrat !== cfg.strategy || prevGame !== cfg.gameMode)) {
      const minStep = initialStepForStrategy(cfg.strategy, cfg.gameMode);
      ensureWaitBTriggerGate();
      if (sess.rounds === 0 && !sess.waitingForB) sess.currentStep = minStep;
      else if ((sess.currentStep | 0) < minStep) sess.currentStep = minStep;
    }
    applyGameModeVisibility();
    cfg.precision = cfg.precision || 'auto';
    cfg.syncUrl = cleanSyncBase(cfg.syncUrl);
    cfg.syncRoom = String(($('sd-room') ? $('sd-room').value : cfg.syncRoom) || 'default').trim() || 'default';
    if ($('sd-my-code')) cfg.presetCode = String($('sd-my-code').value || currentTabSlot || 1).trim() || String(currentTabSlot || 1);
    needsGameMult = true;
    saveState();
    render();
    publishPresetToHub();
  }

  function populateDomFromCfg() {
    const setVal = (id, val) => { const el = $(id); if (el) el.value = String(val ?? ''); };
    setVal('sd-base', cfg.basePrice);
    setVal('sd-gmult', cfg.gameMult);
    setVal('sd-mult', cfg.lossMult);
    setVal('sd-steps', cfg.maxSteps);
    setVal('sd-t2steps', cfg.tier2MaxSteps > 0 ? cfg.tier2MaxSteps : '');
    setVal('sd-tiers', cfg.maxTiers);
    setVal('sd-tmult', cfg.tierMult || '');
    setVal('sd-low', cfg.lowBet);
    setVal('sd-lowloss', cfg.lowLossTrigger || 0);
    setVal('sd-holdstep', cfg.holdAtStep ?? 2);
    setVal('sd-coldcap', cfg.coldCapRounds || 0);
    setVal('sd-maxrnd', cfg.maxSessionRounds || 0);
    setVal('sd-swstep', cfg.switchAfterStep || 0);
    setVal('sd-amult', cfg.afterMult);
    setVal('sd-sidemode', normalizeSideMode(cfg.sideMode));
    setVal('sd-sideval', cfg.sideVal || '5');
    setVal('sd-dstep', cfg.deepShiftStep || 0);
    setVal('sd-dpayout', cfg.deepPayout || '2.0');
    setVal('sd-dmult', cfg.deepLossMult || '2.2');
    setVal('sd-my-code', cfg.presetCode || String(currentTabSlot || 1));
    setVal('sd-flip', cfg.flipOnLosses || 0);
    setVal('sd-brake', cfg.winBrakePct || 0);
    setVal('sd-jit', cfg.jitterPct || 0);
    setVal('sd-trail', cfg.trailLockPct || 0);
    setVal('sd-rel', cfg.reloadAtStep || 0);
    setVal('sd-rwait', cfg.reloadWaitSec ?? 10);
    setVal('sd-time', cfg.maxRunMinutes ?? '0');
    setVal('sd-swbase', cfg.autoSwitchBase || '10');
    setVal('sd-swsteps', cfg.autoSwitchSteps || 2);
    setVal('sd-int', cfg.interval);
    setVal('sd-goal', cfg.profitGoal);
    setVal('sd-sl', cfg.stopLoss);
    setVal('sd-defign', cfg.deficitIgnore ?? '0');
    setVal('sd-strat', cfg.strategy);
    setVal('sd-game', normalizeGameMode(cfg.gameMode));
    setVal('sd-room', cfg.syncRoom || 'default');
    applyGameModeVisibility();
    updateReloadStopBtn();
    if (typeof updateRecBtn === 'function') updateRecBtn();
  }

  function applyFreshSessForSwitch(savedSess) {
    const ss = savedSess && typeof savedSess === 'object' ? savedSess : {};
    const initStep = initialStepForStrategy(cfg.strategy, cfg.gameMode, cfg.enableStepZero, 1, cfg.enableTier2StepZero);
    sess.currentStep = ss.currentStep !== undefined ? ss.currentStep : initStep;
    sess.tier = ss.tier !== undefined ? ss.tier : 1;
    sess.tierLossAccum = Number(ss.tierLossAccum) || 0;
    sess.recoveryDeficit = Number(ss.recoveryDeficit) || 0;
    sess.holdStreakLoss = Number(ss.holdStreakLoss) || 0;
    sess.holdUnlockedStep = Number(ss.holdUnlockedStep) || 0;
    sess.lastHoldPostMax = Boolean(ss.lastHoldPostMax);
    sess.waitingHoldResume = false;
    sess.waitingGateResume = false;
    sess.waitingDeficitResume = false;
    sess.waitingTurnResume = false;
    sess.recArmed = false;
    sess.waitingForB = Boolean(ss.waitingForB);
    sess.waitingLowLoss = Boolean(ss.waitingLowLoss);
    sess.entryLowLossStreak = Number(ss.entryLowLossStreak) || 0;
    sess.entryLowConsecB = Number(ss.entryLowConsecB) || 0;
    sess.scoutWinsRemaining = Number(ss.scoutWinsRemaining) || 0;
    sess.scoutWinsTarget = Number(ss.scoutWinsTarget) || 0;
    sess.aaLossStreak = Number(ss.aaLossStreak) || 0;
    sess.rollingOutcomes = Array.isArray(ss.rollingOutcomes) ? ss.rollingOutcomes : [];
    sess.winBrakeActive = Boolean(ss.winBrakeActive);
    sess.rollSide = ss.rollSide || 'over';
    sess.sideRoundCount = Number(ss.sideRoundCount) || 0;
    sess.sideLastFlipActiveSec = Number(ss.sideLastFlipActiveSec) || 0;
    sess.peakGoalProfit = Number(ss.peakGoalProfit) || 0;
    sess.patTag = String(ss.patTag || '');
    sess.preSplitStrategy = String(ss.preSplitStrategy || '');
    sess.rounds = Number(ss.rounds) || 0;
    sess.wins = Number(ss.wins) || 0;
    sess.losses = Number(ss.losses) || 0;
    sess.resets = Number(ss.resets) || 0;
    sess.curLossStreak = Number(ss.curLossStreak) || 0;
    sess.longestLossStreak = Number(ss.longestLossStreak) || 0;
    sess.allCurLossStreak = Number(ss.allCurLossStreak) || 0;
    sess.allMaxLossStreak = Number(ss.allMaxLossStreak) || 0;
    sess.allCurWinStreak = Number(ss.allCurWinStreak) || 0;
    sess.allMaxWinStreak = Number(ss.allMaxWinStreak) || 0;
    sess.allLossBSeen = Boolean(ss.allLossBSeen);
    sess.curWinStreak = Number(ss.curWinStreak) || 0;
    sess.maxStepTier = Number(ss.maxStepTier) || 1;
    sess.maxStepNum = Number(ss.maxStepNum) || 0;
    sess.maxStepBet = String(ss.maxStepBet || '');
    sess.maxStepHits = Number(ss.maxStepHits) || 0;
    sess.profit = Number(ss.profit) || 0;
    sess.goalProfit = Number(ss.goalProfit) || 0;
    sess.activeSeconds = Number(ss.activeSeconds) || 0;
    sess.warmupElapsedSec = Number(ss.warmupElapsedSec) || 0;
    sess.timerBaseline = Number(ss.timerBaseline) || 0;
    sess.lastTimerStr = String(ss.lastTimerStr || '');
    sess.timerCompleted = Boolean(ss.timerCompleted);
    sess.startBalance = String(ss.startBalance || '');
    sess.liveBalance = String(ss.liveBalance || '');
    sess.goalCompleted = Boolean(ss.goalCompleted);
    sess.autoSwitchOrig = ss.autoSwitchOrig || null;
    sess.autoSwitchSeq = Number(ss.autoSwitchSeq) || 0;
    sess.lastConfigSeq = Number(ss.lastConfigSeq ?? -1);
    sess.lastCmdSeq = Number(ss.lastCmdSeq ?? -1);
    sess.lastResetSeq = Number(ss.lastResetSeq ?? -1);
    sess.lastPatternSeq = Number(ss.lastPatternSeq ?? -1);
    sess.lastDeficitClearedSeq = 0;
    sess.lastReloadCmdSeq = -1;
    sess.deficitWaitSeq = 0;
    sess.deficitWakeSeq = 0;
    sess.lastWasLow = false;
    sess.lastWasWarmup = false;
    sess.lastBet = 0;
    sess.lastBetStr = '';
  }

  function switchRoomBucket(rawRoom) {
    const nextRoomDisp = String(rawRoom || 'default').trim() || 'default';
    const nextRoom = normalizeRoomKey(nextRoomDisp);
    const curRoom = normalizeRoomKey(cfg.syncRoom || currentTabRoom);
    if (nextRoom === curRoom) {
      cfg.syncRoom = nextRoomDisp;
      saveState();
      return;
    }
    if (running) {
      if ($('sd-room')) $('sd-room').value = cfg.syncRoom || 'default';
      $('sd-status').textContent = 'Stop loop before switching Key!';
      return;
    }
    saveState();
    currentTabRoom = nextRoom;
    syncEpoch += 1;
    syncOnline = false;
    latestSnap = {};
    syncErrStreak = 0;
    syncDevs = 0;
    lastAppliedStopReason = '';
    const keepDevName = String(cfg.deviceName || '').trim();
    const keepCustom = Boolean(cfg.customDeviceName);
    const keepTab = activeTab;
    const keepTracker = trackerMode;
    const nextSaved = loadState(nextRoom, currentTabSlot);
    const nextShared = loadSharedIdentity(nextRoom, currentTabSlot);
    if (nextSaved && nextSaved.cfg) {
      Object.assign(cfg, makeDefaultCfg(nextRoomDisp), nextSaved.cfg);
      cfg.syncRoom = nextRoomDisp;
      if (!cfg.deviceName) cfg.deviceName = keepDevName || defaultDeviceNameForSlot(currentTabSlot);
      if (keepCustom && !cfg.customDeviceName) {
        cfg.deviceName = keepDevName;
        cfg.customDeviceName = true;
      }
      deviceId = nextSaved.deviceId || nextShared.deviceId || `tab${currentTabSlot}-${nextRoom.slice(0, 6)}-${Math.random().toString(36).slice(2, 8)}`;
      applyFreshSessForSwitch(nextSaved.sess || {});
    } else {
      Object.assign(cfg, makeDefaultCfg(nextRoomDisp));
      cfg.syncRoom = nextRoomDisp;
      cfg.syncUrl = '';
      cfg.deviceName = keepDevName || defaultDeviceNameForSlot(currentTabSlot);
      cfg.customDeviceName = keepCustom;
      cfg.activeTab = keepTab;
      cfg.trackerMode = keepTracker;
      deviceId = nextShared.deviceId || `tab${currentTabSlot}-${nextRoom.slice(0, 6)}-${Math.random().toString(36).slice(2, 8)}`;
      applyFreshSessForSwitch({});
    }
    if ($('sd-sync-st')) {
      $('sd-sync-st').textContent = cfg.syncUrl ? '...' : 'Off';
      $('sd-sync-st').style.color = '#64748b';
    }
    needsGameMult = true;
    saveState();
    populateDomFromCfg();
    refreshStartBtn();
    if (trackerMode) {
      renderTracker();
      refreshTrackerNow();
    } else {
      render();
    }
    $('sd-status').textContent = `Switched Key "${nextRoomDisp}" (${cfg.deviceName})`;
  }

  $('sd-noreload').onclick = () => {
    cfg.disableLoopOnReload = !cfg.disableLoopOnReload;
    updateReloadStopBtn();
    saveState();
  };

  if ($('sd-room')) {
    $('sd-room').addEventListener('change', () => switchRoomBucket($('sd-room').value));
  }

  ['sd-my-code', 'sd-base', 'sd-gmult', 'sd-mult', 'sd-steps', 'sd-t2steps', 'sd-tiers', 'sd-tmult', 'sd-low', 'sd-lowloss', 'sd-holdstep', 'sd-coldcap', 'sd-maxrnd', 'sd-swstep', 'sd-amult', 'sd-sidemode', 'sd-sideval', 'sd-dstep', 'sd-dpayout', 'sd-dmult', 'sd-flip', 'sd-brake', 'sd-jit', 'sd-trail', 'sd-rel', 'sd-rwait', 'sd-time', 'sd-swbase', 'sd-swsteps', 'sd-int', 'sd-goal', 'sd-sl', 'sd-strat', 'sd-game'].forEach((id) => {
    const el = $(id);
    if (!el) return;
    el.addEventListener('change', syncInputs);
    if (el.tagName === 'INPUT') el.addEventListener('input', syncInputs);
  });
  if ($('sd-sidemode')) {
    $('sd-sidemode').addEventListener('change', () => {
      if (normalizeSideMode($('sd-sidemode').value) === 'minutes') {
        sess.sideLastFlipActiveSec = currentActiveSec();
        sess.sideRoundCount = 0;
        saveState();
      }
    });
  }
  if ($('sd-step0-btn')) {
    $('sd-step0-btn').onclick = () => {
      if (lowLossTriggerCount(cfg, 1) > 0) return;
      cfg.enableStepZero = !(cfg.enableStepZero !== false);
      const minStep = initialStepForStrategy(cfg.strategy, cfg.gameMode, cfg.enableStepZero, sess.tier, cfg.enableTier2StepZero);
      if (!running && (sess.currentStep | 0) < minStep) sess.currentStep = minStep;
      else if (!running && sess.rounds === 0 && !sess.waitingForB && !sess.waitingLowLoss) sess.currentStep = minStep;
      applyGameModeVisibility();
      saveState();
      render();
    };
  }
  if ($('sd-t2step0-btn')) {
    $('sd-t2step0-btn').onclick = () => {
      if (lowLossTriggerCount(cfg, 2) > 0) return;
      cfg.enableTier2StepZero = !(cfg.enableTier2StepZero !== false);
      const minStep = initialStepForStrategy(cfg.strategy, cfg.gameMode, cfg.enableStepZero, sess.tier, cfg.enableTier2StepZero);
      if (!running && (sess.currentStep | 0) < minStep) sess.currentStep = minStep;
      else if (!running && sess.rounds === 0 && !sess.waitingForB && !sess.waitingLowLoss) sess.currentStep = minStep;
      applyGameModeVisibility();
      saveState();
      render();
    };
  }
  if ($('sd-t2ll-btn')) {
    $('sd-t2ll-btn').onclick = () => {
      cfg.tier2LowLossOnly = !Boolean(cfg.tier2LowLossOnly);
      ensureWaitBTriggerGate();
      const minStep = initialStepForStrategy(cfg.strategy, cfg.gameMode, cfg.enableStepZero, sess.tier, cfg.enableTier2StepZero);
      if (!running && ((sess.currentStep | 0) < minStep || (sess.rounds === 0 && !sess.waitingForB && !sess.waitingLowLoss))) {
        sess.currentStep = minStep;
      }
      applyGameModeVisibility();
      saveState();
      render();
    };
  }
  if ($('sd-h1-btn')) {
    $('sd-h1-btn').onclick = () => {
      cfg.holdEnabled = !Boolean(cfg.holdEnabled);
      applyGameModeVisibility();
      saveState();
      render();
    };
  }
  if ($('sd-t2h-btn')) {
    $('sd-t2h-btn').onclick = () => {
      cfg.holdTier2Enabled = !Boolean(cfg.holdTier2Enabled);
      applyGameModeVisibility();
      saveState();
      render();
    };
  }
  if ($('sd-t2gw-btn')) {
    $('sd-t2gw-btn').onclick = () => {
      cfg.tier2GateWait = !Boolean(cfg.tier2GateWait);
      applyGameModeVisibility();
      saveState();
      render();
    };
  }
  if ($('sd-serwb-btn')) {
    $('sd-serwb-btn').onclick = () => {
      cfg.seriesWaitB = !Boolean(cfg.seriesWaitB);
      applyGameModeVisibility();
      saveState();
      render();
    };
  }
  if ($('sd-serguard-btn')) {
    $('sd-serguard-btn').onclick = () => {
      cfg.seriesGuard = !Boolean(cfg.seriesGuard);
      ensureWaitBTriggerGate();
      applyGameModeVisibility();
      saveState();
      render();
    };
  }
  if ($('sd-autosw-btn')) {
    $('sd-autosw-btn').onclick = () => {
      cfg.autoSwitchEnabled = !Boolean(cfg.autoSwitchEnabled);
      applyGameModeVisibility();
      saveState();
      render();
    };
  }
  if ($('sd-sidelow')) {
    $('sd-sidelow').onclick = () => {
      if (normalizeSideMode(cfg.sideMode) === 'off') return;
      cfg.sideFlipLow = !cfg.sideFlipLow;
      updateSideLowBtn();
      saveState();
      render();
    };
  }
  if ($('sd-rec')) {
    $('sd-rec').onclick = () => {
      cfg.isRecovery = !cfg.isRecovery;
      if (!cfg.isRecovery) {
        sess.recArmed = false;
        refreshStartBtn();
      }
      updateRecBtn();
      saveState();
      render();
      if (cfg.syncUrl) {
        syncEpoch += 1;
        const bRec = captureLocalBalances();
        gmJsonRetry(buildSyncStateUrl(cfg.syncUrl, running, sess.waitingDeficitResume, bRec), 'GET', null, 3000, 2);
      }
    };
  }

  $('sd-sync-def').onclick = async () => {
    const typedRoom = String(($('sd-room') ? $('sd-room').value : cfg.syncRoom) || 'default').trim() || 'default';
    if (normalizeRoomKey(typedRoom) !== normalizeRoomKey(cfg.syncRoom)) {
      switchRoomBucket(typedRoom);
      if (running) return;
    } else {
      cfg.syncRoom = typedRoom;
      saveState();
    }
    $('sd-status').textContent = `Connecting "${cfg.syncRoom}" (Local / LAN / Public)...`;
    let keyErrSnap = null;
    const tryCandidate = async (url, timeoutMs, tries = 2) => {
      if (!url) return null;
      const sp = await gmJsonRetry(buildSyncStateUrl(url), 'GET', null, timeoutMs, tries);
      if (sp && String(sp.error || '').includes('Wrong room key')) {
        keyErrSnap = sp;
        return null;
      }
      if (sp && sp.ok) return sp;
      return null;
    };
    const tried = [];
    const candidates = [[LOCAL_SYNC_URL, 900, 'Local PC', 1], [DEFAULT_SYNC_URL, 2000, 'PC LAN', 2]];
    for (const extraPort of [18767, 18769, 18771, 18773, 18775]) {
      candidates.push([`http://127.0.0.1:${extraPort}`, 450, `Local Tab :${extraPort}`, 1]);
    }
    for (const [cand, tOut, lbl, tr] of candidates) {
      if (tried.includes(cand)) continue;
      tried.push(cand);
      const hit = await tryCandidate(cand, tOut, tr);
      if (hit) {
        cfg.syncUrl = cand;
        saveState();
        applyUniversalSnapshot(hit, !running);
        render();
        $('sd-status').textContent = `Connected ${lbl} [${cfg.syncRoom}] (${syncDevs}d)!`;
        return;
      }
    }
    $('sd-status').textContent = `Finding "${cfg.syncRoom}" Host (LAN / Public)...`;
    const [lanUrlRaw, pubUrl] = await Promise.all([discoverLanUrl(cfg.syncRoom), discoverPublicUrl(cfg.syncRoom)]);
    const lanUrl = cleanSyncBase(lanUrlRaw);
    if (lanUrl && !tried.includes(lanUrl)) {
      tried.push(lanUrl);
      const lanHit = await tryCandidate(lanUrl, 2200, 2);
      if (lanHit) {
        cfg.syncUrl = lanUrl;
        saveState();
        applyUniversalSnapshot(lanHit, !running);
        render();
        $('sd-status').textContent = `Auto-connected LAN [${cfg.syncRoom}] (${syncDevs}d)!`;
        return;
      }
    }
    if (pubUrl) {
      cfg.syncUrl = pubUrl;
      saveState();
      let pubSnap = await gmJson(buildSyncStateUrl(pubUrl), 'GET', null, 4000);
      if (!pubSnap || !pubSnap.ok) {
        await bgSleep(700);
        pubSnap = await gmJson(buildSyncStateUrl(pubUrl), 'GET', null, 4500);
      }
      if (pubSnap && String(pubSnap.error || '').includes('Wrong room key')) keyErrSnap = pubSnap;
      if (applyUniversalSnapshot(pubSnap, !running)) {
        render();
        $('sd-status').textContent = `Auto-connected Public HTTPS [${cfg.syncRoom}] (${syncDevs}d)!`;
        return;
      }
      const errDetail = pubSnap && pubSnap.error ? pubSnap.error : 'offline';
      const shortHost = pubUrl.replace(/^https?:\/\//i, '').slice(0, 18);
      $('sd-status').textContent = `Pub err (${errDetail}) @ ${shortHost}…`;
      return;
    }
    if (keyErrSnap) {
      applyUniversalSnapshot(keyErrSnap, false);
      $('sd-status').textContent = `Wrong Room Key "${cfg.syncRoom}" — start Host/Public with Rm=${cfg.syncRoom}!`;
      return;
    }
    $('sd-status').textContent = `No Host/Public found for "${cfg.syncRoom}" — tap Host on PC`;
  };

  function commitActiveElapsed(stopClock = false) {
    if (!runStartedAt) return;
    const dt = Math.max(0, (Date.now() - runStartedAt) / 1000);
    sess.activeSeconds = (Number(sess.activeSeconds) || 0) + dt;
    if (isInWarmup()) {
      sess.warmupElapsedSec = (Number(sess.warmupElapsedSec) || 0) + dt;
    }
    runStartedAt = stopClock ? null : Date.now();
  }

  function currentActiveSec() {
    return (Number(sess.activeSeconds) || 0) + (running && runStartedAt ? Math.max(0, (Date.now() - runStartedAt) / 1000) : 0);
  }

  function currentWarmupSec() {
    return (Number(sess.warmupElapsedSec) || 0) + (running && runStartedAt && isInWarmup() ? Math.max(0, (Date.now() - runStartedAt) / 1000) : 0);
  }

  function timerLimitSec(rawStr = null) {
    const mins = parseFloat(String(rawStr ?? cfg.maxRunMinutes ?? '0').trim()) || 0;
    return mins > 0 ? mins * 60 : 0;
  }

  function prepareTimerForRun(timerStr) {
    const tClean = String(timerStr ?? '0').trim() || '0';
    if (sess.timerCompleted || tClean !== sess.lastTimerStr) {
      sess.timerBaseline = Number(sess.activeSeconds) || 0;
      sess.warmupElapsedSec = 0;
      sess.timerCompleted = false;
    }
    sess.lastTimerStr = tClean;
  }

  function timerElapsedSec(curActive, previewStr = null) {
    if (previewStr !== null) {
      const tClean = String(previewStr ?? '0').trim() || '0';
      if (sess.timerCompleted || tClean !== sess.lastTimerStr) return 0;
    }
    return Math.max(0, curActive - (Number(sess.timerBaseline) || 0) - currentWarmupSec());
  }

  function isTimeLimitReached() {
    const lim = timerLimitSec();
    if (lim <= 0) return false;
    if (timerElapsedSec(currentActiveSec()) >= lim) {
      sess.timerCompleted = true;
      return true;
    }
    return false;
  }

  function stopForTimeLimit() {
    commitActiveElapsed(true);
    running = false;
    sess.recArmed = false;
    sess.waitingDeficitResume = false;
    sess.reloadWatchdogActive = false;
    sess.autoResumeAfterReload = false;
    $('sd-status').textContent = `TIME LIMIT REACHED (${cfg.maxRunMinutes}m)!`;
    refreshStartBtn();
    saveState();
    render();
    if (cfg.syncUrl) {
      const bStop = captureLocalBalances();
      gmJson(buildSyncStateUrl(cfg.syncUrl, false, false, bStop), 'GET', null, 2000);
    }
  }

  function getNextBetStr() {
    ensureWaitBTriggerGate();
    if (sess.waitingForB || sess.waitingLowLoss) {
      return String(cfg.lowBet || '0.1').trim() || '0.1';
    }
    const effTier = isEffectiveTiered() ? sess.tier : 1;
    return computeStepStr(cfg, sess.currentStep, effTier);
  }

  function recordMaxStepHit(tierVal, stepVal, betStr) {
    const t = Math.max(1, Number(tierVal) || 1);
    const s = Math.max(0, Number(stepVal) || 0);
    const curT = Number(sess.maxStepTier) || 0;
    const curS = Number(sess.maxStepNum) || 0;
    const cleanB = String(betStr || '').trim();
    if (t > curT || (t === curT && s > curS)) {
      sess.maxStepTier = t;
      sess.maxStepNum = s;
      sess.maxStepBet = cleanB;
      sess.maxStepHits = 1;
    } else if (t === curT && s === curS) {
      sess.maxStepHits = (Number(sess.maxStepHits) || 0) + 1;
      if (cleanB) sess.maxStepBet = cleanB;
    }
  }

  function formatMaxStepLabel() {
    const mt = Number(sess.maxStepTier) || 0;
    if (mt <= 0) return '-';
    const ms = Math.max(0, Number(sess.maxStepNum) || 0);
    const mb = String(sess.maxStepBet || '').trim();
    const mh = Math.max(1, Number(sess.maxStepHits) || 1);
    return `T${mt}S${ms}${mb ? ` ${mb}` : ''}(x${mh})`;
  }

  function render() {
    const dec = resolveDecimals(cfg.basePrice, cfg.precision);
    const isTiered = isEffectiveTiered();
    const effTier = isTiered ? sess.tier : 1;
    const nextBet = getNextBetStr();
    const goal = parseFloat(cfg.profitGoal) || 0;
    const prog = sess.sessionProfit - sess.goalBaseline;
    const rem = goal > 0 ? Math.max(0, goal - prog) : 0;
    const maxT = Math.max(1, cfg.maxTiers || 2);
    let deficitLine = '';
    if (isTiered || sess.waitingForB || sess.waitingLowLoss || sess.winBrakeActive) {
      const qAmt = computeStepStr(cfg, sess.currentStep, effTier);
      const actTag = cfg.strategy === 'dynamic_adaptive'
        ? 'Dynamic'
        : (cfg.strategy === 'wait_b_dynamic' ? 'WaitB-Dyn' : (cfg.strategy === 'wait_b_aa' ? 'Wait-AA' : 'Wait-B'));
      const remB = Math.max(1, Number(sess.scoutWinsRemaining) || 1);
      const tgtB = Math.max(remB, Number(sess.scoutWinsTarget) || 1);
      const llN = lowLossTriggerCount(cfg, sess.tier);
      const bLbl = sess.waitingLowLoss
        ? `LOW-L(${Number(sess.entryLowLossStreak) || 0}/${llN})`
        : (tgtB > 1 ? `WAIT-BB(${tgtB - remB}/${tgtB})` : 'WAIT-B');
      const { r: gR } = soloWinStatsForGate();
      const gateTag = isWaitBTriggerWinGateBlocked()
        ? (gR < WAIT_B_TRIGGER_WARMUP_ROUNDS ? `(Warm ${gR}/${WAIT_B_TRIGGER_WARMUP_ROUNDS})` : '(W%<=70)')
        : '';
      const wbTag = (isEffectiveScout() || sess.waitingForB || sess.waitingLowLoss)
        ? ((sess.waitingForB || sess.waitingLowLoss) ? ` | ${bLbl}${gateTag} ${cfg.lowBet || '0.1'}→S${sess.currentStep}(${qAmt})` : ` | ${actTag}`)
        : '';
      const brkTag = sess.winBrakeActive ? ' | BRAKE' : '';
      const txtCol = sess.winBrakeActive ? '#fbbf24' : ((sess.waitingForB || sess.waitingLowLoss) ? '#34d399' : (sess.tier >= 2 ? '#fb923c' : '#94a3b8'));
      deficitLine = `<br><span style="color:${txtCol};font-weight:700;">${sess.tier >= 2 ? `TIER ${sess.tier}/${maxT}${syncOnline ? ` [UNIV ${syncDevs}d]` : ''} Deficit: ${formatNum(sess.recoveryDeficit, dec)}${wbTag}${brkTag}` : `Tier 1/${maxT}${syncOnline ? ` [UNIV ${syncDevs}d]` : ''} Loss: ${formatNum(sess.tierLossAccum, dec)} (Univ: ${formatNum(sess.recoveryDeficit, dec)})${wbTag}${brkTag}`}</span>`;
    }
    const pLabel = syncOnline ? `Univ(${syncDevs}d)` : 'Profit';
    const bTop = sess.waitingLowLoss ? `LL ${Number(sess.entryLowLossStreak) || 0}/${lowLossTriggerCount(cfg, sess.tier)}` : ((Number(sess.scoutWinsTarget) || 1) > 1 ? 'WAIT-BB' : 'WAIT-B');
    const tag = isTiered ? ` (T${sess.tier}/${maxT}${(sess.waitingForB || sess.waitingLowLoss) ? ` ${bTop}` : ''})` : '';
    const actPayout = effectivePayoutStr(cfg, sess.currentStep, Boolean(sess.waitingForB || sess.waitingLowLoss));
    const payTag = (!isRouletteActive() && actPayout !== String(cfg.gameMult || '1.3944')) ? ` @${actPayout}x` : '';
    const sModeNow = normalizeSideMode(cfg.sideMode);
    let sideTag = '';
    if (!isRouletteActive() && (sModeNow !== 'off' || (parseInt(cfg.flipOnLosses || '0', 10) || 0) > 0 || sess.rollSide === 'under')) {
      const sLbl = sess.rollSide === 'under' ? 'UNDER' : 'OVER';
      if (sModeNow === 'rounds') {
        const needR = Math.max(1, parseInt(cfg.sideVal || '1', 10) || 1);
        sideTag = ` [${sLbl} ${Math.min(needR, Number(sess.sideRoundCount) || 0)}/${needR}]`;
      } else if (sModeNow === 'minutes') {
        const sLim = Math.max(6, (parseFloat(cfg.sideVal) || 5) * 60);
        const sEl = Math.max(0, currentActiveSec() - (Number(sess.sideLastFlipActiveSec) || 0));
        sideTag = ` [${sLbl} ${formatDuration(Math.min(sLim, sEl))}/${formatDuration(sLim)}]`;
      } else {
        sideTag = ` [${sLbl}]`;
      }
    }
    const rTag = isRouletteActive()
      ? (Array.isArray(sess.rDozens) && sess.rDozens.length === 2 ? ` | Doz: ${dozenLabel(sess.rDozens[0])}+${dozenLabel(sess.rDozens[1])}` : (sess.rScoutActive ? ' | 3-Doz Scout' : ' | Doz Ready'))
      : '';
    const curAct = currentActiveSec();
    const tLim = timerLimitSec();
    const tLabel = tLim > 0 ? ` | Tmr: ${formatDuration(Math.min(tLim, timerElapsedSec(curAct, running ? null : cfg.maxRunMinutes)))}/${formatDuration(tLim)}` : '';
    const effMaxSteps = effectiveMaxSteps(cfg, effTier);
    const allLwTxt = `AllL/W:${Number(sess.allMaxLossStreak) || 0}/${Number(sess.allMaxWinStreak) || 0}`;
    const nextStatsHtml =
      `Step: ${sess.currentStep}/${effMaxSteps}${tag}${payTag}${sideTag}${rTag} | Next: ${nextBet}<br>` +
      `R:${sess.rounds} W:${sess.wins} L:${sess.losses} | MaxLoss:${formatMaxStepLabel()} | ${allLwTxt}<br>` +
      `Active: ${formatDuration(curAct)}${tLabel} | ${pLabel}: ${sess.sessionProfit >= 0 ? '+' : ''}${formatNum(sess.sessionProfit, dec)}<br>` +
      `Goal Rem: ${goal > 0 ? formatNum(rem, dec) : 'Off'}${deficitLine}`;
    if (nextStatsHtml !== lastStatsHtml) {
      lastStatsHtml = nextStatsHtml;
      $('sd-stats').innerHTML = nextStatsHtml;
    }

    const startStep = initialStepForStrategy(cfg.strategy, cfg.gameMode, cfg.enableStepZero, effTier, cfg.enableTier2StepZero);
    if ($('sd-step1')) $('sd-step1').textContent = startStep === 0 ? 'Step→0' : 'Step→1';
    const useSyncHits = Boolean(
      syncOnline && cfg.syncUrl && latestSnap && latestSnap.ok &&
      latestSnap.tier_step_hits && typeof latestSnap.tier_step_hits === 'object'
    );
    const tierKey = String(effTier);
    const syncTierMap = useSyncHits ? (latestSnap.tier_step_hits[tierKey] || {}) : null;
    const syncTierTot = useSyncHits && latestSnap.tier_real_rounds ? (Number(latestSnap.tier_real_rounds[tierKey]) || 0) : 0;
    const locTierMap = (sess.tierStepHits && typeof sess.tierStepHits === 'object') ? sess.tierStepHits[tierKey] : null;
    const locTierTot = (sess.tierRealRounds && typeof sess.tierRealRounds === 'object') ? (Number(sess.tierRealRounds[tierKey]) || 0) : 0;
    const lines = [isRouletteActive() ? 'Step  Bet/Doz     Hit%' : 'Step  Bet         Hit%'];
    for (let i = startStep; i <= effMaxSteps; i++) {
      const amt = computeStepStr(cfg, i, effTier);
      let cnt = 0;
      let tot = 0;
      if (useSyncHits) {
        cnt = Number(syncTierMap[String(i)]) || 0;
        tot = syncTierTot;
      } else if (locTierTot > 0 || locTierMap) {
        cnt = Number((locTierMap || {})[String(i)]) || 0;
        tot = locTierTot;
      } else {
        cnt = sess.stepHits[i] || 0;
        tot = sess.rounds || 0;
      }
      const pct = tot > 0 ? ((cnt / tot) * 100).toFixed(1) : '0.0';
      const arrow = running && i === sess.currentStep ? ' ←' : '';
      lines.push(`${String(i).padEnd(5)} ${amt.padEnd(11)} ${pct}%(${cnt})${arrow}`);
    }
    const nextPrevText = lines.join('\n');
    if (nextPrevText !== lastPrevText) {
      lastPrevText = nextPrevText;
      const prevEl = $('sd-prev');
      const st = prevEl.scrollTop;
      prevEl.textContent = nextPrevText;
      prevEl.scrollTop = st;
    }
    if (trackerMode) renderTracker();
  }

  $('sd-step1').onclick = () => {
    if (running) return;
    const minStep = initialStepForStrategy(cfg.strategy, cfg.gameMode);
    sess.currentStep = minStep;
    sess.tier = 1;
    armScout(0);
    sess.aaLossStreak = 0;
    sess.winBrakeActive = false;
    sess.tierLossAccum = 0;
    sess.recoveryDeficit = 0;
    sess.curLossStreak = 0;
    sess.rDozens = null;
    sess.rLastDozens = null;
    sess.rScoutActive = false;
    armLowLossEntry();
    saveState();
    render();
    $('sd-status').textContent = `Step reset to ${minStep} (Stats kept)`;
  };

  $('sd-reset').onclick = async () => {
    if (running || starting) {
      $('sd-status').textContent = 'Stop Auto-Loop first before Reset!';
      return;
    }
    reloadTimerToken += 1;
    syncEpoch += 1;
    lastAppliedStopReason = '';
    resetClickGen += 1;
    const myRstGen = resetClickGen;
    syncInputs();
    clearGuardsAndSplit();
    const minStep = initialStepForStrategy(cfg.strategy, cfg.gameMode);

    const resetBal = findLiveBalanceStr() || '';
    Object.assign(sess, {
      currentStep: minStep, tier: 1, waitingForB: false, waitingLowLoss: false, entryLowLossStreak: 0, entryLowConsecB: 0, scoutWinsRemaining: 0, scoutWinsTarget: 0, aaLossStreak: 0,
      rollingOutcomes: [], winBrakeActive: false, rollSide: 'over', sideRoundCount: 0, sideLastFlipActiveSec: 0, peakGoalProfit: 0, patTag: '', preSplitStrategy: '',
      tierLossAccum: 0, recoveryDeficit: 0,
      rounds: 0, wins: 0, losses: 0, resets: 0, curLossStreak: 0, longestLossStreak: 0,
      allCurLossStreak: 0, allMaxLossStreak: 0, allCurWinStreak: 0, allMaxWinStreak: 0,
      waitingTurnResume: false, seriesTurnSeq: 0, autoSwitchSeq: 0, soloAutoSwOrig: null,
      maxStepTier: 0, maxStepNum: 0, maxStepBet: '', maxStepHits: 0,
      activeSeconds: 0, warmupElapsedSec: 0, timerBaseline: 0, timerCompleted: false, lastTimerStr: '', sessionProfit: 0, goalBaseline: 0, goalCompleted: false, lastGoalStr: '',
      startBalance: resetBal, liveBalance: resetBal,
      localProfit: 0, localGoalProfit: 0, localRounds: 0, localWins: 0, localLosses: 0,
      stepHits: {}, tierStepHits: {}, tierRealRounds: {}, rDozens: null, rLastDozens: null, rScoutActive: false,
      autoResumeAfterReload: false, waitingDeficitResume: false, recArmed: false, reloadWatchdogActive: false,
    });
    refreshStartBtn();
    saveState();
    render();
    if (cfg.syncUrl) {
      $('sd-status').textContent = 'Resetting local & Sync room...';
      const rstRes = await gmJsonRetry(`${cfg.syncUrl}/sync/reset`, 'POST', { room: cfg.syncRoom || 'default', action_id: makeActionId() }, 4500, 3);
      if (myRstGen !== resetClickGen) return;
      if (rstRes && rstRes.ok) {
        const rs = Number(rstRes.reset_seq) || 0;
        if (rs > (Number(sess.syncResetSeq) || 0)) sess.syncResetSeq = rs;
        latestSnap = rstRes;
        syncOnline = true;
        saveState();
        render();
        $('sd-status').textContent = 'Stats, Split & Guards reset (Synced!)';
      } else {
        $('sd-status').textContent = `Reset local OK — Sync Reset failed (${(rstRes && rstRes.error) || 'offline'})`;
      }
    } else {
      $('sd-status').textContent = 'Stats, Split & Guards reset (core inputs kept)';
    }
  };

  function arePageControlsReady() {
    if (isRouletteActive()) {
      return Boolean(findRouletteDozenBtn(1) && findRouletteDozenBtn(2) && findRouletteDozenBtn(3) && findBetButton());
    }
    const btn = findBetButton();
    const inp = findBetInput();
    const multInp = findMultiplierInput();
    return Boolean(btn && !btn.disabled && inp && multInp);
  }

  async function waitForPageReady(maxMs = 90000) {
    const start = Date.now();
    while (Date.now() - start < maxMs) {
      if (arePageControlsReady()) {
        await bgSleep(400);
        return true;
      }
      await bgSleep(250);
    }
    return isRouletteActive() ? Boolean(findBetButton() && findRouletteDozenBtn(1)) : Boolean(findBetButton() && findBetInput());
  }

  async function spinRouletteAndReadResult(btn, beforeHist) {
    let sawDisabled = false;
    let reEnabledAt = 0;
    const beforeResEl = document.querySelector('[data-testid="result"]');
    const beforeResText = beforeResEl ? String(beforeResEl.textContent || '').trim() : '';
    const clickAt = Date.now();
    btn.click();
    const deadline = clickAt + 22000;
    while (running && Date.now() < deadline) {
      await bgSleep(80);
      const isBtnDis = Boolean(btn.disabled || btn.getAttribute('aria-disabled') === 'true');
      if (isBtnDis) {
        sawDisabled = true;
        reEnabledAt = 0;
      } else if (sawDisabled && !reEnabledAt) {
        reEnabledAt = Date.now();
      }
      const cur = readRouletteHistory();
      const listChanged =
        cur.count !== beforeHist.count ||
        cur.topEl !== beforeHist.topEl ||
        cur.nums.join(',') !== beforeHist.nums.join(',');
      if (listChanged && !isBtnDis && cur.nums.length > 0) {
        return { landed: cur.nums[0], hist: cur };
      }
      if (!sawDisabled && !listChanged && !isBtnDis && Date.now() - clickAt >= 2500) {
        // Bet click did not register on Stake -> abort early to retry same step cleanly
        return null;
      }
      if (sawDisabled && !isBtnDis) {
        const resEl = document.querySelector('[data-testid="result"]');
        const rTxt = resEl ? String(resEl.textContent || '').trim() : '';
        const resChanged = Boolean(resEl && (resEl !== beforeResEl || (rTxt && rTxt !== beforeResText)));
        if (resChanged) {
          const rNum = parseInt(rTxt, 10);
          if (Number.isFinite(rNum) && rNum >= 0 && rNum <= 36) {
            return { landed: rNum, hist: cur.nums.length > 0 ? cur : { nums: [rNum, ...beforeHist.nums], topEl: cur.topEl, count: cur.count } };
          }
        }
        // Wait max 1200ms after button re-enables for last-bets DOM to settle; NEVER return stale beforeHist.nums[0]!
        if (reEnabledAt && Date.now() - reEnabledAt >= 1200) {
          return null;
        }
      }
    }
    return null;
  }

  async function runRouletteLoop() {
    let noRollCount = 0;
    while (running) {
      const t0 = Date.now();
      const btn = findBetButton();
      if (!btn || !findRouletteDozenBtn(1) || !findRouletteDozenBtn(2) || !findRouletteDozenBtn(3)) {
        noRollCount += 1;
        if (noRollCount >= 3) {
          running = false;
          sess.reloadWatchdogActive = !cfg.disableLoopOnReload && !sess.waitingDeficitResume;
          $('sd-status').textContent = sess.reloadWatchdogActive
            ? 'Roulette controls missing — Watchdog rechecking...'
            : 'Stopped: Roulette controls unavailable';
          break;
        }
        $('sd-status').textContent = `Waiting Roulette board (${noRollCount}/3)...`;
        await bgSleep(700);
        continue;
      }
      if (!(await ensureHostAliveBeforeBet())) break;
      if (cfg.syncUrl && (cfg.isRecovery || (sess.tier >= 2 && hasOtherOnlinePeers()))) {
        const tPre = cfg.syncUrl.startsWith('https://') ? 4000 : 2500;
        const snapPre = await gmJsonRetry(buildSyncStateUrl(cfg.syncUrl), 'GET', null, tPre, 2);
        const oldT = sess.tier;
        if (snapPre && snapPre.ok) applyUniversalSnapshot(snapPre, true);
        if (!running) break;
        if (oldT >= 2 && sess.tier === 1) {
          sess.rDozens = null;
          render();
          $('sd-status').textContent = 'Loss covered on LAN! Back to Tier 1.';
        }
      }
      const snapDefR = latestSnap && latestSnap.ok ? (parseFloat(latestSnap.universal_deficit) || 0) : 0;
      const maxTR = Math.max(1, parseInt(cfg.maxTiers || '2', 10) || 2);
      const snapTierR = latestSnap && latestSnap.ok ? Math.min(maxTR, Math.max(1, parseInt(latestSnap.tier || '1', 10) || 1)) : 1;
      if (
        cfg.syncUrl && latestSnap && latestSnap.ok && (
          ((sess.tier | 0) < snapTierR && snapDefR > 0) ||
          ((sess.tier | 0) >= 2 && snapDefR <= 0)
        )
      ) {
        const oldTR = sess.tier;
        applyUniversalSnapshot(latestSnap, true);
        if (!running) break;
        if (oldTR >= 2 && sess.tier === 1) {
          sess.rDozens = null;
          render();
          $('sd-status').textContent = 'Loss covered on LAN! Back to Tier 1.';
        }
      }
      if (isTimeLimitReached()) {
        stopForTimeLimit();
        break;
      }
      if (cfg.syncUrl && shouldEnterTier2GateWait() && hasOtherTier2GatePeers()) {
        commitActiveElapsed(true);
        running = false;
        sess.waitingGateResume = true;
        sess.reloadWatchdogActive = false;
        sess.autoResumeAfterReload = false;
        $('sd-status').textContent = 'WAIT-G: Waiting Tier 2 GATE<=70 peers...';
        saveState();
        refreshStartBtn();
        render();
        if (trackerMode) renderTracker();
        const bGw = captureLocalBalances();
        gmJson(buildSyncStateUrl(cfg.syncUrl, false, false, bGw), 'GET', null, 2000).then((sGw) => {
          if (sGw && sGw.ok) { applyUniversalSnapshot(sGw, !running); render(); }
        });
        break;
      }

      const histBefore = readRouletteHistory();
      const rPlan = resolveRouletteRoundDozens(histBefore.nums, Boolean(sess.rScoutActive), sess.rDozens, sess.rLastDozens);
      sess.rScoutActive = Boolean(rPlan.scoutActive);
      const isScout = rPlan.mode === 'scout3';
      const activeDozens = rPlan.dozens;
      sess.rDozens = isScout ? null : [activeDozens[0], activeDozens[1]];
      if (!isScout) sess.rLastDozens = [activeDozens[0], activeDozens[1]];

      const played = isScout ? 1 : sess.currentStep;
      const effTier = isEffectiveTiered(cfg) ? sess.tier : 1;
      const perDozStr = isScout ? String(cfg.basePrice) : computeStepStr(cfg, played, effTier);
      const perDoz = parseFloat(perDozStr) || 0;
      const dec = resolveDecimals(cfg.basePrice, cfg.precision);
      const dozTag = isScout ? '3-Doz Scout' : `${dozenLabel(activeDozens[0])}+${dozenLabel(activeDozens[1])}`;
      $('sd-status').textContent = `Placing ${perDozStr}/doz (${dozTag})...`;

      if (
        cfg.strategy === 'multi_series' &&
        cfg.syncUrl &&
        !isWaitBTriggerWinGateBlocked() &&
        latestSnap && latestSnap.ok && latestSnap.series_running
      ) {
        const curTDev = String(latestSnap.series_turn_device_id || '');
        if ((curTDev && curTDev !== deviceId) || (!curTDev && Boolean(cfg.minActiveEnabled))) {
          commitActiveElapsed(true);
          running = false;
          sess.waitingTurnResume = true;
          sess.seriesTurnSeq = Number(latestSnap.series_turn_seq) || 0;
          saveState();
          refreshStartBtn();
          $('sd-status').textContent = !curTDev
            ? `WAIT-T: Waiting Min Run (${cfg.minActiveDevices} eligible >70%)...`
            : "WAIT-T: Peer's turn in Series mode";
          render();
          if (trackerMode) renderTracker();
          break;
        }
      }

      roundInFlight = true;
      const placed = await placeRouletteChipBet(activeDozens, perDoz);
      if (!running) { roundInFlight = false; break; }
      if (!placed.ok || btn.disabled) {
        roundInFlight = false;
        cachedBetBtn = null;
        noRollCount += 1;
        if (noRollCount >= 5) {
          running = false;
          sess.reloadWatchdogActive = !cfg.disableLoopOnReload && !sess.waitingDeficitResume;
          $('sd-status').textContent = placed.err || 'Stopped: Bet disabled / Out of balance';
          break;
        }
        $('sd-status').textContent = `${placed.err || 'Bet disabled'} — retrying Step ${played} (${noRollCount}/5)...`;
        await bgSleep(700);
        continue;
      }

      const spin = await spinRouletteAndReadResult(btn, histBefore);
      if (!running) { roundInFlight = false; break; }
      if (!spin) {
        roundInFlight = false;
        cachedBetBtn = null;
        noRollCount += 1;
        if (noRollCount >= 5) {
          running = false;
          sess.reloadWatchdogActive = !cfg.disableLoopOnReload && !sess.waitingDeficitResume;
          $('sd-status').textContent = 'Roulette bet did not settle — Watchdog armed';
          break;
        }
        $('sd-status').textContent = `No spin on Step ${played} (${noRollCount}/5) — retrying SAME Step...`;
        await bgSleep(600);
        continue;
      }

      noRollCount = 0;
      const landed = spin.landed;
      const dHit = numberToDozen(landed);
      const totalStake = cleanFloat(perDoz * activeDozens.length);
      const totalStakeStr = totalStake.toFixed(dec);
      const maxTiers = Math.max(1, parseInt(cfg.maxTiers || '2', 10) || 2);
      let tier1FailLoss = 0;
      let deficitDelta = 0;
      let hitMaxTierStop = false;
      let enterHoldStop = false;
      let holdPostMax = false;
      let holdLossEv = 0;
      let evWon = false;
      let sendSync = true;
      let evPayout = isScout ? '1' : '1.5';

      if (isScout) {
        recordAllOutcomeStreak(dHit > 0);
        sess.rounds += 1;
        sess.localRounds = (Number(sess.localRounds) || 0) + 1;
        if (dHit > 0) {
          sess.wins += 1;
          sess.localWins = (Number(sess.localWins) || 0) + 1;
          sendSync = false; // Break-even 3-dozen scout spin
          $('sd-status').textContent = `Scout #${landed} (${dozenLabel(dHit)}) — collecting 3+ results`;
        } else {
          // 0 landed during 3-dozen scout -> count -3*Base loss
          sess.losses += 1;
          sess.localLosses = (Number(sess.localLosses) || 0) + 1;
          sess.curLossStreak += 1;
          sess.longestLossStreak = Math.max(sess.longestLossStreak, sess.curLossStreak);
          sess.sessionProfit -= totalStake;
          sess.localProfit = cleanFloat((Number(sess.localProfit) || 0) - totalStake);
          sess.localGoalProfit = cleanFloat((Number(sess.localGoalProfit) || 0) - totalStake);
          if (isEffectiveTiered(cfg)) {
            if (sess.tier <= 1) sess.tierLossAccum = cleanFloat(sess.tierLossAccum + totalStake);
            else {
              sess.recoveryDeficit = cleanFloat(sess.recoveryDeficit + totalStake);
              deficitDelta = cleanFloat(totalStake);
            }
          } else if (cfg.isRecovery) {
            deficitDelta = cleanFloat(totalStake);
          }
          $('sd-status').textContent = `Scout 0 HIT! Loss -${totalStakeStr} counted`;
        }
      } else {
        sess.rounds += 1;
        sess.localRounds = (Number(sess.localRounds) || 0) + 1;
        recordMaxStepHit(isEffectiveTiered(cfg) ? Math.max(1, sess.tier | 0) : 1, played, totalStakeStr);
        if (dHit === 0) {
          recordAllOutcomeStreak(false);
          // 0 landed on 2-Dozen spin: repeat SAME step & SAME dozens, count -2P loss
          sess.losses += 1;
          sess.localLosses = (Number(sess.localLosses) || 0) + 1;
          sess.curLossStreak += 1;
          sess.longestLossStreak = Math.max(sess.longestLossStreak, sess.curLossStreak);
          sess.sessionProfit -= totalStake;
          sess.localProfit = cleanFloat((Number(sess.localProfit) || 0) - totalStake);
          sess.localGoalProfit = cleanFloat((Number(sess.localGoalProfit) || 0) - totalStake);
          if (isEffectiveTiered(cfg)) {
            if (sess.tier <= 1) sess.tierLossAccum = cleanFloat(sess.tierLossAccum + totalStake);
            else {
              sess.recoveryDeficit = cleanFloat(sess.recoveryDeficit + totalStake);
              deficitDelta = cleanFloat(totalStake);
            }
          } else if (cfg.isRecovery) {
            deficitDelta = cleanFloat(totalStake);
          }
          $('sd-status').textContent = `Landed 0! Repeat Step ${played} (${dozTag}) | -${totalStakeStr}`;
        } else {
          sess.stepHits[played] = (sess.stepHits[played] || 0) + 1;
          recordTierStepHit(effTier, played);
          const won = activeDozens.includes(dHit);
          recordAllOutcomeStreak(won);
          updateRollingBrake(won);
          evWon = won;
          if (won) {
            const winProfit = perDoz;
            sess.wins += 1;
            sess.localWins = (Number(sess.localWins) || 0) + 1;
            sess.curLossStreak = 0;
            sess.aaLossStreak = 0;
            sess.sessionProfit += winProfit;
            sess.localProfit = cleanFloat((Number(sess.localProfit) || 0) + winProfit);
            sess.localGoalProfit = cleanFloat((Number(sess.localGoalProfit) || 0) + winProfit);
            sess.rLastDozens = [activeDozens[0], activeDozens[1]];
            sess.rDozens = null;
            if (isEffectiveTiered(cfg)) {
              if (sess.tier >= 2) {
                sess.recoveryDeficit = cleanFloat(Math.max(0, sess.recoveryDeficit - winProfit));
                deficitDelta = cleanFloat(-winProfit);
                sess.currentStep = 1;
                sess.waitingForB = false;
                if (sess.recoveryDeficit <= 0) { sess.tier = 1; sess.recoveryDeficit = 0; sess.tierLossAccum = 0; }
              } else {
                const netGain = Math.max(0, winProfit - sess.tierLossAccum);
                deficitDelta = cleanFloat(-netGain);
                sess.tierLossAccum = 0;
                if (sess.recoveryDeficit > 0) {
                  sess.recoveryDeficit = cleanFloat(Math.max(0, sess.recoveryDeficit - netGain));
                  if (sess.recoveryDeficit > 0 && maxTiers >= 2) sess.tier = 2;
                }
                sess.currentStep = 1;
                sess.waitingForB = false;
              }
            } else if (cfg.strategy === 'fibonacci') sess.currentStep = Math.max(1, played - 2);
            else if (cfg.strategy === 'dalembert') sess.currentStep = Math.max(1, played - 1);
            else if (cfg.strategy === 'paroli') sess.currentStep = played >= cfg.maxSteps ? 1 : played + 1;
            else sess.currentStep = 1;
            $('sd-status').textContent = `WIN #${landed} (${dozenLabel(dHit)}) +${perDozStr}`;
          } else {
            sess.losses += 1;
            sess.localLosses = (Number(sess.localLosses) || 0) + 1;
            sess.curLossStreak += 1;
            sess.longestLossStreak = Math.max(sess.longestLossStreak, sess.curLossStreak);
            sess.sessionProfit -= totalStake;
            sess.localProfit = cleanFloat((Number(sess.localProfit) || 0) - totalStake);
            sess.localGoalProfit = cleanFloat((Number(sess.localGoalProfit) || 0) - totalStake);
            if (sess.tier <= 1 && maxTiers <= 1) {
              sess.tierLossAccum = 0;
              sess.recoveryDeficit = cleanFloat(sess.recoveryDeficit + totalStake);
              deficitDelta = cleanFloat(totalStake);
              if (played >= effectiveMaxSteps(cfg, sess.tier)) {
                tier1FailLoss = totalStake;
                sess.currentStep = 1;
                hitMaxTierStop = true;
              } else sess.currentStep = played + 1;
            } else if (sess.tier <= 1) {
              sess.tierLossAccum = cleanFloat(sess.tierLossAccum + totalStake);
              if (played >= effectiveMaxSteps(cfg, sess.tier)) {
                tier1FailLoss = sess.tierLossAccum;
                deficitDelta = sess.tierLossAccum;
                sess.recoveryDeficit = cleanFloat(sess.recoveryDeficit + sess.tierLossAccum);
                sess.tierLossAccum = 0;
                sess.currentStep = 1;
                if (sess.tier >= maxTiers || hasOtherOnlinePeers()) hitMaxTierStop = true;
                else sess.tier += 1;
              } else sess.currentStep = played + 1;
            } else {
              sess.recoveryDeficit = cleanFloat(sess.recoveryDeficit + totalStake);
              deficitDelta = cleanFloat(totalStake);
              if (played >= effectiveMaxSteps(cfg, sess.tier)) {
                sess.currentStep = 1;
                if (sess.tier >= maxTiers || hasOtherOnlinePeers()) hitMaxTierStop = true;
                else sess.tier += 1;
              } else sess.currentStep = played + 1;
            }
            if (hitMaxTierStop) {
              sess.rDozens = null;
              sess.rLastDozens = null;
              sess.rScoutActive = false;
            } else if (played % 2 === 0) {
              sess.rLastDozens = [activeDozens[0], activeDozens[1]];
              const np = pickTwoDistinctDozens(spin.hist.nums);
              sess.rDozens = np ? [np[0], np[1]] : null;
            }
            $('sd-status').textContent = `LOSS #${landed} (${dozenLabel(dHit)}) -> Step ${sess.currentStep}`;
          }
        }
      }

      const slSoloPreR = parseFloat(cfg.stopLoss) || 0;
      const effT1AccPreR = (sess.tier | 0) <= 1 ? (Number(sess.tierLossAccum) || 0) : 0;
      if (!isScout && !cfg.syncUrl && slSoloPreR > 0 && (sess.recoveryDeficit >= slSoloPreR || (sess.recoveryDeficit + effT1AccPreR) >= slSoloPreR || -sess.sessionProfit >= slSoloPreR)) {
        commitActiveElapsed(true);
        running = false;
        sess.waitingDeficitResume = false;
        sess.reloadWatchdogActive = false;
        sess.autoResumeAfterReload = false;
        $('sd-status').textContent = `STOP LOSS REACHED! (Def: ${formatNum(sess.recoveryDeficit, dec)})`;
        roundInFlight = false;
        saveState();
        render();
        if (trackerMode) renderTracker();
        break;
      }
      if (!cfg.syncUrl) {
        const defIgnR = parseFloat(cfg.deficitIgnore) || 0;
        if (defIgnR > 0 && sess.recoveryDeficit > 0 && sess.recoveryDeficit <= defIgnR && (evWon || hitMaxTierStop || (sess.tier | 0) >= 2)) {
          sess.recoveryDeficit = 0;
          sess.tier = 1;
          sess.tierLossAccum = 0;
          sess.currentStep = 1;
          sess.waitingForB = false;
          hitMaxTierStop = false;
        }
      }
      if (hitMaxTierStop) {
        commitActiveElapsed(true);
        running = false;
        sess.reloadWatchdogActive = false;
        sess.autoResumeAfterReload = false;
        $('sd-status').textContent = `STOPPED: Max Tier ${sess.tier} Step ${effectiveMaxSteps(cfg, sess.tier)} hit!`;
      }

      let syncHandledStop = false;
      if (cfg.syncUrl && sendSync) {
        const bEv = captureLocalBalances();
        const mEv = getLocalStepMeta();
        const evPayload = {
          room: cfg.syncRoom || 'default',
          device_id: deviceId,
          device_name: getDeviceDisplayName(),
          won: evWon,
          stake: totalStakeStr,
          payout: evPayout,
          strategy: 'tiered_recovery',
          deficit_delta: String(deficitDelta),
          tier1_fail_loss: String(tier1FailLoss),
          tier_loss_accum: String(sess.tierLossAccum || 0),
          hit_max_tier: hitMaxTierStop,
          balance: bEv.live,
          start_balance: bEv.start,
          is_host: false,
          is_recovery: Boolean(cfg.isRecovery),
          step: mEv.step,
          tier: mEv.tier,
          played_step: played,
          played_tier: effTier,
          max_tiers: maxTiers,
          step_bet: mEv.step_bet,
          wait_b: mEv.wait_b,
          gate_state: getGateState() || 'run',
          ll_info: getLowLossInfo(),
          max_step_tier: Number(sess.maxStepTier) || 0,
          max_step_num: Number(sess.maxStepNum) || 0,
          max_step_bet: String(sess.maxStepBet || ''),
          max_step_hits: Number(sess.maxStepHits) || 0,
          all_max_loss: Number(sess.allMaxLossStreak) || 0,
          all_cur_loss: Number(sess.allCurLossStreak) || 0,
          all_max_win: Number(sess.allMaxWinStreak) || 0,
          all_cur_win: Number(sess.allCurWinStreak) || 0,
          profit_goal: cfg.profitGoal || '0',
          stop_loss: cfg.stopLoss || '0',
          deficit_ignore: cfg.deficitIgnore || '0',
          timer_limit: timerLimitSec(),
          timer_elapsed: timerLimitSec() > 0 ? Math.min(timerLimitSec(), timerElapsedSec(currentActiveSec(), running ? null : cfg.maxRunMinutes)) : 0,
          decimals: dec,
          action_id: makeActionId(),
          client_reset_seq: Math.max(0, Number(sess.syncResetSeq) || 0),
          dev_status: $('sd-status') ? String($('sd-status').textContent || '').trim().slice(0, 48) : '',
        };
        if (hitMaxTierStop || cfg.isRecovery || (sess.tier >= 2 && hasOtherOnlinePeers())) {
          const snap = await gmJsonRetry(`${cfg.syncUrl}/sync/event`, 'POST', evPayload, 4000, hitMaxTierStop ? 3 : 2);
          if (snap && snap.ok) {
            const eventClrSeq = Number(snap.deficit_cleared_seq) || 0;
            const eventStopReason = String(snap.stop_reason || '');
            const uDefEv = parseFloat(snap.universal_deficit) || 0;
            if (hitMaxTierStop) {
              sess.deficitWaitSeq = eventClrSeq;
              sess.deficitWakeSeq = Math.max(Number(sess.deficitWakeSeq) || 0, Number(snap.wake_seq) || 0);
              if (!eventStopReason && uDefEv > 0) sess.waitingDeficitResume = true;
            } else if (cfg.isRecovery && !eventStopReason && uDefEv <= 0) {
              applyUniversalSnapshot(snap, true);
              enterRecWaitStandby('Universal Deficit = 0! Back to REC-WAIT standby');
              roundInFlight = false;
              break;
            }
          } else if (hitMaxTierStop) {
            sess.waitingDeficitResume = false;
            $('sd-status').textContent = `STOPPED: Max Tier ${sess.tier} (Sync offline — paused safely)`;
          }
          if (snap && snap.ok) syncHandledStop = applyUniversalSnapshot(snap, true);
        } else {
          gmJson(`${cfg.syncUrl}/sync/event`, 'POST', evPayload, 2500).then((snap) => {
            if (snap && snap.ok) { applyUniversalSnapshot(snap, !roundInFlight); render(); }
          });
        }
      }
      if (hitMaxTierStop && sess.waitingDeficitResume) {
        running = false;
        roundInFlight = false;
        $('sd-status').textContent = `STOPPED: Max Tier ${sess.tier} Step ${effectiveMaxSteps(cfg, sess.tier)} — WAIT-D standby`;
        saveState();
        render();
        if (trackerMode) renderTracker();
        break;
      }
      if (!isScout && !hitMaxTierStop && (!cfg.syncUrl || !syncHandledStop)) {
        const trailStop = checkTrailingLock(dec);
        const goal = parseFloat(cfg.profitGoal) || 0;
        const sl = parseFloat(cfg.stopLoss) || 0;
        if (trailStop) {
          sess.waitingDeficitResume = false;
          sess.reloadWatchdogActive = false;
          running = false;
          $('sd-status').textContent = trailStop;
        } else if (goal > 0 && sess.sessionProfit - sess.goalBaseline >= goal) {
          sess.goalCompleted = true;
          sess.waitingDeficitResume = false;
          sess.reloadWatchdogActive = false;
          running = false;
          $('sd-status').textContent = 'PROFIT GOAL REACHED!';
        } else if (sl > 0 && (sess.recoveryDeficit >= sl || -sess.sessionProfit >= sl)) {
          sess.waitingDeficitResume = false;
          sess.reloadWatchdogActive = false;
          running = false;
          $('sd-status').textContent = `STOP LOSS REACHED! (Def: ${formatNum(sess.recoveryDeficit, dec)})`;
        }
      }
      roundInFlight = false;
      if (running && isTimeLimitReached()) {
        stopForTimeLimit();
        break;
      }
      saveState();
      render();
      if (!running) break;

      if (!isScout && dHit !== 0 && !evWon && cfg.reloadAtStep > 0 && played === cfg.reloadAtStep) {
        commitActiveElapsed(true);
        sess.autoResumeAfterReload = !cfg.disableLoopOnReload;
        saveState();
        $('sd-status').textContent = `Step ${played} lost — reloading page...`;
        location.reload();
        return;
      }

      const waitMs = Math.max(100, computeJitteredMs(cfg.interval, cfg.jitterPct) - (Date.now() - t0));
      await bgSleep(waitMs);
    }
    commitActiveElapsed(true);
    refreshStartBtn();
    saveState();
    render();
  }

  async function loop() {
    if (isRouletteActive()) {
      await runRouletteLoop();
      return;
    }
    let noRollCount = 0;
    while (running) {
      const t0 = Date.now();
      const input = findBetInput();
      const btn = findBetButton();
      if (!input || !btn || btn.disabled) {
        noRollCount += 1;
        cachedBetInput = null;
        cachedBetBtn = null;
        const bChk = parseFloat(findLiveBalanceStr() || '');
        const sChk = parseFloat(getNextBetStr() || '') || 0;
        const lowBalNow = Number.isFinite(bChk) && sChk > 0 && (bChk + 1e-12) < sChk;
        if ((lowBalNow && noRollCount >= 3) || noRollCount >= 15) {
          if (!lowBalNow && noRollCount >= 15 && !cfg.disableLoopOnReload) {
            commitActiveElapsed(true);
            sess.autoResumeAfterReload = true;
            saveState();
            armSameTabReloadResume();
            $('sd-status').textContent = 'Stake Bet button disabled — reloading tab cleanly...';
            location.reload();
            return;
          }
          running = false;
          hostPausedResume = false;
          hostPausedAt = 0;
          sess.reloadWatchdogActive = false;
          $('sd-status').textContent = lowBalNow ? 'Stopped: Out of balance' : 'Stopped: Bet disabled / No button';
          break;
        }
        $('sd-status').textContent = `Waiting Bet button (${noRollCount}/15)...`;
        await bgSleep(1000);
        continue;
      }

      if (!(await ensureHostAliveBeforeBet())) break;
      if (cfg.syncUrl && (cfg.isRecovery || (sess.tier >= 2 && hasOtherOnlinePeers() && !Boolean(sess.waitingForB || sess.waitingLowLoss)))) {
        const tPre = cfg.syncUrl.startsWith('https://') ? 4000 : 2500;
        $('sd-status').textContent = 'Checking LAN Universal Deficit...';
        const snapPre = await gmJsonRetry(buildSyncStateUrl(cfg.syncUrl), 'GET', null, tPre, 2);
        const oldT = sess.tier;
        if (snapPre && snapPre.ok) applyUniversalSnapshot(snapPre, true);
        if (!running) break;
        if (oldT >= 2 && sess.tier === 1) {
          render();
          $('sd-status').textContent = 'Loss covered on LAN! Back to Tier 1.';
        }
      }
      const snapDef = latestSnap && latestSnap.ok ? (parseFloat(latestSnap.universal_deficit) || 0) : 0;
      const maxTD = Math.max(1, parseInt(cfg.maxTiers || '2', 10) || 2);
      const snapTierD = latestSnap && latestSnap.ok ? Math.min(maxTD, Math.max(1, parseInt(latestSnap.tier || '1', 10) || 1)) : 1;
      if (
        cfg.syncUrl && latestSnap && latestSnap.ok && (
          ((sess.tier | 0) < snapTierD && snapDef > 0) ||
          ((sess.tier | 0) >= 2 && snapDef <= 0)
        )
      ) {
        const oldT2 = sess.tier;
        applyUniversalSnapshot(latestSnap, true);
        if (!running) break;
        if (oldT2 >= 2 && sess.tier === 1) {
          render();
          $('sd-status').textContent = 'Loss covered on LAN! Back to Tier 1.';
        }
      }
      if (!isRouletteActive()) {
        const targetMult = effectivePayoutStr(cfg, sess.currentStep, Boolean(sess.waitingForB || sess.waitingLowLoss));
        const multInput = findMultiplierInput();
        if (multInput && (needsGameMult || String(multInput.value || '').trim() !== targetMult)) {
          setReactInput(multInput, targetMult);
          await bgSleep(80);
          needsGameMult = false;
        }
        checkAndApplySideTimeFlip(currentActiveSec(), Boolean(sess.waitingForB || sess.waitingLowLoss));
        const sModePre = normalizeSideMode(cfg.sideMode);
        if (sModePre !== 'off' || (parseInt(cfg.flipOnLosses || '0', 10) || 0) > 0) {
          await syncDiceRollSide(sess.rollSide === 'under' ? 'under' : 'over');
        }
      }
      if (isTimeLimitReached()) {
        stopForTimeLimit();
        break;
      }
      if (cfg.syncUrl && shouldEnterTier2GateWait() && hasOtherTier2GatePeers()) {
        commitActiveElapsed(true);
        running = false;
        sess.waitingGateResume = true;
        sess.reloadWatchdogActive = false;
        sess.autoResumeAfterReload = false;
        $('sd-status').textContent = 'WAIT-G: Waiting Tier 2 GATE<=70 peers...';
        saveState();
        refreshStartBtn();
        render();
        if (trackerMode) renderTracker();
        const bGw = captureLocalBalances();
        gmJson(buildSyncStateUrl(cfg.syncUrl, false, false, bGw), 'GET', null, 2000).then((sGw) => {
          if (sGw && sGw.ok) { applyUniversalSnapshot(sGw, !running); render(); }
        });
        break;
      }

      if (
        cfg.strategy === 'multi_series' &&
        cfg.syncUrl &&
        !isWaitBTriggerWinGateBlocked() &&
        latestSnap && latestSnap.ok && latestSnap.series_running
      ) {
        const curTDev = String(latestSnap.series_turn_device_id || '');
        if ((curTDev && curTDev !== deviceId) || (!curTDev && Boolean(cfg.minActiveEnabled))) {
          commitActiveElapsed(true);
          running = false;
          sess.waitingTurnResume = true;
          sess.seriesTurnSeq = Number(latestSnap.series_turn_seq) || 0;
          saveState();
          refreshStartBtn();
          $('sd-status').textContent = !curTDev
            ? `WAIT-T: Waiting Min Run (${cfg.minActiveDevices} eligible >70%)...`
            : "WAIT-T: Peer's turn in Series mode";
          render();
          if (trackerMode) renderTracker();
          break;
        }
      }

      roundInFlight = true;
      const gatedPre = ensureWaitBTriggerGate();
      const betStr = getNextBetStr();
      if (sess.waitingLowLoss) {
        $('sd-status').textContent = `Low-Loss ${Number(sess.entryLowLossStreak) || 0}/${lowLossTriggerCount(cfg, sess.tier)} — Low ${betStr} -> S1`;
      } else if (gatedPre) {
        const st = soloWinStatsForGate();
        $('sd-status').textContent = st.r < WAIT_B_TRIGGER_WARMUP_ROUNDS
          ? `Warmup ${st.r}/${WAIT_B_TRIGGER_WARMUP_ROUNDS} (${st.pct}%) — Low ${betStr}`
          : `Win% ${st.pct}% <= 70% (${st.w}/${st.r}) — Low ${betStr} -> S${sess.currentStep}`;
      }
      setReactInput(input, betStr);
      await bgSleep(70);
      if (!running) { roundInFlight = false; break; }
      for (let wBtn = 0; wBtn < 4 && btn.disabled && running; wBtn++) {
        await bgSleep(100);
      }
      if (!running) { roundInFlight = false; break; }

      const before = getLatestPillInfo();
      btn.click();

      let after = null;
      const deadline = Date.now() + 8000;
      while (running && Date.now() < deadline) {
        await bgSleep(100);
        const cur = getLatestPillInfo();
        if (cur && (!before || cur.sig !== before.sig)) {
          after = cur;
          break;
        }
      }
      if (!running) { roundInFlight = false; break; }
      if (!after) {
        roundInFlight = false;
        noRollCount += 1;
        cachedBetInput = null;
        cachedBetBtn = null;
        cachedPillsParent = null;
        lastFallbackPillScan = 0;
        const bNr = parseFloat(findLiveBalanceStr() || '');
        const sNr = parseFloat(betStr || '') || 0;
        const lowBalNr = Number.isFinite(bNr) && sNr > 0 && (bNr + 1e-12) < sNr;
        if (lowBalNr && noRollCount >= 3) {
          running = false;
          hostPausedResume = false;
          hostPausedAt = 0;
          sess.reloadWatchdogActive = false;
          $('sd-status').textContent = 'Stopped: Out of balance';
          break;
        }
        if (noRollCount >= 8) {
          if (!lowBalNr && !cfg.disableLoopOnReload) {
            commitActiveElapsed(true);
            sess.autoResumeAfterReload = true;
            saveState();
            armSameTabReloadResume();
            $('sd-status').textContent = 'Stake stalled (no roll) — reloading tab cleanly...';
            location.reload();
            return;
          }
          running = false;
          hostPausedResume = false;
          hostPausedAt = 0;
          sess.reloadWatchdogActive = false;
          $('sd-status').textContent = 'Stopped: Out of balance / No roll';
          break;
        }
        const coolMs = Math.min(5000, 1200 + noRollCount * 600);
        $('sd-status').textContent = `No roll (${noRollCount}/8) — cooling ${(coolMs / 1000).toFixed(1)}s...`;
        await bgSleep(coolMs);
        continue;
      }

      noRollCount = 0;
      const isLowLossRound = Boolean(sess.waitingLowLoss);
      const isScoutRound = Boolean(sess.waitingForB || isLowLossRound);
      const minStep = initialStepForStrategy(cfg.strategy, cfg.gameMode, cfg.enableStepZero, sess.tier, cfg.enableTier2StepZero);
      const played = isScoutRound ? minStep : Math.max(minStep, sess.currentStep | 0);
      const playedTier = isEffectiveTiered(cfg) ? Math.max(1, sess.tier | 0) : 1;
      const stake = parseFloat(betStr) || 0;
      const payoutStr = effectivePayoutStr(cfg, played, isScoutRound);
      const payout = parseFloat(payoutStr) || 1.3944;
      const dec = resolveDecimals(cfg.basePrice, cfg.precision);
      const maxTiers = Math.max(1, parseInt(cfg.maxTiers || '2', 10) || 2);
      let tier1FailLoss = 0;
      let deficitDelta = 0;
      let hitMaxTierStop = false;
      let enterHoldStop = false;
      let rotateTurnStop = false;
      let holdPostMax = false;
      let holdLossEv = 0;

      const streakReqB = requiredStreakBCount();
      recordAllOutcomeStreak(after.isWin, streakReqB);
      let gateWasActiveRound = false;
      if (isLowLossRound) {
        const llN = lowLossTriggerCount(cfg, sess.tier);
        sess.rounds += 1;
        sess.localRounds = (Number(sess.localRounds) || 0) + 1;
        if (after.isWin) {
          sess.wins += 1;
          sess.localWins = (Number(sess.localWins) || 0) + 1;
        } else {
          sess.losses += 1;
          sess.localLosses = (Number(sess.localLosses) || 0) + 1;
        }
        if (llN <= 0) {
          sess.waitingLowLoss = false;
          sess.entryLowLossStreak = 0;
          sess.entryLowConsecB = 0;
        } else if (cfg.strategy === 'multi_series' && !cfg.seriesWaitB) {
          // Series + Wait-B OFF: every direct Loss counts +1 & rotates turn; Win resets to 0 on same device
          sess.entryLowConsecB = 0;
          if (after.isWin) {
            sess.entryLowLossStreak = 0;
            $('sd-status').textContent = `Low WIN on ${betStr} — reset Low-Loss 0/${llN}`;
          } else {
            sess.entryLowLossStreak = (Number(sess.entryLowLossStreak) || 0) + 1;
            if (hasOtherOnlinePeers()) rotateTurnStop = true;
            if (sess.entryLowLossStreak >= llN) {
              sess.waitingLowLoss = false;
              sess.entryLowLossStreak = 0;
              armScout(0);
              $('sd-status').textContent = `Series Low-Loss ${llN}/${llN} hit! Real Bet -> Next device...`;
            } else {
              $('sd-status').textContent = `Series Low-Loss ${sess.entryLowLossStreak}/${llN} on ${betStr} -> rotating...`;
            }
          }
        } else if (after.isWin) {
          sess.entryLowConsecB = (Number(sess.entryLowConsecB) || 0) + 1;
          if (sess.entryLowConsecB >= 2) {
            sess.entryLowLossStreak = 0;
            $('sd-status').textContent = `Low BB (2x WIN) on ${betStr} — reset Low-Loss 0/${llN}`;
          } else {
            $('sd-status').textContent = `Low B on ${betStr} (armed) — Low-Loss ${Number(sess.entryLowLossStreak) || 0}/${llN}`;
          }
        } else {
          if ((Number(sess.entryLowConsecB) || 0) >= 1) {
            sess.entryLowLossStreak = (Number(sess.entryLowLossStreak) || 0) + 1;
            if (cfg.strategy === 'multi_series' && hasOtherOnlinePeers()) rotateTurnStop = true;
            if (sess.entryLowLossStreak >= llN) {
              sess.waitingLowLoss = false;
              sess.entryLowLossStreak = (cfg.strategy === 'multi_series') ? 0 : sess.entryLowLossStreak;
              armScout(1);
              $('sd-status').textContent = cfg.strategy === 'multi_series'
                ? `Series Low-Loss ${llN}/${llN} (B→A) hit! Wait-B -> Next device...`
                : `Low-Loss ${sess.entryLowLossStreak}/${llN} (B→A) hit! Waiting B -> Step 1...`;
            } else {
              $('sd-status').textContent = `Low-Loss ${sess.entryLowLossStreak}/${llN} (B→A) on ${betStr}...`;
            }
          } else {
            $('sd-status').textContent = `Low A on ${betStr} (wait B) — Low-Loss ${Number(sess.entryLowLossStreak) || 0}/${llN}`;
          }
          sess.entryLowConsecB = 0;
        }
        advanceSideOnRound(true);
        ensureWaitBTriggerGate();
      } else if (isScoutRound) {
        // Low Bet (e.g. 0.1): excluded from Profit/Deficit; counts solo W/L only while wait_b_trigger warmup/<=70% gate is active
        commitActiveElapsed(false);
        const gateWasActive = isWaitBTriggerWinGateBlocked();
        gateWasActiveRound = gateWasActive;
        if (gateWasActive) {
          sess.rounds += 1;
          sess.localRounds = (Number(sess.localRounds) || 0) + 1;
          if (after.isWin) {
            sess.wins += 1;
            sess.localWins = (Number(sess.localWins) || 0) + 1;
          } else {
            sess.losses += 1;
            sess.localLosses = (Number(sess.localLosses) || 0) + 1;
          }
        }
        if (after.isWin) {
          sess.scoutWinsRemaining = Math.max(0, (Number(sess.scoutWinsRemaining) || 1) - 1);
          if (sess.scoutWinsRemaining <= 0) {
            if (isWaitBTriggerWinGateBlocked()) {
              armScout(1);
              const st = soloWinStatsForGate();
              $('sd-status').textContent = st.r < WAIT_B_TRIGGER_WARMUP_ROUNDS
                ? `Warmup ${st.r}/${WAIT_B_TRIGGER_WARMUP_ROUNDS} (${st.pct}%) — Low B on ${betStr}...`
                : `Win% ${st.pct}% <= 70% (${st.w}/${st.r}) — B on ${betStr}, waiting >70%...`;
            } else {
              armScout(0);
              sess.aaLossStreak = 0;
              ensureWaitBTriggerGate();
              const hStepSc = holdStepForTier(cfg, sess.tier);
              if (
                hasOtherOnlinePeers() &&
                hStepSc > 0 &&
                !sess.waitingForB &&
                !sess.waitingLowLoss &&
                !isWaitBTriggerWinGateBlocked() &&
                (Number(sess.holdStreakLoss) || 0) > 0 &&
                (sess.currentStep | 0) >= hStepSc &&
                (sess.currentStep | 0) > (Number(sess.holdUnlockedStep) || 0)
              ) {
                enterHoldStop = true;
                holdPostMax = (sess.currentStep | 0) > effectiveMaxSteps(cfg, sess.tier);
                holdLossEv = sess.holdStreakLoss;
              }
              $('sd-status').textContent = enterHoldStop
                ? `WAIT-H: Guard cleared, hold before Step ${sess.currentStep} (Loss ${formatNum(holdLossEv, dec)})`
                : sess.waitingLowLoss
                ? `Win% > 70%! Resuming Low-Loss ${Number(sess.entryLowLossStreak) || 0}/${lowLossTriggerCount(cfg, sess.tier)}...`
                : `B (WIN) on ${betStr}! Firing Step ${sess.currentStep}...`;
            }
          } else {
            $('sd-status').textContent = `Scout B 1/${sess.scoutWinsTarget || 2} WIN — waiting next B...`;
          }
        } else {
          if (cfg.strategy === 'multi_series' && !cfg.seriesWaitB && !isWaitBTriggerWinGateBlocked()) {
            armScout(0);
            const stClear = soloWinStatsForGate();
            $('sd-status').textContent = `Eligible (${stClear.pct}% > 70%)! Firing Series Step ${sess.currentStep}...`;
          } else {
            sess.scoutWinsRemaining = Math.max(1, Number(sess.scoutWinsTarget) || 1);
            if (isWaitBTriggerWinGateBlocked()) {
              const st = soloWinStatsForGate();
              $('sd-status').textContent = st.r < WAIT_B_TRIGGER_WARMUP_ROUNDS
                ? `Warmup ${st.r}/${WAIT_B_TRIGGER_WARMUP_ROUNDS} (${st.pct}%) — Low A on ${betStr}...`
                : `Win% ${st.pct}% <= 70% (${st.w}/${st.r}) — Low A on ${betStr}...`;
            } else {
              $('sd-status').textContent = `Scout A on ${betStr} — resetting Wait-${(sess.scoutWinsTarget || 1) > 1 ? 'BB' : 'B'}`;
            }
          }
        }
        advanceSideOnRound(true);
        ensureWaitBTriggerGate();
        if (cfg.syncUrl && gateWasActive && !isWaitBTriggerWinGateBlocked() && (sess.tier | 0) >= 2 && cfg.tier2GateWait && !enterHoldStop) {
          const bGc = captureLocalBalances();
          const sGc = await gmJson(buildSyncStateUrl(cfg.syncUrl, true, false, bGc), 'GET', null, 2000);
          if (sGc && sGc.ok) applyUniversalSnapshot(sGc, false);
        }
      } else {
        updateRollingBrake(after.isWin);
        sess.rounds += 1;
        sess.localRounds = (Number(sess.localRounds) || 0) + 1;
        sess.stepHits[played] = (sess.stepHits[played] || 0) + 1;
        recordTierStepHit(playedTier, played);
        recordMaxStepHit(playedTier, played, betStr);

        if (after.isWin) {
          const winProfit = stake * Math.max(0, payout - 1);
          sess.wins += 1;
          sess.localWins = (Number(sess.localWins) || 0) + 1;
          sess.curLossStreak = 0;
          sess.aaLossStreak = 0;
          armScout(0);
          sess.sessionProfit += winProfit;
          sess.holdStreakLoss = 0;
          sess.holdUnlockedStep = 0;
          sess.localProfit = cleanFloat((Number(sess.localProfit) || 0) + winProfit);
          sess.localGoalProfit = cleanFloat((Number(sess.localGoalProfit) || 0) + winProfit);
          if (isEffectiveTiered(cfg)) {
            const hasPeersW = hasOtherOnlinePeers();
            if (sess.tier >= 2) {
              sess.recoveryDeficit = cleanFloat(Math.max(0, sess.recoveryDeficit - winProfit));
              deficitDelta = cleanFloat(-winProfit);
              armScout(0);
              if (sess.recoveryDeficit <= 0) { sess.tier = 1; sess.recoveryDeficit = 0; sess.tierLossAccum = 0; }
              sess.currentStep = initialStepForStrategy(cfg.strategy, cfg.gameMode, cfg.enableStepZero, sess.tier, cfg.enableTier2StepZero);
            } else {
              if (!hasPeersW && sess.recoveryDeficit > 0) {
                sess.recoveryDeficit = cleanFloat(Math.max(0, sess.recoveryDeficit - winProfit));
                deficitDelta = cleanFloat(-winProfit);
                sess.tierLossAccum = 0;
                if (sess.recoveryDeficit <= 0) { sess.tier = 1; sess.recoveryDeficit = 0; }
              } else {
                const netGain = Math.max(0, winProfit - sess.tierLossAccum);
                deficitDelta = cleanFloat(-netGain);
                sess.tierLossAccum = 0;
                if (sess.recoveryDeficit > 0) {
                  sess.recoveryDeficit = cleanFloat(Math.max(0, sess.recoveryDeficit - netGain));
                  if (sess.recoveryDeficit > 0 && maxTiers >= 2) sess.tier = 2;
                }
              }
              sess.currentStep = initialStepForStrategy(cfg.strategy, cfg.gameMode, cfg.enableStepZero, sess.tier, cfg.enableTier2StepZero);
              armScout(0);
            }
          } else if (cfg.strategy === 'fibonacci') sess.currentStep = Math.max(1, played - 2);
          else if (cfg.strategy === 'dalembert') sess.currentStep = Math.max(1, played - 1);
          else if (cfg.strategy === 'paroli') sess.currentStep = played >= cfg.maxSteps ? 1 : played + 1;
          else sess.currentStep = 1;
          if (!isTieredStrat(cfg.strategy)) {
            sess.recoveryDeficit = cleanFloat(Math.max(0, sess.recoveryDeficit - winProfit));
            deficitDelta = cleanFloat(-winProfit);
            sess.tierLossAccum = 0;
          }
          armLowLossEntry();
          ensureWaitBTriggerGate();
        } else {
          sess.losses += 1;
          sess.localLosses = (Number(sess.localLosses) || 0) + 1;
          sess.curLossStreak += 1;
          sess.longestLossStreak = Math.max(sess.longestLossStreak, sess.curLossStreak);
          const flipN = Math.max(0, parseInt(cfg.flipOnLosses || '0', 10) || 0);
          if (flipN > 0 && (sess.curLossStreak % flipN) === 0) {
            sess.rollSide = sess.rollSide === 'under' ? 'over' : 'under';
          }
          sess.sessionProfit -= stake;
          sess.localProfit = cleanFloat((Number(sess.localProfit) || 0) - stake);
          sess.localGoalProfit = cleanFloat((Number(sess.localGoalProfit) || 0) - stake);
          if (cfg.strategy === 'paroli') {
            sess.holdStreakLoss = 0;
            sess.holdUnlockedStep = 0;
          } else {
            sess.holdStreakLoss = cleanFloat((Number(sess.holdStreakLoss) || 0) + stake);
          }
          if (cfg.strategy === 'paroli') {
            sess.currentStep = 1;
            sess.recoveryDeficit = cleanFloat(sess.recoveryDeficit + stake);
            deficitDelta = cleanFloat(stake);
          } else if (isTieredStrat(cfg.strategy)) {
            const effMax = effectiveMaxSteps(cfg, sess.tier);
            const hasPeers = hasOtherOnlinePeers();
            let tierTransitioned = false;
            if (maxTiers <= 1) {
              sess.tierLossAccum = 0;
              sess.recoveryDeficit = cleanFloat(sess.recoveryDeficit + stake);
              deficitDelta = cleanFloat(stake);
              if (played >= effMax) {
                tier1FailLoss = stake;
                hitMaxTierStop = true;
                sess.holdStreakLoss = 0;
                sess.holdUnlockedStep = 0;
                sess.currentStep = initialStepForStrategy(cfg.strategy, cfg.gameMode, cfg.enableStepZero, 1, cfg.enableTier2StepZero);
              } else sess.currentStep = played + 1;
            } else if (sess.tier <= 1) {
              sess.tierLossAccum = cleanFloat(sess.tierLossAccum + stake);
              if (!hasPeers && sess.recoveryDeficit > 0) {
                sess.recoveryDeficit = cleanFloat(sess.recoveryDeficit + stake);
                deficitDelta = cleanFloat(stake);
                if (played >= effMax) {
                  tier1FailLoss = sess.tierLossAccum;
                  sess.tierLossAccum = 0;
                  if (sess.tier >= maxTiers) hitMaxTierStop = true;
                  else sess.tier += 1;
                  tierTransitioned = true;
                  sess.holdStreakLoss = 0;
                  sess.holdUnlockedStep = 0;
                  sess.currentStep = initialStepForStrategy(cfg.strategy, cfg.gameMode, cfg.enableStepZero, sess.tier, cfg.enableTier2StepZero);
                } else sess.currentStep = played + 1;
              } else if (played >= effMax) {
                const hStepPm = holdStepForTier(cfg, sess.tier);
                if (
                  hasPeers &&
                  hStepPm > effMax &&
                  (played + 1) >= hStepPm &&
                  (played + 1) > (Number(sess.holdUnlockedStep) || 0)
                ) {
                  holdPostMax = true;
                  sess.currentStep = played + 1;
                } else {
                  tier1FailLoss = sess.tierLossAccum;
                  deficitDelta = sess.tierLossAccum;
                  sess.recoveryDeficit = cleanFloat(sess.recoveryDeficit + sess.tierLossAccum);
                  sess.tierLossAccum = 0;
                  sess.holdStreakLoss = 0;
                  sess.holdUnlockedStep = 0;
                  if (sess.tier >= maxTiers || (hasPeers && cfg.strategy !== 'multi_series')) {
                    hitMaxTierStop = true;
                    sess.currentStep = initialStepForStrategy(cfg.strategy, cfg.gameMode, cfg.enableStepZero, 1, cfg.enableTier2StepZero);
                  } else {
                    sess.tier += 1;
                    tierTransitioned = true;
                    sess.currentStep = initialStepForStrategy(cfg.strategy, cfg.gameMode, cfg.enableStepZero, sess.tier, cfg.enableTier2StepZero);
                  }
                }
              } else sess.currentStep = played + 1;
            } else {
              sess.recoveryDeficit = cleanFloat(sess.recoveryDeficit + stake);
              deficitDelta = cleanFloat(stake);
              if (played >= effMax) {
                const hStepPm = holdStepForTier(cfg, sess.tier);
                if (
                  hasPeers &&
                  cfg.strategy !== 'multi_series' &&
                  hStepPm > effMax &&
                  (played + 1) >= hStepPm &&
                  (played + 1) > (Number(sess.holdUnlockedStep) || 0)
                ) {
                  holdPostMax = true;
                  sess.currentStep = played + 1;
                } else {
                  sess.holdStreakLoss = 0;
                  sess.holdUnlockedStep = 0;
                  if (sess.tier >= maxTiers || (hasPeers && cfg.strategy !== 'multi_series')) {
                    hitMaxTierStop = true;
                    sess.currentStep = initialStepForStrategy(cfg.strategy, cfg.gameMode, cfg.enableStepZero, sess.tier, cfg.enableTier2StepZero);
                  } else {
                    sess.tier += 1;
                    tierTransitioned = true;
                    sess.currentStep = initialStepForStrategy(cfg.strategy, cfg.gameMode, cfg.enableStepZero, sess.tier, cfg.enableTier2StepZero);
                  }
                }
              } else sess.currentStep = played + 1;
            }
            const hStep = holdStepForTier(cfg, sess.tier);
            if (
              hasPeers &&
              cfg.strategy !== 'multi_series' &&
              !hitMaxTierStop &&
              !tierTransitioned &&
              hStep > 0 &&
              (sess.currentStep | 0) > played &&
              (sess.currentStep | 0) >= hStep &&
              (sess.currentStep | 0) > (Number(sess.holdUnlockedStep) || 0) &&
              !isWaitBTriggerWinGateBlocked()
            ) {
              enterHoldStop = true;
              holdLossEv = sess.holdStreakLoss;
              armScout(0);
              sess.entryLowLossStreak = 0;
              sess.entryLowConsecB = 0;
              sess.waitingLowLoss = false;
            } else if (!hitMaxTierStop) {
              if (tierTransitioned && lowLossTriggerCount(cfg, sess.tier) > 0) {
                armLowLossEntry();
              } else {
                sess.entryLowLossStreak = 0;
                sess.entryLowConsecB = 0;
                sess.waitingLowLoss = false;
                armScout(requiredScoutAfterLoss());
              }
            }
            if (cfg.strategy === 'multi_series' && hasPeers && !hitMaxTierStop) {
              rotateTurnStop = true;
            }
          } else {
            if (played >= cfg.maxSteps) {
              sess.currentStep = 1;
              sess.holdStreakLoss = 0;
              sess.holdUnlockedStep = 0;
            } else {
              sess.currentStep = played + 1;
              const hStep = holdStepForTier(cfg, 1);
              if (
                hasOtherOnlinePeers() &&
                hStep > 0 &&
                (sess.currentStep | 0) >= hStep &&
                (sess.currentStep | 0) > (Number(sess.holdUnlockedStep) || 0) &&
                !isWaitBTriggerWinGateBlocked()
              ) {
                enterHoldStop = true;
                holdLossEv = sess.holdStreakLoss;
                armScout(0);
              }
            }
            if (cfg.strategy !== 'paroli') {
              sess.recoveryDeficit = cleanFloat(sess.recoveryDeficit + stake);
              deficitDelta = cleanFloat(stake);
            }
          }
          if (!hitMaxTierStop && !enterHoldStop && sess.winBrakeActive && !sess.waitingForB) {
            armScout(2);
          }
          if (!hitMaxTierStop && !enterHoldStop) {
            ensureWaitBTriggerGate();
          }
        }
        advanceSideOnRound(false);
      }

      const slSoloPre = parseFloat(cfg.stopLoss) || 0;
      const effT1AccPre = (sess.tier | 0) <= 1 ? (Number(sess.tierLossAccum) || 0) : 0;
      if (!isScoutRound && !cfg.syncUrl && slSoloPre > 0 && (sess.recoveryDeficit >= slSoloPre || (sess.recoveryDeficit + effT1AccPre) >= slSoloPre || -sess.sessionProfit >= slSoloPre)) {
        commitActiveElapsed(true);
        running = false;
        sess.waitingDeficitResume = false;
        sess.reloadWatchdogActive = false;
        sess.autoResumeAfterReload = false;
        $('sd-status').textContent = `STOP LOSS REACHED! (Def: ${formatNum(sess.recoveryDeficit, dec)})`;
        roundInFlight = false;
        saveState();
        render();
        if (trackerMode) renderTracker();
        break;
      }
      if (!cfg.syncUrl) {
        const defIgnSolo = parseFloat(cfg.deficitIgnore) || 0;
        if (defIgnSolo > 0 && sess.recoveryDeficit > 0 && sess.recoveryDeficit <= defIgnSolo && (after.isWin || hitMaxTierStop || (sess.tier | 0) >= 2)) {
          sess.recoveryDeficit = 0;
          sess.tier = 1;
          sess.tierLossAccum = 0;
          sess.holdStreakLoss = 0;
          sess.holdUnlockedStep = 0;
          sess.currentStep = initialStepForStrategy(cfg.strategy, cfg.gameMode, cfg.enableStepZero, 1, cfg.enableTier2StepZero);
          armScout(0);
          armLowLossEntry();
          ensureWaitBTriggerGate();
          hitMaxTierStop = false;
        }
      }
      if (hitMaxTierStop) {
        commitActiveElapsed(true);
        running = false;
        sess.reloadWatchdogActive = false;
        sess.autoResumeAfterReload = false;
        $('sd-status').textContent = `STOPPED: Max Tier ${sess.tier} Step ${effectiveMaxSteps(cfg, sess.tier)} hit!`;
      } else if (enterHoldStop) {
        commitActiveElapsed(true);
        running = false;
        sess.reloadWatchdogActive = false;
        sess.autoResumeAfterReload = false;
        $('sd-status').textContent = `WAIT-H: Hold before Step ${sess.currentStep} (Loss ${formatNum(holdLossEv, dec)})`;
      } else if (rotateTurnStop) {
        if (cfg.strategy === 'multi_series' && (isWaitBTriggerWinGateBlocked() || checkWaitBCycleReload())) {
          // Dropped <=70% or hit Cold@/MaxR on this loss: baton still rotates to next eligible peer, while this device runs Warmup/Gate in parallel
          sess.waitingTurnResume = false;
        } else {
          commitActiveElapsed(true);
          running = false;
          sess.waitingTurnResume = Boolean(cfg.syncUrl && cfg.strategy === 'multi_series' && hasOtherOnlinePeers());
          sess.reloadWatchdogActive = false;
          sess.autoResumeAfterReload = false;
          $('sd-status').textContent = `WAIT-T: 1 loss → rotate T${sess.tier} S${sess.currentStep}`;
        }
      }

      const becameEligibleSeries = Boolean(cfg.syncUrl && cfg.strategy === 'multi_series' && isScoutRound && gateWasActiveRound && !isWaitBTriggerWinGateBlocked());
      const cycReasonEv = checkWaitBCycleReload();
      let syncHandledStop = false;
      let eventStopReason = '';
      let eventClrSeq = Number(sess.lastDeficitClearedSeq) || 0;
      if (cfg.syncUrl && (!isScoutRound || enterHoldStop || becameEligibleSeries || (cfg.strategy === 'multi_series' && (isLowLossRound || (cycReasonEv && hasOtherOnlinePeers()))))) {
        const bEv = captureLocalBalances();
        const mEv = getLocalStepMeta();
        const rotateForCyc = Boolean(cycReasonEv && cfg.strategy === 'multi_series' && hasOtherOnlinePeers() && !isScoutRound && !hitMaxTierStop);
        const effRotateTurn = Boolean(rotateTurnStop || rotateForCyc);
        const evPayload = {
          room: cfg.syncRoom || 'default',
          device_id: deviceId,
          device_name: getDeviceDisplayName(),
          won: after.isWin,
          stake: isScoutRound ? '0' : betStr,
          payout: payoutStr,
          strategy: cfg.strategy,
          deficit_delta: String(deficitDelta),
          tier1_fail_loss: String(tier1FailLoss),
          tier_loss_accum: String(sess.tierLossAccum || 0),
          hit_max_tier: hitMaxTierStop,
          enter_hold: enterHoldStop,
          rotate_turn: effRotateTurn,
          series_became_eligible: becameEligibleSeries,
          series_ll_event: Boolean(cfg.strategy === 'multi_series' && isLowLossRound),
          series_wait_b: Boolean(cfg.seriesWaitB),
          post_max_hold: Boolean(holdPostMax),
          profit_skip: Boolean(isScoutRound),
          hold_loss: String(holdLossEv),
          balance: bEv.live,
          start_balance: bEv.start,
          is_host: false,
          is_recovery: Boolean(cfg.isRecovery),
          step: mEv.step,
          tier: mEv.tier,
          max_tiers: maxTiers,
          step_bet: mEv.step_bet,
          wait_b: mEv.wait_b,
          gate_state: cycReasonEv ? 'warm' : (getGateState() || 'run'),
          ll_info: getLowLossInfo(),
          max_step_tier: Number(sess.maxStepTier) || 0,
          max_step_num: Number(sess.maxStepNum) || 0,
          max_step_bet: String(sess.maxStepBet || ''),
          max_step_hits: Number(sess.maxStepHits) || 0,
          all_max_loss: Number(sess.allMaxLossStreak) || 0,
          all_cur_loss: Number(sess.allCurLossStreak) || 0,
          all_max_win: Number(sess.allMaxWinStreak) || 0,
          all_cur_win: Number(sess.allCurWinStreak) || 0,
          auto_switch_enabled: Boolean(cfg.autoSwitchEnabled),
          auto_switch_base: String(cfg.autoSwitchBase || '10'),
          auto_switch_steps: Number(cfg.autoSwitchSteps) || 2,
          played_step: played,
          played_tier: playedTier,
          base_price: cfg.basePrice,
          max_steps: cfg.maxSteps,
          profit_goal: cfg.profitGoal || '0',
          stop_loss: cfg.stopLoss || '0',
          deficit_ignore: cfg.deficitIgnore || '0',
          timer_limit: timerLimitSec(),
          timer_elapsed: timerLimitSec() > 0 ? Math.min(timerLimitSec(), timerElapsedSec(currentActiveSec(), running ? null : cfg.maxRunMinutes)) : 0,
          decimals: dec,
          action_id: makeActionId(),
          client_reset_seq: Math.max(0, Number(sess.syncResetSeq) || 0),
          dev_status: $('sd-status') ? String($('sd-status').textContent || '').trim().slice(0, 48) : '',
        };
        if (hitMaxTierStop || enterHoldStop || rotateTurnStop || becameEligibleSeries || cfg.strategy === 'multi_series' || cfg.isRecovery || (sess.tier >= 2 && hasOtherOnlinePeers())) {
          const critEv = Boolean(hitMaxTierStop || enterHoldStop || rotateTurnStop || becameEligibleSeries || cfg.strategy === 'multi_series');
          const snap = await gmJsonRetry(`${cfg.syncUrl}/sync/event`, 'POST', evPayload, 4000, critEv ? 3 : 2);
          if (snap && snap.ok) {
            syncErrStreak = 0;
            eventClrSeq = Number(snap.deficit_cleared_seq) || 0;
            eventStopReason = String(snap.stop_reason || '');
            const uDefEv = parseFloat(snap.universal_deficit) || 0;
            const aswEvSeq = Number(snap.auto_switch_seq) || 0;
            const aswEvChanged = aswEvSeq > (Number(sess.autoSwitchSeq) || 0);
            if (aswEvChanged) {
              sess.autoSwitchSeq = aswEvSeq;
              if (snap.host_config && typeof snap.host_config === 'object') applyHostConfig(snap.host_config);
              sess.goalCompleted = Boolean(snap.goal_completed);
              sess.lastGoalStr = cfg.profitGoal;
              sess.goalBaseline = snap.goal_baseline !== undefined ? (parseFloat(snap.goal_baseline) || 0) : sess.sessionProfit;
              resetToTier1Step1(1);
              sess.recoveryDeficit = 0;
              sess.waitingDeficitResume = false;
              sess.waitingHoldResume = false;
              sess.waitingGateResume = false;
              sess.waitingTurnResume = false;
              hitMaxTierStop = false;
              rotateTurnStop = false;
              running = true;
              if (cfg.strategy === 'multi_series' && snap.series_turn_device_id !== deviceId && (snap.series_turn_device_id || cfg.minActiveEnabled)) {
                sess.waitingTurnResume = true;
                sess.seriesTurnSeq = Number(snap.series_turn_seq) || 0;
                running = false;
                rotateTurnStop = true;
                $('sd-status').textContent = !snap.series_turn_device_id
                  ? `WAIT-T: AutoSw waiting Min Run (${cfg.minActiveDevices})`
                  : 'WAIT-T: AutoSw rotated turn';
              } else {
                $('sd-status').textContent = snap.auto_switch_active
                  ? `AutoSw ACTIVE → Base ${cfg.basePrice} / ${cfg.maxSteps}s (Goal ${snap.auto_switch_target || ''})`
                  : 'AutoSw COMPLETE — Restored Original Base & Steps!';
              }
            } else if (becameEligibleSeries) {
              const tDevElig = String(snap.series_turn_device_id || '');
              sess.seriesTurnSeq = Number(snap.series_turn_seq) || 0;
              if ((tDevElig && tDevElig !== deviceId) || (!tDevElig && cfg.minActiveEnabled)) {
                sess.waitingTurnResume = true;
                rotateTurnStop = true;
                running = false;
                commitActiveElapsed(true);
                $('sd-status').textContent = !tDevElig
                  ? `WAIT-T: Eligible (>70%) — waiting Min Run (${cfg.minActiveDevices})`
                  : 'WAIT-T: Eligible (>70%) — joined queue';
              } else {
                applySeriesTurnAssigned(
                  Number(snap.series_tier) || 1,
                  Number(snap.series_step),
                  String(snap.series_tier_loss_accum || '0'),
                  snap.series_ll_active,
                  Number(snap.series_ll_streak) || 0,
                  Number(snap.series_ll_consec_b) || 0
                );
                running = true;
                $('sd-status').textContent = `Eligible (>70%)! Firing Series T${sess.tier} S${sess.currentStep}...`;
              }
            } else if (rotateTurnStop) {
              if (isWaitBTriggerWinGateBlocked()) {
                rotateTurnStop = false;
                sess.waitingTurnResume = false;
                running = true;
                ensureWaitBTriggerGate();
                $('sd-status').textContent = `Win% <= 70% — Low spinning in parallel (baton → peer)`;
              } else {
                const tDevEv = String(snap.series_turn_device_id || '');
                if (cfg.strategy === 'multi_series' && snap.series_ll_active !== undefined) {
                  sess.entryLowLossStreak = Number(snap.series_ll_streak) || 0;
                  sess.entryLowConsecB = Number(snap.series_ll_consec_b) || 0;
                  sess.waitingLowLoss = Boolean(snap.series_ll_active) && lowLossTriggerCount(cfg, sess.tier) > 0;
                  if (!sess.waitingLowLoss && isLowLossRound) armScout(cfg.seriesWaitB ? 1 : 0);
                }
                if ((!tDevEv && !cfg.minActiveEnabled) || tDevEv === deviceId) {
                  rotateTurnStop = false;
                  running = true;
                } else {
                  sess.seriesTurnSeq = Number(snap.series_turn_seq) || 0;
                  sess.waitingTurnResume = true;
                  running = false;
                  if (!tDevEv) {
                    $('sd-status').textContent = `WAIT-T: Waiting Min Run (${cfg.minActiveDevices} eligible >70%)...`;
                  }
                }
              }
            } else if (hitMaxTierStop) {
              if (cfg.strategy === 'multi_series' && snap.series_ll_active !== undefined) {
                sess.entryLowLossStreak = Number(snap.series_ll_streak) || 0;
                sess.entryLowConsecB = Number(snap.series_ll_consec_b) || 0;
                sess.waitingLowLoss = Boolean(snap.series_ll_active) && lowLossTriggerCount(cfg, sess.tier) > 0;
              }
              // Anchor wait sequences BEFORE arming waitingDeficitResume & calling applyUniversalSnapshot
              sess.deficitWaitSeq = eventClrSeq;
              sess.deficitWakeSeq = Math.max(Number(sess.deficitWakeSeq) || 0, Number(snap.wake_seq) || 0);
              if (!eventStopReason && uDefEv > 0) {
                sess.waitingDeficitResume = true;
              }
            } else if (cfg.strategy === 'multi_series' && snap.series_ll_active !== undefined) {
              sess.entryLowLossStreak = Number(snap.series_ll_streak) || 0;
              sess.entryLowConsecB = Number(snap.series_ll_consec_b) || 0;
              const sLlNow = Boolean(snap.series_ll_active) && lowLossTriggerCount(cfg, sess.tier) > 0;
              sess.waitingLowLoss = sLlNow;
              if (sLlNow) armScout(0);
              else if (isLowLossRound) armScout(cfg.seriesWaitB ? 1 : 0);
            } else if (enterHoldStop) {
              if (!eventStopReason) sess.waitingHoldResume = true;
            } else if (cfg.isRecovery && !eventStopReason && uDefEv <= 0) {
              applyUniversalSnapshot(snap, true);
              enterRecWaitStandby('Universal Deficit = 0! Back to REC-WAIT standby');
              roundInFlight = false;
              break;
            }
          } else {
            syncErrStreak += 1;
            if (hitMaxTierStop) {
              sess.waitingDeficitResume = false;
              running = false;
              $('sd-status').textContent = `STOPPED: Max Tier ${sess.tier} (Sync offline — paused safely)`;
            } else if (syncErrStreak >= 6) {
              running = false;
              syncOnline = false;
              if (!sess.waitingDeficitResume && !sess.waitingHoldResume && !sess.waitingGateResume) {
                hostPausedResume = true;
                if (!hostPausedAt) hostPausedAt = Date.now();
              }
              if (rotateTurnStop && cfg.syncUrl && cfg.strategy === 'multi_series' && !isWaitBTriggerWinGateBlocked() && !checkWaitBCycleReload()) {
                sess.waitingTurnResume = true;
              }
              $('sd-status').textContent = 'WAIT-HOST: Reconnecting to live Host...';
            } else {
              if (rotateTurnStop && cfg.syncUrl && cfg.strategy === 'multi_series' && !isWaitBTriggerWinGateBlocked() && !checkWaitBCycleReload()) {
                sess.waitingTurnResume = true;
              }
              $('sd-status').textContent = `Sync retry (${syncErrStreak}/6) — continuing...`;
            }
          }
          if (snap && snap.ok) syncHandledStop = applyUniversalSnapshot(snap, true);
        } else {
          // Non-blocking in Tier 1 so Cloudflare/LAN latency never slows down bet cadence
          gmJson(`${cfg.syncUrl}/sync/event`, 'POST', evPayload, 2500).then((snap) => {
            if (snap && snap.ok) {
              syncErrStreak = 0;
              applyUniversalSnapshot(snap, !roundInFlight);
              render();
            } else if (cfg.syncUrl) {
              syncErrStreak += 1;
            }
          });
        }
      } else if (!cfg.syncUrl && cfg.autoSwitchEnabled) {
        if (hitMaxTierStop && (sess.tier | 0) >= 2 && !sess.soloAutoSwOrig) {
          const defGoal = formatNum(sess.recoveryDeficit, dec);
          sess.soloAutoSwOrig = { basePrice: cfg.basePrice, maxSteps: cfg.maxSteps, profitGoal: cfg.profitGoal, goalBaseline: sess.goalBaseline };
          cfg.basePrice = String(cfg.autoSwitchBase || '10');
          cfg.maxSteps = Math.max(1, parseInt(cfg.autoSwitchSteps || '2', 10) || 2);
          cfg.profitGoal = defGoal;
          if ($('sd-base')) $('sd-base').value = cfg.basePrice;
          if ($('sd-steps')) $('sd-steps').value = String(cfg.maxSteps);
          if ($('sd-goal')) $('sd-goal').value = cfg.profitGoal;
          sess.goalBaseline = sess.sessionProfit;
          sess.goalCompleted = false;
          sess.lastGoalStr = defGoal;
          sess.recoveryDeficit = 0;
          resetToTier1Step1(1);
          hitMaxTierStop = false;
          running = true;
          $('sd-status').textContent = `AutoSw ACTIVE → Base ${cfg.basePrice} / ${cfg.maxSteps}s (Goal ${defGoal})`;
        } else if (!isScoutRound && !hitMaxTierStop && sess.soloAutoSwOrig) {
          const gSw = parseFloat(cfg.profitGoal) || 0;
          if (gSw > 0 && sess.sessionProfit - sess.goalBaseline >= gSw) {
            const oSw = sess.soloAutoSwOrig;
            sess.soloAutoSwOrig = null;
            cfg.basePrice = String(oSw.basePrice || cfg.basePrice);
            cfg.maxSteps = Math.max(1, parseInt(oSw.maxSteps || '2', 10) || 2);
            cfg.profitGoal = String(oSw.profitGoal || '0');
            if ($('sd-base')) $('sd-base').value = cfg.basePrice;
            if ($('sd-steps')) $('sd-steps').value = String(cfg.maxSteps);
            if ($('sd-goal')) $('sd-goal').value = cfg.profitGoal;
            sess.goalBaseline = Number(oSw.goalBaseline) || 0;
            const origG = parseFloat(cfg.profitGoal) || 0;
            sess.goalCompleted = origG > 0 && (sess.sessionProfit - sess.goalBaseline) >= origG;
            sess.lastGoalStr = cfg.profitGoal;
            sess.recoveryDeficit = 0;
            resetToTier1Step1(1);
            $('sd-status').textContent = 'AutoSw COMPLETE — Restored Original Base & Steps!';
          }
        }
      }
      if (hitMaxTierStop && sess.waitingDeficitResume) {
        running = false;
        roundInFlight = false;
        $('sd-status').textContent = `STOPPED: Max Tier ${sess.tier} Step ${effectiveMaxSteps(cfg, sess.tier)} — WAIT-D standby`;
        saveState();
        render();
        if (trackerMode) renderTracker();
        break;
      }
      if (enterHoldStop || (rotateTurnStop && !cycReasonEv)) {
        roundInFlight = false;
        saveState();
        render();
        if (trackerMode) renderTracker();
        break;
      }
      if (!isScoutRound && !hitMaxTierStop && !enterHoldStop && (!cfg.syncUrl || !syncHandledStop)) {
        const trailStop = checkTrailingLock(dec);
        const goal = parseFloat(cfg.profitGoal) || 0;
        const sl = parseFloat(cfg.stopLoss) || 0;
        if (trailStop) {
          sess.waitingDeficitResume = false;
          sess.reloadWatchdogActive = false;
          running = false;
          $('sd-status').textContent = trailStop;
        } else if (goal > 0 && sess.sessionProfit - sess.goalBaseline >= goal) {
          sess.goalCompleted = true;
          sess.waitingDeficitResume = false;
          sess.reloadWatchdogActive = false;
          running = false;
          $('sd-status').textContent = 'PROFIT GOAL REACHED!';
        } else if (sl > 0 && (sess.recoveryDeficit >= sl || -sess.sessionProfit >= sl)) {
          sess.waitingDeficitResume = false;
          sess.reloadWatchdogActive = false;
          running = false;
          $('sd-status').textContent = `STOP LOSS REACHED! (Def: ${formatNum(sess.recoveryDeficit, dec)})`;
        }
      }
      roundInFlight = false;
      if (running && isTimeLimitReached()) {
        stopForTimeLimit();
        break;
      }
      saveState();
      render();
      if (!running) break;

      const cycReason = checkWaitBCycleReload();
      if (cycReason) {
        resetSoloKeepDeficit();
        saveState();
        render();
        $('sd-status').textContent = `${cycReason.replace(/\s*reloading\.{3}$/i, '')} in-place reset (no reload)!`;
      }

      if (!after.isWin && !isScoutRound && played > 0 && cfg.reloadAtStep > 0 && played === cfg.reloadAtStep) {
        commitActiveElapsed(true);
        sess.autoResumeAfterReload = !cfg.disableLoopOnReload;
        saveState();
        if (sess.autoResumeAfterReload) {
          armSameTabReloadResume();
        }
        $('sd-status').textContent = `Step ${played} lost — reloading page...`;
        location.reload();
        return;
      }

      const waitMs = Math.max(100, computeJitteredMs(cfg.interval, cfg.jitterPct) - (Date.now() - t0));
      await bgSleep(waitMs);
    }
    commitActiveElapsed(true);
    refreshStartBtn();
    saveState();
    render();
  }

  async function startLoop() {
    if (running || starting) return;
    syncInputs();
    if (isRouletteActive() && !isRoulettePage()) {
      $('sd-status').textContent = 'Roulette mode active — open Stake Roulette page!';
      return;
    }
    starting = true;
    reloadTimerToken += 1;
    lastAppliedStopReason = '';
    $('sd-start').textContent = '⏹ STOP';
    $('sd-start').style.background = '#dc2626';
    $('sd-status').textContent = 'Starting...';
    try {
      const bStart = captureLocalBalances();
      if (sess.goalCompleted || (sess.lastGoalStr && cfg.profitGoal !== sess.lastGoalStr)) {
        sess.goalBaseline = sess.sessionProfit;
        sess.goalCompleted = false;
        sess.peakGoalProfit = 0;
        sess.localGoalProfit = 0;
        const freshBal = findLiveBalanceStr();
        if (freshBal) {
          sess.startBalance = freshBal;
          sess.liveBalance = freshBal;
        }
      }
      sess.lastGoalStr = cfg.profitGoal;
      prepareTimerForRun(cfg.maxRunMinutes);
      running = true;
      sess.recArmed = false;
      reloadWaitActive = false;
      sess.waitingDeficitResume = false;
      sess.reloadWatchdogActive = !cfg.disableLoopOnReload;
      saveState();
      needsGameMult = true;
      runStartedAt = Date.now();
      $('sd-start').textContent = '⏹ STOP';
      $('sd-start').style.background = '#dc2626';
      $('sd-status').textContent = 'Running...';
      if (cfg.syncUrl) {
        syncEpoch += 1;
        const startEp = syncEpoch;
        gmJsonRetry(`${cfg.syncUrl}/sync/prepare`, 'POST', { room: cfg.syncRoom || 'default', profit_goal: cfg.profitGoal || '0', action_id: makeActionId() }, 4000, 3)
          .then(() => gmJsonRetry(buildSyncStateUrl(cfg.syncUrl, true, false, bStart), 'GET', null, 3500, 2))
          .then((snap0) => {
            if (startEp === syncEpoch && snap0 && snap0.ok) {
              applyUniversalSnapshot(snap0, !roundInFlight);
              render();
            }
          });
      }
      loop().catch((err) => {
        running = false;
        roundInFlight = false;
        commitActiveElapsed(true);
        refreshStartBtn();
        saveState();
        render();
        const msg = err && err.message ? String(err.message) : String(err || 'Loop error');
        $('sd-status').textContent = `Loop error: ${msg.slice(0, 60)}`;
      });
    } finally {
      starting = false;
    }
  }

  async function runSingleManualBet(manualBet, manualMult) {
    if (running || starting || roundInFlight || manualBusy) return;
    const mBet = String(manualBet || '').trim();
    const mMult = String(manualMult || cfg.gameMult || '1.3944').trim();
    const stake = parseFloat(mBet) || 0;
    const payout = parseFloat(mMult) || 1.3944;
    if (!mBet || stake <= 0 || payout < 1) return;

    manualBusy = true;
    roundInFlight = true;
    try {
      const inp = findBetInput();
      const multInp = findMultiplierInput();
      const btn = findBetButton();
      if (!inp || !btn || btn.disabled) {
        $('sd-status').textContent = `Manual Bet (${mBet}) skipped — Bet UI not ready`;
        return;
      }
      $('sd-status').textContent = `Manual Sync: setting ${mMult}x -> ${mBet}...`;
      if (multInp && String(multInp.value || '').trim() !== mMult) {
        setReactInput(multInp, mMult);
        needsGameMult = true;
        await bgSleep(80);
      }
      setReactInput(inp, mBet);
      await bgSleep(70);

      const before = getLatestPillInfo();
      btn.click();

      let after = null;
      const deadline = Date.now() + 4500;
      while (Date.now() < deadline) {
        await bgSleep(80);
        const cur = getLatestPillInfo();
        if (cur && (!before || cur.sig !== before.sig)) {
          after = cur;
          break;
        }
      }
      if (!after) {
        $('sd-status').textContent = `Manual Bet (${mBet}): No roll detected`;
        return;
      }

      const dec = resolveDecimals(mBet, cfg.precision);
      const delta = after.isWin ? stake * Math.max(0, payout - 1) : -stake;
      sess.rounds += 1;
      sess.localRounds = (Number(sess.localRounds) || 0) + 1;
      if (after.isWin) {
        sess.wins += 1;
        sess.localWins = (Number(sess.localWins) || 0) + 1;
        sess.curLossStreak = 0;
      } else {
        sess.losses += 1;
        sess.localLosses = (Number(sess.localLosses) || 0) + 1;
        sess.curLossStreak += 1;
        sess.longestLossStreak = Math.max(sess.longestLossStreak, sess.curLossStreak);
      }
      sess.sessionProfit += delta;
      sess.localProfit = cleanFloat((Number(sess.localProfit) || 0) + delta);
      sess.localGoalProfit = cleanFloat((Number(sess.localGoalProfit) || 0) + delta);

      if (cfg.syncUrl) {
        const bEv = captureLocalBalances();
        const mEv = getLocalStepMeta();
        const evMan = {
          room: cfg.syncRoom || 'default',
          device_id: deviceId,
          device_name: getDeviceDisplayName(),
          won: after.isWin,
          stake: mBet,
          payout: mMult,
          strategy: cfg.strategy,
          deficit_delta: '0',
          tier1_fail_loss: '0',
          hit_max_tier: false,
          balance: bEv.live,
          start_balance: bEv.start,
          is_host: false,
          step: mEv.step,
          tier: mEv.tier,
          is_manual: true,
          step_bet: mEv.step_bet,
          wait_b: mEv.wait_b,
          profit_goal: cfg.profitGoal || '0',
          stop_loss: cfg.stopLoss || '0',
          timer_limit: timerLimitSec(),
          timer_elapsed: timerLimitSec() > 0 ? Math.min(timerLimitSec(), timerElapsedSec(currentActiveSec(), running ? null : cfg.maxRunMinutes)) : 0,
          decimals: dec,
          action_id: makeActionId(),
          client_reset_seq: Math.max(0, Number(sess.syncResetSeq) || 0),
          dev_status: $('sd-status') ? String($('sd-status').textContent || '').trim().slice(0, 48) : '',
        };
        const snap = await gmJsonRetry(`${cfg.syncUrl}/sync/event`, 'POST', evMan, 4000, 2);
        applyUniversalSnapshot(snap, true);
      }
      saveState();
      render();
      $('sd-status').textContent = `Manual ${after.isWin ? 'WIN' : 'LOSS'}: ${mBet} @ ${mMult}x`;
    } finally {
      roundInFlight = false;
      manualBusy = false;
    }
  }

  $('sd-start').onclick = () => {
    reloadTimerToken += 1;
    if (running || hostPausedResume) {
      running = false;
      hostPausedResume = false;
      hostPausedAt = 0;
      syncEpoch += 1;
      sess.autoResumeAfterReload = false;
      sess.waitingDeficitResume = false;
      sess.recArmed = false;
      sess.reloadWatchdogActive = false;
      sess.rScoutActive = false;
      refreshStartBtn();
      $('sd-status').textContent = 'Stopped';
      saveState();
      if (trackerMode) renderTracker();
      if (cfg.syncUrl) {
        const bStop = captureLocalBalances();
        gmJsonRetry(buildSyncStateUrl(cfg.syncUrl, false, false, bStop), 'GET', null, 3000, 2);
      }
      return;
    }
    if (cfg.isRecovery && sess.recArmed && !sess.waitingDeficitResume) {
      syncEpoch += 1;
      sess.recArmed = false;
      sess.autoResumeAfterReload = false;
      refreshStartBtn();
      $('sd-status').textContent = 'Recovery Standby stopped';
      saveState();
      if (trackerMode) renderTracker();
      if (cfg.syncUrl) {
        const bStop = captureLocalBalances();
        gmJsonRetry(buildSyncStateUrl(cfg.syncUrl, false, false, bStop), 'GET', null, 3000, 2);
      }
      return;
    }
    if (cfg.isRecovery) {
      sess.recArmed = true;
      const curDef = (syncOnline && latestSnap && latestSnap.ok)
        ? (parseFloat(latestSnap.universal_deficit) || 0)
        : (Number(sess.recoveryDeficit) || 0);
      if (curDef <= 0) {
        enterRecWaitStandby('Recovery Standby — waiting Deficit > 0');
        return;
      }
      sess.recoveryDeficit = curDef;
      enterTier2FromDeficit();
    }
    if (
      cfg.strategy === 'multi_series' &&
      cfg.syncUrl &&
      syncOnline &&
      latestSnap && latestSnap.ok && latestSnap.series_running &&
      !isWaitBTriggerWinGateBlocked()
    ) {
      const tMan = String(latestSnap.series_turn_device_id || '');
      if ((tMan && tMan !== deviceId) || (!tMan && Boolean(cfg.minActiveEnabled))) {
        sess.waitingTurnResume = true;
        sess.seriesTurnSeq = Number(latestSnap.series_turn_seq) || 0;
        refreshStartBtn();
        $('sd-status').textContent = !tMan
          ? `WAIT-T: Waiting Min Run (${cfg.minActiveDevices} eligible >70%)...`
          : "WAIT-T: Peer's turn in Series mode";
        saveState();
        if (trackerMode) renderTracker();
        return;
      }
    }
    startLoop();
  };

  async function ensureHostAliveBeforeBet() {
    if (!cfg.syncUrl) return true;
    if (syncOnline && syncErrStreak < 6) return true;
    const tPing = cfg.syncUrl.startsWith('https://') ? 4500 : 3000;
    const ping = await gmJsonRetry(buildSyncStateUrl(cfg.syncUrl, running, sess.waitingDeficitResume, captureLocalBalances()), 'GET', null, tPing, 3);
    if (ping && ping.ok) {
      applyUniversalSnapshot(ping, true);
      return Boolean(running);
    }
    const okRe = await tryAutoReconnectSync();
    if (okRe) return Boolean(running);
    running = false;
    syncOnline = false;
    if (!sess.waitingDeficitResume && !sess.waitingHoldResume && !sess.waitingGateResume && !sess.waitingTurnResume) {
      hostPausedResume = true;
      if (!hostPausedAt) hostPausedAt = Date.now();
    }
    sess.reloadWatchdogActive = false;
    commitActiveElapsed(true);
    refreshStartBtn();
    $('sd-status').textContent = 'WAIT-HOST: Reconnecting to live Host...';
    saveState();
    render();
    if (trackerMode) renderTracker();
    return false;
  }

  async function tryAutoReconnectSync() {
    if (syncReconnecting || !cfg.syncUrl) return false;
    syncReconnecting = true;
    try {
      const rm = String(cfg.syncRoom || 'default').trim() || 'default';
      const bPoll = captureLocalBalances();
      let ownKeyErrSnap = null;
      const curClean = cleanSyncBase(cfg.syncUrl);
      const tried = [];
      const curCands = [];
      if (curClean) {
        curCands.push(curClean);
        try {
          const uObj = new URL(curClean);
          if (uObj.port && uObj.hostname !== '127.0.0.1' && uObj.hostname !== 'localhost') {
            curCands.push(`http://127.0.0.1:${uObj.port}`);
          }
        } catch {}
      }
      // First retry configured Host URL and its exact same-port 127.0.0.1 alias
      for (const ownCand of curCands) {
        if (!ownCand || tried.includes(ownCand)) continue;
        tried.push(ownCand);
        const spCur = await gmJson(buildSyncStateUrl(ownCand, running, sess.waitingDeficitResume, bPoll), 'GET', null, ownCand.startsWith('https://') ? 4500 : 2800);
        if (spCur && spCur.ok) {
          cfg.syncUrl = ownCand;
          saveState();
          applyUniversalSnapshot(spCur, !running);
          render();
          return true;
        }
        if (spCur && String(spCur.error || '').includes('Wrong room key') && !ownKeyErrSnap) ownKeyErrSnap = spCur;
      }
      const [lanUrlRaw, pubUrl] = await Promise.all([discoverLanUrl(rm), discoverPublicUrl(rm)]);
      const candUrls = [cleanSyncBase(lanUrlRaw), cleanSyncBase(pubUrl), DEFAULT_SYNC_URL];
      for (const p of [18765, 18767, 18769, 18771, 18773, 18775]) {
        candUrls.push(`http://127.0.0.1:${p}`);
      }
      for (const cand of candUrls) {
        if (!cand || tried.includes(cand)) continue;
        tried.push(cand);
        const tOut = cand.startsWith('https://') ? 4500 : (cand.includes('127.0.0.1') ? 2000 : 2400);
        const sp = await gmJson(buildSyncStateUrl(cand, running, sess.waitingDeficitResume, bPoll), 'GET', null, tOut);
        if (sp && sp.ok) {
          cfg.syncUrl = cand;
          saveState();
          applyUniversalSnapshot(sp, !running);
          render();
          return true;
        }
      }
      // Only raise Wrong Room Key if our OWN configured Host returned it (never from probing another Host port)
      if (ownKeyErrSnap) applyUniversalSnapshot(ownKeyErrSnap, false);
      return false;
    } finally {
      syncReconnecting = false;
    }
  }

  setInterval(() => {
    if (!running) {
      if (trackerMode && syncSessionElapsed > 0) renderTracker();
      return;
    }
    if (!roundInFlight && isTimeLimitReached()) {
      stopForTimeLimit();
      return;
    }
    render();
    if (trackerMode && syncSessionElapsed > 0) renderTracker();
  }, 1000);
  // Unthrottled Web Worker polling loop so background Chrome tabs / Desktop-2 WAIT-T peers wake reliably
  (async function bgSyncLoop() {
    while (true) {
      const fastSeries = Boolean(cfg.strategy === 'multi_series' && sess.waitingTurnResume && !running);
      await bgSleep(fastSeries || hostPausedResume ? 650 : 1500);
      if (!cfg.syncUrl || syncPollBusy || roundInFlight || starting || manualBusy) continue;
      syncPollBusy = true;
      const pollEpoch = syncEpoch;
      try {
        const tOut = cfg.syncUrl.startsWith('https://') ? 5500 : 3000;
        const bPoll = captureLocalBalances();
        const snap = await gmJson(buildSyncStateUrl(cfg.syncUrl, running, sess.waitingDeficitResume, bPoll), 'GET', null, tOut);
        if (pollEpoch !== syncEpoch) continue;
        // While running, background poller checks stop_reason & device badge only; loop() mutates tier/step sequentially
        if (applyUniversalSnapshot(snap, !running && !roundInFlight)) {
          render();
          publishPresetToHub();
          if (hostPausedResume && !running && !starting && !roundInFlight && !sess.recArmed) {
            if (snap.stop_reason) {
              hostPausedResume = false;
              hostPausedAt = 0;
            } else {
              hostPausedResume = false;
              hostPausedAt = 0;
              const turnDevRec = String(snap.series_turn_device_id || '');
              if (cfg.strategy === 'multi_series' && snap.series_running && !isWaitBTriggerWinGateBlocked() && ((turnDevRec && turnDevRec !== deviceId) || (!turnDevRec && Boolean(cfg.minActiveEnabled)))) {
                sess.waitingTurnResume = true;
                sess.seriesTurnSeq = Number(snap.series_turn_seq) || 0;
                refreshStartBtn();
                $('sd-status').textContent = 'WAIT-T: Turn rotated to peer';
                saveState();
                if (trackerMode) renderTracker();
              } else {
                startLoop().catch(() => {});
              }
            }
          }
        } else if (syncErrStreak >= 8 && (!snap || !String(snap.error || '').includes('Wrong room key'))) {
          const okRec = await tryAutoReconnectSync();
          if (!okRec && (running || hostPausedResume) && !roundInFlight && cfg.syncUrl) {
            if (!hostPausedAt) hostPausedAt = Date.now();
            const hostStillSeen = hasLiveHostProof() || (Date.now() - hostPausedAt) <= 120000;
            if (hostStillSeen) {
              if (running) {
                running = false;
                commitActiveElapsed(true);
                refreshStartBtn();
              }
              hostPausedResume = true;
              $('sd-status').textContent = 'WAIT-HOST: Reconnecting to live Host...';
              saveState();
              render();
              if (trackerMode) renderTracker();
            } else {
              running = false;
              hostPausedResume = false;
              hostPausedAt = 0;
              sess.waitingTurnResume = false;
              sess.waitingHoldResume = false;
              sess.waitingGateResume = false;
              sess.autoResumeAfterReload = false;
              sess.reloadWatchdogActive = false;
              commitActiveElapsed(true);
              refreshStartBtn();
              $('sd-status').textContent = 'STOPPED: Host disconnected — paused safely';
              saveState();
              render();
              if (trackerMode) renderTracker();
            }
          }
        }
      } finally {
        syncPollBusy = false;
      }
    }
  })();

  // Never auto-start or auto-reload duplicated/manual tabs (explicit user, live Host START, or single-use same-tab reload token only)
  if (sess.autoResumeAfterReload && isIntentionalSameTabReload) {
    sess.autoResumeAfterReload = false;
    saveState();
    setTimeout(() => {
      if (!running && !sess.waitingTurnResume && !sess.waitingHoldResume && !sess.waitingGateResume && !sess.waitingDeficitResume) {
        startLoop().catch(() => {});
      }
    }, 900);
  }
  setTimeout(() => checkScriptUpdate(true), 1500);
  setActiveTab(activeTab);
  refreshStartBtn();
  if (isRecWaitState()) {
    $('sd-status').textContent = 'Recovery Standby — waiting Deficit > 0';
  }
})();
