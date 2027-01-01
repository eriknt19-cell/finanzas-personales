// Module A & C Financial Engine: 50/30/20 (4 Separate Blocks), Flexible Paycheck / Fixed-Day / Custom Cycles,
// Global Net Worth & Emergency Goal, 30-Day Cycle Spendable Pace, Subcategory Limits, Visual Calendar & Annual Savings Rate

import { round2, formatDateES, formatMonthYearES, formatShortMonthES, todayISO } from './formatters.js';

export const BLOCK_META = {
  needs: {
    key: 'needs',
    label: 'Necesidades',
    shortLabel: 'Necesidades',
    isConsumption: true,
    color: '#1464a5',
    description: 'Vivienda, facturas básicas, supermercado, transporte, salud.',
  },
  wants: {
    key: 'wants',
    label: 'No necesidades / Deseos',
    shortLabel: 'Deseos',
    isConsumption: true,
    color: '#e57a24',
    description: 'Ocio, restaurantes, viajes, suscripciones, compras.',
  },
  savings: {
    key: 'savings',
    label: 'Ahorro líquido',
    shortLabel: 'Ahorro líquido',
    isConsumption: false,
    color: '#028484',
    description: 'Fondo de emergencia, efectivo y cuenta remunerada.',
  },
  investment: {
    key: 'investment',
    label: 'Inversión',
    shortLabel: 'Inversión',
    isConsumption: false,
    color: '#5b4cc4',
    description: 'Aportaciones a cartera de fondos indexados y activos.',
  },
};

function isoToUTC(iso) {
  const [y, m, d] = String(iso || todayISO()).split('-').map(Number);
  return Date.UTC(y || 2026, (m || 1) - 1, d || 1);
}

