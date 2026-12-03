/*
 * painel-recorte.js — Área do cliente: ajuste da foto no formato do site (3:4, 900 x 1200).
 *
 *   PBRRecorte.abrir(arquivo, { estado, titulo }) : Promise<null | { dataUrl, base64, estado }>
 *     Abre o diálogo [data-recorte] com a foto. A cliente arrasta para enquadrar, aproxima com dois dedos,
 *     com a roda do mouse ou com o controle "Zoom" e gira de 90 em 90 graus. Teclado: setas movem,
 *     + e - aproximam. Cancelar (ou Esc) devolve null.
 *     `estado` (devolvido antes) reabre com o mesmo enquadramento; a foto é lida de novo do arquivo,
 *     então só o arquivo fica guardado na memória entre um ajuste e outro.
 *
 * A foto é lida como data: (a CSP não libera blob:) e reduzida a no máximo LADO_FONTE pixels antes do ajuste.
 * Erro "foto_ilegivel" quando o navegador não abre o formato (ex.: HEIC fora do iPhone).
 */
(function () {
  'use strict';

  var SAIDA = { largura: 900, altura: 1200 };
  var LADO_FONTE = 2400;
  var ZOOM_MAXIMO = 4;
  var BYTES_MAXIMOS = 1400000;
  var LARGURA_NITIDA = 500; // abaixo disso (em pixels da foto original), avisa que pode ficar sem nitidez

  function $(s, r) { return (r || document).querySelector(s); }

  function lerArquivo(arquivo) {
    return new Promise(function (resolver, rejeitar) {
      var leitor = new FileReader();
      leitor.onload = function () { resolver(leitor.result); };
      leitor.onerror = function () { rejeitar(new Error('foto_ilegivel')); };
      leitor.readAsDataURL(arquivo);
    });
  }

  // Abre a foto respeitando a orientação da câmera (EXIF) e devolve um canvas reduzido + o fator de redução.
  function decodificar(arquivo) {
    if (!arquivo || !/^image\//.test(arquivo.type || 'image/')) return Promise.reject(new Error('foto_ilegivel'));
    return lerArquivo(arquivo).then(function (url) {
      return new Promise(function (resolver, rejeitar) {
        var img = new Image();
        img.decoding = 'async';
        img.onload = function () {
          var w = img.naturalWidth;
          var h = img.naturalHeight;
          if (!w || !h) { rejeitar(new Error('foto_ilegivel')); return; }
          var fator = Math.min(1, LADO_FONTE / Math.max(w, h));
          var c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(w * fator));
          c.height = Math.max(1, Math.round(h * fator));
          var ctx = c.getContext('2d');
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, c.width, c.height);
          img.src = '';
          resolver({ canvas: c, fator: fator });
        };
        img.onerror = function () { rejeitar(new Error('foto_ilegivel')); };
        img.src = url;
      });
    });
  }

  // ------------------------------------------------------------------ geometria
  // Coordenadas da foto já girada: largura/altura trocam a 90 e 270 graus.
  function dimensoes(fonte, rot) {
    var w = fonte.canvas.width;
    var h = fonte.canvas.height;
    return rot % 180 === 0 ? { w: w, h: h } : { w: h, h: w };
  }
  function escalaMinima(d) { return Math.max(SAIDA.largura / d.w, SAIDA.altura / d.h); }

  function limitar(e) {
    var d = dimensoes(e.fonte, e.rot);
    var min = escalaMinima(d);
    e.escala = Math.min(Math.max(e.escala, min), min * ZOOM_MAXIMO);
    var meioW = SAIDA.largura / (2 * e.escala);
    var meioH = SAIDA.altura / (2 * e.escala);
    e.cx = Math.min(Math.max(e.cx, meioW), d.w - meioW);
    e.cy = Math.min(Math.max(e.cy, meioH), d.h - meioH);
  }

  // Desenha o enquadramento num contexto cujo quadro (largura x altura) corresponde à saída 900 x 1200.
  function desenhar(ctx, e, largura, altura) {
    var d = dimensoes(e.fonte, e.rot);
    var k = (largura / SAIDA.largura) * e.escala;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, largura, altura);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.setTransform(k, 0, 0, k, largura / 2 - k * e.cx, altura / 2 - k * e.cy);
    ctx.translate(d.w / 2, d.h / 2);
    ctx.rotate((e.rot * Math.PI) / 180);
    var c = e.fonte.canvas;
    ctx.drawImage(c, -c.width / 2, -c.height / 2);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  function exportar(e) {
    var c = document.createElement('canvas');
    c.width = SAIDA.largura;
    c.height = SAIDA.altura;
    desenhar(c.getContext('2d'), e, SAIDA.largura, SAIDA.altura);
    var dataUrl = c.toDataURL('image/jpeg', 0.86);
    if ((dataUrl.length - 23) * 0.75 > BYTES_MAXIMOS) dataUrl = c.toDataURL('image/jpeg', 0.72);
    c.width = c.height = 0;
    return { dataUrl: dataUrl, base64: dataUrl.slice(dataUrl.indexOf(',') + 1) };
  }

  function estadoPublico(e) {
    var d = dimensoes(e.fonte, e.rot);
    return { rot: e.rot, zoom: e.escala / escalaMinima(d), fx: e.cx / d.w, fy: e.cy / d.h };
  }

  // ------------------------------------------------------------------ diálogo
  var ui = null;
  var atual = null; // { e, resolver, ponteiros, gesto, quadro }

  function montar() {
    if (ui) return ui;
    var dialogo = $('[data-recorte]');
    if (!dialogo) return null;
    ui = {
      dialogo: dialogo,
      tela: $('[data-recorte-tela]', dialogo),
      zoom: $('[data-recorte-zoom]', dialogo),
      girar: $('[data-recorte-girar]', dialogo),
      usar: $('[data-recorte-usar]', dialogo),
      cancelar: $('[data-recorte-cancelar]', dialogo),
      aviso: $('[data-recorte-aviso]', dialogo),
      contagem: $('[data-recorte-contagem]', dialogo)
    };
    ui.zoom.max = String(ZOOM_MAXIMO);

    ui.tela.addEventListener('pointerdown', aoApertar);
    ui.tela.addEventListener('pointermove', aoMover);
    ui.tela.addEventListener('pointerup', aoSoltar);
    ui.tela.addEventListener('pointercancel', aoSoltar);
    ui.tela.addEventListener('wheel', aoRolar, { passive: false });
    ui.tela.addEventListener('keydown', aoTeclar);
    ui.zoom.addEventListener('input', function () {
      if (!atual) return;
      zoomEm(Number(ui.zoom.value) * escalaMinima(dimensoes(atual.e.fonte, atual.e.rot)), null);
    });
    ui.girar.addEventListener('click', function () {
      if (!atual) return;
      var e = atual.e;
      var z = e.escala / escalaMinima(dimensoes(e.fonte, e.rot));
      var d0 = dimensoes(e.fonte, e.rot);
      var fx = e.cx / d0.w;
      var fy = e.cy / d0.h;
      e.rot = (e.rot + 90) % 360;
      var d = dimensoes(e.fonte, e.rot);
      // o ponto do centro gira junto com a foto (sentido horário)
      e.cx = (1 - fy) * d.w;
      e.cy = fx * d.h;
      e.escala = z * escalaMinima(d);
      atualizar();
    });
    ui.usar.addEventListener('click', function () { fechar(true); });
    ui.cancelar.addEventListener('click', function () { fechar(false); });
    ui.dialogo.addEventListener('cancel', function (ev) { ev.preventDefault(); fechar(false); });
    window.addEventListener('resize', function () { if (atual) { dimensionarTela(); pintar(); } });
    return ui;
  }

  function dimensionarTela() {
    var r = ui.tela.getBoundingClientRect();
    var dpr = Math.min(window.devicePixelRatio || 1, 3);
    var w = Math.max(1, Math.round(r.width * dpr));
    var h = Math.max(1, Math.round(r.height * dpr));
    if (ui.tela.width !== w || ui.tela.height !== h) { ui.tela.width = w; ui.tela.height = h; }
  }

  function pintar() {
    if (!atual || atual.quadro) return;
    atual.quadro = requestAnimationFrame(function () {
      if (!atual) return;
      atual.quadro = 0;
      desenhar(ui.tela.getContext('2d'), atual.e, ui.tela.width, ui.tela.height);
    });
  }

  function atualizar() {
    var e = atual.e;
    limitar(e);
    var d = dimensoes(e.fonte, e.rot);
    ui.zoom.value = String(Math.round((e.escala / escalaMinima(d)) * 100) / 100);
    // largura visível em pixels da foto original
    ui.aviso.hidden = SAIDA.largura / e.escala / e.fonte.fator >= LARGURA_NITIDA;
    pintar();
  }

  // Escala da tela: pixels de CSS por pixel da foto
  function pxCss() {
    return (ui.tela.getBoundingClientRect().width / SAIDA.largura) * atual.e.escala;
  }

  function mover(dxCss, dyCss) {
    var k = pxCss();
    atual.e.cx -= dxCss / k;
    atual.e.cy -= dyCss / k;
    atualizar();
  }

  // Muda a escala mantendo parado o ponto sob (xCss, yCss) relativo ao centro da tela (null = centro).
  function zoomEm(novaEscala, ponto) {
    var e = atual.e;
    var r = ui.tela.getBoundingClientRect();
    var px = ponto ? ponto.x - r.width / 2 : 0;
    var py = ponto ? ponto.y - r.height / 2 : 0;
    var k0 = pxCss();
    var fotoX = e.cx + px / k0;
    var fotoY = e.cy + py / k0;
    var d = dimensoes(e.fonte, e.rot);
    var min = escalaMinima(d);
    e.escala = Math.min(Math.max(novaEscala, min), min * ZOOM_MAXIMO);
    var k1 = pxCss();
    e.cx = fotoX - px / k1;
    e.cy = fotoY - py / k1;
    atualizar();
  }

  function local(ev) {
    var r = ui.tela.getBoundingClientRect();
    return { x: ev.clientX - r.left, y: ev.clientY - r.top };
  }

  function aoApertar(ev) {
    if (!atual) return;
    ev.preventDefault();
    ui.tela.focus({ preventScroll: true });
    try { ui.tela.setPointerCapture(ev.pointerId); } catch (_) { /* ponteiro já solto */ }
    atual.ponteiros[ev.pointerId] = local(ev);
    atual.gesto = null;
  }

  function pinca() {
    var ids = Object.keys(atual.ponteiros);
    if (ids.length < 2) return null;
    var a = atual.ponteiros[ids[0]];
    var b = atual.ponteiros[ids[1]];
    return { distancia: Math.hypot(a.x - b.x, a.y - b.y), meio: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
  }

  function aoMover(ev) {
    if (!atual || !atual.ponteiros[ev.pointerId]) return;
    ev.preventDefault();
    var antes = atual.ponteiros[ev.pointerId];
    var agora = local(ev);
    var ids = Object.keys(atual.ponteiros);
    if (ids.length === 1) {
      atual.ponteiros[ev.pointerId] = agora;
      mover(agora.x - antes.x, agora.y - antes.y);
      return;
    }
    var p0 = atual.gesto || pinca();
    atual.ponteiros[ev.pointerId] = agora;
    var p1 = pinca();
    if (!p0 || !p1 || !p0.distancia) { atual.gesto = p1; return; }
    mover(p1.meio.x - p0.meio.x, p1.meio.y - p0.meio.y);
    zoomEm(atual.e.escala * (p1.distancia / p0.distancia), p1.meio);
    atual.gesto = p1;
  }

  function aoSoltar(ev) {
    if (!atual) return;
    delete atual.ponteiros[ev.pointerId];
    atual.gesto = null;
  }

  function aoRolar(ev) {
    if (!atual) return;
    ev.preventDefault();
    zoomEm(atual.e.escala * Math.exp(-ev.deltaY * 0.0015), local(ev));
  }

  function aoTeclar(ev) {
    if (!atual) return;
    var passo = ev.shiftKey ? 60 : 15;
    var mapa = { ArrowLeft: [passo, 0], ArrowRight: [-passo, 0], ArrowUp: [0, passo], ArrowDown: [0, -passo] };
    if (mapa[ev.key]) {
      ev.preventDefault();
      mover(mapa[ev.key][0], mapa[ev.key][1]);
    } else if (ev.key === '+' || ev.key === '=') {
      ev.preventDefault();
      zoomEm(atual.e.escala * 1.1, null);
    } else if (ev.key === '-' || ev.key === '_') {
      ev.preventDefault();
      zoomEm(atual.e.escala / 1.1, null);
    }
  }

  function fechar(usar) {
    if (!atual) return;
    var a = atual;
    var resultado = null;
    if (usar) {
      resultado = exportar(a.e);
      resultado.estado = estadoPublico(a.e);
    }
    if (a.quadro) cancelAnimationFrame(a.quadro);
    atual = null;
    a.e.fonte.canvas.width = a.e.fonte.canvas.height = 0; // libera a memória da foto
    ui.tela.width = ui.tela.height = 1;
    if (ui.dialogo.open) ui.dialogo.close();
    a.resolver(resultado);
  }

  function abrir(arquivo, opcoes) {
    opcoes = opcoes || {};
    if (!montar()) return Promise.reject(new Error('sem_dialogo'));
    if (atual) fechar(false);
    return decodificar(arquivo).then(function (fonte) {
      return new Promise(function (resolver) {
        var s = opcoes.estado || {};
        var rot = [0, 90, 180, 270].indexOf(s.rot) >= 0 ? s.rot : 0;
        var d = dimensoes(fonte, rot);
        var e = {
          fonte: fonte,
          rot: rot,
          escala: escalaMinima(d) * (s.zoom > 0 ? s.zoom : 1),
          cx: (typeof s.fx === 'number' ? s.fx : 0.5) * d.w,
          cy: (typeof s.fy === 'number' ? s.fy : 0.5) * d.h
        };
        atual = { e: e, resolver: resolver, ponteiros: {}, gesto: null, quadro: 0 };
        ui.contagem.textContent = opcoes.titulo || '';
        if (!ui.dialogo.open) ui.dialogo.showModal();
        dimensionarTela();
        atualizar();
        ui.tela.focus({ preventScroll: true });
      });
    });
  }

  window.PBRRecorte = { abrir: abrir, SAIDA: SAIDA };
})();
