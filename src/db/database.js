// Hybrid Local + Encrypted Cloud Persistence Layer
// - PC (127.0.0.1:8765): IndexedDB + Automatic Disk File (data/finanzas-datos.json) + Encrypted Cloud Sync
// - iPhone 17 Pro (HTTPS PWA): IndexedDB + Encrypted Cloud Sync + Offline Queue (zero data loss)

import { uid } from '../domain/formatters.js';
import {
  fetchAllIsinNavHistory,
  computeAutoNavSnapshotsToUpsert,
} from '../domain/isinNavService.js';
import {
  getCloudConfig,
  consumeUrlConnectionHash,
  pullEncryptedCloudState,
  pushEncryptedCloudState,
  mergeFinancialPayloads,
  setCloudDirty,
  isCloudDirty,
} from './cloudSync.js';

const DB_NAME = 'FinanzasPersonalesDB';
const DB_VERSION = 1;

export const DEFAULT_SETTINGS = {
  theme: 'dark',
  privacyMode: false,
  targets: {
    needs: 50,
    wants: 30,
    savings: 10,
    investment: 10,
  },
  initialLiquidSavings: 0,
  cashBalanceAdjustment: 0,
  emergencyFundGoal: 2000,
  periodConfig: {
    defaultMode: 'paycheck', // 'paycheck' | 'fixed_day' | 'custom' | 'month'
    fixedStartDay: 21,
    customStart: '',
    customEnd: '',
    cycleLengthDays: 30,
  },
  quickShortcuts: [
    { id: 'qs_desayuno', label: '☕ Desayuno', kind: 'expense', block: 'wants', categoryId: 'cat_ocio', concept: 'DESAYUNO', defaultAmount: '' },
    { id: 'qs_gasolina', label: '⛽ Gasolina', kind: 'expense', block: 'needs', categoryId: 'cat_transporte', concept: 'GASOLINA', defaultAmount: '' },
    { id: 'qs_super', label: '🛒 Súper', kind: 'expense', block: 'needs', categoryId: 'cat_alimentacion', concept: 'SUPERMERCADO', defaultAmount: '' },
    { id: 'qs_farmacia', label: '💊 Farmacia', kind: 'expense', block: 'needs', categoryId: 'cat_salud', concept: 'MEDICAMENTOS', defaultAmount: '' },
  ],
  recurringTemplates: [
    { id: 'rec_netflix', concept: 'NETFLIX', kind: 'expense', block: 'wants', categoryId: 'cat_suscripciones', amount: 14.99, dayOfMonth: 21 },
    { id: 'rec_gemini', concept: 'IA GEMINI', kind: 'expense', block: 'wants', categoryId: 'cat_suscripciones', amount: 5.49, dayOfMonth: 11 },
  ],
  lastBackupAt: null,
  settingsUpdatedAt: 0,
  deletedRecords: {},
};

export const DEFAULT_CATEGORIES = [
  { id: 'cat_vivienda', name: 'Vivienda y Alquiler', block: 'needs', color: '#3b82f6', order: 1, active: true },
  { id: 'cat_suministros', name: 'Suministros e Internet', block: 'needs', color: '#0ea5e9', order: 2, active: true },
  { id: 'cat_alimentacion', name: 'Alimentación y Supermercado', block: 'needs', color: '#06b6d4', order: 3, active: true },
  { id: 'cat_transporte', name: 'Transporte y Combustible', block: 'needs', color: '#6366f1', order: 4, active: true },
  { id: 'cat_salud', name: 'Salud y Farmacia', block: 'needs', color: '#14b8a6', order: 5, active: true },
  { id: 'cat_seguros', name: 'Seguros e Impuestos', block: 'needs', color: '#64748b', order: 6, active: true },

  { id: 'cat_ocio', name: 'Ocio y Restaurantes', block: 'wants', color: '#f59e0b', order: 10, active: true },
  { id: 'cat_compras', name: 'Compras y Ropa', block: 'wants', color: '#ec4899', order: 11, active: true },
  { id: 'cat_suscripciones', name: 'Suscripciones Digitales', block: 'wants', color: '#a855f7', order: 12, active: true },
  { id: 'cat_viajes', name: 'Viajes y Escapadas', block: 'wants', color: '#f97316', order: 13, active: true },
  { id: 'cat_deporte', name: 'Deporte y Hobbies', block: 'wants', color: '#eab308', order: 14, active: true },
  { id: 'cat_regalos', name: 'Regalos y Otros Deseos', block: 'wants', color: '#fb7185', order: 15, active: true },

  { id: 'cat_colchon', name: 'Colchón / Fondo de Emergencia', block: 'savings', color: '#10b981', order: 20, active: true },
  { id: 'cat_remunerada', name: 'Cuenta Remunerada', block: 'savings', color: '#34d399', order: 21, active: true },
  { id: 'cat_ahorro_obj', name: 'Ahorro Objetivos Corto Plazo', block: 'savings', color: '#059669', order: 22, active: true },

  { id: 'cat_fondos', name: 'Aportación Fondos Indexados', block: 'investment', color: '#8b5cf6', order: 30, active: true },
  { id: 'cat_inv_extra', name: 'Inversión Extraordinaria', block: 'investment', color: '#7c3aed', order: 31, active: true },
];

