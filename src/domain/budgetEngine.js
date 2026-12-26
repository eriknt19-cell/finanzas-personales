// Module A & C Financial Engine: 50/30/20 (4 Separate Blocks), Net Reimbursements,
// Emergency Savings Coverage, and Period-over-Period Expense Rise/Fall Analytics

import { round2, formatMonthYearES, formatShortMonthES } from './formatters.js';

export const BLOCK_META = {
  needs: {
    key: 'needs',
    label: 'Necesidades',
    shortLabel: 'Necesidades',
    isConsumption: true,
    color: '#3b82f6',
    description: 'Vivienda, facturas básicas, supermercado, transporte esencial, salud.',
  },
  wants: {
    key: 'wants',
    label: 'No necesidades / Deseos',
    shortLabel: 'Deseos',
    isConsumption: true,
    color: '#f59e0b',
    description: 'Ocio, restaurantes, viajes, suscripciones, compras no esenciales.',
  },
  savings: {
    key: 'savings',
    label: 'Ahorro líquido',
    shortLabel: 'Ahorro líquido',
    isConsumption: false,
    color: '#10b981',
    description: 'Colchón de seguridad, efectivo y cuentas remuneradas sin volatilidad.',
  },
  investment: {
    key: 'investment',
    label: 'Inversión',
    shortLabel: 'Inversión',
    isConsumption: false,
    color: '#8b5cf6',
    description: 'Aportaciones a tu cartera de fondos indexados y activos a largo plazo.',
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
    };
  }
  return {
    start: `${year}-01-01`,
    end: `${year}-12-31`,
    label: `Año ${year}`,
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
 *   (= cashBalanceAdjustment + Ingresos - Gastos netos totales - Aportaciones a Inversión)
 * - emergencyFund = initialLiquidSavings + Aportaciones a Ahorro líquido - Retiradas - Gastos cubiertos c/ ahorro
 * - spendableBalance = totalAvailable - emergencyFund (Lo que puedes gastar sin tocar el fondo de emergencia)
 *
 * Moving money to 'savings' (Fondo de emergencia) shifts money from spendableBalance to emergencyFund
 * without reducing totalAvailable.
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
 * Computes strict 50/30/20 metrics for a given period:
 * - Reimbursements ('reimbursement') subtract directly from their expense subcategory/block
 *   so neither income nor gross consumption are artificially inflated.
 * - Expenses marked `coveredBySavings` deduct from the liquid cushion without breaking
 *   the 50/30/20 monthly salary budget (tracked transparently in `extraordinaryCoveredBySavings`).
 * - Transfers to 'savings' and 'investment' NEVER count as consumption expenses,
 *   but DO compute toward 50/30/20 block fulfillment.
 */
export function compute503020Summary(transactions, categories, targets, periodBounds) {
  const periodTxs = filterTransactionsByRange(transactions, periodBounds.start, periodBounds.end);
  const catMap = new Map(categories.map((c) => [c.id, c]));

  let fixedIncome = 0;
  let variableIncome = 0;
  let extraordinaryCoveredBySavings = 0;
  let reimbursementsTotal = 0;

  // Per-category accumulators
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
    // Net subcategory amount (reimbursements reduce consumption spending)
    st.gross = round2(st.gross);
    st.reimbursed = round2(st.reimbursed);
    st.extraordinary = round2(st.extraordinary);
    st.net = round2(st.gross - st.reimbursed);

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
    // Deviation: Actual - Target
    const deviationEUR = round2(actualAmount - targetAmount);
    const deviationPctPoints = round2(actualPct - targetPct);
    const remainingEUR = round2(targetAmount - actualAmount);

    let status = 'neutral';
    if (totalIncome > 0) {
      if (meta.isConsumption) {
        // For Needs & Wants: staying <= target is healthy!
        if (actualAmount <= targetAmount) status = 'good';
        else if (actualPct <= targetPct + 5) status = 'warn';
        else status = 'over';
      } else {
        // For Savings & Investment: reaching >= target is healthy!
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
    startMonth, // YYYY-MM
    endMonth,   // YYYY-MM
    includeSavingsCovered = false,
  } = options;

  const catMap = new Map(categories.map((c) => [c.id, c]));

  // Determine month keys range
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

    // Strictly ignore transfers to Ahorro líquido or Inversión!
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

  // Compute period average across months that have activity (or all months if none)
  const activeMonths = series.filter((s) => s.total > 0);
  const meanDivisor = activeMonths.length > 0 ? activeMonths.length : Math.max(1, series.length);
  const totalPeriodSpending = round2(series.reduce((acc, s) => acc + s.total, 0));
  const averageMonthlySpending = round2(totalPeriodSpending / meanDivisor);

  // Enrich series with MoM variation, deviation vs mean, top driver subcategory, and peak flag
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

    // Peak detection: > 18% above period mean and at least > 0
    cur.isPeak = averageMonthlySpending > 0 && cur.total > averageMonthlySpending * 1.18;

    // Find top subcategory contributor or biggest MoM mover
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

  // Subcategory ranking & spike detection across the selected range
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
