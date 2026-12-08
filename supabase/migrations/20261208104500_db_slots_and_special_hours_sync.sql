-- 1. Fonte única no banco para o expediente efetivo de uma data (special_hours + virada da noite + time_slots)
CREATE OR REPLACE FUNCTION public.get_effective_operating_slots(p_date date)
RETURNS TABLE (slot_time time)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_own record;
  v_prev record;
  v_has_own boolean := false;
BEGIN
  SELECT * INTO v_own
    FROM public.special_hours
   WHERE special_date = p_date
   LIMIT 1;
  v_has_own := FOUND;

  SELECT * INTO v_prev
    FROM public.special_hours
   WHERE special_date = (p_date - INTERVAL '1 day')::date
   LIMIT 1;

  RETURN QUERY
  WITH base_slots AS (
    -- Se houver horário especial no dia, substitui completamente a grade semanal
    SELECT make_time(m / 60, m % 60, 0) AS t
    FROM generate_series(
      CASE
        WHEN v_has_own THEN
          (EXTRACT(HOUR FROM v_own.start_time)::int * 60 + EXTRACT(MINUTE FROM v_own.start_time)::int)
        ELSE 1
      END,
      CASE
        WHEN v_has_own THEN
          CASE
            WHEN v_own.end_time <= v_own.start_time THEN 23 * 60 + 30
            ELSE (EXTRACT(HOUR FROM v_own.end_time)::int * 60 + EXTRACT(MINUTE FROM v_own.end_time)::int)
          END
        ELSE 0
      END,
      30
    ) AS m
    WHERE v_has_own

    UNION

    -- Caso contrário, usa a grade semanal configurada para o dia da semana
    SELECT ts.slot_time AS t
    FROM public.time_slots ts
    WHERE NOT v_has_own
      AND ts.day_of_week = EXTRACT(DOW FROM p_date)::int
      AND ts.is_blocked = false

    UNION

    -- Soma a madrugada herdada caso o dia anterior tenha virado a noite (end_time <= start_time)
    SELECT make_time(m / 60, m % 60, 0) AS t
    FROM generate_series(
      0,
      CASE
        WHEN v_prev.id IS NOT NULL
         AND v_prev.end_time <= v_prev.start_time
         AND (EXTRACT(HOUR FROM v_prev.end_time)::int * 60 + EXTRACT(MINUTE FROM v_prev.end_time)::int) > 0
        THEN (EXTRACT(HOUR FROM v_prev.end_time)::int * 60 + EXTRACT(MINUTE FROM v_prev.end_time)::int) - 30
        ELSE -1
      END,
      30
    ) AS m
  )
  SELECT DISTINCT t AS slot_time
  FROM base_slots
  ORDER BY t;
END;
$function$;

-- 2. RPC pública para retornar horários disponíveis calculados 100% no banco
CREATE OR REPLACE FUNCTION public.get_available_slots(
  p_date date,
  p_duration_minutes integer DEFAULT 30
)
RETURNS TABLE (slot_time time)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_required_slots integer;
  v_now timestamp;
  v_today date;
  v_now_time time;
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.blocked_dates b
    WHERE b.blocked_date = p_date
      AND b.blocked_time IS NULL
  ) THEN
    RETURN;
  END IF;

  v_required_slots := GREATEST(CEIL(COALESCE(p_duration_minutes, 30)::numeric / 30), 1);
  v_now := timezone('America/Sao_Paulo', now());
  v_today := v_now::date;
  v_now_time := v_now::time;

  RETURN QUERY
  WITH effective AS (
    SELECT e.slot_time
    FROM public.get_effective_operating_slots(p_date) e
  ),
  appt_occupied AS (
    SELECT make_time(
      ((EXTRACT(HOUR FROM a.appointment_time)::int * 60 + EXTRACT(MINUTE FROM a.appointment_time)::int) + (gs * 30)) / 60,
      ((EXTRACT(HOUR FROM a.appointment_time)::int * 60 + EXTRACT(MINUTE FROM a.appointment_time)::int) + (gs * 30)) % 60,
      0
    ) AS occ_time
    FROM public.appointments a
    LEFT JOIN public.services s ON s.id = a.service_id
    CROSS JOIN LATERAL generate_series(
      0,
      GREATEST(
        CEIL(
          CASE
            WHEN a.payment_method = 'subscription' THEN 30
            ELSE COALESCE(s.duration_minutes, 30) + COALESCE((
              SELECT SUM(s2.duration_minutes)
              FROM public.appointment_services aps
              JOIN public.services s2 ON s2.id = aps.service_id
              WHERE aps.appointment_id = a.id
            ), 0)
          END::numeric / 30
        ),
        1
      )::int - 1
    ) AS gs
    WHERE a.appointment_date = p_date
      AND a.status <> 'cancelled'
      AND ((EXTRACT(HOUR FROM a.appointment_time)::int * 60 + EXTRACT(MINUTE FROM a.appointment_time)::int) + (gs * 30)) < 1440
  ),
  unavailable AS (
    SELECT b.blocked_time AS u_time
    FROM public.blocked_dates b
    WHERE b.blocked_date = p_date
      AND b.blocked_time IS NOT NULL
    UNION
    SELECT ao.occ_time AS u_time
    FROM appt_occupied ao
  )
  SELECT e.slot_time
  FROM effective e
  WHERE NOT EXISTS (
    SELECT 1
    FROM generate_series(0, v_required_slots - 1) AS req(offset_idx)
    WHERE (
      (EXTRACT(HOUR FROM e.slot_time)::int * 60 + EXTRACT(MINUTE FROM e.slot_time)::int + (req.offset_idx * 30)) >= 1440
      OR NOT EXISTS (
        SELECT 1
        FROM effective e2
        WHERE e2.slot_time = make_time(
          (EXTRACT(HOUR FROM e.slot_time)::int * 60 + EXTRACT(MINUTE FROM e.slot_time)::int + (req.offset_idx * 30)) / 60,
          (EXTRACT(HOUR FROM e.slot_time)::int * 60 + EXTRACT(MINUTE FROM e.slot_time)::int + (req.offset_idx * 30)) % 60,
          0
        )
      )
      OR EXISTS (
        SELECT 1
        FROM unavailable u
        WHERE u.u_time = make_time(
          (EXTRACT(HOUR FROM e.slot_time)::int * 60 + EXTRACT(MINUTE FROM e.slot_time)::int + (req.offset_idx * 30)) / 60,
          (EXTRACT(HOUR FROM e.slot_time)::int * 60 + EXTRACT(MINUTE FROM e.slot_time)::int + (req.offset_idx * 30)) % 60,
          0
        )
      )
      OR (
        p_date = v_today
        AND make_time(
          (EXTRACT(HOUR FROM e.slot_time)::int * 60 + EXTRACT(MINUTE FROM e.slot_time)::int + (req.offset_idx * 30)) / 60,
          (EXTRACT(HOUR FROM e.slot_time)::int * 60 + EXTRACT(MINUTE FROM e.slot_time)::int + (req.offset_idx * 30)) % 60,
          0
        ) <= v_now_time
      )
    )
  )
  ORDER BY e.slot_time;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.get_effective_operating_slots(date) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_available_slots(date, integer) TO anon, authenticated;

