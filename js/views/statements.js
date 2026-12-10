// Relevés du mois : ce qui est à facturer pour chaque ouvrier, et le coût de chaque lieu.
import { T, tr } from "../i18n.js?v=e8c7d271fce6";
import { DAY_LABELS, DAY_TYPES } from "../calc.js?v=e8c7d271fce6";
import { h, fmtEur, fmtNum, fmtDate, exportText, toCsv, framed } from "../ui.js?v=e8c7d271fce6";
import { openWorkerSheet } from "./worker.js?v=e8c7d271fce6";
import { openSiteSheet } from "./site.js?v=e8c7d271fce6";

const nameSort = (name) => (a, b) => name(a).localeCompare(name(b), "fr", { numeric: true });

export function renderStatements(app, root) {
  const ui = app.ui.st || (app.ui.st = { tab: "ouvriers", workerId: null, siteId: null });
  const sum = app.summary;
  const tab = (id, label) => h("button", { type: "button", class: "seg" + (ui.tab === id ? " active" : ""), id: "st-" + id,
    onclick: () => { ui.tab = id; app.render(); } }, label);
  root.append(h("div", { class: "toolbar no-print" }, h("h1", null, "Relevés · " + app.monthLabel()),
    h("div", { class: "segmented", role: "group", "aria-label": "Type de relevé" }, tab("ouvriers", "Par ouvrier"), tab("lieux", "Par lieu"))));

  if (ui.tab === "ouvriers") {
    if (ui.workerId && sum.workers.has(ui.workerId)) workerDetail(ui.workerId); else workerList();
  } else if (ui.siteId && sum.sites.has(ui.siteId)) siteDetail(ui.siteId); else siteList();

  // ---------------------------------------------------------------- ouvriers
  function workerList() {
    const ids = [...sum.workers.keys()].sort(nameSort((id) => app.workerName(id)));
    if (!ids.length) { root.append(h("div", { class: "empty" }, h("p", null, "Rien à payer pour " + app.monthLabel() + " : aucune heure ni frais encodé."))); return; }
    const t = sum.totals;
    if (t.missing) root.append(h("p", { class: "alert warn" }, T`${t.missing} ligne${t.missing > 1 ? "s" : ""} sans tarif : les totaux ci-dessous sont incomplets tant que les tarifs ne sont pas renseignés.`));
    root.append(h("div", { class: "actions-bar no-print" },
      h("button", { type: "button", class: "btn", id: "st-export", onclick: () => exportText(`releve-ouvriers-${app.monthKey()}.csv`, toCsv([
        ["Ouvrier", "Heures semaine", "Heures samedi", "Heures dimanche", "Heures férié", "Total heures", "Jours travaillés", "Main-d'œuvre", "Frais fixes", "À rembourser", "Total à facturer"],
        ...ids.map((id) => { const w = sum.workers.get(id); return [app.workerName(id), w.hours.weekday, w.hours.saturday, w.hours.sunday, w.hours.holiday, w.hoursTotal, w.days.size, w.labour, w.fixed, w.refund, w.total]; }),
        ["Total", t.hours.weekday, t.hours.saturday, t.hours.sunday, t.hours.holiday, t.hoursTotal, "", t.labour, t.fixed, t.refund, t.due]])) }, "Exporter en CSV")));
    root.append(h("div", { class: "table-scroll" }, h("table", { class: "list clickable", id: "st-workers" },
      h("thead", null, h("tr", null, h("th", null, "Ouvrier"), DAY_TYPES.map((d) => h("th", { class: "num" }, DAY_LABELS[d])),
        h("th", { class: "num" }, "Total h"), h("th", { class: "num" }, "Main-d'œuvre"), h("th", { class: "num" }, "Frais fixes"),
        h("th", { class: "num" }, "À rembourser"), h("th", { class: "num" }, "Total à facturer"))),
      h("tbody", null, ids.map((id) => {
        const w = sum.workers.get(id);
        return h("tr", { tabindex: "0", dataset: { id }, onclick: () => { ui.workerId = id; app.render(); },
          onkeydown: (e) => { if (e.key === "Enter") { ui.workerId = id; app.render(); } } },
        h("th", { scope: "row" }, app.workerName(id), w.missing ? h("span", { class: "chip warn" }, "Tarif manquant") : null,
          w.billMode !== "hourly" ? h("span", { class: "chip" }, w.billMode === "over" ? "Forfait dépassé" : w.billMode === "forced" ? "Montant du mois" : "Forfait") : null,
          w.commissionMissing ? h("span", { class: "chip warn" }, "Commission : montant à indiquer") : null),
        DAY_TYPES.map((d) => h("td", { class: "num" }, w.hours[d] ? fmtNum(w.hours[d]) : "")),
        h("td", { class: "num" }, fmtNum(w.hoursTotal)), h("td", { class: "num" }, fmtEur(w.labour)), h("td", { class: "num" }, fmtEur(w.fixed)),
        h("td", { class: "num" }, fmtEur(w.refund)), h("td", { class: "num strong" }, fmtEur(w.total)));
      })),
      h("tfoot", null, h("tr", { class: "total" }, h("th", { scope: "row" }, "Total"), DAY_TYPES.map((d) => h("td", { class: "num" }, fmtNum(t.hours[d]))),
        h("td", { class: "num" }, fmtNum(t.hoursTotal)), h("td", { class: "num" }, fmtEur(t.labour)), h("td", { class: "num" }, fmtEur(t.fixed)),
        h("td", { class: "num" }, fmtEur(t.refund)), h("td", { class: "num strong", id: "st-due" }, fmtEur(t.due)))))),
    h("p", { class: "muted hint" }, "Cliquez sur un ouvrier pour voir le détail jour par jour."));
  }

  function workerDetail(id) {
    const w = sum.workers.get(id);
    const def = app.ctx.workers.get(id) || {};
    const lines = w.lines.slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : app.siteName(a.siteId).localeCompare(app.siteName(b.siteId), "fr")));
    root.append(h("div", { class: "actions-bar no-print" },
      h("button", { type: "button", class: "btn", id: "st-back", onclick: () => { ui.workerId = null; app.render(); } }, "‹ Tous les ouvriers"),
      app.ctx.workers.has(id) ? h("button", { type: "button", class: "btn", id: "st-sheet", onclick: () => openWorkerSheet(app, id) }, "Fiche et tarifs") : null,
      framed ? null : h("button", { type: "button", class: "btn", onclick: () => window.print() }, "Imprimer"),
      h("button", { type: "button", class: "btn", id: "st-export-one", onclick: () => exportText(`releve-${app.workerName(id).replace(/[^\p{L}\p{N}]+/gu, "-")}-${app.monthKey()}.csv`, toCsv([
        ["Date", "Jour", "Lieu", "Type de lieu", "Heures", "Tarif", "Montant"],
        ...lines.map((l) => [fmtDate(l.date), DAY_LABELS[l.type], app.siteName(l.siteId), siteType(l.siteId), l.hours, l.source === "fixed" ? "forfait" : l.rate, l.amount]),
        ...(w.billCut ? [[`Jours V : ${w.absentDays} × ${fmtNum(w.billOff)} retirés du forfait`, "", "", "", "", "", -w.billCut]] : []),
        [], ["Main-d'œuvre", "", "", "", w.hoursTotal, "", w.labour], ["Frais fixes", "", "", "", "", "", w.fixed],
        ...(w.commission ? [[`dont commission ${fmtNum(w.commissionPct)} %`, "", "", "", "", "", w.commission]] : []),
        ...w.refunds.map((x) => ["Remboursement " + fmtDate(x.date), "", x.siteId ? app.siteName(x.siteId) : "", x.category || "", "", "", Number(x.amount)]),
        ["Total à facturer", "", "", "", "", "", w.total]])) }, "Exporter en CSV")));

    root.append(h("section", { class: "statement", id: "statement" },
      h("header", { class: "statement-head" }, h("h2", null, app.workerName(id)), h("p", { class: "muted" }, [def.role, tr("Relevé de " + app.monthLabel())].filter(Boolean).join(" · "))),
      h("section", { class: "kpis" },
        h("div", { class: "kpi" }, h("span", { class: "kpi-label" }, "Heures"), h("span", { class: "kpi-value" }, fmtNum(w.hoursTotal) + " h"),
          h("span", { class: "kpi-sub" }, T`${w.days.size} jour${w.days.size > 1 ? "s" : ""} travaillé${w.days.size > 1 ? "s" : ""}`)),
        h("div", { class: "kpi" }, h("span", { class: "kpi-label" }, "Main-d'œuvre"), h("span", { class: "kpi-value" }, fmtEur(w.labour))),
        h("div", { class: "kpi" }, h("span", { class: "kpi-label" }, "Frais fixes"), h("span", { class: "kpi-value" }, fmtEur(w.fixed))),
        h("div", { class: "kpi" }, h("span", { class: "kpi-label" }, "À rembourser"), h("span", { class: "kpi-value" }, fmtEur(w.refund))),
        h("div", { class: "kpi strong" }, h("span", { class: "kpi-label" }, "Total à facturer"), h("span", { class: "kpi-value", id: "st-worker-total" }, fmtEur(w.total)))),
      w.missing ? h("p", { class: "alert warn" }, T`${w.missing} ligne${w.missing > 1 ? "s" : ""} sans tarif : montant compté à 0 €.`) : null,
      w.billMode === "fixed" ? h("p", { class: "alert info", id: "st-forfait" }, T`Forfait facturé : ${fmtEur(w.billFixed)} pour le mois, à la place des heures × tarif. Il est réparti sur les lieux au prorata des heures.`,
        w.labourHourly > 0 ? T` Heures au tarif facturé : ${fmtEur(w.labourHourly)}, en dessous du forfait.` : null,
        w.billCut ? h("span", { id: "st-v" }, T` ${w.absentDays} jour${w.absentDays > 1 ? "s" : ""} V (${w.absentDates.map((d) => d.slice(8) + "/" + d.slice(5, 7)).join(", ")}) : ${fmtEur(w.billCut)} retirés du forfait de ${fmtEur(w.billFixedGross)}.`) : null) : null,
      w.billMode === "over" ? h("p", { class: "alert info", id: "st-forfait" }, T`Heures au tarif facturé : ${fmtEur(w.labourHourly)}, au-dessus du forfait de ${fmtEur(w.billFixed)}. Ce sont elles qui sont facturées ce mois-ci.`) : null,
      w.billMode === "forced" ? h("p", { class: "alert info", id: "st-forfait" }, T`Montant indiqué pour ce mois : ${fmtEur(w.billFixed)}, à la place du forfait. Il est réparti sur les lieux au prorata des heures.`) : null,

      h("h3", null, "Heures"),
      lines.length ? h("div", { class: "table-scroll" }, h("table", { class: "list" },
        h("thead", null, h("tr", null, h("th", null, "Date"), h("th", null, "Jour"), h("th", null, "Lieu"), h("th", null, "Type de lieu"),
          h("th", { class: "num" }, "Heures"), h("th", { class: "num" }, "Tarif"), h("th", { class: "num" }, "Montant"))),
        h("tbody", null, lines.map((l) => h("tr", null, h("td", null, fmtDate(l.date)),
          h("td", null, h("span", { class: "chip " + l.type }, DAY_LABELS[l.type])), h("td", null, app.siteName(l.siteId)), h("td", null, siteType(l.siteId)),
          h("td", { class: "num" }, fmtNum(l.hours)),
          h("td", { class: "num" }, l.source === "none" ? h("span", { class: "chip warn" }, "Manquant") : l.source === "fixed" ? h("span", { class: "chip" }, "Forfait") : l.source === "free" ? "–" : fmtEur(l.rate),
            l.source === "site" ? h("span", { class: "meta" }, "tarif du lieu") : null),
          h("td", { class: "num" }, fmtEur(l.amount))))),
        h("tfoot", null,
          [...w.byType].sort((a, b) => app.typeName(a[0]).localeCompare(app.typeName(b[0]), "fr")).map(([typeId, v]) =>
            h("tr", { class: "sub" }, h("th", { colspan: "4", scope: "row" }, "Sous-total " + app.typeName(typeId)), h("td", { class: "num" }, fmtNum(v.hours)), h("td", null, ""), h("td", { class: "num" }, fmtEur(v.amount)))),
          h("tr", { class: "total" }, h("th", { colspan: "4", scope: "row" }, "Main-d'œuvre"), h("td", { class: "num" }, fmtNum(w.hoursTotal)), h("td", null, ""), h("td", { class: "num" }, fmtEur(w.labour))))))
        : h("p", { class: "muted" }, w.labourUnallocated ? "Aucune heure ce mois : le forfait n'est rattaché à aucun lieu." : "Aucune heure ce mois."),

      h("h3", null, "Frais fixes"),
      h("table", { class: "list compact" }, h("tbody", null,
        h("tr", null, h("th", { scope: "row" }, "Forfait par jour travaillé"), h("td", null, T`${w.days.size} jour${w.days.size > 1 ? "s" : ""} × ${fmtEur(def.fixedDay || 0)}`), h("td", { class: "num" }, fmtEur(w.fixedDay))),
        h("tr", null, h("th", { scope: "row" }, "Forfait mensuel"), h("td", null, w.days.size ? "Dû : au moins un jour travaillé" : "Non dû : aucun jour travaillé"), h("td", { class: "num" }, fmtEur(w.fixedMonth))),
        w.commissionPct > 0 ? h("tr", { id: "st-commission" }, h("th", { scope: "row" }, "Commission"),
          h("td", null, w.commissionMissing ? h("span", { class: "chip warn" }, "Montant à indiquer dans la fiche")
            : w.commissionBase === "labour" ? T`${fmtNum(w.commissionPct)} % × ${fmtEur(w.commissionOn)} (main-d'œuvre)`
            : w.commissionBase === "custom" ? T`${fmtNum(w.commissionPct)} % × ${fmtEur(w.commissionOn)} (montant indiqué)`
            : T`${fmtNum(w.commissionPct)} % × ${fmtEur(w.commissionOn)} (total à facturer avant commission)`),
          h("td", { class: "num" }, fmtEur(w.commission))) : null,
        h("tr", { class: "total" }, h("th", { scope: "row", colspan: "2" }, "Frais fixes"), h("td", { class: "num" }, fmtEur(w.fixed))))),

      h("h3", null, "Frais à rembourser"),
      w.refunds.length ? h("table", { class: "list compact" },
        h("thead", null, h("tr", null, h("th", null, "Date"), h("th", null, "Catégorie"), h("th", null, "Description"), h("th", null, "Lieu"), h("th", { class: "num" }, "Montant"))),
        h("tbody", null, w.refunds.slice().sort((a, b) => (a.date < b.date ? -1 : 1)).map((x) => h("tr", null, h("td", null, fmtDate(x.date)), h("td", null, x.category || ""),
          h("td", null, x.description || ""), h("td", null, x.siteId ? app.siteName(x.siteId) : ""), h("td", { class: "num" }, fmtEur(x.amount))))),
        h("tfoot", null, h("tr", { class: "total" }, h("th", { colspan: "4", scope: "row" }, "À rembourser"), h("td", { class: "num" }, fmtEur(w.refund)))))
        : h("p", { class: "muted" }, "Aucun frais à rembourser ce mois."),

      h("p", { class: "grand" }, h("span", null, "Total à facturer pour " + app.monthLabel()), h("strong", null, fmtEur(w.total)))));
  }
  function siteType(siteId) { const s = app.ctx.sites.get(siteId); return s ? app.typeName(s.typeId) : ""; }

  // ---------------------------------------------------------------- lieux
  function siteList() {
    const ids = [...sum.sites.keys()].sort(nameSort((id) => app.siteName(id)));
    if (!ids.length) { root.append(h("div", { class: "empty" }, h("p", null, "Aucun coût pour " + app.monthLabel() + "."))); return; }
    const tot = ids.reduce((a, id) => { const s = sum.sites.get(id); a.h += s.hoursTotal; a.l += s.labour; a.f += s.fixed; a.c += s.cost; a.t += s.total; return a; }, { h: 0, l: 0, f: 0, c: 0, t: 0 });
    const r2 = (x) => Math.round(x * 100) / 100;
    root.append(h("div", { class: "actions-bar no-print" },
      h("button", { type: "button", class: "btn", id: "st-export-sites", onclick: () => exportText(`releve-lieux-${app.monthKey()}.csv`, toCsv([
        ["Lieu", "Type", "Client", "Heures", "Main-d'œuvre", "Frais fixes", "Frais et matériel", "Coût total"],
        ...ids.map((id) => { const s = sum.sites.get(id); const d = app.ctx.sites.get(id) || {}; return [app.siteName(id), siteType(id), d.client || "", s.hoursTotal, s.labour, s.fixed, s.cost, s.total]; }),
        ["Total", "", "", r2(tot.h), r2(tot.l), r2(tot.f), r2(tot.c), r2(tot.t)]])) }, "Exporter en CSV")));
    root.append(h("div", { class: "table-scroll" }, h("table", { class: "list clickable", id: "st-sites" },
      h("thead", null, h("tr", null, h("th", null, "Lieu"), h("th", null, "Type"), h("th", null, "Client"), h("th", { class: "num" }, "Heures"),
        h("th", { class: "num" }, "Main-d'œuvre"), h("th", { class: "num" }, "Frais fixes"), h("th", { class: "num" }, "Frais et matériel"), h("th", { class: "num" }, "Coût total"))),
      h("tbody", null, ids.map((id) => {
        const s = sum.sites.get(id); const d = app.ctx.sites.get(id) || {};
        return h("tr", { tabindex: "0", dataset: { id }, onclick: () => { ui.siteId = id; app.render(); },
          onkeydown: (e) => { if (e.key === "Enter") { ui.siteId = id; app.render(); } } },
        h("th", { scope: "row" }, app.siteName(id)), h("td", null, siteType(id)), h("td", null, d.client || ""),
        h("td", { class: "num" }, fmtNum(s.hoursTotal)), h("td", { class: "num" }, fmtEur(s.labour)), h("td", { class: "num" }, fmtEur(s.fixed)), h("td", { class: "num" }, fmtEur(s.cost)),
        h("td", { class: "num strong" }, fmtEur(s.total)));
      })),
      h("tfoot", null, h("tr", { class: "total" }, h("th", { scope: "row" }, "Total"), h("td", null, ""), h("td", null, ""), h("td", { class: "num" }, fmtNum(r2(tot.h))),
        h("td", { class: "num" }, fmtEur(r2(tot.l))), h("td", { class: "num", id: "st-sites-fixed" }, fmtEur(r2(tot.f))), h("td", { class: "num" }, fmtEur(r2(tot.c))), h("td", { class: "num strong" }, fmtEur(r2(tot.t))))))),
    h("p", { class: "muted hint" }, "Coût d'un lieu = main-d'œuvre sur ce lieu + part des frais fixes des ouvriers + frais liés au lieu. Les frais fixes d'un ouvrier (forfaits et commission) sont répartis sur ses lieux au prorata de ses heures du mois."));
    if (sum.totals.fixedUnallocated) root.append(h("p", { class: "muted hint", id: "st-fixed-unallocated" }, T`${fmtEur(sum.totals.fixedUnallocated)} de frais fixes ne sont rattachés à aucun lieu : l'ouvrier n'a pas d'heures ce mois-ci.`));
  }

  function siteDetail(id) {
    const s = sum.sites.get(id);
    const d = app.ctx.sites.get(id) || {};
    const workers = [...s.byWorker].sort((a, b) => app.workerName(a[0]).localeCompare(app.workerName(b[0]), "fr", { numeric: true }));
    root.append(h("div", { class: "actions-bar no-print" },
      h("button", { type: "button", class: "btn", id: "st-back", onclick: () => { ui.siteId = null; app.render(); } }, "‹ Tous les lieux"),
      app.ctx.sites.has(id) ? h("button", { type: "button", class: "btn", id: "st-site-sheet", onclick: () => openSiteSheet(app, id) }, "Fiche et tarifs") : null,
      framed ? null : h("button", { type: "button", class: "btn", onclick: () => window.print() }, "Imprimer")));
    root.append(h("section", { class: "statement" },
      h("header", { class: "statement-head" }, h("h2", null, app.siteName(id)), h("p", { class: "muted" }, [tr(siteType(id)), d.client, tr("Coûts de " + app.monthLabel())].filter(Boolean).join(" · "))),
      h("section", { class: "kpis" },
        h("div", { class: "kpi" }, h("span", { class: "kpi-label" }, "Heures"), h("span", { class: "kpi-value" }, fmtNum(s.hoursTotal) + " h"),
          h("span", { class: "kpi-sub" }, DAY_TYPES.filter((t) => s.hours[t]).map((t) => `${tr(DAY_LABELS[t])} ${fmtNum(s.hours[t])}`).join(" · "))),
        h("div", { class: "kpi" }, h("span", { class: "kpi-label" }, "Main-d'œuvre"), h("span", { class: "kpi-value" }, fmtEur(s.labour))),
        h("div", { class: "kpi" }, h("span", { class: "kpi-label" }, "Frais fixes"), h("span", { class: "kpi-value", id: "st-site-fixed" }, fmtEur(s.fixed)),
          h("span", { class: "kpi-sub" }, "au prorata des heures")),
        h("div", { class: "kpi" }, h("span", { class: "kpi-label" }, "Frais et matériel"), h("span", { class: "kpi-value" }, fmtEur(s.cost))),
        h("div", { class: "kpi strong" }, h("span", { class: "kpi-label" }, "Coût total"), h("span", { class: "kpi-value" }, fmtEur(s.total)))),
      h("h3", null, "Main-d'œuvre et frais fixes par ouvrier"),
      workers.length ? h("table", { class: "list compact", id: "st-site-workers" },
        h("thead", null, h("tr", null, h("th", null, "Ouvrier"), h("th", { class: "num" }, "Heures"), h("th", { class: "num" }, "Main-d'œuvre"), h("th", { class: "num" }, "Frais fixes"))),
        h("tbody", null, workers.map(([wid, v]) => h("tr", { dataset: { id: wid } }, h("th", { scope: "row" }, app.workerName(wid)), h("td", { class: "num" }, fmtNum(v.hours)), h("td", { class: "num" }, fmtEur(v.amount)), h("td", { class: "num" }, fmtEur(v.fixed || 0))))),
        h("tfoot", null, h("tr", { class: "total" }, h("th", { scope: "row" }, "Total"), h("td", { class: "num" }, fmtNum(s.hoursTotal)), h("td", { class: "num" }, fmtEur(s.labour)), h("td", { class: "num" }, fmtEur(s.fixed)))))
        : h("p", { class: "muted" }, "Aucune heure sur ce lieu ce mois."),
      h("h3", null, "Frais et matériel"),
      s.costs.length ? h("table", { class: "list compact" },
        h("thead", null, h("tr", null, h("th", null, "Date"), h("th", null, "Catégorie"), h("th", null, "Description"), h("th", null, "Ouvrier"), h("th", { class: "num" }, "Montant"))),
        h("tbody", null, s.costs.slice().sort((a, b) => (a.date < b.date ? -1 : 1)).map((x) => h("tr", null, h("td", null, fmtDate(x.date)), h("td", null, x.category || ""),
          h("td", null, x.description || ""), h("td", null, x.workerId ? app.workerName(x.workerId) + (x.reimburse ? " (à rembourser)" : "") : ""), h("td", { class: "num" }, fmtEur(x.amount))))),
        h("tfoot", null, h("tr", { class: "total" }, h("th", { colspan: "4", scope: "row" }, "Frais et matériel"), h("td", { class: "num" }, fmtEur(s.cost)))))
        : h("p", { class: "muted" }, "Aucun frais lié à ce lieu ce mois."),
      h("p", { class: "grand" }, h("span", null, "Coût total pour " + app.monthLabel()), h("strong", null, fmtEur(s.total)))));
  }
}
