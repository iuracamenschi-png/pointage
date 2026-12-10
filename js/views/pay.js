// Paie du mois : ce que l'on paie à chaque ouvrier (heures × tarif payé + frais à rembourser),
// en face de ce qui est facturé, avec la marge.
import { T, tr } from "../i18n.js?v=e8c7d271fce6";
import { DAY_LABELS } from "../calc.js?v=e8c7d271fce6";
import { h, fmtEur, fmtNum, fmtDate, exportText, toCsv, framed } from "../ui.js?v=e8c7d271fce6";
import { openWorkerSheet } from "./worker.js?v=e8c7d271fce6";
import { openMarginDialog } from "./margin.js?v=e8c7d271fce6";

/** Marge cliquable : ouvre « D'où vient la marge », pour un ouvrier ou pour tout le mois. */
const marginLink = (app, value, workerId, id) => h("button", { type: "button", class: "link margin-link" + (value < 0 ? " neg" : ""), id: id || null, title: "Voir d'où vient la marge",
  onclick: (e) => { e.stopPropagation(); openMarginDialog(app, workerId); } }, fmtEur(value));

const nameSort = (name) => (a, b) => name(a).localeCompare(name(b), "fr", { numeric: true });

export function renderPay(app, root) {
  const ui = app.ui.pay || (app.ui.pay = { workerId: null });
  const sum = app.summary;
  root.append(h("div", { class: "toolbar no-print" }, h("h1", null, "Paie · " + app.monthLabel())));
  if (ui.workerId && sum.workers.has(ui.workerId)) detail(ui.workerId); else list();

  // ---------------------------------------------------------------- tous les ouvriers
  function list() {
    const ids = [...sum.workers.keys()].sort(nameSort((id) => app.workerName(id)));
    if (!ids.length) { root.append(h("div", { class: "empty" }, h("p", null, "Rien à payer pour " + app.monthLabel() + " : aucune heure ni frais encodé."))); return; }
    const t = sum.totals;
    if (t.payMissing) {
      root.append(h("p", { class: "alert warn", id: "pay-missing" },
        T`${t.payMissing} ligne${t.payMissing > 1 ? "s" : ""} sans tarif payé : ${t.payMissing > 1 ? "leur" : "son"} salaire est compté à 0 €. Ouvrez la fiche de l'ouvrier et remplissez « Ce que je paie à l'ouvrier ».`));
    }
    root.append(h("section", { class: "kpis" },
      h("div", { class: "kpi" }, h("span", { class: "kpi-label" }, "Heures du mois"), h("span", { class: "kpi-value" }, tr(fmtNum(t.hoursTotal) + " h"))),
      h("div", { class: "kpi" }, h("span", { class: "kpi-label" }, "Salaires"), h("span", { class: "kpi-value", id: "pay-salary" }, fmtEur(t.pay))),
      h("div", { class: "kpi" }, h("span", { class: "kpi-label" }, "Frais à rembourser"), h("span", { class: "kpi-value" }, fmtEur(t.refund))),
      h("div", { class: "kpi strong" }, h("span", { class: "kpi-label" }, "Total à payer aux ouvriers"), h("span", { class: "kpi-value", id: "pay-total" }, fmtEur(t.payTotal))),
      h("div", { class: "kpi" }, h("span", { class: "kpi-label" }, "Total à facturer"), h("span", { class: "kpi-value", id: "pay-billed" }, fmtEur(t.due))),
      h("div", { class: "kpi clickable", id: "pay-margin-tile", role: "button", tabindex: "0", onclick: () => openMarginDialog(app),
        onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openMarginDialog(app); } } },
      h("span", { class: "kpi-label" }, "Marge"), h("span", { class: "kpi-value" + (t.margin < 0 ? " neg" : ""), id: "pay-margin" }, fmtEur(t.margin)),
      h("span", { class: "kpi-sub" }, "Voir d'où elle vient ›"))));
    root.append(h("div", { class: "actions-bar no-print" },
      framed ? null : h("button", { type: "button", class: "btn", onclick: () => window.print() }, "Imprimer"),
      h("button", { type: "button", class: "btn", id: "pay-export", onclick: () => exportText(`paie-${app.monthKey()}.csv`, toCsv([
        ["Ouvrier", "Heures", "Salaire", "À rembourser", "Total à payer", "Total à facturer", "Marge"],
        ...ids.map((id) => { const w = sum.workers.get(id); return [app.workerName(id), w.hoursTotal, w.pay, w.refund, w.payTotal, w.total, w.margin]; }),
        ["Total", t.hoursTotal, t.pay, t.refund, t.payTotal, t.due, t.margin]])) }, "Exporter en CSV")));
    root.append(h("div", { class: "table-scroll" }, h("table", { class: "list clickable", id: "pay-table" },
      h("thead", null, h("tr", null, h("th", null, "Ouvrier"), h("th", { class: "num" }, "Heures"), h("th", { class: "num" }, "Salaire"),
        h("th", { class: "num" }, "À rembourser"), h("th", { class: "num" }, "Total à payer"), h("th", { class: "num" }, "Total à facturer"), h("th", { class: "num" }, "Marge"))),
      h("tbody", null, ids.map((id) => {
        const w = sum.workers.get(id);
        return h("tr", { tabindex: "0", dataset: { id }, onclick: () => { ui.workerId = id; app.render(); },
          onkeydown: (e) => { if (e.key === "Enter") { ui.workerId = id; app.render(); } } },
        h("th", { scope: "row" }, app.workerName(id), w.payFixed ? h("span", { class: "chip" }, "Fixe") : null,
          w.noPay ? h("span", { class: "chip" }, "Patron") : null,
          w.payMissing ? h("span", { class: "chip warn" }, "Tarif payé manquant") : null),
        h("td", { class: "num" }, fmtNum(w.hoursTotal)), h("td", { class: "num" }, fmtEur(w.pay)), h("td", { class: "num" }, fmtEur(w.refund)),
        h("td", { class: "num strong" }, fmtEur(w.payTotal)), h("td", { class: "num" }, fmtEur(w.total)), h("td", { class: "num" }, marginLink(app, w.margin, id)));
      })),
      h("tfoot", null, h("tr", { class: "total" }, h("th", { scope: "row" }, "Total"),
        h("td", { class: "num" }, fmtNum(t.hoursTotal)), h("td", { class: "num" }, fmtEur(t.pay)), h("td", { class: "num" }, fmtEur(t.refund)),
        h("td", { class: "num strong" }, fmtEur(t.payTotal)), h("td", { class: "num" }, fmtEur(t.due)), h("td", { class: "num" }, marginLink(app, t.margin, null, "pay-margin-total")))))),
    h("p", { class: "muted hint" }, "Salaire = heures × tarif payé à l'ouvrier (chantier ou usine, selon le jour). Total à payer = salaire + frais à rembourser. Marge = total à facturer − total à payer. Cliquez sur un ouvrier pour voir le détail jour par jour, sur une marge pour voir d'où elle vient."));
  }

  // ---------------------------------------------------------------- un ouvrier
  function detail(id) {
    const w = sum.workers.get(id);
    const def = app.ctx.workers.get(id) || {};
    const siteType = (siteId) => { const s = app.ctx.sites.get(siteId); return s ? app.typeName(s.typeId) : ""; };
    root.append(h("div", { class: "actions-bar no-print" },
      h("button", { type: "button", class: "btn", id: "pay-back", onclick: () => { ui.workerId = null; app.render(); } }, "‹ Tous les ouvriers"),
      app.ctx.workers.has(id) ? h("button", { type: "button", class: "btn", id: "pay-sheet", onclick: () => openWorkerSheet(app, id) }, "Fiche et tarifs") : null,
      framed ? null : h("button", { type: "button", class: "btn", onclick: () => window.print() }, "Imprimer"),
      h("button", { type: "button", class: "btn", id: "pay-export-one", onclick: () => exportText(`paie-${app.workerName(id).replace(/[^\p{L}\p{N}]+/gu, "-")}-${app.monthKey()}.csv`, toCsv([
        ["Date", "Jour", "Lieu", "Type de lieu", "Heures", "Tarif payé", "Montant"],
        ...w.lines.map((l) => [fmtDate(l.date), DAY_LABELS[l.type], app.siteName(l.siteId), siteType(l.siteId), l.hours, l.payRate, l.payAmount]),
        [], ...(w.payFixed ? [["Travail à l'heure", "", "", "", w.hoursTotal, "", w.payHourly], ["Fixe du mois", "", "", "", "", "", w.payFixed],
          ...(w.payExtra ? [["Dépassement payé en plus", "", "", "", "", "", w.payExtra]] : [])] : []),
        ["Salaire", "", "", "", w.hoursTotal, "", w.pay],
        ...w.refunds.map((x) => ["Remboursement " + fmtDate(x.date), "", x.siteId ? app.siteName(x.siteId) : "", x.category || "", "", "", Number(x.amount)]),
        ["Total à payer", "", "", "", "", "", w.payTotal]])) }, "Exporter en CSV")));

    // Feuille imprimable pour l'ouvrier : uniquement ce qu'il est payé, rien de ce qui est facturé.
    root.append(h("section", { class: "statement", id: "pay-statement" },
      h("header", { class: "statement-head" }, h("h2", null, app.workerName(id)), h("p", { class: "muted" }, [def.role, tr("Paie de " + app.monthLabel())].filter(Boolean).join(" · "))),
      h("section", { class: "kpis" },
        h("div", { class: "kpi" }, h("span", { class: "kpi-label" }, "Heures"), h("span", { class: "kpi-value" }, tr(fmtNum(w.hoursTotal) + " h")),
          h("span", { class: "kpi-sub" }, T`${w.days.size} jour${w.days.size > 1 ? "s" : ""} travaillé${w.days.size > 1 ? "s" : ""}`)),
        h("div", { class: "kpi" }, h("span", { class: "kpi-label" }, "Salaire"), h("span", { class: "kpi-value", id: "pay-worker-salary" }, fmtEur(w.pay)),
          w.payFixed ? h("span", { class: "kpi-sub", id: "pay-worker-fixed" },
            w.payExtra ? T`fixe ${fmtEur(w.payFixed)} + ${fmtEur(w.payExtra)} de dépassement` : T`fixe ${fmtEur(w.payFixed)}`) : null),
        h("div", { class: "kpi" }, h("span", { class: "kpi-label" }, "À rembourser"), h("span", { class: "kpi-value" }, fmtEur(w.refund))),
        h("div", { class: "kpi strong" }, h("span", { class: "kpi-label" }, "Total à payer"), h("span", { class: "kpi-value", id: "pay-worker-total" }, fmtEur(w.payTotal)))),
      w.payMissing ? h("p", { class: "alert warn" }, T`${w.payMissing} ligne${w.payMissing > 1 ? "s" : ""} sans tarif payé : montant compté à 0 €.`) : null,
      w.noPay ? h("p", { class: "alert info", id: "pay-nopay" }, "Patron : pas de salaire à payer. Ce qu'il facture va directement dans la marge.") : null,

      h("h3", null, "Heures"),
      w.lines.length ? h("div", { class: "table-scroll" }, h("table", { class: "list", id: "pay-lines" },
        h("thead", null, h("tr", null, h("th", null, "Date"), h("th", null, "Jour"), h("th", null, "Lieu"), h("th", null, "Type de lieu"),
          h("th", { class: "num" }, "Heures"), h("th", { class: "num" }, "Tarif payé"), h("th", { class: "num" }, "Montant"))),
        h("tbody", null, w.lines.map((l) => h("tr", null, h("td", null, fmtDate(l.date)),
          h("td", null, h("span", { class: "chip " + l.type }, DAY_LABELS[l.type])), h("td", null, app.siteName(l.siteId)), h("td", null, siteType(l.siteId)),
          h("td", { class: "num" }, fmtNum(l.hours)),
          h("td", { class: "num" }, l.paySource === "nopay" ? "–" : l.paySource !== "none" ? fmtEur(l.payRate) : w.payFixed ? "–" : h("span", { class: "chip warn" }, "Manquant")),
          h("td", { class: "num" }, fmtEur(l.payAmount))))),
        h("tfoot", null,
          [...w.byType].sort((a, b) => app.typeName(a[0]).localeCompare(app.typeName(b[0]), "fr")).map(([typeId, v]) =>
            h("tr", { class: "sub" }, h("th", { colspan: "4", scope: "row" }, "Sous-total " + app.typeName(typeId)), h("td", { class: "num" }, fmtNum(v.hours)), h("td", null, ""), h("td", { class: "num" }, fmtEur(v.pay)))),
          w.payFixed ? h("tr", { class: "sub", id: "pay-hourly-row" }, h("th", { colspan: "4", scope: "row" }, "Travail à l'heure"), h("td", null, ""), h("td", null, ""), h("td", { class: "num" }, fmtEur(w.payHourly))) : null,
          w.payFixed ? h("tr", { class: "sub", id: "pay-fixed-row" }, h("th", { colspan: "4", scope: "row" }, "Fixe du mois"), h("td", null, ""), h("td", null, ""), h("td", { class: "num" }, fmtEur(w.payFixed))) : null,
          w.payExtra ? h("tr", { class: "sub", id: "pay-extra-row" }, h("th", { colspan: "4", scope: "row" }, "Dépassement payé en plus"), h("td", null, ""), h("td", null, ""), h("td", { class: "num" }, fmtEur(w.payExtra))) : null,
          h("tr", { class: "total" }, h("th", { colspan: "4", scope: "row" }, "Salaire"), h("td", { class: "num" }, fmtNum(w.hoursTotal)), h("td", null, ""), h("td", { class: "num" }, fmtEur(w.pay))))))
        : h("p", { class: "muted" }, "Aucune heure ce mois."),

      h("h3", null, "Frais à rembourser"),
      w.refunds.length ? h("table", { class: "list compact" },
        h("thead", null, h("tr", null, h("th", null, "Date"), h("th", null, "Catégorie"), h("th", null, "Description"), h("th", null, "Lieu"), h("th", { class: "num" }, "Montant"))),
        h("tbody", null, w.refunds.slice().sort((x, y) => (x.date < y.date ? -1 : 1)).map((x) => h("tr", null, h("td", null, fmtDate(x.date)), h("td", null, x.category || ""),
          h("td", null, x.description || ""), h("td", null, x.siteId ? app.siteName(x.siteId) : ""), h("td", { class: "num" }, fmtEur(x.amount))))),
        h("tfoot", null, h("tr", { class: "total" }, h("th", { colspan: "4", scope: "row" }, "À rembourser"), h("td", { class: "num" }, fmtEur(w.refund)))))
        : h("p", { class: "muted" }, "Aucun frais à rembourser ce mois."),

      h("p", { class: "grand" }, h("span", null, "Total à payer pour " + app.monthLabel()), h("strong", null, fmtEur(w.payTotal)))));

    // Réservé au responsable, hors impression : ce que cet ouvrier rapporte.
    root.append(h("p", { class: "muted hint no-print", id: "pay-margin-line" },
      T`Facturé pour cet ouvrier ce mois : ${fmtEur(w.total)}. Marge : `, marginLink(app, w.margin, id, "pay-margin-one"), "."));
  }
}
