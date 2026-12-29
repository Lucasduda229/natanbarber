-- Parte A: impede que clientes comuns alterem dados que só o admin ou o servidor podem mudar.
-- Parte B: libera todos os horários de um agendamento excluído e volta a bloquear os reativados.
-- Pode ser executada mais de uma vez.

-- ============================================================
-- A. Proteção dos dados
-- ============================================================

-- Verdadeiro quando a gravação vem direto do app, feita por quem não é admin.
-- Dentro de funções SECURITY DEFINER o current_user é o dono da função, então elas continuam funcionando.
CREATE OR REPLACE FUNCTION public.is_direct_client_write()
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $$
  SELECT current_user IN ('anon', 'authenticated')
     AND NOT COALESCE(public.has_role(auth.uid(), 'admin'::public.app_role), false);
$$;

-- Verdadeiro quando a requisição é de quem não é admin, mesmo dentro de funções SECURITY DEFINER.
CREATE OR REPLACE FUNCTION public.is_client_request()
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $$
  SELECT COALESCE(auth.role(), '') IN ('anon', 'authenticated')
     AND NOT COALESCE(public.has_role(auth.uid(), 'admin'::public.app_role), false);
$$;

-- A1. profiles: saldos, código de indicação e anotações do admin não mudam pelo app do cliente
CREATE OR REPLACE FUNCTION public.guard_client_profile()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  IF NOT public.is_direct_client_write() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    RETURN jsonb_populate_record(NEW, '{
      "tickets_balance": 0, "referrals_balance": 0, "total_referrals": 0,
      "coupons_balance": 0, "admin_notes": null
    }'::jsonb);
  END IF;

  RETURN jsonb_populate_record(NEW, (
    SELECT jsonb_object_agg(key, value)
    FROM jsonb_each(to_jsonb(OLD))
    WHERE key IN ('user_id', 'tickets_balance', 'referrals_balance', 'total_referrals',
                  'coupons_balance', 'referral_code', 'admin_notes')
  ));
END;
$$;

DROP TRIGGER IF EXISTS guard_client_profile_trigger ON public.profiles;
CREATE TRIGGER guard_client_profile_trigger
BEFORE INSERT OR UPDATE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.guard_client_profile();

-- A2. subscription_progress: o cliente só pede a assinatura; quem ativa é o admin
CREATE OR REPLACE FUNCTION public.guard_client_subscription()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  IF NOT public.is_direct_client_write() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    RETURN jsonb_populate_record(NEW, '{
      "is_active": false, "consecutive_months": 0, "weekly_credits_available": 0,
      "weekly_credits_limit": null, "last_payment_date": null
    }'::jsonb);
  END IF;

  NEW := jsonb_populate_record(NEW, (
    SELECT jsonb_object_agg(key, value)
    FROM jsonb_each(to_jsonb(OLD))
    WHERE key IN ('user_id', 'consecutive_months', 'weekly_credits_available',
                  'weekly_credits_limit', 'monthly_cuts_limit', 'last_payment_date')
  ));
  NEW.is_active := OLD.is_active AND NEW.is_active;

  -- Assinatura em uso: não troca de pacote sozinha
  IF NEW.is_active THEN
    NEW.package_id := OLD.package_id;
    NEW.package_name := OLD.package_name;
  END IF;

  -- Ciclo já iniciado: não estende a validade
  IF OLD.usage_reset_date IS NOT NULL THEN
    NEW.subscription_start_date := OLD.subscription_start_date;
    NEW.usage_reset_date := OLD.usage_reset_date;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_client_subscription_trigger ON public.subscription_progress;
CREATE TRIGGER guard_client_subscription_trigger
BEFORE INSERT OR UPDATE ON public.subscription_progress
FOR EACH ROW EXECUTE FUNCTION public.guard_client_subscription();

