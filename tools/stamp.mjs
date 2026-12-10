// Publication : marque tous les fichiers d'une même version, pour qu'un navigateur ne mélange jamais
// d'anciens et de nouveaux fichiers après une mise à jour.
//   node tools/stamp.mjs [dossier du site, par défaut le dossier courant]
// À lancer dans la copie qui part en ligne, juste avant de la publier. Il :
//   1. calcule une version à partir du contenu des fichiers du site ;
//   2. ajoute ?v=<version> à chaque import entre fichiers de js/ ;
//   3. écrit version.json, que index.html relit à chaque ouverture.
// Peut être relancé sans risque : une version déjà posée est remplacée.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const root = resolve(process.argv[2] || ".");
const walk = (dir) => readdirSync(dir).flatMap((name) => {
  const full = join(dir, name);
  return statSync(full).isDirectory() ? walk(full) : [full];
});
const rel = (f) => relative(root, f).split("\\").join("/");
const scripts = walk(join(root, "js")).filter((f) => f.endsWith(".js") && !rel(f).startsWith("js/vendor/") && rel(f) !== "js/config.js").sort();
const styles = walk(join(root, "css")).filter((f) => f.endsWith(".css")).sort();

// import … from "./x.js" · export … from "./x.js" · import "./x.js" · import("./x.js"), avec ou sans version déjà posée
const SPEC = /((?:\bfrom|\bimport)\s*\(?\s*)(["'])(\.{1,2}\/[^"'?]+\.js)(?:\?v=[^"']*)?\2/g;
const bare = (text) => text.replace(SPEC, (m, head, quote, path) => head + quote + path + quote);

// La version dépend du contenu sans version : deux publications identiques donnent la même.
const hash = createHash("sha256");
for (const f of [join(root, "index.html"), ...styles, ...scripts]) hash.update(rel(f) + "\n" + bare(readFileSync(f, "utf8")) + "\n");
const version = hash.digest("hex").slice(0, 12);

let stamped = 0;
for (const f of scripts) {
  const before = readFileSync(f, "utf8");
  const after = before.replace(SPEC, (m, head, quote, path) => { stamped += 1; return head + quote + path + "?v=" + version + quote; });
  if (after !== before) writeFileSync(f, after);
}
writeFileSync(join(root, "version.json"), JSON.stringify({ v: version }) + "\n");

// Garde-fou : aucun import entre fichiers du site ne doit rester sans version (sinon un fichier serait chargé deux fois).
const left = [];
for (const f of scripts) {
  for (const line of readFileSync(f, "utf8").split("\n")) {
    if (/^\s*(import|export)\b.*["']\.{1,2}\/[^"']+\.js["']/.test(line) && !line.includes("?v=" + version)) left.push(rel(f) + " : " + line.trim());
  }
}
if (left.length) { console.error("Imports sans version :\n" + left.join("\n")); process.exit(1); }
console.log(`version ${version} : ${stamped} imports marqués dans ${scripts.length} fichiers, version.json écrit`);
