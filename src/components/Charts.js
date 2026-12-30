// Interactive Responsive SVG Charts Suite (Investments & Expense Rise/Fall Analytics)
import { h, useState } from '../lib/ui.js';
import {
  formatEUR,
  formatSignedEUR,
  formatPct,
  formatSignedPct,
  formatNAV,
  formatDateES,
} from '../domain/formatters.js';

function shortAxisEUR(val) {
  const abs = Math.abs(val);
  if (abs >= 1000000) return `${(val / 1000000).toFixed(1).replace('.', ',')} M€`;
  if (abs >= 10000) return `${(val / 1000).toFixed(0)} k€`;
  return `${Math.round(val).toLocaleString('es-ES')} €`;
}

function computeNiceTicks(minVal, maxVal, count = 5) {
  let min = minVal;
  let max = maxVal;
  if (min === max) {
    min = min === 0 ? 0 : min * 0.9;
    max = max === 0 ? 100 : max * 1.1;
  }
  const range = max - min;
  const rawStep = range / Math.max(1, count - 1);
  const mag = Math.pow(10, Math.floor(Math.log10(Math.max(1e-6, rawStep))));
  const norm = rawStep / mag;
  let step = mag;
  if (norm > 5) step = 10 * mag;
  else if (norm > 2) step = 5 * mag;
  else if (norm > 1) step = 2 * mag;

  const niceMin = Math.floor(min / step) * step;
  const niceMax = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = niceMin; v <= niceMax + step * 0.01; v += step) {
    ticks.push(Math.round(v * 10000) / 10000);
  }
  return { min: niceMin, max: niceMax, ticks };
}

/**
 * Chart B1: Evolución del Valor Total vs Capital Aportado (o Curva de % Ganancia Total)
 */
export function PortfolioEvolutionChart({ timeline, mode = 'eur' }) {
  const [hoverIdx, setHoverIdx] = useState(null);

  if (!timeline || timeline.length === 0) {
    return h('div', { className: 'empty-state' }, 'Importa tu Excel o añade un snapshot para ver la gráfica de evolución.');
  }

  const W = 760;
  const H = 285;
  const padL = 66;
  const padR = 20;
  const padT = 18;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const isPctMode = mode === 'pct';
  const values = [];
  for (const pt of timeline) {
    if (isPctMode) values.push(pt.rentabilidadPct, 0);
    else values.push(pt.total, pt.aportado);
  }
  const minRaw = isPctMode ? Math.min(...values) * 1.05 : Math.min(...values) * 0.97;
  const maxRaw = isPctMode ? Math.max(...values) * 1.08 : Math.max(...values) * 1.02;
  const { min, max, ticks } = computeNiceTicks(isPctMode ? minRaw : Math.max(0, minRaw), maxRaw, 5);

  const xAt = (i) =>
    timeline.length === 1 ? padL + plotW / 2 : padL + (i / (timeline.length - 1)) * plotW;
  const yAt = (v) => padT + plotH - ((v - min) / Math.max(1e-6, max - min)) * plotH;

  const totalPts = timeline.map((p, i) =>
    `${xAt(i).toFixed(1)},${yAt(isPctMode ? p.rentabilidadPct : p.total).toFixed(1)}`
  );
  const aportPts = timeline.map((p, i) =>
    `${xAt(i).toFixed(1)},${yAt(isPctMode ? 0 : p.aportado).toFixed(1)}`
  );

  const areaBetween =
    timeline.length > 1
      ? `M ${totalPts.join(' L ')} L ${aportPts.slice().reverse().join(' L ')} Z`
      : '';

  const labelStep = Math.max(1, Math.ceil(timeline.length / 7));
  const hovered = hoverIdx !== null && timeline[hoverIdx] ? timeline[hoverIdx] : null;

  const updateIdxFromClientX = (svgEl, clientX) => {
    const rect = svgEl.getBoundingClientRect();
    const relX = ((clientX - rect.left) / rect.width) * W;
    if (timeline.length === 1) {
      setHoverIdx(0);
      return;
    }
    const ratio = Math.max(0, Math.min(1, (relX - padL) / plotW));
    setHoverIdx(Math.round(ratio * (timeline.length - 1)));
  };

  const handleMouseMove = (e) => updateIdxFromClientX(e.currentTarget, e.clientX);
  const handleTouchMove = (e) => {
    if (e.touches && e.touches[0]) {
      updateIdxFromClientX(e.currentTarget, e.touches[0].clientX);
    }
  };

  const primaryColor = isPctMode ? 'var(--good)' : 'var(--accent)';

  return h(
    'div',
    { className: 'chart-container' },
    h(
      'svg',
      {
        viewBox: `0 0 ${W} ${H}`,
        className: 'chart-svg',
        onMouseMove: handleMouseMove,
        onTouchStart: handleTouchMove,
        onTouchMove: handleTouchMove,
        onMouseLeave: () => setHoverIdx(null),
      },
      h(
        'defs',
        null,
        h(
          'linearGradient',
          { id: 'gainAreaGrad', x1: '0', y1: '0', x2: '0', y2: '1' },
          h('stop', { offset: '0%', 'stop-color': '#10b981', 'stop-opacity': '0.28' }),
          h('stop', { offset: '100%', 'stop-color': '#10b981', 'stop-opacity': '0.04' })
        )
      ),
      ticks.map((tk) =>
        h(
          'g',
          { key: `tk_${tk}` },
          h('line', {
            x1: padL,
            x2: W - padR,
            y1: yAt(tk),
            y2: yAt(tk),
            stroke: isPctMode && tk === 0 ? 'var(--border-strong)' : 'var(--chart-grid)',
            'stroke-dasharray': isPctMode && tk === 0 ? '' : '3 3',
          }),
          h(
            'text',
            {
              x: padL - 8,
              y: yAt(tk) + 4,
              'text-anchor': 'end',
              fill: 'var(--chart-axis)',
              'font-size': '11',
            },
            isPctMode ? `${tk.toLocaleString('es-ES')} %` : shortAxisEUR(tk)
          )
        )
      ),
      timeline.map((pt, i) =>
        i % labelStep === 0 || i === timeline.length - 1
          ? h(
              'text',
              {
                key: `xl_${pt.id}`,
                x: xAt(i),
                y: H - 8,
                'text-anchor': i === 0 ? 'start' : i === timeline.length - 1 ? 'end' : 'middle',
                fill: 'var(--chart-axis)',
                'font-size': '10.5',
              },
              formatDateES(pt.date).slice(0, 5)
            )
          : null
      ),
      areaBetween ? h('path', { d: areaBetween, fill: 'url(#gainAreaGrad)' }) : null,
      !isPctMode && timeline.length > 1
        ? h('polyline', {
            fill: 'none',
            stroke: '#64748b',
            'stroke-width': '2',
            'stroke-dasharray': '5 4',
            points: aportPts.join(' '),
          })
        : null,
      timeline.length > 1
        ? h('polyline', {
            fill: 'none',
            stroke: primaryColor,
            'stroke-width': '2.6',
            points: totalPts.join(' '),
          })
        : null,
      timeline.map((pt, i) =>
        pt.nuevaAportacionEUR > 0.01
          ? h('circle', {
              key: `ap_${pt.id}`,
              cx: xAt(i),
              cy: yAt(isPctMode ? pt.rentabilidadPct : pt.aportado),
              r: '4.5',
              fill: '#8b5cf6',
              stroke: 'var(--bg-surface)',
              'stroke-width': '1.5',
            })
          : null
      ),
      hoverIdx !== null && hovered
        ? h(
            'g',
            null,
            h('line', {
              x1: xAt(hoverIdx),
              x2: xAt(hoverIdx),
              y1: padT,
              y2: padT + plotH,
              stroke: 'var(--border-strong)',
              'stroke-dasharray': '3 3',
            }),
            !isPctMode
              ? h('circle', {
                  cx: xAt(hoverIdx),
                  cy: yAt(hovered.aportado),
                  r: '4.5',
                  fill: '#64748b',
                  stroke: 'var(--bg-surface)',
                  'stroke-width': '2',
                })
              : null,
            h('circle', {
              cx: xAt(hoverIdx),
              cy: yAt(isPctMode ? hovered.rentabilidadPct : hovered.total),
              r: '5.5',
              fill: primaryColor,
              stroke: 'var(--bg-surface)',
              'stroke-width': '2',
            })
          )
        : null
    ),
    hovered
      ? h(
          'div',
          {
            className: 'chart-tooltip num',
            style: {
              top: '10px',
              left: hoverIdx > timeline.length * 0.58 ? '72px' : 'auto',
              right: hoverIdx > timeline.length * 0.58 ? 'auto' : '24px',
            },
          },
          h('div', { style: { fontWeight: '700', marginBottom: '6px' } }, `Foto: ${formatDateES(hovered.date)}`),
          h('div', null, '% Ganancia Total: ', h('strong', { className: hovered.rentabilidadPct >= 0 ? 'text-good' : 'text-danger' }, formatSignedPct(hovered.rentabilidadPct))),
          h('div', null, 'Ganancia (€): ', h('strong', { className: hovered.ganancia >= 0 ? 'text-good' : 'text-danger' }, formatSignedEUR(hovered.ganancia))),
          h('div', null, 'Valor Total: ', h('strong', null, formatEUR(hovered.total))),
          h('div', null, 'Capital Aportado: ', h('strong', null, formatEUR(hovered.aportado))),
          hovered.hasPrev
            ? h(
                'div',
                { style: { marginTop: '6px', paddingTop: '6px', borderTop: '1px solid var(--border-color)' } },
                h(
                  'div',
                  null,
                  `Efecto mercado: `,
                  h(
                    'strong',
                    { className: hovered.efectoMercadoEUR >= 0 ? 'text-good' : 'text-danger' },
                    `${formatSignedEUR(hovered.efectoMercadoEUR)} (${formatSignedPct(hovered.efectoMercadoPct)})`
                  )
                ),
                Math.abs(hovered.nuevaAportacionEUR) > 0.005
                  ? h('div', { style: { color: '#8b5cf6', fontWeight: '600' } }, `Nueva aportación: ${formatSignedEUR(hovered.nuevaAportacionEUR)}`)
                  : null
              )
            : null
        )
      : null,
    h(
      'div',
      { className: 'chart-legend' },
      isPctMode
        ? h('span', { className: 'legend-item' }, h('span', { className: 'legend-dot', style: { background: '#10b981' } }), '% Ganancia total acumulada sobre aportado')
        : [
            h('span', { key: 'l1', className: 'legend-item' }, h('span', { className: 'legend-dot', style: { background: '#2563eb' } }), 'Valor total cartera (€)'),
            h('span', { key: 'l2', className: 'legend-item' }, h('span', { className: 'legend-dot', style: { background: '#64748b' } }), 'Capital aportado (€)'),
          ],
      h('span', { className: 'legend-item' }, h('span', { className: 'legend-dot', style: { background: '#8b5cf6', borderRadius: '50%' } }), 'Nueva aportación detectada')
    )
  );
}

