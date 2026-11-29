-- ============================================================
-- MIGRATION V2 — à exécuter APRÈS schema.sql (SQL Editor Supabase → Run)
-- Ajoute les tables/colonnes utilisées par back/ et llm/ mais absentes de schema.sql.
-- Ré-exécutable sans risque (IF NOT EXISTS partout).
-- ============================================================

-- Profil étudiant : coordonnées + roadmap générée par le LLM
ALTER TABLE student_profiles ADD COLUMN IF NOT EXISTS phone        TEXT;
ALTER TABLE student_profiles ADD COLUMN IF NOT EXISTS linkedin     TEXT;
ALTER TABLE student_profiles ADD COLUMN IF NOT EXISTS portfolio    TEXT;
ALTER TABLE student_profiles ADD COLUMN IF NOT EXISTS roadmap_json JSONB;

-- Titre des conversations (sidebar « Récents »)
ALTER TABLE chat_sessions ADD COLUMN IF NOT EXISTS title TEXT;

-- Offres d'emploi publiées par les utilisateurs
CREATE TABLE IF NOT EXISTS job_offers (
  id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  posted_by     UUID NOT NULL REFERENCES student_profiles(id) ON DELETE CASCADE,
  title         TEXT NOT NULL,
  company       TEXT NOT NULL,
  contract_type TEXT NOT NULL CHECK (contract_type IN ('stage','alternance','emploi','CDI','CDD')),
  location      TEXT,
  country       TEXT,
  description   TEXT NOT NULL,
  created_at    TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_job_offers_created ON job_offers(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_job_offers_posted_by ON job_offers(posted_by);

-- Journal des documents générés (CV / lettres) — statistiques admin
CREATE TABLE IF NOT EXISTS document_generations (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  student_id  UUID REFERENCES student_profiles(id) ON DELETE SET NULL,
  doc_type    TEXT NOT NULL,   -- 'cv' | 'letter'
  lang        TEXT NOT NULL,   -- 'fr' | 'en'
  created_at  TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_document_generations_type ON document_generations(doc_type, lang);
