-- Garante no banco que agendamentos de clientes respeitem special_hours, time_slots e blocked_dates
CREATE OR REPLACE FUNCTION public.enforce_appointment_operating_hours()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid;
  v_is_admin boolean;
  v_duration integer;
  v_required_slots integer;
  v_start_mins integer;
  v_slot_mins integer;
  v_slot_time time;
  v_own record;
  v_prev record;
  v_has_own boolean := false;
  v_prev_allows boolean := false;
  v_own_allows boolean := false;
  v_weekly_allows boolean := false;
  v_slot_idx integer;
BEGIN
  IF NEW.status = 'cancelled' THEN
    RETURN NEW;
  END IF;

  -- Permite inserções administrativas ou de Edge Functions (que validam conforme o fluxo)
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;

  v_is_admin := public.has_role(v_uid, 'admin');
  IF v_is_admin THEN
    RETURN NEW;
  END IF;

  -- Bloqueio de dia inteiro
  IF EXISTS (
    SELECT 1
    FROM public.blocked_dates
    WHERE blocked_date = NEW.appointment_date
      AND blocked_time IS NULL
  ) THEN
    RAISE EXCEPTION 'Este dia está bloqueado para agendamentos.' USING ERRCODE = 'P0001';
  END IF;

  IF NEW.payment_method = 'subscription' THEN
    v_duration := 30;
  ELSE
    SELECT COALESCE(duration_minutes, 30)
      INTO v_duration
      FROM public.services
     WHERE id = NEW.service_id;
    v_duration := GREATEST(COALESCE(v_duration, 30), 30);
  END IF;

  v_required_slots := CEIL(v_duration::numeric / 30);
  v_start_mins := (EXTRACT(HOUR FROM NEW.appointment_time)::integer * 60)
                + EXTRACT(MINUTE FROM NEW.appointment_time)::integer;

  SELECT * INTO v_own
    FROM public.special_hours
   WHERE special_date = NEW.appointment_date
   LIMIT 1;
  v_has_own := FOUND;

  SELECT * INTO v_prev
    FROM public.special_hours
   WHERE special_date = (NEW.appointment_date - INTERVAL '1 day')::date
   LIMIT 1;

  FOR v_slot_idx IN 0..(v_required_slots - 1) LOOP
    v_slot_mins := v_start_mins + (v_slot_idx * 30);
    IF v_slot_mins >= 1440 THEN
      RAISE EXCEPTION 'Horário fora do expediente configurado para esta data.' USING ERRCODE = 'P0001';
    END IF;

    v_slot_time := make_time(v_slot_mins / 60, v_slot_mins % 60, 0);

    IF EXISTS (
      SELECT 1
      FROM public.blocked_dates
      WHERE blocked_date = NEW.appointment_date
        AND blocked_time = v_slot_time
    ) THEN
      RAISE EXCEPTION 'Este horário já está reservado ou bloqueado.' USING ERRCODE = 'P0001';
    END IF;

    v_prev_allows := (
      v_prev.id IS NOT NULL
      AND v_prev.end_time <= v_prev.start_time
      AND v_slot_time < v_prev.end_time
      AND (v_slot_mins % 30 = 0)
    );

    IF v_has_own THEN
      IF v_own.end_time <= v_own.start_time THEN
        v_own_allows := (v_slot_time >= v_own.start_time AND (v_slot_mins % 30 = 0));
      ELSE
        v_own_allows := (v_slot_time >= v_own.start_time AND v_slot_time <= v_own.end_time AND (v_slot_mins % 30 = 0));
      END IF;

      IF NOT (v_own_allows OR v_prev_allows) THEN
        RAISE EXCEPTION 'Horário fora do expediente configurado para esta data.' USING ERRCODE = 'P0001';
      END IF;
    ELSE
      SELECT EXISTS (
        SELECT 1
        FROM public.time_slots ts
        WHERE ts.day_of_week = EXTRACT(DOW FROM NEW.appointment_date)::integer
          AND ts.is_blocked = false
          AND ts.slot_time = v_slot_time
      ) INTO v_weekly_allows;

      IF NOT (v_prev_allows OR v_weekly_allows) THEN
        RAISE EXCEPTION 'Horário fora do expediente configurado para esta data.' USING ERRCODE = 'P0001';
      END IF;
    END IF;
  END LOOP;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS enforce_appointment_operating_hours_trigger ON public.appointments;
CREATE TRIGGER enforce_appointment_operating_hours_trigger
BEFORE INSERT ON public.appointments
FOR EACH ROW
EXECUTE FUNCTION public.enforce_appointment_operating_hours();
