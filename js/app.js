// Démarrage, état partagé et navigation.
import { createStore, uuid } from "./store.js?v=e8c7d271fce6";
import { MONTHS, daysInMonth, ymd, makeContext, summarize, priceEntry } from "./calc.js?v=e8c7d271fce6";
import { h, fill, toast, confirmDialog, PHONE_QUERY } from "./ui.js?v=e8c7d271fce6";
import { T, tr, LANGS, getLang, setLang, initLang } from "./i18n.js?v=e8c7d271fce6";
import { renderCalendar } from "./views/calendar.js?v=e8c7d271fce6";
import { renderDay } from "./views/day.js?v=e8c7d271fce6";
import { renderStatements } from "./views/statements.js?v=e8c7d271fce6";
import { renderPay } from "./views/pay.js?v=e8c7d271fce6";
import { renderExpenses } from "./views/expenses.js?v=e8c7d271fce6";
import { renderSettings } from "./views/settings.js?v=e8c7d271fce6";

const VIEWS = [
  { id: "calendrier", label: "Calendrier", render: renderCalendar },
  { id: "jour", label: "Jour", render: renderDay },
  { id: "frais", label: "Frais", render: renderExpenses },
  { id: "releves", label: "Relevés", render: renderStatements },
  { id: "paie", label: "Paie", render: renderPay },
  { id: "parametres", label: "Paramètres", render: renderSettings },
];

