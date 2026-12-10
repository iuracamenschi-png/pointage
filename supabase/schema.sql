-- Pointage chantiers : schéma Supabase (PostgreSQL).
-- À exécuter une fois dans Supabase : SQL Editor > New query > coller tout ce fichier > Run.
-- Le script peut être relancé sans danger : il ne supprime ni ne modifie aucune donnée.

-- Types de lieu : chantier, usine…
create table if not exists public.place_types (
  id   uuid primary key default gen_random_uuid(),
  name text not null unique
);

-- Lieux de travail (chantiers, usine)
create table if not exists public.sites (
  id      uuid primary key default gen_random_uuid(),
  name    text not null unique,
  client  text,
  type_id uuid not null references public.place_types(id),
  active  boolean not null default true
);

-- Ouvriers et leurs frais fixes
create table if not exists public.workers (
  id          uuid primary key default gen_random_uuid(),
  name        text not null unique,
  role        text,
  fixed_day   numeric(10,2) not null default 0,  -- forfait par jour travaillé
  fixed_month numeric(10,2) not null default 0,  -- forfait mensuel (dû si au moins un jour travaillé)
  active      boolean not null default true
);
-- Commission : pourcentage ajouté à ce qui est dû à l'ouvrier, calculé sur le total qu'il facture
-- avant commission ('total'), sur la seule main-d'œuvre ('labour') ou sur un montant indiqué à la main
-- pour chaque mois ('custom', table commission_bases).
alter table public.workers add column if not exists commission_pct numeric(5,2) not null default 0
  check (commission_pct >= 0 and commission_pct <= 100);
alter table public.workers add column if not exists commission_base text not null default 'total';
do $$ declare c text; begin   -- la liste des bases permises est reposée à chaque exécution
  for c in select conname from pg_constraint
           where conrelid = 'public.workers'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%commission_base%' loop
    execute format('alter table public.workers drop constraint %I', c);
  end loop;
end $$;
alter table public.workers add constraint workers_commission_base_check
  check (commission_base in ('total', 'labour', 'custom'));

-- Salaire fixe du mois payé à l'ouvrier, à la place du paiement à l'heure : si ses heures au tarif payé
-- dépassent ce fixe, la différence lui est payée en plus.
alter table public.workers add column if not exists pay_fixed_month numeric(10,2) not null default 0
  check (pay_fixed_month >= 0);

-- Forfait facturé par mois : l'ouvrier est facturé ce montant à la place de ses heures × tarif (réparti sur les lieux
-- au prorata de ses heures). Si ses heures au tarif facturé dépassent le forfait, ce sont elles qui sont facturées.
-- bill_fixed_from : mois à partir duquel le forfait est dû d'office, même sans heures (vide = seulement les mois travaillés).
-- no_pay : le patron, sans salaire ; ce qu'il facture va entièrement dans la marge.
alter table public.workers add column if not exists bill_fixed_month numeric(10,2) not null default 0
  check (bill_fixed_month >= 0);
alter table public.workers add column if not exists bill_fixed_from date;
alter table public.workers add column if not exists no_pay boolean not null default false;
-- Retenue sur le forfait facturé pour chaque jour marqué « V » (jour non travaillé) dans le calendrier.
alter table public.workers add column if not exists bill_fixed_off numeric(10,2) not null default 0
  check (bill_fixed_off >= 0);

-- Montant facturé indiqué à la main pour un ouvrier au forfait, pour un mois donné (« sauf indication contraire »).
create table if not exists public.bill_fixed_months (
  worker_id uuid not null references public.workers(id) on delete cascade,
  month     date not null,
  amount    numeric(12,2) not null check (amount >= 0),
  primary key (worker_id, month)
);

-- Montant sur lequel s'applique la commission d'un ouvrier pour un mois donné (« month » = premier jour du mois).
create table if not exists public.commission_bases (
  worker_id uuid not null references public.workers(id) on delete cascade,
  month     date not null,
  amount    numeric(12,2) not null check (amount >= 0),
  primary key (worker_id, month)
);

-- Tarif horaire FACTURÉ AU CLIENT pour un ouvrier, par type de lieu et par type de jour (montants fixes)
create table if not exists public.rates (
  worker_id uuid not null references public.workers(id) on delete cascade,
  type_id   uuid not null references public.place_types(id) on delete cascade,
  weekday   numeric(10,2),
  saturday  numeric(10,2),
  sunday    numeric(10,2),
  holiday   numeric(10,2),
  primary key (worker_id, type_id)
);

-- Ce que l'ouvrier est payé de l'heure (son salaire), par type de lieu et par type de jour.
-- Les tables « rates » et « site_rates » sont les tarifs facturés au client.
create table if not exists public.pay_rates (
  worker_id uuid not null references public.workers(id) on delete cascade,
  type_id   uuid not null references public.place_types(id) on delete cascade,
  weekday   numeric(10,2),
  saturday  numeric(10,2),
  sunday    numeric(10,2),
  holiday   numeric(10,2),
  primary key (worker_id, type_id)
);

-- Tarif facturé spécial « cet ouvrier sur ce lieu » : remplace le tarif par type quand il est rempli
create table if not exists public.site_rates (
  worker_id uuid not null references public.workers(id) on delete cascade,
  site_id   uuid not null references public.sites(id) on delete cascade,
  weekday   numeric(10,2),
  saturday  numeric(10,2),
  sunday    numeric(10,2),
  holiday   numeric(10,2),
  primary key (worker_id, site_id)
);

create table if not exists public.holidays (
  day   date primary key,
  label text
);