export function shiftISODate(iso, deltaDays) {
  const ms = isoToUTC(iso) + (Number(deltaDays) || 0) * 86400000;
  const dt = new Date(ms);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

export function daysBetweenInclusive(startISO, endISO) {
  return Math.round((isoToUTC(endISO) - isoToUTC(startISO)) / 86400000) + 1;
}

export function clampedMonthDayISO(year, month, desiredDay) {
  const daysInMonth = new Date(year, month, 0).getDate();
  const d = Math.max(1, Math.min(daysInMonth, Number(desiredDay) || 1));
  return `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/**
 * Given any date (e.g. today 2027-01-01) and a fixed start day (e.g. 21),
 * returns the { year, month } in which the active cycle started (e.g. 2026-12).
 */
export function resolveFixedDayCycleForDate(dateISO, fixedStartDay = 21) {
  const [y, m] = String(dateISO || todayISO()).split('-').map(Number);
  const year = y || new Date().getFullYear();
  const month = m || new Date().getMonth() + 1;
  const candidateStart = clampedMonthDayISO(year, month, fixedStartDay);
  if (dateISO < candidateStart) {
    return month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };
  }
  return { year, month };
}

/**
 * Builds chronological budget cycles driven by paycheck ("nómina") income transactions.
 * - If any income has `startsPayCycle === true`, strictly those incomes mark cycle starts.
 * - Otherwise falls back to fixed incomes (`incomeType !== 'variable'` and `startsPayCycle !== false`).
 * - Groups same-day paycheck markers so two entries on the same day never create a 0-day cycle.
 * - The latest cycle remains open (`end: '9999-12-31'`) until the next paycheck is recorded!
 */
export function buildPaycheckCycles(transactions = [], cycleLengthDays = 30) {
  const cycleLen = Math.max(7, Number(cycleLengthDays) || 30);
  const hasExplicitAnchors = transactions.some(
    (t) => t && t.kind === 'income' && t.startsPayCycle === true
  );

  const candidates = transactions.filter((t) => {
    if (!t || t.kind !== 'income' || !t.date) return false;
    if (hasExplicitAnchors) return t.startsPayCycle === true;
    return t.startsPayCycle !== false && t.incomeType !== 'variable';
  });

  if (candidates.length === 0) return [];

  // Group anchors by unique date ascending
  const byDate = new Map();
  for (const tx of candidates) {
    if (!byDate.has(tx.date)) {
      byDate.set(tx.date, {
        date: tx.date,
        primaryTx: tx,
        totalAnchorIncome: Number(tx.amount) || 0,
      });
    } else {
      const entry = byDate.get(tx.date);
      entry.totalAnchorIncome = round2(entry.totalAnchorIncome + (Number(tx.amount) || 0));
      if ((Number(tx.amount) || 0) > (Number(entry.primaryTx.amount) || 0)) {
        entry.primaryTx = tx;
      }
    }
  }

  const anchors = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
  const cycles = [];

  // If transactions exist prior to the first paycheck, keep them reachable as cycle 0
  let earliestTxDate = anchors[0].date;
  for (const tx of transactions) {
    if (tx && tx.date && tx.date < earliestTxDate) {
      earliestTxDate = tx.date;
    }
  }
  if (earliestTxDate < anchors[0].date) {
    const preEnd = shiftISODate(anchors[0].date, -1);
    const spanDays = Math.max(1, daysBetweenInclusive(earliestTxDate, preEnd));
    cycles.push({
      id: `pre_${earliestTxDate}`,
      isPreCycle: true,
      isOpen: false,
      start: earliestTxDate,
      end: preEnd,
      estimatedEnd: preEnd,
      anchorTxId: null,
      anchorConcept: 'Previo a 1ª nómina',
      anchorAmount: 0,
      label: `${formatDateES(earliestTxDate)} – ${formatDateES(preEnd)} (Previo)`,
      shortLabel: `${formatDateES(earliestTxDate).slice(0, 5)}–${formatDateES(preEnd).slice(0, 5)}`,
      optionLabel: `Previo (${formatDateES(earliestTxDate)} – ${formatDateES(preEnd)})`,
      monthsCount: Math.max(1, Math.round(spanDays / 30)),
    });
  }

  for (let i = 0; i < anchors.length; i++) {
    const cur = anchors[i];
    const isLast = i === anchors.length - 1;
    const start = cur.date;
    const end = isLast ? '9999-12-31' : shiftISODate(anchors[i + 1].date, -1);
    const estimatedEnd = isLast ? shiftISODate(start, cycleLen - 1) : end;
    const spanDays = Math.max(1, daysBetweenInclusive(start, estimatedEnd));
    const conceptName = (cur.primaryTx.concept || 'Nómina').trim();

    cycles.push({
      id: `pay_${cur.primaryTx.id || start}`,
      isPreCycle: false,
      isOpen: isLast,
      start,
      end,
      estimatedEnd,
      anchorTxId: cur.primaryTx.id,
      anchorConcept: conceptName,
      anchorAmount: cur.totalAnchorIncome,
      label: isLast
        ? `Desde ${formatDateES(start)} · Ciclo actual`
        : `${formatDateES(start)} – ${formatDateES(end)}`,
      shortLabel: isLast
        ? `${formatDateES(start).slice(0, 5)} → Hoy`
        : `${formatDateES(start).slice(0, 5)}–${formatDateES(end).slice(0, 5)}`,
      optionLabel: isLast
        ? `Actual · Desde ${formatDateES(start)} (${conceptName})`
        : `${formatDateES(start)} – ${formatDateES(end)} (${conceptName})`,
      monthsCount: Math.max(1, Math.round(spanDays / 30)),
    });
  }

  return cycles.map((c, idx) => ({ ...c, cycleIndex: idx }));
}

/**
 * Resolves start/end ISO bounds and labels for all supported period modes:
 * - 'paycheck'  : Driven by paycheck income transactions (stays open across month boundaries until next paycheck!)
 * - 'fixed_day' : Fixed day of month (e.g. day 21 to day 20 of next month)
 * - 'custom'    : Manual start/end date range (end optional => open cycle)
 * - 'month' | 'quarter' | 'year' : Classic calendar periods
 */
export function getPeriodBounds(filter, transactions = [], periodConfig = {}) {
  const now = new Date();
  const mode = (filter && filter.mode) || periodConfig.defaultMode || 'month';
  const year = Number(filter?.year) || now.getFullYear();
  const month = Number(filter?.month) || now.getMonth() + 1;
  const quarter = Number(filter?.quarter) || Math.floor(now.getMonth() / 3) + 1;
  const cycleLen = Math.max(7, Number(periodConfig.cycleLengthDays) || 30);

  if (mode === 'paycheck') {
    const cycles = buildPaycheckCycles(transactions, cycleLen);
    if (cycles.length > 0) {
      const requested = filter?.paycheckIndex;
      const idx =
        requested !== null && requested !== undefined && Number.isInteger(Number(requested))
          ? Math.max(0, Math.min(cycles.length - 1, Number(requested)))
          : cycles.length - 1;
      const chosen = cycles[idx];
      return {
        ...chosen,
        mode: 'paycheck',
        cycleIndex: idx,
        totalCycles: cycles.length,
        cycles,
      };
    }
    const fallbackStart = periodConfig.customStart || `${todayISO().slice(0, 7)}-01`;
    return {
      mode: 'paycheck',
      isOpen: true,
      start: fallbackStart,
      end: '9999-12-31',
      estimatedEnd: shiftISODate(fallbackStart, cycleLen - 1),
      label: `Desde ${formatDateES(fallbackStart)} · Pendiente 1ª nómina`,
      shortLabel: `Desde ${formatDateES(fallbackStart).slice(0, 5)}`,
      monthsCount: 1,
      cycleIndex: 0,
      totalCycles: 0,
      cycles: [],
    };
  }

  if (mode === 'fixed_day') {
    const startDay = Math.max(
      1,
      Math.min(31, Number(filter?.fixedStartDay ?? periodConfig.fixedStartDay) || 21)
    );
    const start = clampedMonthDayISO(year, month, startDay);
    const nextY = month === 12 ? year + 1 : year;
    const nextM = month === 12 ? 1 : month + 1;
    const nextStart = clampedMonthDayISO(nextY, nextM, startDay);
    const end = shiftISODate(nextStart, -1);
    return {
      mode: 'fixed_day',
      isOpen: false,
      fixedStartDay: startDay,
      year,
      month,
      start,
      end,
      estimatedEnd: shiftISODate(start, cycleLen - 1),
      label: `${formatDateES(start)} – ${formatDateES(end)}`,
      shortLabel: `${formatDateES(start).slice(0, 5)}–${formatDateES(end).slice(0, 5)}`,
      monthsCount: 1,
    };
  }

  if (mode === 'custom') {
    const start = filter?.customStart || periodConfig.customStart || todayISO();
    const rawEnd =
      filter?.customEnd !== undefined
        ? filter.customEnd
        : periodConfig.customEnd || '';
    if (!rawEnd) {
      return {
        mode: 'custom',
        isOpen: true,
        start,
        end: '9999-12-31',
        customEnd: '',
        estimatedEnd: shiftISODate(start, cycleLen - 1),
        label: `Desde ${formatDateES(start)} · Ciclo abierto`,
        shortLabel: `${formatDateES(start).slice(0, 5)} → Hoy`,
        monthsCount: 1,
      };
    }
    const safeEnd = rawEnd >= start ? rawEnd : start;
    const spanDays = Math.max(1, daysBetweenInclusive(start, safeEnd));
    return {
      mode: 'custom',
      isOpen: false,
      start,
      end: safeEnd,
      customEnd: safeEnd,
      estimatedEnd: safeEnd,
      label: `${formatDateES(start)} – ${formatDateES(safeEnd)}`,
      shortLabel: `${formatDateES(start).slice(0, 5)}–${formatDateES(safeEnd).slice(0, 5)}`,
      monthsCount: Math.max(1, Math.round(spanDays / 30)),
    };
  }

  if (mode === 'month') {
    const mm = String(month).padStart(2, '0');
    const lastDay = new Date(year, month, 0).getDate();
    const end = `${year}-${mm}-${String(lastDay).padStart(2, '0')}`;
    return {
      mode: 'month',
      isOpen: false,
      start: `${year}-${mm}-01`,
      end,
      estimatedEnd: end,
      label: formatMonthYearES(`${year}-${mm}`),
      shortLabel: formatShortMonthES(`${year}-${mm}`),
      monthsCount: 1,
    };
  }

  if (mode === 'quarter') {
    const startMonth = (quarter - 1) * 3 + 1;
    const endMonth = startMonth + 2;
    const lastDay = new Date(year, endMonth, 0).getDate();
    const end = `${year}-${String(endMonth).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    return {
      mode: 'quarter',
      isOpen: false,
      start: `${year}-${String(startMonth).padStart(2, '0')}-01`,
      end,
      estimatedEnd: end,
      label: `${quarter}º Trimestre ${year}`,
      shortLabel: `${quarter}T ${year}`,
      monthsCount: 3,
    };
  }

  return {
    mode: 'year',
    isOpen: false,
    start: `${year}-01-01`,
    end: `${year}-12-31`,
    estimatedEnd: `${year}-12-31`,
    label: `Año ${year}`,
    shortLabel: String(year),
    monthsCount: 12,
  };
}

/**
 * Computes the target occurrence date of a recurring monthly template (dayOfMonth 1..31)
 * inside an arbitrary cycle starting on `periodBounds.start`.
 * Example: if cycle starts 21/12/2026, day 25 -> 25/12/2026, while day 11 -> 11/01/2027!
 */
export function resolveTemplateDateInPeriod(dayOfMonth, periodBounds) {
  const startISO = (periodBounds && periodBounds.start) || todayISO();
  const [y, m, startDay] = startISO.split('-').map(Number);
  const desired = Math.max(1, Math.min(31, Number(dayOfMonth) || 1));
  if (desired >= (startDay || 1)) {
    return clampedMonthDayISO(y, m, desired);
  }
  const nextY = m === 12 ? y + 1 : y;
  const nextM = m === 12 ? 1 : m + 1;
  return clampedMonthDayISO(nextY, nextM, desired);
}

export function filterTransactionsByRange(transactions, startISO, endISO) {
  return transactions.filter((t) => t.date >= startISO && t.date <= endISO);
}

/**
 * Computes total cumulative Liquid Savings Cushion up to a reference date (or all time)
 */
export function computeLiquidSavingsBalance(transactions, initialBalance = 0, upToDate = '9999-12-31') {
  let balance = Number(initialBalance) || 0;
  for (const tx of transactions) {
    if (tx.date > upToDate) continue;
    const amt = Number(tx.amount) || 0;
    if (tx.kind === 'allocation' && tx.block === 'savings') {
      balance += amt;
    } else if (tx.kind === 'savings_withdrawal') {
      balance -= amt;
    } else if (tx.kind === 'expense' && tx.coveredBySavings) {
      balance -= amt;
    }
  }
  return round2(balance);
}

/**
 * Computes complete real-world available cash balance:
 * - totalAvailable = Fondo de emergencia + Lo que puedes gastar
 * - emergencyFund = initialLiquidSavings + Aportaciones a Ahorro líquido - Retiradas - Gastos cubiertos c/ ahorro
 * - spendableBalance = totalAvailable - emergencyFund
 */
export function computeLiquidBalances(transactions, settings = {}, upToDate = '9999-12-31') {
  const cashAdj = Number(settings.cashBalanceAdjustment) || 0;
  const initSavings = Number(settings.initialLiquidSavings) || 0;

  let cumIncome = 0;
  let cumExpenses = 0;
  let cumReimbursements = 0;
  let cumInvestmentOutflows = 0;
  let txEmergencyFlow = 0;

  for (const tx of transactions) {
    if (tx.date > upToDate) continue;
    const amt = Number(tx.amount) || 0;
    if (tx.kind === 'income') {
      cumIncome += amt;
    } else if (tx.kind === 'expense') {
      cumExpenses += amt;
      if (tx.coveredBySavings) txEmergencyFlow -= amt;
    } else if (tx.kind === 'reimbursement') {
      cumReimbursements += amt;
    } else if (tx.kind === 'allocation') {
      if (tx.block === 'investment') cumInvestmentOutflows += amt;
      else if (tx.block === 'savings') txEmergencyFlow += amt;
    } else if (tx.kind === 'savings_withdrawal') {
      txEmergencyFlow -= amt;
    }
  }

  const netTxCashFlow = round2(cumIncome - (cumExpenses - cumReimbursements) - cumInvestmentOutflows);
  const totalAvailable = round2(cashAdj + netTxCashFlow);
  const emergencyFund = round2(initSavings + txEmergencyFlow);
  const spendableBalance = round2(totalAvailable - emergencyFund);

  return {
    totalAvailable,
    emergencyFund,
    spendableBalance,
    netTxCashFlow,
    txEmergencyFlow: round2(txEmergencyFlow),
  };
}

/**
 * Global Position: Net Worth (Liquidez + Fondos), Emergency Fund Goal & Months Covered,
 * and Daily Spendable Pace (€/día) calculated over ~30-day cycles from period start!
 */
export function computeGlobalPosition(
  transactions,
  categories,
  settings = {},
  portfolioLatestTotal = 0,
  activePeriodBounds = null
) {
  const liquid = computeLiquidBalances(transactions, settings);
  const portfolioValue = round2(Number(portfolioLatestTotal) || 0);
  const netWorth = round2(liquid.totalAvailable + portfolioValue);

  const emergencyGoal =
    Number(settings.emergencyFundGoal) > 0 ? round2(Number(settings.emergencyFundGoal)) : 2000;
  const emergencyGoalPct =
    emergencyGoal > 0
      ? round2(Math.min(100, Math.max(0, (liquid.emergencyFund / emergencyGoal) * 100)))
      : 0;
  const emergencyRemainingGoal = round2(Math.max(0, emergencyGoal - liquid.emergencyFund));

  // Average basic Needs spending per cycle/month
  const catMap = new Map((categories || []).map((c) => [c.id, c]));
  const needsByMonth = new Map();
  for (const tx of transactions) {
    if (tx.kind !== 'expense' && tx.kind !== 'reimbursement') continue;
    if (tx.kind === 'expense' && tx.coveredBySavings) continue;
    const cat = catMap.get(tx.categoryId);
    const block = tx.block || (cat ? cat.block : 'needs');
    if (block !== 'needs') continue;
    const ym = String(tx.date).slice(0, 7);
    const sign = tx.kind === 'reimbursement' ? -1 : 1;
    needsByMonth.set(ym, (needsByMonth.get(ym) || 0) + sign * (Number(tx.amount) || 0));
  }
  const positiveNeedsMonths = Array.from(needsByMonth.values()).filter((v) => v > 0);
  const avgMonthlyNeeds =
    positiveNeedsMonths.length > 0
      ? round2(positiveNeedsMonths.reduce((a, b) => a + b, 0) / positiveNeedsMonths.length)
      : 0;
  const emergencyMonthsCovered =
    avgMonthlyNeeds > 0 ? round2(Math.max(0, liquid.emergencyFund) / avgMonthlyNeeds) : null;

  // Daily spendable pace (€/día) using ~30-day cycle from active period start
  const today = todayISO();
  const pCfg = settings.periodConfig || {};
  const cycleLen = Math.max(7, Number(pCfg.cycleLengthDays) || 30);

  let liveBounds = activePeriodBounds;
  if (
    !liveBounds ||
    today < liveBounds.start ||
    today > liveBounds.end ||
    liveBounds.mode === 'quarter' ||
    liveBounds.mode === 'year'
  ) {
    const defMode = pCfg.defaultMode || 'paycheck';
    if (defMode === 'fixed_day') {
      const ym = resolveFixedDayCycleForDate(today, pCfg.fixedStartDay || 21);
      liveBounds = getPeriodBounds(
        { mode: 'fixed_day', ...ym, fixedStartDay: pCfg.fixedStartDay || 21 },
        transactions,
        pCfg
      );
    } else {
      liveBounds = getPeriodBounds({ mode: defMode }, transactions, pCfg);
    }
  }

  // Always calculate ~30-day cycle from period start (or explicit custom closed end if set)
  const paceEndISO =
    liveBounds.mode === 'custom' && !liveBounds.isOpen
      ? liveBounds.end
      : shiftISODate(liveBounds.start, cycleLen - 1);

  let daysRemainingInCycle = 1;
  let paceSubtitle = '';

  if (today <= paceEndISO) {
    const countFrom = today > liveBounds.start ? today : liveBounds.start;
    daysRemainingInCycle = Math.max(1, daysBetweenInclusive(countFrom, paceEndISO));
    paceSubtitle =
      liveBounds.mode === 'custom' && !liveBounds.isOpen
        ? `${daysRemainingInCycle} ${daysRemainingInCycle === 1 ? 'día rest.' : 'días rest.'} hasta ${formatDateES(paceEndISO).slice(0, 5)}`
        : `${daysRemainingInCycle} ${daysRemainingInCycle === 1 ? 'día rest.' : 'días rest.'} (ciclo ${cycleLen}d)`;
  } else {
    daysRemainingInCycle = 1;
    const extraDays = Math.max(1, daysBetweenInclusive(paceEndISO, today) - 1);
    paceSubtitle = `Ciclo +${cycleLen}d (+${extraDays}d sin cobro)`;
  }

  const dailyPaceEUR = round2(Math.max(0, liquid.spendableBalance) / daysRemainingInCycle);

  return {
    liquid,
    portfolioValue,
    netWorth,
    emergencyGoal,
    emergencyGoalPct,
    emergencyRemainingGoal,
    avgMonthlyNeeds,
    emergencyMonthsCovered,
    daysRemainingInMonth: daysRemainingInCycle,
    daysRemainingInCycle,
    paceSubtitle,
    dailyPaceEUR,
  };
}

/**
 * Smart Concept Memory for instant autocomplete & automatic Block/Subcategory recognition
 */
export function buildConceptMemory(transactions) {
  const sorted = (transactions || []).slice().sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    return (b.createdAt || 0) - (a.createdAt || 0);
  });

  const byNormConcept = new Map();
  const conceptsList = [];

  for (const tx of sorted) {
    const raw = (tx.concept || '').trim();
    if (!raw) continue;
    const norm = raw.toLowerCase();
    if (!byNormConcept.has(norm)) {
      byNormConcept.set(norm, {
        concept: raw,
        kind: tx.kind,
        block: tx.block,
        categoryId: tx.categoryId,
        incomeType: tx.incomeType,
        startsPayCycle: tx.startsPayCycle,
        lastAmount: tx.amount,
      });
      if (conceptsList.length < 80) {
        conceptsList.push(raw);
      }
    }
  }

  return { conceptsList, byNormConcept };
}

