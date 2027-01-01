// Backup & Portability Service: Full JSON Export/Import + Native Multi-Sheet Excel (.XLSX) + Spanish CSV Export/Import

import {
  formatDateES,
  parseFlexibleDate,
  parseFlexibleNumber,
  round2,
  round4,
  todayISO,
  uid,
} from '../domain/formatters.js';
import { writeXlsxWorkbook, XLSX_STYLE } from '../lib/xlsx.js';

function triggerDownload(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function escapeCSV(val) {
  if (val === null || val === undefined) return '';
  const s = String(val);
  if (s.includes(';') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function fmtCsvDecimal(num, decimals = 2) {
  const n = Number(num);
  if (!Number.isFinite(n)) return '0';
  return n.toFixed(decimals).replace('.', ',');
}

export function exportFullJSONBackup(state) {
  const payload = {
    app: 'FinanzasPersonales503020',
    version: 1,
    exportedAt: new Date().toISOString(),
    settings: state.settings,
    categories: state.categories,
    transactions: state.transactions,
    funds: state.funds,
    snapshots: state.snapshots,
    snapshotItems: state.snapshotItems,
    annualSummaries: state.annualSummaries,
  };
  const filename = `finanzas-backup-${todayISO()}.json`;
  triggerDownload(filename, JSON.stringify(payload, null, 2), 'application/json;charset=utf-8');
  return filename;
}

export function validateJSONBackup(jsonText) {
  const data = JSON.parse(jsonText);
  if (!data || typeof data !== 'object') {
    throw new Error('El archivo JSON no tiene un formato válido.');
  }
  const hasStores =
    Array.isArray(data.transactions) ||
    Array.isArray(data.snapshots) ||
    Array.isArray(data.categories);
  if (!hasStores) {
    throw new Error('El archivo JSON no parece ser una copia de seguridad de Finanzas Personales.');
  }
  return {
    payload: data,
    stats: {
      transactions: (data.transactions || []).length,
      categories: (data.categories || []).length,
      funds: (data.funds || []).length,
      snapshots: (data.snapshots || []).length,
      annualSummaries: (data.annualSummaries || []).length,
      exportedAt: data.exportedAt || null,
    },
  };
}

const KIND_LABELS_ES = {
  income: 'Ingreso',
  expense: 'Gasto',
  reimbursement: 'Reembolso',
  allocation: 'Ahorro/Inversión',
  savings_withdrawal: 'Retirada Ahorro',
};

const BLOCK_LABELS_ES = {
  needs: 'Necesidades',
  wants: 'No necesidades',
  savings: 'Ahorro líquido',
  investment: 'Inversión',
};

export function exportTransactionsCSV(transactions, categories) {
  const catMap = new Map(categories.map((c) => [c.id, c]));
  const headers = [
    'Fecha',
    'Tipo',
    'Subtipo_Ingreso',
    'Bloque',
    'Subcategoria',
    'Concepto',
    'Importe_EUR',
    'Cubierto_Ahorro_Liquido',
    'Notas',
  ];

  const lines = [headers.join(';')];
  const sorted = transactions.slice().sort((a, b) => a.date.localeCompare(b.date));

  for (const tx of sorted) {
    const cat = catMap.get(tx.categoryId);
    const blockKey = tx.block || (cat ? cat.block : '');
    lines.push(
      [
        formatDateES(tx.date),
        KIND_LABELS_ES[tx.kind] || tx.kind,
        tx.kind === 'income' ? (tx.incomeType === 'variable' ? 'Variable' : 'Fijo') : '',
        BLOCK_LABELS_ES[blockKey] || blockKey,
        cat ? cat.name : '',
        tx.concept || '',
        fmtCsvDecimal(tx.amount, 2),
        tx.coveredBySavings ? 'SI' : 'NO',
        tx.notes || '',
      ]
        .map(escapeCSV)
        .join(';')
    );
  }

  const filename = `movimientos-50-30-20-${todayISO()}.csv`;
  triggerDownload(filename, '\uFEFF' + lines.join('\r\n'), 'text/csv;charset=utf-8');
  return filename;
}

export function exportInvestmentsCSV(timeline) {
  const headers = [
    'Fecha',
    'Fondo',
    'ISIN',
    'Valor_Liquidativo',
    'Aportado_EUR',
    'Participaciones',
    'Total_EUR',
    'Ganancia_EUR',
    'Rentabilidad_Pct',
    'Peso_Cartera_Pct',
    'Var_Total_EUR',
    'Nueva_Aportacion_EUR',
    'Var_Mercado_EUR',
    'Var_Mercado_Pct',
  ];

  const lines = [headers.join(';')];
  for (const snap of timeline) {
    for (const it of snap.items) {
      lines.push(
        [
          formatDateES(snap.date),
          it.fund.name,
          it.fund.isin,
          fmtCsvDecimal(it.valor, 4),
          fmtCsvDecimal(it.aportado, 2),
          fmtCsvDecimal(it.participaciones, 4),
          fmtCsvDecimal(it.total, 2),
          fmtCsvDecimal(it.ganancia, 2),
          fmtCsvDecimal(it.rentabilidadPct, 2),
          fmtCsvDecimal(it.pesoPct, 2),
          it.hasPrev ? fmtCsvDecimal(it.deltaTotalEUR, 2) : '0,00',
          it.hasPrev ? fmtCsvDecimal(it.nuevaAportacionEUR, 2) : '0,00',
          it.hasPrev ? fmtCsvDecimal(it.efectoMercadoEUR, 2) : '0,00',
          it.hasPrev && it.efectoMercadoPct !== null ? fmtCsvDecimal(it.efectoMercadoPct, 2) : '0,00',
        ]
          .map(escapeCSV)
          .join(';')
      );
    }
  }

  const filename = `inversiones-historico-${todayISO()}.csv`;
  triggerDownload(filename, '\uFEFF' + lines.join('\r\n'), 'text/csv;charset=utf-8');
  return filename;
}

function shortFundTitle(fund) {
  const raw = String((fund && fund.name) || 'Fondo').trim();
  const words = raw.split(/\s+/);
  return words.length <= 3 ? raw : words.slice(0, 3).join(' ');
}

function describeSnapshotOrigin(source) {
  if (source === 'auto-isin') return 'Auto ISIN (21h)';
  if (source === 'excel') return 'Excel histórico';
  return 'Manual';
}

function signedEurCell(val) {
  const n = round2(Number(val) || 0);
  return {
    v: n,
    s: n < -0.004 ? XLSX_STYLE.DELTA_EUR_NEG : XLSX_STYLE.DELTA_EUR_POS,
  };
}

function signedPctCell(pctVal) {
  const n = Number(pctVal) || 0;
  return {
    v: round4(n / 100),
    s: n < -0.004 ? XLSX_STYLE.DELTA_PCT_NEG : XLSX_STYLE.DELTA_PCT_POS,
  };
}

/**
 * Builds a complete 3-sheet OpenXML .xlsx binary with all daily fund prices & returns:
 * - Sheet 1 ("Precios Diarios"): Daily matrix (newest first) with each fund's daily NAV price, daily € delta & portfolio totals.
 * - Sheet 2 ("Detalle Historico"): Complete flat table per fund and date for Excel filters/pivots.
 * - Sheet 3 ("Hoja1"): Classic A:G vertical blocks compatible with FONDOS DE INVERSIÓN.xlsx re-import.
 */
export function buildDailyFundsExcelBytes(funds = [], timeline = []) {
  if (!timeline || timeline.length === 0) {
    throw new Error('No hay cierres diarios registrados todavía para generar el Excel.');
  }

  // Discover all funds present across timeline in consistent display order
  const fundOrderMap = new Map();
  for (const f of funds) {
    fundOrderMap.set(f.id, f);
  }
  for (const snap of timeline) {
    for (const it of snap.items || []) {
      if (!fundOrderMap.has(it.fundId) && it.fund) {
        fundOrderMap.set(it.fundId, it.fund);
      }
    }
  }
  const orderedFunds = Array.from(fundOrderMap.values()).filter((f) =>
    timeline.some((s) => (s.items || []).some((it) => it.fundId === f.id))
  );

  // SHEET 1: Precios Diarios (1 row per session, newest first)
  const matrixHeader = [
    { v: 'Fecha', s: XLSX_STYLE.HEADER },
    { v: 'Origen', s: XLSX_STYLE.HEADER },
  ];
  const matrixWidths = [13, 16];

  for (const f of orderedFunds) {
    const label = shortFundTitle(f);
    matrixHeader.push({
      v: `${label}${f.isin ? ` (${f.isin})` : ''} · Precio NAV (€)`,
      s: XLSX_STYLE.HEADER,
    });
    matrixHeader.push({
      v: `${label} · Día (€)`,
      s: XLSX_STYLE.HEADER,
    });
    matrixWidths.push(24, 16);
  }

  matrixHeader.push(
    { v: 'Valor Cartera (€)', s: XLSX_STYLE.HEADER },
    { v: 'Capital Aportado (€)', s: XLSX_STYLE.HEADER },
    { v: 'Ganado / Perdido Día (€)', s: XLSX_STYLE.HEADER },
    { v: 'Variación Día (%)', s: XLSX_STYLE.HEADER },
    { v: 'Nueva Aportación (€)', s: XLSX_STYLE.HEADER },
    { v: 'Ganancia Acum. (€)', s: XLSX_STYLE.HEADER },
    { v: 'Rentabilidad Total (%)', s: XLSX_STYLE.HEADER }
  );
  matrixWidths.push(17, 18, 20, 16, 18, 18, 18);

  const matrixRows = [matrixHeader];
  const newestFirst = timeline.slice().reverse();

  for (const snap of newestFirst) {
    const row = [
      { v: snap.date, t: 'date', s: XLSX_STYLE.DATE },
      describeSnapshotOrigin(snap.source),
    ];

    for (const f of orderedFunds) {
      const it = (snap.items || []).find((x) => x.fundId === f.id);
      if (it) {
        row.push({ v: round4(it.valor), s: XLSX_STYLE.NAV });
        row.push(snap.hasPrev && it.hasPrev ? signedEurCell(it.efectoMercadoEUR) : { v: 0, s: XLSX_STYLE.EUR });
      } else {
        row.push(null, null);
      }
    }

    row.push(
      { v: round2(snap.total), s: XLSX_STYLE.EUR },
      { v: round2(snap.aportado), s: XLSX_STYLE.EUR },
      snap.hasPrev ? signedEurCell(snap.efectoMercadoEUR) : { v: 0, s: XLSX_STYLE.EUR },
      snap.hasPrev && snap.efectoMercadoPct !== null ? signedPctCell(snap.efectoMercadoPct) : { v: 0, s: XLSX_STYLE.PCT },
      { v: snap.hasPrev ? round2(snap.nuevaAportacionEUR) : 0, s: XLSX_STYLE.EUR },
      signedEurCell(snap.ganancia),
      signedPctCell(snap.rentabilidadPct)
    );
    matrixRows.push(row);
  }

  // SHEET 2: Detalle Historico (Chronological flat table per fund & session)
  const detailHeader = [
    'Fecha',
    'Fondo',
    'ISIN',
    'Precio Diario NAV (€)',
    'Var. Precio NAV (%)',
    'Participaciones',
    'Coste Medio (€)',
    'Capital Aportado (€)',
    'Valor Posición (€)',
    'Ganado / Perdido Día (€)',
    'Var. Mercado Día (%)',
    'Nueva Aportación (€)',
    'Ganancia Acum. (€)',
    'Rentabilidad Acum. (%)',
    'Peso Cartera (%)',
    'Origen',
  ].map((title) => ({ v: title, s: XLSX_STYLE.HEADER }));

  const detailRows = [detailHeader];
  for (const snap of timeline) {
    for (const it of snap.items || []) {
      detailRows.push([
        { v: snap.date, t: 'date', s: XLSX_STYLE.DATE },
        it.fund.name,
        it.fund.isin || '',
        { v: round4(it.valor), s: XLSX_STYLE.NAV },
        it.deltaValorPct !== null && it.deltaValorPct !== undefined
          ? signedPctCell(it.deltaValorPct)
          : { v: 0, s: XLSX_STYLE.PCT },
        { v: round4(it.participaciones), s: XLSX_STYLE.SHARES },
        { v: round4(it.precioMedioCompra || 0), s: XLSX_STYLE.NAV },
        { v: round2(it.aportado), s: XLSX_STYLE.EUR },
        { v: round2(it.total), s: XLSX_STYLE.EUR },
        it.hasPrev ? signedEurCell(it.efectoMercadoEUR) : { v: 0, s: XLSX_STYLE.EUR },
        it.hasPrev && it.efectoMercadoPct !== null ? signedPctCell(it.efectoMercadoPct) : { v: 0, s: XLSX_STYLE.PCT },
        { v: it.hasPrev ? round2(it.nuevaAportacionEUR) : 0, s: XLSX_STYLE.EUR },
        signedEurCell(it.ganancia),
        signedPctCell(it.rentabilidadPct),
        { v: round4((it.pesoPct || 0) / 100), s: XLSX_STYLE.PCT },
        describeSnapshotOrigin(snap.source),
      ]);
    }
  }

  // SHEET 3: Hoja1 (Classic vertical blocks A:G compatible with FONDOS DE INVERSIÓN.xlsx importer)
  const blockRows = [
    ['NOMBRE', 'ISPM', 'VALOR', 'APORTADO', 'PARTICIPACIONES', '', 'TOTAL'].map((title) => ({
      v: title,
      s: XLSX_STYLE.HEADER,
    })),
  ];

  for (const snap of timeline) {
    blockRows.push([
      { v: '', s: XLSX_STYLE.DIVIDER },
      { v: '', s: XLSX_STYLE.DIVIDER },
      { v: '', s: XLSX_STYLE.DIVIDER },
      { v: snap.date, t: 'date', s: XLSX_STYLE.DIVIDER_DATE },
      { v: '', s: XLSX_STYLE.DIVIDER },
      { v: '', s: XLSX_STYLE.DIVIDER },
      { v: round2(snap.total), s: XLSX_STYLE.DIVIDER },
    ]);
    for (const it of snap.items || []) {
      blockRows.push([
        it.fund.name,
        it.fund.isin || '',
        { v: round4(it.valor), s: XLSX_STYLE.NAV },
        { v: round2(it.aportado), s: XLSX_STYLE.EUR },
        { v: round4(it.participaciones), s: XLSX_STYLE.SHARES },
        null,
        { v: round2(it.total), s: XLSX_STYLE.EUR },
      ]);
    }
  }

  const bytes = writeXlsxWorkbook([
    {
      name: 'Precios Diarios',
      freezeHeader: true,
      colWidths: matrixWidths,
      rows: matrixRows,
    },
    {
      name: 'Detalle Historico',
      freezeHeader: true,
      colWidths: [13, 38, 16, 18, 16, 16, 16, 18, 18, 20, 16, 18, 18, 18, 15, 16],
      rows: detailRows,
    },
    {
      name: 'Hoja1',
      freezeHeader: true,
      colWidths: [40, 16, 16, 16, 18, 6, 16],
      rows: blockRows,
    },
  ]);

  const filename = `fondos-precios-diarios-${todayISO()}.xlsx`;
  return { filename, bytes, sessionsCount: timeline.length };
}

export function exportDailyFundsExcel(funds, timeline) {
  const { filename, bytes } = buildDailyFundsExcelBytes(funds, timeline);
  triggerDownload(
    filename,
    bytes,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  return filename;
}

function parseCSVRows(csvText) {
  const clean = csvText.replace(/^\uFEFF/, '').trim();
  if (!clean) return { headers: [], rows: [] };
  const firstLine = clean.split(/\r?\n/)[0] || '';
  const delimiter = firstLine.split(';').length >= firstLine.split(',').length ? ';' : ',';

  const allRows = [];
  let row = [];
  let cur = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cur.trim());
      cur = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && clean[i + 1] === '\n') i++;
      row.push(cur.trim());
      if (row.some((cell) => cell !== '')) allRows.push(row);
      row = [];
      cur = '';
    } else {
      cur += ch;
    }
  }
  row.push(cur.trim());
  if (row.some((cell) => cell !== '')) allRows.push(row);

  if (allRows.length === 0) return { headers: [], rows: [] };
  const headers = allRows[0].map((h) =>
    h
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '')
  );
  return { headers, rows: allRows.slice(1) };
}

