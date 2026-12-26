// Module C: Gráficas de Crecidas y Bajadas de Gastos
// Period-over-period evolution, comparative vs previous month & mean, stacked Needs/Wants & subcategories, peak detection

import { h, useState, useMemo } from '../lib/ui.js';
import { formatEUR, formatSignedEUR, formatPct, formatSignedPct } from '../domain/formatters.js';
import { computeExpenseTrends, addMonths, BLOCK_META } from '../domain/budgetEngine.js';
import { ExpenseTrendChart, ExpenseStackedChart } from './Charts.js';

export function ExpenseAnalyticsView({ state }) {
  const { transactions, categories } = state;
  const nowYM = new Date().toISOString().slice(0, 7);

  const [preset, setPreset] = useState('6m'); // '6m' | '12m' | 'ytd' | 'custom'
  const [customStart, setCustomStart] = useState(addMonths(nowYM, -5));
  const [customEnd, setCustomEnd] = useState(nowYM);
  const [stackedMode, setStackedMode] = useState('blocks'); // 'blocks' | 'subcategories'
  const [includeSavingsCovered, setIncludeSavingsCovered] = useState(false);

  const rangeBounds = useMemo(() => {
    if (preset === '6m') return { startMonth: addMonths(nowYM, -5), endMonth: nowYM };
    if (preset === '12m') return { startMonth: addMonths(nowYM, -11), endMonth: nowYM };
    if (preset === 'ytd') return { startMonth: `${nowYM.slice(0, 4)}-01`, endMonth: nowYM };
    return { startMonth: customStart, endMonth: customEnd };
  }, [preset, customStart, customEnd, nowYM]);

  const analytics = useMemo(
    () =>
      computeExpenseTrends(transactions, categories, {
        ...rangeBounds,
        includeSavingsCovered,
      }),
    [transactions, categories, rangeBounds, includeSavingsCovered]
  );

  const lastMonth = analytics.series.length > 0 ? analytics.series[analytics.series.length - 1] : null;
  const highestMonth = useMemo(() => {
    if (analytics.series.length === 0) return null;
    return analytics.series.reduce((best, cur) => (cur.total > best.total ? cur : best), analytics.series[0]);
  }, [analytics.series]);

  return h(
    'div',
    null,
    h(
      'div',
      { className: 'page-header' },
      h(
        'div',
        null,
        h('h1', { className: 'page-title' }, 'Crecidas y Bajadas de Gastos de Consumo'),
        h(
          'p',
          { className: 'page-subtitle' },
          'Evolución mensual comparada frente al mes anterior y la media del periodo (excluyendo estrictamente transferencias a ahorro e inversión).'
        )
      ),
      h(
        'div',
        { className: 'toolbar-group' },
        h(
          'div',
          { className: 'segmented' },
          h('button', { type: 'button', className: preset === '6m' ? 'active' : '', onClick: () => setPreset('6m') }, '6 Meses'),
          h('button', { type: 'button', className: preset === '12m' ? 'active' : '', onClick: () => setPreset('12m') }, '12 Meses'),
          h('button', { type: 'button', className: preset === 'ytd' ? 'active' : '', onClick: () => setPreset('ytd') }, 'Año actual'),
          h('button', { type: 'button', className: preset === 'custom' ? 'active' : '', onClick: () => setPreset('custom') }, 'Rango')
        ),
        preset === 'custom'
          ? h(
              'div',
              { className: 'toolbar-group' },
              h('input', {
                type: 'month',
                className: 'input',
                style: { width: '145px', padding: '5px 8px' },
                value: customStart,
                onChange: (e) => setCustomStart(e.target.value),
              }),
              h('span', { className: 'text-muted' }, '→'),
              h('input', {
                type: 'month',
                className: 'input',
                style: { width: '145px', padding: '5px 8px' },
                value: customEnd,
                onChange: (e) => setCustomEnd(e.target.value),
              })
            )
          : null,
        h(
          'label',
          { style: { display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12.5px', cursor: 'pointer' } },
          h('input', {
            type: 'checkbox',
            checked: includeSavingsCovered,
            onChange: (e) => setIncludeSavingsCovered(e.target.checked),
          }),
          'Incluir gastos extra c/ ahorro'
        )
      )
    ),

    // Top Summary KPIs
    h(
      'div',
      { className: 'kpi-grid' },
      h(
        'div',
        { className: 'kpi-card' },
        h('div', { className: 'kpi-label' }, 'Gasto Total del Rango'),
        h('div', { className: 'kpi-value num' }, formatEUR(analytics.totalPeriodSpending)),
        h('div', { className: 'kpi-meta' }, `${analytics.activeMonthsCount} meses con actividad`)
      ),
      h(
        'div',
        { className: 'kpi-card' },
        h('div', { className: 'kpi-label' }, 'Media Mensual del Periodo'),
        h('div', { className: 'kpi-value num' }, formatEUR(analytics.averageMonthlySpending)),
        h('div', { className: 'kpi-meta' }, 'Referencia base para detección de picos')
      ),
      h(
        'div',
        { className: 'kpi-card' },
        h('div', { className: 'kpi-label' }, lastMonth ? `Último Mes (${lastMonth.label})` : 'Último Mes'),
        h('div', { className: 'kpi-value num' }, lastMonth ? formatEUR(lastMonth.total) : '0,00 €'),
        lastMonth && lastMonth.prevTotal !== null
          ? h(
              'div',
              { className: 'kpi-meta num' },
              h(
                'span',
                { className: `badge ${lastMonth.deltaPrevEUR <= 0 ? 'badge-good' : 'badge-danger'}` },
                `${formatSignedEUR(lastMonth.deltaPrevEUR)} vs anterior`
              )
            )
          : h('div', { className: 'kpi-meta' }, 'Sin mes previo comparable')
      ),
      h(
        'div',
        { className: 'kpi-card' },
        h('div', { className: 'kpi-label' }, 'Mayor Pico Mensual'),
        h('div', { className: 'kpi-value num' }, highestMonth && highestMonth.total > 0 ? formatEUR(highestMonth.total) : '0,00 €'),
        h(
          'div',
          { className: 'kpi-meta' },
          highestMonth && highestMonth.total > 0
            ? `${highestMonth.fullLabel} (${formatSignedPct(highestMonth.deltaMeanPct)} s/ media)`
            : 'Sin picos registrados'
        )
      )
    ),

    // Chart C1: Evolución Temporal con Crecidas, Bajadas, Media y Picos
    h(
      'div',
      { className: 'card', style: { marginBottom: '18px' } },
      h(
        'div',
        { className: 'card-header' },
        h(
          'div',
          null,
          h('h3', { className: 'card-title' }, 'Evolución Mensual del Gasto — Crecidas, Bajadas y Picos'),
          h('p', { className: 'card-subtitle' }, 'Pasa el cursor por cada mes para ver la comparativa frente al mes previo, frente a la media y la categoría causante.')
        )
      ),
      h(ExpenseTrendChart, {
        series: analytics.series,
        averageMonthlySpending: analytics.averageMonthlySpending,
      })
    ),

    // Chart C2: Stacked Comparative Chart (Needs vs Wants / Subcategories)
    h(
      'div',
      { className: 'card', style: { marginBottom: '18px' } },
      h(
        'div',
        { className: 'card-header' },
        h(
          'div',
          null,
          h('h3', { className: 'card-title' }, 'Estructura Apilada y Comparativa de Gastos'),
          h('p', { className: 'card-subtitle' }, 'Compara la proporción entre Necesidades y No necesidades o abre el desglose completo por subcategoría.')
        ),
        h(
          'div',
          { className: 'segmented' },
          h(
            'button',
            { type: 'button', className: stackedMode === 'blocks' ? 'active' : '', onClick: () => setStackedMode('blocks') },
            'Necesidades vs Deseos'
          ),
          h(
            'button',
            { type: 'button', className: stackedMode === 'subcategories' ? 'active' : '', onClick: () => setStackedMode('subcategories') },
            'Por Subcategorías'
          )
        )
      ),
      h(ExpenseStackedChart, {
        series: analytics.series,
        categories,
        mode: stackedMode,
      })
    ),

    // Spike Detector & Subcategory Breakdown Table
    h(
      'div',
      { className: 'card' },
      h(
        'div',
        { className: 'card-header' },
        h(
          'div',
          null,
          h('h3', { className: 'card-title' }, 'Análisis de Subcategorías y Detección de Picos de Gasto'),
          h('p', { className: 'card-subtitle' }, 'Identifica qué partidas impulsan las subidas o bajadas recientes y dónde se concentran los picos.')
        )
      ),

      analytics.peakMonths.length > 0
        ? h(
            'div',
            { className: 'alert-box alert-warn' },
            h('strong', null, 'Meses con pico de gasto detectados (>18% sobre la media): '),
            analytics.peakMonths
              .map((pm) => `${pm.fullLabel} (${formatEUR(pm.total)}, ${formatSignedPct(pm.deltaMeanPct)} s/ media)`)
              .join(' · ')
          )
        : null,

      analytics.subcategoryTrends.length === 0
        ? h('div', { className: 'empty-state' }, 'Aún no hay gastos de consumo registrados en este intervalo.')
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
                  h('th', null, 'Subcategoría'),
                  h('th', null, 'Bloque'),
                  h('th', { className: 'text-right' }, 'Total Periodo'),
                  h('th', { className: 'text-right' }, 'Media / Mes'),
                  h('th', { className: 'text-right' }, 'Último Mes'),
                  h('th', { className: 'text-right' }, 'Var. vs Mes Anterior'),
                  h('th', { className: 'text-right' }, 'Pico Máximo')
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
                      null,
                      h(
                        'div',
                        { style: { display: 'flex', alignItems: 'center', gap: '8px', fontWeight: '600' } },
                        h('span', { className: 'legend-dot', style: { background: st.category.color } }),
                        st.category.name,
                        st.hasSpike ? h('span', { className: 'badge badge-danger' }, '▲ Pico') : null
                      )
                    ),
                    h(
                      'td',
                      null,
                      h(
                        'span',
                        { className: `badge ${st.category.block === 'needs' ? 'badge-neutral' : 'badge-warn'}` },
                        BLOCK_META[st.category.block]?.shortLabel || st.category.block
                      )
                    ),
                    h('td', { className: 'text-right num', style: { fontWeight: '700' } }, formatEUR(st.total)),
                    h('td', { className: 'text-right num text-muted' }, formatEUR(st.mean)),
                    h('td', { className: 'text-right num' }, formatEUR(st.last)),
                    h(
                      'td',
                      {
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
                      { className: 'text-right num text-muted' },
                      `${formatEUR(st.maxVal)} (${st.maxMonth || '—'})`
                    )
                  )
                )
              )
            )
          )
    )
  );
}
