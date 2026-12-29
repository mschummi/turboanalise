// TurboAnálise API (ficheiro único para Cloudflare Workers)
// TurboAnálise: motor de análise (sem dependências, corre em Cloudflare Workers e Node)
const VERSAO = '1.0';

const CATEGORIAS = {
  rastreamento: { nome: 'Rastreamento de Anúncios', peso: 22, descricao: 'Se os anúncios conseguem medir e otimizar resultados.' },
  conversao: { nome: 'Conversão e Contacto', peso: 22, descricao: 'Se quem chega ao site tem formas fáceis de se tornar cliente.' },
  velocidade: { nome: 'Velocidade e Mobile', peso: 16, descricao: 'Velocidade no telemóvel, onde chega a maioria do tráfego pago.' },
  seo: { nome: 'SEO', peso: 17, descricao: 'Se o Google percebe e mostra bem o site nas pesquisas.' },
  confianca: { nome: 'Confiança e Legal', peso: 8, descricao: 'Segurança, RGPD e sinais que dão confiança ao visitante.' },
  geo: { nome: 'GEO (Pesquisa por IA)', peso: 15, descricao: 'Se o ChatGPT, o Gemini, o Perplexity e as respostas de IA do Google conseguem ler o site e recomendá-lo.' },
};

// Robôs de IA que contam para o GEO (pesquisa e citação em respostas de IA)
const ROBOS_IA = ['GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-SearchBot', 'anthropic-ai', 'PerplexityBot', 'Google-Extended', 'Applebot-Extended', 'CCBot'];
// Principais: se estes estiverem bloqueados, o site fica fora das respostas de IA
const ROBOS_PRINCIPAIS = ['GPTBot', 'OAI-SearchBot', 'ClaudeBot', 'PerplexityBot', 'Google-Extended'];

