import puppeteer from "puppeteer-core";
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";

const PORT = 8765, URL0 = `http://127.0.0.1:${PORT}/`;
const server = spawn("node", [new URL("serve.mjs", import.meta.url).pathname, new URL("..", import.meta.url).pathname, String(PORT)], { stdio: "pipe" });
process.on("exit", () => server.kill());
await new Promise((ok, ko) => { server.stdout.once("data", ok); server.stderr.once("data", (d) => ko(new Error("serveur de test : " + d))); });
mkdirSync(new URL("shots", import.meta.url).pathname, { recursive: true });

const browser = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", headless: "new", args: ["--no-sandbox", "--disable-gpu", "--lang=fr-BE"] });
const page = await browser.newPage();
await page.setViewport({ width: 1500, height: 950 });
await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: process.env.THEME || "light" }]);
const problems = [];
page.on("pageerror", (e) => problems.push("pageerror: " + e.message));
page.on("console", (m) => { if (m.type() === "error" && !/fonts\.g|ERR_|Failed to load resource/.test(m.text())) problems.push("console: " + m.text()); });

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { if (cond) pass++; else { fail++; console.log("ÉCHEC", name, extra); } };
const text = (sel) => page.$eval(sel, (el) => el.textContent.replace(/[  ]/g, " ").trim());
const eur = (n) => new Intl.NumberFormat("fr-BE", { style: "currency", currency: "EUR" }).format(n).replace(/[  ]/g, " ");
const shot = (name) => page.screenshot({ path: new URL(`shots/${name}.png`, import.meta.url).pathname });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const settle = async () => { await page.evaluate(() => window.pointage.queue); await sleep(60); };
const leaks = (pg) => pg.evaluate(() => {
  const bad = [], walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n.textContent.trim();
    if (n.parentElement.closest("script, style, textarea")) continue;
    if (/^(null|undefined|false|true|NaN)$/.test(t) || /\[object |(€|h)(null|undefined)|NaN/.test(t)) bad.push(t.slice(0, 60));
  }
  return bad;
});
const noLeak = async (name, pg = page) => { const bad = await leaks(pg); check("pas de texte parasite : " + name, bad.length === 0, JSON.stringify(bad)); };

await page.evaluateOnNewDocument(() => {
  let kept = []; try { kept = JSON.parse(sessionStorage.getItem("__i18n") || "[]"); } catch (e) { /* ignoré */ }
  window.__i18nCollect = new Set(kept);
  addEventListener("pagehide", () => { try { sessionStorage.setItem("__i18n", JSON.stringify([...window.__i18nCollect])); } catch (e) { /* ignoré */ } });
});
// La démo se teste toujours avec une configuration vide, même si js/config.js pointe vers la vraie base.
await page.setRequestInterception(true);
page.on("request", (req) => (req.url().endsWith("/js/config.js")
  ? req.respond({ contentType: "text/javascript", body: 'window.POINTAGE_CONFIG = { supabaseUrl: "", supabaseKey: "" };' }) : req.continue()));
await page.goto(URL0, { waitUntil: "networkidle2" });
await page.waitForSelector("#cal, .empty");
// Mois de référence fixe : décembre 2026, avec le jeu d'exemple.
await page.evaluate(async () => { const a = window.pointage; a.store.seedExample(2026, 12); a.today = "2026-12-07"; a.day = "2026-12-07"; await a.loadRef(); await a.setMonth(2026, 12); });
await page.waitForSelector("#cal");
check("bandeau démo", (await text("#demo-bar")).startsWith("Mode démo"));
check("mois affiché", (await text("#month-label")) === "Décembre 2026", await text("#month-label"));

// --- 1. Totaux du calendrier, vérifiés contre un calcul indépendant à la main
// Ouvrier exemple 1 : 7 j × 8 h × 45 = 2520 ; 3/12 : 4×45 + 4×38 = 332 ; 9/12 : 4×45 + 4×50 (spécial) = 380 ; 2 samedis × 5 h × 60 = 600
// main-d'œuvre 3832 ; 11 jours × 15 € = 165 ; remboursement 62,40 → 4059,40
const w1 = await page.evaluate(() => { const a = window.pointage; const id = a.ref.workers.find((w) => w.name === "Ouvrier exemple 1").id; const s = a.summary.workers.get(id);
  return { id, labour: s.labour, hours: s.hoursTotal, days: s.days.size, fixed: s.fixed, refund: s.refund, total: s.total }; });
check("ex1 heures", w1.hours === 82, JSON.stringify(w1));
check("ex1 main-d'œuvre", w1.labour === 3832, JSON.stringify(w1));
check("ex1 jours", w1.days === 11);
check("ex1 frais fixes", w1.fixed === 165);
check("ex1 remboursement", w1.refund === 62.4);
check("ex1 total", w1.total === 4059.4, String(w1.total));
// Ouvrier exemple 2 : jours ouvrés 1,2,3,4,7,8,9,10,11 = 9 j × 8 h × 42 = 3024 ; forfait mensuel 150 → 3174
const w2 = await page.evaluate(() => { const a = window.pointage; const id = a.ref.workers.find((w) => w.name === "Ouvrier exemple 2").id; const s = a.summary.workers.get(id); return { labour: s.labour, fixed: s.fixed, total: s.total }; });
check("ex2 total", w2.labour === 3024 && w2.fixed === 150 && w2.total === 3174, JSON.stringify(w2));
// ex3 : 9 j × 8 × 48 = 3456, pas de fixe ; ex4 : 9 j × 7,5 × 32 = 2160 + 9 × 10 = 90 → 2250
const tot = await page.evaluate(() => window.pointage.summary.totals);
const expectDue = 4059.4 + 3174 + 3456 + 2250;
check("total dû", Math.abs(tot.due - expectDue) < 0.005, `${tot.due} vs ${expectDue}`);
check("kpi total dû", (await text("#kpi-due")) === eur(expectDue), await text("#kpi-due"));
check("kpi heures", (await text("#kpi-hours")) === "293,5 h", await text("#kpi-hours"));
check("pas d'alerte tarif", await page.$eval("#missing-alert", (el) => el.hidden));
const grand = await page.$eval("#cal tfoot tr td.amt", (el) => el.textContent.replace(/[  ]/g, " "));
check("pied de tableau = main-d'œuvre", grand === eur(tot.labour), grand);
await shot("01-calendrier"); await noLeak("calendrier");

// --- 1 bis. Paie : ce que l'on paie aux ouvriers, calculé à la main sur le jeu d'exemple
// ex1 : chantier semaine 7 × 8 + 4 + 8 = 68 h × 28 = 1904 ; usine 4 h × 25 = 100 ; 2 samedis × 5 h × 35 = 350 → salaire 2354 ; + 62,40 remboursés = 2416,40
// ex2 : 72 h × 26 = 1872 ; ex3 : 72 h × 30 = 2160 ; ex4 : 67,5 h × 20 = 1350 → salaires 7736 ; à payer 7798,40 ; marge 12 939,40 − 7798,40 = 5141
const payW1 = await page.evaluate((id) => { const s = window.pointage.summary.workers.get(id); return { pay: s.pay, payTotal: s.payTotal, margin: s.margin, missing: s.payMissing }; }, w1.id);
check("paie ex1 : salaire, total à payer, marge", payW1.pay === 2354 && payW1.payTotal === 2416.4 && payW1.margin === 1643 && payW1.missing === 0, JSON.stringify(payW1));
check("kpi : total à facturer, à payer, marge", (await text("#kpi-due")) === eur(expectDue) && (await text("#kpi-pay")) === eur(7798.4) && (await text("#kpi-margin")) === eur(5141)
  && (await page.$eval("#kpi-due", (el) => el.parentElement.querySelector(".kpi-label").textContent)) === "Total à facturer", `${await text("#kpi-pay")} / ${await text("#kpi-margin")}`);
check("pas d'alerte tarif payé", (await page.$eval("#pay-alert", (el) => el.hidden)) && (await text("#kpi-pay-sub")) === "");
// d'où vient la marge : un clic sur la tuile ouvre le calcul du mois
// facturé : main-d'œuvre 12 472 + frais fixes 405 + remboursements 62,40 ; payé : salaires 7736 + 62,40 ; marge 5141
// par lieu, frais fixes répartis au prorata des heures de chaque ouvrier : ex1 165 € sur 82 h → Alpha 74 h = 148,90, Beta 4 h = 8,05, Usine 4 h = 8,05 ;
// ex2 150 € sur Alpha seul ; ex4 90 € sur Beta seul. Alpha : 6504 + 298,90 − (64 h × 28 + 10 h × 35 + 72 h × 26 = 4014) = 2788,90 ;
// Beta : 5816 + 98,05 − 3622 = 2292,05 ; Usine : 152 + 8,05 − 100 = 60,05 ; total 5141, plus rien « non réparti »
const alphaId = await page.evaluate(() => window.pointage.ref.sites.find((x) => x.name.startsWith("Chantier Alpha")).id);
await page.click("#kpi-margin-tile"); await page.waitForSelector("#margin-dialog");
// la fenêtre s'ouvre en haut, titre visible (le focus sur « Fermer », en pied, ne doit pas la faire défiler)
const opened = await page.evaluate(() => ({ scroll: document.querySelector(".modal-back").scrollTop, top: document.querySelector("#margin-dialog .modal-head").getBoundingClientRect().top }));
check("marge : la fenêtre s'ouvre en haut, titre visible", opened.scroll === 0 && opened.top >= 0, JSON.stringify(opened));
const calcAll = await text("#margin-calc");
check("marge : le calcul du mois", (await text("#margin-total")) === eur(5141) && calcAll.includes("+ " + eur(12472)) && calcAll.includes("+ " + eur(405)) && calcAll.includes("− " + eur(7736))
  && calcAll.includes("− " + eur(62.4)) && calcAll.includes(eur(12939.4)) && calcAll.includes(eur(7798.4)), calcAll);
const firstWorker = await text("#margin-workers tbody tr");
check("marge : par ouvrier, le plus rentable d'abord, avec la marge par heure", firstWorker.includes("Ouvrier exemple 1") && firstWorker.includes(eur(1643)) && firstWorker.includes(eur(20.04))
  && (await text("#margin-workers tbody tr:last-child")).includes(eur(900)), firstWorker);
const alphaRow = await text(`#margin-sites tr[data-id="${alphaId}"]`);
check("marge : par lieu, frais fixes répartis au prorata des heures", alphaRow.includes(eur(6802.9)) && alphaRow.includes(eur(298.9)) && alphaRow.includes(eur(2788.9))
  && (await text("#margin-sites")).includes(eur(2292.05)) && (await text("#margin-sites")).includes(eur(60.05)) && (await page.$("#margin-unallocated-fixed")) === null
  && (await page.$("#margin-unallocated-topup")) === null && (await text("#margin-sites-total")) === eur(5141), await text("#margin-sites"));
const fixedBySite = await page.evaluate(() => { const a = window.pointage; let t = 0; for (const s of a.summary.sites.values()) t += s.fixed; return [Math.round(t * 100) / 100, a.summary.totals.fixed, a.summary.totals.fixedUnallocated]; });
check("frais fixes : la somme des parts des lieux = le total (405 €)", fixedBySite[0] === 405 && fixedBySite[1] === 405 && fixedBySite[2] === 0, JSON.stringify(fixedBySite));
await shot("01e-marge"); await noLeak("marge du mois");
// détail d'un ouvrier : 3832 + 165 de forfaits + 62,40 − 2354 − 62,40 = 1643 ; Alpha 3480 + 148,90 − 2142 = 1486,90, Beta 200 + 8,05 − 112 = 96,05, Usine 152 + 8,05 − 100 = 60,05
await page.evaluate(() => { document.querySelector(".modal-back").scrollTop = 300; });
await page.click(`#margin-workers tr[data-id="${w1.id}"]`); await sleep(120);
check("marge : le détail d'un ouvrier s'affiche depuis le haut", (await page.evaluate(() => document.querySelector(".modal-back").scrollTop)) === 0);
const calcOne = await text("#margin-calc");
check("marge : détail d'un ouvrier", (await text("#margin-total")) === eur(1643) && calcOne.includes("+ " + eur(3832)) && calcOne.includes("+ " + eur(165)) && calcOne.includes("− " + eur(2354))
  && (await text("#margin-sites")).includes(eur(1486.9)) && (await text("#margin-sites")).includes(eur(96.05)) && (await text("#margin-sites")).includes(eur(60.05)) && (await text("#margin-sites-total")) === eur(1643), calcOne);
await shot("01f-marge-ouvrier"); await noLeak("marge d'un ouvrier");
await page.click("#margin-back"); await sleep(100);
check("marge : retour au mois entier", (await text("#margin-total")) === eur(5141) && (await page.$("#margin-workers")) !== null);
await page.click("#margin-close"); await sleep(100);
check("marge : fenêtre fermée", (await page.$("#margin-dialog")) === null);
await page.click("#tab-paie"); await page.waitForSelector("#pay-table");
check("paie : totaux", (await text("#pay-salary")) === eur(7736) && (await text("#pay-total")) === eur(7798.4) && (await text("#pay-billed")) === eur(expectDue) && (await text("#pay-margin")) === eur(5141),
  `${await text("#pay-salary")} / ${await text("#pay-total")} / ${await text("#pay-margin")}`);
const payRow = await text(`#pay-table tr[data-id="${w1.id}"]`);
check("paie : ligne de l'ouvrier 1", payRow.includes(eur(2354)) && payRow.includes(eur(2416.4)) && payRow.includes(eur(4059.4)) && payRow.includes(eur(1643)), payRow);
check("paie : aucun tarif payé manquant", (await page.$("#pay-missing")) === null);
// un clic sur la marge d'un ouvrier ouvre son explication, sans quitter la liste
await page.click(`#pay-table tr[data-id="${w1.id}"] .margin-link`); await page.waitForSelector("#margin-dialog");
check("paie : clic sur la marge d'un ouvrier", (await text("#margin-total")) === eur(1643) && (await page.$("#margin-back")) !== null && (await page.$("#pay-statement")) === null);
await page.click("#margin-close"); await sleep(100);
await page.click("#pay-margin-tile"); await page.waitForSelector("#margin-dialog");
check("paie : clic sur la marge du mois", (await text("#margin-total")) === eur(5141));
await page.keyboard.press("Escape"); await sleep(100);
await shot("01b-paie"); await noLeak("paie");
await page.click(`#pay-table tr[data-id="${w1.id}"]`); await page.waitForSelector("#pay-statement");
const paySheet = await text("#pay-statement");
check("paie : détail de l'ouvrier 1", (await text("#pay-worker-total")) === eur(2416.4) && paySheet.includes(eur(28)) && paySheet.includes(eur(35)) && paySheet.includes(eur(2354)), await text("#pay-worker-total"));
check("paie : la feuille de l'ouvrier ne montre rien de ce qui est facturé", !paySheet.includes(eur(45)) && !paySheet.includes(eur(4059.4)) && !paySheet.includes(eur(1643))
  && (await text("#pay-margin-line")).includes(eur(4059.4)) && (await page.$eval("#pay-margin-line", (el) => el.classList.contains("no-print"))));
