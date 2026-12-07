// Paramètres : ouvriers, lieux, tarifs, jours fériés, données.
import { T, tr } from "../i18n.js";
import { DAY_LABELS, DAY_TYPES, belgianHolidays, priceEntry } from "../calc.js";
import { h, fmtEur, fmtDate, fmtField, readMoney, toast, select, byName, exportText, toCsv, framed } from "../ui.js";
import { uuid } from "../store.js";
import { openWorkerSheet } from "./worker.js";
import { openSiteSheet } from "./site.js";

const TABS = [["ouvriers", "Ouvriers"], ["lieux", "Lieux"], ["tarifs", "Tarifs"], ["feries", "Jours fériés"], ["donnees", "Données"]];

export function renderSettings(app, root) {
  const ui = app.ui.settings || (app.ui.settings = {});
  if (!ui.tab) ui.tab = "ouvriers";
  root.append(h("div", { class: "toolbar" }, h("h1", null, "Paramètres"),
    h("div", { class: "segmented", role: "group", "aria-label": "Rubriques" }, TABS.map(([id, label]) =>
      h("button", { type: "button", class: "seg" + (ui.tab === id ? " active" : ""), id: "set-" + id, onclick: () => { ui.tab = id; app.render(); } }, label)))));
  ({ ouvriers: workersTab, lieux: sitesTab, tarifs: ratesTab, feries: holidaysTab, donnees: dataTab })[ui.tab]();

  async function save(name, row, { rerender = false } = {}) {
    try { await app.saveRef(name, row); if (rerender) app.render(); return true; }
    catch (err) { toast("Non enregistré : " + err.message, "error"); app.render(); return false; }
  }
  async function remove(name, row, question) {
    const ok = await app.confirm(question, { title: "Supprimer", okLabel: "Supprimer", danger: true });
    if (!ok) return;
    try { await app.removeRef(name, row); } catch (err) { toast(err.message, "error"); }
    app.render();
  }

  // ---------------------------------------------------------------- ouvriers
  function workersTab() {
    const list = [...app.ref.workers].sort((a, b) => (a.active === false) - (b.active === false) || byName(a, b));
    const types = [...app.ref.types].sort(byName);
    const open = (id) => openWorkerSheet(app, id);
    const rows = list.map((w) => {
      const weekday = types.map((t) => ({ t, r: app.ctx.rates.get(w.id + "|" + t.id) }));
      const noRate = weekday.every((x) => !(x.r && x.r.weekday > 0));
      const fixed = [w.fixedDay > 0 ? T`${fmtEur(w.fixedDay)} / jour` : null, w.fixedMonth > 0 ? T`${fmtEur(w.fixedMonth)} / mois` : null].filter(Boolean).join(" · ");
      return h("tr", { tabindex: "0", dataset: { id: w.id }, class: w.active === false ? "inactive" : "",
        onclick: () => open(w.id), onkeydown: (e) => { if (e.key === "Enter") open(w.id); } },
      h("th", { scope: "row" }, h("span", { class: "name-link" }, w.name), noRate ? h("span", { class: "chip warn" }, "Tarifs à renseigner") : null),
      h("td", null, w.role || ""),
      weekday.map((x) => h("td", { class: "num" }, x.r && x.r.weekday > 0 ? fmtEur(x.r.weekday) : "")),
      h("td", null, fixed),
      h("td", null, w.active === false ? h("span", { class: "chip" }, "Inactif") : ""));
    });
    const nName = h("input", { type: "text", id: "new-w-name", maxlength: "80", required: true, placeholder: "Nom et prénom" });
    const nRole = h("input", { type: "text", id: "new-w-role", maxlength: "60", placeholder: "Soudeur, monteur…" });
    root.append(
      h("p", { class: "muted hint" }, "Cliquez sur un ouvrier pour ouvrir sa fiche : tarifs par type de lieu et par jour, frais fixes, tarifs spéciaux sur un lieu."),
      list.length ? h("div", { class: "table-scroll" }, h("table", { class: "list clickable", id: "workers-table" },
        h("thead", null, h("tr", null, h("th", null, "Ouvrier"), h("th", null, "Fonction"),
          types.map((t) => h("th", { class: "num" }, T`${t.name} · semaine (€/h)`)), h("th", null, "Frais fixes"), h("th", null, ""))),
        h("tbody", null, rows))) : h("div", { class: "empty" }, h("p", null, "Aucun ouvrier pour l'instant.")),
      h("form", { class: "add-form", id: "new-worker", onsubmit: async (ev) => {
        ev.preventDefault();
        if (!nName.value.trim()) return;
        const id = uuid();
        const ok = await save("workers", { id, name: nName.value.trim(), role: nRole.value.trim() || null, fixedDay: 0, fixedMonth: 0, active: true });
        if (ok) { app.render(); open(id); }
      } },
      h("h2", null, "Ajouter un ouvrier"),
      h("div", { class: "form-row" },
        h("div", { class: "field grow" }, h("label", { for: "new-w-name" }, "Nom"), nName),
        h("div", { class: "field" }, h("label", { for: "new-w-role" }, "Fonction"), nRole),
        h("button", { type: "submit", class: "btn primary", id: "new-w-submit" }, "Ajouter et régler ses tarifs"))));
  }

  // ---------------------------------------------------------------- lieux et types
  function sitesTab() {
    const types = [...app.ref.types].sort(byName);
    const typeOptions = types.map((t) => ({ value: t.id, label: t.name }));
    const typeRows = types.map((t) => {
      const name = h("input", { type: "text", id: "t-name-" + t.id, value: t.name, maxlength: "40", "aria-label": "Nom du type" });
      name.addEventListener("change", async () => {
        if (!name.value.trim()) { name.value = t.name; return; }
        t.name = name.value.trim();
        await save("types", t, { rerender: true });
      });
      return h("li", null, name, h("button", { type: "button", class: "icon-btn", title: "Supprimer ce type", "aria-label": "Supprimer le type " + t.name,
        onclick: () => remove("types", t, T`Supprimer le type « ${t.name} » et les tarifs qui y sont liés ?`) }, "×"));
    });
    const nType = h("input", { type: "text", id: "new-type", maxlength: "40", placeholder: "Atelier, déplacement…", required: true });

    const list = [...app.ref.sites].sort((x, y) => (x.active === false) - (y.active === false) || byName(x, y));
    const open = (id) => openSiteSheet(app, id);
    const rows = list.map((x) => {
      const own = app.ref.siteRates.filter((r) => r.siteId === x.id && DAY_TYPES.some((d) => r[d] > 0)).length;
      return h("tr", { tabindex: "0", dataset: { id: x.id }, class: x.active === false ? "inactive" : "",
        onclick: () => open(x.id), onkeydown: (e) => { if (e.key === "Enter") open(x.id); } },
      h("th", { scope: "row" }, h("span", { class: "name-link" }, x.name)),
      h("td", null, x.client || ""),
      h("td", null, app.typeName(x.typeId)),
      h("td", null, own ? T`${own} ouvrier${own > 1 ? "s" : ""} avec un tarif propre` : "Tarif de base pour tous"),
      h("td", null, x.active === false ? h("span", { class: "chip" }, "Inactif") : ""));
    });
    const nName = h("input", { type: "text", id: "new-s-name", maxlength: "80", required: true, placeholder: "Nom du chantier ou de l'usine" });
    const nClient = h("input", { type: "text", id: "new-s-client", maxlength: "80", placeholder: "Facultatif" });
    const nSType = select({ id: "new-s-type", required: true, value: types[0] ? types[0].id : "" }, typeOptions);

    root.append(
      h("section", { class: "panel" },
        h("h2", null, "Types de lieu"),
        h("p", { class: "muted hint" }, "Chaque ouvrier a un tarif par type de lieu : par exemple un tarif sur chantier et un autre à l'usine."),
        h("ul", { class: "type-list", id: "type-list" }, typeRows),
        h("form", { class: "form-row", id: "new-type-form", onsubmit: async (ev) => {
          ev.preventDefault();
          if (!nType.value.trim()) return;
          await save("types", { id: uuid(), name: nType.value.trim() }, { rerender: true });
        } }, h("div", { class: "field" }, h("label", { for: "new-type" }, "Nouveau type"), nType), h("button", { type: "submit", class: "btn" }, "Ajouter le type"))),
      h("h2", null, "Lieux de travail"),
      h("p", { class: "muted hint" }, "Cliquez sur un lieu pour ouvrir sa fiche : nom, client, type, et tarifs propres des ouvriers sur ce lieu."),
      list.length ? h("div", { class: "table-scroll" }, h("table", { class: "list clickable", id: "sites-table" },
        h("thead", null, h("tr", null, h("th", null, "Lieu"), h("th", null, "Client"), h("th", null, "Type"), h("th", null, "Tarifs"), h("th", null, ""))),
        h("tbody", null, rows))) : h("div", { class: "empty" }, h("p", null, "Aucun lieu pour l'instant.")),
      h("form", { class: "add-form", id: "new-site", onsubmit: async (ev) => {
        ev.preventDefault();
        if (!nName.value.trim()) return;
        if (!nSType.value) { toast("Créez d'abord un type de lieu.", "error"); return; }
        const id = uuid();
        const ok = await save("sites", { id, name: nName.value.trim(), client: nClient.value.trim() || null, typeId: nSType.value, active: true });
        if (ok) { app.render(); open(id); }
      } },
      h("h2", null, "Ajouter un lieu"),
      h("div", { class: "form-row" },
        h("div", { class: "field grow" }, h("label", { for: "new-s-name" }, "Nom"), nName),
        h("div", { class: "field" }, h("label", { for: "new-s-client" }, "Client"), nClient),
        h("div", { class: "field" }, h("label", { for: "new-s-type" }, "Type"), nSType),
        h("button", { type: "submit", class: "btn primary", id: "new-s-submit" }, "Ajouter et ouvrir sa fiche"))));
  }

  // ---------------------------------------------------------------- tarifs
  function ratesTab() {
    const types = [...app.ref.types].sort(byName);
    const workers = [...app.ref.workers].sort((a, b) => (a.active === false) - (b.active === false) || byName(a, b));
    const rateOf = (workerId, typeId) => app.ctx.rates.get(workerId + "|" + typeId) || { workerId, typeId, weekday: null, saturday: null, sunday: null, holiday: null };

    const filter = h("input", { type: "search", id: "rate-filter", placeholder: "Filtrer par nom…", value: ui.rateFilter || "", "aria-label": "Filtrer les ouvriers",
      oninput: () => { ui.rateFilter = filter.value; applyFilter(); } });
    const body = h("tbody");
    for (const w of workers) {
      const tds = [];
      for (const t of types) {
        for (const d of DAY_TYPES) {
          const r = rateOf(w.id, t.id);
          const input = h("input", { type: "text", inputmode: "decimal", class: "money", id: `r-${w.id}-${t.id}-${d}`, value: fmtField(r[d]),
            "aria-label": `${w.name}, ${tr(t.name)}, ${tr(DAY_LABELS[d])}` });
          input.addEventListener("change", async () => {
            const v = readMoney(input);
            if (v === undefined) { input.value = fmtField(rateOf(w.id, t.id)[d]); return; }
            const row = { ...rateOf(w.id, t.id), [d]: v };
            input.value = fmtField(v);
            await save("rates", row);
          });
          tds.push(h("td", { class: "num" + (d === "weekday" ? " first" : "") }, input));
        }
      }
      body.append(h("tr", { dataset: { text: (w.name || "").toLowerCase() }, class: w.active === false ? "inactive" : "" },
        h("th", { scope: "row" }, h("button", { type: "button", class: "name-link", title: "Ouvrir la fiche", dataset: { worker: w.id }, onclick: () => openWorkerSheet(app, w.id) }, w.name),
          w.active === false ? h("span", { class: "meta" }, " inactif") : null), tds));
    }
    function applyFilter() {
      const q = (ui.rateFilter || "").trim().toLowerCase();
      for (const tr of body.children) tr.hidden = !!q && !tr.dataset.text.includes(q);
    }

    root.append(h("h2", null, "Tarifs de base"),
      h("p", { class: "muted hint" }, "Tarif horaire payé à l'ouvrier, en euros : un montant fixe par type de lieu et par type de jour. Il s'applique partout, sauf tarif propre à un lieu (plus bas). Une case vide = pas de tarif : heures signalées et comptées à 0 €."));
    if (!types.length || !workers.length) {
      root.append(h("div", { class: "empty" }, h("p", null, "Créez d'abord au moins un ouvrier et un type de lieu.")));
      return;
    }
    root.append(h("div", { class: "actions-bar" }, filter,
      h("button", { type: "button", class: "btn", id: "fill-rates", onclick: fillFromWeekday }, "Recopier le tarif semaine dans les cases vides")),
    h("div", { class: "table-scroll" }, h("table", { class: "list form-table rates", id: "rates-table" },
      h("thead", null,
        h("tr", null, h("th", { rowspan: "2" }, "Ouvrier"), types.map((t) => h("th", { colspan: "4", class: "group-head" }, t.name))),
        h("tr", null, types.map(() => DAY_TYPES.map((d) => h("th", { class: "num" + (d === "weekday" ? " first" : "") }, DAY_LABELS[d]))))),
      body)));
    applyFilter();

    async function fillFromWeekday() {
      const todo = [];
      for (const w of workers) for (const t of types) {
        const r = rateOf(w.id, t.id);
        if (r.weekday > 0 && DAY_TYPES.some((d) => !(r[d] > 0))) {
          todo.push({ ...r, saturday: r.saturday > 0 ? r.saturday : r.weekday, sunday: r.sunday > 0 ? r.sunday : r.weekday, holiday: r.holiday > 0 ? r.holiday : r.weekday });
        }
      }
      if (!todo.length) { toast("Aucune case vide à compléter.", "info"); return; }
      const ok = await app.confirm(T`Compléter les cases samedi, dimanche et férié vides avec le tarif semaine, pour ${todo.length} tarif${todo.length > 1 ? "s" : ""} ? Les cases déjà remplies ne changent pas.`,
        { title: "Recopier le tarif semaine", okLabel: "Compléter" });
      if (!ok) return;
      try { for (const row of todo) await app.saveRef("rates", row); toast("Cases complétées."); }
      catch (err) { toast("Incomplet : " + err.message, "error"); }
      app.render();
    }

    // Tarifs spéciaux : un ouvrier sur un lieu précis.
    const sites = [...app.ref.sites].sort(byName);
    const special = app.ref.siteRates.filter((r) => DAY_TYPES.some((d) => r[d] > 0)).sort((a, b) => app.workerName(a.workerId).localeCompare(app.workerName(b.workerId), "fr") || app.siteName(a.siteId).localeCompare(app.siteName(b.siteId), "fr"));
    const sRows = special.map((r) => h("tr", null, h("th", { scope: "row" }, app.workerName(r.workerId)), h("td", null, app.siteName(r.siteId)),
      DAY_TYPES.map((d) => {
        const input = h("input", { type: "text", inputmode: "decimal", class: "money", id: `sr-${r.workerId}-${r.siteId}-${d}`, value: fmtField(r[d]),
          "aria-label": `${app.workerName(r.workerId)}, ${app.siteName(r.siteId)}, ${tr(DAY_LABELS[d])}` });
        input.addEventListener("change", async () => {
          const v = readMoney(input);
          if (v === undefined) { input.value = fmtField(r[d]); return; }
          r[d] = v;
          input.value = fmtField(v);
          await save("siteRates", r);
        });
        return h("td", { class: "num" }, input);
      }),
      h("td", { class: "actions" }, h("button", { type: "button", class: "icon-btn", title: "Supprimer", "aria-label": "Supprimer ce tarif propre",
        onclick: () => remove("siteRates", r, T`Supprimer le tarif propre de ${app.workerName(r.workerId)} sur ${app.siteName(r.siteId)} ? Son tarif de base s'appliquera.`) }, "×"))));
    const sw = select({ id: "sr-worker", required: true }, workers.filter((w) => w.active !== false).map((w) => ({ value: w.id, label: w.name })), "Ouvrier…");
    const ss = select({ id: "sr-site", required: true }, sites.filter((s) => s.active !== false).map((s) => ({ value: s.id, label: s.name })), "Lieu…");
    const sIn = Object.fromEntries(DAY_TYPES.map((d) => [d, h("input", { type: "text", inputmode: "decimal", class: "money", id: "sr-new-" + d })]));
    root.append(h("section", { class: "panel" },
      h("h2", null, "Tarifs par lieu"),
      h("p", { class: "muted hint" }, "Quand un ouvrier a un tarif propre sur un chantier précis. Une case vide reprend son tarif de base. Ces tarifs se règlent aussi dans la fiche de l'ouvrier ou du lieu."),
      special.length ? h("div", { class: "table-scroll" }, h("table", { class: "list form-table", id: "special-table" },
        h("thead", null, h("tr", null, h("th", null, "Ouvrier"), h("th", null, "Lieu"), DAY_TYPES.map((d) => h("th", { class: "num" }, DAY_LABELS[d])), h("th", null, ""))),
        h("tbody", null, sRows))) : null,
      h("form", { class: "form-row", id: "new-special", onsubmit: async (ev) => {
        ev.preventDefault();
        if (!sw.value || !ss.value) { toast("Choisissez un ouvrier et un lieu.", "error"); return; }
        const row = { workerId: sw.value, siteId: ss.value };
        for (const d of DAY_TYPES) { const v = readMoney(sIn[d]); if (v === undefined) return; row[d] = v; }
        if (!DAY_TYPES.some((d) => row[d] > 0)) { toast("Indiquez au moins un tarif.", "error"); return; }
        await save("siteRates", row, { rerender: true });
      } },
      h("div", { class: "field" }, h("label", { for: "sr-worker" }, "Ouvrier"), sw),
      h("div", { class: "field" }, h("label", { for: "sr-site" }, "Lieu"), ss),
      DAY_TYPES.map((d) => h("div", { class: "field narrow" }, h("label", { for: "sr-new-" + d }, DAY_LABELS[d] + " (€/h)"), sIn[d])),
      h("button", { type: "submit", class: "btn", id: "sr-submit" }, "Ajouter le tarif par lieu"))));
  }

  // ---------------------------------------------------------------- jours fériés
  function holidaysTab() {
    if (!ui.holidayYear) ui.holidayYear = app.year;
    const year = ui.holidayYear;
    const list = app.ref.holidays.filter((x) => x.day.startsWith(year + "-")).sort((a, b) => (a.day < b.day ? -1 : 1));
    const legal = belgianHolidays(year).filter((x) => !app.ctx.holidays.has(x.day));
    const dIn = h("input", { type: "date", id: "new-h-day", required: true, min: `${year}-01-01`, max: `${year}-12-31` });
    const lIn = h("input", { type: "text", id: "new-h-label", maxlength: "60", placeholder: "Pont, fête locale…" });
    root.append(
      h("p", { class: "muted hint" }, "Les heures prestées un jour de cette liste sont payées au tarif « Férié ». Ajoutez-y les jours propres à l'entreprise si besoin."),
      h("div", { class: "actions-bar" },
        h("div", { class: "month-nav" },
          h("button", { type: "button", class: "icon-btn", "aria-label": "Année précédente", onclick: () => { ui.holidayYear = year - 1; app.render(); } }, "‹"),
          h("span", { class: "month-label", id: "holiday-year" }, String(year)),
          h("button", { type: "button", class: "icon-btn", "aria-label": "Année suivante", onclick: () => { ui.holidayYear = year + 1; app.render(); } }, "›")),
        legal.length ? h("button", { type: "button", class: "btn", id: "add-legal", onclick: async () => {
          try { for (const x of legal) await app.saveRef("holidays", x); toast(T`${legal.length} jour${legal.length > 1 ? "s" : ""} férié${legal.length > 1 ? "s" : ""} ajouté${legal.length > 1 ? "s" : ""}.`); }
          catch (err) { toast("Incomplet : " + err.message, "error"); }
          app.render();
        } }, T`Ajouter les jours fériés légaux belges de ${year} (${legal.length})`) : null),
      list.length ? h("table", { class: "list compact", id: "holidays-table" },
        h("thead", null, h("tr", null, h("th", null, "Date"), h("th", null, "Libellé"), h("th", null, ""))),
        h("tbody", null, list.map((x) => h("tr", null, h("td", null, fmtDate(x.day)), h("td", null, x.label || ""),
          h("td", { class: "actions" }, h("button", { type: "button", class: "icon-btn", title: "Supprimer", "aria-label": "Supprimer le " + fmtDate(x.day),
            onclick: () => remove("holidays", x, T`Retirer le ${fmtDate(x.day)} des jours fériés ? Les heures de ce jour repasseront au tarif normal.`) }, "×"))))))
        : h("div", { class: "empty" }, h("p", null, T`Aucun jour férié enregistré pour ${year}.`)),
      h("form", { class: "add-form", id: "new-holiday", onsubmit: async (ev) => {
        ev.preventDefault();
        if (!dIn.value) return;
        await save("holidays", { day: dIn.value, label: lIn.value.trim() || null }, { rerender: true });
      } },
      h("h2", null, "Ajouter un jour"),
      h("div", { class: "form-row" },
        h("div", { class: "field" }, h("label", { for: "new-h-day" }, "Date"), dIn),
        h("div", { class: "field grow" }, h("label", { for: "new-h-label" }, "Libellé"), lIn),
        h("button", { type: "submit", class: "btn primary" }, "Ajouter"))));
  }

  // ---------------------------------------------------------------- données
  function dataTab() {
    const demo = app.store.mode === "demo";
    const monthCsv = () => toCsv([["Date", "Ouvrier", "Lieu", "Type de lieu", "Type de jour", "Heures", "Tarif", "Montant", "Note"],
      ...[...app.entries].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)).map((e) => {
        const p = priceEntry(app.ctx, e); const s = app.ctx.sites.get(e.siteId);
        return [fmtDate(e.date), app.workerName(e.workerId), app.siteName(e.siteId), s ? app.typeName(s.typeId) : "", DAY_LABELS[p.type], Number(e.hours), p.rate, p.amount, e.note || ""];
      })]);
    const expCsv = () => toCsv([["Date", "Ouvrier", "Lieu", "Catégorie", "Description", "Montant", "À rembourser"],
      ...[...app.expenses].sort((a, b) => (a.date < b.date ? -1 : 1)).map((x) => [fmtDate(x.date), x.workerId ? app.workerName(x.workerId) : "", x.siteId ? app.siteName(x.siteId) : "",
        x.category || "", x.description || "", Number(x.amount), x.reimburse ? "oui" : "non"])]);

    root.append(h("section", { class: "panel" },
      h("h2", null, "Exports de " + app.monthLabel()),
      h("div", { class: "form-row" },
        h("button", { type: "button", class: "btn", id: "export-hours", onclick: () => exportText(`heures-${app.monthKey()}.csv`, monthCsv()) }, "Heures du mois (CSV)"),
        h("button", { type: "button", class: "btn", id: "export-expenses", onclick: () => exportText(`frais-${app.monthKey()}.csv`, expCsv()) }, "Frais du mois (CSV)")),
      h("p", { class: "muted hint" }, "Les fichiers CSV s'ouvrent dans Excel. Le relevé par ouvrier s'exporte depuis l'onglet Relevés.")));

    if (!demo) {
      root.append(h("section", { class: "panel" },
        h("h2", null, "Compte"),
        h("p", null, "Connecté : ", h("strong", null, app.user ? app.user.email : "")),
        h("p", { class: "muted hint" }, "Les données sont enregistrées en ligne, dans la base Supabase de l'entreprise. Les comptes se créent dans Supabase (Authentication > Users).")));
      return;
    }

    const file = h("input", { type: "file", id: "import-file", accept: "application/json,.json", "aria-label": "Fichier de sauvegarde" });
    root.append(h("section", { class: "panel" },
      h("h2", null, "Mode démo"),
      h("p", null, "Le site n'est pas encore relié à une base en ligne : tout ce qui est encodé ici reste dans ce navigateur, sur cet appareil."),
      h("div", { class: "form-row" },
        h("button", { type: "button", class: "btn", id: "demo-example", onclick: async () => {
          const ok = await app.confirm(T`Remplacer toutes les données de la démo par l'exemple, sur ${app.monthLabel()} ?`, { title: "Charger l'exemple", okLabel: "Charger l'exemple", danger: true });
          if (!ok) return;
          app.store.seedExample(app.year, app.month);
          await app.loadRef(); await app.reload(); toast("Exemple chargé.");
        } }, "Charger l'exemple"),
        h("button", { type: "button", class: "btn danger", id: "demo-clear", onclick: async () => {
          const ok = await app.confirm("Effacer tous les ouvriers, lieux, tarifs, heures et frais de la démo ? Cette action ne peut pas être annulée.", { title: "Tout effacer", okLabel: "Tout effacer", danger: true });
          if (!ok) return;
          app.store.reset();
          app.ui = { settings: { tab: "donnees" } };
          await app.loadRef(); await app.reload(); toast("Démo vidée.");
        } }, "Tout effacer"),
        h("button", { type: "button", class: "btn", id: "demo-backup", onclick: () => exportText(`pointage-sauvegarde-${app.today}.json`, app.store.exportJson(), "application/json") }, "Sauvegarde (JSON)")),
      h("div", { class: "form-row" },
        h("div", { class: "field" }, h("label", { for: "import-file" }, "Restaurer une sauvegarde"), file),
        h("button", { type: "button", class: "btn", id: "demo-restore", onclick: async () => {
          const f = file.files && file.files[0];
          if (!f) { toast("Choisissez d'abord un fichier de sauvegarde.", "error"); return; }
          const ok = await app.confirm("Remplacer toutes les données de la démo par celles du fichier ?", { title: "Restaurer", okLabel: "Restaurer", danger: true });
          if (!ok) return;
          try {
            const data = JSON.parse((await f.text()).replace(/^﻿/, ""));
            if (!data || !Array.isArray(data.workers) || !Array.isArray(data.entries)) throw new Error("ce fichier n'est pas une sauvegarde du pointage");
            app.store.importJson(JSON.stringify(data));
            await app.loadRef(); await app.reload(); toast("Sauvegarde restaurée.");
          } catch (err) { toast("Restauration impossible : " + err.message, "error"); }
        } }, "Restaurer")),
      framed ? h("p", { class: "muted hint" }, "Dans cet aperçu, les exports s'ouvrent dans une fenêtre à copier : le téléchargement direct fonctionne sur le site publié.") : null));
  }
}
