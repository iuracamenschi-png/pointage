// Fiche d'un lieu : tarifs propres des ouvriers sur ce lieu, puis nom, client, type.
// S'ouvre d'un clic sur le nom du lieu. Chaque champ s'enregistre dès qu'on le quitte.
import { T, tr } from "../i18n.js?v=e8c7d271fce6";
import { DAY_TYPES } from "../calc.js?v=e8c7d271fce6";
import { h, fill, fmtEur, fmtNum, toast, select, byName, openModal } from "../ui.js?v=e8c7d271fce6";
import { overrideRow, overrideHead } from "./rategrid.js?v=e8c7d271fce6";

export function openSiteSheet(app, siteId, opts = {}) {
  const found = app.ctx.sites.get(siteId);
  if (!found) { toast("Ce lieu n'existe plus.", "error"); return null; }
  const site = { ...found };
  let changed = false;
  let modal = null;
  let ops = Promise.resolve();
  const tracked = (fn) => (...args) => { const p = fn(...args); ops = ops.then(() => p).catch(() => {}); return p; };

  // ---------------------------------------------------------------- tarifs des ouvriers sur ce lieu
  // Affichés d'office : les ouvriers qui ont des heures ici ce mois-ci ou un tarif propre à ce lieu.
  const shown = new Set();
  for (const e of app.entries) if (e.siteId === siteId) shown.add(e.workerId);
  for (const r of app.ref.siteRates) if (r.siteId === siteId && DAY_TYPES.some((d) => r[d] > 0)) shown.add(r.workerId);
  let showAll = false;
  const rows = new Map();
  const tbody = h("tbody");
  const tableWrap = h("div");
  const tools = h("div", { class: "form-row" });
  function renderRows(focusWorker) {
    const list = app.ref.workers.filter((w) => shown.has(w.id) || (showAll && w.active !== false)).sort(byName);
    for (const w of list) {
      if (!rows.has(w.id)) {
        rows.set(w.id, overrideRow(app, { workerId: w.id, siteId, label: w.name, meta: w.role || "", idPrefix: "ss-sr-" + w.id, tracked,
          onSaved: () => { changed = true; refresh(); } }));
      }
    }
    fill(tbody, list.map((w) => rows.get(w.id).tr));
    fill(tableWrap, list.length
      ? h("div", { class: "sheet-scroll" }, h("table", { class: "list form-table sheet-table", id: "ss-workers" }, overrideHead("Ouvrier"), tbody))
      : h("p", { class: "muted" }, "Aucun ouvrier sur ce lieu pour l'instant. Ajoutez-en un ci-dessous pour lui donner un tarif propre."));
    const others = app.ref.workers.filter((w) => w.active !== false && !list.some((x) => x.id === w.id)).sort(byName);
    const adder = select({ id: "ss-add", class: "adder wide", "aria-label": "Ajouter un ouvrier à la liste",
      onchange: () => { if (adder.value) { shown.add(adder.value); renderRows(adder.value); } } },
    others.map((w) => ({ value: w.id, label: w.name })), "+ Ajouter un ouvrier…");
    fill(tools, others.length ? adder : null,
      !showAll && others.length ? h("button", { type: "button", class: "btn small", id: "ss-all", onclick: () => { showAll = true; renderRows(); } }, T`Afficher les ${others.length + list.length} ouvriers actifs`) : null);
    if (focusWorker && rows.has(focusWorker)) rows.get(focusWorker).first.focus();
  }
  const syncRows = () => { for (const r of rows.values()) r.sync(); };

  // ---------------------------------------------------------------- identité du lieu
  const types = [...app.ref.types].sort(byName);
  const nameIn = h("input", { type: "text", id: "ss-name", value: site.name || "", maxlength: "80" });
  const clientIn = h("input", { type: "text", id: "ss-client", value: site.client || "", maxlength: "80", placeholder: "Facultatif" });
  const typeSel = select({ id: "ss-type", value: site.typeId }, types.map((t) => ({ value: t.id, label: t.name })));
  const activeIn = h("input", { type: "checkbox", id: "ss-active", checked: site.active !== false });
  const resetIdentity = () => { nameIn.value = site.name || ""; clientIn.value = site.client || ""; typeSel.value = site.typeId; activeIn.checked = site.active !== false; };
  const saveIdentity = tracked(async () => {
    if (!nameIn.value.trim()) { toast("Le nom ne peut pas être vide.", "error"); resetIdentity(); return; }
    const next = { ...site, name: nameIn.value.trim(), client: clientIn.value.trim() || null, typeId: typeSel.value, active: activeIn.checked };
    try {
      await app.saveRef("sites", next);
      Object.assign(site, next);
      changed = true;
      syncRows();     // le tarif de base rappelé en gris dépend du type du lieu
      refresh();
    } catch (err) { toast("Non enregistré : " + err.message, "error"); resetIdentity(); }
  });
  for (const el of [nameIn, clientIn, typeSel, activeIn]) el.addEventListener("change", saveIdentity);

  // ---------------------------------------------------------------- résumé du mois
  const monthLine = h("p", { class: "sheet-month", id: "ss-month" });
  function refresh() {
    if (modal) modal.box.querySelector(".modal-head h2").textContent = site.name;
    const s = app.summary.sites.get(siteId);
    if (!s) { fill(monthLine, T`${app.monthLabel()} : aucune heure ni frais sur ce lieu.`); return; }
    fill(monthLine, T`${app.monthLabel()} : ${fmtNum(s.hoursTotal)} h · main-d'œuvre ${fmtEur(s.labour)} · frais fixes ${fmtEur(s.fixed)} · frais et matériel ${fmtEur(s.cost)} · `,
      h("strong", { id: "ss-total" }, "coût total " + fmtEur(s.total)));
  }

  const body = h("div", { class: "sheet" },
    monthLine,
    h("section", { class: "sheet-section" },
      h("h3", null, "Tarifs des ouvriers sur ce lieu (€/h)"),
      h("p", { class: "muted hint" }, "Laissez vide pour appliquer le tarif de base de l'ouvrier, rappelé en gris dans la case. Remplissez pour lui donner un tarif propre à ce lieu."),
      tableWrap, tools),
    h("section", { class: "sheet-section" },
      h("h3", null, "Lieu"),
      h("div", { class: "form-row" },
        h("div", { class: "field grow" }, h("label", { for: "ss-name" }, "Nom"), nameIn),
        h("div", { class: "field grow" }, h("label", { for: "ss-client" }, "Client"), clientIn),
        h("div", { class: "field" }, h("label", { for: "ss-type" }, "Type de lieu"), typeSel),
        h("label", { class: "check", for: "ss-active" }, activeIn, h("span", null, "Actif (proposé dans les listes de saisie)")))));

  modal = openModal({
    title: site.name,
    id: "site-sheet",
    wide: true,
    body,
    actions: [
      { label: "Supprimer le lieu", kind: "danger push-left", id: "ss-delete", onClick: async (close) => {
        const ok = await app.confirm(T`Supprimer ${site.name} et ses tarifs propres ? S'il a déjà des heures ou des frais, décochez plutôt « Actif ».`, { title: "Supprimer", okLabel: "Supprimer", danger: true });
        if (!ok) return;
        try { await app.removeRef("sites", site); changed = true; close(); }
        catch (err) { toast(err.message, "error"); }
      } },
      { label: "Voir ses coûts du mois", id: "ss-statement", onClick: (close) => {
        app.ui.st = { tab: "lieux", workerId: null, siteId };
        changed = true;
        close();
        app.go("releves");
      } },
      { label: "Fermer", kind: "primary", id: "ss-close", onClick: (close) => close() },
    ],
    onClose: () => { ops.then(() => { if (changed) app.render(); if (opts.onClosed) opts.onClosed(); }); },
  });
  renderRows();
  refresh();
  const firstRow = rows.values().next().value;
  if (firstRow) firstRow.first.focus();
  return modal;
}