await shot("01c-paie-ouvrier"); await noLeak("paie d'un ouvrier");
// fixe mensuel garanti : le travail à l'heure de l'ouvrier 1 vaut 2354. Fixe de 3000 → il touche 3000 ; fixe de 2000 → 2354, dont 354 de dépassement
const setFixed = async (v) => { await page.evaluate(async (id, value) => { const a = window.pointage; await a.saveRef("workers", { ...a.ctx.workers.get(id), payFixedMonth: value }); a.render(); }, w1.id, v); await settle(); await sleep(100); };
await setFixed(3000);
check("paie : fixe au-dessus du travail à l'heure", (await text("#pay-worker-salary")) === eur(3000) && (await text("#pay-worker-total")) === eur(3062.4) && (await text("#pay-worker-fixed")) === "fixe " + eur(3000)
  && (await text("#pay-hourly-row")).includes(eur(2354)) && (await text("#pay-fixed-row")).includes(eur(3000)) && (await page.$("#pay-extra-row")) === null, `${await text("#pay-worker-salary")} / ${await text("#pay-worker-fixed")}`);
// la marge avec un fixe : 4059,40 − (3000 + 62,40) = 997 ; le complément de 646 pour atteindre le fixe n'est rattaché à aucun lieu
await page.click("#pay-margin-one"); await page.waitForSelector("#margin-dialog");
check("marge : ouvrier au fixe", (await text("#margin-total")) === eur(997) && (await text("#margin-calc")).includes("− " + eur(3000)) && (await text("#margin-calc")).includes(eur(2354))
  && (await text("#margin-sites")).includes(eur(-646)) && (await text("#margin-sites-total")) === eur(997), await text("#margin-calc"));
await noLeak("marge avec fixe"); await page.click("#margin-close"); await sleep(100);
await setFixed(2000);
check("paie : travail à l'heure au-dessus du fixe, différence payée en plus", (await text("#pay-worker-salary")) === eur(2354) && (await text("#pay-worker-total")) === eur(2416.4)
  && (await text("#pay-extra-row")).includes(eur(354)) && (await text("#pay-worker-fixed")).includes(eur(354)), `${await text("#pay-worker-salary")} / ${await text("#pay-worker-fixed")}`);
await shot("01d-paie-fixe"); await noLeak("paie avec fixe");
await page.click("#pay-back"); await page.waitForSelector("#pay-table");
check("paie : ouvrier au fixe repéré dans la liste", (await text(`#pay-table tr[data-id="${w1.id}"] th`)).includes("Fixe"));
await page.click(`#pay-table tr[data-id="${w1.id}"]`); await page.waitForSelector("#pay-statement");
await setFixed(0);
check("paie : sans fixe, retour au paiement à l'heure", (await text("#pay-worker-salary")) === eur(2354) && (await page.$("#pay-fixed-row")) === null && (await page.$("#pay-worker-fixed")) === null);
await page.click("#pay-back"); await page.waitForSelector("#pay-table");
await page.click("#tab-calendrier"); await page.waitForSelector("#cal");

// --- 2. Saisie dans une case : ex4 sur Beta le 14/12 (lundi), 7h30 → 7,5 h × 32 = 240
const ids = await page.evaluate(() => { const a = window.pointage; const f = (l, n) => l.find((x) => x.name.startsWith(n)).id;
  return { w1: f(a.ref.workers, "Ouvrier exemple 1"), w4: f(a.ref.workers, "Ouvrier exemple 4"), alpha: f(a.ref.sites, "Chantier Alpha"), beta: f(a.ref.sites, "Chantier Beta"), usine: f(a.ref.sites, "Usine") }; });
const cell = `#c-${ids.beta}-${ids.w4}-14`;
await page.click(cell);
await page.keyboard.type("7h30");
await page.keyboard.press("Enter");
await settle();
check("case reformatée", (await page.$eval(cell, (el) => el.value)) === "7,5", await page.$eval(cell, (el) => el.value));
const after = await page.evaluate(() => window.pointage.summary.totals);
check("total après saisie", Math.abs(after.due - (expectDue + 240 + 10)) < 0.005, String(after.due));
check("kpi mis à jour", (await text("#kpi-due")) === eur(expectDue + 250), await text("#kpi-due"));
check("état enregistré", (await text("#save-state")) === "Enregistré");
const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("pointage-demo-v1")).entries.filter((e) => e.date === "2026-12-14").length);
check("persisté", stored === 1);
// saisie invalide refusée
await page.click(cell); await page.keyboard.type("abc"); await page.keyboard.press("Tab"); await settle();
check("saisie invalide annulée", (await page.$eval(cell, (el) => el.value)) === "7,5");
// plus de 24 h refusé : ex1 a déjà 8 h le 1/12 sur Alpha → 17 h sur l'usine impossible ; on ajoute la ligne usine d'abord (elle existe déjà)
const cellU = `#c-${ids.usine}-${ids.w1}-1`;
await page.click(cellU); await page.keyboard.type("17"); await page.keyboard.press("Tab"); await settle();
check("plus de 24 h refusé", (await page.$eval(cellU, (el) => el.value)) === "");
// effacement
await page.click(cell); await page.keyboard.press("Backspace"); await page.keyboard.press("Tab"); await settle();
check("effacement", Math.abs((await page.evaluate(() => window.pointage.summary.totals.due)) - expectDue) < 0.005);
// navigation clavier : flèche bas
await page.click(`#c-${ids.alpha}-${ids.w1}-1`); await page.keyboard.press("ArrowDown");
const focused = await page.evaluate(() => document.activeElement.id);
check("flèche bas", focused.endsWith("-1") && focused !== `c-${ids.alpha}-${ids.w1}-1`, focused);

// --- 3. Regroupement par ouvrier : mêmes totaux
await page.click("#group-worker"); await page.waitForSelector("#cal");
check("par ouvrier : total", (await page.$eval("#cal tfoot tr td.amt", (el) => el.textContent.replace(/[  ]/g, " "))) === eur(tot.labour));
const groupsN = await page.$$eval("#cal tr.group", (l) => l.length);
check("par ouvrier : 4 groupes", groupsN === 4, String(groupsN));
await shot("02-calendrier-par-ouvrier");
await page.click("#group-site");

// --- 4. Nouvel ouvrier : sa fiche s'ouvre aussitôt ; on y règle frais fixes, tarifs et tarifs spéciaux
await page.click("#tab-parametres"); await page.waitForSelector("#new-worker");
await page.type("#new-w-name", "Ouvrier sans tarif"); await page.click("#new-w-submit");
await page.waitForSelector("#worker-sheet");
check("fiche ouverte à la création", (await text("#worker-sheet .modal-head h2")) === "Ouvrier sans tarif");
await page.click("#ws-fd"); await page.keyboard.type("12,5"); await page.keyboard.press("Tab"); await settle();
// Échap pendant une saisie : le champ est enregistré avant la fermeture
await page.click("#ws-role"); await page.keyboard.type("Monteur"); await page.keyboard.press("Escape"); await settle(); await sleep(150);
check("fiche fermée par Échap", !(await page.$("#worker-sheet")));
const w5 = await page.evaluate(() => { const w = window.pointage.ref.workers.find((x) => x.name === "Ouvrier sans tarif"); return w && { id: w.id, fd: w.fixedDay, role: w.role }; });
check("ouvrier créé, saisie en cours gardée", w5 && w5.fd === 12.5 && w5.role === "Monteur", JSON.stringify(w5));
check("liste : tarifs à renseigner", (await page.$eval(`#workers-table tr[data-id="${w5.id}"]`, (el) => el.textContent)).includes("Tarifs à renseigner"));
await shot("03-parametres-ouvriers"); await noLeak("paramètres ouvriers");
await page.click("#tab-jour"); await page.waitForSelector("#day-add");
check("fiche du 7/12", (await text(".toolbar h1")).toLowerCase() === "lundi 7 décembre 2026", await text(".toolbar h1"));
await page.select("#add-worker", w5.id); await page.select("#add-site", ids.alpha); await page.type("#add-hours", "6"); await page.type("#add-note", "Essai");
await page.click("#add-submit"); await settle();
check("ligne ajoutée", await page.evaluate((id) => window.pointage.entries.some((e) => e.workerId === id && e.date === "2026-12-07" && e.hours === 6 && e.note === "Essai"), w5.id));
check("alerte tarif (jour)", (await page.$$(".alert.warn")).length === 1);
check("nom cliquable (jour)", (await page.$$(`#day-table button.name-link[data-worker="${w5.id}"]`)).length === 1);
await shot("04-jour"); await noLeak("jour");
await page.click("#tab-calendrier"); await page.waitForSelector("#cal");
check("alerte tarif (calendrier)", !(await page.$eval("#missing-alert", (el) => el.hidden)));
check("case signalée", await page.$eval(`#c-${ids.alpha}-${w5.id}-7`, (el) => el.classList.contains("warn")));
// clic sur le nom dans le calendrier → fiche, curseur sur le premier tarif vide ; 6 h × 40 = 240 + 12,5 de fixe
const typeCh = await page.evaluate(() => window.pointage.ref.types.find((t) => t.name === "Chantier").id);
await page.click(`#cal button.name-link[data-worker="${w5.id}"]`); await page.waitForSelector("#worker-sheet");
check("curseur sur le premier tarif vide", (await page.evaluate(() => document.activeElement.id)) === `ws-r-${typeCh}-weekday`, await page.evaluate(() => document.activeElement.id));
await page.keyboard.type("40"); await page.keyboard.press("Tab"); await settle();
check("total dans la fiche", (await text("#ws-total")) === "total à facturer " + eur(252.5), await text("#ws-total"));
// ce que je paie à l'ouvrier : rien tant que la ligne est vide (signalé), puis 6 h × 25 = 150 ; marge 252,50 − 150 = 102,50
check("fiche : tarif payé manquant signalé", (await page.$("#ws-pay-missing")) !== null && (await text("#ws-pay")).includes(eur(0)), await text("#ws-pay"));
await page.click(`#ws-p-${typeCh}-weekday`); await page.keyboard.type("25"); await page.keyboard.press("Tab"); await settle();
check("fiche : à payer et marge", (await text("#ws-pay")).includes(eur(150)) && (await text("#ws-pay")).includes(eur(102.5)) && (await page.$("#ws-pay-missing")) === null
  && (await text("#ws-total")) === "total à facturer " + eur(252.5), await text("#ws-pay"));
// la marge de la fiche est cliquable : l'explication s'ouvre par-dessus, la fiche reste ouverte
await page.click("#ws-margin"); await page.waitForSelector("#margin-dialog");
check("fiche : clic sur la marge", (await text("#margin-total")) === eur(102.5) && (await text("#margin-calc")).includes("− " + eur(150)));
await page.click("#margin-close"); await sleep(100);
check("fiche toujours ouverte après l'explication de la marge", (await page.$("#worker-sheet")) !== null && (await page.$("#margin-dialog")) === null);
// fixe par mois dans la fiche : 6 h × 25 = 150 à l'heure. Fixe de 400 → payé 400 (marge 252,50 − 400) ; fixe de 100 → payé 150
await page.click("#ws-pf"); await page.keyboard.type("400"); await page.keyboard.press("Tab"); await settle();
const fx1 = await page.evaluate((id) => { const s = window.pointage.summary.workers.get(id); return { pay: s.pay, extra: s.payExtra, margin: s.margin, missing: s.payMissing }; }, w5.id);
check("fiche : fixe mensuel au-dessus du travail à l'heure", fx1.pay === 400 && fx1.extra === 0 && fx1.margin === -147.5 && (await text("#ws-pay")).includes(eur(400)), JSON.stringify(fx1));
await page.$eval("#ws-pf", (el) => { el.value = "100"; el.dispatchEvent(new Event("change", { bubbles: true })); }); await settle();
const fx2 = await page.evaluate((id) => { const s = window.pointage.summary.workers.get(id); return { pay: s.pay, extra: s.payExtra }; }, w5.id);
check("fiche : fixe en dessous, la différence est payée en plus", fx2.pay === 150 && fx2.extra === 50 && (await text("#ws-pay")).includes(eur(150)), JSON.stringify(fx2));
await page.$eval("#ws-pf", (el) => { el.value = ""; el.dispatchEvent(new Event("change", { bubbles: true })); }); await settle();
check("fiche : fixe retiré", (await page.evaluate((id) => window.pointage.ctx.workers.get(id).payFixedMonth, w5.id)) === 0 && (await text("#ws-pay")).includes(eur(150)));
await page.click("#ws-pfill"); await settle(); await sleep(100);
const pay5 = await page.evaluate((k) => window.pointage.ctx.payRates.get(k), `${w5.id}|${typeCh}`);
check("fiche : tarif payé recopié sur samedi, dimanche et férié", pay5.weekday === 25 && pay5.saturday === 25 && pay5.sunday === 25 && pay5.holiday === 25
  && (await page.evaluate((k) => window.pointage.ctx.rates.get(k).saturday, `${w5.id}|${typeCh}`)) === null, JSON.stringify(pay5));
// tous les lieux sont listés ; le tarif de base est rappelé en gris ; tarif propre sur Alpha : 6 h × 42 = 252
check("fiche : tous les lieux listés", (await page.$$("#ws-sites tbody tr")).length === 3);
check("fiche : tarif de base rappelé", (await page.$eval(`#ws-sr-${ids.alpha}-weekday`, (el) => el.placeholder)) === "40" && (await page.$eval(`#ws-sr-${ids.usine}-weekday`, (el) => el.placeholder)) === "–");
await page.type(`#ws-sr-${ids.alpha}-weekday`, "42"); await page.keyboard.press("Tab"); await settle();
check("tarif par lieu appliqué", (await text("#ws-total")) === "total à facturer " + eur(264.5), await text("#ws-total"));
check("repère tarif propre", !(await page.$eval(`#ws-sites tr[data-site="${ids.alpha}"] .chip.own`, (el) => el.hidden)) && (await page.$eval(`#ws-sites tr[data-site="${ids.beta}"] .chip.own`, (el) => el.hidden)));
await shot("05-fiche-ouvrier"); await noLeak("fiche ouvrier");
await page.click(`#ws-sites tr[data-site="${ids.alpha}"] button.icon-btn`); await settle(); await sleep(100);
check("retour au tarif de base", (await text("#ws-total")) === "total à facturer " + eur(252.5) && (await page.evaluate((k) => window.pointage.ctx.siteRates.has(k), `${w5.id}|${ids.alpha}`)) === false, await text("#ws-total"));
// commission : 10 % du total à facturer (240 + 12,50) = 25,25 ; puis 10 % de la seule main-d'œuvre (240) = 24
await page.click("#ws-cp"); await page.keyboard.type("10"); await page.keyboard.press("Tab"); await settle();
check("commission sur le total à facturer", (await text("#ws-total")) === "total à facturer " + eur(277.75), await text("#ws-total"));
await page.select("#ws-cb", "labour"); await settle();
check("commission sur la main-d'œuvre seule", (await text("#ws-total")) === "total à facturer " + eur(276.5), await text("#ws-total"));
// commission sur un montant indiqué à la main pour le mois : rien tant qu'il manque, puis 10 % de 1 000 = 100
check("montant à indiquer : champ masqué tant que la base est automatique", await page.$eval("#ws-ca-field", (el) => el.hidden));
await page.select("#ws-cb", "custom"); await settle();
check("montant à indiquer : champ affiché, pas de commission, signalé", !(await page.$eval("#ws-ca-field", (el) => el.hidden))
  && (await text("#ws-total")) === "total à facturer " + eur(252.5) && (await page.$("#ws-commission-missing")) !== null, await text("#ws-total"));