/**
 * Computes strict 50/30/20 metrics for a given period, including subcategory limit alerts.
 */
export function compute503020Summary(transactions, categories, targets, periodBounds) {
  const periodTxs = filterTransactionsByRange(transactions, periodBounds.start, periodBounds.end);
  const catMap = new Map(categories.map((c) => [c.id, c]));
  const effectiveEnd =
    periodBounds.end >= '9999-01-01' ? periodBounds.estimatedEnd || todayISO() : periodBounds.end;
  const periodMonths =
    periodBounds.monthsCount ||
    Math.max(1, enumerateMonths(periodBounds.start.slice(0, 7), effectiveEnd.slice(0, 7)).length);

  let fixedIncome = 0;
  let variableIncome = 0;
  let extraordinaryCoveredBySavings = 0;
  let reimbursementsTotal = 0;

  const catStats = new Map();
  for (const c of categories) {
    catStats.set(c.id, {
      category: c,
      gross: 0,
      reimbursed: 0,
      net: 0,
      extraordinary: 0,
      count: 0,
    });
  }

  const ensureCatStat = (catId, fallbackBlock) => {
    if (catStats.has(catId)) return catStats.get(catId);
    const fallback = {
      category: {
        id: catId || `uncat_${fallbackBlock}`,
        name: 'Sin subcategoría',
        block: fallbackBlock || 'needs',
        color: '#64748b',
      },
      gross: 0,
      reimbursed: 0,
      net: 0,
      extraordinary: 0,
      count: 0,
    };
    catStats.set(fallback.category.id, fallback);
    return fallback;
  };

  for (const tx of periodTxs) {
    const amt = Number(tx.amount) || 0;
    if (tx.kind === 'income') {
      if (tx.incomeType === 'variable') variableIncome += amt;
      else fixedIncome += amt;
      continue;
    }

    const cat = catMap.get(tx.categoryId);
    const block = tx.block || (cat ? cat.block : 'needs');
    const stat = ensureCatStat(tx.categoryId || `uncat_${block}`, block);

    if (tx.kind === 'expense') {
      if (tx.coveredBySavings) {
        extraordinaryCoveredBySavings += amt;
        stat.extraordinary += amt;
      } else {
        stat.gross += amt;
        stat.count += 1;
      }
    } else if (tx.kind === 'reimbursement') {
      reimbursementsTotal += amt;
      stat.reimbursed += amt;
    } else if (tx.kind === 'allocation') {
      stat.gross += amt;
      stat.count += 1;
    }
  }

  const totalIncome = round2(fixedIncome + variableIncome);

  const blockTotals = {
    needs: 0,
    wants: 0,
    savings: 0,
    investment: 0,
  };

  const subcategoriesByBlock = {
    needs: [],
    wants: [],
    savings: [],
    investment: [],
  };

  for (const st of catStats.values()) {
    st.gross = round2(st.gross);
    st.reimbursed = round2(st.reimbursed);
    st.extraordinary = round2(st.extraordinary);
    st.net = round2(st.gross - st.reimbursed);

    const rawMonthlyLimit = Number(st.category.monthlyLimit) > 0 ? round2(Number(st.category.monthlyLimit)) : null;
    st.monthlyLimit = rawMonthlyLimit;
    st.effectiveLimit = rawMonthlyLimit ? round2(rawMonthlyLimit * periodMonths) : null;
    st.limitPct = st.effectiveLimit ? round2((st.net / st.effectiveLimit) * 100) : null;
    st.limitStatus = !st.effectiveLimit
      ? null
      : st.net > st.effectiveLimit
      ? 'over'
      : st.net >= st.effectiveLimit * 0.8
      ? 'warn'
      : 'ok';

    const b = st.category.block;
    if (b in blockTotals) {
      blockTotals[b] = round2(blockTotals[b] + st.net);
      if (st.gross !== 0 || st.reimbursed !== 0 || st.extraordinary !== 0 || st.category.active !== false) {
        subcategoriesByBlock[b].push(st);
      }
    }
  }

  for (const b of Object.keys(subcategoriesByBlock)) {
    subcategoriesByBlock[b].sort((x, y) => y.net - x.net);
  }

  const cleanBlockTotals = {
    needs: Math.max(0, round2(blockTotals.needs)),
    wants: Math.max(0, round2(blockTotals.wants)),
    savings: Math.max(0, round2(blockTotals.savings)),
    investment: Math.max(0, round2(blockTotals.investment)),
  };

  const buildBlockMetric = (key) => {
    const meta = BLOCK_META[key];
    const targetPct = Number(targets[key]) || 0;
    const targetAmount = round2((totalIncome * targetPct) / 100);
    const actualAmount = cleanBlockTotals[key];
    const actualPct = totalIncome > 0 ? round2((actualAmount / totalIncome) * 100) : 0;
    const deviationEUR = round2(actualAmount - targetAmount);
    const deviationPctPoints = round2(actualPct - targetPct);
    const remainingEUR = round2(targetAmount - actualAmount);

    let status = 'neutral';
    if (totalIncome > 0) {
      if (meta.isConsumption) {
        if (actualAmount <= targetAmount) status = 'good';
        else if (actualPct <= targetPct + 5) status = 'warn';
        else status = 'over';
      } else {
        if (actualAmount >= targetAmount && targetAmount > 0) status = 'good';
        else if (actualAmount >= targetAmount * 0.7) status = 'warn';
        else status = 'short';
      }
    }

    return {
      key,
      ...meta,
      targetPct,
      targetAmount,
      actualAmount,
      actualPct,
      deviationEUR,
      deviationPctPoints,
      remainingEUR,
      progressRatio: targetAmount > 0 ? actualAmount / targetAmount : 0,
      status,
      subcategories: subcategoriesByBlock[key],
    };
  };

  const blocks = {
    needs: buildBlockMetric('needs'),
    wants: buildBlockMetric('wants'),
    savings: buildBlockMetric('savings'),
    investment: buildBlockMetric('investment'),
  };

  const totalConsumption = round2(cleanBlockTotals.needs + cleanBlockTotals.wants);
  const totalFutureBlock = round2(cleanBlockTotals.savings + cleanBlockTotals.investment);
  const futureTargetPct = round2((Number(targets.savings) || 0) + (Number(targets.investment) || 0));
  const futureTargetAmount = round2((totalIncome * futureTargetPct) / 100);
  const futureActualPct = totalIncome > 0 ? round2((totalFutureBlock / totalIncome) * 100) : 0;

  const totalAssigned = round2(totalConsumption + totalFutureBlock);
  const unallocatedBudget = round2(totalIncome - totalAssigned);

  return {
    periodBounds,
    periodTransactions: periodTxs,
    fixedIncome: round2(fixedIncome),
    variableIncome: round2(variableIncome),
    totalIncome,
    totalConsumption,
    consumptionPct: totalIncome > 0 ? round2((totalConsumption / totalIncome) * 100) : 0,
    totalFutureBlock,
    futureTargetPct,
    futureTargetAmount,
    futureActualPct,
    futureDeviationEUR: round2(totalFutureBlock - futureTargetAmount),
    unallocatedBudget,
    extraordinaryCoveredBySavings: round2(extraordinaryCoveredBySavings),
    reimbursementsTotal: round2(reimbursementsTotal),
    blocks,
  };
}

