"use strict";

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

const STATI = { "aperto": "Aperto", "chiuso": "Chiuso", "in-attesa": "In attesa di riapertura", "periodico": "Bando periodico" };
const CAT = { acquisto: "Comprare", ristrutturazione: "Ristrutturare", energia: "Energia", mutuo: "Mutuo", affitto: "Affitto", famiglia: "Famiglia" };
const GIORNI_NUOVO = 14;
const GIORNI_SCADUTO_VISIBILE = 7;
// giorni passati dalla scadenza (negativo = non ancora scaduto)
const giorniDaScadenza = (i) => i.scade_il ? Math.floor((Date.now() - new Date(i.scade_il + "T23:59:59")) / 864e5) : null;
const visibile = (i) => { const g = giorniDaScadenza(i); return g === null || g < GIORNI_SCADUTO_VISIBILE; };
// Servizio che fa la ricerca online in tempo reale quando si preme "Aggiorna"
const API_RICERCA = "https://incentivi-casa-fvg.mandesign.workers.dev/";

const stato = {
  incentivi: [], verificato: null, nota: "",
  novita: { elementi: [], fonti: [], pagine: {} },
  base: { elementi: [], fonti: [], pagine: {} },
  cat: "tutti", testo: "", soloAperti: false, ambito: "tutti", tipoNov: "tutti",
  preferiti: new Set(JSON.parse(localStorage.getItem("preferiti") || "[]")),
};

const esc = (s = "") => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtData = (iso) => iso ? new Date(iso).toLocaleDateString("it-IT", { day: "numeric", month: "short", year: "numeric" }) : "";
function fa(iso) {
  if (!iso) return "mai";
  const min = Math.round((Date.now() - new Date(iso)) / 60000);
  if (min < 2) return "proprio ora";
  if (min < 60) return `${min} minuti fa`;
  const h = Math.round(min / 60);
  if (h < 24) return h === 1 ? "1 ora fa" : `${h} ore fa`;
  const g = Math.round(h / 24);
  return g === 1 ? "ieri" : `${g} giorni fa`;
}
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg; t.classList.add("vis");
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove("vis"), 3200);
}

/* ---------- Dati ---------- */
// alcune fonti mandano le lettere accentate codificate male (es. "piÃ¹")
function sistemaTesto(t = "") {
  if (!/Ã|Â/.test(t)) return t;
  try { return decodeURIComponent(escape(t)); } catch { return t; }
}
async function caricaJson(path) {
  const r = await fetch(`${path}?t=${Date.now()}`, { cache: "no-store" });
  if (!r.ok) throw new Error(r.status);
  return r.json();
}

const eNuovo = (e) => {
  const pc = stato.novita.primo_controllo;
  if (!e.prima_vista) return false;
  const pv = new Date(e.prima_vista).getTime();
  if (e.trovato_dal_vivo) return Date.now() - pv < GIORNI_NUOVO * 864e5;
  // le voci trovate al primissimo controllo non sono "nuove"
  if (pc && pv - new Date(pc).getTime() < 3600e3) return false;
  return Date.now() - pv < GIORNI_NUOVO * 864e5;
};

// Elementi trovati dalle ricerche dal vivo, ricordati su questo dispositivo
const leggiLive = () => { try { return JSON.parse(localStorage.getItem("live") || "{}"); } catch { return {}; } };
function unisciLive() {
  const live = leggiLive();
  const base = stato.base.elementi || [];
  const presenti = new Set(base.map((e) => e.link));
  const limite = Date.now() - 90 * 864e5;
  const extra = Object.values(live).filter((e) => !presenti.has(e.link) && new Date(e.data || e.prima_vista) > limite);
  stato.novita = { ...stato.base, elementi: [...base, ...extra].sort((a, b) => new Date(b.data || b.prima_vista) - new Date(a.data || a.prima_vista)) };
  const ultima = localStorage.getItem("ultimaRicerca");
  if (ultima && (!stato.novita.aggiornato || ultima > stato.novita.aggiornato)) stato.novita.aggiornato = ultima;
}