// Lê o robots.txt e devolve os robôs de IA com acesso bloqueado à raiz do site
function robosIABloqueados(txt) {
  if (txt == null) return [];
  const grupos = []; // { agentes: [], bloqueiaTudo: bool, permiteRaiz: bool }
  let atual = null, leuRegra = false;
  for (const bruta of txt.split(/\r?\n/)) {
    const linha = bruta.replace(/#.*/, '').trim();
    const m = linha.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const k = m[1].toLowerCase(), v = m[2].trim();
    if (k === 'user-agent') {
      if (!atual || leuRegra) { atual = { agentes: [], bloqueiaTudo: false, permiteRaiz: false }; grupos.push(atual); leuRegra = false; }
      atual.agentes.push(v.toLowerCase());
    } else if (atual && (k === 'disallow' || k === 'allow')) {
      leuRegra = true;
      if (k === 'disallow' && v === '/') atual.bloqueiaTudo = true;
      if (k === 'allow' && v === '/') atual.permiteRaiz = true;
    }
  }
  const bloqueia = (g) => g.bloqueiaTudo && !g.permiteRaiz;
  const geral = grupos.filter((g) => g.agentes.includes('*')).some(bloqueia);
  return ROBOS_IA.filter((r) => {
    const proprio = grupos.filter((g) => g.agentes.includes(r.toLowerCase()));
    return proprio.length ? proprio.some(bloqueia) : geral;
  });
}

// ---------- utilitários ----------
const dec = (n, d = 1) => n.toFixed(d).replace('.', ',');
const lower = (s) => (s || '').toLowerCase();
function decode(s) {
  return (s || '')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/\s+/g, ' ').trim();
}
function atributos(tag) {
  const out = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  let m;
  const corpo = tag.replace(/^<\w+/, '').replace(/\/?>$/, '');
  while ((m = re.exec(corpo))) out[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
  return out;
}
const tags = (html, nome) => html.match(new RegExp(`<${nome}\\b[^>]*>`, 'gi')) || [];

function extrair(html) {
  const metas = tags(html, 'meta').map(atributos);
  const meta = (k) => {
    const m = metas.find((a) => lower(a.name) === k || lower(a.property) === k);
    return m ? decode(m.content) : null;
  };
  const linksTags = tags(html, 'link').map(atributos);
  const anchors = tags(html, 'a').map(atributos);
  const imgs = tags(html, 'img').map(atributos);
  const htmlTag = atributos((html.match(/<html\b[^>]*>/i) || ['<html>'])[0]);
  const title = decode((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]);
  const h1s = (html.match(/<h1\b[^>]*>[\s\S]*?<\/h1>/gi) || []).map((h) => decode(h.replace(/<[^>]+>/g, ' ')));
  const h2count = (html.match(/<h2\b/gi) || []).length;
  const jsonld = (html.match(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi) || []);
  const texto = decode(
    html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ').replace(/<[^>]+>/g, ' ')
  );
  return {
    title, h1s, h2count, metas, meta, linksTags, anchors, imgs, jsonld, texto,
    lang: htmlTag.lang || '',
    palavras: texto ? texto.split(/\s+/).filter((w) => w.length > 1).length : 0,
  };
}

// ---------- deteções ----------
const DET = {
  metaPixel: { html: /connect\.facebook\.net\/[^"']*fbevents\.js|fbq\(\s*['"]init/i, rede: /facebook\.com\/tr|fbevents\.js/i },
  ga4: { html: /googletagmanager\.com\/gtag\/js\?id=G-|gtag\(\s*['"]config['"]\s*,\s*['"]G-/i, rede: /google-analytics\.com\/g\/collect|gtag\/js\?id=G-|analytics\.google\.com\/g\/collect/i },
  gtm: { html: /googletagmanager\.com\/gtm\.js|GTM-[A-Z0-9]{5,}/, rede: /googletagmanager\.com\/gtm\.js/i },
  googleAds: { html: /['"]AW-\d{6,}/, rede: /googleadservices\.com|googleads\.g\.doubleclick\.net\/pagead|gtag\/js\?id=AW-/i },
  tiktok: { html: /analytics\.tiktok\.com/i, rede: /analytics\.tiktok\.com/i },
  cookies: { html: /cookiebot|cookieyes|cky-consent|complianz|cmplz|onetrust|iubenda|cookie-law-info|borlabs|termly|usercentrics|cookie-notice|moove_gdpr|gdpr-cookie|real-cookie-banner|cookiefirst|axeptio|klaro/i, rede: /cookiebot|cookieyes|onetrust|iubenda|usercentrics|termly|cookiefirst|axeptio/i },
  chat: { html: /tawk\.to|client\.crisp\.chat|widget\.intercom|tidio|livechatinc|jivosite|jivochat|zopim|zdassets|js\.hs-scripts|manychat|gptmaker|botpress|landbot|chatbase|voiceflow|smartsupp|chaport|userlike|freshchat|drift\.com|customerly/i, rede: /tawk\.to|crisp\.chat|intercom|tidio|livechatinc|jivosite|zdassets|manychat|gptmaker|botpress|landbot|chatbase|voiceflow|smartsupp|freshchat|drift\.com/i },
};

const NO_GTM = {
  metaPixel: /connect\.facebook\.net|fbevents\.js|\bfbq\(/,
  ga4: /"G-[A-Z0-9]{6,}"|__gaawc|__googtag/,
  googleAds: /AW-\d{6,}|__awct|__sp"/,
  tiktok: /analytics\.tiktok\.com|ttq\./,
};
function detetar(chave, html, rede, gtm, scripts) {
  const d = DET[chave];
  if (d.html.test(html)) return 'html';
  if (scripts && d.html.test(scripts)) return 'script';
  if (rede && rede.some((u) => d.rede.test(u))) return 'rede';
  if (gtm && NO_GTM[chave] && NO_GTM[chave].test(gtm)) return 'gtm';
  return null;
}

// ---------- PageSpeed ----------
function idsGTM(html) {
  return [...new Set(String(html || '').match(/GTM-[A-Z0-9]{5,9}/g) || [])].slice(0, 3);
}

function extrairPSI(json) {
  if (!json || !json.lighthouseResult) return null;
  const lr = json.lighthouseResult;
  const a = lr.audits || {};
  const c = lr.categories || {};
  const num = (k) => (a[k] && typeof a[k].numericValue === 'number' ? a[k].numericValue : null);
  const sc = (k) => (c[k] && typeof c[k].score === 'number' ? c[k].score : null);
  const rede = ((a['network-requests'] || {}).details || {}).items?.map((i) => i.url) || [];
  return {
    performance: sc('performance'), seo: sc('seo'), acessibilidade: sc('accessibility'), boasPraticas: sc('best-practices'),
    lcp: num('largest-contentful-paint'), fcp: num('first-contentful-paint'), cls: num('cumulative-layout-shift'),
    tbt: num('total-blocking-time'), si: num('speed-index'),
    pesoTotal: num('total-byte-weight'),
    screenshot: a['final-screenshot']?.details?.data || null,
    rede,
    auditorias: Object.fromEntries(['document-title', 'meta-description', 'html-has-lang', 'viewport', 'is-crawlable', 'canonical', 'image-alt', 'is-on-https']
      .filter((k) => a[k] && a[k].scoreDisplayMode !== 'notApplicable').map((k) => [k, a[k].score])),
    bloqueado: rede.length < 15 && rede.some((u) => /vercel\/security|challenge-platform|cdn-cgi\/challenge|captcha|ddos-guard|sucuri/i.test(u)),
  };
}

// ---------- análise ----------
function analisar({ url, urlFinal, estado, html, tempoResposta, robotsOk, robotsTxt, llmsOk, sitemapOk, psi, gtm, bloqueado, scripts }) {
  html = html || '';
  const e = extrair(html);
  const rede = psi?.rede || null;
  const h = html;
  const L = lower(h);
  const hrefs = e.anchors.map((a) => a.href || '').filter(Boolean);
  const checks = [];
  const add = (c) => checks.push(c);
  const temGTM = !!detetar('gtm', h, rede, null, scripts);
  const viaScript = (v) => (v === 'script' ? ' Carrega por script do próprio site (normalmente só depois de aceitar os cookies).' : '');
  // Se lemos o contentor do Tag Manager, a ausência é confirmada. Sem contentor nem dados de rede, fica por confirmar.
  const viaGTM = (x) => (x ? 1 : temGTM && !rede && !gtm ? null : 0);

  // ===== RASTREAMENTO =====
  const pixel = detetar('metaPixel', h, rede, gtm, scripts);
  add({ id: 'pixel', cat: 'rastreamento', peso: 5, valor: viaGTM(pixel),
    titulo: 'Meta Pixel (Facebook e Instagram)',
    ok: pixel === 'html' ? 'Pixel da Meta instalado.' : pixel === 'script' ? 'Pixel da Meta instalado.' + viaScript(pixel) : pixel === 'gtm' ? 'Pixel da Meta ativo, configurado no Google Tag Manager.' : 'Pixel da Meta ativo (confirmado nos pedidos da página).',
    falha: temGTM && gtm ? 'O Pixel da Meta não está no site nem no Google Tag Manager publicado.' : 'Não encontrámos o Pixel da Meta.',
    incerto: 'Existe Google Tag Manager, mas não foi possível confirmar se o Pixel da Meta está lá dentro.',
    impacto: 'Sem Pixel, a Meta não sabe quem pediu contacto. Não otimiza para quem converte, não faz remarketing e o custo por lead sobe.',
    solucao: 'Instalar o Pixel e a API de Conversões, com eventos de Lead e Contacto configurados.' });

  const ga4 = detetar('ga4', h, rede, gtm, scripts);
  add({ id: 'ga4', cat: 'rastreamento', peso: 3, valor: viaGTM(ga4),
    titulo: 'Google Analytics 4',
    ok: ga4 === 'gtm' ? 'Google Analytics 4 configurado no Google Tag Manager.' : 'Google Analytics 4 instalado.' + viaScript(ga4), falha: 'Não encontrámos o Google Analytics 4.',
    incerto: 'Existe Google Tag Manager, mas não foi possível confirmar o Google Analytics 4.',
    impacto: 'Sem Analytics não há forma de saber de onde vêm as visitas nem que páginas geram contactos.',
    solucao: 'Configurar o GA4 com eventos de conversão (formulário, WhatsApp, telefone).' });

  const gads = detetar('googleAds', h, rede, gtm, scripts);
  add({ id: 'gads', cat: 'rastreamento', peso: 3, valor: viaGTM(gads),
    titulo: 'Etiqueta de conversões Google Ads',
    ok: gads === 'gtm' ? 'Etiqueta do Google Ads configurada no Google Tag Manager.' : 'Etiqueta do Google Ads detetada.' + viaScript(gads), falha: 'Sem etiqueta de conversões do Google Ads.',
    incerto: 'Não foi possível confirmar a etiqueta do Google Ads (pode estar dentro do Tag Manager).',
    impacto: 'O Google Ads não consegue usar licitação inteligente sem saber que pesquisas geraram clientes.',
    solucao: 'Criar conversões no Google Ads e instalar a etiqueta global com acompanhamento de chamadas e formulários.' });

  add({ id: 'gtm', cat: 'rastreamento', peso: 1, valor: temGTM ? 1 : 0,
    titulo: 'Google Tag Manager',
    ok: 'Google Tag Manager instalado. Facilita gerir todas as etiquetas.' + viaScript(temGTM && !DET.gtm.html.test(h) ? 'script' : null), falha: 'Sem Google Tag Manager.',
    impacto: 'Cada alteração de rastreamento obriga a mexer no código do site, o que atrasa campanhas.',
    solucao: 'Centralizar Pixel, Analytics e Google Ads no Tag Manager.' });

  // ===== CONVERSÃO =====
  const wa = hrefs.some((x) => /wa\.me\/|api\.whatsapp\.com|whatsapp:\/\/|web\.whatsapp\.com\/send/i.test(x)) || /wa\.me\/\d|api\.whatsapp\.com\/send|joinchat|click-to-chat|wa-chat|whatsapp-button/i.test(h);
  add({ id: 'whatsapp', cat: 'conversao', peso: 4, valor: wa ? 1 : 0,
    titulo: 'Contacto por WhatsApp',
    ok: 'Botão ou link de WhatsApp presente.', falha: 'Sem botão de WhatsApp.',
    impacto: 'Em Portugal o WhatsApp é o canal com menos atrito. Quem vem de um anúncio quer falar já, não preencher formulários longos.',
    solucao: 'Botão de WhatsApp fixo no telemóvel, com mensagem pré-preenchida e rastreado como conversão.' });

  const tel = hrefs.some((x) => /^tel:/i.test(x));
  add({ id: 'tel', cat: 'conversao', peso: 2, valor: tel ? 1 : 0,
    titulo: 'Telefone clicável',
    ok: 'Número de telefone clicável.', falha: 'O telefone não é clicável no telemóvel.',
    impacto: 'No telemóvel, um número que não se toca para ligar perde chamadas.',
    solucao: 'Transformar todos os números em links "tel:" e medir os cliques como conversão.' });

  const form = /<form\b/i.test(h) || /typeform\.com|jotform|forms\.gle|docs\.google\.com\/forms|hsforms|tally\.so|fluentform|wpforms|gravityforms|elementor-form|wpcf7/i.test(h);
  add({ id: 'form', cat: 'conversao', peso: 3, valor: form ? 1 : 0,
    titulo: 'Formulário de contacto',
    ok: 'Formulário de contacto presente.', falha: 'Sem formulário de contacto na página.',
    impacto: 'Parte das pessoas prefere deixar o contacto e ser chamada. Sem formulário, essas visitas saem sem deixar rasto.',
    solucao: 'Formulário curto (nome, telefone, interesse) ligado ao CRM e com resposta automática.' });

  const booking = /calendly|booksy|fresha|treatwell|doctoralia|simplybook|setmore|acuityscheduling|zappyrest|bookly|amelia|youcanbook|cal\.com|reservio|timify|planity/i.test(h)
    || /marcar (consulta|avalia|visita|sess)|agendar|marca[çc][ãa]o online|reserv(a|e) (online|já)|marque (já|agora|a sua)/i.test(e.texto);
  add({ id: 'booking', cat: 'conversao', peso: 2, valor: booking ? 1 : 0,
    titulo: 'Marcação online',
    ok: 'Existe opção de marcação ou agendamento.', falha: 'Não há forma de marcar online.',
    impacto: 'Quem está pronto para marcar à noite ou ao fim de semana não consegue, e acaba por marcar com a concorrência.',
    solucao: 'Agenda online integrada, ou um agente de IA que marca diretamente na agenda.' });

  const chat = detetar('chat', h, rede);
  add({ id: 'chat', cat: 'conversao', peso: 3, valor: chat ? 1 : 0,
    titulo: 'Atendimento automático (chat ou IA)',
    ok: 'Existe chat ou atendimento automático.', falha: 'Sem atendimento automático.',
    impacto: 'A maioria dos leads escolhe quem responde primeiro. Sem resposta automática, quem contacta fora de horas fica à espera e arrefece.',
    solucao: 'Agente de IA que responde em segundos, 24/7, esclarece dúvidas, qualifica o pedido e agenda.' });

  const ctas = hrefs.filter((x) => /^tel:|wa\.me|whatsapp|^mailto:|contact|contacto|marca|agend|book/i.test(x)).length;
  add({ id: 'ctas', cat: 'conversao', peso: 2, valor: ctas >= 3 ? 1 : ctas >= 1 ? 0.5 : 0,
    titulo: 'Chamadas para ação',
    ok: `${ctas} ligações de contacto ao longo da página.`, falha: ctas ? `Apenas ${ctas} ligação de contacto na página.` : 'Sem chamadas para ação de contacto.',
    impacto: 'Quem lê a página até ao fim tem de encontrar um botão sem voltar ao topo.',
    solucao: 'Repetir o botão de contacto a cada secção e fixá-lo no telemóvel.' });

  // ===== VELOCIDADE =====
  if (psi && psi.performance != null) {
    const p = psi.performance;
    add({ id: 'perf', cat: 'velocidade', peso: 5, valor: p >= 0.9 ? 1 : p >= 0.5 ? 0.5 : p >= 0.3 ? 0.25 : 0,
      titulo: 'Desempenho no telemóvel (Google)',
      ok: `Nota de desempenho mobile ${Math.round(p * 100)}/100.`, falha: `Nota de desempenho mobile ${Math.round(p * 100)}/100.`,
      impacto: 'Páginas lentas perdem visitas pagas antes de carregar. O Google e a Meta também penalizam páginas lentas no custo.',
      solucao: 'Comprimir imagens, reduzir scripts e plugins, ativar cache e CDN.' });
    if (psi.lcp != null) {
      const s = psi.lcp / 1000;
      add({ id: 'lcp', cat: 'velocidade', peso: 3, valor: s <= 2.5 ? 1 : s <= 4 ? 0.5 : 0,
        titulo: 'Tempo até ver o conteúdo principal',
        ok: `${dec(s)} s até mostrar o conteúdo principal (bom: até 2,5 s).`, falha: `${dec(s)} s até mostrar o conteúdo principal (bom: até 2,5 s).`,
        impacto: 'Cada segundo extra no telemóvel aumenta a percentagem de pessoas que fecham a página.',
        solucao: 'Otimizar a imagem principal e carregar primeiro o que aparece no ecrã.' });
    }
    if (psi.cls != null) {
      add({ id: 'cls', cat: 'velocidade', peso: 1, valor: psi.cls <= 0.1 ? 1 : psi.cls <= 0.25 ? 0.5 : 0,
        titulo: 'Estabilidade visual',
        ok: 'A página não salta enquanto carrega.', falha: `A página mexe enquanto carrega (CLS ${dec(psi.cls, 2)}).`,
        impacto: 'Elementos a saltar fazem o visitante carregar no sítio errado e desistir.',
        solucao: 'Reservar espaço para imagens, banners e fontes.' });
    }
  } else {
    add({ id: 'perf', cat: 'velocidade', peso: 5, valor: null, titulo: 'Desempenho no telemóvel (Google)',
      incerto: 'Não foi possível obter os dados de velocidade do Google nesta análise.', impacto: '', solucao: '' });
  }
  if (tempoResposta != null) {
    add({ id: 'ttfb', cat: 'velocidade', peso: 1, valor: tempoResposta <= 800 ? 1 : tempoResposta <= 1800 ? 0.5 : 0,
      titulo: 'Resposta do servidor',
      ok: `O servidor respondeu em ${dec(tempoResposta / 1000)} s.`, falha: `O servidor demorou ${dec(tempoResposta / 1000)} s a responder.`,
      impacto: 'Um servidor lento atrasa tudo o resto.', solucao: 'Alojamento mais rápido, cache de página e CDN.' });
  }
  const vp = e.meta('viewport');
  add({ id: 'viewport', cat: 'velocidade', peso: 2, valor: vp && /width=device-width/i.test(vp) ? 1 : 0,
    titulo: 'Adaptado a telemóvel',
    ok: 'Página configurada para telemóvel.', falha: 'A página não está configurada para telemóvel.',
    impacto: 'A maioria das visitas vindas de anúncios é em telemóvel.', solucao: 'Tornar o site responsivo.' });

  // ===== SEO =====
  const tl = e.title.length;
  add({ id: 'title', cat: 'seo', peso: 3, valor: !tl ? 0 : tl >= 30 && tl <= 65 ? 1 : 0.5,
    titulo: 'Título da página',
    ok: `"${e.title}" (${tl} caracteres).`, falha: !tl ? 'A página não tem título.' : `"${e.title}" (${tl} caracteres, o ideal é entre 30 e 65).`,
    impacto: 'O título é a primeira coisa que aparece no Google. Deve dizer o serviço e a zona.',
    solucao: 'Título com serviço principal + localidade + marca.' });
  const md = e.meta('description') || '';
  add({ id: 'desc', cat: 'seo', peso: 2, valor: !md ? 0 : md.length >= 70 && md.length <= 160 ? 1 : 0.5,
    titulo: 'Meta descrição',
    ok: `Descrição com ${md.length} caracteres.`, falha: !md ? 'Sem meta descrição.' : `Descrição com ${md.length} caracteres (o ideal é entre 70 e 160).`,
    impacto: 'É o texto que convence a clicar no resultado do Google.', solucao: 'Descrição com benefício claro e chamada para ação.' });
  add({ id: 'h1', cat: 'seo', peso: 2, valor: e.h1s.length === 1 ? 1 : e.h1s.length > 1 ? 0.5 : 0,
    titulo: 'Título principal (H1)',
    ok: `Um H1: "${(e.h1s[0] || '').slice(0, 80)}".`, falha: e.h1s.length ? `${e.h1s.length} títulos H1 na mesma página (deve haver só um).` : 'Sem título principal H1.',
    impacto: 'O H1 diz ao Google o tema da página.', solucao: 'Um único H1 com o serviço principal.' });
  const comAlt = e.imgs.filter((i) => (i.alt || '').trim().length > 0).length;
  const pctAlt = e.imgs.length ? comAlt / e.imgs.length : 1;
  add({ id: 'alt', cat: 'seo', peso: 1, valor: pctAlt >= 0.8 ? 1 : pctAlt >= 0.5 ? 0.5 : 0,
    titulo: 'Texto alternativo nas imagens',
    ok: `${comAlt} de ${e.imgs.length} imagens com descrição.`, falha: `Só ${comAlt} de ${e.imgs.length} imagens têm descrição.`,
    impacto: 'Imagens sem descrição não aparecem no Google Imagens e prejudicam a acessibilidade.', solucao: 'Descrever cada imagem com palavras-chave relevantes.' });
  const canonical = e.linksTags.some((l) => lower(l.rel) === 'canonical');
  add({ id: 'canonical', cat: 'seo', peso: 1, valor: canonical ? 1 : 0,
    titulo: 'URL canónico', ok: 'URL canónico definido.', falha: 'Sem URL canónico.',
    impacto: 'Sem canónico, o Google pode tratar versões da mesma página como conteúdo duplicado.', solucao: 'Definir o canónico em todas as páginas.' });
  const noindex = /noindex/i.test(e.meta('robots') || '');
  add({ id: 'index', cat: 'seo', peso: 3, valor: noindex ? 0 : 1,
    titulo: 'Indexação no Google', ok: 'A página pode aparecer no Google.', falha: 'A página está bloqueada ao Google (noindex).',
    impacto: 'Com noindex o site não aparece nas pesquisas.', solucao: 'Remover o noindex das páginas públicas.' });
  add({ id: 'robots', cat: 'seo', peso: 1, valor: robotsOk ? 1 : 0,
    titulo: 'Ficheiro robots.txt', ok: 'robots.txt presente.', falha: 'Sem robots.txt.',
    impacto: 'Ajuda o Google a rastrear o site da forma certa.', solucao: 'Criar o robots.txt com a localização do sitemap.' });
  add({ id: 'sitemap', cat: 'seo', peso: 1, valor: sitemapOk ? 1 : 0,
    titulo: 'Mapa do site (sitemap)', ok: 'Sitemap encontrado.', falha: 'Sitemap não encontrado.',
    impacto: 'Sem sitemap, páginas novas demoram mais a aparecer no Google.', solucao: 'Gerar o sitemap e submetê-lo na Search Console.' });
  const ld = e.jsonld.join(' ');
  const localBiz = /LocalBusiness|MedicalBusiness|MedicalClinic|HealthAndBeautyBusiness|BeautySalon|DaySpa|Dentist|Physician|RealEstateAgent|HomeAndConstructionBusiness|ProfessionalService|Store|Organization/i.test(ld);
  add({ id: 'schema', cat: 'seo', peso: 2, valor: localBiz ? 1 : e.jsonld.length ? 0.5 : 0,
    titulo: 'Dados estruturados (negócio local)',
    ok: 'Dados estruturados do negócio presentes.', falha: e.jsonld.length ? 'Tem dados estruturados, mas não identificam o negócio local.' : 'Sem dados estruturados.',
    impacto: 'Ajudam o Google a mostrar morada, horário e avaliações, e a perceber o negócio para pesquisas locais e respostas de IA.',
    solucao: 'Marcação LocalBusiness com morada, telefone, horário e zona de atuação.' });
  const ogOk = e.meta('og:title') && e.meta('og:image');
  add({ id: 'og', cat: 'seo', peso: 1, valor: ogOk ? 1 : e.meta('og:title') ? 0.5 : 0,
    titulo: 'Pré-visualização ao partilhar', ok: 'Título e imagem de partilha definidos.', falha: 'Partilhas no WhatsApp e redes sociais saem sem imagem ou título.',
    impacto: 'Um link partilhado sem imagem recebe menos cliques.', solucao: 'Definir título, descrição e imagem Open Graph.' });
  add({ id: 'conteudo', cat: 'seo', peso: 2, valor: e.palavras >= 400 ? 1 : e.palavras >= 200 ? 0.5 : 0,
    titulo: 'Quantidade de texto', ok: `${e.palavras} palavras na página.`, falha: `Apenas ${e.palavras} palavras na página.`,
    impacto: 'Pouco texto dá ao Google pouca informação para mostrar o site nas pesquisas.', solucao: 'Descrever serviços, zona, dúvidas frequentes e resultados.' });
  if (psi && psi.seo != null) {
    add({ id: 'psiseo', cat: 'seo', peso: 2, valor: psi.seo >= 0.9 ? 1 : psi.seo >= 0.7 ? 0.5 : 0,
      titulo: 'Avaliação SEO técnica (Google)', ok: `Nota SEO do Google ${Math.round(psi.seo * 100)}/100.`, falha: `Nota SEO do Google ${Math.round(psi.seo * 100)}/100.`,
      impacto: 'Problemas técnicos básicos reduzem a visibilidade.', solucao: 'Corrigir os pontos assinalados pelo Lighthouse.' });
  }

  // ===== CONFIANÇA =====
  const https = /^https:/i.test(urlFinal || url);
  add({ id: 'https', cat: 'confianca', peso: 3, valor: https ? 1 : 0,
    titulo: 'Ligação segura (HTTPS)', ok: 'Site com HTTPS.', falha: 'Site sem HTTPS. O browser mostra "Não seguro".',
    impacto: 'O aviso de site não seguro afasta visitantes e prejudica anúncios.', solucao: 'Instalar certificado SSL e forçar HTTPS.' });
  const ck = detetar('cookies', h, rede);
  add({ id: 'cookies', cat: 'confianca', peso: 2, valor: ck ? 1 : 0,
    titulo: 'Consentimento de cookies (RGPD)', ok: 'Banner de consentimento de cookies detetado.', falha: 'Não detetámos gestão de consentimento de cookies.',
    impacto: 'Na UE, o Pixel e o Analytics precisam de consentimento. Sem isso há risco legal e perda de dados com o Consent Mode.',
    solucao: 'Plataforma de consentimento com Google Consent Mode v2.' });
  const priv = hrefs.some((x) => /privac|privacy|rgpd|gdpr/i.test(x)) || /pol[ií]tica de privacidade/i.test(e.texto);
  add({ id: 'privacidade', cat: 'confianca', peso: 1, valor: priv ? 1 : 0,
    titulo: 'Política de privacidade', ok: 'Link para política de privacidade.', falha: 'Sem política de privacidade visível.',
    impacto: 'É obrigatória quando se recolhem dados, e a Meta pode exigi-la nos formulários.', solucao: 'Publicar a política e ligá-la no rodapé e nos formulários.' });
  const livro = /livroreclamacoes\.pt|livro de reclama/i.test(h);
  add({ id: 'livro', cat: 'confianca', peso: 1, valor: livro ? 1 : 0,
    titulo: 'Livro de Reclamações Eletrónico', ok: 'Link para o Livro de Reclamações.', falha: 'Sem link para o Livro de Reclamações Eletrónico.',
    impacto: 'Em Portugal, quem tem site deve mostrar o acesso ao Livro de Reclamações Eletrónico.', solucao: 'Adicionar o link e o símbolo no rodapé.' });
  const prova = /testemunho|opini(ões|oes) d|avalia[çc](ões|oes) (d|no|google)|o que dizem|clientes satisfeitos|google reviews|\d[.,]\d ?(estrelas|★)/i.test(e.texto) || /trustindex|elfsight-app[^"']*review|ti-widget|wp-google-reviews|grw-|reviews-widget/i.test(h);
  add({ id: 'prova', cat: 'confianca', peso: 2, valor: prova ? 1 : 0,
    titulo: 'Prova social', ok: 'Testemunhos ou avaliações visíveis.', falha: 'Sem testemunhos ou avaliações na página.',
    impacto: 'Quem chega de um anúncio não conhece a marca. As avaliações são o que reduz a desconfiança.', solucao: 'Mostrar avaliações Google e testemunhos reais com nome e foto.' });
  add({ id: 'lang', cat: 'confianca', peso: 1, valor: /^pt(-pt)?$/i.test(e.lang) ? 1 : e.lang ? 0.5 : 0,
    titulo: 'Idioma definido', ok: `Idioma definido (${e.lang}).`,
    falha: /^pt-br$/i.test(e.lang) ? 'Idioma definido como português do Brasil (pt-BR). Para Portugal deve ser pt-PT.' : e.lang ? `Idioma definido como "${e.lang}".` : 'Idioma da página não definido.',
    impacto: 'Ajuda o Google a mostrar o site a quem pesquisa em português.', solucao: 'Definir lang="pt-PT".' });


  // ===== GEO (otimização para pesquisa por IA) =====
  const bloq = robosIABloqueados(robotsTxt);
  const bloqPrinc = bloq.filter((r) => ROBOS_PRINCIPAIS.includes(r));
  add({ id: 'robosia', cat: 'geo', peso: 4, valor: robotsTxt == null && robotsOk == null ? null : bloqPrinc.length === 0 ? (bloq.length ? 0.75 : 1) : bloqPrinc.length >= 3 ? 0 : 0.25,
    titulo: 'Acesso dos robôs de IA',
    ok: bloq.length ? `Os principais robôs de IA podem ler o site (bloqueados: ${bloq.join(', ')}).` : 'Os robôs do ChatGPT, Claude, Perplexity e Google IA podem ler o site.',
    falha: bloqPrinc.length ? `O site bloqueia robôs de IA (${bloqPrinc.join(', ')}). Não aparece nas respostas dessas ferramentas.` : `Bloqueia alguns robôs de IA (${bloq.join(', ')}), mas os principais conseguem ler o site.`,
    impacto: 'Se o robô não pode ler o site, o ChatGPT, o Perplexity e as respostas de IA do Google não o conseguem recomendar.',
    solucao: 'Remover o bloqueio no robots.txt aos robôs de pesquisa de IA (OAI-SearchBot, PerplexityBot, ClaudeBot, Google-Extended).' });
  add({ id: 'llms', cat: 'geo', peso: 1, valor: llmsOk == null ? null : llmsOk ? 1 : 0,
    titulo: 'Ficheiro llms.txt', ok: 'llms.txt presente.', falha: 'Sem ficheiro llms.txt.',
    impacto: 'Resume o negócio para as IAs. Ainda não há prova de que as principais plataformas o usem, por isso tem peso baixo, mas custa pouco a fazer.',
    solucao: 'Criar /llms.txt com quem é o negócio, serviços, zona e contactos, em texto simples.' });
  const tiposLD = (ld.match(/"@type"\s*:\s*(\[[^\]]*\]|"[^"]*")/g) || []).join(' ');
  const temNegocio = /LocalBusiness|MedicalBusiness|MedicalClinic|HealthAndBeautyBusiness|BeautySalon|DaySpa|Dentist|Physician|RealEstateAgent|HomeAndConstructionBusiness|ProfessionalService|Organization|Store/i.test(tiposLD);
  const temRico = /FAQPage|Service|AggregateRating|Review|Person|Offer|Product|MedicalProcedure|Article|BlogPosting|HowTo/i.test(tiposLD);
  add({ id: 'schemaia', cat: 'geo', peso: 3, valor: temNegocio && temRico ? 1 : temNegocio || temRico ? 0.5 : 0,
    titulo: 'Dados estruturados para IA',
    ok: 'Negócio e serviços, perguntas ou avaliações descritos em dados estruturados.',
    falha: temNegocio ? 'Identifica o negócio, mas faltam serviços, perguntas frequentes ou avaliações em dados estruturados.' : temRico ? 'Tem dados estruturados, mas não identificam o negócio.' : 'Sem dados estruturados.',
    impacto: 'As IAs usam estes dados para perceber quem é o negócio, o que faz e onde. Sem eles, têm de adivinhar.',
    solucao: 'Marcar o negócio (LocalBusiness), os serviços (Service) e as perguntas frequentes (FAQPage) em JSON-LD.' });
  const titulosPerg = (html.match(/<h[2-4]\b[^>]*>[\s\S]*?<\/h[2-4]>/gi) || []).map((x) => decode(x.replace(/<[^>]+>/g, ' '))).filter((x) => /\?\s*$/.test(x));
  const faqLD = /FAQPage/i.test(tiposLD);
  const nPerg = titulosPerg.length + (faqLD && !titulosPerg.length ? 3 : 0);
  add({ id: 'perguntas', cat: 'geo', peso: 3, valor: nPerg >= 3 ? 1 : nPerg >= 1 ? 0.5 : 0,
    titulo: 'Perguntas e respostas diretas',
    ok: `${nPerg >= 3 ? 'Várias' : 'Algumas'} perguntas frequentes respondidas na página.`, falha: 'Sem perguntas frequentes com respostas diretas.',
    impacto: 'As IAs citam respostas curtas a perguntas concretas ("quanto custa", "como funciona"). Sem elas, o concorrente é citado.',
    solucao: 'Secção de perguntas frequentes com respostas de 2 a 3 frases, em títulos escritos como pergunta.' });
  const raiz = /<div[^>]+id=["'](root|app|__next|__nuxt)["']/i.test(html);
  add({ id: 'semjs', cat: 'geo', peso: 3, valor: e.palavras >= 150 ? 1 : e.palavras >= 50 ? 0.5 : 0,
    titulo: 'Texto visível sem JavaScript',
    ok: `${e.palavras} palavras legíveis diretamente no código da página.`,
    falha: raiz && e.palavras < 150 ? 'O conteúdo só aparece depois de correr JavaScript. A maioria dos robôs de IA não o vê.' : `Só ${e.palavras} palavras legíveis no código da página.`,
    impacto: 'Os robôs de IA, ao contrário do Google, quase nunca executam JavaScript. Um site que "monta" o texto no browser fica vazio para eles.',
    solucao: 'Gerar o texto no servidor (renderização no servidor ou HTML estático) para os serviços e contactos.' });
  const sociais = new Set(hrefs.map((x) => (x.match(/(facebook|instagram|linkedin|youtube|tiktok)\.com/i) || [])[1]?.toLowerCase()).filter(Boolean));
  const sameAs = /sameAs/i.test(ld);
  add({ id: 'entidade', cat: 'geo', peso: 2, valor: sameAs || sociais.size >= 2 ? 1 : sociais.size === 1 ? 0.5 : 0,
    titulo: 'Identidade do negócio ligada às redes',
    ok: sameAs ? 'Perfis oficiais ligados nos dados estruturados.' : `Ligações a ${[...sociais].join(', ')}.`,
    falha: sociais.size ? 'Só uma rede social ligada ao site.' : 'O site não liga a perfis oficiais do negócio.',
    impacto: 'As IAs confirmam que um negócio existe cruzando o site com as redes e o Google. Quanto mais ligações, mais confiança.',
    solucao: 'Ligar Instagram, Facebook, LinkedIn e Google no rodapé e em sameAs nos dados estruturados.' });
  const maps = hrefs.some((x) => /google\.[a-z.]+\/maps|maps\.app\.goo\.gl|g\.page|goo\.gl\/maps/i.test(x)) || /google\.[a-z.]+\/maps/i.test(L);
  add({ id: 'maps', cat: 'geo', peso: 1, valor: maps ? 1 : 0,
    titulo: 'Ligação ao Perfil de Empresa Google', ok: 'Ligação ao Google Maps presente.', falha: 'Sem ligação ao Google Maps ou Perfil de Empresa.',
    impacto: 'Para pesquisas locais por IA ("clínica perto de mim") o perfil Google é uma fonte central.', solucao: 'Incluir o mapa e a ligação ao Perfil de Empresa na página de contacto.' });
  const h2n = e.h2count;
  add({ id: 'estrutura', cat: 'geo', peso: 2, valor: e.h1s.length >= 1 && h2n >= 3 ? 1 : h2n >= 1 ? 0.5 : 0,
    titulo: 'Estrutura de títulos clara', ok: `${h2n} secções com título (H2).`, falha: h2n ? `Só ${h2n} secção(ões) com título.` : 'Sem secções com título H2.',
    impacto: 'As IAs dividem a página pelos títulos para extrair respostas. Texto corrido sem títulos é difícil de citar.', solucao: 'Dividir a página em secções com H2 que descrevam cada serviço ou pergunta.' });
  const data = /datePublished|dateModified|article:modified_time|article:published_time/i.test(h) || /<time\b[^>]*datetime=/i.test(h);
  add({ id: 'data', cat: 'geo', peso: 1, valor: data ? 1 : 0,
    titulo: 'Data de atualização do conteúdo', ok: 'Datas de publicação ou atualização presentes.', falha: 'Sem datas de publicação ou atualização.',
    impacto: 'As IAs preferem fontes atuais e datadas.', solucao: 'Indicar a data de atualização e marcá-la em datePublished/dateModified.' });

  // ===== site com proteção anti-robô: análise parcial com dados do Google =====
  if (bloqueado) {
    const A = psi?.auditorias || {};
    const viaGoogle = { title: 'document-title', desc: 'meta-description', lang: 'html-has-lang', viewport: 'viewport', index: 'is-crawlable', canonical: 'canonical', alt: 'image-alt', https: 'is-on-https' };
    const MSG = 'O site bloqueia leituras automáticas, por isso este ponto não foi verificado.';
    for (const c of checks) {
      if (['pixel', 'ga4', 'gads', 'cookies', 'chat', 'gtm'].includes(c.id)) {
        // só a rede registada pelo Google conta; o HTML não foi lido
        if (!rede) { c.valor = null; c.incerto = MSG; }
        continue;
      }
      if (['perf', 'lcp', 'cls', 'psiseo'].includes(c.id)) continue;
      const k = viaGoogle[c.id];
      if (k && A[k] != null) {
        c.valor = A[k] >= 0.9 ? 1 : 0;
        c.ok = c.titulo + ': correto (verificado pelo Google).';
        c.falha = c.titulo + ': com problemas (verificado pelo Google).';
        continue;
      }
      c.valor = null;
      c.incerto = MSG;
    }
  }

  // ===== pontuação =====
  for (const c of checks) {
    c.estado = c.valor == null ? 'incerto' : c.valor >= 0.99 ? 'ok' : c.valor > 0 ? 'aviso' : 'falha';
    c.texto = c.estado === 'ok' ? c.ok : c.estado === 'incerto' ? (c.incerto || 'Não foi possível verificar este ponto.') : c.falha;
    c.prioridade = c.valor == null ? 0 : c.peso * (1 - c.valor) * CATEGORIAS[c.cat].peso;
  }
  const categorias = {};
  let soma = 0, pesos = 0;
  for (const [k, cat] of Object.entries(CATEGORIAS)) {
    const cs = checks.filter((c) => c.cat === k && c.valor != null);
    const p = cs.reduce((s, c) => s + c.peso, 0);
    const pTotal = checks.filter((c) => c.cat === k).reduce((s, c) => s + c.peso, 0);
    // se metade ou mais do peso da categoria está por confirmar, não se dá nota
    const nota = p && p / pTotal > 0.5 ? (cs.reduce((s, c) => s + c.peso * c.valor, 0) / p) * 10 : null;
    categorias[k] = { ...cat, nota: nota == null ? null : Math.round(nota * 10) / 10, porConfirmar: pTotal - p > 0 };
    if (nota != null) { soma += nota * cat.peso; pesos += cat.peso; }
  }
  const nota = pesos ? Math.round((soma / pesos) * 10) / 10 : 0;
  const prioridades = checks.filter((c) => c.prioridade > 0).sort((a, b) => b.prioridade - a.prioridade).slice(0, 5).map((c) => c.id);

  let dominio = '';
  try { dominio = new URL(urlFinal || url).hostname.replace(/^www\./, ''); } catch {}

  return {
    versao: VERSAO,
    data: new Date().toISOString(),
    url, urlFinal, dominio, estado,
    titulo: e.title,
    nota, veredicto: veredicto(nota),
    categorias, checks, prioridades,
    psi: psi ? { performance: psi.performance, seo: psi.seo, acessibilidade: psi.acessibilidade, boasPraticas: psi.boasPraticas, lcp: psi.lcp, fcp: psi.fcp, cls: psi.cls, tbt: psi.tbt, si: psi.si, pesoTotal: psi.pesoTotal } : null,
    screenshot: psi?.screenshot || null,
    tecnologia: tecnologia(h),
    aviso: bloqueado ? 'Este site tem uma proteção contra acessos automáticos. A análise usou os dados que o Google recolheu ao abrir o site. Os pontos que exigem ler a página diretamente (WhatsApp, formulários, marcações, conteúdo) ficaram por confirmar.' : null,
  };
}

function veredicto(n) {
  if (n >= 8.5) return 'Site bem preparado. Há margem para afinar e escalar.';
  if (n >= 6.5) return 'Base razoável, mas há falhas que estão a desperdiçar investimento em anúncios.';
  if (n >= 4.5) return 'Há problemas importantes que fazem perder contactos todos os dias.';
  return 'O site não está preparado para receber tráfego pago. Cada euro investido rende menos do que podia.';
}

function tecnologia(h) {
  const t = [];
  if (/wp-content|wp-includes/i.test(h)) t.push('WordPress');
  if (/elementor/i.test(h)) t.push('Elementor');
  if (/wix\.com|wixstatic/i.test(h)) t.push('Wix');
  if (/squarespace/i.test(h)) t.push('Squarespace');
  if (/cdn\.shopify|shopify\.com/i.test(h)) t.push('Shopify');
  if (/webflow/i.test(h)) t.push('Webflow');
  if (/woocommerce/i.test(h)) t.push('WooCommerce');
  return t;
}

// TurboAnálise API: Cloudflare Worker
// Rotas:
//   GET /api/analisar?site=dominio.pt[&k=CHAVE]  -> corre a análise, guarda, devolve { id, relatorio }
//   GET /api/relatorio?id=XXXX                   -> devolve um relatório guardado
// Variáveis (wrangler secret / vars):
//   PSI_KEY      chave da API PageSpeed Insights (obrigatória em produção)
//   ACCESS_KEY   opcional; se definida, só quem a tiver pode criar análises
//   ORIGENS      opcional; origens permitidas no CORS, separadas por vírgula
// KV: REPORTS

// Identificação honesta de robô. Alguns servidores cortam a ligação a quem finge ser Chrome sem o ser.
const UA = 'Mozilla/5.0 (compatible; TurboAnalise/1.0; +https://analise.turbotrafego.pt)';
// Segunda identificação, usada só se o site recusar a primeira (5xx, 403 ou ligação cortada).
const UA_SIMPLES = 'Mozilla/5.0';
const UA_ALT = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Mobile Safari/537.36';
const TTL = 60 * 60 * 24 * 365; // relatórios ficam 1 ano

function cors(req, env) {
  const origem = req.headers.get('Origin') || '*';
  const lista = (env.ORIGENS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const permitido = !lista.length || lista.includes(origem) ? origem : lista[0];
  return { 'Access-Control-Allow-Origin': permitido, 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', Vary: 'Origin' };
}
const json = (obj, status, h) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...h } });

function normalizarUrl(site) {
  let s = (site || '').trim();
  if (!s) return null;
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  try {
    const u = new URL(s);
    if (!/\./.test(u.hostname) || /^(localhost|127\.|10\.|192\.168\.|169\.254\.)/.test(u.hostname)) return null;
    return u.origin + (u.pathname === '/' ? '/' : u.pathname);
  } catch { return null; }
}

async function comTimeout(promessa, ms) {
  let t;
  return Promise.race([promessa, new Promise((_, rej) => (t = setTimeout(() => rej(new Error('timeout')), ms)))]).finally(() => clearTimeout(t));
}

// Deteta páginas de desafio anti-robô. Uma página 200 com conteúdo real não é um desafio, mesmo que a
// Cloudflare lhe injete o script passivo /cdn-cgi/challenge-platform/ (acontece em muitos sites normais).
function detetarProtecao(estado, headers, html) {
  const h = (k) => (typeof headers.get === 'function' ? headers.get(k) : headers[k]);
  if (h('x-vercel-mitigated') || /Vercel Security Checkpoint/i.test(html)) return 'Vercel';
  if (h('cf-mitigated') || /<title>\s*(Just a moment|Attention Required!)|id=["']challenge-form["']|cf-browser-verification/i.test(html)) return 'Cloudflare';
  if ([403, 429, 503].includes(estado)) {
    if (/challenge-platform|cf-chl-/i.test(html)) return 'Cloudflare';
    if (/captcha|are you human|access denied|sucuri|ddos-guard/i.test(html)) return 'anti-robô';
  }
  return null;
}

async function buscarSite(url, ua = UA) {
  const t0 = Date.now();
  try {
    const r = await comTimeout(fetch(url, { headers: { 'User-Agent': ua, Accept: 'text/html', 'Accept-Language': 'pt-PT,pt;q=0.9' }, redirect: 'follow' }), 15000);
    const tempo = Date.now() - t0;
    const html = (await r.text()).slice(0, 3_000_000);
    const protecao = detetarProtecao(r.status, r.headers, html);
    if (protecao) return { ok: false, bloqueado: protecao, estado: r.status, urlFinal: r.url || url, html: '', tempoResposta: tempo };
    return { ok: r.ok, estado: r.status, urlFinal: r.url || url, html, tempoResposta: tempo };
  } catch (e) {
    // https falhou? tenta http
    if (url.startsWith('https://')) {
      const alt = await buscarSite(url.replace('https://', 'http://'), ua);
      if (alt.ok) return alt;
    }
    return { ok: false, estado: 0, erro: String(e.message || e) };
  }
}

// Tenta com a identificação normal e, se o site recusar (ligação cortada, 403, 5xx incluindo os 52x da Cloudflare),
// com outras identificações, até uma funcionar.
const RECUSAS = [0, 403, 500, 502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 530];
async function buscarSiteComRetry(url) {
  const r1 = await buscarSite(url, UA);
  if (r1.ok || r1.bloqueado || !RECUSAS.includes(r1.estado)) return r1;
  const todas = [r1];
  for (const ua of [UA_ALT, UA_SIMPLES]) {
    const r = await buscarSite(url, ua);
    if (r.ok || r.bloqueado) return r;
    todas.push(r);
  }
  // 403 com todas as identificações: o servidor barra as nossas leituras (por endereço, não por identificação).
  // Tratamos como site protegido, para a análise seguir com os dados do Google.
  if (todas.some((x) => x.estado === 403)) return { ...r1, ok: false, bloqueado: 'do servidor', html: '' };
  return r1;
}

// Pedido simples a ficheiros auxiliares (robots.txt, sitemap, llms.txt). Se o site recusar a identificação
// TurboAnalise, tenta com uma identificação neutra, para não dar falsos "não existe".
async function lerScriptsProprios(html, urlBase) {
  try {
    const base = new URL(urlBase);
    const raiz = (h) => h.split('.').slice(-2).join('.');
    const srcs = [...String(html || '').matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/gi)].map((m) => m[1]);
    const urls = [];
    for (const s of srcs) {
      let x;
      try { x = new URL(s, base); } catch { continue; }
      if (!/^https?:$/.test(x.protocol) || raiz(x.hostname) !== raiz(base.hostname)) continue;
      if (!urls.includes(x.href)) urls.push(x.href);
      if (urls.length >= 6) break;
    }
    const textos = await Promise.all(urls.map((u) => comTimeout(fetch(u, { headers: { 'User-Agent': UA_SIMPLES } }), 8000).then((r) => (r.ok ? r.text() : '')).then((t) => t.slice(0, 600000)).catch(() => '')));
    return textos.join('\n');
  } catch { return ''; }
}

async function pedir(url) {
  let ultima = null;
  for (const ua of [UA, UA_SIMPLES]) {
    try {
      const r = await comTimeout(fetch(url, { headers: { 'User-Agent': ua }, redirect: 'follow' }), 8000);
      if (r.status === 404 || r.status === 410 || r.ok) return r;
      ultima = r;
    } catch { /* tenta a seguinte */ }
  }
  return ultima;
}

// Lê um ficheiro de texto (robots.txt). Devolve o texto, ou null se não existir ou for uma página HTML.
async function lerTexto(url) {
  try {
    const r = await pedir(url);
    if (!r || !r.ok) return null;
    const t = (await r.text()).slice(0, 20000);
    return /<html|<!doctype/i.test(t.slice(0, 500)) ? null : t;
  } catch { return null; }
}

async function existe(url) {
  try {
    const r = await pedir(url);
    if (!r || !r.ok) return false;
    const t = (await r.text()).slice(0, 2000).toLowerCase();
    return !t.includes('<html') || t.includes('<urlset') || t.includes('<sitemapindex');
  } catch { return false; }
}

async function pageSpeed(url, key) {
  const p = new URLSearchParams({ url, strategy: 'mobile', locale: 'pt' });
  for (const c of ['performance', 'seo', 'accessibility', 'best-practices']) p.append('category', c);
  if (key) p.set('key', key);
  for (let tentativa = 0; tentativa < 2; tentativa++) {
    try {
      const r = await comTimeout(fetch('https://www.googleapis.com/pagespeedonline/v5/runPagespeed?' + p), 90000);
      if (r.ok) return extrairPSI(await r.json());
    } catch {}
  }
  return null;
}

function novoId() {
  const a = new Uint8Array(6);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('') + Date.now().toString(36).slice(-3);
}

export default {
  async fetch(req, env) {
    const h = cors(req, env);
    if (req.method === 'OPTIONS') return new Response(null, { headers: h });
    const u = new URL(req.url);

    if (u.pathname === '/api/relatorio') {
      const id = (u.searchParams.get('id') || '').replace(/[^a-z0-9]/gi, '');
      const r = id && (await env.REPORTS.get('r:' + id));
      return r ? new Response(r, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=300', ...h } }) : json({ erro: 'Relatório não encontrado.' }, 404, h);
    }

    if (u.pathname === '/api/analisar') {
      if (env.ACCESS_KEY && u.searchParams.get('k') !== env.ACCESS_KEY) return json({ erro: 'Chave de acesso inválida.', precisaChave: true }, 401, h);
      const url = normalizarUrl(u.searchParams.get('site'));
      if (!url) return json({ erro: 'Endereço inválido. Exemplo: clinica.pt' }, 400, h);

      const base = new URL(url).origin;
      const [site, robotsTxt, llmsOk, sitemapOk, psi] = await Promise.all([
        buscarSiteComRetry(url),
        lerTexto(base + '/robots.txt'),
        existe(base + '/llms.txt'),
        existe(base + '/sitemap.xml').then((ok) => ok || existe(base + '/sitemap_index.xml')).then((ok) => ok || existe(base + '/wp-sitemap.xml')),
        pageSpeed(url, env.PSI_KEY),
      ]);
      if (site.bloqueado) {
        // o site barra leituras automáticas: só seguimos se o Google (PageSpeed) conseguiu abri-lo
        if (!psi || psi.performance == null || psi.bloqueado) {
          return json({ erro: `Este site tem uma proteção ${site.bloqueado} contra acessos automáticos e nem o Google conseguiu abri-lo. Não é possível analisá-lo com a TurboAnálise. Pode analisá-lo à mão em pagespeed.web.dev.` }, 422, h);
        }
      } else if (!site.ok || !site.html) {
        const motivo = site.estado === 404 ? 'a página não existe (404)' : site.estado >= 520 && site.estado <= 530 ? `o servidor do site recusou o acesso automático (erro ${site.estado}, da Cloudflare). Tente o endereço sem www ou volte a tentar daqui a pouco` : site.estado ? `o site respondeu com erro ${site.estado}` : 'o site não respondeu';
        return json({ erro: `Não foi possível abrir o site: ${motivo}. Confirme o endereço.` }, 502, h);
      }

      // Lê os contentores públicos do Google Tag Manager para confirmar Pixel, GA4 e Google Ads
      // Scripts do próprio site (muitos sites só carregam GTM, Pixel e Ads por JavaScript, depois do consentimento de cookies)
      const scripts = site.bloqueado ? '' : await lerScriptsProprios(site.html, site.urlFinal || url);
      let gtm = null;
      const ids = idsGTM((site.html || '') + '\n' + scripts);
      if (ids.length) {
        const textos = await Promise.all(ids.map((id) => comTimeout(fetch('https://www.googletagmanager.com/gtm.js?id=' + id), 10000).then((r) => (r.ok ? r.text() : '')).catch(() => '')));
        gtm = textos.join('\n') || null;
      }
      const relatorio = analisar({ url, urlFinal: site.urlFinal, estado: site.estado, html: site.html, tempoResposta: site.bloqueado ? null : site.tempoResposta, robotsOk: site.bloqueado ? null : robotsTxt != null, robotsTxt: site.bloqueado ? null : robotsTxt, llmsOk: site.bloqueado ? null : llmsOk, sitemapOk: site.bloqueado ? null : sitemapOk, psi, gtm, bloqueado: !!site.bloqueado, scripts });
      const id = novoId();
      relatorio.id = id;
      await env.REPORTS.put('r:' + id, JSON.stringify(relatorio), { expirationTtl: TTL, metadata: { dominio: relatorio.dominio, nota: relatorio.nota, data: relatorio.data } });
      return json({ id, relatorio }, 200, h);
    }

    if (u.pathname === '/api/lista' && env.ACCESS_KEY && u.searchParams.get('k') === env.ACCESS_KEY) {
      const l = await env.REPORTS.list({ prefix: 'r:', limit: 1000 });
      return json(l.keys.map((k) => ({ id: k.name.slice(2), ...k.metadata })), 200, h);
    }

    return json({ servico: 'TurboAnálise API', ok: true }, 200, h);
  },
};
