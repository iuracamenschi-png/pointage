// Règles de calcul du pointage. Fonctions pures, sans accès au réseau ni au DOM.

export const DAY_TYPES = ["weekday", "saturday", "sunday", "holiday"];
export const DAY_LABELS = { weekday: "Semaine", saturday: "Samedi", sunday: "Dimanche", holiday: "Férié" };
export const MONTHS = ["Janvier", "Février", "Mars", "Avril", "Mai", "Juin", "Juillet", "Août",
  "Septembre", "Octobre", "Novembre", "Décembre"];
export const WEEKDAY_LETTERS = ["D", "L", "M", "M", "J", "V", "S"];

export function ymd(y, m, d) {
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export function daysInMonth(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** 0 = dimanche … 6 = samedi */
export function weekdayOf(dateStr) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** Type de jour : un férié l'emporte sur le week-end. */
export function dayType(dateStr, holidaySet) {
  if (holidaySet.has(dateStr)) return "holiday";
  const w = weekdayOf(dateStr);
  return w === 0 ? "sunday" : w === 6 ? "saturday" : "weekday";
}

/** heures × tarif, arrondi au centime (calcul en entiers pour éviter les erreurs de flottants). */
export function money(hours, rate) {
  const h = Math.round((Number(hours) || 0) * 100);
  const r = Math.round((Number(rate) || 0) * 100);
  return Math.round((h * r) / 100) / 100;
}

const add = (a, b) => Math.round((a + b) * 100) / 100;
/** montant × pourcentage, arrondi au centime (en entiers : centimes × centièmes de %). */
export function percentOf(amount, pct) {
  const cents = Math.round((Number(amount) || 0) * 100);
  const hundredths = Math.round((Number(pct) || 0) * 100);
  return Math.round((cents * hundredths) / 10000) / 100;
}
const num = (v) => (v === null || v === undefined || v === "" ? 0 : Number(v) || 0);

export function makeContext(ref) {
  return {
    sites: new Map(ref.sites.map((s) => [s.id, s])),
    workers: new Map(ref.workers.map((w) => [w.id, w])),
    types: new Map(ref.types.map((t) => [t.id, t])),
    rates: new Map(ref.rates.map((r) => [r.workerId + "|" + r.typeId, r])),
    siteRates: new Map(ref.siteRates.map((r) => [r.workerId + "|" + r.siteId, r])),
    holidays: new Set(ref.holidays.map((h) => h.day)),
  };
}

/**
 * Tarif horaire d'un ouvrier sur un lieu pour un type de jour.
  * 1) tarif propre « cet ouvrier sur ce lieu » s'il est rempli,
 * 2) sinon tarif de l'ouvrier pour le type de lieu (chantier, usine…),
 * 3) sinon 0 : tarif manquant.
 */
export function rateFor(ctx, workerId, siteId, type) {
  const special = ctx.siteRates.get(workerId + "|" + siteId);
  if (special && num(special[type]) > 0) return { rate: num(special[type]), source: "site" };
  const site = ctx.sites.get(siteId);
  const base = site ? ctx.rates.get(workerId + "|" + site.typeId) : null;
  if (base && num(base[type]) > 0) return { rate: num(base[type]), source: "type" };
  return { rate: 0, source: "none" };
}

export function priceEntry(ctx, entry) {
  const type = dayType(entry.date, ctx.holidays);
  const { rate, source } = rateFor(ctx, entry.workerId, entry.siteId, type);
  return { type, rate, source, amount: money(entry.hours, rate) };
}

const emptyHours = () => ({ weekday: 0, saturday: 0, sunday: 0, holiday: 0 });

/**
 * Synthèse d'une période (en pratique un mois).
 * Frais fixes d'un ouvrier : forfait par jour travaillé × nombre de jours avec des heures,
 * plus forfait mensuel s'il a travaillé au moins un jour dans la période,
 * plus commission : un pourcentage du montant qu'il facture avant commission
 * (main-d'œuvre + forfaits + frais à rembourser), de la seule main-d'œuvre, ou d'un montant
 * indiqué à la main pour le mois (« bases » : une ligne par ouvrier et par mois), selon sa fiche.
 * Un frais « à rembourser » s'ajoute à ce qui est dû à l'ouvrier ; tout frais lié à un lieu
 * s'ajoute au coût de ce lieu.
 */
export function summarize(ctx, entries, expenses, bases = []) {
  const workers = new Map();
  const sites = new Map();
  const W = (id) => {
    if (!workers.has(id)) {
      workers.set(id, { hours: emptyHours(), hoursTotal: 0, labour: 0, byType: new Map(), bySite: new Map(),
        days: new Set(), missing: 0, lines: [], fixedDay: 0, fixedMonth: 0, commissionPct: 0, commissionBase: "total", commissionOn: 0, commission: 0, commissionMissing: false,
        fixed: 0, refunds: [], refund: 0, total: 0 });
    }
    return workers.get(id);
  };
  const S = (id) => {
    if (!sites.has(id)) {
      sites.set(id, { hours: emptyHours(), hoursTotal: 0, labour: 0, byWorker: new Map(), costs: [], cost: 0, total: 0 });
    }
    return sites.get(id);
  };
  const bump = (map, key, hours, amount) => {
    const cur = map.get(key) || { hours: 0, amount: 0 };
    cur.hours = add(cur.hours, hours);
    cur.amount = add(cur.amount, amount);
    map.set(key, cur);
  };

  for (const e of entries) {
    const hours = num(e.hours);
    if (hours <= 0) continue;
    const p = priceEntry(ctx, e);
    const site = ctx.sites.get(e.siteId);
    const w = W(e.workerId);
    w.hours[p.type] = add(w.hours[p.type], hours);
    w.hoursTotal = add(w.hoursTotal, hours);
    w.labour = add(w.labour, p.amount);
    w.days.add(e.date);
    if (p.source === "none") w.missing += 1;
    bump(w.byType, site ? site.typeId : "?", hours, p.amount);
    bump(w.bySite, e.siteId, hours, p.amount);
    w.lines.push({ date: e.date, siteId: e.siteId, hours, type: p.type, rate: p.rate, source: p.source, amount: p.amount });
    const s = S(e.siteId);
    s.hours[p.type] = add(s.hours[p.type], hours);
    s.hoursTotal = add(s.hoursTotal, hours);
    s.labour = add(s.labour, p.amount);
    bump(s.byWorker, e.workerId, hours, p.amount);
  }

  for (const x of expenses) {
    const amount = num(x.amount);
    if (x.reimburse && x.workerId) {
      const w = W(x.workerId);
      w.refunds.push(x);
      w.refund = add(w.refund, amount);
    }
    if (x.siteId) {
      const s = S(x.siteId);
      s.costs.push(x);
      s.cost = add(s.cost, amount);
    }
  }

  // Commission sur un montant indiqué à la main : le montant du mois, par ouvrier.
  const customBase = new Map();
  for (const b of bases) customBase.set(b.workerId, add(customBase.get(b.workerId) || 0, num(b.amount)));
  for (const [id, amount] of customBase) {   // due même sans heures ce mois-là
    const def = ctx.workers.get(id);
    if (def && def.commissionBase === "custom" && num(def.commissionPct) > 0 && amount > 0) W(id);
  }

  const totals = { hours: emptyHours(), hoursTotal: 0, labour: 0, fixed: 0, commission: 0, commissionMissing: 0, refund: 0, due: 0, siteCost: 0, missing: 0 };
  for (const [id, w] of workers) {
    const def = ctx.workers.get(id) || {};
    const n = w.days.size;
    w.fixedDay = money(n, num(def.fixedDay));
    w.fixedMonth = n > 0 ? num(def.fixedMonth) : 0;
    const flat = add(w.fixedDay, w.fixedMonth);
    w.commissionPct = num(def.commissionPct);
    w.commissionBase = def.commissionBase === "labour" || def.commissionBase === "custom" ? def.commissionBase : "total";
    w.commissionOn = w.commissionBase === "labour" ? w.labour : w.commissionBase === "custom" ? customBase.get(id) || 0 : add(add(w.labour, flat), w.refund);
    // Montant à la main choisi mais pas encore indiqué pour ce mois : pas de commission, et on le signale.
    w.commissionMissing = w.commissionBase === "custom" && w.commissionPct > 0 && !customBase.has(id);
    if (w.commissionMissing) totals.commissionMissing += 1;
    w.commission = w.commissionPct > 0 ? percentOf(w.commissionOn, w.commissionPct) : 0;
    w.fixed = add(flat, w.commission);
    w.total = add(add(w.labour, w.fixed), w.refund);
    w.lines.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    for (const t of DAY_TYPES) totals.hours[t] = add(totals.hours[t], w.hours[t]);
    totals.hoursTotal = add(totals.hoursTotal, w.hoursTotal);
    totals.labour = add(totals.labour, w.labour);
    totals.fixed = add(totals.fixed, w.fixed);
    totals.commission = add(totals.commission, w.commission);
    totals.refund = add(totals.refund, w.refund);
    totals.due = add(totals.due, w.total);
    totals.missing += w.missing;
  }
  for (const s of sites.values()) {
    s.total = add(s.labour, s.cost);
    totals.siteCost = add(totals.siteCost, s.cost);
  }
  return { workers, sites, totals };
}

/** Jours fériés légaux belges d'une année : [{ day, label }]. */
export function belgianHolidays(year) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4, g = Math.floor((8 * b + 13) / 25);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 19 * l) / 433);
  const month = Math.floor((h + l - 7 * m + 90) / 25);
  const day = ((h + l - 7 * m + 33 * month + 19) % 32);
  const easter = Date.UTC(year, month - 1, day);
  const plus = (n) => {
    const t = new Date(easter + n * 86400000);
    return ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
  };
  return [
    { day: ymd(year, 1, 1), label: "Nouvel An" }, { day: plus(1), label: "Lundi de Pâques" },
    { day: ymd(year, 5, 1), label: "Fête du Travail" }, { day: plus(39), label: "Ascension" },
    { day: plus(50), label: "Lundi de Pentecôte" }, { day: ymd(year, 7, 21), label: "Fête nationale" },
    { day: ymd(year, 8, 15), label: "Assomption" }, { day: ymd(year, 11, 1), label: "Toussaint" },
    { day: ymd(year, 11, 11), label: "Armistice" }, { day: ymd(year, 12, 25), label: "Noël" },
  ];
}
