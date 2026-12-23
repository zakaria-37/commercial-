-- MARIA BAG v219 — entretien de la base (aucune donnée de travail modifiée)
-- 1) Les composants sont recalculés depuis le coût de revient (déjà journalisé) : inutile de les journaliser une 2e fois
--    (151 000 des 155 000 lignes du journal venaient d'eux).
drop trigger if exists trg_journal on public.composants;
-- 2) Date de modification tenue par la base sur les tables qui ne l'avaient pas (nécessaire à la synchronisation légère)
do $$ declare t text; begin
  foreach t in array array['magasins','commandes_magasin','bons_sortie'] loop
    execute format('drop trigger if exists trg_%s_updated_at on public.%I', t, t);
    execute format('create trigger trg_%s_updated_at before update on public.%I for each row execute function public.set_updated_at()', t, t);
  end loop;
end $$;
-- 3) Fonctions internes : plus appelables depuis internet
revoke execute on function public.handle_new_user(), public.journaliser(), public.notifier_commande_magasin() from public, anon, authenticated;
revoke execute on function public.touch_login(), public.is_admin(), public.is_member() from public, anon;
grant execute on function public.touch_login(), public.is_admin(), public.is_member() to authenticated;
