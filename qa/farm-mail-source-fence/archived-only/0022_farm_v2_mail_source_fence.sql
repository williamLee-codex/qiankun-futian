-- Farm notices are not the canonical reward inbox. Do not silently move or delete
-- previously staged reward letters: constraint validation stops on any such row.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '20s';

ALTER TABLE public.farm_v2_mail_letters
  ADD CONSTRAINT farm_v2_mail_notices_only CHECK (kind IN ('system', 'event'));

-- This setting is transaction-local and is set only by the authenticated Farm API.
-- An unset or reset setting exposes no rows to the runtime.
CREATE POLICY farm_v2_mail_runtime_actor ON public.farm_v2_mail_letters
  FOR ALL TO farm_v2_runtime
  USING (user_id::text = nullif(current_setting('farm_v2.mail_actor', true), ''))
  WITH CHECK (user_id::text = nullif(current_setting('farm_v2.mail_actor', true), ''));

REVOKE ALL ON FUNCTION public.farm_v2_mail_enqueue(uuid,text,text,text,jsonb),
  public.farm_v2_mail_list(uuid), public.farm_v2_mail_read(uuid,uuid),
  public.farm_v2_mail_claim(uuid,uuid,uuid) FROM PUBLIC;
COMMIT;
