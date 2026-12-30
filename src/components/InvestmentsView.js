// Module B: Seguimiento de Inversiones — Diseño Limpio Estilo BBVA
// Includes: Clean Toggleable Daily NAV Updater (2D Arrow-Key Grid), Buy-Only DCA Rebalance Calculator (4.1),
// Average Buy Price & Drawdown from Peak (4.2), Total & Annualized Return (XIRR/TIR & TWR), and Excel Importer.

import { h, useState, useMemo, useEffect, useRef } from '../lib/ui.js';
import {
  formatEUR,
  formatSignedEUR,
  formatNAV,
  formatShares,
  formatPct,
  formatSignedPct,
  formatDateES,
  parseFlexibleNumber,
  todayISO,
  round2,
  round4,
} from '../domain/formatters.js';
import {
  buildInvestmentTimeline,
  buildPrefilledSnapshotDraft,
  getInitialTargetWeightsMap,
  computeRebalancePlan,
} from '../domain/investmentEngine.js';
import {
  resolveFundNavForDate,
  buildContributionUpserts,
} from '../domain/isinNavService.js';
import {
  analyzeFondosExcel,
  buildFinalExcelImportPayload,
} from '../importers/fondosExcelImporter.js';
import {
  saveFund,
  saveSnapshotWithItems,
  saveSnapshotsBulk,
  deleteSnapshot,
  importExcelBundle,
  saveAnnualSummary,
  deleteAnnualSummary,
  syncAutomaticIsinNavs,
  getLastIsinNavFeed,
} from '../db/database.js';
import {
  PortfolioEvolutionChart,
  FundEvolutionChart,
  PortfolioDonutChart,
  DailyMarketGainChart,
} from './Charts.js';

function shiftISODate(iso, deltaDays) {
  const [y, m, d] = String(iso).split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, (d || 1) + deltaDays);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

