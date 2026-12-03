// Lógica da Edge Function painel-site: a Área do cliente (/painel/) atualiza o site do cliente.
//
// Entrada (POST JSON, com o login do cliente em "Authorization: Bearer <access_token>"):
//   { acao: 'inicio' }                                   -> sites que o e-mail pode atualizar
//   { acao: 'catalogo', site }                           -> produtos, categorias e histórico
//   { acao: 'adicionar', site, produto, fotos }          -> novo produto (fotos JPEG 3:4 em base64)
//   { acao: 'promocao', site, ref, promocao }            -> põe/muda (número) ou encerra (null) a promoção
//   { acao: 'desfazer', site, mudanca }                  -> desfaz uma mudança do histórico
//   { acao: 'publicacao', site, commit }                 -> situação da publicação (GitHub Actions)
//
// Segurança:
//   * login só com Google e e-mail confirmado (Supabase Auth); o e-mail precisa estar em sites_acessos;
//   * o catálogo e as fotos vão para o repositório do site (GitHub) com um token que só a função conhece;
//   * tudo o que o cliente manda é validado aqui (texto, preço, tamanhos, cores, fotos JPEG 3:4);
//   * limite de 30 mudanças por hora por site (painel_pode_mudar).
// Cada mudança fica em sites_mudancas e gera um e-mail (Resend) para quem acompanha o site.
import type { Ambiente } from './comum.ts';
import { cabecalhosCors, json, lerAmbiente, rpc } from './comum.ts';

export interface AmbientePainel extends Ambiente {
  githubToken: string;
  githubApiUrl: string;
  resendApiKey: string;
  resendApiUrl: string;
  emailRemetente: string;
}

export function lerAmbientePainel(ler: (nome: string) => string | undefined): AmbientePainel {
  return {
    ...lerAmbiente(ler),
    githubToken: ler('GITHUB_TOKEN_PAINEL') || '',
    githubApiUrl: (ler('GITHUB_API_URL') || 'https://api.github.com').replace(/\/$/, ''),
    resendApiKey: ler('RESEND_API_KEY') || '',
    resendApiUrl: (ler('RESEND_API_URL') || 'https://api.resend.com').replace(/\/$/, ''),
    // Sem domínio próprio verificado no Resend, o remetente de teste só entrega para o dono da conta Resend.
    emailRemetente: ler('EMAIL_REMETENTE') || 'Painel Portfólio BR <onboarding@resend.dev>',
  };
}

// Erro conhecido: vira { erro: codigo } com o status HTTP; o painel traduz o código para uma frase.
export class ErroPainel extends Error {
  status: number;
  constructor(codigo: string, status = 400) {
    super(codigo);
    this.status = status;
  }
}

export const LIMITES = {
  fotos: 8,
  bytesFoto: 1_500_000,
  larguraMinima: 600,
  larguraMaxima: 1800,
  tamanhos: 12,
  cores: 12,
  corpo: 16_000_000,
};

// ----------------------------------------------------------------------------- tipos do catálogo
export interface Cor { nome: string; foto?: number }
export interface Produto {
  ref: string;
  nome: string;
  cat: string;
  categoria: string;
  preco: number;
  promocao?: number;
  fotos?: string[];
  foto?: string;
  cores?: Cor[];
  tamanhos?: string[];
  descricao: string;
  antigas?: Record<string, string>;
  [outro: string]: unknown;
}
export interface Catalogo { categorias?: { cat: string; nome: string }[]; produtos: Produto[]; [outro: string]: unknown }

interface Site {
  id: string; slug: string; nome: string; url: string; repositorio: string; branch: string;
  catalogo: string; pasta_fotos: string; emails_aviso: string[]; papel: 'cliente' | 'dono';
}

// ----------------------------------------------------------------------------- validação
// Texto de uma linha: sem caracteres de controle nem invisíveis (\p{Cc}, \p{Cf}, separadores de linha),
// espaços juntados, entre min e max caracteres.
export function textoLimpo(valor: unknown, min: number, max: number, erro: string): string {
  if (typeof valor !== 'string') throw new ErroPainel(erro);
  const t = valor.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim();
  if (t.length < min || t.length > max) throw new ErroPainel(erro);
  return t;
}

