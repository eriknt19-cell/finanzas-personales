// Native Browser .XLSX Reader & Writer (Zero External Dependencies, 100% Offline & Synchronous Export)
// - Reader: ZIP Central Directory + browser native DecompressionStream('deflate-raw') + DOMParser XML
// - Writer: Synchronous OpenXML (.xlsx) Workbook generator with native dates, EUR/NAV/Pct styles, frozen headers & CRC32 ZIP

const BUILTIN_DATE_NUMFMTS = new Set([
  14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57,
]);
const BUILTIN_YEARLESS_DATE_NUMFMTS = new Set([16]); // 16 = d-mmm
const BUILTIN_PERCENT_NUMFMTS = new Set([9, 10]);

async function inflateRaw(compressedBytes) {
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  writer.write(compressedBytes);
  writer.close();

  const reader = ds.readable.getReader();
  const chunks = [];
  let totalLen = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    chunks.push(value);
    totalLen += value.byteLength;
  }
  const out = new Uint8Array(totalLen);
  let offset = 0;
  for (const ch of chunks) {
    out.set(ch, offset);
    offset += ch.byteLength;
  }
  return out;
}

async function unzipEntries(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(arrayBuffer);
  const decoder = new TextDecoder('utf-8');

  // Locate End of Central Directory (EOCD: 0x06054b50)
  let eocdOffset = -1;
  const minOffset = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('El archivo no es un libro Excel .xlsx válido (ZIP EOCD no encontrado).');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  let cdOffset = view.getUint32(eocdOffset + 16, true);
  const files = new Map();

  for (let idx = 0; idx < totalEntries; idx++) {
    if (view.getUint32(cdOffset, true) !== 0x02014b50) break;
    const method = view.getUint16(cdOffset + 10, true);
    const compressedSize = view.getUint32(cdOffset + 20, true);
    const nameLen = view.getUint16(cdOffset + 28, true);
    const extraLen = view.getUint16(cdOffset + 30, true);
    const commentLen = view.getUint16(cdOffset + 32, true);
    const localHeaderOffset = view.getUint32(cdOffset + 42, true);

    const name = decoder.decode(bytes.subarray(cdOffset + 46, cdOffset + 46 + nameLen));
    cdOffset += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/')) continue;

    if (view.getUint32(localHeaderOffset, true) !== 0x04034b50) continue;
    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const rawSlice = bytes.subarray(dataStart, dataStart + compressedSize);

    if (name.endsWith('.xml') || name.endsWith('.rels')) {
      let contentBytes;
      if (method === 0) {
        contentBytes = rawSlice;
      } else if (method === 8) {
        contentBytes = await inflateRaw(rawSlice);
      } else {
        continue;
      }
      files.set(name.replace(/\\/g, '/'), decoder.decode(contentBytes));
    }
  }

  return files;
}

function parseXml(xmlText) {
  const parser = new DOMParser();
  return parser.parseFromString(xmlText, 'application/xml');
}

function getByLocalName(root, localName) {
  const out = [];
  const all = root.getElementsByTagName('*');
  for (let i = 0; i < all.length; i++) {
    if (all[i].localName === localName) out.push(all[i]);
  }
  return out;
}

function findDirectChild(parent, localName) {
  for (let c = parent.firstElementChild; c; c = c.nextElementSibling) {
    if (c.localName === localName) return c;
  }
  return null;
}

function classifyFormat(numFmtId, formatCode) {
  if (BUILTIN_PERCENT_NUMFMTS.has(numFmtId)) {
    return { isDateFmt: false, isYearlessDateFmt: false, isPercentFmt: true };
  }
  if (BUILTIN_DATE_NUMFMTS.has(numFmtId)) {
    return {
      isDateFmt: true,
      isYearlessDateFmt: BUILTIN_YEARLESS_DATE_NUMFMTS.has(numFmtId),
      isPercentFmt: false,
    };
  }
  if (!formatCode) {
    return { isDateFmt: false, isYearlessDateFmt: false, isPercentFmt: false };
  }
  const cleaned = formatCode
    .replace(/"[^"]*"/g, '')
    .replace(/\\./g, '')
    .replace(/\[[^\]]*\]/g, '');

  if (cleaned.includes('%')) {
    return { isDateFmt: false, isYearlessDateFmt: false, isPercentFmt: true };
  }
  const hasNumberPlaceholders = /[#0?]/.test(cleaned);
  const hasDateTokens = /[dmyDMY]/.test(cleaned);
  if (!hasNumberPlaceholders && hasDateTokens) {
    const hasYearToken = /[yY]/.test(cleaned);
    return {
      isDateFmt: true,
      isYearlessDateFmt: !hasYearToken,
      isPercentFmt: false,
    };
  }
  return { isDateFmt: false, isYearlessDateFmt: false, isPercentFmt: false };
}

