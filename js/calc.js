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

/**
 * Répartit un montant sur des lignes au prorata de leurs heures, au centime près :
 * la somme des parts est exactement le montant (arrondi cumulé, calcul en entiers).
 */
export function prorate(total, hoursList) {
  const cents = Math.round(num(total) * 100);
  const units = hoursList.map((x) => Math.max(0, Math.round(num(x) * 100)));
  const all = units.reduce((a, b) => a + b, 0);
  if (!(all > 0)) return hoursList.map(() => 0);
  let cum = 0, done = 0;
  return units.map((u) => { cum += u; const upTo = Math.round((cents * cum) / all); const part = upTo - done; done = upTo; return part / 100; });
}

/** Le forfait facturé d'un ouvrier est-il dû d'office ce mois-là, même sans heures ? (mois = "AAAA-MM") */
export function billedByDefault(def, month) {
  if (!def || !(num(def.billFixedMonth) > 0) || !month || !def.billFixedFrom || def.active === false) return false;
  return String(month).slice(0, 7) >= String(def.billFixedFrom).slice(0, 7);
}

export function makeContext(ref) {
  return {
    sites: new Map(ref.sites.map((s) => [s.id, s])),
    workers: new Map(ref.workers.map((w) => [w.id, w])),
    types: new Map(ref.types.map((t) => [t.id, t])),
    rates: new Map(ref.rates.map((r) => [r.workerId + "|" + r.typeId, r])),
    siteRates: new Map(ref.siteRates.map((r) => [r.workerId + "|" + r.siteId, r])),
    payRates: new Map((ref.payRates || []).map((r) => [r.workerId + "|" + r.typeId, r])),
    holidays: new Set(ref.holidays.map((h) => h.day)),
  };
}

/**
 * Tarif horaire FACTURÉ AU CLIENT pour un ouvrier sur un lieu et un type de jour.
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

/**
 * Tarif horaire PAYÉ À L'OUVRIER (son salaire) : son tarif payé pour le type du lieu
 * (chantier, usine…) et le type de jour. Pas de tarif propre à un lieu. Vide = 0, signalé.
 */
export function payFor(ctx, workerId, siteId, type) {
  const site = ctx.sites.get(siteId);
  const base = site ? ctx.payRates.get(workerId + "|" + site.typeId) : null;
  if (base && num(base[type]) > 0) return { rate: num(base[type]), source: "type" };
  return { rate: 0, source: "none" };
}

export function payEntry(ctx, entry) {
  const type = dayType(entry.date, ctx.holidays);
  const { rate, source } = payFor(ctx, entry.workerId, entry.siteId, type);
  return { type, rate, source, amount: money(entry.hours, rate) };
}

const emptyHours = () => ({ weekday: 0, saturday: 0, sunday: 0, holiday: 0 });

/**
 * Synthèse d'une période (en pratique un mois). Deux côtés :
 * - À FACTURER (labour, fixed, refund, total) : heures × tarif facturé + frais fixes + frais à rembourser ;
 * - À PAYER à l'ouvrier (pay, payTotal) : heures × tarif payé + frais à rembourser ; si l'ouvrier a un fixe
 *   mensuel (payFixedMonth), son salaire est le plus élevé des deux : le fixe, ou ses heures au tarif payé ;
 * - margin = total à facturer − total à payer.
 * Frais fixes d'un ouvrier : forfait par jour travaillé × nombre de jours avec des heures,
 * plus forfait mensuel s'il a travaillé au moins un jour dans la période,
 * plus commission : un pourcentage du montant qu'il facture avant commission
 * (main-d'œuvre + forfaits + frais à rembourser), de la seule main-d'œuvre, ou d'un montant
 * indiqué à la main pour le mois (« bases » : une ligne par ouvrier et par mois), selon sa fiche.
 * Un frais « à rembourser » s'ajoute au total à facturer et à ce qui est payé à l'ouvrier ; tout frais lié à un lieu
 * s'ajoute au coût de ce lieu.
 * Les frais fixes d'un ouvrier (forfaits et commission) sont répartis sur les lieux où il a travaillé dans le mois,
 * au prorata de ses heures : chaque lieu porte sa part (site.fixed). Sans heures ce mois-là, ils ne sont rattachés à aucun lieu.
 *
 * Forfait facturé (billFixedMonth) : l'ouvrier est facturé ce montant par mois à la place de ses heures × tarif.
 * - dû dès un jour travaillé ; et d'office, même sans heures, à partir du mois billFixedFrom tant qu'il est actif ;
 * - si ses heures au tarif facturé dépassent le forfait, ce sont elles qui sont facturées (billMode "over") ;
 * - un montant indiqué à la main pour le mois (period.billMonths) remplace tout (billMode "forced") ;
 * - le forfait (ou le montant du mois) est réparti sur ses lignes au prorata des heures : c'est la part de chaque lieu.
 * - chaque jour « V » (jour non travaillé, period.absences) retire billFixedOff du forfait du mois, sans descendre sous 0 ;
 *   un montant indiqué à la main pour le mois n'est pas réduit.
 * Ouvrier sans salaire (noPay, le patron) : rien à lui payer, ce qu'il facture va entièrement dans la marge.
 *
 * period = { month: "AAAA-MM" du mois résumé, billMonths: [{ workerId, amount }] pour ce mois, absences: [{ workerId, date }] }.
 */
