/** Troca a mensagem técnica de bloqueio do banco (RLS) por uma frase para o usuário */
export function friendlyDbMessage(message: string | undefined | null): string {
  const msg = message || 'Erro desconhecido.';
  if (/row-level security|permission denied/i.test(msg)) {
    return 'Você não tem permissão para esta ação ou para este departamento.';
  }
  return msg;
}