export function InvestmentsView({
  state,
  pendingBudgetSync,
  onClearBudgetSync,
  onSuggestBudgetAllocation,
  showToast,
}) {
  const { funds, snapshots, snapshotItems, annualSummaries } = state;

  const [subTab, setSubTab] = useState('overview'); // 'overview' | 'history' | 'annual' | 'funds'
  const [rangeFilter, setRangeFilter] = useState('ALL'); // 'ALL' | '3M' | '1M' | 'YTD'
  const [portfolioChartMode, setPortfolioChartMode] = useState('eur'); // 'eur' | 'pct'
  const [selectedFundChart, setSelectedFundChart] = useState('ALL');
  const [activeTool, setActiveTool] = useState(null); // null | 'contribution' | 'update' | 'rebalance'
  const [prefilledBuys, setPrefilledBuys] = useState(null);
  const [syncingNavs, setSyncingNavs] = useState(false);

  const navFeedInfo = getLastIsinNavFeed();

  const [snapshotModalState, setSnapshotModalState] = useState(null);
  const [showExcelModal, setShowExcelModal] = useState(false);
  const [expandedSnapId, setExpandedSnapId] = useState(null);

  // Fund manager quick add
  const [newFundName, setNewFundName] = useState('');
  const [newFundIsin, setNewFundIsin] = useState('');
  const [newFundColor, setNewFundColor] = useState('#1464a5');

  const invData = useMemo(
    () => buildInvestmentTimeline(funds, snapshots, snapshotItems, annualSummaries),
    [funds, snapshots, snapshotItems, annualSummaries]
  );

  useEffect(() => {
    if (pendingBudgetSync && pendingBudgetSync.autoOpenModal) {
      setSubTab('overview');
      setActiveTool('contribution');
    }
  }, [pendingBudgetSync]);

  const handleRefreshIsinNavsNow = async () => {
    setSyncingNavs(true);
    try {
      const res = await syncAutomaticIsinNavs({ force: true });
      if (res.updatedCount > 0) {
        showToast(`¡${res.updatedCount} nuevo(s) punto(s) añadidos automáticamente por ISIN!`, 'good');
      } else if (res.hasFeedData) {
        showToast('Valores liquidativos al día (sin nuevos cierres pendientes).', 'good');
      } else {
        showToast('Sin datos nuevos aún. Revisa la conexión o el Robot 24/7 en iPhone / Datos.', 'warn');
      }
    } finally {
      setSyncingNavs(false);
    }
  };

  const filteredTimeline = useMemo(() => {
    const tl = invData.timeline;
    if (tl.length === 0 || rangeFilter === 'ALL') return tl;
    const latestDate = tl[tl.length - 1].date;
    const d = new Date(`${latestDate}T00:00:00`);
    if (rangeFilter === '1M') d.setMonth(d.getMonth() - 1);
    else if (rangeFilter === '3M') d.setMonth(d.getMonth() - 3);
    else if (rangeFilter === 'YTD') return tl.filter((s) => s.date.slice(0, 4) === latestDate.slice(0, 4));
    const cutoff = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return tl.filter((s) => s.date >= cutoff);
  }, [invData.timeline, rangeFilter]);

  const latest = invData.latest;
  const ann = invData.annualized;

  const handleCreateFund = async (e) => {
    e.preventDefault();
    if (!newFundName.trim()) return;
    await saveFund({
      name: newFundName.trim(),
      isin: newFundIsin.trim().toUpperCase(),
      color: newFundColor,
      order: funds.length + 1,
      active: true,
    });
    setNewFundName('');
    setNewFundIsin('');
    showToast('Fondo añadido.', 'good');
  };

  const handleApplyRebalanceToUpdater = (buyMap) => {
    setPrefilledBuys({ map: buyMap, ts: Date.now() });
    setSubTab('overview');
    setActiveTool('update');
    showToast('Aportación repartida en el actualizador de valores.', 'good');
  };

  return h(
    'div',
    null,
    // Clean BBVA Header & Action Buttons
    h(
      'div',
      { className: 'page-header' },
      h(
        'div',
        null,
        h('h1', { className: 'page-title' }, 'Cartera de Inversiones'),
        h(
          'p',
          { className: 'page-subtitle' },
          latest
            ? `Última foto ${formatDateES(latest.date)} · ${invData.timeline.length} puntos · ● Precios ISIN automáticos${
                navFeedInfo.checkedAt ? ` (${navFeedInfo.checkedAt})` : ''
              }`
            : 'Importa tu Excel histórico o añade tus fondos para empezar.'
        )
      ),
      h(
        'div',
        { className: 'toolbar-group' },
        funds.length > 0 && latest
          ? h(
              'button',
              {
                type: 'button',
                className: `btn ${activeTool === 'contribution' ? '' : 'btn-primary'}`,
                onClick: () => {
                  setSubTab('overview');
                  setActiveTool(activeTool === 'contribution' ? null : 'contribution');
                },
              },
              activeTool === 'contribution' ? '▲ Cerrar aportación' : '➕ Registrar aportación'
            )
          : null,
        funds.length > 0 && latest
          ? h(
              'button',
              {
                type: 'button',
                className: 'btn',
                disabled: syncingNavs,
                onClick: handleRefreshIsinNavsNow,
                title: 'Consultar últimos valores liquidativos oficiales por ISIN',
              },
              syncingNavs ? '⏳ ISIN...' : '🔄 Precios ISIN'
            )
          : null,
        funds.length > 0
          ? h(
              'button',
              {
                type: 'button',
                className: `btn ${activeTool === 'rebalance' ? 'btn-primary' : ''}`,
                onClick: () => {
                  setSubTab('overview');
                  setActiveTool(activeTool === 'rebalance' ? null : 'rebalance');
                },
              },
              '⚖ Rebalancear'
            )
          : null,
        funds.length > 0
          ? h(
              'button',
              {
                type: 'button',
                className: `btn ${activeTool === 'update' ? 'btn-primary' : ''}`,
                onClick: () => {
                  setSubTab('overview');
                  setActiveTool(activeTool === 'update' ? null : 'update');
                },
              },
              activeTool === 'update' ? '▲ Cerrar tabla' : '✎ Valores'
            )
          : null,
        h(
          'button',
          { type: 'button', className: 'btn', onClick: () => setShowExcelModal(true) },
          '📥 Excel'
        )
      )
    ),

    // Sub-navigation Tabs
    h(
      'div',
      { style: { marginBottom: '16px', display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: '10px', alignItems: 'center' } },
      h(
        'div',
        { className: 'segmented' },
        h('button', { type: 'button', className: subTab === 'overview' ? 'active' : '', onClick: () => setSubTab('overview') }, 'Resumen'),
        h(
          'button',
          { type: 'button', className: subTab === 'history' ? 'active' : '', onClick: () => setSubTab('history') },
          `📅 Registro Diario (${invData.timeline.length})`
        ),
        h(
          'button',
          { type: 'button', className: subTab === 'annual' ? 'active' : '', onClick: () => setSubTab('annual') },
          `Anual (${annualSummaries.length})`
        ),
        h(
          'button',
          { type: 'button', className: subTab === 'funds' ? 'active' : '', onClick: () => setSubTab('funds') },
          `Fondos (${funds.length})`
        )
      ),
      (subTab === 'overview' || subTab === 'history') && invData.timeline.length > 0
        ? h(
            'div',
            { className: 'segmented' },
            h('button', { type: 'button', className: rangeFilter === '1M' ? 'active' : '', onClick: () => setRangeFilter('1M') }, '1M'),
            h('button', { type: 'button', className: rangeFilter === '3M' ? 'active' : '', onClick: () => setRangeFilter('3M') }, '3M'),
            h('button', { type: 'button', className: rangeFilter === 'YTD' ? 'active' : '', onClick: () => setRangeFilter('YTD') }, 'Año'),
            h('button', { type: 'button', className: rangeFilter === 'ALL' ? 'active' : '', onClick: () => setRangeFilter('ALL') }, 'Todo')
          )
        : null
    ),

    // Empty onboarding
    invData.timeline.length === 0 && funds.length === 0 && subTab === 'overview'
      ? h(
          'div',
          { className: 'card', style: { textAlign: 'center', padding: '40px 24px' } },
          h('h2', { style: { margin: '0 0 8px', fontSize: '18px' } }, 'Sin fondos configurados'),
          h(
            'p',
            { style: { color: 'var(--text-secondary)', maxWidth: '520px', margin: '0 auto 18px' } },
            'Importa FONDOS DE INVERSIÓN.xlsx o añade tus fondos manualmente.'
          ),
          h(
            'div',
            { style: { display: 'inline-flex', gap: '10px', flexWrap: 'wrap', justifyContent: 'center' } },
            h('button', { type: 'button', className: 'btn btn-primary', onClick: () => setShowExcelModal(true) }, '📥 Importar Excel'),
            h('button', { type: 'button', className: 'btn', onClick: () => setSubTab('funds') }, '+ Añadir fondos')
          )
        )
      : null,

    // TAB 1: OVERVIEW, TOOLS & CURVES
    subTab === 'overview' && funds.length > 0
      ? h(
          'div',
          null,
          // Clean 4-Card KPI Strip (Symmetric 2x2 on iPhone)
          latest
            ? h(
                'div',
                { className: 'kpi-grid' },
                h(
                  'div',
                  { className: 'kpi-card' },
                  h('div', { className: 'kpi-label' }, 'Valor de Cartera'),
                  h('div', { className: 'kpi-value num' }, formatEUR(latest.total)),
                  h(
                    'div',
                    { className: 'kpi-meta num' },
                    `Aportado ${formatEUR(latest.aportado)}`,
                    latest.drawdownPct < -0.05
                      ? h('span', { className: 'badge badge-danger' }, `${formatSignedPct(latest.drawdownPct)} s/ máx`)
                      : h('span', { className: 'badge badge-good' }, 'En máximos')
                  )
                ),
                h(
                  'div',
                  { className: 'kpi-card' },
                  h('div', { className: 'kpi-label' }, 'Ganancia Total'),
                  h(
                    'div',
                    { className: `kpi-value num ${latest.rentabilidadPct >= 0 ? 'text-good' : 'text-danger'}` },
                    formatSignedPct(latest.rentabilidadPct)
                  ),
                  h(
                    'div',
                    { className: 'kpi-meta num' },
                    h(
                      'span',
                      { className: `badge ${latest.ganancia >= 0 ? 'badge-good' : 'badge-danger'}` },
                      formatSignedEUR(latest.ganancia)
                    )
                  )
                ),
                h(
                  'div',
                  { className: 'kpi-card' },
                  h('div', { className: 'kpi-label' }, 'Rentabilidad TAE'),
                  h(
                    'div',
                    {
                      className: `kpi-value num ${(ann.xirrPct ?? 0) >= 0 ? 'text-good' : 'text-danger'}`,
                    },
                    ann.xirrPct !== null ? `${formatSignedPct(ann.xirrPct)}` : '—'
                  ),
                  h(
                    'div',
                    { className: 'kpi-meta num' },
                    ann.hasMultiYearHistory ? `Anualizada desde ${ann.inceptionYear}` : 'TIR anualizada',
                    ann.twrAnnualizedPct !== null
                      ? h('span', { className: 'badge badge-neutral' }, `TWR ${formatSignedPct(ann.twrAnnualizedPct)}`)
                      : null
                  )
                ),
                h(
                  'div',
                  { className: 'kpi-card' },
                  h('div', { className: 'kpi-label' }, 'Última Variación'),
                  h(
                    'div',
                    {
                      className: `kpi-value num ${latest.efectoMercadoEUR >= 0 ? 'text-good' : 'text-danger'}`,
                    },
                    latest.hasPrev ? formatSignedEUR(latest.efectoMercadoEUR) : '0,00 €'
                  ),
                  latest.hasPrev
                    ? h(
                        'div',
                        { className: 'kpi-meta num' },
                        `Mercado ${formatSignedPct(latest.efectoMercadoPct)}`,
                        Math.abs(latest.nuevaAportacionEUR) > 0.005
                          ? h('span', { className: 'badge badge-accent' }, `Ap. ${formatSignedEUR(latest.nuevaAportacionEUR)}`)
                          : null
                      )
                    : h('div', { className: 'kpi-meta' }, 'Foto inicial')
                )
              )
            : null,

          // Tool 0: 1-Step Contribution Registration (Only Fund + Date + Amount needed!)
          activeTool === 'contribution' && latest
            ? h(QuickContributionPanel, {
                funds,
                timeline: invData.timeline,
                byIsin: navFeedInfo.byIsin,
                pendingBudgetSync,
                onClearBudgetSync,
                onSuggestBudgetAllocation,
                onClose: () => setActiveTool(null),
                showToast,
              })
            : null,

          // Tool 1: Inline Daily NAV Updater
          activeTool === 'update' || !latest
            ? h(InlineQuickCurveUpdater, {
                funds,
                timeline: invData.timeline,
                pendingBudgetSync,
                prefilledBuys,
                onClearPrefilledBuys: () => setPrefilledBuys(null),
                onClearBudgetSync,
                onSuggestBudgetAllocation,
                onClose: latest ? () => setActiveTool(null) : null,
                showToast,
              })
            : null,

          // Tool 2: 4.1 Buy-Only DCA Rebalance Calculator
          activeTool === 'rebalance' && latest
            ? h(RebalanceCalculatorPanel, {
                funds,
                latestSnapshot: latest,
                defaultAmount: pendingBudgetSync ? pendingBudgetSync.amount : 150,
                onApplyToUpdater: handleApplyRebalanceToUpdater,
                onClose: () => setActiveTool(null),
                showToast,
              })
            : null,

          // Charts Grid: Total vs Aportado + Current Donut Distribution
          latest
            ? h(
                'div',
                { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 340px), 1fr))', gap: '16px', marginBottom: '16px' } },
                h(
                  'div',
                  { className: 'card' },
                  h(
                    'div',
                    { className: 'card-header' },
                    h(
                      'h3',
                      { className: 'card-title' },
                      portfolioChartMode === 'pct'
                        ? 'Curva de % Ganancia Acumulada'
                        : 'Valor Total vs Capital Aportado'
                    ),
                    h(
                      'div',
                      { className: 'segmented' },
                      h(
                        'button',
                        {
                          type: 'button',
                          className: portfolioChartMode === 'eur' ? 'active' : '',
                          onClick: () => setPortfolioChartMode('eur'),
                        },
                        '€'
                      ),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: portfolioChartMode === 'pct' ? 'active' : '',
                          onClick: () => setPortfolioChartMode('pct'),
                        },
                        '%'
                      )
                    )
                  ),
                  h(PortfolioEvolutionChart, { timeline: filteredTimeline, mode: portfolioChartMode })
                ),
                h(
                  'div',
                  { className: 'card' },
                  h(
                    'div',
                    { className: 'card-header' },
                    h('h3', { className: 'card-title' }, 'Distribución de Cartera')
                  ),
                  h(PortfolioDonutChart, { latestSnapshot: latest })
                )
              )
            : null,

          // Individual Fund Evolution Chart (Subidas, Bajadas, Entradas ◆, Precio Medio & Drawdown)
          latest
            ? h(
                'div',
                { className: 'card', style: { marginBottom: '16px' } },
                h(
                  'div',
                  { className: 'card-header' },
                  h('h3', { className: 'card-title' }, 'Curvas por Fondo y Puntos de Entrada'),
                  h(
                    'select',
                    {
                      className: 'select',
                      style: { width: '100%', maxWidth: '300px', padding: '6px 10px' },
                      value: selectedFundChart,
                      onChange: (e) => setSelectedFundChart(e.target.value),
                    },
                    h('option', { value: 'ALL' }, 'Comparar todos (% Ganancia)'),
                    funds.map((f) => h('option', { key: f.id, value: f.id }, `Detalle: ${f.name}`))
                  )
                ),
                h(FundEvolutionChart, {
                  funds,
                  timeline: filteredTimeline,
                  selectedFundId: selectedFundChart,
                })
              )
            : null,

          // 4.2 Positions Table with Precio Medio & Drawdown from Peak
          latest
            ? h(
                'div',
                { className: 'card', style: { marginBottom: '16px' } },
                h(
                  'div',
                  { className: 'card-header' },
                  h('h3', { className: 'card-title' }, `Posiciones Actuales · ${formatDateES(latest.date)}`)
                ),
                h(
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
                        h('th', null, 'Fondo'),
                        h('th', { className: 'text-right' }, 'Valor Liq.'),
                        h('th', { className: 'text-right' }, 'Precio Medio'),
                        h('th', { className: 'text-right' }, 'Desde Máx.'),
                        h('th', { className: 'text-right' }, 'Aportado'),
                        h('th', { className: 'text-right' }, 'Valor Total'),
                        h('th', { className: 'text-right' }, 'Ganancia'),
                        h('th', { className: 'text-right' }, 'TAE'),
                        h('th', { className: 'text-right' }, 'Últ. Mercado')
                      )
                    ),
                    h(
                      'tbody',
                      null,
                      latest.items.map((it) =>
                        h(
                          'tr',
                          { key: it.fundId },
                          h(
                            'td',
                            { className: 'mobile-full-cell' },
                            h(
                              'div',
                              { style: { display: 'flex', alignItems: 'center', gap: '8px', fontWeight: '700' } },
                              h('span', { className: 'legend-dot', style: { background: it.fund.color, flexShrink: 0 } }),
                              it.fund.name
                            ),
                            h(
                              'div',
                              { className: 'num', style: { fontSize: '11.5px', color: 'var(--text-muted)', marginLeft: '17px' } },
                              `${it.fund.isin ? `${it.fund.isin} · ` : ''}${formatShares(it.participaciones)} part.`
                            )
                          ),
                          h('td', { 'data-label': 'Valor Liq.', className: 'text-right num' }, formatNAV(it.valor)),
                          h(
                            'td',
                            { 'data-label': 'Precio Medio', className: 'text-right num' },
                            h('div', { style: { fontWeight: '600' } }, formatNAV(it.precioMedioCompra)),
                            h(
                              'div',
                              {
                                style: { fontSize: '11px' },
                                className: it.vsPrecioMedioPct >= 0 ? 'text-good' : 'text-danger',
                              },
                              formatSignedPct(it.vsPrecioMedioPct)
                            )
                          ),
                          h(
                            'td',
                            { 'data-label': 'Desde Máximo', className: 'text-right num' },
                            it.drawdownPct < -0.05
                              ? h('span', { className: 'badge badge-danger' }, formatSignedPct(it.drawdownPct))
                              : h('span', { className: 'badge badge-good' }, 'En máx.')
                          ),
                          h('td', { 'data-label': 'Aportado', className: 'text-right num' }, formatEUR(it.aportado)),
                          h(
                            'td',
                            { 'data-label': 'Valor Total', className: 'text-right num' },
                            h('div', { style: { fontWeight: '700' } }, formatEUR(it.total)),
                            h('div', { style: { fontSize: '11px', color: 'var(--text-muted)' } }, formatPct(it.pesoPct))
                          ),
                          h(
                            'td',
                            {
                              'data-label': 'Ganancia Total',
                              className: `text-right num ${it.ganancia >= 0 ? 'text-good' : 'text-danger'}`,
                              style: { fontWeight: '700' },
                            },
                            h('div', null, formatSignedPct(it.rentabilidadPct)),
                            h('div', { style: { fontSize: '11.5px' } }, formatSignedEUR(it.ganancia))
                          ),
                          h(
                            'td',
                            {
                              'data-label': 'TAE Anual',
                              className: `text-right num ${(it.annualizedXirrPct ?? 0) >= 0 ? 'text-good' : 'text-danger'}`,
                              style: { fontWeight: '700' },
                            },
                            it.annualizedXirrPct !== null ? formatSignedPct(it.annualizedXirrPct) : '—'
                          ),
                          h(
                            'td',
                            { 'data-label': 'Últ. Mercado', className: 'text-right num' },
                            it.hasPrev
                              ? h(
                                  'div',
                                  null,
                                  h(
                                    'span',
                                    { className: it.efectoMercadoEUR >= 0 ? 'text-good' : 'text-danger', style: { fontWeight: '600' } },
                                    `${formatSignedEUR(it.efectoMercadoEUR)} (${formatSignedPct(it.efectoMercadoPct ?? 0)})`
                                  ),
                                  Math.abs(it.nuevaAportacionEUR) > 0.005
                                    ? h('div', { style: { fontSize: '11px', color: 'var(--invest-color)' } }, `Ap. ${formatSignedEUR(it.nuevaAportacionEUR)}`)
                                    : null
                                )
                              : '—'
                          )
                        )
                      )
                    )
                  )
                )
              )
            : null,

          // Inline Daily P&L & Rise/Fall Register right on Overview (latest 8 sessions + 1-click full log)
          latest
            ? h(DailyGainLossRegisterPanel, {
                timeline: filteredTimeline,
                maxRows: 8,
                expandedSnapId,
                setExpandedSnapId,
                onEditSnapshot: (snap) => setSnapshotModalState({ mode: 'edit', snapshot: snap }),
                onDeleteSnapshot: async (snap) => {
                  await deleteSnapshot(snap.id);
                  showToast(`Registro del ${formatDateES(snap.date)} eliminado.`, 'good');
                },
                onOpenFullLog: () => setSubTab('history'),
              })
            : null
        )
      : null,

    // TAB 2: FULL DAILY GAIN/LOSS & RISE/FALL REGISTER
    subTab === 'history'
      ? h(DailyGainLossRegisterPanel, {
          timeline: filteredTimeline,
          maxRows: null,
          expandedSnapId,
          setExpandedSnapId,
          onEditSnapshot: (snap) => setSnapshotModalState({ mode: 'edit', snapshot: snap }),
          onDeleteSnapshot: async (snap) => {
            await deleteSnapshot(snap.id);
            showToast(`Registro del ${formatDateES(snap.date)} eliminado.`, 'good');
          },
          onOpenFullLog: null,
        })
      : null,

    // TAB 3: ANNUAL SUMMARY 2024-2026
    subTab === 'annual'
      ? h(AnnualSummaryPanel, { annualSummaries, funds, showToast })
      : null,

    // TAB 4: FUNDS CATALOG MANAGER
    subTab === 'funds'
      ? h(
          'div',
          { className: 'card' },
          h(
            'div',
            { className: 'card-header' },
            h(
              'div',
              null,
              h('h3', { className: 'card-title' }, 'Catálogo de Fondos y Activos'),
              h('p', { className: 'card-subtitle' }, 'Añade o gestiona los fondos indexados y ETFs de tu cartera.')
            )
          ),
          h(
            'form',
            {
              onSubmit: handleCreateFund,
              style: { display: 'flex', flexWrap: 'wrap', gap: '10px', marginBottom: '18px' },
            },
            h('input', {
              type: 'text',
              className: 'input',
              style: { flex: '2 1 220px' },
              placeholder: 'Nombre del fondo',
              value: newFundName,
              onChange: (e) => setNewFundName(e.target.value),
              required: true,
            }),
            h('input', {
              type: 'text',
              className: 'input num',
              style: { flex: '1 1 140px' },
              placeholder: 'ISIN',
              value: newFundIsin,
              onChange: (e) => setNewFundIsin(e.target.value),
            }),
            h('input', {
              type: 'color',
              value: newFundColor,
              onChange: (e) => setNewFundColor(e.target.value),
              style: { width: '44px', height: '38px', padding: '2px', borderRadius: '6px', border: '1px solid var(--border-strong)', background: 'transparent' },
            }),
            h('button', { type: 'submit', className: 'btn btn-primary' }, '+ Añadir Fondo')
          ),
          h(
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
                  h('th', null, 'Color'),
                  h('th', null, 'Fondo'),
                  h('th', null, 'ISIN'),
                  h('th', { className: 'text-right' }, '% Objetivo'),
                  h('th', null, 'Estado')
                )
              ),
              h(
                'tbody',
                null,
                funds.map((f) =>
                  h(
                    'tr',
                    { key: f.id },
                    h(
                      'td',
                      { 'data-label': 'Color' },
                      h('input', {
                        type: 'color',
                        value: f.color,
                        onChange: (e) => saveFund({ ...f, color: e.target.value }),
                        style: { width: '32px', height: '28px', border: 'none', background: 'transparent', cursor: 'pointer' },
                      })
                    ),
                    h('td', { 'data-label': 'Fondo', style: { fontWeight: '600' } }, f.name),
                    h('td', { 'data-label': 'ISIN', className: 'num text-muted' }, f.isin || '—'),
                    h(
                      'td',
                      { 'data-label': '% Objetivo', className: 'text-right num' },
                      f.targetWeightPct !== null && f.targetWeightPct !== undefined
                        ? formatPct(f.targetWeightPct)
                        : 'Auto'
                    ),
                    h(
                      'td',
                      { 'data-label': 'Estado' },
                      h(
                        'button',
                        {
                          type: 'button',
                          className: `btn btn-sm ${f.active !== false ? 'btn-good' : ''}`,
                          onClick: () => saveFund({ ...f, active: f.active === false }),
                        },
                        f.active !== false ? 'Activo' : 'Archivado'
                      )
                    )
                  )
                )
              )
            )
          )
        )
      : null,

    snapshotModalState
      ? h(ManualSnapshotModal, {
          modalState: snapshotModalState,
          funds,
          timeline: invData.timeline,
          onClose: () => setSnapshotModalState(null),
          onSaved: () => setSnapshotModalState(null),
          showToast,
        })
      : null,

    showExcelModal
      ? h(ExcelImportWizardModal, {
          onClose: () => setShowExcelModal(false),
          showToast,
        })
      : null
  );
}