/**
 * Shared helper to enrich consumption series buckets with deltas, peaks, and subcategory rankings
 */
function finalizeExpenseTrendBuckets(rawBuckets, categories) {
  const catMap = new Map(categories.map((c) => [c.id, c]));

  const series = rawBuckets.map((b) => {
    const needs = Math.max(0, round2(b.needs));
    const wants = Math.max(0, round2(b.wants));
    const total = round2(needs + wants);
    const income = round2(b.income);
    const cleanByCat = {};
    for (const [cid, val] of b.byCat.entries()) {
      cleanByCat[cid] = Math.max(0, round2(val));
    }
    return {
      ym: b.key,
      label: b.label,
      fullLabel: b.fullLabel,
      needs,
      wants,
      total,
      income,
      byCat: cleanByCat,
    };
  });

  const activeMonths = series.filter((s) => s.total > 0);
  const meanDivisor = activeMonths.length > 0 ? activeMonths.length : Math.max(1, series.length);
  const totalPeriodSpending = round2(series.reduce((acc, s) => acc + s.total, 0));
  const averageMonthlySpending = round2(totalPeriodSpending / meanDivisor);

  for (let i = 0; i < series.length; i++) {
    const cur = series[i];
    const prev = i > 0 ? series[i - 1] : null;
    cur.prevTotal = prev ? prev.total : null;
    cur.deltaPrevEUR = prev ? round2(cur.total - prev.total) : 0;
    cur.deltaPrevPct = prev && prev.total > 0 ? round2(((cur.total - prev.total) / prev.total) * 100) : null;
    cur.deltaMeanEUR = round2(cur.total - averageMonthlySpending);
    cur.deltaMeanPct =
      averageMonthlySpending > 0
        ? round2(((cur.total - averageMonthlySpending) / averageMonthlySpending) * 100)
        : 0;

    cur.isPeak = averageMonthlySpending > 0 && cur.total > averageMonthlySpending * 1.18;

    let topMover = null;
    if (prev) {
      const allCids = new Set([...Object.keys(cur.byCat), ...Object.keys(prev.byCat)]);
      for (const cid of allCids) {
        const diff = round2((cur.byCat[cid] || 0) - (prev.byCat[cid] || 0));
        if (!topMover || Math.abs(diff) > Math.abs(topMover.diff)) {
          const catObj = catMap.get(cid);
          topMover = {
            categoryId: cid,
            name: catObj ? catObj.name : 'Otros',
            diff,
          };
        }
      }
    }
    cur.topMover = topMover;
  }

  const consumptionCategories = categories.filter((c) => c.block === 'needs' || c.block === 'wants');
  const subcategoryTrends = consumptionCategories
    .map((cat) => {
      const values = series.map((s) => s.byCat[cat.id] || 0);
      const total = round2(values.reduce((a, b) => a + b, 0));
      const mean = round2(total / meanDivisor);
      const last = values.length > 0 ? values[values.length - 1] : 0;
      const prev = values.length > 1 ? values[values.length - 2] : 0;
      const deltaLastEUR = round2(last - prev);
      const deltaLastPct = prev > 0 ? round2(((last - prev) / prev) * 100) : null;
      let maxVal = 0;
      let maxMonth = null;
      series.forEach((s, idx) => {
        if (values[idx] > maxVal) {
          maxVal = values[idx];
          maxMonth = s.fullLabel;
        }
      });
      const hasSpike = mean > 0 && maxVal > mean * 1.35 && maxVal - mean >= 25;
      return {
        category: cat,
        total,
        mean,
        last,
        prev,
        deltaLastEUR,
        deltaLastPct,
        maxVal,
        maxMonth,
        hasSpike,
        values,
      };
    })
    .filter((st) => st.total > 0)
    .sort((a, b) => b.total - a.total);

  const peakMonths = series.filter((s) => s.isPeak).sort((a, b) => b.total - a.total);

  return {
    series,
    totalPeriodSpending,
    averageMonthlySpending,
    activeMonthsCount: activeMonths.length,
    subcategoryTrends,
    peakMonths,
  };
}