async function ricercaOnline() {
  const r = await fetch(API_RICERCA, { cache: "no-store", signal: AbortSignal.timeout(35000) });
  if (!r.ok) throw new Error(r.status);
  const dati = await r.json();
  const primaVolta = localStorage.getItem("live") === null;
  const live = leggiLive();
  const conosciuti = new Set([...(stato.base.elementi || []).map((e) => e.link), ...Object.keys(live)]);
  const titoli = new Set([...(stato.base.elementi || []), ...Object.values(live)].map((e) => e.titolo.toLowerCase().slice(0, 90)));
  const ora = new Date().toISOString();
  // alla prima ricerca su questo dispositivo niente è "nuovo": serve da punto di partenza
  const quando = primaVolta ? new Date(Date.now() - 60 * 864e5).toISOString() : ora;
  let nuovi = 0;
  for (const e of dati.elementi || []) {
    e.titolo = sistemaTesto(e.titolo); e.fonte = sistemaTesto(e.fonte);
    if (conosciuti.has(e.link) || titoli.has(e.titolo.toLowerCase().slice(0, 90))) continue;
    live[e.link] = { ...e, prima_vista: quando, ...(primaVolta ? {} : { trovato_dal_vivo: true }) }; nuovi++;
  }
  if (primaVolta) nuovi = 0;
  // tiene al massimo 300 elementi
  const tenuti = Object.values(live).sort((a, b) => b.prima_vista.localeCompare(a.prima_vista)).slice(0, 300);
  localStorage.setItem("live", JSON.stringify(Object.fromEntries(tenuti.map((e) => [e.link, e]))));
  localStorage.setItem("ultimaRicerca", dati.aggiornato || ora);
  stato.base.fonti = dati.fonti || stato.base.fonti;
  return nuovi;
}

async function carica(manuale = false) {
  const btn = $("#btn-aggiorna");
  btn.classList.add("gira"); btn.disabled = true;
  if (manuale) toast("Sto cercando nuovi bandi online…");
  try {
    const [inc, nov] = await Promise.all([caricaJson("data/incentivi.json"), caricaJson("data/novita.json").catch(() => null)]);
    stato.incentivi = (inc.incentivi || []).filter(visibile).map((i) => {
      const g = giorniDaScadenza(i);
      return g !== null && g >= 0 ? { ...i, stato: "chiuso", scaduto: true } : i;
    });
    stato.verificato = inc.verificato_il;
    stato.nota = inc.nota || "";
    if (nov) stato.base = nov;
    localStorage.setItem("ultimaApertura", new Date().toISOString());
    let nuovi = null;
    if (manuale && API_RICERCA) {
      try { nuovi = await ricercaOnline(); }
      catch { toast("La ricerca online non ha risposto, mostro gli ultimi risultati salvati."); }
    }
    unisciLive();
    renderTutto();
    if (manuale && nuovi !== null) {
      toast(nuovi > 0 ? `Trovate ${nuovi} novità! Le vedi nella scheda Novità` : "Ricerca fatta: nessun nuovo bando rispetto all'ultima volta");
      const b = $("#badge-novita"); if (nuovi > 0) { b.hidden = false; }
    } else if (manuale && !API_RICERCA) toast("Dati aggiornati");
  } catch (e) {
    toast("Sei offline? Mostro gli ultimi dati salvati.");
  } finally {
    btn.classList.remove("gira"); btn.disabled = false;
  }
}

/* ---------- Render ---------- */
function renderTutto() {
  const agg = stato.novita.aggiornato;
  $("#stato-agg").textContent = agg ? `Ultimo controllo bandi: ${fa(agg)}` : `Schede verificate il ${fmtData(stato.verificato)}`;
  $("#nota-dati").textContent = `${stato.nota} Schede verificate il ${fmtData(stato.verificato)}.`;
  renderLista(); renderNovita();
}