await page.click("#ws-ca"); await page.keyboard.type("1000"); await page.keyboard.press("Tab"); await settle();
check("commission sur le montant indiqué", (await text("#ws-total")) === "total à facturer " + eur(352.5) && (await page.$("#ws-commission-missing")) === null
  && (await page.evaluate((id) => { const b = window.pointage.bases.find((x) => x.workerId === id); return b && b.month === "2026-12-01" && b.amount === 1000; }, w5.id)), await text("#ws-total"));
await shot("05c-fiche-commission-montant"); await noLeak("fiche avec montant de commission");
await page.$eval("#ws-ca", (el) => { el.value = ""; el.dispatchEvent(new Event("change", { bubbles: true })); }); await settle();
check("montant retiré : plus de commission", (await text("#ws-total")) === "total à facturer " + eur(252.5) && (await page.evaluate((id) => !window.pointage.bases.some((x) => x.workerId === id), w5.id)));
await page.select("#ws-cb", "labour"); await settle();
await page.$eval("#ws-cp", (el) => { el.value = "150"; el.dispatchEvent(new Event("change", { bubbles: true })); }); await settle();
check("commission au-delà de 100 % refusée", (await page.$eval("#ws-cp", (el) => el.value)) === "10" && (await page.evaluate((id) => window.pointage.ctx.workers.get(id).commissionPct, w5.id)) === 10);
await shot("05b-fiche-commission"); await noLeak("fiche avec commission");
await page.$eval("#ws-cp", (el) => { el.value = ""; el.dispatchEvent(new Event("change", { bubbles: true })); }); await settle();
check("commission retirée dans la fiche", (await text("#ws-total")) === "total à facturer " + eur(252.5), await text("#ws-total"));
await page.click("#ws-close"); await sleep(200);
check("calendrier rafraîchi après la fiche", await page.$eval("#missing-alert", (el) => el.hidden));
check("case plus signalée", !(await page.$eval(`#c-${ids.alpha}-${w5.id}-7`, (el) => el.classList.contains("warn"))));
const s5 = await page.evaluate((id) => { const s = window.pointage.summary.workers.get(id); return { labour: s.labour, fixed: s.fixed, total: s.total, missing: s.missing }; }, w5.id);
check("tarif appliqué", s5.labour === 240 && s5.fixed === 12.5 && s5.total === 252.5 && s5.missing === 0, JSON.stringify(s5));
// fiche d'un lieu depuis le calendrier : tarifs des ouvriers sur ce chantier
await page.click(`#cal tr.group button.name-link[data-site="${ids.beta}"]`); await page.waitForSelector("#site-sheet");
const w3 = await page.evaluate(() => window.pointage.ref.workers.find((w) => w.name === "Ouvrier exemple 3").id);
check("fiche lieu : ouvriers du chantier", (await page.$$("#ss-workers tbody tr")).length === 3, String((await page.$$("#ss-workers tbody tr")).length));
check("fiche lieu : tarif propre et tarif de base", (await page.$eval(`#ss-sr-${w1.id}-weekday`, (el) => el.value)) === "50" && (await page.$eval(`#ss-sr-${w3}-weekday`, (el) => el.placeholder)) === "48" && (await page.$eval(`#ss-sr-${w3}-saturday`, (el) => el.placeholder)) === "62");
await page.type(`#ss-sr-${w3}-weekday`, "52"); await page.keyboard.press("Tab"); await settle();
check("fiche lieu : 9 j × 8 h × 52 = 3744", (await page.evaluate((id) => window.pointage.summary.workers.get(id).labour, w3)) === 3744);
await shot("05c-fiche-lieu"); await noLeak("fiche lieu");
await page.click(`#ss-workers tr[data-worker="${w3}"] button.icon-btn`); await settle(); await sleep(100);
check("fiche lieu : retour au tarif de base", (await page.evaluate((id) => window.pointage.summary.workers.get(id).labour, w3)) === 3456);
await page.click("#ss-all"); await sleep(50);
check("fiche lieu : tous les ouvriers actifs", (await page.$$("#ss-workers tbody tr")).length === 5);
await page.click("#ss-close"); await sleep(150);
// créer un ouvrier directement depuis le calendrier : il arrive sur la ligne du lieu et sa fiche s'ouvre
await page.select("#add-" + ids.usine, "__nouveau__"); await page.waitForSelector("#new-worker-dialog");
await page.type("#nw-name", "Créé au calendrier"); await page.keyboard.press("Enter");
await page.waitForSelector("#worker-sheet");
const w6 = await page.evaluate(() => window.pointage.ref.workers.find((w) => w.name === "Créé au calendrier").id);
check("création depuis le calendrier : fiche ouverte", (await text("#worker-sheet .modal-head h2")) === "Créé au calendrier" && (await page.$("#new-worker-dialog")) === null);
await page.keyboard.type("30"); await page.keyboard.press("Tab"); await settle();
await page.click("#ws-close"); await sleep(200);
check("création depuis le calendrier : ligne ajoutée sur le lieu", (await page.$(`#c-${ids.usine}-${w6}-7`)) !== null && (await page.evaluate((k) => window.pointage.ctx.rates.get(k).weekday, `${w6}|${typeCh}`)) === 30);
check("création depuis le calendrier : curseur dans sa ligne", (await page.evaluate(() => document.activeElement.id)) === `c-${ids.usine}-${w6}-7`, await page.evaluate(() => document.activeElement.id));
// et un lieu, par le bouton
await page.click("#new-site-btn"); await page.waitForSelector("#new-site-dialog");
await page.type("#ns-name", "Chantier créé"); await page.click("#ns-submit"); await settle(); await sleep(150);
const s4 = await page.evaluate(() => window.pointage.ref.sites.find((x) => x.name === "Chantier créé").id);
check("nouveau lieu visible dans le calendrier", (await page.$("#add-" + s4)) !== null);
check("chantier créé : inscrit au planning du mois, sans ouvrier", (await page.$(`#cal tr.group[data-g="${s4}"]`)) !== null && (await page.$$(`#cal tr.row[data-g="${s4}"]`)).length === 0
  && (await page.evaluate((id) => window.pointage.plan.some((p) => p.siteId === id && p.workerId === null && p.month === "2026-12-01"), s4)));
await shot("05d-calendrier-apres-creations");
// vue par ouvrier : le nom du groupe ouvre aussi la fiche
await page.click("#group-worker"); await page.waitForSelector("#cal");
await page.click(`#cal tr.group button.name-link[data-worker="${w1.id}"]`); await page.waitForSelector("#worker-sheet");
check("fiche depuis la vue par ouvrier", (await page.$eval(`#ws-r-${typeCh}-weekday`, (el) => el.value)) === "45");
await page.click("#ws-close"); await sleep(100); await page.click("#group-site"); await page.waitForSelector("#cal");
// la matrice des tarifs reste là pour la saisie en masse
await page.click("#tab-parametres"); await page.click("#set-tarifs"); await page.waitForSelector("#rates-table");
check("matrice à jour", (await page.$eval(`#r-${w5.id}-${typeCh}-weekday`, (el) => el.value)) === "40");
await shot("05b-parametres-tarifs"); await noLeak("tarifs");
// même grille pour les tarifs payés aux ouvriers
await page.click("#rate-kind-pay"); await page.waitForSelector(`#p-${w5.id}-${typeCh}-weekday`);
check("matrice des tarifs payés", (await page.$eval(`#p-${w5.id}-${typeCh}-weekday`, (el) => el.value)) === "25" && (await page.$(`#r-${w5.id}-${typeCh}-weekday`)) === null && (await page.$("#special-table, #new-special")) === null);
await page.$eval(`#p-${w5.id}-${typeCh}-saturday`, (el) => { el.value = "31,5"; el.dispatchEvent(new Event("change", { bubbles: true })); }); await settle();
check("tarif payé modifié dans la matrice", (await page.evaluate((k) => window.pointage.ctx.payRates.get(k).saturday, `${w5.id}|${typeCh}`)) === 31.5);
await noLeak("tarifs payés");
await page.click("#rate-kind-bill"); await page.waitForSelector(`#r-${w5.id}-${typeCh}-weekday`);
await page.click("#fill-rates"); await page.waitForSelector("#confirm-ok"); await page.click("#confirm-ok"); await settle(); await sleep(200);
const r5 = await page.evaluate((k) => window.pointage.ctx.rates.get(k), `${w5.id}|${typeCh}`);
check("recopie semaine", r5.saturday === 40 && r5.sunday === 40 && r5.holiday === 40, JSON.stringify(r5));

// Paramètres > Lieux : liste cliquable, la création ouvre la fiche du lieu
await page.click("#set-lieux"); await page.waitForSelector("#new-site");
await page.type("#new-s-name", "Atelier test"); await page.click("#new-s-submit"); await page.waitForSelector("#site-sheet");
check("paramètres : fiche du lieu ouverte à la création", (await text("#site-sheet .modal-head h2")) === "Atelier test");
await noLeak("fiche lieu neuve");
await page.click("#ss-close"); await sleep(100);
await page.click(`#sites-table tr[data-id="${ids.beta}"]`); await page.waitForSelector("#site-sheet");
check("paramètres : clic sur un lieu", (await text("#site-sheet .modal-head h2")) === "Chantier Beta (exemple)");
await page.click("#ss-close"); await sleep(100);
await shot("05e-parametres-lieux");

// --- 5. Frais : remboursement à l'ouvrier 5
await page.click("#tab-frais"); await page.waitForSelector("#exp-form");
await page.select("#exp-worker", w5.id); await page.type("#exp-category", "Parking"); await page.type("#exp-description", "Ticket"); await page.type("#exp-amount", "18,50");
check("case remboursement cochée d'office", await page.$eval("#exp-reimburse", (el) => el.checked && !el.disabled));
await page.click("#exp-submit"); await settle();
const s5b = await page.evaluate((id) => window.pointage.summary.workers.get(id).total, w5.id);
check("remboursement compté", s5b === 271, String(s5b));
await shot("06-frais"); await noLeak("frais");

// --- 6. Relevés
await page.click("#tab-releves"); await page.waitForSelector("#st-workers");
const due = await text("#st-due");
check("relevé total", due === eur(expectDue + 271), due);
await shot("07-releves"); await noLeak("relevés");
await page.click(`#st-workers tr[data-id="${w1.id}"]`); await page.waitForSelector("#statement");
check("détail ouvrier 1", (await text("#st-worker-total")) === eur(4059.4), await text("#st-worker-total"));
check("mention tarif du lieu", (await page.$eval("#statement", (el) => el.textContent)).includes("tarif du lieu"));
// commission dans le relevé : 10 % du total à facturer (4 059,40) = 405,94
await page.click("#st-sheet"); await page.waitForSelector("#worker-sheet");
await page.click("#ws-cp"); await page.keyboard.type("10"); await page.keyboard.press("Tab"); await settle();
await page.click("#ws-close"); await sleep(250);
check("relevé : ligne de commission", (await text("#st-commission")).includes("10 %") && (await text("#st-commission")).includes(eur(405.94)) && (await text("#st-worker-total")) === eur(4465.34),
  (await page.$("#st-commission")) ? await text("#st-commission") : "ligne absente");
await noLeak("relevé avec commission"); await shot("08b-releve-commission");
// même relevé avec un montant indiqué : d'abord signalé, puis 10 % de 2 000 = 200
await page.click("#st-sheet"); await page.waitForSelector("#worker-sheet");
await page.select("#ws-cb", "custom"); await settle();
await page.click("#ws-close"); await sleep(250);
check("relevé : montant de commission à indiquer", (await text("#st-commission")).includes("Montant à indiquer") && (await text("#st-worker-total")) === eur(4059.4), await text("#st-commission"));
await page.click("#st-sheet"); await page.waitForSelector("#worker-sheet");
await page.click("#ws-ca"); await page.keyboard.type("2000"); await page.keyboard.press("Tab"); await settle();
await page.click("#ws-close"); await sleep(250);
check("relevé : commission sur le montant indiqué", (await text("#st-commission")).includes("montant indiqué") && (await text("#st-commission")).includes(eur(200)) && (await text("#st-worker-total")) === eur(4259.4), await text("#st-commission"));
await page.click("#st-sheet"); await page.waitForSelector("#worker-sheet");
await page.$eval("#ws-ca", (el) => { el.value = ""; el.dispatchEvent(new Event("change", { bubbles: true })); }); await settle();
await page.select("#ws-cb", "total"); await settle();
await page.click("#ws-close"); await sleep(250);
check("relevé : retour à la base automatique", (await text("#st-worker-total")) === eur(4465.34), await text("#st-worker-total"));
await page.click("#st-sheet"); await page.waitForSelector("#worker-sheet");
await page.$eval("#ws-cp", (el) => { el.value = ""; el.dispatchEvent(new Event("change", { bubbles: true })); }); await settle();
await page.click("#ws-close"); await sleep(250);
check("relevé : commission retirée", (await page.$("#st-commission")) === null && (await text("#st-worker-total")) === eur(4059.4), await text("#st-worker-total"));
await shot("08-releve-ouvrier"); await noLeak("relevé ouvrier");
await page.click("#st-back"); await page.click("#st-lieux"); await page.waitForSelector("#st-sites");
const siteTotal = await page.evaluate(() => { const a = window.pointage; let t = 0; for (const s of a.summary.sites.values()) t += s.total; return Math.round(t * 100) / 100; });
// coût des lieux = main-d'œuvre + frais fixes des ouvriers (répartis au prorata des heures) + frais liés à un lieu (62,40 + 250) ; le parking n'est lié à aucun lieu
const labourAll = await page.evaluate(() => { const t = window.pointage.summary.totals; return Math.round((t.labour + t.fixed - t.fixedUnallocated) * 100) / 100; });
check("coût des lieux", Math.abs(siteTotal - (labourAll + 312.4)) < 0.005, `${siteTotal} vs ${labourAll + 312.4}`);
check("relevés par lieu : colonne des frais fixes, total = frais fixes du mois", (await text("#st-sites thead")).includes("Frais fixes")
  && (await text("#st-sites-fixed")) === eur(await page.evaluate(() => { const t = window.pointage.summary.totals; return Math.round((t.fixed - t.fixedUnallocated) * 100) / 100; })), await text("#st-sites tfoot"));
await shot("09-releves-lieux"); await noLeak("relevés lieux");
// détail d'un lieu : sa part des frais fixes, ouvrier par ouvrier
await page.click(`#st-sites tr[data-id="${alphaId}"]`); await page.waitForSelector("#st-site-workers");
const alphaFixed = await page.evaluate((id) => { const s = window.pointage.summary.sites.get(id); return { fixed: s.fixed, total: s.total, sum: Math.round([...s.byWorker.values()].reduce((a, v) => a + v.fixed, 0) * 100) / 100, labour: s.labour, cost: s.cost }; }, alphaId);
check("relevé d'un lieu : frais fixes au prorata, détaillés par ouvrier", alphaFixed.fixed > 0 && alphaFixed.sum === alphaFixed.fixed && (await text("#st-site-fixed")) === eur(alphaFixed.fixed)
  && (await text("#st-site-workers thead")).includes("Frais fixes") && (await text("#st-site-workers tfoot")).includes(eur(alphaFixed.fixed))
  && Math.abs(alphaFixed.total - (alphaFixed.labour + alphaFixed.fixed + alphaFixed.cost)) < 0.005, JSON.stringify(alphaFixed));
await shot("09b-releve-lieu"); await noLeak("relevé d'un lieu");
await page.click("#st-back"); await page.waitForSelector("#st-sites");