function parseStyles(stylesXmlText) {
  const cellXfs = [];
  if (!stylesXmlText) return cellXfs;
  const doc = parseXml(stylesXmlText);
  const customFmts = new Map();

  const numFmtsNodes = getByLocalName(doc, 'numFmts');
  if (numFmtsNodes.length > 0) {
    const fmts = getByLocalName(numFmtsNodes[0], 'numFmt');
    for (const nf of fmts) {
      const id = Number(nf.getAttribute('numFmtId'));
      const code = nf.getAttribute('formatCode') || '';
      customFmts.set(id, code);
    }
  }

  const cellXfsNodes = getByLocalName(doc, 'cellXfs');
  if (cellXfsNodes.length > 0) {
    for (let xf = cellXfsNodes[0].firstElementChild; xf; xf = xf.nextElementSibling) {
      if (xf.localName !== 'xf') continue;
      const numFmtId = Number(xf.getAttribute('numFmtId') || 0);
      const formatCode = customFmts.get(numFmtId) || '';
      cellXfs.push({
        numFmtId,
        formatCode,
        ...classifyFormat(numFmtId, formatCode),
      });
    }
  }
  return cellXfs;
}

function parseSharedStrings(ssXmlText) {
  if (!ssXmlText) return [];
  const doc = parseXml(ssXmlText);
  const siNodes = getByLocalName(doc, 'si');
  return siNodes.map((si) => {
    const parts = [];
    const walk = (node) => {
      for (let ch = node.firstElementChild; ch; ch = ch.nextElementSibling) {
        if (ch.localName === 'rPh') continue;
        if (ch.localName === 't') {
          parts.push(ch.textContent || '');
        } else {
          walk(ch);
        }
      }
    };
    walk(si);
    return parts.join('');
  });
}

function resolveSheets(files) {
  const wbXml = files.get('xl/workbook.xml');
  const relsXml = files.get('xl/_rels/workbook.xml.rels');
  const relMap = new Map();

  if (relsXml) {
    const relDoc = parseXml(relsXml);
    for (const rel of getByLocalName(relDoc, 'Relationship')) {
      const id = rel.getAttribute('Id');
      let target = rel.getAttribute('Target') || '';
      target = target.replace(/^\/+/, '');
      if (!target.startsWith('xl/')) target = `xl/${target}`;
      relMap.set(id, target);
    }
  }

  const sheets = [];
  if (wbXml) {
    const wbDoc = parseXml(wbXml);
    for (const sh of getByLocalName(wbDoc, 'sheet')) {
      const name = sh.getAttribute('name') || 'Sheet1';
      const rId =
        sh.getAttribute('r:id') ||
        sh.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') ||
        '';
      const path = relMap.get(rId) || `xl/worksheets/sheet${sheets.length + 1}.xml`;
      sheets.push({ name, path });
    }
  }

  if (sheets.length === 0 && files.has('xl/worksheets/sheet1.xml')) {
    sheets.push({ name: 'Hoja1', path: 'xl/worksheets/sheet1.xml' });
  }
  return sheets;
}

/**
 * Reads an .xlsx ArrayBuffer and returns:
 * { sheetNames: string[], parseSheet(sheetName?): { sheetName, rowsMap, maxRow } }
 */
