import React, { useMemo, useRef, useState, useEffect } from 'react';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { ProjectPerson, WORK_STATUS_LABEL, WORK_STATUS_STYLE, WorkStatus } from '../../types/project';

export const inputClass =
  'w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 bg-white disabled:bg-slate-50 disabled:text-slate-500';
/** Seleção compacta para barras de filtro (não ocupa a linha toda) */
export const selectClass =
  'w-auto max-w-[220px] shrink-0 px-2.5 py-1.5 border border-slate-300 rounded-lg text-sm text-slate-700 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:bg-slate-50 disabled:text-slate-500';
export const labelClass = 'block text-xs font-semibold text-slate-700 uppercase mb-1';
export const btnPrimary =
  'inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50';
export const btnSecondary =
  'inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-sm font-medium border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50';
export const btnIcon =
  'inline-flex items-center justify-center p-1.5 rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-30 disabled:hover:bg-transparent';

export const Modal: React.FC<{
  title: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
  wide?: boolean;
}> = ({ title, onClose, children, wide }) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`bg-white rounded-2xl border border-slate-200 shadow-2xl w-full ${wide ? 'max-w-4xl' : 'max-w-2xl'} p-6 max-h-[92vh] overflow-y-auto space-y-4`}>
        <div className="flex items-center justify-between border-b pb-3 border-slate-100">
          <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2">{title}</h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-600" aria-label="Fechar"><X className="w-5 h-5" /></button>
        </div>
        {children}
      </div>
    </div>
  );
};

export const StatusBadge: React.FC<{ status: WorkStatus; small?: boolean }> = ({ status, small }) => (
  <span className={`inline-flex items-center rounded-full border font-medium whitespace-nowrap ${small ? 'px-1.5 py-0 text-[10px]' : 'px-2 py-0.5 text-xs'} ${WORK_STATUS_STYLE[status]}`}>
    {WORK_STATUS_LABEL[status]}
  </span>
);

export const ProgressBar: React.FC<{ value: number; color?: string; className?: string }> = ({ value, color, className = '' }) => (
  <div className={`h-1.5 rounded-full bg-slate-200 overflow-hidden ${className}`}>
    <div className="h-full rounded-full" style={{ width: `${Math.max(0, Math.min(100, value))}%`, background: color || (value >= 100 ? '#059669' : '#2563eb') }} />
  </div>
);

