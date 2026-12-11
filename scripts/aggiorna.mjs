// Controllo automatico di nuovi bandi e notizie sugli incentivi casa in FVG.
// Gira su GitHub Actions (Node 20+), senza dipendenze esterne.
// Scrive data/novita.json, mantenendo la data in cui ogni elemento è stato visto la prima volta.

import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const run = promisify(execFile);

const OUT = "data/novita.json";
const INCENTIVI = "data/incentivi.json";
const UA = "Mozilla/5.0 (compatible; IncentiviCasaFVG/1.0; +https://github.com)";
const oggi = new Date().toISOString();

const PAROLE_CASA = [
  "casa", "abitazion", "alloggi", "edilizi", "ristruttur", "recupero", "mutuo",
  "efficientamento", "energetic", "fotovoltaic", "accumulo", "rinnovabil",
  "affitt", "locazion", "ater", "immobil", "prima casa", "giovani madri", "carta famiglia",
];
const PAROLE_INCENTIVO = ["contribut", "bando", "bandi", "incentiv", "bonus", "agevol", "detrazion", "fondo", "domand", "garanzi", "graduatori", "finanziament"];

const NEWS_QUERIES = [
  // il sito della Regione blocca i server di GitHub: lo leggiamo tramite l'indice di Google News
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
  { nome: "Regione FVG, Politiche per la famiglia", url: "https://www.regione.fvg.it/rafvg/cms/RAFVG/famiglia-casa/politiche-famiglia/", filtro: /\/politiche-famiglia\/FOGLIA\d+\/?$/i, soloCasa: true },
  { nome: "Regione FVG, Bandi e avvisi", url: "https://www.regione.fvg.it/rafvg/cms/RAFVG/MODULI/bandi_avvisi/", filtro: null, soloCasa: true },
];

const pulisci = (s = "") =>
  s.replace(/<!\[CDATA\[|\]\]>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
    .replace(/\s+/g, " ").trim();

const parlaDiCasa = (t) => { const s = t.toLowerCase(); return PAROLE_CASA.some((p) => s.includes(p)); };
const parlaDiIncentivi = (t) => { const s = t.toLowerCase(); return PAROLE_INCENTIVO.some((p) => s.includes(p)); };

// Prima prova con fetch; se fallisce (es. certificati del sito incompleti) riprova con curl.
const hostMorti = new Set();
async function scarica(url, ms = 12000) {
  const host = new URL(url).host;
  if (hostMorti.has(host)) throw new Error("host non raggiungibile in questo giro");
  try { return await scaricaFetch(url, ms); }
  catch (e1) {
    try {
      const { stdout } = await run("curl", ["-sSL", "--fail", "--compressed", "--max-time", String(ms / 1000), "-A", UA, "-H", "Accept-Language: it-IT,it;q=0.9", url], { maxBuffer: 20e6 });
      return stdout;
    } catch (e2) {
      if (/timed out|TIMEOUT/i.test(String(e2.stderr || e2.message) + (e1.cause?.code || ""))) hostMorti.add(host);
      const causa = e1.cause ? ` (${e1.cause.code || e1.cause.message})` : "";
      throw new Error(`${e1.message}${causa}; curl: ${String(e2.stderr || e2.message).trim().slice(0, 120)}`);
    }
  }
}

async function scaricaFetch(url, ms) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { headers: { "user-agent": UA, "accept-language": "it-IT,it;q=0.9" }, signal: ctrl.signal, redirect: "follow" });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return await r.text();
  } finally { clearTimeout(t); }
}

async function leggiJson(path, fallback) {
  try { return JSON.parse(await readFile(path, "utf8")); } catch { return fallback; }
}