// Preço em reais: número com até 2 casas, de 0,01 a 100.000.
export function precoValido(valor: unknown, erro: string): number {
  const n = typeof valor === 'string' ? Number(valor.replace(',', '.')) : valor;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0.01 || n > 100000) throw new ErroPainel(erro);
  const centavos = Math.round(n * 100);
  if (Math.abs(centavos - n * 100) > 1e-6) throw new ErroPainel(erro);
  return centavos / 100;
}

function semRepetir(lista: string[]): boolean {
  return new Set(lista.map((x) => x.toLocaleLowerCase('pt-BR'))).size === lista.length;
}

// Altura e largura lidas do cabeçalho do JPEG (marcador SOF); null se não for um JPEG válido.
export function dimensoesJpeg(b: Uint8Array): { largura: number; altura: number } | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 8 < b.length) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1];
    if (m === 0xff) { i += 1; continue; }
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) { i += 2; continue; }
    if (m === 0xd9 || m === 0xda) return null; // fim ou início da imagem antes do tamanho
    const tamanho = (b[i + 2] << 8) | b[i + 3];
    if (tamanho < 2) return null;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      return { altura: (b[i + 5] << 8) | b[i + 6], largura: (b[i + 7] << 8) | b[i + 8] };
    }
    i += 2 + tamanho;
  }
  return null;
}

export function base64ParaBytes(b64: string): Uint8Array {
  const binario = atob(b64);
  const bytes = new Uint8Array(binario.length);
  for (let i = 0; i < binario.length; i++) bytes[i] = binario.charCodeAt(i);
  return bytes;
}

// Fotos do produto: 1 a 8 JPEG em base64 (com ou sem "data:image/jpeg;base64,"), proporção 3:4.
export function fotosValidas(fotos: unknown): string[] {
  if (!Array.isArray(fotos) || fotos.length < 1 || fotos.length > LIMITES.fotos) throw new ErroPainel('fotos_invalidas');
  return fotos.map((f) => {
    if (typeof f !== 'string') throw new ErroPainel('foto_invalida');
    const b64 = f.replace(/^data:image\/jpeg;base64,/, '');
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64) || b64.length > LIMITES.bytesFoto * 4 / 3 + 4) throw new ErroPainel('foto_invalida');
    const d = dimensoesJpeg(base64ParaBytes(b64));
    if (!d || d.largura * 4 !== d.altura * 3 || d.largura < LIMITES.larguraMinima || d.largura > LIMITES.larguraMaxima) {
      throw new ErroPainel('foto_invalida');
    }
    return b64;
  });
}

export interface ProdutoNovo {
  nome: string; cat: string; preco: number; promocao?: number; descricao: string; tamanhos: string[]; cores: Cor[];
}

export function produtoValido(e: unknown, categorias: { cat: string }[], quantasFotos: number): ProdutoNovo {
  if (!e || typeof e !== 'object') throw new ErroPainel('produto_invalido');
  const p = e as Record<string, unknown>;
  const nome = textoLimpo(p.nome, 3, 60, 'nome_invalido');
  const cat = typeof p.cat === 'string' && categorias.some((c) => c.cat === p.cat) ? p.cat : '';
  if (!cat) throw new ErroPainel('categoria_invalida');
  const preco = precoValido(p.preco, 'preco_invalido');
  let promocao: number | undefined;
  if (p.promocao !== undefined && p.promocao !== null && p.promocao !== '') {
    promocao = precoValido(p.promocao, 'promocao_invalida');
    if (promocao >= preco) throw new ErroPainel('promocao_invalida');
  }
  const descricao = textoLimpo(p.descricao, 10, 400, 'descricao_invalida');

  const tamanhosEntrada = p.tamanhos ?? [];
  if (!Array.isArray(tamanhosEntrada) || tamanhosEntrada.length > LIMITES.tamanhos) throw new ErroPainel('tamanhos_invalidos');
  const tamanhos = tamanhosEntrada.map((t) => textoLimpo(t, 1, 12, 'tamanhos_invalidos'));
  if (!semRepetir(tamanhos)) throw new ErroPainel('tamanhos_invalidos');

  const coresEntrada = p.cores ?? [];
  if (!Array.isArray(coresEntrada) || coresEntrada.length > LIMITES.cores) throw new ErroPainel('cores_invalidas');
  const cores = coresEntrada.map((c) => {
    if (!c || typeof c !== 'object') throw new ErroPainel('cores_invalidas');
    const cor: Cor = { nome: textoLimpo((c as Cor).nome, 1, 24, 'cores_invalidas') };
    const foto = (c as Cor).foto;
    if (foto !== undefined && foto !== null) {
      if (!Number.isInteger(foto) || foto < 0 || foto >= quantasFotos) throw new ErroPainel('cores_invalidas');
      cor.foto = foto;
    }
    return cor;
  });
  if (!semRepetir(cores.map((c) => c.nome))) throw new ErroPainel('cores_invalidas');
  return { nome, cat, preco, ...(promocao !== undefined ? { promocao } : {}), descricao, tamanhos, cores };
}