/**
 * Module C Analytics (Calendar Months): Period-over-Period Consumption Expense Rises & Falls
 */
export function computeExpenseTrends(transactions, categories, options = {}) {
  const { startMonth, endMonth, includeSavingsCovered = false } = options;
  const catMap = new Map(categories.map((c) => [c.id, c]));

  const txMonths = [];
  for (const tx of transactions) {
    if (tx.kind === 'expense' || tx.kind === 'reimbursement' || tx.kind === 'income') {
      txMonths.push(tx.date.slice(0, 7));
    }
  }
  txMonths.sort();

  const nowYM = todayISO().slice(0, 7);
  const minYM = startMonth || (txMonths.length > 0 ? txMonths[0] : addMonths(nowYM, -5));
  const maxYM = endMonth || (txMonths.length > 0 ? txMonths[txMonths.length - 1] : nowYM);
  const monthKeys = enumerateMonths(minYM <= maxYM ? minYM : maxYM, maxYM);

  const buckets = new Map();
  for (const ym of monthKeys) {
    buckets.set(ym, {
      key: ym,
      label: formatShortMonthES(ym),
      fullLabel: formatMonthYearES(ym),
      needs: 0,
      wants: 0,
      income: 0,
      byCat: new Map(),
    });
  }

  for (const tx of transactions) {
    const ym = tx.date.slice(0, 7);
    const b = buckets.get(ym);
    if (!b) continue;
    const amt = Number(tx.amount) || 0;

    if (tx.kind === 'income') {
      b.income += amt;
      continue;
    }
    if (tx.kind !== 'expense' && tx.kind !== 'reimbursement') continue;
    if (tx.kind === 'expense' && tx.coveredBySavings && !includeSavingsCovered) continue;

    const cat = catMap.get(tx.categoryId);
    const block = tx.block || (cat ? cat.block : 'needs');
    if (block !== 'needs' && block !== 'wants') continue;

    const sign = tx.kind === 'reimbursement' ? -1 : 1;
    const signedAmt = sign * amt;
    if (block === 'needs') b.needs += signedAmt;
    else b.wants += signedAmt;

    const catId = cat ? cat.id : `uncat_${block}`;
    b.byCat.set(catId, (b.byCat.get(catId) || 0) + signedAmt);
  }

  return finalizeExpenseTrendBuckets(
    monthKeys.map((ym) => buckets.get(ym)),
    categories
  );
}

