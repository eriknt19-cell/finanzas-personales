// Module A: Flujo 1 (Alta Rápida Móvil + Barra Compacta Escritorio) & Flujo 2 (Consulta 50/30/20)
// Flexible Budget Periods: Por cobro de nómina ("paycheck"), Día fijo ("fixed_day"), Rango manual ("custom") & Mes/Trim./Año.

import { h, useState, useMemo, useRef, useEffect } from '../lib/ui.js';
import {
  formatEUR,
  formatPct,
  formatDateES,
  parseFlexibleNumber,
  todayISO,
  round2,
  uid,
} from '../domain/formatters.js';
import {
  BLOCK_META,
  shiftISODate,
  resolveFixedDayCycleForDate,
  resolveTemplateDateInPeriod,
  getPeriodBounds,
  compute503020Summary,
  computeGlobalPosition,
  buildConceptMemory,
} from '../domain/budgetEngine.js';
import {
  DEFAULT_SETTINGS,
  saveTransaction,
  saveTransactionsBulk,
  deleteTransaction,
  saveSetting,
  saveCategory,
  deleteCategory,
} from '../db/database.js';

const MONTHS_ES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

// Unified Type / 50-30-20 Block options for 1-step selection in Flujo 1
const UNIFIED_TYPES = [
  { id: 'needs', label: 'Necesidades', short: 'Necesidades (50%)', kind: 'expense', block: 'needs' },
  { id: 'wants', label: 'Deseos', short: 'Deseos (30%)', kind: 'expense', block: 'wants' },
  { id: 'savings', label: 'Ahorro', short: 'Ahorro líquido', kind: 'allocation', block: 'savings' },
  { id: 'investment', label: 'Inversión', short: 'Inversión fondos', kind: 'allocation', block: 'investment' },
  { id: 'income', label: 'Ingreso', short: 'Ingreso / Nómina (+)', kind: 'income', block: null },
  { id: 'reimbursement', label: 'Reembolso', short: 'Reembolso (-gasto)', kind: 'reimbursement', block: 'needs' },
];

function unifiedTypeFromTx(tx) {
  if (!tx) return 'needs';
  if (tx.kind === 'income') return 'income';
  if (tx.kind === 'reimbursement') return 'reimbursement';
  if (tx.kind === 'allocation') return tx.block === 'investment' ? 'investment' : 'savings';
  return tx.block === 'wants' ? 'wants' : 'needs';
}

function isMobileViewport() {
  return typeof window !== 'undefined' && window.innerWidth <= 920;
}