// ----------------------------------------------------------------------------- catálogo
export function reais(valor: number): string {
  return 'R$ ' + valor.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function slug(texto: string): string {
  return texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'produto';
}

// Próxima referência: mesmo prefixo das outras (ex.: BM-), número seguinte ao maior já usado
// (inclusive refs antigas, de produtos juntados), com pelo menos 2 dígitos.
export function proximaRef(produtos: Produto[]): string {
  const usadas = produtos.flatMap((p) => [p.ref, ...Object.keys(p.antigas || {})]);
  const prefixos: Record<string, number> = {};
  let maior = 0;
  let digitos = 2;
  for (const r of usadas) {
    const m = /^([A-Za-z]+-)(\d+)$/.exec(r);
    if (!m) continue;
    prefixos[m[1]] = (prefixos[m[1]] || 0) + 1;
    maior = Math.max(maior, Number(m[2]));
    digitos = Math.max(digitos, m[2].length);
  }
  const prefixo = Object.entries(prefixos).sort((a, b) => b[1] - a[1])[0]?.[0] || 'P-';
  return prefixo + String(maior + 1).padStart(digitos, '0');
}

export function categoriasDo(catalogo: Catalogo): { cat: string; nome: string }[] {
  if (Array.isArray(catalogo.categorias) && catalogo.categorias.length) return catalogo.categorias;
  // sem lista: as categorias que os produtos já usam
  const vistas = new Map<string, string>();
  for (const p of catalogo.produtos) if (!vistas.has(p.cat)) vistas.set(p.cat, p.categoria);
  return [...vistas].map(([cat, nome]) => ({ cat, nome }));
}

function acharProduto(catalogo: Catalogo, ref: unknown): Produto {
  const p = typeof ref === 'string' ? catalogo.produtos.find((x) => x.ref === ref) : undefined;
  if (!p) throw new ErroPainel('produto_nao_encontrado', 404);
  return p;
}

// Acrescenta o produto ao catálogo; devolve o produto gravado e os nomes dos arquivos das fotos.
export function acrescentarProduto(catalogo: Catalogo, novo: ProdutoNovo, quantasFotos: number): { produto: Produto; arquivos: string[] } {
  const ref = proximaRef(catalogo.produtos);
  const categorias = categoriasDo(catalogo);
  // o rótulo da categoria segue o dos produtos que já existem (ex.: "Bolsas de couro")
  const categoria = catalogo.produtos.find((p) => p.cat === novo.cat)?.categoria
    || categorias.find((c) => c.cat === novo.cat)?.nome || novo.cat;
  const arquivos = Array.from({ length: quantasFotos }, (_, i) => `${slug(novo.nome)}-${ref.toLowerCase()}-${i + 1}.jpg`);
  const produto: Produto = {
    ref, nome: novo.nome, cat: novo.cat, categoria, preco: novo.preco,
    ...(novo.promocao !== undefined ? { promocao: novo.promocao } : {}),
    fotos: arquivos, cores: novo.cores, tamanhos: novo.tamanhos, descricao: novo.descricao,
  };
  catalogo.produtos.push(produto);
  return { produto, arquivos };
}

// Põe, muda (valor) ou encerra (null) a promoção. Devolve o antes e o depois.
export function mudarPromocao(catalogo: Catalogo, ref: unknown, valor: unknown): { produto: Produto; antes: number | null; depois: number | null } {
  const produto = acharProduto(catalogo, ref);
  const antes = typeof produto.promocao === 'number' ? produto.promocao : null;
  if (valor === null) {
    if (antes === null) throw new ErroPainel('sem_promocao', 409);
    delete produto.promocao;
    return { produto, antes, depois: null };
  }
  const depois = precoValido(valor, 'promocao_invalida');
  if (depois >= produto.preco) throw new ErroPainel('promocao_invalida');
  if (depois === antes) throw new ErroPainel('sem_mudanca', 409);
  produto.promocao = depois;
  return { produto, antes, depois };
}

// ----------------------------------------------------------------------------- GitHub
type Requisicao = (metodo: string, caminho: string, corpo?: unknown) => Promise<{ status: number; dados: any }>;

function clienteGitHub(amb: AmbientePainel, f: typeof fetch): Requisicao {
  return async (metodo, caminho, corpo) => {
    const r = await f(amb.githubApiUrl + caminho, {
      method: metodo,
      headers: {
        Authorization: 'Bearer ' + amb.githubToken,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'portfolio-br-painel',
        ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
    });
    const texto = await r.text();
    let dados = null;
    try { dados = texto ? JSON.parse(texto) : null; } catch { dados = null; }
    return { status: r.status, dados };
  };
}

function exigir(r: { status: number; dados: any }, onde: string): any {
  if (r.status < 200 || r.status >= 300) {
    console.error('painel-site: GitHub respondeu', r.status, 'em', onde);
    throw new ErroPainel('falha_github', 502);
  }
  return r.dados;
}

function textoDeBase64(b64: string): string {
  return new TextDecoder().decode(base64ParaBytes(b64.replace(/\s/g, '')));
}

const caminhoArquivo = (caminho: string) => caminho.split('/').map(encodeURIComponent).join('/');

async function lerCatalogo(gh: Requisicao, site: Site, ref: string): Promise<Catalogo> {
  const d = exigir(await gh('GET', `/repos/${site.repositorio}/contents/${caminhoArquivo(site.catalogo)}?ref=${encodeURIComponent(ref)}`), 'catálogo');
  let catalogo: Catalogo;
  try {
    catalogo = JSON.parse(textoDeBase64(String(d.content || '')));
  } catch {
    throw new ErroPainel('catalogo_invalido', 502);
  }
  if (!catalogo || !Array.isArray(catalogo.produtos)) throw new ErroPainel('catalogo_invalido', 502);
  return catalogo;
}

interface Plano {
  catalogo: Catalogo;
  fotos?: { caminho: string; sha: string }[];
  apagar?: string[]; // apagados só se existirem no repositório
  mensagem: string;
}

// Grava o catálogo (e fotos) num commit novo no branch do site. Se o branch andar no meio
// (ex.: a publicação guardou as páginas geradas), lê de novo e refaz a mudança (até 3 vezes).
async function gravarNoGitHub(gh: Requisicao, site: Site, montar: (catalogo: Catalogo) => Plano): Promise<{ commit: string; plano: Plano }> {
  const repo = `/repos/${site.repositorio}`;
  for (let tentativa = 0; tentativa < 3; tentativa++) {
    const atual = exigir(await gh('GET', `${repo}/git/ref/heads/${caminhoArquivo(site.branch)}`), 'ref').object.sha as string;
    const arvoreAtual = exigir(await gh('GET', `${repo}/git/commits/${atual}`), 'commit').tree.sha as string;
    const plano = montar(await lerCatalogo(gh, site, atual));
    const itens: Record<string, unknown>[] = [
      { path: site.catalogo, mode: '100644', type: 'blob', content: JSON.stringify(plano.catalogo, null, 2) + '\n' },
      ...(plano.fotos || []).map((x) => ({ path: x.caminho, mode: '100644', type: 'blob', sha: x.sha })),
    ];
    if (plano.apagar && plano.apagar.length) {
      const existentes = new Set((exigir(await gh('GET', `${repo}/git/trees/${arvoreAtual}?recursive=1`), 'árvore').tree as { path: string }[])
        .map((x) => x.path));
      for (const caminho of plano.apagar) if (existentes.has(caminho)) itens.push({ path: caminho, mode: '100644', type: 'blob', sha: null });
    }
    const arvore = exigir(await gh('POST', `${repo}/git/trees`, { base_tree: arvoreAtual, tree: itens }), 'nova árvore').sha as string;
    const commit = exigir(await gh('POST', `${repo}/git/commits`, { message: plano.mensagem, tree: arvore, parents: [atual] }), 'novo commit').sha as string;
    const r = await gh('PATCH', `${repo}/git/refs/heads/${caminhoArquivo(site.branch)}`, { sha: commit, force: false });
    if (r.status === 200) return { commit, plano };
    if (r.status !== 422 && r.status !== 409) exigir(r, 'atualizar o branch');
  }
  throw new ErroPainel('conflito_github', 409);
}

// ----------------------------------------------------------------------------- e-mail (Resend)
async function avisar(amb: AmbientePainel, f: typeof fetch, site: Site, autor: string, assunto: string, painelUrl: string): Promise<boolean> {
  if (!amb.resendApiKey || !site.emails_aviso || !site.emails_aviso.length) return false;
  const quando = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
  try {
    const r = await f(amb.resendApiUrl + '/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + amb.resendApiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: amb.emailRemetente,
        to: site.emails_aviso,
        subject: `${site.nome}: ${assunto}`.slice(0, 200),
        text: [
          assunto, '',
          `Feito por: ${autor}`,
          `Quando: ${quando}`, '',
          `O site atualiza sozinho em alguns minutos: ${site.url}`,
          `Para ver o histórico ou desfazer: ${painelUrl}`,
        ].join('\n'),
      }),
    });
    if (!r.ok) console.error('painel-site: Resend respondeu', r.status);
    return r.ok;
  } catch (e) {
    console.error('painel-site: falha no e-mail', e instanceof Error ? e.message : e);
    return false;
  }
}

