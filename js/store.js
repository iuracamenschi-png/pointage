// Accès aux données : Supabase si js/config.js est rempli, sinon mode démo (localStorage).
import { ymd } from "./calc.js?v=e8c7d271fce6";

const TABLES = {
  types: { table: "place_types", key: ["id"], cols: { id: "id", name: "name" } },
  sites: { table: "sites", key: ["id"], cols: { id: "id", name: "name", client: "client", typeId: "type_id", active: "active" } },
  workers: { table: "workers", key: ["id"],
    cols: { id: "id", name: "name", role: "role", fixedDay: "fixed_day", fixedMonth: "fixed_month",
      commissionPct: "commission_pct", commissionBase: "commission_base", payFixedMonth: "pay_fixed_month",
      // forfait facturé par mois, mois à partir duquel il est dû d'office, et « pas de salaire » (le patron)
      billFixedMonth: "bill_fixed_month", billFixedFrom: "bill_fixed_from", billFixedOff: "bill_fixed_off", noPay: "no_pay", active: "active" } },
  rates: { table: "rates", key: ["workerId", "typeId"],
    cols: { workerId: "worker_id", typeId: "type_id", weekday: "weekday", saturday: "saturday", sunday: "sunday", holiday: "holiday" } },
  // Ce que l'ouvrier est payé de l'heure, par type de lieu. « rates » et « siteRates » sont les tarifs facturés au client.
  payRates: { table: "pay_rates", key: ["workerId", "typeId"],
    cols: { workerId: "worker_id", typeId: "type_id", weekday: "weekday", saturday: "saturday", sunday: "sunday", holiday: "holiday" } },
  siteRates: { table: "site_rates", key: ["workerId", "siteId"],
    cols: { workerId: "worker_id", siteId: "site_id", weekday: "weekday", saturday: "saturday", sunday: "sunday", holiday: "holiday" } },
  holidays: { table: "holidays", key: ["day"], cols: { day: "day", label: "label" } },
  entries: { table: "entries", key: ["date", "workerId", "siteId"],
    cols: { date: "work_date", workerId: "worker_id", siteId: "site_id", hours: "hours", note: "note" } },
  // Lignes du planning d'un mois : un lieu, un ouvrier, ou les deux, visibles même sans heures encodées.
  plan: { table: "plan", key: ["id"], cols: { id: "id", month: "month", siteId: "site_id", workerId: "worker_id" } },
  // Montant sur lequel s'applique la commission d'un ouvrier pour un mois (base « un montant que j'indique »).
  bases: { table: "commission_bases", key: ["workerId", "month"], cols: { workerId: "worker_id", month: "month", amount: "amount" } },
  // Montant facturé indiqué à la main pour un ouvrier au forfait, pour un mois (« sauf indication contraire »).
  billMonths: { table: "bill_fixed_months", key: ["workerId", "month"], cols: { workerId: "worker_id", month: "month", amount: "amount" } },
  // Jours « V » (jour non travaillé) : un par ouvrier et par jour ; siteId = la ligne du calendrier où il a été tapé.
  absences: { table: "absences", key: ["workerId", "date"], cols: { workerId: "worker_id", date: "day", siteId: "site_id" } },
  expenses: { table: "expenses", key: ["id"],
    cols: { id: "id", date: "exp_date", workerId: "worker_id", siteId: "site_id", category: "category",
      description: "description", amount: "amount", reimburse: "reimburse" } },
};
const REF = ["types", "sites", "workers", "rates", "siteRates", "payRates", "holidays"];

