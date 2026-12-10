# Pointage chantiers

Site de saisie des heures des ouvriers, par lieu de travail et par jour, avec calcul de ce qui est dû
à chaque ouvrier en fin de mois et du coût de chaque lieu.

Site statique (HTML, CSS, JavaScript, sans étape de compilation) + base de données Supabase.

## Ce que fait le site

| Écran | Usage |
|---|---|
| **Calendrier** | Grille du mois : une ligne par lieu et par ouvrier, une colonne par jour. On tape les heures dans les cases. Vue « par lieu » ou « par ouvrier ». Un chantier ajouté au mois reste au planning même sans ouvrier ni heures ; on y ajoute les ouvriers ensuite. |
| **Jour** | Fiche d'une date : lignes d'heures avec notes, ajout d'une équipe entière sur un lieu, copie du dernier jour encodé. |
| **Frais** | Achats liés à un lieu, dépenses avancées par un ouvrier et à lui rembourser. |
| **Relevés** | Par ouvrier : heures, main-d'œuvre, frais fixes, remboursements, total à facturer, détail jour par jour, impression et export CSV. Par lieu : coût du mois. |
| **Paie** | Ce que l'on paie à chaque ouvrier : heures × tarif payé (chantier ou usine) + frais à rembourser, en face du total à facturer, avec la marge. Détail imprimable par ouvrier (sans rien de ce qui est facturé), export CSV. |
| **Fiche ouvrier** | Un clic sur le nom d'un ouvrier, depuis n'importe quel écran : son tarif de base par type de lieu et par jour, ses tarifs propres lieu par lieu (tous les lieux sont listés, le tarif de base est rappelé en gris), ses frais fixes, son total du mois. |
| **Fiche lieu** | Un clic sur le nom d'un lieu : les tarifs propres des ouvriers sur ce lieu, son nom, son client, son type, son coût du mois. |
| **Création rapide** | Depuis le calendrier : « Ajouter un chantier » (nouveau, ou déjà créé) l'inscrit tout de suite au planning du mois affiché ; « Nouvel ouvrier », ou « Créer… » dans les listes d'ajout. La fiche du nouvel ouvrier s'ouvre aussitôt pour régler ses tarifs. Une croix au survol d'une ligne retire un chantier ou un ouvrier du mois. |
| **Paramètres** | Liste des ouvriers, lieux et types de lieu, grille de tous les tarifs (saisie en masse), jours fériés, exports. |

### Sur téléphone