// ----------------------------------------------------------------------------- login
async function usuarioDoLogin(amb: AmbientePainel, f: typeof fetch, token: string): Promise<string> {
  const r = await f(`${amb.supabaseUrl}/auth/v1/user`, { headers: { apikey: amb.chaveServico, Authorization: 'Bearer ' + token } });
  if (r.status === 401 || r.status === 403) throw new ErroPainel('sessao_expirada', 401);
  if (!r.ok) throw new ErroPainel('falha_login', 502);
  const u = await r.json();
  const provedores: unknown[] = (u && u.app_metadata && (u.app_metadata.providers || [u.app_metadata.provider])) || [];
  if (!u || typeof u.email !== 'string' || !u.email_confirmed_at || !provedores.includes('google')) {
    throw new ErroPainel('login_google', 403);
  }
  return u.email.toLowerCase();
}

// ----------------------------------------------------------------------------- ações
function resumoMudanca(tipo: string, p: Produto, antes: number | null, depois: number | null): string {
  if (tipo === 'produto_novo') return `Novo produto ${p.ref}: ${p.nome} (${reais(p.preco)})`.slice(0, 300);
  if (tipo === 'promocao') {
    return `${antes === null ? 'Promoção' : 'Promoção mudou'} em ${p.ref} ${p.nome}: de ${reais(p.preco)} por ${reais(depois as number)}`.slice(0, 300);
  }
  return `Fim da promoção de ${p.ref} ${p.nome}: volta a ${reais(p.preco)}`.slice(0, 300);
}