// Aucun jour férié par défaut : ils s'ajoutent d'un clic dans les paramètres
await page.click("#tab-parametres"); await page.click("#set-feries"); await page.waitForSelector("#add-legal");
check("aucun jour férié par défaut", (await page.evaluate(() => window.pointage.ref.holidays.length)) === 0);
await page.click("#add-legal"); await settle(); await sleep(200);
check("jours fériés légaux ajoutés d'un clic", (await page.evaluate(() => window.pointage.ref.holidays.length)) === 10);

// --- 7. Jour férié : le 25/12 passe au tarif férié
await page.click("#tab-calendrier"); await page.waitForSelector("#cal");
const c25 = `#c-${ids.alpha}-${ids.w1}-25`;
await page.click(c25); await page.keyboard.type("4"); await page.keyboard.press("Tab"); await settle();
const line25 = await page.evaluate((id) => window.pointage.summary.workers.get(id).lines.find((l) => l.date === "2026-12-25"), w1.id);
check("tarif férié", line25 && line25.type === "holiday" && line25.rate === 75 && line25.amount === 300, JSON.stringify(line25));
// dimanche 13/12
const c13 = `#c-${ids.alpha}-${ids.w1}-13`;
await page.click(c13); await page.keyboard.type("2,5"); await page.keyboard.press("Tab"); await settle();
const line13 = await page.evaluate((id) => window.pointage.summary.workers.get(id).lines.find((l) => l.date === "2026-12-13"), w1.id);
check("tarif dimanche", line13 && line13.type === "sunday" && line13.rate === 75 && line13.amount === 187.5, JSON.stringify(line13));

// --- 8. Changement de mois et rechargement : données conservées
await page.click("#month-next"); await sleep(150);
check("janvier vide", (await text("#month-label")) === "Janvier 2027" && (await page.evaluate(() => window.pointage.entries.length)) === 0);
check("mois vide : invitation à ajouter un chantier", (await text(".empty")).includes("Rien au planning de"), await text(".empty"));
// un chantier déjà créé s'ajoute au mois depuis le bouton du haut, sans ouvrier
await page.click("#new-site-btn"); await page.waitForSelector("#ns-existing");
await page.select("#ns-existing", ids.alpha); await page.click("#ns-submit"); await settle(); await sleep(150);
check("chantier existant ajouté au mois vide, sans ouvrier", (await page.$(`#cal tr.group[data-g="${ids.alpha}"]`)) !== null && (await page.$$("#cal tr.row")).length === 0
  && (await page.evaluate(() => window.pointage.plan.length === 1 && window.pointage.plan[0].month === "2027-01-01")), JSON.stringify(await page.evaluate(() => window.pointage.plan)));
await noLeak("planning sans ouvrier"); await shot("09b-chantier-sans-ouvrier");
// depuis la vue par ouvrier, le chantier créé s'affiche dans la vue par lieu
await page.click("#group-worker"); await sleep(100);
check("vue par ouvrier sans ouvrier : message adapté", (await text(".empty")).includes("Aucun ouvrier au planning de"), await text(".empty"));
await page.click("#new-site-btn"); await page.waitForSelector("#new-site-dialog");
await page.type("#ns-name", "Chantier de janvier"); await page.click("#ns-submit"); await settle(); await sleep(150);
const sJan = await page.evaluate(() => window.pointage.ref.sites.find((x) => x.name === "Chantier de janvier").id);
check("création depuis la vue par ouvrier : chantier visible dans la vue par lieu", (await page.$("#group-site.active")) !== null && (await page.$(`#cal tr.group[data-g="${sJan}"]`)) !== null);
// on y ajoute ensuite un ouvrier, puis on retire le chantier du mois
await page.select("#add-" + sJan, w1.id); await page.waitForSelector(`#c-${sJan}-${w1.id}-5`);
check("ouvrier ajouté ensuite sur le chantier", (await page.$$(`#cal tr.row[data-g="${sJan}"]`)).length === 1);
await page.click("#del-" + sJan); await settle(); await sleep(150);
check("chantier retiré du mois, toujours dans les lieux", (await page.$(`#cal tr.group[data-g="${sJan}"]`)) === null
  && (await page.evaluate((id) => window.pointage.ctx.sites.has(id) && !window.pointage.plan.some((p) => p.siteId === id), sJan)));
await page.click("#copy-rows"); await sleep(200);
check("lignes reprises", (await page.$$eval("#cal tr.row", (l) => l.length)) >= 6, String(await page.$$eval("#cal tr.row", (l) => l.length)));
await shot("10-janvier-lignes-reprises");
await page.reload({ waitUntil: "networkidle2" }); await page.waitForSelector("#cal, .empty");
await page.evaluate(() => window.pointage.setMonth(2027, 1)); await page.waitForSelector("#cal");
check("planning de janvier conservé après rechargement", (await page.$$eval("#cal tr.row", (l) => l.length)) >= 6 && (await page.$(`#cal tr.group[data-g="${ids.alpha}"]`)) !== null);
// lignes gardées sur l'appareil par l'ancienne version : reprises dans le planning
await page.evaluate((id) => localStorage.setItem("pointage-lignes-2027-02", JSON.stringify([{ siteId: id, workerId: null }])), ids.beta);
await page.evaluate(() => window.pointage.setMonth(2027, 2)); await sleep(250);
check("anciennes lignes de l'appareil reprises", (await page.$(`#cal tr.group[data-g="${ids.beta}"]`)) !== null
  && (await page.evaluate(() => localStorage.getItem("pointage-lignes-2027-02") === null && window.pointage.plan.length === 1)));
await page.evaluate(() => window.pointage.setMonth(2026, 12)); await page.waitForSelector("#cal");
check("données conservées après rechargement", (await page.evaluate(() => window.pointage.entries.length)) > 30);

// --- 9. Injection HTML dans un nom : affiché tel quel, jamais interprété
await page.evaluate(async () => { const a = window.pointage; await a.saveRef("workers", { id: "x-test", name: '<img src=x onerror="window.__xss=1">', role: null, fixedDay: 0, fixedMonth: 0, active: true }); a.render(); });
await page.click("#tab-parametres"); await page.click("#set-ouvriers"); await sleep(100);
await page.click('#workers-table tr[data-id="x-test"]'); await page.waitForSelector("#worker-sheet");
check("pas d'injection", !(await page.evaluate(() => window.__xss)) && (await page.$$("img")).length === 0);
await page.click("#ws-close"); await sleep(100);

// --- 9 bis. Russe : tout l'écran change de langue, sans reste de français
const leftovers = (pg = page) => pg.evaluate(() => {
  const a = window.pointage, data = new Set();
  for (const w of a.ref.workers) { data.add(w.name); if (w.role) data.add(w.role); }
  for (const x of a.ref.sites) { data.add(x.name); if (x.client) data.add(x.client); }
  for (const e of a.entries) if (e.note) data.add(e.note);
  for (const x of a.expenses) if (x.description) data.add(x.description);
  const names = [...data].filter(Boolean).sort((x, y) => y.length - x.length);
  const strip = (t) => { let o = t; for (const d of names) o = o.split(d).join(" "); return o.replace(/CSV|JSON|Excel|Supabase|Authentication|Users|Ctrl\+C|Enter|7h30|Français|supabase\/schema\.sql|js\/config\.js|publishable/g, " "); };
  const bad = new Set();
  const test = (t) => { if (t && /[A-Za-zÀ-ÿ]{3,}/.test(strip(t))) bad.add(t.trim().slice(0, 80)); };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (!n.parentElement.closest("script, style, noscript, #toast")) test(n.textContent);
  for (const el of document.body.querySelectorAll("[title], [aria-label], [placeholder]")) for (const k of ["title", "aria-label", "placeholder"]) test(el.getAttribute(k));
  return [...bad];
});
const ru = async (where, pg = page) => { const bad = await leftovers(pg); check("russe complet : " + where, bad.length === 0, JSON.stringify(bad.slice(0, 15))); };
await page.click("#tab-calendrier"); await page.waitForSelector("#cal");
await page.click("#lang-toggle"); await page.waitForSelector("#cal");
check("russe : mois, unité et langue de la page", (await text("#month-label")) === "Декабрь 2026" && (await text("#kpi-hours")).endsWith(" ч") && (await page.evaluate(() => document.documentElement.lang)) === "ru", await text("#month-label"));
await ru("calendrier"); await shot("16-russe-calendrier");
await page.click("#group-worker"); await page.waitForSelector("#cal"); await ru("calendrier par ouvrier"); await page.click("#group-site"); await page.waitForSelector("#cal");
await page.click(`#cal button.name-link[data-worker="${w1.id}"]`); await page.waitForSelector("#worker-sheet"); await ru("fiche ouvrier"); await shot("17-russe-fiche");
check("russe : accord du nombre", (await text("#ws-month")).includes("ч · оплата труда"), await text("#ws-month"));
await page.click("#ws-close"); await sleep(100);
await page.click(`#cal tr.group button.name-link[data-site="${ids.beta}"]`); await page.waitForSelector("#site-sheet"); await ru("fiche lieu"); await page.click("#ss-close"); await sleep(100);
await page.click("#new-worker-btn"); await page.waitForSelector("#new-worker-dialog"); await ru("nouvel ouvrier"); await page.keyboard.press("Escape"); await sleep(50);
await page.click("#new-site-btn"); await page.waitForSelector("#new-site-dialog"); await ru("nouveau chantier"); await page.keyboard.press("Escape"); await sleep(50);
await page.click("#month-prev"); await sleep(150); await ru("mois vide");
await page.click("#group-worker"); await sleep(100); await ru("mois vide par ouvrier"); await page.click("#group-site"); await sleep(100);
await page.click("#month-next"); await page.waitForSelector("#cal");
await page.click("#tab-jour"); await page.waitForSelector("#day-add"); await ru("jour");
await page.click("#add-team"); await page.waitForSelector("#team-ok"); await ru("équipe"); await page.keyboard.press("Escape"); await sleep(50);
await page.click("#tab-frais"); await page.waitForSelector("#exp-form"); await ru("frais");
await page.click("#tab-paie"); await page.waitForSelector("#pay-table"); await ru("paie");
await page.click("#pay-margin-tile"); await page.waitForSelector("#margin-dialog"); await ru("marge du mois");
await page.click("#margin-workers tbody tr"); await sleep(120); await ru("marge d'un ouvrier"); await page.click("#margin-close"); await sleep(100);
await page.click("#pay-table tbody tr"); await page.waitForSelector("#pay-statement"); await ru("paie d'un ouvrier"); await page.click("#pay-back"); await sleep(100);
await page.click("#tab-parametres"); await page.click("#set-tarifs"); await page.waitForSelector("#rates-table"); await page.click("#rate-kind-pay"); await sleep(100); await ru("tarifs payés"); await page.click("#rate-kind-bill"); await sleep(100);
await page.click("#tab-releves"); await sleep(100); await page.click("#st-ouvriers"); await page.waitForSelector("#st-workers"); await ru("relevés");
await page.click(`#st-workers tr[data-id="${w1.id}"]`); await page.waitForSelector("#statement"); await ru("relevé ouvrier"); await shot("18-russe-releve");
check("russe : jours accordés", /11 рабочих дней|12 рабочих дней|13 рабочих дней/.test(await text("#statement")), (await text("#statement")).slice(0, 200));
await page.click("#st-back"); await page.click("#st-lieux"); await page.waitForSelector("#st-sites"); await ru("relevés lieux");
await page.click(`#st-sites tr[data-id="${ids.alpha}"]`); await sleep(100); await ru("coûts d'un lieu"); await page.click("#st-back");
await page.click("#tab-parametres");
for (const tab of ["ouvriers", "lieux", "tarifs", "feries", "comptes", "donnees"]) { await page.click("#set-" + tab); await sleep(80); await ru("paramètres " + tab); }
await page.click("#set-tarifs"); await sleep(50); await page.click("#fill-rates"); await sleep(100);
if (await page.$("#confirm-ok")) { await ru("confirmation"); await page.keyboard.press("Escape"); await sleep(50); }
await page.click("#lang-toggle"); await sleep(100);
check("retour au français", (await text("#month-label")) === "Décembre 2026" && (await text("#tab-parametres")) === "Paramètres");

// --- 9 ter. Forfait facturé d'office et patron sans salaire
// Le patron facture 3700 € par mois, ou ses heures d'usine si, à leur tarif, elles dépassent ; ses heures de chantier,
// sans tarif, ne servent qu'à répartir le forfait ; il n'a pas de salaire : tout va dans la marge.
const f9before = await page.evaluate(() => { const t = window.pointage.summary.totals; return { labour: t.labour, due: t.due, pay: t.pay, margin: t.margin, missing: t.missing, payMissing: t.payMissing }; });
const f9r2 = (x) => Math.round(x * 100) / 100;
const f9boss = await page.evaluate(async () => { const a = window.pointage; const id = "patron-test";
  await a.saveRef("workers", { id, name: "Patron exemple", role: "Chef d'équipe", fixedDay: 0, fixedMonth: 0, commissionPct: 0, commissionBase: "total", payFixedMonth: 0, active: true }); return id; });
const ids9 = await page.evaluate(() => { const a = window.pointage; return { alpha: a.ref.sites.find((x) => x.name.startsWith("Chantier Alpha")).id, usine: a.ref.sites.find((x) => x.name.startsWith("Usine")).id,
  tUsine: a.ref.types.find((x) => x.name === "Usine").id }; });
await page.click("#tab-parametres"); await page.click("#set-ouvriers"); await sleep(100);
await page.click(`#workers-table tr[data-id="${f9boss}"]`); await page.waitForSelector("#worker-sheet");
check("forfait : la case du montant du mois n'apparaît pas sans forfait", await page.$eval("#ws-bm-field", (el) => el.hidden));
await page.click("#ws-bf"); await page.keyboard.type("3700"); await page.keyboard.press("Tab"); await settle();
check("forfait : dû d'office à partir du mois affiché, par défaut", (await page.$eval("#ws-bff", (el) => el.value)) === "2026-12" && !(await page.$eval("#ws-bm-field", (el) => el.hidden)),
  await page.$eval("#ws-bff", (el) => el.value));
await page.click("#ws-np"); await settle();
const f9ref = await page.evaluate((id) => window.pointage.ref.workers.find((w) => w.id === id), f9boss);
check("forfait et patron enregistrés dans la fiche", f9ref.billFixedMonth === 3700 && f9ref.billFixedFrom === "2026-12-01" && f9ref.noPay === true, JSON.stringify(f9ref));
check("fiche : d'office sans heures, tout en marge", (await text("#ws-total")) === "total à facturer " + eur(3700) && (await text("#ws-margin")) === "marge " + eur(3700)
  && (await text("#ws-bill-mode")) === "Au forfait" && (await page.$("#ws-nopay-chip")) !== null && (await page.$("#ws-pay-missing")) === null, await text("#ws-month"));
await shot("26-fiche-forfait"); await noLeak("fiche au forfait");
await page.click("#ws-close"); await sleep(150);
check("liste des ouvriers : forfait et patron rappelés, pas de « tarifs à renseigner »", ((t) => t.includes("forfait facturé " + eur(3700) + " par mois") && t.includes("patron, sans salaire") && !t.includes("Tarifs à renseigner"))(
  (await page.$eval(`#workers-table tr[data-id="${f9boss}"]`, (el) => el.textContent)).replace(/[  ]/g, " ")));