export function IconEdit() {
  return h(
    'svg',
    { width: '14', height: '14', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
    h('path', { d: 'M12 20h9' }),
    h('path', { d: 'M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z' })
  );
}

export function IconTrash() {
  return h(
    'svg',
    { width: '14', height: '14', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
    h('polyline', { points: '3 6 5 6 21 6' }),
    h('path', { d: 'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6' }),
    h('path', { d: 'M10 11v6' }),
    h('path', { d: 'M14 11v6' }),
    h('path', { d: 'M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2' })
  );
}

/**
 * Build unified quick suggestions combining Recurring Templates + User Quick Shortcuts
 */
function buildUnifiedSuggestions(settings) {
  const recurring = Array.isArray(settings.recurringTemplates)
    ? settings.recurringTemplates
    : DEFAULT_SETTINGS.recurringTemplates;
  const shortcuts = Array.isArray(settings.quickShortcuts)
    ? settings.quickShortcuts
    : DEFAULT_SETTINGS.quickShortcuts;

  const list = [];
  for (const sc of shortcuts) {
    list.push({
      key: `sc_${sc.id}`,
      rawShortcutId: sc.id,
      label: sc.label,
      concept: sc.concept || sc.label,
      unifiedType: unifiedTypeFromTx(sc),
      categoryId: sc.categoryId || '',
      incomeType: sc.incomeType || 'fixed',
      amount: sc.defaultAmount || '',
    });
  }
  for (const tpl of recurring) {
    list.push({
      key: `rec_${tpl.id}`,
      rawShortcutId: null,
      label: `↻ ${tpl.concept} · ${String(tpl.amount).replace('.', ',')} €`,
      concept: tpl.concept,
      unifiedType: unifiedTypeFromTx(tpl),
      categoryId: tpl.categoryId || '',
      incomeType: tpl.incomeType || 'fixed',
      amount: tpl.amount || '',
    });
  }
  return list;
}

/**
 * FLUJO 1 (Prioridad Máxima): Compact Mobile Bottom-Sheet Quick Entry
 * Mandatory field order:
 * 1) Importe (numeric keypad) -> 2) Tipo/Bloque 50/30/20 -> 3) Concepto (+ recurrencias) -> 4) Categoría -> 5) Fecha (hoy)
 * Includes 1-tap "Iniciar nuevo ciclo 50/30/20" toggle whenever registering an Income / Nómina.
 */
export function QuickMovementSheet({
  state,
  editingTx = null,
  onClose,
  onPaycheckCycleCreated,
  onSuggestInvestmentSnapshot,
  showToast,
}) {
  const { settings, categories, transactions } = state;
  const amountRef = useRef(null);

  const [uType, setUType] = useState(() => unifiedTypeFromTx(editingTx));
  const [amountStr, setAmountStr] = useState(() =>
    editingTx ? String(editingTx.amount).replace('.', ',') : ''
  );
  const [concept, setConcept] = useState(() => (editingTx ? editingTx.concept || '' : ''));
  const [categoryId, setCategoryId] = useState(() => (editingTx ? editingTx.categoryId || '' : ''));
  const [incomeType, setIncomeType] = useState(() =>
    editingTx && editingTx.incomeType ? editingTx.incomeType : 'fixed'
  );
  const [startsPayCycle, setStartsPayCycle] = useState(() =>
    editingTx ? Boolean(editingTx.startsPayCycle) : true
  );
  const [date, setDate] = useState(() => (editingTx ? editingTx.date : todayISO()));
  const [coveredBySavings, setCoveredBySavings] = useState(() =>
    Boolean(editingTx && editingTx.coveredBySavings)
  );
  const [notes, setNotes] = useState(() => (editingTx ? editingTx.notes || '' : ''));
  const [showMore, setShowMore] = useState(() =>
    Boolean(editingTx && (editingTx.notes || editingTx.coveredBySavings))
  );

  const conceptMemory = useMemo(() => buildConceptMemory(transactions), [transactions]);
  const suggestions = useMemo(() => buildUnifiedSuggestions(settings), [settings]);

  useEffect(() => {
    const t = setTimeout(() => {
      if (amountRef.current) {
        amountRef.current.focus();
        if (editingTx && typeof amountRef.current.select === 'function') {
          amountRef.current.select();
        }
      }
    }, 35);
    return () => clearTimeout(t);
  }, [editingTx]);

  const activeMode = UNIFIED_TYPES.find((t) => t.id === uType) || UNIFIED_TYPES[0];
  const candidateCategories = useMemo(() => {
    if (activeMode.kind === 'income') return [];
    if (activeMode.kind === 'reimbursement') {
      return categories.filter((c) => (c.block === 'needs' || c.block === 'wants') && c.active !== false);
    }
    return categories.filter((c) => c.block === activeMode.block && c.active !== false);
  }, [categories, activeMode]);

  const effectiveCatId = candidateCategories.some((c) => c.id === categoryId)
    ? categoryId
    : candidateCategories[0]
    ? candidateCategories[0].id
    : '';

  const handleSelectUType = (nextId) => {
    setUType(nextId);
    if (!editingTx && nextId === 'income') {
      setStartsPayCycle(incomeType === 'fixed');
    }
  };

  const handleSelectIncomeType = (nextIncomeType) => {
    setIncomeType(nextIncomeType);
    if (!editingTx) {
      setStartsPayCycle(nextIncomeType === 'fixed');
    }
  };

  const applySuggestion = (sug) => {
    setUType(sug.unifiedType);
    setConcept(sug.concept);
    if (sug.categoryId) setCategoryId(sug.categoryId);
    if (sug.incomeType) {
      setIncomeType(sug.incomeType);
      if (!editingTx && sug.unifiedType === 'income') {
        setStartsPayCycle(sug.incomeType === 'fixed');
      }
    }
    if (sug.amount && !amountStr.trim()) {
      setAmountStr(String(sug.amount).replace('.', ','));
    } else if (amountRef.current && !amountStr.trim()) {
      amountRef.current.focus();
    }
  };

  const handleConceptInput = (val) => {
    setConcept(val);
    if (editingTx) return;
    const match = conceptMemory.byNormConcept.get(val.trim().toLowerCase());
    if (match) {
      const nextUType = unifiedTypeFromTx(match);
      setUType(nextUType);
      if (match.categoryId) setCategoryId(match.categoryId);
      if (match.incomeType) {
        setIncomeType(match.incomeType);
        if (nextUType === 'income') {
          setStartsPayCycle(
            match.startsPayCycle !== undefined
              ? Boolean(match.startsPayCycle)
              : match.incomeType === 'fixed'
          );
        }
      }
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const amount = round2(parseFlexibleNumber(amountStr));
    if (!Number.isFinite(amount) || amount <= 0) {
      showToast('Introduce un importe mayor que 0,00 €.', 'danger');
      if (amountRef.current) amountRef.current.focus();
      return;
    }

    const catObj = categories.find((c) => c.id === effectiveCatId);
    const resolvedBlock =
      activeMode.kind === 'income'
        ? undefined
        : activeMode.kind === 'reimbursement'
        ? (catObj && catObj.block) || 'needs'
        : activeMode.block;

    const isPaycheckStart = activeMode.kind === 'income' && Boolean(startsPayCycle);

    const payload = {
      id: editingTx ? editingTx.id : undefined,
      date: date || todayISO(),
      kind: activeMode.kind,
      amount,
      concept:
        concept.trim() ||
        (activeMode.kind === 'income'
          ? isPaycheckStart
            ? 'Nómina'
            : incomeType === 'fixed'
            ? 'Ingreso fijo'
            : 'Ingreso variable'
          : catObj
          ? catObj.name
          : 'Movimiento'),
      notes: notes.trim(),
      incomeType: activeMode.kind === 'income' ? incomeType : undefined,
      startsPayCycle: activeMode.kind === 'income' ? isPaycheckStart : undefined,
      block: resolvedBlock,
      categoryId: activeMode.kind === 'income' ? undefined : effectiveCatId,
      coveredBySavings: activeMode.kind === 'expense' ? coveredBySavings : false,
    };

    const saved = await saveTransaction(payload);
    if (isPaycheckStart && onPaycheckCycleCreated) {
      onPaycheckCycleCreated();
    }

    showToast(
      isPaycheckStart && !editingTx
        ? 'Nómina registrada · Nuevo ciclo 50/30/20 iniciado.'
        : editingTx
        ? 'Movimiento actualizado.'
        : 'Movimiento registrado.',
      'good'
    );

    if (!editingTx && activeMode.id === 'investment' && onSuggestInvestmentSnapshot) {
      onSuggestInvestmentSnapshot({
        transactionId: saved.id,
        date: saved.date,
        amount: saved.amount,
        concept: saved.concept,
      });
    }
    onClose();
  };

  return h(
    'div',
    {
      className: 'modal-backdrop',
      onClick: (e) => {
        if (e.target === e.currentTarget) onClose();
      },
    },
    h(
      'div',
      { className: 'modal-panel modal-sm' },
      h('div', { className: 'sheet-handle' }),
      h(
        'div',
        { className: 'modal-header', style: { padding: '12px 18px' } },
        h('h3', { className: 'card-title' }, editingTx ? 'Editar movimiento' : 'Registrar movimiento'),
        h('button', { type: 'button', className: 'icon-btn', onClick: onClose, 'aria-label': 'Cerrar' }, '✕')
      ),
      h(
        'form',
        { onSubmit: handleSubmit, className: 'modal-body', style: { padding: '14px 18px 18px' } },
        h(
          'datalist',
          { id: 'quick-sheet-concepts' },
          conceptMemory.conceptsList.map((c) => h('option', { key: c, value: c }))
        ),
        h(
          'div',
          { className: 'form-grid' },
          // 1. IMPORTE (Numeric keypad first)
          h(
            'div',
            { className: 'field' },
            h('label', null, 'Importe'),
            h(
              'div',
              { className: 'amount-hero-wrap' },
              h('input', {
                type: 'text',
                ref: amountRef,
                inputMode: 'decimal',
                pattern: '[0-9.,]*',
                placeholder: '0,00',
                className: 'amount-hero-input num',
                value: amountStr,
                onChange: (e) => setAmountStr(e.target.value),
                required: true,
              }),
              h('span', { className: 'amount-hero-suffix' }, '€')
            )
          ),

          // 2. TIPO / BLOQUE 50/30/20
          h(
            'div',
            { className: 'field' },
            h('label', null, 'Tipo / Bloque 50/30/20'),
            h(
              'div',
              { className: 'type-pill-grid' },
              UNIFIED_TYPES.map((t) =>
                h(
                  'button',
                  {
                    key: t.id,
                    type: 'button',
                    className: `type-pill ${uType === t.id ? 'active' : ''}`,
                    onClick: () => handleSelectUType(t.id),
                  },
                  t.label
                )
              )
            )
          ),

          // 3. CONCEPTO (+ Sugerencias rápidas de recurrencias y frecuentes)
          h(
            'div',
            { className: 'field' },
            h('label', null, 'Concepto'),
            h('input', {
              type: 'text',
              list: 'quick-sheet-concepts',
              className: 'input',
              placeholder:
                uType === 'income'
                  ? 'Ej: Nómina enero, extra...'
                  : uType === 'reimbursement'
                  ? 'Ej: Bizum cena...'
                  : 'Ej: Mercadona, Gasolina, Café...',
              value: concept,
              onChange: (e) => handleConceptInput(e.target.value),
            }),
            suggestions.length > 0
              ? h(
                  'div',
                  { className: 'quick-chips scroll-x', style: { marginTop: '4px' } },
                  suggestions.map((sug) =>
                    h(
                      'button',
                      {
                        key: sug.key,
                        type: 'button',
                        className: 'chip-btn num',
                        onClick: () => applySuggestion(sug),
                      },
                      sug.label
                    )
                  )
                )
              : null
          ),

          // 4. CATEGORÍA & 5. FECHA (por defecto hoy)
          h(
            'div',
            { style: { display: 'grid', gridTemplateColumns: '1.25fr 1fr', gap: '10px' } },
            h(
              'div',
              { className: 'field' },
              h('label', null, activeMode.kind === 'income' ? 'Modalidad' : 'Categoría'),
              activeMode.kind === 'income'
                ? h(
                    'select',
                    {
                      className: 'select',
                      value: incomeType,
                      onChange: (e) => handleSelectIncomeType(e.target.value),
                    },
                    h('option', { value: 'fixed' }, 'Nómina / Fijo'),
                    h('option', { value: 'variable' }, 'Extra / Variable')
                  )
                : h(
                    'select',
                    {
                      className: 'select',
                      value: effectiveCatId,
                      onChange: (e) => setCategoryId(e.target.value),
                    },
                    candidateCategories.map((c) => h('option', { key: c.id, value: c.id }, c.name))
                  )
            ),
            h(
              'div',
              { className: 'field' },
              h('label', null, 'Fecha'),
              h('input', {
                type: 'date',
                className: 'input num',
                value: date,
                onChange: (e) => setDate(e.target.value),
                required: true,
              })
            )
          ),

          // Paycheck Cycle Trigger (Visible immediately whenever Ingreso is selected)
          activeMode.kind === 'income'
            ? h(
                'label',
                { className: 'checkbox-row' },
                h('input', {
                  type: 'checkbox',
                  checked: startsPayCycle,
                  onChange: (e) => setStartsPayCycle(e.target.checked),
                  style: { marginTop: '2px' },
                }),
                h(
                  'span',
                  null,
                  h('strong', { style: { display: 'block', color: 'var(--text-primary)' } }, 'Iniciar nuevo ciclo 50/30/20'),
                  h(
                    'span',
                    { style: { fontSize: '11.5px', color: 'var(--text-muted)' } },
                    'Cierra el periodo anterior y arranca uno nuevo desde esta nómina (desmárcalo si es un ingreso extra o 2º pago).'
                  )
                )
              )
            : null,

          // Optional Extra Options (collapsed by default to keep bottom-sheet compact)
          h(
            'div',
            null,
            h(
              'button',
              {
                type: 'button',
                className: 'btn btn-ghost btn-sm',
                style: { padding: '2px 6px', fontSize: '11.5px' },
                onClick: () => setShowMore(!showMore),
              },
              showMore ? '▴ Menos opciones' : '▾ Nota o cubrir con colchón'
            ),
            showMore
              ? h(
                  'div',
                  { style: { display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '8px' } },
                  activeMode.kind === 'expense'
                    ? h(
                        'label',
                        { className: 'checkbox-row' },
                        h('input', {
                          type: 'checkbox',
                          checked: coveredBySavings,
                          onChange: (e) => setCoveredBySavings(e.target.checked),
                        }),
                        h('span', null, 'Gasto extraordinario cubierto con colchón')
                      )
                    : null,
                  h('input', {
                    type: 'text',
                    className: 'input',
                    placeholder: 'Nota adicional (opcional)...',
                    value: notes,
                    onChange: (e) => setNotes(e.target.value),
                  })
                )
              : null
          ),

          h(
            'button',
            { type: 'submit', className: 'btn btn-primary', style: { width: '100%', padding: '12px', marginTop: '2px' } },
            editingTx ? 'Guardar cambios' : 'Guardar movimiento'
          )
        )
      )
    )
  );
}

/**
 * FLUJO 2: Consulta de Gastos 50/30/20 + Selector Flexible de Periodos (Nómina / Día fijo / Fechas / Mes)
 */
export function BudgetView({
  state,
  periodFilter,
  setPeriodFilter,
  onOpenMobileQuickSheet,
  onPaycheckCycleCreated,
  onSuggestInvestmentSnapshot,
  pendingSnapshotSync,
  onAcceptSnapshotSync,
  onDismissSnapshotSync,
  showToast,
}) {
  const { settings, categories, transactions, snapshots, snapshotItems } = state;
  const periodConfig = settings.periodConfig || DEFAULT_SETTINGS.periodConfig;
  const desktopBarRef = useRef(null);
  const desktopAmountRef = useRef(null);

  // Desktop Compact Inline Quick-Bar State (collapsible so it never steals height!)
  const [desktopFormOpen, setDesktopFormOpen] = useState(true);
  const [editingTxId, setEditingTxId] = useState(null);
  const [uType, setUType] = useState('needs');
  const [txAmount, setTxAmount] = useState('');
  const [txConcept, setTxConcept] = useState('');
  const [txCategoryId, setTxCategoryId] = useState('');
  const [txIncomeType, setTxIncomeType] = useState('fixed');
  const [txStartsPayCycle, setTxStartsPayCycle] = useState(true);
  const [txDate, setTxDate] = useState(todayISO());
  const [txCoveredBySavings, setTxCoveredBySavings] = useState(false);
  const [txNotes, setTxNotes] = useState('');
  const [showDesktopExtra, setShowDesktopExtra] = useState(false);
  const [editingShortcuts, setEditingShortcuts] = useState(false);

  // Consultation Filters & Modals (Blocks collapsed by default per spec!)
  const [listFilter, setListFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [showConfigModal, setShowConfigModal] = useState(false);
  const [showReconcileModal, setShowReconcileModal] = useState(false);
  const [showRecurringModal, setShowRecurringModal] = useState(false);
  const [expandedBlocks, setExpandedBlocks] = useState({
    needs: false,
    wants: false,
    savings: false,
    investment: false,
  });

  const latestPortfolioTotal = useMemo(() => {
    if (!snapshots || snapshots.length === 0) return 0;
    const latestSnap = snapshots[snapshots.length - 1];
    let sum = 0;
    for (const it of snapshotItems || []) {
      if (it.snapshotId === latestSnap.id) sum += Number(it.total) || 0;
    }
    return round2(sum);
  }, [snapshots, snapshotItems]);

  const periodBounds = useMemo(
    () => getPeriodBounds(periodFilter, transactions, periodConfig),
    [periodFilter, transactions, periodConfig]
  );

  const summary = useMemo(
    () => compute503020Summary(transactions, categories, settings.targets, periodBounds),
    [transactions, categories, settings.targets, periodBounds]
  );

  const globalPos = useMemo(
    () => computeGlobalPosition(transactions, categories, settings, latestPortfolioTotal, periodBounds),
    [transactions, categories, settings, latestPortfolioTotal, periodBounds]
  );

  const liquidBalances = globalPos.liquid;
  const conceptMemory = useMemo(() => buildConceptMemory(transactions), [transactions]);
  const suggestions = useMemo(() => buildUnifiedSuggestions(settings), [settings]);

  const quickShortcuts = Array.isArray(settings.quickShortcuts)
    ? settings.quickShortcuts
    : DEFAULT_SETTINGS.quickShortcuts;

  const recurringTemplates = Array.isArray(settings.recurringTemplates)
    ? settings.recurringTemplates
    : DEFAULT_SETTINGS.recurringTemplates;

  const pendingRecurringCount = useMemo(() => {
    if (recurringTemplates.length === 0) return 0;
    const periodTxs = summary.periodTransactions;
    return recurringTemplates.filter((tpl) => {
      const norm = (tpl.concept || '').trim().toLowerCase();
      return !periodTxs.some(
        (tx) => tx.kind === tpl.kind && (tx.concept || '').trim().toLowerCase() === norm
      );
    }).length;
  }, [recurringTemplates, summary.periodTransactions]);

  const activeMode = UNIFIED_TYPES.find((t) => t.id === uType) || UNIFIED_TYPES[0];
  const candidateCategories = useMemo(() => {
    if (activeMode.kind === 'income') return [];
    if (activeMode.kind === 'reimbursement') {
      return categories.filter((c) => (c.block === 'needs' || c.block === 'wants') && c.active !== false);
    }
    return categories.filter((c) => c.block === activeMode.block && c.active !== false);
  }, [categories, activeMode]);

  const effectiveCatId = candidateCategories.some((c) => c.id === txCategoryId)
    ? txCategoryId
    : candidateCategories[0]
    ? candidateCategories[0].id
    : '';

  const moveFieldFocus = (currentEl, delta) => {
    if (!desktopBarRef.current) return;
    const fields = Array.from(desktopBarRef.current.querySelectorAll('[data-kb-field="true"]'));
    if (fields.length === 0) return;
    const idx = fields.indexOf(currentEl);
    const nextIdx = idx === -1 ? 0 : (idx + delta + fields.length) % fields.length;
    const nextEl = fields[nextIdx];
    if (nextEl) {
      nextEl.focus();
      if (nextEl.tagName === 'INPUT' && nextEl.type === 'text' && typeof nextEl.select === 'function') {
        nextEl.select();
      }
    }
  };

  const handleTextArrowKey = (e) => {
    const el = e.currentTarget;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      moveFieldFocus(el, 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      moveFieldFocus(el, -1);
    } else if (e.key === 'ArrowRight') {
      const atEnd =
        el.selectionStart === null ||
        (el.selectionStart === el.value.length && el.selectionEnd === el.value.length);
      if (atEnd) {
        e.preventDefault();
        moveFieldFocus(el, 1);
      }
    } else if (e.key === 'ArrowLeft') {
      const atStart =
        el.selectionStart === null ||
        (el.selectionStart === 0 && el.selectionEnd === 0);
      if (atStart) {
        e.preventDefault();
        moveFieldFocus(el, -1);
      }
    }
  };

  const persistPeriodConfigPatch = (patch) => {
    saveSetting('periodConfig', { ...periodConfig, ...patch });
  };

  const handleSwitchPeriodMode = (nextMode) => {
    if (nextMode === 'fixed_day') {
      const fDay = Math.max(1, Math.min(31, Number(periodFilter.fixedStartDay || periodConfig.fixedStartDay) || 21));
      const ym = resolveFixedDayCycleForDate(todayISO(), fDay);
      setPeriodFilter({
        ...periodFilter,
        mode: 'fixed_day',
        fixedStartDay: fDay,
        year: ym.year,
        month: ym.month,
      });
      persistPeriodConfigPatch({ defaultMode: 'fixed_day', fixedStartDay: fDay });
    } else if (nextMode === 'paycheck') {
      setPeriodFilter({
        ...periodFilter,
        mode: 'paycheck',
        paycheckIndex: null,
      });
      persistPeriodConfigPatch({ defaultMode: 'paycheck' });
    } else if (nextMode === 'custom') {
      const cStart = periodFilter.customStart || periodConfig.customStart || periodBounds.start || todayISO();
      const cEnd = periodFilter.customEnd !== undefined ? periodFilter.customEnd : periodConfig.customEnd || '';
      setPeriodFilter({
        ...periodFilter,
        mode: 'custom',
        customStart: cStart,
        customEnd: cEnd,
      });
      persistPeriodConfigPatch({ defaultMode: 'custom', customStart: cStart, customEnd: cEnd });
    } else {
      const now = new Date();
      setPeriodFilter({
        ...periodFilter,
        mode: nextMode,
        year: now.getFullYear(),
        month: now.getMonth() + 1,
        quarter: Math.floor(now.getMonth() / 3) + 1,
      });
      persistPeriodConfigPatch({ defaultMode: nextMode });
    }
  };

  const shiftPeriod = (dir) => {
    if (periodFilter.mode === 'paycheck') {
      const cycles = periodBounds.cycles || [];
      if (cycles.length === 0) return;
      const curIdx = periodBounds.cycleIndex ?? cycles.length - 1;
      const nextIdx = Math.max(0, Math.min(cycles.length - 1, curIdx + dir));
      setPeriodFilter({
        ...periodFilter,
        paycheckIndex: nextIdx === cycles.length - 1 ? null : nextIdx,
      });
    } else if (periodFilter.mode === 'month' || periodFilter.mode === 'fixed_day') {
      let m = periodFilter.month + dir;
      let y = periodFilter.year;
      if (m < 1) { m = 12; y -= 1; }
      if (m > 12) { m = 1; y += 1; }
      setPeriodFilter({ ...periodFilter, year: y, month: m });
    } else if (periodFilter.mode === 'quarter') {
      let q = periodFilter.quarter + dir;
      let y = periodFilter.year;
      if (q < 1) { q = 4; y -= 1; }
      if (q > 4) { q = 1; y += 1; }
      setPeriodFilter({ ...periodFilter, year: y, quarter: q });
    } else if (periodFilter.mode === 'year') {
      setPeriodFilter({ ...periodFilter, year: periodFilter.year + dir });
    }
  };

  const handleChangeFixedStartDay = (newDay) => {
    const clamped = Math.max(1, Math.min(31, Number(newDay) || 21));
    const ym = resolveFixedDayCycleForDate(todayISO(), clamped);
    setPeriodFilter({
      ...periodFilter,
      mode: 'fixed_day',
      fixedStartDay: clamped,
      year: ym.year,
      month: ym.month,
    });
    persistPeriodConfigPatch({ defaultMode: 'fixed_day', fixedStartDay: clamped });
  };

  const handleUpdateCustomDates = (nextStart, nextEnd) => {
    setPeriodFilter({
      ...periodFilter,
      mode: 'custom',
      customStart: nextStart,
      customEnd: nextEnd,
    });
    persistPeriodConfigPatch({
      defaultMode: 'custom',
      customStart: nextStart,
      customEnd: nextEnd,
    });
  };

  const resetDesktopForm = () => {
    setEditingTxId(null);
    setTxAmount('');
    setTxConcept('');
    setTxCoveredBySavings(false);
    setTxNotes('');
    setTxStartsPayCycle(txIncomeType === 'fixed');
  };

  const applyDesktopSuggestion = (sug) => {
    setEditingTxId(null);
    setDesktopFormOpen(true);
    setUType(sug.unifiedType);
    setTxConcept(sug.concept);
    if (sug.categoryId) setTxCategoryId(sug.categoryId);
    if (sug.incomeType) {
      setTxIncomeType(sug.incomeType);
      if (sug.unifiedType === 'income') {
        setTxStartsPayCycle(sug.incomeType === 'fixed');
      }
    }
    if (sug.amount && !txAmount.trim()) {
      setTxAmount(String(sug.amount).replace('.', ','));
    }
    setTimeout(() => {
      if (desktopAmountRef.current) {
        desktopAmountRef.current.focus();
        desktopAmountRef.current.select();
      }
    }, 15);
  };

  const handleSaveCurrentAsShortcut = async () => {
    const cleanConcept = txConcept.trim();
    if (!cleanConcept) {
      showToast('Escribe un concepto para guardarlo como atajo.', 'warn');
      return;
    }
    const parsedAmt = parseFlexibleNumber(txAmount);
    const catObj = categories.find((c) => c.id === effectiveCatId);
    const newChip = {
      id: uid('qs'),
      label: cleanConcept.length > 16 ? cleanConcept.slice(0, 16) : cleanConcept,
      kind: activeMode.kind,
      block:
        activeMode.kind === 'income'
          ? undefined
          : activeMode.kind === 'reimbursement'
          ? (catObj && catObj.block) || 'needs'
          : activeMode.block,
      categoryId: activeMode.kind === 'income' ? undefined : effectiveCatId,
      incomeType: activeMode.kind === 'income' ? txIncomeType : undefined,
      concept: cleanConcept,
      defaultAmount: Number.isFinite(parsedAmt) && parsedAmt > 0 ? round2(parsedAmt) : '',
    };
    await saveSetting('quickShortcuts', [...quickShortcuts, newChip]);
    showToast(`Atajo "${newChip.label}" guardado.`, 'good');
  };

  const handleDeleteShortcut = async (id) => {
    await saveSetting(
      'quickShortcuts',
      quickShortcuts.filter((s) => s.id !== id)
    );
  };

  const handleDesktopConceptChange = (val) => {
    setTxConcept(val);
    if (editingTxId) return;
    const match = conceptMemory.byNormConcept.get(val.trim().toLowerCase());
    if (match) {
      const nextU = unifiedTypeFromTx(match);
      setUType(nextU);
      if (match.categoryId) setTxCategoryId(match.categoryId);
      if (match.incomeType) {
        setTxIncomeType(match.incomeType);
        if (nextU === 'income') {
          setTxStartsPayCycle(
            match.startsPayCycle !== undefined
              ? Boolean(match.startsPayCycle)
              : match.incomeType === 'fixed'
          );
        }
      }
    }
  };

  const handleEditTx = (tx) => {
    if (isMobileViewport() && onOpenMobileQuickSheet) {
      onOpenMobileQuickSheet(tx);
      return;
    }
    setDesktopFormOpen(true);
    setEditingTxId(tx.id);
    setUType(unifiedTypeFromTx(tx));
    setTxDate(tx.date);
    setTxAmount(String(tx.amount).replace('.', ','));
    setTxConcept(tx.concept || '');
    setTxCategoryId(tx.categoryId || '');
    setTxIncomeType(tx.incomeType || 'fixed');
    setTxStartsPayCycle(Boolean(tx.startsPayCycle));
    setTxCoveredBySavings(Boolean(tx.coveredBySavings));
    setTxNotes(tx.notes || '');
    if (tx.notes || tx.coveredBySavings) setShowDesktopExtra(true);
    setTimeout(() => {
      if (desktopAmountRef.current) {
        desktopAmountRef.current.focus();
        desktopAmountRef.current.select();
      }
    }, 20);
  };

  const handleDesktopSubmit = async (e) => {
    e.preventDefault();
    const amount = round2(parseFlexibleNumber(txAmount));
    if (!Number.isFinite(amount) || amount <= 0) {
      showToast('Introduce un importe mayor que 0,00 €.', 'danger');
      if (desktopAmountRef.current) desktopAmountRef.current.focus();
      return;
    }

    const catObj = categories.find((c) => c.id === effectiveCatId);
    const resolvedBlock =
      activeMode.kind === 'income'
        ? undefined
        : activeMode.kind === 'reimbursement'
        ? (catObj && catObj.block) || 'needs'
        : activeMode.block;

    const isPaycheckStart = activeMode.kind === 'income' && Boolean(txStartsPayCycle);

    const payload = {
      id: editingTxId || undefined,
      date: txDate || todayISO(),
      kind: activeMode.kind,
      amount,
      concept:
        txConcept.trim() ||
        (activeMode.kind === 'income'
          ? isPaycheckStart
            ? 'Nómina'
            : txIncomeType === 'fixed'
            ? 'Ingreso fijo'
            : 'Ingreso variable'
          : catObj
          ? catObj.name
          : 'Movimiento'),
      notes: txNotes.trim(),
      incomeType: activeMode.kind === 'income' ? txIncomeType : undefined,
      startsPayCycle: activeMode.kind === 'income' ? isPaycheckStart : undefined,
      block: resolvedBlock,
      categoryId: activeMode.kind === 'income' ? undefined : effectiveCatId,
      coveredBySavings: activeMode.kind === 'expense' ? txCoveredBySavings : false,
    };

    const saved = await saveTransaction(payload);
    const wasNewInv = !editingTxId && activeMode.id === 'investment';
    const wasNewPaycheck = !editingTxId && isPaycheckStart;

    if (isPaycheckStart) {
      if (onPaycheckCycleCreated) onPaycheckCycleCreated();
      else setPeriodFilter((pf) => ({ ...pf, paycheckIndex: null }));
    }

    resetDesktopForm();
    showToast(
      wasNewPaycheck
        ? 'Nómina registrada · Nuevo ciclo 50/30/20 iniciado.'
        : 'Movimiento guardado.',
      'good'
    );

    setTimeout(() => {
      if (desktopAmountRef.current) desktopAmountRef.current.focus();
    }, 15);

    if (wasNewInv && onSuggestInvestmentSnapshot) {
      onSuggestInvestmentSnapshot({
        transactionId: saved.id,
        date: saved.date,
        amount: saved.amount,
        concept: saved.concept,
      });
    }
  };

  const filteredPeriodTxs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return summary.periodTransactions.filter((tx) => {
      if (listFilter === 'income' && tx.kind !== 'income') return false;
      if (listFilter === 'needs' && tx.block !== 'needs') return false;
      if (listFilter === 'wants' && tx.block !== 'wants') return false;
      if (listFilter === 'savings' && tx.block !== 'savings') return false;
      if (listFilter === 'investment' && tx.block !== 'investment') return false;
      if (listFilter === 'reimbursement' && tx.kind !== 'reimbursement') return false;
      if (q) {
        const cat = categories.find((c) => c.id === tx.categoryId);
        const hay = `${tx.concept || ''} ${tx.notes || ''} ${cat ? cat.name : ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [summary.periodTransactions, listFilter, searchQuery, categories]);

  const yearsOptions = [];
  const baseYear = new Date().getFullYear();
  for (let y = baseYear - 4; y <= baseYear + 2; y++) yearsOptions.push(y);

  const consumptionTargetPct = round2(
    (Number(settings.targets.needs) || 0) + (Number(settings.targets.wants) || 0)
  );
  const consumptionExceeded = summary.totalIncome > 0 && summary.consumptionPct > consumptionTargetPct + 2;
  const isCalendarMode =
    periodFilter.mode === 'month' || periodFilter.mode === 'quarter' || periodFilter.mode === 'year';
  const paycheckCycles = periodBounds.cycles || [];

  return h(
    'div',
    null,
    h(
      'datalist',
      { id: 'concept-memory-datalist' },
      conceptMemory.conceptsList.map((c) => h('option', { key: c, value: c }))
    ),

    // Page Header & Flexible Period Mode Controls (Nómina / Día fijo / Fechas / Mes-Año)
    h(
      'div',
      { className: 'page-header' },
      h(
        'div',
        null,
        h('h1', { className: 'page-title' }, 'Gastos 50/30/20'),
        h(
          'p',
          { className: 'page-subtitle num' },
          `${periodBounds.label} · Ingresos ${formatEUR(summary.totalIncome)}`
        )
      ),
      h(
        'div',
        { className: 'toolbar-group' },
        // Primary 4-Mode Period System Switcher
        h(
          'div',
          { className: 'segmented' },
          h(
            'button',
            {
              type: 'button',
              className: periodFilter.mode === 'paycheck' ? 'active' : '',
              onClick: () => handleSwitchPeriodMode('paycheck'),
              title: 'Cambiar de periodo automáticamente al cobrar la nómina',
            },
            'Nómina'
          ),
          h(
            'button',
            {
              type: 'button',
              className: periodFilter.mode === 'fixed_day' ? 'active' : '',
              onClick: () => handleSwitchPeriodMode('fixed_day'),
              title: 'Ciclo automático desde un día fijo del mes',
            },
            'Día fijo'
          ),
          h(
            'button',
            {
              type: 'button',
              className: periodFilter.mode === 'custom' ? 'active' : '',
              onClick: () => handleSwitchPeriodMode('custom'),
              title: 'Fijar rango manual de fechas (abierto o cerrado)',
            },
            'Fechas'
          ),
          h(
            'button',
            {
              type: 'button',
              className: isCalendarMode ? 'active' : '',
              onClick: () => {
                if (!isCalendarMode) handleSwitchPeriodMode('month');
              },
              title: 'Consultar por mes natural, trimestre o año',
            },
            'Mes/Año'
          )
        ),

        // Context Controls for Mode 1: POR COBRO DE NÓMINA
        periodFilter.mode === 'paycheck'
          ? h(
              'div',
              { style: { display: 'inline-flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', maxWidth: '100%' } },
              h(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-sm',
                  disabled: paycheckCycles.length === 0 || (periodBounds.cycleIndex ?? 0) <= 0,
                  onClick: () => shiftPeriod(-1),
                  'aria-label': 'Ciclo de nómina anterior',
                },
                '◀'
              ),
              h(
                'select',
                {
                  className: 'select num',
                  style: { width: 'auto', maxWidth: '250px', padding: '5px 9px' },
                  value: paycheckCycles.length > 0 ? periodBounds.cycleIndex : 0,
                  onChange: (e) => {
                    const idx = Number(e.target.value);
                    setPeriodFilter({
                      ...periodFilter,
                      paycheckIndex: idx === paycheckCycles.length - 1 ? null : idx,
                    });
                  },
                },
                paycheckCycles.length === 0
                  ? h('option', { value: 0 }, 'Sin nóminas marcadas aún')
                  : paycheckCycles.map((c, idx) =>
                      h('option', { key: c.id, value: idx }, c.optionLabel)
                    )
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-sm',
                  disabled:
                    paycheckCycles.length === 0 ||
                    (periodBounds.cycleIndex ?? 0) >= paycheckCycles.length - 1,
                  onClick: () => shiftPeriod(1),
                  'aria-label': 'Ciclo de nómina siguiente',
                },
                '▶'
              )
            )
          : null,

        // Context Controls for Mode 2: DÍA FIJO DEL MES
        periodFilter.mode === 'fixed_day'
          ? h(
              'div',
              { style: { display: 'inline-flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' } },
              h(
                'select',
                {
                  className: 'select num',
                  style: { width: 'auto', padding: '5px 9px' },
                  value: periodBounds.fixedStartDay,
                  onChange: (e) => handleChangeFixedStartDay(Number(e.target.value)),
                  title: 'Día del mes en que empieza cada ciclo',
                },
                Array.from({ length: 31 }, (_, i) => i + 1).map((d) =>
                  h('option', { key: d, value: d }, `Día ${d}`)
                )
              ),
              h('button', { type: 'button', className: 'btn btn-sm', onClick: () => shiftPeriod(-1), 'aria-label': 'Ciclo anterior' }, '◀'),
              h(
                'span',
                {
                  className: 'num',
                  style: {
                    fontSize: '12px',
                    fontWeight: '600',
                    padding: '5px 9px',
                    borderRadius: '8px',
                    background: 'var(--bg-elevated)',
                    border: '1px solid var(--border-color)',
                  },
                },
                periodBounds.shortLabel
              ),
              h('button', { type: 'button', className: 'btn btn-sm', onClick: () => shiftPeriod(1), 'aria-label': 'Ciclo siguiente' }, '▶')
            )
          : null,

        // Context Controls for Mode 3: RANGO MANUAL DE FECHAS
        periodFilter.mode === 'custom'
          ? h(
              'div',
              { style: { display: 'inline-flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' } },
              h('input', {
                type: 'date',
                className: 'input num',
                style: { width: '138px', padding: '5px 8px' },
                value: periodBounds.start,
                title: 'Fecha de inicio del ciclo',
                onChange: (e) =>
                  handleUpdateCustomDates(e.target.value || todayISO(), periodBounds.customEnd || ''),
              }),
              h('span', { className: 'text-muted' }, '→'),
              h('input', {
                type: 'date',
                className: 'input num',
                style: { width: '138px', padding: '5px 8px' },
                value: periodBounds.customEnd || '',
                title: 'Fin del ciclo (vacío = ciclo abierto en curso)',
                onChange: (e) => handleUpdateCustomDates(periodBounds.start, e.target.value || ''),
              }),
              periodBounds.customEnd
                ? h(
                    'button',
                    {
                      type: 'button',
                      className: 'btn btn-sm',
                      onClick: () => handleUpdateCustomDates(periodBounds.start, ''),
                      title: 'Dejar el final abierto',
                    },
                    'Dejar abierto'
                  )
                : null,
              h(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-sm',
                  onClick: () => {
                    handleUpdateCustomDates(todayISO(), '');
                    showToast('Nuevo ciclo manual iniciado desde hoy.', 'good');
                  },
                  title: 'Iniciar un nuevo ciclo manual desde hoy',
                },
                '↻ Nuevo hoy'
              )
            )
          : null,

        // Context Controls for Mode 4: CALENDARIO (Mes / Trimestre / Año)
        isCalendarMode
          ? h(
              'div',
              { style: { display: 'inline-flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' } },
              h(
                'select',
                {
                  className: 'select',
                  style: { width: 'auto', padding: '5px 9px' },
                  value: periodFilter.mode,
                  onChange: (e) => handleSwitchPeriodMode(e.target.value),
                },
                h('option', { value: 'month' }, 'Mes'),
                h('option', { value: 'quarter' }, 'Trim.'),
                h('option', { value: 'year' }, 'Año')
              ),
              h('button', { type: 'button', className: 'btn btn-sm', onClick: () => shiftPeriod(-1), 'aria-label': 'Periodo anterior' }, '◀'),
              periodFilter.mode === 'month'
                ? h(
                    'select',
                    {
                      className: 'select',
                      style: { width: 'auto', padding: '5px 9px' },
                      value: periodFilter.month,
                      onChange: (e) => setPeriodFilter({ ...periodFilter, month: Number(e.target.value) }),
                    },
                    MONTHS_ES.map((m, idx) => h('option', { key: m, value: idx + 1 }, m))
                  )
                : null,
              periodFilter.mode === 'quarter'
                ? h(
                    'select',
                    {
                      className: 'select',
                      style: { width: 'auto', padding: '5px 9px' },
                      value: periodFilter.quarter,
                      onChange: (e) => setPeriodFilter({ ...periodFilter, quarter: Number(e.target.value) }),
                    },
                    [1, 2, 3, 4].map((q) => h('option', { key: q, value: q }, `${q}T`))
                  )
                : null,
              h(
                'select',
                {
                  className: 'select num',
                  style: { width: 'auto', padding: '5px 9px' },
                  value: periodFilter.year,
                  onChange: (e) => setPeriodFilter({ ...periodFilter, year: Number(e.target.value) }),
                },
                yearsOptions.map((y) => h('option', { key: y, value: y }, y))
              ),
              h('button', { type: 'button', className: 'btn btn-sm', onClick: () => shiftPeriod(1), 'aria-label': 'Periodo siguiente' }, '▶')
            )
          : null,

        h(
          'button',
          { type: 'button', className: 'btn btn-sm', onClick: () => setShowRecurringModal(true) },
          '↻ Fijos',
          pendingRecurringCount > 0
            ? h('span', { className: 'badge badge-neutral num' }, String(pendingRecurringCount))
            : null
        ),
        h(
          'button',
          { type: 'button', className: 'btn btn-sm', onClick: () => setShowConfigModal(true) },
          '⚙ Ajustes'
        ),
        h(
          'button',
          {
            type: 'button',
            className: `btn btn-sm desktop-only ${desktopFormOpen ? '' : 'btn-primary'}`,
            onClick: () => setDesktopFormOpen(!desktopFormOpen),
          },
          desktopFormOpen ? '▴ Ocultar alta' : '+ Movimiento'
        )
      )
    ),

    pendingSnapshotSync
      ? h(
          'div',
          { className: 'sync-banner' },
          h(
            'div',
            null,
            'Aportación a fondos detectada: ',
            h('strong', { className: 'num' }, formatEUR(pendingSnapshotSync.amount)),
            ` (${formatDateES(pendingSnapshotSync.date)}). ¿Anotar en Inversión?`
          ),
          h(
            'div',
            { className: 'toolbar-group' },
            h('button', { type: 'button', className: 'btn btn-primary btn-sm', onClick: onAcceptSnapshotSync }, 'Anotar'),
            h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: onDismissSnapshotSync }, 'Omitir')
          )
        )
      : null,

    // FLUJO 2 — Strip Esencial (Disponible, Estado 50/30/20, Ritmo diario ciclo 30d, Colchón/Emergencia)
    h(
      'section',
      { className: 'essential-strip num' },
      // 1. Disponible
      h(
        'div',
        { className: 'strip-card' },
        h(
          'div',
          { className: 'strip-label-row' },
          h('span', { className: 'strip-label' }, 'Disponible para gastar'),
          h(
            'button',
            {
              type: 'button',
              className: 'icon-btn',
              style: { width: '24px', height: '24px' },
              onClick: () => setShowReconcileModal(true),
              title: 'Cuadrar liquidez real',
              'aria-label': 'Cuadrar liquidez real',
            },
            h(IconEdit, null)
          )
        ),
        h(
          'div',
          { className: `strip-value ${liquidBalances.spendableBalance < 0 ? 'text-danger' : ''}` },
          formatEUR(liquidBalances.spendableBalance)
        ),
        h('div', { className: 'strip-sub' }, `Liquidez total ${formatEUR(liquidBalances.totalAvailable)}`)
      ),

      // 2. Estado 50/30/20
      h(
        'div',
        { className: 'strip-card' },
        h(
          'div',
          { className: 'strip-label-row' },
          h('span', { className: 'strip-label' }, 'Estado 50/30/20'),
          consumptionExceeded
            ? h('span', { className: 'badge badge-danger' }, 'Desviado')
            : null
        ),
        h('div', { className: 'strip-value' }, formatEUR(summary.totalConsumption)),
        h(
          'div',
          { className: 'strip-sub' },
          `${formatPct(summary.consumptionPct)} consumo · ${formatPct(summary.futureActualPct)} ahorro/inv.`
        )
      ),

      // 3. Ritmo diario (Ciclo ~30 días desde inicio del periodo activo)
      h(
        'div',
        { className: 'strip-card' },
        h('span', { className: 'strip-label' }, 'Ritmo diario'),
        h('div', { className: 'strip-value' }, `${formatEUR(globalPos.dailyPaceEUR)}/día`),
        h('div', { className: 'strip-sub' }, globalPos.paceSubtitle)
      ),

      // 4. Colchón / Emergencia
      h(
        'div',
        { className: 'strip-card' },
        h(
          'div',
          { className: 'strip-label-row' },
          h('span', { className: 'strip-label' }, 'Colchón / Emergencia'),
          h('span', { style: { fontSize: '11.5px', color: 'var(--text-muted)' } }, formatPct(globalPos.emergencyGoalPct))
        ),
        h('div', { className: 'strip-value' }, formatEUR(liquidBalances.emergencyFund)),
        h(
          'div',
          null,
          h(
            'div',
            { className: 'progress-track', style: { marginBottom: '5px' } },
            h('div', {
              className: 'progress-fill',
              style: { width: `${globalPos.emergencyGoalPct}%`, background: 'var(--savings-color)' },
            })
          ),
          h(
            'div',
            { className: 'strip-sub' },
            globalPos.emergencyMonthsCovered !== null
              ? `${globalPos.emergencyMonthsCovered.toLocaleString('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} meses · Patr. ${formatEUR(globalPos.netWorth)}`
              : `Meta ${formatEUR(globalPos.emergencyGoal)} · Patr. ${formatEUR(globalPos.netWorth)}`
          )
        )
      )
    ),

    // FLUJO 1 EN ESCRITORIO — Barra Compacta Colapsable (1 fila horizontal, orden obligatorio)
    desktopFormOpen
      ? h(
          'section',
          { className: 'desktop-quick-bar desktop-only', ref: desktopBarRef },
          h(
            'form',
            { onSubmit: handleDesktopSubmit },
            h(
              'div',
              { className: 'desktop-quick-row' },
              // 1. Importe
              h(
                'div',
                { className: 'field' },
                h('label', null, editingTxId ? 'Editando (€)' : 'Importe (€)'),
                h('input', {
                  type: 'text',
                  ref: desktopAmountRef,
                  'data-kb-field': 'true',
                  inputMode: 'decimal',
                  placeholder: '0,00',
                  className: 'input num',
                  style: { fontWeight: '700' },
                  value: txAmount,
                  onKeyDown: handleTextArrowKey,
                  onChange: (e) => setTxAmount(e.target.value),
                  required: true,
                })
              ),

              // 2. Tipo / Bloque 50/30/20
              h(
                'div',
                { className: 'field' },
                h('label', null, 'Tipo / Bloque'),
                h(
                  'select',
                  {
                    className: 'select',
                    'data-kb-field': 'true',
                    value: uType,
                    onKeyDown: (e) => {
                      const idx = UNIFIED_TYPES.findIndex((x) => x.id === uType);
                      if (e.key === 'ArrowDown') { e.preventDefault(); moveFieldFocus(e.currentTarget, 1); }
                      else if (e.key === 'ArrowUp') { e.preventDefault(); moveFieldFocus(e.currentTarget, -1); }
                      else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                        e.preventDefault();
                        const step = e.key === 'ArrowRight' ? 1 : -1;
                        const next = UNIFIED_TYPES[(idx + step + UNIFIED_TYPES.length) % UNIFIED_TYPES.length];
                        setUType(next.id);
                        if (!editingTxId && next.id === 'income') setTxStartsPayCycle(txIncomeType === 'fixed');
                      } else if (e.key === 'Enter') { e.preventDefault(); handleDesktopSubmit(e); }
                    },
                    onChange: (e) => {
                      const nextId = e.target.value;
                      setUType(nextId);
                      if (!editingTxId && nextId === 'income') setTxStartsPayCycle(txIncomeType === 'fixed');
                    },
                  },
                  UNIFIED_TYPES.map((t) => h('option', { key: t.id, value: t.id }, t.short))
                )
              ),

              // 3. Concepto
              h(
                'div',
                { className: 'field' },
                h('label', null, 'Concepto'),
                h('input', {
                  type: 'text',
                  list: 'concept-memory-datalist',
                  'data-kb-field': 'true',
                  className: 'input',
                  placeholder: 'Ej: Mercadona, Gasolina, Nómina...',
                  value: txConcept,
                  onKeyDown: handleTextArrowKey,
                  onChange: (e) => handleDesktopConceptChange(e.target.value),
                })
              ),

              // 4. Categoría / Modalidad
              h(
                'div',
                { className: 'field' },
                h('label', null, activeMode.kind === 'income' ? 'Modalidad' : 'Categoría'),
                activeMode.kind === 'income'
                  ? h(
                      'select',
                      {
                        className: 'select',
                        'data-kb-field': 'true',
                        value: txIncomeType,
                        onKeyDown: (e) => {
                          if (e.key === 'ArrowDown') { e.preventDefault(); moveFieldFocus(e.currentTarget, 1); }
                          else if (e.key === 'ArrowUp') { e.preventDefault(); moveFieldFocus(e.currentTarget, -1); }
                          else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                            e.preventDefault();
                            const nextInc = txIncomeType === 'fixed' ? 'variable' : 'fixed';
                            setTxIncomeType(nextInc);
                            if (!editingTxId) setTxStartsPayCycle(nextInc === 'fixed');
                          } else if (e.key === 'Enter') { e.preventDefault(); handleDesktopSubmit(e); }
                        },
                        onChange: (e) => {
                          const nextInc = e.target.value;
                          setTxIncomeType(nextInc);
                          if (!editingTxId) setTxStartsPayCycle(nextInc === 'fixed');
                        },
                      },
                      h('option', { value: 'fixed' }, 'Nómina / Fijo'),
                      h('option', { value: 'variable' }, 'Extra / Variable')
                    )
                  : h(
                      'select',
                      {
                        className: 'select',
                        'data-kb-field': 'true',
                        value: effectiveCatId,
                        onKeyDown: (e) => {
                          if (e.key === 'ArrowDown') { e.preventDefault(); moveFieldFocus(e.currentTarget, 1); }
                          else if (e.key === 'ArrowUp') { e.preventDefault(); moveFieldFocus(e.currentTarget, -1); }
                          else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && candidateCategories.length > 0) {
                            e.preventDefault();
                            const cIdx = candidateCategories.findIndex((c) => c.id === effectiveCatId);
                            const step = e.key === 'ArrowRight' ? 1 : -1;
                            const nextC =
                              candidateCategories[(Math.max(0, cIdx) + step + candidateCategories.length) % candidateCategories.length];
                            if (nextC) setTxCategoryId(nextC.id);
                          } else if (e.key === 'Enter') { e.preventDefault(); handleDesktopSubmit(e); }
                        },
                        onChange: (e) => setTxCategoryId(e.target.value),
                      },
                      candidateCategories.map((c) => h('option', { key: c.id, value: c.id }, c.name))
                    )
              ),

              // 5. Fecha
              h(
                'div',
                { className: 'field' },
                h('label', null, 'Fecha'),
                h('input', {
                  type: 'date',
                  'data-kb-field': 'true',
                  className: 'input num',
                  value: txDate,
                  onKeyDown: (e) => {
                    if (e.key === 'ArrowDown') { e.preventDefault(); moveFieldFocus(e.currentTarget, 1); }
                    else if (e.key === 'ArrowUp') { e.preventDefault(); moveFieldFocus(e.currentTarget, -1); }
                    else if (e.key === 'ArrowLeft') { e.preventDefault(); setTxDate(shiftISODate(txDate, -1)); }
                    else if (e.key === 'ArrowRight') { e.preventDefault(); setTxDate(shiftISODate(txDate, 1)); }
                  },
                  onChange: (e) => setTxDate(e.target.value),
                  required: true,
                })
              ),

              // Submit
              h(
                'div',
                { style: { display: 'flex', gap: '6px' } },
                h(
                  'button',
                  { type: 'submit', 'data-kb-field': 'true', className: 'btn btn-primary' },
                  editingTxId ? 'Guardar' : '+ Añadir'
                ),
                editingTxId
                  ? h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: resetDesktopForm }, '✕')
                  : null
              )
            ),

            // Subtle suggestion strip + Paycheck cycle checkbox (when Ingreso) + optional note/extra toggle
            h(
              'div',
              { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '12px', marginTop: '10px' } },
              h(
                'div',
                { className: 'quick-chips scroll-x', style: { flex: 1 } },
                activeMode.kind === 'income'
                  ? h(
                      'label',
                      {
                        className: `chip-btn ${txStartsPayCycle ? 'active' : ''}`,
                        style: { cursor: 'pointer', fontWeight: '600' },
                        title: 'Cierra el ciclo anterior e inicia uno nuevo desde esta nómina',
                      },
                      h('input', {
                        type: 'checkbox',
                        checked: txStartsPayCycle,
                        onChange: (e) => setTxStartsPayCycle(e.target.checked),
                        style: { margin: 0 },
                      }),
                      'Iniciar nuevo ciclo 50/30/20'
                    )
                  : null,
                suggestions.map((sug) =>
                  editingShortcuts && sug.rawShortcutId
                    ? h(
                        'button',
                        {
                          key: sug.key,
                          type: 'button',
                          className: 'chip-btn',
                          style: { borderColor: 'var(--danger)', color: 'var(--danger)' },
                          onClick: () => handleDeleteShortcut(sug.rawShortcutId),
                        },
                        `✕ ${sug.label}`
                      )
                    : h(
                        'button',
                        {
                          key: sug.key,
                          type: 'button',
                          className: 'chip-btn num',
                          onClick: () => applyDesktopSuggestion(sug),
                        },
                        sug.label
                      )
                ),
                txConcept.trim() && !editingShortcuts
                  ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'chip-btn',
                        style: { borderStyle: 'dashed', color: 'var(--accent)' },
                        onClick: handleSaveCurrentAsShortcut,
                      },
                      '+ Guardar atajo'
                    )
                  : null,
                quickShortcuts.length > 0
                  ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'chip-btn',
                        style: { padding: '4px 8px' },
                        onClick: () => setEditingShortcuts(!editingShortcuts),
                        title: 'Editar atajos',
                      },
                      editingShortcuts ? '✓' : '✎'
                    )
                  : null
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-ghost btn-sm',
                  style: { fontSize: '11.5px', padding: '3px 7px' },
                  onClick: () => setShowDesktopExtra(!showDesktopExtra),
                },
                showDesktopExtra ? '▴ Menos' : '▾ Nota / Colchón'
              )
            ),

            showDesktopExtra
              ? h(
                  'div',
                  { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '12px', marginTop: '10px', paddingTop: '10px', borderTop: '1px solid var(--border-color)' } },
                  h('input', {
                    type: 'text',
                    className: 'input',
                    style: { flex: '1 1 240px' },
                    placeholder: 'Nota adicional (opcional)...',
                    value: txNotes,
                    onChange: (e) => setTxNotes(e.target.value),
                  }),
                  activeMode.kind === 'expense'
                    ? h(
                        'label',
                        { style: { display: 'inline-flex', alignItems: 'center', gap: '7px', fontSize: '12.5px', color: 'var(--text-secondary)', cursor: 'pointer' } },
                        h('input', {
                          type: 'checkbox',
                          checked: txCoveredBySavings,
                          onChange: (e) => setTxCoveredBySavings(e.target.checked),
                        }),
                        'Cubierto con colchón de emergencia'
                      )
                    : null
                )
              : null
          )
        )
      : null,

    // FLUJO 2 — 4 Bloques 50/30/20 (Sub-desgloses colapsados por defecto, semáforo solo en desviación relevante)
    h(
      'section',
      { className: 'blocks-grid' },
      ['needs', 'wants', 'savings', 'investment'].map((bKey) => {
        const blk = summary.blocks[bKey];
        const barPct = Math.min(100, Math.round(blk.progressRatio * 100));
        const isExpanded = Boolean(expandedBlocks[bKey]);
        const isOverConsumption = blk.isConsumption && summary.totalIncome > 0 && blk.remainingEUR < 0;
        const isGoalMet = !blk.isConsumption && summary.totalIncome > 0 && blk.targetAmount > 0 && blk.deviationEUR >= 0;

        let deviationNode = h('span', { style: { fontSize: '12px', color: 'var(--text-muted)' } }, `Meta ${blk.targetPct}%`);
        if (summary.totalIncome > 0) {
          if (blk.isConsumption) {
            deviationNode = isOverConsumption
              ? h('span', { className: 'badge badge-danger num' }, `Excedido +${formatEUR(Math.abs(blk.remainingEUR))}`)
              : h('span', { className: 'num', style: { fontSize: '12px', color: 'var(--text-secondary)' } }, `Margen ${formatEUR(blk.remainingEUR)}`);
          } else {
            deviationNode = isGoalMet
              ? h('span', { className: 'num text-good', style: { fontSize: '12px', fontWeight: '600' } }, 'Objetivo cumplido')
              : blk.targetAmount > 0
              ? h('span', { className: 'num', style: { fontSize: '12px', color: 'var(--text-muted)' } }, `Faltan ${formatEUR(Math.abs(blk.deviationEUR))}`)
              : h('span', { style: { fontSize: '12px', color: 'var(--text-muted)' } }, 'Meta 0%');
          }
        }

        const activeSubs = blk.subcategories.filter(
          (s) => s.net !== 0 || s.reimbursed !== 0 || s.extraordinary !== 0 || s.effectiveLimit
        );

        return h(
          'div',
          { key: bKey, className: 'card', style: { padding: '16px 18px' } },
          h(
            'button',
            {
              type: 'button',
              className: 'block-card-toggle',
              onClick: () => setExpandedBlocks({ ...expandedBlocks, [bKey]: !isExpanded }),
              'aria-expanded': String(isExpanded),
            },
            h(
              'div',
              { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '8px' } },
              h(
                'div',
                { style: { display: 'inline-flex', alignItems: 'center', gap: '8px' } },
                h('span', { className: 'legend-dot', style: { background: blk.color } }),
                h('span', { style: { fontWeight: '600', fontSize: '14px' } }, blk.shortLabel),
                h('span', { className: 'num', style: { fontSize: '12px', color: 'var(--text-muted)' } }, `${blk.targetPct}%`)
              ),
              h(
                'div',
                { style: { display: 'inline-flex', alignItems: 'center', gap: '8px' } },
                deviationNode,
                h('span', { className: `block-chevron ${isExpanded ? 'open' : ''}` }, '▾')
              )
            ),
            h(
              'div',
              { className: 'num', style: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '8px', marginBottom: '8px' } },
              h(
                'div',
                null,
                h('span', { style: { fontSize: '19px', fontWeight: '700' } }, formatEUR(blk.actualAmount)),
                summary.totalIncome > 0
                  ? h('span', { style: { color: 'var(--text-muted)', fontSize: '12px', marginLeft: '6px' } }, `/ ${formatEUR(blk.targetAmount)}`)
                  : null
              ),
              h('span', { style: { fontSize: '12.5px', color: 'var(--text-secondary)', fontWeight: '600' } }, formatPct(blk.actualPct))
            ),
            h(
              'div',
              { className: 'progress-track' },
              h('div', {
                className: 'progress-fill',
                style: {
                  width: `${barPct}%`,
                  background: isOverConsumption ? 'var(--danger)' : blk.color,
                },
              })
            )
          ),

          isExpanded
            ? h(
                'div',
                { style: { marginTop: '12px', paddingTop: '12px', borderTop: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column', gap: '8px' } },
                activeSubs.length === 0
                  ? h('div', { style: { fontSize: '12px', color: 'var(--text-muted)' } }, 'Sin movimientos en este periodo.')
                  : activeSubs.map((st) =>
                      h(
                        'div',
                        { key: st.category.id, className: 'num' },
                        h(
                          'div',
                          { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', fontSize: '12.5px' } },
                          h(
                            'span',
                            { style: { display: 'inline-flex', alignItems: 'center', gap: '7px', minWidth: 0, color: 'var(--text-secondary)' } },
                            h('span', { className: 'legend-dot', style: { background: st.category.color, width: '6px', height: '6px' } }),
                            st.category.name,
                            st.limitStatus === 'over'
                              ? h('span', { className: 'badge badge-danger' }, 'Tope superado')
                              : st.limitStatus === 'warn'
                              ? h('span', { className: 'badge badge-warn' }, `${Math.round(st.limitPct)}% tope`)
                              : null
                          ),
                          h(
                            'span',
                            null,
                            h('strong', { style: { color: 'var(--text-primary)' } }, formatEUR(st.net)),
                            st.effectiveLimit
                              ? h('span', { style: { fontSize: '11px', color: 'var(--text-muted)', marginLeft: '4px' } }, `/ ${formatEUR(st.effectiveLimit)}`)
                              : null
                          )
                        )
                      )
                    )
              )
            : null
        );
      })
    ),

    // FLUJO 2 — Simplified Movements List (Full width, clean hierarchy, discreet SVG icons)
    h(
      'section',
      { className: 'card' },
      h(
        'div',
        { className: 'card-header' },
        h(
          'div',
          null,
          h('h3', { className: 'card-title' }, 'Movimientos'),
          h('p', { className: 'card-subtitle num' }, `${filteredPeriodTxs.length} registros · ${periodBounds.label}`)
        ),
        h(
          'div',
          { className: 'toolbar-group' },
          h('input', {
            type: 'text',
            className: 'input',
            style: { flex: '1 1 150px', minWidth: 0, padding: '6px 10px', fontSize: '12.5px' },
            placeholder: 'Buscar concepto...',
            value: searchQuery,
            onChange: (e) => setSearchQuery(e.target.value),
          }),
          h(
            'select',
            {
              className: 'select',
              style: { flex: '1 1 130px', minWidth: 0, padding: '6px 10px', fontSize: '12.5px' },
              value: listFilter,
              onChange: (e) => setListFilter(e.target.value),
            },
            h('option', { value: 'ALL' }, 'Todos'),
            h('option', { value: 'needs' }, 'Necesidades'),
            h('option', { value: 'wants' }, 'Deseos'),
            h('option', { value: 'savings' }, 'Ahorro'),
            h('option', { value: 'investment' }, 'Inversión'),
            h('option', { value: 'income' }, 'Ingresos'),
            h('option', { value: 'reimbursement' }, 'Reembolsos')
          )
        )
      ),

      filteredPeriodTxs.length === 0
        ? h('div', { className: 'empty-state' }, 'Sin movimientos en este periodo.')
        : h(
            'div',
            { className: 'tx-list' },
            h(
              'div',
              { className: 'tx-row tx-head' },
              h('span', null, 'Concepto'),
              h('span', null, 'Categoría'),
              h('span', null, 'Fecha'),
              h('span', { className: 'text-right' }, 'Importe'),
              h('span', null, '')
            ),
            filteredPeriodTxs.map((tx) => {
              const cat = categories.find((c) => c.id === tx.categoryId);
              const isIncome = tx.kind === 'income';
              const isReimb = tx.kind === 'reimbursement';
              const isAlloc = tx.kind === 'allocation';

              const dotColor = isIncome
                ? 'var(--good)'
                : cat
                ? cat.color
                : BLOCK_META[tx.block]?.color || 'var(--text-muted)';

              const baseIncomeLabel =
                tx.incomeType === 'variable' ? 'Ingreso variable' : 'Ingreso fijo';
              const catLabel = isIncome
                ? tx.startsPayCycle
                  ? `${baseIncomeLabel} · Inicio ciclo`
                  : baseIncomeLabel
                : isReimb
                ? `Reembolso · ${cat ? cat.name : 'Gasto'}`
                : cat
                ? cat.name
                : BLOCK_META[tx.block]?.shortLabel || 'Movimiento';

              const amountPrefix = isIncome || isReimb ? '+' : isAlloc ? '' : '-';
              const amountClass = isIncome || isReimb ? 'text-good' : '';

              return h(
                'div',
                { key: tx.id, className: 'tx-row' },
                // Concept + Mobile compact 2nd line
                h(
                  'div',
                  { style: { minWidth: 0 } },
                  h('div', { className: 'tx-concept' }, tx.concept),
                  tx.notes || tx.coveredBySavings
                    ? h(
                        'div',
                        { className: 'tx-submeta' },
                        tx.coveredBySavings ? h('span', null, 'C/ colchón') : null,
                        tx.notes ? h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, tx.notes) : null
                      )
                    : null,
                  h(
                    'div',
                    { className: 'tx-submeta tx-mobile-meta num', style: { display: 'none', marginTop: '2px' } },
                    h('span', null, formatDateES(tx.date).slice(0, 5)),
                    h('span', null, '·'),
                    h('span', { className: 'legend-dot', style: { background: dotColor, width: '6px', height: '6px' } }),
                    h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, catLabel)
                  )
                ),

                // Desktop Category
                h(
                  'div',
                  { className: 'tx-cat-cell' },
                  h('span', { className: 'legend-dot', style: { background: dotColor, width: '7px', height: '7px' } }),
                  h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, catLabel)
                ),

                // Desktop Date
                h('div', { className: 'tx-date num' }, formatDateES(tx.date)),

                // Desktop Amount + Mobile stacked right side
                h(
                  'div',
                  { className: 'tx-right-mobile' },
                  h('div', { className: `tx-amount num ${amountClass}` }, `${amountPrefix}${formatEUR(tx.amount)}`),
                  h(
                    'div',
                    { className: 'icon-actions tx-mobile-meta', style: { display: 'none' } },
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'icon-btn',
                        onClick: () => handleEditTx(tx),
                        title: 'Editar',
                        'aria-label': 'Editar movimiento',
                      },
                      h(IconEdit, null)
                    ),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'icon-btn danger',
                        onClick: async () => {
                          await deleteTransaction(tx.id);
                          showToast('Movimiento eliminado.', 'good');
                        },
                        title: 'Eliminar',
                        'aria-label': 'Eliminar movimiento',
                      },
                      h(IconTrash, null)
                    )
                  )
                ),

                // Desktop Discreet Icon Actions
                h(
                  'div',
                  { className: 'icon-actions desktop-only' },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'icon-btn',
                      onClick: () => handleEditTx(tx),
                      title: 'Editar',
                      'aria-label': 'Editar movimiento',
                    },
                    h(IconEdit, null)
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'icon-btn danger',
                      onClick: async () => {
                        await deleteTransaction(tx.id);
                        showToast('Movimiento eliminado.', 'good');
                      },
                      title: 'Eliminar',
                      'aria-label': 'Eliminar movimiento',
                    },
                    h(IconTrash, null)
                  )
                )
              );
            })
          )
    ),

    showRecurringModal
      ? h(RecurringTemplatesModal, {
          templates: recurringTemplates,
          categories,
          periodTransactions: summary.periodTransactions,
          periodBounds,
          onPaycheckCycleCreated,
          onClose: () => setShowRecurringModal(false),
          showToast,
        })
      : null,

    showConfigModal
      ? h(TargetsAndCategoriesModal, {
          settings,
          categories,
          onSyncPeriodMode: handleSwitchPeriodMode,
          onClose: () => setShowConfigModal(false),
          showToast,
        })
      : null,

    showReconcileModal
      ? h(ReconcileBalanceModal, {
          liquidBalances,
          onClose: () => setShowReconcileModal(false),
          showToast,
        })
      : null
  );
}

