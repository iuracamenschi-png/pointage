// Gestion des comptes du pointage : liste, création avec identifiant et mot de passe, changement de mot de passe,
// changement de rôle, suppression. Réservé aux comptes « admin » de la table public.acces.
// La clé secrète du projet ne quitte jamais cette fonction : le site n'envoie que le jeton de la personne connectée.
import { createClient } from "npm:@supabase/supabase-js@2";

const URL_PROJET = Deno.env.get("SUPABASE_URL")!;
// Un identifiant devient, en interne, l'adresse identifiant@<hôte du projet>. Aucun e-mail n'y est jamais envoyé.
const DOMAINE = new URL(URL_PROJET).host;

function cleSecrete(): string {
  try {
    const cle = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}")["default"];
    if (cle) return cle;
  } catch (_) { /* projet sans nouvelles clés */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
}
const admin = createClient(URL_PROJET, cleSecrete(), { auth: { persistSession: false, autoRefreshToken: false } });

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reponse = (corps: unknown) => new Response(JSON.stringify(corps), { headers: { ...CORS, "Content-Type": "application/json" } });
const refus = (erreur: string) => reponse({ ok: false, erreur });

async function utilisateurs() {
  const tous = [];
  for (let page = 1; page <= 50; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    tous.push(...data.users);
    if (data.users.length < 200) break;
  }
  return tous;
}
const memeAdresse = (a: string | null | undefined, b: string) => (a ?? "").toLowerCase() === b.toLowerCase();

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return refus("Méthode non autorisée.");
  try {
    // 1. Qui appelle ? Le jeton de session est vérifié auprès du service de connexion.
    const jeton = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: qui, error: erreurJeton } = await admin.auth.getUser(jeton);
    if (erreurJeton || !qui?.user?.email) return refus("Connexion requise.");
    const moi = qui.user.email.toLowerCase();

    // 2. Est-ce un administrateur ?
    const { data: acces, error: erreurAcces } = await admin.from("acces").select("email, role, identifiant, ajoute_le");
    if (erreurAcces) throw erreurAcces;
    const mien = acces.find((a) => memeAdresse(a.email, moi));
    if (!mien || mien.role !== "admin") return refus("Réservé aux administrateurs.");

    const corps = await req.json().catch(() => ({}));
    const action = String(corps.action ?? "");
    const cible = String(corps.email ?? "").trim().toLowerCase();
    const ligne = acces.find((a) => memeAdresse(a.email, cible));
    const nbAdmins = acces.filter((a) => a.role === "admin").length;

    if (action === "lister") {
      const connus = await utilisateurs();
      const comptes = acces.map((a) => {
        const u = connus.find((x) => memeAdresse(x.email, a.email));
        const interne = a.email.toLowerCase().endsWith("@" + DOMAINE);
        return {
          email: a.email,
          identifiant: a.identifiant ?? (interne ? a.email.slice(0, a.email.indexOf("@")) : null),
          role: a.role,
          compteCree: !!u,
          derniereConnexion: u?.last_sign_in_at ?? null,
          moi: memeAdresse(a.email, moi),
        };
      }).sort((x, y) => (x.identifiant ?? x.email).localeCompare(y.identifiant ?? y.email, "fr"));
      return reponse({ ok: true, comptes });
    }

    if (action === "creer") {
      const identifiant = String(corps.identifiant ?? "").trim().toLowerCase();
      const motDePasse = String(corps.motDePasse ?? "");
      const role = corps.role === "admin" ? "admin" : "encodeur";
      if (!/^[a-z0-9][a-z0-9._-]{2,29}$/.test(identifiant)) {
        return refus("Identifiant non valide : 3 à 30 caractères, lettres sans accent, chiffres, point ou tiret.");
      }
      if (motDePasse.length < 8) return refus("Le mot de passe doit compter au moins 8 caractères.");
      const email = `${identifiant}@${DOMAINE}`;
      if (acces.some((a) => memeAdresse(a.email, email) || a.identifiant === identifiant)) return refus("Cet identifiant existe déjà.");
      const { data: cree, error } = await admin.auth.admin.createUser({
        email, password: motDePasse, email_confirm: true, user_metadata: { identifiant },
      });
      if (error || !cree?.user) {
        return refus(/already|exists/i.test(error?.message ?? "") ? "Cet identifiant existe déjà." : "Création refusée : " + (error?.message ?? "erreur inconnue"));
      }
      const { error: erreurListe } = await admin.from("acces").insert({ email, role, identifiant });
      if (erreurListe) { await admin.auth.admin.deleteUser(cree.user.id); throw erreurListe; }
      return reponse({ ok: true, identifiant });
    }

    if (action === "mot-de-passe") {
      const motDePasse = String(corps.motDePasse ?? "");
      if (!ligne) return refus("Compte introuvable.");
      if (motDePasse.length < 8) return refus("Le mot de passe doit compter au moins 8 caractères.");
      const u = (await utilisateurs()).find((x) => memeAdresse(x.email, ligne.email));
      if (!u) return refus("Ce compte est autorisé mais n'a pas encore été créé.");
      const { error } = await admin.auth.admin.updateUserById(u.id, { password: motDePasse });
      if (error) return refus("Changement refusé : " + error.message);
      return reponse({ ok: true });
    }

    if (action === "role") {
      const role = corps.role === "admin" ? "admin" : "encodeur";
      if (!ligne) return refus("Compte introuvable.");
      if (memeAdresse(ligne.email, moi)) return refus("Vous ne pouvez pas changer votre propre rôle.");
      const { error } = await admin.from("acces").update({ role }).eq("email", ligne.email);
      if (error) throw error;
      return reponse({ ok: true });
    }

    if (action === "supprimer") {
      if (!ligne) return refus("Compte introuvable.");
      if (memeAdresse(ligne.email, moi)) return refus("Vous ne pouvez pas supprimer votre propre compte.");
      if (ligne.role === "admin" && nbAdmins <= 1) return refus("Impossible de supprimer le dernier administrateur.");
      const { error } = await admin.from("acces").delete().eq("email", ligne.email);
      if (error) throw error;
      const u = (await utilisateurs()).find((x) => memeAdresse(x.email, ligne.email));
      if (u) {
        const { error: erreurSuppression } = await admin.auth.admin.deleteUser(u.id);
        if (erreurSuppression) return refus("Accès retiré, mais le compte n'a pas pu être supprimé : " + erreurSuppression.message);
      }
      return reponse({ ok: true });
    }

    return refus("Action inconnue.");
  } catch (e) {
    console.error(e);
    return refus("Erreur du serveur : " + (e instanceof Error ? e.message : String(e)));
  }
});