/** Nome curto: nome preferido ou primeiro + último */
export function shortName(p: Pick<ProjectPerson, 'full_name' | 'preferential_name'> | undefined | null): string {
  if (!p) return '—';
  if (p.preferential_name?.trim()) return p.preferential_name.trim();
  const parts = p.full_name.trim().split(/\s+/);
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1]}` : parts[0];
}

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

const AVATAR_COLORS = ['#2563eb', '#059669', '#7c3aed', '#f97316', '#0d9488', '#e11d48', '#ca8a04', '#64748b'];
const colorFor = (id: string) => AVATAR_COLORS[[...id].reduce((n, c) => n + c.charCodeAt(0), 0) % AVATAR_COLORS.length];

export const PeopleChips: React.FC<{ ids: string[]; people: Map<string, ProjectPerson>; max?: number }> = ({ ids, people, max = 3 }) => {
  if (!ids.length) return <span className="text-slate-400">—</span>;
  const shown = ids.slice(0, max);
  return (
    <span className="inline-flex items-center -space-x-1.5" title={ids.map((id) => people.get(id)?.full_name || '?').join(', ')}>
      {shown.map((id) => {
        const p = people.get(id);
        const name = shortName(p);
        return (
          <span key={id} className="w-6 h-6 rounded-full text-[10px] font-bold text-white flex items-center justify-center ring-2 ring-white" style={{ background: colorFor(id) }}>
            {initials(name)}
          </span>
        );
      })}
      {ids.length > max && <span className="w-6 h-6 rounded-full text-[10px] font-bold bg-slate-200 text-slate-600 flex items-center justify-center ring-2 ring-white">+{ids.length - max}</span>}
    </span>
  );
};

/** Seleção de várias opções com busca */
export function MultiSelect<T extends { id: string }>({
  options, value, onChange, getLabel, getHint, placeholder = 'Escolher…', disabled,
}: {
  options: T[];
  value: string[];
  onChange: (ids: string[]) => void;
  getLabel: (o: T) => string;
  getHint?: (o: T) => string | null | undefined;
  placeholder?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);
  const byId = useMemo(() => new Map(options.map((o) => [o.id, o])), [options]);
  const filtered = useMemo(() => {
    const t = term.trim().toLowerCase();
    return options.filter((o) => !t || getLabel(o).toLowerCase().includes(t) || (getHint?.(o) || '').toLowerCase().includes(t)).slice(0, 80);
  }, [options, term, getLabel, getHint]);
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id]);

  return (
    <div className="relative" ref={ref}>
      <div
        className={`min-h-[38px] w-full px-2 py-1.5 border border-slate-300 rounded-lg text-sm bg-white flex flex-wrap gap-1 items-center ${disabled ? 'bg-slate-50' : 'cursor-pointer'}`}
        onClick={() => !disabled && setOpen(true)}
      >
        {value.length === 0 && <span className="text-slate-400 px-1">{placeholder}</span>}
        {value.map((id) => {
          const o = byId.get(id);
          return (
            <span key={id} className="inline-flex items-center gap-1 bg-blue-50 text-blue-800 border border-blue-200 rounded-md px-1.5 py-0.5 text-xs">
              {o ? getLabel(o) : '(removido)'}
              {!disabled && (
                <button type="button" onClick={(e) => { e.stopPropagation(); toggle(id); }} className="text-blue-500 hover:text-blue-800" aria-label="Remover">
                  <X className="w-3 h-3" />
                </button>
              )}
            </span>
          );
        })}
        {!disabled && <ChevronDown className="w-4 h-4 text-slate-400 ml-auto" />}
      </div>
      {open && (
        <div className="absolute z-30 mt-1 w-full bg-white border border-slate-200 rounded-lg shadow-xl">
          <div className="p-2 border-b border-slate-100 flex items-center gap-2">
            <Search className="w-4 h-4 text-slate-400" />
            <input autoFocus value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Buscar…" className="flex-1 text-sm outline-none" />
          </div>
          <div className="max-h-60 overflow-y-auto py-1">
            {filtered.length === 0 && <p className="px-3 py-2 text-sm text-slate-400">Nada encontrado.</p>}
            {filtered.map((o) => {
              const on = value.includes(o.id);
              const hint = getHint?.(o);
              return (
                <button type="button" key={o.id} onClick={() => toggle(o.id)} className={`w-full text-left px-3 py-1.5 text-sm flex items-center gap-2 hover:bg-slate-50 ${on ? 'text-blue-700' : 'text-slate-700'}`}>
                  <span className={`w-4 h-4 rounded border flex items-center justify-center ${on ? 'bg-blue-600 border-blue-600 text-white' : 'border-slate-300'}`}>{on && <Check className="w-3 h-3" />}</span>
                  <span className="truncate">{getLabel(o)}</span>
                  {hint && <span className="ml-auto text-xs text-slate-400 truncate">{hint}</span>}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export const PROGRESS_STEPS = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100];

/** Seletor rápido de % */
export const ProgressSelect: React.FC<{ value: number; onChange: (v: number) => void; disabled?: boolean; className?: string }> = ({ value, onChange, disabled, className = '' }) => {
  const steps = PROGRESS_STEPS.includes(value) ? PROGRESS_STEPS : [...PROGRESS_STEPS, value].sort((a, b) => a - b);
  return (
    <select
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(Number(e.target.value))}
      onClick={(e) => e.stopPropagation()}
      className={`border border-slate-300 rounded-md text-xs py-1 pl-1.5 pr-6 bg-white disabled:bg-transparent disabled:border-transparent disabled:appearance-none ${className}`}
    >
      {steps.map((s) => <option key={s} value={s}>{s}%</option>)}
    </select>
  );
};
