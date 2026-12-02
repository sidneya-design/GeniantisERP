import { supabase } from '../lib/supabase';
import { decryptBackup, encryptBackup, fromBase64, toBase64 } from '../lib/backupCrypto';

/** Conteúdo do arquivo de cópia de segurança (versão 1) */
export interface BackupFile {
  format: 'geniantis-backup';
  version: 1;
  created_at: string;
  created_by: string;
  tables: Record<string, Record<string, unknown>[]>;
  vault: { id: string; senha: string }[];
  files: { bucket: string; path: string; type: string; data: string }[];
}

export interface BackupSummary {
  created_at: string;
  created_by: string;
  tables: { name: string; rows: number }[];
  totalRows: number;
  files: number;
  vault: number;
}

export interface BackupRun {
  id: string;
  kind: 'backup' | 'restore';
  status: string;
  created_at: string;
  details: Record<string, unknown> | null;
  author: string | null;
}

type Progress = (text: string) => void;

const PAGE = 1000;
const CHUNK = 500;
/** Tabelas que não são restauradas (ficam como estão) */
export const NOT_RESTORED = ['audit_logs'];

function fail(error: { message: string; code?: string } | null): never {
  const msg = error?.message || '';
  if (error?.code === 'PGRST202' || /Could not find the function|schema cache/i.test(msg)) {
    throw new Error('A cópia de segurança ainda não está instalada no banco. Rode a migration 20261202000081_backup_restore.sql.');
  }
  throw new Error(msg || 'Erro desconhecido.');
}

const download = (blob: Blob, name: string) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
};

export const summarize = (b: BackupFile): BackupSummary => {
  const tables = Object.entries(b.tables).map(([name, rows]) => ({ name, rows: rows.length })).sort((x, y) => x.name.localeCompare(y.name));
  return {
    created_at: b.created_at,
    created_by: b.created_by,
    tables,
    totalRows: tables.reduce((n, t) => n + t.rows, 0),
    files: b.files.length,
    vault: b.vault.length,
  };
};