const STORES = [
  'settings',
  'categories',
  'transactions',
  'funds',
  'snapshots',
  'snapshotItems',
  'annualSummaries',
];

let dbPromise = null;
let initialBootDone = false;
let cloudSyncInFlight = false;
let cloudPushTimer = null;
let autoNavSyncInFlight = false;
let lastAutoNavCheckMs = 0;
let cachedIsinNavFeed = { byIsin: {}, feedUpdatedAt: null, checkedAt: null };
const listeners = new Set();

export function getLastIsinNavFeed() {
  return cachedIsinNavFeed;
}

export function isLocalPCServer() {
  if (typeof location === 'undefined') return false;
  return (
    (location.protocol === 'http:' || location.protocol === 'https:') &&
    (location.hostname === '127.0.0.1' || location.hostname === 'localhost')
  );
}

let autoSaveStatus = {
  mode: 'checking', // 'cloud+disk' | 'cloud' | 'disk' | 'indexeddb' | 'saving' | 'offline-queued'
  savedAt: null,
  cloudConnected: false,
  error: null,
};

export function getAutoSaveStatus() {
  return autoSaveStatus;
}

export function subscribeDB(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function notifyDB() {
  for (const fn of listeners) {
    try { fn(); } catch (_) { /* ignore */ }
  }
}

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains('settings')) {
        db.createObjectStore('settings', { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains('categories')) {
        const s = db.createObjectStore('categories', { keyPath: 'id' });
        s.createIndex('block', 'block', { unique: false });
      }
      if (!db.objectStoreNames.contains('transactions')) {
        const s = db.createObjectStore('transactions', { keyPath: 'id' });
        s.createIndex('date', 'date', { unique: false });
        s.createIndex('kind', 'kind', { unique: false });
      }
      if (!db.objectStoreNames.contains('funds')) {
        const s = db.createObjectStore('funds', { keyPath: 'id' });
        s.createIndex('isin', 'isin', { unique: false });
      }
      if (!db.objectStoreNames.contains('snapshots')) {
        const s = db.createObjectStore('snapshots', { keyPath: 'id' });
        s.createIndex('date', 'date', { unique: false });
      }
      if (!db.objectStoreNames.contains('snapshotItems')) {
        const s = db.createObjectStore('snapshotItems', { keyPath: 'id' });
        s.createIndex('snapshotId', 'snapshotId', { unique: false });
        s.createIndex('fundId', 'fundId', { unique: false });
      }
      if (!db.objectStoreNames.contains('annualSummaries')) {
        const s = db.createObjectStore('annualSummaries', { keyPath: 'id' });
        s.createIndex('year', 'year', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function txRun(storeNames, mode, callback) {
  return openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const names = Array.isArray(storeNames) ? storeNames : [storeNames];
        const tx = db.transaction(names, mode);
        const stores = {};
        for (const n of names) stores[n] = tx.objectStore(n);
        let result;
        try {
          result = callback(stores, tx);
        } catch (err) {
          reject(err);
          return;
        }
        tx.oncomplete = () => resolve(result);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error || new Error('Transacción cancelada'));
      })
  );
}

function reqToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function readRawIndexedDB() {
  const db = await openDB();
  const tx = db.transaction(STORES, 'readonly');
  const raw = {};
  await Promise.all(
    STORES.map(async (name) => {
      raw[name] = await reqToPromise(tx.objectStore(name).getAll());
    })
  );
  return raw;
}

