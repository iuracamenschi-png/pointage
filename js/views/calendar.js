// Calendrier du mois : une ligne par lieu et par ouvrier, une colonne par jour.
import { T, tr, weekdayLetter, locale } from "../i18n.js?v=e8c7d271fce6";
import { DAY_LABELS, WEEKDAY_LETTERS, daysInMonth, ymd, dayType, weekdayOf } from "../calc.js?v=e8c7d271fce6";
import { h, fmtH, fmtEur, fmtNum, fmtLongDate, parseHours, isAbsenceMark, toast, select, byName, isPhone } from "../ui.js?v=e8c7d271fce6";
import { openWorkerSheet } from "./worker.js?v=e8c7d271fce6";
import { openSiteSheet } from "./site.js?v=e8c7d271fce6";
import { openNewWorkerDialog, openNewSiteDialog } from "./create.js?v=e8c7d271fce6";
import { openMarginDialog } from "./margin.js?v=e8c7d271fce6";

// Anciennes lignes gardées sur l'appareil (avant le planning partagé) : lues une dernière fois, puis effacées.
function takeLegacyPins(key) {
  try {
    const raw = localStorage.getItem("pointage-lignes-" + key);
    if (!raw) return [];
    localStorage.removeItem("pointage-lignes-" + key);
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v : [];
  } catch (e) { return []; }
}
const add2 = (a, b) => Math.round((a + b) * 100) / 100;