/**
 * BBVA-Style Daily Gain/Loss & Rise/Fall Log ("Registro Diario de Subidas, Bajadas y Dinero Ganado/Perdido")
 * Shows day-by-day market P&L in € and %, per-fund daily breakdown, automatic 21:00 capture stamp, and daily P&L chart.
 */
function DailyGainLossRegisterPanel({
  timeline,
  maxRows = null,
  expandedSnapId,
  setExpandedSnapId,
  onEditSnapshot,
  onDeleteSnapshot,
  onOpenFullLog,
}) {
  const sessionsWithDelta = useMemo(
    () => (timeline || []).filter((s) => s.hasPrev),
    [timeline]
  );

  const stats = useMemo(() => {
    let netMarketEUR = 0;
    let upDays = 0;
    let downDays = 0;
    let bestSession = null;
    let worstSession = null;

    for (const s of sessionsWithDelta) {
      netMarketEUR = round2(netMarketEUR + s.efectoMercadoEUR);
      if (s.efectoMercadoEUR > 0.005) upDays += 1;
      else if (s.efectoMercadoEUR < -0.005) downDays += 1;
      if (!bestSession || s.efectoMercadoEUR > bestSession.efectoMercadoEUR) bestSession = s;
      if (!worstSession || s.efectoMercadoEUR < worstSession.efectoMercadoEUR) worstSession = s;
    }

    return { netMarketEUR, upDays, downDays, bestSession, worstSession };
  }, [sessionsWithDelta]);

  const reversedAll = useMemo(() => (timeline || []).slice().reverse(), [timeline]);
  const visibleRows = maxRows ? reversedAll.slice(0, maxRows) : reversedAll;

  const formatCaptureHint = (snap) => {
    if (snap.source !== 'auto-isin') return null;
    if (snap.createdAt) {
      const d = new Date(Number(snap.createdAt));
      if (!Number.isNaN(d.getTime())) {
        const dd = String(d.getDate()).padStart(2, '0');
        const mm = String(d.getMonth() + 1).padStart(2, '0');
        return `Capturado ${dd}/${mm}`;
      }
    }
    return 'Auto 21h';
  };

  return h(
    'div',
    null,
    // Summary KPIs when viewing full Daily Register tab
    !maxRows && sessionsWithDelta.length > 0
      ? h(
          'div',
          { className: 'kpi-grid' },
          h(
            'div',
            { className: 'kpi-card' },
            h('div', { className: 'kpi-label' }, 'Resultado Mercado (Rango)'),
            h(
              'div',
              { className: `kpi-value num ${stats.netMarketEUR >= 0 ? 'text-good' : 'text-danger'}` },
              formatSignedEUR(stats.netMarketEUR)
            ),
            h('div', { className: 'kpi-meta' }, `En ${sessionsWithDelta.length} cierres registrados`)
          ),
          h(
            'div',
            { className: 'kpi-card' },
            h('div', { className: 'kpi-label' }, 'Sesiones Subida vs Bajada'),
            h(
              'div',
              { className: 'kpi-value num' },
              h('span', { className: 'text-good' }, `${stats.upDays} ▲`),
              ' · ',
              h('span', { className: 'text-danger' }, `${stats.downDays} ▼`)
            ),
            h(
              'div',
              { className: 'kpi-meta num' },
              `${formatPct((stats.upDays / Math.max(1, sessionsWithDelta.length)) * 100)} cierres en positivo`
            )
          ),
          h(
            'div',
            { className: 'kpi-card' },
            h('div', { className: 'kpi-label' }, 'Mejor Día'),
            h(
              'div',
              { className: 'kpi-value num text-good' },
              stats.bestSession ? formatSignedEUR(stats.bestSession.efectoMercadoEUR) : '0,00 €'
            ),
            h(
              'div',
              { className: 'kpi-meta num' },
              stats.bestSession
                ? `${formatDateES(stats.bestSession.date)} (${formatSignedPct(stats.bestSession.efectoMercadoPct)})`
                : '—'
            )
          ),
          h(
            'div',
            { className: 'kpi-card' },
            h('div', { className: 'kpi-label' }, 'Mayor Bajada Diaria'),
            h(
              'div',
              { className: 'kpi-value num text-danger' },
              stats.worstSession && stats.worstSession.efectoMercadoEUR < 0
                ? formatSignedEUR(stats.worstSession.efectoMercadoEUR)
                : '0,00 €'
            ),
            h(
              'div',
              { className: 'kpi-meta num' },
              stats.worstSession && stats.worstSession.efectoMercadoEUR < 0
                ? `${formatDateES(stats.worstSession.date)} (${formatSignedPct(stats.worstSession.efectoMercadoPct)})`
                : 'Sin caídas en rango'
            )
          )
        )
      : null,

    h(
      'div',
      { className: 'card' },
      h(
        'div',
        { className: 'card-header' },
        h(
          'div',
          null,
          h(
            'h3',
            { className: 'card-title' },
            maxRows
              ? '📅 Registro Diario: Subidas, Bajadas y Ganancia/Pérdida por Día'
              : `📅 Registro Diario Completo (${reversedAll.length} cierres)`
          ),
          h(
            'p',
            { className: 'card-subtitle' },
            'Cada noche (L–V ~21:05) se añade el cierre oficial (D+1 de las gestoras), separando el dinero ganado/perdido por mercado de tus aportaciones.'
          )
        ),
        onOpenFullLog && reversedAll.length > maxRows
          ? h(
              'button',
              { type: 'button', className: 'btn btn-sm', onClick: onOpenFullLog },
              `Ver los ${reversedAll.length} días →`
            )
          : null
      ),

      // Visual Daily Gain / Loss Bar Chart
      sessionsWithDelta.length > 0
        ? h(
            'div',
            { style: { marginBottom: '16px' } },
            h(DailyMarketGainChart, { timeline })
          )
        : null,

      visibleRows.length === 0
        ? h('div', { className: 'empty-state' }, 'No hay cierres diarios guardados todavía.')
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
                  h('th', null, 'Fecha Valor'),
                  h('th', { className: 'text-right' }, 'Ganado / Perdido Día'),
                  h('th', { className: 'text-right' }, 'Subida / Bajada %'),
                  h('th', null, 'Detalle Diario por Fondo'),
                  h('th', { className: 'text-right' }, 'Saldo Cartera'),
                  h('th', { className: 'text-right' }, 'Ganancia Acum.'),
                  h('th', { className: 'text-right' }, 'Acciones')
                )
              ),
              h(
                'tbody',
                null,
                visibleRows.map((snap) => {
                  const isOpen = expandedSnapId === snap.id;
                  const isUp = snap.efectoMercadoEUR >= 0;
                  const captureLabel = formatCaptureHint(snap);

                  return [
                    h(
                      'tr',
                      {
                        key: snap.id,
                        style: { cursor: 'pointer' },
                        onClick: () => setExpandedSnapId(isOpen ? null : snap.id),
                      },
                      // 1. Date + Auto/Contribution Badges
                      h(
                        'td',
                        { 'data-label': 'Fecha Valor', className: 'num', style: { whiteSpace: 'nowrap' } },
                        h(
                          'div',
                          { style: { fontWeight: '700', display: 'inline-flex', alignItems: 'center', gap: '6px' } },
                          `${isOpen ? '▼' : '▶'} ${formatDateES(snap.date)}`
                        ),
                        h(
                          'div',
                          { style: { display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '3px' } },
                          snap.source === 'auto-isin'
                            ? h('span', { className: 'badge badge-accent', style: { fontSize: '10px' } }, `🤖 ${captureLabel || 'Auto ISIN'}`)
                            : null,
                          snap.hasPrev && Math.abs(snap.nuevaAportacionEUR) > 0.005
                            ? h('span', { className: 'badge badge-neutral', style: { fontSize: '10px' } }, `◆ Compra ${formatSignedEUR(snap.nuevaAportacionEUR)}`)
                            : null
                        )
                      ),

                      // 2. Money Gained / Lost That Day (€)
                      h(
                        'td',
                        {
                          'data-label': 'Ganado / Perdido Día',
                          className: `text-right num ${!snap.hasPrev ? 'text-muted' : isUp ? 'text-good' : 'text-danger'}`,
                          style: { fontWeight: '800', fontSize: '14px', whiteSpace: 'nowrap' },
                        },
                        snap.hasPrev ? formatSignedEUR(snap.efectoMercadoEUR) : 'Inicio'
                      ),

                      // 3. Daily Market Rise / Fall (%)
                      h(
                        'td',
                        { 'data-label': 'Subida / Bajada %', className: 'text-right num', style: { whiteSpace: 'nowrap' } },
                        snap.hasPrev
                          ? h(
                              'span',
                              { className: `badge ${isUp ? 'badge-good' : 'badge-danger'}` },
                              `${isUp ? '▲ ' : '▼ '}${formatSignedPct(snap.efectoMercadoPct)}`
                            )
                          : h('span', { className: 'text-muted' }, '—')
                      ),

                      // 4. Per-Fund Daily Breakdown Pills
                      h(
                        'td',
                        { 'data-label': 'Por Fondos', className: 'num' },
                        snap.hasPrev
                          ? h(
                              'div',
                              { style: { display: 'flex', flexWrap: 'wrap', gap: '6px', justifyContent: 'flex-start' } },
                              snap.items.map((it) =>
                                h(
                                  'span',
                                  {
                                    key: it.fundId,
                                    style: {
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '4px',
                                      fontSize: '11.5px',
                                      padding: '2px 7px',
                                      borderRadius: '6px',
                                      background: 'var(--bg-elevated)',
                                      border: '1px solid var(--border-color)',
                                    },
                                  },
                                  h('span', { className: 'legend-dot', style: { background: it.fund.color, width: '7px', height: '7px' } }),
                                  h('span', { style: { color: 'var(--text-secondary)' } }, it.fund.name.split(' ')[0]),
                                  h(
                                    'strong',
                                    {
                                      className:
                                        Math.abs(it.efectoMercadoEUR) < 0.005
                                          ? 'text-muted'
                                          : it.efectoMercadoEUR > 0
                                          ? 'text-good'
                                          : 'text-danger',
                                    },
                                    formatSignedEUR(it.efectoMercadoEUR)
                                  )
                                )
                              )
                            )
                          : h('span', { className: 'text-muted', style: { fontSize: '12px' } }, 'Punto base inicial')
                      ),

                      // 5. Closing Portfolio Balance
                      h(
                        'td',
                        { 'data-label': 'Saldo Cartera', className: 'text-right num', style: { fontWeight: '700', whiteSpace: 'nowrap' } },
                        formatEUR(snap.total)
                      ),

                      // 6. Cumulative Total Gain up to that day
                      h(
                        'td',
                        {
                          'data-label': 'Ganancia Acum.',
                          className: `text-right num ${snap.ganancia >= 0 ? 'text-good' : 'text-danger'}`,
                          style: { fontWeight: '600', whiteSpace: 'nowrap' },
                        },
                        `${formatSignedEUR(snap.ganancia)} (${formatSignedPct(snap.rentabilidadPct)})`
                      ),

                      // 7. Actions
                      h(
                        'td',
                        { 'data-label': 'Acciones', className: 'text-right', style: { whiteSpace: 'nowrap' }, onClick: (e) => e.stopPropagation() },
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'btn btn-ghost btn-sm',
                            onClick: () => onEditSnapshot(snap),
                          },
                          'Editar'
                        ),
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'btn btn-ghost btn-sm text-danger',
                            onClick: () => onDeleteSnapshot(snap),
                          },
                          '✕'
                        )
                      )
                    ),

                    // Expanded Fund-by-Fund NAV & Euro Detail Card
                    isOpen
                      ? h(
                          'tr',
                          { key: `${snap.id}_detail` },
                          h(
                            'td',
                            { colSpan: '7', className: 'mobile-full-cell', style: { background: 'var(--bg-elevated)', padding: '12px 16px' } },
                            h(
                              'div',
                              { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: '10px' } },
                              snap.items.map((it) =>
                                h(
                                  'div',
                                  {
                                    key: it.fundId,
                                    className: 'num',
                                    style: {
                                      padding: '10px 12px',
                                      borderRadius: '8px',
                                      background: 'var(--bg-surface)',
                                      border: '1px solid var(--border-color)',
                                      borderLeft: `3px solid ${it.fund.color}`,
                                      fontSize: '12px',
                                    },
                                  },
                                  h('div', { style: { fontWeight: '700', marginBottom: '4px' } }, it.fund.name),
                                  h(
                                    'div',
                                    {
                                      style: { fontWeight: '700', marginBottom: '3px' },
                                      className: it.efectoMercadoEUR >= 0 ? 'text-good' : 'text-danger',
                                    },
                                    `En el día: ${formatSignedEUR(it.efectoMercadoEUR)} (${formatSignedPct(it.efectoMercadoPct ?? 0)})`
                                  ),
                                  h(
                                    'div',
                                    { style: { color: 'var(--text-secondary)' } },
                                    it.prevValor
                                      ? `NAV: ${formatNAV(it.prevValor)} → ${formatNAV(it.valor)}`
                                      : `NAV: ${formatNAV(it.valor)}`
                                  ),
                                  h('div', null, `Part.: ${formatShares(it.participaciones)} · Total: `, h('strong', null, formatEUR(it.total))),
                                  h(
                                    'div',
                                    { className: it.ganancia >= 0 ? 'text-good' : 'text-danger' },
                                    `Ganancia acum.: ${formatSignedEUR(it.ganancia)} (${formatSignedPct(it.rentabilidadPct)})`
                                  )
                                )
                              )
                            )
                          )
                        )
                      : null,
                  ];
                })
              )
            )
          )
    )
  );
}