async function writePayloadToIndexedDB(payload) {
  await txRun(STORES, 'readwrite', (s) => {
    for (const name of STORES) s[name].clear();
    if (payload.settings && typeof payload.settings === 'object') {
      for (const [key, value] of Object.entries(payload.settings)) {
        s.settings.put({ key, value });
      }
    }
    for (const cat of payload.categories || []) s.categories.put(cat);
    for (const tx of payload.transactions || []) s.transactions.put(tx);
    for (const f of payload.funds || []) s.funds.put(f);
    for (const sn of payload.snapshots || []) s.snapshots.put(sn);
    for (const si of payload.snapshotItems || []) s.snapshotItems.put(si);
    for (const an of payload.annualSummaries || []) s.annualSummaries.put(an);
  });
}

function formatStateFromRaw(raw) {
  const settings = { ...DEFAULT_SETTINGS };
  for (const entry of raw.settings) {
    settings[entry.key] = entry.value;
  }
  settings.targets = { ...DEFAULT_SETTINGS.targets, ...(settings.targets || {}) };
  settings.periodConfig = { ...DEFAULT_SETTINGS.periodConfig, ...(settings.periodConfig || {}) };
  settings.deletedRecords = { ...(settings.deletedRecords || {}) };

  const categories = raw.categories.slice().sort((a, b) => (a.order || 0) - (b.order || 0));
  const transactions = raw.transactions.slice().sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    return (b.createdAt || 0) - (a.createdAt || 0);
  });
  const funds = raw.funds.slice().sort((a, b) => (a.order || 0) - (b.order || 0));
  const snapshots = raw.snapshots.slice().sort((a, b) => a.date.localeCompare(b.date));
  const snapshotItems = raw.snapshotItems;
  const annualSummaries = raw.annualSummaries.slice().sort((a, b) => {
    if (a.fundName !== b.fundName) return (a.order || 0) - (b.order || 0);
    return a.year - b.year;
  });

  return {
    settings,
    categories,
    transactions,
    funds,
    snapshots,
    snapshotItems,
    annualSummaries,
  };
}

export async function getCurrentFullPayload() {
  const raw = await readRawIndexedDB();
  const state = formatStateFromRaw(raw);
  return {
    app: 'FinanzasPersonales503020',
    version: 1,
    exportedAt: new Date().toISOString(),
    ...state,
  };
}

async function recordTombstones(ids) {
  const raw = await readRawIndexedDB();
  const delEntry = raw.settings.find((e) => e.key === 'deletedRecords');
  const map = { ...(delEntry && delEntry.value ? delEntry.value : {}) };
  const now = Date.now();
  for (const id of ids) {
    if (id) map[id] = now;
  }
  await txRun('settings', 'readwrite', (s) => {
    s.settings.put({ key: 'deletedRecords', value: map });
    s.settings.put({ key: 'settingsUpdatedAt', value: now });
  });
}

async function writeToLocalDiskIfPC(payload) {
  if (!isLocalPCServer() || typeof fetch !== 'function') return false;
  try {
    const resp = await fetch('./api/data', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload, null, 2),
    });
    return resp.ok;
  } catch (_) {
    return false;
  }
}

/**
 * Performs a safe two-way merge with Encrypted Cloud Gist (if configured)
 * and updates IndexedDB + Local PC Disk (`data/finanzas-datos.json`).
 */
export async function syncWithCloudNow({ pushBack = false } = {}) {
  const cfg = getCloudConfig();
  if (!cfg || cloudSyncInFlight) return false;

  cloudSyncInFlight = true;
  try {
    const localPayload = await getCurrentFullPayload();
    const remotePayload = await pullEncryptedCloudState(cfg);

    let merged = localPayload;
    if (remotePayload && Array.isArray(remotePayload.categories)) {
      merged = mergeFinancialPayloads(localPayload, remotePayload);
      await writePayloadToIndexedDB(merged);
    }

    const diskOk = await writeToLocalDiskIfPC(merged);

    if (pushBack || isCloudDirty() || !remotePayload) {
      await pushEncryptedCloudState(merged, cfg);
    }

    const timeStr = new Date().toTimeString().slice(0, 8);
    autoSaveStatus = {
      mode: diskOk ? 'cloud+disk' : 'cloud',
      savedAt: timeStr,
      cloudConnected: true,
      error: null,
    };
    notifyDB();
    return true;
  } catch (err) {
    if (pushBack) setCloudDirty(true);
    autoSaveStatus = {
      mode: 'offline-queued',
      savedAt: new Date().toTimeString().slice(0, 8),
      cloudConnected: true,
      error: err.message || 'Pendiente de conexión',
    };
    notifyDB();
    return false;
  } finally {
    cloudSyncInFlight = false;
  }
}

