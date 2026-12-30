// Module B Investment Analytics Engine:
// Homogeneous Recalculation from Raw Inputs (VALOR, APORTADO, PARTICIPACIONES, TOTAL),
// Total Return %, Annualized Return % (XIRR / TIR & TWR), Market vs Contribution Decomposition,
// Average Buy Price & Peak Drawdown (4.2), and Buy-Only DCA Rebalance Calculator (4.1)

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
  let high = 5.0;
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
    if (Math.abs(fMid) < 1e-7 || high - low < 1e-7) break;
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
      const jan1 = `${firstYear}-01-01`;
      const halfDays = Math.max(1, Math.round(daysBetweenISO(jan1, firstPt.date) / 2));
      const midMs = isoToUTCDate(jan1) + halfDays * 86400000;
      const md = new Date(midMs);
      const midISO = `${md.getUTCFullYear()}-${String(md.getUTCMonth() + 1).padStart(2, '0')}-${String(md.getUTCDate()).padStart(2, '0')}`;
      flows.push({ date: midISO, amount: -remainingBeforeFirstSnap });
    } else if (remainingBeforeFirstSnap < -0.01 && flows.length > 0) {
      const scale = firstPt.aportado / priorSum;
      for (const fl of flows) fl.amount = round2(fl.amount * scale);
    }
  } else {
    flows.push({
      date: firstPt.date,
      amount: -round2(firstPt.total > 0 ? firstPt.total : firstPt.aportado),
    });
  }

  for (let i = 1; i < entityPoints.length; i++) {
    const deltaAp = round2(entityPoints[i].aportado - entityPoints[i - 1].aportado);
    if (Math.abs(deltaAp) > 0.01) {
      flows.push({ date: entityPoints[i].date, amount: -deltaAp });
    }
  }

  flows.push({ date: latestDate || lastPt.date, amount: round2(lastPt.total) });
  return flows;
}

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
  const maxValorByFund = new Map();
  let prevPortfolio = null;
  let runningMaxPortfolioTotal = 0;

  const timeline = sortedSnapshots.map((snap, snapIndex) => {
    const rawItems = itemsBySnap.get(snap.id) || [];
    const portfolioTotal = round2(rawItems.reduce((acc, it) => acc + (Number(it.total) || 0), 0));
    const portfolioAportado = round2(rawItems.reduce((acc, it) => acc + (Number(it.aportado) || 0), 0));
    const portfolioGanancia = round2(portfolioTotal - portfolioAportado);
    const portfolioRentabilidadPct =
      portfolioAportado > 0 ? round2((portfolioTotal / portfolioAportado - 1) * 100) : 0;

    runningMaxPortfolioTotal = round2(Math.max(runningMaxPortfolioTotal, portfolioTotal));
    const portfolioDrawdownPct =
      runningMaxPortfolioTotal > 0
        ? round2(((portfolioTotal - runningMaxPortfolioTotal) / runningMaxPortfolioTotal) * 100)
        : 0;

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

        // 4.2 Average Buy Price (Coste medio por participación) & Drawdown from Peak NAV
        const precioMedioCompra = participaciones > 0 ? round4(aportado / participaciones) : 0;
        const vsPrecioMedioPct =
          precioMedioCompra > 0 ? round2(((valor - precioMedioCompra) / precioMedioCompra) * 100) : 0;
        const prevMaxValor = maxValorByFund.get(it.fundId) || 0;
        const maxValor = round4(Math.max(prevMaxValor, valor));
        maxValorByFund.set(it.fundId, maxValor);
        const drawdownPct = maxValor > 0 ? round2(((valor - maxValor) / maxValor) * 100) : 0;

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
          prevValor: prevFund ? prevFund.valor : null,
          aportado,
          participaciones,
          total,
          ganancia,
          rentabilidadPct,
          pesoPct,
          precioMedioCompra,
          vsPrecioMedioPct,
          maxValor,
          drawdownPct,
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
      createdAt: snap.createdAt || null,
      updatedAt: snap.updatedAt || null,
      linkedTransactionId: snap.linkedTransactionId || null,
      total: portfolioTotal,
      aportado: portfolioAportado,
      ganancia: portfolioGanancia,
      rentabilidadPct: portfolioRentabilidadPct,
      maxTotal: runningMaxPortfolioTotal,
      drawdownPct: portfolioDrawdownPct,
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
 * 4.1 Initializes sensible target weights (%) summing to 100% if user hasn't saved custom ones yet.
 */
export function getInitialTargetWeightsMap(funds, latestSnapshot) {
  const activeFunds = (funds || []).filter((f) => f.active !== false);
  const map = {};
  if (activeFunds.length === 0) return map;

  const hasSavedTargets = activeFunds.some(
    (f) => f.targetWeightPct !== null && f.targetWeightPct !== undefined && Number.isFinite(Number(f.targetWeightPct))
  );

  if (hasSavedTargets) {
    for (const f of activeFunds) {
      map[f.id] = Number(f.targetWeightPct) || 0;
    }
    return map;
  }

  // Default to rounded current weights summing to 100% (or equal split if portfolio is empty)
  const total = latestSnapshot ? Number(latestSnapshot.total) || 0 : 0;
  let runningSum = 0;
  activeFunds.forEach((f, idx) => {
    if (idx === activeFunds.length - 1) {
      map[f.id] = round2(Math.max(0, 100 - runningSum));
    } else if (total > 0) {
      const it = latestSnapshot.items.find((x) => x.fundId === f.id);
      const w = Math.round(((it ? it.total : 0) / total) * 100);
      map[f.id] = w;
      runningSum += w;
    } else {
      const w = Math.round(100 / activeFunds.length);
      map[f.id] = w;
      runningSum += w;
    }
  });
  return map;
}

/**
 * 4.1 Buy-Only DCA Rebalance Calculator (Water-Filling Simplex Projection)
 * Distributes `contributionEUR` across underweight funds without selling overweight funds.
 */
export function computeRebalancePlan(funds, latestSnapshot, targetWeightsMap = {}, contributionEUR = 0) {
  const activeFunds = (funds || []).filter((f) => f.active !== false);
  const contrib = Math.max(0, round2(Number(contributionEUR) || 0));
  const currentByFund = new Map();
  if (latestSnapshot && Array.isArray(latestSnapshot.items)) {
    for (const it of latestSnapshot.items) {
      currentByFund.set(it.fundId, round2(it.total));
    }
  }

  const currentPortfolioTotal = round2(
    activeFunds.reduce((acc, f) => acc + (currentByFund.get(f.id) || 0), 0)
  );

  const rawWeights = activeFunds.map((f) => Math.max(0, Number(targetWeightsMap[f.id]) || 0));
  const weightSumPct = round2(rawWeights.reduce((a, b) => a + b, 0));

  const buyByFund = new Map(activeFunds.map((f) => [f.id, 0]));

  if (contrib > 0 && weightSumPct > 0) {
    let candidates = activeFunds
      .map((f, idx) => ({
        fundId: f.id,
        curVal: currentByFund.get(f.id) || 0,
        normW: rawWeights[idx] / weightSumPct,
      }))
      .filter((c) => c.normW > 0);

    let guard = 0;
    while (candidates.length > 0 && guard < 20) {
      guard++;
      const sumW = candidates.reduce((a, c) => a + c.normW, 0);
      const sumV = candidates.reduce((a, c) => a + c.curVal, 0);
      if (sumW <= 0) break;

      let removedAny = false;
      const nextCandidates = [];
      for (const c of candidates) {
        const idealPost = (sumV + contrib) * (c.normW / sumW);
        const tentativeBuy = idealPost - c.curVal;
        if (tentativeBuy <= 1e-6) {
          buyByFund.set(c.fundId, 0);
          removedAny = true;
        } else {
          buyByFund.set(c.fundId, tentativeBuy);
          nextCandidates.push(c);
        }
      }
      if (!removedAny) break;
      candidates = nextCandidates;
    }

    // Round to exact cents so sum === contrib
    let roundedSum = 0;
    let largestFundId = null;
    let largestBuy = -1;
    for (const f of activeFunds) {
      const b = round2(Math.max(0, buyByFund.get(f.id) || 0));
      buyByFund.set(f.id, b);
      roundedSum = round2(roundedSum + b);
      if (b > largestBuy) {
        largestBuy = b;
        largestFundId = f.id;
      }
    }
    const diff = round2(contrib - roundedSum);
    if (largestFundId && Math.abs(diff) > 0 && Math.abs(diff) <= 0.2) {
      buyByFund.set(largestFundId, round2((buyByFund.get(largestFundId) || 0) + diff));
    }
  }

  const postPortfolioTotal = round2(currentPortfolioTotal + contrib);

  const rows = activeFunds.map((f, idx) => {
    const currentTotal = currentByFund.get(f.id) || 0;
    const currentPct = currentPortfolioTotal > 0 ? round2((currentTotal / currentPortfolioTotal) * 100) : 0;
    const targetPct = round2(rawWeights[idx]);
    const buyEUR = buyByFund.get(f.id) || 0;
    const postTotal = round2(currentTotal + buyEUR);
    const postPct = postPortfolioTotal > 0 ? round2((postTotal / postPortfolioTotal) * 100) : 0;
    const gapPct = round2(currentPct - targetPct);
    const latestIt = latestSnapshot ? latestSnapshot.items.find((x) => x.fundId === f.id) : null;
    const estShares =
      latestIt && latestIt.valor > 0 && buyEUR > 0 ? round4(buyEUR / latestIt.valor) : 0;

    return {
      fundId: f.id,
      fund: f,
      currentTotal,
      currentPct,
      targetPct,
      gapPct,
      buyEUR,
      estShares,
      postTotal,
      postPct,
    };
  });

  return {
    rows,
    weightSumPct,
    currentPortfolioTotal,
    contributionEUR: contrib,
    postPortfolioTotal,
  };
}

/**
 * Helper for Smart Pre-fill for a new or same-day snapshot on targetDate.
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
