// Testes da Edge Function painel-site (Área do cliente) com Supabase, GitHub e Resend simulados.
// Uso: node --test testes/funcoes/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  criarHandlerPainelSite, lerAmbientePainel, dimensoesJpeg, proximaRef, produtoValido, precoValido, slug,
} from '../../supabase/functions/_shared/painel-site.ts';
import { jpegFalso, CATALOGO, githubFalso } from './painel-site-falsos.mjs';

const SITE_ID = '11111111-2222-3333-4444-555555555555';
const MUDANCA_ID = '99999999-8888-7777-6666-555555555555';
const FOTO = jpegFalso(900, 1200);
const amb = lerAmbientePainel((n) => ({
  SUPABASE_URL: 'https://projeto.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'eyJ.servico',
  SITE_URL: 'https://bosco-2009.github.io/empresa-jp/', GITHUB_TOKEN_PAINEL: 'github_pat_teste',
  GITHUB_API_URL: 'https://api.github.teste', RESEND_API_KEY: 're_teste', RESEND_API_URL: 'https://api.resend.teste',
})[n]);

// ----------------------------------------------------------------------------- Supabase + Resend simulados
const USUARIOS = {
  'tok-ana': { email: 'Ana@Gmail.com', email_confirmed_at: '2026-12-01T10:00:00Z', app_metadata: { provider: 'google', providers: ['google'] } },
  'tok-senha': { email: 'ana@gmail.com', email_confirmed_at: '2026-12-01T10:00:00Z', app_metadata: { provider: 'email', providers: ['email'] } },
  'tok-sem-confirmar': { email: 'ana@gmail.com', email_confirmed_at: null, app_metadata: { providers: ['google'] } },
  'tok-intruso': { email: 'intruso@gmail.com', email_confirmed_at: '2026-12-01T10:00:00Z', app_metadata: { providers: ['google'] } },
};
const SITE = {
  id: SITE_ID, slug: 'loja', nome: 'Loja da Ana', url: 'https://loja.exemplo', repositorio: 'dono/loja', branch: 'main',
  catalogo: 'dados/produtos.json', pasta_fotos: 'assets/img/produtos', emails_aviso: ['dono@exemplo.com'], papel: 'cliente',
};

function ambiente({ github = githubFalso(), rpcs = {}, resend = 200 } = {}) {
  const chamadas = { rpc: [], emails: [], github: [] };
  const padrao = {
    painel_sites: (a) => (a.p_email === 'ana@gmail.com' ? [SITE] : []),
    painel_pode_mudar: () => true,
    painel_registrar: () => MUDANCA_ID,
    painel_marcar_email: () => null,
    painel_historico: () => [{ id: MUDANCA_ID, autor_papel: 'cliente', tipo: 'promocao', ref: 'BM-24', resumo: 'Promoção', dados: {}, commit_sha: 'a'.repeat(40), desfeita_em: null, criado_em: '2026-12-03T12:00:00Z' }],
    painel_mudanca: () => [],
    painel_marcar_desfeita: () => true,
  };
  const f = async (url, init = {}) => {
    const u = String(url);
    const corpo = init.body ? JSON.parse(init.body) : undefined;
    if (u === 'https://projeto.supabase.co/auth/v1/user') {
      assert.equal(init.headers.apikey, 'eyJ.servico');
      const usuario = USUARIOS[(init.headers.Authorization || '').replace('Bearer ', '')];
      return new Response(JSON.stringify(usuario || { msg: 'invalid JWT' }), { status: usuario ? 200 : 401 });
    }
    if (u.startsWith('https://projeto.supabase.co/rest/v1/rpc/')) {
      const nome = u.split('/').pop();
      chamadas.rpc.push({ nome, args: corpo });
      const r = (rpcs[nome] || padrao[nome])(corpo);
      if (r instanceof Error) return new Response(JSON.stringify({ message: r.message }), { status: 400 });
      return new Response(JSON.stringify(r), { status: 200 });
    }
    if (u === 'https://api.resend.teste/emails') {
      chamadas.emails.push({ corpo, headers: init.headers });
      return new Response('{}', { status: resend });
    }
    if (u.startsWith('https://api.github.teste/')) {
      assert.equal(init.headers.Authorization, 'Bearer github_pat_teste');
      chamadas.github.push(`${init.method} ${u.slice(24)}`);
      const [status, dados] = await github.responder(init.method, u.slice('https://api.github.teste'.length), corpo);
      return new Response(JSON.stringify(dados), { status });
    }
    throw new Error('inesperado: ' + u);
  };
  return { handler: criarHandlerPainelSite(amb, f), chamadas, github };
}

