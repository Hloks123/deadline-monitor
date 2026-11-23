-- Step 2.4: add the active operational user capacity setting to Workspaces.
-- NULL represents Unlimited. Positive integers are finite capacity limits.

ALTER TABLE public.organisations
  ADD COLUMN active_user_limit integer;

ALTER TABLE public.organisations
  ADD CONSTRAINT organisations_active_user_limit_check
  CHECK (active_user_limit IS NULL OR active_user_limit > 0);

COMMENT ON COLUMN public.organisations.active_user_limit IS
  'Maximum active operational Workspace memberships. NULL means Unlimited.';