/**
 * Module C Analytics (By Paycheck / Fixed-Day Cycles): Consumption rises & falls cycle-by-cycle
 */
export function computeCycleExpenseTrends(transactions, categories, periodConfig = {}, options = {}) {
  const { maxCycles = 12, includeSavingsCovered = false } = options;
  const catMap = new Map(categories.map((c) => [c.id, c]));
  const defMode = periodConfig.defaultMode || 'paycheck';
  let cycleDefs = [];

  if (defMode === 'fixed_day') {
    const startDay = Math.max(1, Math.min(31, Number(periodConfig.fixedStartDay) || 21));
    const curYM = resolveFixedDayCycleForDate(todayISO(), startDay);
    const count = Math.max(2, Math.min(24, maxCycles || 6));
    const curMonthStr = `${curYM.year}-${String(curYM.month).padStart(2, '0')}`;
    for (let offset = -(count - 1); offset <= 0; offset++) {
      const ymStr = addMonths(curMonthStr, offset);
      const [y, m] = ymStr.split('-').map(Number);
      const b = getPeriodBounds({ mode: 'fixed_day', year: y, month: m, fixedStartDay: startDay }, transactions, periodConfig);
      cycleDefs.push({
        key: `fd_${ymStr}`,
        start: b.start,
        end: b.end,
        label: b.shortLabel,
        fullLabel: b.label,
      });
    }
  } else {
    const payCycles = buildPaycheckCycles(transactions, periodConfig.cycleLengthDays || 30);
    const sliced = maxCycles ? payCycles.slice(-maxCycles) : payCycles;
    cycleDefs = sliced.map((c) => ({
      key: c.id,
      start: c.start,
      end: c.end,
      label: c.shortLabel,
      fullLabel: c.label,
    }));
  }

  if (cycleDefs.length === 0) {
    return computeExpenseTrends(transactions, categories, { includeSavingsCovered });
  }

  const rawBuckets = cycleDefs.map((cd) => ({
    key: cd.key,
    start: cd.start,
    end: cd.end,
    label: cd.label,
    fullLabel: cd.fullLabel,
    needs: 0,
    wants: 0,
    income: 0,
    byCat: new Map(),
  }));

  for (const tx of transactions) {
    if (!tx || !tx.date) continue;
    const b = rawBuckets.find((bk) => tx.date >= bk.start && tx.date <= bk.end);
    if (!b) continue;
    const amt = Number(tx.amount) || 0;

    if (tx.kind === 'income') {
      b.income += amt;
      continue;
    }
    if (tx.kind !== 'expense' && tx.kind !== 'reimbursement') continue;
    if (tx.kind === 'expense' && tx.coveredBySavings && !includeSavingsCovered) continue;

    const cat = catMap.get(tx.categoryId);
    const block = tx.block || (cat ? cat.block : 'needs');
    if (block !== 'needs' && block !== 'wants') continue;

    const sign = tx.kind === 'reimbursement' ? -1 : 1;
    const signedAmt = sign * amt;
    if (block === 'needs') b.needs += signedAmt;
    else b.wants += signedAmt;

    const catId = cat ? cat.id : `uncat_${block}`;
    b.byCat.set(catId, (b.byCat.get(catId) || 0) + signedAmt);
  }

  return finalizeExpenseTrendBuckets(rawBuckets, categories);
}

