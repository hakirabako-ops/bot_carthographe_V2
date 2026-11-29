-- ============================================================
-- SÉCURITÉ — à exécuter dans Supabase (SQL Editor → Run) AVANT la mise en ligne.
-- Ré-exécutable sans risque.
--
-- Pourquoi : la clé « publishable » (anon) de Supabase est publique par conception.
-- Sans Row Level Security (RLS), n'importe qui pouvait lire TOUTES les tables
-- (CV, emails, téléphones, conversations) directement via l'API REST de Supabase.
--
-- Effet : RLS activée partout, SANS politique d'accès → les clés anon/publishable
-- n'ont plus accès à rien. Le back (Express), le service IA (Flask) et le scraper
-- utilisent la clé secrète (service_role), qui contourne la RLS : rien ne change pour eux.
-- ============================================================

-- 1) RLS sur toutes les tables du schéma public (y compris celles ajoutées plus tard)
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
  END LOOP;
END $$;

-- 2) Les vues s'exécutent par défaut avec les droits de leur propriétaire et contourneraient
--    la RLS : on les fait s'exécuter avec les droits de l'appelant (PostgreSQL 15+).
DO $$
DECLARE v record;
BEGIN
  FOR v IN SELECT viewname FROM pg_views WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER VIEW public.%I SET (security_invoker = true)', v.viewname);
  END LOOP;
END $$;

-- 3) Ceinture et bretelles : aucun droit direct pour les rôles publics de l'API
REVOKE ALL ON ALL TABLES    IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES    FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM anon, authenticated;

-- 4) Vérification : doit renvoyer 0 ligne (toutes les tables protégées)
SELECT tablename AS "table SANS RLS (à corriger)"
FROM pg_tables
WHERE schemaname = 'public' AND rowsecurity = false;