const quem = (site: Site) => (site.papel === 'dono' ? 'Portfólio BR' : 'cliente');

async function registrar(
  amb: AmbientePainel, f: typeof fetch, site: Site, email: string, tipo: string, ref: string, resumo: string,
  dados: unknown, commit: string,
): Promise<{ id: string; email_enviado: boolean }> {
  const id = await rpc(amb, 'painel_registrar', {
    p_site: site.id, p_email: email, p_papel: site.papel, p_tipo: tipo, p_ref: ref, p_resumo: resumo, p_dados: dados, p_commit: commit,
  }, f) as string;
  const enviado = await avisar(amb, f, site, `${email} (${site.papel})`, resumo, amb.siteUrl + 'painel/');
  if (enviado) await rpc(amb, 'painel_marcar_email', { p_id: id, p_enviado: true }, f);
  return { id, email_enviado: enviado };
}

async function exigirLimite(amb: AmbientePainel, f: typeof fetch, site: Site) {
  if (!(await rpc(amb, 'painel_pode_mudar', { p_site: site.id }, f))) throw new ErroPainel('muitas_mudancas', 429);
}

async function acaoCatalogo(amb: AmbientePainel, f: typeof fetch, gh: Requisicao, site: Site) {
  const catalogo = await lerCatalogo(gh, site, site.branch);
  const historico = await rpc(amb, 'painel_historico', { p_site: site.id, p_limite: 30 }, f) as Record<string, unknown>[];
  return {
    site: { id: site.id, nome: site.nome, url: site.url },
    categorias: categoriasDo(catalogo),
    proxima_ref: proximaRef(catalogo.produtos),
    produtos: catalogo.produtos.map((p) => ({
      ref: p.ref, nome: p.nome, cat: p.cat, categoria: p.categoria, preco: p.preco,
      promocao: typeof p.promocao === 'number' ? p.promocao : null,
      cores: (p.cores || []).map((c) => c.nome), tamanhos: p.tamanhos || [],
    })),
    historico: historico.map((h) => ({
      id: h.id, tipo: h.tipo, ref: h.ref, resumo: h.resumo, autor: h.autor_papel, commit: h.commit_sha,
      criado_em: h.criado_em, desfeita_em: h.desfeita_em,
    })),
  };
}

