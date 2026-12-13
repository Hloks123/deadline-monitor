ALTER TABLE public.organisation_tasks
  DROP CONSTRAINT IF EXISTS organisation_tasks_priority_check;
ALTER TABLE public.organisation_tasks
  ADD CONSTRAINT organisation_tasks_priority_check
  CHECK (priority IN ('low', 'medium', 'high', 'none'));
ALTER TABLE public.organisation_tasks
  DROP CONSTRAINT IF EXISTS organisation_tasks_status_check;
ALTER TABLE public.organisation_tasks
  ADD CONSTRAINT organisation_tasks_status_check
  CHECK (status IN (
    'pending_acceptance', 'accepted', 'rejected', 'not_started',
    'in_progress', 'waiting', 'under_review', 'completed', 'cancelled'
  ));

ALTER TABLE public.organisation_task_reminder_preferences
  ADD COLUMN quiet_hours_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN quiet_hours_start time NOT NULL DEFAULT '22:00',
  ADD COLUMN quiet_hours_end time NOT NULL DEFAULT '07:00';

ALTER TABLE public.organisation_task_notifications
  ADD COLUMN reminder_action text NOT NULL DEFAULT 'none'
    CHECK (reminder_action IN ('none', 'pending', 'snoozed', 'stopped')),
  ADD COLUMN reminder_action_at timestamptz,
  ADD COLUMN reminder_opened_at timestamptz,
  ADD COLUMN reminder_snooze_minutes integer
    CHECK (reminder_snooze_minutes IS NULL OR reminder_snooze_minutes IN (15, 60, 300));

CREATE TABLE public.organisation_task_reminder_state (
  organisation_id uuid NOT NULL,
  task_id uuid NOT NULL,
  recipient_id uuid NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  next_reminder_at timestamptz,
  waiting_for_action_at timestamptz,
  snoozed_until timestamptz,
  stopped_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organisation_id, task_id, recipient_id),
  FOREIGN KEY (organisation_id, task_id)
    REFERENCES public.organisation_tasks (organisation_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (organisation_id, recipient_id)
    REFERENCES public.organisation_memberships (organisation_id, user_id)
    ON DELETE CASCADE
);

CREATE TABLE public.organisation_task_reminder_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL,
  task_id uuid NOT NULL,
  recipient_id uuid NOT NULL,
  event_key text NOT NULL CHECK (length(btrim(event_key)) BETWEEN 1 AND 200),
  status text NOT NULL CHECK (status IN ('pending', 'delivered', 'failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_attempt_at timestamptz,
  next_retry_at timestamptz,
  delivered_at timestamptz,
  error_code text CHECK (error_code IS NULL OR length(error_code) <= 10),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organisation_id, task_id, recipient_id, event_key),
  FOREIGN KEY (organisation_id, task_id)
    REFERENCES public.organisation_tasks (organisation_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (organisation_id, recipient_id)
    REFERENCES public.organisation_memberships (organisation_id, user_id)
    ON DELETE CASCADE
);

CREATE TABLE public.organisation_task_reminder_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL,
  task_id uuid NOT NULL,
  recipient_id uuid NOT NULL,
  notification_id uuid REFERENCES public.organisation_task_notifications(id)
    ON DELETE SET NULL,
  event_type text NOT NULL CHECK (event_type IN (
    'first_notification', 'repeat_notification', 'opened',
    'snoozed', 'stopped', 'reenabled'
  )),
  event_at timestamptz NOT NULL DEFAULT now(),
  snooze_minutes integer
    CHECK (snooze_minutes IS NULL OR snooze_minutes IN (15, 60, 300)),
  delivery_status text CHECK (
    delivery_status IS NULL OR delivery_status IN ('pending', 'delivered', 'failed')
  ),
  FOREIGN KEY (organisation_id, task_id)
    REFERENCES public.organisation_tasks (organisation_id, id)
    ON DELETE CASCADE,
  FOREIGN KEY (organisation_id, recipient_id)
    REFERENCES public.organisation_memberships (organisation_id, user_id)
    ON DELETE CASCADE
);

