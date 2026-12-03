// Testes do pagamento online (Mercado Pago). O config.js publicado contrata pelo WhatsApp (pagamento.online: false);
// estes testes servem o config.js do disco com pagamento.online: true para o contexto (ou a página) do navegador.
// As rotas da página têm prioridade: um teste que já serve o próprio config.js continua no controle.
const fs = require('fs');
const path = require('path');

const original = fs.readFileSync(path.resolve(__dirname, '../../config.js'), 'utf8');
const CONFIG_ONLINE = original.replace('online: false,', 'online: true,');

module.exports = async function comPagamentoOnline(alvo) {
  await alvo.route('**/config.js*', (r) => r.fulfill({ body: CONFIG_ONLINE, contentType: 'application/javascript' }));
};
module.exports.CONFIG_ONLINE = CONFIG_ONLINE;