async function acaoAdicionar(amb: AmbientePainel, f: typeof fetch, gh: Requisicao, site: Site, email: string, c: Record<string, unknown>) {
  const fotos = fotosValidas(c.fotos);
  // valida antes de gravar qualquer coisa (as categorias vêm do catálogo atual)
  const novo = produtoValido(c.produto, categoriasDo(await lerCatalogo(gh, site, site.branch)), fotos.length);
  await exigirLimite(amb, f, site);
  // fotos primeiro: o conteúdo não depende do catálogo, então uma nova tentativa não reenvia
  const shas = await Promise.all(fotos.map(async (b64) =>
    exigir(await gh('POST', `/repos/${site.repositorio}/git/blobs`, { content: b64, encoding: 'base64' }), 'foto').sha as string));
  let gravado: { produto: Produto; arquivos: string[] } | null = null;
  const { commit } = await gravarNoGitHub(gh, site, (catalogo) => {
    gravado = acrescentarProduto(catalogo, produtoValido(c.produto, categoriasDo(catalogo), fotos.length), fotos.length);
    return {
      catalogo,
      fotos: gravado.arquivos.map((nome, i) => ({ caminho: `${site.pasta_fotos}/${nome}`, sha: shas[i] })),
      mensagem: `Painel (${quem(site)}): novo produto ${gravado.produto.ref} - ${gravado.produto.nome}`,
    };
  });
  const { produto, arquivos } = gravado as unknown as { produto: Produto; arquivos: string[] };
  const resumo = resumoMudanca('produto_novo', produto, null, null);
  const r = await registrar(amb, f, site, email, 'produto_novo', produto.ref, resumo,
    { produto, arquivos: arquivos.map((n) => `${site.pasta_fotos}/${n}`) }, commit);
  return { ok: true, ref: produto.ref, commit, mudanca: r.id, resumo, email_enviado: r.email_enviado, url: `${site.url.replace(/\/?$/, '/')}produtos.html#${produto.ref}` };
}