/**
 * Renders an SVG diamond + halo + pill callout marking a fund contribution (entry point) on a curve
 */
function renderContributionMarker({ key, cx, cy, plotBottomY, color, amount, padL, maxX, padT, isHighlighted }) {
  const isPositive = amount > 0;
  const markerColor = isPositive ? color : 'var(--warn)';
  const labelText = `${isPositive ? '+' : ''}${Math.round(amount * 100) % 100 === 0 ? Math.round(amount) : amount.toFixed(2).replace('.', ',')} €`;
  const pillW = Math.max(46, labelText.length * 6.5 + 12);
  const pillH = 17;
  const clampedX = Math.max(padL + pillW / 2 + 2, Math.min(maxX - pillW / 2 - 2, cx));
  const placeBelow = cy < padT + 26;
  const pillY = placeBelow ? cy + 11 : cy - 11 - pillH;
  const dSize = isHighlighted ? 6.8 : 5.6;
  const diamondPath = `M ${cx} ${cy - dSize} L ${cx + dSize} ${cy} L ${cx} ${cy + dSize} L ${cx - dSize} ${cy} Z`;

  return h(
    'g',
    { key, 'pointer-events': 'none' },
    // Vertical dashed entry guide down to baseline
    h('line', {
      x1: cx,
      x2: cx,
      y1: cy,
      y2: plotBottomY,
      stroke: markerColor,
      'stroke-width': isHighlighted ? '1.8' : '1.2',
      'stroke-dasharray': '3 3',
      opacity: isHighlighted ? '0.85' : '0.48',
    }),
    // Outer soft halo
    h('circle', {
      cx,
      cy,
      r: isHighlighted ? '11' : '8.5',
      fill: markerColor,
      opacity: isHighlighted ? '0.32' : '0.2',
    }),
    // Crisp diamond entry marker
    h('path', {
      d: diamondPath,
      fill: markerColor,
      stroke: 'var(--bg-surface)',
      'stroke-width': '2',
    }),
    // Callout pill with entry amount
    h('rect', {
      x: clampedX - pillW / 2,
      y: pillY,
      width: pillW,
      height: pillH,
      rx: '4',
      fill: 'var(--bg-surface)',
      stroke: markerColor,
      'stroke-width': '1.3',
    }),
    h(
      'text',
      {
        x: clampedX,
        y: pillY + 11.8,
        'text-anchor': 'middle',
        fill: 'var(--text-primary)',
        'font-size': '10',
        'font-weight': '800',
      },
      labelText
    )
  );
}

/**
 * Chart B2: Evolución Individual por Fondo (Comparativa % o Detalle de Subidas/Bajadas por Fondo)
 * Marks every contribution (aportación / entrada) directly on each fund's curve!
 */