/**
 * 6.2 Monthly Visual Calendar: Daily net consumption spending, 0 € zero-spend days & streak
 */
export function computeMonthlyCalendar(transactions, categories, year, month, includeSavingsCovered = false) {
  const mm = String(month).padStart(2, '0');
  const ymPrefix = `${year}-${mm}`;
  const daysInMonth = new Date(year, month, 0).getDate();
  const firstDowJS = new Date(year, month - 1, 1).getDay();
  const leadingBlanks = (firstDowJS + 6) % 7; // Monday = 0 ... Sunday = 6
  const today = todayISO();
  const catMap = new Map((categories || []).map((c) => [c.id, c]));

  const txsByDay = new Map();
  for (const tx of transactions) {
    if (!tx.date || !tx.date.startsWith(ymPrefix)) continue;
    if (!txsByDay.has(tx.date)) txsByDay.set(tx.date, []);
    txsByDay.get(tx.date).push(tx);
  }

  const days = [];
  for (let d = 1; d <= daysInMonth; d++) {
    const dd = String(d).padStart(2, '0');
    const dateISO = `${ymPrefix}-${dd}`;
    const dayTxs = txsByDay.get(dateISO) || [];

    let rawConsumption = 0;
    let incomeTotal = 0;
    let allocationTotal = 0;

    for (const tx of dayTxs) {
      const amt = Number(tx.amount) || 0;
      if (tx.kind === 'income') {
        incomeTotal += amt;
      } else if (tx.kind === 'allocation') {
        allocationTotal += amt;
      } else if (tx.kind === 'expense') {
        if (tx.coveredBySavings && !includeSavingsCovered) continue;
        const cat = catMap.get(tx.categoryId);
        const block = tx.block || (cat ? cat.block : 'needs');
        if (block === 'needs' || block === 'wants') rawConsumption += amt;
      } else if (tx.kind === 'reimbursement') {
        const cat = catMap.get(tx.categoryId);
        const block = tx.block || (cat ? cat.block : 'needs');
        if (block === 'needs' || block === 'wants') rawConsumption -= amt;
      }
    }

    const netSpend = Math.max(0, round2(rawConsumption));
    const isElapsed = dateISO <= today;
    const isZeroSpend = isElapsed && netSpend <= 0.005;

    days.push({
      day: d,
      dateISO,
      isToday: dateISO === today,
      isElapsed,
      netSpend,
      rawConsumption: round2(rawConsumption),
      incomeTotal: round2(incomeTotal),
      allocationTotal: round2(allocationTotal),
      isZeroSpend,
      isHighSpend: false,
      transactions: dayTxs,
    });
  }

  const elapsedDays = days.filter((d) => d.isElapsed);
  const totalMonthSpend = round2(days.reduce((acc, d) => acc + d.netSpend, 0));
  const avgDailySpend = elapsedDays.length > 0 ? round2(totalMonthSpend / elapsedDays.length) : 0;
  const highThreshold = Math.max(35, avgDailySpend * 1.75);

  let zeroSpendDaysCount = 0;
  let bestZeroStreak = 0;
  let runningStreak = 0;

  for (const d of days) {
    if (avgDailySpend > 0 && d.netSpend > highThreshold) {
      d.isHighSpend = true;
    }
    if (!d.isElapsed) continue;
    if (d.isZeroSpend) {
      zeroSpendDaysCount += 1;
      runningStreak += 1;
      if (runningStreak > bestZeroStreak) bestZeroStreak = runningStreak;
    } else {
      runningStreak = 0;
    }
  }

  return {
    year,
    month,
    ym: ymPrefix,
    label: formatMonthYearES(ymPrefix),
    leadingBlanks,
    days,
    totalMonthSpend,
    elapsedDaysCount: elapsedDays.length,
    zeroSpendDaysCount,
    bestZeroStreak,
    avgDailySpend,
  };
}

