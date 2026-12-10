// Petits outils d'interface : création d'éléments, formats, boîtes de dialogue, messages.

import { tr, locale } from "./i18n.js?v=e8c7d271fce6";

/** Crée un élément. Les textes fixes et les infobulles sont traduits au passage. Les textes passent par textContent : aucun HTML saisi n'est interprété. */
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === "class") el.className = v;
      else if (k === "dataset") Object.assign(el.dataset, v);
      else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
      else if (k === "title" || k === "aria-label" || k === "placeholder" || k === "label") el.setAttribute(k, tr(v));
      else if (k === "value" || k === "checked" || k === "disabled" || k === "selected" || k === "hidden") el[k] = v;
      else el.setAttribute(k, v === true ? "" : v);
    }
  }
  append(el, children);
  return el;
}
function append(el, children) {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.append(c instanceof Node ? c : document.createTextNode(typeof c === "string" ? tr(c) : String(c)));
  }
}
export const clear = (el) => { while (el.firstChild) el.removeChild(el.firstChild); return el; };
/** Remplace le contenu d'un élément. Les enfants null, undefined ou false sont ignorés (le « append » natif écrirait « null »). */
export function fill(el, ...children) { clear(el); append(el, children); return el; }

const eur = new Intl.NumberFormat("fr-BE", { style: "currency", currency: "EUR" });
const dec = new Intl.NumberFormat("fr-BE", { maximumFractionDigits: 2 });
export const fmtEur = (n) => eur.format(Number(n) || 0);
export const fmtNum = (n) => dec.format(Number(n) || 0);
/** Heures : vide si zéro, virgule décimale. */
export const fmtH = (n) => (Number(n) ? String(Math.round(Number(n) * 100) / 100).replace(".", ",") : "");
export const fmtHours = (n) => tr(`${fmtNum(n)} h`);
/** Valeur d'un champ numérique : vide si nul. */
export const fmtField = (n) => (n === null || n === undefined || n === "" ? "" : String(n).replace(".", ","));
export function fmtDate(dateStr) {
  const [y, m, d] = dateStr.split("-");
  return `${d}/${m}/${y}`;
}
export function fmtLongDate(dateStr) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Intl.DateTimeFormat(locale(), { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, d)));
}

/** « 7,5 », « 7.5 », « 7h30 », « 7:30 » → 7.5. Vide → 0. Saisie invalide → null. */
/** « V » tapé dans une case : jour non travaillé. Accepte la lettre latine et la lettre cyrillique « В » (clavier russe). */
export const isAbsenceMark = (text) => /^\s*[vV\u0432\u0412]\s*$/.test(String(text ?? ""));
export function parseHours(text) {
  const s = String(text ?? "").trim().toLowerCase();
  if (!s) return 0;
  const m = s.match(/^(\d{1,2})\s*[h:]\s*(\d{1,2})?$/);
  if (m) {
    const mins = Number(m[2] || 0);
    if (mins >= 60) return null;
    const v = Math.round((Number(m[1]) + mins / 60) * 100) / 100;
    return v <= 24 ? v : null;
  }
  if (!/^\d+([.,]\d+)?$/.test(s)) return null;
  const n = Number(s.replace(",", "."));
  if (!isFinite(n) || n < 0 || n > 24) return null;
  return Math.round(n * 100) / 100;
}
/** Lit un champ montant : null si vide (0 si allowEmpty est faux), undefined si la saisie est invalide (message affiché). */
export function readMoney(input, { allowEmpty = true } = {}) {
  const v = parseMoney(input.value);
  if (v === null) return allowEmpty ? null : 0;
  if (Number.isNaN(v) || v < 0) { toast("Montant non valide. Exemple : 45 ou 45,50.", "error"); return undefined; }
  return v;
}
/** Montant : vide → null (pas de valeur). Invalide → NaN. */
export function parseMoney(text) {
  const s = String(text ?? "").trim().replace(/\s|€/g, "");
  if (!s) return null;
  if (!/^-?\d+([.,]\d+)?$/.test(s)) return NaN;
  return Math.round(Number(s.replace(",", ".")) * 100) / 100;
}

/** Largeur d'un téléphone : même seuil que la feuille de style. */
export const PHONE_QUERY = "(max-width: 720px)";
export const isPhone = () => typeof window !== "undefined" && !!window.matchMedia && window.matchMedia(PHONE_QUERY).matches;

export const byName = (a, b) => (a.name || "").localeCompare(b.name || "", "fr", { sensitivity: "base", numeric: true });

/** Vrai si la page est affichée dans un cadre (aperçu) : impression et téléchargement y sont bloqués. */
export const framed = (() => { try { return window.self !== window.top; } catch (e) { return true; } })();

// ------------------------------------------------------------------ messages
let toastTimer = null;
export function toast(message, kind = "info") {
  let zone = document.getElementById("toast");
  if (!zone) { zone = h("div", { id: "toast", role: "status", "aria-live": "polite" }); document.body.append(zone); }
  zone.className = "toast show " + kind;
  zone.textContent = tr(message);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { zone.className = "toast"; }, kind === "error" ? 6000 : 3000);
}