function pillStato(s) { return `<span class="pill ${esc(s)}">${esc(STATI[s] || s)}</span>`; }

function cambiata(i) {
  const p = (stato.novita.pagine || {})[i.link];
  return p && p.cambiata_il && Date.now() - new Date(p.cambiata_il) < GIORNI_NUOVO * 864e5 && i.link.includes("FOGLIA") ? p.cambiata_il : null;
}

function card(i, extra = "") {
  const pref = stato.preferiti.has(i.id);
  const camb = cambiata(i);
  const gg = i.scade_il ? Math.ceil((new Date(i.scade_il + "T23:59:59") - Date.now()) / 864e5) : null;
  const urg = i.scaduto ? `<span class="pill urgente">Scaduto, sparisce tra ${GIORNI_SCADUTO_VISIBILE - giorniDaScadenza(i)} giorni</span>` : gg != null && gg >= 0 && gg <= 30 ? `<span class="pill urgente">${gg === 0 ? "Scade oggi" : gg === 1 ? "Scade domani" : `Scade tra ${gg} giorni`}</span>` : "";
  return `<article class="card" data-id="${esc(i.id)}">
    <button class="stella ${pref ? "on" : ""}" data-stella="${esc(i.id)}" aria-label="${pref ? "Togli dai salvati" : "Salva"}" title="Salva">${pref ? "★" : "☆"}</button>
    <div class="riga-pill">${pillStato(i.stato)}<span class="pill ambito">${esc(i.ambito)}</span>${urg}${camb ? `<span class="pill cambiata" title="La pagina ufficiale è cambiata il ${fmtData(camb)}">Pagina aggiornata</span>` : ""}</div>
    <h3>${esc(i.titolo)}</h3>
    <p class="ente">${esc(i.ente)}</p>
    <p class="importo">${esc(i.importo)}</p>
    <p class="anteprima">${esc(i.anteprima)}</p>
    ${extra}
    <p class="scad">⏱ ${esc(i.scadenza)}</p>
    <div class="azioni">
      <button class="btn" data-apri="${esc(i.id)}">Dettagli</button>
      <a class="btn-primario" href="${esc(i.link)}" target="_blank" rel="noopener">Vai al bando ↗</a>
    </div>
  </article>`;
}

function filtrati() {
  const q = stato.testo.trim().toLowerCase();
  const ordine = { "aperto": 0, "periodico": 1, "in-attesa": 2, "chiuso": 3 };
  return stato.incentivi
    .filter((i) => stato.cat === "tutti" || (stato.cat === "preferiti" ? stato.preferiti.has(i.id) : i.categorie.includes(stato.cat)))
    .filter((i) => !stato.soloAperti || i.stato === "aperto")
    .filter((i) => stato.ambito === "tutti" || i.ambito === stato.ambito)
    .filter((i) => !q || [i.titolo, i.ente, i.anteprima, i.importo, ...(i.dettagli || []), ...(i.requisiti || [])].join(" ").toLowerCase().includes(q))
    .sort((a, b) => (ordine[a.stato] ?? 9) - (ordine[b.stato] ?? 9) || (b.scade_il ? 1 : 0) - (a.scade_il ? 1 : 0) || (a.ambito === "FVG" ? -1 : 1) - (b.ambito === "FVG" ? -1 : 1));
}

function renderLista() {
  const l = filtrati();
  $("#conta").textContent = `${l.length} ${l.length === 1 ? "incentivo" : "incentivi"}`;
  $("#lista").innerHTML = l.length ? l.map((i) => card(i)).join("") :
    `<div class="vuoto">${stato.cat === "preferiti" ? "Nessun incentivo salvato. Tocca ☆ su una scheda per salvarla." : "Nessun risultato con questi filtri."}</div>`;
}