export function FundEvolutionChart({ funds, timeline, selectedFundId }) {
  const [hoverIdx, setHoverIdx] = useState(null);
  const [showAvgCostLine, setShowAvgCostLine] = useState(true);

  if (!timeline || timeline.length === 0) {
    return h('div', { className: 'empty-state' }, 'Sin datos de snapshots todavía.');
  }

  const W = 760;
  const H = 292;
  const padL = 62;
  const padR = 20;
  const padT = 22;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const xAt = (i) =>
    timeline.length === 1 ? padL + plotW / 2 : padL + (i / (timeline.length - 1)) * plotW;

  const updateIdxFromClientX = (svgEl, clientX) => {
    const rect = svgEl.getBoundingClientRect();
    const relX = ((clientX - rect.left) / rect.width) * W;
    if (timeline.length === 1) {
      setHoverIdx(0);
      return;
    }
    const ratio = Math.max(0, Math.min(1, (relX - padL) / plotW));
    setHoverIdx(Math.round(ratio * (timeline.length - 1)));
  };

  const handleMouseMove = (e) => updateIdxFromClientX(e.currentTarget, e.clientX);
  const handleTouchMove = (e) => {
    if (e.touches && e.touches[0]) {
      updateIdxFromClientX(e.currentTarget, e.touches[0].clientX);
    }
  };

  const labelStep = Math.max(1, Math.ceil(timeline.length / 7));

  // Mode 1: All funds compared by Return % ((TOTAL / APORTADO - 1) * 100)
  if (!selectedFundId || selectedFundId === 'ALL') {
    const allPcts = [0];
    const contributionEvents = [];

    const lines = funds.map((f) => {
      const pts = [];
      timeline.forEach((snap, idx) => {
        const item = snap.items.find((it) => it.fundId === f.id);
        if (item) {
          allPcts.push(item.rentabilidadPct);
          const ptObj = { idx, pct: item.rentabilidadPct, item, date: snap.date };
          pts.push(ptObj);
          if (Math.abs(item.nuevaAportacionEUR) > 0.01) {
            contributionEvents.push({
              key: `ce_${f.id}_${snap.id}`,
              idx,
              date: snap.date,
              fund: f,
              pct: item.rentabilidadPct,
              amount: item.nuevaAportacionEUR,
              valor: item.valor,
              sharesAdded: item.nuevasParticipaciones || 0,
            });
          }
        }
      });
      return { fund: f, pts };
    });

    const { min, max, ticks } = computeNiceTicks(Math.min(...allPcts), Math.max(...allPcts), 5);
    const yAt = (v) => padT + plotH - ((v - min) / Math.max(1e-6, max - min)) * plotH;
    const hoveredSnap = hoverIdx !== null ? timeline[hoverIdx] : null;

    return h(
      'div',
      { className: 'chart-container' },
      h(
        'svg',
        {
          viewBox: `0 0 ${W} ${H}`,
          className: 'chart-svg',
          onMouseMove: handleMouseMove,
          onTouchStart: handleTouchMove,
          onTouchMove: handleTouchMove,
          onMouseLeave: () => setHoverIdx(null),
        },
        ticks.map((tk) =>
          h(
            'g',
            { key: `ftk_${tk}` },
            h('line', {
              x1: padL,
              x2: W - padR,
              y1: yAt(tk),
              y2: yAt(tk),
              stroke: tk === 0 ? 'var(--border-strong)' : 'var(--chart-grid)',
              'stroke-dasharray': tk === 0 ? '' : '3 3',
            }),
            h(
              'text',
              { x: padL - 8, y: yAt(tk) + 4, 'text-anchor': 'end', fill: 'var(--chart-axis)', 'font-size': '11' },
              `${tk.toLocaleString('es-ES')} %`
            )
          )
        ),
        timeline.map((pt, i) =>
          i % labelStep === 0 || i === timeline.length - 1
            ? h(
                'text',
                {
                  key: `fxl_${pt.id}`,
                  x: xAt(i),
                  y: H - 8,
                  'text-anchor': i === 0 ? 'start' : i === timeline.length - 1 ? 'end' : 'middle',
                  fill: 'var(--chart-axis)',
                  'font-size': '10.5',
                },
                formatDateES(pt.date).slice(0, 5)
              )
            : null
        ),
        lines.map(({ fund, pts }) =>
          pts.length > 1
            ? h('polyline', {
                key: `line_${fund.id}`,
                fill: 'none',
                stroke: fund.color,
                'stroke-width': '2.3',
                points: pts.map((p) => `${xAt(p.idx).toFixed(1)},${yAt(p.pct).toFixed(1)}`).join(' '),
              })
            : null
        ),
        // Contribution / Entry markers directly on each fund's curve
        contributionEvents.map((ev) =>
          renderContributionMarker({
            key: ev.key,
            cx: xAt(ev.idx),
            cy: yAt(ev.pct),
            plotBottomY: padT + plotH,
            color: ev.fund.color,
            amount: ev.amount,
            padL,
            maxX: W - padR,
            padT,
            isHighlighted: hoverIdx === ev.idx,
          })
        ),
        hoverIdx !== null && hoveredSnap
          ? h(
              'g',
              null,
              h('line', {
                x1: xAt(hoverIdx),
                x2: xAt(hoverIdx),
                y1: padT,
                y2: padT + plotH,
                stroke: 'var(--border-strong)',
                'stroke-dasharray': '3 3',
              }),
              hoveredSnap.items.map((it) =>
                h('circle', {
                  key: `hc_${it.fundId}`,
                  cx: xAt(hoverIdx),
                  cy: yAt(it.rentabilidadPct),
                  r: '4.8',
                  fill: it.fund.color,
                  stroke: 'var(--bg-surface)',
                  'stroke-width': '2',
                })
              )
            )
          : null
      ),
      hoveredSnap
        ? h(
            'div',
            {
              className: 'chart-tooltip num',
              style: {
                top: '10px',
                left: hoverIdx > timeline.length * 0.58 ? '70px' : 'auto',
                right: hoverIdx > timeline.length * 0.58 ? 'auto' : '24px',
              },
            },
            h('div', { style: { fontWeight: '700', marginBottom: '6px' } }, `Rentabilidad s/ aportado (${formatDateES(hoveredSnap.date)})`),
            hoveredSnap.items.map((it) =>
              h(
                'div',
                { key: it.fundId, style: { marginBottom: '5px' } },
                h(
                  'div',
                  { style: { display: 'flex', justifyContent: 'space-between', gap: '12px' } },
                  h(
                    'span',
                    { style: { display: 'inline-flex', alignItems: 'center', gap: '5px' } },
                    h('span', { className: 'legend-dot', style: { background: it.fund.color } }),
                    it.fund.name.split(' ').slice(0, 2).join(' ')
                  ),
                  h(
                    'strong',
                    { className: it.rentabilidadPct >= 0 ? 'text-good' : 'text-danger' },
                    `${formatSignedPct(it.rentabilidadPct)} (${formatSignedEUR(it.efectoMercadoEUR)})`
                  )
                ),
                Math.abs(it.nuevaAportacionEUR) > 0.01
                  ? h(
                      'div',
                      {
                        style: {
                          marginTop: '2px',
                          marginLeft: '15px',
                          fontSize: '11px',
                          fontWeight: '700',
                          color: it.fund.color,
                        },
                      },
                      `◆ Entrada: ${formatSignedEUR(it.nuevaAportacionEUR)} a NAV ${formatNAV(it.valor)}`
                    )
                  : null
              )
            )
          )
        : null,
      h(
        'div',
        { className: 'chart-legend' },
        funds.map((f) =>
          h(
            'span',
            { key: f.id, className: 'legend-item' },
            h('span', { className: 'legend-dot', style: { background: f.color } }),
            f.name
          )
        ),
        h(
          'span',
          { className: 'legend-item', style: { fontWeight: '600' } },
          '◆ Entrada / Aportación en curva'
        )
      ),
      contributionEvents.length > 0
        ? h(
            'div',
            {
              className: 'num',
              style: {
                marginTop: '10px',
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                gap: '8px',
                fontSize: '12px',
              },
            },
            h('span', { style: { color: 'var(--text-muted)', fontWeight: '600' } }, 'Entradas marcadas (pasa el ratón para señalar en curva):'),
            contributionEvents.map((ev) =>
              h(
                'button',
                {
                  key: `chip_${ev.key}`,
                  type: 'button',
                  className: 'btn btn-sm',
                  style: {
                    padding: '3px 9px',
                    fontSize: '11.5px',
                    borderColor: ev.fund.color,
                    background: hoverIdx === ev.idx ? 'var(--bg-subtle)' : 'var(--bg-elevated)',
                  },
                  onMouseEnter: () => setHoverIdx(ev.idx),
                  onMouseLeave: () => setHoverIdx(null),
                  onClick: () => setHoverIdx(hoverIdx === ev.idx ? null : ev.idx),
                },
                h('span', { className: 'legend-dot', style: { background: ev.fund.color } }),
                `${formatDateES(ev.date)} · ${ev.fund.name.split(' ')[0]} `,
                h('strong', null, formatSignedEUR(ev.amount)),
                ` (NAV ${formatNAV(ev.valor)})`
              )
            )
          )
        : null
    );
  }

  // Mode 2: Single Fund Deep-Dive (Top: NAV evolution line + Contribution Entry Pins, Bottom: green/red market delta bars)
  const targetFund = funds.find((f) => f.id === selectedFundId) || funds[0];
  const fPoints = [];
  timeline.forEach((snap, idx) => {
    const it = snap.items.find((x) => x.fundId === targetFund.id);
    if (it) fPoints.push({ idx, date: snap.date, ...it });
  });

  if (fPoints.length === 0) {
    return h('div', { className: 'empty-state' }, 'Este fondo aún no tiene registros.');
  }

  const latestFundPt = fPoints[fPoints.length - 1];
  const fundEntries = fPoints.filter((p) => Math.abs(p.nuevaAportacionEUR) > 0.01);
  const avgCostVal = latestFundPt.precioMedioCompra || 0;
  const peakNavVal = Math.max(...fPoints.map((p) => p.maxValor || p.valor));

  const topH = 165;
  const botTop = 204;
  const botH = 52;

  const navVals = fPoints.map((p) => p.valor);
  if (showAvgCostLine && avgCostVal > 0) navVals.push(avgCostVal);
  const navTicks = computeNiceTicks(Math.min(...navVals) * 0.994, Math.max(...navVals) * 1.006, 4);
  const yNav = (v) => padT + topH - ((v - navTicks.min) / Math.max(1e-6, navTicks.max - navTicks.min)) * topH;

  const maxAbsDelta = Math.max(1, ...fPoints.map((p) => Math.abs(p.efectoMercadoEUR)));
  const zeroY = botTop + botH / 2;
  const barW = Math.max(4, Math.min(16, (plotW / Math.max(1, timeline.length)) * 0.65));

  const hoveredPt = hoverIdx !== null ? fPoints.find((p) => p.idx === hoverIdx) || null : null;

  return h(
    'div',
    { className: 'chart-container' },
    // 4.2 Average Buy Price & Drawdown Summary Strip
    h(
      'div',
      {
        className: 'num',
        style: {
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px',
          padding: '8px 11px',
          marginBottom: '10px',
          borderRadius: '8px',
          background: 'var(--bg-elevated)',
          border: '1px solid var(--border-color)',
          fontSize: '12px',
        },
      },
      h(
        'div',
        { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '12px' } },
        h(
          'span',
          null,
          'Precio medio compra: ',
          h('strong', null, formatNAV(avgCostVal)),
          ' ',
          h(
            'span',
            { className: latestFundPt.vsPrecioMedioPct >= 0 ? 'text-good' : 'text-danger', style: { fontWeight: '700' } },
            `(${formatSignedPct(latestFundPt.vsPrecioMedioPct)})`
          )
        ),
        h(
          'span',
          null,
          'Desde máx. (',
          formatNAV(peakNavVal),
          '): ',
          h(
            'strong',
            { className: latestFundPt.drawdownPct < -0.05 ? 'text-danger' : 'text-good' },
            latestFundPt.drawdownPct < -0.05 ? formatSignedPct(latestFundPt.drawdownPct) : 'En máximos (0,00 %)'
          )
        )
      ),
      avgCostVal > 0
        ? h(
            'button',
            {
              type: 'button',
              className: 'btn btn-sm',
              style: { padding: '3px 9px', fontSize: '11.5px' },
              onClick: () => setShowAvgCostLine(!showAvgCostLine),
            },
            showAvgCostLine ? '✓ Línea precio medio' : '+ Ver precio medio en curva'
          )
        : null
    ),
    h(
      'svg',
      {
        viewBox: `0 0 ${W} ${H}`,
        className: 'chart-svg',
        onMouseMove: handleMouseMove,
        onTouchStart: handleTouchMove,
        onTouchMove: handleTouchMove,
        onMouseLeave: () => setHoverIdx(null),
      },
      navTicks.ticks.map((tk) =>
        h(
          'g',
          { key: `ntk_${tk}` },
          h('line', {
            x1: padL,
            x2: W - padR,
            y1: yNav(tk),
            y2: yNav(tk),
            stroke: 'var(--chart-grid)',
            'stroke-dasharray': '3 3',
          }),
          h(
            'text',
            { x: padL - 8, y: yNav(tk) + 4, 'text-anchor': 'end', fill: 'var(--chart-axis)', 'font-size': '10.5' },
            `${tk.toFixed(2).replace('.', ',')} €`
          )
        )
      ),
      showAvgCostLine && avgCostVal > 0
        ? h(
            'g',
            null,
            h('line', {
              x1: padL,
              x2: W - padR,
              y1: yNav(avgCostVal),
              y2: yNav(avgCostVal),
              stroke: 'var(--aqua)',
              'stroke-width': '1.6',
              'stroke-dasharray': '6 4',
            }),
            h(
              'text',
              {
                x: W - padR,
                y: yNav(avgCostVal) - 4,
                'text-anchor': 'end',
                fill: 'var(--aqua)',
                'font-size': '10',
                'font-weight': '700',
              },
              `Precio medio: ${formatNAV(avgCostVal)}`
            )
          )
        : null,
      fPoints.length > 1
        ? h('polyline', {
            fill: 'none',
            stroke: targetFund.color,
            'stroke-width': '2.5',
            points: fPoints.map((p) => `${xAt(p.idx).toFixed(1)},${yNav(p.valor).toFixed(1)}`).join(' '),
          })
        : null,
      // Baseline for period market up/down bars
      h('line', { x1: padL, x2: W - padR, y1: zeroY, y2: zeroY, stroke: 'var(--border-strong)' }),
      h(
        'text',
        { x: padL - 8, y: zeroY + 4, 'text-anchor': 'end', fill: 'var(--chart-axis)', 'font-size': '10' },
        'Δ Merc.'
      ),
      fPoints.map((p) => {
        const hBar = (Math.abs(p.efectoMercadoEUR) / maxAbsDelta) * (botH / 2);
        const isUp = p.efectoMercadoEUR >= 0;
        return h('rect', {
          key: `bar_${p.idx}`,
          x: xAt(p.idx) - barW / 2,
          y: isUp ? zeroY - hBar : zeroY,
          width: barW,
          height: Math.max(1.5, hBar),
          rx: '2',
          fill: isUp ? 'var(--good)' : 'var(--danger)',
          opacity: hoverIdx === p.idx ? '1' : '0.82',
        });
      }),
      // Contribution / Entry markers right on the fund's NAV curve!
      fundEntries.map((p) =>
        renderContributionMarker({
          key: `fe_${p.idx}`,
          cx: xAt(p.idx),
          cy: yNav(p.valor),
          plotBottomY: botTop + botH,
          color: '#8b5cf6',
          amount: p.nuevaAportacionEUR,
          padL,
          maxX: W - padR,
          padT,
          isHighlighted: hoverIdx === p.idx,
        })
      ),
      timeline.map((pt, i) =>
        i % labelStep === 0 || i === timeline.length - 1
          ? h(
              'text',
              {
                key: `sxl_${pt.id}`,
                x: xAt(i),
                y: H - 6,
                'text-anchor': i === 0 ? 'start' : i === timeline.length - 1 ? 'end' : 'middle',
                fill: 'var(--chart-axis)',
                'font-size': '10.5',
              },
              formatDateES(pt.date).slice(0, 5)
            )
          : null
      ),
      hoveredPt
        ? h(
            'g',
            null,
            h('line', {
              x1: xAt(hoveredPt.idx),
              x2: xAt(hoveredPt.idx),
              y1: padT,
              y2: botTop + botH,
              stroke: 'var(--border-strong)',
              'stroke-dasharray': '3 3',
            }),
            h('circle', {
              cx: xAt(hoveredPt.idx),
              cy: yNav(hoveredPt.valor),
              r: '5',
              fill: targetFund.color,
              stroke: 'var(--bg-surface)',
              'stroke-width': '2',
            })
          )
        : null
    ),
    hoveredPt
      ? h(
          'div',
          {
            className: 'chart-tooltip num',
            style: {
              top: '10px',
              left: hoveredPt.idx > timeline.length * 0.58 ? '70px' : 'auto',
              right: hoveredPt.idx > timeline.length * 0.58 ? 'auto' : '24px',
            },
          },
          h('div', { style: { fontWeight: '700', marginBottom: '4px' } }, `${targetFund.name} (${formatDateES(hoveredPt.date)})`),
          h('div', null, 'Valor liquidativo: ', h('strong', null, formatNAV(hoveredPt.valor))),
          hoveredPt.precioMedioCompra > 0
            ? h(
                'div',
                null,
                'Precio medio compra: ',
                h('strong', null, formatNAV(hoveredPt.precioMedioCompra)),
                ` (${formatSignedPct(hoveredPt.vsPrecioMedioPct)})`
              )
            : null,
          h(
            'div',
            null,
            'Desde máx. histórico: ',
            h(
              'strong',
              { className: hoveredPt.drawdownPct < -0.05 ? 'text-danger' : 'text-good' },
              hoveredPt.drawdownPct < -0.05 ? formatSignedPct(hoveredPt.drawdownPct) : '0,00 % (Máximo)'
            )
          ),
          h('div', null, 'Valor posición: ', h('strong', null, formatEUR(hoveredPt.total))),
          h(
            'div',
            { className: hoveredPt.ganancia >= 0 ? 'text-good' : 'text-danger' },
            `Ganancia acum.: ${formatSignedEUR(hoveredPt.ganancia)} (${formatSignedPct(hoveredPt.rentabilidadPct)})`
          ),
          Math.abs(hoveredPt.nuevaAportacionEUR) > 0.01
            ? h(
                'div',
                {
                  style: {
                    marginTop: '6px',
                    padding: '6px 8px',
                    borderRadius: '6px',
                    background: 'rgba(139, 92, 246, 0.14)',
                    border: '1px solid rgba(139, 92, 246, 0.4)',
                  },
                },
                h('div', { style: { fontWeight: '700', color: '#8b5cf6' } }, `◆ Entrada al fondo: ${formatSignedEUR(hoveredPt.nuevaAportacionEUR)}`),
                hoveredPt.nuevasParticipaciones
                  ? h('div', { style: { fontSize: '11px' } }, `Participaciones añadidas: +${hoveredPt.nuevasParticipaciones.toLocaleString('es-ES')}`)
                  : null,
                latestFundPt && hoveredPt.valor > 0
                  ? h(
                      'div',
                      {
                        style: { fontSize: '11px' },
                        className: latestFundPt.valor >= hoveredPt.valor ? 'text-good' : 'text-danger',
                      },
                      `NAV desde esta entrada: ${formatSignedPct(((latestFundPt.valor - hoveredPt.valor) / hoveredPt.valor) * 100)}`
                    )
                  : null
              )
            : null,
          hoveredPt.hasPrev
            ? h(
                'div',
                { style: { marginTop: '5px', paddingTop: '5px', borderTop: '1px solid var(--border-color)' } },
                `Subida/bajada mercado: `,
                h(
                  'strong',
                  { className: hoveredPt.efectoMercadoEUR >= 0 ? 'text-good' : 'text-danger' },
                  `${formatSignedEUR(hoveredPt.efectoMercadoEUR)} (${formatSignedPct(hoveredPt.efectoMercadoPct)})`
                )
              )
            : null
        )
      : null,
    h(
      'div',
      { className: 'chart-legend' },
      h('span', { className: 'legend-item' }, h('span', { className: 'legend-dot', style: { background: targetFund.color } }), 'Valor liquidativo (NAV)'),
      h('span', { className: 'legend-item' }, h('span', { className: 'legend-dot', style: { background: '#8b5cf6' } }), '◆ Entrada / Nueva aportación'),
      h('span', { className: 'legend-item' }, h('span', { className: 'legend-dot', style: { background: 'var(--good)' } }), 'Subida de mercado (€)'),
      h('span', { className: 'legend-item' }, h('span', { className: 'legend-dot', style: { background: 'var(--danger)' } }), 'Bajada de mercado (€)')
    ),
    h(
      'div',
      {
        className: 'num',
        style: {
          marginTop: '10px',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: '8px',
          fontSize: '12px',
        },
      },
      fundEntries.length === 0
        ? h('span', { style: { color: 'var(--text-muted)' } }, 'Sin nuevas aportaciones adicionales registradas en el tramo visible para este fondo.')
        : [
            h('span', { key: 'lbl', style: { color: 'var(--text-muted)', fontWeight: '600' } }, `Entradas en ${targetFund.name.split(' ')[0]}:`),
            ...fundEntries.map((ev) => {
              const sincePct =
                latestFundPt && ev.valor > 0
                  ? ((latestFundPt.valor - ev.valor) / ev.valor) * 100
                  : 0;
              return h(
                'button',
                {
                  key: `fchip_${ev.idx}`,
                  type: 'button',
                  className: 'btn btn-sm',
                  style: {
                    padding: '3px 9px',
                    fontSize: '11.5px',
                    borderColor: '#8b5cf6',
                    background: hoverIdx === ev.idx ? 'var(--bg-subtle)' : 'var(--bg-elevated)',
                  },
                  onMouseEnter: () => setHoverIdx(ev.idx),
                  onMouseLeave: () => setHoverIdx(null),
                  onClick: () => setHoverIdx(hoverIdx === ev.idx ? null : ev.idx),
                },
                `◆ ${formatDateES(ev.date)} · `,
                h('strong', { style: { color: '#8b5cf6' } }, formatSignedEUR(ev.nuevaAportacionEUR)),
                ` a NAV ${formatNAV(ev.valor)} `,
                h(
                  'span',
                  { className: sincePct >= 0 ? 'text-good' : 'text-danger', style: { fontWeight: '700' } },
                  `(${formatSignedPct(sincePct)} hasta hoy)`
                )
              );
            }),
          ]
    )
  );
}

