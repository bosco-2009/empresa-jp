/*
 * painel.js — Área do cliente (/painel/): o cliente atualiza o próprio site pelo celular.
 *
 * Login: conta Google (Supabase Auth, OAuth com PKCE). A sessão fica separada da do /admin/ (storageKey própria).
 * Tudo passa pela Edge Function painel-site, que confere o e-mail em sites_acessos e grava no repositório do site:
 *   inicio, catalogo, adicionar (produto novo com fotos), produto (um produto com as fotos, para editar), editar,
 *   excluir, promocao (pôr, mudar ou encerrar), desfazer, publicacao.
 * Abas: #novo (produto novo, ou o produto em edição), #produtos (editar, promoção, excluir; #promocoes = endereço antigo)
 * e #historico. Fotos: ajustadas em 3:4 pelo painel-recorte.js antes de enviar; as que já estão no site vão por nome.
 * Todo texto vindo da função ou do catálogo é inserido com textContent.
 */
(function () {
  'use strict';

  var CHAVE_SESSAO = 'pbr-area-cliente';
  var CHAVE_SITE = 'pbr_painel_site';
  var MAX_FOTOS = 8;
  var MAX_CORES = 12;
  var MAX_TAMANHOS = 12;
  var TAMANHOS = ['PP', 'P', 'M', 'G', 'GG', 'XG', 'MG', 'Único', '36', '38', '40', '42', '44', '46'];
  var ABAS = ['novo', 'produtos', 'historico'];
  var ABAS_ANTIGAS = { promocoes: 'produtos' };
  var PUBLICACAO = { primeira: 8000, intervalo: 15000, limite: 10 * 60000 };

  // Códigos de erro da função painel-site -> frase para o cliente
  var MENSAGENS = {
    sessao_expirada: 'Sua sessão expirou. Entre de novo.',
    login_google: 'Entre com a sua conta Google para usar o painel.',
    sem_acesso: 'Esta conta não tem acesso a este site.',
    fotos_invalidas: 'Escolha de 1 a 8 fotos.',
    foto_invalida: 'Uma das fotos não pôde ser usada. Ajuste ou troque a foto e tente de novo.',
    nome_invalido: 'O nome precisa ter de 3 a 60 caracteres.',
    categoria_invalida: 'Escolha a categoria.',
    preco_invalido: 'Confira o preço (ex.: 89,90).',
    promocao_invalida: 'O preço da promoção precisa ser menor que o preço normal.',
    descricao_invalida: 'A descrição precisa ter de 10 a 400 caracteres.',
    tamanhos_invalidos: 'Confira os tamanhos: até 12, sem repetir.',
    cores_invalidas: 'Confira as cores: até 12, com nome e sem repetir.',
    produto_invalido: 'Confira os dados do produto.',
    muitas_mudancas: 'Foram muitas mudanças na última hora. Espere um pouco e tente de novo.',
    conflito_github: 'Outra mudança foi gravada ao mesmo tempo. Tente de novo.',
    falha_github: 'Não foi possível gravar no site agora. Tente de novo em alguns minutos.',
    catalogo_invalido: 'O catálogo do site está com problema. Avise a Portfólio BR.',
    produto_nao_encontrado: 'Produto não encontrado. Atualize a página.',
    sem_promocao: 'Este produto já não está em promoção.',
    sem_mudanca: 'Esse já é o preço da promoção.',
    mudanca_nao_encontrada: 'Mudança não encontrada. Atualize a página.',
    ja_desfeita: 'Esta mudança já foi desfeita.',
    ja_removido: 'Este produto já tinha saído do site.',
    mudou_depois: 'Este produto mudou depois. Desfaça antes a mudança mais recente dele.',
    ultimo_produto: 'O site precisa ter ao menos um produto. Adicione outro antes de excluir este.',
    sem_mudanca_produto: 'Nada mudou neste produto.',
    ja_no_site: 'Este produto já está de volta no site.',
    pedido_grande: 'As fotos ficaram grandes demais. Envie menos fotos.',
    configuracao: 'O painel ainda não está configurado. Avise a Portfólio BR.',
    sem_conexao: 'Sem conexão. Confira a internet e tente de novo.',
    foto_ilegivel: 'Não foi possível abrir esta foto. Use uma foto JPG ou PNG.',
    padrao: 'Algo deu errado. Tente de novo em instantes.'
  };
  // Erro da função -> campo do formulário de produto
  var CAMPO_DO_ERRO = {
    fotos_invalidas: 'fotos', foto_invalida: 'fotos', pedido_grande: 'fotos', nome_invalido: 'nome',
    categoria_invalida: 'cat', preco_invalido: 'preco', promocao_invalida: 'promocao',
    descricao_invalida: 'descricao', tamanhos_invalidos: 'tamanhos', cores_invalidas: 'cores'
  };

  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function el(tag, classe, texto, attrs) {
    var e = document.createElement(tag);
    if (classe) e.className = classe;
    if (texto != null) e.textContent = texto;
    if (attrs) Object.keys(attrs).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    return e;
  }
  function icone(nome) {
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'icone');
    svg.setAttribute('aria-hidden', 'true');
    var use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', '#' + nome);
    svg.appendChild(use);
    return svg;
  }
  function oculto(texto) { return el('span', 'visualmente-oculto', texto); }

  var fReais = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  function reais(v) { return fReais.format(v).replace(/ /g, ' '); }
  var fData = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  function quando(iso) { var d = new Date(iso); return isNaN(d) ? '' : fData.format(d).replace(',', ' às'); }

  // "89,90", "R$ 1.299,90" ou "89.9" -> número; vazio -> null; inválido -> NaN
  function lerPreco(texto) {
    var t = String(texto || '').replace(/R\$|\s/gi, '');
    if (!t) return null;
    if (t.indexOf(',') >= 0) t = t.replace(/\./g, '').replace(',', '.');
    if (!/^\d{1,6}(\.\d{1,2})?$/.test(t)) return NaN;
    var n = Math.round(Number(t) * 100) / 100;
    return n >= 0.01 && n <= 100000 ? n : NaN;
  }
  function precoNoCampo(n) { return n.toFixed(2).replace('.', ','); }
  function normalizar(t) { return String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); }
  function textoLimpo(t) { return String(t || '').replace(/\s+/g, ' ').trim(); }

  function ler(chave) { try { return window.localStorage.getItem(chave); } catch (_) { return null; } }
  function gravar(chave, valor) { try { window.localStorage.setItem(chave, valor); } catch (_) { /* modo privado */ } }

  function Erro(codigo, status) {
    var e = new Error(codigo);
    e.codigo = codigo;
    e.status = status || 0;
    return e;
  }
  function mensagem(e) { return MENSAGENS[(e && e.codigo) || (e && e.message)] || MENSAGENS.padrao; }

  // ------------------------------------------------------------------ estado
  var cliente = null;
  var estado = {
    email: '',
    sites: [],
    site: null,
    catalogo: null,
    fotos: [],     // { id, arquivo, recorte, dataUrl, base64 }
    cores: [],     // { id, nome, fotoId }
    enviando: false,
    pedidoCatalogo: 0,
    publicacao: null,
    editando: null // { ref, nome, assinatura }: produto do site aberto no formulário
  };
  var proximoId = 1;

  function mostrarTela(nome) {
    $$('[data-tela]').forEach(function (t) { t.hidden = t.getAttribute('data-tela') !== nome; });
    $$('[data-acoes-sessao]').forEach(function (a) { a.hidden = nome !== 'painel'; });
  }

  // ------------------------------------------------------------------ aplicativo (tela inicial)
  // No Android, o Chrome avisa (beforeinstallprompt) que o painel pode virar aplicativo: o botão "Instalar aplicativo"
  // abre a instalação dele. No iPhone o Safari não deixa o site instalar sozinho: o cartão mostra os passos.
  // Dentro do app instalado (tela cheia) o cartão não aparece; "Agora não" esconde por 30 dias.
  var CHAVE_INSTALAR = 'pbr-painel-instalar-adiado';
  var ADIAR_INSTALAR_MS = 30 * 24 * 60 * 60 * 1000;
  var conviteInstalar = null;
  var instalado = false;

  function noAplicativo() {
    return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
  }
  function ehIphone() {
    var ua = window.navigator.userAgent || '';
    return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && window.navigator.maxTouchPoints > 1);
  }
  function instalarAdiado() {
    var t = Number(ler(CHAVE_INSTALAR));
    return t > 0 && Date.now() - t < ADIAR_INSTALAR_MS;
  }
  function atualizarInstalar() {
    var caixa = $('[data-instalar]');
    if (!caixa) return;
    if (instalado) { caixa.hidden = false; return; }
    var iphone = !conviteInstalar && ehIphone();
    caixa.hidden = noAplicativo() || instalarAdiado() || !(conviteInstalar || iphone);
    $('[data-instalar-botao]', caixa).hidden = !conviteInstalar;
    $('[data-instalar-iphone]', caixa).hidden = !iphone;
  }
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    conviteInstalar = e;
    atualizarInstalar();
  });
  window.addEventListener('appinstalled', function () {
    conviteInstalar = null;
    instalado = true;
    var caixa = $('[data-instalar]');
    if (!caixa) return;
    $('[data-instalar-texto]', caixa).textContent = 'Pronto! O ícone “Meu site” já está na tela inicial do celular.';
    $('[data-instalar-botao]', caixa).hidden = true;
    $('[data-instalar-iphone]', caixa).hidden = true;
    $('[data-instalar-fechar]', caixa).textContent = 'Fechar';
    atualizarInstalar();
  });
  function ligarInstalar() {
    var caixa = $('[data-instalar]');
    if (!caixa) return;
    $('[data-instalar-botao]', caixa).addEventListener('click', function () {
      var convite = conviteInstalar;
      if (!convite) return;
      conviteInstalar = null; // o mesmo convite só abre uma vez; se a pessoa desistir, o Chrome manda outro depois
      convite.prompt();
      atualizarInstalar();
    });
    $('[data-instalar-fechar]', caixa).addEventListener('click', function () {
      if (!instalado) gravar(CHAVE_INSTALAR, String(Date.now()));
      instalado = false;
      caixa.hidden = true;
    });
    atualizarInstalar();
  }

  // ------------------------------------------------------------------ início e login
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
  else iniciar();

  // "Não consegue entrar?": WhatsApp da Portfólio BR com a mensagem do modelo `painel` (só com número válido).
  function ligarAjuda() {
    var cfg = window.PBR_CONFIG || {};
    var contato = cfg.contato || {};
    var numero = String(contato.whatsapp || '');
    if (!/^[0-9]{12,13}$/.test(numero)) return;
    var texto = (contato.whatsappModelos && contato.whatsappModelos.painel) || contato.whatsappMensagem || '';
    var href = 'https://wa.me/' + numero + '?text=' + encodeURIComponent(texto);
    document.querySelectorAll('[data-ajuda-whats-link]').forEach(function (a) { a.href = href; });
    document.querySelectorAll('[data-ajuda-whats]').forEach(function (p) { p.hidden = false; });
  }

  function iniciar() {
    ligarAjuda();
    ligarInstalar();
    if (!window.PBRSupabase || !window.PBRSupabase.configurado()) { mostrarTela('sem-config'); return; }
    ligarControles();

    // Volta do Google com erro (ex.: cancelou): só mensagens fixas, nada do texto da URL vai para a tela.
    var busca = new URLSearchParams(window.location.search);
    var voltouComErro = busca.has('error') || busca.has('error_description');

    window.PBRSupabase.cliente({
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce', storageKey: CHAVE_SESSAO }
    }).then(function (c) {
      cliente = c;
      cliente.auth.onAuthStateChange(function (evento) {
        if (evento === 'SIGNED_OUT') { pararPublicacao(); mostrarLogin(); }
      });
      return cliente.auth.getSession();
    }).then(function (r) {
      limparUrl();
      var sessao = r && r.data && r.data.session;
      if (!sessao) {
        mostrarLogin(voltouComErro || busca.has('code') ? 'O login com Google não foi concluído. Tente de novo.' : '');
        return;
      }
      return abrirPainel(sessao);
    }).catch(function () {
      limparUrl();
      mostrarErroGeral(MENSAGENS.sem_conexao);
    });
  }

  function limparUrl() {
    var busca = new URLSearchParams(window.location.search);
    if (!['code', 'error', 'error_code', 'error_description', 'state'].some(function (k) { return busca.has(k); })) return;
    try { window.history.replaceState(window.history.state, '', window.location.pathname + window.location.hash); } catch (_) { /* ok */ }
  }

  function mostrarLogin(texto) {
    var erro = $('[data-erro-login]');
    erro.textContent = texto || '';
    erro.hidden = !texto;
    mostrarTela('login');
  }

  function mostrarErroGeral(texto) {
    $('[data-erro-texto]').textContent = texto;
    mostrarTela('erro');
  }

  function entrarComGoogle(botao) {
    if (!cliente) return;
    botao.disabled = true;
    botao.setAttribute('data-carregando', '');
    cliente.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.origin + window.location.pathname, queryParams: { prompt: 'select_account' } }
    }).then(function (r) {
      if (r && r.error) throw r.error;
    }).catch(function () {
      botao.disabled = false;
      botao.removeAttribute('data-carregando');
      mostrarLogin('Não foi possível abrir o login do Google. Confira a internet e tente de novo.');
    });
  }

  function sair() {
    if (estado.enviando) return;
    pararPublicacao();
    estado.site = null;
    estado.catalogo = null;
    limparFormulario();
    var fim = function () { mostrarLogin(''); };
    if (!cliente) { fim(); return; }
    encerrarSessao().then(fim);
  }

  // Sem conexão, o signOut do supabase-js devolve erro e mantém a sessão: apaga do aparelho mesmo assim.
  function encerrarSessao() {
    var apagar = function () {
      try { window.localStorage.removeItem(CHAVE_SESSAO); } catch (_) { /* modo privado */ }
    };
    return cliente.auth.signOut({ scope: 'local' }).then(function (r) { if (r && r.error) apagar(); }, apagar);
  }

  // ------------------------------------------------------------------ chamadas à função
  function chamar(acao, dados) {
    if (!cliente) return Promise.reject(Erro('sessao_expirada'));
    return cliente.auth.getSession().then(function (r) {
      var sessao = r && r.data && r.data.session;
      if (!sessao) throw Erro('sessao_expirada', 401);
      var corpo = Object.assign({ acao: acao }, dados || {});
      if (acao !== 'inicio' && estado.site) corpo.site = estado.site.id;
      var config = window.PBR_CONFIG.supabase;
      return window.fetch(config.url.replace(/\/$/, '') + '/functions/v1/painel-site', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + sessao.access_token,
          apikey: config.anonKey,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(corpo)
      }).catch(function () { throw Erro('sem_conexao'); }).then(function (resp) {
        return resp.json().catch(function () { return {}; }).then(function (j) {
          if (!resp.ok) throw Erro(j && typeof j.erro === 'string' ? j.erro : (resp.status === 413 ? 'pedido_grande' : 'padrao'), resp.status);
          return j;
        });
      });
    });
  }

  // Erros que tiram a pessoa do painel; devolve true se tratou.
  function tratarErroDeSessao(e) {
    if (!e) return false;
    if (e.codigo === 'sessao_expirada' || e.codigo === 'login_google') {
      var texto = mensagem(e);
      pararPublicacao();
      encerrarSessao().then(function () { mostrarLogin(texto); });
      return true;
    }
    if (e.codigo === 'sem_acesso') {
      mostrarSemAcesso();
      return true;
    }
    return false;
  }

  function mostrarSemAcesso() {
    pararPublicacao();
    cliente.auth.getSession().then(function (r) {
      var u = r && r.data && r.data.session && r.data.session.user;
      $('[data-email-negado]').textContent = (u && u.email) || estado.email || 'usada';
      mostrarTela('sem-acesso');
    });
  }

  function abrirPainel() {
    mostrarTela('carregando');
    return chamar('inicio').then(function (r) {
      estado.email = r.email || '';
      estado.sites = Array.isArray(r.sites) ? r.sites : [];
      $('[data-email]').textContent = estado.email;
      var lembrado = ler(CHAVE_SITE);
      var site = estado.sites.filter(function (s) { return s.id === lembrado; })[0] || estado.sites[0];
      montarSeletorDeSites(site);
      return trocarSite(site);
    }).catch(function (e) {
      if (!tratarErroDeSessao(e)) mostrarErroGeral(mensagem(e));
    });
  }

  function montarSeletorDeSites(atual) {
    var caixa = $('[data-trocar-site]');
    var select = $('[data-sites]');
    select.textContent = '';
    estado.sites.forEach(function (s) {
      var o = el('option', null, s.nome, { value: s.id });
      if (atual && s.id === atual.id) o.selected = true;
      select.appendChild(o);
    });
    caixa.hidden = estado.sites.length < 2;
  }

  function trocarSite(site) {
    estado.site = site;
    gravar(CHAVE_SITE, site.id);
    $('[data-site-nome]').textContent = site.nome;
    var link = $('[data-site-link]');
    if (/^https:\/\//.test(site.url || '')) { link.href = site.url; link.hidden = false; } else link.hidden = true;
    pararPublicacao();
    limparFormulario();
    return carregarCatalogo(false);
  }

  // silencioso: recarrega depois de uma mudança sem tirar a tela do painel
  function carregarCatalogo(silencioso) {
    var pedido = ++estado.pedidoCatalogo;
    var site = estado.site;
    if (!silencioso) mostrarTela('carregando');
    return chamar('catalogo').then(function (r) {
      if (pedido !== estado.pedidoCatalogo || site !== estado.site) return;
      estado.catalogo = r;
      montarCategorias();
      montarProdutos();
      montarHistorico();
      if (!silencioso) {
        mostrarTela('painel');
        mostrarAba(abaDaUrl(), false);
      }
    }).catch(function (e) {
      if (pedido !== estado.pedidoCatalogo) return;
      if (tratarErroDeSessao(e)) return;
      if (!silencioso) mostrarErroGeral(mensagem(e));
    });
  }

  // ------------------------------------------------------------------ abas
  function abaDaUrl() {
    var h = window.location.hash.replace('#', '');
    h = ABAS_ANTIGAS[h] || h;
    return ABAS.indexOf(h) >= 0 ? h : 'novo';
  }

  function mostrarAba(nome, focar) {
    $$('[data-aba]').forEach(function (s) { s.hidden = s.getAttribute('data-aba') !== nome; });
    $$('[data-aba-link]').forEach(function (a) {
      if (a.getAttribute('data-aba-link') === nome) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    if (focar) {
      var titulo = $('[data-aba="' + nome + '"] h2');
      if (titulo) { titulo.setAttribute('tabindex', '-1'); titulo.focus({ preventScroll: true }); }
    }
  }

  // ------------------------------------------------------------------ confirmação
  function confirmar(titulo, texto, botao) {
    var d = $('[data-confirmar]');
    $('[data-confirmar-titulo]', d).textContent = titulo;
    $('[data-confirmar-texto]', d).textContent = texto;
    $('[data-confirmar-sim]', d).textContent = botao;
    d.returnValue = '';
    return new Promise(function (resolver) {
      d.addEventListener('close', function fechou() {
        d.removeEventListener('close', fechou);
        resolver(d.returnValue === 'sim');
      });
      d.showModal();
      $('[data-confirmar-nao]', d).focus();
    });
  }

  // ------------------------------------------------------------------ situação da publicação
  function mostrarPublicacao(texto, link) {
    var caixa = $('[data-publicacao]');
    var t = $('[data-publicacao-texto]');
    if (t.textContent !== texto) t.textContent = texto;
    var a = $('[data-publicacao-link]');
    if (link && /^https:\/\//.test(link)) { a.href = link; a.hidden = false; } else a.hidden = true;
    caixa.hidden = false;
  }

  function pararPublicacao() {
    if (estado.publicacao && estado.publicacao.timer) clearTimeout(estado.publicacao.timer);
    estado.publicacao = null;
  }

  function acompanharPublicacao(commit, resumo, link) {
    pararPublicacao();
    var p = { commit: commit, link: link, inicio: Date.now(), timer: 0, site: estado.site };
    estado.publicacao = p;
    mostrarPublicacao('Gravado: ' + resumo + '. Publicando no site… costuma levar de 2 a 5 minutos.', null);
    var caixa = $('[data-publicacao]');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    caixa.setAttribute('tabindex', '-1');
    caixa.focus({ preventScroll: true });
    if (!commit) return;

    function verificar() {
      if (estado.publicacao !== p) return;
      chamar('publicacao', { commit: commit }).then(function (r) {
        if (estado.publicacao !== p) return;
        var e = r && r.estado;
        if (e === 'no_ar') { mostrarPublicacao('Pronto: ' + resumo + ' já está no site.', link || p.site.url); pararPublicacao(); return; }
        if (e === 'substituida') { mostrarPublicacao('Gravado: ' + resumo + '. Vai ao ar junto com a mudança seguinte.', null); pararPublicacao(); return; }
        if (e === 'falhou') { mostrarPublicacao('A mudança foi gravada, mas a publicação do site falhou. Avise a Portfólio BR.', null); pararPublicacao(); return; }
        if (e === 'desconhecido') { mostrarPublicacao('Gravado: ' + resumo + '. O site atualiza sozinho em alguns minutos.', null); pararPublicacao(); return; }
        agendar();
      }, function (err) {
        if (estado.publicacao !== p) return;
        if (tratarErroDeSessao(err)) return;
        agendar();
      });
    }
    function agendar() {
      if (Date.now() - p.inicio > PUBLICACAO.limite) {
        mostrarPublicacao('Gravado: ' + resumo + '. A publicação está demorando; confira o site daqui a alguns minutos.', p.site.url);
        pararPublicacao();
        return;
      }
      p.timer = setTimeout(verificar, PUBLICACAO.intervalo);
    }
    p.timer = setTimeout(verificar, PUBLICACAO.primeira);
  }

  // ------------------------------------------------------------------ formulário: categorias, tamanhos
  function montarCategorias() {
    var select = $('[data-categorias]');
    var atual = select.value;
    while (select.options.length > 1) select.remove(1);
    (estado.catalogo.categorias || []).forEach(function (c) {
      select.appendChild(el('option', null, c.nome, { value: c.cat }));
    });
    select.value = atual;
  }

  function montarTamanhos() {
    var caixa = $('[data-tamanhos]');
    TAMANHOS.forEach(function (t, i) {
      var id = 'tamanho-' + i;
      var rotulo = el('label', 'pnl-chip', null, { for: id });
      var entrada = el('input', 'pnl-chip__caixa', null, { id: id, type: 'checkbox', value: t, 'data-tamanho': '' });
      rotulo.appendChild(entrada);
      rotulo.appendChild(el('span', null, t));
      caixa.appendChild(rotulo);
    });
  }

  function tamanhosEscolhidos() {
    var lista = $$('[data-tamanho]:checked').map(function (c) { return c.value; });
    $('[data-outros-tamanhos]').value.split(/[,;]/).forEach(function (t) {
      t = textoLimpo(t);
      if (t) lista.push(t);
    });
    return lista;
  }

  // ------------------------------------------------------------------ formulário: fotos
  function rotuloFoto(i) { return 'Foto ' + (i + 1); }

  function montarFotos() {
    var lista = $('[data-fotos]');
    lista.textContent = '';
    estado.fotos.forEach(function (f, i) {
      var li = el('li', 'pnl-foto');
      if (f.dataUrl) li.appendChild(el('img', 'pnl-foto__img', null, { src: f.dataUrl, alt: rotuloFoto(i), width: '150', height: '200' }));
      else li.appendChild(el('span', 'pnl-foto__sem', rotuloFoto(i) + ' (já no site)'));
      if (i === 0) li.appendChild(el('span', 'pnl-foto__selo', 'Vitrine'));
      var acoes = el('div', 'pnl-foto__acoes');
      if (f.arquivo) { // foto nova: dá para ajustar o enquadramento de novo
        var ajustar = el('button', 'pnl-foto__botao', null, { type: 'button', 'data-foto-ajustar': f.id });
        ajustar.appendChild(icone('i-foto'));
        ajustar.appendChild(oculto('Ajustar ' + rotuloFoto(i).toLowerCase()));
        acoes.appendChild(ajustar);
      }
      if (i > 0) {
        var antes = el('button', 'pnl-foto__botao', null, { type: 'button', 'data-foto-antes': f.id });
        antes.appendChild(icone('i-esquerda'));
        antes.appendChild(oculto('Passar a ' + rotuloFoto(i).toLowerCase() + ' para antes' + (i === 1 ? ' (vira a da vitrine)' : '')));
        acoes.appendChild(antes);
      }
      var remover = el('button', 'pnl-foto__botao', null, { type: 'button', 'data-foto-remover': f.id });
      remover.appendChild(icone('i-fechar'));
      remover.appendChild(oculto('Remover ' + rotuloFoto(i).toLowerCase()));
      acoes.appendChild(remover);
      li.appendChild(acoes);
      lista.appendChild(li);
    });
    var cheio = estado.fotos.length >= MAX_FOTOS;
    $('[data-fotos-entrada]').disabled = cheio || estado.enviando;
    var botao = $('[data-fotos-botao]');
    botao.lastChild.textContent = estado.fotos.length ? (cheio ? ' Limite de 8 fotos' : ' Escolher mais fotos') : ' Escolher fotos';
    botao.classList.toggle('pnl-escolher-fotos--cheio', cheio);
    atualizarOpcoesDasCores();
  }

  function indiceDaFoto(id) {
    for (var i = 0; i < estado.fotos.length; i++) if (estado.fotos[i].id === id) return i;
    return -1;
  }

  function ajustarArquivos(arquivos) {
    var fila = Array.prototype.slice.call(arquivos || []).slice(0, Math.max(0, MAX_FOTOS - estado.fotos.length));
    var sobrou = (arquivos ? arquivos.length : 0) - fila.length;
    limparErroCampo('fotos');
    var i = 0;
    function proxima() {
      if (i >= fila.length) {
        montarFotos();
        if (sobrou > 0) mostrarErroCampo('fotos', 'O limite é de 8 fotos por produto; ' + (sobrou === 1 ? '1 foto ficou' : sobrou + ' fotos ficaram') + ' de fora.');
        $('[data-fotos-entrada]').focus();
        return;
      }
      var arquivo = fila[i];
      var titulo = fila.length > 1 ? '(' + (i + 1) + ' de ' + fila.length + ')' : '';
      i++;
      window.PBRRecorte.abrir(arquivo, { titulo: titulo }).then(function (r) {
        if (r) estado.fotos.push({ id: proximoId++, arquivo: arquivo, recorte: r.estado, dataUrl: r.dataUrl, base64: r.base64 });
        montarFotos();
        proxima();
      }, function (e) {
        mostrarErroCampo('fotos', mensagem(e));
        proxima();
      });
    }
    proxima();
  }

  function reajustarFoto(id) {
    var i = indiceDaFoto(id);
    if (i < 0) return;
    var f = estado.fotos[i];
    window.PBRRecorte.abrir(f.arquivo, { estado: f.recorte, titulo: '(' + rotuloFoto(i) + ')' }).then(function (r) {
      if (r) { f.recorte = r.estado; f.dataUrl = r.dataUrl; f.base64 = r.base64; montarFotos(); }
      var b = $('[data-foto-ajustar="' + id + '"]');
      if (b) b.focus();
    }, function (e) { mostrarErroCampo('fotos', mensagem(e)); });
  }

  // ------------------------------------------------------------------ formulário: cores
  function opcoesDeFoto(select, fotoId) {
    select.textContent = '';
    select.appendChild(el('option', null, 'Sem foto própria', { value: '' }));
    estado.fotos.forEach(function (f, i) {
      var o = el('option', null, rotuloFoto(i), { value: String(f.id) });
      if (f.id === fotoId) o.selected = true;
      select.appendChild(o);
    });
  }

  function atualizarOpcoesDasCores() {
    estado.cores.forEach(function (c) {
      if (c.fotoId && indiceDaFoto(c.fotoId) < 0) c.fotoId = null;
      var select = $('[data-cor-foto="' + c.id + '"]');
      if (select) opcoesDeFoto(select, c.fotoId);
    });
  }

  function montarCores() {
    var lista = $('[data-cores]');
    lista.textContent = '';
    estado.cores.forEach(function (c, i) {
      var li = el('li', 'pnl-cor');
      var idNome = 'cor-nome-' + c.id;
      var idFoto = 'cor-foto-' + c.id;
      var campoNome = el('div', 'pnl-campo pnl-cor__nome');
      campoNome.appendChild(el('label', 'pnl-rotulo pnl-rotulo--pequeno', 'Cor ' + (i + 1), { for: idNome }));
      var nome = el('input', 'pnl-entrada', null, { id: idNome, type: 'text', maxlength: '24', autocapitalize: 'words', placeholder: 'Ex.: Azul', 'data-cor-nome': String(c.id), 'aria-describedby': 'produto-cores-erro' });
      nome.value = c.nome;
      campoNome.appendChild(nome);
      var campoFoto = el('div', 'pnl-campo pnl-cor__foto');
      campoFoto.appendChild(el('label', 'pnl-rotulo pnl-rotulo--pequeno', 'Foto da cor ' + (i + 1), { for: idFoto }));
      var select = el('select', 'pnl-entrada', null, { id: idFoto, 'data-cor-foto': String(c.id) });
      opcoesDeFoto(select, c.fotoId);
      campoFoto.appendChild(select);
      var remover = el('button', 'pnl-cor__remover', null, { type: 'button', 'data-cor-remover': String(c.id) });
      remover.appendChild(icone('i-fechar'));
      remover.appendChild(oculto('Remover a cor ' + (i + 1)));
      li.appendChild(campoNome);
      li.appendChild(campoFoto);
      li.appendChild(remover);
      lista.appendChild(li);
    });
    $('[data-adicionar-cor]').hidden = estado.cores.length >= MAX_CORES;
  }

  // ------------------------------------------------------------------ formulário: validação e envio
  function campoDoErro(nome) { return $('[data-erro-campo="' + nome + '"]'); }
  function entradaDoCampo(nome) {
    var form = $('[data-form-produto]');
    if (nome === 'fotos') return $('[data-fotos-entrada]');
    if (nome === 'tamanhos') return $('[data-outros-tamanhos]');
    if (nome === 'cores') return $('[data-cor-nome]') || $('[data-adicionar-cor]');
    return form.elements[nome];
  }
  function mostrarErroCampo(nome, texto) {
    var p = campoDoErro(nome);
    if (!p) return;
    p.textContent = texto;
    p.hidden = false;
    var entrada = entradaDoCampo(nome);
    if (entrada && /^(INPUT|SELECT|TEXTAREA)$/.test(entrada.tagName)) entrada.setAttribute('aria-invalid', 'true');
  }
  function limparErroCampo(nome) {
    var p = campoDoErro(nome);
    if (!p) return;
    p.hidden = true;
    p.textContent = '';
    var entrada = entradaDoCampo(nome);
    if (entrada && entrada.removeAttribute) entrada.removeAttribute('aria-invalid');
  }

  function lerFormulario() {
    var form = $('[data-form-produto]');
    var erros = {};
    var nome = textoLimpo(form.elements.nome.value);
    var cat = form.elements.cat.value;
    var preco = lerPreco(form.elements.preco.value);
    var promocao = lerPreco(form.elements.promocao.value);
    var descricao = textoLimpo(form.elements.descricao.value);
    var tamanhos = tamanhosEscolhidos();
    var cores = estado.cores.map(function (c) {
      var cor = { nome: textoLimpo(c.nome) };
      var i = c.fotoId ? indiceDaFoto(c.fotoId) : -1;
      if (i >= 0) cor.foto = i;
      if (c.era) cor.era = c.era;
      return cor;
    });

    if (!estado.fotos.length) erros.fotos = 'Escolha ao menos uma foto.';
    if (nome.length < 3) erros.nome = MENSAGENS.nome_invalido;
    if (!cat) erros.cat = MENSAGENS.categoria_invalida;
    if (preco === null || isNaN(preco)) erros.preco = MENSAGENS.preco_invalido;
    if (promocao !== null && (isNaN(promocao) || (!isNaN(preco) && preco !== null && promocao >= preco))) {
      erros.promocao = isNaN(promocao) ? 'Confira o preço da promoção (ex.: 79,90).' : MENSAGENS.promocao_invalida;
    }
    if (descricao.length < 10) erros.descricao = MENSAGENS.descricao_invalida;
    var vistos = {};
    var repetido = tamanhos.some(function (t) { var k = normalizar(t); if (vistos[k]) return true; vistos[k] = 1; return t.length > 12; });
    if (tamanhos.length > MAX_TAMANHOS || repetido) erros.tamanhos = MENSAGENS.tamanhos_invalidos;
    vistos = {};
    var corRuim = cores.some(function (c) { var k = normalizar(c.nome); if (!k || vistos[k]) return true; vistos[k] = 1; return false; });
    if (corRuim) erros.cores = 'Dê um nome a cada cor, sem repetir. Para tirar uma cor, toque no X.';

    var produto = { nome: nome, cat: cat, preco: preco, descricao: descricao, tamanhos: tamanhos, cores: cores };
    if (promocao !== null) produto.promocao = promocao;
    return { erros: erros, produto: produto };
  }

  function limparErrosDoFormulario() {
    ['fotos', 'nome', 'cat', 'preco', 'promocao', 'descricao', 'tamanhos', 'cores'].forEach(limparErroCampo);
    var geral = $('[data-erro-produto]');
    geral.hidden = true;
    geral.textContent = '';
  }

  // Retrato do formulário: na edição, compara com o produto como foi aberto
  function assinatura() {
    return JSON.stringify([lerFormulario().produto, estado.fotos.map(function (f) { return f.existente || 'nova-' + f.id; })]);
  }

  function formularioAlterado() {
    if (estado.editando) return assinatura() !== estado.editando.assinatura;
    var form = $('[data-form-produto]');
    return estado.fotos.length > 0 || estado.cores.length > 0 ||
      ['nome', 'preco', 'promocao', 'descricao'].some(function (n) { return form.elements[n].value.trim() !== ''; });
  }

  function limparFormulario() {
    var form = $('[data-form-produto]');
    form.reset();
    estado.fotos = [];
    estado.cores = [];
    estado.editando = null;
    modoEdicao();
    montarFotos();
    montarCores();
    limparErrosDoFormulario();
    atualizarContador();
  }

  // Textos do formulário: produto novo ou edição de um produto do site
  function modoEdicao() {
    var p = estado.editando;
    $('[data-editando]').hidden = !p;
    if (p) {
      $('[data-editando-nome]').textContent = p.nome;
      $('[data-editando-ref]').textContent = '(' + p.ref + ')';
    }
    $('[data-form-titulo]').textContent = p ? 'Editar produto' : 'Novo produto';
    $('[data-aba-link="novo"]').textContent = p ? 'Editar produto' : 'Novo produto';
    var botao = $('[data-publicar-produto]');
    if (!estado.enviando) botao.lastChild.textContent = p ? ' Salvar alterações' : ' Publicar no site';
    $('[data-form-dica]').textContent = p
      ? 'As mudanças entram no site em poucos minutos. Dá para desfazer no Histórico.'
      : 'O produto entra no site em poucos minutos. Dá para desfazer no Histórico.';
  }

  // Volta para a lista de produtos (depois de salvar ou cancelar a edição)
  function irParaProdutos(ref) {
    window.history.replaceState(null, '', '#produtos');
    mostrarAba('produtos', !ref);
    var b = ref && $('[data-produto="' + ref + '"] [data-editar]');
    if (b) b.focus();
  }

  // Produtos → Editar: busca o produto completo (com as fotos) e abre no formulário
  function abrirEdicao(ref, botao) {
    var produto = produtoPorRef(ref);
    if (!produto || botao.disabled || estado.enviando) return;
    var seguir = formularioAlterado()
      ? confirmar('Descartar o que você está preenchendo?', 'O que ainda não foi salvo no formulário será perdido.', 'Descartar e editar')
      : Promise.resolve(true);
    seguir.then(function (sim) {
      if (!sim) { botao.focus(); return; }
      botao.disabled = true;
      botao.setAttribute('data-carregando', '');
      var site = estado.site;
      chamar('produto', { ref: ref }).then(function (r) {
        if (site !== estado.site) return;
        preencherEdicao(r.produto);
      }, function (e) {
        if (tratarErroDeSessao(e)) return;
        mostrarPublicacao(mensagem(e), null);
        if (e.codigo === 'produto_nao_encontrado') carregarCatalogo(true);
      }).then(function () {
        botao.disabled = false;
        botao.removeAttribute('data-carregando');
      });
    });
  }

  function preencherEdicao(p) {
    limparFormulario();
    var form = $('[data-form-produto]');
    estado.fotos = (p.fotos || []).map(function (f) { return { id: proximoId++, existente: f.arquivo, dataUrl: f.src || '' }; });
    estado.cores = (p.cores || []).map(function (c) {
      var foto = typeof c.foto === 'number' && estado.fotos[c.foto] ? estado.fotos[c.foto].id : null;
      return { id: proximoId++, nome: c.nome, era: c.nome, fotoId: foto };
    });
    form.elements.nome.value = p.nome || '';
    form.elements.cat.value = p.cat || '';
    form.elements.preco.value = typeof p.preco === 'number' ? precoNoCampo(p.preco) : '';
    form.elements.promocao.value = typeof p.promocao === 'number' ? precoNoCampo(p.promocao) : '';
    form.elements.descricao.value = p.descricao || '';
    var outros = [];
    (p.tamanhos || []).forEach(function (t) {
      var chip = $$('[data-tamanho]').filter(function (x) { return x.value === t; })[0];
      if (chip) chip.checked = true;
      else outros.push(t);
    });
    $('[data-outros-tamanhos]').value = outros.join(', ');
    montarFotos();
    montarCores();
    atualizarContador();
    estado.editando = { ref: p.ref, nome: p.nome, assinatura: '' };
    estado.editando.assinatura = assinatura();
    modoEdicao();
    window.history.replaceState(null, '', '#novo');
    mostrarAba('novo', true);
  }

  function cancelarEdicao() {
    var ref = estado.editando && estado.editando.ref;
    if (!ref || estado.enviando) return;
    var seguir = formularioAlterado()
      ? confirmar('Descartar as mudanças?', 'O que você mudou neste produto não será salvo.', 'Descartar')
      : Promise.resolve(true);
    seguir.then(function (sim) {
      if (!sim) { $('[data-cancelar-edicao]').focus(); return; }
      limparFormulario();
      irParaProdutos(ref);
    });
  }

  function atualizarContador() {
    var n = $('[data-form-produto]').elements.descricao.value.length;
    $('[data-contador-descricao]').textContent = n + ' de 400';
  }

  function enviarProduto(ev) {
    ev.preventDefault();
    if (estado.enviando) return;
    limparErrosDoFormulario();
    var lido = lerFormulario();
    var campos = Object.keys(lido.erros);
    if (campos.length) {
      campos.forEach(function (c) { mostrarErroCampo(c, lido.erros[c]); });
      var ordem = ['fotos', 'nome', 'cat', 'preco', 'promocao', 'descricao', 'tamanhos', 'cores'];
      var primeiro = ordem.filter(function (c) { return lido.erros[c]; })[0];
      var alvo = entradaDoCampo(primeiro);
      if (alvo) alvo.focus();
      return;
    }
    var editando = estado.editando;
    if (editando && !formularioAlterado()) {
      var nada = $('[data-erro-produto]');
      nada.textContent = MENSAGENS.sem_mudanca_produto;
      nada.hidden = false;
      return;
    }
    var botao = $('[data-publicar-produto]');
    var textoBotao = botao.lastChild.textContent;
    estado.enviando = true;
    botao.disabled = true;
    botao.setAttribute('data-carregando', '');
    botao.lastChild.textContent = editando ? ' Salvando…' : ' Publicando…';
    montarFotos();
    var site = estado.site;
    var pedido = editando
      ? chamar('editar', {
        ref: editando.ref, produto: lido.produto,
        fotos: estado.fotos.map(function (f) { return f.existente ? { manter: f.existente } : f.base64; })
      })
      : chamar('adicionar', { produto: lido.produto, fotos: estado.fotos.map(function (f) { return f.base64; }) });
    pedido.then(function (r) {
      if (site !== estado.site) return;
      estado.enviando = false;
      limparFormulario();
      if (editando) irParaProdutos(editando.ref);
      acompanharPublicacao(r.commit, r.resumo || (editando ? 'produto ' + r.ref + ' editado' : 'novo produto ' + r.ref), r.url);
      carregarCatalogo(true);
      textoBotao = botao.lastChild.textContent;
    }, function (e) {
      if (tratarErroDeSessao(e)) return;
      var campo = CAMPO_DO_ERRO[e.codigo];
      if (campo) {
        mostrarErroCampo(campo, mensagem(e));
        var alvo = entradaDoCampo(campo);
        if (alvo) alvo.focus();
      } else {
        var geral = $('[data-erro-produto]');
        geral.textContent = mensagem(e);
        geral.hidden = false;
      }
    }).then(function () {
      estado.enviando = false;
      botao.disabled = false;
      botao.removeAttribute('data-carregando');
      botao.lastChild.textContent = textoBotao;
      montarFotos();
    });
  }

  // Produtos → Excluir: sai do site com as fotos (o Histórico devolve)
  function excluir(ref, botao) {
    var produto = produtoPorRef(ref);
    if (!produto || botao.disabled) return;
    confirmar('Excluir este produto?', produto.nome + ' (' + ref + ') sai do site, com as fotos. Se mudar de ideia, é só desfazer no Histórico.', 'Excluir produto').then(function (sim) {
      if (!sim) { botao.focus(); return; }
      botao.disabled = true;
      botao.setAttribute('data-carregando', '');
      var site = estado.site;
      chamar('excluir', { ref: ref }).then(function (r) {
        if (site !== estado.site) return;
        estado.catalogo.produtos = estado.catalogo.produtos.filter(function (p) { return p.ref !== ref; });
        montarProdutos();
        if (estado.editando && estado.editando.ref === ref) limparFormulario();
        acompanharPublicacao(r.commit, r.resumo || ('produto ' + ref + ' excluído'), site.url);
        carregarCatalogo(true);
      }, function (e) {
        if (tratarErroDeSessao(e)) return;
        botao.disabled = false;
        botao.removeAttribute('data-carregando');
        mostrarPublicacao(mensagem(e), null);
        if (e.codigo === 'produto_nao_encontrado') carregarCatalogo(true);
      });
    });
  }

  // ------------------------------------------------------------------ promoções
  function desconto(p) { return Math.round((1 - p.promocao / p.preco) * 100); }

  function montarProdutos() {
    var lista = $('[data-produtos]');
    lista.textContent = '';
    (estado.catalogo.produtos || []).forEach(function (p) { lista.appendChild(itemProduto(p)); });
    filtrarProdutos(false);
  }

  function itemProduto(p) {
    var li = el('li', 'pnl-produto', null, { 'data-produto': p.ref });
    li.setAttribute('data-busca', normalizar(p.ref + ' ' + p.nome + ' ' + (p.categoria || '')));
    var info = el('div', 'pnl-produto__info');
    info.appendChild(el('p', 'pnl-produto__nome', p.nome));
    info.appendChild(el('p', 'pnl-produto__ref', p.ref + (p.categoria ? ' · ' + p.categoria : '')));
    var preco = el('p', 'pnl-produto__preco');
    if (p.promocao !== null && p.promocao !== undefined) {
      var de = el('s', null, reais(p.preco));
      de.insertBefore(oculto('De '), de.firstChild);
      preco.appendChild(de);
      preco.appendChild(document.createTextNode(' '));
      var por = el('strong', null, reais(p.promocao));
      por.insertBefore(oculto('por '), por.firstChild);
      preco.appendChild(por);
      preco.appendChild(el('span', 'pnl-selo', '-' + desconto(p) + '%'));
    } else {
      preco.textContent = reais(p.preco);
    }
    info.appendChild(preco);
    li.appendChild(info);

    var idForm = 'promocao-' + p.ref;
    var acoes = el('div', 'pnl-produto__acoes');
    var editar = el('button', 'botao botao--contorno botao--pequeno', 'Editar', { type: 'button', 'data-editar': p.ref });
    editar.appendChild(oculto(' ' + p.nome));
    acoes.appendChild(editar);
    var emPromocao = p.promocao !== null && p.promocao !== undefined;
    var abrir = el('button', 'botao botao--contorno botao--pequeno', emPromocao ? 'Mudar promoção' : 'Pôr em promoção',
      { type: 'button', 'aria-expanded': 'false', 'aria-controls': idForm, 'data-promocao-abrir': p.ref });
    abrir.appendChild(oculto(' de ' + p.nome));
    acoes.appendChild(abrir);
    if (emPromocao) {
      var encerrar = el('button', 'botao botao--contorno botao--pequeno pnl-botao-perigo', 'Encerrar', { type: 'button', 'data-promocao-encerrar': p.ref });
      encerrar.appendChild(oculto(' a promoção de ' + p.nome));
      acoes.appendChild(encerrar);
    }
    var apagar = el('button', 'botao botao--contorno botao--pequeno pnl-botao-perigo', 'Excluir', { type: 'button', 'data-excluir': p.ref });
    apagar.appendChild(oculto(' ' + p.nome));
    acoes.appendChild(apagar);
    li.appendChild(acoes);

    var form = el('form', 'pnl-produto__form', null, { id: idForm, novalidate: '', 'data-promocao-form': p.ref });
    form.hidden = true;
    var idCampo = 'promocao-valor-' + p.ref;
    var idErro = 'promocao-erro-' + p.ref;
    var campo = el('div', 'pnl-campo');
    campo.appendChild(el('label', 'pnl-rotulo', 'Preço da promoção (R$)', { for: idCampo }));
    var entrada = el('input', 'pnl-entrada', null, { id: idCampo, name: 'valor', type: 'text', inputmode: 'decimal', enterkeyhint: 'done', placeholder: precoNoCampo(p.preco * 0.9), 'aria-describedby': idErro });
    if (emPromocao) entrada.value = precoNoCampo(p.promocao);
    campo.appendChild(entrada);
    form.appendChild(campo);
    var atalhos = el('div', 'pnl-atalhos', null, { role: 'group', 'aria-label': 'Descontos rápidos' });
    [10, 20, 30, 50].forEach(function (pct) {
      var b = el('button', 'pnl-atalho', '-' + pct + '%', { type: 'button', 'data-desconto': String(pct) });
      b.appendChild(oculto(' (' + reais(Math.round(p.preco * (100 - pct)) / 100) + ')'));
      atalhos.appendChild(b);
    });
    form.appendChild(atalhos);
    form.appendChild(el('p', 'pnl-campo__erro', null, { id: idErro, role: 'alert', 'data-promocao-erro': '' }));
    var botoes = el('div', 'pnl-produto__botoes');
    botoes.appendChild(el('button', 'botao botao--contorno botao--pequeno', 'Cancelar', { type: 'button', 'data-promocao-cancelar': p.ref }));
    var publicar = el('button', 'botao botao--primario botao--pequeno', null, { type: 'submit' });
    publicar.appendChild(icone('i-check'));
    publicar.appendChild(document.createTextNode(' Publicar'));
    botoes.appendChild(publicar);
    form.appendChild(botoes);
    li.appendChild(form);
    return li;
  }

  function produtoPorRef(ref) {
    return (estado.catalogo.produtos || []).filter(function (p) { return p.ref === ref; })[0];
  }

  function filtrarProdutos(anunciar) {
    var termo = normalizar($('[data-busca-produtos]').value.trim());
    var visiveis = 0;
    $$('[data-produto]').forEach(function (li) {
      var ok = !termo || li.getAttribute('data-busca').indexOf(termo) >= 0;
      li.hidden = !ok;
      if (ok) visiveis++;
    });
    $('[data-produtos-vazio]').hidden = visiveis > 0;
    if (anunciar) $('[data-busca-status]').textContent = visiveis === 1 ? '1 produto' : visiveis + ' produtos';
  }

  function abrirFormPromocao(ref, abrir) {
    var li = $('[data-produto="' + ref + '"]');
    if (!li) return;
    var form = $('[data-promocao-form]', li);
    var botao = $('[data-promocao-abrir]', li);
    form.hidden = !abrir;
    botao.setAttribute('aria-expanded', abrir ? 'true' : 'false');
    var erro = $('[data-promocao-erro]', form);
    erro.textContent = '';
    form.elements.valor.removeAttribute('aria-invalid');
    if (abrir) form.elements.valor.focus();
    else botao.focus();
  }

  function aplicarPromocao(ref, valor, botao) {
    var produto = produtoPorRef(ref);
    if (!produto || botao.disabled) return;
    var textoBotao = botao.lastChild.textContent;
    botao.disabled = true;
    botao.setAttribute('data-carregando', '');
    if (valor !== null) botao.lastChild.textContent = ' Publicando…';
    var site = estado.site;
    return chamar('promocao', { ref: ref, promocao: valor }).then(function (r) {
      if (site !== estado.site) return;
      produto.promocao = valor;
      var antigo = $('[data-produto="' + ref + '"]');
      var novo = itemProduto(produto);
      antigo.parentNode.replaceChild(novo, antigo);
      filtrarProdutos(false);
      acompanharPublicacao(r.commit, r.resumo || ('promoção de ' + ref), site.url);
      carregarCatalogo(true);
      return true;
    }, function (e) {
      if (tratarErroDeSessao(e)) return;
      botao.disabled = false;
      botao.removeAttribute('data-carregando');
      botao.lastChild.textContent = textoBotao;
      var li = $('[data-produto="' + ref + '"]');
      var form = li && $('[data-promocao-form]', li);
      if (form && !form.hidden) {
        var erro = $('[data-promocao-erro]', form);
        erro.textContent = mensagem(e);
        form.elements.valor.setAttribute('aria-invalid', 'true');
        form.elements.valor.focus();
      } else {
        mostrarPublicacao(mensagem(e), null);
      }
    });
  }

  function enviarPromocao(form) {
    var ref = form.getAttribute('data-promocao-form');
    var produto = produtoPorRef(ref);
    var erro = $('[data-promocao-erro]', form);
    var valor = lerPreco(form.elements.valor.value);
    var problema = '';
    if (valor === null || isNaN(valor)) problema = 'Digite o preço da promoção (ex.: 79,90).';
    else if (valor >= produto.preco) problema = 'O preço da promoção precisa ser menor que ' + reais(produto.preco) + '.';
    else if (valor === produto.promocao) problema = MENSAGENS.sem_mudanca;
    if (problema) {
      erro.textContent = problema;
      form.elements.valor.setAttribute('aria-invalid', 'true');
      form.elements.valor.focus();
      return;
    }
    erro.textContent = '';
    form.elements.valor.removeAttribute('aria-invalid');
    aplicarPromocao(ref, valor, $('button[type="submit"]', form));
  }

  function encerrarPromocao(ref, botao) {
    var produto = produtoPorRef(ref);
    if (!produto) return;
    confirmar('Encerrar a promoção?', produto.nome + ' volta a custar ' + reais(produto.preco) + ' no site.', 'Encerrar promoção').then(function (sim) {
      if (sim) aplicarPromocao(ref, null, botao);
      else botao.focus();
    });
  }

  // ------------------------------------------------------------------ histórico
  function autor(papel) {
    if (estado.site && papel === estado.site.papel) return 'Você';
    return papel === 'dono' ? 'Portfólio BR' : 'Cliente';
  }

  function montarHistorico() {
    var lista = $('[data-historico]');
    lista.textContent = '';
    var itens = estado.catalogo.historico || [];
    itens.forEach(function (h) {
      var li = el('li', 'pnl-mudanca' + (h.desfeita_em ? ' pnl-mudanca--desfeita' : ''), null, { 'data-mudanca': h.id });
      var info = el('div', 'pnl-mudanca__info');
      info.appendChild(el('p', 'pnl-mudanca__resumo', h.resumo));
      var meta = quando(h.criado_em) + ' · ' + autor(h.autor);
      info.appendChild(el('p', 'pnl-mudanca__meta', meta));
      if (h.desfeita_em) info.appendChild(el('p', 'pnl-mudanca__estado', 'Desfeita em ' + quando(h.desfeita_em)));
      li.appendChild(info);
      if (!h.desfeita_em) {
        var b = el('button', 'botao botao--contorno botao--pequeno', null, { type: 'button', 'data-desfazer': h.id });
        b.appendChild(icone('i-desfazer'));
        b.appendChild(document.createTextNode(' Desfazer'));
        b.appendChild(oculto(': ' + h.resumo));
        li.appendChild(b);
      }
      lista.appendChild(li);
    });
    $('[data-historico-vazio]').hidden = itens.length > 0;
  }

  function desfazer(id, botao) {
    var h = (estado.catalogo.historico || []).filter(function (x) { return x.id === id; })[0];
    if (!h) return;
    var efeito = {
      produto_novo: 'O produto e as fotos dele saem do site.',
      produto_editado: 'O produto volta a ser como era antes da edição.',
      produto_excluido: 'O produto volta para o site, com as fotos.'
    }[h.tipo] || 'O preço volta a ser o de antes.';
    confirmar('Desfazer esta mudança?', h.resumo + '. ' + efeito, 'Desfazer').then(function (sim) {
      if (!sim) { botao.focus(); return; }
      botao.disabled = true;
      botao.setAttribute('data-carregando', '');
      var site = estado.site;
      chamar('desfazer', { mudanca: id }).then(function (r) {
        if (site !== estado.site) return;
        h.desfeita_em = new Date().toISOString();
        montarHistorico();
        acompanharPublicacao(r.commit, r.resumo || 'mudança desfeita', site.url);
        carregarCatalogo(true);
      }, function (e) {
        if (tratarErroDeSessao(e)) return;
        botao.disabled = false;
        botao.removeAttribute('data-carregando');
        mostrarPublicacao(mensagem(e), null);
        if (e.codigo === 'ja_desfeita') carregarCatalogo(true);
      });
    });
  }

  // ------------------------------------------------------------------ eventos
  function ligarControles() {
    montarTamanhos();

    $('[data-entrar-google]').addEventListener('click', function (ev) { entrarComGoogle(ev.currentTarget); });
    $$('[data-sair]').forEach(function (b) { b.addEventListener('click', sair); });
    $('[data-tentar-de-novo]').addEventListener('click', function () {
      if (!cliente) { window.location.reload(); return; }
      cliente.auth.getSession().then(function (r) {
        if (r && r.data && r.data.session) abrirPainel(); else mostrarLogin('');
      });
    });
    $('[data-sites]').addEventListener('change', function (ev) {
      var site = estado.sites.filter(function (s) { return s.id === ev.target.value; })[0];
      if (!site || site === estado.site) return;
      if (formularioAlterado() && !window.confirm('Trocar de site apaga o produto que você está preenchendo. Trocar mesmo assim?')) {
        ev.target.value = estado.site.id;
        return;
      }
      trocarSite(site);
    });
    $('[data-publicacao-fechar]').addEventListener('click', function () {
      pararPublicacao();
      $('[data-publicacao]').hidden = true;
      var aba = $('[data-aba-link][aria-current="page"]');
      if (aba) aba.focus();
    });

    window.addEventListener('hashchange', function () {
      var h = window.location.hash.replace('#', '');
      if (ABAS.indexOf(h) >= 0 || ABAS_ANTIGAS[h]) mostrarAba(abaDaUrl(), true);
    });

    // formulário do produto
    var form = $('[data-form-produto]');
    form.addEventListener('submit', enviarProduto);
    form.elements.descricao.addEventListener('input', atualizarContador);
    form.addEventListener('input', function (ev) {
      var campo = ev.target.getAttribute('name') || (ev.target.hasAttribute('data-outros-tamanhos') ? 'tamanhos' : '');
      if (campo && !campoDoErro(campo).hidden) limparErroCampo(campo);
      if (ev.target.hasAttribute('data-cor-nome')) {
        var cor = estado.cores.filter(function (c) { return String(c.id) === ev.target.getAttribute('data-cor-nome'); })[0];
        if (cor) cor.nome = ev.target.value;
        if (!campoDoErro('cores').hidden) limparErroCampo('cores');
      }
    });
    form.addEventListener('change', function (ev) {
      if (ev.target.hasAttribute('data-cor-foto')) {
        var cor = estado.cores.filter(function (c) { return String(c.id) === ev.target.getAttribute('data-cor-foto'); })[0];
        if (cor) cor.fotoId = ev.target.value ? Number(ev.target.value) : null;
      }
      if (ev.target.hasAttribute('data-tamanho') && !campoDoErro('tamanhos').hidden) limparErroCampo('tamanhos');
      if (ev.target.name === 'cat' && !campoDoErro('cat').hidden) limparErroCampo('cat');
    });
    $('[data-fotos-entrada]').addEventListener('change', function (ev) {
      var arquivos = ev.target.files;
      if (arquivos && arquivos.length) ajustarArquivos(arquivos);
      ev.target.value = '';
    });
    $('[data-fotos]').addEventListener('click', function (ev) {
      var b = ev.target.closest('button');
      if (!b || estado.enviando) return;
      var id;
      if (b.hasAttribute('data-foto-ajustar')) { reajustarFoto(Number(b.getAttribute('data-foto-ajustar'))); return; }
      if (b.hasAttribute('data-foto-antes')) {
        id = Number(b.getAttribute('data-foto-antes'));
        var i = indiceDaFoto(id);
        if (i > 0) {
          var f = estado.fotos.splice(i, 1)[0];
          estado.fotos.splice(i - 1, 0, f);
          montarFotos();
          var alvo = $('[data-foto-antes="' + id + '"]') || $('[data-foto-ajustar="' + id + '"]') || $('[data-foto-remover="' + id + '"]');
          if (alvo) alvo.focus();
        }
        return;
      }
      if (b.hasAttribute('data-foto-remover')) {
        id = Number(b.getAttribute('data-foto-remover'));
        var j = indiceDaFoto(id);
        estado.fotos.splice(j, 1);
        montarFotos();
        var proximo = $$('[data-foto-remover]')[Math.min(j, estado.fotos.length - 1)];
        (proximo || $('[data-fotos-entrada]')).focus();
      }
    });
    $('[data-adicionar-cor]').addEventListener('click', function () {
      if (estado.cores.length >= MAX_CORES) return;
      var nova = { id: proximoId++, nome: '', fotoId: null };
      estado.cores.push(nova);
      montarCores();
      $('[data-cor-nome="' + nova.id + '"]').focus();
    });
    $('[data-cores]').addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-cor-remover]');
      if (!b) return;
      var id = Number(b.getAttribute('data-cor-remover'));
      var i = estado.cores.map(function (c) { return c.id; }).indexOf(id);
      estado.cores.splice(i, 1);
      montarCores();
      var proximo = $$('[data-cor-remover]')[Math.min(i, estado.cores.length - 1)];
      (proximo || $('[data-adicionar-cor]')).focus();
    });

    $('[data-cancelar-edicao]').addEventListener('click', cancelarEdicao);

    // produtos: editar, promoção e excluir
    $('[data-busca-produtos]').addEventListener('input', function () { filtrarProdutos(true); });
    var produtos = $('[data-produtos]');
    produtos.addEventListener('click', function (ev) {
      var b = ev.target.closest('button');
      if (!b) return;
      if (b.hasAttribute('data-editar')) {
        abrirEdicao(b.getAttribute('data-editar'), b);
      } else if (b.hasAttribute('data-excluir')) {
        excluir(b.getAttribute('data-excluir'), b);
      } else if (b.hasAttribute('data-promocao-abrir')) {
        abrirFormPromocao(b.getAttribute('data-promocao-abrir'), b.getAttribute('aria-expanded') !== 'true');
      } else if (b.hasAttribute('data-promocao-cancelar')) {
        abrirFormPromocao(b.getAttribute('data-promocao-cancelar'), false);
      } else if (b.hasAttribute('data-promocao-encerrar')) {
        encerrarPromocao(b.getAttribute('data-promocao-encerrar'), b);
      } else if (b.hasAttribute('data-desconto')) {
        var form = b.closest('form');
        var p = produtoPorRef(form.getAttribute('data-promocao-form'));
        form.elements.valor.value = precoNoCampo(Math.round(p.preco * (100 - Number(b.getAttribute('data-desconto')))) / 100);
        form.elements.valor.removeAttribute('aria-invalid');
        $('[data-promocao-erro]', form).textContent = '';
      }
    });
    produtos.addEventListener('submit', function (ev) {
      ev.preventDefault();
      enviarPromocao(ev.target);
    });

    // histórico
    $('[data-historico]').addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-desfazer]');
      if (b && !b.disabled) desfazer(b.getAttribute('data-desfazer'), b);
    });

    window.addEventListener('beforeunload', function (ev) {
      if (estado.enviando || (estado.site && formularioAlterado())) { ev.preventDefault(); ev.returnValue = ''; }
    });
  }
})();