export const BackupService = {
  async history(): Promise<BackupRun[]> {
    const { data, error } = await supabase
      .from('backup_runs')
      .select('id, kind, status, created_at, details, created_by')
      .order('created_at', { ascending: false })
      .limit(10);
    if (error) {
      if (/backup_runs/.test(error.message)) return [];
      fail(error);
    }
    const ids = [...new Set((data || []).map((r: any) => r.created_by).filter(Boolean))];
    const names = new Map<string, string>();
    if (ids.length) {
      const { data: people } = await supabase.from('profiles').select('id, full_name').in('id', ids);
      for (const p of people || []) names.set(p.id, p.full_name);
    }
    return (data || []).map((r: any) => ({ ...r, author: names.get(r.created_by) || null }));
  },

  /** Lê tudo, criptografa com a senha e baixa o arquivo. Devolve o resumo. */
  async create(passphrase: string, authorName: string, onProgress: Progress, fileLabel = 'backup'): Promise<BackupSummary> {
    const { data: list, error } = await supabase.rpc('backup_tables');
    if (error) fail(error);

    const tables: BackupFile['tables'] = {};
    for (const t of (list || []) as { name: string }[]) {
      onProgress(`Lendo ${t.name}…`);
      const rows: Record<string, unknown>[] = [];
      for (let offset = 0; ; offset += PAGE) {
        const { data, error: e } = await supabase.rpc('backup_export_table', { p_table: t.name, p_offset: offset, p_limit: PAGE });
        if (e) fail(e);
        const page = (data || []) as Record<string, unknown>[];
        rows.push(...page);
        if (page.length < PAGE) break;
      }
      tables[t.name] = rows;
    }

    onProgress('Lendo as senhas dos fornecedores…');
    const { data: vault, error: ve } = await supabase.rpc('backup_export_vault');
    if (ve) fail(ve);

    onProgress('Lendo a lista de arquivos…');
    const { data: objects, error: se } = await supabase.rpc('backup_storage_list');
    if (se) fail(se);
    const files: BackupFile['files'] = [];
    const all = (objects || []) as { bucket: string; path: string; mimetype: string | null }[];
    for (let i = 0; i < all.length; i++) {
      const o = all[i];
      onProgress(`Baixando arquivos (${i + 1} de ${all.length})…`);
      let blob: Blob | null = null;
      if (o.bucket === 'avatars') {
        const res = await fetch(supabase.storage.from('avatars').getPublicUrl(o.path).data.publicUrl);
        if (res.ok) blob = await res.blob();
      } else {
        const { data } = await supabase.storage.from(o.bucket).download(o.path);
        blob = data;
      }
      if (!blob) throw new Error(`Não foi possível baixar um arquivo do bucket ${o.bucket}.`);
      files.push({ bucket: o.bucket, path: o.path, type: o.mimetype || blob.type || 'application/octet-stream', data: await toBase64(blob) });
    }

    const backup: BackupFile = {
      format: 'geniantis-backup',
      version: 1,
      created_at: new Date().toISOString(),
      created_by: authorName,
      tables,
      vault: (vault || []) as BackupFile['vault'],
      files,
    };
    onProgress('Criptografando…');
    const blob = await encryptBackup(backup, passphrase);
    const stamp = new Date().toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' }).slice(0, 16).replace(/[: ]/g, '-');
    download(blob, `geniantis-${fileLabel}-${stamp}.gntbk`);

    const summary = summarize(backup);
    await supabase.rpc('backup_register', {
      p_details: { tabelas: summary.tables.length, linhas: summary.totalRows, arquivos: summary.files, senhas: summary.vault, tamanho_bytes: blob.size, tipo: fileLabel },
    });
    return summary;
  },

  async open(file: File, passphrase: string): Promise<BackupFile> {
    const b = await decryptBackup<BackupFile>(file, passphrase);
    if (b?.format !== 'geniantis-backup' || b.version !== 1) throw new Error('Versão de cópia de segurança desconhecida.');
    return b;
  },

  /**
   * Ensaio: troca cada tabela e desfaz em seguida (nada muda). Confere se o arquivo serve para este banco.
   * Devolve as tabelas com problema (vazio = tudo certo).
   */
  async test(b: BackupFile, onProgress: Progress): Promise<{ table: string; error: string }[]> {
    const problems: { table: string; error: string }[] = [];
    const current = new Set((((await supabase.rpc('backup_tables')).data || []) as { name: string }[]).map((t) => t.name));
    for (const [table, rows] of Object.entries(b.tables)) {
      if (NOT_RESTORED.includes(table)) continue;
      if (!current.has(table)) { problems.push({ table, error: 'não existe mais neste banco' }); continue; }
      onProgress(`Testando ${table}…`);
      for (let i = 0; i < Math.max(rows.length, 1); i += CHUNK) {
        const { error } = await supabase.rpc('backup_restore_table', {
          p_session: null, p_table: table, p_rows: rows.slice(i, i + CHUNK), p_wipe: true, p_dry: true,
        });
        if (error && error.code !== 'GNT01') { problems.push({ table, error: error.message }); break; }
      }
    }
    return problems;
  },

  /** Restauração de verdade (depois da cópia do estado atual) */
  async restore(b: BackupFile, onProgress: Progress): Promise<void> {
    const summary = summarize(b);
    const { data: session, error } = await supabase.rpc('backup_restore_start', {
      p_confirm: 'RESTAURAR',
      p_details: { backup_de: b.created_at, backup_por: b.created_by, linhas: summary.totalRows, arquivos: summary.files },
    });
    if (error) fail(error);
    let ok = false;
    try {
      for (const [table, rows] of Object.entries(b.tables)) {
        if (NOT_RESTORED.includes(table)) continue;
        onProgress(`Restaurando ${table}…`);
        for (let i = 0; i < Math.max(rows.length, 1); i += CHUNK) {
          const { error: e } = await supabase.rpc('backup_restore_table', {
            p_session: session, p_table: table, p_rows: rows.slice(i, i + CHUNK), p_wipe: i === 0, p_dry: false,
          });
          if (e) throw new Error(`${table}: ${e.message}`);
        }
      }
      onProgress('Devolvendo as senhas dos fornecedores…');
      for (let i = 0; i < b.vault.length; i += CHUNK) {
        const { error: e } = await supabase.rpc('backup_restore_vault', { p_session: session, p_rows: b.vault.slice(i, i + CHUNK) });
        if (e) throw new Error(`senhas: ${e.message}`);
      }
      onProgress('Conferindo os arquivos…');
      const { data: objects } = await supabase.rpc('backup_storage_list');
      const existing = new Set(((objects || []) as { bucket: string; path: string }[]).map((o) => `${o.bucket}/${o.path}`));
      const missing = b.files.filter((f) => !existing.has(`${f.bucket}/${f.path}`));
      for (let i = 0; i < missing.length; i++) {
        const f = missing[i];
        onProgress(`Devolvendo arquivos que faltavam (${i + 1} de ${missing.length})…`);
        const { error: e } = await supabase.storage.from(f.bucket).upload(f.path, fromBase64(f.data, f.type), { contentType: f.type, upsert: false });
        if (e && !/exists|Duplicate/i.test(e.message)) throw new Error(`arquivo do bucket ${f.bucket}: ${e.message}`);
      }
      ok = true;
    } finally {
      await supabase.rpc('backup_restore_finish', { p_session: session, p_ok: ok, p_details: { concluida_em: new Date().toISOString() } });
    }
  },
};