function scheduleCloudPush() {
  const cfg = getCloudConfig();
  if (!cfg) return;
  setCloudDirty(true);
  if (cloudPushTimer) clearTimeout(cloudPushTimer);
  cloudPushTimer = setTimeout(() => {
    syncWithCloudNow({ pushBack: true });
  }, 550);
}

async function persistAndNotify() {
  const cfg = getCloudConfig();
  const payload = await getCurrentFullPayload();
  const diskOk = await writeToLocalDiskIfPC(payload);
  const timeStr = new Date().toTimeString().slice(0, 8);

  if (cfg) {
    autoSaveStatus = {
      mode: 'saving',
      savedAt: timeStr,
      cloudConnected: true,
      error: null,
    };
    notifyDB();
    scheduleCloudPush();
  } else {
    autoSaveStatus = {
      mode: diskOk ? 'disk' : 'indexeddb',
      savedAt: timeStr,
      cloudConnected: false,
      error: null,
    };
    notifyDB();
  }
}

async function pullAndMergeLocalDiskIfPC() {
  if (!isLocalPCServer() || typeof fetch !== 'function') return false;
  try {
    const resp = await fetch(`./api/data?cb=${Date.now()}`, { cache: 'no-store' });
    if (!resp.ok) return false;
    const diskData = await resp.json();
    if (diskData && !diskData.empty && Array.isArray(diskData.categories)) {
      const curRaw = await readRawIndexedDB();
      if (curRaw.categories.length > 0) {
        const curPayload = formatStateFromRaw(curRaw);
        const mergedDisk = mergeFinancialPayloads(curPayload, diskData);
        await writePayloadToIndexedDB(mergedDisk);
      } else {
        await writePayloadToIndexedDB(diskData);
      }
      return true;
    }
  } catch (_) {
    // Ignore
  }
  return false;
}

// Auto-sync listeners when coming back online or bringing iPhone/PC tab to foreground
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    if (getCloudConfig()) syncWithCloudNow({ pushBack: isCloudDirty() });
  });
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'visible') {
      const mergedFromDisk = await pullAndMergeLocalDiskIfPC();
      if (mergedFromDisk) notifyDB();
      if (getCloudConfig()) {
        await syncWithCloudNow({ pushBack: mergedFromDisk || isCloudDirty() });
      }
      if (Date.now() - lastAutoNavCheckMs > 10 * 60 * 1000) {
        syncAutomaticIsinNavs({ silent: true });
      }
    }
  });
}

export async function loadAllState() {
  if (!initialBootDone) {
    initialBootDone = true;
    consumeUrlConnectionHash();

    // 1. On local PC server, hydrate from data/finanzas-datos.json first (including external Antigravity updates)
    const loadedDisk = await pullAndMergeLocalDiskIfPC();
    if (loadedDisk) {
      autoSaveStatus = {
        mode: getCloudConfig() ? 'cloud+disk' : 'disk',
        savedAt: new Date().toTimeString().slice(0, 8),
        cloudConnected: Boolean(getCloudConfig()),
        error: null,
      };
    }

    // 2. Ensure base categories exist before merging cloud
    let checkRaw = await readRawIndexedDB();
    if (checkRaw.categories.length === 0) {
      await txRun(['categories', 'settings'], 'readwrite', (stores) => {
        for (const cat of DEFAULT_CATEGORIES) stores.categories.put({ ...cat, updatedAt: 0 });
        for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
          stores.settings.put({ key: k, value: v });
        }
      });
    }

    // 3. If Encrypted Cloud Sync is configured (iPhone or PC), pull & two-way merge, then auto-backfill ISIN NAVs!
    if (getCloudConfig()) {
      syncWithCloudNow({ pushBack: loadedDisk || isCloudDirty() }).then(() => {
        syncAutomaticIsinNavs({ silent: true });
      });
    } else {
      syncAutomaticIsinNavs({ silent: true });
    }
  }

  const raw = await readRawIndexedDB();
  return formatStateFromRaw(raw);
}