export async function readXlsxWorkbook(arrayBuffer) {
  const files = await unzipEntries(arrayBuffer);
  const sharedStrings = parseSharedStrings(files.get('xl/sharedStrings.xml'));
  const cellXfs = parseStyles(files.get('xl/styles.xml'));
  const sheets = resolveSheets(files);

  function parseSheet(targetName) {
    let chosen = sheets[0];
    if (targetName) {
      const norm = targetName.trim().toLowerCase();
      const found = sheets.find((s) => s.name.trim().toLowerCase() === norm);
      if (found) chosen = found;
    }
    if (!chosen || !files.has(chosen.path)) {
      throw new Error(`No se encontró la hoja "${targetName || 'Hoja1'}" en el archivo Excel.`);
    }

    const doc = parseXml(files.get(chosen.path));
    const rowsMap = new Map();
    let maxRow = 0;

    for (const rowEl of getByLocalName(doc, 'row')) {
      const rAttr = Number(rowEl.getAttribute('r'));
      const rowMap = {};
      let inferredRow = rAttr || 0;

      for (let cEl = rowEl.firstElementChild; cEl; cEl = cEl.nextElementSibling) {
        if (cEl.localName !== 'c') continue;
        const ref = cEl.getAttribute('r') || '';
        const refMatch = ref.match(/^([A-Z]+)(\d+)$/);
        if (!refMatch) continue;
        const col = refMatch[1];
        if (!inferredRow) inferredRow = Number(refMatch[2]);

        const cellType = cEl.getAttribute('t') || 'n';
        const styleIdx = Number(cEl.getAttribute('s') || 0);
        const fmt = cellXfs[styleIdx] || {
          numFmtId: 0,
          formatCode: '',
          isDateFmt: false,
          isYearlessDateFmt: false,
          isPercentFmt: false,
        };

        let value = null;
        if (cellType === 'inlineStr') {
          const isEl = findDirectChild(cEl, 'is');
          value = isEl ? isEl.textContent || '' : '';
        } else {
          const vEl = findDirectChild(cEl, 'v');
          if (!vEl || vEl.textContent === null || vEl.textContent === '') continue;
          const rawText = vEl.textContent;
          if (cellType === 's') {
            value = sharedStrings[Number(rawText)] ?? '';
          } else if (cellType === 'str') {
            value = rawText;
          } else if (cellType === 'b') {
            value = rawText === '1';
          } else if (cellType === 'e') {
            continue;
          } else {
            const num = Number(rawText);
            value = Number.isFinite(num) ? num : rawText;
          }
        }

        if (value !== null && value !== '') {
          rowMap[col] = {
            col,
            row: inferredRow,
            value,
            cellType,
            ...fmt,
          };
        }
      }

      if (inferredRow > 0 && Object.keys(rowMap).length > 0) {
        rowsMap.set(inferredRow, rowMap);
        if (inferredRow > maxRow) maxRow = inferredRow;
      }
    }

    return {
      sheetName: chosen.name,
      rowsMap,
      maxRow,
    };
  }

  return {
    sheetNames: sheets.map((s) => s.name),
    parseSheet,
  };
}

// ============================================================================
// NATIVE SYNCHRONOUS .XLSX WORKBOOK WRITER (ECMA-376 OpenXML + PKZIP Store)
// ============================================================================

export const XLSX_STYLE = {
  DEFAULT: 0,
  HEADER: 1,
  DATE: 2,
  EUR: 3,
  NAV: 4,
  SHARES: 5,
  DELTA_EUR_POS: 6,
  DELTA_EUR_NEG: 7,
  PCT: 8,
  DELTA_PCT_POS: 9,
  DELTA_PCT_NEG: 10,
  DIVIDER: 11,
  DIVIDER_DATE: 12,
};

let crc32Table = null;
function getCrc32Table() {
  if (crc32Table) return crc32Table;
  crc32Table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    crc32Table[n] = c >>> 0;
  }
  return crc32Table;
}

