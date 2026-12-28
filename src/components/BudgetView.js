// Module A: Control de Gastos con Regla 50/30/20 (4 Bloques Separados) — Diseño Limpio Estilo BBVA
// Includes: Posición Global (Patrimonio Neto + Meta Fondo Emergencia + Ritmo €/día),
// 1-Tap Quick Shortcuts, Concept Memory Autocomplete, 1-Click Recurring Templates,
// Subcategory Monthly Limits, Desktop Keyboard Arrow Navigation, and iPhone FAB + Bottom-Sheet.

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
  uid,
} from '../domain/formatters.js';
import {
  BLOCK_META,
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

const FORM_TABS_ORDER = ['expense', 'income', 'allocation', 'reimbursement'];

function shiftISODate(iso, deltaDays) {
  const [y, m, d] = String(iso).split('-').map(Number);
  const dt = new Date(y || 2026, (m || 1) - 1, (d || 1) + deltaDays);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

function isMobileViewport() {
  return typeof window !== 'undefined' && window.innerWidth <= 760;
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
  const { settings, categories, transactions, snapshots, snapshotItems } = state;
  const desktopFormRef = useRef(null);
  const mobileFormRef = useRef(null);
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
  const [editingShortcuts, setEditingShortcuts] = useState(false);

  // Filters & Modals
  const [listFilter, setListFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [showConfigModal, setShowConfigModal] = useState(false);
  const [showReconcileModal, setShowReconcileModal] = useState(false);
  const [showRecurringModal, setShowRecurringModal] = useState(false);
  const [showMobileFormModal, setShowMobileFormModal] = useState(false);
  const [expandedBlocks, setExpandedBlocks] = useState({
    needs: true,
    wants: true,
    savings: false,
    investment: false,
  });

  // Compute latest portfolio valuation for Global Net Worth (Patrimonio Neto)
  const latestPortfolioTotal = useMemo(() => {
    if (!snapshots || snapshots.length === 0) return 0;
    const latestSnap = snapshots[snapshots.length - 1];
    let sum = 0;
    for (const it of snapshotItems || []) {
      if (it.snapshotId === latestSnap.id) sum += Number(it.total) || 0;
    }
    return round2(sum);
  }, [snapshots, snapshotItems]);

  const periodBounds = useMemo(() => getPeriodBounds(periodFilter), [periodFilter]);
  const summary = useMemo(
    () => compute503020Summary(transactions, categories, settings.targets, periodBounds),
    [transactions, categories, settings.targets, periodBounds]
  );

  const globalPos = useMemo(
    () => computeGlobalPosition(transactions, categories, settings, latestPortfolioTotal),
    [transactions, categories, settings, latestPortfolioTotal]
  );

  const liquidBalances = globalPos.liquid;

  const conceptMemory = useMemo(() => buildConceptMemory(transactions), [transactions]);

  const quickShortcuts = Array.isArray(settings.quickShortcuts)
    ? settings.quickShortcuts
    : DEFAULT_SETTINGS.quickShortcuts;

  const recurringTemplates = Array.isArray(settings.recurringTemplates)
    ? settings.recurringTemplates
    : DEFAULT_SETTINGS.recurringTemplates;

  // Count how many recurring templates are still pending in the currently viewed month
  const activeMonthYM = `${periodFilter.year}-${String(periodFilter.month).padStart(2, '0')}`;
  const pendingRecurringCount = useMemo(() => {
    if (recurringTemplates.length === 0) return 0;
    const monthTxs = transactions.filter((t) => t.date && t.date.startsWith(activeMonthYM));
    return recurringTemplates.filter((tpl) => {
      const norm = (tpl.concept || '').trim().toLowerCase();
      return !monthTxs.some(
        (tx) => tx.kind === tpl.kind && (tx.concept || '').trim().toLowerCase() === norm
      );
    }).length;
  }, [recurringTemplates, transactions, activeMonthYM]);

  const availableBlocksForTab =
    formTab === 'allocation' ? ['savings', 'investment'] : ['needs', 'wants'];
  const effectiveBlock = availableBlocksForTab.includes(txBlock) ? txBlock : availableBlocksForTab[0];
  const blockCategories = categories.filter((c) => c.block === effectiveBlock && c.active !== false);
  const effectiveCatId = blockCategories.some((c) => c.id === txCategoryId)
    ? txCategoryId
    : blockCategories[0]
    ? blockCategories[0].id
    : '';

  const getActiveFormContainer = () =>
    showMobileFormModal && mobileFormRef.current ? mobileFormRef.current : desktopFormRef.current;

  const moveFieldFocus = (currentEl, delta) => {
    const container = getActiveFormContainer();
    if (!container) return;
    const fields = Array.from(container.querySelectorAll('[data-kb-field="true"]'));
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

  const applyQuickShortcut = (sc) => {
    const kind = sc.kind || 'expense';
    setEditingTxId(null);
    setFormTab(kind);
    if (sc.block) setTxBlock(sc.block);
    if (sc.categoryId) setTxCategoryId(sc.categoryId);
    if (sc.incomeType) setTxIncomeType(sc.incomeType);
    setTxConcept(sc.concept || '');
    if (sc.defaultAmount) {
      setTxAmount(String(sc.defaultAmount).replace('.', ','));
    }
    setTimeout(() => {
      if (amountInputRef.current) {
        amountInputRef.current.focus();
        amountInputRef.current.select();
      }
    }, 20);
  };

  const handleSaveCurrentAsShortcut = async () => {
    const cleanConcept = txConcept.trim();
    if (!cleanConcept) {
      showToast('Escribe primero un Concepto para guardarlo como atajo rápido.', 'warn');
      return;
    }
    const parsedAmt = parseFlexibleNumber(txAmount);
    const newChip = {
      id: uid('qs'),
      label: cleanConcept.length > 16 ? cleanConcept.slice(0, 16) : cleanConcept,
      kind: formTab,
      block: formTab === 'income' ? undefined : effectiveBlock,
      categoryId: formTab === 'income' ? undefined : effectiveCatId,
      incomeType: formTab === 'income' ? txIncomeType : undefined,
      concept: cleanConcept,
      defaultAmount: Number.isFinite(parsedAmt) && parsedAmt > 0 ? round2(parsedAmt) : '',
    };
    await saveSetting('quickShortcuts', [...quickShortcuts, newChip]);
    showToast(`Atajo "${newChip.label}" añadido.`, 'good');
  };

  const handleDeleteShortcut = async (id) => {
    await saveSetting(
      'quickShortcuts',
      quickShortcuts.filter((s) => s.id !== id)
    );
  };

  const handleConceptChange = (val) => {
    setTxConcept(val);
    if (editingTxId) return;
    const match = conceptMemory.byNormConcept.get(val.trim().toLowerCase());
    if (match) {
      if (match.kind === formTab) {
        if (formTab === 'income' && match.incomeType) {
          setTxIncomeType(match.incomeType);
        } else if (match.block && availableBlocksForTab.includes(match.block)) {
          setTxBlock(match.block);
          if (match.categoryId) setTxCategoryId(match.categoryId);
        }
      } else if (
        formTab === 'expense' &&
        match.block &&
        availableBlocksForTab.includes(match.block)
      ) {
        setTxBlock(match.block);
        if (match.categoryId) setTxCategoryId(match.categoryId);
      }
    }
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
    if (isMobileViewport()) {
      setShowMobileFormModal(true);
    }
    setTimeout(() => {
      if (amountInputRef.current) {
        amountInputRef.current.focus();
        amountInputRef.current.select();
      }
    }, 30);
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

    setEditingTxId(null);
    setTxAmount('');
    setTxConcept('');
    setTxCoveredBySavings(false);
    setTxNotes('');

    if (showMobileFormModal) {
      setShowMobileFormModal(false);
    } else {
      setTimeout(() => {
        if (amountInputRef.current) amountInputRef.current.focus();
      }, 15);
    }

    showToast('Movimiento guardado.', 'good');

    if (wasNewInvestmentAllocation && onSuggestInvestmentSnapshot) {
      onSuggestInvestmentSnapshot({
        transactionId: saved.id,
        date: saved.date,
        amount: saved.amount,
        concept: saved.concept,
      });
    }
  };

  const renderMovementFormBody = () =>
    h(
      'div',
      null,
      // 2A: 1-Tap Quick Shortcuts Bar
      h(
        'div',
        { className: 'quick-chips' },
        quickShortcuts.map((sc) =>
          editingShortcuts
            ? h(
                'button',
                {
                  key: sc.id,
                  type: 'button',
                  className: 'chip-btn',
                  style: { borderColor: 'var(--danger)', color: 'var(--danger)' },
                  onClick: () => handleDeleteShortcut(sc.id),
                  title: 'Eliminar atajo',
                },
                `✕ ${sc.label}`
              )
            : h(
                'button',
                {
                  key: sc.id,
                  type: 'button',
                  className: 'chip-btn',
                  onClick: () => applyQuickShortcut(sc),
                },
                sc.label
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
                style: { opacity: 0.75, padding: '5px 8px' },
                onClick: () => setEditingShortcuts(!editingShortcuts),
                title: editingShortcuts ? 'Terminar edición de atajos' : 'Borrar atajos',
              },
              editingShortcuts ? '✓ Listo' : '✎'
            )
          : null
      ),

      h(
        'div',
        { className: 'kb-hint' },
        '⌨ Teclado: ',
        h('strong', null, '▲▼'),
        ' campo · ',
        h('strong', null, '◀▶'),
        ' opción/día · ',
        h('strong', null, 'Enter'),
        ' guardar'
      ),

      // Type Selector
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
          h(
            'div',
            { className: 'field' },
            h('label', null, 'Importe (€)'),
            h('input', {
              type: 'text',
              ref: amountInputRef,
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
          )
        ),

        // Concepto with Smart Autocomplete Memory (placed right after Amount for super fast entry)
        h(
          'div',
          { className: 'field' },
          h('label', null, 'Concepto (autocompleta categoría si ya lo usaste)'),
          h('input', {
            type: 'text',
            list: 'concept-memory-datalist',
            'data-kb-field': 'true',
            className: 'input',
            placeholder:
              formTab === 'reimbursement'
                ? 'Ej: Bizum cena amigos'
                : formTab === 'allocation'
                ? 'Ej: Aportación fondos / Cuenta remunerada'
                : 'Ej: Mercadona, Gasolina, Desayuno...',
            value: txConcept,
            onKeyDown: handleTextArrowKey,
            onChange: (e) => handleConceptChange(e.target.value),
          })
        ),

        formTab === 'income'
          ? h(
              'div',
              { className: 'field' },
              h('label', null, 'Tipo de Ingreso'),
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
                h('option', { value: 'fixed' }, 'Ingreso Fijo (Nómina, renta fija)'),
                h('option', { value: 'variable' }, 'Ingreso Variable (Extra, bonus, ventas)')
              )
            )
          : h(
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
                    h('option', { key: bk, value: bk }, BLOCK_META[bk].shortLabel)
                  )
                )
              ),
              h(
                'div',
                { className: 'field' },
                h('label', null, 'Subcategoría'),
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
                h('strong', null, 'Cubrir con Fondo de Emergencia'),
                h(
                  'span',
                  { style: { display: 'block', color: 'var(--text-muted)', fontSize: '11px' } },
                  'Gasto extraordinario que no penaliza el 50/30/20 del mes.'
                )
              )
            )
          : null,

        formTab === 'reimbursement'
          ? h(
              'div',
              { className: 'alert-box alert-info', style: { marginBottom: 0 } },
              'Resta directamente del gasto neto de la subcategoría sin inflar tus ingresos.'
            )
          : null,

        h(
          'div',
          { className: 'field' },
          h('label', null, 'Nota (opcional)'),
          h('input', {
            type: 'text',
            'data-kb-field': 'true',
            className: 'input',
            placeholder: 'Detalle opcional...',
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
            style: { width: '100%', padding: '11px' },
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
          editingTxId ? 'Guardar Cambios' : '+ Registrar Movimiento'
        )
      )
    );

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
    // Shared Datalist for Concept Memory Autocomplete
    h(
      'datalist',
      { id: 'concept-memory-datalist' },
      conceptMemory.conceptsList.map((c) => h('option', { key: c, value: c }))
    ),

    // 1A + 3A: BBVA "Posición Global" Hero Card
    h(
      'section',
      { className: 'hero-banner num' },
      h(
        'div',
        { className: 'hero-grid' },
        // Global Net Worth
        h(
          'div',
          null,
          h('div', { className: 'hero-label' }, 'Patrimonio Neto Total'),
          h('div', { className: 'hero-val' }, formatEUR(globalPos.netWorth)),
          h(
            'div',
            { className: 'hero-sub' },
            `Liquidez ${formatEUR(liquidBalances.totalAvailable)} · Fondos ${formatEUR(globalPos.portfolioValue)}`
          )
        ),
        // Total Available & Spendable Balance
        h(
          'div',
          null,
          h(
            'div',
            { style: { display: 'flex', alignItems: 'center', gap: '8px' } },
            h('div', { className: 'hero-label', style: { margin: 0 } }, 'Presupuesto Disponible'),
            h(
              'button',
              {
                type: 'button',
                onClick: () => setShowReconcileModal(true),
                style: {
                  border: '1px solid rgba(255,255,255,0.28)',
                  background: 'rgba(255,255,255,0.1)',
                  color: '#ffffff',
                  borderRadius: '999px',
                  padding: '1px 8px',
                  fontSize: '11px',
                  fontWeight: '600',
                  cursor: 'pointer',
                },
              },
              '✎ Cuadrar'
            )
          ),
          h('div', { className: 'hero-val', style: { fontSize: '23px' } }, formatEUR(liquidBalances.totalAvailable)),
          h(
            'div',
            { className: 'hero-sub' },
            'Para gastar: ',
            h('strong', { style: { color: '#2dcccd' } }, formatEUR(liquidBalances.spendableBalance)),
            ` · Ritmo: ${formatEUR(globalPos.dailyPaceEUR)}/día`
          )
        ),
        // Emergency Fund Goal Bar & Months Covered
        h(
          'div',
          null,
          h(
            'div',
            { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '8px' } },
            h('div', { className: 'hero-label', style: { margin: 0 } }, 'Fondo de Emergencia'),
            h(
              'span',
              { style: { fontSize: '12px', fontWeight: '700', color: '#2dcccd' } },
              `${formatPct(globalPos.emergencyGoalPct)}`
            )
          ),
          h(
            'div',
            { style: { fontSize: '17px', fontWeight: '800', marginTop: '2px' } },
            `${formatEUR(liquidBalances.emergencyFund)} `,
            h(
              'span',
              { style: { fontSize: '12.5px', fontWeight: '500', color: 'rgba(255,255,255,0.72)' } },
              `/ ${formatEUR(globalPos.emergencyGoal)}`
            )
          ),
          h(
            'div',
            { className: 'hero-bar-track' },
            h('div', { className: 'hero-bar-fill', style: { width: `${globalPos.emergencyGoalPct}%` } })
          ),
          h(
            'div',
            { className: 'hero-sub' },
            globalPos.emergencyMonthsCovered !== null
              ? `Cubre ${globalPos.emergencyMonthsCovered.toLocaleString('es-ES', {
                  minimumFractionDigits: 1,
                  maximumFractionDigits: 1,
                })} meses de gastos básicos`
              : `Meta editable en Ajustes`
          )
        )
      )
    ),

    // Clean BBVA Header & Period Controls
    h(
      'div',
      { className: 'page-header' },
      h(
        'div',
        null,
        h('h1', { className: 'page-title' }, 'Presupuesto 50/30/20'),
        h('p', { className: 'page-subtitle' }, periodBounds.label)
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
        h('button', { type: 'button', className: 'btn btn-sm', onClick: () => shiftPeriod(-1), title: 'Anterior' }, '◀'),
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
              [1, 2, 3, 4].map((q) => h('option', { key: q, value: q }, `${q}º Trim.`))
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
        h('button', { type: 'button', className: 'btn btn-sm', onClick: () => shiftPeriod(1), title: 'Siguiente' }, '▶'),
        h(
          'button',
          { type: 'button', className: 'btn', onClick: () => setShowRecurringModal(true) },
          '↻ Fijos',
          pendingRecurringCount > 0
            ? h('span', { className: 'badge badge-accent num' }, String(pendingRecurringCount))
            : null
        ),
        h(
          'button',
          { type: 'button', className: 'btn', onClick: () => setShowConfigModal(true) },
          '⚙ Ajustes'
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
            h('strong', null, 'Cartera sincronizada: '),
            `Nueva aportación de `,
            h('strong', { className: 'num' }, formatEUR(pendingSnapshotSync.amount)),
            ` el ${formatDateES(pendingSnapshotSync.date)}. ¿Anotar en Inversión del 50/30/20?`
          ),
          h(
            'div',
            { className: 'toolbar-group' },
            h('button', { type: 'button', className: 'btn btn-primary btn-sm', onClick: onAcceptSnapshotSync }, 'Sí, anotar'),
            h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: onDismissSnapshotSync }, 'Omitir')
          )
        )
      : null,

    // Clean 4-Card Period KPI Strip (Symmetric 2x2 on iPhone)
    h(
      'div',
      { className: 'kpi-grid' },
      h(
        'div',
        { className: 'kpi-card' },
        h('div', { className: 'kpi-label' }, 'Ingresos'),
        h('div', { className: 'kpi-value num' }, formatEUR(summary.totalIncome)),
        h('div', { className: 'kpi-meta num' }, `Fijos ${formatEUR(summary.fixedIncome)}`)
      ),
      h(
        'div',
        { className: 'kpi-card' },
        h('div', { className: 'kpi-label' }, 'Consumo (50+30)'),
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
            `${formatPct(summary.consumptionPct)}`
          ),
          summary.reimbursementsTotal > 0 ? h('span', null, `-${formatEUR(summary.reimbursementsTotal)} reemb.`) : null
        )
      ),
      h(
        'div',
        { className: 'kpi-card' },
        h('div', { className: 'kpi-label' }, `Ahorro + Inv. (${summary.futureTargetPct}%)`),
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
            `${formatPct(summary.futureActualPct)}`
          ),
          h('span', null, `Meta ${formatEUR(summary.futureTargetAmount)}`)
        )
      ),
      h(
        'div',
        { className: 'kpi-card' },
        h('div', { className: 'kpi-label' }, 'Ritmo Diario Hoy'),
        h(
          'div',
          { className: `kpi-value num ${liquidBalances.spendableBalance >= 0 ? 'text-good' : 'text-danger'}` },
          `${formatEUR(globalPos.dailyPaceEUR)}/d`
        ),
        h('div', { className: 'kpi-meta num' }, `${globalPos.daysRemainingInMonth} días hasta fin de mes`)
      )
    ),

    // 4 Differentiated Blocks (Clean BBVA Cards)
    h(
      'div',
      { className: 'blocks-grid' },
      ['needs', 'wants', 'savings', 'investment'].map((bKey) => {
        const blk = summary.blocks[bKey];
        const barPct = Math.min(100, Math.round(blk.progressRatio * 100));
        const isExpanded = Boolean(expandedBlocks[bKey]);

        let statusBadge = h('span', { className: 'badge badge-neutral' }, `Meta ${blk.targetPct}%`);
        if (summary.totalIncome > 0) {
          if (blk.isConsumption) {
            statusBadge =
              blk.remainingEUR >= 0
                ? h('span', { className: 'badge badge-good' }, `Quedan ${formatEUR(blk.remainingEUR)}`)
                : h('span', { className: 'badge badge-danger' }, `+${formatEUR(Math.abs(blk.remainingEUR))} s/ meta`);
          } else {
            statusBadge =
              blk.deviationEUR >= 0
                ? h('span', { className: 'badge badge-good' }, `Cumplido (${formatSignedEUR(blk.deviationEUR)})`)
                : h('span', { className: 'badge badge-warn' }, `Faltan ${formatEUR(Math.abs(blk.deviationEUR))}`);
          }
        }

        const activeSubs = blk.subcategories.filter(
          (s) => s.net !== 0 || s.reimbursed !== 0 || s.extraordinary !== 0 || s.effectiveLimit
        );

        return h(
          'div',
          { key: bKey, className: 'card', style: { borderTop: `3px solid ${blk.color}` } },
          h(
            'div',
            { style: { display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '10px' } },
            h(
              'div',
              { style: { display: 'flex', alignItems: 'center', gap: '7px' } },
              h('h3', { className: 'card-title' }, blk.shortLabel),
              h('span', { className: 'badge badge-neutral num' }, `${blk.targetPct}%`)
            ),
            statusBadge
          ),
          h(
            'div',
            { className: 'num', style: { display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline', gap: '6px', marginBottom: '8px' } },
            h(
              'div',
              null,
              h('span', { style: { fontSize: '20px', fontWeight: '800' } }, formatEUR(blk.actualAmount)),
              summary.totalIncome > 0
                ? h('span', { style: { color: 'var(--text-muted)', fontSize: '12px', marginLeft: '6px' } }, `/ ${formatEUR(blk.targetAmount)}`)
                : null
            ),
            h(
              'div',
              { style: { fontSize: '12.5px', fontWeight: '700' } },
              formatPct(blk.actualPct),
              summary.totalIncome > 0
                ? h(
                    'span',
                    {
                      style: { marginLeft: '4px' },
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
            { className: 'progress-track', style: { marginBottom: '9px' } },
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
              { className: 'num', style: { fontSize: '11.5px', color: 'var(--text-muted)' } },
              `Desviación: ${formatSignedEUR(blk.deviationEUR)}`
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'btn btn-ghost btn-sm',
                style: { padding: '3px 7px' },
                onClick: () => setExpandedBlocks({ ...expandedBlocks, [bKey]: !isExpanded }),
              },
              isExpanded ? 'Ocultar ▲' : 'Detalle ▼'
            )
          ),
          isExpanded
            ? h(
                'div',
                { style: { marginTop: '10px', paddingTop: '10px', borderTop: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column', gap: '8px' } },
                activeSubs.length === 0
                  ? h('div', { style: { fontSize: '12px', color: 'var(--text-muted)' } }, 'Sin movimientos en este periodo.')
                  : activeSubs.map((st) =>
                      h(
                        'div',
                        { key: st.category.id, className: 'num' },
                        h(
                          'div',
                          { style: { display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '6px', fontSize: '12.5px' } },
                          h(
                            'span',
                            { style: { display: 'inline-flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px', minWidth: 0 } },
                            h('span', { className: 'legend-dot', style: { background: st.category.color, flexShrink: 0 } }),
                            st.category.name,
                            st.limitStatus === 'over'
                              ? h('span', { className: 'badge badge-danger' }, `Tope ${formatEUR(st.effectiveLimit)} superado`)
                              : st.limitStatus === 'warn'
                              ? h('span', { className: 'badge badge-warn' }, `${Math.round(st.limitPct)}% de tope`)
                              : null,
                            st.reimbursed > 0
                              ? h('span', { className: 'badge badge-good' }, `-${formatEUR(st.reimbursed)}`)
                              : null,
                            st.extraordinary > 0
                              ? h('span', { className: 'badge badge-accent' }, `${formatEUR(st.extraordinary)} c/ ahorro`)
                              : null
                          ),
                          h(
                            'span',
                            null,
                            h('strong', null, formatEUR(st.net)),
                            st.effectiveLimit
                              ? h('span', { style: { fontSize: '11px', color: 'var(--text-muted)', marginLeft: '4px' } }, `/ ${formatEUR(st.effectiveLimit)}`)
                              : null
                          )
                        ),
                        st.effectiveLimit
                          ? h(
                              'div',
                              { className: 'progress-track', style: { height: '4px', marginTop: '4px' } },
                              h('div', {
                                className: 'progress-fill',
                                style: {
                                  width: `${Math.min(100, Math.max(0, st.limitPct || 0))}%`,
                                  background:
                                    st.limitStatus === 'over'
                                      ? 'var(--danger)'
                                      : st.limitStatus === 'warn'
                                      ? 'var(--warn)'
                                      : st.category.color,
                                },
                              })
                            )
                          : null
                      )
                    )
              )
            : null
        );
      })
    ),

    // Bottom Workspace: Desktop Inline Form (hidden on iPhone <= 760px) + Period Movements List
    h(
      'div',
      { className: 'two-col-layout' },
      // Desktop Left Column Form
      h(
        'div',
        { className: 'card desktop-only-form', ref: desktopFormRef },
        h(
          'div',
          { className: 'card-header', style: { marginBottom: '8px' } },
          h('h3', { className: 'card-title' }, editingTxId ? 'Editar Movimiento' : 'Nuevo Movimiento'),
          editingTxId
            ? h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => resetForm('expense') }, 'Cancelar')
            : null
        ),
        renderMovementFormBody()
      ),

      // Right Column (Full Width on iPhone): Period Movements List
      h(
        'div',
        { className: 'card' },
        h(
          'div',
          { className: 'card-header' },
          h(
            'div',
            null,
            h('h3', { className: 'card-title' }, `Movimientos · ${periodBounds.label}`),
            h('p', { className: 'card-subtitle' }, `${filteredPeriodTxs.length} registros`)
          ),
          h(
            'div',
            { className: 'toolbar-group' },
            h('input', {
              type: 'text',
              className: 'input',
              style: { flex: '1 1 135px', minWidth: 0, padding: '6px 10px', fontSize: '12.5px' },
              placeholder: 'Buscar...',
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
              h('option', { value: 'income' }, 'Ingresos'),
              h('option', { value: 'needs' }, 'Necesidades'),
              h('option', { value: 'wants' }, 'Deseos'),
              h('option', { value: 'savings' }, 'Ahorro líquido'),
              h('option', { value: 'investment' }, 'Inversión'),
              h('option', { value: 'reimbursement' }, 'Reembolsos')
            )
          )
        ),

        filteredPeriodTxs.length === 0
          ? h('div', { className: 'empty-state' }, 'Sin movimientos en este periodo.')
          : h(
              'div',
              { className: 'table-wrap' },
              h(
                'table',
                { className: 'data-table mobile-cards' },
                h(
                  'thead',
                  null,
                  h(
                    'tr',
                    null,
                    h('th', null, 'Fecha'),
                    h('th', null, 'Concepto'),
                    h('th', null, 'Categoría'),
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
                      h('td', { 'data-label': 'Fecha', className: 'num', style: { whiteSpace: 'nowrap' } }, formatDateES(tx.date)),
                      h(
                        'td',
                        { 'data-label': 'Concepto' },
                        h('div', { style: { fontWeight: '600' } }, tx.concept),
                        tx.coveredBySavings
                          ? h('span', { className: 'badge badge-accent', style: { marginTop: '2px' } }, 'C/ Fondo emergencia')
                          : null,
                        tx.notes ? h('div', { style: { fontSize: '11.5px', color: 'var(--text-muted)' } }, tx.notes) : null
                      ),
                      h('td', { 'data-label': 'Categoría' }, h('span', { className: `badge ${badgeClass}` }, typeLabel)),
                      h(
                        'td',
                        { 'data-label': 'Importe', className: `text-right num ${amountClass}`, style: { fontWeight: '700', whiteSpace: 'nowrap' } },
                        `${amountPrefix}${formatEUR(tx.amount)}`
                      ),
                      h(
                        'td',
                        { 'data-label': 'Acciones', className: 'text-right', style: { whiteSpace: 'nowrap' } },
                        h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => handleEditTx(tx) }, 'Editar'),
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'btn btn-ghost btn-sm text-danger',
                            onClick: async () => {
                              await deleteTransaction(tx.id);
                              showToast('Movimiento eliminado.', 'good');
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

    // 5A: Floating Action Button (+ Añadir) exclusively on iPhone / Mobile
    h(
      'button',
      {
        type: 'button',
        className: 'mobile-fab',
        onClick: () => {
          resetForm('expense');
          setShowMobileFormModal(true);
          setTimeout(() => {
            if (amountInputRef.current) amountInputRef.current.focus();
          }, 40);
        },
      },
      '+ Añadir'
    ),

    // 5A: iPhone Clean Bottom-Sheet Modal for Adding/Editing Movements
    showMobileFormModal
      ? h(
          'div',
          {
            className: 'modal-backdrop',
            onClick: (e) => {
              if (e.target === e.currentTarget) setShowMobileFormModal(false);
            },
          },
          h(
            'div',
            { className: 'modal-panel', ref: mobileFormRef },
            h(
              'div',
              { className: 'modal-header' },
              h('h3', { className: 'card-title' }, editingTxId ? 'Editar Movimiento' : 'Nuevo Movimiento'),
              h(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-ghost btn-sm',
                  onClick: () => {
                    setEditingTxId(null);
                    setShowMobileFormModal(false);
                  },
                },
                '✕'
              )
            ),
            h('div', { className: 'modal-body' }, renderMovementFormBody())
          )
        )
      : null,

    showRecurringModal
      ? h(RecurringTemplatesModal, {
          templates: recurringTemplates,
          categories,
          transactions,
          targetYear: periodFilter.year,
          targetMonth: periodFilter.month,
          onClose: () => setShowRecurringModal(false),
          showToast,
        })
      : null,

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

/**
 * 2A: 1-Click Monthly Recurring Expenses / Income Templates Modal
 */
function RecurringTemplatesModal({
  templates,
  categories,
  transactions,
  targetYear,
  targetMonth,
  onClose,
  showToast,
}) {
  const ymPrefix = `${targetYear}-${String(targetMonth).padStart(2, '0')}`;
  const daysInMonth = new Date(targetYear, targetMonth, 0).getDate();
  const monthLabel = `${MONTHS_ES[targetMonth - 1]} ${targetYear}`;

  const monthTxs = useMemo(
    () => transactions.filter((t) => t.date && t.date.startsWith(ymPrefix)),
    [transactions, ymPrefix]
  );

  const isAlreadyApplied = (tpl) => {
    const norm = (tpl.concept || '').trim().toLowerCase();
    return monthTxs.some(
      (tx) => tx.kind === tpl.kind && (tx.concept || '').trim().toLowerCase() === norm
    );
  };

  // New recurring template fields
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

  const handleApplyAllPending = async () => {
    if (pendingTemplates.length === 0) return;
    const toCreate = pendingTemplates.map((tpl) => {
      const clampedDay = Math.max(1, Math.min(daysInMonth, Number(tpl.dayOfMonth) || 1));
      return {
        date: `${ymPrefix}-${String(clampedDay).padStart(2, '0')}`,
        kind: tpl.kind || 'expense',
        amount: round2(Number(tpl.amount) || 0),
        concept: tpl.concept,
        incomeType: tpl.kind === 'income' ? tpl.incomeType || 'fixed' : undefined,
        block: tpl.kind === 'income' ? undefined : tpl.block,
        categoryId: tpl.kind === 'income' ? undefined : tpl.categoryId,
        coveredBySavings: false,
      };
    });
    await saveTransactionsBulk(toCreate);
    showToast(`${toCreate.length} movimientos fijos aplicados en ${monthLabel}.`, 'good');
    onClose();
  };

  const handleApplySingle = async (tpl) => {
    const clampedDay = Math.max(1, Math.min(daysInMonth, Number(tpl.dayOfMonth) || 1));
    await saveTransaction({
      date: `${ymPrefix}-${String(clampedDay).padStart(2, '0')}`,
      kind: tpl.kind || 'expense',
      amount: round2(Number(tpl.amount) || 0),
      concept: tpl.concept,
      incomeType: tpl.kind === 'income' ? tpl.incomeType || 'fixed' : undefined,
      block: tpl.kind === 'income' ? undefined : tpl.block,
      categoryId: tpl.kind === 'income' ? undefined : tpl.categoryId,
      coveredBySavings: false,
    });
    showToast(`"${tpl.concept}" registrado en ${monthLabel}.`, 'good');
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
    showToast('Movimiento fijo guardado en tu lista mensual.', 'good');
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
      h(
        'div',
        { className: 'modal-header' },
        h(
          'div',
          null,
          h('h3', { className: 'card-title' }, `Movimientos Fijos Mensuales · ${monthLabel}`),
          h('p', { className: 'card-subtitle' }, 'Aplica tus suscripciones, nómina o recibos del mes en 1 clic sin duplicar.')
        ),
        h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: onClose }, '✕')
      ),
      h(
        'div',
        { className: 'modal-body' },
        pendingTemplates.length > 0
          ? h(
              'div',
              { className: 'sync-banner', style: { marginBottom: '14px' } },
              h(
                'span',
                null,
                `Tienes `,
                h('strong', null, `${pendingTemplates.length} fijos pendientes`),
                ` de anotar en ${monthLabel}.`
              ),
              h(
                'button',
                { type: 'button', className: 'btn btn-primary btn-sm', onClick: handleApplyAllPending },
                `⚡ Aplicar los ${pendingTemplates.length} ahora`
              )
            )
          : templates.length > 0
          ? h(
              'div',
              { className: 'alert-box alert-info' },
              `✓ Todos tus movimientos fijos ya están aplicados en ${monthLabel}.`
            )
          : null,

        templates.length === 0
          ? h('div', { className: 'empty-state' }, 'Añade abajo tus suscripciones, alquiler o nómina habitual.')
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
                    h('th', null, 'Día'),
                    h('th', null, 'Concepto'),
                    h('th', null, 'Tipo / Categoría'),
                    h('th', { className: 'text-right' }, 'Importe'),
                    h('th', { className: 'text-right' }, 'Estado en Mes')
                  )
                ),
                h(
                  'tbody',
                  null,
                  templates.map((tpl) => {
                    const applied = isAlreadyApplied(tpl);
                    const cat = categories.find((c) => c.id === tpl.categoryId);
                    return h(
                      'tr',
                      { key: tpl.id },
                      h('td', { 'data-label': 'Día del mes', className: 'num' }, `Día ${tpl.dayOfMonth || 1}`),
                      h('td', { 'data-label': 'Concepto', style: { fontWeight: '700' } }, tpl.concept),
                      h(
                        'td',
                        { 'data-label': 'Categoría' },
                        tpl.kind === 'income'
                          ? h('span', { className: 'badge badge-good' }, 'Ingreso fijo')
                          : h('span', { className: 'badge badge-neutral' }, cat ? cat.name : BLOCK_META[tpl.block]?.shortLabel || 'Gasto')
                      ),
                      h('td', { 'data-label': 'Importe', className: 'text-right num', style: { fontWeight: '700' } }, formatEUR(tpl.amount)),
                      h(
                        'td',
                        { 'data-label': 'Acción', className: 'text-right' },
                        applied
                          ? h('span', { className: 'badge badge-good' }, '✓ Aplicado')
                          : h(
                              'button',
                              { type: 'button', className: 'btn btn-sm btn-primary', onClick: () => handleApplySingle(tpl) },
                              '+ Aplicar'
                            ),
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'btn btn-ghost btn-sm text-danger',
                            style: { marginLeft: '4px' },
                            onClick: () => handleDeleteTemplate(tpl.id),
                          },
                          '✕'
                        )
                      )
                    );
                  })
                )
              )
            ),

        h('h4', { style: { margin: '0 0 10px', fontSize: '13.5px' } }, 'Añadir nueva plantilla mensual fija'),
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
                placeholder: 'Ej: Netflix, Gimnasio, Nómina...',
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
          h('button', { type: 'submit', className: 'btn btn-good' }, '+ Guardar en Fijos Mensuales')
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
    showToast(`Presupuesto cuadrado a ${formatEUR(targetTotal)}.`, 'good');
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
        h('h3', { className: 'card-title' }, 'Cuadrar Presupuesto Disponible'),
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
            'Indica tu liquidez total hoy (gasto disponible + fondo de emergencia). Cada nuevo ingreso o gasto lo actualizará automáticamente al céntimo.'
          ),
          h(
            'div',
            { className: 'form-grid' },
            h(
              'div',
              { className: 'field' },
              h('label', null, 'Liquidez Total Real (€) — Gasto + Fondo emergencia'),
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
              h('label', null, 'De ese total, ¿cuánto es tu Fondo de Emergencia (€)?'),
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
              'Para gastar: ',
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
  const [emergencyGoal, setEmergencyGoal] = useState(
    String(settings.emergencyFundGoal || 2000).replace('.', ',')
  );
  const [initialCushion, setInitialCushion] = useState(
    String(settings.initialLiquidSavings || 0).replace('.', ',')
  );

  const [newCatName, setNewCatName] = useState('');
  const [newCatBlock, setNewCatBlock] = useState('needs');
  const [newCatColor, setNewCatColor] = useState('#1464a5');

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
    showToast('Configuración 50/30/20 actualizada.', 'good');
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
      h(
        'div',
        { className: 'modal-header' },
        h('h3', { className: 'card-title' }, 'Ajustes 50/30/20, Fondo de Emergencia y Topes Mensuales'),
        h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: onClose }, '✕')
      ),
      h(
        'div',
        { className: 'modal-body' },
        h('h4', { style: { margin: '0 0 10px', fontSize: '13.5px' } }, '1. Porcentajes 50/30/20 y Meta de Emergencia'),
        h(
          'div',
          { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '10px', marginBottom: '10px' } },
          h('div', { className: 'field' }, h('label', null, 'Necesidades (%)'), h('input', { type: 'text', className: 'input num', value: needs, onChange: (e) => setNeeds(e.target.value) })),
          h('div', { className: 'field' }, h('label', null, 'Deseos (%)'), h('input', { type: 'text', className: 'input num', value: wants, onChange: (e) => setWants(e.target.value) })),
          h('div', { className: 'field' }, h('label', null, 'Ahorro líquido (%)'), h('input', { type: 'text', className: 'input num', value: savings, onChange: (e) => setSavings(e.target.value) })),
          h('div', { className: 'field' }, h('label', null, 'Inversión (%)'), h('input', { type: 'text', className: 'input num', value: investment, onChange: (e) => setInvestment(e.target.value) }))
        ),
        h(
          'div',
          { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px', fontSize: '12.5px' } },
          h('span', null, `Ahorro + Inversión: `, h('strong', { className: 'num' }, formatPct(sVal + iVal))),
          h('span', { className: `badge num ${Math.abs(sumPct - 100) < 0.01 ? 'badge-good' : 'badge-danger'}` }, `Suma: ${formatPct(sumPct)}`)
        ),
        h(
          'div',
          { className: 'form-row', style: { marginBottom: '18px' } },
          h(
            'div',
            { className: 'field' },
            h('label', null, 'Meta Objetivo Fondo de Emergencia (€)'),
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
        h(
          'h4',
          { style: { margin: '0 0 6px', fontSize: '13.5px' } },
          '2. Subcategorías y Topes Mensuales Opcionales (€/mes)'
        ),
        h(
          'p',
          { style: { margin: '0 0 12px', fontSize: '12px', color: 'var(--text-muted)' } },
          'Si indicas un tope mensual en una subcategoría (ej. 120 € en Ocio), la tarjeta te avisará al llegar al 80% y al superarlo.'
        ),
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
            { className: 'select', style: { width: '175px' }, value: newCatBlock, onChange: (e) => setNewCatBlock(e.target.value) },
            Object.values(BLOCK_META).map((b) => h('option', { key: b.key, value: b.key }, b.shortLabel))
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
          { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '12px' } },
          Object.values(BLOCK_META).map((b) =>
            h(
              'div',
              { key: b.key, style: { background: 'var(--bg-elevated)', padding: '10px 12px', borderRadius: '8px', border: '1px solid var(--border-color)' } },
              h('div', { style: { fontWeight: '700', fontSize: '12.5px', color: b.color, marginBottom: '8px' } }, b.shortLabel),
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
                      h('span', { className: 'legend-dot', style: { background: c.color, flexShrink: 0 } }),
                      h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, c.name)
                    ),
                    b.isConsumption
                      ? h('input', {
                          type: 'text',
                          inputMode: 'decimal',
                          className: 'input num',
                          placeholder: 'Tope €',
                          title: 'Tope mensual opcional (€)',
                          defaultValue: c.monthlyLimit ? String(c.monthlyLimit).replace('.', ',') : '',
                          onBlur: (e) => handleUpdateCatLimit(c, e.target.value),
                          style: { width: '74px', padding: '3px 6px', fontSize: '11.5px', textAlign: 'right' },
                        })
                      : null,
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'btn btn-ghost btn-sm text-danger',
                        style: { padding: '2px 6px' },
                        onClick: () => deleteCategory(c.id),
                      },
                      '✕'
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
        h('button', { type: 'button', className: 'btn btn-primary', onClick: handleSaveTargets }, 'Guardar Ajustes')
      )
    )
  );
}
