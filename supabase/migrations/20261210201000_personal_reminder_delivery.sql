-- Development-only additive migration. Review before applying.
-- Depends on 20261210200000_personal_task_reminders.sql and existing notification tables.
CREATE TABLE public.organisation_personal_reminder_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reminder_id uuid NOT NULL REFERENCES public.organisation_personal_task_reminders(id) ON DELETE RESTRICT,
  organisation_id uuid NOT NULL,
  task_id uuid NOT NULL,
  user_id uuid NOT NULL,
  scheduled_at timestamptz NOT NULL,
  notification_id uuid REFERENCES public.organisation_task_notifications(id) ON DELETE SET NULL,
  delivered_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (reminder_id, scheduled_at),
  FOREIGN KEY (organisation_id, task_id) REFERENCES public.organisation_tasks(organisation_id,id) ON DELETE CASCADE,
  FOREIGN KEY (organisation_id, user_id) REFERENCES public.organisation_memberships(organisation_id,user_id) ON DELETE CASCADE
);
CREATE INDEX personal_reminder_delivery_history_idx ON public.organisation_personal_reminder_deliveries(organisation_id,user_id,delivered_at DESC);
ALTER TABLE public.organisation_personal_reminder_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.organisation_personal_reminder_deliveries FROM PUBLIC, anon, authenticated;

-- Atomic notification insertion, idempotency and schedule advancement.
-- The function is deliberately separate from automatic task reminders.
CREATE OR REPLACE FUNCTION public.process_organisation_personal_reminders(target_at timestamptz)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  r record;
  occurrence_key text;
  notification_row_id uuid;
  created_count integer := 0;
  inserted_count integer;
  next_local timestamp without time zone;
  next_at timestamptz;
BEGIN
  IF target_at IS NULL THEN RAISE EXCEPTION 'target timestamp required' USING ERRCODE='22023'; END IF;
  FOR r IN
    SELECT p.*, pref.reminders_enabled, pref.quiet_hours_enabled,
      pref.quiet_hours_start, pref.quiet_hours_end,
      t.status AS task_status, t.assigned_to, t.created_by
    FROM public.organisation_personal_task_reminders p
    JOIN public.organisation_tasks t ON t.id=p.task_id AND t.organisation_id=p.organisation_id
    LEFT JOIN public.organisation_task_reminder_preferences pref
      ON pref.organisation_id=p.organisation_id AND pref.user_id=p.user_id
    JOIN public.organisation_memberships m
      ON m.organisation_id=p.organisation_id AND m.user_id=p.user_id
    WHERE p.status='active' AND p.next_reminder_at <= target_at
      AND t.status NOT IN ('completed','cancelled','rejected')
      AND (t.created_by=p.user_id OR t.assigned_to=p.user_id)
      AND COALESCE(pref.reminders_enabled,true)
    ORDER BY p.next_reminder_at, p.id LIMIT 200
    FOR UPDATE OF p SKIP LOCKED
  LOOP
    -- Quiet hours: defer until the next local quiet-hour end, without delivering early.
    IF COALESCE(r.quiet_hours_enabled,true)
       AND COALESCE(r.quiet_hours_start,'22:00'::time) <> COALESCE(r.quiet_hours_end,'07:00'::time)
       AND (
         (COALESCE(r.quiet_hours_start,'22:00'::time) < COALESCE(r.quiet_hours_end,'07:00'::time)
          AND (target_at AT TIME ZONE r.timezone)::time >= COALESCE(r.quiet_hours_start,'22:00'::time)
          AND (target_at AT TIME ZONE r.timezone)::time < COALESCE(r.quiet_hours_end,'07:00'::time))
         OR
         (COALESCE(r.quiet_hours_start,'22:00'::time) > COALESCE(r.quiet_hours_end,'07:00'::time)
          AND ((target_at AT TIME ZONE r.timezone)::time >= COALESCE(r.quiet_hours_start,'22:00'::time)
               OR (target_at AT TIME ZONE r.timezone)::time < COALESCE(r.quiet_hours_end,'07:00'::time)))
       )
    THEN
      next_local := (target_at AT TIME ZONE r.timezone)::date + COALESCE(r.quiet_hours_end,'07:00'::time);
      IF next_local <= (target_at AT TIME ZONE r.timezone) THEN next_local := next_local + interval '1 day'; END IF;
      UPDATE public.organisation_personal_task_reminders
        SET next_reminder_at=next_local AT TIME ZONE r.timezone, updated_at=target_at WHERE id=r.id;
      CONTINUE;
    END IF;

    occurrence_key := 'personal:' || r.id::text || ':' || to_char(r.next_reminder_at AT TIME ZONE 'UTC','YYYYMMDDHH24MISSUS');
    INSERT INTO public.organisation_task_notifications
      (organisation_id,task_id,recipient_id,kind,event_key,title,message)
    VALUES (r.organisation_id,r.task_id,r.user_id,'task_reminder',occurrence_key,r.title,r.description)
    ON CONFLICT (organisation_id,task_id,recipient_id,event_key) DO NOTHING;
    GET DIAGNOSTICS inserted_count = ROW_COUNT;
    SELECT id INTO notification_row_id FROM public.organisation_task_notifications
      WHERE organisation_id=r.organisation_id AND task_id=r.task_id
        AND recipient_id=r.user_id AND event_key=occurrence_key;
    INSERT INTO public.organisation_personal_reminder_deliveries
      (reminder_id,organisation_id,task_id,user_id,scheduled_at,notification_id,delivered_at)
    VALUES (r.id,r.organisation_id,r.task_id,r.user_id,r.next_reminder_at,notification_row_id,target_at)
    ON CONFLICT (reminder_id,scheduled_at) DO NOTHING;
    created_count := created_count + inserted_count;

    IF r.repeat_rule='once' THEN
      UPDATE public.organisation_personal_task_reminders SET status='stopped',last_sent_at=target_at,updated_at=target_at WHERE id=r.id;
    ELSE
      next_local := r.next_reminder_at AT TIME ZONE r.timezone;
      LOOP
        next_local := CASE r.repeat_rule
          WHEN 'daily' THEN next_local + interval '1 day'
          WHEN 'weekly' THEN next_local + interval '7 days'
          WHEN 'monthly' THEN next_local + interval '1 month'
          ELSE next_local + interval '1 day' END;
        next_at := next_local AT TIME ZONE r.timezone;
        EXIT WHEN next_at > target_at;
      END LOOP;
      UPDATE public.organisation_personal_task_reminders
        SET next_reminder_at=next_at,last_sent_at=target_at,updated_at=target_at WHERE id=r.id;
    END IF;
  END LOOP;
  RETURN created_count;
END;
$$;
REVOKE ALL ON FUNCTION public.process_organisation_personal_reminders(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_organisation_personal_reminders(timestamptz) TO service_role;