// ------------------------------------------------------------------ dialogues
const modalStack = [];
/** Ouvre une boîte de dialogue. Renvoie { close, box }. Plusieurs boîtes peuvent s'empiler. */
export function openModal({ title, body, actions = [], wide = false, onClose, id }) {
  const previous = document.activeElement;
  let closed = false;
  const me = {};
  const close = (result) => {
    if (closed) return;
    closed = true;
    // Un champ en cours de saisie est validé avant la fermeture (son « change » part au blur).
    if (back.contains(document.activeElement) && document.activeElement.blur) document.activeElement.blur();
    document.removeEventListener("keydown", onKey, true);
    const i = modalStack.indexOf(me);
    if (i >= 0) modalStack.splice(i, 1);
    back.remove();
    if (previous && previous.isConnected && previous.focus) previous.focus();
    if (onClose) onClose(result);
  };
  const onKey = (e) => {
    if (e.key !== "Escape" || modalStack[modalStack.length - 1] !== me) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    close(undefined);
  };
  const footer = h("div", { class: "modal-actions" }, actions.map((a) =>
    h("button", { type: "button", class: "btn " + (a.kind || ""), id: a.id || null, onclick: () => a.onClick(close) }, a.label)));
  const box = h("div", { class: "modal" + (wide ? " wide" : ""), id: id || null, role: "dialog", "aria-modal": "true", "aria-label": title },
    h("header", { class: "modal-head" }, h("h2", null, title),
      h("button", { type: "button", class: "icon-btn modal-close", "aria-label": "Fermer", onclick: () => close(undefined) }, "×")),
    h("div", { class: "modal-body" }, body), actions.length ? footer : null);
  const back = h("div", { class: "modal-back", onmousedown: (e) => { if (e.target === back) close(undefined); } }, box);
  document.body.append(back);
  modalStack.push(me);
  document.addEventListener("keydown", onKey, true);
  const first = box.querySelector(".modal-body input:not([type=checkbox]), .modal-body select, .modal-body textarea, .modal-actions .btn.primary, .modal-actions .btn");
  if (first) first.focus({ preventScroll: true });
  return { close, box };
}

/** Demande une confirmation. Résout à true si la personne confirme. */
export function confirmDialog(message, { title = "Confirmer", okLabel = "Confirmer", danger = false } = {}) {
  return new Promise((resolve) => {
    let answered = false;
    openModal({
      title,
      body: h("p", null, message),
      actions: [
        { label: "Annuler", onClick: (close) => close(false) },
        { label: okLabel, kind: danger ? "danger" : "primary", id: "confirm-ok", onClick: (close) => { answered = true; close(true); } },
      ],
      onClose: (r) => resolve(answered && r === true),
    });
  });
}

/** Exporte un texte : téléchargement sur le site, fenêtre « copier » dans un aperçu encadré. */
export function exportText(filename, text, mime = "text/csv") {
  if (!framed) {
    const url = URL.createObjectURL(new Blob(["﻿" + text], { type: mime + ";charset=utf-8" }));
    const a = h("a", { href: url, download: filename });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    return;
  }
  const area = h("textarea", { class: "export-area", readonly: true, rows: "12", id: "export-area" });
  area.value = text;
  openModal({
    title: filename,
    wide: true,
    body: h("div", null, h("p", { class: "muted" }, "Le téléchargement est bloqué dans cet aperçu. Copiez le contenu puis collez-le dans Excel ou un fichier texte."), area),
    actions: [
      { label: "Fermer", onClick: (close) => close() },
      { label: "Copier", kind: "primary", onClick: async () => {
        try { await navigator.clipboard.writeText(text); toast("Copié."); }
        catch (e) { area.focus(); area.select(); toast("Sélectionné : utilisez Ctrl+C.", "info"); }
      } },
    ],
  });
}

export function toCsv(rows) {
  const cell = (v) => {
    if (v === null || v === undefined) return "";
    const s = typeof v === "number" ? String(v).replace(".", ",") : String(v);
    return /[";\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  return rows.map((r) => r.map(cell).join(";")).join("\r\n");
}

/** <select> construit à partir d'une liste [{value,label}] ; placeholder = première option vide. */
export function select(attrs, options, placeholder) {
  const el = h("select", attrs);
  if (placeholder !== undefined) el.append(h("option", { value: "" }, placeholder));
  for (const o of options) el.append(h("option", { value: o.value }, o.label));
  if (attrs && attrs.value !== undefined && attrs.value !== null) el.value = attrs.value;
  return el;
}

/** Champ avec libellé. */
export function field(label, control, hint) {
  const id = control.id;
  return h("div", { class: "field" }, h("label", { for: id }, label), control, hint ? h("small", { class: "muted" }, hint) : null);
}
