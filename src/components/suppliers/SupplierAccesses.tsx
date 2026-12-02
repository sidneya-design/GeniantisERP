import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronRight, Copy, ExternalLink, Eye, EyeOff, KeyRound, Pencil, Plus, Smartphone, Trash2, X } from 'lucide-react';
import { useConfirm } from '../common/ConfirmDialog';
import { SupplierService } from '../../services/supplierService';
import { formatDate } from '../../services/subscriptionService';
import { ModulePermission } from '../../types';
import { SupplierAccess, SupplierAccessInput } from '../../types/supplier';

const inputClass =
  'w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 bg-white';
const labelClass = 'block text-xs font-semibold text-slate-700 uppercase mb-1';

/** Por quanto tempo a senha fica visível depois de clicar em Mostrar */
const SHOW_SECONDS = 30;

const withProtocol = (url: string) => (/^https?:\/\//i.test(url) ? url : `https://${url}`);

const toInput = (supplierId: string, a?: SupplierAccess): SupplierAccessInput => ({
  id: a?.id,
  supplier_id: supplierId,
  name: a?.name || '',
  url: a?.url || '',
  login: a?.login || '',
  password: '',
  sms_phone: a?.sms_phone || '',
  notes: a?.notes || '',
});

/**
 * Acessos de um fornecedor (portal, login, senha). A senha só é buscada no banco ao clicar em
 * Mostrar ou Copiar, e cada vez fica registrada nos Logs.
 */
export const SupplierAccesses: React.FC<{
  supplierId: string;
  accesses: SupplierAccess[];
  perm: ModulePermission;
  onChanged: () => Promise<void> | void;
  onError: (text: string) => void;
}> = ({ supplierId, accesses, perm, onChanged, onError }) => {
  const { confirm, dialog } = useConfirm();
  const [form, setForm] = useState<SupplierAccessInput | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [showTyped, setShowTyped] = useState(false);
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<Record<string, string>>({});
  const [copied, setCopied] = useState<string | null>(null);
  // Fechada ao abrir a página: login, senha e celular só aparecem depois de clicar
  const [expanded, setExpanded] = useState(false);
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  // Esconde tudo ao sair da tela
  useEffect(() => () => { Object.values(timers.current).forEach(clearTimeout); }, []);

  const hide = (id: string) => {
    clearTimeout(timers.current[id]);
    setShown((s) => { const n = { ...s }; delete n[id]; return n; });
  };

  const reveal = async (a: SupplierAccess) => {
    if (shown[a.id] !== undefined) { hide(a.id); return; }
    try {
      const pw = await SupplierService.revealPassword(a.id, 'ver');
      if (pw === null) { onError('Este acesso ainda não tem senha cadastrada.'); return; }
      setShown((s) => ({ ...s, [a.id]: pw }));
      clearTimeout(timers.current[a.id]);
      timers.current[a.id] = setTimeout(() => hide(a.id), SHOW_SECONDS * 1000);
    } catch (e: any) {
      onError(e?.message || 'Não foi possível mostrar a senha.');
    }
  };

  const copy = async (key: string, getText: () => Promise<string | null>) => {
    try {
      const text = await getText();
      if (text === null) { onError('Este acesso ainda não tem senha cadastrada.'); return; }
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied((c) => (c === key ? null : c)), 2000);
    } catch (e: any) {
      onError(e?.message || 'Não foi possível copiar.');
    }
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    setBusy(true);
    setFormError(null);
    try {
      await SupplierService.saveAccess(form);
      if (form.id) hide(form.id);
      setForm(null);
      await onChanged();
    } catch (err: any) {
      setFormError(err?.message || 'Não foi possível salvar o acesso.');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (a: SupplierAccess) => {
    if (!(await confirm({ title: `Excluir o acesso "${a.name}"?`, message: 'A senha guardada também é apagada.', confirmLabel: 'Excluir', tone: 'rose' }))) return;
    try {
      await SupplierService.removeAccess(a.id);
      await onChanged();
    } catch (e: any) {
      onError(e?.message || 'Não foi possível excluir o acesso.');
    }
  };

  const open = (a?: SupplierAccess) => {
    setForm(toInput(supplierId, a));
    setFormError(null);
    setShowTyped(false);
  };

  const toggle = () => {
    // Ao fechar, esconde de novo as senhas que estavam à mostra
    if (expanded) Object.keys(shown).forEach(hide);
    setExpanded(!expanded);
  };

  const editing = form?.id ? accesses.find((a) => a.id === form.id) : undefined;

  return (
    <div className="border-t border-slate-100 pt-3 space-y-2">
      <div className="flex items-center justify-between">
        <button type="button" onClick={toggle} aria-expanded={expanded} className="text-xs font-semibold text-slate-700 hover:text-slate-900 flex items-center gap-1.5">
          {expanded ? <ChevronDown className="w-3.5 h-3.5 text-slate-400" /> : <ChevronRight className="w-3.5 h-3.5 text-slate-400" />}
          <KeyRound className="w-3.5 h-3.5 text-amber-600" /> Acessos ({accesses.length})
          {!expanded && accesses.length > 0 && <span className="font-normal text-slate-400">· clique para ver</span>}
        </button>
        {perm.canEdit && <button type="button" onClick={() => { setExpanded(true); open(); }} className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-800"><Plus className="w-3.5 h-3.5" /> Acesso</button>}
      </div>
      {expanded && accesses.length === 0 && <p className="text-xs text-slate-400">Nenhum login cadastrado.</p>}
      {expanded && accesses.map((a) => (
        <div key={a.id} className="bg-amber-50/40 border border-amber-200/70 rounded-xl p-3 text-xs space-y-1.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <span className="font-semibold text-slate-800">{a.name}</span>
              {a.url && <a href={withProtocol(a.url)} target="_blank" rel="noopener noreferrer" className="ml-2 inline-flex items-center gap-1 text-blue-600 hover:text-blue-800"><ExternalLink className="w-3 h-3" /> Abrir site</a>}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {perm.canEdit && <button type="button" onClick={() => open(a)} className="text-slate-500 hover:text-slate-800" title="Editar acesso"><Pencil className="w-3.5 h-3.5" /></button>}
              {perm.canDelete && <button type="button" onClick={() => remove(a)} className="text-slate-400 hover:text-rose-600" title="Excluir acesso"><Trash2 className="w-3.5 h-3.5" /></button>}
            </div>
          </div>
          <div className="flex items-center gap-2 text-slate-600 min-w-0">
            <span className="text-slate-400 w-12 shrink-0">Login</span>
            <span className="font-medium text-slate-800 truncate">{a.login}</span>
            <button type="button" onClick={() => copy(`l-${a.id}`, async () => a.login)} className="text-slate-400 hover:text-blue-700 shrink-0" title="Copiar login" aria-label="Copiar login">
              {copied === `l-${a.id}` ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          </div>
          <div className="flex items-center gap-2 text-slate-600 min-w-0">
            <span className="text-slate-400 w-12 shrink-0">Senha</span>
            {a.has_password ? (
              <>
                <span className="font-mono text-slate-800 truncate select-all">{shown[a.id] !== undefined ? shown[a.id] : '••••••••'}</span>
                <button type="button" onClick={() => reveal(a)} className="text-slate-400 hover:text-blue-700 shrink-0" title={shown[a.id] !== undefined ? 'Esconder' : `Mostrar por ${SHOW_SECONDS} s`} aria-label={shown[a.id] !== undefined ? 'Esconder senha' : 'Mostrar senha'}>
                  {shown[a.id] !== undefined ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
                <button type="button" onClick={() => copy(`p-${a.id}`, () => SupplierService.revealPassword(a.id, 'copiar'))} className="text-slate-400 hover:text-blue-700 shrink-0" title="Copiar senha" aria-label="Copiar senha">
                  {copied === `p-${a.id}` ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </>
            ) : <span className="text-slate-400">não cadastrada</span>}
          </div>
          {a.sms_phone && <p className="text-slate-600 flex items-center gap-1.5"><Smartphone className="w-3.5 h-3.5 text-slate-400" /> Código por SMS vai para <strong className="text-slate-800">{a.sms_phone}</strong></p>}
          {a.notes && <p className="text-slate-500 whitespace-pre-line">{a.notes}</p>}
          {a.password_updated_at && <p className="text-[10px] text-slate-400">Senha alterada em {formatDate(a.password_updated_at.slice(0, 10))}</p>}
        </div>
      ))}
      {expanded && <p className="text-[10px] text-slate-400">Cada vez que alguém mostra ou copia uma senha fica registrado nos Logs.</p>}

      {form && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-lg p-6 max-h-[90vh] overflow-y-auto space-y-4">
            <div className="flex items-center justify-between border-b pb-3 border-slate-100">
              <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2"><KeyRound className="w-5 h-5 text-amber-600" /> {form.id ? 'Editar acesso' : 'Novo acesso'}</h3>
              <button type="button" onClick={() => setForm(null)} className="text-slate-400 hover:text-slate-600" aria-label="Fechar"><X className="w-5 h-5" /></button>
            </div>
            <form onSubmit={save} className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm" autoComplete="off">
              {formError && <div className="sm:col-span-2 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg px-3 py-2 text-xs">{formError}</div>}
              <div><label className={labelClass}>Nome do acesso *</label><input required maxLength={80} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputClass} placeholder="Ex.: Portal Empresas" /></div>
              <div><label className={labelClass}>Site</label><input value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} className={inputClass} placeholder="Ex.: empresas.claro.com.br" /></div>
              <div className="sm:col-span-2"><label className={labelClass}>E-mail ou usuário de login *</label><input required maxLength={255} value={form.login} onChange={(e) => setForm({ ...form, login: e.target.value })} className={inputClass} autoComplete="off" /></div>
              <div className="sm:col-span-2">
                <label className={labelClass}>Senha {form.id && editing?.has_password ? '(deixe em branco para manter a atual)' : ''}</label>
                <div className="relative">
                  <input
                    type={showTyped ? 'text' : 'password'}
                    maxLength={500}
                    value={form.password}
                    onChange={(e) => setForm({ ...form, password: e.target.value })}
                    className={`${inputClass} pr-10`}
                    autoComplete="new-password"
                    placeholder={form.id && editing?.has_password ? '••••••••' : ''}
                  />
                  <button type="button" onClick={() => setShowTyped(!showTyped)} className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700" aria-label={showTyped ? 'Esconder senha digitada' : 'Mostrar senha digitada'}>
                    {showTyped ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <p className="text-[11px] text-slate-500 mt-1">Fica guardada criptografada. Só quem tem a permissão "Senhas de fornecedores" consegue ver.</p>
              </div>
              <div><label className={labelClass}>Código por SMS vai para</label><input maxLength={40} value={form.sms_phone} onChange={(e) => setForm({ ...form, sms_phone: e.target.value })} className={inputClass} placeholder="Ex.: (11) 99999-0000" /></div>
              <div className="sm:col-span-2"><label className={labelClass}>Observações</label><textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className={inputClass} placeholder="Ex.: conta principal das linhas móveis" /></div>
              <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setForm(null)} className="px-4 py-2 rounded-lg text-sm font-semibold text-slate-600 hover:bg-slate-100">Cancelar</button>
                <button type="submit" disabled={busy} className="px-4 py-2 rounded-lg text-sm font-semibold bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-60">{busy ? 'Salvando…' : 'Salvar'}</button>
              </div>
            </form>
          </div>
        </div>
      )}
      {dialog}
    </div>
  );
};
