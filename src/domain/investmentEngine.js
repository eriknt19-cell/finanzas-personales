// Module B Investment Analytics Engine:
// Homogeneous Recalculation from Raw Inputs (VALOR, APORTADO, PARTICIPACIONES, TOTAL),
// Total Return %, Annualized Return % (XIRR / TIR & TWR), and Market vs Contribution Decomposition

import { round2, round4 } from './formatters.js';

function isoToUTCDate(iso) {
  const [y, m, d] = String(iso).split('-').map(Number);
  return Date.UTC(y || 2026, (m || 1) - 1, d || 1);
}

function daysBetweenISO(startISO, endISO) {
  return (isoToUTCDate(endISO) - isoToUTCDate(startISO)) / 86400000;
}

/**
 * Robust XIRR (Annualized Money-Weighted Internal Rate of Return / TIR Anualizada) solver.
 * Uses bracketed bisection + Newton-Raphson refinement so it never diverges.
 * cashflows: Array<{ date: 'YYYY-MM-DD', amount: number }> (contributions < 0, terminal value > 0)
 * Returns annualized percentage (e.g. 10.84 for +10,84% TAE) or null if insufficient time span.
 */
export function computeXIRR(cashflows) {
  if (!Array.isArray(cashflows) || cashflows.length < 2) return null;
  const sorted = cashflows
    .filter((c) => c && c.date && Number.isFinite(c.amount) && Math.abs(c.amount) > 0.001)
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date));

  if (sorted.length < 2) return null;
  const hasNeg = sorted.some((c) => c.amount < 0);
  const hasPos = sorted.some((c) => c.amount > 0);
  if (!hasNeg || !hasPos) return null;

  const t0 = isoToUTCDate(sorted[0].date);
  const totalDays = (isoToUTCDate(sorted[sorted.length - 1].date) - t0) / 86400000;
  if (totalDays < 7) return null;

  const pts = sorted.map((c) => ({
    years: (isoToUTCDate(c.date) - t0) / (86400000 * 365.25),
    amount: c.amount,
  }));

  const npv = (rate) => {
    const base = 1 + rate;
    if (base <= 1e-6) return Infinity;
    let sum = 0;
    for (let i = 0; i < pts.length; i++) {
      sum += pts[i].amount / Math.pow(base, pts[i].years);
    }
    return sum;
  };

  let low = -0.95;
  let high = 5.0; // +500% / yr upper bracket
  let fLow = npv(low);
  let fHigh = npv(high);

  if (fLow * fHigh > 0) {
    high = 20.0;
    fHigh = npv(high);
    if (fLow * fHigh > 0) return null;
  }

  let mid = 0.08;
  for (let iter = 0; iter < 70; iter++) {
    mid = (low + high) / 2;
    const fMid = npv(mid);
    if (Math.abs(fMid) < 1e-7 || (high - low) < 1e-7) break;
    if (fLow * fMid <= 0) {
      high = mid;
      fHigh = fMid;
    } else {
      low = mid;
      fLow = fMid;
    }
  }

  return round2(mid * 100);
}

/**
 * Builds cashflows for XIRR combining pre-snapshot annualSummaries (e.g. 2024, 2025)
 * with exact dated snapshot contribution deltas + current terminal valuation.
 */
function buildEntityCashflows(entityPoints, priorAnnualRecords, latestDate) {
  if (!entityPoints || entityPoints.length === 0) return [];
  const firstPt = entityPoints[0];
  const lastPt = entityPoints[entityPoints.length - 1];
  const firstYear = Number(firstPt.date.slice(0, 4));

  const flows = [];
  const priorYears = (priorAnnualRecords || [])
    .filter((a) => Number(a.year) < firstYear && Number(a.aportado) > 0)
    .sort((a, b) => a.year - b.year);

  if (priorYears.length > 0) {
    let priorSum = 0;
    for (const py of priorYears) {
      const amt = round2(py.aportado);
      priorSum += amt;
      flows.push({ date: `${py.year}-07-01`, amount: -amt });
    }
    const remainingBeforeFirstSnap = round2(firstPt.aportado - priorSum);
    if (remainingBeforeFirstSnap > 0.01) {
      // Midpoint between Jan 1 of firstYear and firstPt.date
      const jan1 = `${firstYear}-01-01`;
      const halfDays = Math.max(1, Math.round(daysBetweenISO(jan1, firstPt.date) / 2));
      const midMs = isoToUTCDate(jan1) + halfDays * 86400000;
      const md = new Date(midMs);
      const midISO = `${md.getUTCFullYear()}-${String(md.getUTCMonth() + 1).padStart(2, '0')}-${String(md.getUTCDate()).padStart(2, '0')}`;
      flows.push({ date: midISO, amount: -remainingBeforeFirstSnap });
    } else if (remainingBeforeFirstSnap < -0.01 && flows.length > 0) {
      // Scale prior flows proportionally if historical table slightly exceeds firstPt.aportado
      const scale = firstPt.aportado / priorSum;
      for (const fl of flows) fl.amount = round2(fl.amount * scale);
    }
  } else {
    // No multi-year L:O summary available: measure annualized MWRR from first snapshot valuation
    flows.push({
      date: firstPt.date,
      amount: -round2(firstPt.total > 0 ? firstPt.total : firstPt.aportado),
    });
  }

  // Subsequent dated contribution deltas across snapshots
  for (let i = 1; i < entityPoints.length; i++) {
    const deltaAp = round2(entityPoints[i].aportado - entityPoints[i - 1].aportado);
    if (Math.abs(deltaAp) > 0.01) {
      flows.push({ date: entityPoints[i].date, amount: -deltaAp });
    }
  }

  // Terminal market valuation
  flows.push({ date: latestDate || lastPt.date, amount: round2(lastPt.total) });
  return flows;
}

