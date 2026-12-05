// Uso: python3 -m http.server 8080 (na raiz) e, em testes/: node e2e/area-cliente.test.js
// Área do cliente (/painel/): login com Google (PKCE), conta sem acesso, novo produto com fotos ajustadas em 3:4,
// promoções, histórico com "Desfazer", situação da publicação, sessão expirada e o painel como aplicativo
// (tela inicial do celular); 320, 375 e 1280 px + axe.
// A Edge Function painel-site roda de verdade (supabase/functions/_shared/painel-site.ts) dentro do teste,
// com Supabase, GitHub e Resend simulados em memória. Nada sai da máquina.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const SITE = process.env.SITE || 'http://localhost:8080/';
const API = 'http://localhost:54321';
const ANON = 'sb_publishable_chave-publica-de-teste-123';
const AXE = require.resolve('axe-core/axe.min.js');
const SAIDA = __dirname + '/saida';
const RAIZ = path.resolve(__dirname, '../..');
fs.mkdirSync(SAIDA, { recursive: true });

const configTeste = fs.readFileSync(RAIZ + '/config.js', 'utf8')
  .replace(/(supabase:\s*\{\s*url:\s*)'[^']*'/, `$1'${API}'`)
  .replace(/(anonKey:\s*)'[^']*'/, `$1'${ANON}'`);
if (!configTeste.includes(API)) throw new Error('substituição do config falhou');

let falhas = 0;
function ok(cond, msg) { if (cond) console.log('  ✔ ' + msg); else { falhas++; console.log('  ✘ ' + msg); } }

const SITE_ID = '11111111-2222-3333-4444-555555555555';
const SITE_CLIENTE = {
  id: SITE_ID, slug: 'loja', nome: 'Loja da Ana', url: 'https://loja.exemplo', repositorio: 'dono/loja', branch: 'main',
  catalogo: 'dados/produtos.json', pasta_fotos: 'assets/img/produtos', emails_aviso: ['dono@exemplo.com'], papel: 'cliente',
};
const USUARIOS = {
  'tok-ana': { id: 'u-ana', email: 'ana@gmail.com', email_confirmed_at: '2026-12-01T10:00:00Z', app_metadata: { provider: 'google', providers: ['google'] } },
  'tok-intruso': { id: 'u-intruso', email: 'intruso@gmail.com', email_confirmed_at: '2026-12-01T10:00:00Z', app_metadata: { provider: 'google', providers: ['google'] } },
};

// Sessão gravada como o supabase-js grava (storageKey do painel)
function sessao(token) {
  const u = USUARIOS[token];
  const agora = Math.floor(Date.now() / 1000);
  return {
    access_token: token, refresh_token: 'refresh-' + token, token_type: 'bearer', expires_in: 86400, expires_at: agora + 86400,
    user: { id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email, email_confirmed_at: u.email_confirmed_at, app_metadata: u.app_metadata, user_metadata: {}, created_at: '2026-12-01T10:00:00Z' },
  };
}

(async () => {
  const { criarHandlerPainelSite, lerAmbientePainel, dimensoesJpeg } = await import('../../supabase/functions/_shared/painel-site.ts');
  const { CATALOGO, githubFalso } = await import('../funcoes/painel-site-falsos.mjs');

  // ------------------------------------------------------------------ Supabase + GitHub + Resend em memória
  const amb = lerAmbientePainel((n) => ({
    SUPABASE_URL: 'https://projeto.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'eyJ.servico',
    SITE_URL: 'https://bosco-2009.github.io/empresa-jp/', GITHUB_TOKEN_PAINEL: 'github_pat_teste',
    GITHUB_API_URL: 'https://api.github.teste', RESEND_API_KEY: 're_teste', RESEND_API_URL: 'https://api.resend.teste',
  })[n]);
  let github = githubFalso(CATALOGO);
  const estado = { mudancas: [], podeMudar: true, emails: [], pedidos: [], publicadas: new Set(), tokensInvalidos: new Set() };
  let seq = 0;
  const rpcs = {
    painel_sites: (a) => (a.p_email === 'ana@gmail.com' ? [SITE_CLIENTE] : []),
    painel_pode_mudar: () => estado.podeMudar,
    painel_registrar: (a) => {
      const id = 'aaaaaaaa-0000-4000-8000-' + String(++seq).padStart(12, '0');
      estado.mudancas.unshift({ id, autor_papel: a.p_papel, tipo: a.p_tipo, ref: a.p_ref, resumo: a.p_resumo, dados: a.p_dados,
        commit_sha: a.p_commit, desfeita_em: null, criado_em: new Date(Date.now() + seq).toISOString() });
      return id;
    },
    painel_marcar_email: () => null,
    painel_historico: (a) => estado.mudancas.slice(0, a.p_limite),
    painel_mudanca: (a) => estado.mudancas.filter((m) => m.id === a.p_id),
    painel_marcar_desfeita: (a) => {
      const m = estado.mudancas.find((x) => x.id === a.p_id);
      if (!m || m.desfeita_em) return false;
      m.desfeita_em = new Date().toISOString();
      return true;
    },
  };
  const f = async (url, init = {}) => {
    const u = String(url);
    const corpo = init.body ? JSON.parse(init.body) : undefined;
    if (u === 'https://projeto.supabase.co/auth/v1/user') {
      const token = (init.headers.Authorization || '').replace('Bearer ', '');
      const usuario = !estado.tokensInvalidos.has(token) && USUARIOS[token];
      return new Response(JSON.stringify(usuario || { msg: 'invalid JWT' }), { status: usuario ? 200 : 401 });
    }
    if (u.startsWith('https://projeto.supabase.co/rest/v1/rpc/')) {
      return new Response(JSON.stringify(rpcs[u.split('/').pop()](corpo)), { status: 200 });
    }
    if (u === 'https://api.resend.teste/emails') { estado.emails.push(corpo); return new Response('{}', { status: 200 }); }
    if (u.startsWith('https://api.github.teste/')) {
      const caminho = u.slice('https://api.github.teste'.length);
      if (caminho.includes('/actions/runs')) {
        // cada commit gravado aparece como publicação concluída
        github.estado.runs.corpo = { workflow_runs: [...estado.publicadas].map((sha) => ({ head_sha: sha, status: 'completed', conclusion: 'success' })) };
      }
      const [status, dados] = await github.responder(init.method, caminho, corpo);
      if (init.method === 'PATCH' && status === 200) estado.publicadas.add(corpo.sha);
      return new Response(JSON.stringify(dados), { status });
    }
    throw new Error('inesperado: ' + u);
  };
  const handler = criarHandlerPainelSite(amb, f);

  const browser = await chromium.launch();

  async function novaPagina(largura, token, extra = {}) {
    const ctx = await browser.newContext(Object.assign({ viewport: { width: largura, height: 800 }, timezoneId: 'America/Sao_Paulo', locale: 'pt-BR' }, extra.contexto));
    if (extra.script) await ctx.addInitScript(extra.script);
    await ctx.addInitScript(({ chave, valor }) => {
      if (location.port !== '8080' || sessionStorage.getItem('__semeado')) return;
      sessionStorage.setItem('__semeado', '1');
      if (valor) localStorage.setItem(chave, valor);
    }, { chave: 'pbr-area-cliente', valor: token ? JSON.stringify(sessao(token)) : '' });
    const p = await ctx.newPage();
    p.erros = [];
    p.on('console', (m) => { if (m.type() === 'error') p.erros.push(m.text()); });
    p.on('pageerror', (e) => p.erros.push('pageerror: ' + e.message));
    await p.route('**/__axe.min.js', (r) => r.fulfill({ path: AXE, contentType: 'application/javascript' }));
    await p.route('**/config.js*', (r) => r.fulfill({ body: configTeste, contentType: 'application/javascript' }));
    await p.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.118.0/dist/umd/supabase.js', (r) => r.fulfill({
      path: require.resolve('@supabase/supabase-js/dist/umd/supabase.js'), contentType: 'application/javascript',
      headers: { 'Access-Control-Allow-Origin': '*' },
    }));
    await p.route(API + '/auth/v1/logout*', (r) => r.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': SITE.replace(/\/$/, '') } }));
    await p.route(API + '/functions/v1/painel-site', async (r) => {
      const q = r.request();
      const corpo = q.postData();
      if (q.method() === 'POST') estado.pedidos.push(JSON.parse(corpo));
      const resp = await handler(new Request(API + '/functions/v1/painel-site', { method: q.method(), headers: q.headers(), body: q.method() === 'POST' ? corpo : undefined }));
      const cab = {};
      resp.headers.forEach((v, k) => { cab[k] = v; });
      await r.fulfill({ status: resp.status, headers: cab, body: Buffer.from(await resp.arrayBuffer()) });
    });
    return p;
  }

  async function axe(p, rotulo) {
    await p.mouse.move(0, 0); // sem hover no meio da transição de cor
    await p.waitForTimeout(250);
    await p.addScriptTag({ url: new URL('/__axe.min.js', p.url()).href });
    const v = await p.evaluate(async () => (await axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'] }))
      .violations.filter((x) => x.impact === 'serious' || x.impact === 'critical')
      .map((x) => `${x.impact} ${x.id}: ${x.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`));
    ok(v.length === 0, `axe sem violações sérias (${rotulo})` + (v.length ? ' -> ' + v.join('; ') : ''));
  }
  const semRolagemLateral = (p) => p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const texto = (p, s) => p.$eval(s, (e) => e.textContent.replace(/\s+/g, ' ').trim());
  const visivel = (p, s) => p.$eval(s, (e) => !!(e.offsetWidth || e.offsetHeight) && !e.closest('[hidden]')).catch(() => false);

  // Foto JPEG de verdade, desenhada no navegador (paisagem ou retrato)
  async function fotoJpeg(p, largura, altura, nome) {
    const b64 = await p.evaluate(([w, h]) => {
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const x = c.getContext('2d');
      const g = x.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, '#d63384'); g.addColorStop(1, '#f2c94c');
      x.fillStyle = g; x.fillRect(0, 0, w, h);
      x.fillStyle = '#0b1630'; x.beginPath(); x.arc(w / 2, h / 2, Math.min(w, h) / 4, 0, Math.PI * 2); x.fill();
      return c.toDataURL('image/jpeg', 0.9).split(',')[1];
    }, [largura, altura]);
    return { name: nome, mimeType: 'image/jpeg', buffer: Buffer.from(b64, 'base64') };
  }

  try {
    // ---------------------------------------------------------------- 1. login com Google
    console.log('1. Login com Google (PKCE) e volta com erro');
    let p = await novaPagina(375, null);
    await p.goto(SITE + 'painel/', { waitUntil: 'networkidle' });
    ok(await visivel(p, '[data-tela="login"]'), 'sem sessão: tela de login');
    await axe(p, 'login 375');
    await p.screenshot({ path: SAIDA + '/area-cliente-login-375.png' });
    let autorizar = null;
    await p.route(API + '/auth/v1/authorize*', (r) => { autorizar = new URL(r.request().url()); r.fulfill({ body: 'google', contentType: 'text/plain' }); });
    await p.click('[data-entrar-google]');
    await p.waitForURL(/auth\/v1\/authorize/);
    ok(autorizar && autorizar.searchParams.get('provider') === 'google', 'vai para o Google pelo Supabase Auth');
    ok(autorizar && autorizar.searchParams.get('redirect_to') === SITE + 'painel/', 'volta para /painel/');
    ok(autorizar && /s256/i.test(autorizar.searchParams.get('code_challenge_method') || '') && autorizar.searchParams.get('code_challenge'), 'PKCE (code_challenge S256)');
    ok(autorizar && autorizar.searchParams.get('prompt') === 'select_account', 'Google pergunta qual conta usar');

    await p.goto(SITE + 'painel/?error=access_denied&error_description=%3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E', { waitUntil: 'networkidle' });
    ok(await visivel(p, '[data-erro-login]'), 'volta com erro: mostra aviso');
    ok(!(await texto(p, '[data-erro-login]')).includes('img'), 'aviso fixo: nada do texto da URL vai para a tela');
    ok(!p.url().includes('error'), 'limpa a URL');
    await p.context().close();

    // ---------------------------------------------------------------- 2. conta sem acesso
    console.log('2. Conta Google sem acesso');
    p = await novaPagina(320, 'tok-intruso');
    await p.goto(SITE + 'painel/', { waitUntil: 'networkidle' });
    await p.waitForSelector('[data-tela="sem-acesso"]:not([hidden])');
    ok((await texto(p, '[data-email-negado]')) === 'intruso@gmail.com', 'mostra qual conta entrou');
    await axe(p, 'sem acesso 320');
    await p.click('[data-tela="sem-acesso"] [data-sair]');
    await p.waitForSelector('[data-tela="login"]:not([hidden])');
    ok(await p.evaluate(() => !localStorage.getItem('pbr-area-cliente')), '"Entrar com outra conta" apaga a sessão');
    await p.context().close();

    // ---------------------------------------------------------------- 3. novo produto
    console.log('3. Novo produto com fotos ajustadas');
    p = await novaPagina(375, 'tok-ana');
    await p.goto(SITE + 'painel/', { waitUntil: 'networkidle' });
    await p.waitForSelector('[data-tela="painel"]:not([hidden])');
    ok((await texto(p, '[data-site-nome]')) === 'Loja da Ana', 'abre o site da conta');
    ok((await p.getAttribute('[data-site-link]', 'href')) === 'https://loja.exemplo', 'link "Ver o site"');
    ok((await p.$$eval('[data-categorias] option', (o) => o.map((x) => x.textContent))).join('|') === 'Escolha|Vestidos|Moda praia|Bolsas', 'categorias do catálogo');
    ok(await p.evaluate(() => document.querySelector('[data-email]').textContent === 'ana@gmail.com'), 'e-mail no topo');
    await axe(p, 'novo produto vazio 375');

    // enviar vazio: erros por campo e foco no primeiro
    await p.click('[data-publicar-produto]');
    ok(await visivel(p, '[data-erro-campo="fotos"]'), 'sem foto: erro nas fotos');
    ok(await visivel(p, '[data-erro-campo="nome"]') && await visivel(p, '[data-erro-campo="preco"]'), 'erros de nome e preço');
    ok(await p.evaluate(() => document.activeElement && document.activeElement.hasAttribute('data-fotos-entrada')), 'foco vai para o primeiro campo com erro');
    ok(estado.pedidos.filter((x) => x.acao === 'adicionar').length === 0, 'nada é enviado com erro');

    // foto 1: paisagem grande -> ajusta, gira e usa
    await p.setInputFiles('[data-fotos-entrada]', [await fotoJpeg(p, 1600, 1200, 'paisagem.jpg'), await fotoJpeg(p, 450, 600, 'pequena.jpg')]);
    await p.waitForSelector('[data-recorte][open]');
    ok((await texto(p, '[data-recorte-contagem]')) === '(1 de 2)', 'ajusta uma foto de cada vez (1 de 2)');
    ok(await p.evaluate(() => document.activeElement && document.activeElement.hasAttribute('data-recorte-tela')), 'foco na área da foto');
    const tela = await p.$('[data-recorte-tela]');
    const caixa = await tela.boundingBox();
    ok(Math.abs(caixa.width / caixa.height - 0.75) < 0.02, 'área de recorte em 3:4');
    await axe(p, 'ajuste da foto 375');
    await p.screenshot({ path: SAIDA + '/area-cliente-recorte-375.png' });
    const zoomAntes = Number(await p.inputValue('[data-recorte-zoom]'));
    await p.keyboard.press('+');
    await p.keyboard.press('ArrowLeft');
    const zoomDepois = Number(await p.inputValue('[data-recorte-zoom]'));
    ok(zoomDepois > zoomAntes, 'tecla + aproxima (o controle de zoom acompanha)');
    await p.mouse.move(caixa.x + caixa.width / 2, caixa.y + caixa.height / 2);
    await p.mouse.down();
    await p.mouse.move(caixa.x + caixa.width / 2 + 40, caixa.y + caixa.height / 2 + 10, { steps: 4 });
    await p.mouse.up();
    await p.click('[data-recorte-girar]');
    ok(await p.$eval('[data-recorte-aviso]', (e) => e.hidden), 'foto grande: sem aviso de nitidez');
    await p.click('[data-recorte-usar]');
    // foto 2: pequena -> aviso de nitidez
    await p.waitForFunction(() => document.querySelector('[data-recorte-contagem]').textContent === '(2 de 2)');
    ok(!(await p.$eval('[data-recorte-aviso]', (e) => e.hidden)), 'foto pequena: avisa que pode ficar sem nitidez');
    await p.click('[data-recorte-usar]');
    await p.waitForFunction(() => !document.querySelector('[data-recorte]').open);
    ok((await p.$$('[data-fotos] li')).length === 2, 'duas fotos escolhidas');
    ok((await texto(p, '[data-fotos] li:first-child .pnl-foto__selo')) === 'Vitrine', 'a primeira é a da vitrine');
    ok(await p.evaluate(() => document.activeElement && document.activeElement.hasAttribute('data-fotos-entrada')), 'foco volta para "Escolher mais fotos"');
    const miniaturas = await p.$$eval('[data-fotos] img', (i) => i.map((x) => x.src.slice(0, 23)));
    ok(miniaturas.every((s) => s === 'data:image/jpeg;base64,'), 'miniaturas em data: (CSP sem blob:)');

    // reordenar: a foto 2 passa para antes e vira a da vitrine
    const srcAntes = await p.$$eval('[data-fotos] img', (i) => i.map((x) => x.src));
    await p.click('[data-fotos] li:nth-child(2) [data-foto-antes]');
    const srcDepois = await p.$$eval('[data-fotos] img', (i) => i.map((x) => x.src));
    ok(srcDepois[0] === srcAntes[1] && srcDepois[1] === srcAntes[0], 'reordena as fotos');
    // reajustar a primeira e cancelar não muda nada
    await p.click('[data-fotos] li:first-child [data-foto-ajustar]');
    await p.waitForSelector('[data-recorte][open]');
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => !document.querySelector('[data-recorte]').open);
    ok((await p.$$eval('[data-fotos] img', (i) => i.map((x) => x.src)))[0] === srcDepois[0], 'Esc cancela o ajuste sem mudar a foto');

    await p.fill('#produto-nome', 'Biquíni cortininha');
    await p.selectOption('#produto-categoria', 'praia');
    await p.fill('#produto-preco', '89,90');
    await p.fill('#produto-promocao', '99');
    await p.fill('#produto-descricao', 'Biquíni cortininha com bojo removível e amarração lateral.');
    await p.check('[data-tamanho][value="M"]');
    await p.check('[data-tamanho][value="G"]');
    await p.fill('[data-outros-tamanhos]', '48');
    await p.click('[data-adicionar-cor]');
    await p.fill('[data-cores] li:nth-child(1) input', 'Preto');
    await p.selectOption('[data-cores] li:nth-child(1) select', { label: 'Foto 2' });
    await p.click('[data-adicionar-cor]');
    await p.fill('[data-cores] li:nth-child(2) input', 'Pink');
    await p.selectOption('[data-cores] li:nth-child(2) select', { label: 'Foto 1' });
    await p.click('[data-publicar-produto]');
    ok((await texto(p, '[data-erro-campo="promocao"]')).includes('menor'), 'promoção maior que o preço: erro');
    await p.fill('#produto-promocao', '79,90');
    ok(await semRolagemLateral(p), 'formulário preenchido sem rolagem lateral (375)');
    await axe(p, 'novo produto preenchido 375');
    await p.screenshot({ path: SAIDA + '/area-cliente-novo-375.png', fullPage: true });
    await p.click('[data-publicar-produto]');
    await p.waitForSelector('[data-publicacao]:not([hidden])');
    ok((await texto(p, '[data-publicacao-texto]')).startsWith('Gravado: Novo produto BM-26: Biquíni cortininha'), 'avisa que gravou e está publicando');
    ok(await p.evaluate(() => document.activeElement && document.activeElement.hasAttribute('data-publicacao')), 'foco no aviso da publicação');

    const pedido = estado.pedidos.filter((x) => x.acao === 'adicionar').pop();
    ok(pedido.site === SITE_ID && pedido.fotos.length === 2, 'envia o site e as duas fotos');
    ok(pedido.fotos.every((b) => { const d = dimensoesJpeg(Buffer.from(b, 'base64')); return d && d.largura === 900 && d.altura === 1200; }), 'fotos enviadas: JPEG 900 × 1200');
    ok(pedido.fotos.every((b) => b.length * 0.75 < 1400000), 'fotos com menos de 1,4 MB');
    const novo = github.catalogo().produtos.find((x) => x.ref === 'BM-26');
    ok(novo && novo.preco === 89.9 && novo.promocao === 79.9 && novo.cat === 'praia', 'produto gravado no catálogo (preço e promoção)');
    ok(novo && JSON.stringify(novo.tamanhos) === '["M","G","48"]', 'tamanhos marcados + "outros"');
    ok(novo && JSON.stringify(novo.cores) === '[{"nome":"Preto","foto":1},{"nome":"Pink","foto":0}]', 'cada cor aponta para a foto certa');
    ok(novo && novo.fotos.length === 2 && novo.fotos.every((n) => github.ler('assets/img/produtos/' + n) !== undefined), 'fotos gravadas no repositório');
    ok(estado.emails.length === 1, 'e-mail de aviso enviado');
    ok((await p.$$('[data-fotos] li')).length === 0 && (await p.inputValue('#produto-nome')) === '', 'formulário limpo depois de publicar');
    await p.waitForFunction(() => /já está no site/.test(document.querySelector('[data-publicacao-texto]').textContent), null, { timeout: 15000 });
    ok((await p.getAttribute('[data-publicacao-link]', 'href')) === 'https://loja.exemplo/produtos.html#BM-26', 'quando publica: link para o produto no site');

    // ---------------------------------------------------------------- 4. promoções
    console.log('4. Produtos: promoções');
    await p.click('[data-aba-link="produtos"]');
    await p.waitForSelector('[data-aba="produtos"]:not([hidden])');
    ok(await visivel(p, '[data-aba="produtos"]') && !(await visivel(p, '[data-aba="novo"]')), 'aba Produtos');
    ok((await p.$$('[data-produto]')).length === 3, 'lista os produtos, com o novo');
    await p.fill('[data-busca-produtos]', 'bolsa');
    ok((await p.$$eval('[data-produto]', (l) => l.filter((x) => !x.hidden).length)) === 1, 'busca filtra (sem acento/maiúscula)');
    await p.fill('[data-busca-produtos]', '');
    await p.click('[data-produto="BM-01"] [data-promocao-abrir]');
    ok((await p.getAttribute('[data-produto="BM-01"] [data-promocao-abrir]', 'aria-expanded')) === 'true', 'abre o formulário da promoção');
    await p.fill('#promocao-valor-BM-01', '250');
    await p.click('[data-produto="BM-01"] button[type="submit"]');
    ok((await texto(p, '[data-produto="BM-01"] [data-promocao-erro]')).includes('menor'), 'promoção maior que o preço: erro');
    await p.click('[data-produto="BM-01"] [data-desconto="20"]');
    ok((await p.inputValue('#promocao-valor-BM-01')) === '159,20', 'atalho -20% calcula o preço');
    await axe(p, 'promoções 375');
    await p.screenshot({ path: SAIDA + '/area-cliente-produtos-375.png', fullPage: true });
    await p.click('[data-produto="BM-01"] button[type="submit"]');
    await p.waitForSelector('[data-produto="BM-01"] s');
    ok(github.catalogo().produtos.find((x) => x.ref === 'BM-01').promocao === 159.2, 'promoção gravada no catálogo');
    ok((await texto(p, '[data-produto="BM-01"] .pnl-selo')) === '-20%', 'mostra o desconto');
    ok((await texto(p, '[data-publicacao-texto]')).includes('BM-01'), 'aviso da publicação da promoção');

    await p.click('[data-produto="BM-24"] [data-promocao-encerrar]');
    await p.waitForSelector('[data-confirmar][open]');
    ok((await texto(p, '[data-confirmar-texto]')).includes('volta a custar R$ 30,00'), 'confirma antes de encerrar');
    await axe(p, 'confirmação 375');
    await p.click('[data-confirmar-sim]');
    await p.waitForFunction(() => !document.querySelector('[data-produto="BM-24"] s'));
    ok(github.catalogo().produtos.find((x) => x.ref === 'BM-24').promocao === undefined, 'promoção encerrada no catálogo');

    estado.podeMudar = false;
    await p.click('[data-produto="BM-26"] [data-promocao-abrir]');
    await p.fill('#promocao-valor-BM-26', '69,90');
    await p.click('[data-produto="BM-26"] button[type="submit"]');
    await p.waitForFunction(() => /muitas mudanças/.test(document.querySelector('[data-produto="BM-26"] [data-promocao-erro]').textContent));
    ok(true, 'limite por hora: mensagem clara');
    estado.podeMudar = true;
    await p.click('[data-produto="BM-26"] [data-promocao-cancelar]');

    // ---------------------------------------------------------------- 5. histórico e desfazer
    console.log('5. Histórico e Desfazer');
    await p.click('[data-aba-link="historico"]');
    await p.waitForFunction(() => document.querySelectorAll('[data-mudanca]').length === 3);
    ok((await p.$$eval('[data-mudanca] .pnl-mudanca__meta', (l) => l.map((x) => x.textContent))).every((t) => / às .* · Você$/.test(t)), 'data, hora e autor ("Você")');
    await axe(p, 'histórico 375');
    await p.screenshot({ path: SAIDA + '/area-cliente-historico-375.png', fullPage: true });
    const idProduto = estado.mudancas.find((m) => m.tipo === 'produto_novo').id;
    await p.click(`[data-desfazer="${idProduto}"]`);
    await p.waitForSelector('[data-confirmar][open]');
    ok((await texto(p, '[data-confirmar-texto]')).includes('saem do site'), 'explica o que acontece ao desfazer');
    await p.click('[data-confirmar-sim]');
    await p.waitForSelector(`[data-mudanca="${idProduto}"].pnl-mudanca--desfeita`);
    ok(!github.catalogo().produtos.some((x) => x.ref === 'BM-26'), 'desfazer tira o produto do catálogo');
    ok(novo.fotos.every((n) => github.ler('assets/img/produtos/' + n) === undefined), 'e apaga as fotos dele');
    ok(!(await p.$(`[data-desfazer="${idProduto}"]`)), 'mudança desfeita não tem mais o botão');
    await p.waitForFunction(() => document.querySelectorAll('[data-produto]').length === 2);
    ok(true, 'lista de produtos atualizada sem o produto');

    // ---------------------------------------------------------------- 5b. editar e excluir
    console.log('5b. Editar e excluir um produto que já está no site');
    github.colocar('assets/img/produtos/t-azul.jpg', (await fotoJpeg(p, 300, 400, 't-azul.jpg')).buffer.toString('base64'));
    await p.click('[data-aba-link="produtos"]');
    await p.waitForSelector('[data-aba="produtos"]:not([hidden])');
    await p.click('[data-produto="BM-24"] [data-editar]');
    await p.waitForSelector('[data-editando]:not([hidden])');
    ok(await visivel(p, '[data-aba="novo"]') && (await texto(p, '[data-form-titulo]')) === 'Editar produto', 'Editar abre o formulário com o produto');
    ok((await texto(p, '[data-aba-link="novo"]')) === 'Editar produto' && (await texto(p, '[data-editando]')).includes('T-shirt de corações (BM-24)'), 'a aba e o aviso mostram o produto em edição');
    ok((await p.inputValue('#produto-nome')) === 'T-shirt de corações' && (await p.inputValue('#produto-preco')) === '30,00' &&
      (await p.inputValue('#produto-categoria')) === 'vestidos' && (await p.inputValue('#produto-promocao')) === '', 'nome, categoria, preço e promoção preenchidos');
    ok((await p.$$('[data-fotos] li')).length === 2, 'as duas fotos do produto');
    ok(await p.$eval('[data-fotos] li:first-child img', (i) => i.src.startsWith('data:image/jpeg;base64,') && i.naturalWidth === 300), 'prévia da foto que já está no site');
    ok((await texto(p, '[data-fotos] li:nth-child(2)')).includes('já no site'), 'foto sem prévia: aviso no lugar da imagem');
    ok(!(await p.$('[data-fotos] li:first-child [data-foto-ajustar]')), 'foto do site: sem "Ajustar" (trocar a ordem ou remover)');
    ok((await p.$$eval('[data-cores] input', (l) => l.map((x) => x.value))).join('/') === 'Azul/Verde', 'cores preenchidas');
    ok((await p.$eval('[data-cores] li:nth-child(2) select', (x) => x.selectedOptions[0].textContent)) === 'Foto 2', 'cada cor com a foto dela');
    await axe(p, 'editar produto 375');
    await p.screenshot({ path: SAIDA + '/area-cliente-editar-375.png', fullPage: true });

    await p.click('[data-publicar-produto]');
    ok(await visivel(p, '[data-erro-campo="descricao"]'), 'produto antigo com descrição curta: pede para completar');
    ok(!estado.pedidos.some((x) => x.acao === 'editar'), 'nada é enviado com erro');
    await p.fill('#produto-descricao', 'T-shirt de algodão com estampa de corações.');
    await p.fill('#produto-preco', '35');
    await p.fill('#produto-promocao', '29,90');
    await p.fill('[data-cores] li:nth-child(2) input', 'Verde-claro');
    await p.click('[data-fotos] li:nth-child(2) [data-foto-remover]');
    await p.setInputFiles('[data-fotos-entrada]', [await fotoJpeg(p, 900, 1200, 'nova.jpg')]);
    await p.waitForSelector('[data-recorte][open]');
    await p.click('[data-recorte-usar]');
    await p.waitForFunction(() => !document.querySelector('[data-recorte]').open);
    ok((await p.$$('[data-fotos] li [data-foto-ajustar]')).length === 1, 'foto nova: dá para ajustar');
    await p.click('[data-publicar-produto]');
    await p.waitForSelector('[data-aba="produtos"]:not([hidden])');
    await p.waitForSelector('[data-publicacao]:not([hidden])');
    ok((await texto(p, '[data-publicacao-texto]')).startsWith('Gravado: Produto BM-24 editado'), 'salva e avisa que está publicando');
    ok(await p.evaluate(() => document.activeElement && document.activeElement.hasAttribute('data-publicacao')), 'foco no aviso da publicação');
    const edicao = estado.pedidos.filter((x) => x.acao === 'editar').pop();
    ok(JSON.stringify(edicao.fotos[0]) === '{"manter":"t-azul.jpg"}' && typeof edicao.fotos[1] === 'string', 'envia a foto que ficou pelo nome e só a nova em JPEG');
    ok(JSON.stringify(edicao.produto.cores) === '[{"nome":"Azul","foto":0,"era":"Azul"},{"nome":"Verde-claro","era":"Verde"}]', 'cores com o nome de antes');
    const editado = github.catalogo().produtos.find((x) => x.ref === 'BM-24');
    ok(editado.preco === 35 && editado.promocao === 29.9 && editado.descricao.startsWith('T-shirt de algodão'), 'preço, promoção e descrição gravados');
    ok(editado.fotos[0] === 't-azul.jpg' && /^t-shirt-de-coracoes-bm-24-[0-9a-z]+-1\.jpg$/.test(editado.fotos[1]), 'fotos: a que ficou e a nova');
    ok(JSON.stringify(editado.antigas) === '{"BM-25":"Verde-claro"}', 'a ref antiga acompanha a cor renomeada');
    ok((await texto(p, '[data-form-titulo]')) === 'Novo produto' && (await texto(p, '[data-aba-link="novo"]')) === 'Novo produto', 'formulário volta a ser de produto novo');
    await p.waitForFunction(() => /R\$\s?35,00/.test(document.querySelector('[data-produto="BM-24"]').textContent));
    ok(true, 'lista mostra o preço novo');

    // cancelar uma edição com mudanças pede confirmação
    await p.click('[data-produto="BM-01"] [data-editar]');
    await p.waitForSelector('[data-editando]:not([hidden])');
    await p.fill('#produto-nome', 'Bolsa transversal nova');
    await p.click('[data-cancelar-edicao]');
    await p.waitForSelector('[data-confirmar][open]');
    await p.click('[data-confirmar-sim]');
    await p.waitForSelector('[data-aba="produtos"]:not([hidden])');
    ok(await p.evaluate(() => document.activeElement && document.activeElement.getAttribute('data-editar') === 'BM-01'), 'cancelar volta para a lista, no mesmo produto');
    ok(github.catalogo().produtos.find((x) => x.ref === 'BM-01').nome === 'Bolsa transversal', 'cancelar não grava nada');

    // excluir: confirma, tira do site; o último produto não sai; o Histórico devolve
    await p.click('[data-produto="BM-01"] [data-excluir]');
    await p.waitForSelector('[data-confirmar][open]');
    ok((await texto(p, '[data-confirmar-texto]')).includes('sai do site, com as fotos'), 'confirma antes de excluir');
    await axe(p, 'excluir produto 375');
    await p.click('[data-confirmar-sim]');
    await p.waitForFunction(() => !document.querySelector('[data-produto="BM-01"]'));
    ok(!github.catalogo().produtos.some((x) => x.ref === 'BM-01'), 'produto excluído do catálogo');
    await p.click('[data-produto="BM-24"] [data-excluir]');
    await p.waitForSelector('[data-confirmar][open]');
    await p.click('[data-confirmar-sim]');
    await p.waitForFunction(() => /ao menos um produto/.test(document.querySelector('[data-publicacao-texto]').textContent));
    ok(github.catalogo().produtos.some((x) => x.ref === 'BM-24'), 'o último produto não sai (mensagem clara)');
    p.erros = p.erros.filter((e) => !/status of 409/.test(e)); // a recusa (409) é a resposta esperada aqui

    await p.click('[data-aba-link="historico"]');
    const idEdicao = estado.mudancas.find((m) => m.tipo === 'produto_editado').id;
    const idExclusao = estado.mudancas.find((m) => m.tipo === 'produto_excluido').id;
    await p.waitForSelector(`[data-desfazer="${idExclusao}"]`);
    await p.click(`[data-desfazer="${idExclusao}"]`);
    await p.waitForSelector('[data-confirmar][open]');
    ok((await texto(p, '[data-confirmar-texto]')).includes('volta para o site'), 'desfazer a exclusão: explica que o produto volta');
    await p.click('[data-confirmar-sim]');
    await p.waitForSelector(`[data-mudanca="${idExclusao}"].pnl-mudanca--desfeita`);
    ok(github.catalogo().produtos[0].ref === 'BM-01', 'o produto excluído volta, no mesmo lugar');
    await p.click(`[data-desfazer="${idEdicao}"]`);
    await p.waitForSelector('[data-confirmar][open]');
    await p.click('[data-confirmar-sim]');
    await p.waitForSelector(`[data-mudanca="${idEdicao}"].pnl-mudanca--desfeita`);
    const voltou = github.catalogo().produtos.find((x) => x.ref === 'BM-24');
    ok(voltou.preco === 30 && voltou.descricao === 'T-shirt.' && JSON.stringify(voltou.fotos) === '["t-azul.jpg","t-verde.jpg"]', 'desfazer a edição volta o produto como era');
    ok(github.ler('assets/img/produtos/' + editado.fotos[1]) === undefined, 'e tira a foto nova');

    // ---------------------------------------------------------------- 6. larguras
    console.log('6. Larguras e console');
    for (const largura of [320, 1280]) {
      await p.setViewportSize({ width: largura, height: 800 });
      for (const aba of ['novo', 'produtos', 'historico']) {
        await p.click(`[data-aba-link="${aba}"]`);
        await p.waitForSelector(`[data-aba="${aba}"]:not([hidden])`);
        ok(await semRolagemLateral(p), `${aba} sem rolagem lateral (${largura})`);
      }
      const alvosPequenos = await p.$$eval('button, a, select, input:not([type=checkbox]):not(.visualmente-oculto), label.pnl-chip', (l) => l
        .filter((e) => e.offsetWidth && !e.closest('[hidden]') && !e.classList.contains('pular-link'))
        .filter((e) => { const r = e.getBoundingClientRect(); return r.height < 43.5 || r.width < 43.5; })
        .map((e) => e.outerHTML.slice(0, 60)));
      ok(alvosPequenos.length === 0, `alvos de toque ≥ 44 px (${largura})` + (alvosPequenos.length ? ' -> ' + alvosPequenos.join(' | ') : ''));
    }
    await p.click('[data-aba-link="novo"]');
    await p.screenshot({ path: SAIDA + '/area-cliente-novo-1280.png' });
    await p.setViewportSize({ width: 320, height: 640 });
    await p.setInputFiles('[data-fotos-entrada]', [await fotoJpeg(p, 1200, 1600, 'retrato.jpg')]);
    await p.waitForSelector('[data-recorte][open]');
    const dlg = await p.$eval('[data-recorte]', (d) => {
      const r = d.getBoundingClientRect();
      const usar = d.querySelector('[data-recorte-usar]').getBoundingClientRect();
      return r.bottom <= window.innerHeight + 1 && r.right <= window.innerWidth + 1 && usar.bottom <= r.bottom - 8 && d.scrollHeight <= d.clientHeight + 1;
    });
    ok(dlg, 'ajuste da foto cabe na tela sem rolar, com "Usar foto" à vista (320 × 640)');
    await p.screenshot({ path: SAIDA + '/area-cliente-recorte-320.png' });
    // pinça com dois dedos: a distância passa de 40 para 100 px -> zoom 2,5
    const zoomPinca = await p.$eval('[data-recorte-tela]', (t) => {
      const r = t.getBoundingClientRect();
      const ev = (tipo, id, x) => t.dispatchEvent(new PointerEvent(tipo, { pointerId: id, pointerType: 'touch', isPrimary: id === 1,
        clientX: r.left + x, clientY: r.top + r.height / 2, bubbles: true, cancelable: true }));
      ev('pointerdown', 1, 60); ev('pointerdown', 2, 100);
      ev('pointermove', 2, 130); ev('pointermove', 2, 160);
      ev('pointerup', 2, 160); ev('pointerup', 1, 60);
      return Number(document.querySelector('[data-recorte-zoom]').value);
    });
    ok(Math.abs(zoomPinca - 2.5) < 0.05, 'pinça com dois dedos aproxima (zoom ' + zoomPinca + ')');
    await p.click('[data-recorte-cancelar]');
    ok((await p.$$('[data-fotos] li')).length === 0, 'Cancelar não acrescenta a foto');
    // o 429 é a resposta esperada do teste do limite por hora (o navegador registra toda resposta de erro)
    const erros = p.erros.filter((e) => !/status of 429/.test(e));
    ok(erros.length === 0, 'sem erros no console' + (erros.length ? ' -> ' + erros.join(' | ') : ''));

    // ---------------------------------------------------------------- 7. sessão expirada e sair
    console.log('7. Sessão expirada e Sair');
    estado.tokensInvalidos.add('tok-ana');
    await p.click('[data-aba-link="produtos"]');
    await p.click('[data-produto="BM-01"] [data-promocao-abrir]');
    await p.click('[data-produto="BM-01"] [data-desconto="10"]');
    await p.click('[data-produto="BM-01"] button[type="submit"]');
    await p.waitForSelector('[data-tela="login"]:not([hidden])');
    ok((await texto(p, '[data-erro-login]')) === 'Sua sessão expirou. Entre de novo.', 'sessão expirada: volta ao login com aviso');
    ok(await p.evaluate(() => !localStorage.getItem('pbr-area-cliente')), 'e apaga a sessão');
    await p.context().close();

    estado.tokensInvalidos.clear();
    p = await novaPagina(1280, 'tok-ana');
    await p.goto(SITE + 'painel/#historico', { waitUntil: 'networkidle' });
    await p.waitForSelector('[data-tela="painel"]:not([hidden])');
    ok(await visivel(p, '[data-aba="historico"]'), 'abre direto na aba do endereço (#historico)');
    await axe(p, 'histórico 1280');
    await p.click('[data-acoes-sessao] [data-sair]');
    await p.waitForSelector('[data-tela="login"]:not([hidden])');
    ok(await p.evaluate(() => !localStorage.getItem('pbr-area-cliente')), 'Sair apaga a sessão');
    await p.reload({ waitUntil: 'networkidle' });
    ok(await visivel(p, '[data-tela="login"]'), 'depois de sair, recarregar mostra o login');
    await p.context().close();

    // ---------------------------------------------------------------- 8. aplicativo (tela inicial do celular)
    console.log('8. Aplicativo (tela inicial do celular)');
    const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
    const abrirPainel = async (pg) => {
      await pg.goto(SITE + 'painel/', { waitUntil: 'networkidle' });
      await pg.waitForSelector('[data-tela="painel"]:not([hidden])');
    };
    p = await novaPagina(375, 'tok-ana');
    await abrirPainel(p);
    const cdp = await p.context().newCDPSession(p);
    const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
    ok(installabilityErrors.length === 0, 'o Chrome aceita instalar o painel' + (installabilityErrors.length ? ' -> ' + installabilityErrors.map((e) => e.errorId).join(', ') : ''));
    const manifesto = await cdp.send('Page.getAppManifest');
    ok(/\/painel\/manifest\.webmanifest$/.test(manifesto.url) && manifesto.errors.length === 0, 'manifest do painel lido sem erros');
    ok(!(await visivel(p, '[data-instalar]')), 'sem o aviso do Chrome, o cartão fica escondido');
    // o Chrome avisa que o painel pode ser instalado (beforeinstallprompt)
    await p.evaluate(() => {
      const e = new Event('beforeinstallprompt', { cancelable: true });
      e.prompt = () => { window.__instalacoes = (window.__instalacoes || 0) + 1; return Promise.resolve(); };
      e.userChoice = Promise.resolve({ outcome: 'accepted', platform: 'web' });
      window.dispatchEvent(e);
      window.__padraoEvitado = e.defaultPrevented;
    });
    ok(await visivel(p, '[data-instalar-botao]') && !(await visivel(p, '[data-instalar-iphone]')), 'Android: botão "Instalar aplicativo", sem os passos do iPhone');
    ok(await p.evaluate(() => window.__padraoEvitado), 'a faixa automática do Chrome dá lugar ao cartão do painel');
    await axe(p, 'convite do aplicativo 375');
    await p.screenshot({ path: SAIDA + '/area-cliente-app-375.png' });
    await p.click('[data-instalar-botao]');
    ok((await p.evaluate(() => window.__instalacoes)) === 1, 'o botão abre a instalação do Chrome');
    await p.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
    ok(/^Pronto!/.test(await texto(p, '[data-instalar-texto]')) && !(await visivel(p, '[data-instalar-botao]')), 'instalado: avisa que o ícone está na tela inicial');
    await p.click('[data-instalar-fechar]');
    ok(!(await visivel(p, '[data-instalar]')), '"Fechar" esconde o cartão');
    ok(p.erros.length === 0, 'sem erros no console' + (p.erros.length ? ' -> ' + p.erros.join(' | ') : ''));
    await p.context().close();

    p = await novaPagina(320, 'tok-ana', { contexto: { userAgent: IPHONE, isMobile: true, hasTouch: true } });
    await abrirPainel(p);
    ok(await visivel(p, '[data-instalar-iphone]') && !(await visivel(p, '[data-instalar-botao]')), 'iPhone: passos Compartilhar → Adicionar à Tela de Início, sem botão');
    await axe(p, 'passos do iPhone 320');
    await p.screenshot({ path: SAIDA + '/area-cliente-app-iphone-320.png' });
    await p.click('[data-instalar-fechar]');
    ok(!(await visivel(p, '[data-instalar]')), '"Agora não" esconde o cartão');
    await p.reload({ waitUntil: 'networkidle' });
    await p.waitForSelector('[data-tela="painel"]:not([hidden])');
    ok(!(await visivel(p, '[data-instalar]')), '"Agora não" continua valendo ao abrir de novo');
    await p.context().close();

    p = await novaPagina(375, 'tok-ana', {
      contexto: { userAgent: IPHONE, isMobile: true, hasTouch: true },
      script: () => Object.defineProperty(Navigator.prototype, 'standalone', { get: () => true, configurable: true }),
    });
    await abrirPainel(p);
    ok(!(await visivel(p, '[data-instalar]')), 'aberto pelo ícone (tela cheia): o convite não aparece');
    await p.context().close();
  } finally {
    await browser.close();
  }
  console.log(falhas ? `\n${falhas} falha(s)` : '\nÁrea do cliente: tudo certo');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