/**
 * Chart B4: Registro Visual Diario de Ganancias y Pérdidas de Mercado (€ y % por sesión)
 * Strictly shows pure market gain/loss (`efectoMercadoEUR`), excluding new cash contributions.
 */
export function DailyMarketGainChart({ timeline }) {
  const [hoverIdx, setHoverIdx] = useState(null);

  const sessions = (timeline || []).filter((s) => s.hasPrev);
  if (sessions.length === 0) {
    return h('div', { className: 'empty-state' }, 'Se necesitan al menos 2 cierres para calcular variaciones diarias.');
  }

  const W = 760;
  const H = 220;
  const padL = 62;
  const padR = 18;
  const padT = 18;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const vals = sessions.map((s) => Number(s.efectoMercadoEUR) || 0);
  const maxAbs = Math.max(2, ...vals.map((v) => Math.abs(v) * 1.12));
  const { min, max, ticks } = computeNiceTicks(
    Math.min(0, ...vals) < 0 ? -maxAbs : 0,
    Math.max(0, ...vals) > 0 ? maxAbs : 2,
    5
  );

  const slotW = plotW / sessions.length;
  const barW = Math.max(4, Math.min(26, slotW * 0.64));
  const xCenter = (i) => padL + slotW * i + slotW / 2;
  const yAt = (v) => padT + plotH - ((v - min) / Math.max(1e-6, max - min)) * plotH;
  const zeroY = yAt(0);
  const labelStep = Math.max(1, Math.ceil(sessions.length / 8));

  const updateIdxFromClientX = (svgEl, clientX) => {
    const rect = svgEl.getBoundingClientRect();
    const relX = ((clientX - rect.left) / rect.width) * W;
    const rawIdx = Math.floor((relX - padL) / slotW);
    setHoverIdx(Math.max(0, Math.min(sessions.length - 1, rawIdx)));
  };

  const hovered = hoverIdx !== null && sessions[hoverIdx] ? sessions[hoverIdx] : null;

  return h(
    'div',
    { className: 'chart-container' },
    h(
      'svg',
      {
        viewBox: `0 0 ${W} ${H}`,
        className: 'chart-svg',
        onMouseMove: (e) => updateIdxFromClientX(e.currentTarget, e.clientX),
        onTouchStart: (e) => e.touches && e.touches[0] && updateIdxFromClientX(e.currentTarget, e.touches[0].clientX),
        onTouchMove: (e) => e.touches && e.touches[0] && updateIdxFromClientX(e.currentTarget, e.touches[0].clientX),
        onMouseLeave: () => setHoverIdx(null),
      },
      ticks.map((tk) =>
        h(
          'g',
          { key: `dtk_${tk}` },
          h('line', {
            x1: padL,
            x2: W - padR,
            y1: yAt(tk),
            y2: yAt(tk),
            stroke: tk === 0 ? 'var(--border-strong)' : 'var(--chart-grid)',
            'stroke-width': tk === 0 ? '1.5' : '1',
            'stroke-dasharray': tk === 0 ? '' : '3 3',
          }),
          h(
            'text',
            { x: padL - 8, y: yAt(tk) + 4, 'text-anchor': 'end', fill: 'var(--chart-axis)', 'font-size': '10.5' },
            `${tk > 0 ? '+' : ''}${tk.toLocaleString('es-ES')} €`
          )
        )
      ),
      sessions.map((s, i) => {
        const val = s.efectoMercadoEUR;
        const isUp = val >= 0;
        const yVal = yAt(val);
        const topY = isUp ? yVal : zeroY;
        const barH = Math.max(2, Math.abs(zeroY - yVal));

        return h(
          'g',
          {
            key: `dbar_${s.id}`,
            onClick: () => setHoverIdx(hoverIdx === i ? null : i),
            style: { cursor: 'pointer' },
          },
          h('rect', {
            x: padL + slotW * i,
            y: padT,
            width: slotW,
            height: plotH,
            fill: hoverIdx === i ? 'var(--bg-subtle)' : 'transparent',
            opacity: '0.5',
          }),
          h('rect', {
            x: xCenter(i) - barW / 2,
            y: topY,
            width: barW,
            height: barH,
            rx: '3',
            fill: isUp ? 'var(--good)' : 'var(--danger)',
            opacity: hoverIdx === i ? '1' : '0.85',
          }),
          i % labelStep === 0 || i === sessions.length - 1
            ? h(
                'text',
                {
                  x: xCenter(i),
                  y: H - 8,
                  'text-anchor': i === 0 ? 'start' : i === sessions.length - 1 ? 'end' : 'middle',
                  fill: 'var(--chart-axis)',
                  'font-size': '10.5',
                },
                formatDateES(s.date).slice(0, 5)
              )
            : null
        );
      })
    ),
    hovered
      ? h(
          'div',
          {
            className: 'chart-tooltip num',
            style: {
              top: '10px',
              left: hoverIdx > sessions.length * 0.55 ? '68px' : 'auto',
              right: hoverIdx > sessions.length * 0.55 ? 'auto' : '22px',
            },
          },
          h(
            'div',
            { style: { fontWeight: '700', marginBottom: '5px', display: 'flex', justifyContent: 'space-between', gap: '8px' } },
            h('span', null, `Cierre ${formatDateES(hovered.date)}`),
            hovered.source === 'auto-isin'
              ? h('span', { className: 'badge badge-accent' }, 'Auto 21h')
              : null
          ),
          h(
            'div',
            { style: { fontSize: '13px', marginBottom: '5px' } },
            'Resultado del día: ',
            h(
              'strong',
              { className: hovered.efectoMercadoEUR >= 0 ? 'text-good' : 'text-danger' },
              `${formatSignedEUR(hovered.efectoMercadoEUR)} (${formatSignedPct(hovered.efectoMercadoPct)})`
            )
          ),
          hovered.items.map((it) =>
            h(
              'div',
              { key: it.fundId, style: { display: 'flex', justifyContent: 'space-between', gap: '10px', fontSize: '11.5px' } },
              h(
                'span',
                { style: { display: 'inline-flex', alignItems: 'center', gap: '5px' } },
                h('span', { className: 'legend-dot', style: { background: it.fund.color } }),
                it.fund.name.split(' ')[0]
              ),
              h(
                'span',
                { className: it.efectoMercadoEUR >= 0 ? 'text-good' : 'text-danger', style: { fontWeight: '600' } },
                `${formatSignedEUR(it.efectoMercadoEUR)} (${formatSignedPct(it.efectoMercadoPct ?? 0)})`
              )
            )
          ),
          h(
            'div',
            { style: { marginTop: '5px', paddingTop: '5px', borderTop: '1px solid var(--border-color)', fontSize: '11.5px' } },
            `Saldo al cierre: `,
            h('strong', null, formatEUR(hovered.total))
          )
        )
      : null,
    h(
      'div',
      { className: 'chart-legend' },
      h('span', { className: 'legend-item' }, h('span', { className: 'legend-dot', style: { background: 'var(--good)' } }), 'Día con ganancia (€ ganados por subida)'),
      h('span', { className: 'legend-item' }, h('span', { className: 'legend-dot', style: { background: 'var(--danger)' } }), 'Día con pérdida (€ restados por bajada)')
    )
  );
}