/**
 * 1-Step Contribution Panel: User only specifies Fund + Date + Amount (€)!
 * Automatically resolves official ISIN NAV, computes new shares, marks ◆ on curve,
 * and forward-propagates across any newer auto-snapshots.
 */
function QuickContributionPanel({
  funds,
  timeline,
  byIsin,
  pendingBudgetSync,
  onClearBudgetSync,
  onSuggestBudgetAllocation,
  onClose,
  showToast,
}) {
  const activeFunds = useMemo(() => funds.filter((f) => f.active !== false), [funds]);
  const [fundId, setFundId] = useState(() => (activeFunds[0] ? activeFunds[0].id : ''));
  const [date, setDate] = useState(() =>
    pendingBudgetSync && pendingBudgetSync.date ? pendingBudgetSync.date : todayISO()
  );
  const [amountStr, setAmountStr] = useState(() =>
    pendingBudgetSync && pendingBudgetSync.amount
      ? String(pendingBudgetSync.amount).replace('.', ',')
      : ''
  );
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [customNavStr, setCustomNavStr] = useState('');
  const [customSharesStr, setCustomSharesStr] = useState('');

  const selectedFund = activeFunds.find((f) => f.id === fundId) || activeFunds[0];
  const autoNavInfo = useMemo(
    () =>
      selectedFund
        ? resolveFundNavForDate(selectedFund, date, byIsin, timeline)
        : { valor: 0, source: 'none' },
    [selectedFund, date, byIsin, timeline]
  );

  const amountNum = round2(parseFlexibleNumber(amountStr) || 0);
  const customNavNum = round4(parseFlexibleNumber(customNavStr));
  const customSharesNum = round4(parseFlexibleNumber(customSharesStr));

  const effectiveNav =
    Number.isFinite(customNavNum) && customNavNum > 0 ? customNavNum : autoNavInfo.valor;
  const previewShares =
    Number.isFinite(customSharesNum) && customSharesNum > 0
      ? customSharesNum
      : amountNum > 0 && effectiveNav > 0
      ? round4(amountNum / effectiveNav)
      : 0;

  const handleSubmit = async (e) => {
    e.preventDefault();
    try {
      const res = buildContributionUpserts({
        funds,
        timeline,
        byIsin,
        fundId: selectedFund.id,
        date,
        amountEUR: amountNum,
        overrideNav: Number.isFinite(customNavNum) && customNavNum > 0 ? customNavNum : null,
        overrideAddedShares:
          Number.isFinite(customSharesNum) && customSharesNum > 0 ? customSharesNum : null,
        linkedTransactionId: pendingBudgetSync ? pendingBudgetSync.transactionId : null,
      });

      const savedList = await saveSnapshotsBulk(res.upserts);
      const primarySaved = savedList[0];

      showToast(
        `Aportación registrada: +${formatEUR(res.addAmount)} (+${formatShares(res.addedShares)} part.) en ${selectedFund.name.split(' ')[0]}.`,
        'good'
      );

      if (pendingBudgetSync) {
        onClearBudgetSync();
      } else if (primarySaved && onSuggestBudgetAllocation) {
        onSuggestBudgetAllocation({
          snapshotId: primarySaved.id,
          date,
          amount: res.addAmount,
        });
      }
      if (onClose) onClose();
    } catch (err) {
      showToast(err.message || 'Revisa los datos de la aportación.', 'danger');
    }
  };

  return h(
    'div',
    {
      className: 'card',
      style: { marginBottom: '16px', borderLeft: '4px solid var(--good)' },
    },
    h(
      'div',
      { className: 'card-header' },
      h(
        'div',
        null,
        h('h3', { className: 'card-title' }, '➕ Registrar Nueva Aportación a un Fondo'),
        h(
          'p',
          { className: 'card-subtitle' },
          'Solo indica el fondo, la fecha y el importe en euros: las participaciones y la curva se calculan solas con el Valor Liquidativo por ISIN.'
        )
      ),
      onClose
        ? h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: onClose }, '✕')
        : null
    ),
    h(
      'form',
      { onSubmit: handleSubmit, className: 'form-grid' },
      h(
        'div',
        { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px' } },
        h(
          'div',
          { className: 'field' },
          h('label', null, 'Fondo'),
          h(
            'select',
            {
              className: 'select',
              value: selectedFund ? selectedFund.id : '',
              onChange: (e) => setFundId(e.target.value),
            },
            activeFunds.map((f) => h('option', { key: f.id, value: f.id }, f.name))
          )
        ),
        h(
          'div',
          { className: 'field' },
          h('label', null, 'Fecha de ejecución'),
          h(
            'div',
            { style: { display: 'flex', gap: '4px' } },
            h('button', { type: 'button', className: 'btn btn-sm', onClick: () => setDate(shiftISODate(date, -1)) }, '◀'),
            h('input', {
              type: 'date',
              className: 'input num',
              value: date,
              onChange: (e) => setDate(e.target.value),
              required: true,
            }),
            h('button', { type: 'button', className: 'btn btn-sm', onClick: () => setDate(shiftISODate(date, 1)) }, '▶')
          )
        ),
        h(
          'div',
          { className: 'field' },
          h('label', null, 'Importe aportado (€)'),
          h('input', {
            type: 'text',
            inputMode: 'decimal',
            className: 'input num',
            style: { fontWeight: '800' },
            placeholder: 'Ej: 150,00',
            value: amountStr,
            onChange: (e) => setAmountStr(e.target.value),
            required: true,
          })
        )
      ),

      // Live Automatic NAV & Shares Calculation Preview
      h(
        'div',
        {
          className: 'num',
          style: {
            padding: '10px 12px',
            borderRadius: '8px',
            background: 'var(--bg-elevated)',
            border: '1px solid var(--border-color)',
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '10px',
            fontSize: '12.5px',
          },
        },
        h(
          'div',
          null,
          'NAV aplicado: ',
          h('strong', null, effectiveNav > 0 ? formatNAV(effectiveNav) : '—'),
          amountNum > 0 && previewShares > 0
            ? [
                ' → Participaciones a sumar: ',
                h('strong', { className: 'text-good' }, `+${formatShares(previewShares)} part.`),
              ]
            : null
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'btn btn-ghost btn-sm',
            onClick: () => setShowAdvanced(!showAdvanced),
          },
          showAdvanced ? 'Ocultar ajuste exacto ▲' : '⚙ Ajustar NAV/part. de MyInvestor'
        )
      ),

      showAdvanced
        ? h(
            'div',
            { className: 'form-row' },
            h(
              'div',
              { className: 'field' },
              h('label', null, 'Valor liquidativo exacto de compra (opcional)'),
              h('input', {
                type: 'text',
                inputMode: 'decimal',
                className: 'input num',
                placeholder: effectiveNav > 0 ? String(effectiveNav).replace('.', ',') : 'Auto',
                value: customNavStr,
                onChange: (e) => setCustomNavStr(e.target.value),
              })
            ),
            h(
              'div',
              { className: 'field' },
              h('label', null, 'Participaciones exactas asignadas (opcional)'),
              h('input', {
                type: 'text',
                inputMode: 'decimal',
                className: 'input num',
                placeholder: previewShares > 0 ? String(previewShares).replace('.', ',') : 'Auto',
                value: customSharesStr,
                onChange: (e) => setCustomSharesStr(e.target.value),
              })
            )
          )
        : null,

      h(
        'div',
        { style: { display: 'flex', justifyContent: 'flex-end', gap: '8px' } },
        onClose
          ? h('button', { type: 'button', className: 'btn', onClick: onClose }, 'Cancelar')
          : null,
        h('button', { type: 'submit', className: 'btn btn-primary' }, '✓ Guardar Aportación y Marcar en Curva')
      )
    )
  );
}