function RecurringTemplatesModal({
  templates,
  categories,
  periodTransactions,
  periodBounds,
  onPaycheckCycleCreated,
  onClose,
  showToast,
}) {
  const periodLabel = periodBounds.label;

  const isAlreadyApplied = (tpl) => {
    const norm = (tpl.concept || '').trim().toLowerCase();
    return (periodTransactions || []).some(
      (tx) => tx.kind === tpl.kind && (tx.concept || '').trim().toLowerCase() === norm
    );
  };

  const [kind, setKind] = useState('expense');
  const [concept, setConcept] = useState('');
  const [amount, setAmount] = useState('');
  const [dayOfMonth, setDayOfMonth] = useState('1');
  const [block, setBlock] = useState('needs');
  const [categoryId, setCategoryId] = useState('');

  const availBlocks = kind === 'allocation' ? ['savings', 'investment'] : ['needs', 'wants'];
  const effBlock = availBlocks.includes(block) ? block : availBlocks[0];
  const blockCats = categories.filter((c) => c.block === effBlock && c.active !== false);
  const effCatId = blockCats.some((c) => c.id === categoryId)
    ? categoryId
    : blockCats[0]
    ? blockCats[0].id
    : '';

  const pendingTemplates = templates.filter((t) => !isAlreadyApplied(t));

  const buildTxFromTemplate = (tpl) => {
    const targetDate = resolveTemplateDateInPeriod(tpl.dayOfMonth || 1, periodBounds);
    const isIncomeTpl = tpl.kind === 'income';
    return {
      date: targetDate,
      kind: tpl.kind || 'expense',
      amount: round2(Number(tpl.amount) || 0),
      concept: tpl.concept,
      incomeType: isIncomeTpl ? tpl.incomeType || 'fixed' : undefined,
      startsPayCycle: isIncomeTpl ? true : undefined,
      block: isIncomeTpl ? undefined : tpl.block,
      categoryId: isIncomeTpl ? undefined : tpl.categoryId,
      coveredBySavings: false,
    };
  };

  const handleApplyAllPending = async () => {
    if (pendingTemplates.length === 0) return;
    const toCreate = pendingTemplates.map(buildTxFromTemplate);
    await saveTransactionsBulk(toCreate);
    if (toCreate.some((t) => t.startsPayCycle) && onPaycheckCycleCreated) {
      onPaycheckCycleCreated();
    }
    showToast(`${toCreate.length} movimientos fijos aplicados en el ciclo.`, 'good');
    onClose();
  };

  const handleApplySingle = async (tpl) => {
    const rec = buildTxFromTemplate(tpl);
    await saveTransaction(rec);
    if (rec.startsPayCycle && onPaycheckCycleCreated) {
      onPaycheckCycleCreated();
    }
    showToast(`"${tpl.concept}" registrado (${formatDateES(rec.date)}).`, 'good');
  };

  const handleAddTemplate = async (e) => {
    e.preventDefault();
    const amt = round2(parseFlexibleNumber(amount));
    if (!concept.trim() || !Number.isFinite(amt) || amt <= 0) {
      showToast('Indica concepto e importe válido.', 'warn');
      return;
    }
    const next = [
      ...templates,
      {
        id: uid('rec'),
        concept: concept.trim(),
        kind,
        amount: amt,
        dayOfMonth: Math.max(1, Math.min(31, Number(dayOfMonth) || 1)),
        incomeType: kind === 'income' ? 'fixed' : undefined,
        block: kind === 'income' ? undefined : effBlock,
        categoryId: kind === 'income' ? undefined : effCatId,
      },
    ];
    await saveSetting('recurringTemplates', next);
    setConcept('');
    setAmount('');
    showToast('Plantilla fija guardada.', 'good');
  };

  const handleDeleteTemplate = async (id) => {
    await saveSetting(
      'recurringTemplates',
      templates.filter((t) => t.id !== id)
    );
  };

  return h(
    'div',
    { className: 'modal-backdrop', onClick: (e) => e.target === e.currentTarget && onClose() },
    h(
      'div',
      { className: 'modal-panel' },
      h('div', { className: 'sheet-handle' }),
      h(
        'div',
        { className: 'modal-header' },
        h(
          'div',
          null,
          h('h3', { className: 'card-title' }, `Fijos del ciclo · ${periodLabel}`),
          h('p', { className: 'card-subtitle' }, 'Aplica suscripciones, recibos o nómina dentro del ciclo activo sin duplicar.')
        ),
        h('button', { type: 'button', className: 'icon-btn', onClick: onClose }, '✕')
      ),
      h(
        'div',
        { className: 'modal-body' },
        pendingTemplates.length > 0
          ? h(
              'div',
              { className: 'sync-banner', style: { marginBottom: '14px' } },
              h('span', null, `${pendingTemplates.length} fijos pendientes en este ciclo.`),
              h(
                'button',
                { type: 'button', className: 'btn btn-primary btn-sm', onClick: handleApplyAllPending },
                `Aplicar todos (${pendingTemplates.length})`
              )
            )
          : templates.length > 0
          ? h('div', { className: 'alert-box alert-info' }, 'Todos tus fijos están aplicados en este ciclo.')
          : null,

        templates.length === 0
          ? h('div', { className: 'empty-state' }, 'Añade abajo tus suscripciones o recibos habituales.')
          : h(
              'div',
              { className: 'table-wrap', style: { marginBottom: '18px' } },
              h(
                'table',
                { className: 'data-table mobile-cards' },
                h(
                  'thead',
                  null,
                  h(
                    'tr',
                    null,
                    h('th', null, 'Fecha ciclo'),
                    h('th', null, 'Concepto'),
                    h('th', null, 'Categoría'),
                    h('th', { className: 'text-right' }, 'Importe'),
                    h('th', { className: 'text-right' }, '')
                  )
                ),
                h(
                  'tbody',
                  null,
                  templates.map((tpl) => {
                    const applied = isAlreadyApplied(tpl);
                    const cat = categories.find((c) => c.id === tpl.categoryId);
                    const resolvedISO = resolveTemplateDateInPeriod(tpl.dayOfMonth || 1, periodBounds);
                    return h(
                      'tr',
                      { key: tpl.id },
                      h('td', { 'data-label': 'Fecha ciclo', className: 'num text-muted' }, formatDateES(resolvedISO)),
                      h('td', { 'data-label': 'Concepto', style: { fontWeight: '600' } }, tpl.concept),
                      h(
                        'td',
                        { 'data-label': 'Categoría', className: 'text-muted' },
                        tpl.kind === 'income' ? 'Nómina / Fijo' : cat ? cat.name : BLOCK_META[tpl.block]?.shortLabel || 'Gasto'
                      ),
                      h('td', { 'data-label': 'Importe', className: 'text-right num', style: { fontWeight: '600' } }, formatEUR(tpl.amount)),
                      h(
                        'td',
                        { 'data-label': 'Acción', className: 'text-right' },
                        h(
                          'div',
                          { style: { display: 'inline-flex', alignItems: 'center', gap: '6px' } },
                          applied
                            ? h('span', { className: 'text-good', style: { fontSize: '12px', fontWeight: '600' } }, '✓ Aplicado')
                            : h(
                                'button',
                                { type: 'button', className: 'btn btn-sm btn-primary', onClick: () => handleApplySingle(tpl) },
                                'Aplicar'
                              ),
                          h(
                            'button',
                            {
                              type: 'button',
                              className: 'icon-btn danger',
                              onClick: () => handleDeleteTemplate(tpl.id),
                              title: 'Eliminar plantilla',
                            },
                            h(IconTrash, null)
                          )
                        )
                      )
                    );
                  })
                )
              )
            ),

        h('h4', { style: { margin: '0 0 10px', fontSize: '13px', fontWeight: '600' } }, 'Nueva plantilla fija'),
        h(
          'form',
          { onSubmit: handleAddTemplate, className: 'form-grid' },
          h(
            'div',
            { className: 'form-row' },
            h(
              'div',
              { className: 'field' },
              h('label', null, 'Tipo'),
              h(
                'select',
                { className: 'select', value: kind, onChange: (e) => setKind(e.target.value) },
                h('option', { value: 'expense' }, 'Gasto fijo / Suscripción'),
                h('option', { value: 'income' }, 'Ingreso fijo / Nómina'),
                h('option', { value: 'allocation' }, 'Ahorro / Inversión fija')
              )
            ),
            h(
              'div',
              { className: 'field' },
              h('label', null, 'Concepto'),
              h('input', {
                type: 'text',
                className: 'input',
                placeholder: 'Ej: Netflix, Gimnasio...',
                value: concept,
                onChange: (e) => setConcept(e.target.value),
                required: true,
              })
            )
          ),
          h(
            'div',
            { className: 'form-row' },
            h(
              'div',
              { className: 'field' },
              h('label', null, 'Importe (€)'),
              h('input', {
                type: 'text',
                inputMode: 'decimal',
                className: 'input num',
                placeholder: '14,99',
                value: amount,
                onChange: (e) => setAmount(e.target.value),
                required: true,
              })
            ),
            h(
              'div',
              { className: 'field' },
              h('label', null, 'Día habitual (1-31)'),
              h('input', {
                type: 'number',
                min: '1',
                max: '31',
                className: 'input num',
                value: dayOfMonth,
                onChange: (e) => setDayOfMonth(e.target.value),
              })
            )
          ),
          kind !== 'income'
            ? h(
                'div',
                { className: 'form-row' },
                h(
                  'div',
                  { className: 'field' },
                  h('label', null, 'Bloque'),
                  h(
                    'select',
                    {
                      className: 'select',
                      value: effBlock,
                      onChange: (e) => {
                        setBlock(e.target.value);
                        setCategoryId('');
                      },
                    },
                    availBlocks.map((b) => h('option', { key: b, value: b }, BLOCK_META[b].shortLabel))
                  )
                ),
                h(
                  'div',
                  { className: 'field' },
                  h('label', null, 'Subcategoría'),
                  h(
                    'select',
                    { className: 'select', value: effCatId, onChange: (e) => setCategoryId(e.target.value) },
                    blockCats.map((c) => h('option', { key: c.id, value: c.id }, c.name))
                  )
                )
              )
            : null,
          h('button', { type: 'submit', className: 'btn btn-primary' }, '+ Guardar plantilla')
        )
      ),
      h(
        'div',
        { className: 'modal-footer' },
        h('button', { type: 'button', className: 'btn', onClick: onClose }, 'Cerrar')
      )
    )
  );
}