/**
 * Chart B3: Distribución Actual de la Cartera (Interactive SVG Donut)
 */
export function PortfolioDonutChart({ latestSnapshot }) {
  const [hoveredId, setHoveredId] = useState(null);

  if (!latestSnapshot || !latestSnapshot.items || latestSnapshot.items.length === 0) {
    return h('div', { className: 'empty-state' }, 'Sin posiciones activas.');
  }

  const items = latestSnapshot.items.filter((it) => it.total > 0);
  const total = latestSnapshot.total || 1;
  const R = 68;
  const C = 2 * Math.PI * R;
  let accRatio = 0;

  const activeItem = items.find((i) => i.fundId === hoveredId) || null;

  return h(
    'div',
    { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '20px' } },
    h(
      'svg',
      { viewBox: '0 0 180 180', style: { width: '175px', height: '175px', flexShrink: 0 } },
      items.map((it) => {
        const ratio = it.total / total;
        const dash = ratio * C;
        const offset = -accRatio * C;
        accRatio += ratio;
        const isHovered = hoveredId === it.fundId;
        return h('circle', {
          key: it.fundId,
          cx: '90',
          cy: '90',
          r: String(R),
          fill: 'none',
          stroke: it.fund.color,
          'stroke-width': isHovered ? '24' : '20',
          'stroke-dasharray': `${dash} ${C - dash}`,
          'stroke-dashoffset': String(offset),
          transform: 'rotate(-90 90 90)',
          style: { cursor: 'pointer', transition: 'stroke-width 0.15s ease' },
          onMouseEnter: () => setHoveredId(it.fundId),
          onMouseLeave: () => setHoveredId(null),
        });
      }),
      h(
        'text',
        { x: '90', y: '84', 'text-anchor': 'middle', fill: 'var(--text-muted)', 'font-size': '10', 'font-weight': '600' },
        activeItem ? activeItem.fund.name.split(' ')[0] : 'CARTERA'
      ),
      h(
        'text',
        { x: '90', y: '102', 'text-anchor': 'middle', fill: 'var(--text-primary)', 'font-size': '13.5', 'font-weight': '800' },
        activeItem ? formatPct(activeItem.pesoPct) : formatEUR(latestSnapshot.total)
      )
    ),
    h(
      'div',
      { style: { flex: '1 1 200px', minWidth: 0, width: '100%', display: 'flex', flexDirection: 'column', gap: '9px' } },
      items.map((it) =>
        h(
          'div',
          {
            key: it.fundId,
            onMouseEnter: () => setHoveredId(it.fundId),
            onMouseLeave: () => setHoveredId(null),
            style: {
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '10px',
              padding: '6px 8px',
              borderRadius: '8px',
              background: hoveredId === it.fundId ? 'var(--bg-subtle)' : 'transparent',
            },
          },
          h(
            'div',
            { style: { display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 } },
            h('span', { className: 'legend-dot', style: { background: it.fund.color, flexShrink: 0 } }),
            h(
              'div',
              { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: '12.5px', fontWeight: '600' } },
              it.fund.name
            )
          ),
          h(
            'div',
            { className: 'num', style: { textAlign: 'right', flexShrink: 0 } },
            h('div', { style: { fontWeight: '700', fontSize: '13px' } }, formatPct(it.pesoPct)),
            h('div', { style: { fontSize: '11.5px', color: 'var(--text-muted)' } }, formatEUR(it.total))
          )
        )
      )
    )
  );
}

