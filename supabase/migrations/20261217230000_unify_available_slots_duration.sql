-- Unifica o cálculo de duração usado em get_available_slots com o usado nos bloqueios (get_appointment_block_duration).
-- Antes, get_available_slots somava os serviços extras mesmo quando o serviço principal não existia,
-- fazendo um agendamento ocupar horas a mais do que os bloqueios mostravam (ex: 18:00 travando até 23:00).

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
    CROSS JOIN LATERAL generate_series(
      0,
      GREATEST(
        CEIL(public.get_appointment_block_duration(a.id, a.service_id, a.payment_method)::numeric / 30),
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

GRANT EXECUTE ON FUNCTION public.get_available_slots(date, integer) TO anon, authenticated;
