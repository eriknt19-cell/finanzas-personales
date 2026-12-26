// Module A: Control de Gastos con Regla 50/30/20 (4 Bloques Separados)
// Includes Full Keyboard Arrow-Key Navigation (▲▼ move fields, ◀▶ cycle options / ±1 day, Enter quick-save & re-focus)

import { h, useState, useMemo, useRef } from '../lib/ui.js';
import {
  formatEUR,
  formatSignedEUR,
  formatPct,
  formatSignedPct,
  formatDateES,
  parseFlexibleNumber,
  todayISO,
  round2,
} from '../domain/formatters.js';
import {
  BLOCK_META,
  getPeriodBounds,
  compute503020Summary,
  computeLiquidBalances,
} from '../domain/budgetEngine.js';
import {
  saveTransaction,
  deleteTransaction,
  saveSetting,
  saveCategory,
  deleteCategory,
} from '../db/database.js';

const MONTHS_ES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

const FORM_TABS_ORDER = ['expense', 'income', 'allocation', 'reimbursement'];

function shiftISODate(iso, deltaDays) {
  const [y, m, d] = String(iso).split('-').map(Number);
  const dt = new Date(y || 2026, (m || 1) - 1, (d || 1) + deltaDays);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

export function BudgetView({
  state,
  periodFilter,
  setPeriodFilter,
  onSuggestInvestmentSnapshot,
  pendingSnapshotSync,
  onAcceptSnapshotSync,
  onDismissSnapshotSync,
  showToast,
}) {
  const { settings, categories, transactions } = state;
  const formCardRef = useRef(null);
  const amountInputRef = useRef(null);

  // Quick Transaction Form State
  const [formTab, setFormTab] = useState('expense');
  const [editingTxId, setEditingTxId] = useState(null);
  const [txDate, setTxDate] = useState(todayISO());
  const [txAmount, setTxAmount] = useState('');
  const [txConcept, setTxConcept] = useState('');
  const [txIncomeType, setTxIncomeType] = useState('fixed');
  const [txBlock, setTxBlock] = useState('needs');
  const [txCategoryId, setTxCategoryId] = useState('');
  const [txCoveredBySavings, setTxCoveredBySavings] = useState(false);
  const [txNotes, setTxNotes] = useState('');

  // Filters & Modals
  const [listFilter, setListFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [showConfigModal, setShowConfigModal] = useState(false);
  const [showReconcileModal, setShowReconcileModal] = useState(false);
  const [expandedBlocks, setExpandedBlocks] = useState({
    needs: true,
    wants: true,
    savings: false,
    investment: false,
  });

  const periodBounds = useMemo(() => getPeriodBounds(periodFilter), [periodFilter]);
  const summary = useMemo(
    () => compute503020Summary(transactions, categories, settings.targets, periodBounds),
    [transactions, categories, settings.targets, periodBounds]
  );

  const liquidBalances = useMemo(
    () => computeLiquidBalances(transactions, settings),
    [transactions, settings]
  );

  const availableBlocksForTab =
    formTab === 'allocation' ? ['savings', 'investment'] : ['needs', 'wants'];
  const effectiveBlock = availableBlocksForTab.includes(txBlock) ? txBlock : availableBlocksForTab[0];
  const blockCategories = categories.filter((c) => c.block === effectiveBlock && c.active !== false);
  const effectiveCatId =
    blockCategories.some((c) => c.id === txCategoryId)
      ? txCategoryId
      : blockCategories[0]
      ? blockCategories[0].id
      : '';

  // Keyboard Focus Movement Helper across all [data-kb-field="true"] inside the registration card
  const moveFieldFocus = (currentEl, delta) => {
    if (!formCardRef.current) return;
    const fields = Array.from(formCardRef.current.querySelectorAll('[data-kb-field="true"]'));
    if (fields.length === 0) return;
    const idx = fields.indexOf(currentEl);
    const nextIdx =
      idx === -1 ? 0 : (idx + delta + fields.length) % fields.length;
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

  const shiftPeriod = (dir) => {
    if (periodFilter.mode === 'month') {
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
    } else {
      setPeriodFilter({ ...periodFilter, year: periodFilter.year + dir });
    }
  };

  const resetForm = (nextTab = formTab) => {
    setEditingTxId(null);
    setFormTab(nextTab);
    setTxAmount('');
    setTxConcept('');
    setTxCoveredBySavings(false);
    setTxNotes('');
    if (nextTab === 'allocation') setTxBlock('savings');
    else if (nextTab === 'expense' || nextTab === 'reimbursement') setTxBlock('needs');
  };

  const handleEditTx = (tx) => {
    setEditingTxId(tx.id);
    setTxDate(tx.date);
    setTxAmount(String(tx.amount).replace('.', ','));
    setTxConcept(tx.concept || '');
    setTxNotes(tx.notes || '');
    if (tx.kind === 'income') {
      setFormTab('income');
      setTxIncomeType(tx.incomeType || 'fixed');
    } else if (tx.kind === 'allocation') {
      setFormTab('allocation');
      setTxBlock(tx.block || 'savings');
      setTxCategoryId(tx.categoryId || '');
    } else if (tx.kind === 'reimbursement') {
      setFormTab('reimbursement');
      setTxBlock(tx.block || 'needs');
      setTxCategoryId(tx.categoryId || '');
    } else {
      setFormTab('expense');
      setTxBlock(tx.block || 'needs');
      setTxCategoryId(tx.categoryId || '');
      setTxCoveredBySavings(Boolean(tx.coveredBySavings));
    }
    setTimeout(() => {
      if (amountInputRef.current) {
        amountInputRef.current.focus();
        amountInputRef.current.select();
      }
    }, 20);
  };

  const handleSubmitTx = async (e) => {
    e.preventDefault();
    const amount = round2(parseFlexibleNumber(txAmount));
    if (!Number.isFinite(amount) || amount <= 0) {
      showToast('Introduce un importe válido mayor que 0,00 €.', 'danger');
      if (amountInputRef.current) amountInputRef.current.focus();
      return;
    }
    if (!txDate) {
      showToast('Selecciona una fecha válida.', 'danger');
      return;
    }

    const catObj = categories.find((c) => c.id === effectiveCatId);
    const payload = {
      id: editingTxId || undefined,
      date: txDate,
      kind: formTab,
      amount,
      concept:
        txConcept.trim() ||
        (formTab === 'income'
          ? txIncomeType === 'fixed'
            ? 'Ingreso fijo / Nómina'
            : 'Ingreso variable'
          : catObj
          ? catObj.name
          : 'Movimiento'),
      notes: txNotes.trim(),
      incomeType: formTab === 'income' ? txIncomeType : undefined,
      block: formTab === 'income' ? undefined : effectiveBlock,
      categoryId: formTab === 'income' ? undefined : effectiveCatId,
      coveredBySavings: formTab === 'expense' ? txCoveredBySavings : false,
    };

    const saved = await saveTransaction(payload);
    const wasNewInvestmentAllocation =
      !editingTxId && formTab === 'allocation' && effectiveBlock === 'investment';

    // Keep current tab, block, category and date for super-fast batch keyboard entry!
    setEditingTxId(null);
    setTxAmount('');
    setTxConcept('');
    setTxCoveredBySavings(false);
    setTxNotes('');

    showToast('Movimiento guardado y autoguardado en disco.', 'good');

    // Immediately return focus to Importe (€) for rapid sequential keyboard entry
    setTimeout(() => {
      if (amountInputRef.current) amountInputRef.current.focus();
    }, 10);

    if (wasNewInvestmentAllocation && onSuggestInvestmentSnapshot) {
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

  return h(
    'div',
    null,
    // Page Header & Period Filter Controls
    h(
      'div',
      { className: 'page-header' },
      h(
        'div',
        null,
        h('h1', { className: 'page-title' }, 'Control 50/30/20 — Ahorro e Inversión Separados'),
        h(
          'p',
          { className: 'page-subtitle' },
          `${periodBounds.label} · Las aportaciones a Ahorro líquido e Inversión computan en tu objetivo 50/30/20 sin inflar el gasto de consumo.`
        )
      ),
      h(
        'div',
        { className: 'toolbar-group' },
        h(
          'div',
          { className: 'segmented' },
          h(
            'button',
            {
              type: 'button',
              className: periodFilter.mode === 'month' ? 'active' : '',
              onClick: () => setPeriodFilter({ ...periodFilter, mode: 'month' }),
            },
            'Mes'
          ),
          h(
            'button',
            {
              type: 'button',
              className: periodFilter.mode === 'quarter' ? 'active' : '',
              onClick: () => setPeriodFilter({ ...periodFilter, mode: 'quarter' }),
            },
            'Trimestre'
          ),
          h(
            'button',
            {
              type: 'button',
              className: periodFilter.mode === 'year' ? 'active' : '',
              onClick: () => setPeriodFilter({ ...periodFilter, mode: 'year' }),
            },
            'Año'
          )
        ),
        h('button', { type: 'button', className: 'btn btn-sm', onClick: () => shiftPeriod(-1), title: 'Periodo anterior' }, '◀'),
        periodFilter.mode === 'month'
          ? h(
              'select',
              {
                className: 'select',
                style: { width: 'auto', padding: '6px 10px' },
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
                style: { width: 'auto', padding: '6px 10px' },
                value: periodFilter.quarter,
                onChange: (e) => setPeriodFilter({ ...periodFilter, quarter: Number(e.target.value) }),
              },
              [1, 2, 3, 4].map((q) => h('option', { key: q, value: q }, `${q}º Trimestre`))
            )
          : null,
        h(
          'select',
          {
            className: 'select',
            style: { width: 'auto', padding: '6px 10px' },
            value: periodFilter.year,
            onChange: (e) => setPeriodFilter({ ...periodFilter, year: Number(e.target.value) }),
          },
          yearsOptions.map((y) => h('option', { key: y, value: y }, y))
        ),
        h('button', { type: 'button', className: 'btn btn-sm', onClick: () => shiftPeriod(1), title: 'Periodo siguiente' }, '▶'),
        h(
          'button',
          { type: 'button', className: 'btn', onClick: () => setShowConfigModal(true) },
          '⚙ Objetivos % y Categorías'
        )
      )
    ),

    // Assisted Sync Banner from Portfolio Snapshot
    pendingSnapshotSync
      ? h(
          'div',
          { className: 'sync-banner' },
          h(
            'div',
            null,
            h('strong', null, 'Sincronización asistida con Cartera de Fondos: '),
            `Se registró una nueva aportación de `,
            h('strong', { className: 'num' }, formatEUR(pendingSnapshotSync.amount)),
            ` en el snapshot del ${formatDateES(pendingSnapshotSync.date)}. ¿Quieres anotarla automáticamente en el bloque Inversión del 50/30/20?`
          ),
          h(
            'div',
            { className: 'toolbar-group' },
            h('button', { type: 'button', className: 'btn btn-primary btn-sm', onClick: onAcceptSnapshotSync }, 'Sí, anotar en Inversión'),
            h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: onDismissSnapshotSync }, 'Omitir')
          )
        )
      : null,

    // Top 4 KPI Strip
    h(
      'div',
      { className: 'kpi-grid' },
      h(
        'div',
        { className: 'kpi-card' },
        h('div', { className: 'kpi-label' }, 'Ingresos del Periodo'),
        h('div', { className: 'kpi-value num' }, formatEUR(summary.totalIncome)),
        h('div', { className: 'kpi-meta num' }, `Fijos: ${formatEUR(summary.fixedIncome)} · Variables: ${formatEUR(summary.variableIncome)}`)
      ),
      h(
        'div',
        { className: 'kpi-card' },
        h('div', { className: 'kpi-label' }, 'Gasto Consumo Neto (50+30)'),
        h('div', { className: 'kpi-value num' }, formatEUR(summary.totalConsumption)),
        h(
          'div',
          { className: 'kpi-meta num' },
          h(
            'span',
            {
              className: `badge ${
                summary.consumptionPct <= settings.targets.needs + settings.targets.wants ? 'badge-good' : 'badge-warn'
              }`,
            },
            `${formatPct(summary.consumptionPct)} de ingresos`
          ),
          summary.reimbursementsTotal > 0
            ? h('span', null, `Reembolsos descontados: -${formatEUR(summary.reimbursementsTotal)}`)
            : null
        )
      ),
      h(
        'div',
        { className: 'kpi-card' },
        h('div', { className: 'kpi-label' }, `Ahorro + Inversión (Meta ${formatPct(summary.futureTargetPct)})`),
        h('div', { className: 'kpi-value num' }, formatEUR(summary.totalFutureBlock)),
        h(
          'div',
          { className: 'kpi-meta num' },
          h(
            'span',
            {
              className: `badge ${
                summary.totalFutureBlock >= summary.futureTargetAmount && summary.futureTargetAmount > 0
                  ? 'badge-good'
                  : 'badge-warn'
              }`,
            },
            `${formatPct(summary.futureActualPct)} logrado`
          ),
          h('span', null, `Objetivo conjunto: ${formatEUR(summary.futureTargetAmount)}`)
        )
      ),
      h(
        'div',
        { className: 'kpi-card' },
        h(
          'div',
          { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px' } },
          h('div', { className: 'kpi-label' }, 'Presupuesto Restante Total'),
          h(
            'button',
            {
              type: 'button',
              className: 'btn btn-ghost btn-sm',
              style: { padding: '2px 7px', fontSize: '11px', color: 'var(--accent)' },
              onClick: () => setShowReconcileModal(true),
              title: 'Cuadrar saldo real con tu banco / efectivo',
            },
            '✎ Cuadrar'
          )
        ),
        h(
          'div',
          { className: `kpi-value num ${liquidBalances.totalAvailable >= 0 ? 'text-good' : 'text-danger'}` },
          formatEUR(liquidBalances.totalAvailable)
        ),
        h(
          'div',
          { className: 'kpi-meta num' },
          'Para gastar: ',
          h('strong', { style: { color: 'var(--text-primary)' } }, formatEUR(liquidBalances.spendableBalance)),
          ' · Fondo emerg.: ',
          h('strong', { style: { color: 'var(--savings-color)' } }, formatEUR(liquidBalances.emergencyFund))
        )
      )
    ),

    // 4 Differentiated Blocks
    h(
      'div',
      { className: 'blocks-grid' },
      ['needs', 'wants', 'savings', 'investment'].map((bKey) => {
        const blk = summary.blocks[bKey];
        const barPct = Math.min(100, Math.round(blk.progressRatio * 100));
        const isExpanded = Boolean(expandedBlocks[bKey]);

        let statusBadge = h('span', { className: 'badge badge-neutral' }, 'Sin ingresos base');
        if (summary.totalIncome > 0) {
          if (blk.isConsumption) {
            statusBadge =
              blk.remainingEUR >= 0
                ? h('span', { className: 'badge badge-good' }, `Disponible: ${formatEUR(blk.remainingEUR)}`)
                : h('span', { className: 'badge badge-danger' }, `Excedido: ${formatEUR(Math.abs(blk.remainingEUR))}`);
          } else {
            statusBadge =
              blk.deviationEUR >= 0
                ? h('span', { className: 'badge badge-good' }, `Objetivo cumplido (${formatSignedEUR(blk.deviationEUR)})`)
                : h('span', { className: 'badge badge-warn' }, `Faltan ${formatEUR(Math.abs(blk.deviationEUR))}`);
          }
        }

        return h(
          'div',
          { key: bKey, className: 'card', style: { borderTop: `3px solid ${blk.color}` } },
          h(
            'div',
            { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px', marginBottom: '10px' } },
            h(
              'div',
              null,
              h(
                'div',
                { style: { display: 'flex', alignItems: 'center', gap: '8px' } },
                h('h3', { className: 'card-title' }, blk.label),
                h('span', { className: 'badge badge-neutral num' }, `Meta ${blk.targetPct}%`)
              ),
              h('p', { className: 'card-subtitle' }, blk.description)
            ),
            statusBadge
          ),
          h(
            'div',
            { className: 'num', style: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: '7px' } },
            h(
              'div',
              null,
              h('span', { style: { fontSize: '20px', fontWeight: '800' } }, formatEUR(blk.actualAmount)),
              h('span', { style: { color: 'var(--text-muted)', fontSize: '12.5px', marginLeft: '6px' } }, `de ${formatEUR(blk.targetAmount)}`)
            ),
            h(
              'div',
              { style: { fontSize: '12.5px', fontWeight: '700' } },
              `${formatPct(blk.actualPct)} `,
              summary.totalIncome > 0
                ? h(
                    'span',
                    {
                      className:
                        (blk.isConsumption ? blk.deviationPctPoints <= 0 : blk.deviationPctPoints >= 0)
                          ? 'text-good'
                          : 'text-danger',
                    },
                    `(${formatSignedPct(blk.deviationPctPoints).replace(' %', ' pp')})`
                  )
                : null
            )
          ),
          h(
            'div',
            { className: 'progress-track', style: { marginBottom: '10px' } },
            h('div', {
              className: 'progress-fill',
              style: {
                width: `${barPct}%`,
                background: blk.isConsumption && blk.progressRatio > 1 ? 'var(--danger)' : blk.color,
              },
            })
          ),
          h(
            'div',
            { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
            h(
              'span',
              { className: 'num', style: { fontSize: '12px', color: 'var(--text-muted)' } },
              `Desviación vs objetivo: ${formatSignedEUR(blk.deviationEUR)}`
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'btn btn-ghost btn-sm',
                onClick: () => setExpandedBlocks({ ...expandedBlocks, [bKey]: !isExpanded }),
              },
              isExpanded ? 'Ocultar subcategorías ▲' : 'Ver subcategorías ▼'
            )
          ),
          isExpanded
            ? h(
                'div',
                { style: { marginTop: '10px', paddingTop: '10px', borderTop: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column', gap: '6px' } },
                blk.subcategories.filter((s) => s.net !== 0 || s.reimbursed !== 0 || s.extraordinary !== 0).length === 0
                  ? h('div', { style: { fontSize: '12px', color: 'var(--text-muted)' } }, 'Sin movimientos registrados en este periodo.')
                  : blk.subcategories
                      .filter((s) => s.net !== 0 || s.reimbursed !== 0 || s.extraordinary !== 0)
                      .map((st) =>
                        h(
                          'div',
                          {
                            key: st.category.id,
                            className: 'num',
                            style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '12.5px' },
                          },
                          h(
                            'span',
                            { style: { display: 'inline-flex', alignItems: 'center', gap: '6px' } },
                            h('span', { className: 'legend-dot', style: { background: st.category.color } }),
                            st.category.name,
                            st.reimbursed > 0
                              ? h('span', { className: 'badge badge-good' }, `-${formatEUR(st.reimbursed)} reemb.`)
                              : null,
                            st.extraordinary > 0
                              ? h('span', { className: 'badge badge-accent' }, `${formatEUR(st.extraordinary)} c/ ahorro`)
                              : null
                          ),
                          h('strong', null, formatEUR(st.net))
                        )
                      )
              )
            : null
        );
      })
    ),

    // Bottom Workspace: Keyboard-Accelerated Registration Form + Period Movements Table
    h(
      'div',
      { className: 'two-col-layout' },
      // Left: Keyboard-Accelerated Registration Form
      h(
        'div',
        { className: 'card', ref: formCardRef },
        h(
          'div',
          { className: 'card-header', style: { marginBottom: '8px' } },
          h('h3', { className: 'card-title' }, editingTxId ? 'Editar Movimiento' : 'Nuevo Movimiento Rápido'),
          editingTxId
            ? h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => resetForm('expense') }, 'Cancelar edición')
            : null
        ),
        h(
          'div',
          { className: 'kb-hint' },
          '⌨ Teclado rápido: ',
          h('strong', null, '▲▼'),
          ' mover campo · ',
          h('strong', null, '◀▶'),
          ' cambiar opción/día · ',
          h('strong', null, 'Enter'),
          ' guardar'
        ),

        // Field 0: Type Selector (focusable & controllable with ◀/▶ and ▲/▼!)
        h(
          'div',
          {
            tabIndex: '0',
            'data-kb-field': 'true',
            className: 'segmented',
            style: { width: '100%', marginBottom: '12px', display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)' },
            onKeyDown: (e) => {
              const curIdx = FORM_TABS_ORDER.indexOf(formTab);
              if (e.key === 'ArrowRight') {
                e.preventDefault();
                resetForm(FORM_TABS_ORDER[(curIdx + 1) % FORM_TABS_ORDER.length]);
              } else if (e.key === 'ArrowLeft') {
                e.preventDefault();
                resetForm(FORM_TABS_ORDER[(curIdx - 1 + FORM_TABS_ORDER.length) % FORM_TABS_ORDER.length]);
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                moveFieldFocus(e.currentTarget, 1);
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                moveFieldFocus(e.currentTarget, -1);
              }
            },
          },
          h('button', { type: 'button', tabIndex: '-1', className: formTab === 'expense' ? 'active' : '', onClick: () => resetForm('expense') }, 'Gasto'),
          h('button', { type: 'button', tabIndex: '-1', className: formTab === 'income' ? 'active' : '', onClick: () => resetForm('income') }, 'Ingreso'),
          h('button', { type: 'button', tabIndex: '-1', className: formTab === 'allocation' ? 'active' : '', onClick: () => resetForm('allocation') }, 'Ahorro/Inv.'),
          h('button', { type: 'button', tabIndex: '-1', className: formTab === 'reimbursement' ? 'active' : '', onClick: () => resetForm('reimbursement') }, 'Reembolso')
        ),

        h(
          'form',
          { className: 'form-grid', onSubmit: handleSubmitTx },
          h(
            'div',
            { className: 'form-row' },
            // Field 1: Fecha (◀/▶ shifts -1/+1 day, ▲/▼ moves field!)
            h(
              'div',
              { className: 'field' },
              h('label', null, 'Fecha (◀ ▶ ±1 día)'),
              h('input', {
                type: 'date',
                'data-kb-field': 'true',
                className: 'input num',
                value: txDate,
                onKeyDown: (e) => {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    moveFieldFocus(e.currentTarget, 1);
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    moveFieldFocus(e.currentTarget, -1);
                  } else if (e.key === 'ArrowLeft') {
                    e.preventDefault();
                    setTxDate(shiftISODate(txDate, -1));
                  } else if (e.key === 'ArrowRight') {
                    e.preventDefault();
                    setTxDate(shiftISODate(txDate, 1));
                  }
                },
                onChange: (e) => setTxDate(e.target.value),
                required: true,
              })
            ),
            // Field 2: Importe (€)
            h(
              'div',
              { className: 'field' },
              h('label', null, 'Importe (€)'),
              h('input', {
                type: 'text',
                ref: amountInputRef,
                'data-kb-field': 'true',
                inputMode: 'decimal',
                placeholder: 'Ej: 45,90',
                className: 'input num',
                value: txAmount,
                onKeyDown: handleTextArrowKey,
                onChange: (e) => setTxAmount(e.target.value),
                required: true,
              })
            )
          ),

          formTab === 'income'
            ? h(
                'div',
                { className: 'field' },
                h('label', null, 'Tipo de Ingreso (◀ ▶ cambiar)'),
                h(
                  'select',
                  {
                    className: 'select',
                    'data-kb-field': 'true',
                    value: txIncomeType,
                    onKeyDown: (e) => {
                      if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        moveFieldFocus(e.currentTarget, 1);
                      } else if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        moveFieldFocus(e.currentTarget, -1);
                      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                        e.preventDefault();
                        setTxIncomeType(txIncomeType === 'fixed' ? 'variable' : 'fixed');
                      } else if (e.key === 'Enter') {
                        e.preventDefault();
                        handleSubmitTx(e);
                      }
                    },
                    onChange: (e) => setTxIncomeType(e.target.value),
                  },
                  h('option', { value: 'fixed' }, 'Ingreso Fijo (Nómina, pensión, renta fija)'),
                  h('option', { value: 'variable' }, 'Ingreso Variable (Bonus, extra, intereses, ventas)')
                )
              )
            : h(
                'div',
                { className: 'form-row' },
                // Field 3: Bloque (◀/▶ cycles blocks, ▲/▼ moves field!)
                h(
                  'div',
                  { className: 'field' },
                  h('label', null, formTab === 'reimbursement' ? 'Bloque (◀ ▶)' : 'Bloque 50/30/20 (◀ ▶)'),
                  h(
                    'select',
                    {
                      className: 'select',
                      'data-kb-field': 'true',
                      value: effectiveBlock,
                      onKeyDown: (e) => {
                        if (e.key === 'ArrowDown') {
                          e.preventDefault();
                          moveFieldFocus(e.currentTarget, 1);
                        } else if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          moveFieldFocus(e.currentTarget, -1);
                        } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                          e.preventDefault();
                          const bIdx = availableBlocksForTab.indexOf(effectiveBlock);
                          const step = e.key === 'ArrowRight' ? 1 : -1;
                          const nextB =
                            availableBlocksForTab[
                              (bIdx + step + availableBlocksForTab.length) % availableBlocksForTab.length
                            ];
                          setTxBlock(nextB);
                          setTxCategoryId('');
                        } else if (e.key === 'Enter') {
                          e.preventDefault();
                          handleSubmitTx(e);
                        }
                      },
                      onChange: (e) => {
                        setTxBlock(e.target.value);
                        setTxCategoryId('');
                      },
                    },
                    availableBlocksForTab.map((bk) =>
                      h('option', { key: bk, value: bk }, BLOCK_META[bk].label)
                    )
                  )
                ),
                // Field 4: Subcategoría (◀/▶ cycles subcategories, ▲/▼ moves field!)
                h(
                  'div',
                  { className: 'field' },
                  h('label', null, 'Subcategoría (◀ ▶)'),
                  h(
                    'select',
                    {
                      className: 'select',
                      'data-kb-field': 'true',
                      value: effectiveCatId,
                      onKeyDown: (e) => {
                        if (e.key === 'ArrowDown') {
                          e.preventDefault();
                          moveFieldFocus(e.currentTarget, 1);
                        } else if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          moveFieldFocus(e.currentTarget, -1);
                        } else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && blockCategories.length > 0) {
                          e.preventDefault();
                          const cIdx = blockCategories.findIndex((c) => c.id === effectiveCatId);
                          const step = e.key === 'ArrowRight' ? 1 : -1;
                          const nextC =
                            blockCategories[
                              (Math.max(0, cIdx) + step + blockCategories.length) % blockCategories.length
                            ];
                          if (nextC) setTxCategoryId(nextC.id);
                        } else if (e.key === 'Enter') {
                          e.preventDefault();
                          handleSubmitTx(e);
                        }
                      },
                      onChange: (e) => setTxCategoryId(e.target.value),
                    },
                    blockCategories.map((c) => h('option', { key: c.id, value: c.id }, c.name))
                  )
                )
              ),

          // Concepto
          h(
            'div',
            { className: 'field' },
            h('label', null, 'Concepto'),
            h('input', {
              type: 'text',
              'data-kb-field': 'true',
              className: 'input',
              placeholder:
                formTab === 'reimbursement'
                  ? 'Ej: Bizum cena amigos (resta del gasto neto)'
                  : formTab === 'allocation'
                  ? 'Ej: Aportación mensual MSCI World / Cuenta remunerada'
                  : 'Ej: Compra Mercadona / Alquiler / Nómina',
              value: txConcept,
              onKeyDown: handleTextArrowKey,
              onChange: (e) => setTxConcept(e.target.value),
            })
          ),

          formTab === 'expense'
            ? h(
                'label',
                { className: 'checkbox-row' },
                h('input', {
                  type: 'checkbox',
                  'data-kb-field': 'true',
                  checked: txCoveredBySavings,
                  onKeyDown: (e) => {
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      moveFieldFocus(e.currentTarget, 1);
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      moveFieldFocus(e.currentTarget, -1);
                    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                      e.preventDefault();
                      setTxCoveredBySavings(!txCoveredBySavings);
                    } else if (e.key === 'Enter') {
                      e.preventDefault();
                      handleSubmitTx(e);
                    }
                  },
                  onChange: (e) => setTxCoveredBySavings(e.target.checked),
                }),
                h(
                  'span',
                  null,
                  h('strong', null, 'Gasto extraordinario cubierto con Ahorro líquido (◀ ▶ marcar)'),
                  h(
                    'span',
                    { style: { display: 'block', color: 'var(--text-muted)', fontSize: '11.5px' } },
                    'Descuenta de tu colchón acumulado sin penalizar el presupuesto 50/30/20 del sueldo de este mes.'
                  )
                )
              )
            : null,

          formTab === 'reimbursement'
            ? h(
                'div',
                { className: 'alert-box alert-info', style: { marginBottom: 0 } },
                'Este reembolso restará directamente del gasto neto de la subcategoría elegida, sin inflar tus ingresos.'
              )
            : null,

          h(
            'div',
            { className: 'field' },
            h('label', null, 'Notas (opcional)'),
            h('input', {
              type: 'text',
              'data-kb-field': 'true',
              className: 'input',
              placeholder: 'Detalle adicional...',
              value: txNotes,
              onKeyDown: handleTextArrowKey,
              onChange: (e) => setTxNotes(e.target.value),
            })
          ),

          h(
            'button',
            {
              type: 'submit',
              'data-kb-field': 'true',
              className: 'btn btn-primary',
              style: { width: '100%', padding: '10px' },
              onKeyDown: (e) => {
                if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  moveFieldFocus(e.currentTarget, -1);
                } else if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  moveFieldFocus(e.currentTarget, 1);
                }
              },
            },
            editingTxId ? 'Guardar Cambios (Enter)' : '+ Registrar Movimiento (Enter)'
          )
        )
      ),

      // Right: Period Movements Table
      h(
        'div',
        { className: 'card' },
        h(
          'div',
          { className: 'card-header' },
          h(
            'div',
            null,
            h('h3', { className: 'card-title' }, `Movimientos de ${periodBounds.label}`),
            h('p', { className: 'card-subtitle' }, `${filteredPeriodTxs.length} registros mostrados · Autoguardados`)
          ),
          h(
            'div',
            { className: 'toolbar-group' },
            h('input', {
              type: 'text',
              className: 'input',
              style: { width: '175px', padding: '6px 10px', fontSize: '12.5px' },
              placeholder: 'Buscar concepto...',
              value: searchQuery,
              onChange: (e) => setSearchQuery(e.target.value),
            }),
            h(
              'select',
              {
                className: 'select',
                style: { width: 'auto', padding: '6px 10px', fontSize: '12.5px' },
                value: listFilter,
                onChange: (e) => setListFilter(e.target.value),
              },
              h('option', { value: 'ALL' }, 'Todos los bloques'),
              h('option', { value: 'income' }, 'Ingresos'),
              h('option', { value: 'needs' }, 'Necesidades'),
              h('option', { value: 'wants' }, 'No necesidades / Deseos'),
              h('option', { value: 'savings' }, 'Ahorro líquido'),
              h('option', { value: 'investment' }, 'Inversión'),
              h('option', { value: 'reimbursement' }, 'Reembolsos')
            )
          )
        ),

        filteredPeriodTxs.length === 0
          ? h('div', { className: 'empty-state' }, 'No hay movimientos en este periodo con el filtro seleccionado.')
          : h(
              'div',
              { className: 'table-wrap' },
              h(
                'table',
                { className: 'data-table' },
                h(
                  'thead',
                  null,
                  h(
                    'tr',
                    null,
                    h('th', null, 'Fecha'),
                    h('th', null, 'Concepto'),
                    h('th', null, 'Bloque / Subcategoría'),
                    h('th', { className: 'text-right' }, 'Importe'),
                    h('th', { className: 'text-right' }, 'Acciones')
                  )
                ),
                h(
                  'tbody',
                  null,
                  filteredPeriodTxs.map((tx) => {
                    const cat = categories.find((c) => c.id === tx.categoryId);
                    const bMeta = tx.block ? BLOCK_META[tx.block] : null;
                    let badgeClass = 'badge-neutral';
                    let typeLabel = '';
                    let amountPrefix = '-';
                    let amountClass = '';

                    if (tx.kind === 'income') {
                      badgeClass = 'badge-good';
                      typeLabel = tx.incomeType === 'variable' ? 'Ingreso variable' : 'Ingreso fijo';
                      amountPrefix = '+';
                      amountClass = 'text-good';
                    } else if (tx.kind === 'reimbursement') {
                      badgeClass = 'badge-good';
                      typeLabel = `Reembolso · ${cat ? cat.name : ''}`;
                      amountPrefix = '+';
                      amountClass = 'text-good';
                    } else if (tx.kind === 'allocation') {
                      badgeClass = 'badge-accent';
                      typeLabel = `${bMeta ? bMeta.shortLabel : ''} · ${cat ? cat.name : ''}`;
                      amountPrefix = '';
                    } else {
                      badgeClass = tx.block === 'needs' ? 'badge-neutral' : 'badge-warn';
                      typeLabel = `${bMeta ? bMeta.shortLabel : ''} · ${cat ? cat.name : ''}`;
                    }

                    return h(
                      'tr',
                      { key: tx.id },
                      h('td', { className: 'num', style: { whiteSpace: 'nowrap' } }, formatDateES(tx.date)),
                      h(
                        'td',
                        null,
                        h('div', { style: { fontWeight: '600' } }, tx.concept),
                        tx.coveredBySavings
                          ? h('span', { className: 'badge badge-accent', style: { marginTop: '2px' } }, 'Cubierto c/ Ahorro líquido')
                          : null,
                        tx.notes ? h('div', { style: { fontSize: '11.5px', color: 'var(--text-muted)' } }, tx.notes) : null
                      ),
                      h('td', null, h('span', { className: `badge ${badgeClass}` }, typeLabel)),
                      h(
                        'td',
                        { className: `text-right num ${amountClass}`, style: { fontWeight: '700', whiteSpace: 'nowrap' } },
                        `${amountPrefix}${formatEUR(tx.amount)}`
                      ),
                      h(
                        'td',
                        { className: 'text-right', style: { whiteSpace: 'nowrap' } },
                        h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => handleEditTx(tx) }, 'Editar'),
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'btn btn-ghost btn-sm text-danger',
                            onClick: async () => {
                              await deleteTransaction(tx.id);
                              showToast('Movimiento eliminado y autoguardado.', 'good');
                            },
                          },
                          '✕'
                        )
                      )
                    );
                  })
                )
              )
            )
      )
    ),

    showConfigModal
      ? h(TargetsAndCategoriesModal, {
          settings,
          categories,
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
    showToast(`Presupuesto cuadrado a ${formatEUR(targetTotal)} y autoguardado.`, 'good');
    onClose();
  };

  return h(
    'div',
    { className: 'modal-backdrop', onClick: (e) => e.target === e.currentTarget && onClose() },
    h(
      'div',
      { className: 'modal-panel', style: { maxWidth: '480px' } },
      h(
        'div',
        { className: 'modal-header' },
        h('h3', { className: 'card-title' }, 'Cuadrar Presupuesto Total Disponible'),
        h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: onClose }, '✕')
      ),
      h(
        'form',
        { onSubmit: handleSaveReconcile },
        h(
          'div',
          { className: 'modal-body' },
          h(
            'p',
            { style: { margin: '0 0 14px', fontSize: '13px', color: 'var(--text-secondary)' } },
            'Indica tu dinero real disponible hoy (sumando lo que puedes gastar + tu fondo de emergencia). A partir de este cuadre, cada nuevo ingreso o gasto lo irá actualizando automáticamente al céntimo.'
          ),
          h(
            'div',
            { className: 'form-grid' },
            h(
              'div',
              { className: 'field' },
              h('label', null, 'Presupuesto Restante Total Real (€) — Gasto + Fondo emergencia'),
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
              h('label', null, 'De ese total, ¿cuánto es tu Fondo de Emergencia / Colchón (€)?'),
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
                  padding: '11px 14px',
                  borderRadius: '8px',
                  background: 'var(--bg-elevated)',
                  border: '1px solid var(--border-color)',
                  fontSize: '13px',
                },
              },
              'Resultado → ',
              'Disponible para gastar: ',
              h('strong', { className: previewSpendable >= 0 ? 'text-good' : 'text-danger' }, formatEUR(previewSpendable)),
              ' + Fondo emergencia: ',
              h('strong', null, formatEUR(targetEmerg)),
              ' = ',
              h('strong', null, formatEUR(targetTotal))
            )
          )
        ),
        h(
          'div',
          { className: 'modal-footer' },
          h('button', { type: 'button', className: 'btn', onClick: onClose }, 'Cancelar'),
          h('button', { type: 'submit', className: 'btn btn-primary' }, 'Guardar Cuadre')
        )
      )
    )
  );
}