/**
 * 4.1 Buy-Only DCA Rebalance Calculator ("¿Dónde meto mi próxima aportación?")
 */
function RebalanceCalculatorPanel({
  funds,
  latestSnapshot,
  defaultAmount = 150,
  onApplyToUpdater,
  onClose,
  showToast,
}) {
  const activeFunds = useMemo(() => funds.filter((f) => f.active !== false), [funds]);
  const [contribStr, setContribStr] = useState(() => String(defaultAmount || 150).replace('.', ','));
  const [weightsStrMap, setWeightsStrMap] = useState(() => {
    const init = getInitialTargetWeightsMap(funds, latestSnapshot);
    const out = {};
    for (const [k, v] of Object.entries(init)) out[k] = String(v).replace('.', ',');
    return out;
  });

  const numericWeights = useMemo(() => {
    const out = {};
    for (const f of activeFunds) {
      out[f.id] = Math.max(0, round2(parseFlexibleNumber(weightsStrMap[f.id]) || 0));
    }
    return out;
  }, [activeFunds, weightsStrMap]);

  const contribNum = Math.max(0, round2(parseFlexibleNumber(contribStr) || 0));

  const plan = useMemo(
    () => computeRebalancePlan(funds, latestSnapshot, numericWeights, contribNum),
    [funds, latestSnapshot, numericWeights, contribNum]
  );

  const handleSaveTargetWeights = async () => {
    if (Math.abs(plan.weightSumPct - 100) > 0.05) {
      showToast(`Los pesos objetivo deben sumar 100% (actual: ${formatPct(plan.weightSumPct)}).`, 'warn');
      return;
    }
    for (const f of activeFunds) {
      await saveFund({ ...f, targetWeightPct: numericWeights[f.id] });
    }
    showToast('Pesos objetivo guardados en tu cartera.', 'good');
  };

  const handleTransferToUpdater = () => {
    const buyMap = {};
    for (const r of plan.rows) {
      if (r.buyEUR > 0) buyMap[r.fundId] = r.buyEUR;
    }
    onApplyToUpdater(buyMap);
  };

  return h(
    'div',
    {
      className: 'card',
      style: { marginBottom: '16px', borderLeft: '4px solid var(--aqua)' },
    },
    h(
      'div',
      { className: 'card-header' },
      h(
        'div',
        null,
        h('h3', { className: 'card-title' }, '⚖ Calculadora de Rebalanceo DCA (Sin Vender)'),
        h(
          'p',
          { className: 'card-subtitle' },
          'Reparte tu próxima aportación únicamente entre los fondos infraponderados para acercarte a tu % objetivo.'
        )
      ),
      h(
        'div',
        { className: 'toolbar-group' },
        h(
          'span',
          {
            className: `badge num ${Math.abs(plan.weightSumPct - 100) <= 0.05 ? 'badge-good' : 'badge-warn'}`,
          },
          `Objetivos: ${formatPct(plan.weightSumPct)}`
        ),
        h(
          'button',
          { type: 'button', className: 'btn btn-sm', onClick: handleSaveTargetWeights },
          'Guardar % objetivo'
        ),
        onClose
          ? h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: onClose }, '✕')
          : null
      )
    ),

    // Contribution Input + Quick Preset Chips
    h(
      'div',
      {
        style: {
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          marginBottom: '14px',
          padding: '10px 12px',
          borderRadius: '8px',
          background: 'var(--bg-elevated)',
          border: '1px solid var(--border-color)',
        },
      },
      h(
        'div',
        { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '10px' } },
        h('label', { style: { fontWeight: '700', fontSize: '13px' } }, 'Próxima aportación (€):'),
        h('input', {
          type: 'text',
          inputMode: 'decimal',
          className: 'input num',
          style: { width: '120px', fontWeight: '800' },
          value: contribStr,
          onChange: (e) => setContribStr(e.target.value),
        }),
        h(
          'div',
          { style: { display: 'flex', flexWrap: 'wrap', gap: '5px' } },
          [100, 150, 250, 500].map((preset) =>
            h(
              'button',
              {
                key: preset,
                type: 'button',
                className: 'chip-btn num',
                onClick: () => setContribStr(String(preset)),
              },
              `${preset} €`
            )
          )
        )
      ),
      contribNum > 0
        ? h(
            'button',
            { type: 'button', className: 'btn btn-primary btn-sm', onClick: handleTransferToUpdater },
            'Pasar compra al actualizador ⚡'
          )
        : null
    ),

    h(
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
            h('th', null, 'Fondo'),
            h('th', { className: 'text-right' }, 'Peso Actual'),
            h('th', { className: 'text-right' }, '% Objetivo'),
            h('th', { className: 'text-right' }, 'Desviación'),
            h('th', { className: 'text-right' }, 'Aportar Ahora'),
            h('th', { className: 'text-right' }, 'Peso Final')
          )
        ),
        h(
          'tbody',
          null,
          plan.rows.map((r) =>
            h(
              'tr',
              { key: r.fundId },
              h(
                'td',
                { 'data-label': 'Fondo' },
                h(
                  'div',
                  { style: { display: 'inline-flex', alignItems: 'center', gap: '7px', fontWeight: '700' } },
                  h('span', { className: 'legend-dot', style: { background: r.fund.color, flexShrink: 0 } }),
                  r.fund.name
                )
              ),
              h(
                'td',
                { 'data-label': 'Peso Actual', className: 'text-right num' },
                `${formatPct(r.currentPct)} (${formatEUR(r.currentTotal)})`
              ),
              h(
                'td',
                { 'data-label': '% Objetivo', className: 'text-right num' },
                h('input', {
                  type: 'text',
                  inputMode: 'decimal',
                  className: 'input num',
                  style: { width: '76px', padding: '4px 8px', textAlign: 'right', display: 'inline-block' },
                  value: weightsStrMap[r.fundId] ?? '',
                  onChange: (e) =>
                    setWeightsStrMap({ ...weightsStrMap, [r.fundId]: e.target.value }),
                })
              ),
              h(
                'td',
                {
                  'data-label': 'Desviación',
                  className: `text-right num ${Math.abs(r.gapPct) <= 1 ? 'text-good' : 'text-warn'}`,
                },
                `${formatSignedPct(r.gapPct).replace(' %', ' pp')}`
              ),
              h(
                'td',
                { 'data-label': 'Aportar Ahora', className: 'text-right num' },
                r.buyEUR > 0
                  ? h(
                      'div',
                      null,
                      h('span', { className: 'badge badge-good', style: { fontSize: '12.5px' } }, `+${formatEUR(r.buyEUR)}`),
                      r.estShares > 0
                        ? h('div', { style: { fontSize: '11px', color: 'var(--text-muted)' } }, `≈ +${formatShares(r.estShares)} part.`)
                        : null
                    )
                  : h('span', { className: 'text-muted' }, '0,00 €')
              ),
              h(
                'td',
                { 'data-label': 'Peso Final', className: 'text-right num', style: { fontWeight: '700' } },
                formatPct(r.postPct)
              )
            )
          )
        )
      )
    )
  );
}

/**
 * Inline Daily/Weekly Curve Updater (with 2D Arrow-Key Grid Navigation)
 */