async function acaoPromocao(amb: AmbientePainel, f: typeof fetch, gh: Requisicao, site: Site, email: string, c: Record<string, unknown>) {
  if (c.promocao !== null) precoValido(c.promocao, 'promocao_invalida');
  await exigirLimite(amb, f, site);
  let mudou: { produto: Produto; antes: number | null; depois: number | null } | null = null;
  const { commit } = await gravarNoGitHub(gh, site, (catalogo) => {
    mudou = mudarPromocao(catalogo, c.ref, c.promocao);
    const p = mudou.produto;
    return {
      catalogo,
      mensagem: mudou.depois === null
        ? `Painel (${quem(site)}): fim da promoção de ${p.ref}`
        : `Painel (${quem(site)}): promoção de ${p.ref} por ${reais(mudou.depois)}`,
    };
  });
  const { produto, antes, depois } = mudou as unknown as { produto: Produto; antes: number | null; depois: number | null };
  const tipo = depois === null ? 'fim_promocao' : 'promocao';
  const resumo = resumoMudanca(tipo, produto, antes, depois);
  const r = await registrar(amb, f, site, email, tipo, produto.ref, resumo, { antes, depois }, commit);
  return { ok: true, ref: produto.ref, commit, mudanca: r.id, resumo, email_enviado: r.email_enviado };
}

async function acaoDesfazer(amb: AmbientePainel, f: typeof fetch, gh: Requisicao, site: Site, email: string, c: Record<string, unknown>) {
  if (typeof c.mudanca !== 'string' || !/^[0-9a-f-]{36}$/i.test(c.mudanca)) throw new ErroPainel('mudanca_nao_encontrada', 404);
  const linhas = await rpc(amb, 'painel_mudanca', { p_site: site.id, p_id: c.mudanca }, f) as Record<string, any>[];
  const m = linhas[0];
  if (!m) throw new ErroPainel('mudanca_nao_encontrada', 404);
  if (m.desfeita_em) throw new ErroPainel('ja_desfeita', 409);
  await exigirLimite(amb, f, site);

  const { commit } = await gravarNoGitHub(gh, site, (catalogo) => {
    if (m.tipo === 'produto_novo') {
      const i = catalogo.produtos.findIndex((p) => p.ref === m.ref);
      if (i < 0) throw new ErroPainel('ja_removido', 409);
      const [produto] = catalogo.produtos.splice(i, 1);
      // as fotos do produto e as miniaturas que a publicação gerou para elas
      const pasta = site.pasta_fotos + '/';
      const fotos = ((m.dados && m.dados.arquivos) || []).filter((x: unknown) => typeof x === 'string' && x.startsWith(pasta) && !x.includes('..'));
      const minis = fotos.map((x: string) => `${pasta}mini/${x.slice(pasta.length).replace(/\.\w+$/, '')}.webp`);
      return { catalogo, apagar: [...fotos, ...minis], mensagem: `Painel (${quem(site)}): desfeito o produto ${produto.ref}` };
    }
    const produto = acharProduto(catalogo, m.ref);
    const atual = typeof produto.promocao === 'number' ? produto.promocao : null;
    const { antes, depois } = (m.dados || {}) as { antes: number | null; depois: number | null };
    if (atual !== (depois ?? null)) throw new ErroPainel('mudou_depois', 409);
    if (antes === null || antes === undefined) delete produto.promocao;
    else if (antes < produto.preco) produto.promocao = antes;
    else throw new ErroPainel('mudou_depois', 409);
    return { catalogo, mensagem: `Painel (${quem(site)}): desfeita a mudança de promoção de ${produto.ref}` };
  });
  if (!(await rpc(amb, 'painel_marcar_desfeita', { p_id: m.id, p_email: email, p_commit: commit }, f))) {
    throw new ErroPainel('ja_desfeita', 409);
  }
  const resumo = `Desfeito: ${m.resumo}`.slice(0, 300);
  const enviado = await avisar(amb, f, site, `${email} (${site.papel})`, resumo, amb.siteUrl + 'painel/');
  return { ok: true, commit, resumo, email_enviado: enviado };
}

