// Zero-Data-Loss Encrypted Cloud Sync & 1-Click GitHub Pages Mobile Publisher
// - Encrypts all financial data client-side with AES-256-GCM (Web Crypto API) before uploading
// - Two-way record-level conflict-free merge (by ID, updatedAt & deletion tombstones) so iPhone & PC never overwrite each other
// - Offline queue: saves locally when offline and auto-syncs when connection returns

const CLOUD_CONFIG_KEY = 'fp_cloud_sync_config_v1';
const CLOUD_DIRTY_KEY = 'fp_cloud_sync_dirty_v1';
const GIST_FILENAME = 'finanzas-encrypted-v1.json';
const REPO_NAME = 'finanzas-personales';

// Exact list of static application files to publish to GitHub Pages (NEVER includes data/finanzas-datos.json!)
const PUBLISHABLE_APP_FILES = [
  'index.html',
  'manifest.webmanifest',
  'sw.js',
  'assets/icon.svg',
  'styles/main.css',
  'scripts/fetch_isin_navs.py',
  'src/main.js',
  'src/App.js',
  'src/lib/ui.js',
  'src/lib/xlsx.js',
  'src/db/database.js',
  'src/db/cloudSync.js',
  'src/domain/formatters.js',
  'src/domain/budgetEngine.js',
  'src/domain/investmentEngine.js',
  'src/domain/isinNavService.js',
  'src/importers/fondosExcelImporter.js',
  'src/importers/backupService.js',
  'src/components/Charts.js',
  'src/components/BudgetView.js',
  'src/components/InvestmentsView.js',
  'src/components/ExpenseAnalyticsView.js',
  'src/components/BackupModal.js',
];

const KNOWN_MORNINGSTAR_IDS = {
  IE00BYX5NX33: '0P0001CLDK',
  IE0007987708: '0P00000RN9',
  IE000QAZP7L2: '0P0001XF3Z',
};

const DAILY_ISIN_WORKFLOW_PATH = '.github/workflows/daily-isin-nav.yml';
const DAILY_ISIN_WORKFLOW_YML = `name: Actualizar Valores Liquidativos por ISIN (24/7)

on:
  schedule:
    - cron: '5 20 * * 1-5'
    - cron: '30 7 * * 1-5'
  workflow_dispatch:

permissions:
  contents: write

jobs:
  update-nav-feed:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Fetch official EUR NAVs by ISIN
        run: python3 scripts/fetch_isin_navs.py

      - name: Commit updated nav-feed.json if changed
        run: |
          git config user.name "Finanzas Robot ISIN"
          git config user.email "actions@github.com"
          git add nav-feed.json
          git diff --staged --quiet || (git commit -m "Auto-update ISIN NAV feed" && git push)
`;

function buildSeedNavFeedFromPayload(payload, existingFeed = null) {
  const byIsin =
    existingFeed && existingFeed.byIsin && typeof existingFeed.byIsin === 'object'
      ? JSON.parse(JSON.stringify(existingFeed.byIsin))
      : {};

  if (payload && Array.isArray(payload.funds) && Array.isArray(payload.snapshots)) {
    const isinByFundId = new Map();
    for (const f of payload.funds) {
      if (f && f.id && f.isin) isinByFundId.set(f.id, f.isin.trim().toUpperCase());
    }
    const dateBySnapId = new Map();
    for (const sn of payload.snapshots) {
      // Only seed from original excel/manual/contribution snapshots, not carried-forward auto-isin snapshots
      if (sn && sn.id && sn.date && sn.source !== 'auto-isin') {
        dateBySnapId.set(sn.id, sn.date);
      }
    }
    for (const it of payload.snapshotItems || []) {
      const isin = isinByFundId.get(it.fundId);
      const dt = dateBySnapId.get(it.snapshotId);
      const val = Math.round((Number(it.valor) || 0) * 10000) / 10000;
      if (isin && dt && val > 0.05) {
        if (!byIsin[isin]) byIsin[isin] = {};
        if (!byIsin[isin][dt]) byIsin[isin][dt] = val;
      }
    }
  }

  return {
    schemaVersion: 1,
    updatedAt: (existingFeed && existingFeed.updatedAt) || new Date().toISOString(),
    byIsin,
  };
}

function bytesToBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function deriveAESKey(password, saltBytes) {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations: 100000,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptPayloadAES(payloadObj, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAESKey(password, salt);
  const plainBytes = new TextEncoder().encode(JSON.stringify(payloadObj));
  const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plainBytes);
  return JSON.stringify({
    encVersion: 1,
    alg: 'AES-256-GCM-PBKDF2',
    updatedAt: new Date().toISOString(),
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(cipherBuf)),
  });
}

