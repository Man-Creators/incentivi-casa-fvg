// Ricerca online in tempo reale, chiamata dal pulsante "Aggiorna" dell'app.
// Cerca nuovi bandi e notizie sugli incentivi casa in FVG e restituisce JSON.

const UA = "Mozilla/5.0 (compatible; IncentiviCasaFVG/1.0)";
const ORIGINI = ["https://man-creators.github.io", "http://localhost:8765"];

const PAROLE_CASA = ["casa", "abitazion", "alloggi", "edilizi", "ristruttur", "recupero", "mutuo", "efficientamento", "energetic",
  "fotovoltaic", "accumulo", "rinnovabil", "affitt", "locazion", "ater", "immobil", "prima casa", "giovani madri", "carta famiglia", "condomin"];
const PAROLE_INCENTIVO = ["contribut", "bando", "bandi", "incentiv", "bonus", "agevol", "detrazion", "fondo", "domand", "garanzi", "graduatori", "finanziament"];

const QUERIES = [
  "site:regione.fvg.it casa contributi",
  "site:regione.fvg.it bando abitazione",
  '"Friuli Venezia Giulia" contributi casa',
  "Regione FVG bando prima casa",
  "Regione FVG contributi ristrutturazione",
  "FVG contributi efficientamento energetico fotovoltaico",
  "bonus casa 2027 detrazioni",
  "fondo garanzia prima casa Consap",
];
const PAGINE_REGIONE = [
  { nome: "Regione FVG, sezione Casa", url: "https://www.regione.fvg.it/rafvg/cms/RAFVG/famiglia-casa/casa/", filtro: /\/famiglia-casa\/casa\/FOGLIA\d+\/?$/i },
  { nome: "Regione FVG, Bandi e avvisi", url: "https://www.regione.fvg.it/rafvg/cms/RAFVG/MODULI/bandi_avvisi/", filtro: null, soloCasa: true },
];

const pulisci = (s = "") => s.replace(/<!\[CDATA\[|\]\]>/g, "").replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/\s+/g, " ").trim();
const haParola = (t, lista) => { const s = t.toLowerCase(); return lista.some((p) => s.includes(p)); };

async function scarica(url, ms) {
  const r = await fetch(url, { headers: { "user-agent": UA, "accept-language": "it-IT,it;q=0.9" }, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error("HTTP " + r.status);
  return r.text();
}

function leggiRss(xml, q, fonteDefault) {
  const out = [];
  for (const it of xml.split("<item>").slice(1, 26)) {
    const get = (tag) => { const m = it.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`)); return m ? pulisci(m[1]) : ""; };
    let titolo = get("title"); const fonte = get("source") || get("News:Source"); const link = get("link"); const data = get("pubDate");
    if (fonte && titolo.endsWith(" - " + fonte)) titolo = titolo.slice(0, -(fonte.length + 3));
    if (!titolo || !link) continue;
    if (!(haParola(titolo, PAROLE_CASA) && (haParola(titolo, PAROLE_INCENTIVO) || q.startsWith("site:")))) continue;
    const daRegione = /regione\.fvg\.it|Regione Friuli|Regione Autonoma Friuli/i.test(fonte + " " + link);
    out.push({ titolo, link, fonte: fonte || fonteDefault, data: data ? new Date(data).toISOString() : null, tipo: daRegione ? "regione" : "notizia" });
  }
  return out;
}

// Prima Google News; se non risponde, Bing News
async function daNotizie(q) {
  try {
    const xml = await scarica(`https://news.google.com/rss/search?q=${encodeURIComponent(q + " when:60d")}&hl=it&gl=IT&ceid=IT:it`, 8000);
    if (!xml.includes("<item>") && !xml.includes("<rss")) throw new Error("risposta non valida");
    return leggiRss(xml, q, "Google News");
  } catch (e1) {
    try {
      const xml = await scarica(`https://www.bing.com/news/search?q=${encodeURIComponent(q)}&format=rss&setlang=it-IT&cc=IT`, 8000);
      return leggiRss(xml, q, "Bing News");
    } catch (e2) {
      throw new Error(`Google: ${e1.message}; Bing: ${e2.message}`);
    }
  }
}

async function daRegione(p) {
  const html = await scarica(p.url, 7000);
  const out = []; const re = /<a\b[^>]*href="([^"#]+)"[^>]*>([\s\S]*?)<\/a>/gi; let m;
  while ((m = re.exec(html))) {
    let href = m[1]; const testo = pulisci(m[2]);
    if (!testo || testo.length < 12) continue;
    try { href = new URL(href, p.url).href; } catch { continue; }
    if (!href.includes("regione.fvg.it")) continue;
    if (p.filtro && !p.filtro.test(href)) continue;
    if (p.soloCasa && !haParola(testo, PAROLE_CASA)) continue;
    if (!p.filtro && !haParola(testo, PAROLE_INCENTIVO)) continue;
    out.push({ titolo: testo.length > 160 ? testo.slice(0, 157) + "…" : testo, link: href, fonte: p.nome, data: null, tipo: "regione" });
  }
  return out;
}

const cors = (origin) => ({
  "Access-Control-Allow-Origin": ORIGINI.includes(origin) ? origin : ORIGINI[0],
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Vary": "Origin",
});

async function cerca() {
  const lavori = [
    ...PAGINE_REGIONE.map((p) => ({ nome: p.nome, fn: () => daRegione(p) })),
    ...QUERIES.map((q) => ({ nome: `Notizie: ${q}`, fn: () => daNotizie(q) })),
  ];
  const risultati = await Promise.allSettled(lavori.map((l) => l.fn()));
  const fonti = []; const tutti = [];
  risultati.forEach((r, i) => {
    fonti.push({ nome: lavori[i].nome, ok: r.status === "fulfilled", ...(r.status === "rejected" ? { errore: String(r.reason?.message || r.reason).slice(0, 160) } : {}) });
    if (r.status === "fulfilled") tutti.push(...r.value);
  });
  const visti = new Set(); const elementi = [];
  for (const e of tutti) {
    const k = e.titolo.toLowerCase().slice(0, 90);
    if (visti.has(k) || visti.has(e.link)) continue;
    visti.add(k); visti.add(e.link); elementi.push(e);
  }
  elementi.sort((a, b) => new Date(b.data || 0) - new Date(a.data || 0));
  return { aggiornato: new Date().toISOString(), fonti, elementi: elementi.slice(0, 200) };
}

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get("origin");
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(origin) });
    // la stessa ricerca viene riusata per 5 minuti, per non pesare sulle fonti
    const cache = caches.default;
    const chiave = new Request("https://cache.local/cerca-v3");
    let risposta = await cache.match(chiave);
    if (!risposta) {
      risposta = new Response(JSON.stringify(await cerca()), {
        headers: { "content-type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=300" },
      });
      ctx.waitUntil(cache.put(chiave, risposta.clone()));
    }
    const h = new Headers(risposta.headers);
    for (const [k, v] of Object.entries(cors(origin))) h.set(k, v);
    h.set("Cache-Control", "no-store");
    return new Response(risposta.body, { status: 200, headers: h });
  },
};