// Situação da publicação do commit (GitHub Actions): na_fila, publicando, no_ar, substituida ou falhou.
// Sem permissão de leitura do Actions: "desconhecido".
async function acaoPublicacao(gh: Requisicao, site: Site, c: Record<string, unknown>) {
  if (typeof c.commit !== 'string' || !/^[0-9a-f]{40}$/.test(c.commit)) throw new ErroPainel('commit_invalido');
  const r = await gh('GET', `/repos/${site.repositorio}/actions/runs?branch=${encodeURIComponent(site.branch)}&event=push&per_page=10`);
  if (r.status !== 200 || !r.dados || !Array.isArray(r.dados.workflow_runs)) return { estado: 'desconhecido' };
  const run = (r.dados.workflow_runs as Record<string, unknown>[]).find((x) => x.head_sha === c.commit);
  if (!run) return { estado: 'na_fila' };
  if (run.status !== 'completed') return { estado: 'publicando' };
  if (run.conclusion === 'success') return { estado: 'no_ar' };
  // na fila de publicação, uma mudança mais nova substitui a que esperava; a mais nova publica as duas
  return { estado: run.conclusion === 'cancelled' ? 'substituida' : 'falhou' };
}

// ----------------------------------------------------------------------------- handler
export function criarHandlerPainelSite(amb: AmbientePainel, f: typeof fetch = fetch) {
  const gh = clienteGitHub(amb, f);
  return async (req: Request): Promise<Response> => {
    const cors = cabecalhosCors(req.headers.get('origin'), amb);
    if (req.method === 'OPTIONS') return new Response(null, { status: cors ? 204 : 403, headers: cors ?? {} });
    if (!cors) return json({ erro: 'origem_nao_permitida' }, 403);
    if (req.method !== 'POST') return json({ erro: 'metodo_nao_permitido' }, 405, cors);
    if (!amb.supabaseUrl || !amb.chaveServico || !amb.githubToken) return json({ erro: 'configuracao' }, 500, cors);
    if (Number(req.headers.get('content-length') || 0) > LIMITES.corpo) return json({ erro: 'pedido_grande' }, 413, cors);

    const token = /^Bearer\s+(\S+)$/i.exec(req.headers.get('authorization') || '')?.[1];
    if (!token) return json({ erro: 'sessao_expirada' }, 401, cors);

    let c: Record<string, unknown>;
    try {
      const texto = await req.text();
      if (texto.length > LIMITES.corpo) return json({ erro: 'pedido_grande' }, 413, cors);
      c = JSON.parse(texto);
      if (!c || typeof c !== 'object' || Array.isArray(c)) throw new Error('corpo');
    } catch {
      return json({ erro: 'json_invalido' }, 400, cors);
    }

    try {
      const email = await usuarioDoLogin(amb, f, token);
      const sites = await rpc(amb, 'painel_sites', { p_email: email }, f) as Site[];
      if (!sites.length) throw new ErroPainel('sem_acesso', 403);
      if (c.acao === 'inicio') {
        return json({ email, sites: sites.map((s) => ({ id: s.id, nome: s.nome, url: s.url, papel: s.papel })) }, 200, cors);
      }
      const site = sites.find((s) => s.id === c.site);
      if (!site) throw new ErroPainel('sem_acesso', 403);
      switch (c.acao) {
        case 'catalogo': return json(await acaoCatalogo(amb, f, gh, site), 200, cors);
        case 'adicionar': return json(await acaoAdicionar(amb, f, gh, site, email, c), 200, cors);
        case 'promocao': return json(await acaoPromocao(amb, f, gh, site, email, c), 200, cors);
        case 'desfazer': return json(await acaoDesfazer(amb, f, gh, site, email, c), 200, cors);
        case 'publicacao': return json(await acaoPublicacao(gh, site, c), 200, cors);
        default: throw new ErroPainel('acao_invalida');
      }
    } catch (e) {
      if (e instanceof ErroPainel) return json({ erro: e.message }, e.status, cors);
      console.error('painel-site: erro inesperado', e instanceof Error ? e.message : e);
      return json({ erro: 'falha_interna' }, 500, cors);
    }
  };
}