async function notizie(fonti) {
  const out = [];
  for (const q of NEWS_QUERIES) {
    const url = `https://news.google.com/rss/search?q=${encodeURIComponent(q + " when:60d")}&hl=it&gl=IT&ceid=IT:it`;
    try {
      const xml = await scarica(url);
      const items = xml.split("<item>").slice(1);
      for (const it of items.slice(0, 25)) {
        const get = (tag) => { const m = it.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`)); return m ? pulisci(m[1]) : ""; };
        let titolo = get("title");
        const fonte = get("source");
        if (fonte && titolo.endsWith(" - " + fonte)) titolo = titolo.slice(0, -(fonte.length + 3));
        const link = get("link");
        const data = get("pubDate");
        if (!titolo || !link) continue;
        if (!(parlaDiCasa(titolo) && (parlaDiIncentivi(titolo) || q.startsWith("site:")))) continue;
        const daRegione = /regione\.fvg\.it|Regione Friuli|Regione Autonoma Friuli/i.test(fonte);
        out.push({ titolo, link, fonte: fonte || "Google News", data: data ? new Date(data).toISOString() : null, tipo: daRegione ? "regione" : "notizia" });
      }
      fonti.push({ nome: `Notizie: ${q}`, ok: true });
    } catch (e) {
      fonti.push({ nome: `Notizie: ${q}`, ok: false, errore: String(e.message || e) });
    }
  }
  return out;
}

async function pagineRegione(fonti) {
  const out = [];
  for (const p of PAGINE_REGIONE) {
    try {
      const html = await scarica(p.url);
      const re = /<a\b[^>]*href="([^"#]+)"[^>]*>([\s\S]*?)<\/a>/gi;
      let m;
      while ((m = re.exec(html))) {
        let href = m[1];
        const testo = pulisci(m[2]);
        if (!testo || testo.length < 12) continue;
        try { href = new URL(href, p.url).href; } catch { continue; }
        if (!href.includes("regione.fvg.it")) continue;
        if (p.filtro && !p.filtro.test(href)) continue;
        if (p.soloCasa && !parlaDiCasa(testo)) continue;
        if (!p.filtro && !parlaDiIncentivi(testo)) continue;
        out.push({ titolo: testo, link: href, fonte: p.nome, data: null, tipo: "regione" });
      }
      fonti.push({ nome: p.nome, ok: true });
    } catch (e) {
      fonti.push({ nome: p.nome, ok: false, errore: String(e.message || e) });
    }
  }
  return out;
}

async function controllaPagineUfficiali(incentivi, precedenti, fonti) {
  const urls = [...new Set(incentivi.map((i) => i.link))];
  const risultato = {};
  let ok = 0;
  for (const url of urls) {
    const prima = precedenti[url];
    try {
      const html = await scarica(url);
      const testo = pulisci(html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ""));
      const hash = createHash("sha256").update(testo).digest("hex").slice(0, 16);
      const cambiata = prima && prima.hash !== hash;
      risultato[url] = { hash, controllata: oggi, cambiata_il: cambiata ? oggi : prima?.cambiata_il || null };
      ok++;
    } catch {
      if (prima) risultato[url] = prima;
    }
  }
  fonti.push({ nome: `Pagine ufficiali degli incentivi (${ok}/${urls.length} raggiunte)`, ok: ok > 0 });
  return risultato;
}

async function main() {
  const prec = await leggiJson(OUT, { elementi: [], pagine: {} });
  const { incentivi = [] } = await leggiJson(INCENTIVI, {});
  const visti = new Map((prec.elementi || []).map((e) => [e.link, e]));
  const fonti = [];

  const trovati = [...(await pagineRegione(fonti)), ...(await notizie(fonti))];

  // dedup per link e per titolo
  const perTitolo = new Set();
  const nuovi = [];
  for (const e of trovati) {
    const k = e.titolo.toLowerCase().slice(0, 90);
    if (perTitolo.has(k)) continue;
    perTitolo.add(k);
    const old = visti.get(e.link);
    nuovi.push({ ...e, prima_vista: old?.prima_vista || oggi });
  }

  // Le voci regionali spariscono se tolte dal sito; le notizie si tengono 90 giorni.
  const limite = Date.now() - 90 * 864e5;
  const elementi = nuovi
    .filter((e) => e.tipo === "regione" || new Date(e.data || e.prima_vista).getTime() > limite)
    .sort((a, b) => new Date(b.data || b.prima_vista) - new Date(a.data || a.prima_vista))
    .slice(0, 200);

  const pagine = await controllaPagineUfficiali(incentivi, prec.pagine || {}, fonti);

  const primoGiro = !prec.aggiornato;
  const out = { aggiornato: oggi, primo_controllo: prec.primo_controllo || oggi, primo_giro: primoGiro, fonti, elementi, pagine };
  await writeFile(OUT, JSON.stringify(out, null, 2) + "\n");
  console.log(`Fatto: ${elementi.length} elementi, ${fonti.filter((f) => f.ok).length}/${fonti.length} fonti ok`);
}

main().catch((e) => { console.error(e); process.exit(1); });
