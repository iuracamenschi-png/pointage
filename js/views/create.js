// Création rapide d'un ouvrier ou d'un lieu, depuis n'importe quel écran (calendrier, fiche du jour…).
import { T, tr } from "../i18n.js?v=e8c7d271fce6";
import { h, toast, select, byName, openModal } from "../ui.js?v=e8c7d271fce6";
import { uuid } from "../store.js?v=e8c7d271fce6";

/** Ouvre « Nouvel ouvrier ». onCreated(id) est appelé une fois l'ouvrier enregistré. */
export function openNewWorkerDialog(app, onCreated) {
  const name = h("input", { type: "text", id: "nw-name", maxlength: "80", required: true, placeholder: "Nom et prénom" });
  const role = h("input", { type: "text", id: "nw-role", maxlength: "60", placeholder: "Soudeur, monteur…" });
  let busy = false;
  const create = async (close) => {
    if (busy) return;
    if (!name.value.trim()) { toast("Indiquez le nom de l'ouvrier.", "error"); name.focus(); return; }
    busy = true;
    const id = uuid();
    try {
      await app.saveRef("workers", { id, name: name.value.trim(), role: role.value.trim() || null, fixedDay: 0, fixedMonth: 0, active: true });
      close();
      onCreated(id);
    } catch (err) { toast("Non enregistré : " + err.message, "error"); busy = false; }
  };
  const modal = openModal({
    title: "Nouvel ouvrier",
    id: "new-worker-dialog",
    body: h("form", { id: "nw-form", class: "sheet", onsubmit: (e) => { e.preventDefault(); create(modal.close); } },
      h("div", { class: "field" }, h("label", { for: "nw-name" }, "Nom"), name),
      h("div", { class: "field" }, h("label", { for: "nw-role" }, "Fonction"), role),
      h("p", { class: "muted hint" }, "Sa fiche s'ouvre ensuite pour régler ses tarifs et ses frais fixes."),
      h("button", { type: "submit", hidden: true }, "Créer")),
    actions: [
      { label: "Annuler", onClick: (close) => close() },
      { label: "Créer l'ouvrier", kind: "primary", id: "nw-submit", onClick: (close) => create(close) },
    ],
  });
  return modal;
}

/**
 * Ouvre « Nouveau chantier ». onCreated(id) est appelé une fois le lieu enregistré.
 * Avec opts.existing (lieux déjà créés), la fenêtre propose aussi d'en reprendre un sans le recréer.
 */
export function openNewSiteDialog(app, onCreated, opts = {}) {
  const types = [...app.ref.types].sort(byName);
  if (!types.length) { toast("Créez d'abord un type de lieu dans Paramètres > Lieux.", "error"); return null; }
  const existing = opts.existing || [];
  const pick = existing.length ? select({ id: "ns-existing" }, existing.map((x) => ({ value: x.id, label: x.name })), "Choisir un chantier déjà créé…") : null;
  const name = h("input", { type: "text", id: "ns-name", maxlength: "80", placeholder: "Nom du chantier ou de l'usine" });
  const client = h("input", { type: "text", id: "ns-client", maxlength: "80", placeholder: "Facultatif" });
  const type = select({ id: "ns-type", value: types[0].id }, types.map((t) => ({ value: t.id, label: t.name })));
  let busy = false;
  const create = async (close) => {
    if (busy) return;
    if (pick && pick.value && !name.value.trim()) { close(); onCreated(pick.value); return; }
    if (!name.value.trim()) { toast(pick ? "Choisissez un chantier ou indiquez le nom du nouveau." : "Indiquez le nom du chantier.", "error"); name.focus(); return; }
    busy = true;
    const id = uuid();
    try {
      await app.saveRef("sites", { id, name: name.value.trim(), client: client.value.trim() || null, typeId: type.value, active: true });
      close();
      onCreated(id);
    } catch (err) { toast("Non enregistré : " + err.message, "error"); busy = false; }
  };
  const modal = openModal({
    title: opts.title || "Nouveau chantier",
    id: "new-site-dialog",
    body: h("form", { id: "ns-form", class: "sheet", onsubmit: (e) => { e.preventDefault(); create(modal.close); } },
      pick ? h("div", { class: "field" }, h("label", { for: "ns-existing" }, "Chantier existant"), pick) : null,
      pick ? h("p", { class: "muted" }, "Ou créez-en un nouveau :") : null,
      h("div", { class: "field" }, h("label", { for: "ns-name" }, "Nom"), name),
      h("div", { class: "field" }, h("label", { for: "ns-client" }, "Client"), client),
      h("div", { class: "field" }, h("label", { for: "ns-type" }, "Type de lieu"), type),
      h("p", { class: "muted hint" }, "Le type détermine le tarif de base appliqué : un tarif sur chantier, un autre à l'usine."),
      h("button", { type: "submit", hidden: true }, "Créer")),
    actions: [
      { label: "Annuler", onClick: (close) => close() },
      { label: opts.okLabel || "Créer le chantier", kind: "primary", id: "ns-submit", onClick: (close) => create(close) },
    ],
  });
  if (!pick) name.focus();
  return modal;
}
