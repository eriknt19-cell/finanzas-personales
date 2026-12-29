// Autonomous ISIN Net Asset Value (NAV) Feed Consumer, Historical Curve Backfiller,
// and 1-Step Contribution Calculator (with automatic forward-propagation across newer auto-snapshots)

import { round2, round4, todayISO, uid } from './formatters.js';

export const KNOWN_MORNINGSTAR_IDS = {
  IE00BYX5NX33: '0P0001CLDK',
  IE0007987708: '0P00000RN9',
  IE000QAZP7L2: '0P0001XF3Z',
};

function mergeIsinMaps(target, incoming) {
  if (!incoming || typeof incoming !== 'object') return target;
  for (const [rawIsin, dateMap] of Object.entries(incoming)) {
    const isin = String(rawIsin || '').trim().toUpperCase();
    if (!isin || !dateMap || typeof dateMap !== 'object') continue;
    if (!target[isin]) target[isin] = {};
    for (const [dt, val] of Object.entries(dateMap)) {
      const num = round4(Number(val));
      if (/^\d{4}-\d{2}-\d{2}$/.test(dt) && Number.isFinite(num) && num > 0.05) {
        const prev = target[isin][dt];
        const prevDecimals = prev ? (String(prev).split('.')[1] || '').length : 0;
        const newDecimals = (String(num).split('.')[1] || '').length;
        if (!prev || newDecimals >= prevDecimals) {
          target[isin][dt] = num;
        }
      }
    }
  }
  return target;
}

/**
 * Fetches latest & historical daily EUR NAVs by ISIN from:
 * 1. Cloud 24/7 GitHub Pages `nav-feed.json` (updated Mon-Fri automatically by GitHub Actions even while PC & iPhone are off)
 * 2. Local PC Server `/api/isin-nav` (live Morningstar/QueFondos query when running on PC)
 * 3. Direct browser Morningstar CORS fallback (if reachable)
 */
export async function fetchAllIsinNavHistory(funds, { pagesUrl = '', isLocalPC = false } = {}) {
  const activeFunds = (funds || []).filter((f) => f.active !== false && f.isin);
  const isins = activeFunds.map((f) => f.isin.trim().toUpperCase());
  const byIsin = {};
  let feedUpdatedAt = null;

  if (isins.length === 0 || typeof fetch !== 'function') {
    return { byIsin, feedUpdatedAt };
  }

  const cb = Date.now();
  const tasks = [];

  // 1. 24/7 Cloud Feed on GitHub Pages (works from both iPhone 5G and PC!)
  const feedUrls = new Set();
  if (pagesUrl) {
    const base = pagesUrl.endsWith('/') ? pagesUrl : `${pagesUrl}/`;
    feedUrls.add(`${base}nav-feed.json?cb=${cb}`);
  }
  if (!isLocalPC) {
    feedUrls.add(`./nav-feed.json?cb=${cb}`);
  }

  for (const url of feedUrls) {
    tasks.push(
      fetch(url, { cache: 'no-store' })
        .then(async (r) => {
          if (!r.ok) return;
          const data = await r.json();
          if (data && data.byIsin) {
            mergeIsinMaps(byIsin, data.byIsin);
            if (data.updatedAt && (!feedUpdatedAt || data.updatedAt > feedUpdatedAt)) {
              feedUpdatedAt = data.updatedAt;
            }
          }
        })
        .catch(() => {})
    );
  }

  // 2. Local PC live server proxy (/api/isin-nav)
  if (isLocalPC) {
    tasks.push(
      fetch(`./api/isin-nav?isins=${encodeURIComponent(isins.join(','))}&cb=${cb}`, {
        cache: 'no-store',
      })
        .then(async (r) => {
          if (!r.ok) return;
          const data = await r.json();
          if (data && data.byIsin) {
            mergeIsinMaps(byIsin, data.byIsin);
            feedUpdatedAt = new Date().toISOString();
          }
        })
        .catch(() => {})
    );
  }

  await Promise.all(tasks);

  // 3. Direct browser fallback if neither cloud feed nor local proxy returned points yet
  const hasAnyPoints = isins.some((isin) => byIsin[isin] && Object.keys(byIsin[isin]).length > 0);
  if (!hasAnyPoints) {
    const startISO = new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 10);
    await Promise.all(
      isins.map(async (isin) => {
        const idParam = encodeURIComponent(`${isin}]2]0]FOESP$$ALL`);
        const url = `https://tools.morningstar.es/api/rest.svc/timeseries_price/t92wz0sj7c?currencyId=EUR&idtype=isin&frequency=daily&outputType=COMPACTJSON&startDate=${startISO}&id=${idParam}`;
        try {
          const resp = await fetch(url, { cache: 'no-store' });
          if (!resp.ok) return;
          const arr = await resp.json();
          if (Array.isArray(arr)) {
            const pts = {};
            for (const row of arr) {
              if (Array.isArray(row) && row.length >= 2) {
                const iso = new Date(Number(row[0])).toISOString().slice(0, 10);
                const price = round4(Number(row[1]));
                if (price > 0) pts[iso] = price;
              }
            }
            mergeIsinMaps(byIsin, { [isin]: pts });
            feedUpdatedAt = new Date().toISOString();
          }
        } catch (_) {
          // CORS blocked on direct Morningstar fallback; relies on Cloud Feed / Local PC proxy
        }
      })
    );
  }

  return { byIsin, feedUpdatedAt };
}