function renderNovita() {
  const n = stato.novita;
  const elementi = (n.elementi || []).filter((e) => stato.tipoNov === "tutti" || e.tipo === stato.tipoNov);
  const nuovi = (n.elementi || []).filter(eNuovo).length;
  const b = $("#badge-novita");
  b.hidden = !nuovi; b.textContent = nuovi;

  const cambiate = stato.incentivi.filter(cambiata);
  $("#avvisi-pagine").innerHTML = cambiate.map((i) =>
    `<div class="avviso">📝 La pagina ufficiale di <strong>${esc(i.titolo)}</strong> è cambiata il ${fmtData(cambiata(i))}. <a href="${esc(i.link)}" target="_blank" rel="noopener">Controlla cosa è cambiato ↗</a></div>`).join("");

  if (!n.aggiornato) {
    $("#lista-novita").innerHTML = `<div class="vuoto">Il primo controllo automatico non è ancora partito. Torna tra poco e premi <strong>Aggiorna</strong>.</div>`;
  } else {
    $("#lista-novita").innerHTML = elementi.length ? elementi.map((e) => `
      <a class="nov" href="${esc(e.link)}" target="_blank" rel="noopener">
        <div class="m">${eNuovo(e) ? '<span class="pill nuovo">Nuovo</span>' : ""}<span class="pill ambito">${e.tipo === "regione" ? "Regione FVG" : "Notizia"}</span><span>${esc(e.fonte)}</span>${e.data ? `<span>· ${fmtData(e.data)}</span>` : ""}</div>
        <div class="t">${esc(e.titolo)}</div>
      </a>`).join("") : `<div class="vuoto">Nessun elemento trovato.</div>`;
  }
  $("#lista-fonti").innerHTML = (n.fonti || []).map((f) => `<li class="${f.ok ? "" : "ko"}">${f.ok ? "✓" : "✗"} ${esc(f.nome)}${f.ok ? "" : " (non raggiungibile)"}</li>`).join("") +
    (n.aggiornato ? `<li>Ultimo controllo: ${new Date(n.aggiornato).toLocaleString("it-IT")}</li>` : "");
}

function apriDettaglio(id) {
  const i = stato.incentivi.find((x) => x.id === id);
  if (!i) return;
  const lista = (arr) => arr && arr.length ? `<ul>${arr.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : "";
  $("#dettaglio-corpo").innerHTML = `
    <button class="chiudi" data-chiudi aria-label="Chiudi">✕</button>
    <div class="riga-pill">${pillStato(i.stato)}<span class="pill ambito">${esc(i.ambito)}</span>${i.categorie.map((c) => `<span class="pill ambito">${esc(CAT[c] || c)}</span>`).join("")}</div>
    <h2>${esc(i.titolo)}</h2>
    <p class="ente">${esc(i.ente)}</p>
    <p class="importo"><strong>${esc(i.importo)}</strong></p>
    <p>${esc(i.anteprima)}</p>
    <h4>Cosa prevede</h4>${lista(i.dettagli)}
    <h4>Requisiti principali</h4>${lista(i.requisiti)}
    <h4>Come si chiede</h4><p>${esc(i.come)}</p>
    <h4>Scadenza</h4><p>${esc(i.scadenza)}</p>
    <p class="nota">Informazioni verificate il ${fmtData(stato.verificato)}. Controlla sempre la pagina ufficiale.</p>
    <div class="azioni">
      <button class="btn" data-condividi="${esc(i.id)}">Condividi</button>
      <a class="btn-primario" href="${esc(i.link)}" target="_blank" rel="noopener">Apri bando ufficiale ↗</a>
    </div>`;
  const d = $("#dettaglio");
  d.showModal();
  d.querySelector(".dettaglio-corpo").scrollTop = 0;
  history.pushState({ dettaglio: id }, "", `#${id}`);
}
function chiudiDettaglio() {
  const d = $("#dettaglio");
  if (d.open) d.close();
}

async function condividi(id) {
  const i = stato.incentivi.find((x) => x.id === id);
  const url = location.href.split("#")[0] + "#" + id;
  const testo = `${i.titolo}: ${i.importo}. ${i.anteprima}`;
  try {
    if (navigator.share) await navigator.share({ title: i.titolo, text: testo, url });
    else { await navigator.clipboard.writeText(`${testo}\n${url}`); toast("Link copiato"); }
  } catch {}
}

