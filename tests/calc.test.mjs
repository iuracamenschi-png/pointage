import assert from "node:assert/strict";
import { belgianHolidays, billedByDefault, dayType, makeContext, money, payFor, percentOf, prorate, rateFor, summarize, daysInMonth } from "../js/calc.js";

const ref = {
  types: [{ id: "T-ch", name: "Chantier" }, { id: "T-us", name: "Usine" }],
  sites: [{ id: "S-a", name: "Chantier A", typeId: "T-ch" }, { id: "S-b", name: "Chantier B", typeId: "T-ch" },
    { id: "S-u", name: "Usine", typeId: "T-us" }],
  workers: [{ id: "W-1", name: "Un", fixedDay: 15, fixedMonth: 0 }, { id: "W-2", name: "Deux", fixedDay: 0, fixedMonth: 150 },
    { id: "W-3", name: "Trois", fixedDay: 0, fixedMonth: 0 }],
  rates: [{ workerId: "W-1", typeId: "T-ch", weekday: 45, saturday: 60, sunday: 75, holiday: 80 },
    { workerId: "W-1", typeId: "T-us", weekday: 38, saturday: 50, sunday: null, holiday: null },
    { workerId: "W-2", typeId: "T-ch", weekday: 52.5, saturday: 70, sunday: 90, holiday: 95.5 }],
  siteRates: [{ workerId: "W-1", siteId: "S-b", weekday: 48, saturday: null, sunday: null, holiday: 100 }],
  holidays: belgianHolidays(2026),
};
const ctx = makeContext(ref);

// types de jour
assert.equal(dayType("2026-12-01", ctx.holidays), "weekday");
assert.equal(dayType("2026-12-05", ctx.holidays), "saturday");
assert.equal(dayType("2026-12-06", ctx.holidays), "sunday");
assert.equal(dayType("2026-12-25", ctx.holidays), "holiday");
assert.equal(dayType("2026-11-01", ctx.holidays), "holiday", "un férié tombant un dimanche reste férié");
assert.equal(daysInMonth(2027, 2), 28);
assert.deepEqual(belgianHolidays(2026).map((h) => h.day).slice(1, 5), ["2026-04-06", "2026-05-01", "2026-05-14", "2026-05-25"]);
assert.deepEqual(belgianHolidays(2027).map((h) => h.day).filter((d) => d < "2027-06"), ["2027-01-01", "2027-03-29", "2027-05-01", "2027-05-06", "2027-05-17"]);

// arrondi
assert.equal(money(9.25, 52.5), 485.63);
assert.equal(money(7.5, 45), 337.5);
assert.equal(money(1.15, 1.15), 1.32);

// tarifs : spécial > type de lieu > manquant
assert.deepEqual(rateFor(ctx, "W-1", "S-a", "weekday"), { rate: 45, source: "type" });
assert.deepEqual(rateFor(ctx, "W-1", "S-u", "weekday"), { rate: 38, source: "type" });
assert.deepEqual(rateFor(ctx, "W-1", "S-b", "weekday"), { rate: 48, source: "site" });
assert.deepEqual(rateFor(ctx, "W-1", "S-b", "saturday"), { rate: 60, source: "type" }, "tarif spécial vide : repli sur le type");
assert.deepEqual(rateFor(ctx, "W-1", "S-b", "holiday"), { rate: 100, source: "site" });
assert.deepEqual(rateFor(ctx, "W-1", "S-u", "sunday"), { rate: 0, source: "none" });
assert.deepEqual(rateFor(ctx, "W-3", "S-a", "weekday"), { rate: 0, source: "none" });