CREATE INDEX organisation_task_reminder_events_history_idx
  ON public.organisation_task_reminder_events
    (organisation_id, task_id, recipient_id, event_at DESC);

CREATE INDEX organisation_task_reminder_state_due_idx
  ON public.organisation_task_reminder_state (next_reminder_at)
  WHERE enabled AND stopped_at IS NULL;

ALTER TABLE public.organisation_task_reminder_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organisation_task_reminder_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organisation_task_reminder_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE
  public.organisation_task_reminder_state,
  public.organisation_task_reminder_deliveries,
  public.organisation_task_reminder_events
FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.organisation_task_reminder_state,
  public.organisation_task_reminder_deliveries,
  public.organisation_task_reminder_events
TO service_role;

CREATE FUNCTION public.sync_organisation_task_reminder_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  preference_row record;
  first_reminder_at timestamptz;
  schedule_changed boolean := false;
BEGIN
  IF TG_OP = 'INSERT' THEN
    schedule_changed := true;
  ELSE
    schedule_changed :=
      OLD.assigned_to IS DISTINCT FROM NEW.assigned_to
      OR OLD.due_date IS DISTINCT FROM NEW.due_date
      OR OLD.priority IS DISTINCT FROM NEW.priority;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.assigned_to IS DISTINCT FROM NEW.assigned_to THEN
    UPDATE public.organisation_task_reminder_state
    SET enabled = false,
        stopped_at = COALESCE(stopped_at, now()),
        next_reminder_at = NULL,
        waiting_for_action_at = NULL,
        updated_at = now()
    WHERE organisation_id = OLD.organisation_id
      AND task_id = OLD.id
      AND recipient_id = OLD.assigned_to;
    UPDATE public.organisation_task_notifications
    SET reminder_action = 'stopped',
        reminder_action_at = COALESCE(reminder_action_at, now())
    WHERE organisation_id = OLD.organisation_id
      AND task_id = OLD.id
      AND recipient_id = OLD.assigned_to
      AND kind = 'task_reminder'
      AND reminder_action IN ('none', 'pending', 'snoozed');
  END IF;

  IF NEW.status IN ('completed', 'rejected', 'cancelled')
    OR NEW.priority = 'none'
    OR NEW.due_date IS NULL
  THEN
    UPDATE public.organisation_task_reminder_state
    SET enabled = false,
        stopped_at = COALESCE(stopped_at, now()),
        next_reminder_at = NULL,
        waiting_for_action_at = NULL,
        updated_at = now()
    WHERE organisation_id = NEW.organisation_id
      AND task_id = NEW.id
      AND recipient_id = NEW.assigned_to;
    UPDATE public.organisation_task_notifications
    SET reminder_action = 'stopped',
        reminder_action_at = COALESCE(reminder_action_at, now())
    WHERE organisation_id = NEW.organisation_id
      AND task_id = NEW.id
      AND recipient_id = NEW.assigned_to
      AND kind = 'task_reminder'
      AND reminder_action IN ('none', 'pending', 'snoozed');
    RETURN NEW;
  END IF;

  IF schedule_changed THEN
    SELECT COALESCE(preferences.reminder_time, '09:00'::time) AS reminder_time,
      COALESCE(preferences.timezone, 'Africa/Johannesburg') AS timezone
    INTO preference_row
    FROM (SELECT 1) AS defaults
    LEFT JOIN public.organisation_task_reminder_preferences AS preferences
      ON preferences.organisation_id = NEW.organisation_id
      AND preferences.user_id = NEW.assigned_to;

    first_reminder_at :=
      (NEW.due_date + preference_row.reminder_time)
      AT TIME ZONE preference_row.timezone;

    INSERT INTO public.organisation_task_reminder_state (
      organisation_id, task_id, recipient_id, enabled, next_reminder_at
    )
    VALUES (
      NEW.organisation_id, NEW.id, NEW.assigned_to, true,
      GREATEST(first_reminder_at, now())
    )
    ON CONFLICT (organisation_id, task_id, recipient_id) DO UPDATE
    SET next_reminder_at = CASE
          WHEN organisation_task_reminder_state.enabled
            AND organisation_task_reminder_state.stopped_at IS NULL
          THEN GREATEST(first_reminder_at, now())
          ELSE NULL
        END,
        waiting_for_action_at = NULL,
        snoozed_until = NULL,
        updated_at = now();
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_organisation_task_reminder_state()
  FROM PUBLIC, anon, authenticated;