export async function saveSetting(key, value) {
  const now = Date.now();
  await txRun('settings', 'readwrite', (s) => {
    s.settings.put({ key, value });
    s.settings.put({ key: 'settingsUpdatedAt', value: now });
  });
  await persistAndNotify();
}

export async function saveCategory(cat) {
  const now = Date.now();
  const record = {
    id: cat.id || uid('cat'),
    name: cat.name.trim(),
    block: cat.block,
    color: cat.color || '#1464a5',
    order: cat.order ?? now,
    active: cat.active !== false,
    monthlyLimit: Number(cat.monthlyLimit) > 0 ? Number(cat.monthlyLimit) : null,
    updatedAt: now,
  };
  await txRun('categories', 'readwrite', (s) => s.categories.put(record));
  await persistAndNotify();
  return record;
}

export async function deleteCategory(id) {
  await recordTombstones([id]);
  await txRun('categories', 'readwrite', (s) => s.categories.delete(id));
  await persistAndNotify();
}

export async function saveTransaction(txData) {
  const now = Date.now();
  const record = {
    ...txData,
    id: txData.id || uid('tx'),
    amount: Math.abs(Number(txData.amount) || 0),
    createdAt: txData.createdAt || now,
    updatedAt: now,
  };
  await txRun('transactions', 'readwrite', (s) => s.transactions.put(record));
  await persistAndNotify();
  return record;
}

export async function saveTransactionsBulk(list) {
  const now = Date.now();
  await txRun('transactions', 'readwrite', (s) => {
    list.forEach((item, idx) => {
      s.transactions.put({
        ...item,
        id: item.id || uid('tx'),
        amount: Math.abs(Number(item.amount) || 0),
        createdAt: item.createdAt || now + idx,
        updatedAt: now + idx,
      });
    });
  });
  await persistAndNotify();
}

export async function deleteTransaction(id) {
  await recordTombstones([id]);
  await txRun('transactions', 'readwrite', (s) => s.transactions.delete(id));
  await persistAndNotify();
}

export async function saveFund(fund) {
  const now = Date.now();
  const record = {
    id: fund.id || uid('fund'),
    name: fund.name.trim(),
    isin: (fund.isin || '').trim().toUpperCase(),
    color: fund.color || '#1464a5',
    order: fund.order ?? now,
    active: fund.active !== false,
    targetWeightPct:
      fund.targetWeightPct !== undefined && fund.targetWeightPct !== null && fund.targetWeightPct !== ''
        ? Number(fund.targetWeightPct)
        : null,
    createdAt: fund.createdAt || now,
    updatedAt: now,
  };
  await txRun('funds', 'readwrite', (s) => s.funds.put(record));
  await persistAndNotify();
  return record;
}

export async function saveSnapshotWithItems(snapshot, items) {
  const now = Date.now();
  let snapId = snapshot.id;
  if (!snapId) {
    const sameDateSnaps = await txRun('snapshots', 'readonly', (s) =>
      reqToPromise(s.snapshots.index('date').getAll(snapshot.date))
    );
    if (Array.isArray(sameDateSnaps) && sameDateSnaps.length > 0) {
      snapId = sameDateSnaps[0].id;
    } else {
      snapId = uid('snap');
    }
  }

  const snapRecord = {
    id: snapId,
    date: snapshot.date,
    notes: snapshot.notes || '',
    source: snapshot.source || 'manual',
    linkedTransactionId: snapshot.linkedTransactionId || null,
    createdAt: snapshot.createdAt || now,
    updatedAt: now,
  };

  const existingItems = await txRun('snapshotItems', 'readonly', (s) =>
    reqToPromise(s.snapshotItems.index('snapshotId').getAll(snapId))
  );

  if (Array.isArray(existingItems) && existingItems.length > 0) {
    await recordTombstones(existingItems.map((x) => x.id));
  }

  await txRun(['snapshots', 'snapshotItems'], 'readwrite', (s) => {
    s.snapshots.put(snapRecord);
    if (Array.isArray(existingItems)) {
      for (const old of existingItems) {
        s.snapshotItems.delete(old.id);
      }
    }
    for (const item of items) {
      s.snapshotItems.put({
        id: item.id || uid('sitem'),
        snapshotId: snapId,
        fundId: item.fundId,
        valor: Number(item.valor) || 0,
        aportado: Number(item.aportado) || 0,
        participaciones: Number(item.participaciones) || 0,
        total: Number(item.total) || 0,
        updatedAt: now,
      });
    }
  });
  await persistAndNotify();
  return snapRecord;
}