/**
 * 6.3 Annual Summary & Monthly Savings Rate (%) Comparison
 */
export function computeAnnualSavingsSummary(transactions, categories, year, includeSavingsCovered = false) {
  const catMap = new Map((categories || []).map((c) => [c.id, c]));
  const months = [];

  for (let m = 1; m <= 12; m++) {
    const ym = `${year}-${String(m).padStart(2, '0')}`;
    months.push({
      month: m,
      ym,
      label: formatShortMonthES(ym),
      fullLabel: formatMonthYearES(ym),
      income: 0,
      needs: 0,
      wants: 0,
      consumption: 0,
      savingsAllocated: 0,
      investmentAllocated: 0,
      futureAllocated: 0,
      netSaved: 0,
      savingsRatePct: null,
      hasActivity: false,
    });
  }

  for (const tx of transactions) {
    if (!tx.date || Number(tx.date.slice(0, 4)) !== Number(year)) continue;
    const mIdx = Number(tx.date.slice(5, 7)) - 1;
    const bucket = months[mIdx];
    if (!bucket) continue;
    const amt = Number(tx.amount) || 0;

    if (tx.kind === 'income') {
      bucket.income += amt;
    } else if (tx.kind === 'allocation') {
      if (tx.block === 'investment') bucket.investmentAllocated += amt;
      else if (tx.block === 'savings') bucket.savingsAllocated += amt;
    } else if (tx.kind === 'expense') {
      if (tx.coveredBySavings && !includeSavingsCovered) continue;
      const cat = catMap.get(tx.categoryId);
      const block = tx.block || (cat ? cat.block : 'needs');
      if (block === 'needs') bucket.needs += amt;
      else if (block === 'wants') bucket.wants += amt;
    } else if (tx.kind === 'reimbursement') {
      const cat = catMap.get(tx.categoryId);
      const block = tx.block || (cat ? cat.block : 'needs');
      if (block === 'needs') bucket.needs -= amt;
      else if (block === 'wants') bucket.wants -= amt;
    }
  }

  let totalIncome = 0;
  let totalNeeds = 0;
  let totalWants = 0;
  let totalConsumption = 0;
  let totalSavingsAllocated = 0;
  let totalInvestmentAllocated = 0;
  let activeMonthsCount = 0;

  for (const b of months) {
    b.income = round2(b.income);
    b.needs = Math.max(0, round2(b.needs));
    b.wants = Math.max(0, round2(b.wants));
    b.consumption = round2(b.needs + b.wants);
    b.savingsAllocated = round2(b.savingsAllocated);
    b.investmentAllocated = round2(b.investmentAllocated);
    b.futureAllocated = round2(b.savingsAllocated + b.investmentAllocated);
    b.netSaved = round2(b.income - b.consumption);
    b.savingsRatePct = b.income > 0 ? round2(((b.income - b.consumption) / b.income) * 100) : null;
    b.hasActivity = b.income > 0 || b.consumption > 0 || b.futureAllocated > 0;

    if (b.hasActivity) activeMonthsCount += 1;
    totalIncome += b.income;
    totalNeeds += b.needs;
    totalWants += b.wants;
    totalConsumption += b.consumption;
    totalSavingsAllocated += b.savingsAllocated;
    totalInvestmentAllocated += b.investmentAllocated;
  }

  totalIncome = round2(totalIncome);
  totalNeeds = round2(totalNeeds);
  totalWants = round2(totalWants);
  totalConsumption = round2(totalConsumption);
  totalSavingsAllocated = round2(totalSavingsAllocated);
  totalInvestmentAllocated = round2(totalInvestmentAllocated);
  const totalFutureAllocated = round2(totalSavingsAllocated + totalInvestmentAllocated);
  const totalNetSaved = round2(totalIncome - totalConsumption);
  const annualSavingsRatePct =
    totalIncome > 0 ? round2(((totalIncome - totalConsumption) / totalIncome) * 100) : 0;

  return {
    year,
    months,
    activeMonthsCount,
    totalIncome,
    totalNeeds,
    totalWants,
    totalConsumption,
    totalSavingsAllocated,
    totalInvestmentAllocated,
    totalFutureAllocated,
    totalNetSaved,
    annualSavingsRatePct,
  };
}

export function addMonths(ym, delta) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function enumerateMonths(startYM, endYM) {
  const out = [];
  let cur = startYM;
  let guard = 0;
  while (cur <= endYM && guard < 240) {
    out.push(cur);
    cur = addMonths(cur, 1);
    guard++;
  }
  return out;
}
