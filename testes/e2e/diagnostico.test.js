// Uso: veja testes/README.md (servidor Supabase falso + Postgres local, como o chat.test.js)
// "Diagnóstico grátis" (item 17 do MELHORIAS.md): formulário curto que abre o chat e envia o pedido pelas RPCs do chat;
// sem chat, usa o WhatsApp do dono; sem nenhum dos dois, fica oculto.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const SITE = process.env.SITE || 'http://localhost:8080/';
const API = 'http://localhost:54321';
const ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoiYW5vbiIsImlzcyI6InRlc3RlIn0.assinatura';
const AXE = require.resolve('axe-core/axe.min.js');
const RAIZ = path.resolve(__dirname, '../..');
const original = fs.readFileSync(RAIZ + '/config.js', 'utf8');
const comSupabase = (cfg, url, chave) => cfg.replace(/(supabase:\s*\{\s*url:\s*)'[^']*'/, `$1'${url}'`).replace(/(anonKey:\s*)'[^']*'/, `$1'${chave}'`);
const configTeste = comSupabase(original, API, ANON)
  .replace("{ dias: [1, 2, 3, 4, 5], inicio: '09:00', fim: '18:00' },", "{ dias: [0, 1, 2, 3, 4, 5, 6], inicio: '00:00', fim: '23:59' },");
const configSoZap = comSupabase(original, '', '').replace("whatsapp: '', // [PROVISÓRIO]", "whatsapp: '5511999999999', //");
const configNada = comSupabase(original, '', '');
if (!configTeste.includes(API) || !configSoZap.includes('5511999999999')) throw new Error('substituição do config falhou');

const psql = (sql) => execSync(process.env.PSQL || `psql -At -d ${process.env.BANCO || 'pbr_e2e'}`, { input: sql }).toString().trim();
let falhas = 0;
function ok(cond, msg) { if (cond) console.log('  ✔ ' + msg); else { falhas++; console.log('  ✘ ' + msg); } }

async function abrir(browser, cfg, opcoes = {}) {
  const ctx = await browser.newContext(Object.assign({ viewport: { width: 1280, height: 800 } }, opcoes));
  const p = await ctx.newPage();
  p.erros = [];
  p.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') p.erros.push(m.text()); });
  p.on('pageerror', (e) => p.erros.push('pageerror: ' + e.message));
  await p.addInitScript(() => { try { sessionStorage.setItem('pbr_abertura_vista', '1'); } catch (e) { /* */ } window.__abertos = []; window.open = (u) => { window.__abertos.push(u); return null; }; });
  await p.route('**/__axe.min.js', (r) => r.fulfill({ path: AXE, contentType: 'application/javascript' }));
  await p.route('**/config.js', (r) => r.fulfill({ body: cfg, contentType: 'application/javascript' }));
  await p.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.118.0/dist/umd/supabase.js', (r) => r.fulfill({
    path: require.resolve('@supabase/supabase-js/dist/umd/supabase.js'), contentType: 'application/javascript', headers: { 'Access-Control-Allow-Origin': '*' }
  }));
  await p.goto(SITE, { waitUntil: 'networkidle' });
  return p;
}

