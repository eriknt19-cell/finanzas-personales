// Native Browser .XLSX Reader (Zero External Dependencies, 100% Offline)
// Uses ZIP Central Directory + browser native DecompressionStream('deflate-raw') + DOMParser XML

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
        if (ch.localName === 'rPh') continue; // skip phonetic hints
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
 * { sheetNames: string[], getSheetRows(sheetName?): Map<number, Record<string, CellInfo>> }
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