const entries = [
  { date: "2026-12-01", workerId: "W-1", siteId: "S-a", hours: 4 },    // 4 × 45 = 180
  { date: "2026-12-01", workerId: "W-1", siteId: "S-u", hours: 4 },    // 4 × 38 = 152  (2 lieux le même jour)
  { date: "2026-12-02", workerId: "W-1", siteId: "S-b", hours: 8 },    // 8 × 48 = 384
  { date: "2026-12-05", workerId: "W-1", siteId: "S-a", hours: 5 },    // samedi 5 × 60 = 300
  { date: "2026-12-25", workerId: "W-1", siteId: "S-b", hours: 6 },    // férié 6 × 100 = 600
  { date: "2026-12-06", workerId: "W-1", siteId: "S-u", hours: 2 },    // dimanche usine : tarif manquant
  { date: "2026-12-01", workerId: "W-2", siteId: "S-a", hours: 9.25 }, // 485.63
  { date: "2026-12-03", workerId: "W-2", siteId: "S-a", hours: 0 },    // ignoré
  { date: "2026-12-04", workerId: "W-3", siteId: "S-a", hours: 8 },    // tarif manquant
];
const expenses = [
  { date: "2026-12-02", workerId: "W-1", siteId: "S-b", amount: 42.3, reimburse: true },   // dû à W-1 + coût S-b
  { date: "2026-12-03", workerId: "W-1", siteId: null, amount: 10, reimburse: true },      // dû à W-1 seulement
  { date: "2026-12-04", workerId: null, siteId: "S-a", amount: 250, reimburse: false },    // coût S-a seulement
  { date: "2026-12-04", workerId: "W-2", siteId: "S-a", amount: 30, reimburse: false },    // coût S-a, pas dû à W-2
];
const r = summarize(ctx, entries, expenses);
const w1 = r.workers.get("W-1");
assert.deepEqual(w1.hours, { weekday: 16, saturday: 5, sunday: 2, holiday: 6 });
assert.equal(w1.hoursTotal, 29);
assert.equal(w1.labour, 180 + 152 + 384 + 300 + 600);
assert.equal(w1.days.size, 5, "le 01/12 compte une fois malgré deux lieux");
assert.equal(w1.fixedDay, 75);
assert.equal(w1.fixed, 75);
assert.equal(w1.refund, 52.3);
assert.equal(w1.total, 1616 + 75 + 52.3);
assert.equal(w1.missing, 1);
assert.equal(w1.byType.get("T-ch").amount, 180 + 384 + 300 + 600);
assert.equal(w1.byType.get("T-us").hours, 6);
const w2 = r.workers.get("W-2");
assert.equal(w2.labour, 485.63);
assert.equal(w2.days.size, 1);
assert.equal(w2.fixedMonth, 150);
assert.equal(w2.refund, 0);
assert.equal(w2.total, 635.63);
const w3 = r.workers.get("W-3");
assert.equal(w3.labour, 0);
assert.equal(w3.missing, 1);
const sa = r.sites.get("S-a");
assert.equal(sa.labour, 180 + 300 + 485.63);
assert.equal(sa.cost, 280);
// Frais fixes répartis sur les lieux au prorata des heures de chaque ouvrier :
// W-1 : 75 € sur 29 h → S-a 9 h = 23,28 ; S-u 6 h = 15,51 ; S-b 14 h = 36,21. W-2 : 150 € sur son seul lieu, S-a.
assert.equal(sa.fixed, 173.28, "23,28 de W-1 + 150 de W-2");
assert.equal(sa.billed, 1138.91, "main-d'œuvre 965,63 + frais fixes 173,28");
assert.equal(sa.total, 1418.91, "main-d'œuvre 965,63 + frais fixes 173,28 + frais du lieu 280");
assert.equal(sa.byWorker.get("W-1").fixed, 23.28);
assert.equal(sa.byWorker.get("W-2").fixed, 150);
assert.equal(r.sites.get("S-u").fixed, 15.51);
assert.equal(r.sites.get("S-b").fixed, 36.21);
assert.equal(w1.bySite.get("S-b").fixed, 36.21);
assert.equal(w1.fixedUnallocated, 0);
assert.equal(r.totals.fixedUnallocated, 0);
assert.equal([...r.sites.values()].reduce((a, x) => Math.round((a + x.fixed) * 100) / 100, 0), r.totals.fixed, "tout est réparti : la somme des lieux = le total des frais fixes");
assert.equal(sa.hoursTotal, 4 + 5 + 9.25 + 8);
assert.equal(r.sites.get("S-b").cost, 42.3);
assert.equal(r.sites.get("S-u").labour, 152);
assert.equal(r.totals.labour, 1616 + 485.63);
assert.equal(r.totals.fixed, 225);
assert.equal(r.totals.refund, 52.3);
assert.equal(r.totals.due, 1616 + 75 + 52.3 + 635.63);
assert.equal(r.totals.siteCost, 322.3);
assert.equal(r.totals.missing, 2);
assert.equal(r.totals.commission, 0);
assert.equal(w1.commission, 0);
// sans aucun tarif payé : le total à facturer ne change pas, la paie se limite aux remboursements et tout est signalé
assert.equal(w1.pay, 0);
assert.equal(w1.payMissing, 6);
assert.equal(w1.payTotal, 52.3);
assert.equal(w1.margin, 1743.3 - 52.3);
assert.equal(r.totals.payMissing, 8);