En dessous de 720 px de large (réglé sur un Samsung Galaxy A55, 412 px ; vérifié jusqu'à 360 px) :

- la barre du haut tient sur une ligne et reste visible ; langue, thème et déconnexion sont derrière le bouton de menu ;
- les onglets passent en bas de l'écran ;
- le calendrier montre **une semaine à la fois** (lundi → dimanche), sans défilement horizontal ; ‹ et › changent de
  semaine, puis de mois une fois au bord ; le total du mois de chaque ligne est rappelé sous le nom ;
- l'écran « Jour » affiche une carte par ligne d'heures ; les relevés montrent le nom, les heures et le total
  (le détail s'ouvre en touchant la ligne) ;
- les fiches ouvrier et lieu s'ouvrent en plein écran.

## Règles de calcul

- **Type de jour** : férié (liste des jours fériés) > dimanche > samedi > semaine.
- Le site tient **deux tarifs** par ouvrier : celui qui est **facturé au client** et celui qui est **payé à l'ouvrier**.
- **Tarif facturé** d'une ligne, en euros, montant fixe :
  1. le tarif propre « cet ouvrier sur ce lieu », s'il est rempli pour ce type de jour ;
  2. sinon le tarif de base de l'ouvrier pour le type du lieu (chantier, usine…) et ce type de jour ;
  3. sinon la ligne est signalée « tarif manquant » et comptée à 0 €.
- **Montant** d'une ligne = heures × tarif, arrondi au centime.
- **Tarif payé** à l'ouvrier (son salaire de l'heure) : un montant par type de lieu (chantier, usine…) et par type de jour,
  sans tarif propre à un lieu. Vide = ligne signalée « tarif payé manquant » et comptée à 0 € dans la paie.
- **Total à facturer** = main-d'œuvre au tarif facturé + frais fixes + frais à rembourser.
  **Total à payer** à l'ouvrier = salaire + frais à rembourser. **Marge** = total à facturer − total à payer.
- **Salaire** = heures × tarif payé. Si l'ouvrier a un **fixe par mois**, son salaire est le plus élevé des deux :
  le fixe (dû dès un jour travaillé dans le mois), ou ses heures au tarif payé — la différence est alors payée en plus.
  Avec un fixe, un tarif payé vide n'est pas signalé : ces heures ne comptent simplement pas.
- **Forfait facturé par mois** (fiche de l'ouvrier, sous ses tarifs facturés) : l'ouvrier est facturé ce montant chaque mois
  à la place de ses heures × tarif. Le forfait est réparti sur les lieux **au prorata de ses heures** : c'est à cela que
  servent ses heures. Si ses heures au tarif facturé dépassent le forfait, ce sont elles qui sont facturées ; pour qu'un lieu
  ne serve qu'à répartir, laissez son tarif vide (il n'est alors pas signalé manquant).
  « D'office depuis » : à partir de ce mois, le forfait compte même sans aucune heure encodée, tant que l'ouvrier est actif
  (vide = seulement les mois où il a des heures). « Sauf indication contraire » : un montant tapé pour le mois affiché
  remplace le forfait et les heures pour ce mois-là (0 = rien de facturé).
- **Jour « V »** : un `V` tapé dans une case du calendrier (lettre latine ou « В » du clavier russe) marque un jour non travaillé
  pour cet ouvrier. Un seul V par ouvrier et par jour ; pas d'heures ce jour-là. Si sa fiche indique une
  « Retenue par jour V », chaque V retire ce montant de son forfait du mois (sans descendre sous 0 ; un montant tapé
  pour le mois n'est pas réduit). Les heures au tarif sont alors comparées au forfait réduit. Sans retenue, le V est un simple repère.
- **Patron, sans salaire** (case dans la fiche) : rien n'est compté pour lui dans la paie ; tout ce qu'il facture va dans la marge.
- **D'où vient la marge** : un clic sur la marge (tuile du calendrier, onglet Paie, fiche d'un ouvrier) ouvre son calcul
  ligne par ligne, puis la marge par ouvrier et par lieu. La marge d'un lieu = ce qui est facturé sur ce lieu
  (main-d'œuvre + part des frais fixes, au prorata des heures) − ce qui est payé à l'heure pour ces heures ;
  le complément d'un fixe mensuel payé n'est rattaché à aucun lieu.
- **Frais fixes** d'un ouvrier = forfait par jour travaillé × nombre de jours avec des heures
  + forfait mensuel s'il a travaillé au moins un jour dans le mois
  + commission en % (0 à 100). La commission s'ajoute au total à facturer ; elle se calcule, au choix
  dans sa fiche, sur le total qu'il facture avant commission (main-d'œuvre + forfaits + frais à rembourser),
  sur la seule main-d'œuvre, ou sur **un montant indiqué à la main** pour chaque mois (sans montant ce mois-là :
  pas de commission, et le relevé le signale). Elle est arrondie au centime, une fois par mois.
  Tout se règle par ouvrier.
- **Total dû à un ouvrier** = main-d'œuvre + frais fixes + frais à rembourser.
- **Coût d'un lieu** = main-d'œuvre prestée sur ce lieu + part des frais fixes des ouvriers + frais liés à ce lieu.
  Les **frais fixes d'un ouvrier** (forfait par jour, forfait mensuel, commission) sont répartis sur les lieux où il a
  travaillé dans le mois, **au prorata de ses heures** (toutes ses heures, chantier comme usine), au centime près.
  Un ouvrier sans heures ce mois-là (commission sur un montant indiqué, par exemple) : ses frais fixes ne sont rattachés à aucun lieu.