const now = new Date();
const app = {
  store: null,
  user: null,
  ref: { types: [], sites: [], workers: [], rates: [], siteRates: [], holidays: [] },
  ctx: null,
  year: now.getFullYear(),
  month: now.getMonth() + 1,
  day: ymd(now.getFullYear(), now.getMonth() + 1, now.getDate()),
  today: ymd(now.getFullYear(), now.getMonth() + 1, now.getDate()),
  entries: [],
  expenses: [],
  plan: [],        // lignes du planning du mois affiché (lieux et ouvriers prévus, avec ou sans heures)
  bases: [],       // montants indiqués à la main pour la commission, pour le mois affiché
  billMonths: [],  // montants facturés indiqués à la main pour les ouvriers au forfait, pour le mois affiché
  absences: [],    // jours « V » (jour non travaillé) du mois affiché : { workerId, date, siteId }
  summary: null,
  view: "calendrier",
  ui: {},          // état propre à chaque vue (onglet, sélection…)
  pending: 0,
  queue: Promise.resolve(),

  monthKey() { return `${this.year}-${String(this.month).padStart(2, "0")}`; },
  monthLabel() { return `${tr(MONTHS[this.month - 1])} ${this.year}`; },
  monthRange() { return [ymd(this.year, this.month, 1), ymd(this.year, this.month, daysInMonth(this.year, this.month))]; },
  typeName(id) { const t = this.ctx.types.get(id); return t ? t.name : "Sans type"; },
  siteName(id) { const s = this.ctx.sites.get(id); return s ? s.name : tr("Lieu supprimé"); },
  workerName(id) { const w = this.ctx.workers.get(id); return w ? w.name : tr("Ouvrier supprimé"); },

  async loadRef() {
    this.ref = await this.store.loadRef();
    this.ctx = makeContext(this.ref);
  },
  recompute() { this.summary = summarize(this.ctx, this.entries, this.expenses, this.bases, { month: this.monthKey(), billMonths: this.billMonths, absences: this.absences }); },
  /** Une saisie chiffrée comme dans les totaux du mois : sa part du forfait si l'ouvrier est au forfait, sinon heures × tarif. */
  priced(entry) { return this.summary.lines.get(entry.workerId + "|" + entry.date + "|" + entry.siteId) || priceEntry(this.ctx, entry); },
  async loadMonth() {
    const [from, to] = this.monthRange();
    const data = await this.store.loadRange(from, to);
    this.entries = data.entries;
    this.expenses = data.expenses;
    this.plan = data.plan || [];
    this.bases = data.bases || [];
    this.billMonths = data.billMonths || [];
    this.absences = data.absences || [];
    this.recompute();
  },

  /** Met une écriture en file : les enregistrements partent dans l'ordre, l'état s'affiche en haut. */
  write(job) {
    this.pending += 1;
    setStatus("saving");
    const run = this.queue.then(job);
    this.queue = run.catch(() => {});
    return run.then((r) => { this.pending -= 1; if (!this.pending) setStatus("saved"); return r; },
      (e) => { this.pending -= 1; setStatus("error"); throw e; });
  },

  /** Enregistre des heures (0 = suppression de la ligne). Mise à jour immédiate, annulée si l'envoi échoue. */
  async setHours(date, workerId, siteId, hours, note) {
    const i = this.entries.findIndex((e) => e.date === date && e.workerId === workerId && e.siteId === siteId);
    const before = i >= 0 ? { ...this.entries[i] } : null;
    // Un jour « V » est un jour sans heures : il faut d'abord retirer le V.
    if (hours > 0 && this.absences.some((a) => a.workerId === workerId && a.date === date)) throw new Error(tr("ce jour est un jour V pour cet ouvrier ; retirez d'abord le V dans le calendrier"));
    const row = { date, workerId, siteId, hours, note: note !== undefined ? note : before ? before.note : null };
    if (hours > 0) { if (i >= 0) this.entries[i] = row; else this.entries.push(row); }
    else if (i >= 0) this.entries.splice(i, 1);
    this.recompute();
    try {
      await this.write(() => (hours > 0 ? this.store.upsert("entries", row) : before ? this.store.remove("entries", row) : null));
    } catch (e) {
      const j = this.entries.findIndex((x) => x.date === date && x.workerId === workerId && x.siteId === siteId);
      if (j >= 0) this.entries.splice(j, 1);
      if (before) this.entries.push(before);
      this.recompute();
      throw e;
    }
  },
  /** Montant sur lequel s'applique la commission d'un ouvrier pour le mois affiché. null = montant retiré. */
  async setCommissionBase(workerId, amount) {
    const month = this.monthRange()[0];
    const before = this.bases;
    const row = { workerId, month, amount };
    this.bases = before.filter((b) => !(b.workerId === workerId && b.month === month));
    if (amount !== null) this.bases.push(row);
    this.recompute();
    try { await this.write(() => (amount === null ? this.store.remove("bases", row) : this.store.upsert("bases", row))); }
    catch (e) { this.bases = before; this.recompute(); throw e; }
  },
  /** Marque (ou retire) un jour « V » pour un ouvrier : un seul par jour, rattaché à la ligne du calendrier où il est tapé. */
  async setAbsence(date, workerId, siteId, on) {
    const before = this.absences;
    const row = { workerId, date, siteId: siteId || null };
    this.absences = before.filter((a) => !(a.workerId === workerId && a.date === date));
    if (on) this.absences.push(row);
    this.recompute();
    try { await this.write(() => (on ? this.store.upsert("absences", row) : this.store.remove("absences", row))); }
    catch (e) { this.absences = before; this.recompute(); throw e; }
  },
  /** Montant facturé pour un ouvrier au forfait, pour le mois affiché, à la place de son forfait. null = retour au forfait. */
  async setBillMonth(workerId, amount) {
    const month = this.monthRange()[0];
    const before = this.billMonths;
    const row = { workerId, month, amount };
    this.billMonths = before.filter((b) => !(b.workerId === workerId && b.month === month));
    if (amount !== null) this.billMonths.push(row);
    this.recompute();
    try { await this.write(() => (amount === null ? this.store.remove("billMonths", row) : this.store.upsert("billMonths", row))); }
    catch (e) { this.billMonths = before; this.recompute(); throw e; }
  },
  /** Inscrit un lieu, un ouvrier ou les deux au planning du mois affiché. Enregistré pour tous les comptes. */
  async addPlan(siteId, workerId) {
    const row = { id: uuid(), month: this.monthRange()[0], siteId: siteId || null, workerId: workerId || null };
    if (!row.siteId && !row.workerId) return;
    if (this.plan.some((p) => p.siteId === row.siteId && p.workerId === row.workerId)) return;
    this.plan.push(row);
    try { await this.write(() => this.store.upsert("plan", row)); }
    catch (e) { this.plan = this.plan.filter((p) => p.id !== row.id); throw e; }
  },
  /** Retire du planning du mois les lignes qui répondent au critère. */
  async removePlan(match) {
    const gone = this.plan.filter(match);
    this.plan = this.plan.filter((p) => !match(p));
    for (const p of gone) await this.write(() => this.store.remove("plan", p));
  },
  /** Total d'heures déjà encodées pour un ouvrier ce jour-là, hors lieu indiqué. */
  otherHours(date, workerId, siteId) {
    return this.entries.filter((e) => e.date === date && e.workerId === workerId && e.siteId !== siteId)
      .reduce((s, e) => s + Number(e.hours || 0), 0);
  },

  async saveExpense(x) {
    await this.write(() => this.store.upsert("expenses", x));
    const i = this.expenses.findIndex((e) => e.id === x.id);
    const inMonth = x.date >= this.monthRange()[0] && x.date <= this.monthRange()[1];
    if (i >= 0) { if (inMonth) this.expenses[i] = x; else this.expenses.splice(i, 1); } else if (inMonth) this.expenses.push(x);
    this.recompute();
  },
  async removeExpense(x) {
    await this.write(() => this.store.remove("expenses", x));
    this.expenses = this.expenses.filter((e) => e.id !== x.id);
    this.recompute();
  },

  /** Enregistre une ligne de paramètres (ouvrier, lieu, tarif…) et recalcule. */
  async saveRef(name, row) {
    await this.write(() => this.store.upsert(name, row));
    await this.loadRef();
    this.recompute();
  },
  async removeRef(name, row) {
    await this.write(() => this.store.remove(name, row));
    if (name === "sites") { this.plan = this.plan.filter((p) => p.siteId !== row.id); this.absences = this.absences.map((a) => (a.siteId === row.id ? { ...a, siteId: null } : a)); }
    if (name === "workers") { this.plan = this.plan.filter((p) => p.workerId !== row.id); this.bases = this.bases.filter((b) => b.workerId !== row.id); this.billMonths = this.billMonths.filter((b) => b.workerId !== row.id); this.absences = this.absences.filter((a) => a.workerId !== row.id); }
    await this.loadRef();
    this.recompute();
  },

  async setMonth(year, month) {
    while (month < 1) { month += 12; year -= 1; }
    while (month > 12) { month -= 12; year += 1; }
    this.year = year;
    this.month = month;
    if (!this.day.startsWith(this.monthKey())) {
      this.day = this.today.startsWith(this.monthKey()) ? this.today : ymd(year, month, 1);
    }
    await this.reload();
  },
  async setDay(dateStr) {
    this.day = dateStr;
    const [y, m] = dateStr.split("-").map(Number);
    if (y !== this.year || m !== this.month) { this.year = y; this.month = m; await this.reload(); } else this.render();
  },
  async reload() {
    try { await this.loadMonth(); } catch (e) { toast(e.message, "error"); }
    this.render();
  },
  go(view) {
    if (!VIEWS.some((v) => v.id === view)) view = "calendrier";
    this.view = view;
    try { if (location.hash !== "#" + view) history.replaceState(null, "", "#" + view); } catch (e) { location.hash = view; }
    this.render();
  },
  render() { renderShell(); },
  confirm: confirmDialog,
};
window.pointage = app; // pratique pour le support et les tests

