-- Corrige conflitos entre triggers de agendamento, special_hours e bloqueios órfãos

-- 1. Atualiza get_available_slots para usar a mesma regra de duração de assinantes (1-2 serviços = 30m, 3+ = 60m)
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
            WHEN a.payment_method = 'subscription' THEN
              CASE
                WHEN (1 + COALESCE((
                  SELECT COUNT(*)
                  FROM public.appointment_services aps
                  WHERE aps.appointment_id = a.id
                ), 0)) >= 3 THEN 60
                ELSE 30
              END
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

GRANT EXECUTE ON FUNCTION public.get_available_slots(date, integer) TO anon, authenticated;

-- 2. Função auxiliar única para calcular quantos minutos um agendamento ocupa em blocked_dates
CREATE OR REPLACE FUNCTION public.get_appointment_block_duration(p_appointment_id uuid, p_service_id uuid, p_payment_method text)
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_service_count integer;
  v_total_duration integer;
BEGIN
  IF p_payment_method = 'subscription' THEN
    SELECT 1 + COUNT(*) INTO v_service_count
    FROM public.appointment_services aps
    WHERE aps.appointment_id = p_appointment_id;

    IF v_service_count >= 3 THEN
      RETURN 60;
    END IF;
    RETURN 30;
  END IF;

  SELECT
    COALESCE(s.duration_minutes, 30) + COALESCE((
      SELECT SUM(s2.duration_minutes)
      FROM public.appointment_services aps
      JOIN public.services s2 ON s2.id = aps.service_id
      WHERE aps.appointment_id = p_appointment_id
    ), 0)
  INTO v_total_duration
  FROM public.services s
  WHERE s.id = p_service_id;

  RETURN GREATEST(COALESCE(v_total_duration, 30), 30);
END;
$function$;

-- 3. Atualiza block_time_on_appointment para NUNCA apagar bloqueios manuais nem 'Fora do horário especial' ao cancelar/excluir
CREATE OR REPLACE FUNCTION public.block_time_on_appointment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  total_duration integer;
  required_slots integer;
  slot_offset integer;
  start_mins integer;
  slot_mins integer;
  time_to_block time;
BEGIN
  IF TG_OP = 'DELETE' OR (TG_OP = 'UPDATE' AND NEW.status = 'cancelled' AND OLD.status <> 'cancelled') THEN
    total_duration := public.get_appointment_block_duration(OLD.id, OLD.service_id, OLD.payment_method);
    required_slots := GREATEST(CEIL(total_duration::numeric / 30), 1);
    start_mins := EXTRACT(HOUR FROM OLD.appointment_time)::integer * 60 + EXTRACT(MINUTE FROM OLD.appointment_time)::integer;

    FOR slot_offset IN 0..(required_slots - 1) LOOP
      slot_mins := start_mins + (slot_offset * 30);
      EXIT WHEN slot_mins >= 1440;
      time_to_block := make_time(slot_mins / 60, slot_mins % 60, 0);

      -- Remove apenas trava automática de reserva, e somente se outro agendamento ativo não ocupar o mesmo slot
      IF NOT EXISTS (
        SELECT 1
        FROM public.appointments a2
        WHERE a2.id <> OLD.id
          AND a2.appointment_date = OLD.appointment_date
          AND a2.status <> 'cancelled'
          AND time_to_block >= a2.appointment_time
          AND (EXTRACT(HOUR FROM time_to_block)::int * 60 + EXTRACT(MINUTE FROM time_to_block)::int) <
              (EXTRACT(HOUR FROM a2.appointment_time)::int * 60 + EXTRACT(MINUTE FROM a2.appointment_time)::int +
               (GREATEST(CEIL(public.get_appointment_block_duration(a2.id, a2.service_id, a2.payment_method)::numeric / 30), 1)::int * 30))
      ) THEN
        DELETE FROM public.blocked_dates
        WHERE blocked_date = OLD.appointment_date
          AND blocked_time = time_to_block
          AND (reason = 'Horário reservado' OR reason IS NULL);
      END IF;
    END LOOP;

    -- Restaura bloqueios 'Fora do horário especial' caso o dia tenha special_hours
    PERFORM public.sync_special_hours_date(OLD.appointment_date);
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  IF TG_OP = 'INSERT' AND NEW.status <> 'cancelled' THEN
    total_duration := public.get_appointment_block_duration(NEW.id, NEW.service_id, NEW.payment_method);
    required_slots := GREATEST(CEIL(total_duration::numeric / 30), 1);
    start_mins := EXTRACT(HOUR FROM NEW.appointment_time)::integer * 60 + EXTRACT(MINUTE FROM NEW.appointment_time)::integer;

    FOR slot_offset IN 0..(required_slots - 1) LOOP
      slot_mins := start_mins + (slot_offset * 30);
      EXIT WHEN slot_mins >= 1440;
      time_to_block := make_time(slot_mins / 60, slot_mins % 60, 0);

      INSERT INTO public.blocked_dates (blocked_date, blocked_time, reason)
      VALUES (NEW.appointment_date, time_to_block, 'Horário reservado')
      ON CONFLICT DO NOTHING;
    END LOOP;
    RETURN NEW;
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$function$;

