// Vérifie le schéma SQL sur un vrai moteur PostgreSQL (PGlite) et la couche SupaStore du site
// à travers un faux client qui traduit ses appels en SQL, exécuté avec le rôle « authenticated ».
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const SITE = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const mem = new Map();
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
const { LocalStore, SupaStore } = await import(SITE + "/js/store.js");
const calc = await import(SITE + "/js/calc.js");

const db = new PGlite();
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin;
  create schema auth;
  create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
  create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
  grant usage on schema public, auth to anon, authenticated;
  -- comme sur un projet Supabase récent : aucun droit par défaut sur les nouvelles tables
`);
const schema = readFileSync(SITE + "/supabase/schema.sql", "utf8");
await db.exec(schema);
await db.exec(schema); // relançable sans erreur
let n = 0;
const ok = (name) => { n++; console.log("ok", name); };
ok("schéma exécuté deux fois sans erreur");

const id = (s) => '"' + s.replace(/"/g, '""') + '"';
function fakeClient() {
  const run = async (st) => {
    try {
      const p = [];
      const where = st.filters.length ? " where " + st.filters.map(([c, op, v]) => { p.push(v); return `${id(c)} ${op} $${p.length}`; }).join(" and ") : "";
      if (st.op === "select") {
        const order = st.orders.length ? " order by " + st.orders.map(id).join(", ") : "";
        const lim = st.range ? ` limit ${st.range[1] - st.range[0] + 1} offset ${st.range[0]}` : "";
        const r = await db.query(`select to_jsonb(x) as j from public.${id(st.table)} x${where}${order}${lim}`, p);
        return { data: r.rows.map((x) => x.j), error: null };
      }
      if (st.op === "delete") { await db.query(`delete from public.${id(st.table)}${where}`, p); return { data: null, error: null }; }
      const cols = Object.keys(st.row), keys = st.conflict.split(",");
      const vals = cols.map((c) => { p.push(st.row[c]); return `$${p.length}`; });
      const set = cols.filter((c) => !keys.includes(c)).map((c) => `${id(c)} = excluded.${id(c)}`);
      const r = await db.query(`insert into public.${id(st.table)} as x (${cols.map(id).join(", ")}) values (${vals.join(", ")})
        on conflict (${keys.map(id).join(", ")}) do ${set.length ? "update set " + set.join(", ") : "nothing"} returning to_jsonb(x) as j`, p);
      return { data: r.rows.map((x) => x.j), error: null };
    } catch (e) { return { data: null, error: { message: e.message, code: e.code } }; }
  };
  return { rpc: async (name) => { try { const r = await db.query(`select public.${id(name)}() as r`); return { data: r.rows[0].r, error: null }; } catch (e) { return { data: null, error: { message: e.message } }; } },
    from(table) {
    const st = { table, op: "select", filters: [], orders: [], range: null, row: null, conflict: null };
    const b = {
      select() { return b; }, gte(c, v) { st.filters.push([c, ">=", v]); return b; }, lte(c, v) { st.filters.push([c, "<=", v]); return b; },
      order(c) { st.orders.push(c); return b; }, range(a, z) { st.range = [a, z]; return b; },
      upsert(row, o) { st.op = "upsert"; st.row = row; st.conflict = o.onConflict; return b; },
      delete() { st.op = "delete"; return b; }, match(o) { for (const [c, v] of Object.entries(o)) st.filters.push([c, "=", v]); return b; },
      then(res, rej) { return run(st).then(res, rej); },
    };
    return b;
  } };
}
const store = new SupaStore(fakeClient());

// 1. Un visiteur non connecté (rôle anon) n'a accès à rien.
await db.exec("set role anon");
for (const t of ["workers", "entries", "expenses", "rates", "pay_rates", "plan", "commission_bases", "bill_fixed_months", "absences"]) await assert.rejects(db.query(`select * from public.${t}`), /permission denied/);
await assert.rejects(db.query("insert into public.workers (name) values ('x')"), /permission denied/);
ok("rôle anon : lecture et écriture refusées");
// 1 bis. Connecté mais absent de la liste « acces » : rien à lire, rien à écrire.
await db.exec(`reset role; insert into public.acces (email) values ('autorise@exemple.be')`);
const as = (email) => db.exec(`reset role; select set_config('request.jwt.claims', '${JSON.stringify({ email })}', false); set role authenticated`);
await as("intrus@exemple.be");
assert.equal(await store.checkAccess(), false);
const hidden = await store.loadRef();
assert.equal(hidden.types.length + hidden.holidays.length + hidden.workers.length, 0);
await assert.rejects(store.upsert("workers", { id: crypto.randomUUID(), name: "Intrus", fixedDay: 0, fixedMonth: 0, active: true }), /Accès refusé/);
await assert.rejects(db.query("select * from public.acces"), /permission denied/);
await assert.rejects(db.query("insert into public.acces (email) values ('intrus@exemple.be')"), /permission denied/);
ok("compte connecté mais non autorisé : ne voit rien, n'écrit rien, ne peut pas s'ajouter à la liste");
await as("Autorise@Exemple.BE");
assert.equal(await store.checkAccess(), true);
ok("compte autorisé reconnu, sans tenir compte des majuscules");

// 2. Données de départ
let ref = await store.loadRef();
assert.deepEqual(ref.types.map((t) => t.name).sort(), ["Chantier", "Usine"]);
assert.equal(ref.holidays.length, 0);
ok("deux types de lieu, aucun jour férié par défaut");
assert.equal(await store.isAdmin(), false);
await db.exec(`reset role; update public.acces set role = 'admin' where email = 'autorise@exemple.be'`);
await as("autorise@exemple.be");
assert.equal(await store.isAdmin(), true);
await as("intrus@exemple.be");
assert.equal(await store.isAdmin(), false);
await as("autorise@exemple.be");
ok("rôle administrateur reconnu, refusé aux autres");

// 3. Même jeu d'exemple dans le mode démo et dans la base : mêmes totaux au centime
const local = new LocalStore();
local.seedExample(2026, 12);
const src = JSON.parse(local.exportJson());
const typeMap = new Map(src.types.map((t) => [t.id, ref.types.find((x) => x.name === t.name).id]));
for (const w of src.workers) await store.upsert("workers", w);
for (const s of src.sites) await store.upsert("sites", { ...s, typeId: typeMap.get(s.typeId) });
for (const r of src.rates) await store.upsert("rates", { ...r, typeId: typeMap.get(r.typeId) });
for (const r of src.siteRates) await store.upsert("siteRates", r);
for (const r of src.payRates) await store.upsert("payRates", { ...r, typeId: typeMap.get(r.typeId) });
for (const e of src.entries) await store.upsert("entries", e);
for (const x of src.expenses) await store.upsert("expenses", x);
ref = await store.loadRef();
const data = await store.loadRange("2026-12-01", "2026-12-31");
assert.equal(data.entries.length, src.entries.length);
assert.equal(typeof data.entries[0].hours, "number");
assert.equal(typeof ref.rates[0].weekday, "number");
assert.match(data.entries[0].date, /^2026-12-\d\d$/);
const a = calc.summarize(calc.makeContext(ref), data.entries, data.expenses).totals;
const lref = await local.loadRef(), ldata = await local.loadRange("2026-12-01", "2026-12-31");
const b = calc.summarize(calc.makeContext(lref), ldata.entries, ldata.expenses).totals;
assert.deepEqual(a, b);
assert.equal(a.due, 12939.4);
ok(`base et mode démo donnent les mêmes totaux (dû : ${a.due} €)`);

// 4. Réécriture d'une même ligne : mise à jour, pas de doublon
const e0 = src.entries[0];
await store.upsert("entries", { ...e0, hours: 6.25, note: "modifié" });
const again = (await store.loadRange(e0.date, e0.date)).entries.filter((e) => e.workerId === e0.workerId && e.siteId === e0.siteId);
assert.equal(again.length, 1); assert.equal(again[0].hours, 6.25); assert.equal(again[0].note, "modifié");
ok("heures réencodées : une seule ligne, mise à jour");

// 5. Garde-fous de la base
await assert.rejects(store.upsert("entries", { ...e0, hours: 25 }), /check/i);
await assert.rejects(store.upsert("entries", { ...e0, hours: 0 }), /check/i);
await assert.rejects(store.upsert("expenses", { id: crypto.randomUUID(), date: "2026-12-02", workerId: null, siteId: null, amount: 5, reimburse: false }), /check/i);
await assert.rejects(store.upsert("expenses", { id: crypto.randomUUID(), date: "2026-12-02", workerId: null, siteId: src.sites[0].id, amount: 5, reimburse: true }), /check/i);
await assert.rejects(store.remove("workers", src.workers[0]), /encore utilisé/);
await assert.rejects(store.upsert("workers", { id: crypto.randomUUID(), name: src.workers[0].name, fixedDay: 0, fixedMonth: 0, active: true }), /existe déjà/);
ok("heures hors limites, frais sans lien, suppression d'un ouvrier utilisé, doublon de nom : refusés");

// 6. Suppression propre : les tarifs partent avec l'ouvrier
const w = { id: crypto.randomUUID(), name: "Temporaire", role: null, fixedDay: 0, fixedMonth: 0, active: true };
await store.upsert("workers", w);
await store.upsert("rates", { workerId: w.id, typeId: ref.types[0].id, weekday: 30, saturday: null, sunday: null, holiday: null });
// tarif payé : enregistré à part du tarif facturé, relu tel quel
const paid = { workerId: w.id, typeId: ref.types[0].id, weekday: 21.5, saturday: 28, sunday: null, holiday: null };
await store.upsert("payRates", paid);
ref = await store.loadRef();
assert.deepEqual(ref.payRates.find((r) => r.workerId === w.id), paid);
assert.equal(ref.rates.find((r) => r.workerId === w.id).weekday, 30, "le tarif facturé n'est pas touché par le tarif payé");
await as("intrus@exemple.be");
assert.equal((await store.loadRef()).payRates.length, 0);
await assert.rejects(store.upsert("payRates", { ...paid, weekday: 1 }), /Accès refusé/);
await as("autorise@exemple.be");
await store.remove("workers", w);
ref = await store.loadRef();
assert.ok(!ref.rates.some((r) => r.workerId === w.id));
assert.ok(!ref.payRates.some((r) => r.workerId === w.id), "le tarif payé part avec l'ouvrier");
await store.remove("entries", e0);
assert.equal((await store.loadRange(e0.date, e0.date)).entries.filter((e) => e.workerId === e0.workerId && e.siteId === e0.siteId).length, 0);
ok("suppression d'un ouvrier sans heures et d'une ligne d'heures");

// 6 ter. Commission : enregistrée et relue ; valeur par défaut pour un ouvrier créé sans elle ; hors limites refusé
const wC = { id: crypto.randomUUID(), name: "Avec commission", role: null, fixedDay: 0, fixedMonth: 0, commissionPct: 7.5, commissionBase: "labour", payFixedMonth: 3700,
  billFixedMonth: 3700, billFixedFrom: "2026-11-01", billFixedOff: 142, noPay: true, active: true };
await store.upsert("workers", wC);
const wD = { id: crypto.randomUUID(), name: "Sans commission", role: null, fixedDay: 0, fixedMonth: 0, active: true };
await store.upsert("workers", wD);
ref = await store.loadRef();
assert.deepEqual(ref.workers.find((x) => x.id === wC.id), wC);
assert.deepEqual(ref.workers.find((x) => x.id === wD.id), { ...wD, commissionPct: 0, commissionBase: "total", payFixedMonth: 0, billFixedMonth: 0, billFixedFrom: null, billFixedOff: 0, noPay: false });
await assert.rejects(store.upsert("workers", { ...wC, payFixedMonth: -1 }), /check/i);
await assert.rejects(store.upsert("workers", { ...wC, billFixedMonth: -1 }), /check/i);
await assert.rejects(store.upsert("workers", { ...wC, billFixedOff: -1 }), /check/i);
// forfait facturé : mois de départ retiré puis remis ; montant indiqué pour un mois, remplacé, borné, protégé
await store.upsert("workers", { ...wC, billFixedFrom: null });
assert.equal((await store.loadRef()).workers.find((x) => x.id === wC.id).billFixedFrom, null);
await store.upsert("workers", wC);
await store.upsert("billMonths", { workerId: wC.id, month: "2027-03-01", amount: 4200 });
await store.upsert("billMonths", { workerId: wC.id, month: "2027-04-01", amount: 0 });
await store.upsert("billMonths", { workerId: wC.id, month: "2027-03-01", amount: 3900.5 });   // le même mois : remplacé, pas doublé
assert.deepEqual((await store.loadRange("2027-03-01", "2027-03-31")).billMonths, [{ workerId: wC.id, month: "2027-03-01", amount: 3900.5 }]);
assert.deepEqual((await store.loadRange("2027-04-01", "2027-04-30")).billMonths, [{ workerId: wC.id, month: "2027-04-01", amount: 0 }], "0 est un montant : rien de facturé ce mois-là");
await assert.rejects(store.upsert("billMonths", { workerId: wC.id, month: "2027-05-01", amount: -5 }), /check/i);
await as("intrus@exemple.be");
assert.equal((await store.loadRange("2027-03-01", "2027-04-30")).billMonths.length, 0);
await assert.rejects(store.upsert("billMonths", { workerId: wC.id, month: "2027-06-01", amount: 1 }), /Accès refusé/);
await as("autorise@exemple.be");
await store.remove("billMonths", { workerId: wC.id, month: "2027-04-01" });
assert.equal((await store.loadRange("2027-04-01", "2027-04-30")).billMonths.length, 0);
await assert.rejects(store.upsert("workers", { ...wC, commissionPct: 150 }), /check/i);
await assert.rejects(store.upsert("workers", { ...wC, commissionPct: -1 }), /check/i);
await assert.rejects(store.upsert("workers", { ...wC, commissionBase: "autre" }), /check/i);
// montant indiqué à la main, mois par mois
await store.upsert("workers", { ...wC, commissionBase: "custom" });
await store.upsert("bases", { workerId: wC.id, month: "2027-03-01", amount: 12500.5 });
await store.upsert("bases", { workerId: wC.id, month: "2027-04-01", amount: 800 });
await store.upsert("bases", { workerId: wC.id, month: "2027-03-01", amount: 9000 });   // le même mois : remplacé, pas doublé
assert.deepEqual((await store.loadRange("2027-03-01", "2027-03-31")).bases, [{ workerId: wC.id, month: "2027-03-01", amount: 9000 }]);
assert.deepEqual((await store.loadRange("2027-04-01", "2027-04-30")).bases, [{ workerId: wC.id, month: "2027-04-01", amount: 800 }]);
await assert.rejects(store.upsert("bases", { workerId: wC.id, month: "2027-05-01", amount: -5 }), /check/i);
await as("intrus@exemple.be");
assert.equal((await store.loadRange("2027-03-01", "2027-04-30")).bases.length, 0);
await assert.rejects(store.upsert("bases", { workerId: wC.id, month: "2027-06-01", amount: 1 }), /Accès refusé/);
await as("autorise@exemple.be");
await store.remove("bases", { workerId: wC.id, month: "2027-04-01" });
assert.equal((await store.loadRange("2027-04-01", "2027-04-30")).bases.length, 0);
await store.remove("workers", wC); await store.remove("workers", wD);
assert.equal((await store.loadRange("2027-03-01", "2027-03-31")).bases.length, 0);
assert.equal((await store.loadRange("2027-03-01", "2027-03-31")).billMonths.length, 0, "le montant du mois part avec l'ouvrier");
ok("commission : enregistrée, 0 % par défaut, hors limites refusé ; montant du mois remplacé, protégé, parti avec l'ouvrier");
ok("forfait facturé, mois de départ et patron : enregistrés ; montant du mois remplacé, protégé, parti avec l'ouvrier");

// 6 quater. Jours « V » : un par ouvrier et par jour ; rattaché à la ligne où il est tapé ; protégé ; suit l'ouvrier et le lieu
const wV = { id: crypto.randomUUID(), name: "Avec jours V", role: null, fixedDay: 0, fixedMonth: 0, billFixedMonth: 3700, billFixedOff: 142, active: true };
await store.upsert("workers", wV);
const sV = { id: crypto.randomUUID(), name: "Lieu des jours V", client: null, typeId: (await store.loadRef()).types[0].id, active: true };
await store.upsert("sites", sV);
await store.upsert("absences", { workerId: wV.id, date: "2027-03-10", siteId: sV.id });
await store.upsert("absences", { workerId: wV.id, date: "2027-03-11", siteId: null });
await store.upsert("absences", { workerId: wV.id, date: "2027-03-10", siteId: null });   // le même jour : remplacé, pas doublé
await store.upsert("absences", { workerId: wV.id, date: "2027-03-10", siteId: sV.id });
await store.upsert("absences", { workerId: wV.id, date: "2027-04-02", siteId: sV.id });
const sortV = (l) => l.slice().sort((a, b) => (a.date < b.date ? -1 : 1));
assert.deepEqual(sortV((await store.loadRange("2027-03-01", "2027-03-31")).absences), [{ workerId: wV.id, date: "2027-03-10", siteId: sV.id }, { workerId: wV.id, date: "2027-03-11", siteId: null }]);
await as("intrus@exemple.be");
assert.equal((await store.loadRange("2027-03-01", "2027-04-30")).absences.length, 0);
await assert.rejects(store.upsert("absences", { workerId: wV.id, date: "2027-03-20", siteId: null }), /Accès refusé/);
await as("autorise@exemple.be");
await store.remove("absences", { workerId: wV.id, date: "2027-03-11" });
assert.equal((await store.loadRange("2027-03-01", "2027-03-31")).absences.length, 1);
await store.remove("sites", sV);   // le lieu disparaît : le jour V reste, sans lieu
assert.deepEqual(sortV((await store.loadRange("2027-03-01", "2027-04-30")).absences), [{ workerId: wV.id, date: "2027-03-10", siteId: null }, { workerId: wV.id, date: "2027-04-02", siteId: null }]);
await store.remove("workers", wV);   // l'ouvrier disparaît : ses jours V aussi
assert.equal((await store.loadRange("2027-03-01", "2027-04-30")).absences.length, 0);
ok("jours V : un par jour, remplacé sans doublon, protégés, gardés sans lieu, partis avec l'ouvrier");

// 6 bis. Planning du mois : un chantier s'y inscrit sans ouvrier ; pas de doublon ; réservé aux comptes autorisés
const siteP = { id: crypto.randomUUID(), name: "Chantier planifié", client: null, typeId: ref.types[0].id, active: true };
const wP = { id: crypto.randomUUID(), name: "Ouvrier planifié", role: null, fixedDay: 0, fixedMonth: 0, active: true };
await store.upsert("sites", siteP); await store.upsert("workers", wP);
const p1 = { id: crypto.randomUUID(), month: "2027-03-01", siteId: siteP.id, workerId: null };
await store.upsert("plan", p1);
await store.upsert("plan", { id: crypto.randomUUID(), month: "2027-03-01", siteId: siteP.id, workerId: wP.id });
const march = async () => (await store.loadRange("2027-03-01", "2027-03-31")).plan;
assert.equal((await march()).length, 2);
assert.deepEqual((await march()).find((p) => p.id === p1.id), p1);
assert.equal((await store.loadRange("2027-04-01", "2027-04-30")).plan.length, 0);
await store.upsert("plan", { id: crypto.randomUUID(), month: "2027-03-01", siteId: siteP.id, workerId: null });   // déjà inscrit : sans effet
assert.equal((await march()).length, 2);
await assert.rejects(store.upsert("plan", { id: crypto.randomUUID(), month: "2027-03-01", siteId: null, workerId: null }), /check/i);
await as("intrus@exemple.be");
assert.equal((await march()).length, 0);
await assert.rejects(store.upsert("plan", { id: crypto.randomUUID(), month: "2027-06-01", siteId: siteP.id, workerId: null }), /Accès refusé/);
await as("autorise@exemple.be");
await store.remove("plan", p1);
assert.equal((await march()).length, 1);
await store.remove("workers", wP);
assert.equal((await march()).length, 0);
await store.upsert("plan", p1);
await store.remove("sites", siteP);
assert.equal((await march()).length, 0);
ok("planning : chantier sans ouvrier, doublon sans effet, comptes non autorisés écartés, lignes parties avec le lieu ou l'ouvrier");

// 7. Plus de 1000 lignes : la lecture par pages ne perd rien
await db.exec("reset role");
await db.query(`insert into public.entries (work_date, worker_id, site_id, hours)
  select d::date, $1, $2, 1 from generate_series('2030-01-01'::date, '2030-01-01'::date + 2499, '1 day') d`, [src.workers[1].id, src.sites[1].id]);
await as("autorise@exemple.be");
const big = await store.loadRange("2030-01-01", "2039-12-31");
assert.equal(big.entries.length, 2500);
assert.equal(new Set(big.entries.map((e) => e.date)).size, 2500);
ok("2 500 lignes lues en entier, sans doublon");

// 8. Base pas encore mise à jour (table « plan » absente) : le planning reste sur l'appareil, puis est versé dans la base
await db.exec("reset role; drop table public.plan");
await as("autorise@exemple.be");
const sansTable = await store.loadRange("2026-12-01", "2026-12-31");
assert.equal(store.planLocal, true);
assert.equal(sansTable.plan.length, 0);
assert.ok(sansTable.entries.length > 30);   // le reste se charge normalement
const p8 = { id: crypto.randomUUID(), month: "2026-12-01", siteId: src.sites[0].id, workerId: null };
await store.upsert("plan", p8);
const p9 = { id: crypto.randomUUID(), month: "2026-12-01", siteId: src.sites[1].id, workerId: src.workers[1].id };
const autre = new SupaStore(fakeClient());   // un écran qui écrit avant d'avoir lu
await autre.upsert("plan", p9);
assert.equal(autre.planLocal, true);
assert.deepEqual((await store.loadRange("2026-12-01", "2026-12-31")).plan.map((p) => p.id).sort(), [p8.id, p9.id].sort());
await store.remove("plan", p9);
assert.deepEqual((await store.loadRange("2026-12-01", "2026-12-31")).plan, [p8]);
assert.ok(mem.has("pointage-planning-local"));
await db.exec("reset role"); await db.exec(schema);   // la mise à jour de la base arrive
await as("autorise@exemple.be");
const avecTable = await store.loadRange("2026-12-01", "2026-12-31");
assert.equal(store.planLocal, false);
assert.deepEqual(avecTable.plan, [p8]);
assert.ok(!mem.has("pointage-planning-local"));
assert.equal((await db.query("select count(*)::int as n from public.plan")).rows[0].n, 1);
ok("table plan absente : planning gardé sur l'appareil, puis versé dans la base dès qu'elle existe");

console.log(`\n${n} groupes de vérifications réussis`);