-- Heures : une ligne par jour, par ouvrier et par lieu
create table if not exists public.entries (
  id         uuid primary key default gen_random_uuid(),
  work_date  date not null,
  worker_id  uuid not null references public.workers(id),
  site_id    uuid not null references public.sites(id),
  hours      numeric(5,2) not null check (hours > 0 and hours <= 24),
  note       text,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  unique (work_date, worker_id, site_id)
);
create index if not exists entries_work_date_idx on public.entries (work_date);

-- Trace : qui a encodé ou modifié la ligne en dernier, et quand
create or replace function public.touch_entry() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;
drop trigger if exists entries_touch on public.entries;
create trigger entries_touch before insert or update on public.entries
  for each row execute function public.touch_entry();

-- Planning : lieux et ouvriers inscrits à un mois, visibles dans le calendrier même sans heures encodées.
-- « month » est le premier jour du mois. Une ligne porte un lieu, un ouvrier, ou les deux.
create table if not exists public.plan (
  id        uuid primary key default gen_random_uuid(),
  month     date not null,
  site_id   uuid references public.sites(id) on delete cascade,
  worker_id uuid references public.workers(id) on delete cascade,
  check (site_id is not null or worker_id is not null),
  constraint plan_unique unique nulls not distinct (month, site_id, worker_id)
);
create index if not exists plan_site_idx on public.plan (site_id);
create index if not exists plan_worker_idx on public.plan (worker_id);

-- Jours « V » (jour non travaillé) : un par ouvrier et par jour, tapé dans une case du calendrier.
-- site_id = la ligne où il a été tapé. Chaque V retire workers.bill_fixed_off du forfait facturé du mois.
create table if not exists public.absences (
  worker_id uuid not null references public.workers(id) on delete cascade,
  day       date not null,
  site_id   uuid references public.sites(id) on delete set null,
  primary key (worker_id, day)
);

-- Frais : liés à un ouvrier, à un lieu, ou aux deux ; « reimburse » = à rembourser à l'ouvrier
create table if not exists public.expenses (
  id          uuid primary key default gen_random_uuid(),
  exp_date    date not null,
  worker_id   uuid references public.workers(id),
  site_id     uuid references public.sites(id),
  category    text,
  description text,
  amount      numeric(12,2) not null,
  reimburse   boolean not null default false,
  created_at  timestamptz not null default now(),
  check (worker_id is not null or site_id is not null),
  check (not reimburse or worker_id is not null)
);
create index if not exists expenses_exp_date_idx on public.expenses (exp_date);

-- Comptes autorisés : seules les personnes de cette liste voient et modifient les données.
-- Les comptes se créent depuis le site (Paramètres > Comptes) avec un identifiant et un mot de passe :
-- en interne, l'identifiant devient l'adresse identifiant@<hôte du projet>.
-- Le tout premier administrateur s'ajoute ici à la main, puis se crée dans Authentication > Users :
--   insert into public.acces (email, role) values ('vous@exemple.be', 'admin');
create table if not exists public.acces (
  email       text primary key,
  ajoute_le   timestamptz not null default now(),
  role        text not null default 'encodeur' check (role in ('admin', 'encodeur')),
  identifiant text
);
alter table public.acces add column if not exists role text not null default 'encodeur';
alter table public.acces add column if not exists identifiant text;

-- Vrai si la personne connectée figure dans la liste « acces ».
create or replace function public.a_acces() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.acces a
    where lower(a.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;
revoke all on function public.a_acces() from public, anon;
grant execute on function public.a_acces() to authenticated;

-- Vrai si la personne connectée est administrateur (elle peut gérer les comptes).
create or replace function public.est_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.acces a
    where lower(a.email) = lower(coalesce(auth.jwt() ->> 'email', '')) and a.role = 'admin'
  );
$$;
revoke all on function public.est_admin() from public, anon;
grant execute on function public.est_admin() to authenticated;

-- Sécurité.
-- 1. Droits : seul le rôle « authenticated » (une personne connectée) reçoit des droits sur les tables.
--    Depuis 2026, Supabase n'expose plus les nouvelles tables automatiquement : ces GRANT sont nécessaires.
--    Le rôle « anon » (visiteur non connecté) ne reçoit aucun droit.
-- 2. RLS activé sur chaque table : être connecté ne suffit pas, il faut figurer dans la liste « acces ».
--    Une personne qui s'inscrirait seule ne verrait donc rien.
-- 3. La table « acces » elle-même n'a aucune règle : le site ne la lit et ne la modifie jamais directement.
--    Seule la fonction serveur « comptes » (supabase/functions/comptes), réservée aux administrateurs, y touche.
-- Désactivez aussi les inscriptions publiques (Authentication > Sign In / Providers > « Allow new users to sign up »).
alter table public.acces enable row level security;
revoke all on public.acces from anon, authenticated;
grant select, insert, update, delete on public.acces to service_role;
do $$
declare t text;
begin
  foreach t in array array['place_types','sites','workers','rates','site_rates','pay_rates','holidays','entries','expenses','plan','commission_bases','bill_fixed_months','absences'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('drop policy if exists "utilisateurs connectes" on public.%I', t);
    execute format('drop policy if exists "comptes autorises" on public.%I', t);
    execute format('create policy "comptes autorises" on public.%I for all to authenticated using ((select public.a_acces())) with check ((select public.a_acces()))', t);
  end loop;
end $$;

-- Données de départ : deux types de lieu. Aucun jour férié n'est mis par défaut :
-- ils s'ajoutent dans le site (Paramètres > Jours fériés), un par un ou d'un clic pour les jours légaux belges.
insert into public.place_types (name) values ('Chantier'), ('Usine') on conflict (name) do nothing;