/**
 * Chart C1: Evolución Temporal del Gasto Total (Crecidas y Bajadas Periodo a Periodo + Media + Picos)
 */
export function ExpenseTrendChart({ series, averageMonthlySpending }) {
  const [hoverIdx, setHoverIdx] = useState(null);

  if (!series || series.length === 0) {
    return h('div', { className: 'empty-state' }, 'Registra gastos de consumo para visualizar la evolución mensual.');
  }

  const W = 760;
  const H = 290;
  const padL = 66;
  const padR = 24;
  const padT = 26;
  const padB = 38;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const maxVal = Math.max(100, averageMonthlySpending * 1.15, ...series.map((s) => s.total * 1.12));
  const { max, ticks } = computeNiceTicks(0, maxVal, 5);

  const slotW = plotW / series.length;
  const xCenter = (i) => padL + slotW * i + slotW / 2;
  const yAt = (v) => padT + plotH - (v / Math.max(1, max)) * plotH;

  const linePoints = series.map((s, i) => `${xCenter(i).toFixed(1)},${yAt(s.total).toFixed(1)}`).join(' ');
  const hovered = hoverIdx !== null && series[hoverIdx] ? series[hoverIdx] : null;

  return h(
    'div',
    { className: 'chart-container' },
    h(
      'svg',
      {
        viewBox: `0 0 ${W} ${H}`,
        className: 'chart-svg',
        onMouseLeave: () => setHoverIdx(null),
      },
      ticks.map((tk) =>
        h(
          'g',
          { key: `etk_${tk}` },
          h('line', {
            x1: padL,
            x2: W - padR,
            y1: yAt(tk),
            y2: yAt(tk),
            stroke: 'var(--chart-grid)',
            'stroke-dasharray': '3 3',
          }),
          h(
            'text',
            { x: padL - 8, y: yAt(tk) + 4, 'text-anchor': 'end', fill: 'var(--chart-axis)', 'font-size': '11' },
            shortAxisEUR(tk)
          )
        )
      ),
      // Period Mean dashed reference line
      averageMonthlySpending > 0
        ? h(
            'g',
            null,
            h('line', {
              x1: padL,
              x2: W - padR,
              y1: yAt(averageMonthlySpending),
              y2: yAt(averageMonthlySpending),
              stroke: '#f59e0b',
              'stroke-width': '1.8',
              'stroke-dasharray': '6 4',
            }),
            h(
              'text',
              {
                x: W - padR,
                y: yAt(averageMonthlySpending) - 5,
                'text-anchor': 'end',
                fill: '#f59e0b',
                'font-size': '10.5',
                'font-weight': '700',
              },
              `Media: ${formatEUR(averageMonthlySpending)}`
            )
          )
        : null,
      // Background hover columns + subtle bars colored by rise/fall vs previous month
      series.map((s, i) => {
        const barW = Math.min(38, slotW * 0.54);
        const hBar = Math.max(0, padT + plotH - yAt(s.total));
        const isUp = i > 0 && s.deltaPrevEUR > 0.01;
        const isDown = i > 0 && s.deltaPrevEUR < -0.01;
        const barColor = s.isPeak
          ? 'rgba(244, 63, 94, 0.28)'
          : isUp
          ? 'rgba(245, 158, 11, 0.22)'
          : isDown
          ? 'rgba(16, 185, 129, 0.22)'
          : 'rgba(59, 130, 246, 0.18)';

        return h(
          'g',
          {
            key: `col_${s.ym}`,
            onMouseEnter: () => setHoverIdx(i),
            onClick: () => setHoverIdx(hoverIdx === i ? null : i),
            style: { cursor: 'pointer' },
          },
          h('rect', {
            x: padL + slotW * i,
            y: padT,
            width: slotW,
            height: plotH,
            fill: hoverIdx === i ? 'var(--bg-subtle)' : 'transparent',
            opacity: '0.5',
          }),
          h('rect', {
            x: xCenter(i) - barW / 2,
            y: yAt(s.total),
            width: barW,
            height: hBar,
            rx: '5',
            fill: barColor,
          }),
          h(
            'text',
            {
              x: xCenter(i),
              y: H - 10,
              'text-anchor': 'middle',
              fill: 'var(--chart-axis)',
              'font-size': '11',
              'font-weight': hoverIdx === i ? '700' : '500',
            },
            s.label
          )
        );
      }),
      // Trend polyline connecting months
      series.length > 1
        ? h('polyline', {
            fill: 'none',
            stroke: 'var(--accent)',
            'stroke-width': '2.6',
            points: linePoints,
            'pointer-events': 'none',
          })
        : null,
      // Data points + Peak visual badges
      series.map((s, i) =>
        h(
          'g',
          { key: `pt_${s.ym}`, 'pointer-events': 'none' },
          h('circle', {
            cx: xCenter(i),
            cy: yAt(s.total),
            r: s.isPeak ? '6' : '4.5',
            fill: s.isPeak ? 'var(--danger)' : 'var(--accent)',
            stroke: 'var(--bg-surface)',
            'stroke-width': '2',
          }),
          s.isPeak
            ? h(
                'text',
                {
                  x: xCenter(i),
                  y: yAt(s.total) - 10,
                  'text-anchor': 'middle',
                  fill: 'var(--danger)',
                  'font-size': '10',
                  'font-weight': '800',
                },
                '▲ PICO'
              )
            : null
        )
      )
    ),
    hovered
      ? h(
          'div',
          {
            className: 'chart-tooltip num',
            style: {
              top: '12px',
              left: hoverIdx > series.length * 0.55 ? '70px' : 'auto',
              right: hoverIdx > series.length * 0.55 ? 'auto' : '24px',
            },
          },
          h(
            'div',
            { style: { fontWeight: '700', marginBottom: '5px', display: 'flex', justifyContent: 'space-between', gap: '8px' } },
            h('span', null, hovered.fullLabel),
            hovered.isPeak ? h('span', { className: 'badge badge-danger' }, 'Pico detectado') : null
          ),
          h('div', null, 'Gasto consumo neto: ', h('strong', null, formatEUR(hovered.total))),
          hovered.prevTotal !== null
            ? h(
                'div',
                { className: hovered.deltaPrevEUR > 0 ? 'text-danger' : 'text-good' },
                `vs mes anterior: ${formatSignedEUR(hovered.deltaPrevEUR)}${
                  hovered.deltaPrevPct !== null ? ` (${formatSignedPct(hovered.deltaPrevPct)})` : ''
                }`
              )
            : null,
          averageMonthlySpending > 0
            ? h(
                'div',
                { className: hovered.deltaMeanEUR > 0 ? 'text-warn' : 'text-good' },
                `vs media periodo: ${formatSignedEUR(hovered.deltaMeanEUR)} (${formatSignedPct(hovered.deltaMeanPct)})`
              )
            : null,
          hovered.topMover && Math.abs(hovered.topMover.diff) > 0.01
            ? h(
                'div',
                { style: { marginTop: '5px', paddingTop: '5px', borderTop: '1px solid var(--border-color)', fontSize: '11.5px' } },
                `Mayor variación: ${hovered.topMover.name} (${formatSignedEUR(hovered.topMover.diff)})`
              )
            : null
        )
      : null,
    h(
      'div',
      { className: 'chart-legend' },
      h('span', { className: 'legend-item' }, h('span', { className: 'legend-dot', style: { background: 'var(--accent)' } }), 'Evolución gasto consumo (€)'),
      h('span', { className: 'legend-item' }, h('span', { className: 'legend-dot', style: { background: '#f59e0b' } }), 'Media mensual del periodo'),
      h('span', { className: 'legend-item' }, h('span', { className: 'legend-dot', style: { background: 'var(--danger)', borderRadius: '50%' } }), 'Mes con pico de gasto (>18% s/ media)')
    )
  );
}