// ------------------------------------------------------------------ gabarit
const root = document.getElementById("app");
let statusEl = null;
function setStatus(state) {
  if (!statusEl) return;
  statusEl.dataset.state = state;
  statusEl.textContent = tr(state === "saving" ? "Enregistrement…" : state === "error" ? "Non enregistré" : "Enregistré");
}

function themeButton() {
  const current = () => document.documentElement.dataset.theme
    || (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  const btn = h("button", { type: "button", class: "btn ghost small", id: "theme-toggle", title: "Changer de thème",
    onclick: () => {
      const next = current() === "dark" ? "light" : "dark";
      document.documentElement.dataset.theme = next;
      try { localStorage.setItem("pointage-theme", next); } catch (e) { /* ignoré */ }
      btn.textContent = tr(next === "dark" ? "Thème clair" : "Thème sombre");
    } }, current() === "dark" ? "Thème clair" : "Thème sombre");
  return btn;
}

/** Bouton de langue : affiche la langue vers laquelle on bascule. */
function langButton(after) {
  const other = LANGS.find(([code]) => code !== getLang());
  return h("button", { type: "button", class: "btn ghost small", id: "lang-toggle", lang: other[0], title: other[1],
    onclick: () => { setLang(other[0]); after(); } }, other[1]);
}

function renderShell() {
  const demo = app.store.mode === "demo";
  statusEl = h("span", { class: "save-state", id: "save-state", dataset: { state: app.pending ? "saving" : "saved" } },
    app.pending ? "Enregistrement…" : "Enregistré");
  const nav = h("nav", { class: "tabs", "aria-label": "Sections" }, VIEWS.map((v) =>
    h("button", { type: "button", class: "tab" + (v.id === app.view ? " active" : ""), id: "tab-" + v.id,
      "aria-current": v.id === app.view ? "page" : null, onclick: () => app.go(v.id) }, v.label)));
  const monthNav = h("div", { class: "month-nav" },
    h("button", { type: "button", class: "icon-btn", id: "month-prev", "aria-label": "Mois précédent", onclick: () => app.setMonth(app.year, app.month - 1) }, "‹"),
    h("span", { class: "month-label", id: "month-label" }, app.monthLabel()),
    h("button", { type: "button", class: "icon-btn", id: "month-next", "aria-label": "Mois suivant", onclick: () => app.setMonth(app.year, app.month + 1) }, "›"));
  const account = demo
    ? h("span", { class: "pill demo" }, "Démo")
    : h("span", { class: "account" }, h("span", { class: "muted", id: "account-name" }, app.user ? app.user.name || app.user.email : ""),
      h("button", { type: "button", class: "btn ghost small", id: "sign-out", onclick: signOut }, "Déconnexion"));
  const main = h("main", { class: "view", id: "view" });
  // Sur téléphone, langue, thème et compte se rangent derrière le bouton de menu ; les onglets passent en bas de l'écran.
  const extra = h("div", { class: "top-extra", id: "top-extra" }, langButton(() => app.render()), themeButton(), account);
  const menuBtn = h("button", { type: "button", class: "icon-btn menu-btn", id: "menu-btn", "aria-label": "Menu", "aria-expanded": "false", "aria-controls": "top-extra",
    onclick: () => { menuBtn.setAttribute("aria-expanded", bar.classList.toggle("open") ? "true" : "false"); } });
  const bar = h("header", { class: "topbar" },
    h("div", { class: "brand" }, h("span", { class: "brand-line" }, h("span", { class: "brand-name" }, "Pointage")),
      h("span", { class: "brand-sub" }, "Heures, tarifs et frais")),
    nav, h("div", { class: "top-right" }, monthNav, statusEl, menuBtn, extra));
  fill(root,
    demo ? h("div", { class: "demo-bar", id: "demo-bar" },
      "Mode démo : les données restent dans ce navigateur, sur cet appareil. Rien n'est partagé ni sauvegardé en ligne.") : null,
    bar,
    main);
  const view = VIEWS.find((v) => v.id === app.view) || VIEWS[0];
  try { view.render(app, main); } catch (e) {
    console.error(e);
    main.append(h("p", { class: "alert bad" }, T`Cette page n'a pas pu s'afficher : ${e.message}`));
  }
}

async function signOut() {
  await app.store.signOut();
  app.user = null;
  renderLogin();
}

function renderLogin(message) {
  const email = h("input", { type: "text", id: "login-email", autocomplete: "username", autocapitalize: "none", spellcheck: "false", required: true });
  const password = h("input", { type: "password", id: "login-password", autocomplete: "current-password", required: true });
  const error = h("p", { class: "alert bad", id: "login-error", hidden: !message }, message || "");
  const button = h("button", { type: "submit", class: "btn primary", id: "login-submit" }, "Se connecter");
  const form = h("form", { class: "login-card", onsubmit: async (e) => {
    e.preventDefault();
    button.disabled = true;
    error.hidden = true;
    try {
      app.user = await app.store.signIn(email.value.trim(), password.value);
    } catch (err) {
      error.textContent = tr(err.message);
      error.hidden = false;
      button.disabled = false;
      return;
    }
    await enter();
  } },
  h("h1", null, h("span", { class: "brand-name" }, "Pointage")),
  h("p", { class: "muted" }, "Connectez-vous avec le compte que le responsable vous a créé."),
  h("div", { class: "field" }, h("label", { for: "login-email" }, "Identifiant ou e-mail"), email),
  h("div", { class: "field" }, h("label", { for: "login-password" }, "Mot de passe"), password),
  error, h("div", { class: "form-row" }, button, langButton(() => renderLogin())));
  fill(root, h("div", { class: "login-wrap" }, form));
  email.focus();
}

/** Écran d'erreur quand les données ne se chargent pas (tables absentes, droits manquants, réseau). */
function renderFatal(message) {
  const online = app.store && app.store.mode === "supabase";
  fill(root, h("div", { class: "login-wrap" }, h("div", { class: "login-card", id: "fatal" },
    h("h1", null, "Pointage"),
    h("p", { class: "alert bad", id: "fatal-message" }, message),
    h("div", { class: "form-row" },
      h("button", { type: "button", class: "btn primary", id: "fatal-retry", onclick: () => enter() }, "Réessayer"),
      online && app.user ? h("button", { type: "button", class: "btn", id: "fatal-signout", onclick: signOut }, "Déconnexion") : null))));
}
async function enter() {
  try { await start(); }
  catch (e) { console.warn(e); renderFatal(e.message); }
}

async function start() {
  fill(root, h("p", { class: "loading" }, "Chargement…"));
  if (!(await app.store.checkAccess())) {
    throw new Error("Ce compte n'est pas autorisé à voir les données. Demandez au responsable d'ajouter votre adresse e-mail à la liste des comptes autorisés.");
  }
  app.isAdmin = await app.store.isAdmin();
  await app.loadRef();
  // Mode démo, tout premier passage : un jeu d'exemple pour voir le site fonctionner.
  if (app.store.mode === "demo" && !app.ref.workers.length && !app.ref.sites.length) {
    let seen = false;
    try { seen = localStorage.getItem("pointage-demo-seen") === "1"; } catch (e) { /* ignoré */ }
    if (!seen) {
      app.store.seedExample(app.year, app.month);
      try { localStorage.setItem("pointage-demo-seen", "1"); } catch (e) { /* ignoré */ }
      await app.loadRef();
    }
  }
  await app.loadMonth();
  const wanted = (location.hash || "").replace("#", "");
  app.view = VIEWS.some((v) => v.id === wanted) ? wanted : "calendrier";
  app.render();
}

window.addEventListener("hashchange", () => {
  const wanted = (location.hash || "").replace("#", "");
  if (app.store && app.ctx && wanted !== app.view && VIEWS.some((v) => v.id === wanted)) { app.view = wanted; app.render(); }
});

(async function boot() {
  // Passage téléphone ↔ grand écran (rotation, fenêtre redimensionnée) : l'écran est redessiné, sauf pendant une fenêtre ouverte.
  if (window.matchMedia) {
    window.matchMedia(PHONE_QUERY).addEventListener("change", () => {
      if (document.getElementById("view") && !document.querySelector(".modal-back")) app.render();
    });
  }
  try {
    initLang();
    try { const t = localStorage.getItem("pointage-theme"); if (t && !document.documentElement.dataset.theme) document.documentElement.dataset.theme = t; } catch (e) { /* ignoré */ }
    app.store = await createStore();
    app.user = await app.store.currentUser();
    if (!app.user) renderLogin(); else await enter();
  } catch (e) {
    console.error(e);
    fill(root, h("div", { class: "login-wrap" }, h("div", { class: "login-card" },
      h("h1", null, "Pointage"), h("p", { class: "alert bad" }, T`Le site n'a pas pu démarrer : ${e.message}`))));
  }
})();