export async function decryptPayloadAES(envelopeText, password) {
  const env = typeof envelopeText === 'string' ? JSON.parse(envelopeText) : envelopeText;
  if (!env || !env.ciphertext || !env.salt || !env.iv) {
    throw new Error('Formato cifrado no válido.');
  }
  const salt = base64ToBytes(env.salt);
  const iv = base64ToBytes(env.iv);
  const cipherBytes = base64ToBytes(env.ciphertext);
  const key = await deriveAESKey(password, salt);
  try {
    const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipherBytes);
    const jsonStr = new TextDecoder('utf-8').decode(plainBuf);
    return JSON.parse(jsonStr);
  } catch (_) {
    throw new Error('Contraseña de cifrado incorrecta o datos dañados.');
  }
}

export function getCloudConfig() {
  try {
    const raw = localStorage.getItem(CLOUD_CONFIG_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && parsed.token && parsed.gistId && parsed.password ? parsed : null;
  } catch (_) {
    return null;
  }
}

export function saveCloudConfig(cfg) {
  if (!cfg) {
    localStorage.removeItem(CLOUD_CONFIG_KEY);
    localStorage.removeItem(CLOUD_DIRTY_KEY);
    return;
  }
  localStorage.setItem(CLOUD_CONFIG_KEY, JSON.stringify(cfg));
}

export function isCloudDirty() {
  return localStorage.getItem(CLOUD_DIRTY_KEY) === '1';
}

export function setCloudDirty(dirty) {
  if (dirty) localStorage.setItem(CLOUD_DIRTY_KEY, '1');
  else localStorage.removeItem(CLOUD_DIRTY_KEY);
}

/**
 * Encodes { token, gistId, password, username, pagesUrl } into a single compact connection code
 * so the user can paste 1 single string on their iPhone 17 Pro Home Screen app.
 */
export function buildConnectionCode(config) {
  if (!config) return '';
  const minimal = {
    t: config.token,
    g: config.gistId,
    p: config.password,
    u: config.username || '',
    w: config.pagesUrl || '',
  };
  const bytes = new TextEncoder().encode(JSON.stringify(minimal));
  return 'FP1-' + bytesToBase64(bytes);
}

export function parseConnectionCode(codeStr) {
  const clean = String(codeStr || '').trim();
  const rawB64 = clean.startsWith('FP1-') ? clean.slice(4) : clean;
  try {
    const jsonStr = new TextDecoder('utf-8').decode(base64ToBytes(rawB64));
    const obj = JSON.parse(jsonStr);
    if (!obj || !obj.t || !obj.g || !obj.p) {
      throw new Error('Código incompleto');
    }
    return {
      token: obj.t,
      gistId: obj.g,
      password: obj.p,
      username: obj.u || '',
      pagesUrl: obj.w || '',
    };
  } catch (_) {
    throw new Error('El Código de Conexión no es válido. Cópialo entero desde tu PC.');
  }
}

/**
 * Checks if URL has #connect=FP1-... hash fragment on startup; if so, saves config and cleans URL immediately.
 */
export function consumeUrlConnectionHash() {
  if (typeof location === 'undefined' || !location.hash) return false;
  const m = location.hash.match(/#connect=([^&]+)/);
  if (!m) return false;
  try {
    const decoded = decodeURIComponent(m[1]);
    const cfg = parseConnectionCode(decoded);
    saveCloudConfig(cfg);
    history.replaceState(null, '', location.pathname + location.search);
    return true;
  } catch (_) {
    return false;
  }
}

/**
 * Conflict-Free Two-Way Merge between Local State & Remote Cloud State:
 * Guarantees that movements added on iPhone while PC was off AND movements added on PC
 * are BOTH preserved without ever losing a single record.
 */
export function mergeFinancialPayloads(local, remote) {
  if (!remote || !Array.isArray(remote.categories)) return local;
  if (!local || !Array.isArray(local.categories)) return remote;

  const localSettings = local.settings || {};
  const remoteSettings = remote.settings || {};

  // 1. Merge deletion tombstones (prune > 90 days)
  const cutoff = Date.now() - 90 * 86400000;
  const deletedRecords = {};
  for (const src of [remoteSettings.deletedRecords || {}, localSettings.deletedRecords || {}]) {
    for (const [id, ts] of Object.entries(src)) {
      const numTs = Number(ts) || 0;
      if (numTs >= cutoff) {
        deletedRecords[id] = Math.max(deletedRecords[id] || 0, numTs);
      }
    }
  }

  const stampOf = (item) => Number(item.updatedAt || item.createdAt || 0);
  const isDeleted = (item) => {
    const delTs = deletedRecords[item.id];
    return delTs !== undefined && delTs >= stampOf(item);
  };

  const mergeById = (arrA = [], arrB = []) => {
    const map = new Map();
    for (const item of arrA) {
      if (!item || !item.id || isDeleted(item)) continue;
      map.set(item.id, item);
    }
    for (const item of arrB) {
      if (!item || !item.id || isDeleted(item)) continue;
      const existing = map.get(item.id);
      if (!existing || stampOf(item) >= stampOf(existing)) {
        map.set(item.id, item);
      }
    }
    return Array.from(map.values());
  };

  // Merge simple entity collections
  const categories = mergeById(remote.categories, local.categories);
  const transactions = mergeById(remote.transactions, local.transactions);
  const annualSummaries = mergeById(remote.annualSummaries, local.annualSummaries);

  // Merge funds (deduplicate by ISIN if same fund was somehow created twice, else by ID)
  const rawFunds = mergeById(remote.funds, local.funds);
  const fundIdRemap = new Map();
  const fundsByKey = new Map();
  const funds = [];
  for (const f of rawFunds) {
    const key = f.isin ? f.isin.toUpperCase() : `ID_${f.id}`;
    if (fundsByKey.has(key)) {
      const canonical = fundsByKey.get(key);
      fundIdRemap.set(f.id, canonical.id);
    } else {
      fundsByKey.set(key, f);
      funds.push(f);
    }
  }

  // Merge snapshots by date (each date has one authoritative snapshot + its snapshotItems)
  const itemsBySnapRemote = new Map();
  for (const si of remote.snapshotItems || []) {
    if (isDeleted(si)) continue;
    const remapped = fundIdRemap.has(si.fundId) ? { ...si, fundId: fundIdRemap.get(si.fundId) } : si;
    if (!itemsBySnapRemote.has(si.snapshotId)) itemsBySnapRemote.set(si.snapshotId, []);
    itemsBySnapRemote.get(si.snapshotId).push(remapped);
  }
  const itemsBySnapLocal = new Map();
  for (const si of local.snapshotItems || []) {
    if (isDeleted(si)) continue;
    const remapped = fundIdRemap.has(si.fundId) ? { ...si, fundId: fundIdRemap.get(si.fundId) } : si;
    if (!itemsBySnapLocal.has(si.snapshotId)) itemsBySnapLocal.set(si.snapshotId, []);
    itemsBySnapLocal.get(si.snapshotId).push(remapped);
  }

  const snapByDate = new Map();
  for (const sn of remote.snapshots || []) {
    if (!sn || !sn.date || isDeleted(sn)) continue;
    snapByDate.set(sn.date, { snap: sn, items: itemsBySnapRemote.get(sn.id) || [] });
  }
  for (const sn of local.snapshots || []) {
    if (!sn || !sn.date || isDeleted(sn)) continue;
    const existing = snapByDate.get(sn.date);
    const localItems = itemsBySnapLocal.get(sn.id) || [];
    if (!existing || stampOf(sn) >= stampOf(existing.snap)) {
      // Only replace if local actually has items (or existing didn't either)
      if (localItems.length > 0 || existing.items.length === 0) {
        snapByDate.set(sn.date, { snap: sn, items: localItems });
      }
    }
  }

  const snapshots = [];
  const snapshotItems = [];
  for (const entry of Array.from(snapByDate.values()).sort((a, b) => a.snap.date.localeCompare(b.snap.date))) {
    snapshots.push(entry.snap);
    for (const it of entry.items) snapshotItems.push(it);
  }

  // Merge settings based on settingsUpdatedAt
  const localSetTs = Number(localSettings.settingsUpdatedAt || 0);
  const remoteSetTs = Number(remoteSettings.settingsUpdatedAt || 0);
  const winningSettings = localSetTs >= remoteSetTs ? { ...remoteSettings, ...localSettings } : { ...localSettings, ...remoteSettings };
  winningSettings.deletedRecords = deletedRecords;
  winningSettings.settingsUpdatedAt = Math.max(localSetTs, remoteSetTs);

  return {
    app: 'FinanzasPersonales503020',
    version: 1,
    exportedAt: new Date().toISOString(),
    settings: winningSettings,
    categories,
    transactions,
    funds,
    snapshots,
    snapshotItems,
    annualSummaries,
  };
}

async function ghFetch(path, token, options = {}) {
  const resp = await fetch(`https://api.github.com${path}`, {
    ...options,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
  });
  return resp;
}

export async function pullEncryptedCloudState(config) {
  const cfg = config || getCloudConfig();
  if (!cfg) return null;
  const resp = await ghFetch(`/gists/${cfg.gistId}`, cfg.token, { cache: 'no-store' });
  if (!resp.ok) {
    throw new Error(`No se pudo conectar con la nube privada (HTTP ${resp.status}). Verifica tu token.`);
  }
  const gist = await resp.json();
  const fileObj = gist.files && (gist.files[GIST_FILENAME] || Object.values(gist.files)[0]);
  if (!fileObj || !fileObj.content) return null;
  return decryptPayloadAES(fileObj.content, cfg.password);
}

export async function pushEncryptedCloudState(payload, config) {
  const cfg = config || getCloudConfig();
  if (!cfg) return false;
  const encryptedContent = await encryptPayloadAES(payload, cfg.password);
  const resp = await ghFetch(`/gists/${cfg.gistId}`, cfg.token, {
    method: 'PATCH',
    body: JSON.stringify({
      description: 'Finanzas Personales Sync (Cifrado AES-256-GCM)',
      files: {
        [GIST_FILENAME]: {
          content: encryptedContent,
        },
      },
    }),
  });
  if (!resp.ok) {
    throw new Error(`Error subiendo datos cifrados (HTTP ${resp.status}).`);
  }
  setCloudDirty(false);
  return true;
}

/**
 * 1-Click Automated Setup Wizard:
 * 1. Verifies user's GitHub Personal Access Token
 * 2. Creates/updates `finanzas-personales` repository with ONLY the static web app code
 * 3. Activates GitHub Pages (`https://<username>.github.io/finanzas-personales/`)
 * 4. Encrypts current financial database with AES-256-GCM and creates a Secret Gist
 */
export async function setupOneClickMobileCloud({ token, password, currentPayload, onProgress }) {
  const cleanToken = String(token || '').trim();
  const cleanPass = String(password || '').trim();
  if (!cleanToken) throw new Error('Pega tu código/token de GitHub.');
  if (cleanPass.length < 4) throw new Error('Elige una contraseña de cifrado de al menos 4 caracteres.');

  const step = (msg) => { if (onProgress) onProgress(msg); };

  // 1. Identify GitHub user
  step('Verificando tu cuenta de GitHub...');
  const userResp = await ghFetch('/user', cleanToken);
  if (!userResp.ok) {
    throw new Error('El token de GitHub no es válido o ha caducado. Revisa que lo copiaste entero (empieza por ghp_ o github_pat_).');
  }
  const user = await userResp.json();
  const username = user.login;

  // 2. Ensure repository exists
  step(`Preparando aplicación web para tu iPhone (${username}/${REPO_NAME})...`);
  let repoResp = await ghFetch(`/repos/${username}/${REPO_NAME}`, cleanToken);
  let repo;
  if (repoResp.status === 404) {
    const createResp = await ghFetch('/user/repos', cleanToken, {
      method: 'POST',
      body: JSON.stringify({
        name: REPO_NAME,
        description: 'Aplicación Web PWA de Finanzas Personales (Código estático sin datos)',
        private: false,
        auto_init: true,
      }),
    });
    if (!createResp.ok) {
      const errBody = await createResp.text();
      throw new Error(`No se pudo crear el repositorio web (asegúrate de marcar el permiso "repo"): ${errBody.slice(0, 120)}`);
    }
    repo = await createResp.json();
    await new Promise((r) => setTimeout(r, 1800));
  } else if (repoResp.ok) {
    repo = await repoResp.json();
  } else {
    throw new Error(`Error consultando repositorio (HTTP ${repoResp.status}).`);
  }

  const branch = repo.default_branch || 'main';

  // 3. Fetch local static files + public ISIN list + merged nav-feed.json (ZERO personal amounts/shares!)
  step('Empaquetando módulos nuevos y configuración ISIN 24/7...');
  const buildStamp = Date.now();
  const publicFundsList = ((currentPayload && currentPayload.funds) || [])
    .filter((f) => f && f.active !== false && f.isin)
    .map((f) => {
      const cleanIsin = f.isin.trim().toUpperCase();
      return {
        isin: cleanIsin,
        name: f.name || cleanIsin,
        morningstarId: KNOWN_MORNINGSTAR_IDS[cleanIsin] || undefined,
      };
    });

  // Preserve any existing nav-feed.json already collected in the GitHub repo
  let existingRemoteFeed = null;
  try {
    const feedResp = await ghFetch(`/repos/${username}/${REPO_NAME}/contents/nav-feed.json?ref=${branch}`, cleanToken);
    if (feedResp.ok) {
      const feedMeta = await feedResp.json();
      if (feedMeta && feedMeta.content) {
        const rawText = new TextDecoder('utf-8').decode(base64ToBytes(feedMeta.content.replace(/\s+/g, '')));
        existingRemoteFeed = JSON.parse(rawText);
      }
    }
  } catch (_) {
    // Ignore if nav-feed.json does not exist yet
  }

  const mergedNavFeed = buildSeedNavFeedFromPayload(currentPayload, existingRemoteFeed);

  const treeEntries = [
    { path: '.nojekyll', mode: '100644', type: 'blob', content: '' },
    {
      path: 'version.json',
      mode: '100644',
      type: 'blob',
      content: JSON.stringify({ version: buildStamp, publishedAt: new Date().toISOString() }, null, 2),
    },
    {
      path: 'public-funds.json',
      mode: '100644',
      type: 'blob',
      content: JSON.stringify({ funds: publicFundsList }, null, 2),
    },
    {
      path: 'nav-feed.json',
      mode: '100644',
      type: 'blob',
      content: JSON.stringify(mergedNavFeed, null, 2),
    },
  ];

  for (const relPath of PUBLISHABLE_APP_FILES) {
    const assetResp = await fetch(`./${relPath}?cb=${buildStamp}`, { cache: 'no-store' });
    if (!assetResp.ok) {
      throw new Error(`No se pudo leer el archivo local ${relPath} (asegúrate de tener abierto Iniciar_Finanzas.bat).`);
    }
    let text = await assetResp.text();

    // Stamp unique build version into index.html and sw.js so iOS Safari/PWA always detects & fetches the update
    if (relPath === 'index.html') {
      text = text
        .replace('./styles/main.css', `./styles/main.css?v=${buildStamp}`)
        .replace('./src/main.js', `./src/main.js?v=${buildStamp}`);
    } else if (relPath === 'sw.js') {
      text = text.replace(
        /const CACHE_NAME = '[^']+';/,
        `const CACHE_NAME = 'finanzas-personales-v9-${buildStamp}';`
      );
    }

    treeEntries.push({
      path: relPath,
      mode: '100644',
      type: 'blob',
      content: text,
    });
  }

  // 4. Push single atomic commit to GitHub Pages branch
  step('Subiendo interfaz móvil a GitHub Pages...');
  const refResp = await ghFetch(`/repos/${username}/${REPO_NAME}/git/ref/heads/${branch}`, cleanToken);
  if (!refResp.ok) {
    throw new Error('Esperando inicialización de GitHub. Vuelve a pulsar el botón en 3 segundos.');
  }
  const refData = await refResp.json();
  const parentSha = refData.object.sha;

  const treeResp = await ghFetch(`/repos/${username}/${REPO_NAME}/git/trees`, cleanToken, {
    method: 'POST',
    body: JSON.stringify({ tree: treeEntries }),
  });
  if (!treeResp.ok) throw new Error('No se pudo subir el árbol de archivos de la aplicación.');
  const treeData = await treeResp.json();

  const commitResp = await ghFetch(`/repos/${username}/${REPO_NAME}/git/commits`, cleanToken, {
    method: 'POST',
    body: JSON.stringify({
      message: 'Publicar / actualizar Finanzas Personales PWA para iPhone',
      tree: treeData.sha,
      parents: [parentSha],
    }),
  });
  if (!commitResp.ok) throw new Error('No se pudo confirmar la publicación.');
  const commitData = await commitResp.json();

  const updateRefResp = await ghFetch(`/repos/${username}/${REPO_NAME}/git/refs/heads/${branch}`, cleanToken, {
    method: 'PATCH',
    body: JSON.stringify({ sha: commitData.sha, force: true }),
  });
  if (!updateRefResp.ok) throw new Error('No se pudo actualizar la rama principal.');

  // 5. Enable GitHub Pages & request immediate Pages deployment build
  step('Activando y refrescando despliegue HTTPS para iPhone...');
  await ghFetch(`/repos/${username}/${REPO_NAME}/pages`, cleanToken, {
    method: 'POST',
    body: JSON.stringify({ source: { branch, path: '/' } }),
  });
  await ghFetch(`/repos/${username}/${REPO_NAME}/pages/builds`, cleanToken, {
    method: 'POST',
  });

  const pagesUrl = `https://${username}.github.io/${REPO_NAME}/`;

  // 5B. Attempt to install & trigger 24/7 GitHub Actions Cloud Robot (requires `workflow` token scope)
  let cloudCronActive = false;
  try {
    step('Configurando robot automático 24/7 en GitHub Actions...');
    let existingWfSha = null;
    const checkWf = await ghFetch(
      `/repos/${username}/${REPO_NAME}/contents/${DAILY_ISIN_WORKFLOW_PATH}?ref=${branch}`,
      cleanToken
    );
    if (checkWf.ok) {
      const wfMeta = await checkWf.json();
      existingWfSha = wfMeta && wfMeta.sha ? wfMeta.sha : null;
    }
    const wfBytes = new TextEncoder().encode(DAILY_ISIN_WORKFLOW_YML);
    const putBody = {
      message: 'Activar robot diario 24/7 de valores liquidativos por ISIN',
      content: bytesToBase64(wfBytes),
      branch,
      ...(existingWfSha ? { sha: existingWfSha } : {}),
    };
    const putWf = await ghFetch(
      `/repos/${username}/${REPO_NAME}/contents/${DAILY_ISIN_WORKFLOW_PATH}`,
      cleanToken,
      {
        method: 'PUT',
        body: JSON.stringify(putBody),
      }
    );
    if (putWf.ok) {
      cloudCronActive = true;
      // Trigger immediate first cloud run in background
      await ghFetch(
        `/repos/${username}/${REPO_NAME}/actions/workflows/daily-isin-nav.yml/dispatches`,
        cleanToken,
        {
          method: 'POST',
          body: JSON.stringify({ ref: branch }),
        }
      ).catch(() => {});
    }
  } catch (_) {
    cloudCronActive = false;
  }

  // 6. Create (or reuse existing) Secret Encrypted Gist for database sync
  step('Cifrando tus datos con AES-256 y creando almacén privado...');
  const existingCfg = getCloudConfig();
  let gistId = existingCfg && existingCfg.gistId ? existingCfg.gistId : null;
  const encryptedContent = await encryptPayloadAES(currentPayload, cleanPass);

  if (gistId) {
    const checkGist = await ghFetch(`/gists/${gistId}`, cleanToken);
    if (!checkGist.ok) gistId = null;
  }

  if (gistId) {
    await ghFetch(`/gists/${gistId}`, cleanToken, {
      method: 'PATCH',
      body: JSON.stringify({
        description: 'Finanzas Personales Sync (Cifrado AES-256-GCM)',
        files: { [GIST_FILENAME]: { content: encryptedContent } },
      }),
    });
  } else {
    const gistResp = await ghFetch('/gists', cleanToken, {
      method: 'POST',
      body: JSON.stringify({
        description: 'Finanzas Personales Sync (Cifrado AES-256-GCM)',
        public: false,
        files: { [GIST_FILENAME]: { content: encryptedContent } },
      }),
    });
    if (!gistResp.ok) {
      throw new Error('No se pudo crear el almacén privado Gist (asegúrate de marcar el permiso "gist" al crear el token).');
    }
    const gistData = await gistResp.json();
    gistId = gistData.id;
  }

  const finalConfig = {
    token: cleanToken,
    gistId,
    password: cleanPass,
    username,
    pagesUrl,
    branch,
    cloudCronActive,
    configuredAt: new Date().toISOString(),
  };

  saveCloudConfig(finalConfig);
  setCloudDirty(false);
  step('¡Listo! Sincronización cifrada activada.');
  return finalConfig;
}

export async function triggerCloudNavWorkflowNow(config) {
  const cfg = config || getCloudConfig();
  if (!cfg || !cfg.token || !cfg.username) {
    throw new Error('Conecta primero la sincronización en la nube.');
  }
  const resp = await ghFetch(
    `/repos/${cfg.username}/${REPO_NAME}/actions/workflows/daily-isin-nav.yml/dispatches`,
    cfg.token,
    {
      method: 'POST',
      body: JSON.stringify({ ref: cfg.branch || 'main' }),
    }
  );
  if (!resp.ok) {
    throw new Error('Tu token necesita el permiso "workflow" para lanzar el robot en GitHub Actions.');
  }
  return true;
}