export function summarize(ctx, entries, expenses, bases = [], period = {}) {
  const month = period.month ? String(period.month).slice(0, 7) : null;
  const workers = new Map();
  const sites = new Map();
  const W = (id) => {
    if (!workers.has(id)) {
      workers.set(id, { hours: emptyHours(), hoursTotal: 0, labour: 0, labourHourly: 0, billFixed: 0, billFixedGross: 0, billOff: 0, billCut: 0, absentDays: 0, absentDates: [], billExtra: 0, billMode: "hourly", labourUnallocated: 0, noPay: false,
        byType: new Map(), bySite: new Map(),
        days: new Set(), missing: 0, lines: [], fixedDay: 0, fixedMonth: 0, commissionPct: 0, commissionBase: "total", commissionOn: 0, commission: 0, commissionMissing: false,
        fixed: 0, fixedUnallocated: 0, refunds: [], refund: 0, total: 0, pay: 0, payHourly: 0, payFixed: 0, payExtra: 0, payMissing: 0, payTotal: 0, margin: 0 });
    }
    return workers.get(id);
  };
  const S = (id) => {
    if (!sites.has(id)) {
      sites.set(id, { hours: emptyHours(), hoursTotal: 0, labour: 0, fixed: 0, billed: 0, pay: 0, margin: 0, byWorker: new Map(), costs: [], cost: 0, total: 0 });
    }
    return sites.get(id);
  };
  const bump = (map, key, hours, amount, pay) => {
    const cur = map.get(key) || { hours: 0, amount: 0, pay: 0, fixed: 0 };
    cur.hours = add(cur.hours, hours);
    cur.amount = add(cur.amount, amount);
    cur.pay = add(cur.pay, pay);
    map.set(key, cur);
  };

  for (const e of entries) {
    const hours = num(e.hours);
    if (hours <= 0) continue;
    const p = priceEntry(ctx, e);
    const q = payFor(ctx, e.workerId, e.siteId, p.type);
    const paid = money(hours, q.rate);
    const site = ctx.sites.get(e.siteId);
    const w = W(e.workerId);
    w.hours[p.type] = add(w.hours[p.type], hours);
    w.hoursTotal = add(w.hoursTotal, hours);
    w.labour = add(w.labour, p.amount);
    w.days.add(e.date);
    if (p.source === "none") w.missing += 1;
    w.pay = add(w.pay, paid);
    if (q.source === "none") w.payMissing += 1;
    w.lines.push({ date: e.date, siteId: e.siteId, typeId: site ? site.typeId : "?", hours, type: p.type, rate: p.rate, source: p.source, amount: p.amount,
      payRate: q.rate, paySource: q.source, payAmount: paid });
    const s = S(e.siteId);
    s.hours[p.type] = add(s.hours[p.type], hours);
    s.hoursTotal = add(s.hoursTotal, hours);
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

  // Forfait facturé : montant indiqué à la main pour ce mois, et ouvriers facturés d'office même sans heures.
  const forced = new Map();
  for (const b of period.billMonths || []) forced.set(b.workerId, num(b.amount));
  for (const def of ctx.workers.values()) {
    if (num(def.billFixedMonth) > 0 && (forced.has(def.id) || billedByDefault(def, month))) W(def.id);
  }
  // Jours « V » du mois, par ouvrier (un jour ne compte qu'une fois)
  const absent = new Map();
  for (const a of period.absences || []) {
    if (!absent.has(a.workerId)) absent.set(a.workerId, new Set());
    absent.get(a.workerId).add(a.date);
  }

  const lines = new Map();   // ligne chiffrée d'une saisie : "ouvrier|date|lieu"
  const totals = { hours: emptyHours(), hoursTotal: 0, labour: 0, labourUnallocated: 0, fixed: 0, fixedUnallocated: 0, commission: 0, commissionMissing: 0, refund: 0, due: 0, siteCost: 0, missing: 0,
    pay: 0, payTotal: 0, payMissing: 0, margin: 0 };
  for (const [id, w] of workers) {
    const def = ctx.workers.get(id) || {};
    const n = w.days.size;
    w.lines.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    // --- Main-d'œuvre facturée : à l'heure, ou au forfait du mois
    w.labourHourly = w.labour;
    const billFixed = num(def.billFixedMonth);
    w.absentDates = [...(absent.get(id) || [])].sort();
    w.absentDays = w.absentDates.length;
    if (billFixed > 0) {
      w.missing = 0;   // au forfait : un tarif vide n'est pas un oubli, ces heures servent à répartir le forfait
      const isForced = forced.has(id);
      w.billFixedGross = n > 0 || billedByDefault(def, month) ? billFixed : 0;
      // chaque jour « V » retire un montant fixe du forfait du mois ; un montant indiqué à la main n'est pas réduit
      w.billOff = num(def.billFixedOff);
      w.billCut = isForced ? 0 : Math.min(w.billFixedGross, money(w.absentDays, w.billOff));
      w.billFixed = isForced ? forced.get(id) : add(w.billFixedGross, -w.billCut);
      if (isForced || w.billFixed >= w.labourHourly) {
        w.billMode = isForced ? "forced" : "fixed";
        w.labour = w.billFixed;
        const parts = prorate(w.labour, w.lines.map((l) => l.hours));
        w.lines.forEach((l, i) => { l.amount = parts[i]; l.rate = 0; l.source = "fixed"; });
        w.labourUnallocated = w.lines.length ? 0 : w.labour;   // sans heures ce mois-là : rattaché à aucun lieu
      } else {
        w.billMode = "over";   // les heures au tarif facturé dépassent le forfait : ce sont elles qui sont facturées
        w.billExtra = add(w.labourHourly, -w.billFixed);
        for (const l of w.lines) if (l.source === "none") l.source = "free";
      }
    }
    // --- Sans salaire (le patron) : rien à payer, ce qu'il facture va dans la marge
    w.noPay = !!def.noPay;
    if (w.noPay) {
      w.pay = 0; w.payMissing = 0;
      for (const l of w.lines) { l.payRate = 0; l.paySource = "nopay"; l.payAmount = 0; }
    }
    // --- Cumuls par type de lieu et par lieu, à partir des lignes chiffrées
    for (const l of w.lines) {
      lines.set(id + "|" + l.date + "|" + l.siteId, l);
      bump(w.byType, l.typeId, l.hours, l.amount, l.payAmount);
      bump(w.bySite, l.siteId, l.hours, l.amount, l.payAmount);
      const s = S(l.siteId);
      s.labour = add(s.labour, l.amount);
      s.pay = add(s.pay, l.payAmount);
      bump(s.byWorker, id, l.hours, l.amount, l.payAmount);
    }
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
    // Frais fixes répartis sur ses lieux du mois, au prorata de ses heures (toutes ses heures, chantier comme usine)
    const siteIds = [...w.bySite.keys()];
    const shares = prorate(w.fixed, siteIds.map((k) => w.bySite.get(k).hours));
    siteIds.forEach((k, i) => {
      w.bySite.get(k).fixed = shares[i];
      const s = S(k);
      s.fixed = add(s.fixed, shares[i]);
      s.byWorker.get(id).fixed = shares[i];
    });
    w.fixedUnallocated = siteIds.length ? 0 : w.fixed;
    w.total = add(add(w.labour, w.fixed), w.refund);
    // Paie : à l'heure, ou fixe mensuel garanti (dû dès un jour travaillé dans le mois). Le plus élevé des deux :
    // si le travail compté à l'heure dépasse le fixe, la différence (payExtra) est payée en plus.
    w.payHourly = w.pay;
    w.payFixed = n > 0 && !w.noPay ? num(def.payFixedMonth) : 0;
    if (num(def.payFixedMonth) > 0) w.payMissing = 0;   // pas payé à l'heure : un tarif vide n'est pas un oubli
    w.payExtra = w.payFixed > 0 && w.payHourly > w.payFixed ? add(w.payHourly, -w.payFixed) : 0;
    w.pay = Math.max(w.payHourly, w.payFixed);
    w.payTotal = add(w.pay, w.refund);
    w.margin = add(w.total, -w.payTotal);
    for (const t of DAY_TYPES) totals.hours[t] = add(totals.hours[t], w.hours[t]);
    totals.hoursTotal = add(totals.hoursTotal, w.hoursTotal);
    totals.labour = add(totals.labour, w.labour);
    totals.labourUnallocated = add(totals.labourUnallocated, w.labourUnallocated);
    totals.fixed = add(totals.fixed, w.fixed);
    totals.fixedUnallocated = add(totals.fixedUnallocated, w.fixedUnallocated);
    totals.commission = add(totals.commission, w.commission);
    totals.refund = add(totals.refund, w.refund);
    totals.due = add(totals.due, w.total);
    totals.missing += w.missing;
    totals.pay = add(totals.pay, w.pay);
    totals.payTotal = add(totals.payTotal, w.payTotal);
    totals.payMissing += w.payMissing;
  }
  totals.margin = add(totals.due, -totals.payTotal);
  for (const s of sites.values()) {
    s.billed = add(s.labour, s.fixed);   // facturé sur le lieu : main-d'œuvre + part des frais fixes
    s.margin = add(s.billed, -s.pay);    // marge du lieu : facturé − payé
    s.total = add(s.billed, s.cost);     // coût du lieu : main-d'œuvre + frais fixes + frais liés au lieu
    totals.siteCost = add(totals.siteCost, s.cost);
  }
  return { workers, sites, totals, lines };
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