CREATE TRIGGER organisation_tasks_sync_reminder_state
  AFTER INSERT OR UPDATE OF assigned_to, due_date, priority, status
  ON public.organisation_tasks
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_organisation_task_reminder_state();

INSERT INTO public.organisation_task_reminder_state (
  organisation_id, task_id, recipient_id, enabled, next_reminder_at
)
SELECT task.organisation_id, task.id, task.assigned_to, true,
  GREATEST(
    (task.due_date + COALESCE(preferences.reminder_time, '09:00'::time))
      AT TIME ZONE COALESCE(preferences.timezone, 'Africa/Johannesburg'),
    now()
  )
FROM public.organisation_tasks AS task
LEFT JOIN public.organisation_task_reminder_preferences AS preferences
  ON preferences.organisation_id = task.organisation_id
  AND preferences.user_id = task.assigned_to
WHERE task.due_date IS NOT NULL
  AND task.priority <> 'none'
  AND task.status NOT IN ('completed', 'rejected', 'cancelled')
ON CONFLICT (organisation_id, task_id, recipient_id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.process_organisation_task_reminders(
  target_at timestamptz
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  reminder_row record;
  delivery_row record;
  event_name text;
  quiet_end timestamp without time zone;
  quiet_end_at timestamptz;
  local_now timestamp without time zone;
  interval_minutes integer;
  error_state text;
  has_prior_delivery boolean;
  created_count integer := 0;
  affected_count integer;
BEGIN
  IF target_at IS NULL THEN
    RAISE EXCEPTION 'target timestamp is required' USING ERRCODE = '22023';
  END IF;

  FOR reminder_row IN
    SELECT state.organisation_id, state.task_id, state.recipient_id,
      state.next_reminder_at, task.priority, task.due_date,
      preferences.reminders_enabled, preferences.overdue_enabled,
      COALESCE(preferences.timezone, 'Africa/Johannesburg') AS timezone,
      COALESCE(preferences.quiet_hours_enabled, true) AS quiet_hours_enabled,
      COALESCE(preferences.quiet_hours_start, '22:00'::time) AS quiet_hours_start,
      COALESCE(preferences.quiet_hours_end, '07:00'::time) AS quiet_hours_end
    FROM public.organisation_task_reminder_state AS state
    JOIN public.organisation_tasks AS task
      ON task.organisation_id = state.organisation_id
      AND task.id = state.task_id
      AND task.assigned_to = state.recipient_id
    LEFT JOIN public.organisation_task_reminder_preferences AS preferences
      ON preferences.organisation_id = state.organisation_id
      AND preferences.user_id = state.recipient_id
    WHERE state.enabled
      AND state.stopped_at IS NULL
      AND state.waiting_for_action_at IS NULL
      AND state.next_reminder_at <= target_at
      AND task.status NOT IN ('completed', 'rejected', 'cancelled')
      AND task.priority <> 'none'
      AND COALESCE(preferences.reminders_enabled, true)
      AND (
        task.due_date >= (target_at AT TIME ZONE
          COALESCE(preferences.timezone, 'Africa/Johannesburg'))::date
        OR COALESCE(preferences.overdue_enabled, true)
      )
    ORDER BY state.next_reminder_at
    LIMIT 200
    FOR UPDATE OF state SKIP LOCKED
  LOOP
    local_now := target_at AT TIME ZONE reminder_row.timezone;
    IF reminder_row.quiet_hours_enabled
      AND reminder_row.quiet_hours_start <> reminder_row.quiet_hours_end
      AND (
        (reminder_row.quiet_hours_start < reminder_row.quiet_hours_end
          AND local_now::time >= reminder_row.quiet_hours_start
          AND local_now::time < reminder_row.quiet_hours_end)
        OR
        (reminder_row.quiet_hours_start > reminder_row.quiet_hours_end
          AND (local_now::time >= reminder_row.quiet_hours_start
            OR local_now::time < reminder_row.quiet_hours_end))
      )
    THEN
      IF reminder_row.quiet_hours_start < reminder_row.quiet_hours_end
        OR local_now::time < reminder_row.quiet_hours_end
      THEN
        quiet_end := local_now::date + reminder_row.quiet_hours_end;
      ELSE
        quiet_end := (local_now::date + 1) + reminder_row.quiet_hours_end;
      END IF;
      quiet_end_at := quiet_end AT TIME ZONE reminder_row.timezone;
      UPDATE public.organisation_task_reminder_state
      SET next_reminder_at = quiet_end_at, updated_at = target_at
      WHERE organisation_id = reminder_row.organisation_id
        AND task_id = reminder_row.task_id
        AND recipient_id = reminder_row.recipient_id;
      CONTINUE;
    END IF;

    event_name := 'repeat:' || to_char(
      reminder_row.next_reminder_at AT TIME ZONE 'UTC',
      'YYYYMMDDHH24MISS'
    );
    INSERT INTO public.organisation_task_reminder_deliveries (
      organisation_id, task_id, recipient_id, event_key, status
    )
    VALUES (
      reminder_row.organisation_id, reminder_row.task_id,
      reminder_row.recipient_id, event_name, 'pending'
    )
    ON CONFLICT (organisation_id, task_id, recipient_id, event_key) DO NOTHING;

    SELECT delivery.status, delivery.attempts, delivery.next_retry_at
    INTO delivery_row
    FROM public.organisation_task_reminder_deliveries AS delivery
    WHERE delivery.organisation_id = reminder_row.organisation_id
      AND delivery.task_id = reminder_row.task_id
      AND delivery.recipient_id = reminder_row.recipient_id
      AND delivery.event_key = event_name
    FOR UPDATE;

    IF delivery_row.status = 'delivered' THEN
      interval_minutes := CASE reminder_row.priority
        WHEN 'high' THEN 5
        WHEN 'medium' THEN 60
        ELSE 300
      END;
      UPDATE public.organisation_task_reminder_state
      SET next_reminder_at = target_at + make_interval(mins => interval_minutes),
          updated_at = target_at
      WHERE organisation_id = reminder_row.organisation_id
        AND task_id = reminder_row.task_id
        AND recipient_id = reminder_row.recipient_id;
      CONTINUE;
    END IF;
    IF delivery_row.status = 'failed'
      AND delivery_row.next_retry_at > target_at
    THEN
      CONTINUE;
    END IF;

    UPDATE public.organisation_task_reminder_deliveries
    SET status = 'pending',
        attempts = attempts + 1,
        last_attempt_at = target_at,
        next_retry_at = NULL,
        error_code = NULL
    WHERE organisation_id = reminder_row.organisation_id
      AND task_id = reminder_row.task_id
      AND recipient_id = reminder_row.recipient_id
      AND event_key = event_name;

    BEGIN
      INSERT INTO public.organisation_task_notifications (
        organisation_id, task_id, recipient_id, kind, event_key, title, message
      )
      VALUES (
        reminder_row.organisation_id, reminder_row.task_id,
        reminder_row.recipient_id, 'task_reminder', event_name,
        'Task reminder',
        'A task assigned to you is awaiting completion.'
      )
      ON CONFLICT (organisation_id, task_id, recipient_id, event_key) DO NOTHING;
      GET DIAGNOSTICS affected_count = ROW_COUNT;
      created_count := created_count + affected_count;

      UPDATE public.organisation_task_reminder_deliveries
      SET status = 'delivered', delivered_at = target_at,
          next_retry_at = NULL, error_code = NULL
      WHERE organisation_id = reminder_row.organisation_id
        AND task_id = reminder_row.task_id
        AND recipient_id = reminder_row.recipient_id
        AND event_key = event_name;

      IF affected_count > 0 THEN
        SELECT EXISTS (
          SELECT 1
          FROM public.organisation_task_reminder_deliveries AS previous_delivery
          WHERE previous_delivery.organisation_id = reminder_row.organisation_id
            AND previous_delivery.task_id = reminder_row.task_id
            AND previous_delivery.recipient_id = reminder_row.recipient_id
            AND previous_delivery.event_key <> event_name
            AND previous_delivery.status = 'delivered'
        ) INTO has_prior_delivery;
        INSERT INTO public.organisation_task_reminder_events (
          organisation_id, task_id, recipient_id, notification_id,
          event_type, event_at, delivery_status
        )
        SELECT reminder_row.organisation_id, reminder_row.task_id,
          reminder_row.recipient_id, notification.id,
          CASE WHEN has_prior_delivery THEN 'repeat_notification'
            ELSE 'first_notification' END,
          target_at, 'delivered'
        FROM public.organisation_task_notifications AS notification
        WHERE notification.organisation_id = reminder_row.organisation_id
          AND notification.task_id = reminder_row.task_id
          AND notification.recipient_id = reminder_row.recipient_id
          AND notification.event_key = event_name;
      END IF;

      interval_minutes := CASE reminder_row.priority
        WHEN 'high' THEN 5
        WHEN 'medium' THEN 60
        ELSE 300
      END;
      UPDATE public.organisation_task_reminder_state
      SET next_reminder_at = target_at + make_interval(mins => interval_minutes),
          updated_at = target_at
      WHERE organisation_id = reminder_row.organisation_id
        AND task_id = reminder_row.task_id
        AND recipient_id = reminder_row.recipient_id;
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS error_state = RETURNED_SQLSTATE;
      UPDATE public.organisation_task_reminder_deliveries
      SET status = 'failed',
          next_retry_at = target_at
            + make_interval(mins => LEAST(60, power(2, LEAST(attempts, 6))::integer)),
          error_code = error_state
      WHERE organisation_id = reminder_row.organisation_id
        AND task_id = reminder_row.task_id
        AND recipient_id = reminder_row.recipient_id
        AND event_key = event_name;
    END;
  END LOOP;

  FOR reminder_row IN
    SELECT task.organisation_id, task.id, task.created_by, task.due_date,
      COALESCE(preferences.reminder_time, '09:00'::time) AS reminder_time,
      COALESCE(preferences.timezone, 'Africa/Johannesburg') AS timezone,
      COALESCE(preferences.overdue_enabled, true) AS overdue_enabled
    FROM public.organisation_tasks AS task
    LEFT JOIN public.organisation_task_reminder_preferences AS preferences
      ON preferences.organisation_id = task.organisation_id
      AND preferences.user_id = task.created_by
    WHERE task.due_date IS NOT NULL
      AND task.status NOT IN ('completed', 'rejected', 'cancelled')
    ORDER BY task.organisation_id, task.id
  LOOP
    local_now := target_at AT TIME ZONE reminder_row.timezone;
    IF local_now::date <= reminder_row.due_date
      OR local_now::time < reminder_row.reminder_time
      OR NOT reminder_row.overdue_enabled
    THEN
      CONTINUE;
    END IF;

    INSERT INTO public.organisation_task_notifications (
      organisation_id, task_id, recipient_id, kind, event_key, title, message
    )
    VALUES (
      reminder_row.organisation_id,
      reminder_row.id,
      reminder_row.created_by,
      'task_overdue',
      'manager-overdue:' || local_now::date::text,
      'Task is overdue',
      'A task assigned by you is overdue.'
    )
    ON CONFLICT (organisation_id, task_id, recipient_id, event_key) DO NOTHING;
    GET DIAGNOSTICS affected_count = ROW_COUNT;
    created_count := created_count + affected_count;
  END LOOP;

  RETURN created_count;
END;
$$;

REVOKE ALL ON FUNCTION public.process_organisation_task_reminders(timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_organisation_task_reminders(timestamptz)
  TO service_role;

CREATE FUNCTION public.respond_to_organisation_task_reminder(
  target_organisation_id uuid,
  target_actor_id uuid,
  target_notification_id uuid,
  requested_action text,
  requested_snooze_minutes integer DEFAULT NULL
)
RETURNS TABLE (id uuid, read_at timestamptz, reminder_action text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  notification_row record;
  has_active_state boolean;
  task_priority text;
BEGIN
  IF requested_action NOT IN ('open', 'snooze', 'stop')
    OR (requested_action = 'snooze'
      AND (requested_snooze_minutes IS NULL
        OR requested_snooze_minutes NOT IN (15, 60, 300)))
  THEN
    RAISE EXCEPTION 'invalid reminder action' USING ERRCODE = '22023';
  END IF;

  SELECT notification.* INTO notification_row
  FROM public.organisation_task_notifications AS notification
  WHERE notification.organisation_id = target_organisation_id
    AND notification.recipient_id = target_actor_id
    AND notification.id = target_notification_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'notification not found' USING ERRCODE = 'P0002';
  END IF;

  IF requested_action = 'open' THEN
    IF notification_row.kind = 'task_reminder' THEN
      UPDATE public.organisation_task_reminder_state
      SET waiting_for_action_at = now(),
          next_reminder_at = NULL,
          updated_at = now()
      WHERE organisation_id = target_organisation_id
        AND task_id = notification_row.task_id
        AND recipient_id = target_actor_id
        AND enabled
        AND stopped_at IS NULL
        AND EXISTS (
          SELECT 1
          FROM public.organisation_tasks AS task
          WHERE task.organisation_id = target_organisation_id
            AND task.id = notification_row.task_id
            AND task.status NOT IN ('completed', 'rejected', 'cancelled')
            AND task.priority <> 'none'
        );
      has_active_state := FOUND;
      UPDATE public.organisation_task_notifications AS notification
      SET read_at = COALESCE(notification.read_at, now()),
          reminder_action_at = now(),
          reminder_opened_at = COALESCE(notification.reminder_opened_at, now()),
          reminder_action = CASE WHEN has_active_state THEN 'pending' ELSE 'stopped' END
      WHERE notification.id = target_notification_id;
      INSERT INTO public.organisation_task_reminder_events (
        organisation_id, task_id, recipient_id, notification_id, event_type
      )
      VALUES (
        target_organisation_id, notification_row.task_id, target_actor_id,
        target_notification_id, 'opened'
      );
    ELSE
      UPDATE public.organisation_task_notifications AS notification
      SET read_at = COALESCE(notification.read_at, now()),
          reminder_action_at = now(),
          reminder_opened_at = COALESCE(notification.reminder_opened_at, now())
      WHERE notification.id = target_notification_id;
    END IF;
  ELSE
    IF notification_row.kind <> 'task_reminder'
      OR notification_row.read_at IS NULL
      OR notification_row.reminder_action <> 'pending'
    THEN
      RAISE EXCEPTION 'open the reminder before responding' USING ERRCODE = '22023';
    END IF;

    IF requested_action = 'snooze' THEN
      SELECT task.priority INTO STRICT task_priority
      FROM public.organisation_tasks AS task
      WHERE task.organisation_id = target_organisation_id
        AND task.id = notification_row.task_id
        AND task.assigned_to = target_actor_id;
      UPDATE public.organisation_task_reminder_state
      SET waiting_for_action_at = NULL,
          snoozed_until = now() + make_interval(mins => requested_snooze_minutes),
          next_reminder_at = now() + make_interval(mins => requested_snooze_minutes),
          updated_at = now()
      WHERE organisation_id = target_organisation_id
        AND task_id = notification_row.task_id
        AND recipient_id = target_actor_id
        AND stopped_at IS NULL;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'reminder is no longer active' USING ERRCODE = '22023';
      END IF;
      UPDATE public.organisation_task_notifications
      SET reminder_action = 'snoozed',
          reminder_action_at = now(),
          reminder_snooze_minutes = requested_snooze_minutes
      WHERE id = target_notification_id;
      INSERT INTO public.organisation_task_reminder_events (
        organisation_id, task_id, recipient_id, notification_id,
        event_type, snooze_minutes
      )
      VALUES (
        target_organisation_id, notification_row.task_id, target_actor_id,
        target_notification_id, 'snoozed', requested_snooze_minutes
      );
    ELSE
      UPDATE public.organisation_task_reminder_state
      SET enabled = false,
          stopped_at = now(),
          next_reminder_at = NULL,
          waiting_for_action_at = NULL,
          updated_at = now()
      WHERE organisation_id = target_organisation_id
        AND task_id = notification_row.task_id
        AND recipient_id = target_actor_id
        AND stopped_at IS NULL;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'reminder is no longer active' USING ERRCODE = '22023';
      END IF;
      UPDATE public.organisation_task_notifications
      SET reminder_action = 'stopped',
          reminder_action_at = now()
      WHERE id = target_notification_id;
      INSERT INTO public.organisation_task_reminder_events (
        organisation_id, task_id, recipient_id, notification_id, event_type
      )
      VALUES (
        target_organisation_id, notification_row.task_id, target_actor_id,
        target_notification_id, 'stopped'
      );
    END IF;
  END IF;

  RETURN QUERY
  SELECT notification.id, notification.read_at, notification.reminder_action
  FROM public.organisation_task_notifications AS notification
  WHERE notification.id = target_notification_id;
END;
$$;

REVOKE ALL ON FUNCTION public.respond_to_organisation_task_reminder(
  uuid, uuid, uuid, text, integer
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.respond_to_organisation_task_reminder(
  uuid, uuid, uuid, text, integer
) TO service_role;

CREATE FUNCTION public.set_organisation_task_reminders(
  target_organisation_id uuid,
  target_task_id uuid,
  target_recipient_id uuid,
  should_enable boolean
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  task_row record;
  preference_row record;
  next_at timestamptz;
BEGIN
  IF should_enable IS DISTINCT FROM true THEN
    RETURN false;
  END IF;
  SELECT task.id, task.assigned_to, task.due_date, task.priority, task.status
  INTO task_row
  FROM public.organisation_tasks AS task
  WHERE task.organisation_id = target_organisation_id
    AND task.id = target_task_id
    AND task.assigned_to = target_recipient_id
    AND task.due_date IS NOT NULL
    AND task.priority <> 'none'
    AND task.status NOT IN ('completed', 'rejected', 'cancelled');
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  SELECT COALESCE(preferences.reminder_time, '09:00'::time) AS reminder_time,
    COALESCE(preferences.timezone, 'Africa/Johannesburg') AS timezone
  INTO preference_row
  FROM (SELECT 1) AS defaults
  LEFT JOIN public.organisation_task_reminder_preferences AS preferences
    ON preferences.organisation_id = target_organisation_id
    AND preferences.user_id = target_recipient_id;
  next_at := GREATEST(
    (task_row.due_date + preference_row.reminder_time)
      AT TIME ZONE preference_row.timezone,
    now()
  );
  INSERT INTO public.organisation_task_reminder_state (
    organisation_id, task_id, recipient_id, enabled, next_reminder_at,
    waiting_for_action_at, snoozed_until, stopped_at
  )
  VALUES (
    target_organisation_id, target_task_id, target_recipient_id, true,
    next_at, NULL, NULL, NULL
  )
  ON CONFLICT (organisation_id, task_id, recipient_id) DO UPDATE
  SET enabled = true,
      next_reminder_at = EXCLUDED.next_reminder_at,
      waiting_for_action_at = NULL,
      snoozed_until = NULL,
      stopped_at = NULL,
      updated_at = now();
  UPDATE public.organisation_task_notifications AS notification
  SET reminder_action = 'none'
  WHERE notification.id = (
    SELECT latest.id
    FROM public.organisation_task_notifications AS latest
    WHERE latest.organisation_id = target_organisation_id
      AND latest.task_id = target_task_id
      AND latest.recipient_id = target_recipient_id
      AND latest.kind = 'task_reminder'
    ORDER BY latest.created_at DESC
    LIMIT 1
  );
  INSERT INTO public.organisation_task_reminder_events (
    organisation_id, task_id, recipient_id, event_type
  )
  VALUES (
    target_organisation_id, target_task_id, target_recipient_id, 'reenabled'
  );
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.set_organisation_task_reminders(
  uuid, uuid, uuid, boolean
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_organisation_task_reminders(
  uuid, uuid, uuid, boolean
) TO service_role;
