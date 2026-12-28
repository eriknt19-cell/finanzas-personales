// Spanish Locale Formatters & Parsers (1.234,56 € | DD/MM/AAAA)

const eurFmt2 = new Intl.NumberFormat('es-ES', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  useGrouping: 'always',
});

const eurFmt4 = new Intl.NumberFormat('es-ES', {
  minimumFractionDigits: 4,
  maximumFractionDigits: 4,
  useGrouping: 'always',
});

const sharesFmt = new Intl.NumberFormat('es-ES', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
  useGrouping: 'always',
});

const pctFmt2 = new Intl.NumberFormat('es-ES', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  useGrouping: 'always',
});

export function round2(n) {
  const num = Number(n) || 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

export function round4(n) {
  const num = Number(n) || 0;
  return Math.round((num + Number.EPSILON) * 10000) / 10000;
}

let privacyMasked = false;

export function setPrivacyMask(enabled) {
  privacyMasked = Boolean(enabled);
}

export function isPrivacyMaskEnabled() {
  return privacyMasked;
}

export function formatEUR(value) {
  if (privacyMasked) return '•••• €';
  const num = Number(value);
  if (!Number.isFinite(num)) return '0,00 €';
  const normalized = Math.abs(num) < 0.005 ? 0 : num;
  return `${eurFmt2.format(normalized)} €`;
}

export function formatSignedEUR(value) {
  if (privacyMasked) return '•••• €';
  const num = Number(value);
  if (!Number.isFinite(num) || Math.abs(num) < 0.005) return '0,00 €';
  const sign = num > 0 ? '+' : '';
  return `${sign}${eurFmt2.format(num)} €`;
}

export function formatNAV(value) {
  if (privacyMasked) return '•••• €';
  const num = Number(value);
  if (!Number.isFinite(num)) return '0,0000 €';
  return `${eurFmt4.format(num)} €`;
}

export function formatShares(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '0,00';
  return sharesFmt.format(num);
}

export function formatPct(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '0,00 %';
  const normalized = Math.abs(num) < 0.005 ? 0 : num;
  return `${pctFmt2.format(normalized)} %`;
}

export function formatSignedPct(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || Math.abs(num) < 0.005) return '0,00 %';
  const sign = num > 0 ? '+' : '';
  return `${sign}${pctFmt2.format(num)} %`;
}

export function formatInputDecimal(value, decimals = 2) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '';
  return num.toFixed(decimals).replace('.', ',');
}

/**
 * Parses Spanish or international number strings:
 * "1.234,56 €" -> 1234.56
 * "1,098.32" -> 1098.32
 * "14,5789" -> 14.5789
 * "14.5789" -> 14.5789
 */
export function parseFlexibleNumber(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN;
  if (raw === null || raw === undefined) return NaN;
  let s = String(raw)
    .replace(/[€%\s\u00A0\u2007*]/g, '')
    .trim();
  if (!s || s === '-' || s === '—') return 0;

  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');

  if (lastComma !== -1 && lastDot !== -1) {
    if (lastComma > lastDot) {
      // Spanish format: 1.234,56
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      // US format: 1,234.56
      s = s.replace(/,/g, '');
    }
  } else if (lastComma !== -1) {
    // Only comma(s): treat last comma as decimal separator unless multiple commas
    const parts = s.split(',');
    if (parts.length > 2) {
      const dec = parts.pop();
      s = parts.join('') + '.' + dec;
    } else {
      s = s.replace(',', '.');
    }
  } else if (lastDot !== -1) {
    const parts = s.split('.');
    if (parts.length > 2) {
      const dec = parts.pop();
      s = parts.join('') + '.' + dec;
    }
  }

  const parsed = Number(s);
  return Number.isFinite(parsed) ? parsed : NaN;
}