/**
 * Computes Time-Weighted Return (TWR) across the tracked snapshots timeline:
 * chains (1 + r_t) where r_t = efectoMercadoEUR / (prevTotal + max(0, nuevaAportacionEUR))
 */
function computeSnapshotTWR(points) {
  if (!points || points.length < 2) {
    return { twrPeriodPct: 0, twrAnnualizedPct: null, trackedDays: 0 };
  }
  let growth = 1;
  for (let i = 1; i < points.length; i++) {
    const p = points[i];
    const prev = points[i - 1];
    const base = prev.total + Math.max(0, p.aportado - prev.aportado);
    if (base > 0) {
      const r = (p.total - prev.total - (p.aportado - prev.aportado)) / base;
      growth *= Math.max(0.01, 1 + r);
    }
  }
  const twrPeriodPct = round2((growth - 1) * 100);
  const trackedDays = Math.round(daysBetweenISO(points[0].date, points[points.length - 1].date));
  const twrAnnualizedPct =
    trackedDays >= 14 ? round2((Math.pow(growth, 365.25 / trackedDays) - 1) * 100) : null;

  return { twrPeriodPct, twrAnnualizedPct, trackedDays };
}

export function buildInvestmentTimeline(funds, snapshots, snapshotItems, annualSummaries = []) {
  const fundMap = new Map(funds.map((f) => [f.id, f]));
  const itemsBySnap = new Map();

  for (const item of snapshotItems) {
    if (!itemsBySnap.has(item.snapshotId)) itemsBySnap.set(item.snapshotId, []);
    itemsBySnap.get(item.snapshotId).push(item);
  }

  const sortedSnapshots = snapshots.slice().sort((a, b) => a.date.localeCompare(b.date));

  const prevByFund = new Map();
  let prevPortfolio = null;

  const timeline = sortedSnapshots.map((snap, snapIndex) => {
    const rawItems = itemsBySnap.get(snap.id) || [];
    const portfolioTotal = round2(rawItems.reduce((acc, it) => acc + (Number(it.total) || 0), 0));
    const portfolioAportado = round2(rawItems.reduce((acc, it) => acc + (Number(it.aportado) || 0), 0));
    const portfolioGanancia = round2(portfolioTotal - portfolioAportado);
    const portfolioRentabilidadPct =
      portfolioAportado > 0 ? round2((portfolioTotal / portfolioAportado - 1) * 100) : 0;

    let deltaTotalEUR = 0;
    let deltaTotalPct = null;
    let nuevaAportacionEUR = 0;
    let efectoMercadoEUR = 0;
    let efectoMercadoPct = null;

    if (prevPortfolio) {
      deltaTotalEUR = round2(portfolioTotal - prevPortfolio.total);
      deltaTotalPct =
        prevPortfolio.total > 0 ? round2((deltaTotalEUR / prevPortfolio.total) * 100) : 0;
      nuevaAportacionEUR = round2(portfolioAportado - prevPortfolio.aportado);
      efectoMercadoEUR = round2(deltaTotalEUR - nuevaAportacionEUR);
      const capitalBase = prevPortfolio.total + Math.max(0, nuevaAportacionEUR);
      efectoMercadoPct = capitalBase > 0 ? round2((efectoMercadoEUR / capitalBase) * 100) : 0;
    }

    const enrichedItems = rawItems
      .map((it) => {
        const fund = fundMap.get(it.fundId) || {
          id: it.fundId,
          name: 'Fondo desconocido',
          isin: '',
          color: '#64748b',
          order: 999,
        };
        const valor = round4(it.valor);
        const aportado = round2(it.aportado);
        const participaciones = round4(it.participaciones);
        const total = round2(it.total);
        const ganancia = round2(total - aportado);
        const rentabilidadPct = aportado > 0 ? round2((total / aportado - 1) * 100) : 0;
        const pesoPct = portfolioTotal > 0 ? round2((total / portfolioTotal) * 100) : 0;

        const prevFund = prevByFund.get(it.fundId);
        let fDeltaTotalEUR = 0;
        let fDeltaTotalPct = null;
        let fNuevaAportacionEUR = 0;
        let fNuevasParticipaciones = 0;
        let fEfectoMercadoEUR = 0;
        let fEfectoMercadoPct = null;
        let fDeltaValorPct = null;

        if (prevFund) {
          fDeltaTotalEUR = round2(total - prevFund.total);
          fDeltaTotalPct = prevFund.total > 0 ? round2((fDeltaTotalEUR / prevFund.total) * 100) : 0;
          fNuevaAportacionEUR = round2(aportado - prevFund.aportado);
          fNuevasParticipaciones = round4(participaciones - prevFund.participaciones);
          fEfectoMercadoEUR = round2(fDeltaTotalEUR - fNuevaAportacionEUR);
          const base = prevFund.total + Math.max(0, fNuevaAportacionEUR);
          fEfectoMercadoPct = base > 0 ? round2((fEfectoMercadoEUR / base) * 100) : 0;
          fDeltaValorPct = prevFund.valor > 0 ? round2(((valor - prevFund.valor) / prevFund.valor) * 100) : 0;
        } else if (snapIndex > 0 && aportado > 0) {
          // First entry into a newly added fund after portfolio inception
          fDeltaTotalEUR = total;
          fNuevaAportacionEUR = aportado;
          fNuevasParticipaciones = participaciones;
          fEfectoMercadoEUR = round2(total - aportado);
          fEfectoMercadoPct = aportado > 0 ? round2((fEfectoMercadoEUR / aportado) * 100) : 0;
        }

        const record = {
          id: it.id,
          snapshotId: snap.id,
          fundId: it.fundId,
          fund,
          valor,
          aportado,
          participaciones,
          total,
          ganancia,
          rentabilidadPct,
          pesoPct,
          hasPrev: Boolean(prevFund) || (snapIndex > 0 && aportado > 0),
          deltaTotalEUR: fDeltaTotalEUR,
          deltaTotalPct: fDeltaTotalPct,
          nuevaAportacionEUR: fNuevaAportacionEUR,
          nuevasParticipaciones: fNuevasParticipaciones,
          efectoMercadoEUR: fEfectoMercadoEUR,
          efectoMercadoPct: fEfectoMercadoPct,
          deltaValorPct: fDeltaValorPct,
        };

        prevByFund.set(it.fundId, record);
        return record;
      })
      .sort((a, b) => (a.fund.order || 0) - (b.fund.order || 0));

    const snapSummary = {
      id: snap.id,
      index: snapIndex,
      date: snap.date,
      notes: snap.notes || '',
      source: snap.source || 'manual',
      linkedTransactionId: snap.linkedTransactionId || null,
      total: portfolioTotal,
      aportado: portfolioAportado,
      ganancia: portfolioGanancia,
      rentabilidadPct: portfolioRentabilidadPct,
      hasPrev: Boolean(prevPortfolio),
      deltaTotalEUR,
      deltaTotalPct,
      nuevaAportacionEUR,
      efectoMercadoEUR,
      efectoMercadoPct,
      items: enrichedItems,
    };

    prevPortfolio = snapSummary;
    return snapSummary;
  });

  const latest = timeline.length > 0 ? timeline[timeline.length - 1] : null;
  const first = timeline.length > 0 ? timeline[0] : null;

  const seriesByFund = new Map();
  for (const f of funds) {
    seriesByFund.set(f.id, { fund: f, points: [] });
  }
  for (const snap of timeline) {
    for (const item of snap.items) {
      if (!seriesByFund.has(item.fundId)) {
        seriesByFund.set(item.fundId, { fund: item.fund, points: [] });
      }
      seriesByFund.get(item.fundId).points.push({
        date: snap.date,
        snapshotId: snap.id,
        ...item,
      });
    }
  }

  // Compute Annualized Return (XIRR / TIR + TWR) for total portfolio and per fund
  let annualizedMetrics = {
    xirrPct: null,
    hasMultiYearHistory: false,
    inceptionYear: first ? Number(first.date.slice(0, 4)) : null,
    twrPeriodPct: 0,
    twrAnnualizedPct: null,
    trackedDays: 0,
    byFund: new Map(),
  };

  if (latest && timeline.length > 0) {
    const portfolioFlows = buildEntityCashflows(timeline, annualSummaries, latest.date);
    const portfolioXirr = computeXIRR(portfolioFlows);
    const portfolioTwr = computeSnapshotTWR(timeline);
    const priorAnnualsExist = (annualSummaries || []).some(
      (a) => Number(a.year) < Number(first.date.slice(0, 4)) && Number(a.aportado) > 0
    );
    const minAnnualYear = priorAnnualsExist
      ? Math.min(...annualSummaries.filter((a) => a.aportado > 0).map((a) => Number(a.year)))
      : Number(first.date.slice(0, 4));

    const byFund = new Map();
    for (const [fId, entry] of seriesByFund.entries()) {
      if (entry.points.length === 0) continue;
      const f = entry.fund;
      const matchingAnnuals = (annualSummaries || []).filter(
        (a) =>
          (f.isin && a.isin && a.isin.toUpperCase() === f.isin.toUpperCase()) ||
          (f.isin && a.fundKey && a.fundKey.toUpperCase() === f.isin.toUpperCase()) ||
          (a.fundName && a.fundName.toUpperCase() === f.name.toUpperCase())
      );
      const fFlows = buildEntityCashflows(entry.points, matchingAnnuals, latest.date);
      const fXirr = computeXIRR(fFlows);
      const fTwr = computeSnapshotTWR(entry.points);
      byFund.set(fId, {
        xirrPct: fXirr,
        twrPeriodPct: fTwr.twrPeriodPct,
        twrAnnualizedPct: fTwr.twrAnnualizedPct,
        hasMultiYearHistory: matchingAnnuals.some((a) => Number(a.year) < Number(entry.points[0].date.slice(0, 4))),
      });
    }

    // Enrich latest.items directly with annualizedPct for effortless table rendering
    for (const it of latest.items) {
      const fm = byFund.get(it.fundId);
      it.annualizedXirrPct = fm ? fm.xirrPct : null;
      it.annualizedTwrPct = fm ? fm.twrAnnualizedPct : null;
    }

    annualizedMetrics = {
      xirrPct: portfolioXirr,
      hasMultiYearHistory: priorAnnualsExist,
      inceptionYear: minAnnualYear,
      ...portfolioTwr,
      byFund,
    };
  }

  return {
    timeline,
    latest,
    first,
    seriesByFund,
    annualized: annualizedMetrics,
  };
}