/* ---------- Trova i tuoi ---------- */
function valuta(i, r) {
  const g = i.regole || {};
  const no = [], si = [], warn = [];
  if (g.isee_max && r.isee != null) (r.isee <= g.isee_max ? si : no).push(`ISEE ${r.isee <= g.isee_max ? "entro" : "oltre"} ${g.isee_max.toLocaleString("it-IT")} €`);
  else if (g.isee_max) warn.push(`ISEE massimo ${g.isee_max.toLocaleString("it-IT")} €`);
  if (g.eta_max && r.eta != null) (r.eta <= g.eta_max ? si : no).push(r.eta <= g.eta_max ? "età compatibile" : `serve età fino a ${g.eta_max} anni`);
  if (g.residenza_min && r.residenza != null) (r.residenza >= g.residenza_min ? si : no).push(r.residenza >= g.residenza_min ? "residenza ok" : `servono almeno ${g.residenza_min} anni di residenza in FVG`);
  if (g.prima_casa && !r.prima_casa) no.push("vale solo per la prima casa");
  if (g.figli_2026 && !r.figli_2026) no.push("serve un figlio nato o adottato dal 2026");
  if (i.id === "fvg-prima-casa") {
    if (r.eta != null && r.eta < 36) si.push("+4.500 € perché hai meno di 36 anni");
    if (r.montano) si.push("importo maggiorato per comune montano");
  }
  if (i.id === "it-fondo-garanzia-consap" && r.eta != null && r.eta < 36) si.push("under 36: categoria prioritaria (garanzia 80%)");
  return { no, si, warn };
}

function trova(e) {
  e.preventDefault();
  const f = new FormData(e.target);
  const num = (k) => { const v = f.get(k); return v === "" || v == null ? null : Number(v); };
  const r = {
    obiettivi: f.getAll("obiettivo"), eta: num("eta"), isee: num("isee"), residenza: num("residenza"),
    prima_casa: f.has("prima_casa"), figli_2026: f.has("figli_2026"), montano: f.has("montano"),
  };
  if (!r.obiettivi.length) { toast("Scegli almeno una cosa che vuoi fare"); return; }
  localStorage.setItem("trova", JSON.stringify(r));
  const pertinenti = stato.incentivi.filter((i) => (i.regole?.obiettivi || i.categorie).some((o) => r.obiettivi.includes(o)));
  const gruppi = { si: [], attesa: [], no: [] };
  for (const i of pertinenti) {
    const v = valuta(i, r);
    const motivi = `${v.si.length ? `<p class="motivo ok">✓ ${v.si.map(esc).join(" · ")}</p>` : ""}${v.warn.length ? `<p class="motivo warn">ⓘ ${v.warn.map(esc).join(" · ")}</p>` : ""}${v.no.length ? `<p class="motivo warn">✗ ${v.no.map(esc).join(" · ")}</p>` : ""}`;
    const html = card(i, motivi);
    if (v.no.length) gruppi.no.push(html);
    else if (i.stato === "aperto" || i.stato === "periodico") gruppi.si.push(html);
    else gruppi.attesa.push(html);
  }
  $("#risultati-trova").innerHTML =
    `<h3>✅ Probabilmente fanno per te (${gruppi.si.length})</h3><div class="griglia">${gruppi.si.join("") || '<p class="vuoto">Nessuno al momento.</p>'}</div>` +
    (gruppi.attesa.length ? `<h3>⏳ Da tenere d'occhio, ora chiusi (${gruppi.attesa.length})</h3><div class="griglia">${gruppi.attesa.join("")}</div>` : "") +
    (gruppi.no.length ? `<details><summary><h3 style="display:inline">Probabilmente non adatti (${gruppi.no.length})</h3></summary><div class="griglia">${gruppi.no.join("")}</div></details>` : "");
  $("#risultati-trova").scrollIntoView({ behavior: "smooth", block: "start" });
}