- Un ouvrier ne peut pas dépasser 24 h sur une même date, tous lieux confondus.

Ces règles sont dans `js/calc.js` et testées dans `tests/calc.test.mjs`.

## Langues

Français et russe. Le bouton « Русский » / « Français » de la barre du haut bascule toute l'interface ; le choix est gardé
sur l'appareil. Le français est la langue du code : `js/i18n-ru.js` est un dictionnaire « texte français → texte russe ».
Un texte absent du dictionnaire reste affiché en français. Les exports CSV restent en français.
Pour ajouter une langue : copier `js/i18n-ru.js`, le traduire, et l'ajouter dans `js/i18n.js` (`DICTS` et `LANGS`).

## Apparence

Charte SIC du site web : bleu `#237AFE`, anthracite `#232327`, gris de la charte, titres Space Grotesk Bold,
texte DM Sans, boutons pilule, barre du haut anthracite. Thèmes clair et sombre.
Ni logo ni nom de société : la barre affiche seulement « Pointage ».

## Mise en ligne

### 1. Supabase (la base de données)

1. Créez un projet sur supabase.com, dans une **région de l'Union européenne**.
2. `SQL Editor` > `New query` : collez tout le contenu de `supabase/schema.sql`, puis `Run`.
   Le script crée les tables, les droits, les règles de sécurité et les types « Chantier » et « Usine ».
   Aucun jour férié n'est mis par défaut : ils s'ajoutent dans le site (Paramètres > Jours fériés).
   Le script se relance sans risque après une mise à jour du site : il ajoute ce qui manque (par exemple la table
   `plan`, le planning du mois partagé entre les comptes). Tant que cette table n'existe pas, le planning est gardé
   sur l'appareil de chaque personne, puis versé dans la base dès qu'elle est créée.
3. Premier administrateur : dans `SQL Editor`, `insert into public.acces (email, role) values ('vous@exemple.be', 'admin');`
   puis `Authentication` > `Users` > `Add user` avec la même adresse, un mot de passe et « Auto Confirm User ».
4. `Authentication` > `Sign In / Providers` : désactivez « Allow new users to sign up ».
5. Déployez la fonction serveur `supabase/functions/comptes` (Edge Functions, sans vérification JWT intégrée :
   la fonction vérifie elle-même le jeton et le rôle). Avec la CLI : `supabase functions deploy comptes --no-verify-jwt`.
6. `Project Settings` > `API Keys` : notez l'adresse du projet et la clé **publishable** (`sb_publishable_…`).

Les autres comptes se créent ensuite **dans le site** : Paramètres > Comptes, avec un identifiant et un mot de passe.

### 2. Configuration du site

Dans `js/config.js`, renseignez `supabaseUrl` et `supabaseKey` (la clé publishable).
Tant que ces deux valeurs sont vides, le site tourne en **mode démo** : les données restent dans le navigateur.

