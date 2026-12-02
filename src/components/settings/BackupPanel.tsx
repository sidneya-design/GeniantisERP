import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, DatabaseBackup, Download, FileUp, History, Loader2, ShieldCheck, Upload } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { supabase } from '../../lib/supabase';
import { BackupFile, BackupRun, BackupService, BackupSummary, NOT_RESTORED, summarize } from '../../services/backupService';

const inputCls = 'w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-hidden focus:ring-2 focus:ring-blue-600';
const labelCls = 'block text-xs font-semibold text-slate-700 uppercase mb-1';
const MIN_PASS = 12;
const fmt = (iso: string) => new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
const daysSince = (iso: string) => Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);

type Msg = { ok: boolean; text: string } | null;

/** Configurações › Cópia de segurança (só Admin): criar e baixar, testar e restaurar */
export const BackupPanel: React.FC = () => {
  const { profile } = useAuth();
  const [history, setHistory] = useState<BackupRun[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<Msg>(null);

  // Criar
  const [pass, setPass] = useState('');
  const [pass2, setPass2] = useState('');
  const [noted, setNoted] = useState(false);

  // Restaurar
  const [file, setFile] = useState<File | null>(null);
  const [filePass, setFilePass] = useState('');
  const [opened, setOpened] = useState<BackupFile | null>(null);
  const [summary, setSummary] = useState<BackupSummary | null>(null);
  const [tested, setTested] = useState<{ table: string; error: string }[] | null>(null);
  const [confirmWord, setConfirmWord] = useState('');
  const [loginPass, setLoginPass] = useState('');
  const [done, setDone] = useState(false);

  const loadHistory = () => BackupService.history().then(setHistory).catch(() => setHistory([]));
  useEffect(() => { loadHistory(); }, []);

  if (profile?.role !== 'admin') return null;

  const lastBackup = history.find((h) => h.kind === 'backup');
  const run = async (label: string, fn: () => Promise<void>) => {
    setMsg(null);
    setBusy(label);
    try { await fn(); } catch (e: any) { setMsg({ ok: false, text: e?.message || 'Algo deu errado.' }); } finally { setBusy(null); loadHistory(); }
  };

  const create = () => run('Preparando…', async () => {
    const s = await BackupService.create(pass, profile.full_name || profile.email, setBusy);
    setPass(''); setPass2(''); setNoted(false);
    setMsg({ ok: true, text: `Cópia baixada: ${s.totalRows.toLocaleString('pt-BR')} registros e ${s.files} arquivo(s). Guarde o arquivo no Google Drive.` });
  });

  const resetRestore = () => { setOpened(null); setSummary(null); setTested(null); setConfirmWord(''); setLoginPass(''); };

  const open = () => run('Abrindo o arquivo…', async () => {
    resetRestore();
    const b = await BackupService.open(file!, filePass);
    setOpened(b);
    setSummary(summarize(b));
  });

  const test = () => run('Testando…', async () => {
    const problems = await BackupService.test(opened!, setBusy);
    setTested(problems);
    setMsg(problems.length
      ? { ok: false, text: `O teste encontrou ${problems.length} problema(s). Veja abaixo — não restaure antes de resolver.` }
      : { ok: true, text: 'Teste concluído: o arquivo serve para restaurar este banco. Nada foi alterado.' });
  });

  const restore = () => run('Conferindo sua senha…', async () => {
    const { error } = await supabase.auth.signInWithPassword({ email: profile.email, password: loginPass });
    if (error) throw new Error('Senha de login incorreta.');
    setBusy('Baixando uma cópia do estado atual (antes de restaurar)…');
    await BackupService.create(filePass, profile.full_name || profile.email, setBusy, 'antes-de-restaurar');
    await BackupService.restore(opened!, setBusy);
    setDone(true);
    resetRestore();
    setFile(null);
    setMsg({ ok: true, text: 'Restauração concluída. Recarregue a página (Cmd+Shift+R) para ver os dados restaurados.' });
  });

  const canCreate = pass.length >= MIN_PASS && pass === pass2 && noted && !busy;
  const canRestore = !!opened && tested !== null && tested.length === 0 && confirmWord === 'RESTAURAR' && loginPass.length > 0 && !busy;

  return (
    <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs space-y-5">
      <div className="flex items-start justify-between gap-3 border-b pb-3 border-slate-100">
        <div>
          <h3 className="font-bold text-slate-800 flex items-center gap-2 text-base"><DatabaseBackup className="w-5 h-5 text-emerald-600" /> Cópia de segurança</h3>
          <p className="text-xs text-slate-500 mt-1">
            Baixa todos os dados e arquivos do ERP num arquivo trancado com senha. Guarde no Google Drive. O Supabase também guarda os últimos 7 dias por conta própria.
          </p>
        </div>
        {lastBackup && (
          <span className={`shrink-0 text-xs font-semibold px-2.5 py-1 rounded-full border ${daysSince(lastBackup.created_at) > 7 ? 'bg-amber-50 text-amber-700 border-amber-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200'}`}>
            Última: {fmt(lastBackup.created_at)}{daysSince(lastBackup.created_at) > 7 ? ' — faça uma nova' : ''}
          </span>
        )}
      </div>

      {msg && (
        <div className={`px-4 py-3 rounded-xl text-sm flex items-start gap-2 border ${msg.ok ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-700'}`}>
          {msg.ok ? <CheckCircle2 className="w-5 h-5 shrink-0" /> : <AlertTriangle className="w-5 h-5 shrink-0" />}<span>{msg.text}</span>
        </div>
      )}
      {busy && <div className="text-sm text-slate-600 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> {busy} <span className="text-xs text-slate-400">(não feche esta página)</span></div>}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Criar */}
        <div className="space-y-3">
          <h4 className="text-sm font-bold text-slate-800 flex items-center gap-2"><Download className="w-4 h-4 text-blue-600" /> Criar e baixar</h4>
          <div><label className={labelCls}>Senha do backup (mín. {MIN_PASS} caracteres)</label><input type="password" autoComplete="new-password" value={pass} onChange={(e) => setPass(e.target.value)} className={inputCls} /></div>
          <div><label className={labelCls}>Repita a senha</label><input type="password" autoComplete="new-password" value={pass2} onChange={(e) => setPass2(e.target.value)} className={inputCls} />
            {pass2 && pass !== pass2 && <p className="text-[11px] text-rose-600 mt-1">As senhas não são iguais.</p>}</div>
          <label className="flex items-start gap-2 text-xs text-slate-600 cursor-pointer">
            <input type="checkbox" checked={noted} onChange={(e) => setNoted(e.target.checked)} className="mt-0.5 rounded" />
            Anotei esta senha num lugar seguro. Sem ela, o arquivo não abre — nem o ERP consegue recuperar.
          </label>
          <button type="button" disabled={!canCreate} onClick={create} className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-lg text-sm font-semibold"><Download className="w-4 h-4" /> Criar e baixar cópia</button>
        </div>

        {/* Restaurar */}
        <div className="space-y-3">
          <h4 className="text-sm font-bold text-slate-800 flex items-center gap-2"><Upload className="w-4 h-4 text-rose-600" /> Restaurar</h4>
          <div><label className={labelCls}>Arquivo da cópia (.gntbk)</label>
            <input type="file" accept=".gntbk" onChange={(e) => { setFile(e.target.files?.[0] || null); resetRestore(); setDone(false); }} className="block w-full text-sm text-slate-600 file:mr-3 file:px-3 file:py-1.5 file:rounded-lg file:border-0 file:bg-slate-100 file:text-slate-700 file:font-semibold" /></div>
          <div><label className={labelCls}>Senha do backup</label><input type="password" autoComplete="off" value={filePass} onChange={(e) => setFilePass(e.target.value)} className={inputCls} /></div>
          <button type="button" disabled={!file || !filePass || !!busy} onClick={open} className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-700 rounded-lg text-sm font-semibold"><FileUp className="w-4 h-4" /> Abrir arquivo</button>

          {summary && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs space-y-2">
              <p className="text-slate-700">Cópia de <strong>{fmt(summary.created_at)}</strong>, feita por <strong>{summary.created_by}</strong>.</p>
              <p className="text-slate-600">{summary.totalRows.toLocaleString('pt-BR')} registros em {summary.tables.length} tabelas · {summary.files} arquivo(s) · {summary.vault} senha(s) de fornecedor.</p>
              <details><summary className="cursor-pointer text-slate-500">Ver tabelas</summary>
                <ul className="mt-1 columns-2 text-slate-500">{summary.tables.map((t) => <li key={t.name}>{t.name}: {t.rows}{NOT_RESTORED.includes(t.name) ? ' (não restaura)' : ''}</li>)}</ul>
              </details>
              <button type="button" disabled={!!busy} onClick={test} className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-50 text-slate-700 rounded-lg text-xs font-semibold"><ShieldCheck className="w-4 h-4" /> Testar (não muda nada)</button>
              {tested && tested.length > 0 && <ul className="text-rose-700 list-disc pl-4">{tested.map((p) => <li key={p.table}><strong>{p.table}</strong>: {p.error}</li>)}</ul>}
            </div>
          )}

          {summary && tested && tested.length === 0 && (
            <div className="border border-rose-200 bg-rose-50/60 rounded-xl p-3 space-y-2 text-xs">
              <p className="text-rose-800 font-semibold flex items-center gap-1.5"><AlertTriangle className="w-4 h-4" /> Restaurar troca os dados atuais pelos desta cópia.</p>
              <p className="text-rose-700">Tudo o que foi feito depois de {fmt(summary.created_at)} será perdido. Antes, o ERP baixa automaticamente uma cópia do estado atual (com a mesma senha). Os Logs e os logins não mudam.</p>
              <div><label className={labelCls}>Digite RESTAURAR</label><input value={confirmWord} onChange={(e) => setConfirmWord(e.target.value)} className={inputCls} /></div>
              <div><label className={labelCls}>Sua senha de login</label><input type="password" autoComplete="current-password" value={loginPass} onChange={(e) => setLoginPass(e.target.value)} className={inputCls} /></div>
              <button type="button" disabled={!canRestore} onClick={restore} className="inline-flex items-center gap-1.5 px-4 py-2 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white rounded-lg text-sm font-semibold"><Upload className="w-4 h-4" /> Restaurar agora</button>
            </div>
          )}
          {done && <p className="text-xs text-emerald-700">Pronto. Recarregue a página para ver os dados restaurados.</p>}
        </div>
      </div>

      {history.length > 0 && (
        <div className="border-t border-slate-100 pt-3">
          <h4 className="text-xs font-semibold text-slate-500 uppercase mb-2 flex items-center gap-1.5"><History className="w-3.5 h-3.5" /> Histórico</h4>
          <ul className="text-xs text-slate-600 space-y-1">
            {history.map((h) => (
              <li key={h.id}>{fmt(h.created_at)} · {h.kind === 'backup' ? 'Cópia criada' : h.status === 'concluido' ? 'Restauração concluída' : h.status === 'falhou' ? 'Restauração falhou' : 'Restauração em andamento'}{h.author ? ` · ${h.author}` : ''}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};