/**
 * Reconstructs missing daily snapshots automatically from `byIsin` (`{ ISIN: { 'YYYY-MM-DD': nav } }`).
 * - Never touches historical snapshots before the latest non-auto snapshot (preserves imported Excel & manual history).
 * - Creates a clean daily point for every new market valuation date > latestSnapshotDate (up to today),
 *   inheriting each fund's `aportado` and `participaciones` and computing `total = round2(valor * participaciones)`.
 * - Also refreshes any existing `source === 'auto-isin'` snapshot if one of the 3 fund managers published its NAV later for that same date.
 */
export function computeAutoNavSnapshotsToUpsert(state, byIsin) {
  const { funds = [], snapshots = [], snapshotItems = [] } = state || {};
  const activeFunds = funds.filter((f) => f.active !== false && f.isin);
  if (activeFunds.length === 0 || snapshots.length === 0 || !byIsin) {
    return [];
  }

  const sortedSnaps = snapshots.slice().sort((a, b) => a.date.localeCompare(b.date));
  const itemsBySnapId = new Map();
  for (const it of snapshotItems) {
    if (!itemsBySnapId.has(it.snapshotId)) itemsBySnapId.set(it.snapshotId, []);
    itemsBySnapId.get(it.snapshotId).push(it);
  }

  // Find the latest manual/excel/contribution anchor snapshot date
  let anchorSnap = sortedSnaps[0];
  for (const sn of sortedSnaps) {
    if (sn.source !== 'auto-isin') {
      anchorSnap = sn;
    }
  }

  const today = todayISO();
  const candidateDatesSet = new Set();
  for (const f of activeFunds) {
    const isin = f.isin.trim().toUpperCase();
    const fMap = byIsin[isin] || {};
    for (const dt of Object.keys(fMap)) {
      if (dt >= anchorSnap.date && dt <= today) {
        candidateDatesSet.add(dt);
      }
    }
  }

  const candidateDates = Array.from(candidateDatesSet).sort();
  if (candidateDates.length === 0) return [];

  const existingByDate = new Map(sortedSnaps.map((s) => [s.date, s]));

  // Build running state per fund starting at anchorSnap
  const runningByFund = new Map();
  for (const it of itemsBySnapId.get(anchorSnap.id) || []) {
    runningByFund.set(it.fundId, {
      valor: round4(it.valor),
      aportado: round2(it.aportado),
      participaciones: round4(it.participaciones),
    });
  }
  // Ensure any newly created fund also has an entry
  for (const f of activeFunds) {
    if (!runningByFund.has(f.id)) {
      runningByFund.set(f.id, { valor: 0, aportado: 0, participaciones: 0 });
    }
  }

  const upserts = [];

  for (const dt of candidateDates) {
    const existingSnap = existingByDate.get(dt);

    // Never overwrite manual / excel / contribution snapshots! Just advance running state from them.
    if (existingSnap && existingSnap.source !== 'auto-isin') {
      for (const it of itemsBySnapId.get(existingSnap.id) || []) {
        runningByFund.set(it.fundId, {
          valor: round4(it.valor),
          aportado: round2(it.aportado),
          participaciones: round4(it.participaciones),
        });
      }
      continue;
    }

    // Check if at least one active fund has a new NAV on date `dt`
    let anyChangeVsRunning = false;
    const nextFundVals = new Map();

    for (const f of activeFunds) {
      const isin = f.isin.trim().toUpperCase();
      const prev = runningByFund.get(f.id) || { valor: 0, aportado: 0, participaciones: 0 };
      const feedPrice = byIsin[isin] ? byIsin[isin][dt] : undefined;

      // Guardrail: reject >55% single-step glitch vs running NAV
      let chosenValor = prev.valor;
      if (Number.isFinite(feedPrice) && feedPrice > 0.05) {
        if (prev.valor <= 0 || (feedPrice / prev.valor <= 1.55 && feedPrice / prev.valor >= 0.45)) {
          chosenValor = round4(feedPrice);
        }
      }

      if (Math.abs(chosenValor - prev.valor) >= 0.0001) {
        anyChangeVsRunning = true;
      }
      nextFundVals.set(f.id, {
        valor: chosenValor,
        aportado: prev.aportado,
        participaciones: prev.participaciones,
        total: round2(chosenValor * prev.participaciones),
      });
    }

    if (!existingSnap) {
      // Skip creating a flat duplicate point if no fund changed its NAV on this day (e.g. bank holiday)
      if (!anyChangeVsRunning) continue;

      const items = activeFunds.map((f) => ({
        id: uid('sitem'),
        fundId: f.id,
        ...nextFundVals.get(f.id),
      }));

      upserts.push({
        snapshot: {
          id: uid('snap'),
          date: dt,
          notes: 'Actualización automática por ISIN',
          source: 'auto-isin',
        },
        items,
      });

      for (const [fId, st] of nextFundVals.entries()) {
        runningByFund.set(fId, st);
      }
    } else {
      // existingSnap.source === 'auto-isin': check if any item in it differs from updated feed
      const oldItems = itemsBySnapId.get(existingSnap.id) || [];
      let differsFromSaved = oldItems.length !== activeFunds.length;
      if (!differsFromSaved) {
        for (const f of activeFunds) {
          const oldIt = oldItems.find((x) => x.fundId === f.id);
          const nextSt = nextFundVals.get(f.id);
          if (
            !oldIt ||
            Math.abs(round4(oldIt.valor) - nextSt.valor) >= 0.0001 ||
            Math.abs(round2(oldIt.aportado) - nextSt.aportado) >= 0.01 ||
            Math.abs(round4(oldIt.participaciones) - nextSt.participaciones) >= 0.0001
          ) {
            differsFromSaved = true;
            break;
          }
        }
      }

      if (differsFromSaved) {
        const items = activeFunds.map((f) => ({
          id: uid('sitem'),
          fundId: f.id,
          ...nextFundVals.get(f.id),
        }));
        upserts.push({
          snapshot: {
            ...existingSnap,
            source: 'auto-isin',
          },
          items,
        });
      }

      for (const [fId, st] of nextFundVals.entries()) {
        runningByFund.set(fId, st);
      }
    }
  }

  return upserts;
}

