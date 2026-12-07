// Connexion à Supabase. Laissez les deux valeurs vides pour le mode démo
// (données gardées dans le navigateur de cet appareil, non partagées).
//
// Où les trouver : tableau de bord Supabase > Project Settings > API Keys.
//   supabaseUrl : l'adresse du projet, du type https://xxxxxxxx.supabase.co
//   supabaseKey : la clé « publishable » (sb_publishable_…). Elle est publique par conception :
//                 la protection des données repose sur le login, la liste des comptes autorisés
//                 et les règles RLS de supabase/schema.sql.
// Ne mettez JAMAIS ici la clé « secret » (sb_secret_…) ni l'ancienne clé service_role.
window.POINTAGE_CONFIG = {
  supabaseUrl: "https://nedtxgifocsrxduyaoli.supabase.co",
  supabaseKey: "sb_publishable_gxFbZNuBXBKRaICr4Zzytg_6UdjFoj4",
};