function computeCrc32(bytes) {
  const table = getCrc32Table();
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = table[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function escapeXml(str) {
  return String(str ?? '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function colIndexToLetter(idx0) {
  let n = idx0 + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

export function isoToExcelSerial(iso) {
  if (!iso || typeof iso !== 'string') return null;
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const utcMs = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Math.round((utcMs - Date.UTC(1899, 11, 30)) / 86400000);
}

function sanitizeSheetName(name, index) {
  const cleaned = String(name || `Hoja${index + 1}`)
    .replace(/[:\\/?*\[\]]/g, ' ')
    .trim()
    .slice(0, 31);
  return cleaned || `Hoja${index + 1}`;
}

function buildStylesXml() {
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    '<numFmts count="6">',
    '<numFmt numFmtId="164" formatCode="dd/mm/yyyy"/>',
    '<numFmt numFmtId="165" formatCode="#,##0.00\\ &quot;€&quot;"/>',
    '<numFmt numFmtId="166" formatCode="#,##0.0000\\ &quot;€&quot;"/>',
    '<numFmt numFmtId="167" formatCode="#,##0.0000"/>',
    '<numFmt numFmtId="168" formatCode="+0.00%;-0.00%;0.00%"/>',
    '<numFmt numFmtId="169" formatCode="+#,##0.00\\ &quot;€&quot;;-#,##0.00\\ &quot;€&quot;;0.00\\ &quot;€&quot;"/>',
    '</numFmts>',
    '<fonts count="5">',
    '<font><sz val="10"/><color rgb="FF0F172A"/><name val="Calibri"/><family val="2"/></font>',
    '<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font>',
    '<font><b/><sz val="10"/><color rgb="FF0F172A"/><name val="Calibri"/><family val="2"/></font>',
    '<font><b/><sz val="10"/><color rgb="FF059669"/><name val="Calibri"/><family val="2"/></font>',
    '<font><b/><sz val="10"/><color rgb="FFDC2626"/><name val="Calibri"/><family val="2"/></font>',
    '</fonts>',
    '<fills count="4">',
    '<fill><patternFill patternType="none"/></fill>',
    '<fill><patternFill patternType="gray125"/></fill>',
    '<fill><patternFill patternType="solid"><fgColor rgb="FF0F172A"/><bgColor indexed="64"/></patternFill></fill>',
    '<fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/><bgColor indexed="64"/></patternFill></fill>',
    '</fills>',
    '<borders count="2">',
    '<border><left/><right/><top/><bottom/><diagonal/></border>',
    '<border><left/><right/><top/><bottom style="thin"><color rgb="FFCBD5E1"/></bottom><diagonal/></border>',
    '</borders>',
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>',
    '<cellXfs count="13">',
    // 0: DEFAULT
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
    // 1: HEADER
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>',
    // 2: DATE (dd/mm/yyyy)
    '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="center"/></xf>',
    // 3: EUR (#,##0.00 €)
    '<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>',
    // 4: NAV (#,##0.0000 €)
    '<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>',
    // 5: SHARES (#,##0.0000)
    '<xf numFmtId="167" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>',
    // 6: DELTA_EUR_POS
    '<xf numFmtId="169" fontId="3" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>',
    // 7: DELTA_EUR_NEG
    '<xf numFmtId="169" fontId="4" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>',
    // 8: PCT (built-in 10 = 0.00%)
    '<xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>',
    // 9: DELTA_PCT_POS
    '<xf numFmtId="168" fontId="3" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>',
    // 10: DELTA_PCT_NEG
    '<xf numFmtId="168" fontId="4" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>',
    // 11: DIVIDER
    '<xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>',
    // 12: DIVIDER_DATE
    '<xf numFmtId="164" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center"/></xf>',
    '</cellXfs>',
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>',
    '</styleSheet>',
  ].join('');
}

function buildWorksheetXml(sheet) {
  const rows = sheet.rows || [];
  const freezeHeader = sheet.freezeHeader !== false;

  // Determine column widths automatically if not explicitly supplied
  let maxCols = (sheet.colWidths || []).length;
  for (const r of rows) {
    if (Array.isArray(r) && r.length > maxCols) maxCols = r.length;
  }

  const widths = [];
  for (let c = 0; c < maxCols; c++) {
    if (sheet.colWidths && sheet.colWidths[c]) {
      widths.push(sheet.colWidths[c]);
    } else {
      let best = 12;
      for (let rIdx = 0; rIdx < Math.min(rows.length, 80); rIdx++) {
        const cell = rows[rIdx] && rows[rIdx][c];
        const rawVal = cell && typeof cell === 'object' ? cell.v : cell;
        if (rawVal !== null && rawVal !== undefined) {
          const len = String(rawVal).length;
          if (len + 4 > best) best = Math.min(44, len + 4);
        }
      }
      widths.push(best);
    }
  }

  const parts = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
  ];

  if (freezeHeader && rows.length > 1) {
    parts.push(
      '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
    );
  }

  if (widths.length > 0) {
    parts.push('<cols>');
    for (let c = 0; c < widths.length; c++) {
      parts.push(`<col min="${c + 1}" max="${c + 1}" width="${widths[c]}" customWidth="1"/>`);
    }
    parts.push('</cols>');
  }

  parts.push('<sheetData>');
  for (let rIdx = 0; rIdx < rows.length; rIdx++) {
    const rowArr = rows[rIdx];
    if (!Array.isArray(rowArr)) continue;
    const rowNum = rIdx + 1;
    const isHeader = rIdx === 0 && freezeHeader;
    parts.push(isHeader ? `<row r="${rowNum}" ht="24" customHeight="1">` : `<row r="${rowNum}">`);

    for (let cIdx = 0; cIdx < rowArr.length; cIdx++) {
      const entry = rowArr[cIdx];
      if (entry === null || entry === undefined) continue;

      const isObj = typeof entry === 'object';
      const val = isObj ? entry.v : entry;
      const style = isObj && Number.isInteger(entry.s) ? entry.s : 0;
      const explicitType = isObj ? entry.t : null;
      const ref = `${colIndexToLetter(cIdx)}${rowNum}`;

      if (val === null || val === undefined || val === '') {
        if (style > 0) {
          parts.push(`<c r="${ref}" s="${style}"/>`);
        }
        continue;
      }

      if (explicitType === 'date') {
        const serial = typeof val === 'number' ? val : isoToExcelSerial(String(val));
        if (serial !== null && Number.isFinite(serial)) {
          parts.push(`<c r="${ref}" s="${style || XLSX_STYLE.DATE}"><v>${serial}</v></c>`);
        } else {
          parts.push(
            `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(val)}</t></is></c>`
          );
        }
      } else if (typeof val === 'number' && explicitType !== 's') {
        if (Number.isFinite(val)) {
          parts.push(`<c r="${ref}" s="${style}"><v>${val}</v></c>`);
        }
      } else {
        parts.push(
          `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(val)}</t></is></c>`
        );
      }
    }

    parts.push('</row>');
  }
  parts.push('</sheetData></worksheet>');
  return parts.join('');
}

function packZipStore(fileEntries) {
  const encoder = new TextEncoder();
  const now = new Date();
  const dosTime =
    ((now.getHours() & 0x1f) << 11) |
    ((now.getMinutes() & 0x3f) << 5) |
    ((now.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) |
    (((now.getMonth() + 1) & 0x0f) << 5) |
    (now.getDate() & 0x1f);

  const prepared = fileEntries.map((fe) => {
    const nameBytes = encoder.encode(fe.path);
    const dataBytes = typeof fe.content === 'string' ? encoder.encode(fe.content) : fe.content;
    const crc = computeCrc32(dataBytes);
    return { nameBytes, dataBytes, crc };
  });

  let localTotal = 0;
  let cdTotal = 0;
  for (const p of prepared) {
    localTotal += 30 + p.nameBytes.length + p.dataBytes.length;
    cdTotal += 46 + p.nameBytes.length;
  }

  const out = new Uint8Array(localTotal + cdTotal + 22);
  const view = new DataView(out.buffer);
  let offset = 0;
  const localOffsets = [];

  for (const p of prepared) {
    localOffsets.push(offset);
    view.setUint32(offset, 0x04034b50, true); // Local file header signature
    view.setUint16(offset + 4, 20, true); // Version needed
    view.setUint16(offset + 6, 0x0800, true); // UTF-8 flag
    view.setUint16(offset + 8, 0, true); // Compression method 0 (Store)
    view.setUint16(offset + 10, dosTime, true);
    view.setUint16(offset + 12, dosDate, true);
    view.setUint32(offset + 14, p.crc, true);
    view.setUint32(offset + 18, p.dataBytes.length, true);
    view.setUint32(offset + 22, p.dataBytes.length, true);
    view.setUint16(offset + 26, p.nameBytes.length, true);
    view.setUint16(offset + 28, 0, true);
    offset += 30;
    out.set(p.nameBytes, offset);
    offset += p.nameBytes.length;
    out.set(p.dataBytes, offset);
    offset += p.dataBytes.length;
  }

  const cdStart = offset;
  for (let i = 0; i < prepared.length; i++) {
    const p = prepared[i];
    view.setUint32(offset, 0x02014b50, true); // Central directory file header signature
    view.setUint16(offset + 4, 20, true); // Version made by
    view.setUint16(offset + 6, 20, true); // Version needed
    view.setUint16(offset + 8, 0x0800, true); // UTF-8 flag
    view.setUint16(offset + 10, 0, true); // Store
    view.setUint16(offset + 12, dosTime, true);
    view.setUint16(offset + 14, dosDate, true);
    view.setUint32(offset + 16, p.crc, true);
    view.setUint32(offset + 20, p.dataBytes.length, true);
    view.setUint32(offset + 24, p.dataBytes.length, true);
    view.setUint16(offset + 28, p.nameBytes.length, true);
    view.setUint16(offset + 30, 0, true);
    view.setUint16(offset + 32, 0, true);
    view.setUint16(offset + 34, 0, true);
    view.setUint16(offset + 36, 0, true);
    view.setUint32(offset + 38, 0, true);
    view.setUint32(offset + 42, localOffsets[i], true);
    offset += 46;
    out.set(p.nameBytes, offset);
    offset += p.nameBytes.length;
  }

  const cdSize = offset - cdStart;
  view.setUint32(offset, 0x06054b50, true); // End of central directory signature
  view.setUint16(offset + 4, 0, true);
  view.setUint16(offset + 6, 0, true);
  view.setUint16(offset + 8, prepared.length, true);
  view.setUint16(offset + 10, prepared.length, true);
  view.setUint32(offset + 12, cdSize, true);
  view.setUint32(offset + 16, cdStart, true);
  view.setUint16(offset + 20, 0, true);

  return out;
}

/**
 * Generates a complete, valid OpenXML .xlsx binary (Uint8Array) synchronously.
 * @param {Array<{ name: string, freezeHeader?: boolean, colWidths?: number[], rows: Array<Array<any>> }>} sheetsSpec
 * @returns {Uint8Array}
 */
export function writeXlsxWorkbook(sheetsSpec) {
  const validSheets = (sheetsSpec || []).filter((s) => s && Array.isArray(s.rows));
  if (validSheets.length === 0) {
    throw new Error('No hay hojas para exportar al libro Excel.');
  }

  const usedNames = new Set();
  const normalizedSheets = validSheets.map((sh, idx) => {
    let base = sanitizeSheetName(sh.name, idx);
    if (usedNames.has(base.toLowerCase())) {
      base = `${base.slice(0, 28)}_${idx + 1}`;
    }
    usedNames.add(base.toLowerCase());
    return { ...sh, cleanName: base, sheetIndex: idx + 1 };
  });

  const contentTypesXml = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>',
    ...normalizedSheets.map(
      (s) =>
        `<Override PartName="/xl/worksheets/sheet${s.sheetIndex}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
    ),
    '</Types>',
  ].join('');

  const rootRelsXml = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>',
    '</Relationships>',
  ].join('');

  const workbookXml = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">',
    '<sheets>',
    ...normalizedSheets.map(
      (s) => `<sheet name="${escapeXml(s.cleanName)}" sheetId="${s.sheetIndex}" r:id="rId${s.sheetIndex}"/>`
    ),
    '</sheets>',
    '</workbook>',
  ].join('');

  const wbRelsXml = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    ...normalizedSheets.map(
      (s) =>
        `<Relationship Id="rId${s.sheetIndex}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${s.sheetIndex}.xml"/>`
    ),
    `<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
    '</Relationships>',
  ].join('');

  const zipFiles = [
    { path: '[Content_Types].xml', content: contentTypesXml },
    { path: '_rels/.rels', content: rootRelsXml },
    { path: 'xl/workbook.xml', content: workbookXml },
    { path: 'xl/_rels/workbook.xml.rels', content: wbRelsXml },
    { path: 'xl/styles.xml', content: buildStylesXml() },
    ...normalizedSheets.map((s) => ({
      path: `xl/worksheets/sheet${s.sheetIndex}.xml`,
      content: buildWorksheetXml(s),
    })),
  ];

  return packZipStore(zipFiles);
}
