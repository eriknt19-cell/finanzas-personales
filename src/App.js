// Main Application Shell: Theme-Color Sync (#0b1120), Global Mobile Quick-Entry Trigger,
// Flexible Paycheck / Fixed-Day / Custom Period Hydration, Hybrid Disk + iPhone Cloud Auto-Save Status & Privacy Mask

import { h, useState, useEffect, useCallback, useRef } from './lib/ui.js';
import {
  loadAllState,
  subscribeDB,
  saveSetting,
  saveTransaction,
  getAutoSaveStatus,
  syncWithCloudNow,
  isLocalPCServer,
} from './db/database.js';
import { getCloudConfig } from './db/cloudSync.js';
import { resolveFixedDayCycleForDate } from './domain/budgetEngine.js';
import { BudgetView, QuickMovementSheet } from './components/BudgetView.js';
import { InvestmentsView } from './components/InvestmentsView.js';
import { ExpenseAnalyticsView } from './components/ExpenseAnalyticsView.js';
import { BackupView } from './components/BackupModal.js';
import { formatEUR, formatDateES, todayISO, setPrivacyMask } from './domain/formatters.js';

const THEME_COLORS = {
  dark: '#0b1120',
  light: '#f4f6fa',
};

function applyThemeToDocument(theme) {
  const resolved = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', resolved);
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', THEME_COLORS[resolved]);
  }
}

const NAV_ITEMS = [
  { id: 'budget', label: 'Gastos 50/30/20', shortLabel: 'Gastos', icon: '◐' },
  { id: 'investments', label: 'Cartera de Fondos', shortLabel: 'Fondos', icon: '📈' },
  { id: 'analytics', label: 'Análisis y Calendario', shortLabel: 'Análisis', icon: '📊' },
  { id: 'backup', label: 'iPhone / Datos', shortLabel: 'Datos', icon: '📱' },
];

