// Main Application Shell: Navigation, Hybrid Disk + iPhone Cloud Auto-Save Status, Theme & Assisted Sync
import { h, useState, useEffect, useCallback } from './lib/ui.js';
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
import { BudgetView } from './components/BudgetView.js';
import { InvestmentsView } from './components/InvestmentsView.js';
import { ExpenseAnalyticsView } from './components/ExpenseAnalyticsView.js';
import { BackupView } from './components/BackupModal.js';
import { formatEUR, formatDateES, setPrivacyMask } from './domain/formatters.js';

const NAV_ITEMS = [
  { id: 'budget', label: 'Presupuesto 50/30/20', shortLabel: '50/30/20', icon: '◐' },
  { id: 'investments', label: 'Cartera de Fondos', shortLabel: 'Inversión', icon: '📈' },
  { id: 'analytics', label: 'Análisis y Calendario', shortLabel: 'Análisis', icon: '📊' },
  { id: 'backup', label: 'iPhone / Datos', shortLabel: 'iPhone', icon: '📱' },
];

export function App() {
  const [state, setState] = useState(null);
  const [autoSave, setAutoSave] = useState(getAutoSaveStatus());
  const [activeTab, setActiveTab] = useState('budget');
  const [toasts, setToasts] = useState([]);

  const now = new Date();
  const [periodFilter, setPeriodFilter] = useState({
    mode: 'month',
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
    document.documentElement.setAttribute('data-theme', next.settings.theme || 'dark');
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
    }, 3600);
  }, []);

  if (!state) {
    return h(
      'div',
      { style: { display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh', color: 'var(--text-secondary)' } },
      'Cargando tus datos sincronizados...'
    );
  }

  const isDark = (state.settings.theme || 'dark') === 'dark';
  const isPrivacy = Boolean(state.settings.privacyMode);
  setPrivacyMask(isPrivacy);

  const toggleTheme = () => {
    const nextTheme = isDark ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', nextTheme);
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
      concept: 'Aportación a cartera de fondos (sincronizada)',
      linkedSnapshotId: pendingInvToBudget.snapshotId,
    });
    const dParts = pendingInvToBudget.date.split('-').map(Number);
    setPeriodFilter((pf) => ({ ...pf, year: dParts[0], month: dParts[1] }));
    setPendingInvToBudget(null);
    showToast('Aportación vinculada y sincronizada en el 50/30/20.', 'good');
  };

  const hasCloud = Boolean(getCloudConfig());
  const isRemoteUnpaired = !isLocalPCServer() && !hasCloud;

  let autoSaveText = `● Autoguardado local (${autoSave.savedAt || 'activo'})`;
  if (autoSave.mode === 'cloud+disk') {
    autoSaveText = `☁+💾 iPhone y PC (${autoSave.savedAt || 'sinc.'})`;
  } else if (autoSave.mode === 'cloud') {
    autoSaveText = `☁ Sincronizado (${autoSave.savedAt || 'activo'})`;
  } else if (autoSave.mode === 'disk') {
    autoSaveText = `● Autoguardado disco (${autoSave.savedAt || 'activo'})`;
  } else if (autoSave.mode === 'saving') {
    autoSaveText = '↻ Sincronizando...';
  } else if (autoSave.mode === 'offline-queued') {
    autoSaveText = '● Guardado (pendiente red)';
  }

  return h(
    'div',
    { className: 'app-shell' },
    // Mobile Topbar (iPhone 17 Pro)
    h(
      'header',
      { className: 'mobile-topbar' },
      h(
        'div',
        { style: { display: 'flex', alignItems: 'center', gap: '9px' } },
        h('div', { className: 'brand-logo', style: { width: '30px', height: '30px', fontSize: '13px' } }, 'FP'),
        h('strong', null, 'Finanzas')
      ),
      h(
        'div',
        { style: { display: 'flex', alignItems: 'center', gap: '6px' } },
        hasCloud
          ? h(
              'button',
              {
                type: 'button',
                className: 'btn btn-sm',
                onClick: async () => {
                  const ok = await syncWithCloudNow({ pushBack: true });
                  showToast(ok ? 'Sincronizado.' : 'Guardado offline.', ok ? 'good' : 'warn');
                },
                title: 'Sincronizar ahora',
              },
              '↻'
            )
          : null,
        h(
          'span',
          { className: `badge ${autoSave.mode === 'offline-queued' ? 'badge-warn' : 'badge-good'} num` },
          hasCloud ? (autoSave.mode === 'offline-queued' ? '● Offline' : '☁ Sync') : '● Local'
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'btn btn-sm',
            onClick: togglePrivacy,
            title: isPrivacy ? 'Mostrar importes' : 'Modo privacidad (ocultar €)',
            style: isPrivacy ? { background: 'rgba(45, 204, 205, 0.28)', color: '#2dcccd' } : undefined,
          },
          isPrivacy ? '🙈' : '👁'
        ),
        h('button', { type: 'button', className: 'btn btn-sm', onClick: toggleTheme }, isDark ? '☀' : '🌙')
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
          h('div', { className: 'brand-sub' }, '50/30/20 & Fondos Indexados')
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
          {
            className: 'privacy-pill num',
            style: { justifyContent: 'space-between' },
          },
          h('span', null, autoSaveText),
          hasCloud
            ? h(
                'button',
                {
                  type: 'button',
                  onClick: () => syncWithCloudNow({ pushBack: true }),
                  style: { border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', fontWeight: '800', padding: '0 2px' },
                  title: 'Forzar sincronización ahora',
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
              className: 'btn',
              style: {
                flex: 1,
                ...(isPrivacy ? { borderColor: '#2dcccd', color: '#2dcccd' } : {}),
              },
              onClick: togglePrivacy,
            },
            isPrivacy ? '🙈 Mostrar €' : '👁 Privacidad'
          ),
          h(
            'button',
            { type: 'button', className: 'btn', style: { flex: 1 }, onClick: toggleTheme },
            isDark ? '☀ Claro' : '🌙 Oscuro'
          )
        )
      )
    ),

    // Main Content Area
    h(
      'main',
      { className: 'main-area' },
      // First-time prompt when user opens the newly installed Home Screen icon on iPhone 17 Pro
      isRemoteUnpaired && activeTab !== 'backup'
        ? h(
            'div',
            { className: 'sync-banner' },
            h(
              'div',
              null,
              h('strong', null, '📱 Conecta tu iPhone 17 Pro: '),
              'Pega una sola vez tu Código de Conexión para cargar tus datos cifrados y activar la sincronización automática.'
            ),
            h(
              'button',
              { type: 'button', className: 'btn btn-primary btn-sm', onClick: () => setActiveTab('backup') },
              'Pegar Código Ahora →'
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
              h('strong', null, 'Sincronización con Cartera: '),
              `Has registrado una aportación a Inversión de `,
              h('strong', { className: 'num' }, formatEUR(pendingBudgetToInv.amount)),
              ` (${formatDateES(pendingBudgetToInv.date)}). ¿Quieres actualizar ahora los valores de tus fondos?`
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
                'Ir a Cartera de Fondos →'
              ),
              h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => setPendingBudgetToInv(null) }, 'Más tarde')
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
              h('strong', null, 'Sincronización con 50/30/20: '),
              `Detectado incremento de capital aportado de `,
              h('strong', { className: 'num' }, formatEUR(pendingInvToBudget.amount)),
              ` el ${formatDateES(pendingInvToBudget.date)}. ¿Quieres registrarlo también en tu presupuesto mensual 50/30/20?`
            ),
            h(
              'div',
              { className: 'toolbar-group' },
              h('button', { type: 'button', className: 'btn btn-primary btn-sm', onClick: handleAcceptInvToBudget }, 'Sí, registrar en 50/30/20'),
              h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => setPendingInvToBudget(null) }, 'Omitir')
            )
          )
        : null,

      activeTab === 'budget'
        ? h(BudgetView, {
            state,
            periodFilter,
            setPeriodFilter,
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

    // Mobile Bottom Navigation
    h(
      'nav',
      { className: 'mobile-bottomnav' },
      NAV_ITEMS.map((item) =>
        h(
          'button',
          {
            key: item.id,
            type: 'button',
            className: `nav-btn ${activeTab === item.id ? 'active' : ''}`,
            style: { flexDirection: 'column', gap: '2px', padding: '6px 8px', fontSize: '11px', alignItems: 'center', width: 'auto' },
            onClick: () => setActiveTab(item.id),
          },
          h('span', null, item.icon),
          item.shortLabel
        )
      )
    ),

    toasts.length > 0
      ? h(
          'div',
          { className: 'toast-stack' },
          toasts.map((t) => h('div', { key: t.id, className: `toast ${t.type}` }, t.message))
        )
      : null
  );
}