// Tarif payé à l'ouvrier : par type de lieu et type de jour, sans tarif propre à un lieu
const refP = { ...ref, payRates: [
  { workerId: "W-1", typeId: "T-ch", weekday: 30, saturday: 40, sunday: 50, holiday: 55 },
  { workerId: "W-1", typeId: "T-us", weekday: 25, saturday: null, sunday: null, holiday: null },
  { workerId: "W-2", typeId: "T-ch", weekday: 27.5, saturday: 35, sunday: 45, holiday: 45 }] };
const ctxP = makeContext(refP);
assert.deepEqual(payFor(ctxP, "W-1", "S-a", "weekday"), { rate: 30, source: "type" });
assert.deepEqual(payFor(ctxP, "W-1", "S-b", "weekday"), { rate: 30, source: "type" }, "le tarif facturé propre à S-b (48) ne joue pas sur la paie");
assert.deepEqual(payFor(ctxP, "W-1", "S-u", "weekday"), { rate: 25, source: "type" });
assert.deepEqual(payFor(ctxP, "W-1", "S-u", "sunday"), { rate: 0, source: "none" });
assert.deepEqual(payFor(ctxP, "W-3", "S-a", "weekday"), { rate: 0, source: "none" });
const rp = summarize(ctxP, entries, expenses);
const p1 = rp.workers.get("W-1");
// chantier semaine 4 + 8 = 12 h × 30 = 360 ; usine semaine 4 × 25 = 100 ; samedi 5 × 40 = 200 ; férié 6 × 55 = 330 ; dimanche usine : manquant
assert.equal(p1.pay, 990);
assert.equal(p1.payMissing, 1);
assert.equal(p1.payTotal, 990 + 52.3, "salaire + frais à rembourser");
assert.equal(p1.labour, 1616, "ce qui est facturé ne change pas");
assert.equal(p1.total, 1743.3);
assert.equal(p1.margin, 1743.3 - 1042.3);
assert.equal(p1.byType.get("T-ch").pay, 890);
assert.equal(p1.byType.get("T-us").pay, 100);
assert.equal(p1.lines.find((l) => l.date === "2026-12-25").payRate, 55);
assert.equal(p1.lines.find((l) => l.date === "2026-12-25").rate, 100, "facturé au tarif du lieu, payé au tarif du type");
const p2 = rp.workers.get("W-2");
assert.equal(p2.pay, 254.38, "9,25 h × 27,50 = 254,375");
assert.equal(p2.payTotal, 254.38, "un frais non remboursable n'est pas payé à l'ouvrier");
assert.equal(p2.margin, 635.63 - 254.38);
assert.equal(rp.workers.get("W-3").payMissing, 1);
assert.equal(rp.sites.get("S-a").pay, 4 * 30 + 5 * 40 + 254.38);
assert.equal(rp.sites.get("S-a").margin, 564.53, "facturé sur le lieu 1138,91 (frais fixes compris) − payé 574,38");
assert.equal(rp.sites.get("S-a").byWorker.get("W-1").pay, 320);
assert.equal(rp.totals.pay, 1244.38);
assert.equal(rp.totals.payTotal, 1296.68);
assert.equal(rp.totals.payMissing, 2);
assert.equal(rp.totals.due, r.totals.due);
assert.equal(rp.totals.margin, Math.round((r.totals.due - 1296.68) * 100) / 100);
assert.equal(p1.payFixed, 0);
assert.equal(p1.payHourly, 990);