await page.click("#tab-calendrier"); await page.waitForSelector("#cal");
const f9d1 = await page.evaluate((id) => { const a = window.pointage, t = a.summary.totals, w = a.summary.workers.get(id);
  return { labour: t.labour, due: t.due, pay: t.pay, margin: t.margin, un: t.labourUnallocated, w: w && { labour: w.labour, un: w.labourUnallocated, mode: w.billMode, pay: w.payTotal, margin: w.margin } }; }, f9boss);
check("d'office sans heures : 3700 € de plus à facturer et en marge, rien de plus à payer", f9d1.labour === f9r2(f9before.labour + 3700) && f9d1.due === f9r2(f9before.due + 3700) && f9d1.pay === f9before.pay
  && f9d1.margin === f9r2(f9before.margin + 3700) && f9d1.un === 3700 && f9d1.w.mode === "fixed" && f9d1.w.pay === 0, JSON.stringify(f9d1));
check("calendrier : le forfait sans heures est signalé sous la main-d'œuvre", (await text("#kpi-labour-sub")) === "dont " + eur(3700) + " de forfait sans heures", await text("#kpi-labour-sub"));
await page.click("#kpi-margin-tile"); await page.waitForSelector("#margin-dialog");
check("marge : forfait sans heures sur sa ligne, total inchangé", (await text("#margin-unallocated-forfait")).includes(eur(3700)) && (await text("#margin-sites-total")) === eur(f9d1.margin)
  && (await text(`#margin-workers tr[data-id="${f9boss}"]`)).includes("Patron"), await text("#margin-sites"));
await noLeak("marge avec forfait sans heures"); await page.click("#margin-close"); await sleep(100);
// avec des heures : 8 h sur un chantier (sans tarif) et 2 h à l'usine à 30 €/h = 60 € < 3700 → forfait réparti 8/10 et 2/10
await page.evaluate(async (o) => { const a = window.pointage;
  await a.saveRef("rates", { workerId: o.boss, typeId: o.tUsine, weekday: 30, saturday: 30, sunday: 30, holiday: 30 });
  await a.setHours("2026-12-01", o.boss, o.alpha, 8); await a.setHours("2026-12-02", o.boss, o.usine, 2); await a.addPlan(o.alpha, o.boss); await a.addPlan(o.usine, o.boss); a.render(); }, { boss: f9boss, ...ids9 });
await page.waitForSelector("#cal"); await sleep(150);
const f9d2 = await page.evaluate((o) => { const a = window.pointage, t = a.summary.totals, w = a.summary.workers.get(o.boss);
  return { labour: t.labour, un: t.labourUnallocated, missing: t.missing, payMissing: t.payMissing, mode: w.billMode, hourly: w.labourHourly, alpha: w.bySite.get(o.alpha).amount, usine: w.bySite.get(o.usine).amount, margin: w.margin }; }, { boss: f9boss, ...ids9 });
check("avec des heures : forfait réparti au prorata (2960 € et 740 €), rien de signalé manquant", f9d2.labour === f9d1.labour && f9d2.un === 0 && f9d2.mode === "fixed" && f9d2.hourly === 60 && f9d2.alpha === 2960 && f9d2.usine === 740
  && f9d2.margin === 3700 && f9d2.missing === f9before.missing && f9d2.payMissing === f9before.payMissing, JSON.stringify(f9d2));
const f9cell = await page.evaluate(() => { const el = [...document.querySelectorAll("#cal input")].find((i) => i.title && i.title.startsWith("Part du forfait")); return el ? { warn: el.classList.contains("warn"), title: el.title } : null; });
check("calendrier : la case montre sa part du forfait, sans alerte de tarif", f9cell && !f9cell.warn && f9cell.title.replace(/[  ]/g, " ").includes("Part du forfait du mois") && f9cell.title.replace(/[  ]/g, " ").includes(eur(2960)), JSON.stringify(f9cell));
check("calendrier : plus de forfait sans heures", (await text("#kpi-labour-sub")) === "" && (await text("#kpi-labour")) === eur(f9d1.labour));
await shot("27-calendrier-forfait");
// relevé : le forfait est expliqué, chaque ligne porte sa part
await page.click("#tab-releves"); await page.waitForSelector("#st-ouvriers"); await page.click("#st-ouvriers"); await page.waitForSelector("#st-workers, #statement");
if (await page.$("#st-back")) { await page.click("#st-back"); await page.waitForSelector("#st-workers"); }
check("relevés : repère « Forfait » dans la liste", (await text(`#st-workers tr[data-id="${f9boss}"]`)).includes("Forfait") && (await text(`#st-workers tr[data-id="${f9boss}"]`)).includes(eur(3700)));
await page.click(`#st-workers tr[data-id="${f9boss}"]`); await page.waitForSelector("#statement");
const f9st = await text("#statement");
check("relevé : forfait expliqué, parts par ligne, total 3700", (await text("#st-forfait")).includes("Forfait facturé : " + eur(3700)) && (await text("#st-forfait")).includes(eur(60)) && f9st.includes(eur(2960)) && f9st.includes(eur(740))
  && (await text("#st-worker-total")) === eur(3700) && !f9st.includes("Manquant"), await text("#st-forfait"));
await shot("28-releve-forfait"); await noLeak("relevé au forfait");
// paie : rien à payer au patron
await page.click("#tab-paie"); await page.waitForSelector("#pay-table");
const f9pay = await text(`#pay-table tr[data-id="${f9boss}"]`);
check("paie : patron, salaire 0, marge 3700", f9pay.includes("Patron") && f9pay.includes(eur(0)) && f9pay.includes(eur(3700)) && !f9pay.includes("manquant"), f9pay);
await page.click(`#pay-table tr[data-id="${f9boss}"]`); await page.waitForSelector("#pay-statement");
check("paie du patron : pas de salaire, pas de tarif manquant", (await text("#pay-nopay")).startsWith("Patron : pas de salaire") && (await text("#pay-worker-total")) === eur(0) && !(await text("#pay-statement")).includes("Manquant"));
await page.click("#pay-margin-one"); await page.waitForSelector("#margin-dialog");
const f9calc = await text("#margin-calc");
check("marge du patron : forfait facturé, aucun salaire", (await text("#margin-total")) === eur(3700) && f9calc.includes("Forfait facturé du mois") && f9calc.includes("+ " + eur(3700)) && f9calc.includes("Salaire : aucun, c'est le patron")
  && (await text("#margin-sites")).includes(eur(2960)) && (await text("#margin-sites-total")) === eur(3700), f9calc);
await shot("29-marge-patron"); await noLeak("marge du patron"); await page.click("#margin-close"); await sleep(100);
// les heures d'usine dépassent le forfait : 2 h à 2000 €/h = 4000 € > 3700 → ce sont elles qui sont facturées, le chantier à 0
await page.evaluate(async (o) => { const a = window.pointage; await a.saveRef("rates", { workerId: o.boss, typeId: o.tUsine, weekday: 2000, saturday: 2000, sunday: 2000, holiday: 2000 }); a.render(); }, { boss: f9boss, ...ids9 });
await sleep(150);
const f9d3 = await page.evaluate((o) => { const w = window.pointage.summary.workers.get(o.boss); return { mode: w.billMode, labour: w.labour, extra: w.billExtra, alpha: w.bySite.get(o.alpha).amount, usine: w.bySite.get(o.usine).amount, missing: w.missing, margin: w.margin }; }, { boss: f9boss, ...ids9 });
check("heures au tarif au-dessus du forfait : elles sont facturées (4000 €), le chantier à 0 sans alerte", f9d3.mode === "over" && f9d3.labour === 4000 && f9d3.extra === 300 && f9d3.alpha === 0 && f9d3.usine === 4000 && f9d3.missing === 0 && f9d3.margin === 4000, JSON.stringify(f9d3));
await page.click("#tab-releves"); await page.waitForSelector("#statement");
check("relevé : dépassement expliqué", (await text("#st-forfait")).includes("au-dessus du forfait de " + eur(3700)) && (await text("#st-worker-total")) === eur(4000) && !(await text("#statement")).includes("Manquant"), await text("#st-forfait"));
await noLeak("relevé forfait dépassé");
// sauf indication contraire : un montant tapé pour le mois remplace tout, puis retour au calcul
await page.click("#st-sheet"); await page.waitForSelector("#worker-sheet");
check("fiche : dépassement signalé", (await text("#ws-bill-mode")) === "Forfait dépassé par les heures au tarif" && (await text("#ws-total")) === "total à facturer " + eur(4000));
await page.click("#ws-bm"); await page.keyboard.type("4200"); await page.keyboard.press("Tab"); await settle();
check("montant du mois : il remplace le forfait et les heures", (await text("#ws-total")) === "total à facturer " + eur(4200) && (await text("#ws-bill-mode")) === "Montant du mois indiqué"
  && (await page.evaluate((id) => { const b = window.pointage.billMonths.find((x) => x.workerId === id); return b && b.month === "2026-12-01" && b.amount === 4200; }, f9boss)), await text("#ws-month"));
await page.$eval("#ws-bm", (el) => { el.value = "0"; el.dispatchEvent(new Event("change", { bubbles: true })); }); await settle();
check("montant du mois à 0 : rien de facturé ce mois-là", (await text("#ws-total")) === "total à facturer " + eur(0) && (await page.$eval("#ws-bm", (el) => el.value)) === "0", await text("#ws-month"));
await page.$eval("#ws-bm", (el) => { el.value = ""; el.dispatchEvent(new Event("change", { bubbles: true })); }); await settle();
check("montant du mois retiré : retour au calcul", (await text("#ws-total")) === "total à facturer " + eur(4000) && (await page.evaluate((id) => !window.pointage.billMonths.some((x) => x.workerId === id), f9boss)));
// mois de départ vidé : plus rien d'office (seulement les mois travaillés) ; remis : d'office à nouveau
await page.$eval("#ws-bff", (el) => { el.value = ""; el.dispatchEvent(new Event("change", { bubbles: true })); }); await settle(); await sleep(100);
check("mois de départ vidé : enregistré vide", (await page.evaluate((id) => window.pointage.ref.workers.find((w) => w.id === id).billFixedFrom, f9boss)) === null && (await page.$eval("#ws-bf", (el) => el.value)) === "3700");
await page.$eval("#ws-bff", (el) => { el.value = "2026-12"; el.dispatchEvent(new Event("change", { bubbles: true })); }); await settle(); await sleep(100);
check("mois de départ remis", (await page.evaluate((id) => window.pointage.ref.workers.find((w) => w.id === id).billFixedFrom, f9boss)) === "2026-12-01");
await page.click("#ws-close"); await sleep(150);
// d'office les mois suivants, pas les mois d'avant le départ
await page.evaluate(async (o) => { const a = window.pointage; await a.saveRef("rates", { workerId: o.boss, typeId: o.tUsine, weekday: 30, saturday: 30, sunday: 30, holiday: 30 }); }, { boss: f9boss, ...ids9 });
await page.click("#tab-calendrier"); await page.waitForSelector("#cal, .empty"); await page.click("#month-next"); await sleep(250);
const f9jan = await page.evaluate((id) => { const a = window.pointage, w = a.summary.workers.get(id); return { month: a.monthKey(), w: w && { labour: w.labour, hours: w.hoursTotal, un: w.labourUnallocated }, due: a.summary.totals.due }; }, f9boss);
check("mois suivant sans heures : forfait compté d'office", f9jan.month === "2027-01" && f9jan.w && f9jan.w.labour === 3700 && f9jan.w.hours === 0 && f9jan.w.un === 3700, JSON.stringify(f9jan));
await page.click("#tab-releves"); await sleep(150);
if (await page.$("#st-back")) { await page.click("#st-back"); await page.waitForSelector("#st-workers"); }
check("mois suivant : le patron figure au relevé sans heures", (await page.$(`#st-workers tr[data-id="${f9boss}"]`)) !== null && (await text(`#st-workers tr[data-id="${f9boss}"]`)).includes(eur(3700)));
await page.click(`#st-workers tr[data-id="${f9boss}"]`); await page.waitForSelector("#statement");
check("relevé sans heures : forfait rattaché à aucun lieu", (await text("#statement")).includes("Aucune heure ce mois : le forfait n'est rattaché à aucun lieu.") && (await text("#st-worker-total")) === eur(3700));
await noLeak("relevé au forfait sans heures");
await page.click("#st-back"); await sleep(100);
await page.click("#tab-calendrier"); await page.waitForSelector("#cal, .empty"); await page.click("#month-prev"); await sleep(200); await page.click("#month-prev"); await sleep(250);
const f9nov = await page.evaluate((id) => ({ month: window.pointage.monthKey(), has: window.pointage.summary.workers.has(id) }), f9boss);
check("mois d'avant le départ : rien d'office", f9nov.month === "2026-11" && f9nov.has === false, JSON.stringify(f9nov));
await page.click("#month-next"); await page.waitForSelector("#cal"); await sleep(200);
// jours « V » : un V tapé dans une case marque un jour non travaillé et retire 142 € du forfait du mois
await page.click("#tab-parametres"); await page.click("#set-ouvriers"); await sleep(100);
await page.click(`#workers-table tr[data-id="${f9boss}"]`); await page.waitForSelector("#worker-sheet");
await page.click("#ws-bo"); await page.keyboard.type("142"); await page.keyboard.press("Tab"); await settle();
check("retenue par jour V enregistrée dans la fiche", (await page.evaluate((id) => window.pointage.ref.workers.find((w) => w.id === id).billFixedOff, f9boss)) === 142);
await page.click("#ws-close"); await sleep(150);
await page.click("#tab-calendrier"); await page.waitForSelector("#cal"); await page.click("#group-site"); await page.waitForSelector("#cal");
const vCell = (site, d) => `[id="c-${site}-${f9boss}-${d}"]`;
const typeIn = async (sel, txt) => { await page.click(sel, { clickCount: 3 }); await page.keyboard.press("Backspace"); if (txt) await page.keyboard.type(txt); await page.keyboard.press("Tab"); await settle(); await sleep(80); };
const vState = () => page.evaluate((id) => { const a = window.pointage, w = a.summary.workers.get(id);
  return { marks: a.absences.filter((x) => x.workerId === id).map((x) => x.date + "@" + x.siteId).sort(), cut: w.billCut, labour: w.labour, days: w.absentDays, entries: a.entries.filter((e) => e.workerId === id).map((e) => e.date + ":" + e.hours).sort() }; }, f9boss);