export function uuid() {
  if (globalThis.crypto && crypto.randomUUID) return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

const sameKey = (def, a, b) => def.key.every((k) => a[k] === b[k]);
const toDb = (def, row) => Object.fromEntries(Object.entries(def.cols).filter(([k]) => row[k] !== undefined).map(([k, c]) => [c, row[k] === "" ? null : row[k]]));
const fromDb = (def, row) => Object.fromEntries(Object.entries(def.cols).map(([k, c]) => [k, row[c] === undefined ? null : row[c]]));
const friendly = (msg) => {
  const m = String(msg || "");
  if (/foreign key|violates foreign/i.test(m)) return "Suppression impossible : cet élément est encore utilisé (heures, frais ou lieux). Décochez plutôt « Actif ».";
  if (/duplicate key|unique/i.test(m)) return "Ce nom existe déjà.";
  if (/does not exist|could not find the (table|function)|schema cache/i.test(m)) return "Tables introuvables dans la base : exécutez supabase/schema.sql dans Supabase.";
  if (/permission denied for (table|relation|schema)/i.test(m)) return "Accès refusé par la base : les droits ne sont pas en place. Relancez supabase/schema.sql dans Supabase.";
  if (/row-level security|permission denied|JWT/i.test(m)) return "Accès refusé : reconnectez-vous.";
  if (/Failed to fetch|Failed to send|NetworkError/i.test(m)) return "Connexion impossible : vérifiez le réseau.";
  return m || "Erreur inconnue.";
};

// ------------------------------------------------------------------ mode démo
const LS_KEY = "pointage-demo-v1";
const emptyDb = () => ({ types: [], sites: [], workers: [], rates: [], siteRates: [], payRates: [], holidays: [], entries: [], expenses: [], plan: [], bases: [], billMonths: [], absences: [] });

class LocalStore {
  constructor() {
    this.mode = "demo";
    this.db = emptyDb();
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (raw) this.db = { ...emptyDb(), ...JSON.parse(raw) };
    } catch (e) { /* stockage indisponible : on garde tout en mémoire */ }
    if (!this.db.types.length) {
      this.db.types = [{ id: uuid(), name: "Chantier" }, { id: uuid(), name: "Usine" }];
      this.persist();
    }
  }
  persist() { try { localStorage.setItem(LS_KEY, JSON.stringify(this.db)); } catch (e) { /* ignoré */ } }
  async currentUser() { return { email: "démo" }; }
  async checkAccess() { return true; }
  async isAdmin() { return false; }
  async comptes() { throw new Error("Les comptes se gèrent sur le site en ligne."); }
  async signIn() { return { email: "démo" }; }
  async signOut() {}
  async loadRef() { return Object.fromEntries(REF.map((n) => [n, this.db[n].map((r) => ({ ...r }))])); }
  async loadRange(from, to) {
    const inRange = (r) => r.date >= from && r.date <= to;
    return { entries: this.db.entries.filter(inRange).map((r) => ({ ...r })), expenses: this.db.expenses.filter(inRange).map((r) => ({ ...r })),
      plan: this.db.plan.filter((r) => r.month >= from && r.month <= to).map((r) => ({ ...r })),
      bases: this.db.bases.filter((r) => r.month >= from && r.month <= to).map((r) => ({ ...r })),
      billMonths: this.db.billMonths.filter((r) => r.month >= from && r.month <= to).map((r) => ({ ...r })),
      absences: this.db.absences.filter(inRange).map((r) => ({ ...r })) };
  }
  async upsert(name, row) {
    const def = TABLES[name];
    if ((name === "types" || name === "sites" || name === "workers") &&
        this.db[name].some((r) => r.id !== row.id && (r.name || "").trim().toLowerCase() === (row.name || "").trim().toLowerCase())) {
      throw new Error("Ce nom existe déjà.");
    }
    const i = this.db[name].findIndex((r) => sameKey(def, r, row));
    if (i >= 0) this.db[name][i] = { ...this.db[name][i], ...row };
    else this.db[name].push({ ...row });
    this.persist();
    return { ...(i >= 0 ? this.db[name][i] : row) };
  }
  async remove(name, row) {
    const def = TABLES[name];
    const used = (field) => this.db.entries.some((e) => e[field] === row.id) || this.db.expenses.some((e) => e[field] === row.id);
    if ((name === "workers" && used("workerId")) || (name === "sites" && used("siteId")) ||
        (name === "types" && this.db.sites.some((s) => s.typeId === row.id))) {
      throw new Error(friendly("foreign key"));
    }
    this.db[name] = this.db[name].filter((r) => !sameKey(def, r, row));
    if (name === "workers") { this.db.rates = this.db.rates.filter((r) => r.workerId !== row.id); this.db.payRates = this.db.payRates.filter((r) => r.workerId !== row.id); this.db.siteRates = this.db.siteRates.filter((r) => r.workerId !== row.id); this.db.plan = this.db.plan.filter((r) => r.workerId !== row.id); this.db.bases = this.db.bases.filter((r) => r.workerId !== row.id); this.db.billMonths = this.db.billMonths.filter((r) => r.workerId !== row.id); this.db.absences = this.db.absences.filter((r) => r.workerId !== row.id); }
    if (name === "sites") { this.db.siteRates = this.db.siteRates.filter((r) => r.siteId !== row.id); this.db.plan = this.db.plan.filter((r) => r.siteId !== row.id);
      this.db.absences = this.db.absences.map((r) => (r.siteId === row.id ? { ...r, siteId: null } : r)); }
    if (name === "types") { this.db.rates = this.db.rates.filter((r) => r.typeId !== row.id); this.db.payRates = this.db.payRates.filter((r) => r.typeId !== row.id); }
    this.persist();
  }
  exportJson() { return JSON.stringify(this.db, null, 1); }
  importJson(text) { this.db = { ...emptyDb(), ...JSON.parse(text) }; this.persist(); }
  clear() { this.db = emptyDb(); try { localStorage.removeItem(LS_KEY); } catch (e) { /* ignoré */ } }
  /** Vide tout et remet les types de lieu de départ. Aucun jour férié n'est mis par défaut. */
  reset() {
    this.clear();
    this.db.types = [{ id: uuid(), name: "Chantier" }, { id: uuid(), name: "Usine" }];
    this.persist();
  }
  /** Jeu d'exemple fictif pour essayer le site. */
  seedExample(year, month) {
    this.clear();
    const T = { ch: uuid(), us: uuid() };
    this.db.types = [{ id: T.ch, name: "Chantier" }, { id: T.us, name: "Usine" }];
    const S = { a: uuid(), b: uuid(), u: uuid() };
    this.db.sites = [
      { id: S.a, name: "Chantier Alpha (exemple)", client: "Client A", typeId: T.ch, active: true },
      { id: S.b, name: "Chantier Beta (exemple)", client: "Client B", typeId: T.ch, active: true },
      { id: S.u, name: "Usine (exemple)", client: "", typeId: T.us, active: true }];
    const W = [uuid(), uuid(), uuid(), uuid()];
    this.db.workers = [
      { id: W[0], name: "Ouvrier exemple 1", role: "Soudeur", fixedDay: 15, fixedMonth: 0, active: true },
      { id: W[1], name: "Ouvrier exemple 2", role: "Monteur", fixedDay: 0, fixedMonth: 150, active: true },
      { id: W[2], name: "Ouvrier exemple 3", role: "Électricien", fixedDay: 0, fixedMonth: 0, active: true },
      { id: W[3], name: "Ouvrier exemple 4", role: "Aide", fixedDay: 10, fixedMonth: 0, active: true }];
    const grid = [[45, 60, 75, 75, 38, 50, 60, 60], [42, 55, 70, 70, 36, 48, 58, 58], [48, 62, 78, 78, 40, 52, 64, 64], [32, 42, 52, 52, 28, 36, 44, 44]];
    this.db.rates = W.flatMap((w, i) => [
      { workerId: w, typeId: T.ch, weekday: grid[i][0], saturday: grid[i][1], sunday: grid[i][2], holiday: grid[i][3] },
      { workerId: w, typeId: T.us, weekday: grid[i][4], saturday: grid[i][5], sunday: grid[i][6], holiday: grid[i][7] }]);
    this.db.siteRates = [{ workerId: W[0], siteId: S.b, weekday: 50, saturday: null, sunday: null, holiday: null }];
    // ce que chaque ouvrier est payé de l'heure : chantier (semaine, samedi, dimanche, férié), puis usine
    const paid = [[28, 35, 42, 42, 25, 31, 38, 38], [26, 32, 40, 40, 23, 29, 36, 36], [30, 38, 46, 46, 27, 34, 42, 42], [20, 25, 30, 30, 18, 22, 27, 27]];
    this.db.payRates = W.flatMap((w, i) => [
      { workerId: w, typeId: T.ch, weekday: paid[i][0], saturday: paid[i][1], sunday: paid[i][2], holiday: paid[i][3] },
      { workerId: w, typeId: T.us, weekday: paid[i][4], saturday: paid[i][5], sunday: paid[i][6], holiday: paid[i][7] }]);
    const plan = [[W[0], S.a, 8], [W[1], S.a, 8], [W[2], S.b, 8], [W[3], S.b, 7.5]];
    for (let d = 1; d <= 12; d++) {
      const date = ymd(year, month, d);
      const wd = new Date(Date.UTC(year, month - 1, d)).getUTCDay();
      if (wd === 0) continue;
      if (wd === 6) { this.db.entries.push({ date, workerId: W[0], siteId: S.a, hours: 5, note: null }); continue; }
      for (const [w, s, h] of plan) this.db.entries.push({ date, workerId: w, siteId: s, hours: h, note: null });
    }
    // un ouvrier sur deux lieux le même jour : chantier le matin, usine l'après-midi
    const split = ymd(year, month, 3);
    this.db.entries = this.db.entries.filter((e) => !(e.date === split && e.workerId === W[0]));
    this.db.entries.push({ date: split, workerId: W[0], siteId: S.a, hours: 4, note: null }, { date: split, workerId: W[0], siteId: S.u, hours: 4, note: "Après-midi à l'usine" });
    // et un jour à cheval sur deux chantiers, dont un avec tarif spécial
    const two = ymd(year, month, 9);
    if (this.db.entries.some((e) => e.date === two && e.workerId === W[0])) {
      this.db.entries = this.db.entries.filter((e) => !(e.date === two && e.workerId === W[0]));
      this.db.entries.push({ date: two, workerId: W[0], siteId: S.a, hours: 4, note: null }, { date: two, workerId: W[0], siteId: S.b, hours: 4, note: null });
    }
    this.db.expenses = [
      { id: uuid(), date: ymd(year, month, 2), workerId: W[0], siteId: S.a, category: "Carburant", description: "Plein camionnette (exemple)", amount: 62.4, reimburse: true },
      { id: uuid(), date: ymd(year, month, 4), workerId: null, siteId: S.b, category: "Matériel", description: "Profilés acier (exemple)", amount: 250, reimburse: false }];
    this.persist();
  }
}