(async () => {
  psql("truncate public.mensagens, public.conversas cascade; delete from realtime.enviados;");
  const browser = await chromium.launch();

  console.log('\n[1] Seção e validação');
  const p = await abrir(browser, configTeste);
  ok(await p.locator('#diagnostico').isVisible(), 'seção visível com o chat configurado');
  const ops = await p.$$eval('[data-diagnostico-objetivos] option', (os) => os.map((o) => o.value).filter(Boolean));
  ok(ops.join('|') === (await p.evaluate(() => PBR_CONFIG.diagnostico.objetivos.join('|'))) && (await p.textContent('[data-diagnostico-texto]')).length > 20, 'texto e objetivos vindos do config.js');
  const norm = await p.evaluate(() => ['@Loja.x', 'loja_1', 'instagram.com/loja/', 'https://www.instagram.com/loja?igsh=abc', 'www.minhaloja.com.br', 'https://minhaloja.com.br/sobre', 'minha loja', ''].map(PBRDiagnostico.normalizarPerfil));
  ok(norm.join(',') === '@Loja.x,@loja_1,@loja,@loja,www.minhaloja.com.br,minhaloja.com.br/sobre,,', 'normaliza @, link do Instagram e site: ' + norm.join(', '));
  await p.locator('#diagnostico').scrollIntoViewIfNeeded();
  await p.click('[data-diagnostico-enviar]');
  ok(await p.getAttribute('#diag-instagram', 'aria-invalid') === 'true' && await p.getAttribute('#diag-objetivo', 'aria-invalid') === 'true', 'vazio: erros no Instagram e no objetivo');
  ok(await p.evaluate(() => document.activeElement.id) === 'diag-instagram', 'foco no primeiro campo com erro');
  await p.fill('#diag-instagram', 'minha loja');
  await p.selectOption('#diag-objetivo', { index: 1 });
  await p.fill('#diag-whatsapp', '123');
  await p.click('[data-diagnostico-enviar]');
  ok((await p.textContent('#diag-instagram-erro')).includes('@') && (await p.textContent('#diag-whatsapp-erro')).includes('DDD'), 'Instagram inválido e WhatsApp incompleto explicados');
  ok(psql('select count(*) from public.conversas') === '0', 'nada é enviado com erro');

  console.log('\n[2] Envio pelo chat');
  await p.fill('#diag-instagram', 'instagram.com/docesdamaria');
  await p.fill('#diag-nome', 'Maria Teste');
  await p.fill('#diag-whatsapp', '(11) 98888-7777');
  await p.click('[data-diagnostico-enviar]');
  await p.waitForSelector('[data-diagnostico-status]:not(:empty)');
  ok(await p.locator('#chat-painel').isVisible(), 'o chat abre');
  const bolha = await p.textContent('.chat__bolha--visitante .chat__bolha-texto');
  const esperado = 'Olá! Quero o diagnóstico grátis.\nInstagram/site: @docesdamaria\nObjetivo: ' + ops[0];
  ok(bolha === esperado, 'mensagem no chat: ' + JSON.stringify(bolha));
  ok(psql("select nome || '|' || whatsapp from public.conversas") === 'Maria Teste|11988887777', 'conversa com nome e WhatsApp (RPC chat_iniciar)');
  ok(psql("select texto from public.mensagens where autor = 'visitante'") === esperado, 'mensagem gravada (RPC chat_enviar)');
  ok((await p.textContent('[data-diagnostico-status]')).startsWith('Pedido enviado!') && await p.inputValue('#diag-instagram') === '', 'confirmação na seção e formulário limpo');

  const sobrepoe = await p.evaluate(() => {
    const a = document.querySelector('[data-diagnostico-form]').getBoundingClientRect(), b = document.querySelector('#chat-painel').getBoundingClientRect();
    return a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom;
  });
  ok(!sobrepoe, '1280px: o chat aberto não cobre o formulário nem a confirmação');
  await p.click('.chat__fechar');
  await p.fill('#diag-instagram', '@docesdamaria');
  await p.selectOption('#diag-objetivo', { index: 2 });
  await p.fill('#diag-whatsapp', '(11) 97777-6666');
  await p.click('[data-diagnostico-enviar]');
  await p.waitForFunction(() => document.querySelectorAll('.chat__bolha--visitante').length === 2);
  ok(psql('select count(*) from public.conversas') === '1' && psql("select texto from public.mensagens where autor = 'visitante' order by criado_em desc limit 1").endsWith('WhatsApp: (11) 97777-6666'),
    'conversa já aberta: segue nela, com o WhatsApp novo no texto');
  ok(p.erros.length === 0, 'console limpo' + (p.erros.length ? ': ' + p.erros.join(' | ') : ''));
  await p.context().close();

  console.log('\n[3] Sem chat');
  {
    const q = await abrir(browser, configSoZap);
    ok(await q.textContent('[data-diagnostico-rotulo]') === 'Pedir pelo WhatsApp', 'só WhatsApp: botão "Pedir pelo WhatsApp"');
    await q.fill('#diag-instagram', '@loja');
    await q.selectOption('#diag-objetivo', { index: 1 });
    await q.click('[data-diagnostico-enviar]');
    const url = await q.evaluate(() => window.__abertos[0] || '');
    ok(url.startsWith('https://wa.me/5511999999999?text=') && decodeURIComponent(url.split('text=')[1]).includes('Instagram/site: @loja'), 'abre o WhatsApp com o pedido escrito');
    await q.context().close();
    const r = await abrir(browser, configNada);
    ok(await r.locator('#diagnostico').isHidden(), 'sem chat e sem WhatsApp: seção oculta');
    await r.context().close();
  }

  console.log('\n[4] Larguras, temas e axe');
  for (const w of [320, 375, 768, 1280]) {
    for (const esquema of ['light', 'dark']) {
      const q = await abrir(browser, configTeste, { viewport: { width: w, height: 800 }, colorScheme: esquema, reducedMotion: 'reduce' });
      await q.locator('#diagnostico').scrollIntoViewIfNeeded();
      await q.click('[data-diagnostico-enviar]');
      ok(await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${w}px ${esquema}: sem rolagem horizontal`);
      await q.addScriptTag({ url: new URL('/__axe.min.js', q.url()).href });
      const v = await q.evaluate(async () => (await axe.run('#diagnostico', { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'] })).violations.map((x) => `${x.impact} ${x.id}`));
      ok(v.length === 0, `${w}px ${esquema}: axe sem violações (com erros visíveis)` + (v.length ? ' → ' + v.join(', ') : ''));
      if (process.env.SHOT && w === 375) await q.locator('#diagnostico').screenshot({ path: process.env.SHOT.replace('.png', `-${esquema}.png`) });
      await q.context().close();
    }
  }

  await browser.close();
  console.log(falhas ? `\n${falhas} FALHA(S)` : '\nTODOS OS TESTES DO DIAGNÓSTICO PASSARAM');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