/**
 * Helper to look up the best known NAV for a fund on `targetDate` (from ISIN feed or closest snapshot <= targetDate).
 */
export function resolveFundNavForDate(fund, targetDate, byIsin, timeline) {
  const isin = (fund?.isin || '').trim().toUpperCase();
  if (isin && byIsin && byIsin[isin]) {
    if (byIsin[isin][targetDate]) {
      return { valor: round4(byIsin[isin][targetDate]), source: 'isin-exact' };
    }
    const priorFeedDates = Object.keys(byIsin[isin])
      .filter((d) => d <= targetDate)
      .sort();
    if (priorFeedDates.length > 0) {
      const bestDt = priorFeedDates[priorFeedDates.length - 1];
      return { valor: round4(byIsin[isin][bestDt]), source: `isin-${bestDt}` };
    }
  }

  if (Array.isArray(timeline) && timeline.length > 0) {
    for (let i = timeline.length - 1; i >= 0; i--) {
      if (timeline[i].date <= targetDate) {
        const it = timeline[i].items.find((x) => x.fundId === fund.id);
        if (it && it.valor > 0) return { valor: round4(it.valor), source: `snap-${timeline[i].date}` };
      }
    }
    const lastIt = timeline[timeline.length - 1].items.find((x) => x.fundId === fund.id);
    if (lastIt && lastIt.valor > 0) return { valor: round4(lastIt.valor), source: 'latest-snap' };
  }

  return { valor: 0, source: 'none' };
}