function InlineQuickCurveUpdater({
  funds,
  timeline,
  pendingBudgetSync,
  prefilledBuys,
  onClearPrefilledBuys,
  onClearBudgetSync,
  onSuggestBudgetAllocation,
  onClose,
  showToast,
}) {
  const gridRef = useRef(null);
  const [date, setDate] = useState(() =>
    pendingBudgetSync && pendingBudgetSync.date ? pendingBudgetSync.date : todayISO()
  );
  const [rows, setRows] = useState(() => buildPrefilledSnapshotDraft(funds, timeline, date).rows);
  const [openBuyFundId, setOpenBuyFundId] = useState(null);
  const [buyAmount, setBuyAmount] = useState('');
  const [buyShares, setBuyShares] = useState('');

  useEffect(() => {
    const baseRows = buildPrefilledSnapshotDraft(funds, timeline, date).rows;
    if (prefilledBuys && prefilledBuys.map) {
      const nextRows = baseRows.map((r) => {
        const addEur = Number(prefilledBuys.map[r.fundId]) || 0;
        if (addEur <= 0) return r;
        const nav = round4(parseFlexibleNumber(r.valor) || r.prevValor || 0);
        const curAp = round2(parseFlexibleNumber(r.aportado) || 0);
        const curPart = round4(parseFlexibleNumber(r.participaciones) || 0);
        const addPart = nav > 0 ? round4(addEur / nav) : 0;
        return {
          ...r,
          aportado: String(round2(curAp + addEur)).replace('.', ','),
          participaciones: String(round4(curPart + addPart)).replace('.', ','),
        };
      });
      setRows(nextRows);
      if (onClearPrefilledBuys) onClearPrefilledBuys();
    } else {
      setRows(baseRows);
    }
  }, [date, funds, timeline, prefilledBuys]);

  const existingSnapForDate = useMemo(
    () => timeline.find((s) => s.date === date) || null,
    [timeline, date]
  );

  const refPriorSnap = useMemo(() => {
    for (let i = timeline.length - 1; i >= 0; i--) {
      if (timeline[i].date < date) return timeline[i];
    }
    return null;
  }, [timeline, date]);

  const updateRowField = (fundId, field, val) => {
    setRows((prev) => prev.map((r) => (r.fundId === fundId ? { ...r, [field]: val } : r)));
  };

  const applyQuickPurchase = (row) => {
    const addEur = round2(parseFlexibleNumber(buyAmount) || 0);
    const nav = round4(parseFlexibleNumber(row.valor) || row.prevValor || 0);
    let addSh = round4(parseFlexibleNumber(buyShares));
    if ((!Number.isFinite(addSh) || addSh <= 0) && addEur > 0 && nav > 0) {
      addSh = round4(addEur / nav);
    }
    if (addEur <= 0) {
      showToast('Introduce el importe aportado en la compra.', 'warn');
      return;
    }
    const curAp = round2(parseFlexibleNumber(row.aportado) || 0);
    const curPart = round4(parseFlexibleNumber(row.participaciones) || 0);
    updateRowField(row.fundId, 'aportado', String(round2(curAp + addEur)).replace('.', ','));
    if (Number.isFinite(addSh) && addSh > 0) {
      updateRowField(row.fundId, 'participaciones', String(round4(curPart + addSh)).replace('.', ','));
    }
    setOpenBuyFundId(null);
    setBuyAmount('');
    setBuyShares('');
  };

  const focusCell = (rIdx, cIdx) => {
    if (!gridRef.current) return;
    const target = gridRef.current.querySelector(
      `input[data-grid-row="${rIdx}"][data-grid-col="${cIdx}"]`
    );
    if (target) {
      target.focus();
      if (typeof target.select === 'function') target.select();
    }
  };

  const handleCellKeyDown = (e, rIdx, cIdx) => {
    const input = e.currentTarget;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (rIdx + 1 < rows.length) focusCell(rIdx + 1, cIdx);
      else focusCell(0, cIdx);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (rIdx - 1 >= 0) focusCell(rIdx - 1, cIdx);
      else focusCell(rows.length - 1, cIdx);
    } else if (e.key === 'ArrowRight') {
      const atEnd =
        input.selectionStart === null ||
        (input.selectionStart === input.value.length && input.selectionEnd === input.value.length);
      if (atEnd && cIdx < 2) {
        e.preventDefault();
        focusCell(rIdx, cIdx + 1);
      }
    } else if (e.key === 'ArrowLeft') {
      const atStart =
        input.selectionStart === null ||
        (input.selectionStart === 0 && input.selectionEnd === 0);
      if (atStart && cIdx > 0) {
        e.preventDefault();
        focusCell(rIdx, cIdx - 1);
      }
    }
  };

  const computedRows = rows.map((r) => {
    const valor = round4(parseFlexibleNumber(r.valor) || 0);
    const aportado = round2(parseFlexibleNumber(r.aportado) || 0);
    const participaciones = round4(parseFlexibleNumber(r.participaciones) || 0);
    const total = round2(valor * participaciones);
    const ganancia = round2(total - aportado);
    const rentPct = aportado > 0 ? round2((total / aportado - 1) * 100) : 0;
    const prevIt = refPriorSnap ? refPriorSnap.items.find((x) => x.fundId === r.fundId) : null;
    const nuevaAp = prevIt ? round2(aportado - prevIt.aportado) : 0;
    const efMercado = prevIt ? round2(total - prevIt.total - nuevaAp) : 0;
    return {
      ...r,
      numValor: valor,
      numAportado: aportado,
      numParticipaciones: participaciones,
      numTotal: total,
      ganancia,
      rentPct,
      nuevaAp,
      efMercado,
    };
  });

  const sumTotal = round2(computedRows.reduce((a, r) => a + r.numTotal, 0));
  const sumAportado = round2(computedRows.reduce((a, r) => a + r.numAportado, 0));
  const sumGanancia = round2(sumTotal - sumAportado);
  const sumRentPct = sumAportado > 0 ? round2((sumTotal / sumAportado - 1) * 100) : 0;
  const totalNewContribution = refPriorSnap ? round2(sumAportado - refPriorSnap.aportado) : 0;
  const totalMarketDelta = refPriorSnap ? round2(sumTotal - refPriorSnap.total - totalNewContribution) : 0;

  const handleSaveInline = async (e) => {
    e.preventDefault();
    if (!date) return;
    const items = computedRows.map((r) => ({
      fundId: r.fundId,
      valor: r.numValor,
      aportado: r.numAportado,
      participaciones: r.numParticipaciones,
      total: r.numTotal,
    }));

    const wasNewDate = !existingSnapForDate;
    const saved = await saveSnapshotWithItems(
      {
        id: existingSnapForDate ? existingSnapForDate.id : undefined,
        date,
        source: 'manual',
        linkedTransactionId: pendingBudgetSync ? pendingBudgetSync.transactionId : null,
      },
      items
    );

    showToast(
      wasNewDate
        ? `Nuevo punto guardado (${formatDateES(date)} · ${formatEUR(sumTotal)}).`
        : `Valores del ${formatDateES(date)} actualizados (${formatEUR(sumTotal)}).`,
      'good'
    );

    if (pendingBudgetSync) {
      onClearBudgetSync();
    } else if (wasNewDate && totalNewContribution > 0.01 && onSuggestBudgetAllocation) {
      onSuggestBudgetAllocation({
        snapshotId: saved.id,
        date: saved.date,
        amount: totalNewContribution,
      });
    }
    if (onClose) onClose();
  };

  return h(
    'div',
    {
      className: 'card',
      style: { marginBottom: '16px', borderLeft: '4px solid var(--accent)' },
      ref: gridRef,
    },
    h(
      'form',
      { onSubmit: handleSaveInline },
      h(
        'div',
        { className: 'card-header', style: { marginBottom: '10px' } },
        h(
          'div',
          null,
          h(
            'div',
            { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' } },
            h('h3', { className: 'card-title' }, '⚡ Actualizar Valores de Fondos'),
            existingSnapForDate
              ? h('span', { className: 'badge badge-warn' }, `Editando ${formatDateES(date)}`)
              : h('span', { className: 'badge badge-good' }, `Nueva foto ${formatDateES(date)}`)
          ),
          h(
            'p',
            { className: 'card-subtitle kb-hint' },
            '⌨ Flechas ▲▼ cambiar fondo · ◀▶ cambiar columna · Enter guardar'
          )
        ),
        h(
          'div',
          { className: 'toolbar-group' },
          h(
            'button',
            {
              type: 'button',
              className: 'btn btn-sm',
              onClick: () => setDate(shiftISODate(date, -1)),
            },
            '◀'
          ),
          h('input', {
            type: 'date',
            className: 'input num',
            style: { width: '148px', padding: '6px 10px' },
            value: date,
            onKeyDown: (e) => {
              if (e.key === 'ArrowLeft') { e.preventDefault(); setDate(shiftISODate(date, -1)); }
              else if (e.key === 'ArrowRight') { e.preventDefault(); setDate(shiftISODate(date, 1)); }
              else if (e.key === 'ArrowDown') { e.preventDefault(); focusCell(0, 0); }
            },
            onChange: (e) => setDate(e.target.value),
            required: true,
          }),
          h(
            'button',
            {
              type: 'button',
              className: 'btn btn-sm',
              onClick: () => setDate(shiftISODate(date, 1)),
            },
            '▶'
          ),
          date !== todayISO()
            ? h(
                'button',
                { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => setDate(todayISO()) },
                'Hoy'
              )
            : null,
          h(
            'button',
            { type: 'submit', className: 'btn btn-primary' },
            existingSnapForDate ? 'Actualizar' : '+ Guardar en Curva'
          )
        )
      ),

      pendingBudgetSync
        ? h(
            'div',
            { className: 'alert-box alert-info' },
            `Aportación registrada en 50/30/20: `,
            h('strong', { className: 'num' }, formatEUR(pendingBudgetSync.amount)),
            ` ("${pendingBudgetSync.concept}"). Usa "+ Compra" en el fondo elegido.`
          )
        : null,

      h(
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
              h('th', null, 'Fondo'),
              h('th', null, 'VALOR Liq. (€)'),
              h('th', null, 'APORTADO (€)'),
              h('th', null, 'PARTICIPACIONES'),
              h('th', { className: 'text-right' }, 'TOTAL'),
              h('th', { className: 'text-right' }, 'Ganancia / Hoy')
            )
          ),
          h(
            'tbody',
            null,
            computedRows.map((r, rIdx) => [
              h(
                'tr',
                { key: r.fundId },
                h(
                  'td',
                  { className: 'mobile-full-cell' },
                  h(
                    'div',
                    { style: { display: 'flex', alignItems: 'center', gap: '8px', fontWeight: '700' } },
                    h('span', { className: 'legend-dot', style: { background: r.color, flexShrink: 0 } }),
                    r.fundName
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'btn btn-ghost btn-sm',
                      style: { padding: '1px 6px', fontSize: '11px', color: 'var(--accent)', alignSelf: 'flex-start' },
                      onClick: () => setOpenBuyFundId(openBuyFundId === r.fundId ? null : r.fundId),
                    },
                    '+ Compra / Aportación'
                  )
                ),
                h(
                  'td',
                  { 'data-label': 'VALOR Liq. (€)', className: 'mobile-full-cell', style: { width: '150px' } },
                  h('input', {
                    type: 'text',
                    inputMode: 'decimal',
                    'data-grid-row': String(rIdx),
                    'data-grid-col': '0',
                    className: 'input num',
                    style: { fontWeight: '700' },
                    value: r.valor,
                    onFocus: (e) => e.currentTarget.select(),
                    onKeyDown: (e) => handleCellKeyDown(e, rIdx, 0),
                    onChange: (e) => updateRowField(r.fundId, 'valor', e.target.value),
                  })
                ),
                h(
                  'td',
                  { 'data-label': 'APORTADO (€)', className: 'mobile-full-cell', style: { width: '140px' } },
                  h('input', {
                    type: 'text',
                    inputMode: 'decimal',
                    'data-grid-row': String(rIdx),
                    'data-grid-col': '1',
                    className: 'input num',
                    value: r.aportado,
                    onFocus: (e) => e.currentTarget.select(),
                    onKeyDown: (e) => handleCellKeyDown(e, rIdx, 1),
                    onChange: (e) => updateRowField(r.fundId, 'aportado', e.target.value),
                  })
                ),
                h(
                  'td',
                  { 'data-label': 'PARTICIPACIONES', className: 'mobile-full-cell', style: { width: '140px' } },
                  h('input', {
                    type: 'text',
                    inputMode: 'decimal',
                    'data-grid-row': String(rIdx),
                    'data-grid-col': '2',
                    className: 'input num',
                    value: r.participaciones,
                    onFocus: (e) => e.currentTarget.select(),
                    onKeyDown: (e) => handleCellKeyDown(e, rIdx, 2),
                    onChange: (e) => updateRowField(r.fundId, 'participaciones', e.target.value),
                  })
                ),
                h(
                  'td',
                  { 'data-label': 'TOTAL', className: 'text-right num', style: { fontWeight: '700', whiteSpace: 'nowrap' } },
                  `${formatEUR(r.numTotal)} (${sumTotal > 0 ? formatPct((r.numTotal / sumTotal) * 100) : '0,00 %'})`
                ),
                h(
                  'td',
                  { 'data-label': 'Ganancia / Hoy', className: 'text-right num', style: { whiteSpace: 'nowrap' } },
                  h(
                    'div',
                    { className: r.ganancia >= 0 ? 'text-good' : 'text-danger', style: { fontWeight: '600' } },
                    `${formatSignedPct(r.rentPct)} (${formatSignedEUR(r.ganancia)})`
                  ),
                  refPriorSnap
                    ? h(
                        'div',
                        { style: { fontSize: '11px', color: r.efMercado >= 0 ? 'var(--good)' : 'var(--danger)' } },
                        `Hoy: ${formatSignedEUR(r.efMercado)}${
                          Math.abs(r.nuevaAp) > 0.005 ? ` · Ap.: ${formatSignedEUR(r.nuevaAp)}` : ''
                        }`
                      )
                    : null
                )
              ),
              openBuyFundId === r.fundId
                ? h(
                    'tr',
                    { key: `${r.fundId}_buy` },
                    h(
                      'td',
                      { colSpan: '6', className: 'mobile-full-cell', style: { background: 'var(--bg-elevated)', padding: '9px 14px' } },
                      h(
                        'div',
                        { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', fontSize: '12px' } },
                        h('strong', null, `Sumar compra en ${r.fundName}:`),
                        h('input', {
                          type: 'text',
                          inputMode: 'decimal',
                          className: 'input num',
                          style: { width: '130px', padding: '5px 8px' },
                          placeholder: '+ Importe (€)',
                          value: buyAmount,
                          onChange: (e) => setBuyAmount(e.target.value),
                        }),
                        h('input', {
                          type: 'text',
                          inputMode: 'decimal',
                          className: 'input num',
                          style: { width: '165px', padding: '5px 8px' },
                          placeholder: '+ Part. (auto si vacío)',
                          value: buyShares,
                          onChange: (e) => setBuyShares(e.target.value),
                        }),
                        h(
                          'button',
                          { type: 'button', className: 'btn btn-good btn-sm', onClick: () => applyQuickPurchase(r) },
                          'Aplicar'
                        ),
                        h(
                          'button',
                          { type: 'button', className: 'btn btn-ghost btn-sm', onClick: () => setOpenBuyFundId(null) },
                          'Cerrar'
                        )
                      )
                    )
                  )
                : null,
            ])
          )
        )
      ),

      h(
        'div',
        {
          className: 'num',
          style: {
            marginTop: '10px',
            padding: '10px 14px',
            borderRadius: '8px',
            background: 'var(--bg-elevated)',
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '12px',
            fontSize: '12.5px',
          },
        },
        h('span', null, 'Total: ', h('strong', null, formatEUR(sumTotal))),
        h('span', null, 'Aportado: ', h('strong', null, formatEUR(sumAportado))),
        h(
          'span',
          { className: sumGanancia >= 0 ? 'text-good' : 'text-danger', style: { fontWeight: '700' } },
          `Ganancia: ${formatSignedPct(sumRentPct)} (${formatSignedEUR(sumGanancia)})`
        ),
        refPriorSnap
          ? h(
              'span',
              null,
              'Mercado vs anterior: ',
              h(
                'strong',
                { className: totalMarketDelta >= 0 ? 'text-good' : 'text-danger' },
                formatSignedEUR(totalMarketDelta)
              )
            )
          : null
      )
    )
  );
}