/**
 * Helper for Smart Pre-fill for a new or same-day snapshot on targetDate.
 * If a snapshot already exists on targetDate, pre-loads its exact values for instant editing;
 * otherwise copies APORTADO and PARTICIPACIONES from the latest prior snapshot.
 */
export function buildPrefilledSnapshotDraft(funds, timeline, targetDate) {
  const activeFunds = funds.filter((f) => f.active !== false);
  const exactMatch = timeline.find((s) => s.date === targetDate) || null;

  let refSnap = exactMatch;
  if (!refSnap) {
    for (let i = timeline.length - 1; i >= 0; i--) {
      if (timeline[i].date <= targetDate) {
        refSnap = timeline[i];
        break;
      }
    }
  }
  if (!refSnap && timeline.length > 0) {
    refSnap = timeline[timeline.length - 1];
  }

  const refItemByFund = new Map();
  if (refSnap) {
    for (const it of refSnap.items) {
      refItemByFund.set(it.fundId, it);
    }
  }

  return {
    existingSnapshotId: exactMatch ? exactMatch.id : null,
    referenceSnapshotDate: refSnap ? refSnap.date : null,
    rows: activeFunds.map((f) => {
      const prev = refItemByFund.get(f.id);
      return {
        fundId: f.id,
        fundName: f.name,
        isin: f.isin,
        color: f.color,
        prevValor: prev ? prev.valor : 0,
        prevAportado: prev ? prev.aportado : 0,
        prevParticipaciones: prev ? prev.participaciones : 0,
        prevTotal: prev ? prev.total : 0,
        valor: prev ? String(prev.valor).replace('.', ',') : '',
        aportado: prev ? String(prev.aportado).replace('.', ',') : '0',
        participaciones: prev ? String(prev.participaciones).replace('.', ',') : '0',
      };
    }),
  };
}
