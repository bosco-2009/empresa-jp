/*
 * diagnostico.js — "Diagnóstico grátis" da home (melhoria 17).
 * Formulário curto (Instagram ou site + objetivo; nome e WhatsApp opcionais) que abre o chat ao vivo e envia o
 * pedido já escrito, pelas RPCs do chat (window.PBRChat.abrirComMensagem, de chat.js). Sem chat (Supabase não
 * configurado), usa o WhatsApp do config.js; sem nenhum dos dois, a seção fica oculta. Texto da oferta em config.js.
 */
(function () {
  'use strict';
  var config = window.PBR_CONFIG;
  var secao = document.querySelector('[data-diagnostico]');
  if (!config || !secao || !config.diagnostico || !config.diagnostico.ativo) return;

  function iniciar() {
    var chat = window.PBRChat && window.PBRChat.abrirComMensagem;
    var zapDono = (config.contato && config.contato.whatsapp) || '';
    if (!chat && !zapDono) return; // não há por onde receber o pedido

    var d = config.diagnostico;
    var form = secao.querySelector('[data-diagnostico-form]');
    var status = secao.querySelector('[data-diagnostico-status]');
    var botao = secao.querySelector('[data-diagnostico-enviar]');
    var rotulo = secao.querySelector('[data-diagnostico-rotulo]');
    secao.querySelector('[data-diagnostico-texto]').textContent = d.texto || '';
    var select = secao.querySelector('[data-diagnostico-objetivos]');
    (d.objetivos || []).forEach(function (o) {
      var op = document.createElement('option');
      op.value = o;
      op.textContent = o;
      select.appendChild(op);
    });
    if (!chat) rotulo.textContent = 'Pedir pelo WhatsApp';

    var c = {
      instagram: form.elements.instagram,
      objetivo: form.elements.objetivo,
      nome: form.elements.nome,
      whatsapp: form.elements.whatsapp
    };

    // "@loja", "loja", "instagram.com/loja" → "@loja"; endereço de site fica como está (sem protocolo)
    function normalizarPerfil(v) {
      v = String(v || '').trim();
      var semProtocolo = v.replace(/^https?:\/\/(www\.)?/i, '');
      var ig = /^instagram\.com\/@?([A-Za-z0-9._]{1,30})\/?(?:[?#].*)?$/i.exec(semProtocolo);
      if (ig) return '@' + ig[1];
      if (/^@[A-Za-z0-9._]{1,30}$/.test(v)) return v;
      if (/^[^\s/@]+\.[a-z]{2,}(\/\S*)?$/i.test(semProtocolo)) return v.replace(/^https?:\/\//i, '').slice(0, 100);
      if (/^[A-Za-z0-9._]{1,30}$/.test(v)) return '@' + v;
      return '';
    }
    function digitos(t) { return String(t || '').replace(/\D/g, ''); }
    function erroCampo(campo, msg) {
      var p = document.getElementById(campo.id + '-erro');
      if (msg) { campo.setAttribute('aria-invalid', 'true'); p.textContent = msg; p.hidden = false; }
      else { campo.removeAttribute('aria-invalid'); p.textContent = ''; p.hidden = true; }
      return !msg;
    }
    function validar() {
      var okIg = erroCampo(c.instagram, normalizarPerfil(c.instagram.value) ? '' :
        c.instagram.value.trim() ? 'Use o @ do Instagram (ex.: @seunegocio) ou o endereço do site.' : 'Informe o Instagram ou o site do negócio.');
      var okObj = erroCampo(c.objetivo, c.objetivo.value ? '' : 'Escolha o que você quer melhorar.');
      var z = digitos(c.whatsapp.value);
      var okZap = erroCampo(c.whatsapp, !z || /^\d{10,13}$/.test(z) ? '' : 'Confira o WhatsApp com DDD (ex.: 11 91234-5678) ou deixe em branco.');
      var primeiro = [[okIg, c.instagram], [okObj, c.objetivo], [okZap, c.whatsapp]].filter(function (x) { return !x[0]; })[0];
      if (primeiro) primeiro[1].focus();
      return !primeiro;
    }
    function mensagem() {
      return ['Olá! Quero o diagnóstico grátis.', 'Instagram/site: ' + normalizarPerfil(c.instagram.value), 'Objetivo: ' + c.objetivo.value].join('\n');
    }
    function mostrar(texto, tipo) {
      status.textContent = texto;
      if (tipo) status.setAttribute('data-tipo', tipo); else status.removeAttribute('data-tipo');
    }

    var enviando = false;
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (enviando || !validar()) return;
      mostrar('');
      if (!chat) {
        var url = 'https://wa.me/' + digitos(zapDono) + '?text=' + encodeURIComponent(mensagem());
        window.open(url, '_blank', 'noopener');
        mostrar('Abrimos o WhatsApp com o seu pedido. É só enviar a mensagem por lá.');
        return;
      }
      enviando = true;
      botao.disabled = true;
      botao.setAttribute('data-carregando', '');
      rotulo.textContent = 'Enviando…';
      chat({ nome: c.nome.value.trim(), whatsapp: c.whatsapp.value.trim(), texto: mensagem() })
        .then(function (ok) {
          if (ok) {
            form.reset();
            mostrar('Pedido enviado! Ele já está no chat aberto ao lado; a resposta chega por lá' +
              (config.atendimento && config.atendimento.textoHorario ? ' (atendimento: ' + config.atendimento.textoHorario.replace(/\.$/, '') + ').' : '.'));
          } else {
            mostrar('Não foi possível enviar agora. Confira a mensagem de erro no chat e tente de novo.', 'erro');
          }
        })
        .catch(function () { mostrar('Não foi possível enviar agora. Tente de novo em instantes.', 'erro'); })
        .then(function () {
          enviando = false;
          botao.disabled = false;
          botao.removeAttribute('data-carregando');
          rotulo.textContent = 'Pedir diagnóstico grátis';
        });
    });
    // O erro de um campo some enquanto a pessoa corrige ESSE campo (no "input", nunca no blur: sumir mensagens
    // no blur move o botão entre o mousedown e o mouseup, e o clique em "Enviar" se perde).
    var regras = {
      instagram: function () { return !!normalizarPerfil(c.instagram.value); },
      objetivo: function () { return !!c.objetivo.value; },
      whatsapp: function () { var z = digitos(c.whatsapp.value); return !z || /^\d{10,13}$/.test(z); }
    };
    Object.keys(regras).forEach(function (k) {
      c[k].addEventListener(k === 'objetivo' ? 'change' : 'input', function () {
        if (c[k].hasAttribute('aria-invalid') && regras[k]()) erroCampo(c[k], '');
      });
    });

    window.PBRDiagnostico = { normalizarPerfil: normalizarPerfil };
    secao.hidden = false;
  }

  // O chat.js (também defer, carregado depois) cria a API ao rodar: espera todos os scripts defer terminarem.
  // Durante os scripts defer o readyState já é "interactive", por isso o DOMContentLoaded (e o load, de reserva).
  var feito = false;
  function umaVez() { if (!feito) { feito = true; iniciar(); } }
  if (document.readyState === 'complete') umaVez();
  else { document.addEventListener('DOMContentLoaded', umaVez); window.addEventListener('load', umaVez); }
})();
