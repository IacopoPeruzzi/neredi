-- 20260625000007_create_wiki_and_logs.sql
-- Wiki (knowledge base statica letta da tutti) + gemini_logs (telemetria AI).

CREATE TABLE IF NOT EXISTS public.wiki_articles (
  id text PRIMARY KEY,
  title text NOT NULL,
  content text NOT NULL,
  category text,
  role text DEFAULT 'both',
  source_path text,
  updated_at timestamptz DEFAULT now()
);

COMMENT ON TABLE public.wiki_articles IS 'Knowledge base statica: wiki medica + wiki_legal. Filtrata per role (fisioterapista|avvocato|both).';
COMMENT ON COLUMN public.wiki_articles.role IS 'fisioterapista | avvocato | both. Default both (visibile a entrambi i profili utente).';

CREATE INDEX IF NOT EXISTS idx_wiki_articles_role ON public.wiki_articles (role);

ALTER TABLE public.wiki_articles ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "read wiki" ON public.wiki_articles;
CREATE POLICY "read wiki" ON public.wiki_articles FOR SELECT USING (true);
DROP POLICY IF EXISTS "auth write wiki" ON public.wiki_articles;
CREATE POLICY "auth write wiki" ON public.wiki_articles FOR ALL
  USING (auth.uid() IS NOT NULL)
  WITH CHECK (auth.uid() IS NOT NULL);

CREATE TABLE IF NOT EXISTS public.gemini_logs (
  id text PRIMARY KEY DEFAULT ('log_' || extract(epoch from now())::bigint::text || '_' || substr(md5(random()::text),1,5)),
  user_id uuid REFERENCES auth.users ON DELETE SET NULL,
  user_email text,
  user_name text,
  model text,
  input_tokens int DEFAULT 0,
  output_tokens int DEFAULT 0,
  cost float DEFAULT 0,
  success boolean DEFAULT true,
  key_type text DEFAULT 'free',
  error text,
  created_at timestamptz DEFAULT now()
);

COMMENT ON TABLE public.gemini_logs IS 'Telemetria AI: ogni chiamata Gemini loggata (model, token, key). Immutabile lato client (UPDATE/DELETE denied via RLS).';
COMMENT ON COLUMN public.gemini_logs.key_type IS 'free | billing — quale chiave API è stata usata (per free-billing cascade logic).';

CREATE INDEX IF NOT EXISTS idx_gemini_logs_user_id ON public.gemini_logs (user_id);
CREATE INDEX IF NOT EXISTS idx_gemini_logs_created_at ON public.gemini_logs (created_at desc);

ALTER TABLE public.gemini_logs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "insert own logs" ON public.gemini_logs;
CREATE POLICY "insert own logs" ON public.gemini_logs FOR INSERT WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "view own logs" ON public.gemini_logs;
CREATE POLICY "view own logs" ON public.gemini_logs FOR SELECT USING (auth.uid() = user_id);