-- A3. package_payments: todo pedido do cliente entra como pendente
CREATE OR REPLACE FUNCTION public.guard_client_package_payment()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  IF NOT public.is_direct_client_write() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'Somente o administrador pode alterar um pagamento.' USING ERRCODE = 'P0001';
  END IF;

  NEW.payment_status := 'pending';
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_client_package_payment_trigger ON public.package_payments;
CREATE TRIGGER guard_client_package_payment_trigger
BEFORE INSERT OR UPDATE ON public.package_payments
FOR EACH ROW EXECUTE FUNCTION public.guard_client_package_payment();

-- A4. appointments: o cliente cria pendente e, depois, só pode cancelar
CREATE OR REPLACE FUNCTION public.guard_client_appointment()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE
  v_has_reward boolean;
BEGIN
  IF NOT public.is_direct_client_write() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.status = 'cancelled' AND OLD.status IN ('pending', 'confirmed') THEN
      NEW := OLD;
      NEW.status := 'cancelled';
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Você só pode cancelar o agendamento. Para outras mudanças, fale com a barbearia.'
      USING ERRCODE = 'P0001';
  END IF;

  NEW.status := 'pending';

  IF NEW.used_referral_redemption_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.referral_redemptions r
    WHERE r.id = NEW.used_referral_redemption_id AND r.user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'Prêmio inválido.' USING ERRCODE = 'P0001';
  END IF;

  IF NEW.used_store_redemption_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.store_redemptions r
    WHERE r.id = NEW.used_store_redemption_id AND r.user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'Prêmio inválido.' USING ERRCODE = 'P0001';
  END IF;

  IF NEW.payment_method = 'subscription' AND NOT EXISTS (
    SELECT 1 FROM public.subscription_progress s
    WHERE s.user_id = auth.uid() AND s.is_active
  ) THEN
    RAISE EXCEPTION 'Sua assinatura não está ativa.' USING ERRCODE = 'P0001';
  END IF;

  v_has_reward := NEW.used_referral_redemption_id IS NOT NULL OR NEW.used_store_redemption_id IS NOT NULL;

  -- "Pago" na criação só vale para assinatura ativa ou prêmio
  IF NEW.payment_method IS DISTINCT FROM 'subscription' AND NOT v_has_reward THEN
    NEW.payment_status := 'pending';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_client_appointment_trigger ON public.appointments;
CREATE TRIGGER guard_client_appointment_trigger
BEFORE INSERT OR UPDATE ON public.appointments
FOR EACH ROW EXECUTE FUNCTION public.guard_client_appointment();

-- A5. Resgates: só pela função de resgate (que desconta o saldo) e só para a própria conta
CREATE OR REPLACE FUNCTION public.guard_client_redemption()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  IF public.is_direct_client_write() THEN
    RAISE EXCEPTION 'Faça o resgate pela loja.' USING ERRCODE = 'P0001';
  END IF;

  IF public.is_client_request() AND auth.uid() IS DISTINCT FROM NEW.user_id THEN
    RAISE EXCEPTION 'Você só pode resgatar para a sua própria conta.' USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_client_redemption_trigger ON public.store_redemptions;
CREATE TRIGGER guard_client_redemption_trigger
BEFORE INSERT ON public.store_redemptions
FOR EACH ROW EXECUTE FUNCTION public.guard_client_redemption();

DROP TRIGGER IF EXISTS guard_client_redemption_trigger ON public.referral_redemptions;
CREATE TRIGGER guard_client_redemption_trigger
BEFORE INSERT ON public.referral_redemptions
FOR EACH ROW EXECUTE FUNCTION public.guard_client_redemption();

-- A6. Indicações: quem valida (e libera os tickets) é o admin
CREATE OR REPLACE FUNCTION public.guard_client_referral()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  IF NOT public.is_client_request() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.is_valid := false;
  ELSIF NEW.is_valid IS DISTINCT FROM OLD.is_valid THEN
    RAISE EXCEPTION 'A indicação é validada pela barbearia.' USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_client_referral_trigger ON public.referral_history;
CREATE TRIGGER guard_client_referral_trigger
BEFORE INSERT OR UPDATE ON public.referral_history
FOR EACH ROW EXECUTE FUNCTION public.guard_client_referral();