export function todayISO() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatDateES(isoDate) {
  if (!isoDate || typeof isoDate !== 'string') return '—';
  const match = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return isoDate;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

export function formatMonthYearES(yearMonth) {
  if (!yearMonth) return '';
  const [y, m] = yearMonth.split('-').map(Number);
  const names = [
    'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
    'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
  ];
  return `${names[(m || 1) - 1]} ${y}`;
}

export function formatShortMonthES(yearMonth) {
  if (!yearMonth) return '';
  const [y, m] = yearMonth.split('-').map(Number);
  const names = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
  return `${names[(m || 1) - 1]} ${String(y).slice(2)}`;
}

/**
 * Converts Excel serial date number (1900 date system) to ISO YYYY-MM-DD
 * Excel serial 46209 -> 2026-07-06; 46378 -> 2026-12-22
 */
export function excelSerialToISO(serial) {
  const days = Math.floor(Number(serial));
  if (!Number.isFinite(days) || days < 20000 || days > 90000) return null;
  // Excel epoch 1899-12-30 UTC avoids local DST shifts
  const utcMs = Date.UTC(1899, 11, 30) + days * 86400000;
  const d = new Date(utcMs);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

const SPANISH_MONTHS = {
  ene: 1, enero: 1, jan: 1, january: 1,
  feb: 2, febrero: 2, february: 2,
  mar: 3, marzo: 3, march: 3,
  abr: 4, abril: 4, apr: 4, april: 4,
  may: 5, mayo: 5,
  jun: 6, junio: 6, june: 6,
  jul: 7, julio: 7, july: 7,
  ago: 8, agosto: 8, aug: 8, august: 8,
  sep: 9, sept: 9, set: 9, septiembre: 9, september: 9,
  oct: 10, octubre: 10, october: 10,
  nov: 11, noviembre: 11, november: 11,
  dic: 12, diciembre: 12, dec: 12, december: 12,
};

function makeValidISO(year, month, day) {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() + 1 !== m || check.getUTCDate() !== d) {
    return null;
  }
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/**
 * Parses flexible date representations from Excel or CSV:
 * - Excel serial numbers (e.g. 46209 -> 2026-07-06)
 * - ISO "2026-08-16"
 * - Spanish text "16 de agosto 2026" or "16 de agosto de 2026"
 * - Short month "4-Sep-26", "6-Jul" (with fallbackYear and needsYearConfirmation flag)
 * - Slash dates "22/12/2026" (DD/MM/YYYY) or US Excel formatted "10/20/2026" when unambiguous
 */
export function parseFlexibleDate(raw, options = {}) {
  const { fallbackYear = 2026, preferUSMonthFirst = false } = options;
  if (raw === null || raw === undefined || raw === '') return null;

  if (typeof raw === 'number') {
    const iso = excelSerialToISO(raw);
    return iso ? { iso, needsYearConfirmation: false, rawText: String(raw) } : null;
  }

  const text = String(raw).trim();
  if (!text) return null;

  // Numeric string representing Excel serial
  if (/^\d{5}(\.\d+)?$/.test(text)) {
    const iso = excelSerialToISO(Number(text));
    if (iso) return { iso, needsYearConfirmation: false, rawText: text };
  }

  // ISO YYYY-MM-DD
  let m = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) {
    const iso = makeValidISO(Number(m[1]), Number(m[2]), Number(m[3]));
    return iso ? { iso, needsYearConfirmation: false, rawText: text } : null;
  }

  // Spanish natural text: "16 de agosto 2026" / "31 de agosto de 2026"
  m = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .match(/^(\d{1,2})\s*(?:de\s+|[-/\s])([a-z]+)(?:\s*(?:de\s+|[-/\s])(\d{2,4}))?$/);
  if (m) {
    const day = Number(m[1]);
    const monthName = m[2];
    const month = SPANISH_MONTHS[monthName];
    if (month) {
      let year = fallbackYear;
      let needsYear = false;
      if (m[3]) {
        year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
      } else {
        needsYear = true;
      }
      const iso = makeValidISO(year, month, day);
      if (iso) return { iso, needsYearConfirmation: needsYear, rawText: text };
    }
  }

  // Slash or dash numeric: DD/MM/YYYY or M/D/YYYY
  m = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    let day, month;
    if (b > 12 && a <= 12) {
      // Unambiguous M/D/YYYY (e.g. 10/20/2026)
      month = a;
      day = b;
    } else if (a > 12 && b <= 12) {
      // Unambiguous DD/MM/YYYY (e.g. 25/09/2026)
      day = a;
      month = b;
    } else if (preferUSMonthFirst) {
      month = a;
      day = b;
    } else {
      day = a;
      month = b;
    }
    const iso = makeValidISO(year, month, day);
    if (iso) return { iso, needsYearConfirmation: false, rawText: text };
  }

  return null;
}

export function uid(prefix = 'id') {
  const rand = Math.random().toString(36).slice(2, 9);
  const ts = Date.now().toString(36);
  return `${prefix}_${ts}_${rand}`;
}