/**
 * Chart C2: Gráfica Apilada y Comparativa (Necesidades vs No necesidades o Subcategorías)
 */
export function ExpenseStackedChart({ series, categories, mode = 'blocks' }) {
  const [hoverIdx, setHoverIdx] = useState(null);

  if (!series || series.length === 0) {
    return h('div', { className: 'empty-state' }, 'Sin datos en el rango seleccionado.');
  }

  const W = 760;
  const H = 290;
  const padL = 66;
  const padR = 20;
  const padT = 20;
  const padB = 38;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const maxVal = Math.max(100, ...series.map((s) => s.total * 1.08));
  const { max, ticks } = computeNiceTicks(0, maxVal, 5);
  const slotW = plotW / series.length;
  const barW = Math.min(44, slotW * 0.58);
  const xCenter = (i) => padL + slotW * i + slotW / 2;
  const yAt = (v) => padT + plotH - (v / Math.max(1, max)) * plotH;

  // Build active layers
  let layers = [];
  if (mode === 'blocks') {
    layers = [
      { key: 'needs', label: 'Necesidades', color: '#1464a5', getVal: (s) => s.needs },
      { key: 'wants', label: 'No necesidades / Deseos', color: '#e57a24', getVal: (s) => s.wants },
    ];
  } else {
    const activeCats = categories.filter(
      (c) => (c.block === 'needs' || c.block === 'wants') && series.some((s) => (s.byCat[c.id] || 0) > 0)
    );
    layers = activeCats.map((c) => ({
      key: c.id,
      label: c.name,
      color: c.color,
      getVal: (s) => s.byCat[c.id] || 0,
    }));
  }

  const hovered = hoverIdx !== null && series[hoverIdx] ? series[hoverIdx] : null;

  return h(
    'div',
    { className: 'chart-container' },
    h(
      'svg',
      {
        viewBox: `0 0 ${W} ${H}`,
        className: 'chart-svg',
        onMouseLeave: () => setHoverIdx(null),
      },
      ticks.map((tk) =>
        h(
          'g',
          { key: `stk_${tk}` },
          h('line', {
            x1: padL,
            x2: W - padR,
            y1: yAt(tk),
            y2: yAt(tk),
            stroke: 'var(--chart-grid)',
            'stroke-dasharray': '3 3',
          }),
          h(
            'text',
            { x: padL - 8, y: yAt(tk) + 4, 'text-anchor': 'end', fill: 'var(--chart-axis)', 'font-size': '11' },
            shortAxisEUR(tk)
          )
        )
      ),
      series.map((s, i) => {
        let acc = 0;
        return h(
          'g',
          {
            key: `sb_${s.ym}`,
            onMouseEnter: () => setHoverIdx(i),
            onClick: () => setHoverIdx(hoverIdx === i ? null : i),
            style: { cursor: 'pointer' },
          },
          h('rect', {
            x: padL + slotW * i,
            y: padT,
            width: slotW,
            height: plotH,
            fill: hoverIdx === i ? 'var(--bg-subtle)' : 'transparent',
            opacity: '0.5',
          }),
          layers.map((ly) => {
            const val = ly.getVal(s);
            if (val <= 0) return null;
            const yTop = yAt(acc + val);
            const yBot = yAt(acc);
            acc += val;
            return h('rect', {
              key: ly.key,
              x: xCenter(i) - barW / 2,
              y: yTop,
              width: barW,
              height: Math.max(1, yBot - yTop),
              fill: ly.color,
            });
          }),
          h(
            'text',
            {
              x: xCenter(i),
              y: H - 10,
              'text-anchor': 'middle',
              fill: 'var(--chart-axis)',
              'font-size': '11',
              'font-weight': hoverIdx === i ? '700' : '500',
            },
            s.label
          )
        );
      })
    ),
    hovered
      ? h(
          'div',
          {
            className: 'chart-tooltip num',
            style: {
              top: '12px',
              left: hoverIdx > series.length * 0.55 ? '70px' : 'auto',
              right: hoverIdx > series.length * 0.55 ? 'auto' : '24px',
            },
          },
          h('div', { style: { fontWeight: '700', marginBottom: '6px' } }, `${hovered.fullLabel} — Total: ${formatEUR(hovered.total)}`),
          layers
            .map((ly) => ({ ...ly, val: ly.getVal(hovered) }))
            .filter((x) => x.val > 0)
            .sort((a, b) => b.val - a.val)
            .slice(0, 7)
            .map((x) =>
              h(
                'div',
                { key: x.key, style: { display: 'flex', justifyContent: 'space-between', gap: '12px', marginBottom: '2px' } },
                h(
                  'span',
                  { style: { display: 'inline-flex', alignItems: 'center', gap: '5px' } },
                  h('span', { className: 'legend-dot', style: { background: x.color } }),
                  x.label
                ),
                h(
                  'strong',
                  null,
                  `${formatEUR(x.val)} (${hovered.total > 0 ? formatPct((x.val / hovered.total) * 100) : '0,00 %'})`
                )
              )
            )
        )
      : null,
    h(
      'div',
      { className: 'chart-legend' },
      layers.map((ly) =>
        h(
          'span',
          { key: ly.key, className: 'legend-item' },
          h('span', { className: 'legend-dot', style: { background: ly.color } }),
          ly.label
        )
      )
    )
  );
}