check("case d'un ouvrier avec retenue : clavier avec lettres (pour taper V sur téléphone)", (await page.$eval(vCell(ids9.alpha, 3), (el) => el.getAttribute("inputmode"))) === "text");
await typeIn(vCell(ids9.alpha, 3), "v");
let vs = await vState();
check("V tapé dans une case : jour marqué, 142 € retirés du forfait", vs.marks.join() === `2026-12-03@${ids9.alpha}` && vs.cut === 142 && vs.labour === 3558 && vs.days === 1, JSON.stringify(vs));
const vShown = await page.$eval(vCell(ids9.alpha, 3), (el) => ({ value: el.value, absent: el.classList.contains("absent"), title: el.title.replace(/[  ]/g, " ") }));
check("la case affiche V, avec la retenue en infobulle", vShown.value === "V" && vShown.absent && vShown.title.includes("Jour V") && vShown.title.includes(eur(142)), JSON.stringify(vShown));
check("calendrier : la main-d'œuvre baisse de 142 €", (await text("#kpi-labour")) === eur(f9d1.labour - 142), await text("#kpi-labour"));
await typeIn(vCell(ids9.usine, 4), "в");   // lettre cyrillique, clavier russe
vs = await vState();
check("V en lettre cyrillique accepté : deuxième jour, 284 € retirés", vs.marks.length === 2 && vs.marks[1] === `2026-12-04@${ids9.usine}` && vs.cut === 284 && vs.labour === 3416, JSON.stringify(vs));
await typeIn(vCell(ids9.usine, 1), "V");   // le 1er, il a 8 h sur le chantier
vs = await vState();
check("V refusé un jour où il a des heures sur un autre lieu", vs.marks.length === 2 && (await page.$eval(vCell(ids9.usine, 1), (el) => el.value)) === "", JSON.stringify(vs));
await typeIn(vCell(ids9.usine, 3), "5");   // le 3 est un jour V, sur la ligne du chantier
vs = await vState();
check("heures refusées un jour V", vs.entries.length === 2 && vs.marks.length === 2 && (await page.$eval(vCell(ids9.usine, 3), (el) => el.value)) === "", JSON.stringify(vs));
check("heures refusées un jour V, aussi hors du calendrier", await page.evaluate(async (o) => { try { await window.pointage.setHours("2026-12-03", o.boss, o.usine, 4); return false; } catch (e) { return /jour V/.test(e.message); } }, { boss: f9boss, ...ids9 }));
await typeIn(vCell(ids9.alpha, 3), "6");   // des heures à la place du V, dans la même case
vs = await vState();
check("heures tapées sur un V : le V est retiré, les heures comptent", vs.marks.length === 1 && vs.cut === 142 && vs.entries.includes("2026-12-03:6") && (await page.$eval(vCell(ids9.alpha, 3), (el) => el.value)) === "6", JSON.stringify(vs));
await typeIn(vCell(ids9.alpha, 3), "V");   // et l'inverse : le V remplace les heures de la case
vs = await vState();
check("V tapé sur des heures : les heures de la case sont retirées", vs.marks.length === 2 && vs.cut === 284 && vs.entries.length === 2 && !vs.entries.some((e) => e.startsWith("2026-12-03")), JSON.stringify(vs));
await typeIn(vCell(ids9.usine, 4), "");
vs = await vState();
check("case V vidée : le jour V est retiré", vs.marks.length === 1 && vs.cut === 142 && vs.labour === 3558, JSON.stringify(vs));
await typeIn(vCell(ids9.usine, 4), "V");
await shot("30-calendrier-jours-v"); await noLeak("calendrier avec jours V");
await page.reload({ waitUntil: "networkidle2" }); await page.waitForSelector("#cal");
await page.evaluate(async () => { const a = window.pointage; a.today = "2026-12-07"; a.day = "2026-12-07"; await a.setMonth(2026, 12); }); await page.waitForSelector("#cal");
vs = await vState();
check("jours V conservés après rechargement, affichés dans leur case", vs.marks.length === 2 && vs.cut === 284 && (await page.$eval(vCell(ids9.alpha, 3), (el) => el.value)) === "V" && (await page.$eval(vCell(ids9.usine, 4), (el) => el.value)) === "V", JSON.stringify(vs));
await page.click("#tab-releves"); await page.waitForSelector("#st-ouvriers"); await page.click("#st-ouvriers"); await page.waitForSelector("#st-workers, #statement");
if (await page.$("#st-back")) { await page.click("#st-back"); await page.waitForSelector("#st-workers"); }
await page.click(`#st-workers tr[data-id="${f9boss}"]`); await page.waitForSelector("#statement");
check("relevé : jours V datés et retenue expliquée", ((t) => t.includes("2 jours V (03/12, 04/12)") && t.includes(eur(284)) && t.includes(eur(3700)))(await text("#st-v")) && (await text("#st-forfait")).includes("Forfait facturé : " + eur(3416))
  && (await text("#st-worker-total")) === eur(3416), await text("#st-forfait"));
await shot("31-releve-jours-v"); await noLeak("relevé avec jours V");
await page.click("#st-sheet"); await page.waitForSelector("#worker-sheet");
check("fiche : jours V rappelés", (await text("#ws-v-chip")) === "2 jours V : − " + eur(284) && (await text("#ws-total")) === "total à facturer " + eur(3416), await text("#ws-month"));
await page.click("#ws-margin"); await page.waitForSelector("#margin-dialog");
check("marge : la retenue des jours V sur sa ligne", ((t) => t.includes("+ " + eur(3700)) && t.includes("Jours V : 2 × " + eur(142)) && t.includes("− " + eur(284)))(await text("#margin-calc")) && (await text("#margin-total")) === eur(3416), await text("#margin-calc"));
await noLeak("marge avec jours V"); await page.click("#margin-close"); await sleep(100);
await page.click("#ws-close"); await sleep(150);
await page.evaluate(() => window.pointage.setDay("2026-12-03")); await page.click("#tab-jour"); await sleep(150);
check("vue jour : le jour V est rappelé", (await page.$("#day-absent")) !== null && (await text("#day-absent")).includes("Patron exemple"), await page.$("#day-absent") ? await text("#day-absent") : "absent");
await noLeak("jour avec V");
await page.evaluate(() => window.pointage.setDay("2026-12-07"));
await page.click("#tab-calendrier"); await page.waitForSelector("#cal");
// russe : les nouveaux textes sont traduits
await page.click("#lang-toggle"); await page.waitForSelector("#cal"); await ru("calendrier avec forfait");
check("russe : la case affiche la lettre « В »", (await page.$eval(vCell(ids9.alpha, 3), (el) => el.value)) === "В");
await page.click("#tab-releves"); await page.waitForSelector("#st-workers, #statement");
if (await page.$("#st-back")) { await page.click("#st-back"); await page.waitForSelector("#st-workers"); }
await page.click(`#st-workers tr[data-id="${f9boss}"]`); await page.waitForSelector("#statement"); await ru("relevé au forfait");
await page.click("#st-sheet"); await page.waitForSelector("#worker-sheet"); await ru("fiche au forfait"); await page.click("#ws-close"); await sleep(150);
await page.click("#st-back"); await sleep(100);
await page.click("#tab-paie"); await page.waitForSelector("#pay-table, #pay-statement");
if (await page.$("#pay-back")) { await page.click("#pay-back"); await page.waitForSelector("#pay-table"); }
await ru("paie avec patron");
await page.click(`#pay-table tr[data-id="${f9boss}"]`); await page.waitForSelector("#pay-statement"); await ru("paie du patron");
await page.click("#pay-margin-one"); await page.waitForSelector("#margin-dialog"); await ru("marge du patron"); await page.click("#margin-close"); await sleep(100);
await page.click("#pay-back"); await sleep(100);
await page.evaluate(() => window.pointage.setDay("2026-12-03")); await page.click("#tab-jour"); await sleep(150); await ru("jour avec V");
await page.evaluate(() => window.pointage.setDay("2026-12-07"));
await page.click("#tab-parametres"); await page.click("#set-ouvriers"); await sleep(100); await ru("ouvriers avec forfait");
await page.click("#lang-toggle"); await sleep(100);
// retour à l'état d'avant : heures, tarif et patron d'essai retirés
await page.evaluate(async (o) => { const a = window.pointage; await a.setHours("2026-12-01", o.boss, o.alpha, 0); await a.setHours("2026-12-02", o.boss, o.usine, 0);
  await a.removePlan((x) => x.workerId === o.boss);
  await a.removeRef("workers", a.ref.workers.find((w) => w.id === o.boss)); a.render(); }, { boss: f9boss, ...ids9 });
await sleep(150);
const f9after = await page.evaluate(() => { const t = window.pointage.summary.totals; return { labour: t.labour, due: t.due, pay: t.pay, margin: t.margin, missing: t.missing, payMissing: t.payMissing }; });
check("patron d'essai retiré : totaux revenus à l'identique", JSON.stringify(f9after) === JSON.stringify(f9before), JSON.stringify([f9before, f9after]));

// --- 10. Thème sombre et mobile
await page.click("#theme-toggle"); await page.click("#tab-calendrier"); await page.waitForSelector("#cal"); await shot("11-calendrier-sombre");
await page.setViewport({ width: 400, height: 800 }); await sleep(100); await shot("12-mobile-calendrier");
const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
check("pas de défilement horizontal de la page (mobile)", !overflow);
await page.click("#tab-jour"); await sleep(100); await shot("13-mobile-jour");
await page.click("#day-table button.name-link[data-worker]"); await page.waitForSelector("#worker-sheet"); await sleep(100); await shot("14-mobile-fiche");
check("fiche sans débordement (mobile)", await page.$eval("#worker-sheet", (el) => el.getBoundingClientRect().right <= window.innerWidth + 1));
await page.click("#ws-close"); await sleep(100);

// --- 11. Mode en ligne, avec un faux client Supabase en mémoire : connexion, écrans, colonnes envoyées
const FAKE = `window.supabase = { createClient(url, key) {
  window.__created = { url, key };
  let session = sessionStorage.getItem("fake-session");
  const db = JSON.parse(sessionStorage.getItem("fake-db") || "null") || { place_types: [{ id: "t-ch", name: "Chantier" }, { id: "t-us", name: "Usine" }],
    sites: [], workers: [], rates: [], site_rates: [], pay_rates: [], holidays: [{ day: "2026-12-25", label: "Noël" }], entries: [], expenses: [], commission_bases: [], bill_fixed_months: [], absences: [] };
  const persist = () => sessionStorage.setItem("fake-db", JSON.stringify(db));
  const from = (table) => {
    const st = { op: "select", filters: [], orders: [], range: null };
    const run = () => {
      if (!session) return { data: null, error: { message: "JWT expired" } };
      if (sessionStorage.getItem("fake-break")) return { data: null, error: { message: "permission denied for table " + table } };
      if (!db[table]) return { data: null, error: { message: "relation does not exist: " + table } };
      if (st.op === "select") {
        let out = db[table].filter((r) => st.filters.every((f) => f(r)));
        out.sort((a, b) => { for (const c of st.orders) { if (a[c] < b[c]) return -1; if (a[c] > b[c]) return 1; } return 0; });
        if (st.range) out = out.slice(st.range[0], st.range[1] + 1);
        return { data: out.map((r) => ({ ...r })), error: null };
      }
      if (st.op === "delete") { db[table] = db[table].filter((r) => !st.filters.every((f) => f(r))); persist(); return { data: null, error: null }; }
      const i = db[table].findIndex((r) => st.keys.every((k) => r[k] === st.row[k]));
      if (i >= 0) db[table][i] = { ...db[table][i], ...st.row }; else db[table].push({ ...st.row });
      persist();
      return { data: [{ ...(i >= 0 ? db[table][i] : st.row) }], error: null };
    };
    const b = { select: () => b, gte: (c, v) => (st.filters.push((r) => r[c] >= v), b), lte: (c, v) => (st.filters.push((r) => r[c] <= v), b),
      order: (c) => (st.orders.push(c), b), range: (a, z) => ((st.range = [a, z]), b),
      upsert: (row, o) => ((st.op = "upsert"), (st.row = row), (st.keys = o.onConflict.split(",")), b),
      delete: () => ((st.op = "delete"), b), match: (o) => { for (const [c, v] of Object.entries(o)) st.filters.push((r) => r[c] === v); return b; },
      then: (res, rej) => Promise.resolve().then(run).then(res, rej) };
    return b;
  };
  const comptes = () => (db.__comptes || (db.__comptes = []));
  const hote = new URL(url).host;
  const rpc = async (name) => {
    if (!session) return { data: null, error: { message: "JWT expired" } };
    if (name === "est_admin") return { data: !comptes().some((c) => c.email === session && c.role !== "admin"), error: null };
    return { data: !sessionStorage.getItem("fake-denied"), error: null };
  };
  const invoke = async (name, opts) => {
    const b = opts.body;
    if (!session) return { data: { ok: false, erreur: "Connexion requise." }, error: null };
    if (b.action === "lister") return { data: { ok: true, comptes: [
      { email: "encodeur@exemple.be", identifiant: null, role: "admin", compteCree: true, derniereConnexion: null, moi: session === "encodeur@exemple.be" },
      ...comptes().map((c) => ({ email: c.email, identifiant: c.identifiant, role: c.role, compteCree: true, derniereConnexion: null, moi: c.email === session })) ] }, error: null };
    if (b.action === "creer") {
      if (comptes().some((c) => c.identifiant === b.identifiant)) return { data: { ok: false, erreur: "Cet identifiant existe déjà." }, error: null };
      comptes().push({ email: b.identifiant + "@" + hote, identifiant: b.identifiant, role: b.role, motDePasse: b.motDePasse }); persist();
      return { data: { ok: true, identifiant: b.identifiant }, error: null };
    }
    if (b.action === "supprimer") { db.__comptes = comptes().filter((c) => c.email !== b.email); persist(); return { data: { ok: true }, error: null }; }
    return { data: { ok: true }, error: null };
  };
  return { from, rpc, functions: { invoke }, auth: {
    getSession: async () => ({ data: { session: session ? { user: { email: session } } : null } }),
    signInWithPassword: async ({ email, password }) => {
      const connu = comptes().some((c) => c.email === email && c.motDePasse === password);
      if (!connu && (password !== "essai-local-123" || email.endsWith("@" + hote))) return { data: {}, error: { message: "Invalid login credentials" } };
      session = email; sessionStorage.setItem("fake-session", email); return { data: { user: { email } }, error: null };
    },
    signOut: async () => { session = null; sessionStorage.removeItem("fake-session"); return { error: null }; } } };
} };`;
const ctx2 = await browser.createBrowserContext();
const p2 = await ctx2.newPage();
await p2.setViewport({ width: 1500, height: 950 });
p2.on("pageerror", (e) => problems.push("pageerror (en ligne): " + e.message));
p2.on("console", (m) => { if (m.type() === "error" && !/fonts\.g|ERR_|Failed to load resource/.test(m.text())) problems.push("console (en ligne): " + m.text()); });
await p2.evaluateOnNewDocument(() => {
  let kept = []; try { kept = JSON.parse(sessionStorage.getItem("__i18n") || "[]"); } catch (e) { /* ignoré */ }
  window.__i18nCollect = new Set(kept);
  addEventListener("pagehide", () => { try { sessionStorage.setItem("__i18n", JSON.stringify([...window.__i18nCollect])); } catch (e) { /* ignoré */ } });
});
await p2.setRequestInterception(true);
p2.on("request", (req) => {
  const u = req.url();
  if (u.endsWith("/js/config.js")) return req.respond({ contentType: "text/javascript", body: 'window.POINTAGE_CONFIG = { supabaseUrl: "https://exemple.supabase.co", supabaseKey: "sb_publishable_essai" };' });
  if (u.endsWith("/js/vendor/supabase.js")) return req.respond({ contentType: "text/javascript", body: FAKE });
  req.continue();
});
const t2 = (sel) => p2.$eval(sel, (el) => el.textContent.replace(/[\u202f\u00a0]/g, " ").trim());
const settle2 = async () => { await p2.evaluate(() => window.pointage.queue); await sleep(80); };
await p2.goto(URL0, { waitUntil: "networkidle2" });
await p2.waitForSelector("#login-email");
check("en ligne : écran de connexion", (await p2.$("#demo-bar")) === null && (await p2.evaluate(() => window.__created.key)) === "sb_publishable_essai");
await noLeak("connexion", p2);
await p2.type("#login-email", "encodeur@exemple.be"); await p2.type("#login-password", "mauvais"); await p2.click("#login-submit");
await p2.waitForFunction(() => !document.getElementById("login-error").hidden);
check("en ligne : mauvais mot de passe refusé", (await t2("#login-error")) === "Identifiant ou mot de passe incorrect.", await t2("#login-error"));
await p2.$eval("#login-password", (el) => { el.value = ""; }); await p2.type("#login-password", "essai-local-123"); await p2.click("#login-submit");
await p2.waitForSelector("#tab-calendrier");
await p2.evaluate(() => window.pointage.setMonth(2026, 12)); await sleep(100);
check("en ligne : pas de bandeau démo, compte affiché", (await p2.$("#demo-bar")) === null && (await t2(".account")).startsWith("encodeur@exemple.be"), await t2(".account"));
check("en ligne : départ vide, sans exemple", (await p2.evaluate(() => window.pointage.ref.workers.length)) === 0 && (await p2.$("#go-settings")) !== null);
await noLeak("calendrier vide en ligne", p2);
await p2.click("#new-site-btn"); await p2.waitForSelector("#new-site-dialog");
await p2.type("#ns-name", "Chantier essai"); await p2.click("#ns-submit"); await settle2(); await sleep(100);
const sA = await p2.evaluate(() => window.pointage.ref.sites[0].id);
check("en ligne : chantier créé visible tout de suite, sans aucun ouvrier", (await p2.$(`#cal tr.group[data-g="${sA}"]`)) !== null && (await p2.$("#add-" + sA)) !== null
  && (await p2.evaluate(() => window.pointage.ref.workers.length)) === 0);