function ManualSnapshotModal({ modalState, funds, onClose, onSaved, showToast }) {
  const snap = modalState.snapshot;
  const [date, setDate] = useState(snap.date);
  const [notes, setNotes] = useState(snap.notes || '');
  const [rows, setRows] = useState(() =>
    funds
      .filter((f) => f.active !== false || snap.items.some((i) => i.fundId === f.id))
      .map((f) => {
        const cur = snap.items.find((i) => i.fundId === f.id);
        return {
          fundId: f.id,
          fundName: f.name,
          color: f.color,
          valor: cur ? String(cur.valor).replace('.', ',') : '0',
          aportado: cur ? String(cur.aportado).replace('.', ',') : '0',
          participaciones: cur ? String(cur.participaciones).replace('.', ',') : '0',
        };
      })
  );

  const updateRowField = (fundId, field, val) => {
    setRows((prev) => prev.map((r) => (r.fundId === fundId ? { ...r, [field]: val } : r)));
  };

  const computedRows = rows.map((r) => {
    const numValor = round4(parseFlexibleNumber(r.valor) || 0);
    const numAportado = round2(parseFlexibleNumber(r.aportado) || 0);
    const numParticipaciones = round4(parseFlexibleNumber(r.participaciones) || 0);
    const numTotal = round2(numValor * numParticipaciones);
    return { ...r, numValor, numAportado, numParticipaciones, numTotal };
  });

  const handleSave = async (e) => {
    e.preventDefault();
    const items = computedRows.map((r) => ({
      fundId: r.fundId,
      valor: r.numValor,
      aportado: r.numAportado,
      participaciones: r.numParticipaciones,
      total: r.numTotal,
    }));
    await saveSnapshotWithItems({ id: snap.id, date, notes, source: snap.source }, items);
    showToast(`Foto del ${formatDateES(date)} actualizada.`, 'good');
    onSaved();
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
        h('h3', { className: 'card-title' }, `Editar Foto (${formatDateES(date)})`),
        h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: onClose }, '✕')
      ),
      h(
        'form',
        { onSubmit: handleSave },
        h(
          'div',
          { className: 'modal-body' },
          h(
            'div',
            { className: 'form-row', style: { marginBottom: '14px' } },
            h(
              'div',
              { className: 'field' },
              h('label', null, 'Fecha'),
              h('input', { type: 'date', className: 'input', value: date, onChange: (e) => setDate(e.target.value), required: true })
            ),
            h(
              'div',
              { className: 'field' },
              h('label', null, 'Nota'),
              h('input', { type: 'text', className: 'input', value: notes, onChange: (e) => setNotes(e.target.value) })
            )
          ),
          h(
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
                  h('th', null, 'Fondo'),
                  h('th', null, 'VALOR Liq. (€)'),
                  h('th', null, 'APORTADO (€)'),
                  h('th', null, 'PARTICIPACIONES'),
                  h('th', { className: 'text-right' }, 'TOTAL')
                )
              ),
              h(
                'tbody',
                null,
                computedRows.map((r) =>
                  h(
                    'tr',
                    { key: r.fundId },
                    h('td', { 'data-label': 'Fondo', style: { fontWeight: '600' } }, r.fundName),
                    h('td', { 'data-label': 'VALOR Liq.', className: 'mobile-full-cell' }, h('input', { type: 'text', className: 'input num', value: r.valor, onChange: (e) => updateRowField(r.fundId, 'valor', e.target.value) })),
                    h('td', { 'data-label': 'APORTADO', className: 'mobile-full-cell' }, h('input', { type: 'text', className: 'input num', value: r.aportado, onChange: (e) => updateRowField(r.fundId, 'aportado', e.target.value) })),
                    h('td', { 'data-label': 'PARTICIPACIONES', className: 'mobile-full-cell' }, h('input', { type: 'text', className: 'input num', value: r.participaciones, onChange: (e) => updateRowField(r.fundId, 'participaciones', e.target.value) })),
                    h('td', { 'data-label': 'TOTAL', className: 'text-right num', style: { fontWeight: '700' } }, formatEUR(r.numTotal))
                  )
                )
              )
            )
          )
        ),
        h(
          'div',
          { className: 'modal-footer' },
          h('button', { type: 'button', className: 'btn', onClick: onClose }, 'Cancelar'),
          h('button', { type: 'submit', className: 'btn btn-primary' }, 'Guardar Cambios')
        )
      )
    )
  );
}