// Fixe mensuel garanti : le salaire est le plus élevé du fixe et du travail compté à l'heure
const withFixed = (fixed, extra = {}) => summarize(makeContext({ ...refP, ...extra, workers: [
  { id: "W-1", name: "Un", fixedDay: 15, fixedMonth: 0, payFixedMonth: fixed }, { id: "W-2", name: "Deux", fixedDay: 0, fixedMonth: 150 },
  { id: "W-3", name: "Trois", fixedDay: 0, fixedMonth: 0, payFixedMonth: 500 }, { id: "W-4", name: "Quatre", fixedDay: 0, fixedMonth: 0, payFixedMonth: 900 }] }), entries, expenses);
const f1 = withFixed(3700).workers.get("W-1");      // travail à l'heure 990 < fixe 3700
assert.equal(f1.payHourly, 990);
assert.equal(f1.payFixed, 3700);
assert.equal(f1.payExtra, 0);
assert.equal(f1.pay, 3700);
assert.equal(f1.payTotal, 3752.3, "fixe + frais à rembourser");
assert.equal(f1.payMissing, 0, "avec un fixe, un tarif payé vide n'est pas signalé");
assert.equal(f1.total, 1743.3, "ce qui est facturé ne dépend pas du fixe payé");
assert.equal(f1.margin, Math.round((1743.3 - 3752.3) * 100) / 100, "marge négative quand le fixe dépasse ce qui est facturé");
const f2 = withFixed(800).workers.get("W-1");       // travail à l'heure 990 > fixe 800 : la différence est payée en plus
assert.equal(f2.pay, 990);
assert.equal(f2.payExtra, 190);
assert.equal(f2.payTotal, 1042.3);
// seules les heures à l'usine comptent si le tarif payé sur chantier est vide : 4 h × 25 = 100 < 800
const usineOnly = withFixed(800, { payRates: [{ workerId: "W-1", typeId: "T-us", weekday: 25, saturday: 0, sunday: 0, holiday: 0 }] }).workers.get("W-1");
assert.equal(usineOnly.payHourly, 100);
assert.equal(usineOnly.pay, 800);
assert.equal(usineOnly.payMissing, 0);
const f3 = withFixed(3700).workers.get("W-3");      // fixe sans aucun tarif payé
assert.equal(f3.pay, 500);
assert.equal(f3.payMissing, 0);
assert.ok(!withFixed(3700).workers.has("W-4"), "aucune heure dans le mois : le fixe n'est pas compté");
assert.equal(withFixed(3700).totals.pay, 3700 + 254.38 + 500);
assert.equal(withFixed(3700).totals.payMissing, 0);
assert.equal(withFixed(0).workers.get("W-1").payMissing, 1, "sans fixe, le tarif manquant reste signalé");

// Commission en % : sur le total à facturer avant commission, ou sur la seule main-d'œuvre
const ctxC = makeContext({ ...ref, workers: [
  { id: "W-1", name: "Un", fixedDay: 15, fixedMonth: 0, commissionPct: 10, commissionBase: "total" },
  { id: "W-2", name: "Deux", fixedDay: 0, fixedMonth: 150, commissionPct: 7.5, commissionBase: "labour" },
  { id: "W-3", name: "Trois", fixedDay: 0, fixedMonth: 0 }] });
const rc = summarize(ctxC, entries, expenses);
const c1 = rc.workers.get("W-1");
assert.equal(c1.commissionOn, 1743.3, "main-d'œuvre 1616 + forfaits 75 + remboursements 52,30");
assert.equal(c1.commission, 174.33);
assert.equal(c1.fixed, 249.33, "la commission fait partie des frais fixes");
assert.equal(c1.total, 1917.63);
const c2 = rc.workers.get("W-2");
assert.equal(c2.commissionOn, 485.63, "base : main-d'œuvre seule, sans le forfait mensuel");
assert.equal(c2.commission, 36.42, "7,5 % de 485,63 = 36,42225");
assert.equal(c2.total, 672.05);
assert.equal(rc.workers.get("W-3").commission, 0);
assert.equal(rc.totals.commission, 210.75);
assert.equal(rc.totals.fixed, 435.75);
assert.equal(rc.totals.due, 2589.68);
assert.equal(rc.totals.labour, r.totals.labour, "la commission ne change pas la main-d'œuvre");
// la commission fait partie des frais fixes répartis : W-1 249,33 → S-a 77,38 ; W-2 186,42 sur S-a → 263,80
assert.equal(rc.sites.get("S-a").fixed, 263.8);
assert.equal(rc.sites.get("S-a").total, 1509.43, "965,63 + 263,80 + 280");
// Commission sur un montant indiqué à la main pour le mois
const refM = { ...ref, workers: [
  { id: "W-1", name: "Un", fixedDay: 15, fixedMonth: 0, commissionPct: 5, commissionBase: "custom" },
  { id: "W-2", name: "Deux", fixedDay: 0, fixedMonth: 150, commissionPct: 5, commissionBase: "custom" },
  { id: "W-3", name: "Trois", fixedDay: 0, fixedMonth: 0, commissionPct: 0, commissionBase: "custom" },
  { id: "W-4", name: "Quatre", fixedDay: 0, fixedMonth: 0, commissionPct: 10, commissionBase: "custom" },
  { id: "W-5", name: "Cinq", fixedDay: 0, fixedMonth: 0, commissionPct: 10, commissionBase: "total" }] };
