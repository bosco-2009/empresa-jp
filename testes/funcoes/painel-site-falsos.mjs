// Simuladores da Área do cliente usados pelos testes da função painel-site e pelo teste no navegador
// (testes/e2e/area-cliente.test.js): JPEG mínimo, catálogo de exemplo e GitHub em memória (repositório dono/loja).
import assert from 'node:assert/strict';

// JPEG mínimo: SOI, APP0 e SOF0 com as dimensões (o suficiente para conferir a proporção)
export function jpegFalso(largura, altura) {
  const b = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 1, 1, 0, 0, 1, 0, 1, 0, 0,
    0xff, 0xc0, 0x00, 0x11, 0x08, altura >> 8, altura & 255, largura >> 8, largura & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1,
    0xff, 0xd9];
  return Buffer.from(b).toString('base64');
}

export const CATALOGO = {
  categorias: [{ cat: 'vestidos', nome: 'Vestidos' }, { cat: 'praia', nome: 'Moda praia' }, { cat: 'bolsas', nome: 'Bolsas' }],
  produtos: [
    { ref: 'BM-01', nome: 'Bolsa transversal', cat: 'bolsas', categoria: 'Bolsas de couro', preco: 199.0, fotos: ['bolsa.jpg'], cores: [], tamanhos: [], descricao: 'Bolsa de couro.' },
    { ref: 'BM-24', nome: 'T-shirt de corações', cat: 'vestidos', categoria: 'Vestidos', preco: 30, promocao: 25, fotos: ['t-azul.jpg', 't-verde.jpg'],
      cores: [{ nome: 'Azul', foto: 0 }, { nome: 'Verde', foto: 1 }], tamanhos: [], descricao: 'T-shirt.', antigas: { 'BM-25': 'Verde' } },
  ],
};

// ----------------------------------------------------------------------------- GitHub em memória
export function githubFalso(catalogo = CATALOGO, extras = {}) {
  let n = 0;
  const novoSha = () => (++n).toString(16).padStart(40, '0');
  const blobs = new Map();
  const arvores = new Map();
  const commits = new Map();
  const blob = (b64) => { const sha = novoSha(); blobs.set(sha, b64); return sha; };
  const texto64 = (t) => Buffer.from(t, 'utf8').toString('base64');
  const inicial = new Map([['dados/produtos.json', blob(texto64(JSON.stringify(catalogo, null, 2)))]]);
  for (const [caminho, conteudo] of Object.entries(extras)) inicial.set(caminho, blob(texto64(conteudo)));
  const t0 = novoSha();
  arvores.set(t0, inicial);
  const c0 = novoSha();
  commits.set(c0, { tree: t0, parents: [], message: 'inicial' });
  const estado = { ref: c0, patches: 0, escritas: 0, antesDoPatch: null, runs: { status: 200, corpo: { workflow_runs: [] } } };

  const arquivosDe = (refOuSha) => arvores.get(commits.get(refOuSha === 'main' ? estado.ref : refOuSha).tree);
  const ler = (caminho, ref = 'main') => {
    const sha = arquivosDe(ref).get(caminho);
    return sha === undefined ? undefined : Buffer.from(blobs.get(sha), 'base64').toString('utf8');
  };
  // outro commit chega no main (ex.: a publicação guardou as páginas geradas)
  const empurrarOutro = (mudar) => {
    const arquivos = new Map(arquivosDe(estado.ref));
    const cat = JSON.parse(ler('dados/produtos.json'));
    mudar(cat);
    arquivos.set('dados/produtos.json', blob(texto64(JSON.stringify(cat, null, 2))));
    const t = novoSha();
    arvores.set(t, arquivos);
    const c = novoSha();
    commits.set(c, { tree: t, parents: [estado.ref], message: 'outro' });
    estado.ref = c;
  };

  async function responder(metodo, caminho, corpo) {
    const base = '/repos/dono/loja';
    if (!caminho.startsWith(base)) return [404, { message: 'outro repositório' }];
    const r = caminho.slice(base.length);
    let m;
    if (metodo === 'GET' && r === '/git/ref/heads/main') return [200, { object: { sha: estado.ref } }];
    if (metodo === 'GET' && (m = /^\/git\/commits\/(\w+)$/.exec(r))) return [200, { sha: m[1], tree: { sha: commits.get(m[1]).tree } }];
    if (metodo === 'GET' && (m = /^\/contents\/(.+)\?ref=(\w+)$/.exec(r))) {
      const sha = arquivosDe(m[2]).get(decodeURIComponent(m[1]));
      if (sha === undefined) return [404, {}];
      return [200, { content: blobs.get(sha).replace(/(.{60})/g, '$1\n'), encoding: 'base64' }];
    }
    if (metodo === 'GET' && (m = /^\/git\/trees\/(\w+)\?recursive=1$/.exec(r))) {
      return [200, { tree: [...arvores.get(m[1])].map(([path, sha]) => ({ path, type: 'blob', sha })) }];
    }
    if (metodo === 'GET' && r.startsWith('/actions/runs?')) return [estado.runs.status, estado.runs.corpo];
    estado.escritas++;
    if (metodo === 'POST' && r === '/git/blobs') {
      assert.equal(corpo.encoding, 'base64');
      return [201, { sha: blob(corpo.content) }];
    }
    if (metodo === 'POST' && r === '/git/trees') {
      const arquivos = new Map(arvores.get(corpo.base_tree));
      for (const item of corpo.tree) {
        if (item.sha === null) {
          if (!arquivos.has(item.path)) return [422, { message: 'apagando arquivo que não existe' }];
          arquivos.delete(item.path);
        } else if (item.content !== undefined) arquivos.set(item.path, blob(texto64(item.content)));
        else arquivos.set(item.path, item.sha);
      }
      const t = novoSha();
      arvores.set(t, arquivos);
      return [201, { sha: t }];
    }
    if (metodo === 'POST' && r === '/git/commits') {
      const c = novoSha();
      commits.set(c, { tree: corpo.tree, parents: corpo.parents, message: corpo.message });
      return [201, { sha: c }];
    }
    if (metodo === 'PATCH' && r === '/git/refs/heads/main') {
      estado.patches++;
      if (estado.antesDoPatch) { const f = estado.antesDoPatch; estado.antesDoPatch = null; f(); }
      assert.equal(corpo.force, false, 'nunca força o push');
      if (commits.get(corpo.sha).parents[0] !== estado.ref) return [422, { message: 'Update is not a fast forward' }];
      estado.ref = corpo.sha;
      return [200, { object: { sha: corpo.sha } }];
    }
    return [404, { message: 'rota falsa inexistente: ' + metodo + ' ' + r }];
  }
  // outro commit põe um arquivo no repositório (ex.: a foto de um produto que já estava no site), conteúdo em base64
  const colocar = (caminho, base64) => {
    const arquivos = new Map(arquivosDe(estado.ref));
    arquivos.set(caminho, blob(base64));
    const t = novoSha();
    arvores.set(t, arquivos);
    const c = novoSha();
    commits.set(c, { tree: t, parents: [estado.ref], message: 'arquivo' });
    estado.ref = c;
  };
  return { estado, ler, commits, empurrarOutro, colocar, responder, catalogo: () => JSON.parse(ler('dados/produtos.json')) };
}