-- A7. Função sem uso no app que permitia gastar o crédito de qualquer assinante
DO $$
BEGIN
  IF to_regprocedure('public.use_subscription_cut(uuid)') IS NOT NULL THEN
    REVOKE EXECUTE ON FUNCTION public.use_subscription_cut(uuid) FROM PUBLIC, anon, authenticated;
  END IF;
END $$;

-- ============================================================
-- B. Horários presos
-- ============================================================

-- Remove as reservas automáticas de uma data que nenhum agendamento ativo ocupa.
-- Bloqueios manuais, de dia inteiro e de horário especial não são tocados.
CREATE OR REPLACE FUNCTION public.release_unused_reservations(p_date date)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  DELETE FROM public.blocked_dates b
  WHERE b.blocked_date = p_date
    AND b.blocked_time IS NOT NULL
    AND b.reason IN ('Horário reservado', 'Agendamento confirmado automaticamente')
    AND NOT EXISTS (
      SELECT 1
      FROM public.appointments a
      WHERE a.appointment_date = p_date
        AND a.status <> 'cancelled'
        AND b.blocked_time >= a.appointment_time
        AND EXTRACT(EPOCH FROM (b.blocked_time - a.appointment_time)) / 60 <
            GREATEST(CEIL(public.get_appointment_block_duration(a.id, a.service_id, a.payment_method)::numeric / 30), 1) * 30
    );

  PERFORM public.sync_special_hours_date(p_date);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.release_unused_reservations(date) FROM PUBLIC, anon, authenticated;

-- Antes, a exclusão calculava a duração depois de os serviços extras já terem sido apagados
-- e só liberava o primeiro horário. Agora a liberação olha os agendamentos que restaram no dia.
CREATE OR REPLACE FUNCTION public.block_time_on_appointment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_slots integer;
  v_start integer;
  v_mins integer;
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW.appointment_date = OLD.appointment_date
     AND NEW.appointment_time = OLD.appointment_time
     AND NEW.service_id IS NOT DISTINCT FROM OLD.service_id
     AND (NEW.status = 'cancelled') = (OLD.status = 'cancelled') THEN
    RETURN NEW;
  END IF;

  IF TG_OP <> 'DELETE' AND NEW.status <> 'cancelled' THEN
    v_slots := GREATEST(CEIL(public.get_appointment_block_duration(NEW.id, NEW.service_id, NEW.payment_method)::numeric / 30), 1);
    v_start := EXTRACT(HOUR FROM NEW.appointment_time)::integer * 60 + EXTRACT(MINUTE FROM NEW.appointment_time)::integer;

    FOR i IN 0..(v_slots - 1) LOOP
      v_mins := v_start + i * 30;
      EXIT WHEN v_mins >= 1440;
      INSERT INTO public.blocked_dates (blocked_date, blocked_time, reason)
      VALUES (NEW.appointment_date, make_time(v_mins / 60, v_mins % 60, 0), 'Horário reservado')
      ON CONFLICT DO NOTHING;
    END LOOP;
  END IF;

  IF TG_OP <> 'INSERT' THEN
    -- Bloqueio antigo, gravado sem motivo, no início do próprio agendamento
    DELETE FROM public.blocked_dates b
    WHERE b.blocked_date = OLD.appointment_date
      AND b.blocked_time = OLD.appointment_time
      AND b.reason IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.appointments a
        WHERE a.appointment_date = OLD.appointment_date
          AND a.appointment_time = OLD.appointment_time
          AND a.status <> 'cancelled'
      );

    PERFORM public.release_unused_reservations(OLD.appointment_date);
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$function$;

-- Solta os horários que já estão presos de hoje em diante
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT DISTINCT blocked_date
    FROM public.blocked_dates
    WHERE blocked_date >= (timezone('America/Sao_Paulo', now()))::date
      AND blocked_time IS NOT NULL
      AND reason IN ('Horário reservado', 'Agendamento confirmado automaticamente')
  LOOP
    PERFORM public.release_unused_reservations(r.blocked_date);
  END LOOP;
END $$;