-- 4. Alinha recalculate_blocked_slots ao mesmo cálculo de duração (incluindo regra de assinantes)
CREATE OR REPLACE FUNCTION public.recalculate_blocked_slots()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  appointment_record RECORD;
  total_duration integer;
  required_slots integer;
  slot_offset integer;
  start_mins integer;
  slot_mins integer;
  time_to_block time;
BEGIN
  SELECT *
  INTO appointment_record
  FROM public.appointments
  WHERE id = NEW.appointment_id;

  IF appointment_record IS NULL OR appointment_record.status = 'cancelled' THEN
    RETURN NEW;
  END IF;

  total_duration := public.get_appointment_block_duration(
    appointment_record.id,
    appointment_record.service_id,
    appointment_record.payment_method
  );
  required_slots := GREATEST(CEIL(total_duration::numeric / 30), 1);
  start_mins := EXTRACT(HOUR FROM appointment_record.appointment_time)::integer * 60 + EXTRACT(MINUTE FROM appointment_record.appointment_time)::integer;

  FOR slot_offset IN 0..(required_slots - 1) LOOP
    slot_mins := start_mins + (slot_offset * 30);
    EXIT WHEN slot_mins >= 1440;
    time_to_block := make_time(slot_mins / 60, slot_mins % 60, 0);

    INSERT INTO public.blocked_dates (blocked_date, blocked_time, reason)
    VALUES (appointment_record.appointment_date, time_to_block, 'Horário reservado')
    ON CONFLICT DO NOTHING;
  END LOOP;

  RETURN NEW;
END;
$function$;

-- 5. Limpa bloqueios 'Horário reservado' órfãos (sem agendamento ativo) e ressincroniza special_hours
DO $$
DECLARE
  r record;
BEGIN
  WITH real_reserved AS (
    SELECT DISTINCT
      a.appointment_date AS b_date,
      make_time(
        ((EXTRACT(HOUR FROM a.appointment_time)::int * 60 + EXTRACT(MINUTE FROM a.appointment_time)::int) + (gs * 30)) / 60,
        ((EXTRACT(HOUR FROM a.appointment_time)::int * 60 + EXTRACT(MINUTE FROM a.appointment_time)::int) + (gs * 30)) % 60,
        0
      ) AS b_time
    FROM public.appointments a
    CROSS JOIN LATERAL generate_series(
      0,
      GREATEST(CEIL(public.get_appointment_block_duration(a.id, a.service_id, a.payment_method)::numeric / 30), 1)::int - 1
    ) AS gs
    WHERE a.appointment_date >= (timezone('America/Sao_Paulo', now()))::date
      AND a.status <> 'cancelled'
      AND ((EXTRACT(HOUR FROM a.appointment_time)::int * 60 + EXTRACT(MINUTE FROM a.appointment_time)::int) + (gs * 30)) < 1440
  )
  DELETE FROM public.blocked_dates b
  WHERE b.blocked_date >= (timezone('America/Sao_Paulo', now()))::date
    AND b.reason = 'Horário reservado'
    AND b.blocked_time IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM real_reserved rr
      WHERE rr.b_date = b.blocked_date AND rr.b_time = b.blocked_time
    );

  INSERT INTO public.blocked_dates (blocked_date, blocked_time, reason)
  SELECT DISTINCT
    a.appointment_date,
    make_time(
      ((EXTRACT(HOUR FROM a.appointment_time)::int * 60 + EXTRACT(MINUTE FROM a.appointment_time)::int) + (gs * 30)) / 60,
      ((EXTRACT(HOUR FROM a.appointment_time)::int * 60 + EXTRACT(MINUTE FROM a.appointment_time)::int) + (gs * 30)) % 60,
      0
    ),
    'Horário reservado'
  FROM public.appointments a
  CROSS JOIN LATERAL generate_series(
    0,
    GREATEST(CEIL(public.get_appointment_block_duration(a.id, a.service_id, a.payment_method)::numeric / 30), 1)::int - 1
  ) AS gs
  WHERE a.appointment_date >= (timezone('America/Sao_Paulo', now()))::date
    AND a.status <> 'cancelled'
    AND ((EXTRACT(HOUR FROM a.appointment_time)::int * 60 + EXTRACT(MINUTE FROM a.appointment_time)::int) + (gs * 30)) < 1440
  ON CONFLICT DO NOTHING;

  FOR r IN
    SELECT special_date
    FROM public.special_hours
    WHERE special_date >= (timezone('America/Sao_Paulo', now()))::date
  LOOP
    PERFORM public.sync_special_hours_date(r.special_date);
  END LOOP;
END $$;