export function App() {
  const [state, setState] = useState(null);
  const [autoSave, setAutoSave] = useState(getAutoSaveStatus());
  const [activeTab, setActiveTab] = useState('budget');
  const [toasts, setToasts] = useState([]);
  const [mobileQuickSheet, setMobileQuickSheet] = useState({ open: false, editingTx: null });
  const periodHydratedRef = useRef(false);

  const now = new Date();
  const [periodFilter, setPeriodFilter] = useState({
    mode: 'paycheck', // 'paycheck' | 'fixed_day' | 'custom' | 'month' | 'quarter' | 'year'
    paycheckIndex: null, // null = latest active paycheck cycle
    fixedStartDay: 21,
    customStart: '',
    customEnd: '',
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    quarter: Math.floor(now.getMonth() / 3) + 1,
  });

  const [pendingBudgetToInv, setPendingBudgetToInv] = useState(null);
  const [pendingInvToBudget, setPendingInvToBudget] = useState(null);

  const refreshState = useCallback(async () => {
    const next = await loadAllState();
    setState(next);
    setAutoSave({ ...getAutoSaveStatus() });
    applyThemeToDocument(next.settings.theme || 'dark');

    if (!periodHydratedRef.current) {
      periodHydratedRef.current = true;
      const pCfg = next.settings.periodConfig || {};
      const defMode = pCfg.defaultMode || 'paycheck';
      const fDay = Math.max(1, Math.min(31, Number(pCfg.fixedStartDay) || 21));
      const fixedYM = resolveFixedDayCycleForDate(todayISO(), fDay);
      setPeriodFilter((pf) => ({
        ...pf,
        mode: defMode,
        paycheckIndex: null,
        fixedStartDay: fDay,
        customStart: pCfg.customStart || '',
        customEnd: pCfg.customEnd || '',
        year: defMode === 'fixed_day' ? fixedYM.year : pf.year,
        month: defMode === 'fixed_day' ? fixedYM.month : pf.month,
      }));
    }
  }, []);

  useEffect(() => {
    refreshState();
    return subscribeDB(refreshState);
  }, [refreshState]);

  const showToast = useCallback((message, type = 'good') => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3400);
  }, []);

  const handlePaycheckCycleCreated = useCallback(() => {
    setPeriodFilter((pf) => ({
      ...pf,
      paycheckIndex: null,
    }));
  }, []);

  if (!state) {
    return h(
      'div',
      { style: { display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh', color: 'var(--text-secondary)' } },
      'Cargando datos...'
    );
  }

  const isDark = (state.settings.theme || 'dark') === 'dark';
  const isPrivacy = Boolean(state.settings.privacyMode);
  setPrivacyMask(isPrivacy);

  const toggleTheme = () => {
    const nextTheme = isDark ? 'light' : 'dark';
    applyThemeToDocument(nextTheme);
    saveSetting('theme', nextTheme);
  };

  const togglePrivacy = () => {
    const nextPriv = !isPrivacy;
    setPrivacyMask(nextPriv);
    saveSetting('privacyMode', nextPriv);
  };

  const handleAcceptInvToBudget = async () => {
    if (!pendingInvToBudget) return;
    const invCat = state.categories.find((c) => c.block === 'investment') || state.categories[0];
    await saveTransaction({
      date: pendingInvToBudget.date,
      kind: 'allocation',
      block: 'investment',
      categoryId: invCat ? invCat.id : undefined,
      amount: pendingInvToBudget.amount,
      concept: 'Aportación a cartera de fondos',
      linkedSnapshotId: pendingInvToBudget.snapshotId,
    });
    const dParts = pendingInvToBudget.date.split('-').map(Number);
    setPeriodFilter((pf) => {
      if (pf.mode === 'month' || pf.mode === 'quarter' || pf.mode === 'year') {
        return { ...pf, year: dParts[0], month: dParts[1] };
      }
      return pf;
    });
    setPendingInvToBudget(null);
    showToast('Aportación vinculada en 50/30/20.', 'good');
  };

  const hasCloud = Boolean(getCloudConfig());
  const isRemoteUnpaired = !isLocalPCServer() && !hasCloud;
  const isOfflineQueued = autoSave.mode === 'offline-queued';

  let autoSaveLabel = `Guardado (${autoSave.savedAt || 'activo'})`;
  if (autoSave.mode === 'cloud+disk') {
    autoSaveLabel = `iPhone y PC (${autoSave.savedAt || 'sinc.'})`;
  } else if (autoSave.mode === 'cloud') {
    autoSaveLabel = `Sincronizado (${autoSave.savedAt || 'activo'})`;
  } else if (autoSave.mode === 'saving') {
    autoSaveLabel = 'Sincronizando...';
  } else if (isOfflineQueued) {
    autoSaveLabel = 'Pendiente de red';
  }

  return h(
    'div',
    { className: 'app-shell' },
    // Mobile Topbar (Clean, low-noise)
    h(
      'header',
      { className: 'mobile-topbar' },
      h(
        'div',
        { style: { display: 'flex', alignItems: 'center', gap: '9px' } },
        h('div', { className: 'brand-logo', style: { width: '28px', height: '28px', fontSize: '11.5px' } }, 'FP'),
        h('strong', { style: { fontSize: '14px', letterSpacing: '-0.01em' } }, 'Finanzas Privadas')
      ),
      h(
        'div',
        { style: { display: 'flex', alignItems: 'center', gap: '4px' } },
        h(
          'span',
          {
            className: 'num',
            style: {
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              fontSize: '11px',
              color: 'var(--text-muted)',
              marginRight: '4px',
            },
          },
          h('span', { className: `status-dot ${isOfflineQueued ? 'warn' : ''}` }),
          hasCloud ? (isOfflineQueued ? 'Offline' : 'Sync') : 'Local'
        ),
        hasCloud
          ? h(
              'button',
              {
                type: 'button',
                className: 'icon-btn',
                onClick: async () => {
                  const ok = await syncWithCloudNow({ pushBack: true });
                  showToast(ok ? 'Sincronizado.' : 'Guardado offline.', ok ? 'good' : 'warn');
                },
                title: 'Sincronizar ahora',
                'aria-label': 'Sincronizar ahora',
              },
              '↻'
            )
          : null,
        h(
          'button',
          {
            type: 'button',
            className: 'icon-btn',
            onClick: togglePrivacy,
            title: isPrivacy ? 'Mostrar importes' : 'Ocultar importes',
            'aria-label': isPrivacy ? 'Mostrar importes' : 'Ocultar importes',
            style: isPrivacy ? { color: 'var(--accent)' } : undefined,
          },
          isPrivacy ? '🙈' : '👁'
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'icon-btn',
            onClick: toggleTheme,
            title: isDark ? 'Modo claro' : 'Modo oscuro',
            'aria-label': isDark ? 'Modo claro' : 'Modo oscuro',
          },
          isDark ? '☀' : '🌙'
        )
      )
    ),

    // Desktop Sidebar
    h(
      'aside',
      { className: 'sidebar' },
      h(
        'div',
        { className: 'brand' },
        h('div', { className: 'brand-logo' }, 'FP'),
        h(
          'div',
          null,
          h('div', { className: 'brand-title' }, 'Finanzas Privadas'),
          h('div', { className: 'brand-sub' }, '50/30/20 & Cartera')
        )
      ),
      h(
        'nav',
        { className: 'nav-list' },
        NAV_ITEMS.map((item) =>
          h(
            'button',
            {
              key: item.id,
              type: 'button',
              className: `nav-btn ${activeTab === item.id ? 'active' : ''}`,
              onClick: () => setActiveTab(item.id),
            },
            h('span', { className: 'nav-icon' }, item.icon),
            item.label
          )
        )
      ),
      h(
        'div',
        { className: 'sidebar-footer' },
        h(
          'div',
          { className: 'sync-status-line num' },
          h(
            'span',
            { style: { display: 'inline-flex', alignItems: 'center', gap: '6px' } },
            h('span', { className: `status-dot ${isOfflineQueued ? 'warn' : ''}` }),
            autoSaveLabel
          ),
          hasCloud
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'icon-btn',
                  style: { width: '22px', height: '22px' },
                  onClick: () => syncWithCloudNow({ pushBack: true }),
                  title: 'Sincronizar ahora',
                },
                '↻'
              )
            : null
        ),
        h(
          'div',
          { style: { display: 'flex', gap: '6px' } },
          h(
            'button',
            {
              type: 'button',
              className: 'btn btn-sm',
              style: {
                flex: 1,
                ...(isPrivacy ? { borderColor: 'var(--accent)', color: 'var(--accent)' } : {}),
              },
              onClick: togglePrivacy,
            },
            isPrivacy ? '🙈 Mostrar' : '👁 Privacidad'
          ),
          h(
            'button',
            { type: 'button', className: 'btn btn-sm', style: { flex: 1 }, onClick: toggleTheme },
            isDark ? '☀ Claro' : '🌙 Oscuro'
          )
        )
      )
    ),

    // Main Content Area
    h(
      'main',
      { className: 'main-area' },
      isRemoteUnpaired && activeTab !== 'backup'
        ? h(
            'div',
            { className: 'sync-banner' },
            h(
              'div',
              null,
              h('strong', null, 'Conecta tu iPhone: '),
              'Pega una sola vez tu Código de Conexión para cargar tus datos cifrados.'
            ),
            h(
              'button',
              { type: 'button', className: 'btn btn-primary btn-sm', onClick: () => setActiveTab('backup') },
              'Conectar →'
            )
          )
        : null,

      activeTab === 'budget' && pendingBudgetToInv
        ? h(
            'div',
            { className: 'sync-banner' },
            h(
              'div',
              null,
              h('strong', null, 'Aportación registrada: '),
              h('strong', { className: 'num' }, formatEUR(pendingBudgetToInv.amount)),
              ` (${formatDateES(pendingBudgetToInv.date)}). ¿Añadir a un fondo de tu cartera?`
            ),
            h(
              'div',
              { className: 'toolbar-group' },
              h(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-primary btn-sm',
                  onClick: () => {
                    setPendingBudgetToInv({ ...pendingBudgetToInv, autoOpenModal: true });
                    setActiveTab('investments');
                  },
                },
                'Añadir en Fondos →'
              ),
              h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => setPendingBudgetToInv(null) }, 'Omitir')
            )
          )
        : null,

      activeTab === 'investments' && pendingInvToBudget
        ? h(
            'div',
            { className: 'sync-banner' },
            h(
              'div',
              null,
              h('strong', null, 'Nueva compra en fondos: '),
              h('strong', { className: 'num' }, formatEUR(pendingInvToBudget.amount)),
              ` el ${formatDateES(pendingInvToBudget.date)}. ¿Registrar también en tu 50/30/20?`
            ),
            h(
              'div',
              { className: 'toolbar-group' },
              h('button', { type: 'button', className: 'btn btn-primary btn-sm', onClick: handleAcceptInvToBudget }, 'Registrar en 50/30/20'),
              h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => setPendingInvToBudget(null) }, 'Omitir')
            )
          )
        : null,

      activeTab === 'budget'
        ? h(BudgetView, {
            state,
            periodFilter,
            setPeriodFilter,
            onOpenMobileQuickSheet: (tx = null) => setMobileQuickSheet({ open: true, editingTx: tx }),
            onPaycheckCycleCreated: handlePaycheckCycleCreated,
            onSuggestInvestmentSnapshot: (info) => setPendingBudgetToInv(info),
            pendingSnapshotSync: pendingInvToBudget,
            onAcceptSnapshotSync: handleAcceptInvToBudget,
            onDismissSnapshotSync: () => setPendingInvToBudget(null),
            showToast,
          })
        : null,

      activeTab === 'investments'
        ? h(InvestmentsView, {
            state,
            pendingBudgetSync: pendingBudgetToInv,
            onClearBudgetSync: () => setPendingBudgetToInv(null),
            onSuggestBudgetAllocation: (info) => setPendingInvToBudget(info),
            showToast,
          })
        : null,

      activeTab === 'analytics'
        ? h(ExpenseAnalyticsView, { state })
        : null,

      activeTab === 'backup'
        ? h(BackupView, { state, autoSave, showToast })
        : null
    ),

    // Mobile Bottom Navigation with Fixed Center Primary Action (+ Añadir — Flujo 1)
    h(
      'nav',
      { className: 'mobile-bottomnav' },
      NAV_ITEMS.slice(0, 2).map((item) =>
        h(
          'button',
          {
            key: item.id,
            type: 'button',
            className: `nav-btn ${activeTab === item.id ? 'active' : ''}`,
            onClick: () => setActiveTab(item.id),
          },
          h('span', { style: { fontSize: '15px' } }, item.icon),
          item.shortLabel
        )
      ),
      h(
        'button',
        {
          type: 'button',
          className: 'mobile-nav-add',
          onClick: () => setMobileQuickSheet({ open: true, editingTx: null }),
          'aria-label': 'Registrar movimiento rápido',
        },
        h('span', { style: { fontSize: '17px', lineHeight: 1 } }, '+'),
        'Añadir'
      ),
      NAV_ITEMS.slice(2).map((item) =>
        h(
          'button',
          {
            key: item.id,
            type: 'button',
            className: `nav-btn ${activeTab === item.id ? 'active' : ''}`,
            onClick: () => setActiveTab(item.id),
          },
          h('span', { style: { fontSize: '15px' } }, item.icon),
          item.shortLabel
        )
      )
    ),

    // Global Mobile Bottom-Sheet Quick Entry (opens in 1 tap from any tab)
    mobileQuickSheet.open
      ? h(QuickMovementSheet, {
          state,
          editingTx: mobileQuickSheet.editingTx,
          onClose: () => setMobileQuickSheet({ open: false, editingTx: null }),
          onPaycheckCycleCreated: handlePaycheckCycleCreated,
          onSuggestInvestmentSnapshot: (info) => setPendingBudgetToInv(info),
          showToast,
        })
      : null,

    toasts.length > 0
      ? h(
          'div',
          { className: 'toast-stack' },
          toasts.map((t) => h('div', { key: t.id, className: `toast ${t.type}` }, t.message))
        )
      : null
  );
}
