-- ============================================================
-- MARIA BAG — FINITIONS EXTÉRIEURES
--   Produits envoyés à un atelier pour la finition : modèle, quantité envoyée, prix de finition par pièce.
--   Montant = quantité × prix ; il s'ajoute à ce qui est dû à l'atelier (Paiements ateliers).
-- Sans risque : peut être relancé, aucune donnée supprimée.
-- ============================================================
create table if not exists public.finitions_ateliers (
  id uuid primary key default gen_random_uuid(),
  atelier_id uuid references public.ateliers(id) on delete set null,
  atelier_nom text default '',
  date_envoi date not null default current_date,
  modele_nom text not null default '',
  produit_id uuid references public.produits(id) on delete set null,
  quantite numeric(14,2) not null default 0 check (quantite >= 0),
  prix_piece numeric(14,2) not null default 0 check (prix_piece >= 0),
  quantite_recue numeric(14,2) not null default 0 check (quantite_recue >= 0),
  date_retour date,
  reference text default '',
  note text default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists finitions_ateliers_atelier_idx on public.finitions_ateliers (atelier_id);
create index if not exists finitions_ateliers_date_idx on public.finitions_ateliers (date_envoi);
drop trigger if exists trg_finitions_ateliers_updated_at on public.finitions_ateliers;
create trigger trg_finitions_ateliers_updated_at before update on public.finitions_ateliers for each row execute function public.set_updated_at();
alter table public.finitions_ateliers enable row level security;
drop policy if exists "finitions_ateliers_select_all" on public.finitions_ateliers;
create policy "finitions_ateliers_select_all" on public.finitions_ateliers for select using (true);
drop policy if exists "finitions_ateliers_insert_all" on public.finitions_ateliers;
create policy "finitions_ateliers_insert_all" on public.finitions_ateliers for insert with check (true);
drop policy if exists "finitions_ateliers_update_all" on public.finitions_ateliers;
create policy "finitions_ateliers_update_all" on public.finitions_ateliers for update using (true) with check (true);
drop policy if exists "finitions_ateliers_delete_all" on public.finitions_ateliers;
create policy "finitions_ateliers_delete_all" on public.finitions_ateliers for delete using (true);
grant select, insert, update, delete on public.finitions_ateliers to anon, authenticated, service_role;
drop trigger if exists trg_journal on public.finitions_ateliers;
create trigger trg_journal after insert or update or delete on public.finitions_ateliers for each row execute function public.journaliser();
