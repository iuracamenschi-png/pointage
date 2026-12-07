import assert from "node:assert/strict";
import { belgianHolidays, dayType, makeContext, money, percentOf, rateFor, summarize, daysInMonth } from "../js/calc.js";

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
assert.equal(sa.total, 965.63 + 280);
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
assert.equal(rc.sites.get("S-a").total, sa.total, "ni le coût des lieux");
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
assert.ok(!rm.workers.has("W-5"));
assert.equal(rm.totals.commission, 750);
assert.equal(rm.totals.commissionMissing, 1);
assert.equal(summarize(makeContext(refM), entries, expenses).workers.get("W-1").commissionMissing, true, "sans aucun montant");
assert.equal(percentOf(1000, 7.5), 75);
assert.equal(percentOf(0.5, 5), 0.03, "0,025 € arrondi au centime supérieur");
assert.equal(percentOf(1234.56, 0), 0);
console.log("calc : tous les tests passent");