function ExcelImportWizardModal({ onClose, showToast }) {
  const [analysis, setAnalysis] = useState(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [blockDates, setBlockDates] = useState({});
  const [rowResolutions, setRowResolutions] = useState({});
  const [includeAnnualLO, setIncludeAnnualLO] = useState(true);
  const [replaceExisting, setReplaceExisting] = useState(false);

  const handleFile = async (file) => {
    if (!file) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const buf = await file.arrayBuffer();
      const res = await analyzeFondosExcel(buf);

      const initDates = {};
      for (const blk of res.yearConfirmBlocks) initDates[blk.blockIndex] = blk.date;
      for (const blk of res.undatedBlocks) initDates[blk.blockIndex] = '';

      const initResolutions = {};
      for (const d of res.discrepancies) initResolutions[d.key] = 'calculated';

      setBlockDates(initDates);
      setRowResolutions(initResolutions);
      setIncludeAnnualLO(res.annualSummaries.length > 0);
      setAnalysis(res);
    } catch (err) {
      setErrorMsg(err.message || 'No se pudo procesar el archivo Excel.');
    } finally {
      setLoading(false);
    }
  };

  const setAllDiscrepancies = (mode) => {
    if (!analysis) return;
    const next = {};
    for (const d of analysis.discrepancies) next[d.key] = mode;
    setRowResolutions(next);
  };

  const handleConfirmImport = async () => {
    if (!analysis) return;
    try {
      const payload = buildFinalExcelImportPayload(analysis, {
        blockDates,
        rowResolutions,
        includeAnnualLO,
        replaceExisting,
      });
      await importExcelBundle(payload);
      showToast(
        `Importados ${payload.snapshots.length} snapshots y ${payload.funds.length} fondos.`,
        'good'
      );
      onClose();
    } catch (err) {
      setErrorMsg(err.message || 'Revisa los campos pendientes antes de guardar.');
    }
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
        h(
          'div',
          null,
          h('h3', { className: 'card-title' }, 'Importar FONDOS DE INVERSIÓN.xlsx'),
          h('p', { className: 'card-subtitle' }, 'Lectura de bloques A:G y recálculo homogéneo.')
        ),
        h('button', { type: 'button', className: 'btn btn-ghost btn-sm', onClick: onClose }, '✕')
      ),
      h(
        'div',
        { className: 'modal-body' },
        errorMsg ? h('div', { className: 'alert-box alert-warn', style: { borderColor: 'var(--danger)' } }, errorMsg) : null,
        !analysis
          ? h(
              'label',
              {
                className: 'dropzone',
                style: { display: 'block' },
                onDragOver: (e) => e.preventDefault(),
                onDrop: (e) => {
                  e.preventDefault();
                  const f = e.dataTransfer.files && e.dataTransfer.files[0];
                  if (f) handleFile(f);
                },
              },
              h('input', {
                type: 'file',
                accept: '.xlsx',
                style: { display: 'none' },
                onChange: (e) => handleFile(e.target.files && e.target.files[0]),
              }),
              h('div', { style: { fontSize: '28px', marginBottom: '8px' } }, '📊'),
              h('div', { style: { fontWeight: '700', fontSize: '15px', marginBottom: '4px' } }, loading ? 'Analizando Hoja1...' : 'Selecciona o arrastra FONDOS DE INVERSIÓN.xlsx')
            )
          : h(
              'div',
              null,
              h(
                'div',
                { style: { display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '16px' } },
                h('span', { className: 'badge badge-good' }, `✓ Hoja "${analysis.sheetName}"`),
                h('span', { className: 'badge badge-accent num' }, `${analysis.blocks.length} bloques`),
                h('span', { className: 'badge badge-neutral num' }, `${analysis.funds.length} fondos`)
              ),
              analysis.undatedBlocks.length > 0
                ? h(
                    'div',
                    { className: 'card', style: { marginBottom: '16px', borderColor: 'var(--warn)' } },
                    h('h4', { style: { margin: '0 0 8px', color: 'var(--warn)', fontSize: '14px' } }, `⚠ ${analysis.undatedBlocks.length} Bloque(s) sin fecha`),
                    analysis.undatedBlocks.map((blk) =>
                      h(
                        'div',
                        { key: blk.blockIndex, style: { display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '10px' } },
                        h('span', null, `Bloque #${blk.blockIndex} (Filas ${blk.startRow}–${blk.endRow}, entre ${formatDateES(blk.prevDate)} y ${formatDateES(blk.nextDate)})`),
                        h(
                          'div',
                          { className: 'toolbar-group' },
                          h('input', {
                            type: 'date',
                            className: 'input',
                            style: { width: '160px' },
                            value: blockDates[blk.blockIndex] || '',
                            onChange: (e) => setBlockDates({ ...blockDates, [blk.blockIndex]: e.target.value }),
                          }),
                          blk.suggestedDate
                            ? h('button', { type: 'button', className: 'btn btn-sm', onClick: () => setBlockDates({ ...blockDates, [blk.blockIndex]: blk.suggestedDate }) }, `Sugerir ${formatDateES(blk.suggestedDate)}`)
                            : null
                        )
                      )
                    )
                  )
                : null,
              analysis.discrepancies.length > 0
                ? h(
                    'div',
                    { className: 'card', style: { marginBottom: '16px' } },
                    h(
                      'div',
                      { style: { display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '10px' } },
                      h('h4', { style: { margin: 0, fontSize: '13.5px' } }, `Discrepancias VALOR × PARTICIPACIONES (${analysis.discrepancies.length})`),
                      h(
                        'div',
                        { className: 'toolbar-group' },
                        h('button', { type: 'button', className: 'btn btn-sm', onClick: () => setAllDiscrepancies('calculated') }, 'Recalcular todas'),
                        h('button', { type: 'button', className: 'btn btn-sm', onClick: () => setAllDiscrepancies('excel') }, 'Usar Excel')
                      )
                    ),
                    analysis.discrepancies.map((d) => {
                      const sel = rowResolutions[d.key] || 'calculated';
                      return h(
                        'div',
                        { key: d.key, style: { display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '8px', padding: '6px 0', borderTop: '1px solid var(--border-color)' } },
                        h('span', { className: 'num' }, `Fila ${d.rowNumber} (${formatDateES(d.blockDate)}) · ${d.name.split(' ').slice(0, 2).join(' ')}`),
                        h(
                          'div',
                          { className: 'segmented' },
                          h('button', { type: 'button', className: sel === 'calculated' ? 'active' : '', onClick: () => setRowResolutions({ ...rowResolutions, [d.key]: 'calculated' }) }, `Recalc. (${formatEUR(d.calculatedTotal)})`),
                          h('button', { type: 'button', className: sel === 'excel' ? 'active' : '', onClick: () => setRowResolutions({ ...rowResolutions, [d.key]: 'excel' }) }, `Excel (${formatEUR(d.excelTotal)})`)
                        )
                      );
                    })
                  )
                : null,
              analysis.annualSummaries.length > 0
                ? h(
                    'label',
                    { className: 'checkbox-row', style: { marginBottom: '8px' } },
                    h('input', { type: 'checkbox', checked: includeAnnualLO, onChange: (e) => setIncludeAnnualLO(e.target.checked) }),
                    h('span', null, h('strong', null, `Importar Histórico Anual 2024–2026 (${analysis.annualSummaries.length} registros)`))
                  )
                : null,
              h(
                'label',
                { className: 'checkbox-row' },
                h('input', { type: 'checkbox', checked: replaceExisting, onChange: (e) => setReplaceExisting(e.target.checked) }),
                h('span', null, h('strong', null, 'Reemplazar historial previo'))
              )
            )
      ),
      h(
        'div',
        { className: 'modal-footer' },
        h('button', { type: 'button', className: 'btn', onClick: onClose }, 'Cancelar'),
        analysis
          ? h('button', { type: 'button', className: 'btn btn-primary', onClick: handleConfirmImport }, `Importar ${analysis.blocks.length} Fotos`)
          : null
      )
    )
  );
}

function AnnualSummaryPanel({ annualSummaries, funds, showToast }) {
  const [fundName, setFundName] = useState(funds[0] ? funds[0].name : 'MSCI WORLD');
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [aportado, setAportado] = useState('');
  const [ganado, setGanado] = useState('');
  const [rentPct, setRentPct] = useState('');
  const [editingId, setEditingId] = useState(null);

  const byYear = useMemo(() => {
    const map = new Map();
    for (const item of annualSummaries) {
      if (!map.has(item.year)) map.set(item.year, { year: item.year, aportado: 0, ganado: 0 });
      const g = map.get(item.year);
      g.aportado = round2(g.aportado + item.aportado);
      g.ganado = round2(g.ganado + item.ganado);
    }
    return Array.from(map.values()).sort((a, b) => a.year - b.year);
  }, [annualSummaries]);

  const handleSaveEntry = async (e) => {
    e.preventDefault();
    const ap = round2(parseFlexibleNumber(aportado) || 0);
    const ga = round2(parseFlexibleNumber(ganado) || 0);
    const rp = parseFlexibleNumber(rentPct);
    await saveAnnualSummary({
      id: editingId || undefined,
      fundKey: fundName.toUpperCase(),
      fundName: fundName.trim(),
      year: Number(year),
      aportado: ap,
      ganado: ga,
      rentabilidadPct: Number.isFinite(rp) ? round2(rp) : ap > 0 ? round2((ga / ap) * 100) : 0,
    });
    setEditingId(null);
    setAportado('');
    setGanado('');
    setRentPct('');
    showToast('Registro anual guardado.', 'good');
  };

  return h(
    'div',
    null,
    byYear.length > 0
      ? h(
          'div',
          { className: 'kpi-grid' },
          byYear.map((y) =>
            h(
              'div',
              { key: y.year, className: 'kpi-card' },
              h('div', { className: 'kpi-label' }, `Consolidado ${y.year}`),
              h('div', { className: 'kpi-value num text-good' }, formatSignedEUR(y.ganado)),
              h('div', { className: 'kpi-meta num' }, `Aportado ${formatEUR(y.aportado)}`)
            )
          )
        )
      : null,
    h(
      'div',
      { className: 'card', style: { marginBottom: '16px' } },
      h(
        'div',
        { className: 'card-header' },
        h('h3', { className: 'card-title' }, 'Histórico Anual de Fondos (2024–2026)')
      ),
      annualSummaries.length === 0
        ? h('div', { className: 'empty-state' }, 'Sin registros anuales.')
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
                  h('th', null, 'Fondo'),
                  h('th', null, 'Año'),
                  h('th', { className: 'text-right' }, 'Aportado'),
                  h('th', { className: 'text-right' }, 'Ganado'),
                  h('th', { className: 'text-right' }, 'Rentabilidad'),
                  h('th', { className: 'text-right' }, 'Media'),
                  h('th', { className: 'text-right' }, 'Acciones')
                )
              ),
              h(
                'tbody',
                null,
                annualSummaries.map((item) =>
                  h(
                    'tr',
                    { key: item.id },
                    h('td', { 'data-label': 'Fondo', style: { fontWeight: '600' } }, item.fundName),
                    h('td', { 'data-label': 'Año', className: 'num', style: { fontWeight: '700' } }, item.year),
                    h('td', { 'data-label': 'Aportado', className: 'text-right num' }, formatEUR(item.aportado)),
                    h('td', { 'data-label': 'Ganado', className: `text-right num ${item.ganado >= 0 ? 'text-good' : 'text-danger'}`, style: { fontWeight: '600' } }, formatSignedEUR(item.ganado)),
                    h('td', { 'data-label': 'Rentabilidad', className: 'text-right num' }, formatPct(item.rentabilidadPct)),
                    h('td', { 'data-label': 'Media', className: 'text-right num text-muted' }, item.rentMediaPct != null ? formatPct(item.rentMediaPct) : '—'),
                    h(
                      'td',
                      { 'data-label': 'Acciones', className: 'text-right' },
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'btn btn-ghost btn-sm',
                          onClick: () => {
                            setEditingId(item.id);
                            setFundName(item.fundName);
                            setYear(String(item.year));
                            setAportado(String(item.aportado).replace('.', ','));
                            setGanado(String(item.ganado).replace('.', ','));
                            setRentPct(String(item.rentabilidadPct).replace('.', ','));
                          },
                        },
                        'Editar'
                      ),
                      h('button', { type: 'button', className: 'btn btn-ghost btn-sm text-danger', onClick: () => deleteAnnualSummary(item.id) }, '✕')
                    )
                  )
                )
              )
            )
          )
    ),
    h(
      'div',
      { className: 'card' },
      h('h4', { style: { margin: '0 0 12px', fontSize: '14px' } }, editingId ? 'Editar Registro Anual' : 'Añadir Registro Anual'),
      h(
        'form',
        {
          onSubmit: handleSaveEntry,
          style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '10px', alignItems: 'end' },
        },
        h('div', { className: 'field' }, h('label', null, 'Fondo'), h('input', { type: 'text', className: 'input', value: fundName, onChange: (e) => setFundName(e.target.value), required: true })),
        h('div', { className: 'field' }, h('label', null, 'Año'), h('input', { type: 'number', className: 'input num', value: year, onChange: (e) => setYear(e.target.value), required: true })),
        h('div', { className: 'field' }, h('label', null, 'Aportado (€)'), h('input', { type: 'text', className: 'input num', value: aportado, onChange: (e) => setAportado(e.target.value), required: true })),
        h('div', { className: 'field' }, h('label', null, 'Ganado (€)'), h('input', { type: 'text', className: 'input num', value: ganado, onChange: (e) => setGanado(e.target.value), required: true })),
        h('div', { className: 'field' }, h('label', null, 'Rentabilidad (%)'), h('input', { type: 'text', className: 'input num', placeholder: 'Auto', value: rentPct, onChange: (e) => setRentPct(e.target.value) })),
        h('button', { type: 'submit', className: 'btn btn-primary' }, editingId ? 'Actualizar' : '+ Guardar Año')
      )
    )
  );
}