export async function saveSnapshotsBulk(upsertsList) {
  if (!Array.isArray(upsertsList) || upsertsList.length === 0) return [];
  const saved = [];
  for (const entry of upsertsList) {
    const rec = await saveSnapshotWithItems(entry.snapshot, entry.items);
    saved.push(rec);
  }
  return saved;
}

/**
 * Autonomous ISIN NAV Synchronizer:
 * Pulls daily & historical NAVs from the 24/7 GitHub Pages cloud feed (and local PC proxy / direct fallback),
 * reconstructs any missing daily points on the investment curves automatically, and syncs to disk + encrypted cloud.
 */
export async function syncAutomaticIsinNavs({ force = false } = {}) {
  if (autoNavSyncInFlight) return { updatedCount: 0, busy: true };
  if (!force && Date.now() - lastAutoNavCheckMs < 15000) {
    return { updatedCount: 0, cached: true };
  }

  autoNavSyncInFlight = true;
  lastAutoNavCheckMs = Date.now();
  try {
    const raw = await readRawIndexedDB();
    const state = formatStateFromRaw(raw);
    const activeWithIsin = state.funds.filter((f) => f.active !== false && f.isin);
    if (activeWithIsin.length === 0 || state.snapshots.length === 0) {
      return { updatedCount: 0 };
    }

    const cfg = getCloudConfig();
    const { byIsin, feedUpdatedAt } = await fetchAllIsinNavHistory(state.funds, {
      pagesUrl: cfg && cfg.pagesUrl ? cfg.pagesUrl : '',
      isLocalPC: isLocalPCServer(),
    });

    cachedIsinNavFeed = {
      byIsin,
      feedUpdatedAt,
      checkedAt: new Date().toTimeString().slice(0, 8),
    };

    const upserts = computeAutoNavSnapshotsToUpsert(state, byIsin);
    if (upserts.length > 0) {
      await saveSnapshotsBulk(upserts);
    } else {
      notifyDB();
    }
    return {
      updatedCount: upserts.length,
      feedUpdatedAt,
      hasFeedData: Object.keys(byIsin).length > 0,
    };
  } catch (err) {
    return { updatedCount: 0, error: err.message };
  } finally {
    autoNavSyncInFlight = false;
  }
}

export async function deleteSnapshot(snapshotId) {
  const existingItems = await txRun('snapshotItems', 'readonly', (s) =>
    reqToPromise(s.snapshotItems.index('snapshotId').getAll(snapshotId))
  );
  await recordTombstones([snapshotId, ...(existingItems || []).map((x) => x.id)]);
  await txRun(['snapshots', 'snapshotItems'], 'readwrite', (s) => {
    s.snapshots.delete(snapshotId);
    for (const it of existingItems || []) {
      s.snapshotItems.delete(it.id);
    }
  });
  await persistAndNotify();
}

