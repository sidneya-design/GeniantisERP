// Gráficos de acompanhamento do Painel (SVG puro, sem biblioteca):
//  * Curva S: % previsto ao longo do projeto × realizado hoje;
//  * Situação por fase: barras empilhadas (concluídas, em andamento, não iniciadas, atrasadas);
//  * Prazos por mês: atividades com término em cada mês, por situação.
// Cores validadas (daltonismo e contraste); o cinza e o âmbar sempre vêm com rótulo e legenda.
import React, { useMemo, useRef, useState } from 'react';
import { addDays, diffDays, durationDays, formatBR, todayISO, toDate, toISO, weightedProgress } from '../../lib/projectSchedule';
import { WorkStatus } from '../../types/project';

export interface ChartItem {
  start: string;
  end: string;
  progress: number;
  status: WorkStatus;
  phaseKey: string;
}

export interface ChartPhase { id: string; name: string }

const STATUS_ORDER: WorkStatus[] = ['concluido', 'andamento', 'nao_iniciado', 'atrasado'];
const STATUS_COLOR: Record<WorkStatus, string> = {
  concluido: '#059669',
  andamento: '#2563eb',
  nao_iniciado: '#94a3b8',
  atrasado: '#dc2626',
};
const STATUS_NAME: Record<WorkStatus, string> = {
  concluido: 'Concluídas',
  andamento: 'Em andamento',
  nao_iniciado: 'Não iniciadas',
  atrasado: 'Atrasadas',
};
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const INK = { text: '#334155', muted: '#64748b', grid: '#e2e8f0', axis: '#cbd5e1' };

const pct = (n: number) => `${(Math.round(n * 10) / 10).toLocaleString('pt-BR')}%`;

const Legend: React.FC<{ items: { label: string; color: string; dashed?: boolean }[] }> = ({ items }) => (
  <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
    {items.map((i) => (
      <li key={i.label} className="inline-flex items-center gap-1.5">
        {i.dashed
          ? <svg width="16" height="8" aria-hidden><line x1="0" y1="4" x2="16" y2="4" stroke={i.color} strokeWidth="2" strokeDasharray="4 3" /></svg>
          : <span className="w-2.5 h-2.5 rounded-sm" style={{ background: i.color }} />}
        {i.label}
      </li>
    ))}
  </ul>
);

const Tooltip: React.FC<{ x: number; y: number; children: React.ReactNode }> = ({ x, y, children }) => (
  <div
    className="pointer-events-none absolute z-10 bg-white border border-slate-200 shadow-lg rounded-lg px-2.5 py-1.5 text-xs text-slate-700 whitespace-nowrap"
    style={{ left: x, top: y, transform: 'translate(-50%, calc(-100% - 10px))' }}
  >
    {children}
  </div>
);

