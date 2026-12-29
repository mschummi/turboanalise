// TurboAnálise API: Cloudflare Worker
// Rotas:
//   GET /api/analisar?site=dominio.pt[&k=CHAVE]  -> corre a análise, guarda, devolve { id, relatorio }
//   GET /api/relatorio?id=XXXX                   -> devolve um relatório guardado
// Variáveis (wrangler secret / vars):
//   PSI_KEY      chave da API PageSpeed Insights (obrigatória em produção)
//   ACCESS_KEY   opcional; se definida, só quem a tiver pode criar análises
//   ORIGENS      opcional; origens permitidas no CORS, separadas por vírgula
// KV: REPORTS
import { analisar, extrairPSI, idsGTM } from './analyze.js';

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

export function normalizarUrl(site) {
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
export function detetarProtecao(estado, headers, html) {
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