check("en ligne, base sans table plan : planning gardé sur l'appareil", await p2.evaluate(() => window.pointage.store.planLocal === true && JSON.parse(localStorage.getItem("pointage-planning-local") || "[]").length === 1));
await noLeak("planning en ligne sans ouvrier", p2); await p2.screenshot({ path: new URL("shots/14b-en-ligne-chantier-sans-ouvrier.png", import.meta.url).pathname });
await p2.click("#new-worker-btn"); await p2.waitForSelector("#new-worker-dialog");
await p2.type("#nw-name", "Ouvrier essai"); await p2.click("#nw-submit"); await p2.waitForSelector("#worker-sheet");
await noLeak("fiche neuve en ligne", p2);
await p2.keyboard.type("50"); await p2.keyboard.press("Tab"); await settle2();
await p2.click("#ws-fm"); await p2.keyboard.type("100"); await p2.keyboard.press("Tab"); await settle2();
await p2.click("#ws-p-t-ch-weekday"); await p2.keyboard.type("30"); await p2.keyboard.press("Tab"); await settle2();
const payDb = (await p2.evaluate(() => JSON.parse(sessionStorage.getItem("fake-db")).pay_rates))[0] || {};
check("en ligne : tarif payé enregistré dans sa table", payDb.type_id === "t-ch" && payDb.weekday === 30 && typeof payDb.worker_id === "string" && !("workerId" in payDb)
  && (await p2.evaluate(() => JSON.parse(sessionStorage.getItem("fake-db")).rates[0].weekday)) === 50, JSON.stringify(payDb));
await p2.click("#ws-close"); await sleep(150);
const o = await p2.evaluate(() => { const a = window.pointage; return { w: a.ref.workers[0].id, s: a.ref.sites[0].id }; });
await p2.waitForSelector("#add-" + o.s);
await p2.select("#add-" + o.s, o.w); await p2.waitForSelector(`#c-${o.s}-${o.w}-7`);
await p2.click(`#c-${o.s}-${o.w}-7`); await p2.keyboard.type("8"); await p2.keyboard.press("Tab"); await settle2();
check("en ligne : 8 h × 50 + 100 de forfait = 500", (await t2("#kpi-due")) === eur(500), await t2("#kpi-due"));
check("en ligne : 8 h × 30 payés = 240, marge 260", (await t2("#kpi-pay")) === eur(240) && (await t2("#kpi-margin")) === eur(260), `${await t2("#kpi-pay")} / ${await t2("#kpi-margin")}`);
const sent = await p2.evaluate(() => JSON.parse(sessionStorage.getItem("fake-db")));
const e1 = sent.entries[0] || {}, w1b = sent.workers[0] || {}, r1 = sent.rates[0] || {}, s1 = sent.sites[0] || {};
check("en ligne : colonnes de la table entries", e1.work_date === "2026-12-07" && e1.worker_id === o.w && e1.site_id === o.s && e1.hours === 8 && !("date" in e1) && !("workerId" in e1), JSON.stringify(e1));
check("en ligne : colonnes workers, rates, sites", w1b.fixed_month === 100 && w1b.fixed_day === 0 && w1b.active === true && r1.worker_id === o.w && r1.type_id === "t-ch" && r1.weekday === 50 && s1.type_id === "t-ch", JSON.stringify([w1b, r1, s1]));
await p2.reload({ waitUntil: "networkidle2" }); await p2.waitForSelector("#tab-calendrier");
await p2.evaluate(() => window.pointage.setMonth(2026, 12)); await p2.waitForSelector("#cal");
check("en ligne : session et données gardées après rechargement", (await t2("#kpi-due")) === eur(500));
check("en ligne : chantier toujours au planning après rechargement", (await p2.$(`#cal tr.group[data-g="${o.s}"]`)) !== null);
// la base reçoit la table « plan » : les lignes gardées sur l'appareil y sont versées
await p2.evaluate(() => { const d = JSON.parse(sessionStorage.getItem("fake-db")); d.plan = []; sessionStorage.setItem("fake-db", JSON.stringify(d)); });
await p2.reload({ waitUntil: "networkidle2" }); await p2.waitForSelector("#tab-calendrier");
await p2.evaluate(() => window.pointage.setMonth(2026, 12)); await p2.waitForSelector("#cal");
const planDb = await p2.evaluate(() => JSON.parse(sessionStorage.getItem("fake-db")).plan);
check("en ligne : planning versé dans la base dès que la table existe", planDb.length === 2 && planDb.every((r) => r.month === "2026-12-01" && r.site_id === o.s && !("siteId" in r))
  && planDb.some((r) => r.worker_id === null) && planDb.some((r) => r.worker_id === o.w)
  && (await p2.evaluate(() => window.pointage.store.planLocal === false && localStorage.getItem("pointage-planning-local") === null)), JSON.stringify(planDb));
// un second chantier, sans ouvrier : inscrit dans la table, gardé après rechargement, puis retiré du mois
await p2.click("#new-site-btn"); await p2.waitForSelector("#new-site-dialog");
await p2.type("#ns-name", "Chantier sans ouvrier"); await p2.click("#ns-submit"); await settle2(); await sleep(100);
const sB = await p2.evaluate(() => window.pointage.ref.sites.find((x) => x.name === "Chantier sans ouvrier").id);
const rowB = (await p2.evaluate(() => JSON.parse(sessionStorage.getItem("fake-db")).plan)).find((r) => r.site_id === sB) || {};
check("en ligne : chantier inscrit dans la table plan", rowB.month === "2026-12-01" && rowB.worker_id === null && typeof rowB.id === "string" && (await p2.$(`#cal tr.group[data-g="${sB}"]`)) !== null, JSON.stringify(rowB));
await p2.reload({ waitUntil: "networkidle2" }); await p2.waitForSelector("#tab-calendrier");
await p2.evaluate(() => window.pointage.setMonth(2026, 12)); await p2.waitForSelector("#cal");
check("en ligne : chantier sans ouvrier toujours affiché après rechargement", (await p2.$(`#cal tr.group[data-g="${sB}"]`)) !== null && (await p2.$$(`#cal tr.row[data-g="${sB}"]`)).length === 0);
await p2.click("#del-" + sB); await settle2(); await sleep(100);
check("en ligne : chantier retiré du mois", (await p2.$(`#cal tr.group[data-g="${sB}"]`)) === null
  && !(await p2.evaluate(() => JSON.parse(sessionStorage.getItem("fake-db")).plan)).some((r) => r.site_id === sB));
// commission : envoyée à la base sous ses noms de colonnes ; 400 de main-d'œuvre + 100 de forfait + 5 % de 400 = 520
await p2.click(`#cal button.name-link[data-worker="${o.w}"]`); await p2.waitForSelector("#worker-sheet");
await p2.click("#ws-cp"); await p2.keyboard.type("5"); await p2.keyboard.press("Tab"); await settle2();
await p2.select("#ws-cb", "labour"); await settle2();
const wDb = (await p2.evaluate(() => JSON.parse(sessionStorage.getItem("fake-db")).workers))[0];
check("en ligne : commission enregistrée dans ses colonnes", wDb.commission_pct === 5 && wDb.commission_base === "labour" && !("commissionPct" in wDb), JSON.stringify(wDb));
check("en ligne : total avec commission", (await t2("#ws-total")) === "total à facturer " + eur(520), await t2("#ws-total"));
// montant indiqué : envoyé à la table commission_bases ; 400 + 100 + 5 % de 2 000 = 600
await p2.select("#ws-cb", "custom"); await settle2();
await p2.click("#ws-ca"); await p2.keyboard.type("2000"); await p2.keyboard.press("Tab"); await settle2();
const baseDb = (await p2.evaluate(() => JSON.parse(sessionStorage.getItem("fake-db")).commission_bases))[0] || {};
check("en ligne : montant de commission enregistré dans ses colonnes", baseDb.worker_id === o.w && baseDb.month === "2026-12-01" && baseDb.amount === 2000 && !("workerId" in baseDb)
  && (await p2.evaluate(() => JSON.parse(sessionStorage.getItem("fake-db")).workers[0].commission_base)) === "custom", JSON.stringify(baseDb));
check("en ligne : total avec commission sur le montant indiqué", (await t2("#ws-total")) === "total à facturer " + eur(600), await t2("#ws-total"));
await p2.$eval("#ws-ca", (el) => { el.value = ""; el.dispatchEvent(new Event("change", { bubbles: true })); }); await settle2();
check("en ligne : montant retiré de la base", (await p2.evaluate(() => JSON.parse(sessionStorage.getItem("fake-db")).commission_bases.length)) === 0);
await p2.select("#ws-cb", "total"); await settle2();
// fixe mensuel payé : envoyé dans sa colonne
await p2.click("#ws-pf"); await p2.keyboard.type("3700"); await p2.keyboard.press("Tab"); await settle2();
check("en ligne : fixe mensuel enregistré dans sa colonne", (await p2.evaluate(() => JSON.parse(sessionStorage.getItem("fake-db")).workers[0].pay_fixed_month)) === 3700
  && !("payFixedMonth" in (await p2.evaluate(() => JSON.parse(sessionStorage.getItem("fake-db")).workers[0]))) && (await t2("#ws-pay")).includes(eur(3700)), await t2("#ws-pay"));
await p2.$eval("#ws-pf", (el) => { el.value = ""; el.dispatchEvent(new Event("change", { bubbles: true })); }); await settle2();
await p2.$eval("#ws-cp", (el) => { el.value = ""; el.dispatchEvent(new Event("change", { bubbles: true })); }); await settle2();
// forfait facturé, mois de départ et patron : envoyés dans leurs colonnes ; montant du mois dans sa table
await p2.click("#ws-bf"); await p2.keyboard.type("3700"); await p2.keyboard.press("Tab"); await settle2();
await p2.click("#ws-np"); await settle2();
const wF = (await p2.evaluate(() => JSON.parse(sessionStorage.getItem("fake-db")).workers))[0];
check("en ligne : forfait, mois de départ et patron enregistrés dans leurs colonnes", wF.bill_fixed_month === 3700 && wF.bill_fixed_from === "2026-12-01" && wF.no_pay === true
  && !("billFixedMonth" in wF) && !("noPay" in wF), JSON.stringify(wF));
check("en ligne : forfait facturé, rien à payer", (await t2("#ws-total")) === "total à facturer " + eur(3800) && (await t2("#ws-pay")).includes(eur(0)), await t2("#ws-month"));
await p2.click("#ws-bm"); await p2.keyboard.type("4200"); await p2.keyboard.press("Tab"); await settle2();
const bmDb = (await p2.evaluate(() => JSON.parse(sessionStorage.getItem("fake-db")).bill_fixed_months))[0] || {};
check("en ligne : montant du mois enregistré dans ses colonnes", bmDb.worker_id === o.w && bmDb.month === "2026-12-01" && bmDb.amount === 4200 && !("workerId" in bmDb)
  && (await t2("#ws-total")) === "total à facturer " + eur(4300), JSON.stringify(bmDb));
await p2.$eval("#ws-bm", (el) => { el.value = ""; el.dispatchEvent(new Event("change", { bubbles: true })); }); await settle2();
check("en ligne : montant du mois retiré de la base", (await p2.evaluate(() => JSON.parse(sessionStorage.getItem("fake-db")).bill_fixed_months.length)) === 0);
// retenue par jour V : dans sa colonne ; un V du calendrier part dans la table des jours V
await p2.click("#ws-bo"); await p2.keyboard.type("142"); await p2.keyboard.press("Tab"); await settle2();
check("en ligne : retenue par jour V enregistrée dans sa colonne", (await p2.evaluate(() => JSON.parse(sessionStorage.getItem("fake-db")).workers[0].bill_fixed_off)) === 142);
await p2.evaluate(async (o) => { await window.pointage.setAbsence("2026-12-18", o.w, o.s, true); }, o); await settle2();
const absDb = (await p2.evaluate(() => JSON.parse(sessionStorage.getItem("fake-db")).absences))[0] || {};
check("en ligne : jour V enregistré dans ses colonnes, retenue appliquée", absDb.worker_id === o.w && absDb.day === "2026-12-18" && absDb.site_id === o.s && !("workerId" in absDb) && !("date" in absDb)
  && (await p2.evaluate((id) => window.pointage.summary.workers.get(id).labour, o.w)) === 3558, JSON.stringify(absDb));