export function parseTransactionsCSV(csvText, categories) {
  const { headers, rows } = parseCSVRows(csvText);
  if (rows.length === 0) throw new Error('El archivo CSV está vacío.');

  const idxOf = (...names) => headers.findIndex((h) => names.some((n) => h.includes(n)));
  const iDate = idxOf('fecha', 'date');
  const iKind = idxOf('tipo', 'kind');
  const iIncType = idxOf('subtipo', 'income_type');
  const iBlock = idxOf('bloque', 'block');
  const iCat = idxOf('subcategoria', 'categoria', 'category');
  const iConcept = idxOf('concepto', 'descripcion', 'concept');
  const iAmount = idxOf('importe', 'monto', 'cantidad', 'amount');
  const iCovered = idxOf('cubierto', 'covered');
  const iNotes = idxOf('notas', 'notes');

  if (iDate === -1 || iAmount === -1) {
    throw new Error('El CSV debe incluir al menos las columnas "Fecha" e "Importe".');
  }

  const catByName = new Map(
    categories.map((c) => [c.name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''), c])
  );

  const imported = [];
  for (const r of rows) {
    const dParsed = parseFlexibleDate(r[iDate]);
    const amount = round2(Math.abs(parseFlexibleNumber(r[iAmount])));
    if (!dParsed || !Number.isFinite(amount) || amount <= 0) continue;

    const rawKind = (r[iKind] || '').toLowerCase();
    let kind = 'expense';
    if (rawKind.includes('ingreso') || rawKind === 'income') kind = 'income';
    else if (rawKind.includes('reembolso') || rawKind === 'reimbursement') kind = 'reimbursement';
    else if (rawKind.includes('ahorro') || rawKind.includes('inversion') || rawKind === 'allocation') {
      if (rawKind.includes('retirada')) kind = 'savings_withdrawal';
      else kind = 'allocation';
    }

    const rawBlock = (r[iBlock] || '').toLowerCase();
    let block = 'needs';
    if (rawBlock.includes('no ') || rawBlock.includes('deseo') || rawBlock === 'wants') block = 'wants';
    else if (rawBlock.includes('ahorro') || rawBlock === 'savings') block = 'savings';
    else if (rawBlock.includes('inver') || rawBlock === 'investment') block = 'investment';

    const catNorm = (r[iCat] || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    let matchedCat = catByName.get(catNorm);
    if (!matchedCat && kind !== 'income' && kind !== 'savings_withdrawal') {
      matchedCat = categories.find((c) => c.block === block) || categories[0];
    }
    if (matchedCat) block = matchedCat.block;

    const incSub = (r[iIncType] || '').toLowerCase();
    const covered = ['si', 'sí', 'true', '1', 'yes'].includes((r[iCovered] || '').toLowerCase());

    imported.push({
      id: uid('tx'),
      date: dParsed.iso,
      kind,
      incomeType: kind === 'income' ? (incSub.includes('var') ? 'variable' : 'fixed') : undefined,
      block: kind === 'income' ? undefined : block,
      categoryId: matchedCat ? matchedCat.id : undefined,
      concept: r[iConcept] || (matchedCat ? matchedCat.name : 'Movimiento CSV'),
      amount,
      coveredBySavings: kind === 'expense' ? covered : false,
      notes: iNotes !== -1 ? r[iNotes] || '' : '',
    });
  }

  return imported;
}

