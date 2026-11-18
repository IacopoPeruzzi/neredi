-- 20260703000009_invite_code.sql
-- TODO #6: Google signup invite code enforcement.
-- Aggiunge invite_code a profiles + aggiorna trigger handle_new_user.
-- Idempotente (ADD COLUMN IF NOT EXISTS + CREATE OR REPLACE).

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS invite_code text;
COMMENT ON COLUMN public.profiles.invite_code IS
  'Codice invito usato al momento del signup. Popolato dal trigger per signup email/password, NULL per Google.';

-- Aggiorna handle_new_user: ora copia anche invite_code dai metadata.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_display_name text;
  v_role text;
  v_gender text;
  v_invite_code text;
BEGIN
  v_display_name := COALESCE(
    new.raw_user_meta_data->>'display_name',
    new.raw_user_meta_data->>'full_name',
    new.raw_user_meta_data->>'name',
    split_part(new.email,'@',1)
  );
  v_role := COALESCE(new.raw_user_meta_data->>'role','fisioterapista');
  v_gender := new.raw_user_meta_data->>'gender';
  v_invite_code := new.raw_user_meta_data->>'invite_code';

  INSERT INTO public.profiles (id, email, display_name, role, gender, invite_code)
  VALUES (new.id, new.email, v_display_name, v_role, v_gender, v_invite_code)
  ON CONFLICT (id) DO UPDATE SET
    email = COALESCE(public.profiles.email, excluded.email),
    display_name = COALESCE(public.profiles.display_name, excluded.display_name),
    role = COALESCE(public.profiles.role, excluded.role),
    gender = COALESCE(public.profiles.gender, excluded.gender),
    invite_code = COALESCE(public.profiles.invite_code, excluded.invite_code);
  RETURN new;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'handle_new_user: creazione profilo fallita per % (%): %', new.id, new.email, sqlerrm;
  RETURN new;
END;
$$;

-- Il trigger esiste già, ma lo ricreiamo per sicurezza.
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE PROCEDURE public.handle_new_user();
