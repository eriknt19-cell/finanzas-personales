// Module B: Seguimiento de Inversiones
// Includes Inline Quick-Update Panel to feed curves daily (with 2D Arrow-Key Grid Navigation),
// Total Return % & Annualized Return % (XIRR / TIR & TWR), Excel Import Wizard & Annual History (L:O)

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
} from '../domain/investmentEngine.js';
import {
  analyzeFondosExcel,
  buildFinalExcelImportPayload,
} from '../importers/fondosExcelImporter.js';
import {
  saveFund,
  saveSnapshotWithItems,
  deleteSnapshot,
  importExcelBundle,
  saveAnnualSummary,
  deleteAnnualSummary,
} from '../db/database.js';
import {
  PortfolioEvolutionChart,
  FundEvolutionChart,
  PortfolioDonutChart,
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
  const [quickPanelOpen, setQuickPanelOpen] = useState(true);

  const [snapshotModalState, setSnapshotModalState] = useState(null);
  const [showExcelModal, setShowExcelModal] = useState(false);
  const [expandedSnapId, setExpandedSnapId] = useState(null);

  // Fund manager quick add
  const [newFundName, setNewFundName] = useState('');
  const [newFundIsin, setNewFundIsin] = useState('');
  const [newFundColor, setNewFundColor] = useState('#3b82f6');

  const invData = useMemo(
    () => buildInvestmentTimeline(funds, snapshots, snapshotItems, annualSummaries),
    [funds, snapshots, snapshotItems, annualSummaries]
  );

  useEffect(() => {
    if (pendingBudgetSync && pendingBudgetSync.autoOpenModal) {
      setSubTab('overview');
      setQuickPanelOpen(true);
    }
  }, [pendingBudgetSync]);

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
    showToast('Fondo añadido y autoguardado.', 'good');
  };

  return h(
    'div',
    null,
    // Header & Actions
    h(
      'div',
      { className: 'page-header' },
      h(
        'div',
        null,
        h('h1', { className: 'page-title' }, 'Seguimiento de Cartera de Inversiones'),
        h(
          'p',
          { className: 'page-subtitle' },
          latest
            ? `Última foto: ${formatDateES(latest.date)} · ${invData.timeline.length} puntos en las curvas · Autoguardado activo`
            : 'Importa tu histórico FONDOS DE INVERSIÓN.xlsx o registra valores abajo.'
        )
      ),
      h(
        'div',
        { className: 'toolbar-group' },
        h(
          'button',
          { type: 'button', className: 'btn', onClick: () => setShowExcelModal(true) },
          '📥 Importar Excel'
        ),
        funds.length > 0
          ? h(
              'button',
              {
                type: 'button',
                className: `btn ${quickPanelOpen ? '' : 'btn-primary'}`,
                onClick: () => {
                  setSubTab('overview');
                  setQuickPanelOpen(!quickPanelOpen);
                },
              },
              quickPanelOpen ? '▲ Ocultar panel rápido' : '⚡ Actualizar valores de hoy'
            )
          : null
      )
    ),

    // Sub-navigation Tabs
    h(
      'div',
      { style: { marginBottom: '18px', display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: '10px', alignItems: 'center' } },
      h(
        'div',
        { className: 'segmented' },
        h('button', { type: 'button', className: subTab === 'overview' ? 'active' : '', onClick: () => setSubTab('overview') }, 'Resumen, Valores y Curvas'),
        h(
          'button',
          { type: 'button', className: subTab === 'history' ? 'active' : '', onClick: () => setSubTab('history') },
          `Historial de Fotos (${invData.timeline.length})`
        ),
        h(
          'button',
          { type: 'button', className: subTab === 'annual' ? 'active' : '', onClick: () => setSubTab('annual') },
          `Histórico Anual 2024–2026 (${annualSummaries.length})`
        ),
        h(
          'button',
          { type: 'button', className: subTab === 'funds' ? 'active' : '', onClick: () => setSubTab('funds') },
          `Fondos / Activos (${funds.length})`
        )
      ),
      subTab === 'overview' && invData.timeline.length > 0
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

    // Empty onboarding if no funds yet
    invData.timeline.length === 0 && funds.length === 0 && subTab === 'overview'
      ? h(
          'div',
          { className: 'card', style: { textAlign: 'center', padding: '42px 24px' } },
          h('h2', { style: { margin: '0 0 8px', fontSize: '19px' } }, 'Tu cartera aún no tiene fondos configurados'),
          h(
            'p',
            { style: { color: 'var(--text-secondary)', maxWidth: '560px', margin: '0 auto 20px' } },
            'Importa tu archivo FONDOS DE INVERSIÓN.xlsx o añade tus fondos en la pestaña Fondos / Activos.'
          ),
          h(
            'div',
            { style: { display: 'inline-flex', gap: '10px', flexWrap: 'wrap', justifyContent: 'center' } },
            h('button', { type: 'button', className: 'btn btn-primary', onClick: () => setShowExcelModal(true) }, '📥 Importar FONDOS DE INVERSIÓN.xlsx'),
            h('button', { type: 'button', className: 'btn', onClick: () => setSubTab('funds') }, '+ Añadir fondos manualmente')
          )
        )
      : null,

    // TAB 1: OVERVIEW, INLINE QUICK UPDATE & CURVES
    subTab === 'overview' && funds.length > 0
      ? h(
          'div',
          null,
          // KPI Strip with % Ganancia Total AND % Rentabilidad Anualizada
          latest
            ? h(
                'div',
                { className: 'kpi-grid' },
                h(
                  'div',
                  { className: 'kpi-card' },
                  h('div', { className: 'kpi-label' }, 'Valor Actual de Cartera'),
                  h('div', { className: 'kpi-value num' }, formatEUR(latest.total)),
                  h('div', { className: 'kpi-meta num' }, `Aportado: ${formatEUR(latest.aportado)} · Foto ${formatDateES(latest.date)}`)
                ),
                h(
                  'div',
                  { className: 'kpi-card' },
                  h('div', { className: 'kpi-label' }, '% Ganancia Total Acumulada'),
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
                      `${formatSignedEUR(latest.ganancia)} netos`
                    ),
                    ' sobre capital aportado'
                  )
                ),
                h(
                  'div',
                  { className: 'kpi-card' },
                  h('div', { className: 'kpi-label' }, 'Rentabilidad Anualizada (TAE)'),
                  h(
                    'div',
                    {
                      className: `kpi-value num ${(ann.xirrPct ?? 0) >= 0 ? 'text-good' : 'text-danger'}`,
                    },
                    ann.xirrPct !== null ? `${formatSignedPct(ann.xirrPct)} / año` : '—'
                  ),
                  h(
                    'div',
                    { className: 'kpi-meta num' },
                    ann.hasMultiYearHistory
                      ? `TIR ponderada desde ${ann.inceptionYear}`
                      : 'TIR anualizada s/ flujos',
                    ann.twrAnnualizedPct !== null
                      ? h('span', { className: 'badge badge-neutral' }, `TWR curvas: ${formatSignedPct(ann.twrAnnualizedPct)}`)
                      : null
                  )
                ),
                h(
                  'div',
                  { className: 'kpi-card' },
                  h('div', { className: 'kpi-label' }, 'Variación Última Foto'),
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
                        `Mercado: ${formatSignedPct(latest.efectoMercadoPct)}`,
                        Math.abs(latest.nuevaAportacionEUR) > 0.005
                          ? h('span', { className: 'badge badge-accent' }, `Aportado: ${formatSignedEUR(latest.nuevaAportacionEUR)}`)
                          : ' · Sin compra nueva'
                      )
                    : h('div', { className: 'kpi-meta' }, 'Primer punto de la serie')
                )
              )
            : null,

          // INLINE QUICK-UPDATE PANEL TO ADD NEW FUND VALUES & EXTEND CURVES IMMEDIATELY
          quickPanelOpen
            ? h(InlineQuickCurveUpdater, {
                funds,
                timeline: invData.timeline,
                pendingBudgetSync,
                onClearBudgetSync,
                onSuggestBudgetAllocation,
                showToast,
              })
            : null,

          // Charts Grid: Total vs Aportado (or % Gain Curve) + Current Donut Distribution
          latest
            ? h(
                'div',
                { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: '18px', marginBottom: '18px' } },
                h(
                  'div',
                  { className: 'card', style: { gridColumn: 'span 1' } },
                  h(
                    'div',
                    { className: 'card-header' },
                    h(
                      'div',
                      null,
                      h(
                        'h3',
                        { className: 'card-title' },
                        portfolioChartMode === 'pct'
                          ? 'Curva de % Ganancia Total Acumulada'
                          : 'Evolución Valor Total vs Capital Aportado'
                      ),
                      h(
                        'p',
                        { className: 'card-subtitle' },
                        'Se actualiza al instante cada vez que introduces los nuevos valores arriba.'
                      )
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
                        '€ Importes'
                      ),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: portfolioChartMode === 'pct' ? 'active' : '',
                          onClick: () => setPortfolioChartMode('pct'),
                        },
                        '% Ganancia'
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
                    h(
                      'div',
                      null,
                      h('h3', { className: 'card-title' }, 'Distribución Actual de la Cartera'),
                      h('p', { className: 'card-subtitle' }, 'Peso porcentual de cada fondo sobre el valor total actual.')
                    )
                  ),
                  h(PortfolioDonutChart, { latestSnapshot: latest })
                )
              )
            : null,

          // Individual Fund Evolution Chart (Subidas y Bajadas)
          latest
            ? h(
                'div',
                { className: 'card', style: { marginBottom: '18px' } },
                h(
                  'div',
                  { className: 'card-header' },
                  h(
                    'div',
                    null,
                    h('h3', { className: 'card-title' }, 'Curvas Individuales por Fondo (Subidas y Bajadas)'),
                    h('p', { className: 'card-subtitle' }, 'Compara la rentabilidad de tus fondos o selecciona uno para ver la curva de su NAV y sus barras de subida/bajada.')
                  ),
                  h(
                    'select',
                    {
                      className: 'select',
                      style: { width: 'auto', maxWidth: '320px', padding: '6px 10px' },
                      value: selectedFundChart,
                      onChange: (e) => setSelectedFundChart(e.target.value),
                    },
                    h('option', { value: 'ALL' }, 'Comparar todos (% Ganancia s/ aportado)'),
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

          // Current Positions Table with % Ganancia Total & % Anualizado per Fund
          latest
            ? h(
                'div',
                { className: 'card' },
                h(
                  'div',
                  { className: 'card-header' },
                  h(
                    'div',
                    null,
                    h('h3', { className: 'card-title' }, `Detalle de Posiciones y Rentabilidad (${formatDateES(latest.date)})`),
                    h('p', { className: 'card-subtitle' }, 'Incluye ganancia total (en € y %) y rentabilidad anualizada (TIR) individual por fondo.')
                  )
                ),
                h(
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
                        h('th', null, 'Fondo / ISIN'),
                        h('th', { className: 'text-right' }, 'Valor Liq.'),
                        h('th', { className: 'text-right' }, 'Particip.'),
                        h('th', { className: 'text-right' }, 'Aportado'),
                        h('th', { className: 'text-right' }, 'Valor Total'),
                        h('th', { className: 'text-right' }, '% Ganancia Total'),
                        h('th', { className: 'text-right' }, '% Anualizado (TAE)'),
                        h('th', { className: 'text-right' }, 'Peso'),
                        h('th', { className: 'text-right' }, 'Última Var. Mercado')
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
                            null,
                            h(
                              'div',
                              { style: { display: 'flex', alignItems: 'center', gap: '8px', fontWeight: '600' } },
                              h('span', { className: 'legend-dot', style: { background: it.fund.color } }),
                              it.fund.name
                            ),
                            it.fund.isin
                              ? h('div', { className: 'num', style: { fontSize: '11.5px', color: 'var(--text-muted)', marginLeft: '18px' } }, it.fund.isin)
                              : null
                          ),
                          h('td', { className: 'text-right num' }, formatNAV(it.valor)),
                          h('td', { className: 'text-right num' }, formatShares(it.participaciones)),
                          h('td', { className: 'text-right num' }, formatEUR(it.aportado)),
                          h('td', { className: 'text-right num', style: { fontWeight: '700' } }, formatEUR(it.total)),
                          h(
                            'td',
                            { className: `text-right num ${it.ganancia >= 0 ? 'text-good' : 'text-danger'}`, style: { fontWeight: '700' } },
                            h('div', null, formatSignedPct(it.rentabilidadPct)),
                            h('div', { style: { fontSize: '11px', fontWeight: '500' } }, formatSignedEUR(it.ganancia))
                          ),
                          h(
                            'td',
                            {
                              className: `text-right num ${(it.annualizedXirrPct ?? 0) >= 0 ? 'text-good' : 'text-danger'}`,
                              style: { fontWeight: '700' },
                            },
                            it.annualizedXirrPct !== null ? `${formatSignedPct(it.annualizedXirrPct)} / año` : '—'
                          ),
                          h('td', { className: 'text-right num' }, formatPct(it.pesoPct)),
                          h(
                            'td',
                            { className: 'text-right num' },
                            it.hasPrev
                              ? h(
                                  'div',
                                  null,
                                  h(
                                    'span',
                                    { className: it.efectoMercadoEUR >= 0 ? 'text-good' : 'text-danger', style: { fontWeight: '600' } },
                                    `${formatSignedEUR(it.efectoMercadoEUR)} (${formatSignedPct(it.efectoMercadoPct)})`
                                  ),
                                  Math.abs(it.nuevaAportacionEUR) > 0.005
                                    ? h('div', { style: { fontSize: '11px', color: '#8b5cf6' } }, `Aportación: ${formatSignedEUR(it.nuevaAportacionEUR)}`)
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
            : null
        )
      : null,

    // TAB 2: SNAPSHOT HISTORY
    subTab === 'history'
      ? h(
          'div',
          { className: 'card' },
          h(
            'div',
            { className: 'card-header' },
            h(
              'div',
              null,
              h('h3', { className: 'card-title' }, 'Historial Completo de Snapshots'),
              h('p', { className: 'card-subtitle' }, 'Haz clic en cualquier fecha para desplegar el detalle de cada fondo o editarla.')
            )
          ),
          invData.timeline.length === 0
            ? h('div', { className: 'empty-state' }, 'No hay snapshots guardados.')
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
                      h('th', { className: 'text-right' }, 'Aportado'),
                      h('th', { className: 'text-right' }, 'Valor Total'),
                      h('th', { className: 'text-right' }, 'Ganancia / % Total'),
                      h('th', { className: 'text-right' }, 'Nueva Aportación'),
                      h('th', { className: 'text-right' }, 'Efecto Puro Mercado'),
                      h('th', { className: 'text-right' }, 'Acciones')
                    )
                  ),
                  h(
                    'tbody',
                    null,
                    invData.timeline
                      .slice()
                      .reverse()
                      .map((snap) => {
                        const isOpen = expandedSnapId === snap.id;
                        return [
                          h(
                            'tr',
                            {
                              key: snap.id,
                              style: { cursor: 'pointer' },
                              onClick: () => setExpandedSnapId(isOpen ? null : snap.id),
                            },
                            h(
                              'td',
                              { className: 'num', style: { fontWeight: '700', whiteSpace: 'nowrap' } },
                              `${isOpen ? '▼' : '▶'} ${formatDateES(snap.date)}`
                            ),
                            h('td', { className: 'text-right num' }, formatEUR(snap.aportado)),
                            h('td', { className: 'text-right num', style: { fontWeight: '700' } }, formatEUR(snap.total)),
                            h(
                              'td',
                              { className: `text-right num ${snap.ganancia >= 0 ? 'text-good' : 'text-danger'}`, style: { fontWeight: '600' } },
                              `${formatSignedEUR(snap.ganancia)} (${formatSignedPct(snap.rentabilidadPct)})`
                            ),
                            h(
                              'td',
                              { className: 'text-right num' },
                              snap.hasPrev && Math.abs(snap.nuevaAportacionEUR) > 0.005
                                ? h('span', { className: 'badge badge-accent' }, formatSignedEUR(snap.nuevaAportacionEUR))
                                : h('span', { className: 'text-muted' }, '0,00 €')
                            ),
                            h(
                              'td',
                              {
                                className: `text-right num ${
                                  !snap.hasPrev ? 'text-muted' : snap.efectoMercadoEUR >= 0 ? 'text-good' : 'text-danger'
                                }`,
                                style: { fontWeight: '600' },
                              },
                              snap.hasPrev
                                ? `${formatSignedEUR(snap.efectoMercadoEUR)} (${formatSignedPct(snap.efectoMercadoPct)})`
                                : 'Foto inicial'
                            ),
                            h(
                              'td',
                              { className: 'text-right', onClick: (e) => e.stopPropagation() },
                              h(
                                'button',
                                {
                                  type: 'button',
                                  className: 'btn btn-ghost btn-sm',
                                  onClick: () => setSnapshotModalState({ mode: 'edit', snapshot: snap }),
                                },
                                'Editar'
                              ),
                              h(
                                'button',
                                {
                                  type: 'button',
                                  className: 'btn btn-ghost btn-sm text-danger',
                                  onClick: async () => {
                                    await deleteSnapshot(snap.id);
                                    showToast(`Snapshot del ${formatDateES(snap.date)} eliminado.`, 'good');
                                  },
                                },
                                '✕'
                              )
                            )
                          ),
                          isOpen
                            ? h(
                                'tr',
                                { key: `${snap.id}_detail` },
                                h(
                                  'td',
                                  { colSpan: '7', style: { background: 'var(--bg-elevated)', padding: '12px 18px' } },
                                  h(
                                    'div',
                                    { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '10px' } },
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
                                            border: `1px solid var(--border-color)`,
                                            borderLeft: `3px solid ${it.fund.color}`,
                                            fontSize: '12px',
                                          },
                                        },
                                        h('div', { style: { fontWeight: '700', marginBottom: '4px' } }, it.fund.name),
                                        h('div', null, `NAV: ${formatNAV(it.valor)} · Part.: ${formatShares(it.participaciones)}`),
                                        h('div', null, `Aportado: ${formatEUR(it.aportado)} · Total: `, h('strong', null, formatEUR(it.total))),
                                        h(
                                          'div',
                                          { className: it.ganancia >= 0 ? 'text-good' : 'text-danger' },
                                          `Ganancia: ${formatSignedEUR(it.ganancia)} (${formatSignedPct(it.rentabilidadPct)}) · Peso: ${formatPct(it.pesoPct)}`
                                        ),
                                        it.hasPrev
                                          ? h(
                                              'div',
                                              { style: { marginTop: '3px', color: 'var(--text-secondary)' } },
                                              `Mercado: ${formatSignedEUR(it.efectoMercadoEUR)} (${formatSignedPct(it.efectoMercadoPct)})`,
                                              Math.abs(it.nuevaAportacionEUR) > 0.005
                                                ? ` · Aportación: ${formatSignedEUR(it.nuevaAportacionEUR)}`
                                                : ''
                                            )
                                          : null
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
              h('p', { className: 'card-subtitle' }, 'Preparado para añadir nuevos fondos indexados, ETFs o activos en el futuro.')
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
              style: { flex: '2 1 240px' },
              placeholder: 'Nombre del fondo (ej. Vanguard Global Small-Cap Index)',
              value: newFundName,
              onChange: (e) => setNewFundName(e.target.value),
              required: true,
            }),
            h('input', {
              type: 'text',
              className: 'input num',
              style: { flex: '1 1 150px' },
              placeholder: 'ISIN (ej. IE00B42W4L06)',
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
              { className: 'data-table' },
              h(
                'thead',
                null,
                h(
                  'tr',
                  null,
                  h('th', null, 'Color'),
                  h('th', null, 'Nombre del Fondo'),
                  h('th', null, 'ISIN'),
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
                      null,
                      h('input', {
                        type: 'color',
                        value: f.color,
                        onChange: (e) => saveFund({ ...f, color: e.target.value }),
                        style: { width: '32px', height: '28px', border: 'none', background: 'transparent', cursor: 'pointer' },
                      })
                    ),
                    h('td', { style: { fontWeight: '600' } }, f.name),
                    h('td', { className: 'num text-muted' }, f.isin || '—'),
                    h(
                      'td',
                      null,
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

    // Edit Snapshot Modal (for historical edits from Historial tab)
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
 * NEW: Inline Daily/Weekly Curve Updater directly inside InvestmentsView!
 * Supports 2D keyboard arrow navigation (▲/▼ between funds, ◀/▶ between columns, Enter to save & update curves).
 */
function InlineQuickCurveUpdater({
  funds,
  timeline,
  pendingBudgetSync,
  onClearBudgetSync,
  onSuggestBudgetAllocation,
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

  // Re-sync draft rows whenever user changes date or timeline updates
  useEffect(() => {
    setRows(buildPrefilledSnapshotDraft(funds, timeline, date).rows);
  }, [date, funds, timeline]);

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

  // 2D Arrow-Key Grid Navigation across [rowIdx, colIdx]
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
        ? `Nuevo punto añadido a las curvas (${formatDateES(date)} · ${formatEUR(sumTotal)}) y autoguardado.`
        : `Valores del ${formatDateES(date)} actualizados (${formatEUR(sumTotal)}) y autoguardados.`,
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
  };

  return h(
    'div',
    {
      className: 'card',
      style: { marginBottom: '18px', borderLeft: '4px solid var(--accent)' },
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
            h('h3', { className: 'card-title' }, '⚡ Actualizar Valores del Fondo y Alimentar Curvas'),
            existingSnapForDate
              ? h('span', { className: 'badge badge-warn' }, `Editando foto existente del ${formatDateES(date)}`)
              : h('span', { className: 'badge badge-good' }, `Nuevo punto para las curvas (${formatDateES(date)})`)
          ),
          h(
            'p',
            { className: 'card-subtitle' },
            '⌨ Usa las flechas ▲▼ para bajar/subir de fondo, ◀▶ para cambiar de columna y Enter para guardar y dibujar la curva.'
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
              title: 'Día anterior',
            },
            '◀'
          ),
          h('input', {
            type: 'date',
            className: 'input num',
            style: { width: '150px', padding: '6px 10px' },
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
              title: 'Día siguiente',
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
            existingSnapForDate ? '💾 Actualizar Curvas' : '+ Guardar y Dibujar Curva'
          )
        )
      ),

      pendingBudgetSync
        ? h(
            'div',
            { className: 'alert-box alert-info' },
            `Sincronización 50/30/20: registraste una inversión de `,
            h('strong', { className: 'num' }, formatEUR(pendingBudgetSync.amount)),
            ` ("${pendingBudgetSync.concept}"). Usa "+ Compra" en el fondo correspondiente.`
          )
        : null,

      h(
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
              h('th', null, 'Fondo'),
              h('th', null, 'VALOR Liquidativo (€)'),
              h('th', null, 'APORTADO Acum. (€)'),
              h('th', null, 'PARTICIPACIONES'),
              h('th', { className: 'text-right' }, 'TOTAL Calculado'),
              h('th', { className: 'text-right' }, 'Ganancia / Var. Hoy')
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
                  null,
                  h(
                    'div',
                    { style: { display: 'flex', alignItems: 'center', gap: '8px', fontWeight: '600' } },
                    h('span', { className: 'legend-dot', style: { background: r.color } }),
                    r.fundName
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'btn btn-ghost btn-sm',
                      style: { padding: '1px 6px', fontSize: '11px', color: 'var(--accent)' },
                      onClick: () => setOpenBuyFundId(openBuyFundId === r.fundId ? null : r.fundId),
                    },
                    '+ Compra / Aportación'
                  )
                ),
                h(
                  'td',
                  { style: { width: '155px' } },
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
                  { style: { width: '145px' } },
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
                  { style: { width: '145px' } },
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
                  { className: 'text-right num', style: { fontWeight: '700', whiteSpace: 'nowrap' } },
                  formatEUR(r.numTotal),
                  h(
                    'div',
                    { style: { fontSize: '11px', color: 'var(--text-muted)', fontWeight: '400' } },
                    `Peso: ${sumTotal > 0 ? formatPct((r.numTotal / sumTotal) * 100) : '0,00 %'}`
                  )
                ),
                h(
                  'td',
                  { className: 'text-right num', style: { whiteSpace: 'nowrap' } },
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
                      { colSpan: '6', style: { background: 'var(--bg-elevated)', padding: '9px 14px' } },
                      h(
                        'div',
                        { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', fontSize: '12px' } },
                        h('strong', null, `Sumar nueva compra en ${r.fundName}:`),
                        h('input', {
                          type: 'text',
                          className: 'input num',
                          style: { width: '140px', padding: '5px 8px' },
                          placeholder: '+ Importe (€)',
                          value: buyAmount,
                          onChange: (e) => setBuyAmount(e.target.value),
                        }),
                        h('input', {
                          type: 'text',
                          className: 'input num',
                          style: { width: '175px', padding: '5px 8px' },
                          placeholder: '+ Participaciones (o auto)',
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

      // Live Footer Preview inside Inline Card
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
        h('span', null, 'Vista previa Total: ', h('strong', null, formatEUR(sumTotal))),
        h('span', null, 'Aportado: ', h('strong', null, formatEUR(sumAportado))),
        h(
          'span',
          { className: sumGanancia >= 0 ? 'text-good' : 'text-danger', style: { fontWeight: '700' } },
          `Ganancia Total: ${formatSignedPct(sumRentPct)} (${formatSignedEUR(sumGanancia)})`
        ),
        refPriorSnap
          ? h(
              'span',
              null,
              'Variación mercado vs anterior: ',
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

/**
 * Historical Edit Modal (used when clicking "Editar" on a past snapshot in Historial)
 */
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
    showToast(`Snapshot del ${formatDateES(date)} actualizado y autoguardado.`, 'good');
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
        h('h3', { className: 'card-title' }, `Editar Snapshot (${formatDateES(date)})`),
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
              { className: 'data-table' },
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
                    h('td', { style: { fontWeight: '600' } }, r.fundName),
                    h('td', null, h('input', { type: 'text', className: 'input num', value: r.valor, onChange: (e) => updateRowField(r.fundId, 'valor', e.target.value) })),
                    h('td', null, h('input', { type: 'text', className: 'input num', value: r.aportado, onChange: (e) => updateRowField(r.fundId, 'aportado', e.target.value) })),
                    h('td', null, h('input', { type: 'text', className: 'input num', value: r.participaciones, onChange: (e) => updateRowField(r.fundId, 'participaciones', e.target.value) })),
                    h('td', { className: 'text-right num', style: { fontWeight: '700' } }, formatEUR(r.numTotal))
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

/**
 * Specific Importer & Review Assistant for FONDOS DE INVERSIÓN.xlsx
 */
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
        `Importados y autoguardados ${payload.snapshots.length} snapshots y ${payload.funds.length} fondos.`,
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
          h('h3', { className: 'card-title' }, 'Asistente de Importación — FONDOS DE INVERSIÓN.xlsx'),
          h('p', { className: 'card-subtitle' }, 'Parser de bloques verticales (A:G), recálculo homogéneo ignorando F/H/I/J y revisión previa.')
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
              h('div', { style: { fontWeight: '700', fontSize: '15px', marginBottom: '4px' } }, loading ? 'Analizando Hoja1...' : 'Haz clic o arrastra aquí FONDOS DE INVERSIÓN.xlsx')
            )
          : h(
              'div',
              null,
              h(
                'div',
                { style: { display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '16px' } },
                h('span', { className: 'badge badge-good' }, `✓ Hoja "${analysis.sheetName}" leída`),
                h('span', { className: 'badge badge-accent num' }, `${analysis.blocks.length} bloques temporales`),
                h('span', { className: 'badge badge-neutral num' }, `${analysis.funds.length} fondos detectados`)
              ),
              analysis.undatedBlocks.length > 0
                ? h(
                    'div',
                    { className: 'card', style: { marginBottom: '16px', borderColor: 'var(--warn)' } },
                    h('h4', { style: { margin: '0 0 8px', color: 'var(--warn)', fontSize: '14px' } }, `⚠ ${analysis.undatedBlocks.length} Bloque(s) sin fecha — Asignación manual obligatoria`),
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
                      { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' } },
                      h('h4', { style: { margin: 0, fontSize: '13.5px' } }, `Discrepancias VALOR × PARTICIPACIONES vs TOTAL (${analysis.discrepancies.length} filas)`),
                      h(
                        'div',
                        { className: 'toolbar-group' },
                        h('button', { type: 'button', className: 'btn btn-sm', onClick: () => setAllDiscrepancies('calculated') }, 'Recalcular todas'),
                        h('button', { type: 'button', className: 'btn btn-sm', onClick: () => setAllDiscrepancies('excel') }, 'Usar Excel en todas')
                      )
                    ),
                    analysis.discrepancies.map((d) => {
                      const sel = rowResolutions[d.key] || 'calculated';
                      return h(
                        'div',
                        { key: d.key, style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 0', borderTop: '1px solid var(--border-color)' } },
                        h('span', { className: 'num' }, `Fila ${d.rowNumber} (${formatDateES(d.blockDate)}) · ${d.name.split(' ').slice(0, 2).join(' ')}`),
                        h(
                          'div',
                          { className: 'segmented' },
                          h('button', { type: 'button', className: sel === 'calculated' ? 'active' : '', onClick: () => setRowResolutions({ ...rowResolutions, [d.key]: 'calculated' }) }, `Recalculado (${formatEUR(d.calculatedTotal)})`),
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
                    h('span', null, h('strong', null, `Importar tabla de Histórico Anual 2024–2026 (columnas L:O — ${analysis.annualSummaries.length} registros)`))
                  )
                : null,
              h(
                'label',
                { className: 'checkbox-row' },
                h('input', { type: 'checkbox', checked: replaceExisting, onChange: (e) => setReplaceExisting(e.target.checked) }),
                h('span', null, h('strong', null, 'Reemplazar historial de inversiones previo'))
              )
            )
      ),
      h(
        'div',
        { className: 'modal-footer' },
        h('button', { type: 'button', className: 'btn', onClick: onClose }, 'Cancelar'),
        analysis
          ? h('button', { type: 'button', className: 'btn btn-primary', onClick: handleConfirmImport }, `Confirmar e Importar ${analysis.blocks.length} Snapshots`)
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
    showToast('Registro anual guardado y autoguardado.', 'good');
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
              h('div', { className: 'kpi-label' }, `Consolidado Año ${y.year}`),
              h('div', { className: 'kpi-value num text-good' }, formatSignedEUR(y.ganado)),
              h('div', { className: 'kpi-meta num' }, `Aportado en ${y.year}: ${formatEUR(y.aportado)}`)
            )
          )
        )
      : null,
    h(
      'div',
      { className: 'card', style: { marginBottom: '18px' } },
      h(
        'div',
        { className: 'card-header' },
        h(
          'div',
          null,
          h('h3', { className: 'card-title' }, 'Referencia Histórica Anual (2024–2026 · Columnas L:O)'),
          h('p', { className: 'card-subtitle' }, 'También utilizada para ponderar con precisión tu rentabilidad anualizada (TIR) desde 2024.')
        )
      ),
      annualSummaries.length === 0
        ? h('div', { className: 'empty-state' }, 'Sin registros anuales.')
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
                  h('th', null, 'Fondo'),
                  h('th', null, 'Año'),
                  h('th', { className: 'text-right' }, 'Aportado Año'),
                  h('th', { className: 'text-right' }, 'Ganado Año'),
                  h('th', { className: 'text-right' }, 'Rentabilidad Anual'),
                  h('th', { className: 'text-right' }, 'Media Interanual'),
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
                    h('td', { style: { fontWeight: '600' } }, item.fundName),
                    h('td', { className: 'num', style: { fontWeight: '700' } }, item.year),
                    h('td', { className: 'text-right num' }, formatEUR(item.aportado)),
                    h('td', { className: `text-right num ${item.ganado >= 0 ? 'text-good' : 'text-danger'}`, style: { fontWeight: '600' } }, formatSignedEUR(item.ganado)),
                    h('td', { className: 'text-right num' }, formatPct(item.rentabilidadPct)),
                    h('td', { className: 'text-right num text-muted' }, item.rentMediaPct != null ? formatPct(item.rentMediaPct) : '—'),
                    h(
                      'td',
                      { className: 'text-right' },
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
      h('h4', { style: { margin: '0 0 12px', fontSize: '14px' } }, editingId ? 'Editar Registro Anual' : 'Añadir / Actualizar Registro Anual'),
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
        h('div', { className: 'field' }, h('label', null, 'Rentabilidad (%)'), h('input', { type: 'text', className: 'input num', placeholder: 'Auto si vacío', value: rentPct, onChange: (e) => setRentPct(e.target.value) })),
        h('button', { type: 'submit', className: 'btn btn-primary' }, editingId ? 'Actualizar' : '+ Guardar Año')
      )
    )
  );
}