await p2.evaluate(async (o) => { await window.pointage.setAbsence("2026-12-18", o.w, o.s, false); }, o); await settle2();
check("en ligne : jour V retiré de la base", (await p2.evaluate(() => JSON.parse(sessionStorage.getItem("fake-db")).absences.length)) === 0);
await p2.$eval("#ws-bo", (el) => { el.value = ""; el.dispatchEvent(new Event("change", { bubbles: true })); }); await settle2();
await p2.click("#ws-np"); await settle2();
await p2.$eval("#ws-bf", (el) => { el.value = ""; el.dispatchEvent(new Event("change", { bubbles: true })); }); await settle2();
check("en ligne : forfait retiré, retour aux heures × tarif", (await p2.evaluate(() => JSON.parse(sessionStorage.getItem("fake-db")).workers[0].bill_fixed_month)) === 0 && (await t2("#ws-total")) === "total à facturer " + eur(500), await t2("#ws-total"));
await p2.click("#ws-close"); await sleep(150);
await noLeak("calendrier en ligne", p2);
await p2.screenshot({ path: new URL("shots/15-en-ligne.png", import.meta.url).pathname });
// comptes : un administrateur crée un compte avec identifiant et mot de passe ; la personne se connecte avec
await p2.click("#tab-parametres"); await p2.click("#set-comptes"); await p2.waitForSelector("#accounts-table");
check("comptes : l'administrateur se voit dans la liste", (await t2("#accounts-table")).includes("encodeur@exemple.be") && (await t2("#accounts-table")).includes("Vous"));
await p2.type("#acc-id", "Sergey"); await p2.type("#acc-pw", "court"); await p2.click("#acc-submit"); await sleep(150);
check("comptes : mot de passe trop court refusé", (await p2.$('#accounts-table tr[data-id="sergey"]')) === null);
await p2.$eval("#acc-pw", (el) => { el.value = ""; }); await p2.type("#acc-pw", "essai-compte-123"); await p2.click("#acc-submit");
await p2.waitForSelector('#accounts-table tr[data-id="sergey"]');
check("comptes : compte créé avec le rôle encodeur", (await t2('#accounts-table tr[data-id="sergey"]')).includes("Encodeur"));
await noLeak("comptes", p2); await p2.screenshot({ path: new URL("shots/19-comptes.png", import.meta.url).pathname });
await p2.click("#sign-out"); await p2.waitForSelector("#login-email");
await p2.type("#login-email", "Sergey"); await p2.type("#login-password", "essai-compte-123"); await p2.click("#login-submit");
await p2.waitForSelector("#tab-calendrier");
check("comptes : connexion par identifiant", (await t2("#account-name")) === "sergey", await t2("#account-name"));
check("comptes : l'encodeur voit les données", (await p2.evaluate(() => window.pointage.ref.workers.length)) === 1);
await p2.click("#tab-parametres"); await p2.click("#set-comptes"); await sleep(150);
check("comptes : gestion réservée aux administrateurs", (await t2("#view")).includes("Seul un administrateur") && (await p2.$("#acc-id")) === null);
await p2.click("#sign-out"); await p2.waitForSelector("#login-email");
await p2.type("#login-email", "encodeur@exemple.be"); await p2.type("#login-password", "essai-local-123"); await p2.click("#login-submit");
await p2.waitForSelector("#tab-calendrier");
await p2.click("#sign-out"); await p2.waitForSelector("#login-email");
check("en ligne : déconnexion", (await p2.$("#tab-calendrier")) === null);
// base sans droits (schema.sql pas exécuté) : message clair au lieu d'un écran figé, puis reprise
await p2.evaluate(() => sessionStorage.setItem("fake-break", "1"));
await p2.type("#login-email", "encodeur@exemple.be"); await p2.type("#login-password", "essai-local-123"); await p2.click("#login-submit");
await p2.waitForSelector("#fatal");
check("en ligne : base non prête expliquée", (await t2("#fatal-message")).includes("Relancez supabase/schema.sql"), await t2("#fatal-message"));
await noLeak("écran d'erreur", p2);
await p2.evaluate(() => sessionStorage.removeItem("fake-break"));
await p2.click("#fatal-retry"); await p2.waitForSelector("#tab-calendrier");
check("en ligne : reprise après correction", true);
// compte connecté mais absent de la liste des comptes autorisés
await p2.click("#sign-out"); await p2.waitForSelector("#login-email");
await p2.evaluate(() => sessionStorage.setItem("fake-denied", "1"));
await p2.type("#login-email", "inconnu@exemple.be"); await p2.type("#login-password", "essai-local-123"); await p2.click("#login-submit");
await p2.waitForSelector("#fatal");
check("en ligne : compte non autorisé arrêté", (await t2("#fatal-message")).includes("n'est pas autorisé") && (await p2.$("#fatal-signout")) !== null, await t2("#fatal-message"));
const seen2 = await p2.evaluate(() => [...window.__i18nCollect]);
await ctx2.close();

// --- 12. Vue téléphone : écran du Samsung Galaxy A55 (412 × 892), puis 360 px de large
const ctx3 = await browser.createBrowserContext();
const p3 = await ctx3.newPage();
await p3.setViewport({ width: 412, height: 892, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
p3.on("pageerror", (e) => problems.push("pageerror (téléphone): " + e.message));
await p3.setRequestInterception(true);
p3.on("request", (req) => (req.url().endsWith("/js/config.js")
  ? req.respond({ contentType: "text/javascript", body: 'window.POINTAGE_CONFIG = { supabaseUrl: "", supabaseKey: "" };' }) : req.continue()));
await p3.goto(URL0, { waitUntil: "networkidle2" });
await p3.evaluate(async () => { const a = window.pointage; a.store.seedExample(2026, 12); a.today = "2026-12-07"; a.day = "2026-12-07"; await a.loadRef(); await a.setMonth(2026, 12); });
await p3.waitForSelector("#cal");
const t3 = (sel) => p3.$eval(sel, (el) => el.textContent.replace(/[  ]/g, " ").trim());
const settle3 = async () => { await p3.evaluate(() => window.pointage.queue); await sleep(60); };
const fits = (pg) => pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const barTop = () => p3.$eval(".topbar", (el) => Math.round(el.getBoundingClientRect().top));
const shownDays = () => p3.$$eval("#cal thead th.day", (l) => l.filter((el) => el.offsetParent !== null).map((el) => el.textContent.replace(/\D/g, "")));
check("téléphone : la page ne dépasse pas l'écran", await fits(p3));
check("téléphone : semaine en cours affichée, 7 jours", (await shownDays()).join(",") === "7,8,9,10,11,12,13" && (await t3("#week-label")) === "7 – 13 décembre 2026", (await shownDays()).join(","));
check("téléphone : colonnes de totaux masquées, total sous le nom", (await p3.$eval("#cal thead th.amt", (el) => el.offsetParent === null))
  && (await p3.$eval("#cal tr.row .row-sum", (el) => el.offsetParent !== null && /h · .*€/.test(el.textContent))));
check("téléphone : bandeau du chantier sur toute la largeur", await p3.$eval("#cal tr.group th.name", (el) => el.colSpan === 8 && el.getBoundingClientRect().width > 400));
// la barre du haut reste visible quand on fait défiler, les onglets restent en bas
await p3.evaluate(() => window.scrollTo(0, 600)); await sleep(150);
check("téléphone : barre du haut toujours visible", (await barTop()) === 0, String(await barTop()));
check("téléphone : onglets fixés en bas", await p3.$eval("#tab-jour", (el) => { const r = el.getBoundingClientRect(); return Math.abs(r.bottom - window.innerHeight) < 2 && r.width > 60; }));
check("téléphone : en-tête des jours sous la barre", await p3.$eval('#cal thead th.day[data-w="1"]', (el) => Math.abs(el.getBoundingClientRect().top - document.querySelector(".topbar").getBoundingClientRect().bottom) < 2));
await p3.screenshot({ path: new URL("shots/20-telephone-calendrier.png", import.meta.url).pathname });
await p3.evaluate(() => window.scrollTo(0, 0));
// saisie dans la semaine affichée
const phoneIds = await p3.evaluate(() => { const a = window.pointage; return { s: a.ref.sites.find((x) => x.name.startsWith("Usine")).id, w: a.ref.workers.find((x) => x.name === "Ouvrier exemple 1").id }; });
const dueBefore = await t3("#kpi-due");
await p3.click(`#c-${phoneIds.s}-${phoneIds.w}-8`); await p3.keyboard.type("2"); await p3.keyboard.press("Enter"); await settle3();
check("téléphone : heures saisies dans la semaine", (await p3.evaluate((o) => window.pointage.entries.some((e) => e.date === "2026-12-08" && e.siteId === o.s && e.workerId === o.w && Number(e.hours) === 2), phoneIds))
  && (await t3("#kpi-due")) !== dueBefore);
// semaines : suivante, puis jusqu'au mois suivant, puis retour
await p3.click("#week-next"); await sleep(80);
check("téléphone : semaine suivante", (await shownDays()).join(",") === "14,15,16,17,18,19,20" && (await t3("#week-label")) === "14 – 20 décembre 2026");
await p3.click("#week-next"); await p3.click("#week-next"); await sleep(80);
check("téléphone : dernière semaine, 4 jours, bandeau ajusté", (await shownDays()).join(",") === "28,29,30,31" && (await p3.$eval("#cal tr.group th.name", (el) => el.colSpan === 5)) && (await fits(p3)));
await p3.click("#week-next"); await sleep(250);
check("téléphone : après la dernière semaine, mois suivant", (await t3("#month-label")) === "Janvier 2027" && (await p3.evaluate(() => window.pointage.ui.cal.weeks["2027-01"])) === 0);
await p3.evaluate(() => window.pointage.setMonth(2026, 12)); await p3.waitForSelector("#cal");
await p3.click("#week-prev"); await sleep(80); await p3.click("#week-prev"); await sleep(80); await p3.click("#week-prev"); await sleep(80);
check("téléphone : retour à la semaine du 7", (await t3("#week-label")) === "7 – 13 décembre 2026", await t3("#week-label"));
// ajout d'un chantier : il apparaît et la barre du haut reste en place
await p3.click("#new-site-btn"); await p3.waitForSelector("#ns-name");
await p3.type("#ns-name", "Chantier du téléphone"); await p3.click("#ns-submit"); await settle3(); await sleep(400);
const sTel = await p3.evaluate(() => window.pointage.ref.sites.find((x) => x.name === "Chantier du téléphone").id);
check("téléphone : chantier ajouté visible, barre toujours en haut", (await p3.$(`#cal tr.group[data-g="${sTel}"]`)) !== null && (await barTop()) <= 45, String(await barTop()));
await p3.select("#add-" + sTel, phoneIds.w); await p3.waitForSelector(`#c-${sTel}-${phoneIds.w}-7`); await sleep(150);
check("téléphone : ouvrier ajouté, curseur dans la semaine affichée", (await p3.evaluate(() => document.activeElement.id)) === `c-${sTel}-${phoneIds.w}-7`, await p3.evaluate(() => document.activeElement.id));
await p3.evaluate(() => document.activeElement.blur());
// menu : langue, thème
check("téléphone : langue et thème rangés derrière le menu", await p3.$eval("#lang-toggle", (el) => el.offsetParent === null));
await p3.evaluate(() => window.scrollTo(0, 0)); await p3.click("#menu-btn"); await sleep(80);
check("téléphone : menu ouvert", (await p3.$eval("#lang-toggle", (el) => el.offsetParent !== null)) && (await p3.$eval("#menu-btn", (el) => el.getAttribute("aria-expanded"))) === "true");
await p3.click("#lang-toggle"); await p3.waitForSelector("#cal");
await ru("calendrier sur téléphone", p3);
check("téléphone : onglets russes sans débordement", await fits(p3));
await p3.screenshot({ path: new URL("shots/21-telephone-russe.png", import.meta.url).pathname });
await p3.click("#menu-btn"); await sleep(80); await p3.click("#lang-toggle"); await p3.waitForSelector("#cal");
// chaque écran tient dans la largeur
for (const tab of ["jour", "frais", "releves", "paie", "parametres"]) {
  await p3.click("#tab-" + tab); await sleep(200);
  check("téléphone : écran « " + tab + " » sans débordement", await fits(p3));
  if ((await leaks(p3)).length) check("téléphone : texte parasite sur " + tab, false, (await leaks(p3)).join(" | "));
}
await p3.click("#tab-jour"); await p3.waitForSelector("#day-table");
check("téléphone : jour en cartes", await p3.$eval("#day-table tbody tr", (el) => getComputedStyle(el).display === "grid" && el.getBoundingClientRect().width <= window.innerWidth));
await p3.screenshot({ path: new URL("shots/22-telephone-jour.png", import.meta.url).pathname });
await p3.click("#tab-releves"); await p3.waitForSelector("#st-workers");
check("téléphone : relevés réduits au nom, aux heures et au total", (await p3.$$eval("#st-workers thead th", (l) => l.filter((el) => el.offsetParent !== null).map((el) => el.textContent))).join("|") === "Ouvrier|Total h|Total à facturer");
await p3.click("#tab-paie"); await p3.waitForSelector("#pay-table");
await p3.click("#pay-margin-tile"); await p3.waitForSelector("#margin-dialog"); await sleep(150);
check("téléphone : explication de la marge en plein écran, sans débordement", (await p3.$eval("#margin-dialog", (el) => Math.round(el.getBoundingClientRect().width) === window.innerWidth))
  && (await p3.$eval(".modal-back", (el) => el.scrollWidth <= el.clientWidth)) && (await fits(p3)));
await p3.screenshot({ path: new URL("shots/25-telephone-marge.png", import.meta.url).pathname });
await p3.evaluate(() => document.querySelector("#margin-dialog .modal-head button").click()); await sleep(150);
check("téléphone : paie réduite au nom, au total à payer et à la marge", (await p3.$$eval("#pay-table thead th", (l) => l.filter((el) => el.offsetParent !== null).map((el) => el.textContent))).join("|") === "Ouvrier|Total à payer|Marge");
check("téléphone : six onglets lisibles, sans chevauchement", await p3.$$eval(".tabs .tab", (l) => l.length === 6 && l.every((el) => el.scrollWidth <= el.clientWidth + 1)));
await p3.screenshot({ path: new URL("shots/24-telephone-paie.png", import.meta.url).pathname });
// fiche en plein écran, titre toujours visible
await p3.click("#tab-calendrier"); await p3.waitForSelector("#cal");
await p3.evaluate(() => document.querySelector("#cal tr.row button.name-link").click()); await p3.waitForSelector("#worker-sheet"); await sleep(150);
check("téléphone : fiche en plein écran", await p3.$eval("#worker-sheet", (el) => { const r = el.getBoundingClientRect(); return Math.round(r.width) === window.innerWidth && Math.round(r.left) === 0; }));
await p3.evaluate(() => document.querySelector(".modal-back").scrollTo(0, 900)); await sleep(120);
check("téléphone : titre de la fiche toujours visible", await p3.$eval("#worker-sheet .modal-head", (el) => Math.round(el.getBoundingClientRect().top) === 0));
check("téléphone : fiche sans débordement", await p3.$eval(".modal-back", (el) => el.scrollWidth <= el.clientWidth));
await p3.screenshot({ path: new URL("shots/23-telephone-fiche.png", import.meta.url).pathname });
await p3.evaluate(() => document.querySelector("#worker-sheet .modal-head button").click()); await sleep(200);
// écran étroit (360 px) et retour en grand écran
await p3.setViewport({ width: 360, height: 740, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }); await sleep(300);
await p3.waitForSelector("#cal");
check("téléphone étroit : tout tient en 360 px", (await fits(p3)) && (await shownDays()).length === 7);
await ctx3.close();
// le grand écran garde la grille du mois entier
await page.setViewport({ width: 1500, height: 950 }); await sleep(250);
await page.evaluate(async () => { const a = window.pointage; a.go("calendrier"); await a.setMonth(2026, 12); }); await page.waitForSelector("#cal");
check("retour en grand écran : la barre reprend sa forme", await page.$eval("#tab-jour", (el) => el.getBoundingClientRect().top < 120));
check("grand écran : mois entier, pas de vue par semaine", (await page.$$eval("#cal thead th.day", (l) => l.filter((el) => el.offsetParent !== null).length)) === 31
  && (await page.$eval("#week-nav", (el) => el.offsetParent === null)) && (await page.$eval("#menu-btn", (el) => el.offsetParent === null)));

const seen = new Set([...(await page.evaluate(() => [...window.__i18nCollect])), ...seen2]);
if (process.env.COLLECT) (await import("node:fs")).writeFileSync(process.env.COLLECT, JSON.stringify([...seen].sort(), null, 0));
check("aucune erreur JavaScript", problems.length === 0, problems.join(" | "));
console.log(`\n${pass} vérifications réussies, ${fail} échec(s)`);
await browser.close(); server.kill();
process.exit(fail ? 1 : 0);
