// Ligne « tarif propre à un lieu » pour un couple ouvrier + lieu : 4 cases (semaine, samedi, dimanche, férié).
// Case vide = tarif de base de l'ouvrier pour ce type de lieu, rappelé en gris dans la case.
import { T, tr } from "../i18n.js?v=e8c7d271fce6";
import { DAY_LABELS, DAY_TYPES } from "../calc.js?v=e8c7d271fce6";
import { h, fmtField, readMoney, toast } from "../ui.js?v=e8c7d271fce6";

export function overrideRow(app, { workerId, siteId, label, meta, idPrefix, tracked, onSaved }) {
  const key = workerId + "|" + siteId;
  const current = () => app.ctx.siteRates.get(key) || null;
  const base = () => { const s = app.ctx.sites.get(siteId); return (s && app.ctx.rates.get(workerId + "|" + s.typeId)) || {}; };
  const ins = {};
  const chip = h("span", { class: "chip own" }, "Tarif propre");

  /** Remet dans les cases ce qui est enregistré, sans toucher à la case en cours de saisie. */
  const reset = () => {
    const cur = current() || {};
    for (const d of DAY_TYPES) if (document.activeElement !== ins[d]) ins[d].value = fmtField(cur[d] > 0 ? cur[d] : null);
    sync();
  };
  /** Met à jour les rappels en gris (tarif de base) et le repère « Tarif propre ». */
  const sync = () => {
    const cur = current(), b = base();
    const own = !!cur && DAY_TYPES.some((d) => cur[d] > 0);
    for (const d of DAY_TYPES) ins[d].placeholder = b[d] > 0 ? fmtField(b[d]) : "–";
    chip.hidden = !own;
    clearBtn.hidden = !own;
    tr.classList.toggle("own", own);
  };
  const commit = async () => {
    const row = { workerId, siteId };
    for (const d of DAY_TYPES) {
      const v = readMoney(ins[d]);
      if (v === undefined) { reset(); return; }
      row[d] = v > 0 ? v : null;
    }
    try {
      if (DAY_TYPES.some((d) => row[d] > 0)) await app.saveRef("siteRates", row);
      else if (current()) await app.removeRef("siteRates", row);
      sync();
      onSaved();
    } catch (err) { toast("Non enregistré : " + err.message, "error"); reset(); }
  };
  const clearBtn = h("button", { type: "button", class: "icon-btn", title: "Revenir au tarif de base", "aria-label": "Revenir au tarif de base pour " + label,
    onclick: tracked(async () => { for (const d of DAY_TYPES) ins[d].value = ""; await commit(); }) }, "×");
  const tr = h("tr", { dataset: { text: (label + " " + (meta || "")).toLowerCase(), worker: workerId, site: siteId } },
    h("th", { scope: "row" }, label, meta ? h("span", { class: "meta" }, meta) : null, chip),
    DAY_TYPES.map((d) => {
      ins[d] = h("input", { type: "text", inputmode: "decimal", class: "money", id: `${idPrefix}-${d}`, "aria-label": T`${label}, ${DAY_LABELS[d]}, tarif propre` });
      ins[d].addEventListener("change", tracked(commit));
      return h("td", { class: "num" }, ins[d]);
    }),
    h("td", { class: "actions" }, clearBtn));
  reset();
  return { tr, sync, first: ins.weekday };
}

/** En-tête commun des tableaux de tarifs propres. */
export function overrideHead(firstLabel) {
  return h("thead", null, h("tr", null, h("th", null, firstLabel), DAY_TYPES.map((d) => h("th", { class: "num" }, DAY_LABELS[d])), h("th", null, "")));
}
