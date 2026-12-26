// Specific Parser & Review Engine for FONDOS DE INVERSIÓN.xlsx (Hoja1)
// Mandatory rules:
// 1. Read ONLY columns A:G for fund snapshot blocks (ignore calculated F, H, I, J).
// 2. Optionally extract auxiliary Annual Summary table in columns L:O (2024-2026).
// 3. Parse both Excel native serial dates and Spanish text dates ("16 de agosto 2026").
// 4. Detect blocks without an assigned date (e.g. rows 48-50 between 25/09/2026 and 02/10/2026)
//    and date cells formatted without explicit year (e.g. D1 "6-Jul"), plus discrepancies > 0.05 €
//    between VALOR * PARTICIPACIONES and Col G (TOTAL) for user review prior to saving.

import { readXlsxWorkbook } from '../lib/xlsx.js';
import {
  excelSerialToISO,
  parseFlexibleDate,
  parseFlexibleNumber,
  round2,
  round4,
  formatDateES,
} from '../domain/formatters.js';

function cellStr(rowMap, col) {
  const c = rowMap && rowMap[col];
  if (!c || c.value === null || c.value === undefined) return '';
  return String(c.value).trim();
}

function cellNum(rowMap, col) {
  const c = rowMap && rowMap[col];
  if (!c) return NaN;
  return parseFlexibleNumber(c.value);
}

function isHeaderRow(rowMap) {
  const a = cellStr(rowMap, 'A').toUpperCase();
  const b = cellStr(rowMap, 'B').toUpperCase();
  return a === 'NOMBRE' || b === 'ISPM' || b === 'ISIN';
}

function isFundRow(rowMap) {
  if (!rowMap || isHeaderRow(rowMap)) return false;
  const name = cellStr(rowMap, 'A');
  const isin = cellStr(rowMap, 'B');
  if (!name) return false;
  const looksLikeIsin = /^[A-Z]{2}[A-Z0-9]{8,12}$/i.test(isin);
  const val = cellNum(rowMap, 'C');
  const ap = cellNum(rowMap, 'D');
  const part = cellNum(rowMap, 'E');
  const numericCount = [val, ap, part].filter((n) => Number.isFinite(n) && n >= 0).length;
  return looksLikeIsin || numericCount >= 2;
}

function extractDateFromCell(cell, fallbackYear = 2026) {
  if (!cell || cell.value === null || cell.value === undefined || cell.value === '') return null;

  if (typeof cell.value === 'number') {
    if (cell.isDateFmt || (cell.value >= 35000 && cell.value <= 65000)) {
      const iso = excelSerialToISO(cell.value);
      if (iso) {
        return {
          iso,
          needsYearConfirmation: Boolean(cell.isYearlessDateFmt),
          rawLabel: cell.isYearlessDateFmt
            ? `${formatDateES(iso)} (formato corto sin año en celda)`
            : formatDateES(iso),
        };
      }
    }
    return null;
  }

  const parsed = parseFlexibleDate(String(cell.value), { fallbackYear });
  if (!parsed) return null;
  return {
    iso: parsed.iso,
    needsYearConfirmation: parsed.needsYearConfirmation,
    rawLabel: parsed.rawText,
  };
}