/**
 * Builds the list of snapshot upserts needed to record a 1-step Contribution (`+amountEUR` into `fundId` on `date`)
 * AND forward-propagates `+amountEUR` (`aportado`) and `+addedShares` (`participaciones`) across any subsequent snapshots (`date > contribDate`)!
 */
export function buildContributionUpserts({
  funds,
  timeline,
  byIsin,
  fundId,
  date,
  amountEUR,
  overrideNav = null,
  overrideAddedShares = null,
  linkedTransactionId = null,
}) {
  const activeFunds = funds.filter((f) => f.active !== false);
  const targetFund = funds.find((f) => f.id === fundId);
  if (!targetFund) throw new Error('Selecciona un fondo válido.');
  const addAmount = round2(Number(amountEUR) || 0);
  if (addAmount <= 0) throw new Error('Introduce un importe de aportación mayor que 0,00 €.');

  const navInfo = resolveFundNavForDate(targetFund, date, byIsin, timeline);
  const effectiveNav =
    overrideNav && Number(overrideNav) > 0 ? round4(Number(overrideNav)) : navInfo.valor;
  if (effectiveNav <= 0) {
    throw new Error('No se encontró valor liquidativo para ese fondo; indícalo manualmente en opciones avanzadas.');
  }

  const addedShares =
    overrideAddedShares && Number(overrideAddedShares) > 0
      ? round4(Number(overrideAddedShares))
      : round4(addAmount / effectiveNav);

  // Find reference snapshot on or before `date`
  const exactSnap = timeline.find((s) => s.date === date) || null;
  let priorSnap = null;
  for (let i = timeline.length - 1; i >= 0; i--) {
    if (timeline[i].date < date) {
      priorSnap = timeline[i];
      break;
    }
  }
  const baseSnap = exactSnap || priorSnap || (timeline.length > 0 ? timeline[0] : null);

  const targetDateItems = activeFunds.map((f) => {
    const baseIt = baseSnap ? baseSnap.items.find((x) => x.fundId === f.id) : null;
    const otherNav =
      f.id === fundId
        ? effectiveNav
        : exactSnap && baseIt
        ? round4(baseIt.valor)
        : resolveFundNavForDate(f, date, byIsin, timeline).valor || (baseIt ? round4(baseIt.valor) : 0);

    const prevAp = baseIt ? round2(baseIt.aportado) : 0;
    const prevPart = baseIt ? round4(baseIt.participaciones) : 0;

    const nextAp = f.id === fundId ? round2(prevAp + addAmount) : prevAp;
    const nextPart = f.id === fundId ? round4(prevPart + addedShares) : prevPart;
    const nextTotal = round2(otherNav * nextPart);

    return {
      fundId: f.id,
      valor: otherNav,
      aportado: nextAp,
      participaciones: nextPart,
      total: nextTotal,
    };
  });

  const upserts = [
    {
      snapshot: {
        id: exactSnap ? exactSnap.id : undefined,
        date,
        notes: exactSnap && exactSnap.notes ? exactSnap.notes : `Aportación +${addAmount.toFixed(2).replace('.', ',')} €`,
        source: 'contribution',
        linkedTransactionId: linkedTransactionId || (exactSnap ? exactSnap.linkedTransactionId : null),
      },
      items: targetDateItems,
    },
  ];

  // Forward-propagate +addAmount and +addedShares to any newer snapshots (date > contribution date)
  for (const futureSnap of timeline) {
    if (futureSnap.date <= date) continue;
    const updatedFutureItems = futureSnap.items.map((it) => {
      if (it.fundId !== fundId) {
        return {
          fundId: it.fundId,
          valor: it.valor,
          aportado: it.aportado,
          participaciones: it.participaciones,
          total: it.total,
        };
      }
      const nextAp = round2(it.aportado + addAmount);
      const nextPart = round4(it.participaciones + addedShares);
      return {
        fundId: it.fundId,
        valor: it.valor,
        aportado: nextAp,
        participaciones: nextPart,
        total: round2(it.valor * nextPart),
      };
    });

    upserts.push({
      snapshot: {
        id: futureSnap.id,
        date: futureSnap.date,
        notes: futureSnap.notes,
        source: futureSnap.source,
        linkedTransactionId: futureSnap.linkedTransactionId,
      },
      items: updatedFutureItems,
    });
  }

  return {
    upserts,
    effectiveNav,
    addedShares,
    addAmount,
  };
}