export function renderCalendar(app, root) {
  const ui = app.ui.cal || (app.ui.cal = { groupBy: "site", collapsed: new Set(), filter: "" });
  const mk = app.monthKey();
  const legacy = takeLegacyPins(mk).filter((p) => (!p.siteId || app.ctx.sites.has(p.siteId)) && (!p.workerId || app.ctx.workers.has(p.workerId)));
  if (legacy.length) {
    (async () => {
      try { for (const p of legacy) await app.addPlan(p.siteId, p.workerId); } catch (e) { /* le planning reste tel quel */ }
      app.render();
    })();
  }
  const bySite = ui.groupBy === "site";
  const gKey = bySite ? "siteId" : "workerId";
  const cKey = bySite ? "workerId" : "siteId";
  const gName = (id) => (bySite ? app.siteName(id) : app.workerName(id));
  const cName = (id) => (bySite ? app.workerName(id) : app.siteName(id));
  const gMeta = (id) => {
    if (bySite) { const s = app.ctx.sites.get(id); return s ? [tr(app.typeName(s.typeId)), s.client].filter(Boolean).join(" · ") : ""; }
    const w = app.ctx.workers.get(id); return w ? w.role || "" : "";
  };
  const cMeta = (id) => {
    if (bySite) { const w = app.ctx.workers.get(id); return w ? w.role || "" : ""; }
    const s = app.ctx.sites.get(id); return s ? app.typeName(s.typeId) : "";
  };
  const ids = (g, c) => (bySite ? { siteId: g, workerId: c } : { workerId: g, siteId: c });
  /** Nom affiché : un clic ouvre la fiche de l'ouvrier ou du lieu (tarifs, frais fixes). */
  const nameNode = (cls, label, kind, id) => {
    const known = kind === "worker" ? app.ctx.workers.has(id) : app.ctx.sites.has(id);
    if (!known) return h("span", { class: cls }, label);
    return h("button", { type: "button", class: cls + " name-link", dataset: { [kind]: id },
      title: kind === "worker" ? "Ouvrir la fiche de l'ouvrier : tarifs et frais fixes" : "Ouvrir la fiche du lieu : tarifs des ouvriers sur ce lieu",
      onclick: () => (kind === "worker" ? openWorkerSheet(app, id) : openSiteSheet(app, id)) }, label);
  };
  const monthLc = app.monthLabel().replace(/^./, (ch) => ch.toLowerCase());   // « décembre 2026 » au milieu d'une phrase
  const groupKind = bySite ? "site" : "worker";
  const childKind = bySite ? "worker" : "site";
  const NEW = "__nouveau__";
  const newLabel = (kind) => (kind === "worker" ? "+ Créer un nouvel ouvrier…" : "+ Créer un nouveau chantier…");
  const createThen = (kind, done) => (kind === "worker" ? openNewWorkerDialog(app, done) : openNewSiteDialog(app, done));

  const n = daysInMonth(app.year, app.month);
  const days = [];
  const firstOffset = (weekdayOf(ymd(app.year, app.month, 1)) + 6) % 7;   // lundi = 0
  for (let d = 1; d <= n; d++) {
    const date = ymd(app.year, app.month, d);
    days.push({ d, date, type: dayType(date, app.ctx.holidays), wd: weekdayOf(date), w: Math.floor((d - 1 + firstOffset) / 7) });
  }
  // Téléphone : une semaine à la fois (lundi → dimanche). Toutes les colonnes existent, le style masque les autres semaines.
  const phone = isPhone();
  const weekCount = days[n - 1].w + 1;
  ui.weeks = ui.weeks || {};
  if (ui.weekEdge) { ui.weeks[mk] = ui.weekEdge === "last" ? weekCount - 1 : 0; ui.weekEdge = null; }
  if (ui.weeks[mk] === undefined || ui.weeks[mk] >= weekCount) ui.weeks[mk] = app.today.startsWith(mk) ? days[Number(app.today.slice(8)) - 1].w : 0;
  const holidayLabel = new Map(app.ref.holidays.map((x) => [x.day, x.label]));

  // Lignes à afficher : celles qui ont des heures ce mois + celles ajoutées à la main.
  const groups = new Map();
  const touch = (g, c) => { if (!g) return; if (!groups.has(g)) groups.set(g, new Set()); if (c) groups.get(g).add(c); };
  for (const e of app.entries) touch(e[gKey], e[cKey]);
  for (const p of app.plan) {
    if ((p.siteId && !app.ctx.sites.has(p.siteId)) || (p.workerId && !app.ctx.workers.has(p.workerId))) continue;   // lieu ou ouvrier supprimé
    touch(p[gKey], p[cKey]);
  }
  // Une ligne qui ne porte qu'un jour « V » reste affichée.
  for (const a of app.absences) if (a.siteId && app.ctx.sites.has(a.siteId) && app.ctx.workers.has(a.workerId)) touch(a[gKey], a[cKey]);
  const groupIds = [...groups.keys()].sort((a, b) => gName(a).localeCompare(gName(b), "fr", { numeric: true }));

  const activeSites = app.ref.sites.filter((s) => s.active !== false).sort(byName);
  const activeWorkers = app.ref.workers.filter((w) => w.active !== false).sort(byName);
  const gOptions = bySite ? activeSites : activeWorkers;
  const cOptions = bySite ? activeWorkers : activeSites;

  const inputs = new Map();   // "g|c|date" → input
  const grid = [];            // lignes éditables, dans l'ordre d'affichage
  const cells = { row: new Map(), group: new Map(), day: [], grandH: null, grandA: null };

  // ---------------------------------------------------------------- en-tête de page
  const kpi = {};
  const tile = (key, label, strong) => h("div", { class: "kpi" + (strong ? " strong" : "") },
    h("span", { class: "kpi-label" }, label), kpi[key] = h("span", { class: "kpi-value", id: "kpi-" + key }, ""),
    key === "hours" ? (kpi.split = h("span", { class: "kpi-sub", id: "kpi-split" }, "")) : null,
    key === "labour" ? (kpi.labourSub = h("span", { class: "kpi-sub", id: "kpi-labour-sub" }, "")) : null,
    key === "pay" ? (kpi.paySub = h("span", { class: "kpi-sub", id: "kpi-pay-sub" }, "")) : null);
  const kpis = h("section", { class: "kpis", "aria-label": "Totaux du mois" },
    tile("hours", "Heures du mois"), tile("labour", "Main-d'œuvre"), tile("fixed", "Frais fixes"),
    tile("refund", "Frais à rembourser"), tile("due", "Total à facturer", true),
    tile("pay", "À payer aux ouvriers"), tile("margin", "Marge"));
  const payAlert = h("p", { class: "alert warn", id: "pay-alert", hidden: true });
  // Un clic sur la marge explique d'où elle vient.
  const marginTile = kpi.margin.parentElement;
  marginTile.classList.add("clickable");
  marginTile.id = "kpi-margin-tile";
  marginTile.setAttribute("role", "button");
  marginTile.tabIndex = 0;
  marginTile.append(h("span", { class: "kpi-sub" }, "Voir d'où elle vient ›"));
  marginTile.addEventListener("click", () => openMarginDialog(app));
  marginTile.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openMarginDialog(app); } });
  const missingAlert = h("p", { class: "alert warn", id: "missing-alert", hidden: true });

  const seg = (value, label) => h("button", { type: "button", class: "seg" + (ui.groupBy === value ? " active" : ""), id: "group-" + value,
    onclick: () => { ui.groupBy = value; app.render(); } }, label);
  const filter = h("input", { type: "search", id: "cal-filter", placeholder: "Filtrer par nom…", value: ui.filter, "aria-label": "Filtrer les lignes",
    oninput: () => { ui.filter = filter.value; applyFilter(); } });
  const toolbar = h("div", { class: "toolbar" },
    h("h1", { class: "cal-title" }, app.monthLabel()),
    h("button", { type: "button", class: "btn primary", id: "new-site-btn", onclick: () => createGroup("site") }, "+ Ajouter un chantier"),
    h("button", { type: "button", class: "btn primary", id: "new-worker-btn", onclick: () => createGroup("worker") }, "+ Nouvel ouvrier"),
    h("div", { class: "segmented", role: "group", "aria-label": "Regrouper" }, seg("site", "Par lieu"), seg("worker", "Par ouvrier")),
    filter);

  root.append(toolbar, kpis, missingAlert, payAlert);

  // ---------------------------------------------------------------- tableau
  const headRow = h("tr", null, h("th", { class: "name", scope: "col" }, bySite ? "Lieu / ouvrier" : "Ouvrier / lieu"),
    days.map((x) => h("th", { class: "day " + x.type + (x.date === app.today ? " today" : ""), scope: "col", dataset: { w: String(x.w) } },
      h("button", { type: "button", class: "day-btn", id: "day-" + x.d,
        title: fmtLongDate(x.date) + (x.type !== "weekday" ? " · " + tr(holidayLabel.get(x.date) || DAY_LABELS[x.type]) : "") + " · " + tr("ouvrir la fiche du jour"),
        onclick: () => { app.day = x.date; app.go("jour"); } },
      h("span", { class: "wd" }, weekdayLetter(x.wd)), h("span", { class: "dn" }, String(x.d))))),
    h("th", { class: "tot", scope: "col" }, "Heures"), h("th", { class: "amt", scope: "col" }, "Montant"));

  const tbody = h("tbody");
  for (const g of groupIds) {
    const collapsed = ui.collapsed.has(g);
    const gc = { days: [], h: null, a: null, s: null };
    cells.group.set(g, gc);
    const groupRow = h("tr", { class: "group", dataset: { text: gName(g).toLowerCase(), g } },
      h("th", { class: "name", scope: "row" },
        h("button", { type: "button", class: "toggle", "aria-expanded": collapsed ? "false" : "true", "aria-label": (collapsed ? "Déplier " : "Replier ") + gName(g),
          onclick: () => { if (collapsed) ui.collapsed.delete(g); else ui.collapsed.add(g); app.render(); } }, collapsed ? "▸" : "▾"),
        nameNode("g-name", gName(g), groupKind, g), gMeta(g) ? h("span", { class: "meta" }, gMeta(g)) : null,
        gc.s = h("span", { class: "row-sum" }, ""),
        h("button", { type: "button", class: "row-del", id: "del-" + g, title: "Retirer du planning de ce mois", "aria-label": T`Retirer ${gName(g)} du planning de ce mois`,
          onclick: () => removeGroup(g) }, "×")),
      days.map((x, i) => (gc.days[i] = h("td", { class: "num " + x.type, dataset: { w: String(x.w) } }, ""))),
      gc.h = h("td", { class: "num tot" }, ""), gc.a = h("td", { class: "num amt" }, ""));
    tbody.append(groupRow);
    if (collapsed) continue;

    const children = [...groups.get(g)].sort((a, b) => cName(a).localeCompare(cName(b), "fr", { numeric: true }));
    for (const c of children) {
      const rowKey = g + "|" + c;
      const r = grid.length;
      const rc = { h: null, a: null, s: null };
      cells.row.set(rowKey, rc);
      const rowWorker = app.ctx.workers.get(ids(g, c).workerId) || {};
      const letters = Number(rowWorker.billFixedMonth) > 0 && Number(rowWorker.billFixedOff) > 0;
      const rowInputs = days.map((x) => {
        const input = h("input", { type: "text", inputmode: letters ? "text" : "decimal", autocomplete: "off", autocapitalize: "characters", class: "cell",
          id: `c-${g}-${c}-${x.d}`, "aria-label": `${cName(c)}, ${gName(g)}, ${x.d} ${app.monthLabel()}`,
          dataset: { g, c, date: x.date, r: String(r), i: String(x.d - 1) } });
        inputs.set(rowKey + "|" + x.date, input);
        return input;
      });
      grid.push(rowInputs);
      tbody.append(h("tr", { class: "row", dataset: { text: (gName(g) + " " + cName(c)).toLowerCase(), g } },
        h("th", { class: "name", scope: "row" },
          nameNode("c-name", cName(c), childKind, c), cMeta(c) ? h("span", { class: "meta" }, cMeta(c)) : null,
          rc.s = h("span", { class: "row-sum" }, ""),
          h("button", { type: "button", class: "row-del", title: "Retirer cette ligne", "aria-label": T`Retirer ${cName(c)} de ${gName(g)}`,
            onclick: () => removeRow(g, c) }, "×")),
        days.map((x, i) => h("td", { class: "edit " + x.type + (x.date === app.today ? " today" : ""), dataset: { w: String(x.w) } }, rowInputs[i])),
        rc.h = h("td", { class: "num tot" }, ""), rc.a = h("td", { class: "num amt" }, "")));
    }
    const used = groups.get(g);
    const candidates = cOptions.filter((o) => !used.has(o.id));
    const adder = select({ id: "add-" + g, class: "adder", "aria-label": (bySite ? "Ajouter un ouvrier sur " : "Ajouter un lieu pour ") + gName(g),
      onchange: () => {
        const v = adder.value;
        if (v === NEW) {
          adder.value = "";
          createThen(childKind, async (id) => { await addRow(g, id); if (childKind === "worker") openWorkerSheet(app, id, { onClosed: () => focusCell(g, id) }); });
        } else if (v) addRow(g, v);
      } },
    [...candidates.map((o) => ({ value: o.id, label: o.name })), { value: NEW, label: newLabel(childKind) }], bySite ? "+ Ajouter un ouvrier…" : "+ Ajouter un lieu…");
    tbody.append(h("tr", { class: "add-row", dataset: { text: gName(g).toLowerCase(), g } },
      h("td", { class: "add-cell", colspan: String(n + 3) }, adder)));
  }

  const foot = h("tfoot", null, h("tr", { class: "total" }, h("th", { class: "name", scope: "row" }, "Total du jour"),
    days.map((x, i) => (cells.day[i] = h("td", { class: "num " + x.type, dataset: { w: String(x.w) } }, ""))),
    cells.grandH = h("td", { class: "num tot" }, ""), cells.grandA = h("td", { class: "num amt" }, "")));

  const table = h("table", { class: "cal", id: "cal" }, h("thead", null, headRow), tbody, foot);
  const scroller = h("div", { class: "cal-scroll", tabindex: "-1" }, table);

  // Semaine affichée sur téléphone : ‹ et › changent de semaine, puis de mois une fois au bord.
  const weekLabel = h("span", { class: "week-label", id: "week-label" }, "");
  const weekNav = h("div", { class: "week-nav", id: "week-nav" },
    h("button", { type: "button", class: "btn", id: "week-prev", "aria-label": "Semaine précédente", onclick: () => moveWeek(-1) }, "‹"),
    weekLabel,
    h("button", { type: "button", class: "btn", id: "week-next", "aria-label": "Semaine suivante", onclick: () => moveWeek(1) }, "›"));
  function showWeek() {
    const shown = days.filter((x) => x.w === ui.weeks[mk]);
    table.dataset.week = String(ui.weeks[mk]);
    // Téléphone : le bandeau d'un chantier et la ligne d'ajout couvrent exactement les colonnes visibles (nom + jours de la semaine).
    const span = phone ? shown.length + 1 : 0;
    for (const cell of tbody.querySelectorAll("tr.group > th.name")) cell.colSpan = span || 1;
    for (const cell of tbody.querySelectorAll("td.add-cell")) cell.colSpan = span || n + 3;
    // « 7 – 13 décembre 2026 » ; la langue donne la bonne forme du mois (« 13 декабря 2026 г. » en russe).
    const longDay = (x) => new Date(Date.UTC(app.year, app.month - 1, x.d)).toLocaleDateString(locale(), { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
    weekLabel.textContent = (shown.length > 1 ? `${shown[0].d} – ` : "") + longDay(shown[shown.length - 1]);
  }
  function moveWeek(step) {
    const w = ui.weeks[mk] + step;
    if (w < 0) { ui.weekEdge = "last"; app.setMonth(app.year, app.month - 1); return; }
    if (w >= weekCount) { ui.weekEdge = "first"; app.setMonth(app.year, app.month + 1); return; }
    ui.weeks[mk] = w;
    showWeek();
  }
  showWeek();

  const groupAdder = select({ id: "add-group", class: "adder wide", "aria-label": bySite ? "Ajouter un lieu au mois" : "Ajouter un ouvrier au mois",
    onchange: () => {
      const v = groupAdder.value;
      if (v === NEW) { groupAdder.value = ""; createGroup(groupKind); } else if (v) addGroup(v);
    } },
  [...gOptions.filter((o) => !groups.has(o.id)).map((o) => ({ value: o.id, label: o.name })), { value: NEW, label: newLabel(groupKind) }],
  bySite ? "+ Ajouter un chantier à ce mois…" : "+ Ajouter un ouvrier à ce mois…");
  /** Bouton du haut : ajoute un chantier (existant ou nouveau) ou un nouvel ouvrier au planning du mois affiché. */
  function createGroup(kind) {
    const planned = new Set([...app.entries, ...app.plan].map((x) => x.siteId).filter(Boolean));
    const done = async (id) => {
      // Un chantier s'inscrit toujours au planning du mois ; un ouvrier seulement dans la vue « Par ouvrier ».
      try { if (kind === "site") await app.addPlan(id, null); else if (!bySite) await app.addPlan(null, id); }
      catch (err) { toast("Non enregistré : " + err.message, "error"); }
      if (kind === "site" && !bySite) ui.groupBy = "site";   // on montre la vue où le chantier apparaît
      ui.collapsed.delete(id);
      app.render();
      if (kind === "worker") { openWorkerSheet(app, id); return; }
      toast(T`Chantier ajouté au planning de ${monthLc}. Ajoutez-y des ouvriers quand vous voulez.`);
      const target = document.getElementById("add-" + id);
      if (target) target.scrollIntoView({ block: "center" });
    };
    if (kind === "worker") openNewWorkerDialog(app, done);
    else openNewSiteDialog(app, done, { existing: activeSites.filter((x) => !planned.has(x.id)), title: T`Ajouter un chantier en ${monthLc}`, okLabel: "Ajouter au planning" });
  }
  const below = h("div", { class: "below" }, groupAdder,
    h("button", { type: "button", class: "btn", id: "copy-rows", onclick: copyPreviousRows }, "Reprendre les lignes du mois précédent"),
    h("span", { class: "legend" },
      h("span", { class: "chip saturday" }, "Samedi"), h("span", { class: "chip sunday" }, "Dimanche"),
      h("span", { class: "chip holiday" }, "Férié"), h("span", { class: "chip warn" }, "Tarif manquant")));

  if (!groupIds.length) {
    const nothing = !app.ref.sites.length && !app.ref.workers.length;
    root.append(h("div", { class: "empty" },
      h("p", null, nothing
        ? "Pour commencer, ajoutez un chantier avec le bouton en haut de page : il s'inscrit au planning du mois affiché. Ajoutez-y ensuite des ouvriers ; leurs tarifs se règlent dans leur fiche."
        : bySite ? T`Rien au planning de ${monthLc}. Ajoutez un chantier avec le bouton en haut de page, ou reprenez les lignes du mois précédent.`
          : T`Aucun ouvrier au planning de ${monthLc}. Ajoutez-en un ci-dessous, ou passez à la vue « Par lieu » pour partir des chantiers.`),
      nothing ? h("button", { type: "button", class: "btn ghost small", id: "go-settings", onclick: () => app.go("parametres") }, "Ou tout préparer dans les paramètres") : null),
    below);
  } else {
    root.append(weekNav, scroller, below,
      h("p", { class: "muted hint" }, "Tapez les heures dans une case : 8 · 7,5 · 7h30. V = jour non travaillé. Entrée ou les flèches pour changer de case. Une case vidée supprime les heures. Cliquez sur le nom d'un ouvrier ou d'un lieu pour régler les tarifs."));
  }

  // ---------------------------------------------------------------- saisie
  tbody.addEventListener("focusin", (e) => { if (e.target.classList.contains("cell")) e.target.select(); });
  tbody.addEventListener("change", (e) => { if (e.target.classList.contains("cell")) commit(e.target); });
  tbody.addEventListener("keydown", (e) => {
    const t = e.target;
    if (!t.classList || !t.classList.contains("cell")) return;
    const r = Number(t.dataset.r), i = Number(t.dataset.i);
    const whole = t.selectionStart === 0 && t.selectionEnd === t.value.length;
    let dr = 0, di = 0;
    if (e.key === "Enter" || e.key === "ArrowDown") dr = 1;
    else if (e.key === "ArrowUp") dr = -1;
    else if (e.key === "ArrowRight" && whole) di = 1;
    else if (e.key === "ArrowLeft" && whole) di = -1;
    else return;
    e.preventDefault();
    let rr = r + dr;
    while (rr >= 0 && rr < grid.length && grid[rr][0].closest("tr").hidden) rr += dr;
    const target = grid[rr] && grid[rr][i + di];
    if (target) target.focus(); else if (e.key === "Enter") t.blur();
  });

  async function commit(input) {
    const { g, c, date } = input.dataset;
    const { siteId, workerId } = ids(g, c);
    const current = app.entries.find((e) => e.date === date && e.workerId === workerId && e.siteId === siteId);
    const prev = current ? Number(current.hours) : 0;
    // Jour « V » (non travaillé) : un seul par ouvrier et par jour, porté par la case où il est tapé.
    const mark = app.absences.find((a) => a.workerId === workerId && a.date === date);
    const here = !!mark && mark.siteId === siteId;
    const shown = () => (prev ? fmtH(prev) : here ? tr("V") : "");
    const dayText = `${date.slice(8)}/${date.slice(5, 7)}`;
    input.classList.remove("invalid");
    if (isAbsenceMark(input.value)) {
      if (here) { input.value = tr("V"); return; }
      if (app.otherHours(date, workerId, siteId) > 0) {
        input.value = shown();
        toast(T`${app.workerName(workerId)} a déjà des heures le ${dayText} sur un autre lieu : un jour V est un jour sans heures.`, "error");
        return;
      }
      input.value = tr("V");
      try {
        if (prev > 0) await app.setHours(date, workerId, siteId, 0);   // la case devient V : ses heures sont retirées
        const saving = app.setAbsence(date, workerId, siteId, true);
        updateTotals();
        await saving;
      } catch (err) { updateTotals(); toast("Non enregistré : " + err.message, "error"); }
      return;
    }
    const parsed = parseHours(input.value);
    if (parsed === null) {
      input.value = shown();
      toast("Heures non valides. Exemples : 8 · 7,5 · 7h30 (24 h maximum). V = jour non travaillé.", "error");
      return;
    }
    if (parsed > 0 && mark && !here) {
      input.value = shown();
      toast(T`Le ${dayText} est un jour V pour ${app.workerName(workerId)} : retirez d'abord le V.`, "error");
      return;
    }
    if (here) {
      // des heures, ou une case vidée, à la place du V : le V est retiré
      input.value = fmtH(parsed);
      try {
        await app.setAbsence(date, workerId, siteId, false);
        if (parsed > 0) await app.setHours(date, workerId, siteId, parsed);
        updateTotals();
      } catch (err) { updateTotals(); toast("Non enregistré : " + err.message, "error"); }
      return;
    }
    if (parsed === prev) { input.value = fmtH(prev); return; }
    if (parsed + app.otherHours(date, workerId, siteId) > 24) {
      input.value = fmtH(prev);
      toast(T`${app.workerName(workerId)} dépasserait 24 h le ${date.slice(8)}/${date.slice(5, 7)}.`, "error");
      return;
    }
    input.value = fmtH(parsed);
    try {
      const saving = app.setHours(date, workerId, siteId, parsed);
      updateTotals();
      await saving;
    } catch (err) {
      input.value = fmtH(prev);
      updateTotals();
      toast("Non enregistré : " + err.message, "error");
    }
  }

  function focusCell(g, c) {
    const shown = days.filter((x) => x.w === ui.weeks[mk]);
    const d = app.today.startsWith(mk) ? Number(app.today.slice(8)) : phone ? shown[0].d : 1;
    if (phone && days[d - 1].w !== ui.weeks[mk]) { ui.weeks[mk] = days[d - 1].w; showWeek(); }   // la case visée doit être dans la semaine affichée
    const target = document.getElementById(`c-${g}-${c}-${d}`);
    if (target) target.focus();
  }
  async function addRow(g, c) {
    const { siteId, workerId } = ids(g, c);
    try { await app.addPlan(siteId, workerId); } catch (err) { toast("Non enregistré : " + err.message, "error"); }
    ui.collapsed.delete(g);
    app.render();
    focusCell(g, c);
  }
  async function addGroup(g) {
    try { await app.addPlan(bySite ? g : null, bySite ? null : g); } catch (err) { toast("Non enregistré : " + err.message, "error"); }
    app.render();
    const target = document.getElementById("add-" + g);
    if (target) { target.scrollIntoView({ block: "center" }); target.focus(); }
  }
  async function removeRow(g, c) {
    const { siteId, workerId } = ids(g, c);
    const list = app.entries.filter((e) => e.workerId === workerId && e.siteId === siteId);
    if (list.length) {
      const total = list.reduce((s, e) => add2(s, Number(e.hours)), 0);
      const ok = await app.confirm(T`Supprimer les ${fmtNum(total)} h de ${app.workerName(workerId)} sur ${app.siteName(siteId)} pour ${app.monthLabel()} ?`,
        { title: "Retirer la ligne", okLabel: "Supprimer les heures", danger: true });
      if (!ok) return;
      try { for (const e of list) await app.setHours(e.date, e.workerId, e.siteId, 0); }
      catch (err) { toast("Suppression incomplète : " + err.message, "error"); }
    }
    try {
      await app.removePlan((p) => p.siteId === siteId && p.workerId === workerId);
      // Le chantier (ou l'ouvrier) reste au planning du mois, même sans ligne dessous.
      await app.addPlan(bySite ? g : null, bySite ? null : g);
    } catch (err) { toast("Non enregistré : " + err.message, "error"); }
    app.render();
  }
  /** Retire du mois un chantier (ou un ouvrier, selon la vue) avec toutes ses lignes. */
  async function removeGroup(g) {
    const list = app.entries.filter((e) => e[gKey] === g);
    if (list.length) {
      const total = list.reduce((s, e) => add2(s, Number(e.hours)), 0);
      const ok = await app.confirm(T`Retirer ${gName(g)} de ${monthLc} et supprimer ses ${fmtNum(total)} h encodées ce mois-ci ?`,
        { title: "Retirer du planning", okLabel: "Retirer et supprimer les heures", danger: true });
      if (!ok) return;
      try { for (const e of list) await app.setHours(e.date, e.workerId, e.siteId, 0); }
      catch (err) { toast("Suppression incomplète : " + err.message, "error"); }
    }
    try { await app.removePlan((p) => p[gKey] === g); } catch (err) { toast("Non enregistré : " + err.message, "error"); }
    app.render();
  }
  async function copyPreviousRows() {
    let y = app.year, m = app.month - 1;
    if (m < 1) { m = 12; y -= 1; }
    try {
      const prev = await app.store.loadRange(ymd(y, m, 1), ymd(y, m, daysInMonth(y, m)));
      const before = app.plan.length;
      const have = new Set(app.entries.map((x) => x.siteId + "|" + x.workerId));
      for (const x of [...prev.entries, ...(prev.plan || [])]) {
        const siteId = x.siteId || null, workerId = x.workerId || null;
        if ((siteId && !app.ctx.sites.has(siteId)) || (workerId && !app.ctx.workers.has(workerId))) continue;
        if (have.has(siteId + "|" + workerId)) continue;
        await app.addPlan(siteId, workerId);
      }
      const added = app.plan.length - before;
      toast(added ? T`${added} ligne${added > 1 ? "s" : ""} reprise${added > 1 ? "s" : ""} du mois précédent.` : "Aucune nouvelle ligne à reprendre.");
      if (added) app.render();
    } catch (err) { toast(err.message, "error"); }
  }

  function applyFilter() {
    const q = ui.filter.trim().toLowerCase();
    const groupMatch = new Map();
    for (const tr of tbody.children) {
      if (tr.classList.contains("group")) groupMatch.set(tr.dataset.g, !q || tr.dataset.text.includes(q));
    }
    const anyChild = new Set();
    for (const tr of tbody.children) if (tr.classList.contains("row") && tr.dataset.text.includes(q)) anyChild.add(tr.dataset.g);
    for (const tr of tbody.children) {
      const g = tr.dataset.g;
      if (tr.classList.contains("row")) tr.hidden = !!q && !groupMatch.get(g) && !tr.dataset.text.includes(q);
      else tr.hidden = !!q && !groupMatch.get(g) && !anyChild.has(g);
    }
  }

  // ---------------------------------------------------------------- totaux
  function updateTotals() {
    const t = app.summary.totals;
    kpi.hours.textContent = tr(fmtNum(t.hoursTotal) + " h");
    kpi.split.textContent = T`Semaine ${fmtNum(t.hours.weekday)} · Sam. ${fmtNum(t.hours.saturday)} · Dim. ${fmtNum(t.hours.sunday)} · Férié ${fmtNum(t.hours.holiday)}`;
    kpi.labour.textContent = fmtEur(t.labour);
    // Forfait facturé d'office sans heures ce mois : il compte dans la main-d'œuvre, mais dans aucune ligne du tableau.
    kpi.labourSub.textContent = t.labourUnallocated ? T`dont ${fmtEur(t.labourUnallocated)} de forfait sans heures` : "";
    kpi.fixed.textContent = fmtEur(t.fixed);
    kpi.refund.textContent = fmtEur(t.refund);
    kpi.due.textContent = fmtEur(t.due);
    kpi.pay.textContent = fmtEur(t.payTotal);
    kpi.margin.textContent = fmtEur(t.margin);
    kpi.paySub.textContent = t.payMissing ? T`${t.payMissing} ligne${t.payMissing > 1 ? "s" : ""} sans tarif payé` : "";
    // Signalé ici seulement quand des tarifs payés existent déjà : sinon, c'est l'écran Paie qui l'explique.
    payAlert.hidden = !(t.payMissing && app.ref.payRates.length);
    if (!payAlert.hidden) {
      payAlert.replaceChildren(
        T`${t.payMissing} ligne${t.payMissing > 1 ? "s" : ""} sans tarif payé : ${t.payMissing > 1 ? "leur" : "son"} salaire est compté à 0 €. `,
        h("button", { type: "button", class: "link", onclick: () => app.go("paie") }, "Voir la paie"));
    }
    missingAlert.hidden = !t.missing;
    if (t.missing) {
      missingAlert.replaceChildren(
        T`${t.missing} ligne${t.missing > 1 ? "s" : ""} sans tarif : ${t.missing > 1 ? "leur" : "son"} montant est compté à 0 €. `,
        h("button", { type: "button", class: "link", onclick: () => { app.ui.settings = { ...(app.ui.settings || {}), tab: "tarifs" }; app.go("parametres"); } }, "Compléter les tarifs"));
    }
    if (!cells.grandH) return;

    const rowSum = new Map(), groupSum = new Map(), dayH = new Array(n).fill(0);
    let grandH = 0, grandA = 0;
    for (const input of inputs.values()) { if (document.activeElement !== input) input.value = ""; input.classList.remove("warn", "absent"); input.removeAttribute("title"); }
    const filled = new Set();
    for (const e of app.entries) {
      const hours = Number(e.hours) || 0;
      if (hours <= 0) continue;
      const p = app.priced(e);   // au forfait : la part du forfait qui revient à cette ligne
      const g = e[gKey], c = e[cKey], i = Number(e.date.slice(8)) - 1;
      const rk = g + "|" + c;
      const rs = rowSum.get(rk) || { h: 0, a: 0 };
      rs.h = add2(rs.h, hours); rs.a = add2(rs.a, p.amount); rowSum.set(rk, rs);
      const gs = groupSum.get(g) || { h: 0, a: 0, days: new Array(n).fill(0) };
      gs.h = add2(gs.h, hours); gs.a = add2(gs.a, p.amount); gs.days[i] = add2(gs.days[i], hours); groupSum.set(g, gs);
      dayH[i] = add2(dayH[i], hours);
      grandH = add2(grandH, hours); grandA = add2(grandA, p.amount);
      const input = inputs.get(rk + "|" + e.date);
      filled.add(rk + "|" + e.date);
      if (input) {
        if (document.activeElement !== input) input.value = fmtH(hours);
        if (p.source === "none") { input.classList.add("warn"); input.title = tr("Tarif manquant pour ce jour : montant compté à 0 €"); }
        else if (p.source === "fixed") input.title = `${tr("Part du forfait du mois")} · ${tr(DAY_LABELS[p.type])} · ${fmtEur(p.amount)}`;
        else if (p.source === "free") input.title = `${tr("Heures sans tarif : non facturées, le forfait est dépassé par les heures au tarif")} · ${tr(DAY_LABELS[p.type])}`;
        else input.title = `${tr(fmtEur(p.rate) + "/h")} · ${tr(DAY_LABELS[p.type])} · ${fmtEur(p.amount)}`;
      }
    }
    // Jours « V » : la lettre s'affiche dans la case où elle a été tapée
    for (const a of app.absences) {
      const key = a[gKey] + "|" + a[cKey] + "|" + a.date;
      const input = inputs.get(key);
      if (!input || filled.has(key)) continue;
      if (document.activeElement !== input) input.value = tr("V");
      input.classList.add("absent");
      const def = app.ctx.workers.get(a.workerId) || {};
      const off = Number(def.billFixedMonth) > 0 ? Number(def.billFixedOff) || 0 : 0;
      input.title = off > 0 ? `${tr("Jour V : non travaillé")} · − ${fmtEur(off)}` : tr("Jour V : non travaillé");
    }
    // Sur téléphone les colonnes de totaux sont masquées : le total du mois est rappelé sous le nom.
    const sumText = (s) => (s ? `${tr(fmtNum(s.h) + " h")} · ${fmtEur(s.a)}` : "");
    for (const [rk, rc] of cells.row) { const s = rowSum.get(rk); rc.h.textContent = s ? fmtNum(s.h) : ""; rc.a.textContent = s ? fmtEur(s.a) : ""; rc.s.textContent = sumText(s); }
    for (const [g, gc] of cells.group) {
      const s = groupSum.get(g);
      gc.h.textContent = s ? fmtNum(s.h) : "";
      gc.a.textContent = s ? fmtEur(s.a) : "";
      gc.s.textContent = sumText(s);
      gc.days.forEach((td, i) => { td.textContent = s && s.days[i] ? fmtNum(s.days[i]) : ""; });
    }
    cells.day.forEach((td, i) => { td.textContent = dayH[i] ? fmtNum(dayH[i]) : ""; });
    cells.grandH.textContent = fmtNum(grandH);
    cells.grandA.textContent = fmtEur(grandA);
  }

  updateTotals();
  applyFilter();
}