function ReconcileBalanceModal({ liquidBalances, onClose, showToast }) {
  const [totalStr, setTotalStr] = useState(
    String(liquidBalances.totalAvailable).replace('.', ',')
  );
  const [emergStr, setEmergStr] = useState(
    String(liquidBalances.emergencyFund).replace('.', ',')
  );

  const targetTotal = round2(parseFlexibleNumber(totalStr) || 0);
  const targetEmerg = round2(parseFlexibleNumber(emergStr) || 0);
  const previewSpendable = round2(targetTotal - targetEmerg);

  const handleSaveReconcile = async (e) => {
    e.preventDefault();
    const newCashAdj = round2(targetTotal - liquidBalances.netTxCashFlow);
    const newInitSavings = round2(targetEmerg - liquidBalances.txEmergencyFlow);
    await saveSetting('cashBalanceAdjustment', newCashAdj);
    await saveSetting('initialLiquidSavings', newInitSavings);
    showToast(`Liquidez cuadrada a ${formatEUR(targetTotal)}.`, 'good');
    onClose();
  };

  return h(
    'div',
    { className: 'modal-backdrop', onClick: (e) => e.target === e.currentTarget && onClose() },
    h(
      'div',
      { className: 'modal-panel modal-sm' },
      h('div', { className: 'sheet-handle' }),
      h(
        'div',
        { className: 'modal-header' },
        h('h3', { className: 'card-title' }, 'Cuadrar liquidez disponible'),
        h('button', { type: 'button', className: 'icon-btn', onClick: onClose }, '✕')
      ),
      h(
        'form',
        { onSubmit: handleSaveReconcile },
        h(
          'div',
          { className: 'modal-body' },
          h(
            'p',
            { style: { margin: '0 0 14px', fontSize: '12.5px', color: 'var(--text-secondary)' } },
            'Introduce tu liquidez total actual (disponible para gastar + colchón de emergencia).'
          ),
          h(
            'div',
            { className: 'form-grid' },
            h(
              'div',
              { className: 'field' },
              h('label', null, 'Liquidez total real (€)'),
              h('input', {
                type: 'text',
                inputMode: 'decimal',
                className: 'input num',
                style: { fontWeight: '700', fontSize: '15px' },
                value: totalStr,
                onChange: (e) => setTotalStr(e.target.value),
                required: true,
              })
            ),
            h(
              'div',
              { className: 'field' },
              h('label', null, 'De ese total, colchón / emergencia (€)'),
              h('input', {
                type: 'text',
                inputMode: 'decimal',
                className: 'input num',
                value: emergStr,
                onChange: (e) => setEmergStr(e.target.value),
                required: true,
              })
            ),
            h(
              'div',
              {
                className: 'num',
                style: {
                  padding: '11px 13px',
                  borderRadius: '8px',
                  background: 'var(--bg-elevated)',
                  border: '1px solid var(--border-color)',
                  fontSize: '12.5px',
                },
              },
              'Para gastar: ',
              h('strong', { className: previewSpendable >= 0 ? 'text-good' : 'text-danger' }, formatEUR(previewSpendable)),
              ' · Colchón: ',
              h('strong', null, formatEUR(targetEmerg))
            )
          )
        ),
        h(
          'div',
          { className: 'modal-footer' },
          h('button', { type: 'button', className: 'btn', onClick: onClose }, 'Cancelar'),
          h('button', { type: 'submit', className: 'btn btn-primary' }, 'Guardar cuadre')
        )
      )
    )
  );
}

