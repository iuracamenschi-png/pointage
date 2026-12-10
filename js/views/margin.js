// « D'où vient la marge » : fenêtre ouverte en cliquant sur une marge.
// Pour tout le mois (par ouvrier et par lieu), ou pour un seul ouvrier.
import { T, tr } from "../i18n.js?v=e8c7d271fce6";
import { h, fill, fmtEur, fmtNum, openModal } from "../ui.js?v=e8c7d271fce6";

const r2 = (v) => Math.round(v * 100) / 100;
/** « + 1 234,00 € », « − 500,00 € » : le signe dit si la ligne ajoute ou retire de la marge. */
const signed = (v) => (v < 0 ? "− " : "+ ") + fmtEur(Math.abs(v));
const perHour = (margin, hours) => (hours > 0 ? fmtEur(r2(margin / hours)) : "");
const money = (v) => h("td", { class: "num" + (v < 0 ? " neg" : "") }, fmtEur(v));

/**
 * @param app
 * @param workerId  null = tout le mois ; sinon l'explication pour cet ouvrier
 */
export function openMarginDialog(app, workerId = null) {
  const sum = app.summary;
  const body = h("div", { class: "sheet margin-view" });
  // En changeant de vue (mois entier ↔ un ouvrier), on revient en haut de la fenêtre, titre compris.
  const show = (id) => { fill(body, id && sum.workers.has(id) ? worker(id) : overall()); const back = body.closest(".modal-back"); if (back) back.scrollTop = 0; };

  const line = (label, value, cls) => h("tr", { class: cls || null }, h("th", { scope: "row" }, label), h("td", { class: "num" }, value));
  const warnings = (missing, payMissing) => [
    payMissing ? h("p", { class: "alert warn" }, T`${payMissing} ligne${payMissing > 1 ? "s" : ""} sans tarif payé : ce salaire n'est pas compté, la marge est surestimée.`) : null,
    missing ? h("p", { class: "alert warn" }, T`${missing} ligne${missing > 1 ? "s" : ""} sans tarif facturé : ces heures ne sont pas facturées, la marge est sous-estimée.`) : null];

  // ---------------------------------------------------------------- tout le mois
  function overall() {
    const t = sum.totals;
    const ids = [...sum.workers.keys()].sort((a, b) => sum.workers.get(b).margin - sum.workers.get(a).margin);
    const siteIds = [...sum.sites.keys()].filter((id) => sum.sites.get(id).hoursTotal > 0).sort((a, b) => sum.sites.get(b).margin - sum.sites.get(a).margin);
    // Ce qui ne se rattache à aucun lieu : frais fixes facturés, et complément payé pour atteindre un fixe mensuel.
    const topUp = r2([...sum.workers.values()].reduce((s, w) => s + (w.pay - w.payHourly), 0));
    const siteHours = r2(siteIds.reduce((s, id) => s + sum.sites.get(id).hoursTotal, 0));
    const hasForfait = [...sum.workers.values()].some((w) => w.billMode !== "hourly");
    return [
      h("p", { class: "month-line" }, h("strong", null, app.monthLabel()), " · ", T`marge ${fmtEur(t.margin)}`,
        t.hoursTotal > 0 ? T` · ${perHour(t.margin, t.hoursTotal)} par heure travaillée` : null),
      ...warnings(t.missing, t.payMissing),

      h("section", { class: "sheet-section" }, h("h3", null, "Le calcul"),
        h("table", { class: "list compact calc", id: "margin-calc" }, h("tbody", null,
          line(hasForfait ? "Main-d'œuvre facturée (heures × tarif facturé, et forfaits du mois)" : "Main-d'œuvre facturée (heures × tarif facturé)", signed(t.labour)),
          line("Frais fixes et commission facturés", signed(t.fixed)),
          line("Frais à rembourser, facturés", signed(t.refund)),
          line("Total à facturer", fmtEur(t.due), "sub"),
          line("Salaires payés aux ouvriers", signed(-t.pay)),
          line("Frais remboursés aux ouvriers", signed(-t.refund)),
          line("Total à payer", fmtEur(t.payTotal), "sub"),
          h("tr", { class: "total" }, h("th", { scope: "row" }, "Marge = total à facturer − total à payer"), h("td", { class: "num" + (t.margin < 0 ? " neg" : ""), id: "margin-total" }, fmtEur(t.margin))))),
        h("p", { class: "muted hint" }, "Les frais à rembourser sont facturés puis reversés à l'ouvrier : ils ne changent pas la marge.")),

      h("section", { class: "sheet-section" }, h("h3", null, "Par ouvrier"),
        h("div", { class: "table-scroll" }, h("table", { class: "list compact clickable", id: "margin-workers" },
          h("thead", null, h("tr", null, h("th", null, "Ouvrier"), h("th", { class: "num opt" }, "Heures"), h("th", { class: "num" }, "Facturé"),
            h("th", { class: "num" }, "Payé"), h("th", { class: "num" }, "Marge"), h("th", { class: "num opt" }, "Par heure"))),
          h("tbody", null, ids.map((id) => {
            const w = sum.workers.get(id);
            return h("tr", { tabindex: "0", dataset: { id }, onclick: () => show(id), onkeydown: (e) => { if (e.key === "Enter") show(id); } },
              h("th", { scope: "row" }, app.workerName(id), w.payFixed ? h("span", { class: "chip" }, "Fixe") : null,
                w.billMode !== "hourly" ? h("span", { class: "chip" }, "Forfait") : null,
                w.noPay ? h("span", { class: "chip" }, "Patron") : null,
                w.payMissing ? h("span", { class: "chip warn" }, "Tarif payé manquant") : null),
              h("td", { class: "num opt" }, fmtNum(w.hoursTotal)), h("td", { class: "num" }, fmtEur(w.total)), h("td", { class: "num" }, fmtEur(w.payTotal)),
              money(w.margin), h("td", { class: "num opt" }, perHour(w.margin, w.hoursTotal)));
          })),
          h("tfoot", null, h("tr", { class: "total" }, h("th", { scope: "row" }, "Total"), h("td", { class: "num opt" }, fmtNum(t.hoursTotal)),
            h("td", { class: "num" }, fmtEur(t.due)), h("td", { class: "num" }, fmtEur(t.payTotal)), money(t.margin), h("td", { class: "num opt" }, perHour(t.margin, t.hoursTotal)))))),
        h("p", { class: "muted hint" }, "Du plus rentable au moins rentable. Cliquez sur un ouvrier pour voir son détail.")),

      siteIds.length ? h("section", { class: "sheet-section" }, h("h3", null, "Par lieu"),
        h("div", { class: "table-scroll" }, h("table", { class: "list compact", id: "margin-sites" },
          h("thead", null, h("tr", null, h("th", null, "Lieu"), h("th", { class: "num opt" }, "Heures"), h("th", { class: "num" }, "Facturé"), h("th", { class: "num opt" }, "dont frais fixes"),
            h("th", { class: "num" }, "Payé à l'heure"), h("th", { class: "num" }, "Marge"), h("th", { class: "num opt" }, "Par heure"))),
          h("tbody", null,
            siteIds.map((id) => { const s = sum.sites.get(id); return h("tr", { dataset: { id } }, h("th", { scope: "row" }, app.siteName(id)), h("td", { class: "num opt" }, fmtNum(s.hoursTotal)),
              h("td", { class: "num" }, fmtEur(s.billed)), h("td", { class: "num opt" }, fmtEur(s.fixed)), h("td", { class: "num" }, fmtEur(s.pay)), money(s.margin), h("td", { class: "num opt" }, perHour(s.margin, s.hoursTotal))); }),
            t.labourUnallocated ? h("tr", { id: "margin-unallocated-forfait" }, h("th", { scope: "row", class: "wrap" }, "Forfait facturé sans heures ce mois (non réparti par lieu)"), h("td", { class: "opt" }, ""), h("td", { class: "num" }, fmtEur(t.labourUnallocated)), h("td", { class: "opt" }, ""), h("td", null, ""), money(t.labourUnallocated), h("td", { class: "opt" }, "")) : null,
            t.fixedUnallocated ? h("tr", { id: "margin-unallocated-fixed" }, h("th", { scope: "row", class: "wrap" }, "Frais fixes d'ouvriers sans heures ce mois (non répartis par lieu)"), h("td", { class: "opt" }, ""), h("td", { class: "num" }, fmtEur(t.fixedUnallocated)), h("td", { class: "num opt" }, fmtEur(t.fixedUnallocated)), h("td", null, ""), money(t.fixedUnallocated), h("td", { class: "opt" }, "")) : null,
            topUp ? h("tr", { id: "margin-unallocated-topup" }, h("th", { scope: "row", class: "wrap" }, "Complément payé pour atteindre les fixes mensuels (non réparti par lieu)"), h("td", { class: "opt" }, ""), h("td", null, ""), h("td", { class: "opt" }, ""), h("td", null, ""), money(-topUp), h("td", { class: "opt" }, "")) : null),
          h("tfoot", null, h("tr", { class: "total" }, h("th", { scope: "row" }, "Total"), h("td", { class: "num opt" }, fmtNum(siteHours)),
            h("td", { class: "num" }, fmtEur(r2(t.labour + t.fixed))), h("td", { class: "num opt" }, fmtEur(t.fixed)), h("td", { class: "num" }, fmtEur(r2(t.pay - topUp))), h("td", { class: "num" + (t.margin < 0 ? " neg" : ""), id: "margin-sites-total" }, fmtEur(t.margin)), h("td", { class: "opt" }, ""))))),
        h("p", { class: "muted hint" }, "Marge d'un lieu = ce qui est facturé sur ce lieu (main-d'œuvre + part des frais fixes) − ce qui est payé à l'heure pour ces mêmes heures. Les frais fixes d'un ouvrier sont répartis sur ses lieux au prorata de ses heures.",
          hasForfait ? " Un forfait facturé est réparti sur les lieux au prorata des heures de l'ouvrier." : null)) : null,
    ];
  }

  // ---------------------------------------------------------------- un ouvrier
  function worker(id) {
    const w = sum.workers.get(id);
    const siteMargin = (v) => r2(v.amount + (v.fixed || 0) - v.pay);
    const sites = [...w.bySite].sort((a, b) => siteMargin(b[1]) - siteMargin(a[1]));
    const topUp = r2(w.pay - w.payHourly);
    return [
      h("div", { class: "actions-bar" }, h("button", { type: "button", class: "btn small", id: "margin-back", onclick: () => show(null) }, "‹ Toute la marge du mois")),
      h("p", { class: "month-line" }, h("strong", null, app.workerName(id)), " · ", app.monthLabel(), " · ", T`marge ${fmtEur(w.margin)}`,
        w.hoursTotal > 0 ? T` · ${perHour(w.margin, w.hoursTotal)} par heure travaillée` : null),
      ...warnings(w.missing, w.payMissing),

      h("section", { class: "sheet-section" }, h("h3", null, "Le calcul"),
        h("table", { class: "list compact calc", id: "margin-calc" }, h("tbody", null,
          w.billMode === "fixed" ? line(T`Forfait facturé du mois (heures au tarif facturé : ${fmtEur(w.labourHourly)})`, signed(w.billCut ? w.billFixedGross : w.labour))
            : w.billMode === "forced" ? line("Montant facturé indiqué pour ce mois, à la place du forfait", signed(w.labour))
            : w.billMode === "over" ? line(T`Heures au tarif facturé, au-dessus du forfait de ${fmtEur(w.billFixed)}`, signed(w.labour))
            : line(T`Main-d'œuvre facturée (${fmtNum(w.hoursTotal)} h × tarif facturé)`, signed(w.labour)),
          w.billMode === "fixed" && w.billCut ? line(T`Jours V : ${w.absentDays} × ${fmtEur(w.billOff)} retirés du forfait`, signed(-w.billCut)) : null,
          w.fixedDay ? line(T`Forfait par jour travaillé (${w.days.size} jour${w.days.size > 1 ? "s" : ""})`, signed(w.fixedDay)) : null,
          w.fixedMonth ? line("Forfait mensuel", signed(w.fixedMonth)) : null,
          w.commissionPct > 0 ? line(T`Commission (${fmtNum(w.commissionPct)} %)`, signed(w.commission)) : null,
          w.refund ? line("Frais à rembourser, facturés", signed(w.refund)) : null,
          line("Total à facturer", fmtEur(w.total), "sub"),
          w.noPay ? line("Salaire : aucun, c'est le patron", fmtEur(0))
            : w.payFixed ? line(T`Fixe du mois (travail à l'heure : ${fmtEur(w.payHourly)})`, signed(-w.payFixed)) : line("Salaire (heures × tarif payé)", signed(-w.payHourly)),
          w.payExtra ? line("Dépassement payé en plus du fixe", signed(-w.payExtra)) : null,
          w.refund ? line("Frais remboursés à l'ouvrier", signed(-w.refund)) : null,
          line("Total à payer", fmtEur(w.payTotal), "sub"),
          h("tr", { class: "total" }, h("th", { scope: "row" }, "Marge = total à facturer − total à payer"), h("td", { class: "num" + (w.margin < 0 ? " neg" : ""), id: "margin-total" }, fmtEur(w.margin)))))),

      sites.length ? h("section", { class: "sheet-section" }, h("h3", null, "Par lieu"),
        h("div", { class: "table-scroll" }, h("table", { class: "list compact", id: "margin-sites" },
          h("thead", null, h("tr", null, h("th", null, "Lieu"), h("th", { class: "num opt" }, "Heures"), h("th", { class: "num" }, "Facturé"), h("th", { class: "num opt" }, "dont frais fixes"),
            h("th", { class: "num" }, "Payé à l'heure"), h("th", { class: "num" }, "Marge"), h("th", { class: "num opt" }, "Par heure"))),
          h("tbody", null,
            sites.map(([siteId, v]) => { const m = siteMargin(v); return h("tr", null, h("th", { scope: "row" }, app.siteName(siteId)), h("td", { class: "num opt" }, fmtNum(v.hours)),
              h("td", { class: "num" }, fmtEur(r2(v.amount + (v.fixed || 0)))), h("td", { class: "num opt" }, fmtEur(v.fixed || 0)), h("td", { class: "num" }, fmtEur(v.pay)), money(m), h("td", { class: "num opt" }, perHour(m, v.hours))); }),
            topUp ? h("tr", null, h("th", { scope: "row", class: "wrap" }, "Complément payé pour atteindre le fixe mensuel (non réparti par lieu)"), h("td", { class: "opt" }, ""), h("td", null, ""), h("td", { class: "opt" }, ""), h("td", null, ""), money(-topUp), h("td", { class: "opt" }, "")) : null),
          h("tfoot", null, h("tr", { class: "total" }, h("th", { scope: "row" }, "Total"), h("td", { class: "num opt" }, fmtNum(w.hoursTotal)),
            h("td", { class: "num" }, fmtEur(r2(w.labour + w.fixed))), h("td", { class: "num opt" }, fmtEur(w.fixed)), h("td", { class: "num" }, fmtEur(w.payHourly)), h("td", { class: "num" + (w.margin < 0 ? " neg" : ""), id: "margin-sites-total" }, fmtEur(w.margin)), h("td", { class: "opt" }, ""))))),
        h("p", { class: "muted hint" }, tr("Pour changer un tarif, ouvrez la fiche de l'ouvrier : « Tarif facturé au client » ou « Ce que je paie à l'ouvrier »."))) : null,
    ];
  }

  const modal = openModal({ title: "D'où vient la marge", id: "margin-dialog", wide: true, body,
    actions: [{ label: "Fermer", kind: "primary", id: "margin-close", onClick: (close) => close() }] });
  show(workerId);
  return modal;
}
