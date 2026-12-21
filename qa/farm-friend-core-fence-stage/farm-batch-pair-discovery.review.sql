-- Farm-side review migration. Apply only after role and version review. No grants.
BEGIN;
CREATE TABLE public.farm_v2_friend_batch_pair_v1 (
 operation_id uuid PRIMARY KEY REFERENCES public.farm_v2_authorization_attempt(id),
 target_operation_id uuid UNIQUE NOT NULL REFERENCES public.farm_v2_authorization_attempt(id),
 actor_id uuid NOT NULL, target_id uuid NOT NULL, parent_id uuid NOT NULL,
 request_id text NOT NULL, kind text NOT NULL CHECK(kind IN ('ASSIST','BORROW')),
 day_start bigint NOT NULL CHECK(day_start>=0), created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(actor_id<>target_id AND operation_id<>target_operation_id)
);
ALTER TABLE public.farm_v2_friend_batch_pair_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.farm_v2_friend_batch_pair_v1 FROM PUBLIC;
CREATE INDEX ON public.farm_v2_friend_batch_pair_v1(actor_id,request_id);
COMMIT;