Ne mettez jamais la clé `sb_secret_…` (ni l'ancienne clé `service_role`) dans ce fichier : le site refuse de démarrer si c'est le cas.

### 3. GitHub et hébergement

Poussez ce dossier dans un dépôt GitHub, puis publiez-le :

- **Dépôt privé + Netlify ou Cloudflare Pages** (conseillé) : reliez le dépôt, dossier publié = racine, aucune commande de build.
- **GitHub Pages** : `Settings` > `Pages` > branche `main`, dossier `/ (root)`. Avec un compte GitHub gratuit,
  GitHub Pages demande un dépôt public : le code serait visible de tous (pas les données, protégées par le login).

Le site a besoin d'être servi en HTTPS par un serveur : ouvrir `index.html` par double-clic ne fonctionne pas.

**À chaque mise à jour du code**, juste avant de pousser : `node tools/stamp.mjs`. La commande donne une même version à
tous les fichiers (`?v=…` dans les imports, et `version.json`). Le site relit `version.json` à chaque ouverture et demande
tous ses fichiers avec cette version : les navigateurs reçoivent la mise à jour tout de suite, jamais un mélange d'anciens
et de nouveaux fichiers (les hébergeurs gardent chaque fichier en mémoire une dizaine de minutes). Un onglet resté ouvert
pendant une mise à jour affiche un bandeau « Le site a été mis à jour » : un clic recharge la nouvelle version.

## Sécurité

- Les données ne sont lisibles et modifiables que par un compte connecté **et** inscrit dans la table `acces` :
  droits SQL accordés au seul rôle `authenticated`, RLS activé sur toutes les tables avec la règle « comptes autorisés »,
  aucun droit pour le rôle `anon`. Une personne qui s'inscrirait seule ne verrait rien.
- La table `acces` n'est jamais lue ni modifiée directement par le site. Seule la fonction serveur `comptes`,
  réservée aux administrateurs, y touche : elle crée les comptes avec la clé secrète, qui ne quitte pas Supabase.
- Un compte créé depuis le site a un identifiant, pas d'e-mail : en interne il devient `identifiant@<hôte du projet>`,
  adresse à laquelle rien n'est jamais envoyé. Mot de passe oublié : un administrateur en redonne un (Paramètres > Comptes).
- Deux rôles : **encodeur** (saisit et consulte tout : heures, tarifs, montants) et **administrateur** (gère en plus les comptes).
- Le conseiller de sécurité Supabase signale deux points voulus : `acces` sans règle RLS (elle est fermée exprès)
  et la fonction `a_acces()` appelable par un compte connecté (elle ne renvoie que « oui » ou « non » pour ce compte).
- La clé publishable est publique par conception. La protection vient du login et des règles ci-dessus.
- Les heures gardent la trace du dernier compte qui les a modifiées (`entries.updated_by`, `updated_at`).
- Plan gratuit Supabase : projet mis en pause après une semaine sans activité, pas de sauvegarde automatique.
  Pour un usage réel, prévoyez le plan Pro ou un export CSV mensuel (Paramètres > Données).

## Tests

```
node tests/calc.test.mjs          # règles de calcul
cd tests && npm install
node db-test.mjs                  # schéma SQL sur un vrai PostgreSQL embarqué + couche de données
node ui-test.mjs                  # le site dans Chrome, en mode démo (variable CHROME_PATH si besoin)
```

`db-test.mjs` exécute `schema.sql` sur PGlite avec les rôles `anon` et `authenticated`, puis fait passer
la couche `SupaStore` du site par un faux client qui traduit ses appels en SQL.
`ui-test.mjs` rejoue aussi le site en mode en ligne avec un faux client en mémoire (connexion, écrans, colonnes envoyées),
puis à la taille d'un téléphone (412 × 892 et 360 px de large).
Ces tests ne remplacent pas un essai sur un vrai projet Supabase : le login et l'API réelle ne sont pas couverts.

## Fichiers

```
index.html            page unique
css/style.css         styles, thèmes clair et sombre, impression
js/config.js          adresse et clé Supabase (vides = mode démo)
js/calc.js            règles de calcul, sans dépendance
js/store.js           accès aux données : mode démo (navigateur) ou Supabase
js/app.js             démarrage, navigation, état partagé
js/i18n.js            mécanisme de traduction ; js/i18n-ru.js : dictionnaire russe
js/ui.js              outils d'interface
js/views/             un fichier par écran, plus les fiches (worker.js, site.js, rategrid.js) et la création rapide (create.js)
js/vendor/supabase.js bibliothèque supabase-js 2.119.2 (copie locale)
supabase/schema.sql   tables, droits, règles RLS, données de départ
supabase/functions/comptes/index.ts   fonction serveur : création et gestion des comptes
tests/                tests automatiques
```
