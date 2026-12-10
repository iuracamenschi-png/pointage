// Fiche d'un ouvrier : tarif de base par type de lieu, tarifs propres à un lieu, frais fixes, identité.
// S'ouvre d'un clic sur son nom, depuis n'importe quel écran. Chaque champ s'enregistre dès qu'on le quitte.
import { T, tr } from "../i18n.js?v=e8c7d271fce6";
import { DAY_LABELS, DAY_TYPES } from "../calc.js?v=e8c7d271fce6";
import { h, fill, fmtEur, fmtNum, fmtField, readMoney, parseMoney, toast, select, byName, openModal } from "../ui.js?v=e8c7d271fce6";
import { overrideRow, overrideHead } from "./rategrid.js?v=e8c7d271fce6";
import { openMarginDialog } from "./margin.js?v=e8c7d271fce6";

export function openWorkerSheet(app, workerId, opts = {}) {
  const found = app.ctx.workers.get(workerId);
  if (!found) { toast("Cet ouvrier n'existe plus.", "error"); return null; }
  const worker = { ...found };
  let changed = false;
  let modal = null;
  // Enregistrements lancés depuis la fiche : on attend qu'ils soient finis avant de rafraîchir l'écran du dessous.
  let ops = Promise.resolve();
  const tracked = (fn) => (...args) => { const p = fn(...args); ops = ops.then(() => p).catch(() => {}); return p; };

  const rateOf = (typeId) => app.ctx.rates.get(workerId + "|" + typeId) || { workerId, typeId, weekday: null, saturday: null, sunday: null, holiday: null };
  const types = [...app.ref.types].sort(byName);

  // ---------------------------------------------------------------- identité et frais fixes
  const nameIn = h("input", { type: "text", id: "ws-name", value: worker.name || "", maxlength: "80" });
  const roleIn = h("input", { type: "text", id: "ws-role", value: worker.role || "", maxlength: "60", placeholder: "Soudeur, monteur…" });
  const activeIn = h("input", { type: "checkbox", id: "ws-active", checked: worker.active !== false });
  const fdIn = h("input", { type: "text", inputmode: "decimal", class: "money", id: "ws-fd", value: fmtField(worker.fixedDay || ""), placeholder: "0" });
  const fmIn = h("input", { type: "text", inputmode: "decimal", class: "money", id: "ws-fm", value: fmtField(worker.fixedMonth || ""), placeholder: "0" });
  const cpIn = h("input", { type: "text", inputmode: "decimal", class: "money", id: "ws-cp", value: fmtField(worker.commissionPct || ""), placeholder: "0" });
  const baseOf = (v) => (v === "labour" || v === "custom" ? v : "total");
  const cbIn = select({ id: "ws-cb", value: baseOf(worker.commissionBase) },
    [{ value: "total", label: "Total à facturer" }, { value: "labour", label: "Main-d'œuvre seule" }, { value: "custom", label: "Un montant que j'indique" }]);
  // Montant indiqué à la main : il vaut pour le mois affiché, et se retape chaque mois.
  const monthLc = app.monthLabel().replace(/^./, (ch) => ch.toLowerCase());
  const monthBase = () => { const b = app.bases.find((x) => x.workerId === workerId && x.month === app.monthRange()[0]); return b ? fmtField(b.amount) : ""; };
  const caIn = h("input", { type: "text", inputmode: "decimal", class: "money", id: "ws-ca", value: monthBase(), placeholder: "0" });
  const caField = h("div", { class: "field", id: "ws-ca-field", hidden: baseOf(worker.commissionBase) !== "custom" },
    h("label", { for: "ws-ca" }, T`Montant pour ${monthLc} (€)`), caIn);
  const saveBase = tracked(async () => {
    const amount = readMoney(caIn);
    if (amount === undefined) { caIn.value = monthBase(); return; }
    try { await app.setCommissionBase(workerId, amount); changed = true; refresh(); }
    catch (err) { toast("Non enregistré : " + err.message, "error"); caIn.value = monthBase(); }
  });
  caIn.addEventListener("change", saveBase);
  const pfIn = h("input", { type: "text", inputmode: "decimal", class: "money", id: "ws-pf", value: fmtField(worker.payFixedMonth || ""), placeholder: "0" });
  // Forfait facturé par mois : à la place des heures × tarif, d'office à partir d'un mois, sauf montant tapé pour le mois affiché.
  const monthOf = (d) => (d ? String(d).slice(0, 7) : "");
  const bfIn = h("input", { type: "text", inputmode: "decimal", class: "money", id: "ws-bf", value: fmtField(worker.billFixedMonth || ""), placeholder: "0" });
  const bffIn = h("input", { type: "month", id: "ws-bff", value: monthOf(worker.billFixedFrom), placeholder: "AAAA-MM" });
  const boIn = h("input", { type: "text", inputmode: "decimal", class: "money", id: "ws-bo", value: fmtField(worker.billFixedOff || ""), placeholder: "0" });
  const npIn = h("input", { type: "checkbox", id: "ws-np", checked: !!worker.noPay });
  const monthBill = () => { const b = app.billMonths.find((x) => x.workerId === workerId && x.month === app.monthRange()[0]); return b ? fmtField(b.amount) : ""; };
  const bmIn = h("input", { type: "text", inputmode: "decimal", class: "money", id: "ws-bm", value: monthBill(), placeholder: "forfait" });
  const bmField = h("div", { class: "field", id: "ws-bm-field", hidden: !(worker.billFixedMonth > 0) },
    h("label", { for: "ws-bm" }, T`Facturé pour ${monthLc} (€)`), bmIn);
  const saveBillMonth = tracked(async () => {
    const amount = readMoney(bmIn);
    if (amount === undefined) { bmIn.value = monthBill(); return; }
    try { await app.setBillMonth(workerId, amount); changed = true; bmIn.value = monthBill(); refresh(); }
    catch (err) { toast("Non enregistré : " + err.message, "error"); bmIn.value = monthBill(); }
  });
  bmIn.addEventListener("change", saveBillMonth);
  const resetIdentity = () => {
    pfIn.value = fmtField(worker.payFixedMonth || "");
    bfIn.value = fmtField(worker.billFixedMonth || ""); bffIn.value = monthOf(worker.billFixedFrom); npIn.checked = !!worker.noPay;
    boIn.value = fmtField(worker.billFixedOff || "");
    bmField.hidden = !(worker.billFixedMonth > 0);
    nameIn.value = worker.name || ""; roleIn.value = worker.role || ""; activeIn.checked = worker.active !== false;
    fdIn.value = fmtField(worker.fixedDay || ""); fmIn.value = fmtField(worker.fixedMonth || "");
    cpIn.value = fmtField(worker.commissionPct || ""); cbIn.value = baseOf(worker.commissionBase);
    caField.hidden = cbIn.value !== "custom";
  };
  const saveIdentity = tracked(async () => {
    if (!nameIn.value.trim()) { toast("Le nom ne peut pas être vide.", "error"); resetIdentity(); return; }
    const d = readMoney(fdIn, { allowEmpty: false }), m = readMoney(fmIn, { allowEmpty: false });
    const pf = readMoney(pfIn, { allowEmpty: false });
    const bf = readMoney(bfIn, { allowEmpty: false });
    const bo = readMoney(boIn, { allowEmpty: false });
    if (d === undefined || m === undefined || pf === undefined || bf === undefined || bo === undefined) { resetIdentity(); return; }
    let from = bffIn.value.trim();
    if (from && !/^\d{4}-(0[1-9]|1[0-2])$/.test(from)) { toast("Mois non valide : écrivez l'année et le mois, par exemple 2026-11.", "error"); resetIdentity(); return; }
    // Forfait posé pour la première fois : dû d'office à partir du mois affiché, sauf autre choix.
    if (bf > 0 && !(worker.billFixedMonth > 0) && !from) from = app.monthKey();
    const pct = parseMoney(cpIn.value.replace("%", "")) ?? 0;
    if (Number.isNaN(pct) || pct < 0 || pct > 100) { toast("Commission non valide : un pourcentage entre 0 et 100, par exemple 5 ou 7,5.", "error"); resetIdentity(); return; }
    const next = { ...worker, name: nameIn.value.trim(), role: roleIn.value.trim() || null, fixedDay: d, fixedMonth: m,
      commissionPct: pct, commissionBase: baseOf(cbIn.value), payFixedMonth: pf,
      billFixedMonth: bf, billFixedFrom: from ? from + "-01" : null, billFixedOff: bo, noPay: npIn.checked, active: activeIn.checked };
    try {
      await app.saveRef("workers", next);
      Object.assign(worker, next);
      changed = true;
      caField.hidden = next.commissionBase !== "custom";
      bffIn.value = monthOf(next.billFixedFrom); bmField.hidden = !(next.billFixedMonth > 0);
      refresh();
    } catch (err) { toast("Non enregistré : " + err.message, "error"); resetIdentity(); }
  });
  for (const el of [nameIn, roleIn, activeIn, fdIn, fmIn, cpIn, cbIn, pfIn, bfIn, bffIn, boIn, npIn]) el.addEventListener("change", saveIdentity);

  // ---------------------------------------------------------------- ce que je paie à l'ouvrier, par type de lieu
  const payOf = (typeId) => app.ctx.payRates.get(workerId + "|" + typeId) || { workerId, typeId, weekday: null, saturday: null, sunday: null, holiday: null };
  const payInputs = new Map();
  const payRows = types.map((t) => h("tr", null, h("th", { scope: "row" }, t.name), DAY_TYPES.map((d) => {
    const input = h("input", { type: "text", inputmode: "decimal", class: "money", id: `ws-p-${t.id}-${d}`, value: fmtField(payOf(t.id)[d]),
      "aria-label": T`Tarif payé ${t.name}, ${DAY_LABELS[d]}` });
    payInputs.set(t.id + "|" + d, input);
    input.addEventListener("change", tracked(async () => {
      const v = readMoney(input);
      if (v === undefined) { input.value = fmtField(payOf(t.id)[d]); return; }
      input.value = fmtField(v);
      try { await app.saveRef("payRates", { ...payOf(t.id), [d]: v }); changed = true; refresh(); }
      catch (err) { toast("Non enregistré : " + err.message, "error"); input.value = fmtField(payOf(t.id)[d]); }
    }));
    return h("td", { class: "num" }, input);
  })));
  const payFillBtn = h("button", { type: "button", class: "btn small", id: "ws-pfill", onclick: tracked(async () => {
    const todo = types.map((t) => payOf(t.id)).filter((r) => r.weekday > 0 && DAY_TYPES.some((d) => !(r[d] > 0)));
    if (!todo.length) { toast("Aucune case vide à compléter : renseignez d'abord le tarif semaine.", "info"); return; }
    try {
      for (const r of todo) {
        await app.saveRef("payRates", { ...r, saturday: r.saturday > 0 ? r.saturday : r.weekday, sunday: r.sunday > 0 ? r.sunday : r.weekday, holiday: r.holiday > 0 ? r.holiday : r.weekday });
      }
      changed = true;
      for (const t of types) for (const d of DAY_TYPES) payInputs.get(t.id + "|" + d).value = fmtField(payOf(t.id)[d]);
      refresh();
    } catch (err) { toast("Non enregistré : " + err.message, "error"); }
  }) }, "Recopier le tarif semaine dans les cases vides");

  // ---------------------------------------------------------------- tarifs facturés, par type de lieu
  const rateInputs = new Map();
  const rateRows = types.map((t) => h("tr", null, h("th", { scope: "row" }, t.name), DAY_TYPES.map((d) => {
    const input = h("input", { type: "text", inputmode: "decimal", class: "money", id: `ws-r-${t.id}-${d}`, value: fmtField(rateOf(t.id)[d]),
      "aria-label": T`Tarif ${t.name}, ${DAY_LABELS[d]}` });
    rateInputs.set(t.id + "|" + d, input);
    input.addEventListener("change", tracked(async () => {
      const v = readMoney(input);
      if (v === undefined) { input.value = fmtField(rateOf(t.id)[d]); return; }
      input.value = fmtField(v);
      try { await app.saveRef("rates", { ...rateOf(t.id), [d]: v }); changed = true; syncSites(); refresh(); }
      catch (err) { toast("Non enregistré : " + err.message, "error"); input.value = fmtField(rateOf(t.id)[d]); }
    }));
    return h("td", { class: "num" }, input);
  })));
  const fillBtn = h("button", { type: "button", class: "btn small", id: "ws-fill", onclick: tracked(async () => {
    const todo = types.map((t) => rateOf(t.id)).filter((r) => r.weekday > 0 && DAY_TYPES.some((d) => !(r[d] > 0)));
    if (!todo.length) { toast("Aucune case vide à compléter : renseignez d'abord le tarif semaine.", "info"); return; }
    try {
      for (const r of todo) {
        await app.saveRef("rates", { ...r, saturday: r.saturday > 0 ? r.saturday : r.weekday, sunday: r.sunday > 0 ? r.sunday : r.weekday, holiday: r.holiday > 0 ? r.holiday : r.weekday });
      }
      changed = true;
      for (const t of types) for (const d of DAY_TYPES) rateInputs.get(t.id + "|" + d).value = fmtField(rateOf(t.id)[d]);
      syncSites();
      refresh();
    } catch (err) { toast("Incomplet : " + err.message, "error"); }
  }) }, "Recopier le tarif semaine dans les cases vides");

  // ---------------------------------------------------------------- tarifs propres à un lieu
  // Tous les lieux actifs sont listés : case vide = tarif de base, case remplie = tarif propre à ce lieu.
  const siteRows = app.ref.sites
    .filter((x) => x.active !== false || app.ctx.siteRates.has(workerId + "|" + x.id))
    .sort((x, y) => app.typeName(x.typeId).localeCompare(app.typeName(y.typeId), "fr") || byName(x, y))
    .map((x) => overrideRow(app, { workerId, siteId: x.id, label: x.name, meta: app.typeName(x.typeId), idPrefix: "ws-sr-" + x.id, tracked,
      onSaved: () => { changed = true; refresh(); } }));
  const syncSites = () => { for (const r of siteRows) r.sync(); };
  const siteFilter = h("input", { type: "search", id: "ws-site-filter", placeholder: "Filtrer les lieux…", "aria-label": "Filtrer les lieux",
    oninput: () => { const q = siteFilter.value.trim().toLowerCase(); for (const r of siteRows) r.tr.hidden = !!q && !r.tr.dataset.text.includes(q); } });

  // ---------------------------------------------------------------- résumé du mois
  const monthLine = h("p", { class: "sheet-month", id: "ws-month" });
  function refresh() {
    if (modal) modal.box.querySelector(".modal-head h2").textContent = worker.name;
    const s = app.summary.workers.get(workerId);
    if (!s) {
      fill(monthLine, T`${app.monthLabel()} : aucune heure ni frais encodé.`,
        baseOf(worker.commissionBase) === "custom" && worker.commissionPct > 0 && !monthBase()
          ? h("span", { class: "chip warn", id: "ws-commission-missing" }, "Commission : montant à indiquer") : null);
      return;
    }
    fill(monthLine, T`${app.monthLabel()} : ${fmtNum(s.hoursTotal)} h · main-d'œuvre ${fmtEur(s.labour)} · frais fixes ${fmtEur(s.fixed)} · à rembourser ${fmtEur(s.refund)} · `,
      h("strong", { id: "ws-total" }, "total à facturer " + fmtEur(s.total)),
      h("span", { id: "ws-pay" }, T` · à payer à l'ouvrier ${fmtEur(s.payTotal)} · `,
        h("button", { type: "button", class: "link" + (s.margin < 0 ? " neg" : ""), id: "ws-margin", title: "Voir d'où vient la marge", onclick: () => openMarginDialog(app, workerId) }, T`marge ${fmtEur(s.margin)}`)),
      s.billMode !== "hourly" ? h("span", { class: "chip", id: "ws-bill-mode" }, s.billMode === "over" ? "Forfait dépassé par les heures au tarif" : s.billMode === "forced" ? "Montant du mois indiqué" : "Au forfait") : null,
      s.billCut ? h("span", { class: "chip", id: "ws-v-chip" }, T`${s.absentDays} jour${s.absentDays > 1 ? "s" : ""} V : − ${fmtEur(s.billCut)}`) : null,
      s.noPay ? h("span", { class: "chip", id: "ws-nopay-chip" }, "Patron, sans salaire") : null,
      s.payMissing ? h("span", { class: "chip warn", id: "ws-pay-missing" }, T`${s.payMissing} ligne${s.payMissing > 1 ? "s" : ""} sans tarif payé`) : null,
      s.missing ? h("span", { class: "chip warn" }, T`${s.missing} ligne${s.missing > 1 ? "s" : ""} sans tarif`) : null,
      s.commissionMissing ? h("span", { class: "chip warn", id: "ws-commission-missing" }, "Commission : montant à indiquer") : null);
  }

  const body = h("div", { class: "sheet" },
    monthLine,
    h("section", { class: "sheet-section" },
      h("h3", null, "Tarif facturé au client (€/h)"),
      types.length ? h("div", { class: "sheet-scroll" }, h("table", { class: "list form-table sheet-table", id: "ws-rates" },
        h("thead", null, h("tr", null, h("th", null, "Type de lieu"), DAY_TYPES.map((d) => h("th", { class: "num" }, DAY_LABELS[d])))),
        h("tbody", null, rateRows))) : h("p", { class: "muted" }, "Créez d'abord un type de lieu dans Paramètres > Lieux."),
      h("div", { class: "form-row" }, fillBtn, h("span", { class: "muted hint" }, "S'applique à tous les lieux de ce type, sauf tarif propre ci-dessous. Une case vide = pas de tarif : heures signalées et comptées à 0 €.")),
      h("div", { class: "form-row", id: "ws-forfait" },
        h("div", { class: "field narrow" }, h("label", { for: "ws-bf" }, "Forfait facturé par mois (€)"), bfIn),
        h("div", { class: "field" }, h("label", { for: "ws-bff" }, "D'office depuis"), bffIn),
        h("div", { class: "field narrow" }, h("label", { for: "ws-bo" }, "Retenue par jour V (€)"), boIn),
        bmField,
        h("span", { class: "muted hint" }, "Forfait : facturé chaque mois à la place des heures × tarif, et réparti sur les lieux au prorata des heures. Si les heures au tarif ci-dessus dépassent le forfait, ce sont elles qui sont facturées : laissez vide le tarif des lieux dont les heures ne servent qu'à répartir le forfait. « D'office depuis » : à partir de ce mois, le forfait compte même sans heures encodées, tant que l'ouvrier est actif. Sauf indication contraire : tapez un autre montant pour le mois affiché ; vide = le forfait. Jour V : un « V » tapé dans une case du calendrier marque un jour non travaillé et retire cette retenue du forfait du mois."))),
    h("section", { class: "sheet-section", id: "ws-pay-section" },
      h("h3", null, "Ce que je paie à l'ouvrier (€/h)"),
      h("div", { class: "form-row" }, h("label", { class: "check", for: "ws-np" }, npIn, h("span", null, "Patron : pas de salaire à payer")),
        h("span", { class: "muted hint" }, "Coché : rien n'est compté dans la paie pour lui, et tout ce qu'il facture va directement dans la marge.")),
      types.length ? h("div", { class: "sheet-scroll" }, h("table", { class: "list form-table sheet-table", id: "ws-pay-rates" },
        h("thead", null, h("tr", null, h("th", null, "Type de lieu"), DAY_TYPES.map((d) => h("th", { class: "num" }, DAY_LABELS[d])))),
        h("tbody", null, payRows))) : null,
      h("div", { class: "form-row" }, payFillBtn, h("span", { class: "muted hint" }, "Son salaire de l'heure : un montant sur chantier, un autre à l'usine. Il sert à calculer ce que vous lui devez et votre marge ; il n'entre pas dans ce qui est facturé. Une case vide = heures comptées à 0 € dans la paie.")),
      h("div", { class: "form-row" },
        h("div", { class: "field narrow" }, h("label", { for: "ws-pf" }, "Fixe par mois (€)"), pfIn),
        h("span", { class: "muted hint" }, "Salaire fixe du mois, à la place du paiement à l'heure : dû dès un jour travaillé dans le mois. Si ses heures au tarif payé ci-dessus dépassent ce fixe, la différence lui est payée en plus. Laissez vide ou à 0 le tarif des heures qui ne doivent pas compter."))),
    h("section", { class: "sheet-section" },
      h("h3", null, "Tarifs facturés par lieu (€/h)"),
      h("p", { class: "muted hint" }, "Laissez vide pour appliquer le tarif de base, rappelé en gris dans la case. Remplissez pour donner à cet ouvrier un tarif propre à ce lieu."),
      siteRows.length > 10 ? siteFilter : null,
      siteRows.length ? h("div", { class: "sheet-scroll" }, h("table", { class: "list form-table sheet-table", id: "ws-sites" }, overrideHead("Lieu"), h("tbody", null, siteRows.map((r) => r.tr))))
        : h("p", { class: "muted" }, "Aucun lieu actif. Créez-les dans Paramètres > Lieux.")),
    h("section", { class: "sheet-section" },
      h("h3", null, "Frais fixes"),
      h("div", { class: "form-row" },
        h("div", { class: "field narrow" }, h("label", { for: "ws-fd" }, "Par jour travaillé (€)"), fdIn),
        h("div", { class: "field narrow" }, h("label", { for: "ws-fm" }, "Par mois (€)"), fmIn),
        h("span", { class: "muted hint" }, "L'un, l'autre ou les deux. Le forfait mensuel est dû dès un jour travaillé dans le mois.")),
      h("div", { class: "form-row" },
        h("div", { class: "field narrow" }, h("label", { for: "ws-cp" }, "Commission (%)"), cpIn),
        h("div", { class: "field" }, h("label", { for: "ws-cb" }, "Calculée sur"), cbIn),
        caField,
        h("span", { class: "muted hint" }, "La commission s'ajoute au total à facturer. « Total à facturer » : main-d'œuvre, forfaits et frais à rembourser du mois. « Un montant que j'indique » : vous tapez le montant de chaque mois ; sans montant, pas de commission ce mois-là."))),
    h("section", { class: "sheet-section" },
      h("h3", null, "Identité"),
      h("div", { class: "form-row" },
        h("div", { class: "field grow" }, h("label", { for: "ws-name" }, "Nom"), nameIn),
        h("div", { class: "field grow" }, h("label", { for: "ws-role" }, "Fonction"), roleIn),
        h("label", { class: "check", for: "ws-active" }, activeIn, h("span", null, "Actif (proposé dans les listes de saisie)")))));

  modal = openModal({
    title: worker.name,
    id: "worker-sheet",
    wide: true,
    body,
    actions: [
      { label: "Supprimer l'ouvrier", kind: "danger push-left", id: "ws-delete", onClick: async (close) => {
        const ok = await app.confirm(T`Supprimer ${worker.name} et ses tarifs ? S'il a déjà des heures ou des frais, décochez plutôt « Actif ».`, { title: "Supprimer", okLabel: "Supprimer", danger: true });
        if (!ok) return;
        try { await app.removeRef("workers", worker); changed = true; close(); }
        catch (err) { toast(err.message, "error"); }
      } },
      { label: "Voir son relevé du mois", id: "ws-statement", onClick: (close) => {
        app.ui.st = { tab: "ouvriers", workerId };
        app.view = "releves";
        changed = true;
        close();
        app.go("releves");
      } },
      { label: "Fermer", kind: "primary", id: "ws-close", onClick: (close) => close() },
    ],
    onClose: () => { ops.then(() => { if (changed) app.render(); if (opts.onClosed) opts.onClosed(); }); },
  });
  refresh();
  const firstEmpty = [...rateInputs.values()].find((i) => !i.value) || rateInputs.values().next().value;
  if (firstEmpty) firstEmpty.focus();
  return modal;
}