export async function importExcelBundle({ funds, snapshots, annualSummaries, replaceExisting = false }) {
  const now = Date.now();
  const rawExisting = await readRawIndexedDB();
  const existingState = formatStateFromRaw(rawExisting);
  const fundColors = ['#3b82f6', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899', '#06b6d4'];

  await txRun(['funds', 'snapshots', 'snapshotItems', 'annualSummaries'], 'readwrite', (s) => {
    if (replaceExisting) {
      s.funds.clear();
      s.snapshots.clear();
      s.snapshotItems.clear();
      s.annualSummaries.clear();
    }

    const fundMapByKey = new Map();
    if (!replaceExisting) {
      for (const ef of existingState.funds) {
        const key = (ef.isin || ef.name).toUpperCase();
        fundMapByKey.set(key, ef);
      }
    }

    funds.forEach((f, idx) => {
      const key = (f.isin || f.name).toUpperCase();
      let record = fundMapByKey.get(key);
      if (!record) {
        record = {
          id: f.id || uid('fund'),
          name: f.name,
          isin: (f.isin || '').toUpperCase(),
          color: f.color || fundColors[idx % fundColors.length],
          order: idx + 1,
          active: true,
          createdAt: now + idx,
          updatedAt: now + idx,
        };
        fundMapByKey.set(key, record);
      } else {
        record = { ...record, updatedAt: now + idx };
      }
      s.funds.put(record);
    });

    const snapByDate = new Map();
    if (!replaceExisting) {
      for (const es of existingState.snapshots) {
        snapByDate.set(es.date, es);
      }
    }

    snapshots.forEach((snap, sIdx) => {
      const prevSnap = snapByDate.get(snap.date);
      const snapId = prevSnap ? prevSnap.id : uid('snap');
      if (prevSnap && !replaceExisting) {
        for (const oldIt of existingState.snapshotItems) {
          if (oldIt.snapshotId === snapId) s.snapshotItems.delete(oldIt.id);
        }
      }

      s.snapshots.put({
        id: snapId,
        date: snap.date,
        notes: snap.notes || '',
        source: 'excel',
        createdAt: now + sIdx,
        updatedAt: now + sIdx,
      });

      snap.items.forEach((it) => {
        const fKey = (it.isin || it.name).toUpperCase();
        const fundRec = fundMapByKey.get(fKey);
        if (!fundRec) return;
        s.snapshotItems.put({
          id: uid('sitem'),
          snapshotId: snapId,
          fundId: fundRec.id,
          valor: Number(it.valor) || 0,
          aportado: Number(it.aportado) || 0,
          participaciones: Number(it.participaciones) || 0,
          total: Number(it.total) || 0,
          updatedAt: now + sIdx,
        });
      });
    });

    if (Array.isArray(annualSummaries) && annualSummaries.length > 0) {
      const existingMap = !replaceExisting
        ? new Map(existingState.annualSummaries.map((a) => [`${a.fundKey}_${a.year}`, a.id]))
        : new Map();
      annualSummaries.forEach((as, idx) => {
        const existingId = existingMap.get(`${as.fundKey}_${as.year}`);
        s.annualSummaries.put({
          ...as,
          id: existingId || as.id || uid('ann'),
          order: idx + 1,
          updatedAt: now + idx,
        });
      });
    }
  });

  await persistAndNotify();
}

export async function saveAnnualSummary(entry) {
  const now = Date.now();
  const record = {
    ...entry,
    id: entry.id || uid('ann'),
    year: Number(entry.year),
    aportado: Number(entry.aportado) || 0,
    ganado: Number(entry.ganado) || 0,
    rentabilidadPct: Number(entry.rentabilidadPct) || 0,
    rentMediaPct:
      entry.rentMediaPct === null || entry.rentMediaPct === undefined || entry.rentMediaPct === ''
        ? null
        : Number(entry.rentMediaPct),
    updatedAt: now,
  };
  await txRun('annualSummaries', 'readwrite', (s) => s.annualSummaries.put(record));
  await persistAndNotify();
  return record;
}

export async function deleteAnnualSummary(id) {
  await recordTombstones([id]);
  await txRun('annualSummaries', 'readwrite', (s) => s.annualSummaries.delete(id));
  await persistAndNotify();
}

export async function restoreFullBackup(payload, mode = 'replace') {
  const now = Date.now();
  await txRun(STORES, 'readwrite', (s) => {
    if (mode === 'replace') {
      for (const name of STORES) s[name].clear();
    }
    if (payload.settings && typeof payload.settings === 'object') {
      for (const [key, value] of Object.entries(payload.settings)) {
        s.settings.put({ key, value });
      }
      s.settings.put({ key: 'settingsUpdatedAt', value: now });
    }
    for (const cat of payload.categories || []) s.categories.put({ ...cat, updatedAt: now });
    for (const tx of payload.transactions || []) s.transactions.put({ ...tx, updatedAt: now });
    for (const f of payload.funds || []) s.funds.put({ ...f, updatedAt: now });
    for (const sn of payload.snapshots || []) s.snapshots.put({ ...sn, updatedAt: now });
    for (const si of payload.snapshotItems || []) s.snapshotItems.put({ ...si, updatedAt: now });
    for (const an of payload.annualSummaries || []) s.annualSummaries.put({ ...an, updatedAt: now });
  });
  await persistAndNotify();
}

export async function resetAllData() {
  const now = Date.now();
  await txRun(STORES, 'readwrite', (s) => {
    for (const name of STORES) s[name].clear();
    for (const cat of DEFAULT_CATEGORIES) s.categories.put({ ...cat, updatedAt: now });
    for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
      s.settings.put({ key: k, value: v });
    }
    s.settings.put({ key: 'settingsUpdatedAt', value: now });
  });
  await persistAndNotify();
}
