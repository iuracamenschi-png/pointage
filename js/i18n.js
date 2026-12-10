// Langue de l'interface. Le français est la langue du code ; les autres langues sont des dictionnaires
// « texte français → traduction » (voir i18n-ru.js). Un texte absent du dictionnaire reste en français.
import { RU } from "./i18n-ru.js?v=e8c7d271fce6";

const DICTS = { ru: RU };
export const LANGS = [["fr", "Français"], ["ru", "Русский"]];
const STORE_KEY = "pointage-langue";
let lang = "fr";
let patterns = [];            // textes « début + valeur + fin » : [début, fin, gabarit traduit]
const collect = globalThis.__i18nCollect || null;   // tests : relève tous les textes rencontrés

function build() {
  patterns = [];
  const d = DICTS[lang];
  if (!d) return;
  for (const k of Object.keys(d)) {
    const i = k.indexOf("{}");
    if (i >= 0 && k.indexOf("{}", i + 2) < 0) patterns.push([k.slice(0, i), k.slice(i + 2), d[k]]);
  }
  patterns.sort((a, b) => b[0].length + b[1].length - (a[0].length + a[1].length));
}
export function getLang() { return lang; }
export function setLang(code) {
  lang = DICTS[code] ? code : "fr";
  build();
  try { localStorage.setItem(STORE_KEY, lang); } catch (e) { /* ignoré */ }
  document.documentElement.lang = lang;
}
export function initLang() {
  let code = null;
  try { code = localStorage.getItem(STORE_KEY); } catch (e) { /* ignoré */ }
  if (!code) code = String(navigator.language || "").toLowerCase().startsWith("ru") ? "ru" : "fr";
  lang = DICTS[code] ? code : "fr";
  build();
  document.documentElement.lang = lang;
}
/** Code de langue pour les dates. */
export function locale() { return lang === "ru" ? "ru-RU" : "fr-BE"; }
export function weekdayLetter(wd) { return (lang === "ru" ? "ВПВСЧПС" : "DLMMJVS")[wd]; }

/** Forme russe selon le nombre : [1 строка, 2 строки, 5 строк]. Un nombre à virgule prend la 2e forme. */
function plural(value, forms) {
  const n = Math.abs(Number(String(value).replace(/\s/g, "").replace(",", ".")));
  if (!Number.isInteger(n)) return forms[1];
  const d = n % 10, c = n % 100;
  if (d === 1 && c !== 11) return forms[0];
  if (d >= 2 && d <= 4 && !(c >= 12 && c <= 14)) return forms[1];
  return forms[2];
}
/** Gabarit traduit : {0} = 1re valeur ; {0|одна|две|пять} = mot accordé avec la 1re valeur. */
function fillTemplate(tpl, vals) {
  return tpl.replace(/\{(\d+)(?:\|([^}]*))?\}/g, (m, i, forms) => (forms !== undefined ? plural(vals[i], forms.split("|")) : String(vals[i] ?? "")));
}

/** Traduit un texte fixe, ou un texte « début + valeur + fin ». Inconnu : renvoyé tel quel. */
export function tr(s) {
  if (typeof s !== "string" || !s) return s;
  if (collect) collect.add(s);
  if (lang === "fr") return s;
  const hit = DICTS[lang][s];
  if (hit !== undefined) return hit;
  if (s.length > 2) {
    for (const [pre, suf, tpl] of patterns) {
      if (s.length > pre.length + suf.length && s.startsWith(pre) && s.endsWith(suf)) {
        return fillTemplate(tpl, [tr(s.slice(pre.length, s.length - suf.length))]);
      }
    }
  }
  return s;
}

/** Gabarit marqué, pour les phrases avec des valeurs : T`${n} ligne${n > 1 ? "s" : ""} ajoutée${n > 1 ? "s" : ""}.` */
export function T(strings, ...vals) {
  if (lang !== "fr" || collect) {
    const key = strings.join("{}");
    if (collect) collect.add(key);
    const tpl = lang !== "fr" ? DICTS[lang][key] : undefined;
    if (tpl !== undefined) return fillTemplate(tpl, vals.map((v) => (typeof v === "string" ? tr(v) : v)));
  }
  let out = strings[0];
  for (let i = 0; i < vals.length; i++) out += String(vals[i]) + strings[i + 1];
  return out;
}