/** Largura do contêiner (para o SVG ficar nítido em qualquer tamanho) */
function useWidth(): [React.RefObject<HTMLDivElement>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(600);
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.floor(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

// ---------------------------------------------------------------- Curva S

export const SCurveChart: React.FC<{ items: ChartItem[]; color: string }> = ({ items, color }) => {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const today = todayISO();
  const H = 240;
  const M = { top: 16, right: 16, bottom: 28, left: 40 };

  const data = useMemo(() => {
    if (!items.length) return null;
    const first = items.reduce((m, i) => (i.start < m ? i.start : m), items[0].start);
    const last = items.reduce((m, i) => (i.end > m ? i.end : m), items[0].end);
    const total = durationDays(first, last);
    const step = Math.max(1, Math.ceil(total / 120));
    const plannedAt = (d: string) => weightedProgress(items.map((i) => {
      const dur = durationDays(i.start, i.end);
      const passed = Math.min(Math.max(durationDays(i.start, d), 0), dur);
      return { start_date: i.start, end_date: i.end, progress: i.start > d ? 0 : (passed / dur) * 100 };
    }));
    const points: { d: string; v: number }[] = [];
    for (let d = first; d <= last; d = addDays(d, step)) points.push({ d, v: plannedAt(d) });
    if (points[points.length - 1].d !== last) points.push({ d: last, v: plannedAt(last) });
    const realized = weightedProgress(items.map((i) => ({ start_date: i.start, end_date: i.end, progress: i.progress })));
    const todayIn = today >= first && today <= last;
    return { first, last, total, points, realized, plannedToday: todayIn ? plannedAt(today) : today < first ? 0 : 100, todayIn };
  }, [items, today]);

  if (!data) return null;
  const iw = width - M.left - M.right;
  const ih = H - M.top - M.bottom;
  const x = (d: string) => M.left + (diffDays(data.first, d) / Math.max(1, data.total - 1)) * iw;
  const y = (v: number) => M.top + ih - (v / 100) * ih;
  const path = data.points.map((p, i) => `${i ? 'L' : 'M'}${x(p.d).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');

  // Marcas do eixo X: começo de cada trimestre (ou mês, se o projeto for curto)
  const ticks: string[] = [];
  const f = toDate(data.first);
  const monthsSpan = data.total / 30;
  const every = monthsSpan > 18 ? 3 : monthsSpan > 8 ? 2 : 1;
  for (let m = new Date(f.getFullYear(), f.getMonth() + 1, 1, 12); toISO(m) <= data.last; m = new Date(m.getFullYear(), m.getMonth() + every, 1, 12)) {
    ticks.push(toISO(m));
  }

  const onMove = (e: React.PointerEvent<SVGRectElement>) => {
    const box = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect();
    const px = e.clientX - box.left;
    let best = 0;
    let dist = Infinity;
    data.points.forEach((p, i) => { const dd = Math.abs(x(p.d) - px); if (dd < dist) { dist = dd; best = i; } });
    setHover(best);
  };
  const hp = hover !== null ? data.points[hover] : null;
  const gap = data.plannedToday - data.realized;

  return (
    <div className="space-y-2">
      <Legend items={[{ label: 'Previsto (pelas datas do cronograma)', color: INK.muted, dashed: true }, { label: 'Realizado hoje', color }]} />
      <div ref={ref} className="relative">
        <svg width={width} height={H} role="img" aria-label={`Curva S: previsto ${pct(data.plannedToday)} e realizado ${pct(data.realized)} hoje`}>
          {[0, 25, 50, 75, 100].map((v) => (
            <g key={v}>
              <line x1={M.left} x2={width - M.right} y1={y(v)} y2={y(v)} stroke={INK.grid} strokeWidth={1} />
              <text x={M.left - 8} y={y(v)} textAnchor="end" dominantBaseline="middle" fontSize={11} fill={INK.muted}>{v}%</text>
            </g>
          ))}
          {ticks.map((t) => {
            const d = toDate(t);
            return (
              <text key={t} x={x(t)} y={H - 8} textAnchor="middle" fontSize={11} fill={INK.muted}>
                {MONTHS[d.getMonth()]}{d.getMonth() === 0 || ticks[0] === t ? ` ${String(d.getFullYear()).slice(2)}` : ''}
              </text>
            );
          })}
          <line x1={M.left} x2={width - M.right} y1={y(0)} y2={y(0)} stroke={INK.axis} />

          {/* Previsto */}
          <path d={path} fill="none" stroke={INK.muted} strokeWidth={2} strokeDasharray="5 4" strokeLinejoin="round" />

          {/* Hoje: linha vertical, distância entre previsto e realizado, ponto do realizado */}
          {data.todayIn && (
            <g>
              <line x1={x(today)} x2={x(today)} y1={M.top} y2={M.top + ih} stroke="#e11d48" strokeOpacity={0.5} strokeWidth={1} />
              <text x={x(today)} y={M.top - 4} textAnchor="middle" fontSize={10} fill="#be123c">hoje</text>
              {Math.abs(gap) >= 1 && (
                <line x1={x(today)} x2={x(today)} y1={y(data.plannedToday)} y2={y(data.realized)} stroke={gap > 0 ? '#dc2626' : '#059669'} strokeWidth={3} strokeLinecap="round" />
              )}
              <circle cx={x(today)} cy={y(data.plannedToday)} r={4} fill="#fff" stroke={INK.muted} strokeWidth={2} />
              <circle cx={x(today)} cy={y(data.realized)} r={6} fill={color} stroke="#fff" strokeWidth={2} />
              <text
                x={x(today) + (x(today) > width - 150 ? -10 : 10)}
                y={y(data.realized)}
                textAnchor={x(today) > width - 150 ? 'end' : 'start'}
                dominantBaseline="middle" fontSize={12} fontWeight={600} fill={INK.text}
              >
                Realizado {pct(data.realized)}
              </text>
            </g>
          )}

          {/* Mira do mouse */}
          {hp && (
            <g pointerEvents="none">
              <line x1={x(hp.d)} x2={x(hp.d)} y1={M.top} y2={M.top + ih} stroke={INK.axis} />
              <circle cx={x(hp.d)} cy={y(hp.v)} r={4} fill="#fff" stroke={INK.muted} strokeWidth={2} />
            </g>
          )}
          <rect x={M.left} y={M.top} width={iw} height={ih} fill="transparent" onPointerMove={onMove} onPointerLeave={() => setHover(null)} />
        </svg>
        {hp && (
          <Tooltip x={x(hp.d)} y={y(hp.v)}>
            <strong>{formatBR(hp.d)}</strong> · previsto {pct(hp.v)}
            {hp.d <= today && Math.abs(diffDays(hp.d, today)) < 7 && <> · realizado hoje {pct(data.realized)}</>}
          </Tooltip>
        )}
      </div>
      <p className={`text-xs font-medium ${gap > 15 ? 'text-rose-600' : gap > 5 ? 'text-amber-700' : 'text-emerald-700'}`}>
        Hoje: previsto {pct(data.plannedToday)} · realizado {pct(data.realized)}
        {gap > 0.05 ? ` · ${pct(gap).replace('%', '')} pontos atrás` : ' · em dia ou adiantado'}
      </p>
      <p className="text-[11px] text-slate-400">O realizado aparece só para hoje: o sistema ainda não guarda o histórico do % de cada semana.</p>
    </div>
  );
};

// ---------------------------------------------------------------- Situação por fase

export const PhaseStatusChart: React.FC<{
  items: ChartItem[];
  phases: ChartPhase[];
  activeId: string | null;
  onSelect: (id: string) => void;
}> = ({ items, phases, activeId, onSelect }) => {
  const [hover, setHover] = useState<{ phase: string; status: WorkStatus; x: number; y: number } | null>(null);
  const rows = phases
    .map((p) => {
      const mine = items.filter((i) => i.phaseKey === p.id);
      const counts = Object.fromEntries(STATUS_ORDER.map((s) => [s, mine.filter((i) => i.status === s).length])) as Record<WorkStatus, number>;
      return { ...p, total: mine.length, counts };
    })
    .filter((r) => r.total > 0);
  const max = Math.max(1, ...rows.map((r) => r.total));
  const present = STATUS_ORDER.filter((s) => rows.some((r) => r.counts[s] > 0));

  return (
    <div className="space-y-3">
      <Legend items={present.map((s) => ({ label: STATUS_NAME[s], color: STATUS_COLOR[s] }))} />
      <div className="relative space-y-2">
        {rows.map((r) => (
          <button
            key={r.id}
            type="button"
            onClick={() => onSelect(r.id)}
            aria-pressed={activeId === r.id}
            className={`w-full grid grid-cols-[minmax(90px,140px)_1fr_auto] items-center gap-3 rounded-md px-1 py-1 text-left hover:bg-slate-50 ${activeId === r.id ? 'bg-blue-50' : ''}`}
          >
            <span className="text-xs text-slate-700 truncate" title={r.name}>{r.name}</span>
            <span className="flex h-4" style={{ width: `${(r.total / max) * 100}%`, gap: 2 }}>
              {STATUS_ORDER.filter((s) => r.counts[s] > 0).map((s, i, arr) => (
                <span
                  key={s}
                  className="h-full"
                  style={{
                    flexGrow: r.counts[s],
                    flexBasis: 0,
                    background: STATUS_COLOR[s],
                    borderTopLeftRadius: i === 0 ? 3 : 0,
                    borderBottomLeftRadius: i === 0 ? 3 : 0,
                    borderTopRightRadius: i === arr.length - 1 ? 3 : 0,
                    borderBottomRightRadius: i === arr.length - 1 ? 3 : 0,
                  }}
                  onPointerEnter={(e) => {
                    const box = (e.currentTarget.closest('.relative') as HTMLElement).getBoundingClientRect();
                    const me = e.currentTarget.getBoundingClientRect();
                    setHover({ phase: r.name, status: s, x: me.left - box.left + me.width / 2, y: me.top - box.top });
                  }}
                  onPointerLeave={() => setHover(null)}
                />
              ))}
            </span>
            <span className="text-xs font-semibold text-slate-700 tabular-nums w-8 text-right">{r.total}</span>
          </button>
        ))}
        {hover && (() => {
          const r = rows.find((x) => x.name === hover.phase);
          return r ? <Tooltip x={hover.x} y={hover.y}><strong>{r.name}</strong> · {STATUS_NAME[hover.status]}: {r.counts[hover.status]} de {r.total}</Tooltip> : null;
        })()}
      </div>
      <p className="text-[11px] text-slate-400">Clique numa fase para ver as atividades dela na lista abaixo.</p>
    </div>
  );
};

// ---------------------------------------------------------------- Prazos por mês

export const MonthlyDueChart: React.FC<{ items: ChartItem[] }> = ({ items }) => {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const H = 220;
  const M = { top: 16, right: 8, bottom: 28, left: 32 };

  // Do mês atual até 11 meses à frente (e os meses anteriores que ainda têm atrasadas)
  const months = useMemo(() => {
    const now = toDate(todayISO());
    const keyOf = (iso: string) => iso.slice(0, 7);
    const firstLate = items.filter((i) => i.status === 'atrasado').reduce<string | null>((m, i) => (!m || i.end < m ? i.end : m), null);
    const startD = firstLate && firstLate < toISO(now) ? toDate(firstLate) : now;
    const out: { key: string; label: string; counts: Record<'concluido' | 'aberto' | 'atrasado', number> }[] = [];
    for (let m = new Date(startD.getFullYear(), startD.getMonth(), 1, 12); out.length < 18; m = new Date(m.getFullYear(), m.getMonth() + 1, 1, 12)) {
      const key = toISO(m).slice(0, 7);
      if (key > keyOf(toISO(new Date(now.getFullYear(), now.getMonth() + 11, 1, 12)))) break;
      out.push({ key, label: `${MONTHS[m.getMonth()]}${m.getMonth() === 0 || !out.length ? `/${String(m.getFullYear()).slice(2)}` : ''}`, counts: { concluido: 0, aberto: 0, atrasado: 0 } });
    }
    const idx = new Map(out.map((o, i) => [o.key, i]));
    for (const i of items) {
      const k = idx.get(keyOf(i.end));
      if (k === undefined) continue;
      const c = out[k].counts;
      if (i.status === 'concluido') c.concluido++;
      else if (i.status === 'atrasado') c.atrasado++;
      else c.aberto++;
    }
    return out;
  }, [items]);

  const SEG = [
    { key: 'concluido' as const, label: 'Concluídas', color: STATUS_COLOR.concluido },
    { key: 'aberto' as const, label: 'Em aberto', color: STATUS_COLOR.andamento },
    { key: 'atrasado' as const, label: 'Atrasadas', color: STATUS_COLOR.atrasado },
  ];
  const totals = months.map((m) => m.counts.concluido + m.counts.aberto + m.counts.atrasado);
  const max = Math.max(1, ...totals);
  const niceMax = max <= 5 ? 5 : Math.ceil(max / 5) * 5;
  const iw = width - M.left - M.right;
  const ih = H - M.top - M.bottom;
  const band = iw / Math.max(1, months.length);
  const bw = Math.min(28, band * 0.6);
  const y = (v: number) => M.top + ih - (v / niceMax) * ih;
  const ticks = [0, niceMax / 2, niceMax];
  const curKey = todayISO().slice(0, 7);

  return (
    <div className="space-y-2">
      <Legend items={SEG.map((s) => ({ label: s.label, color: s.color }))} />
      <div ref={ref} className="relative">
        <svg width={width} height={H} role="img" aria-label="Atividades com término em cada mês, por situação">
          {ticks.map((v) => (
            <g key={v}>
              <line x1={M.left} x2={width - M.right} y1={y(v)} y2={y(v)} stroke={INK.grid} />
              <text x={M.left - 6} y={y(v)} textAnchor="end" dominantBaseline="middle" fontSize={11} fill={INK.muted}>{v}</text>
            </g>
          ))}
          {months.map((m, i) => {
            const cx = M.left + band * i + band / 2;
            let acc = 0;
            const segs = SEG.filter((s) => m.counts[s.key] > 0);
            return (
              <g key={m.key}>
                {segs.map((s, j) => {
                  const v = m.counts[s.key];
                  const y1 = y(acc + v);
                  const h = Math.max(0, y(acc) - y1 - (j < segs.length - 1 ? 2 : 0));
                  acc += v;
                  const top = j === segs.length - 1;
                  return top
                    ? <path key={s.key} d={`M${cx - bw / 2},${y1 + h} V${y1 + 4} Q${cx - bw / 2},${y1} ${cx - bw / 2 + 4},${y1} H${cx + bw / 2 - 4} Q${cx + bw / 2},${y1} ${cx + bw / 2},${y1 + 4} V${y1 + h} Z`} fill={s.color} />
                    : <rect key={s.key} x={cx - bw / 2} y={y1 + 2} width={bw} height={Math.max(0, h)} fill={s.color} />;
                })}
                {totals[i] > 0 && (hover === i || totals[i] === max) && (
                  <text x={cx} y={y(totals[i]) - 5} textAnchor="middle" fontSize={11} fontWeight={600} fill={INK.text}>{totals[i]}</text>
                )}
                <text x={cx} y={H - 8} textAnchor="middle" fontSize={11} fill={m.key === curKey ? INK.text : INK.muted} fontWeight={m.key === curKey ? 600 : 400}>{m.label}</text>
                <rect x={M.left + band * i} y={M.top} width={band} height={ih} fill="transparent"
                  onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)} />
              </g>
            );
          })}
          <line x1={M.left} x2={width - M.right} y1={y(0)} y2={y(0)} stroke={INK.axis} />
        </svg>
        {hover !== null && (
          <Tooltip x={M.left + band * hover + band / 2} y={y(totals[hover])}>
            <strong>{months[hover].label}{months[hover].label.includes('/') ? '' : `/${months[hover].key.slice(2, 4)}`}</strong> · {totals[hover]} com término
            <div className="mt-0.5 text-slate-500">
              {SEG.map((s) => `${s.label}: ${months[hover].counts[s.key]}`).join(' · ')}
            </div>
          </Tooltip>
        )}
      </div>
    </div>
  );
};
