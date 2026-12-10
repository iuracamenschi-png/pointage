// Fiche d'un jour : toutes les lignes d'heures de la date, avec notes.
import { T, tr } from "../i18n.js?v=e8c7d271fce6";
import { DAY_LABELS, daysInMonth, ymd, dayType } from "../calc.js?v=e8c7d271fce6";
import { h, fmtH, fmtEur, fmtNum, fmtLongDate, fmtDate, parseHours, toast, select, byName, openModal } from "../ui.js?v=e8c7d271fce6";
import { openWorkerSheet } from "./worker.js?v=e8c7d271fce6";
import { openSiteSheet } from "./site.js?v=e8c7d271fce6";

function shift(dateStr, delta) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + delta));
  return ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

export function renderDay(app, root) {
  const ui = app.ui.day || (app.ui.day = { siteId: "", hours: "" });
  const date = app.day;
  const type = dayType(date, app.ctx.holidays);
  const holiday = app.ref.holidays.find((x) => x.day === date);
  const lines = app.entries.filter((e) => e.date === date).sort((a, b) =>
    app.siteName(a.siteId).localeCompare(app.siteName(b.siteId), "fr", { numeric: true }) ||
    app.workerName(a.workerId).localeCompare(app.workerName(b.workerId), "fr", { numeric: true }));
  const sites = app.ref.sites.filter((s) => s.active !== false).sort(byName);
  const workers = app.ref.workers.filter((w) => w.active !== false).sort(byName);

  const picker = h("input", { type: "date", id: "day-picker", value: date, "aria-label": "Choisir une date",
    onchange: () => { if (picker.value) app.setDay(picker.value); } });
  root.append(h("div", { class: "toolbar" },
    h("h1", null, cap(fmtLongDate(date))),
    h("span", { class: "pill " + type, id: "day-type" }, holiday && type === "holiday" ? T`Férié · ${holiday.label || ""}` : DAY_LABELS[type]),
    h("div", { class: "month-nav" },
      h("button", { type: "button", class: "icon-btn", id: "day-prev", "aria-label": "Jour précédent", onclick: () => app.setDay(shift(date, -1)) }, "‹"),
      picker,
      h("button", { type: "button", class: "icon-btn", id: "day-next", "aria-label": "Jour suivant", onclick: () => app.setDay(shift(date, 1)) }, "›"))));

  let totalH = 0, totalA = 0, missing = 0;
  const body = h("tbody");
  for (const e of lines) {
    const p = app.priced(e);   // au forfait : la part du forfait qui revient à cette ligne
    totalH = Math.round((totalH + Number(e.hours)) * 100) / 100;
    totalA = Math.round((totalA + p.amount) * 100) / 100;
    if (p.source === "none") missing += 1;
    const key = `${e.workerId}-${e.siteId}`;
    const hoursInput = h("input", { type: "text", inputmode: "decimal", class: "cell wide", id: "dh-" + key, value: fmtH(e.hours),
      "aria-label": T`Heures de ${app.workerName(e.workerId)} sur ${app.siteName(e.siteId)}`,
      onchange: () => changeHours(e, hoursInput) });
    const noteInput = h("input", { type: "text", class: "note", id: "dn-" + key, value: e.note || "", maxlength: "200", placeholder: "Note",
      "aria-label": T`Note pour ${app.workerName(e.workerId)} sur ${app.siteName(e.siteId)}`,
      onchange: async () => {
        try { await app.setHours(date, e.workerId, e.siteId, Number(e.hours), noteInput.value.trim() || null); }
        catch (err) { toast("Non enregistré : " + err.message, "error"); app.render(); }
      } });
    body.append(h("tr", null,
      h("td", null, app.ctx.sites.has(e.siteId)
        ? h("button", { type: "button", class: "name-link", title: "Ouvrir la fiche du lieu : tarifs des ouvriers sur ce lieu", dataset: { site: e.siteId }, onclick: () => openSiteSheet(app, e.siteId) }, app.siteName(e.siteId))
        : app.siteName(e.siteId)),
      h("td", null, app.ctx.workers.has(e.workerId)
        ? h("button", { type: "button", class: "name-link", title: "Ouvrir la fiche : tarifs et frais fixes", dataset: { worker: e.workerId }, onclick: () => openWorkerSheet(app, e.workerId) }, app.workerName(e.workerId))
        : app.workerName(e.workerId)),
      h("td", { class: "num" }, hoursInput),
      h("td", { class: "num" }, p.source === "none" ? h("span", { class: "chip warn" }, "Tarif manquant")
        : p.source === "fixed" ? h("span", { class: "chip" }, "Forfait") : p.source === "free" ? "–" : fmtEur(p.rate) + "/h",
        p.source === "site" ? h("span", { class: "meta" }, "tarif du lieu") : null),
      h("td", { class: "num" }, fmtEur(p.amount)),
      h("td", null, noteInput),
      h("td", { class: "actions" }, h("button", { type: "button", class: "icon-btn", title: "Supprimer la ligne",
        "aria-label": T`Supprimer ${app.workerName(e.workerId)} sur ${app.siteName(e.siteId)}`,
        onclick: async () => {
          try { await app.setHours(date, e.workerId, e.siteId, 0); } catch (err) { toast("Non supprimé : " + err.message, "error"); }
          app.render();
        } }, "×"))));
  }

  root.append(h("section", { class: "kpis" },
    h("div", { class: "kpi" }, h("span", { class: "kpi-label" }, "Heures du jour"), h("span", { class: "kpi-value", id: "day-hours" }, fmtNum(totalH) + " h")),
    h("div", { class: "kpi" }, h("span", { class: "kpi-label" }, "Ouvriers présents"), h("span", { class: "kpi-value" }, String(new Set(lines.map((e) => e.workerId)).size))),
    h("div", { class: "kpi strong" }, h("span", { class: "kpi-label" }, "Main-d'œuvre du jour"), h("span", { class: "kpi-value", id: "day-amount" }, fmtEur(totalA)))));
  const absentToday = app.absences.filter((a) => a.date === date).map((a) => app.workerName(a.workerId)).sort((a, b) => a.localeCompare(b, "fr"));
  if (absentToday.length) root.append(h("p", { class: "alert info", id: "day-absent" }, T`Jour V (non travaillé) : ${absentToday.join(", ")}. Il se tape et se retire dans le calendrier.`));
  if (missing) root.append(h("p", { class: "alert warn" }, T`${missing} ligne${missing > 1 ? "s" : ""} sans tarif pour ce type de jour : montant compté à 0 €.`));

  if (lines.length) {
    root.append(h("div", { class: "table-scroll" }, h("table", { class: "list", id: "day-table" },
      h("thead", null, h("tr", null, h("th", null, "Lieu"), h("th", null, "Ouvrier"), h("th", { class: "num" }, "Heures"),
        h("th", { class: "num" }, "Tarif"), h("th", { class: "num" }, "Montant"), h("th", null, "Note"), h("th", null, ""))),
      body)));
  } else {
    root.append(h("div", { class: "empty" }, h("p", null, "Aucune heure encodée ce jour.")));
  }

  // ---------------------------------------------------------------- ajout d'une ligne
  const workerSel = select({ id: "add-worker", required: true }, workers.map((w) => ({ value: w.id, label: w.name })), "Ouvrier…");
  const siteSel = select({ id: "add-site", required: true, value: ui.siteId }, sites.map((s) => ({ value: s.id, label: s.name })), "Lieu…");
  const hoursIn = h("input", { type: "text", inputmode: "decimal", id: "add-hours", placeholder: "8", value: ui.hours, required: true, size: "5" });
  const noteIn = h("input", { type: "text", id: "add-note", placeholder: "Note (facultatif)", maxlength: "200" });
  root.append(h("form", { class: "add-form", id: "day-add", onsubmit: async (ev) => {
    ev.preventDefault();
    const hours = parseHours(hoursIn.value);
    if (!workerSel.value || !siteSel.value) { toast("Choisissez un ouvrier et un lieu.", "error"); return; }
    if (!hours) { toast("Indiquez des heures valides : 8 · 7,5 · 7h30.", "error"); hoursIn.focus(); return; }
    if (hours + app.otherHours(date, workerSel.value, siteSel.value) > 24) { toast(T`${app.workerName(workerSel.value)} dépasserait 24 h ce jour-là.`, "error"); return; }
    const existed = app.entries.some((e) => e.date === date && e.workerId === workerSel.value && e.siteId === siteSel.value);
    ui.siteId = siteSel.value;
    ui.hours = hoursIn.value;
    try {
      await app.setHours(date, workerSel.value, siteSel.value, hours, noteIn.value.trim() || undefined);
      if (existed) toast("Cette ligne existait déjà : ses heures ont été remplacées.");
    } catch (err) { toast("Non enregistré : " + err.message, "error"); }
    app.render();
    const next = document.getElementById("add-worker");
    if (next) next.focus();
  } },
  h("h2", null, "Ajouter une ligne"),
  h("div", { class: "form-row" },
    h("div", { class: "field" }, h("label", { for: "add-worker" }, "Ouvrier"), workerSel),
    h("div", { class: "field" }, h("label", { for: "add-site" }, "Lieu"), siteSel),
    h("div", { class: "field narrow" }, h("label", { for: "add-hours" }, "Heures"), hoursIn),
    h("div", { class: "field grow" }, h("label", { for: "add-note" }, "Note"), noteIn),
    h("button", { type: "submit", class: "btn primary", id: "add-submit" }, "Ajouter")),
  h("div", { class: "form-row" },
    h("button", { type: "button", class: "btn", id: "add-team", onclick: teamDialog }, "Ajouter une équipe sur un lieu"),
    h("button", { type: "button", class: "btn", id: "copy-day", onclick: copyLastDay }, "Copier le dernier jour encodé"))));

  async function changeHours(e, input) {
    const parsed = parseHours(input.value);
    const prev = Number(e.hours);
    if (parsed === null) { input.value = fmtH(prev); toast("Heures non valides. Exemples : 8 · 7,5 · 7h30.", "error"); return; }
    if (parsed === prev) { input.value = fmtH(prev); return; }
    if (parsed + app.otherHours(date, e.workerId, e.siteId) > 24) { input.value = fmtH(prev); toast(T`${app.workerName(e.workerId)} dépasserait 24 h ce jour-là.`, "error"); return; }
    try { await app.setHours(date, e.workerId, e.siteId, parsed); } catch (err) { toast("Non enregistré : " + err.message, "error"); }
    app.render();
  }

  function teamDialog() {
    const site = select({ id: "team-site", value: ui.siteId }, sites.map((s) => ({ value: s.id, label: s.name })), "Lieu…");
    const hours = h("input", { type: "text", inputmode: "decimal", id: "team-hours", value: ui.hours || "8", size: "5" });
    const boxes = workers.map((w) => {
      const box = h("input", { type: "checkbox", id: "team-" + w.id, value: w.id });
      return { w, box, row: h("label", { class: "check", for: "team-" + w.id }, box, h("span", null, w.name), w.role ? h("span", { class: "meta" }, w.role) : null) };
    });
    const search = h("input", { type: "search", id: "team-filter", placeholder: "Filtrer les ouvriers…", "aria-label": "Filtrer les ouvriers",
      oninput: () => { const q = search.value.trim().toLowerCase(); for (const b of boxes) b.row.hidden = !!q && !b.w.name.toLowerCase().includes(q); } });
    openModal({
      title: "Ajouter une équipe",
      wide: true,
      body: h("div", null,
        h("div", { class: "form-row" },
          h("div", { class: "field grow" }, h("label", { for: "team-site" }, "Lieu"), site),
          h("div", { class: "field narrow" }, h("label", { for: "team-hours" }, "Heures chacun"), hours)),
        search, h("div", { class: "check-list" }, boxes.map((b) => b.row))),
      actions: [
        { label: "Annuler", onClick: (close) => close() },
        { label: "Ajouter les ouvriers cochés", kind: "primary", id: "team-ok", onClick: async (close) => {
          const hrs = parseHours(hours.value);
          const picked = boxes.filter((b) => b.box.checked).map((b) => b.w);
          if (!site.value) { toast("Choisissez un lieu.", "error"); return; }
          if (!hrs) { toast("Indiquez des heures valides.", "error"); return; }
          if (!picked.length) { toast("Cochez au moins un ouvrier.", "error"); return; }
          const tooMuch = picked.filter((w) => hrs + app.otherHours(date, w.id, site.value) > 24);
          if (tooMuch.length) { toast(T`Plus de 24 h ce jour-là pour : ${tooMuch.map((w) => w.name).join(", ")}.`, "error"); return; }
          ui.siteId = site.value;
          ui.hours = hours.value;
          close();
          try { for (const w of picked) await app.setHours(date, w.id, site.value, hrs); toast(T`${picked.length} ligne${picked.length > 1 ? "s" : ""} ajoutée${picked.length > 1 ? "s" : ""}.`); }
          catch (err) { toast("Ajout incomplet : " + err.message, "error"); }
          app.render();
        } },
      ],
    });
  }

  async function copyLastDay() {
    let source = app.entries.filter((e) => e.date < date);
    if (!source.length) {
      const [y, m] = date.split("-").map(Number);
      const py = m === 1 ? y - 1 : y, pm = m === 1 ? 12 : m - 1;
      try { source = (await app.store.loadRange(ymd(py, pm, 1), ymd(py, pm, daysInMonth(py, pm)))).entries; }
      catch (err) { toast(err.message, "error"); return; }
    }
    if (!source.length) { toast("Aucun jour encodé avant celui-ci.", "info"); return; }
    const last = source.reduce((mx, e) => (e.date > mx ? e.date : mx), "");
    const todo = source.filter((e) => e.date === last && app.ctx.sites.has(e.siteId) && app.ctx.workers.has(e.workerId) &&
      !app.entries.some((x) => x.date === date && x.workerId === e.workerId && x.siteId === e.siteId));
    if (!todo.length) { toast(T`Les lignes du ${fmtDate(last)} sont déjà présentes.`, "info"); return; }
    const ok = await app.confirm(T`Copier ${todo.length} ligne${todo.length > 1 ? "s" : ""} du ${fmtDate(last)} vers le ${fmtDate(date)} ? Les lignes déjà encodées ne changent pas.`,
      { title: "Copier un jour", okLabel: "Copier" });
    if (!ok) return;
    try { for (const e of todo) await app.setHours(date, e.workerId, e.siteId, Number(e.hours)); toast(T`${todo.length} ligne${todo.length > 1 ? "s" : ""} copiée${todo.length > 1 ? "s" : ""}.`); }
    catch (err) { toast("Copie incomplète : " + err.message, "error"); }
    app.render();
  }
}
