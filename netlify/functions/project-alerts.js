// Alertas de vencimento das atividades dos projetos (agendado no netlify.toml, todo dia às 8h15).
// Avisa no sino e por e-mail o responsável pela atividade e os Gerentes do projeto.
// Função agendada: não atende chamadas pela internet com dados (não lê corpo nem parâmetros).

const { processarAlertasProjetos } = require('./utils/erpEmail');

exports.handler = async () => {
  try {
    const res = await processarAlertasProjetos();
    console.log('[Projetos] Alertas de prazo:', JSON.stringify(res));
    return { statusCode: 200, body: JSON.stringify(res) };
  } catch (err) {
    console.error('[Projetos] Falha nos alertas de prazo:', err.message);
    return { statusCode: 500, body: JSON.stringify({ error: 'Falha ao processar os alertas.' }) };
  }
};