function TargetsAndCategoriesModal({ settings, categories, onClose, showToast }) {
  const [needs, setNeeds] = useState(String(settings.targets.needs));
  const [wants, setWants] = useState(String(settings.targets.wants));
  const [savings, setSavings] = useState(String(settings.targets.savings));
  const [investment, setInvestment] = useState(String(settings.targets.investment));
  const [initialCushion, setInitialCushion] = useState(
    String(settings.initialLiquidSavings || 0).replace('.', ',')
  );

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
      showToast(`Los 4 porcentajes deben sumar exactamente 100% (actual: ${formatPct(sumPct)}).`, 'danger');
      return;
    }
    await saveSetting('targets', {
      needs: nVal,
      wants: wVal,
      savings: sVal,
      investment: iVal,
    });
    const initBal = round2(parseFlexibleNumber(initialCushion) || 0);
    await saveSetting('initialLiquidSavings', initBal);
    showToast('Objetivos 50/30/20 actualizados y autoguardados.', 'good');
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
    showToast('Subcategoría creada y autoguardada.', 'good');
  };

  return h(
    'div',
    { className: 'modal-backdrop', onClick: (e) => e.target === e.currentTarget && onClose() },
    h(
      'div',
      { className: 'modal-panel' },
      h(
        'div',
        { className: 'modal-header' },
        h('h3', { className: 'card-title' }, 'Configurar Objetivos 50/30/20 y Subcategorías'),
        h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: onClose }, '✕')
      ),
      h(
        'div',
        { className: 'modal-body' },
        h('h4', { style: { margin: '0 0 10px', fontSize: '13.5px' } }, '1. Porcentajes Objetivo por Bloque (deben sumar 100%)'),
        h(
          'div',
          { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))', gap: '10px', marginBottom: '10px' } },
          h('div', { className: 'field' }, h('label', null, 'Necesidades (%)'), h('input', { type: 'text', className: 'input num', value: needs, onChange: (e) => setNeeds(e.target.value) })),
          h('div', { className: 'field' }, h('label', null, 'No necesidades (%)'), h('input', { type: 'text', className: 'input num', value: wants, onChange: (e) => setWants(e.target.value) })),
          h('div', { className: 'field' }, h('label', null, 'Ahorro líquido (%)'), h('input', { type: 'text', className: 'input num', value: savings, onChange: (e) => setSavings(e.target.value) })),
          h('div', { className: 'field' }, h('label', null, 'Inversión (%)'), h('input', { type: 'text', className: 'input num', value: investment, onChange: (e) => setInvestment(e.target.value) }))
        ),
        h(
          'div',
          { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', fontSize: '12.5px' } },
          h('span', null, `Bloque futuro conjunto (Ahorro + Inversión): `, h('strong', { className: 'num' }, formatPct(sVal + iVal))),
          h('span', { className: `badge num ${Math.abs(sumPct - 100) < 0.01 ? 'badge-good' : 'badge-danger'}` }, `Suma total: ${formatPct(sumPct)}`)
        ),
        h(
          'div',
          { className: 'field', style: { marginBottom: '20px', maxWidth: '320px' } },
          h('label', null, 'Saldo inicial de Colchón / Ahorro líquido previo (€)'),
          h('input', { type: 'text', className: 'input num', value: initialCushion, onChange: (e) => setInitialCushion(e.target.value) })
        ),
        h('hr', { style: { border: 'none', borderTop: '1px solid var(--border-color)', margin: '16px 0' } }),
        h('h4', { style: { margin: '0 0 10px', fontSize: '13.5px' } }, '2. Subcategorías Personalizables'),
        h(
          'form',
          { onSubmit: handleAddCategory, style: { display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '14px' } },
          h('input', {
            type: 'text',
            className: 'input',
            style: { flex: '1 1 180px' },
            placeholder: 'Nueva subcategoría (ej. Mascotas, Gimnasio...)',
            value: newCatName,
            onChange: (e) => setNewCatName(e.target.value),
          }),
          h(
            'select',
            { className: 'select', style: { width: '185px' }, value: newCatBlock, onChange: (e) => setNewCatBlock(e.target.value) },
            Object.values(BLOCK_META).map((b) => h('option', { key: b.key, value: b.key }, b.label))
          ),
          h('input', {
            type: 'color',
            value: newCatColor,
            onChange: (e) => setNewCatColor(e.target.value),
            style: { width: '42px', height: '36px', padding: '2px', border: '1px solid var(--border-strong)', borderRadius: '6px', background: 'transparent', cursor: 'pointer' },
          }),
          h('button', { type: 'submit', className: 'btn btn-good' }, '+ Añadir')
        ),
        h(
          'div',
          { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px' } },
          Object.values(BLOCK_META).map((b) =>
            h(
              'div',
              { key: b.key, style: { background: 'var(--bg-elevated)', padding: '10px 12px', borderRadius: '8px', border: '1px solid var(--border-color)' } },
              h('div', { style: { fontWeight: '700', fontSize: '12.5px', color: b.color, marginBottom: '8px' } }, b.label),
              categories
                .filter((c) => c.block === b.key)
                .map((c) =>
                  h(
                    'div',
                    { key: c.id, style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 0', fontSize: '12.5px' } },
                    h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: '6px' } }, h('span', { className: 'legend-dot', style: { background: c.color } }), c.name),
                    h('button', { type: 'button', className: 'btn btn-ghost btn-sm text-danger', style: { padding: '2px 6px' }, onClick: () => deleteCategory(c.id) }, '✕')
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
        h('button', { type: 'button', className: 'btn btn-primary', onClick: handleSaveTargets }, 'Guardar Configuración')
      )
    )
  );
}
