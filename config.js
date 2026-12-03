/*
 * config.js — ÚNICO lugar com textos, preços e contatos que dependem de decisão do dono.
 *
 * Tudo marcado com [PROVISÓRIO] precisa ser revisado/preenchido antes da publicação (ver PUBLICAR.md).
 * Para encontrar todos: procure por "[PROVISÓRIO]" neste arquivo.
 *
 * Regras:
 * - Nunca coloque depoimentos, números ou clientes que não sejam reais.
 * - Listas vazias escondem a seção correspondente no site (ex.: portfolio.projetos).
 * - Campos de contato vazios ('') escondem o link correspondente.
 * - Nada secreto aqui: este arquivo é público. Chaves do Mercado Pago ficam só no Supabase.
 *
 * Exceção conhecida: a URL do site também aparece nas tags <link rel="canonical"> e Open Graph
 * do <head> de cada página, porque robôs de redes sociais não executam JavaScript.
 * Ao trocar `site.url`, troque também nessas tags (procure por "bosco-2009.github.io").
 */
(function () {
  'use strict';

  var config = {
    // Enquanto true: mostra a faixa "rascunho" no topo das páginas.
    // Voltar para true só junto com o <meta name="robots" content="noindex"> nas páginas públicas (ver PUBLICAR.md).
    rascunho: false,

    // Supabase (Fase 2). Só a URL do projeto e a chave PÚBLICA (anon ou publishable "sb_publishable_...").
    // NUNCA coloque aqui a service_role/secret key nem o token do Mercado Pago.
    // Com url/anonKey vazios, o chat ao vivo fica oculto e o painel /admin/ mostra um aviso.
    supabase: {
      url: 'https://mqjpccrxsyajcgbdifld.supabase.co',
      anonKey: 'sb_publishable_Vbab8OYKOwI9st4UfW45Xg_3FojwOXj' // chave publicável (pública por definição)
    },

    site: {
      nome: 'Portfólio BR',
      url: 'https://bosco-2009.github.io/empresa-jp/' // [PROVISÓRIO] trocar se houver domínio próprio
    },

    empresa: {
      // Responsável pela Portfólio BR (pessoa física). Com CNPJ: razão social aqui e o trecho do CNPJ de volta
      // em termos.html e privacidade.html (ver PUBLICAR.md, passo 1).
      razaoSocial: 'João Pedro Bosco', // rodapé, termos, privacidade e dados estruturados (vazio = oculto)
      cnpj: '', // ex.: '00.000.000/0001-00' (vazio = oculto; hoje não aparece nos textos legais)
      cidade: '' // ex.: 'Rio de Janeiro/RJ' (vazio = oculto; hoje só aparece no rodapé)
    },

    contato: {
      instagram: 'portifolio_br',
      whatsapp: '5521971101835', // só dígitos com DDI e DDD (vazio = oculto)
      whatsappMensagem: 'Olá! Vim pelo site da Portfólio BR e quero saber mais sobre os sites.', // [PROVISÓRIO]
      // Mensagens prontas conforme a página (melhoria 24). {plano} e {pagina} são trocados pelo site.
      // Só aparecem quando o `whatsapp` acima estiver preenchido. Modelo vazio = usa a `whatsappMensagem`.
      whatsappModelos: { // [PROVISÓRIO] revisar o tom das mensagens
        plano: 'Olá! Vim pelo site da Portfólio BR e tenho interesse no plano {plano}. Pode me tirar umas dúvidas?',
        // Botão "Contratar pelo WhatsApp" de planos.html (com pagamento.online: false). {preco} = preço exibido.
        contratar: 'Olá! Vim pelo site da Portfólio BR e quero contratar o plano {plano} ({preco}). Como seguimos?',
        // Link "Não consegue entrar?" da Área do cliente (home e painel/).
        painel: 'Olá! Sou cliente da Portfólio BR e preciso de ajuda para entrar no painel do meu site.',
        comparativo: 'Olá! Estava comparando os planos no site da Portfólio BR e quero ajuda para escolher o melhor para o meu negócio.',
        artigo: 'Olá! Li o artigo "{pagina}" no blog da Portfólio BR e quero conversar sobre um site para o meu negócio.'
      },
      email: 'joaopedromenezesbosco95@gmail.com' // vazio = oculto
    },

    // Usado pelo chat ao vivo (Fase 2): fora deste horário, o widget oferece o WhatsApp.
    atendimento: {
      fusoHorario: 'America/Sao_Paulo',
      // 0 = domingo ... 6 = sábado. Horários no formato 'HH:MM'.
      horarios: [ // [PROVISÓRIO]
        { dias: [1, 2, 3, 4, 5], inicio: '09:00', fim: '18:00' },
        { dias: [6], inicio: '09:00', fim: '13:00' }
      ],
      textoHorario: 'Segunda a sexta, das 9h às 18h, e sábado, das 9h às 13h.' // [PROVISÓRIO]
    },

    // Chat ao vivo: primeira mensagem automática do widget, conforme a página (melhoria 48).
    // O site escreve "Olá! 👋" antes do texto. {pagina} vira o título do artigo.
    // Contexto vazio ou ausente = usa o `padrao`. Não prometa prazo de resposta nem finja ser uma pessoa digitando.
    chat: {
      boasVindas: { // [PROVISÓRIO] revisar o tom
        padrao: 'Como podemos ajudar? Conte o que você precisa e respondemos por aqui.',
        planos: 'Ficou com dúvida sobre algum plano ou sobre o pagamento? Pergunte por aqui e ajudamos você a escolher.',
        pedido: 'Tem alguma dúvida sobre o seu pedido? Escreva por aqui e, se puder, informe o código do pedido.',
        artigo: 'Quer conversar sobre o artigo "{pagina}"? Conte um pouco do seu negócio e tiramos suas dúvidas por aqui.'
      }
    },

    pagamento: {
      // false = contratação pelo WhatsApp: planos.html mostra o botão do WhatsApp no lugar do formulário de pagamento.
      // Mudar para true quando o Mercado Pago estiver configurado no Supabase (ver PUBLICAR.md, passo 4).
      online: false,
      // [PROVISÓRIO] confirmar condições de parcelamento configuradas na conta do Mercado Pago.
      textoParcelamento: 'Pix, boleto ou cartão em até 12x pelo Mercado Pago.'
    },

    // planos.html: "O que acontece depois de pagar", logo abaixo do botão de pagar (melhoria 35).
    // As etapas são as mesmas de pedido.html (pago → briefing → produção → entregue).
    // {prazo} vira o prazo do plano escolhido (config.planos[].prazo). [PROVISÓRIO] revisar os textos.
    depoisDoPagamento: {
      titulo: 'O que acontece depois de pagar',
      etapas: [
        { titulo: 'Pagamento confirmado', texto: 'Você vê a confirmação na tela e recebe o comprovante do Mercado Pago por e-mail.' },
        { titulo: 'Briefing', texto: 'Você conta sobre o seu negócio num formulário simples: serviços, contatos, logo e fotos.' },
        { titulo: 'Em produção', texto: 'Criamos o seu site. {prazo}.' },
        { titulo: 'Site entregue', texto: 'Você aprova a versão final, pede os ajustes incluídos no plano e combinamos a publicação.' }
      ],
      acompanhar: 'Depois de pagar, você recebe um link para acompanhar cada etapa do seu pedido.'
    },

    // Linha do tempo "Como funciona" (home): rótulo de prazo de cada passo. Texto vazio = sem rótulo.
    // Os números NÃO ficam aqui: {dias} vem dos dias úteis em config.planos[].prazo (ex.: "7, 15 ou 20") e
    // {suporte} vem de config.legal.suportePosEntregaDias. Mudou um prazo lá? A linha do tempo acompanha.
    // [PROVISÓRIO] revisar os textos junto com os prazos dos planos.
    comoFunciona: {
      prazos: {
        pagamento: 'Contratação rápida, pelo WhatsApp', // com pagamento.online: true → 'Contratação na hora, pelo site'
        briefing: 'Liberado logo após o pagamento',
        entrega: 'Entrega em até {dias} dias úteis, conforme o plano',
        publicacao: '{suporte} dias de suporte para correções após a publicação'
      }
    },

    // [PROVISÓRIO] nomes, preços, itens, prazos e número de ajustes de TODOS os planos.
    // ATENÇÃO: o valor COBRADO vem da tabela public.planos do Supabase (o front nunca define o preço).
    // Ao mudar id, nome ou precoCentavos aqui, mude também no banco (ver supabase/README.md).
    // O teste testes/funcoes/precos.test.mjs falha se os dois ficarem diferentes.
    planos: [
      {
        id: 'essencial',
        nome: 'Essencial',
        resumo: 'Uma página completa para colocar seu negócio na internet.',
        precoCentavos: 49700,
        destaque: false,
        prazo: 'Entrega em até 7 dias úteis após o briefing',
        itens: [
          'Página única (landing page) com até 6 seções',
          'Design sob medida, pensado para o celular',
          'Botão de WhatsApp, Instagram e mapa do Google',
          'SEO básico para aparecer no Google',
          'Publicação do site inclusa',
          '1 rodada de ajustes'
        ]
      },
      {
        id: 'profissional',
        nome: 'Profissional',
        resumo: 'Site com várias páginas para apresentar tudo o que você faz.',
        precoCentavos: 99700,
        destaque: true,
        selo: 'Mais indicado',
        prazo: 'Entrega em até 15 dias úteis após o briefing',
        itens: [
          'Tudo do plano Essencial',
          'Até 5 páginas (ex.: início, sobre, serviços, galeria, contato)',
          'Formulário de contato',
          'Galeria de fotos dos seus trabalhos',
          '2 rodadas de ajustes'
        ]
      },
      {
        id: 'premium',
        nome: 'Premium',
        resumo: 'Para quem quer mostrar produtos ou um cardápio completo.',
        precoCentavos: 179700,
        destaque: false,
        prazo: 'Entrega em até 20 dias úteis após o briefing',
        itens: [
          'Tudo do plano Profissional',
          'Até 10 páginas',
          'Catálogo de produtos ou cardápio online com pedido pelo WhatsApp',
          'Textos revisados para venda',
          '3 rodadas de ajustes'
        ]
      }
    ],

    // Comparativo de planos (planos.html#comparativo). Cada linha tem um valor por id de config.planos:
    // true = incluído, false = não incluído, texto = detalhe. Preço e prazo vêm de config.planos.
    // [PROVISÓRIO] manter coerente com os "itens" de cada plano acima.
    comparativo: [
      { recurso: 'Páginas', valores: { essencial: '1 página (até 6 seções)', profissional: 'Até 5 páginas', premium: 'Até 10 páginas' } },
      { recurso: 'Design sob medida, pensado para o celular', valores: { essencial: true, profissional: true, premium: true } },
      { recurso: 'Botão de WhatsApp, Instagram e mapa do Google', valores: { essencial: true, profissional: true, premium: true } },
      { recurso: 'SEO básico para aparecer no Google', valores: { essencial: true, profissional: true, premium: true } },
      { recurso: 'Publicação do site', valores: { essencial: true, profissional: true, premium: true } },
      { recurso: 'Formulário de contato', valores: { essencial: false, profissional: true, premium: true } },
      { recurso: 'Galeria de fotos dos seus trabalhos', valores: { essencial: false, profissional: true, premium: true } },
      { recurso: 'Catálogo de produtos ou cardápio com pedido pelo WhatsApp', valores: { essencial: false, profissional: false, premium: true } },
      { recurso: 'Textos revisados para venda', valores: { essencial: false, profissional: false, premium: true } },
      { recurso: 'Rodadas de ajustes', valores: { essencial: '1', profissional: '2', premium: '3' } }
    ],

    // [PROVISÓRIO] confirmar cada garantia/política antes de publicar.
    garantias: [
      {
        titulo: 'Pagamento seguro',
        texto: 'Você paga pelo Mercado Pago. Não pedimos nem guardamos os dados do seu cartão.'
      },
      {
        titulo: 'Você aprova antes de publicar',
        texto: 'O site só vai ao ar depois que você vê a versão final e aprova.'
      },
      {
        titulo: 'Ajustes inclusos',
        texto: 'Cada plano já inclui rodadas de ajustes para deixar o site do seu jeito.'
      },
      {
        titulo: 'Direito de arrependimento',
        texto: 'Desistiu em até 7 dias da compra? Devolvemos o valor pago integralmente, como prevê o Código de Defesa do Consumidor.'
      }
    ],

    // [PROVISÓRIO] revisar todas as respostas (dependem de políticas da empresa).
    // palavras (opcional): sinônimos usados só pela busca do FAQ (melhoria 13)
    // checkout: true (opcional): a pergunta também aparece em planos.html, em "Dúvidas antes de contratar", com FAQPage
    //   próprio no JSON-LD (melhorias 35 e 55): prazo, depois do pagamento, alterações e pagamento
    faq: [
      {
        pergunta: 'Quanto tempo leva para meu site ficar pronto?',
        resposta: 'Depende do plano: de 7 a 20 dias úteis, contados a partir do envio do briefing completo, com textos e fotos.',
        palavras: 'prazo entrega demora quando fica pronto',
        checkout: true
      },
      {
        pergunta: 'O que eu preciso enviar?',
        resposta: 'Depois do pagamento, você preenche um briefing simples: nome do negócio, serviços, contatos, logo (se tiver) e fotos. Se não tiver fotos ou logo, a gente orienta.',
        palavras: 'material conteúdo textos imagens logotipo depois do pagamento briefing',
        checkout: true
      },
      {
        // [PROVISÓRIO] confirmar com o dono como as alterações são pedidas (melhoria 55)
        pergunta: 'Como peço alterações no site?',
        resposta: 'Quando a prévia do site ficar pronta, você junta tudo o que quer mudar e envia numa rodada de ajustes, pelo chat do site ou pelo WhatsApp. Cada plano inclui um número de rodadas (veja o comparativo dos planos). Alterações além das rodadas incluídas ou depois da entrega podem ser contratadas à parte.',
        palavras: 'ajuste ajustes mudar mudança correção revisão editar trocar',
        checkout: true
      },
      {
        pergunta: 'O domínio (www.seunegocio.com.br) está incluso?',
        resposta: 'Ajudamos você a registrar o domínio no seu próprio nome, no Registro.br. O valor anual do domínio é pago diretamente ao Registro.br.',
        palavras: 'endereço url site próprio .com.br'
      },
      {
        pergunta: 'Tem mensalidade?',
        resposta: 'O valor do plano é pago uma única vez. Manutenção e alterações depois da entrega podem ser contratadas à parte, se você quiser.',
        palavras: 'taxa mensal anuidade custo fixo assinatura manutenção'
      },
      {
        pergunta: 'Meu site vai aparecer no Google?',
        resposta: 'Todos os planos incluem SEO básico: títulos, descrições e estrutura que o Google entende. A posição nos resultados depende de vários fatores e ninguém pode garantir o primeiro lugar.',
        palavras: 'seo busca pesquisa encontrar ranking'
      },
      {
        pergunta: 'Quais as formas de pagamento?',
        resposta: 'Pix, boleto ou cartão de crédito, tudo pelo Mercado Pago.',
        palavras: 'pagar parcelar parcelas crédito',
        checkout: true
      },
      {
        pergunta: 'Pagando com Pix, quando o pedido é confirmado?',
        resposta: 'Você paga com o QR Code ou o código copia e cola do Mercado Pago. A confirmação costuma levar alguns minutos e, assim que ela chega, você recebe o link do briefing para contar sobre o seu negócio.',
        palavras: 'pix qr code copia e cola confirmação pagamento aprovado',
        checkout: true
      },
      {
        pergunta: 'Posso parcelar o pagamento?',
        resposta: 'Sim, no cartão de crédito, pelo Mercado Pago. O número de parcelas e se há juros aparecem na tela do Mercado Pago antes de você confirmar.',
        palavras: 'parcelas parcelado vezes cartão crédito juros',
        checkout: true
      },
      {
        pergunta: 'Posso desistir e pedir reembolso?',
        resposta: 'Sim. Em até 7 dias da compra, você pode desistir e devolvemos o valor pago integralmente, como prevê o Código de Defesa do Consumidor. Depois desse prazo, as regras de cancelamento estão nos termos de uso.',
        palavras: 'reembolso devolução dinheiro cancelar cancelamento arrependimento estorno',
        checkout: true
      },
      {
        pergunta: 'Atendem qualquer cidade?',
        resposta: 'Sim. O atendimento é 100% online, para pequenos negócios de todo o Brasil.',
        palavras: 'estado região atendimento online remoto'
      }
    ],

    // Plano indicado no fim dos artigos do blog e das páginas de segmento (melhoria 65).
    // Chave 'blog:<arquivo>' ou 'segmento:<id>' → id de config.planos. Mudou aqui? Rode
    //   node testes/conteudo/indicado.mjs --gravar
    // para gravar o bloco no HTML (funciona sem JS); o main.js também atualiza nome e resumo na hora.
    // O teste testes/funcoes/indicado.test.mjs confere se o HTML está igual a esta regra.
    planoIndicado: { // [PROVISÓRIO] confirmar a indicação de cada página
      'blog:site-ou-instagram': 'essencial',
      'blog:o-que-um-site-profissional-precisa-ter': 'profissional',
      'blog:como-funciona-a-criacao-do-seu-site': 'profissional',
      'segmento:restaurante': 'premium', // cardápio com pedido pelo WhatsApp
      'segmento:moda': 'premium', // catálogo de produtos
      'segmento:beleza': 'profissional',
      'segmento:saude': 'profissional',
      'segmento:servicos': 'profissional',
      'segmento:pet': 'profissional'
    },

    // Simulador "Qual plano é para mim?" da home. Usa os ids de config.planos.
    // A recomendação é o MAIOR plano (na ordem de config.planos) entre as regras que se aplicam.
    simulador: { // [PROVISÓRIO] confirmar as regras de recomendação
      porPaginas: { uma: 'essencial', ate5: 'profissional', mais: 'premium', naoSei: 'profissional' },
      vendeOnline: 'premium', // precisa de catálogo/cardápio com pedido online
      motivos: {
        uma: 'Uma página completa já apresenta bem o seu negócio.',
        ate5: 'Até 5 páginas para apresentar serviços, galeria e contato com calma.',
        mais: 'Mais de 5 páginas para organizar bastante conteúdo.',
        naoSei: 'Na dúvida, um site com algumas páginas dá espaço para crescer.',
        vendeOnline: 'Inclui catálogo de produtos ou cardápio com pedido pelo WhatsApp.',
        dominioSim: 'Usamos o domínio que você já tem.',
        dominioNao: 'Ajudamos você a registrar o domínio no seu nome (o valor anual é pago ao Registro.br).'
      }
    },

    // Usado em termos.html e privacidade.html. Revisar com um(a) advogado(a) antes de publicar.
    legal: {
      atualizadoEm: '19/11/2026', // [PROVISÓRIO] data da última revisão dos termos e da política
      retencaoChatMeses: 12, // [PROVISÓRIO] conversas do chat são apagadas X meses após a última mensagem
      retencaoBriefingMeses: 12, // [PROVISÓRIO] briefing e arquivos apagados X meses após a entrega do site
      retencaoPedidosAnos: 5, // [PROVISÓRIO] registros de venda (obrigações fiscais/contábeis; confirmar com o contador)
      suportePosEntregaDias: 30, // [PROVISÓRIO] correção de erros sem custo após a publicação
      respostaClienteDias: 15, // [PROVISÓRIO] prazo para o cliente responder/aprovar antes de o projeto ser pausado
      pausaInatividadeDias: 90, // [PROVISÓRIO] projeto parado por falta de retorno do cliente pode ser encerrado
      // [PROVISÓRIO] política de cancelamento depois dos 7 dias do direito de arrependimento
      cancelamentoApos7Dias: 'Depois desse prazo, o cancelamento pode ser pedido a qualquer momento antes da entrega. Nesse caso, devolvemos o valor pago descontada a parte proporcional ao trabalho já realizado, que informaremos por escrito antes do reembolso.'
    },

    // Só projetos REAIS e autorizados pelo cliente. Lista vazia = seção oculta.
    // Formato: { nome, segmento, url, foto, alt }. foto = nome-base gerado por testes/portfolio/gerar.py
    // (assets/img/portfolio/<foto>-480|800|1200.webp|png). O campo antigo imagem (um único arquivo) ainda funciona.
    portfolio: {
      projetos: []
    },

    // Só depoimentos REAIS e autorizados. Lista vazia = seção oculta.
    // Formato: { nome, negocio, texto }
    depoimentos: []
  };

  function congelar(obj) {
    Object.keys(obj).forEach(function (chave) {
      var valor = obj[chave];
      if (valor && typeof valor === 'object') congelar(valor);
    });
    return Object.freeze(obj);
  }

  window.PBR_CONFIG = congelar(config);
})();