const req = (corpo, { token = 'tok-ana', origem = 'https://bosco-2009.github.io', metodo = 'POST' } = {}) => new Request('https://x/functions/v1/painel-site', {
  method: metodo,
  headers: { Origin: origem, 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
  body: metodo === 'POST' ? (typeof corpo === 'string' ? corpo : JSON.stringify(corpo)) : undefined,
});
async function chamar(e, corpo, opcoes) {
  const r = await e.handler(req(corpo, opcoes));
  return { status: r.status, dados: await r.json(), cabecalhos: r.headers };
}

const PRODUTO = {
  nome: '  Biquíni   cortininha ', cat: 'praia', preco: '89,90', descricao: 'Biquíni cortininha com bojo removível.',
  tamanhos: ['P', 'M', 'G'], cores: [{ nome: 'Preto', foto: 0 }, { nome: 'Pink', foto: 1 }, { nome: 'Azul' }],
};

// ----------------------------------------------------------------------------- testes
test('funções puras: JPEG, referência, preço e slug', () => {
  assert.deepEqual(dimensoesJpeg(Buffer.from(FOTO, 'base64')), { largura: 900, altura: 1200 });
  assert.equal(dimensoesJpeg(Buffer.from('<svg onload=alert(1)>')), null);
  assert.equal(dimensoesJpeg(Buffer.from([0xff, 0xd8, 0xff, 0xd9])), null);
  assert.equal(proximaRef(CATALOGO.produtos), 'BM-26', 'conta as refs antigas (BM-25)');
  assert.equal(proximaRef([{ ref: 'BM-99' }]), 'BM-100');
  assert.equal(proximaRef([]), 'P-01');
  assert.equal(precoValido('59,9', 'x'), 59.9);
  for (const ruim of [0, -1, '1.234,56', 'abc', 10.001, Infinity, 100001, null]) assert.throws(() => precoValido(ruim, 'preco_invalido'), /preco_invalido/, String(ruim));
  assert.equal(slug('Biquíni Cortininha / Ação'), 'biquini-cortininha-acao');
  assert.equal(slug('../../etc'), 'etc');
});

test('CORS, método, configuração e login exigido', async () => {
  const e = ambiente();
  assert.equal((await e.handler(req({}, { origem: 'https://outro.site' }))).status, 403);
  assert.equal((await e.handler(req({}, { metodo: 'OPTIONS' }))).status, 204);
  assert.equal((await e.handler(req({}, { metodo: 'GET' }))).status, 405);
  assert.deepEqual((await chamar(e, { acao: 'inicio' }, { token: '' })).dados, { erro: 'sessao_expirada' });
  assert.deepEqual((await chamar(e, 'não é json')).dados, { erro: 'json_invalido' });
  const semToken = criarHandlerPainelSite({ ...amb, githubToken: '' }, async () => { throw new Error('não chama'); });
  assert.equal((await semToken(req({ acao: 'inicio' }))).status, 500);
});

test('login: só Google com e-mail confirmado e com acesso ao site', async () => {
  const e = ambiente();
  for (const [token, status, erro] of [
    ['tok-invalido', 401, 'sessao_expirada'],
    ['tok-senha', 403, 'login_google'],
    ['tok-sem-confirmar', 403, 'login_google'],
    ['tok-intruso', 403, 'sem_acesso'],
  ]) {
    const r = await chamar(e, { acao: 'inicio' }, { token });
    assert.equal(r.status, status, token);
    assert.equal(r.dados.erro, erro, token);
  }
  const r = await chamar(e, { acao: 'inicio' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.dados, { email: 'ana@gmail.com', sites: [{ id: SITE_ID, nome: 'Loja da Ana', url: 'https://loja.exemplo', papel: 'cliente' }] });
  assert.deepEqual(e.chamadas.rpc.at(-1), { nome: 'painel_sites', args: { p_email: 'ana@gmail.com' } }, 'e-mail em minúsculas');
  assert.equal(r.cabecalhos.get('access-control-allow-origin'), 'https://bosco-2009.github.io');
  const outro = await chamar(e, { acao: 'catalogo', site: '00000000-0000-0000-0000-000000000000' });
  assert.deepEqual([outro.status, outro.dados.erro], [403, 'sem_acesso'], 'site de outra pessoa');
});

test('catálogo: produtos, categorias, próxima referência e histórico', async () => {
  const e = ambiente();
  const { status, dados } = await chamar(e, { acao: 'catalogo', site: SITE_ID });
  assert.equal(status, 200);
  assert.equal(dados.proxima_ref, 'BM-26');
  assert.deepEqual(dados.categorias.map((c) => c.cat), ['vestidos', 'praia', 'bolsas']);
  assert.deepEqual(dados.produtos.map((p) => [p.ref, p.preco, p.promocao, p.cores.join('/')]), [['BM-01', 199, null, ''], ['BM-24', 30, 25, 'Azul/Verde']]);
  assert.equal(dados.historico[0].id, MUDANCA_ID);
  assert.equal(e.github.estado.escritas, 0, 'ler não escreve nada');
});

test('adicionar: fotos, catálogo e histórico num commit só, com e-mail de aviso', async () => {
  const e = ambiente();
  const { status, dados } = await chamar(e, { acao: 'adicionar', site: SITE_ID, produto: PRODUTO, fotos: [FOTO, 'data:image/jpeg;base64,' + jpegFalso(1200, 1600)] });
  assert.equal(status, 200, JSON.stringify(dados));
  assert.equal(dados.ref, 'BM-26');
  assert.equal(dados.url, 'https://loja.exemplo/produtos.html#BM-26');
  assert.equal(e.github.estado.patches, 1);
  const novo = e.github.catalogo().produtos.at(-1);
  assert.deepEqual(novo, {
    ref: 'BM-26', nome: 'Biquíni cortininha', cat: 'praia', categoria: 'Moda praia', preco: 89.9,
    fotos: ['biquini-cortininha-bm-26-1.jpg', 'biquini-cortininha-bm-26-2.jpg'],
    cores: [{ nome: 'Preto', foto: 0 }, { nome: 'Pink', foto: 1 }, { nome: 'Azul' }], tamanhos: ['P', 'M', 'G'],
    descricao: 'Biquíni cortininha com bojo removível.',
  });
  assert.ok(e.github.ler('dados/produtos.json').endsWith('}\n'), 'JSON formatado, com quebra de linha no fim');
  assert.equal(Buffer.from(e.github.ler('assets/img/produtos/biquini-cortininha-bm-26-1.jpg'), 'utf8').length > 0, true);
  const commit = e.github.commits.get(e.github.estado.ref);
  assert.equal(commit.message, 'Painel (cliente): novo produto BM-26 - Biquíni cortininha', 'mensagem sem o e-mail (repositório público)');
  const reg = e.chamadas.rpc.find((c) => c.nome === 'painel_registrar').args;
  assert.equal(reg.p_tipo, 'produto_novo');
  assert.equal(reg.p_resumo, 'Novo produto BM-26: Biquíni cortininha (R$ 89,90)');
  assert.deepEqual(reg.p_dados.arquivos, ['assets/img/produtos/biquini-cortininha-bm-26-1.jpg', 'assets/img/produtos/biquini-cortininha-bm-26-2.jpg']);
  assert.equal(reg.p_commit, e.github.estado.ref);
  assert.equal(e.chamadas.emails.length, 1);
  assert.deepEqual(e.chamadas.emails[0].corpo.to, ['dono@exemplo.com']);
  assert.equal(e.chamadas.emails[0].corpo.subject, 'Loja da Ana: Novo produto BM-26: Biquíni cortininha (R$ 89,90)');
  assert.match(e.chamadas.emails[0].corpo.text, /Feito por: ana@gmail\.com \(cliente\)/);
  assert.match(e.chamadas.emails[0].corpo.text, /https:\/\/bosco-2009\.github\.io\/empresa-jp\/painel\//);
  assert.ok(e.chamadas.rpc.some((c) => c.nome === 'painel_marcar_email' && c.args.p_enviado === true));
  assert.equal(dados.email_enviado, true);
});

test('adicionar: recusa dados ruins antes de escrever no GitHub', async () => {
  const casos = [
    [{ fotos: [] }, 'fotos_invalidas'],
    [{ fotos: Array(9).fill(FOTO) }, 'fotos_invalidas'],
    [{ fotos: [Buffer.from('<svg/>').toString('base64')] }, 'foto_invalida'],
    [{ fotos: [jpegFalso(1200, 900)] }, 'foto_invalida'],
    [{ fotos: [jpegFalso(300, 400)] }, 'foto_invalida'],
    [{ fotos: ['não é base64!'] }, 'foto_invalida'],
    [{ produto: { ...PRODUTO, nome: 'ab' } }, 'nome_invalido'],
    [{ produto: { ...PRODUTO, cat: 'armas' } }, 'categoria_invalida'],
    [{ produto: { ...PRODUTO, cat: '__proto__' } }, 'categoria_invalida'],
    [{ produto: { ...PRODUTO, preco: 0 } }, 'preco_invalido'],
    [{ produto: { ...PRODUTO, promocao: 89.9 } }, 'promocao_invalida'],
    [{ produto: { ...PRODUTO, descricao: 'curta' } }, 'descricao_invalida'],
    [{ produto: { ...PRODUTO, tamanhos: ['M', 'm'] } }, 'tamanhos_invalidos'],
    [{ produto: { ...PRODUTO, tamanhos: 'M' } }, 'tamanhos_invalidos'],
    [{ produto: { ...PRODUTO, cores: [{ nome: 'Azul' }, { nome: 'azul' }] } }, 'cores_invalidas'],
    [{ produto: { ...PRODUTO, cores: [{ nome: 'Azul', foto: 5 }] } }, 'cores_invalidas'],
    [{ produto: null }, 'produto_invalido'],
  ];
  for (const [mudar, erro] of casos) {
    const e = ambiente();
    const r = await chamar(e, { acao: 'adicionar', site: SITE_ID, produto: PRODUTO, fotos: [FOTO, FOTO], ...mudar });
    assert.equal(r.status, 400, erro);
    assert.equal(r.dados.erro, erro, JSON.stringify(mudar).slice(0, 80));
    assert.equal(e.github.estado.escritas, 0, `${erro}: nada escrito`);
    assert.equal(e.chamadas.emails.length, 0);
  }
  const texto = produtoValido({ ...PRODUTO, descricao: 'Linha 1\n\tlinha\u0000 2 <b>ok</b>' }, CATALOGO.categorias, 2);
  assert.equal(texto.descricao, 'Linha 1 linha 2 <b>ok</b>', 'sem controles; o site da loja escapa o HTML');
});

test('limite de mudanças por hora', async () => {
  const e = ambiente({ rpcs: { painel_pode_mudar: () => false } });
  const r = await chamar(e, { acao: 'adicionar', site: SITE_ID, produto: PRODUTO, fotos: [FOTO, FOTO] });
  assert.deepEqual([r.status, r.dados.erro], [429, 'muitas_mudancas']);
  assert.equal(e.github.estado.escritas, 0);
});

test('branch mudou no meio: lê de novo, não perde a outra mudança e renumera', async () => {
  const e = ambiente();
  // outra mudança chega antes de atualizar o branch: alguém acrescentou o BM-26
  e.github.estado.antesDoPatch = () => e.github.empurrarOutro((cat) => cat.produtos.push({ ...CATALOGO.produtos[0], ref: 'BM-26', nome: 'Outro' }));
  const { status, dados } = await chamar(e, { acao: 'adicionar', site: SITE_ID, produto: PRODUTO, fotos: [FOTO, FOTO] });
  assert.equal(status, 200, JSON.stringify(dados));
  assert.equal(dados.ref, 'BM-27');
  assert.equal(e.github.estado.patches, 2);
  const refs = e.github.catalogo().produtos.map((p) => p.ref);
  assert.deepEqual(refs, ['BM-01', 'BM-24', 'BM-26', 'BM-27']);
  assert.ok(e.github.ler('assets/img/produtos/biquini-cortininha-bm-27-1.jpg'), 'foto com a ref nova');
  assert.equal(e.chamadas.github.filter((c) => c.startsWith('POST /repos/dono/loja/git/blobs')).length, 2, 'as fotos não são reenviadas');
});

test('promoção: põe, muda e encerra; recusa valor inválido', async () => {
  const e = ambiente();
  let r = await chamar(e, { acao: 'promocao', site: SITE_ID, ref: 'BM-01', promocao: 149.9 });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  assert.equal(e.github.catalogo().produtos[0].promocao, 149.9);
  assert.equal(r.dados.resumo, 'Promoção em BM-01 Bolsa transversal: de R$ 199,00 por R$ 149,90');
  let reg = e.chamadas.rpc.filter((c) => c.nome === 'painel_registrar').at(-1).args;
  assert.deepEqual([reg.p_tipo, reg.p_dados], ['promocao', { antes: null, depois: 149.9 }]);

  r = await chamar(e, { acao: 'promocao', site: SITE_ID, ref: 'BM-24', promocao: null });
  assert.equal(r.status, 200);
  assert.equal('promocao' in e.github.catalogo().produtos[1], false);
  reg = e.chamadas.rpc.filter((c) => c.nome === 'painel_registrar').at(-1).args;
  assert.deepEqual([reg.p_tipo, reg.p_dados], ['fim_promocao', { antes: 25, depois: null }]);
  assert.equal(reg.p_resumo, 'Fim da promoção de BM-24 T-shirt de corações: volta a R$ 30,00');

  for (const [corpo, status, erro] of [
    [{ ref: 'BM-01', promocao: 199 }, 400, 'promocao_invalida'],
    [{ ref: 'BM-01', promocao: 'barato' }, 400, 'promocao_invalida'],
    [{ ref: 'BM-01', promocao: 149.9 }, 409, 'sem_mudanca'],
    [{ ref: 'BM-24', promocao: null }, 409, 'sem_promocao'],
    [{ ref: 'BM-77', promocao: 10 }, 404, 'produto_nao_encontrado'],
  ]) {
    const antes = e.github.estado.ref;
    const x = await chamar(e, { acao: 'promocao', site: SITE_ID, ...corpo });
    assert.deepEqual([x.status, x.dados.erro], [status, erro], JSON.stringify(corpo));
    assert.equal(e.github.estado.ref, antes, 'branch não mudou');
  }
});

test('desfazer produto novo: tira do catálogo e apaga as fotos e as miniaturas que existirem', async () => {
  const github = githubFalso(
    { ...CATALOGO, produtos: [...CATALOGO.produtos, { ...CATALOGO.produtos[0], ref: 'BM-26', fotos: ['b-bm-26-1.jpg', 'b-bm-26-2.jpg'] }] },
    { 'assets/img/produtos/b-bm-26-1.jpg': 'x', 'assets/img/produtos/b-bm-26-2.jpg': 'y', 'assets/img/produtos/mini/b-bm-26-1.webp': 'z', 'outro.txt': 'fica' },
  );
  const mudanca = {
    id: MUDANCA_ID, tipo: 'produto_novo', ref: 'BM-26', resumo: 'Novo produto BM-26: B (R$ 1,00)', desfeita_em: null,
    dados: { arquivos: ['assets/img/produtos/b-bm-26-1.jpg', 'assets/img/produtos/b-bm-26-2.jpg', '../../.github/workflows/x.yml'] },
  };
  const e = ambiente({ github, rpcs: { painel_mudanca: () => [mudanca] } });
  const r = await chamar(e, { acao: 'desfazer', site: SITE_ID, mudanca: MUDANCA_ID });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  assert.deepEqual(github.catalogo().produtos.map((p) => p.ref), ['BM-01', 'BM-24']);
  for (const f of ['assets/img/produtos/b-bm-26-1.jpg', 'assets/img/produtos/b-bm-26-2.jpg', 'assets/img/produtos/mini/b-bm-26-1.webp']) {
    assert.equal(github.ler(f), undefined, `${f} apagado`);
  }
  assert.equal(github.ler('outro.txt'), 'fica', 'só apaga dentro da pasta de fotos');
  const marcou = e.chamadas.rpc.find((c) => c.nome === 'painel_marcar_desfeita').args;
  assert.deepEqual(marcou, { p_id: MUDANCA_ID, p_email: 'ana@gmail.com', p_commit: github.estado.ref });
  assert.equal(e.chamadas.emails[0].corpo.subject, 'Loja da Ana: Desfeito: Novo produto BM-26: B (R$ 1,00)');

  const ja = ambiente({ rpcs: { painel_mudanca: () => [{ ...mudanca, desfeita_em: '2026-12-03T12:00:00Z' }] } });
  assert.deepEqual((await chamar(ja, { acao: 'desfazer', site: SITE_ID, mudanca: MUDANCA_ID })).dados, { erro: 'ja_desfeita' });
  const nenhuma = ambiente();
  assert.equal((await chamar(nenhuma, { acao: 'desfazer', site: SITE_ID, mudanca: MUDANCA_ID })).status, 404);
  assert.equal((await chamar(nenhuma, { acao: 'desfazer', site: SITE_ID, mudanca: "1' or 1=1" })).status, 404);
});

test('desfazer promoção: volta ao valor de antes, a não ser que tenha mudado depois', async () => {
  const promo = (dados) => ({ painel_mudanca: () => [{ id: MUDANCA_ID, tipo: 'promocao', ref: 'BM-24', resumo: 'Promoção', desfeita_em: null, dados }] });
  let e = ambiente({ rpcs: promo({ antes: null, depois: 25 }) });
  assert.equal((await chamar(e, { acao: 'desfazer', site: SITE_ID, mudanca: MUDANCA_ID })).status, 200);
  assert.equal('promocao' in e.github.catalogo().produtos[1], false);

  e = ambiente({ rpcs: promo({ antes: 27, depois: 25 }) });
  assert.equal((await chamar(e, { acao: 'desfazer', site: SITE_ID, mudanca: MUDANCA_ID })).status, 200);
  assert.equal(e.github.catalogo().produtos[1].promocao, 27);

  e = ambiente({ rpcs: promo({ antes: null, depois: 20 }) });
  const r = await chamar(e, { acao: 'desfazer', site: SITE_ID, mudanca: MUDANCA_ID });
  assert.deepEqual([r.status, r.dados.erro], [409, 'mudou_depois']);
  assert.equal(e.github.estado.escritas, 0);
});

test('e-mail fora do ar não impede a mudança', async () => {
  const e = ambiente({ resend: 500 });
  const r = await chamar(e, { acao: 'promocao', site: SITE_ID, ref: 'BM-01', promocao: 150 });
  assert.equal(r.status, 200);
  assert.equal(r.dados.email_enviado, false);
  assert.ok(!e.chamadas.rpc.some((c) => c.nome === 'painel_marcar_email'));
});

test('publicação: situação do commit no GitHub Actions', async () => {
  const e = ambiente();
  const commit = 'c'.repeat(40);
  const situacao = async () => (await chamar(e, { acao: 'publicacao', site: SITE_ID, commit })).dados.estado;
  assert.equal(await situacao(), 'na_fila');
  e.github.estado.runs.corpo = { workflow_runs: [{ head_sha: commit, status: 'in_progress', conclusion: null }] };
  assert.equal(await situacao(), 'publicando');
  e.github.estado.runs.corpo = { workflow_runs: [{ head_sha: commit, status: 'completed', conclusion: 'success' }] };
  assert.equal(await situacao(), 'no_ar');
  e.github.estado.runs.corpo = { workflow_runs: [{ head_sha: commit, status: 'completed', conclusion: 'failure' }] };
  assert.equal(await situacao(), 'falhou');
  e.github.estado.runs.corpo = { workflow_runs: [{ head_sha: commit, status: 'completed', conclusion: 'cancelled' }] };
  assert.equal(await situacao(), 'substituida');
  e.github.estado.runs = { status: 403, corpo: { message: 'Resource not accessible' } };
  assert.equal(await situacao(), 'desconhecido');
  assert.equal((await chamar(e, { acao: 'publicacao', site: SITE_ID, commit: 'xyz' })).status, 400);
  assert.equal((await chamar(e, { acao: 'apagar_site', site: SITE_ID })).dados.erro, 'acao_invalida');
});

// ----------------------------------------------------------------------------- editar e excluir produtos
const b64 = (t) => Buffer.from(t, 'utf8').toString('base64');
const FOTOS_BM24 = {
  'assets/img/produtos/t-azul.jpg': 'azul', 'assets/img/produtos/t-verde.jpg': 'verde',
  'assets/img/produtos/mini/t-azul.webp': 'mini-azul', 'assets/img/produtos/mini/t-verde.webp': 'mini-verde',
  'assets/img/produtos/bolsa.jpg': 'bolsa',
};
const comDestaque = () => ({ ...CATALOGO, produtos: [CATALOGO.produtos[0], { ...CATALOGO.produtos[1], destaque: true }] });
// Registra a mudança como o banco faria e devolve ela no "Desfazer" (dados passam por JSON, como no jsonb)
function comHistorico() {
  const h = { ultima: null, desfeita: false };
  h.rpcs = {
    painel_registrar: (a) => { h.ultima = a; h.desfeita = false; return MUDANCA_ID; },
    painel_mudanca: () => (h.ultima ? [{ id: MUDANCA_ID, tipo: h.ultima.p_tipo, ref: h.ultima.p_ref, resumo: h.ultima.p_resumo, dados: h.ultima.p_dados, desfeita_em: null }] : []),
  };
  return h;
}

test('produto: dados completos e as fotos em data: (a miniatura, ou a foto inteira se ainda não tiver)', async () => {
  const e = ambiente({ github: githubFalso(CATALOGO, { 'assets/img/produtos/mini/t-azul.webp': 'mini-azul', 'assets/img/produtos/t-verde.jpg': 'verde' }) });
  const { status, dados } = await chamar(e, { acao: 'produto', site: SITE_ID, ref: 'BM-24' });
  assert.equal(status, 200, JSON.stringify(dados));
  assert.deepEqual(dados.produto, {
    ref: 'BM-24', nome: 'T-shirt de corações', cat: 'vestidos', categoria: 'Vestidos', preco: 30, promocao: 25, descricao: 'T-shirt.',
    tamanhos: [], cores: [{ nome: 'Azul', foto: 0 }, { nome: 'Verde', foto: 1 }],
    fotos: [{ arquivo: 't-azul.jpg', src: 'data:image/webp;base64,' + b64('mini-azul') }, { arquivo: 't-verde.jpg', src: 'data:image/jpeg;base64,' + b64('verde') }],
  });
  assert.equal(e.github.estado.escritas, 0, 'ler não escreve nada');
  assert.deepEqual((await chamar(e, { acao: 'produto', site: SITE_ID, ref: 'BM-99' })).dados, { erro: 'produto_nao_encontrado' });
});

test('editar: muda dados e fotos, apaga as fotos que saíram; destaque e ref antiga ficam; desfazer volta tudo', async () => {
  const github = githubFalso(comDestaque(), FOTOS_BM24);
  const h = comHistorico();
  const e = ambiente({ github, rpcs: h.rpcs });
  const edicao = {
    acao: 'editar', site: SITE_ID, ref: 'BM-24',
    produto: {
      nome: 'T-shirt de corações', cat: 'praia', preco: '35,00', promocao: null, descricao: 'T-shirt de algodão com estampa.',
      tamanhos: ['P', 'M'], cores: [{ nome: 'Azul-marinho', era: 'Azul', foto: 1 }, { nome: 'Verde-claro', era: 'Verde', foto: 0 }],
    },
    fotos: [FOTO, { manter: 't-azul.jpg' }],
  };
  const { status, dados } = await chamar(e, edicao);
  assert.equal(status, 200, JSON.stringify(dados));
  assert.equal(dados.url, 'https://loja.exemplo/produtos.html#BM-24');
  const p = github.catalogo().produtos[1];
  const nova = p.fotos[0];
  assert.match(nova, /^t-shirt-de-coracoes-bm-24-[0-9a-z]+-1\.jpg$/, 'foto nova com nome novo (a miniatura é gerada de novo)');
  assert.deepEqual(p, {
    ref: 'BM-24', nome: 'T-shirt de corações', cat: 'praia', categoria: 'Moda praia', preco: 35, fotos: [nova, 't-azul.jpg'],
    cores: [{ nome: 'Azul-marinho', foto: 1 }, { nome: 'Verde-claro', foto: 0 }], tamanhos: ['P', 'M'],
    descricao: 'T-shirt de algodão com estampa.', antigas: { 'BM-25': 'Verde-claro' }, destaque: true,
  });
  assert.equal(github.ler('assets/img/produtos/t-verde.jpg'), undefined, 'a foto que saiu é apagada');
  assert.equal(github.ler('assets/img/produtos/mini/t-verde.webp'), undefined, 'e a miniatura dela');
  assert.equal(github.ler('assets/img/produtos/t-azul.jpg'), 'azul', 'a que ficou continua');
  assert.ok(github.ler('assets/img/produtos/' + nova) !== undefined);
  assert.equal(github.estado.patches, 1, 'um commit só');
  assert.equal(github.commits.get(github.estado.ref).message, 'Painel (cliente): produto BM-24 editado - T-shirt de corações');
  assert.equal(h.ultima.p_tipo, 'produto_editado');
  assert.equal(h.ultima.p_resumo, 'Produto BM-24 editado: T-shirt de corações');
  assert.deepEqual(h.ultima.p_dados.antes, comDestaque().produtos[1]);
  assert.deepEqual(h.ultima.p_dados.apagadas.map((x) => x.caminho), ['assets/img/produtos/t-verde.jpg', 'assets/img/produtos/mini/t-verde.webp']);
  assert.equal(e.chamadas.emails[0].corpo.subject, 'Loja da Ana: Produto BM-24 editado: T-shirt de corações');

  // depois de uma promoção no mesmo produto, a edição só se desfaz depois de desfazer a promoção
  const promo = ambiente({ github, rpcs: { painel_mudanca: h.rpcs.painel_mudanca } });
  assert.equal((await chamar(promo, { acao: 'promocao', site: SITE_ID, ref: 'BM-24', promocao: 30 })).status, 200);
  const r = await chamar(e, { acao: 'desfazer', site: SITE_ID, mudanca: MUDANCA_ID });
  assert.deepEqual([r.status, r.dados.erro], [409, 'mudou_depois']);
  assert.equal((await chamar(promo, { acao: 'promocao', site: SITE_ID, ref: 'BM-24', promocao: null })).status, 200);

  const volta = await chamar(e, { acao: 'desfazer', site: SITE_ID, mudanca: MUDANCA_ID });
  assert.equal(volta.status, 200, JSON.stringify(volta.dados));
  assert.deepEqual(github.catalogo().produtos[1], comDestaque().produtos[1], 'o produto volta como era');
  assert.equal(github.ler('assets/img/produtos/t-verde.jpg'), 'verde', 'a foto apagada volta (mesmo arquivo)');
  assert.equal(github.ler('assets/img/produtos/mini/t-verde.webp'), 'mini-verde');
  assert.equal(github.ler('assets/img/produtos/' + nova), undefined, 'a foto nova sai');
  assert.equal(github.commits.get(github.estado.ref).message, 'Painel (cliente): desfeita a edição de BM-24');
});

test('editar: recusa foto que não é do produto, dados ruins e edição sem mudança, sem escrever', async () => {
  const e = ambiente({ github: githubFalso(CATALOGO, FOTOS_BM24) });
  const bolsa = { nome: 'Bolsa transversal', cat: 'bolsas', preco: 199, descricao: 'Bolsa de couro.', tamanhos: [], cores: [] };
  const casos = [
    [{ ref: 'BM-24', produto: bolsa, fotos: [{ manter: 'bolsa.jpg' }] }, 'foto_invalida'],
    [{ ref: 'BM-01', produto: bolsa, fotos: [{ manter: '../config.js' }] }, 'foto_invalida'],
    [{ ref: 'BM-01', produto: bolsa, fotos: [{ manter: 'bolsa.jpg' }, { manter: 'bolsa.jpg' }] }, 'foto_invalida'],
    [{ ref: 'BM-01', produto: bolsa, fotos: [] }, 'fotos_invalidas'],
    [{ ref: 'BM-01', produto: bolsa, fotos: [jpegFalso(900, 900)] }, 'foto_invalida'],
    [{ ref: 'BM-01', produto: { ...bolsa, nome: 'ab' }, fotos: [{ manter: 'bolsa.jpg' }] }, 'nome_invalido'],
    [{ ref: 'BM-01', produto: { ...bolsa, promocao: 199 }, fotos: [{ manter: 'bolsa.jpg' }] }, 'promocao_invalida'],
    [{ ref: 'BM-01', produto: { ...bolsa, cores: [{ nome: 'Preta', foto: 1 }] }, fotos: [{ manter: 'bolsa.jpg' }] }, 'cores_invalidas'],
    [{ ref: 'BM-99', produto: bolsa, fotos: [{ manter: 'bolsa.jpg' }] }, 'produto_nao_encontrado'],
    [{ ref: 'BM-01', produto: bolsa, fotos: [{ manter: 'bolsa.jpg' }] }, 'sem_mudanca_produto'],
  ];
  for (const [corpo, erro] of casos) {
    const r = await chamar(e, { acao: 'editar', site: SITE_ID, ...corpo });
    assert.equal(r.dados.erro, erro, JSON.stringify(corpo).slice(0, 120));
  }
  assert.equal(e.github.estado.escritas, 0);
});

test('excluir: tira o produto e as fotos, a ref não volta a ser usada; desfazer devolve tudo no mesmo lugar', async () => {
  const github = githubFalso(CATALOGO, FOTOS_BM24);
  const h = comHistorico();
  const e = ambiente({ github, rpcs: h.rpcs });
  const r = await chamar(e, { acao: 'excluir', site: SITE_ID, ref: 'BM-24' });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
  const cat = github.catalogo();
  assert.deepEqual(cat.produtos.map((p) => p.ref), ['BM-01']);
  assert.deepEqual(cat.refs_excluidas, ['BM-24', 'BM-25']);
  for (const f of ['t-azul.jpg', 't-verde.jpg', 'mini/t-azul.webp', 'mini/t-verde.webp']) assert.equal(github.ler('assets/img/produtos/' + f), undefined, f);
  assert.equal(github.ler('assets/img/produtos/bolsa.jpg'), 'bolsa');
  assert.equal(github.commits.get(github.estado.ref).message, 'Painel (cliente): produto BM-24 excluído - T-shirt de corações');
  assert.equal(h.ultima.p_resumo, 'Produto BM-24 excluído: T-shirt de corações');
  assert.equal((await chamar(e, { acao: 'catalogo', site: SITE_ID })).dados.proxima_ref, 'BM-26', 'BM-24 e BM-25 não voltam');
  assert.equal(proximaRef([{ ref: 'BM-01' }], ['BM-07']), 'BM-08');
  assert.deepEqual((await chamar(e, { acao: 'excluir', site: SITE_ID, ref: 'BM-01' })).dados, { erro: 'ultimo_produto' });
  assert.deepEqual((await chamar(e, { acao: 'excluir', site: SITE_ID, ref: 'BM-24' })).dados, { erro: 'produto_nao_encontrado' });

  const volta = await chamar(e, { acao: 'desfazer', site: SITE_ID, mudanca: MUDANCA_ID });
  assert.equal(volta.status, 200, JSON.stringify(volta.dados));
  const depois = github.catalogo();
  assert.deepEqual(depois, CATALOGO, 'produto de volta na mesma posição, sem a lista de refs excluídas');
  for (const [f, conteudo] of Object.entries(FOTOS_BM24)) assert.equal(github.ler(f), conteudo, f);
  assert.deepEqual((await chamar(e, { acao: 'desfazer', site: SITE_ID, mudanca: MUDANCA_ID })).dados, { erro: 'ja_no_site' });
});