function TargetsAndCategoriesModal({ settings, categories, onSyncPeriodMode, onClose, showToast }) {
  const pCfg = settings.periodConfig || DEFAULT_SETTINGS.periodConfig;
  const [needs, setNeeds] = useState(String(settings.targets.needs));
  const [wants, setWants] = useState(String(settings.targets.wants));
  const [savings, setSavings] = useState(String(settings.targets.savings));
  const [investment, setInvestment] = useState(String(settings.targets.investment));
  const [emergencyGoal, setEmergencyGoal] = useState(
    String(settings.emergencyFundGoal || 2000).replace('.', ',')
  );
  const [initialCushion, setInitialCushion] = useState(
    String(settings.initialLiquidSavings || 0).replace('.', ',')
  );
  const [defaultPeriodMode, setDefaultPeriodMode] = useState(pCfg.defaultMode || 'paycheck');
  const [cycleLengthDays, setCycleLengthDays] = useState(String(pCfg.cycleLengthDays || 30));

  const [newCatName, setNewCatName] = useState('');
  const [newCatBlock, setNewCatBlock] = useState('needs');
  const [newCatColor, setNewCatColor] = useState('#3b82f6');

  const nVal = round2(parseFlexibleNumber(needs) || 0);
  const wVal = round2(parseFlexibleNumber(wants) || 0);
  const sVal = round2(parseFlexibleNumber(savings) || 0);
  const iVal = round2(parseFlexibleNumber(investment) || 0);
  const sumPct = round2(nVal + wVal + sVal + iVal);

  const handleSaveTargets = async () => {
    if (Math.abs(sumPct - 100) > 0.01) {
      showToast(`Los 4 porcentajes deben sumar 100% (actual: ${formatPct(sumPct)}).`, 'danger');
      return;
    }
    await saveSetting('targets', {
      needs: nVal,
      wants: wVal,
      savings: sVal,
      investment: iVal,
    });
    const goalVal = round2(parseFlexibleNumber(emergencyGoal) || 2000);
    await saveSetting('emergencyFundGoal', goalVal > 0 ? goalVal : 2000);
    const initBal = round2(parseFlexibleNumber(initialCushion) || 0);
    await saveSetting('initialLiquidSavings', initBal);

    const parsedCycleDays = Math.max(7, Math.min(90, Math.round(Number(cycleLengthDays) || 30)));
    await saveSetting('periodConfig', {
      ...pCfg,
      defaultMode: defaultPeriodMode,
      cycleLengthDays: parsedCycleDays,
    });
    if (onSyncPeriodMode && defaultPeriodMode !== pCfg.defaultMode) {
      onSyncPeriodMode(defaultPeriodMode);
    }

    showToast('Ajustes actualizados.', 'good');
    onClose();
  };

  const handleAddCategory = async (e) => {
    e.preventDefault();
    if (!newCatName.trim()) return;
    await saveCategory({
      name: newCatName.trim(),
      block: newCatBlock,
      color: newCatColor,
      active: true,
    });
    setNewCatName('');
    showToast('Subcategoría creada.', 'good');
  };

  const handleUpdateCatLimit = async (cat, rawStr) => {
    const num = round2(parseFlexibleNumber(rawStr));
    await saveCategory({
      ...cat,
      monthlyLimit: Number.isFinite(num) && num > 0 ? num : null,
    });
  };

  return h(
    'div',
    { className: 'modal-backdrop', onClick: (e) => e.target === e.currentTarget && onClose() },
    h(
      'div',
      { className: 'modal-panel modal-lg' },
      h('div', { className: 'sheet-handle' }),
      h(
        'div',
        { className: 'modal-header' },
        h('h3', { className: 'card-title' }, 'Ajustes 50/30/20, Ciclos y Categorías'),
        h('button', { type: 'button', className: 'icon-btn', onClick: onClose }, '✕')
      ),
      h(
        'div',
        { className: 'modal-body' },
        h('h4', { style: { margin: '0 0 10px', fontSize: '13px', fontWeight: '600' } }, '1. Distribución objetivo (suma 100%)'),
        h(
          'div',
          { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(135px, 1fr))', gap: '10px', marginBottom: '10px' } },
          h('div', { className: 'field' }, h('label', null, 'Necesidades (%)'), h('input', { type: 'text', className: 'input num', value: needs, onChange: (e) => setNeeds(e.target.value) })),
          h('div', { className: 'field' }, h('label', null, 'Deseos (%)'), h('input', { type: 'text', className: 'input num', value: wants, onChange: (e) => setWants(e.target.value) })),
          h('div', { className: 'field' }, h('label', null, 'Ahorro líquido (%)'), h('input', { type: 'text', className: 'input num', value: savings, onChange: (e) => setSavings(e.target.value) })),
          h('div', { className: 'field' }, h('label', null, 'Inversión (%)'), h('input', { type: 'text', className: 'input num', value: investment, onChange: (e) => setInvestment(e.target.value) }))
        ),
        h(
          'div',
          { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px', fontSize: '12px', color: 'var(--text-secondary)' } },
          h('span', null, 'Bloque ahorro + inversión: ', h('strong', { className: 'num' }, formatPct(sVal + iVal))),
          h('span', { className: `badge num ${Math.abs(sumPct - 100) < 0.01 ? 'badge-good' : 'badge-danger'}` }, `Suma: ${formatPct(sumPct)}`)
        ),
        h(
          'div',
          { className: 'form-row', style: { marginBottom: '14px' } },
          h(
            'div',
            { className: 'field' },
            h('label', null, 'Modo de periodo por defecto al abrir'),
            h(
              'select',
              {
                className: 'select',
                value: defaultPeriodMode,
                onChange: (e) => setDefaultPeriodMode(e.target.value),
              },
              h('option', { value: 'paycheck' }, 'Por cobro de nómina (recomendado)'),
              h('option', { value: 'fixed_day' }, 'Día fijo de cada mes'),
              h('option', { value: 'custom' }, 'Rango manual de fechas'),
              h('option', { value: 'month' }, 'Mes natural del calendario')
            )
          ),
          h(
            'div',
            { className: 'field' },
            h('label', null, 'Duración aprox. de ciclo para Ritmo diario (días)'),
            h('input', {
              type: 'number',
              min: '7',
              max: '90',
              className: 'input num',
              value: cycleLengthDays,
              onChange: (e) => setCycleLengthDays(e.target.value),
            })
          )
        ),
        h(
          'div',
          { className: 'form-row', style: { marginBottom: '18px' } },
          h(
            'div',
            { className: 'field' },
            h('label', null, 'Meta Fondo de Emergencia (€)'),
            h('input', {
              type: 'text',
              inputMode: 'decimal',
              className: 'input num',
              value: emergencyGoal,
              onChange: (e) => setEmergencyGoal(e.target.value),
            })
          ),
          h(
            'div',
            { className: 'field' },
            h('label', null, 'Saldo base previo Colchón (€)'),
            h('input', {
              type: 'text',
              inputMode: 'decimal',
              className: 'input num',
              value: initialCushion,
              onChange: (e) => setInitialCushion(e.target.value),
            })
          )
        ),

        h('hr', { style: { border: 'none', borderTop: '1px solid var(--border-color)', margin: '16px 0' } }),
        h('h4', { style: { margin: '0 0 6px', fontSize: '13px', fontWeight: '600' } }, '2. Subcategorías y topes por ciclo (€/ciclo)'),
        h(
          'form',
          { onSubmit: handleAddCategory, style: { display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '14px' } },
          h('input', {
            type: 'text',
            className: 'input',
            style: { flex: '1 1 180px' },
            placeholder: 'Nueva subcategoría...',
            value: newCatName,
            onChange: (e) => setNewCatName(e.target.value),
          }),
          h(
            'select',
            { className: 'select', style: { width: '165px' }, value: newCatBlock, onChange: (e) => setNewCatBlock(e.target.value) },
            Object.values(BLOCK_META).map((b) => h('option', { key: b.key, value: b.key }, b.shortLabel))
          ),
          h('input', {
            type: 'color',
            value: newCatColor,
            onChange: (e) => setNewCatColor(e.target.value),
            style: { width: '40px', height: '36px', padding: '2px', border: '1px solid var(--border-strong)', borderRadius: '6px', background: 'transparent', cursor: 'pointer' },
          }),
          h('button', { type: 'submit', className: 'btn btn-primary' }, '+ Añadir')
        ),
        h(
          'div',
          { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: '12px' } },
          Object.values(BLOCK_META).map((b) =>
            h(
              'div',
              { key: b.key, style: { background: 'var(--bg-elevated)', padding: '11px 13px', borderRadius: '8px', border: '1px solid var(--border-color)' } },
              h('div', { style: { fontWeight: '600', fontSize: '12.5px', color: 'var(--text-primary)', marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '6px' } }, h('span', { className: 'legend-dot', style: { background: b.color } }), b.shortLabel),
              categories
                .filter((c) => c.block === b.key)
                .map((c) =>
                  h(
                    'div',
                    {
                      key: c.id,
                      style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px', padding: '4px 0', fontSize: '12.5px' },
                    },
                    h(
                      'span',
                      { style: { display: 'inline-flex', alignItems: 'center', gap: '6px', minWidth: 0, flex: 1 } },
                      h('span', { className: 'legend-dot', style: { background: c.color, width: '6px', height: '6px' } }),
                      h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, c.name)
                    ),
                    b.isConsumption
                      ? h('input', {
                          type: 'text',
                          inputMode: 'decimal',
                          className: 'input num',
                          placeholder: 'Tope €',
                          defaultValue: c.monthlyLimit ? String(c.monthlyLimit).replace('.', ',') : '',
                          onBlur: (e) => handleUpdateCatLimit(c, e.target.value),
                          style: { width: '70px', padding: '3px 6px', fontSize: '11.5px', textAlign: 'right' },
                        })
                      : null,
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'icon-btn danger',
                        style: { width: '24px', height: '24px' },
                        onClick: () => deleteCategory(c.id),
                        title: 'Eliminar subcategoría',
                      },
                      h(IconTrash, null)
                    )
                  )
                )
            )
          )
        )
      ),
      h(
        'div',
        { className: 'modal-footer' },
        h('button', { type: 'button', className: 'btn', onClick: onClose }, 'Cerrar'),
        h('button', { type: 'button', className: 'btn btn-primary', onClick: handleSaveTargets }, 'Guardar ajustes')
      )
    )
  );
}
