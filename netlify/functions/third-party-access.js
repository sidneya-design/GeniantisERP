// Término do acesso de terceiros (agendado no netlify.toml, todo dia às 7h30).
// Desativa os usuários de terceiros com acesso vencido e avisa o responsável interno.
// Função agendada: não lê corpo nem parâmetros da requisição.

const { processarAcessoTerceiros } = require('./utils/erpEmail');

exports.handler = async () => {
  try {
    const res = await processarAcessoTerceiros();
    console.log('[Terceiros] Acesso:', JSON.stringify(res));
    return { statusCode: 200, body: JSON.stringify(res) };
  } catch (err) {
    console.error('[Terceiros] Falha:', err.message);
    return { statusCode: 500, body: JSON.stringify({ error: 'Falha ao processar o acesso de terceiros.' }) };
  }
};