function ripristinaTrova() {
  try {
    const r = JSON.parse(localStorage.getItem("trova") || "null");
    if (!r) return;
    const form = $("#form-trova");
    $$('input[name="obiettivo"]', form).forEach((c) => (c.checked = r.obiettivi.includes(c.value)));
    for (const k of ["eta", "isee", "residenza"]) if (r[k] != null) form.elements[k].value = r[k];
    for (const k of ["prima_casa", "figli_2026", "montano"]) form.elements[k].checked = !!r[k];
  } catch {}
}

/* ---------- Eventi ---------- */
function vaiTab(nome) {
  $$(".tabs button").forEach((b) => b.classList.toggle("attivo", b.dataset.tab === nome));
  $$(".tab").forEach((t) => t.classList.toggle("attivo", t.id === `tab-${nome}`));
  window.scrollTo({ top: 0 });
}

document.addEventListener("click", (e) => {
  const t = e.target.closest("button, a");
  if (!t) { if (e.target === $("#dettaglio")) chiudiDettaglio(); return; }
  if (t.dataset.tab) vaiTab(t.dataset.tab);
  else if (t.dataset.cat) { stato.cat = t.dataset.cat; $$("#chips-cat .chip").forEach((c) => c.classList.toggle("attivo", c === t)); renderLista(); }
  else if (t.dataset.tipo) { stato.tipoNov = t.dataset.tipo; $$("#chips-nov .chip").forEach((c) => c.classList.toggle("attivo", c === t)); renderNovita(); }
  else if (t.dataset.apri) apriDettaglio(t.dataset.apri);
  else if (t.dataset.stella) {
    const id = t.dataset.stella;
    stato.preferiti.has(id) ? stato.preferiti.delete(id) : stato.preferiti.add(id);
    localStorage.setItem("preferiti", JSON.stringify([...stato.preferiti]));
    const on = stato.preferiti.has(id);
    $$(`[data-stella="${CSS.escape(id)}"]`).forEach((s) => { s.classList.toggle("on", on); s.textContent = on ? "★" : "☆"; });
    toast(on ? "Salvato tra i preferiti" : "Tolto dai preferiti");
    if (stato.cat === "preferiti") renderLista();
  }
  else if ("chiudi" in t.dataset) chiudiDettaglio();
  else if (t.dataset.condividi) condividi(t.dataset.condividi);
});

$("#btn-aggiorna").addEventListener("click", () => carica(true));
$("#cerca").addEventListener("input", (e) => { stato.testo = e.target.value; renderLista(); });
$("#solo-aperti").addEventListener("change", (e) => { stato.soloAperti = e.target.checked; renderLista(); });
$("#ambito").addEventListener("change", (e) => { stato.ambito = e.target.value; renderLista(); });
$("#form-trova").addEventListener("submit", trova);
$("#dettaglio").addEventListener("close", () => { if (history.state && history.state.dettaglio) history.back(); });
window.addEventListener("popstate", () => { const d = $("#dettaglio"); if (d.open) d.close(); });
document.addEventListener("visibilitychange", () => {
  // quando riapri l'app dopo un po', ricarica da sola i dati
  if (document.visibilityState === "visible" && Date.now() - new Date(localStorage.getItem("ultimaApertura") || 0) > 30 * 60e3) carica(false);
});

/* ---------- Installazione PWA ---------- */
let promptInstalla = null;
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); promptInstalla = e; $("#btn-installa").hidden = false; });
$("#btn-installa").addEventListener("click", async () => { if (!promptInstalla) return; promptInstalla.prompt(); await promptInstalla.userChoice; promptInstalla = null; $("#btn-installa").hidden = true; });
if ("serviceWorker" in navigator) window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));

/* ---------- Avvio ---------- */
ripristinaTrova();
carica(false).then(() => {
  const id = location.hash.slice(1);
  if (id && stato.incentivi.some((i) => i.id === id)) apriDettaglio(id);
});
