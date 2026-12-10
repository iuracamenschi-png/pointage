// Frais du mois : achats liés à un lieu et dépenses à rembourser à un ouvrier.
import { T, tr } from "../i18n.js?v=e8c7d271fce6";
import { ymd } from "../calc.js?v=e8c7d271fce6";
import { h, fmtEur, fmtDate, fmtField, parseMoney, toast, select, byName } from "../ui.js?v=e8c7d271fce6";
import { uuid } from "../store.js?v=e8c7d271fce6";

const CATEGORIES = ["Carburant", "Matériel", "Outillage", "Parking", "Repas", "Transport", "Autre"];

export function renderExpenses(app, root) {
  const ui = app.ui.exp || (app.ui.exp = { editing: null });
  const list = [...app.expenses].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const editing = ui.editing ? list.find((x) => x.id === ui.editing) : null;
  const sites = app.ref.sites.filter((s) => s.active !== false || (editing && editing.siteId === s.id)).sort(byName);
  const workers = app.ref.workers.filter((w) => w.active !== false || (editing && editing.workerId === w.id)).sort(byName);

  const total = list.reduce((s, x) => Math.round((s + Number(x.amount)) * 100) / 100, 0);
  const refund = list.filter((x) => x.reimburse).reduce((s, x) => Math.round((s + Number(x.amount)) * 100) / 100, 0);

  root.append(h("div", { class: "toolbar" }, h("h1", null, "Frais · " + app.monthLabel())),
    h("section", { class: "kpis" },
      h("div", { class: "kpi" }, h("span", { class: "kpi-label" }, "Frais du mois"), h("span", { class: "kpi-value", id: "exp-total" }, fmtEur(total))),
      h("div", { class: "kpi strong" }, h("span", { class: "kpi-label" }, "Dont à rembourser aux ouvriers"), h("span", { class: "kpi-value", id: "exp-refund" }, fmtEur(refund)))));

  // ---------------------------------------------------------------- formulaire
  const defaultDate = app.day.startsWith(app.monthKey()) ? app.day : ymd(app.year, app.month, 1);
  const dateIn = h("input", { type: "date", id: "exp-date", required: true, value: editing ? editing.date : defaultDate });
  const workerSel = select({ id: "exp-worker", value: editing ? editing.workerId || "" : "" }, workers.map((w) => ({ value: w.id, label: w.name })), "Aucun");
  const siteSel = select({ id: "exp-site", value: editing ? editing.siteId || "" : "" }, sites.map((s) => ({ value: s.id, label: s.name })), "Aucun");
  const catIn = h("input", { type: "text", id: "exp-category", list: "exp-categories", value: editing ? editing.category || "" : "", maxlength: "60" });
  const descIn = h("input", { type: "text", id: "exp-description", value: editing ? editing.description || "" : "", maxlength: "200" });
  const amountIn = h("input", { type: "text", inputmode: "decimal", id: "exp-amount", required: true, size: "8", value: editing ? fmtField(editing.amount) : "" });
  const refundBox = h("input", { type: "checkbox", id: "exp-reimburse", checked: editing ? !!editing.reimburse : false });
  const syncRefund = () => { refundBox.disabled = !workerSel.value; if (!workerSel.value) refundBox.checked = false; };
  workerSel.addEventListener("change", () => { const was = refundBox.disabled; syncRefund(); if (was && workerSel.value && !editing) refundBox.checked = true; });
  syncRefund();

  root.append(h("form", { class: "add-form", id: "exp-form", onsubmit: async (ev) => {
    ev.preventDefault();
    const amount = parseMoney(amountIn.value);
    if (!dateIn.value) { toast("Indiquez la date.", "error"); return; }
    if (amount === null || Number.isNaN(amount) || amount === 0) { toast("Indiquez un montant valide, par exemple 62,40.", "error"); amountIn.focus(); return; }
    if (!workerSel.value && !siteSel.value) { toast("Liez le frais à un ouvrier, à un lieu, ou aux deux.", "error"); return; }
    const row = { id: editing ? editing.id : uuid(), date: dateIn.value, workerId: workerSel.value || null, siteId: siteSel.value || null,
      category: catIn.value.trim() || null, description: descIn.value.trim() || null, amount, reimburse: !!(refundBox.checked && workerSel.value) };
    try {
      await app.saveExpense(row);
      ui.editing = null;
      toast(row.date.startsWith(app.monthKey()) ? "Frais enregistré." : T`Frais enregistré au ${fmtDate(row.date)} (autre mois).`);
    } catch (err) { toast("Non enregistré : " + err.message, "error"); }
    app.render();
  } },
  h("h2", null, editing ? "Modifier le frais" : "Ajouter un frais"),
  h("datalist", { id: "exp-categories" }, CATEGORIES.map((c) => h("option", { value: c, label: c }))),
  h("div", { class: "form-row" },
    h("div", { class: "field" }, h("label", { for: "exp-date" }, "Date"), dateIn),
    h("div", { class: "field" }, h("label", { for: "exp-worker" }, "Ouvrier"), workerSel),
    h("div", { class: "field" }, h("label", { for: "exp-site" }, "Lieu"), siteSel),
    h("div", { class: "field" }, h("label", { for: "exp-category" }, "Catégorie"), catIn),
    h("div", { class: "field grow" }, h("label", { for: "exp-description" }, "Description"), descIn),
    h("div", { class: "field narrow" }, h("label", { for: "exp-amount" }, "Montant (€)"), amountIn)),
  h("div", { class: "form-row" },
    h("label", { class: "check inline", for: "exp-reimburse" }, refundBox, h("span", null, "À rembourser à l'ouvrier (il a avancé l'argent)")),
    h("button", { type: "submit", class: "btn primary", id: "exp-submit" }, editing ? "Enregistrer" : "Ajouter"),
    editing ? h("button", { type: "button", class: "btn", onclick: () => { ui.editing = null; app.render(); } }, "Annuler") : null),
  h("p", { class: "muted hint" }, "Un frais lié à un lieu s'ajoute au coût de ce lieu. Un frais à rembourser s'ajoute à ce que vous payez à l'ouvrier et au total à facturer.")));

  // ---------------------------------------------------------------- liste
  if (!list.length) {
    root.append(h("div", { class: "empty" }, h("p", null, "Aucun frais encodé pour " + app.monthLabel() + ".")));
    return;
  }
  root.append(h("div", { class: "table-scroll" }, h("table", { class: "list", id: "exp-table" },
    h("thead", null, h("tr", null, h("th", null, "Date"), h("th", null, "Ouvrier"), h("th", null, "Lieu"), h("th", null, "Catégorie"),
      h("th", null, "Description"), h("th", { class: "num" }, "Montant"), h("th", null, "Remboursement"), h("th", null, ""))),
    h("tbody", null, list.map((x) => h("tr", { class: x.id === ui.editing ? "selected" : "" },
      h("td", null, fmtDate(x.date)),
      h("td", null, x.workerId ? app.workerName(x.workerId) : ""),
      h("td", null, x.siteId ? app.siteName(x.siteId) : ""),
      h("td", null, x.category || ""),
      h("td", null, x.description || ""),
      h("td", { class: "num" }, fmtEur(x.amount)),
      h("td", null, x.reimburse ? h("span", { class: "chip ok" }, "À rembourser") : ""),
      h("td", { class: "actions" },
        h("button", { type: "button", class: "btn ghost small", onclick: () => { ui.editing = x.id; app.render(); document.getElementById("exp-form").scrollIntoView({ block: "center" }); } }, "Modifier"),
        h("button", { type: "button", class: "icon-btn", title: "Supprimer", "aria-label": "Supprimer ce frais", onclick: async () => {
          const ok = await app.confirm(T`Supprimer le frais de ${fmtEur(x.amount)} du ${fmtDate(x.date)} ?`, { title: "Supprimer un frais", okLabel: "Supprimer", danger: true });
          if (!ok) return;
          try { await app.removeExpense(x); if (ui.editing === x.id) ui.editing = null; } catch (err) { toast("Non supprimé : " + err.message, "error"); }
          app.render();
        } }, "×"))))),
    h("tfoot", null, h("tr", { class: "total" }, h("th", { colspan: "5" }, "Total"), h("td", { class: "num" }, fmtEur(total)), h("td", null, ""), h("td", null, ""))))));
}
