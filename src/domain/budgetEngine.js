// Module A & C Financial Engine: 50/30/20 (4 Separate Blocks), Global Net Worth & Emergency Goal,
// Daily Spendable Pace, Subcategory Monthly Limits, Monthly Visual Calendar & Annual Savings Rate

import { round2, formatMonthYearES, formatShortMonthES, todayISO } from './formatters.js';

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

export function getPeriodBounds(filter) {
  const { mode = 'month', year = new Date().getFullYear(), month = new Date().getMonth() + 1, quarter = 1 } = filter || {};
  if (mode === 'month') {
    const mm = String(month).padStart(2, '0');
    const lastDay = new Date(year, month, 0).getDate();
    return {
      start: `${year}-${mm}-01`,
      end: `${year}-${mm}-${String(lastDay).padStart(2, '0')}`,
      label: formatMonthYearES(`${year}-${mm}`),
      monthsCount: 1,
    };
  }
  if (mode === 'quarter') {
    const startMonth = (quarter - 1) * 3 + 1;
    const endMonth = startMonth + 2;
    const lastDay = new Date(year, endMonth, 0).getDate();
    return {
      start: `${year}-${String(startMonth).padStart(2, '0')}-01`,
      end: `${year}-${String(endMonth).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`,
      label: `${quarter}º Trimestre ${year}`,
      monthsCount: 3,
    };
  }
  return {
    start: `${year}-01-01`,
    end: `${year}-12-31`,
    label: `Año ${year}`,
    monthsCount: 12,
  };
}

export function filterTransactionsByRange(transactions, startISO, endISO) {
  return transactions.filter((t) => t.date >= startISO && t.date <= endISO);
}

/**
 * Computes total cumulative Liquid Savings Cushion up to a reference date (or all time):
 * Initial balance + Allocations to 'savings' - Withdrawals from 'savings' - Expenses marked coveredBySavings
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
 * BBVA "Posición Global": Net Worth (Liquidez + Fondos), Emergency Fund Goal & Months Covered,
 * and Daily Spendable Pace (€/día remaining until end of current month).
 */
export function computeGlobalPosition(transactions, categories, settings = {}, portfolioLatestTotal = 0) {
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

  // Average monthly basic Needs spending across active months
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

  // Daily spendable pace (€/día) from today until end of month
  const now = new Date();
  const lastDayOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const daysRemainingInMonth = Math.max(1, lastDayOfMonth - now.getDate() + 1);
  const dailyPaceEUR = round2(Math.max(0, liquid.spendableBalance) / daysRemainingInMonth);

  return {
    liquid,
    portfolioValue,
    netWorth,
    emergencyGoal,
    emergencyGoalPct,
    emergencyRemainingGoal,
    avgMonthlyNeeds,
    emergencyMonthsCovered,
    daysRemainingInMonth,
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
 * Computes strict 50/30/20 metrics for a given period, including subcategory monthly limit alerts.
 */
export function compute503020Summary(transactions, categories, targets, periodBounds) {
  const periodTxs = filterTransactionsByRange(transactions, periodBounds.start, periodBounds.end);
  const catMap = new Map(categories.map((c) => [c.id, c]));
  const periodMonths =
    periodBounds.monthsCount ||
    Math.max(1, enumerateMonths(periodBounds.start.slice(0, 7), periodBounds.end.slice(0, 7)).length);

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
 * Module C Analytics: Period-over-Period Consumption Expense Rises & Falls,
 * Stacked Needs vs Wants, Subcategory Breakdown, and Visual Peak/Spike Detection.
 * Strictly excludes transfers to Liquid Savings & Investments!
 */
export function computeExpenseTrends(transactions, categories, options = {}) {
  const {
    startMonth,
    endMonth,
    includeSavingsCovered = false,
  } = options;

  const catMap = new Map(categories.map((c) => [c.id, c]));

  const txMonths = [];
  for (const tx of transactions) {
    if (tx.kind === 'expense' || tx.kind === 'reimbursement' || tx.kind === 'income') {
      txMonths.push(tx.date.slice(0, 7));
    }
  }
  txMonths.sort();

  const nowYM = new Date().toISOString().slice(0, 7);
  const minYM = startMonth || (txMonths.length > 0 ? txMonths[0] : addMonths(nowYM, -5));
  const maxYM = endMonth || (txMonths.length > 0 ? txMonths[txMonths.length - 1] : nowYM);

  const monthKeys = enumerateMonths(minYM <= maxYM ? minYM : maxYM, maxYM);

  const buckets = new Map();
  for (const ym of monthKeys) {
    buckets.set(ym, {
      ym,
      label: formatShortMonthES(ym),
      fullLabel: formatMonthYearES(ym),
      needs: 0,
      wants: 0,
      total: 0,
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

  const series = monthKeys.map((ym) => {
    const b = buckets.get(ym);
    b.needs = Math.max(0, round2(b.needs));
    b.wants = Math.max(0, round2(b.wants));
    b.total = round2(b.needs + b.wants);
    b.income = round2(b.income);
    const cleanByCat = {};
    for (const [cid, val] of b.byCat.entries()) {
      cleanByCat[cid] = Math.max(0, round2(val));
    }
    return {
      ym: b.ym,
      label: b.label,
      fullLabel: b.fullLabel,
      needs: b.needs,
      wants: b.wants,
      total: b.total,
      income: b.income,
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
