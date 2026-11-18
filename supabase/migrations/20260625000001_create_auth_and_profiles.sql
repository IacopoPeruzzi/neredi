-- 20260625000001_create_auth_and_profiles.sql
-- Auth base: tabella profiles + trigger hardened su signup.
-- Niente dati: DB vergine, niente backfill/import.
-- Idempotente (IF NOT EXISTS ovunque + DROP IF EXISTS per oggetti non-table).

-- Tabella Profili (1-a-1 con auth.users via ON DELETE CASCADE)
CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid REFERENCES auth.users ON DELETE CASCADE PRIMARY KEY,
  email text,
  display_name text,
  role text CHECK (role IN ('fisioterapista','avvocato')) DEFAULT 'fisioterapista',
  gemini_mode text NOT NULL DEFAULT 'api' CHECK (gemini_mode IN ('api','oauth')),
  gender text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

COMMENT ON TABLE public.profiles IS 'Profili utente 1-a-1 con auth.users; creati automaticamente da handle_new_user trigger.';
COMMENT ON COLUMN public.profiles.gemini_mode IS 'Modalità Gemini: api (default) oppure oauth (subscription bridge).';
COMMENT ON COLUMN public.profiles.gender IS 'Genere utente per preferenze di titolo/topic ("M","F","NB","NS").';

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "view own profile" ON public.profiles;
CREATE POLICY "view own profile" ON public.profiles FOR SELECT USING (auth.uid() = id);

DROP POLICY IF EXISTS "update own profile" ON public.profiles;
CREATE POLICY "update own profile" ON public.profiles FOR UPDATE USING (auth.uid() = id);

DROP POLICY IF EXISTS "insert own profile" ON public.profiles;
CREATE POLICY "insert own profile" ON public.profiles FOR INSERT WITH CHECK (auth.uid() = id);

-- Trigger hardened per signup. Idempotente via ON CONFLICT + EXCEPTION handler.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_display_name text;
  v_role text;
  v_gender text;
BEGIN
  v_display_name := COALESCE(
    new.raw_user_meta_data->>'display_name',
    new.raw_user_meta_data->>'full_name',
    new.raw_user_meta_data->>'name',
    split_part(new.email,'@',1)
  );
  v_role := COALESCE(new.raw_user_meta_data->>'role','fisioterapista');
  v_gender := new.raw_user_meta_data->>'gender';

  INSERT INTO public.profiles (id, email, display_name, role, gender)
  VALUES (new.id, new.email, v_display_name, v_role, v_gender)
  ON CONFLICT (id) DO UPDATE SET
    email = COALESCE(public.profiles.email, excluded.email),
    display_name = COALESCE(public.profiles.display_name, excluded.display_name),
    role = COALESCE(public.profiles.role, excluded.role),
    gender = COALESCE(public.profiles.gender, excluded.gender);
  RETURN new;
EXCEPTION WHEN OTHERS THEN
  -- Non bloccare il signup se la creazione del profilo fallisce.
  -- L'auto-recovery lato client può completarlo successivamente.
  RAISE WARNING 'handle_new_user: creazione profilo fallita per % (%): %', new.id, new.email, sqlerrm;
  RETURN new;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE PROCEDURE public.handle_new_user();