export function parseInvestmentsCSV(csvText) {
  const { headers, rows } = parseCSVRows(csvText);
  if (rows.length === 0) throw new Error('El CSV de inversiones está vacío.');

  const idxOf = (...names) => headers.findIndex((h) => names.some((n) => h.includes(n)));
  const iDate = idxOf('fecha', 'date');
  const iName = idxOf('fondo', 'nombre', 'name');
  const iIsin = idxOf('isin', 'ispm');
  const iValor = idxOf('valor', 'nav');
  const iAportado = idxOf('aportado');
  const iPart = idxOf('participaciones', 'shares');
  const iTotal = idxOf('total');

  if (iDate === -1 || iName === -1 || iValor === -1) {
    throw new Error('El CSV de inversiones requiere al menos columnas Fecha, Fondo y Valor_Liquidativo.');
  }

  const fundsMap = new Map();
  const snapsMap = new Map();

  for (const r of rows) {
    const dParsed = parseFlexibleDate(r[iDate]);
    const name = (r[iName] || '').trim();
    if (!dParsed || !name) continue;
    const isin = iIsin !== -1 ? (r[iIsin] || '').trim().toUpperCase() : '';
    const valor = round4(parseFlexibleNumber(r[iValor]) || 0);
    const aportado = iAportado !== -1 ? round2(parseFlexibleNumber(r[iAportado]) || 0) : 0;
    const participaciones = iPart !== -1 ? round4(parseFlexibleNumber(r[iPart]) || 0) : 0;
    const rawTotal = iTotal !== -1 ? parseFlexibleNumber(r[iTotal]) : NaN;
    const total = Number.isFinite(rawTotal) && rawTotal > 0 ? round2(rawTotal) : round2(valor * participaciones);

    const fKey = isin || name.toUpperCase();
    if (!fundsMap.has(fKey)) fundsMap.set(fKey, { name, isin });

    if (!snapsMap.has(dParsed.iso)) {
      snapsMap.set(dParsed.iso, { date: dParsed.iso, notes: 'Importado desde CSV', items: [] });
    }
    snapsMap.get(dParsed.iso).items.push({
      name,
      isin,
      valor,
      aportado,
      participaciones,
      total,
    });
  }

  return {
    funds: Array.from(fundsMap.values()),
    snapshots: Array.from(snapsMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
    annualSummaries: [],
  };
}