// ------------------------------------------------------------------ Supabase
// Planning gardé sur l'appareil tant que la base n'a pas la table « plan » (schéma pas encore à jour).
// Dès que la table existe, ces lignes y sont versées et la clé est effacée.
const PLAN_LOCAL_KEY = "pointage-planning-local";
function readLocalPlan() {
  try { const v = JSON.parse(localStorage.getItem(PLAN_LOCAL_KEY) || "[]"); return Array.isArray(v) ? v : []; } catch (e) { return []; }
}
function writeLocalPlan(rows) {
  try { if (rows.length) localStorage.setItem(PLAN_LOCAL_KEY, JSON.stringify(rows)); else localStorage.removeItem(PLAN_LOCAL_KEY); } catch (e) { /* ignoré */ }
}
const tableMissing = (error) => !!error && (error.code === "PGRST205" || error.code === "42P01" || /schema cache|does not exist/i.test(error.message || ""));
/** Erreur lisible, qui garde le code d'origine et dit si la table manque dans la base. */
const dbError = (error) => Object.assign(new Error(friendly(error.message)), { code: error.code || "", missing: tableMissing(error) });

class SupaStore {
  constructor(client, host) { this.mode = "supabase"; this.c = client; this.host = host; this.planLocal = false; }
  /** Un identifiant sans « @ » devient, en interne, l'adresse identifiant@<hôte du projet>. */
  toEmail(identifier) { const v = String(identifier || "").trim(); return v.includes("@") ? v : `${v.toLowerCase()}@${this.host}`; }
  /** Nom affiché : l'identifiant pour un compte créé depuis le site, l'e-mail sinon. */
  describe(email) {
    const e = String(email || "");
    return { email: e, name: e.toLowerCase().endsWith("@" + this.host) ? e.slice(0, e.indexOf("@")) : e };
  }
  async currentUser() {
    const { data } = await this.c.auth.getSession();
    return data && data.session ? this.describe(data.session.user.email) : null;
  }
  async signIn(identifier, password) {
    const { data, error } = await this.c.auth.signInWithPassword({ email: this.toEmail(identifier), password });
    if (error) throw new Error(/Invalid login/i.test(error.message) ? "Identifiant ou mot de passe incorrect." : friendly(error.message));
    return this.describe(data.user.email);
  }
  /** Vrai si le compte connecté peut gérer les comptes. */
  async isAdmin() {
    const { data, error } = await this.c.rpc("est_admin");
    return !error && data === true;
  }
  /** Appelle la fonction serveur « comptes » (liste, création, mot de passe, rôle, suppression). */
  async comptes(action, payload = {}) {
    const { data, error } = await this.c.functions.invoke("comptes", { body: { action, ...payload } });
    if (error) throw new Error(friendly(error.message));
    if (!data || data.ok !== true) throw new Error((data && data.erreur) || "Erreur inconnue.");
    return data;
  }
  async signOut() { await this.c.auth.signOut(); }
  /** Vrai si le compte connecté figure dans la liste des comptes autorisés (table « acces »). */
  async checkAccess() {
    const { data, error } = await this.c.rpc("a_acces");
    if (error) throw new Error(friendly(error.message));
    return data === true;
  }
  /** Lit toutes les lignes, par pages de 1000 (limite par défaut de l'API). */
  async all(name, filter) {
    const def = TABLES[name];
    const order = def.key.map((k) => def.cols[k]);
    const out = [];
    for (let from = 0; ; from += 1000) {
      let q = this.c.from(def.table).select("*");
      if (filter) q = filter(q);
      for (const col of order) q = q.order(col);
      const { data, error } = await q.range(from, from + 999);
      if (error) throw dbError(error);
      out.push(...data.map((r) => fromDb(def, r)));
      if (data.length < 1000) break;
    }
    return out;
  }
  async loadRef() {
    const lists = await Promise.all(REF.map((n) => this.all(n)));
    return Object.fromEntries(REF.map((n, i) => [n, lists[i]]));
  }
  async loadRange(from, to) {
    const [entries, expenses, plan, bases, billMonths, absences] = await Promise.all([
      this.all("entries", (q) => q.gte("work_date", from).lte("work_date", to)),
      this.all("expenses", (q) => q.gte("exp_date", from).lte("exp_date", to)),
      this.loadPlan(from, to),
      this.all("bases", (q) => q.gte("month", from).lte("month", to)),
      this.all("billMonths", (q) => q.gte("month", from).lte("month", to)),
      this.all("absences", (q) => q.gte("day", from).lte("day", to))]);
    return { entries, expenses, plan, bases, billMonths, absences };
  }
  /** Planning des mois demandés. Sans table « plan » dans la base, il est lu sur cet appareil. */
  async loadPlan(from, to) {
    const read = () => this.all("plan", (q) => q.gte("month", from).lte("month", to));
    try {
      let rows = await read();
      this.planLocal = false;
      const local = readLocalPlan();
      if (local.length) {
        // La table existe maintenant : on y verse les lignes gardées sur l'appareil.
        const keep = [];
        for (const r of local) {
          try { await this.upsert("plan", r); }
          catch (e) { if (e.code !== "23505" && e.code !== "23503") keep.push(r); }   // doublon ou lieu supprimé : ligne abandonnée
        }
        writeLocalPlan(keep);
        rows = await read();
      }
      return rows;
    } catch (e) {
      if (!e.missing) throw e;
      this.planLocal = true;
      return readLocalPlan().filter((r) => r.month >= from && r.month <= to);
    }
  }
  async upsert(name, row) {
    if (name === "plan" && this.planLocal) {
      writeLocalPlan([...readLocalPlan().filter((r) => r.id !== row.id), { ...row }]);
      return row;
    }
    const def = TABLES[name];
    const { data, error } = await this.c.from(def.table)
      .upsert(toDb(def, row), { onConflict: def.key.map((k) => def.cols[k]).join(",") }).select();
    if (error) {
      if (name === "plan" && tableMissing(error)) { this.planLocal = true; return this.upsert(name, row); }
      // Même ligne déjà inscrite au planning par un autre appareil : rien à faire.
      if (name === "plan" && (error.code === "23505" || /duplicate key/i.test(error.message || ""))) return row;
      throw dbError(error);
    }
    return data && data[0] ? fromDb(def, data[0]) : row;
  }
  async remove(name, row) {
    if (name === "plan" && this.planLocal) { writeLocalPlan(readLocalPlan().filter((r) => r.id !== row.id)); return; }
    const def = TABLES[name];
    const match = Object.fromEntries(def.key.map((k) => [def.cols[k], row[k]]));
    const { error } = await this.c.from(def.table).delete().match(match);
    if (error) throw dbError(error);
    // Lignes du planning gardées sur l'appareil : elles suivent le lieu ou l'ouvrier supprimé.
    if (name === "sites") writeLocalPlan(readLocalPlan().filter((r) => r.siteId !== row.id));
    if (name === "workers") writeLocalPlan(readLocalPlan().filter((r) => r.workerId !== row.id));
  }
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error("Impossible de charger la bibliothèque Supabase."));
    document.head.appendChild(s);
  });
}

export async function createStore() {
  const cfg = globalThis.POINTAGE_CONFIG || {};
  const key = cfg.supabaseKey || cfg.supabaseAnonKey;
  if (cfg.supabaseUrl && key) {
    if (/^sb_secret_|service_role/i.test(key)) throw new Error("js/config.js contient une clé secrète. Utilisez la clé « publishable ».");
    await loadScript(new URL("./vendor/supabase.js", import.meta.url).href);
    return new SupaStore(globalThis.supabase.createClient(cfg.supabaseUrl, key), new URL(cfg.supabaseUrl).host);
  }
  return new LocalStore();
}

export { LocalStore, SupaStore }; // exportés pour les tests