const rm = summarize(makeContext(refM), entries, expenses, [
  { workerId: "W-1", month: "2026-12-01", amount: 10000 },
  { workerId: "W-4", month: "2026-12-01", amount: 2500 },      // aucune heure ce mois : la commission reste due
  { workerId: "W-5", month: "2026-12-01", amount: 9999 }]);     // montant ignoré : sa base n'est pas « custom »
const m1 = rm.workers.get("W-1");
assert.equal(m1.commissionOn, 10000);
assert.equal(m1.commission, 500);
assert.equal(m1.commissionMissing, false);
assert.equal(m1.total, 1616 + 75 + 500 + 52.3);
const m2 = rm.workers.get("W-2");
assert.equal(m2.commission, 0, "montant pas encore indiqué pour le mois : pas de commission");
assert.equal(m2.commissionMissing, true);
assert.equal(m2.total, 635.63);
assert.equal(rm.workers.get("W-3").commissionMissing, false, "0 % : rien à signaler");
const m4 = rm.workers.get("W-4");
assert.equal(m4.commission, 250);
assert.equal(m4.total, 250);
assert.equal(m4.hoursTotal, 0);
assert.equal(m4.fixedUnallocated, 250, "commission sans heures ce mois : rattachée à aucun lieu");
assert.equal(rm.totals.fixedUnallocated, 250);
assert.ok(!rm.workers.has("W-5"));
assert.equal(rm.totals.commission, 750);
assert.equal(rm.totals.commissionMissing, 1);
assert.equal(summarize(makeContext(refM), entries, expenses).workers.get("W-1").commissionMissing, true, "sans aucun montant");
assert.equal(percentOf(1000, 7.5), 75);
assert.equal(percentOf(0.5, 5), 0.03, "0,025 € arrondi au centime supérieur");
assert.equal(percentOf(1234.56, 0), 0);

// --- Répartition au prorata : la somme des parts est exactement le montant
assert.deepEqual(prorate(100, [1, 1, 1]), [33.33, 33.34, 33.33]);
assert.deepEqual(prorate(3700, [8, 9, 10, 6.5]), [883.58, 994.03, 1104.48, 717.91]);
assert.deepEqual(prorate(10, []), []);
assert.deepEqual(prorate(10, [0, 0]), [0, 0], "sans heures : rien à répartir");
assert.equal(prorate(3700, Array.from({ length: 23 }, (_, i) => 7.25 + (i % 3))).reduce((a, b) => Math.round((a + b) * 100) / 100, 0), 3700);