-- 3. Sincroniza bloqueios em blocked_dates para esconder horários da grade semanal fora do horário especial (inclusive em apps com cache antigo)
CREATE OR REPLACE FUNCTION public.sync_special_hours_date(p_date date)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF p_date IS NULL THEN
    RETURN;
  END IF;

  DELETE FROM public.blocked_dates
  WHERE blocked_date = p_date
    AND reason = 'Fora do horário especial';

  IF EXISTS (SELECT 1 FROM public.special_hours WHERE special_date = p_date) THEN
    INSERT INTO public.blocked_dates (blocked_date, blocked_time, reason)
    SELECT p_date, ts.slot_time, 'Fora do horário especial'
    FROM public.time_slots ts
    WHERE ts.day_of_week = EXTRACT(DOW FROM p_date)::int
      AND ts.is_blocked = false
      AND NOT EXISTS (
        SELECT 1
        FROM public.get_effective_operating_slots(p_date) e
        WHERE e.slot_time = ts.slot_time
      )
    ON CONFLICT DO NOTHING;
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trg_sync_special_hours_to_blocked_dates()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    PERFORM public.sync_special_hours_date(OLD.special_date);
    PERFORM public.sync_special_hours_date((OLD.special_date + INTERVAL '1 day')::date);
  END IF;

  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    PERFORM public.sync_special_hours_date(NEW.special_date);
    PERFORM public.sync_special_hours_date((NEW.special_date + INTERVAL '1 day')::date);
  END IF;

  RETURN NULL;
END;
$function$;

DROP TRIGGER IF EXISTS sync_special_hours_blocked_dates_trigger ON public.special_hours;
CREATE TRIGGER sync_special_hours_blocked_dates_trigger
AFTER INSERT OR UPDATE OR DELETE ON public.special_hours
FOR EACH ROW
EXECUTE FUNCTION public.trg_sync_special_hours_to_blocked_dates();

CREATE OR REPLACE FUNCTION public.trg_sync_time_slots_special_hours()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT special_date
    FROM public.special_hours
    WHERE special_date >= (timezone('America/Sao_Paulo', now()))::date
  LOOP
    PERFORM public.sync_special_hours_date(r.special_date);
  END LOOP;
  RETURN NULL;
END;
$function$;

DROP TRIGGER IF EXISTS sync_time_slots_special_hours_trigger ON public.time_slots;
CREATE TRIGGER sync_time_slots_special_hours_trigger
AFTER INSERT OR UPDATE OR DELETE ON public.time_slots
FOR EACH STATEMENT
EXECUTE FUNCTION public.trg_sync_time_slots_special_hours();

-- 4. Atualiza o gatilho de validação em appointments para reutilizar get_effective_operating_slots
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
  v_slot_idx integer;
BEGIN
  IF NEW.status = 'cancelled' THEN
    RETURN NEW;
  END IF;

  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;

  v_is_admin := public.has_role(v_uid, 'admin');
  IF v_is_admin THEN
    RETURN NEW;
  END IF;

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

    IF NOT EXISTS (
      SELECT 1
      FROM public.get_effective_operating_slots(NEW.appointment_date) e
      WHERE e.slot_time = v_slot_time
    ) THEN
      RAISE EXCEPTION 'Horário fora do expediente configurado para esta data.' USING ERRCODE = 'P0001';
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

-- 5. Aplica sincronização inicial para todos os horários especiais futuros já cadastrados
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT special_date
    FROM public.special_hours
    WHERE special_date >= (timezone('America/Sao_Paulo', now()))::date
  LOOP
    PERFORM public.sync_special_hours_date(r.special_date);
  END LOOP;
END $$;
