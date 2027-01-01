// Module C: Análisis de Gastos de Consumo y Ahorro — Pestaña Secundaria Refinada
// Preserves all 3 sub-tabs:
// 1. Evolución y Picos (Crecidas/Bajadas mensuales, comparativa vs media y apilada Necesidades vs Deseos)
// 2. Calendario Mensual (Días 0 € sin gasto, mejor racha y detalle diario al tocar un día)
// 3. Resumen Anual (Comparativa de 12 meses y Tasa de Ahorro % mensual y anual)

import { h, useState, useMemo } from '../lib/ui.js';
import {
  formatEUR,
  formatSignedEUR,
  formatPct,
  formatSignedPct,
  formatDateES,
  isPrivacyMaskEnabled,
} from '../domain/formatters.js';
import {
  computeExpenseTrends,
  computeCycleExpenseTrends,
  computeMonthlyCalendar,
  computeAnnualSavingsSummary,
  addMonths,
  BLOCK_META,
} from '../domain/budgetEngine.js';
import { ExpenseTrendChart, ExpenseStackedChart } from './Charts.js';

const MONTHS_ES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

const WEEKDAYS_SHORT = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];

export function ExpenseAnalyticsView({ state }) {
  const { transactions, categories, settings } = state;
  const periodConfig = (settings && settings.periodConfig) || {};
  const now = new Date();
  const nowYM = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

  const [viewTab, setViewTab] = useState('trends'); // 'trends' | 'calendar' | 'annual'
  const [trendGrouping, setTrendGrouping] = useState(() =>
    periodConfig.defaultMode === 'paycheck' || periodConfig.defaultMode === 'fixed_day'
      ? 'cycles'
      : 'months'
  ); // 'cycles' | 'months'
  const [preset, setPreset] = useState('6m'); // '6m' | '12m' | 'ytd' | 'custom'
  const [customStart, setCustomStart] = useState(addMonths(nowYM, -5));
  const [customEnd, setCustomEnd] = useState(nowYM);
  const [stackedMode, setStackedMode] = useState('blocks'); // 'blocks' | 'subcategories'
  const [includeSavingsCovered, setIncludeSavingsCovered] = useState(false);

  // Calendar state
  const [calYear, setCalYear] = useState(now.getFullYear());
  const [calMonth, setCalMonth] = useState(now.getMonth() + 1);
  const [selectedDayISO, setSelectedDayISO] = useState(null);

  // Annual summary state
  const [annualYear, setAnnualYear] = useState(now.getFullYear());

  const rangeBounds = useMemo(() => {
    if (preset === '6m') return { startMonth: addMonths(nowYM, -5), endMonth: nowYM };
    if (preset === '12m') return { startMonth: addMonths(nowYM, -11), endMonth: nowYM };
    if (preset === 'ytd') return { startMonth: `${nowYM.slice(0, 4)}-01`, endMonth: nowYM };
    return { startMonth: customStart, endMonth: customEnd };
  }, [preset, customStart, customEnd, nowYM]);

  const analytics = useMemo(() => {
    if (trendGrouping === 'cycles') {
      const maxCycles = preset === '12m' ? 12 : preset === '6m' ? 6 : 18;
      return computeCycleExpenseTrends(transactions, categories, periodConfig, {
        maxCycles,
        includeSavingsCovered,
      });
    }
    return computeExpenseTrends(transactions, categories, {
      ...rangeBounds,
      includeSavingsCovered,
    });
  }, [transactions, categories, trendGrouping, preset, periodConfig, rangeBounds, includeSavingsCovered]);

  const calendarData = useMemo(
    () => computeMonthlyCalendar(transactions, categories, calYear, calMonth, includeSavingsCovered),
    [transactions, categories, calYear, calMonth, includeSavingsCovered]
  );

  const annualData = useMemo(
    () => computeAnnualSavingsSummary(transactions, categories, annualYear, includeSavingsCovered),
    [transactions, categories, annualYear, includeSavingsCovered]
  );

  const lastMonth = analytics.series.length > 0 ? analytics.series[analytics.series.length - 1] : null;
  const highestMonth = useMemo(() => {
    if (analytics.series.length === 0) return null;
    return analytics.series.reduce((best, cur) => (cur.total > best.total ? cur : best), analytics.series[0]);
  }, [analytics.series]);

  const shiftCalMonth = (dir) => {
    let m = calMonth + dir;
    let y = calYear;
    if (m < 1) { m = 12; y -= 1; }
    if (m > 12) { m = 1; y += 1; }
    setCalYear(y);
    setCalMonth(m);
    setSelectedDayISO(null);
  };

  const activeDayObj = useMemo(() => {
    if (selectedDayISO) {
      const found = calendarData.days.find((d) => d.dateISO === selectedDayISO);
      if (found) return found;
    }
    const todayCell = calendarData.days.find((d) => d.isToday);
    if (todayCell) return todayCell;
    const withTxs = calendarData.days.filter((d) => d.transactions.length > 0);
    return withTxs.length > 0 ? withTxs[withTxs.length - 1] : calendarData.days[0] || null;
  }, [calendarData, selectedDayISO]);

  const yearsOptions = [];
  const baseYear = now.getFullYear();
  for (let y = baseYear - 4; y <= baseYear + 2; y++) yearsOptions.push(y);

  const privacyOn = isPrivacyMaskEnabled();

  return h(
    'div',
    null,
    // Page Header & Sub-Tab Switcher
    h(
      'div',
      { className: 'page-header' },
      h(
        'div',
        null,
        h('h1', { className: 'page-title' }, 'Análisis de Gastos y Ahorro'),
        h(
          'p',
          { className: 'page-subtitle' },
          'Excluye transferencias a ahorro e inversión para medir tu consumo real.'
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
            { type: 'button', className: viewTab === 'trends' ? 'active' : '', onClick: () => setViewTab('trends') },
            'Evolución'
          ),
          h(
            'button',
            { type: 'button', className: viewTab === 'calendar' ? 'active' : '', onClick: () => setViewTab('calendar') },
            'Calendario Mes'
          ),
          h(
            'button',
            { type: 'button', className: viewTab === 'annual' ? 'active' : '', onClick: () => setViewTab('annual') },
            'Resumen Anual'
          )
        )
      )
    ),

    // =========================================================================
    // SUB-TAB 1: EVOLUCIÓN Y PICOS DE GASTO
    // =========================================================================
    viewTab === 'trends'
      ? h(
          'div',
          null,
          h(
            'div',
            {
              style: {
                display: 'flex',
                flexWrap: 'wrap',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '10px',
                marginBottom: '16px',
              },
            },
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
                    className: trendGrouping === 'cycles' ? 'active' : '',
                    onClick: () => setTrendGrouping('cycles'),
                    title: 'Agrupar evolución por ciclos de nómina o día fijo',
                  },
                  'Por ciclos'
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: trendGrouping === 'months' ? 'active' : '',
                    onClick: () => setTrendGrouping('months'),
                    title: 'Agrupar evolución por meses naturales',
                  },
                  'Por meses'
                )
              ),
              h(
                'div',
                { className: 'segmented' },
                h('button', { type: 'button', className: preset === '6m' ? 'active' : '', onClick: () => setPreset('6m') }, trendGrouping === 'cycles' ? '6 ciclos' : '6M'),
                h('button', { type: 'button', className: preset === '12m' ? 'active' : '', onClick: () => setPreset('12m') }, trendGrouping === 'cycles' ? '12 ciclos' : '12M'),
                trendGrouping === 'months'
                  ? h('button', { type: 'button', className: preset === 'ytd' ? 'active' : '', onClick: () => setPreset('ytd') }, 'Año')
                  : null,
                trendGrouping === 'months'
                  ? h('button', { type: 'button', className: preset === 'custom' ? 'active' : '', onClick: () => setPreset('custom') }, 'Rango')
                  : h('button', { type: 'button', className: preset === 'ytd' ? 'active' : '', onClick: () => setPreset('ytd') }, 'Todos')
              ),
              trendGrouping === 'months' && preset === 'custom'
                ? h(
                    'div',
                    { className: 'toolbar-group' },
                    h('input', {
                      type: 'month',
                      className: 'input num',
                      style: { width: '142px', padding: '5px 8px' },
                      value: customStart,
                      onChange: (e) => setCustomStart(e.target.value),
                    }),
                    h('span', { className: 'text-muted' }, '→'),
                    h('input', {
                      type: 'month',
                      className: 'input num',
                      style: { width: '142px', padding: '5px 8px' },
                      value: customEnd,
                      onChange: (e) => setCustomEnd(e.target.value),
                    })
                  )
                : null
            ),
            h(
              'label',
              { style: { display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', cursor: 'pointer', color: 'var(--text-secondary)' } },
              h('input', {
                type: 'checkbox',
                checked: includeSavingsCovered,
                onChange: (e) => setIncludeSavingsCovered(e.target.checked),
              }),
              'Incluir gastos c/ fondo emergencia'
            )
          ),

          h(
            'div',
            { className: 'kpi-grid' },
            h(
              'div',
              { className: 'kpi-card' },
              h('div', { className: 'kpi-label' }, 'Gasto del Periodo'),
              h('div', { className: 'kpi-value num' }, formatEUR(analytics.totalPeriodSpending)),
              h('div', { className: 'kpi-meta num' }, `${analytics.activeMonthsCount} meses activos`)
            ),
            h(
              'div',
              { className: 'kpi-card' },
              h('div', { className: 'kpi-label' }, 'Media Mensual'),
              h('div', { className: 'kpi-value num' }, formatEUR(analytics.averageMonthlySpending)),
              h('div', { className: 'kpi-meta' }, 'Referencia de picos')
            ),
            h(
              'div',
              { className: 'kpi-card' },
              h('div', { className: 'kpi-label' }, lastMonth ? `Último (${lastMonth.label})` : 'Último Mes'),
              h('div', { className: 'kpi-value num' }, lastMonth ? formatEUR(lastMonth.total) : '0,00 €'),
              lastMonth && lastMonth.prevTotal !== null
                ? h(
                    'div',
                    {
                      className: `kpi-meta num ${
                        lastMonth.deltaPrevEUR <= 0 ? 'text-good' : 'text-danger'
                      }`,
                      style: { fontWeight: '600' },
                    },
                    `${formatSignedEUR(lastMonth.deltaPrevEUR)} vs ant.`
                  )
                : h('div', { className: 'kpi-meta' }, 'Sin mes previo')
            ),
            h(
              'div',
              { className: 'kpi-card' },
              h('div', { className: 'kpi-label' }, 'Mayor Pico'),
              h('div', { className: 'kpi-value num' }, highestMonth && highestMonth.total > 0 ? formatEUR(highestMonth.total) : '0,00 €'),
              h(
                'div',
                { className: 'kpi-meta num' },
                highestMonth && highestMonth.total > 0
                  ? `${highestMonth.label} (${formatSignedPct(highestMonth.deltaMeanPct)} s/ media)`
                  : 'Sin picos'
              )
            )
          ),

          h(
            'div',
            { className: 'card', style: { marginBottom: '20px' } },
            h(
              'div',
              { className: 'card-header' },
              h('h3', { className: 'card-title' }, 'Crecidas y Bajadas Mensuales')
            ),
            h(ExpenseTrendChart, {
              series: analytics.series,
              averageMonthlySpending: analytics.averageMonthlySpending,
            })
          ),

          h(
            'div',
            { className: 'card', style: { marginBottom: '20px' } },
            h(
              'div',
              { className: 'card-header' },
              h('h3', { className: 'card-title' }, 'Comparativa Apilada'),
              h(
                'div',
                { className: 'segmented' },
                h(
                  'button',
                  { type: 'button', className: stackedMode === 'blocks' ? 'active' : '', onClick: () => setStackedMode('blocks') },
                  '50 / 30'
                ),
                h(
                  'button',
                  { type: 'button', className: stackedMode === 'subcategories' ? 'active' : '', onClick: () => setStackedMode('subcategories') },
                  'Subcategorías'
                )
              )
            ),
            h(ExpenseStackedChart, {
              series: analytics.series,
              categories,
              mode: stackedMode,
            })
          ),

          h(
            'div',
            { className: 'card' },
            h(
              'div',
              { className: 'card-header' },
              h('h3', { className: 'card-title' }, 'Ranking por Subcategoría y Picos')
            ),
            analytics.peakMonths.length > 0
              ? h(
                  'div',
                  { className: 'alert-box alert-warn num' },
                  h('strong', null, 'Picos mensuales (>18% s/ media): '),
                  analytics.peakMonths
                    .map((pm) => `${pm.fullLabel} (${formatEUR(pm.total)})`)
                    .join(' · ')
                )
              : null,
            analytics.subcategoryTrends.length === 0
              ? h('div', { className: 'empty-state' }, 'Sin gastos de consumo en este rango.')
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
                        h('th', null, 'Subcategoría'),
                        h('th', null, 'Bloque'),
                        h('th', { className: 'text-right' }, 'Total'),
                        h('th', { className: 'text-right' }, 'Media / Mes'),
                        h('th', { className: 'text-right' }, 'Último Mes'),
                        h('th', { className: 'text-right' }, 'vs Anterior'),
                        h('th', { className: 'text-right' }, 'Pico Máx.')
                      )
                    ),
                    h(
                      'tbody',
                      null,
                      analytics.subcategoryTrends.map((st) =>
                        h(
                          'tr',
                          { key: st.category.id },
                          h(
                            'td',
                            { 'data-label': 'Subcategoría' },
                            h(
                              'div',
                              { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '7px', fontWeight: '600' } },
                              h('span', { className: 'legend-dot', style: { background: st.category.color } }),
                              st.category.name,
                              st.hasSpike ? h('span', { className: 'badge badge-danger' }, '▲ Pico') : null
                            )
                          ),
                          h(
                            'td',
                            { 'data-label': 'Bloque', className: 'text-muted', style: { fontSize: '12.5px' } },
                            BLOCK_META[st.category.block]?.shortLabel || st.category.block
                          ),
                          h('td', { 'data-label': 'Total', className: 'text-right num', style: { fontWeight: '700' } }, formatEUR(st.total)),
                          h('td', { 'data-label': 'Media / Mes', className: 'text-right num text-muted' }, formatEUR(st.mean)),
                          h('td', { 'data-label': 'Último Mes', className: 'text-right num' }, formatEUR(st.last)),
                          h(
                            'td',
                            {
                              'data-label': 'vs Anterior',
                              className: `text-right num ${
                                st.deltaLastEUR > 0.01 ? 'text-danger' : st.deltaLastEUR < -0.01 ? 'text-good' : 'text-muted'
                              }`,
                              style: { fontWeight: '600' },
                            },
                            `${formatSignedEUR(st.deltaLastEUR)}${
                              st.deltaLastPct !== null ? ` (${formatSignedPct(st.deltaLastPct)})` : ''
                            }`
                          ),
                          h(
                            'td',
                            { 'data-label': 'Pico Máx.', className: 'text-right num text-muted' },
                            `${formatEUR(st.maxVal)} (${st.maxMonth || '—'})`
                          )
                        )
                      )
                    )
                  )
                )
          )
        )
      : null,

    // =========================================================================
    // SUB-TAB 2: CALENDARIO MENSUAL DE GASTO Y DÍAS 0 €
    // =========================================================================
    viewTab === 'calendar'
      ? h(
          'div',
          null,
          h(
            'div',
            { className: 'toolbar-group', style: { marginBottom: '16px' } },
            h('button', { type: 'button', className: 'btn btn-sm', onClick: () => shiftCalMonth(-1) }, '◀'),
            h(
              'select',
              {
                className: 'select',
                style: { width: 'auto', padding: '6px 10px' },
                value: calMonth,
                onChange: (e) => {
                  setCalMonth(Number(e.target.value));
                  setSelectedDayISO(null);
                },
              },
              MONTHS_ES.map((m, idx) => h('option', { key: m, value: idx + 1 }, m))
            ),
            h(
              'select',
              {
                className: 'select num',
                style: { width: 'auto', padding: '6px 10px' },
                value: calYear,
                onChange: (e) => {
                  setCalYear(Number(e.target.value));
                  setSelectedDayISO(null);
                },
              },
              yearsOptions.map((y) => h('option', { key: y, value: y }, y))
            ),
            h('button', { type: 'button', className: 'btn btn-sm', onClick: () => shiftCalMonth(1) }, '▶')
          ),

          h(
            'div',
            { className: 'kpi-grid' },
            h(
              'div',
              { className: 'kpi-card' },
              h('div', { className: 'kpi-label' }, 'Días 0 € (Sin Gasto)'),
              h('div', { className: 'kpi-value num text-good' }, `${calendarData.zeroSpendDaysCount} días`),
              h('div', { className: 'kpi-meta num' }, `de ${calendarData.elapsedDaysCount} transcurridos`)
            ),
            h(
              'div',
              { className: 'kpi-card' },
              h('div', { className: 'kpi-label' }, 'Mejor Racha 0 €'),
              h('div', { className: 'kpi-value num' }, `${calendarData.bestZeroStreak} días`),
              h('div', { className: 'kpi-meta' }, 'Seguidos sin gastar')
            ),
            h(
              'div',
              { className: 'kpi-card' },
              h('div', { className: 'kpi-label' }, 'Consumo del Mes'),
              h('div', { className: 'kpi-value num' }, formatEUR(calendarData.totalMonthSpend)),
              h('div', { className: 'kpi-meta' }, calendarData.label)
            ),
            h(
              'div',
              { className: 'kpi-card' },
              h('div', { className: 'kpi-label' }, 'Media Diaria'),
              h('div', { className: 'kpi-value num' }, `${formatEUR(calendarData.avgDailySpend)}/d`),
              h('div', { className: 'kpi-meta' }, 'Sobre días transcurridos')
            )
          ),

          h(
            'div',
            { className: 'card', style: { marginBottom: '20px' } },
            h(
              'div',
              { className: 'card-header' },
              h('h3', { className: 'card-title' }, `Calendario · ${calendarData.label}`),
              h(
                'div',
                { style: { display: 'flex', flexWrap: 'wrap', gap: '12px', fontSize: '11.5px', color: 'var(--text-secondary)' } },
                h('span', { className: 'legend-item' }, h('span', { className: 'legend-dot', style: { background: 'var(--good)' } }), 'Día 0 €'),
                h('span', { className: 'legend-item' }, h('span', { className: 'legend-dot', style: { background: 'var(--danger)' } }), 'Gasto alto')
              )
            ),
            h(
              'div',
              { className: 'calendar-grid' },
              WEEKDAYS_SHORT.map((wd) =>
                h('div', { key: wd, className: 'cal-weekday' }, wd)
              ),
              Array.from({ length: calendarData.leadingBlanks }).map((_, idx) =>
                h('div', { key: `blank_${idx}` })
              ),
              calendarData.days.map((d) => {
                const isSel = activeDayObj && activeDayObj.dateISO === d.dateISO;
                const cls = [
                  'cal-day',
                  'num',
                  d.isZeroSpend ? 'zero-spend' : '',
                  d.isHighSpend ? 'high-spend' : '',
                  isSel ? 'selected' : '',
                ]
                  .filter(Boolean)
                  .join(' ');

                let spendText = '';
                if (d.netSpend > 0) {
                  spendText = privacyOn ? '•• €' : `-${Math.round(d.netSpend)}€`;
                } else if (d.isZeroSpend) {
                  spendText = '0 €';
                }

                return h(
                  'div',
                  {
                    key: d.dateISO,
                    className: cls,
                    onClick: () => setSelectedDayISO(d.dateISO),
                  },
                  h(
                    'div',
                    { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
                    h(
                      'span',
                      {
                        style: {
                          fontWeight: d.isToday ? '800' : '600',
                          color: d.isToday ? 'var(--accent)' : 'var(--text-primary)',
                        },
                      },
                      d.day
                    ),
                    d.incomeTotal > 0 || d.allocationTotal > 0
                      ? h('span', { style: { width: '5px', height: '5px', borderRadius: '50%', background: 'var(--accent)' } })
                      : null
                  ),
                  h(
                    'div',
                    {
                      style: {
                        fontSize: '11px',
                        fontWeight: '600',
                        textAlign: 'right',
                        color: d.isZeroSpend
                          ? 'var(--good)'
                          : d.isHighSpend
                          ? 'var(--danger)'
                          : 'var(--text-secondary)',
                      },
                    },
                    spendText
                  )
                );
              })
            )
          ),

          activeDayObj
            ? h(
                'div',
                { className: 'card' },
                h(
                  'div',
                  { className: 'card-header' },
                  h(
                    'div',
                    null,
                    h('h3', { className: 'card-title' }, `Detalle del ${formatDateES(activeDayObj.dateISO)}`),
                    h(
                      'p',
                      { className: 'card-subtitle num' },
                      `Consumo neto del día: ${formatEUR(activeDayObj.netSpend)}`
                    )
                  ),
                  activeDayObj.isZeroSpend
                    ? h('span', { className: 'text-good', style: { fontSize: '12px', fontWeight: '600' } }, '✓ Día 0,00 €')
                    : null
                ),
                activeDayObj.transactions.length === 0
                  ? h('div', { className: 'empty-state', style: { padding: '16px' } }, 'Ningún movimiento registrado en esta fecha.')
                  : h(
                      'div',
                      { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
                      activeDayObj.transactions.map((tx) => {
                        const cat = categories.find((c) => c.id === tx.categoryId);
                        const isPos = tx.kind === 'income' || tx.kind === 'reimbursement';
                        return h(
                          'div',
                          {
                            key: tx.id,
                            className: 'num',
                            style: {
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              gap: '10px',
                              padding: '9px 12px',
                              borderRadius: '8px',
                              background: 'var(--bg-elevated)',
                              border: '1px solid var(--border-color)',
                            },
                          },
                          h(
                            'div',
                            null,
                            h('div', { style: { fontWeight: '600' } }, tx.concept),
                            h(
                              'div',
                              { style: { fontSize: '11.5px', color: 'var(--text-muted)' } },
                              tx.kind === 'income'
                                ? 'Ingreso'
                                : `${BLOCK_META[tx.block]?.shortLabel || ''} · ${cat ? cat.name : ''}`
                            )
                          ),
                          h(
                            'strong',
                            { className: isPos ? 'text-good' : '' },
                            `${isPos ? '+' : tx.kind === 'allocation' ? '' : '-'}${formatEUR(tx.amount)}`
                          )
                        );
                      })
                    )
              )
            : null
        )
      : null,

    // =========================================================================
    // SUB-TAB 3: RESUMEN ANUAL Y TASA DE AHORRO MENSUAL %
    // =========================================================================
    viewTab === 'annual'
      ? h(
          'div',
          null,
          h(
            'div',
            { className: 'toolbar-group', style: { marginBottom: '16px' } },
            h('button', { type: 'button', className: 'btn btn-sm', onClick: () => setAnnualYear(annualYear - 1) }, '◀'),
            h(
              'select',
              {
                className: 'select num',
                style: { width: 'auto', padding: '6px 12px', fontWeight: '600' },
                value: annualYear,
                onChange: (e) => setAnnualYear(Number(e.target.value)),
              },
              yearsOptions.map((y) => h('option', { key: y, value: y }, `Año ${y}`))
            ),
            h('button', { type: 'button', className: 'btn btn-sm', onClick: () => setAnnualYear(annualYear + 1) }, '▶')
          ),

          h(
            'div',
            { className: 'kpi-grid' },
            h(
              'div',
              { className: 'kpi-card' },
              h('div', { className: 'kpi-label' }, `Ingresos ${annualYear}`),
              h('div', { className: 'kpi-value num' }, formatEUR(annualData.totalIncome)),
              h('div', { className: 'kpi-meta num' }, `${annualData.activeMonthsCount} meses con actividad`)
            ),
            h(
              'div',
              { className: 'kpi-card' },
              h('div', { className: 'kpi-label' }, `Consumo Neto ${annualYear}`),
              h('div', { className: 'kpi-value num' }, formatEUR(annualData.totalConsumption)),
              h('div', { className: 'kpi-meta num' }, `Nec. ${formatEUR(annualData.totalNeeds)} · Des. ${formatEUR(annualData.totalWants)}`)
            ),
            h(
              'div',
              { className: 'kpi-card' },
              h('div', { className: 'kpi-label' }, 'Ahorro Neto Anual'),
              h(
                'div',
                { className: `kpi-value num ${annualData.totalNetSaved >= 0 ? 'text-good' : 'text-danger'}` },
                formatEUR(annualData.totalNetSaved)
              ),
              h('div', { className: 'kpi-meta num' }, `Asignado Ahorro+Inv: ${formatEUR(annualData.totalFutureAllocated)}`)
            ),
            h(
              'div',
              { className: 'kpi-card' },
              h('div', { className: 'kpi-label' }, 'Tasa Media de Ahorro'),
              h(
                'div',
                {
                  className: `kpi-value num ${
                    annualData.annualSavingsRatePct >= 20
                      ? 'text-good'
                      : annualData.annualSavingsRatePct >= 0
                      ? 'text-warn'
                      : 'text-danger'
                  }`,
                },
                formatPct(annualData.annualSavingsRatePct)
              ),
              h('div', { className: 'kpi-meta num' }, 'Meta recomendada: ≥ 20,00 %')
            )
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
                h('h3', { className: 'card-title' }, `Balance Mes a Mes · ${annualYear}`),
                h('p', { className: 'card-subtitle' }, 'Comparativa de ingresos, consumo 50/30 y tasa real de ahorro (%) por mes.')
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
                    h('th', null, 'Mes'),
                    h('th', { className: 'text-right' }, 'Ingresos'),
                    h('th', { className: 'text-right' }, 'Necesidades'),
                    h('th', { className: 'text-right' }, 'Deseos'),
                    h('th', { className: 'text-right' }, 'Consumo'),
                    h('th', { className: 'text-right' }, 'Ahorro+Inv.'),
                    h('th', { className: 'text-right' }, 'Ahorro Neto'),
                    h('th', { className: 'text-right' }, 'Tasa Ahorro')
                  )
                ),
                h(
                  'tbody',
                  null,
                  annualData.months
                    .filter((m) => m.hasActivity)
                    .map((m) =>
                      h(
                        'tr',
                        { key: m.ym },
                        h('td', { 'data-label': 'Mes', style: { fontWeight: '600' } }, m.fullLabel),
                        h('td', { 'data-label': 'Ingresos', className: 'text-right num' }, formatEUR(m.income)),
                        h('td', { 'data-label': 'Necesidades', className: 'text-right num' }, formatEUR(m.needs)),
                        h('td', { 'data-label': 'Deseos', className: 'text-right num' }, formatEUR(m.wants)),
                        h('td', { 'data-label': 'Consumo', className: 'text-right num', style: { fontWeight: '600' } }, formatEUR(m.consumption)),
                        h('td', { 'data-label': 'Ahorro + Inv.', className: 'text-right num text-muted' }, formatEUR(m.futureAllocated)),
                        h(
                          'td',
                          {
                            'data-label': 'Ahorro Neto',
                            className: `text-right num ${m.netSaved >= 0 ? 'text-good' : 'text-danger'}`,
                            style: { fontWeight: '700' },
                          },
                          formatSignedEUR(m.netSaved)
                        ),
                        h(
                          'td',
                          {
                            'data-label': 'Tasa de Ahorro',
                            className: `text-right num ${
                              m.savingsRatePct === null
                                ? 'text-muted'
                                : m.savingsRatePct >= 20
                                ? 'text-good'
                                : m.savingsRatePct < 0
                                ? 'text-danger'
                                : 'text-warn'
                            }`,
                            style: { fontWeight: '600' },
                          },
                          m.savingsRatePct !== null ? formatPct(m.savingsRatePct) : '—'
                        )
                      )
                    )
                )
              )
            ),
            annualData.activeMonthsCount === 0
              ? h('div', { className: 'empty-state' }, `No hay movimientos registrados en ${annualYear}.`)
              : null
          )
        )
      : null
  );
}