{
// --- Forfait facturé d'office : le patron facture 3700 € par mois, ou ses heures d'usine à 30 €/h si elles dépassent ;
// ses heures de chantier, sans tarif, ne servent qu'à répartir le forfait ; il n'a pas de salaire.
const all = (v) => ({ weekday: v, saturday: v, sunday: v, holiday: v });
const refF = {
  types: ref.types, sites: ref.sites, siteRates: [], holidays: [{ day: "2026-11-11" }],
  workers: [{ id: "P", name: "Patron", billFixedMonth: 3700, billFixedFrom: "2026-11-01", noPay: true, payFixedMonth: 500, active: true },
    { id: "O", name: "Ouvrier", active: true }],
  rates: [{ workerId: "P", typeId: "T-us", ...all(30) }, { workerId: "O", typeId: "T-ch", ...all(40) }],
  payRates: [{ workerId: "P", typeId: "T-us", ...all(30) }, { workerId: "O", typeId: "T-ch", ...all(25) }],
};
const ctxF = makeContext(refF);
const eF = (date, workerId, siteId, hours) => ({ date, workerId, siteId, hours });
// 1) le forfait l'emporte : 6,5 h d'usine × 30 = 195 € < 3700 → 3700 répartis sur 33,5 h
const nov = [eF("2026-11-02", "P", "S-a", 8), eF("2026-11-03", "P", "S-a", 9), eF("2026-11-04", "P", "S-b", 10), eF("2026-11-05", "P", "S-u", 6.5),
  eF("2026-11-02", "O", "S-a", 8)];
const f1 = summarize(ctxF, nov, [], [], { month: "2026-11" });
const p1 = f1.workers.get("P");
assert.equal(p1.billMode, "fixed");
assert.equal(p1.labourHourly, 195);
assert.equal(p1.labour, 3700);
assert.equal(p1.billFixed, 3700);
assert.equal(p1.billExtra, 0);
assert.equal(p1.total, 3700);
assert.equal(p1.missing, 0, "au forfait, un tarif vide n'est pas signalé");
assert.deepEqual(p1.lines.map((l) => [l.source, l.amount]), [["fixed", 883.58], ["fixed", 994.03], ["fixed", 1104.48], ["fixed", 717.91]]);
assert.equal(p1.bySite.get("S-a").amount, 1877.61);
assert.equal(p1.bySite.get("S-b").amount, 1104.48);
assert.equal(p1.bySite.get("S-u").amount, 717.91);
assert.equal(p1.labourUnallocated, 0);
assert.equal(p1.pay, 0, "patron : pas de salaire, même avec un tarif payé ou un fixe");
assert.equal(p1.payFixed, 0);
assert.equal(p1.payMissing, 0);
assert.equal(p1.payTotal, 0);
assert.equal(p1.margin, 3700, "ce qu'il facture va entièrement dans la marge");
assert.equal(p1.noPay, true);
assert.equal(f1.sites.get("S-a").labour, 2197.61, "le lieu porte sa part du forfait (1877,61) + l'autre ouvrier (320)");
assert.equal(f1.sites.get("S-a").pay, 200, "payé sur le lieu : l'autre ouvrier seulement");
assert.equal(f1.sites.get("S-u").labour, 717.91);
assert.equal(f1.totals.labour, 4020);
assert.equal(f1.totals.due, 4020);
assert.equal(f1.totals.pay, 200);
assert.equal(f1.totals.margin, 3820);
assert.equal(f1.totals.missing, 0);
assert.equal(f1.totals.payMissing, 0);
assert.equal(f1.totals.labourUnallocated, 0);
assert.equal(f1.lines.get("P|2026-11-04|S-b").amount, 1104.48, "ligne chiffrée retrouvée par ouvrier, date et lieu");
assert.equal(f1.lines.get("O|2026-11-02|S-a").rate, 40);
// 2) les heures d'usine dépassent : 130 h × 30 = 3900 € > 3700 → ce sont elles qui sont facturées, le chantier à 0
const over = [...Array.from({ length: 13 }, (_, i) => eF("2026-11-" + String(i + 10).padStart(2, "0"), "P", "S-u", 10)), eF("2026-11-02", "P", "S-a", 8)];
const f2 = summarize(ctxF, over, [], [], { month: "2026-11" });
const p2 = f2.workers.get("P");
assert.equal(p2.billMode, "over");
assert.equal(p2.labour, 3900);
assert.equal(p2.billFixed, 3700);
assert.equal(p2.billExtra, 200);
assert.equal(p2.missing, 0);
assert.deepEqual([p2.lines[0].source, p2.lines[0].amount], ["free", 0], "heure de chantier sans tarif : non facturée, non signalée");
assert.equal(p2.bySite.get("S-u").amount, 3900);
assert.equal(p2.bySite.get("S-a").amount, 0);
assert.equal(p2.margin, 3900);
// pile au forfait : 3700 € d'usine → le forfait (pas de dépassement)
const exact = summarize(ctxF, [eF("2026-11-02", "P", "S-u", 123.33), eF("2026-11-03", "P", "S-u", 0.01)], [], [], { month: "2026-11" }).workers.get("P");
assert.equal(exact.labourHourly, 3700.2);
assert.equal(exact.billMode, "over");
// 3) d'office : un mois sans aucune heure, à partir du mois de départ, tant qu'il est actif
const dec = [eF("2026-12-01", "O", "S-a", 8)];
const f3 = summarize(ctxF, dec, [], [], { month: "2026-12" });
const p3 = f3.workers.get("P");
assert.equal(p3.labour, 3700);
assert.equal(p3.hoursTotal, 0);
assert.equal(p3.labourUnallocated, 3700, "sans heures : rattaché à aucun lieu");
assert.equal(p3.total, 3700);
assert.equal(p3.margin, 3700);
assert.equal(f3.totals.labour, 4020);
assert.equal(f3.totals.labourUnallocated, 3700);
assert.ok(!summarize(ctxF, dec, [], [], { month: "2026-10" }).workers.has("P"), "avant le mois de départ : rien d'office");
assert.ok(!summarize(ctxF, dec, []).workers.has("P"), "sans mois : rien d'office");
assert.equal(summarize(ctxF, [eF("2026-10-05", "P", "S-a", 8)], [], [], { month: "2026-10" }).workers.get("P").labour, 3700, "dès un jour travaillé, même avant le mois de départ");
const inactive = makeContext({ ...refF, workers: [{ ...refF.workers[0], active: false }, refF.workers[1]] });
assert.ok(!summarize(inactive, dec, [], [], { month: "2026-12" }).workers.has("P"), "inactif et sans heures : rien d'office");
const noStart = makeContext({ ...refF, workers: [{ ...refF.workers[0], billFixedFrom: null }, refF.workers[1]] });
assert.ok(!summarize(noStart, dec, [], [], { month: "2026-12" }).workers.has("P"), "sans mois de départ : seulement les mois travaillés");
assert.equal(billedByDefault(refF.workers[0], "2026-11"), true);
assert.equal(billedByDefault(refF.workers[0], "2026-11-01"), true);
assert.equal(billedByDefault(refF.workers[0], "2026-10"), false);
assert.equal(billedByDefault(refF.workers[1], "2026-12"), false);
// 4) « sauf indication contraire » : un montant tapé pour le mois remplace tout
const forcedUp = summarize(ctxF, nov, [], [], { month: "2026-11", billMonths: [{ workerId: "P", month: "2026-11-01", amount: 4200 }] }).workers.get("P");
assert.equal(forcedUp.billMode, "forced");
assert.equal(forcedUp.labour, 4200);
assert.equal(forcedUp.lines.reduce((a, l) => Math.round((a + l.amount) * 100) / 100, 0), 4200);
const forcedDown = summarize(ctxF, over, [], [], { month: "2026-11", billMonths: [{ workerId: "P", month: "2026-11-01", amount: 1000 }] }).workers.get("P");
assert.equal(forcedDown.labour, 1000, "le montant du mois l'emporte même si les heures d'usine dépassent le forfait");
assert.equal(forcedDown.billExtra, 0);
assert.equal(forcedDown.bySite.get("S-a").amount, 57.97, "réparti au prorata des heures : 1000 × 8 / 138");
const forcedZero = summarize(ctxF, dec, [], [], { month: "2026-12", billMonths: [{ workerId: "P", month: "2026-12-01", amount: 0 }] });
assert.equal(forcedZero.workers.get("P").labour, 0, "0 indiqué pour le mois : rien de facturé ce mois-là");
assert.equal(forcedZero.totals.labour, 320);
const ignored = summarize(ctxF, dec, [], [], { month: "2026-12", billMonths: [{ workerId: "O", month: "2026-12-01", amount: 999 }] });
assert.equal(ignored.workers.get("O").labour, 320, "montant du mois ignoré pour un ouvrier sans forfait");
assert.equal(ignored.workers.get("O").billMode, "hourly");
// 5) jours « V » (jour non travaillé) : chacun retire 142 € du forfait du mois
const ctxV = makeContext({ ...refF, workers: [{ ...refF.workers[0], billFixedOff: 142 }, refF.workers[1]] });
const twoV = [{ workerId: "P", date: "2026-11-10", siteId: "S-a" }, { workerId: "P", date: "2026-11-12", siteId: "S-b" }, { workerId: "P", date: "2026-11-12", siteId: "S-a" }];
const v1 = summarize(ctxV, nov, [], [], { month: "2026-11", absences: twoV }).workers.get("P");
assert.equal(v1.absentDays, 2, "un jour ne compte qu'une fois");
assert.deepEqual(v1.absentDates, ["2026-11-10", "2026-11-12"]);
assert.equal(v1.billFixedGross, 3700);
assert.equal(v1.billOff, 142);
assert.equal(v1.billCut, 284);
assert.equal(v1.billFixed, 3416);
assert.equal(v1.labour, 3416, "3700 − 2 × 142");
assert.equal(v1.billMode, "fixed");
assert.equal(v1.lines.reduce((a, l) => Math.round((a + l.amount) * 100) / 100, 0), 3416, "le forfait réduit est réparti en entier");
assert.equal(v1.margin, 3416);
// d'office sans heures, avec un jour V
const v2 = summarize(ctxV, dec, [], [], { month: "2026-12", absences: [{ workerId: "P", date: "2026-12-03", siteId: null }] }).workers.get("P");
assert.equal(v2.labour, 3558);
assert.equal(v2.labourUnallocated, 3558);
// la retenue ne fait pas passer le forfait sous 0
const many = Array.from({ length: 30 }, (_, i) => ({ workerId: "P", date: "2026-11-" + String(i + 1).padStart(2, "0"), siteId: "S-a" }));
const v3 = summarize(ctxV, [], [], [], { month: "2026-11", absences: many }).workers.get("P");
assert.equal(v3.billCut, 3700, "30 × 142 = 4260, plafonné au forfait");
assert.equal(v3.labour, 0);
// un montant indiqué pour le mois n'est pas réduit
const v4 = summarize(ctxV, nov, [], [], { month: "2026-11", absences: twoV, billMonths: [{ workerId: "P", month: "2026-11-01", amount: 4200 }] }).workers.get("P");
assert.equal(v4.labour, 4200);
assert.equal(v4.billCut, 0);
assert.equal(v4.absentDays, 2);
// les heures d'usine sont comparées au forfait réduit : 120 h × 30 = 3600 € > 3700 − 142 = 3558 € → ce sont elles qui sont facturées
const usine120 = Array.from({ length: 12 }, (_, i) => eF("2026-11-" + String(i + 13).padStart(2, "0"), "P", "S-u", 10));
const v5 = summarize(ctxV, usine120, [], [], { month: "2026-11", absences: [twoV[0]] }).workers.get("P");
assert.equal(v5.billMode, "over");
assert.equal(v5.labour, 3600);
assert.equal(v5.billFixed, 3558);
assert.equal(v5.billExtra, 42);
assert.equal(summarize(ctxV, usine120, [], [], { month: "2026-11" }).workers.get("P").labour, 3700, "sans jour V : le forfait l'emporte");
// sans retenue réglée, ou pour un ouvrier payé à l'heure : un V ne change aucun montant
assert.equal(summarize(ctxF, nov, [], [], { month: "2026-11", absences: twoV }).workers.get("P").labour, 3700);
const vO = summarize(ctxV, nov, [], [], { month: "2026-11", absences: [{ workerId: "O", date: "2026-11-03", siteId: "S-a" }] }).workers.get("O");
assert.equal(vO.labour, 320);
assert.equal(vO.absentDays, 1);
assert.ok(!summarize(ctxV, [], [], [], { month: "2026-10", absences: [{ workerId: "O", date: "2026-10-03", siteId: "S-a" }] }).workers.has("O"), "un V seul ne fait pas apparaître un ouvrier dans le mois");
// un ouvrier ordinaire n'est pas touché : mêmes résultats qu'avant, avec ou sans mois
assert.equal(summarize(ctx, entries, expenses, [], { month: "2026-12" }).totals.due, r.totals.due);
assert.equal(r.workers.get("W-1").billMode, "hourly");
assert.equal(r.workers.get("W-1").labourHourly, r.workers.get("W-1").labour);
}
console.log("calc : tous les tests passent");