function midpointISO(prevISO, nextISO) {
  if (!prevISO || !nextISO) return prevISO || nextISO || '';
  const t1 = Date.parse(`${prevISO}T00:00:00Z`);
  const t2 = Date.parse(`${nextISO}T00:00:00Z`);
  if (!Number.isFinite(t1) || !Number.isFinite(t2)) return '';
  const mid = new Date(Math.round((t1 + t2) / 2));
  const yyyy = mid.getUTCFullYear();
  const mm = String(mid.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(mid.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * Parses auxiliary Annual Summary table in Columns L:O (e.g. MSCI WORLD, EUROPA, EMERGENTES 2024-2026)
 */
function parseAnnualSummariesLO(rowsMap, maxRow, discoveredFunds) {
  const summaries = [];
  let currentFundLabel = null;
  let currentMeanPct = null;
  const pendingBySection = new Map();

  // Map short labels ("MSCI WORLD", "EUROPA", "EMERGENTES") to full fund names/ISINs if matched
  const matchDiscoveredFund = (shortLabel) => {
    const up = shortLabel.toUpperCase();
    for (const f of discoveredFunds) {
      const fn = f.name.toUpperCase();
      if (up.includes('WORLD') && fn.includes('WORLD')) return f;
      if (up.includes('EUROPA') && (fn.includes('EUROPA') || fn.includes('EUROPEAN'))) return f;
      if (up.includes('EMERG') && fn.includes('EMERG')) return f;
      if (fn.includes(up)) return f;
    }
    return null;
  };

  for (let r = 1; r <= maxRow; r++) {
    const row = rowsMap.get(r);
    if (!row) continue;

    const colL = cellStr(row, 'L');
    const colMStr = cellStr(row, 'M');
    const colNStr = cellStr(row, 'N');

    // Section header detection: e.g. M2="MSCI WORLD", N2="RENTABILIDAD X AÑOS"
    if (
      !colL &&
      colMStr &&
      Number.isNaN(parseFlexibleNumber(row.M && typeof row.M.value === 'number' ? row.M.value : NaN)) &&
      typeof (row.M && row.M.value) === 'string' &&
      (colNStr.toUpperCase().includes('RENTABILIDAD') || colMStr.length >= 4)
    ) {
      currentFundLabel = colMStr.trim();
      currentMeanPct = null;
      continue;
    }

    if (!currentFundLabel) continue;

    // Track mean return in Column O if numeric on any row of this section
    if (row.O && typeof row.O.value === 'number') {
      const rawO = row.O.value;
      currentMeanPct = round2(row.O.isPercentFmt ? rawO * 100 : rawO);
      const list = pendingBySection.get(currentFundLabel) || [];
      for (const item of list) item.rentMediaPct = currentMeanPct;
    }

    // Detect "APORTADO 2024" / "APORTADO 2025" / "APORTADO 2026"
    const apMatch = colL.toUpperCase().match(/APORTADO\s*(\d{4})/);
    if (apMatch) {
      const year = Number(apMatch[1]);
      const aportado = round2(cellNum(row, 'M') || 0);
      const nextRow = rowsMap.get(r + 1);
      const nextL = cellStr(nextRow, 'L').toUpperCase();
      let ganado = 0;
      if (nextL.includes('GANADO')) {
        ganado = round2(cellNum(nextRow, 'M') || 0);
      }

      // Rentabilidad % can appear in Col N on either the APORTADO row or the GANADO row
      let rentCell = row.N && Number.isFinite(cellNum(row, 'N')) ? row.N : null;
      if (!rentCell && nextRow && nextRow.N && Number.isFinite(cellNum(nextRow, 'N'))) {
        rentCell = nextRow.N;
      }

      let rentabilidadPct = 0;
      if (rentCell) {
        const rawN = parseFlexibleNumber(rentCell.value);
        if (Number.isFinite(rawN)) {
          rentabilidadPct = round2(rentCell.isPercentFmt ? rawN * 100 : rawN);
        }
      } else if (aportado > 0) {
        rentabilidadPct = round2((ganado / aportado) * 100);
      }

      // Check Col O on nextRow too
      if (nextRow && nextRow.O && typeof nextRow.O.value === 'number') {
        const rawO = nextRow.O.value;
        currentMeanPct = round2(nextRow.O.isPercentFmt ? rawO * 100 : rawO);
      }

      const matchedFund = matchDiscoveredFund(currentFundLabel);
      const entry = {
        id: `ann_${currentFundLabel.toLowerCase().replace(/\s+/g, '_')}_${year}`,
        fundKey: matchedFund ? matchedFund.isin || currentFundLabel : currentFundLabel,
        sectionLabel: currentFundLabel,
        fundName: matchedFund ? matchedFund.name : currentFundLabel,
        isin: matchedFund ? matchedFund.isin : '',
        year,
        aportado,
        ganado,
        rentabilidadPct,
        rentMediaPct: currentMeanPct,
      };

      summaries.push(entry);
      if (!pendingBySection.has(currentFundLabel)) pendingBySection.set(currentFundLabel, []);
      pendingBySection.get(currentFundLabel).push(entry);
    }
  }

  // Propagate section mean return across all years of that section
  for (const list of pendingBySection.values()) {
    const foundMean = list.find((x) => x.rentMediaPct !== null)?.rentMediaPct ?? null;
    if (foundMean !== null) {
      for (const item of list) item.rentMediaPct = foundMean;
    }
  }

  return summaries;
}

export async function analyzeFondosExcel(arrayBuffer) {
  const wb = await readXlsxWorkbook(arrayBuffer);
  const { sheetName, rowsMap, maxRow } = wb.parseSheet('Hoja1');

  const rawBlocks = [];
  let pendingDateInfo = null;
  let currentBlock = null;
  const fundsMap = new Map();

  for (let r = 1; r <= maxRow; r++) {
    const row = rowsMap.get(r);
    if (!row) {
      // Completely empty row closes any open fund block
      if (currentBlock && currentBlock.items.length > 0) {
        rawBlocks.push(currentBlock);
        currentBlock = null;
        pendingDateInfo = null;
      }
      continue;
    }

    if (isHeaderRow(row)) {
      continue;
    }

    if (isFundRow(row)) {
      if (!currentBlock) {
        currentBlock = {
          blockIndex: rawBlocks.length + 1,
          startRow: r,
          endRow: r,
          date: pendingDateInfo ? pendingDateInfo.iso : null,
          rawDateLabel: pendingDateInfo ? pendingDateInfo.rawLabel : null,
          needsYearConfirmation: pendingDateInfo ? pendingDateInfo.needsYearConfirmation : false,
          dateSourceRow: pendingDateInfo ? pendingDateInfo.sourceRow : null,
          items: [],
        };
      }
      currentBlock.endRow = r;

      const name = cellStr(row, 'A');
      const isin = cellStr(row, 'B').toUpperCase();
      const valor = round4(cellNum(row, 'C') || 0);
      const aportado = round2(cellNum(row, 'D') || 0);
      const participaciones = round4(cellNum(row, 'E') || 0);
      const rawExcelTotal = cellNum(row, 'G');
      const calculatedTotal = round2(valor * participaciones);
      const hasExcelTotal = Number.isFinite(rawExcelTotal) && rawExcelTotal > 0;
      const excelTotal = hasExcelTotal ? round2(rawExcelTotal) : calculatedTotal;
      const diffTotal = round2(Math.abs(calculatedTotal - excelTotal));

      const fKey = isin || name.toUpperCase();
      if (!fundsMap.has(fKey)) {
        fundsMap.set(fKey, { name, isin });
      }

      currentBlock.items.push({
        rowNumber: r,
        name,
        isin,
        valor,
        aportado,
        participaciones,
        calculatedTotal,
        excelTotal,
        diffTotal,
        hasDiscrepancy: hasExcelTotal && diffTotal > 0.05,
      });
    } else {
      // Non-fund row (divider / summary / date header row)
      if (currentBlock && currentBlock.items.length > 0) {
        rawBlocks.push(currentBlock);
        currentBlock = null;
        pendingDateInfo = null;
      }

      // Check Column D for the date of the NEXT block
      const dInfo = extractDateFromCell(row.D, 2026);
      if (dInfo) {
        pendingDateInfo = { ...dInfo, sourceRow: r };
      }
    }
  }

  if (currentBlock && currentBlock.items.length > 0) {
    rawBlocks.push(currentBlock);
  }

  // Enrich blocks with neighbor dates, midpoint suggestions for undated blocks, and collect review issues
  const undatedBlocks = [];
  const yearConfirmBlocks = [];
  const discrepancies = [];

  for (let i = 0; i < rawBlocks.length; i++) {
    const blk = rawBlocks[i];
    const prevDate = i > 0 ? rawBlocks[i - 1].date : null;
    let nextDate = null;
    for (let j = i + 1; j < rawBlocks.length; j++) {
      if (rawBlocks[j].date) {
        nextDate = rawBlocks[j].date;
        break;
      }
    }
    blk.prevDate = prevDate;
    blk.nextDate = nextDate;
    blk.suggestedDate = !blk.date ? midpointISO(prevDate, nextDate) : blk.date;

    if (!blk.date) {
      undatedBlocks.push(blk);
    } else if (blk.needsYearConfirmation) {
      yearConfirmBlocks.push(blk);
    }

    for (const item of blk.items) {
      if (item.hasDiscrepancy) {
        discrepancies.push({
          key: `row_${item.rowNumber}`,
          blockIndex: blk.blockIndex,
          blockDate: blk.date,
          ...item,
        });
      }
    }
  }

  const discoveredFunds = Array.from(fundsMap.values());
  const annualSummaries = parseAnnualSummariesLO(rowsMap, maxRow, discoveredFunds);

  return {
    sheetName,
    funds: discoveredFunds,
    blocks: rawBlocks,
    undatedBlocks,
    yearConfirmBlocks,
    discrepancies,
    annualSummaries,
    needsReview:
      undatedBlocks.length > 0 || yearConfirmBlocks.length > 0 || discrepancies.length > 0,
  };
}

/**
 * Applies the user's review decisions (assigned dates for undated blocks, confirmed dates,
 * and per-row 'calculated' vs 'excel' total resolution) to build the clean import payload.
 */
export function buildFinalExcelImportPayload(analysis, decisions = {}) {
  const {
    blockDates = {},        // { [blockIndex]: 'YYYY-MM-DD' }
    rowResolutions = {},    // { ['row_8']: 'calculated' | 'excel' }
    includeAnnualLO = true,
    replaceExisting = false,
  } = decisions;

  const snapshots = [];
  for (const blk of analysis.blocks) {
    const finalDate = (blockDates[blk.blockIndex] || blk.date || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(finalDate)) {
      throw new Error(
        `El bloque #${blk.blockIndex} (filas ${blk.startRow}–${blk.endRow}) necesita una fecha válida antes de guardar.`
      );
    }

    const items = blk.items.map((it) => {
      const choice = rowResolutions[`row_${it.rowNumber}`] || 'calculated';
      const chosenTotal = choice === 'excel' ? it.excelTotal : it.calculatedTotal;
      return {
        name: it.name,
        isin: it.isin,
        valor: it.valor,
        aportado: it.aportado,
        participaciones: it.participaciones,
        total: chosenTotal,
      };
    });

    snapshots.push({
      date: finalDate,
      notes: !blk.date ? `Fecha asignada en revisión (filas ${blk.startRow}–${blk.endRow})` : '',
      items,
    });
  }

  // Sort chronologically
  snapshots.sort((a, b) => a.date.localeCompare(b.date));

  return {
    funds: analysis.funds,
    snapshots,
    annualSummaries: includeAnnualLO ? analysis.annualSummaries : [],
    replaceExisting,
  };
}
