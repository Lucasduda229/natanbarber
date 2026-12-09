import { supabase } from "@/integrations/supabase/client";
import { addDays, format, getDay, parseISO, subDays } from "date-fns";

export interface SpecialHours {
  id: string;
  special_date: string; // yyyy-MM-dd
  start_time: string; // HH:mm:ss
  end_time: string; // HH:mm:ss
  note: string | null;
}

// Tabela nova; cast para não depender dos types gerados
const table = () => (supabase as any).from("special_hours");

const toMin = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
};
const fromMin = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}:00`;

/** Gera slots de 30 em 30 min entre início e fim (inclusive), no formato HH:mm:00 */
export const generateSlotTimes = (start: string, end: string): string[] => {
  const out: string[] = [];
  for (let m = toMin(start); m <= toMin(end); m += 30) out.push(fromMin(m));
  return out;
};

/** Horário que "vira a noite": fim igual ou antes do início (ex: 07:00 até 07:00 = 24h) */
export const isOvernight = (row: Pick<SpecialHours, "start_time" | "end_time">) =>
  toMin(row.end_time) <= toMin(row.start_time);

/** Slots que o horário especial gera no PRÓPRIO dia */
const ownDaySlots = (row: SpecialHours) =>
  isOvernight(row) ? generateSlotTimes(row.start_time, "23:30") : generateSlotTimes(row.start_time, row.end_time);

/** Slots que um horário overnight do dia anterior gera na madrugada seguinte (até o fim, exclusivo) */
const carrySlots = (prev: SpecialHours) => {
  const endMin = toMin(prev.end_time);
  return endMin <= 0 ? [] : generateSlotTimes("00:00", fromMin(endMin - 30));
};

/**
 * Horário especial efetivo de uma data:
 * - replace: slots que substituem o horário semanal (null = usa o semanal)
 * - extra: slots da madrugada vindos de um horário overnight do dia anterior (somam aos demais)
 */
export const getSpecialSlotsForDate = async (
  dateStr: string
): Promise<{ replace: string[] | null; extra: string[] }> => {
  const prevStr = format(subDays(parseISO(dateStr), 1), "yyyy-MM-dd");
  const { data, error } = await table().select("*").in("special_date", [dateStr, prevStr]);
  if (error) {
    throw error;
  }
  const rows = (data as SpecialHours[]) || [];
  const own = rows.find((r) => r.special_date === dateStr);
  const prev = rows.find((r) => r.special_date === prevStr);
  return {
    replace: own ? ownDaySlots(own) : null,
    extra: prev && isOvernight(prev) ? carrySlots(prev) : [],
  };
};

const isMissingRpcError = (err: any): boolean => {
  const code = String(err?.code || "");
  const msg = String(err?.message || "");
  return (
    code === "PGRST202" ||
    code === "42883" ||
    msg.includes("Could not find the function") ||
    msg.includes("does not exist")
  );
};

const addMinutes = (timeStr: string, minutes: number): string => {
  const total = toMin(timeStr) + minutes;
  return total >= 1440 ? "" : fromMin(total);
};

/**
 * Retorna os horários permitidos (respeitando special_hours e time_slots) e os bloqueios de uma data.
 */
export const getAllowedSlotTimesForDate = async (
  dateStr: string
): Promise<{
  fullDayBlocked: boolean;
  allowedTimes: Set<string>;
  blockedTimes: Set<string>;
}> => {
  const { data: blocks, error: blocksError } = await supabase
    .from("blocked_dates")
    .select("blocked_time")
    .eq("blocked_date", dateStr);

  if (blocksError) throw blocksError;

  const fullDayBlocked = (blocks || []).some((b) => !b.blocked_time);
  const blockedTimes = new Set(
    (blocks || [])
      .filter((b) => b.blocked_time)
      .map((b) => (b.blocked_time as string).slice(0, 8))
  );

  // Prefere fonte única no banco (get_effective_operating_slots)
  const { data: rpcSlots, error: rpcError } = await (supabase as any).rpc(
    "get_effective_operating_slots",
    { p_date: dateStr }
  );

  if (!rpcError && Array.isArray(rpcSlots)) {
    const allowedTimes = new Set(
      rpcSlots.map((r: { slot_time: string }) => String(r.slot_time).slice(0, 8))
    );
    return { fullDayBlocked, allowedTimes, blockedTimes };
  }

  if (rpcError && !isMissingRpcError(rpcError)) {
    throw rpcError;
  }

  // Fallback apenas enquanto a migração SQL não for aplicada
  const dayOfWeek = getDay(parseISO(dateStr));
  const [{ data: weeklySlots, error: slotsError }, special] = await Promise.all([
    supabase
      .from("time_slots")
      .select("slot_time, is_blocked")
      .eq("day_of_week", dayOfWeek)
      .eq("is_blocked", false)
      .order("slot_time"),
    getSpecialSlotsForDate(dateStr),
  ]);

  if (slotsError) throw slotsError;

  const effectiveSlots = applySpecialSlots(weeklySlots || [], special, dateStr);
  const allowedTimes = new Set(effectiveSlots.map((s) => s.slot_time.slice(0, 8)));

  return { fullDayBlocked, allowedTimes, blockedTimes };
};

/**
 * Busca os horários realmente disponíveis diretamente do banco via RPC get_available_slots.
 * Mantém fallback seguro caso a função SQL ainda não tenha sido aplicada.
 */
export const fetchAvailableSlotsFromServer = async (
  dateStr: string,
  durationMinutes: number
): Promise<{ id: string; slot_time: string; is_blocked: boolean }[]> => {
  const safeDuration = Math.max(durationMinutes || 0, 30);

  const { data: rpcData, error: rpcError } = await (supabase as any).rpc(
    "get_available_slots",
    { p_date: dateStr, p_duration_minutes: safeDuration }
  );

  if (!rpcError && Array.isArray(rpcData)) {
    return rpcData.map((row: { slot_time: string }) => {
      const normalized = String(row.slot_time).slice(0, 8);
      return {
        id: `rpc-${dateStr}-${normalized}`,
        slot_time: normalized,
        is_blocked: false,
      };
    });
  }

  if (rpcError && !isMissingRpcError(rpcError)) {
    throw rpcError;
  }

  // Fallback apenas enquanto a migração SQL não estiver aplicada
  const { fullDayBlocked, allowedTimes, blockedTimes } = await getAllowedSlotTimesForDate(dateStr);
  if (fullDayBlocked) return [];

  const requiredSlots = Math.ceil((durationMinutes || 0) / 30) || 1;
  const now = new Date();
  const isToday = dateStr === format(now, "yyyy-MM-dd");
  const currentTime = format(now, "HH:mm:ss");

  const sortedAllowed = Array.from(allowedTimes).sort();
  return sortedAllowed
    .filter((slotTime) => {
      if (blockedTimes.has(slotTime)) return false;
      if (isToday && slotTime <= currentTime) return false;

      for (let i = 1; i < requiredSlots; i++) {
        const nextSlot = addMinutes(slotTime, i * 30);
        if (!nextSlot || !allowedTimes.has(nextSlot) || blockedTimes.has(nextSlot)) {
          return false;
        }
        if (isToday && nextSlot <= currentTime) return false;
      }

      return true;
    })
    .map((slotTime) => ({
      id: `slot-${dateStr}-${slotTime}`,
      slot_time: slotTime,
      is_blocked: false,
    }));
};

/**
 * Valida se todos os slots exigidos para o atendimento estão dentro do expediente efetivo
 * (special_hours ou grade semanal) e livres de bloqueios.
 */
export const areAppointmentSlotsValid = async (
  dateStr: string,
  timesToCheck: string[]
): Promise<{ valid: boolean; reason?: string }> => {
  const { fullDayBlocked, allowedTimes, blockedTimes } = await getAllowedSlotTimesForDate(dateStr);

  if (fullDayBlocked) {
    return { valid: false, reason: "Este dia está bloqueado para agendamentos." };
  }

  for (const rawTime of timesToCheck) {
    const slotTime = rawTime.slice(0, 8);
    if (!allowedTimes.has(slotTime)) {
      return {
        valid: false,
        reason: "Horário fora do expediente configurado para esta data.",
      };
    }
    if (blockedTimes.has(slotTime)) {
      return {
        valid: false,
        reason: "Este horário já está reservado ou bloqueado.",
      };
    }
  }

  return { valid: true };
};

/** Combina slots semanais com o horário especial (mantém o formato de objeto do time_slots) */
export const applySpecialSlots = <T extends { slot_time: string }>(
  weekly: T[] | null | undefined,
  special: { replace: string[] | null; extra: string[] },
  dateStr: string
): T[] => {
  const make = (t: string) => ({ id: `special-${dateStr}-${t}`, slot_time: t, is_blocked: false } as unknown as T);
  const base: T[] = special.replace ? special.replace.map(make) : [...(weekly || [])];
  const existing = new Set(base.map((s) => s.slot_time.slice(0, 8)));
  for (const t of special.extra) if (!existing.has(t)) base.push(make(t));
  return base.sort((a, b) => a.slot_time.localeCompare(b.slot_time));
};

/** Datas futuras liberadas por horário especial (inclui a madrugada seguinte dos overnight) */
export const fetchUpcomingSpecialDates = async (fromDate: string): Promise<string[]> => {
  const prevStr = format(subDays(parseISO(fromDate), 1), "yyyy-MM-dd");
  const { data, error } = await table().select("special_date, start_time, end_time").gte("special_date", prevStr);
  if (error || !data) return [];
  const out = new Set<string>();
  for (const r of data as SpecialHours[]) {
    out.add(r.special_date);
    if (isOvernight(r) && toMin(r.end_time) > 0) out.add(format(addDays(parseISO(r.special_date), 1), "yyyy-MM-dd"));
  }
  return Array.from(out).filter((d) => d >= fromDate);
};

export interface CalendarConfig {
  openDays: number[];
  fullBlockedDates: string[];
  specialDates: string[];
}

export const DEFAULT_CALENDAR_CONFIG: CalendarConfig = {
  openDays: [1, 2, 3, 4, 5, 6],
  fullBlockedDates: [],
  specialDates: [],
};

/**
 * Carrega dias semanais abertos, datas com dia inteiro bloqueado e datas com horário especial.
 */
export const fetchCalendarConfig = async (fromDate?: string): Promise<CalendarConfig> => {
  const todayStr = fromDate || format(new Date(), "yyyy-MM-dd");

  const [{ data: slotDays, error: slotsErr }, { data: fullBlocks, error: blocksErr }, specialDates] =
    await Promise.all([
      supabase.from("time_slots").select("day_of_week").eq("is_blocked", false),
      supabase
        .from("blocked_dates")
        .select("blocked_date")
        .is("blocked_time", null)
        .gte("blocked_date", todayStr),
      fetchUpcomingSpecialDates(todayStr),
    ]);

  if (slotsErr) console.error("Error fetching open days:", slotsErr);
  if (blocksErr) console.error("Error fetching full blocked dates:", blocksErr);

  const parsedDays = slotDays
    ? Array.from(new Set(slotDays.map((r: { day_of_week: number }) => r.day_of_week)))
    : [];

  return {
    openDays: parsedDays.length > 0 ? parsedDays : DEFAULT_CALENDAR_CONFIG.openDays,
    fullBlockedDates: fullBlocks ? fullBlocks.map((b: { blocked_date: string }) => b.blocked_date) : [],
    specialDates,
  };
};

/**
 * Regra unificada para habilitar/desabilitar datas no calendário (/booking e /pedido).
 */
export const isCalendarDateDisabled = (
  date: Date,
  config: CalendarConfig,
  options?: { isSubscriber?: boolean }
): boolean => {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  if (date < today) return true;

  const dateStr = format(date, "yyyy-MM-dd");
  if (config.fullBlockedDates.includes(dateStr)) return true;

  const dayOfWeek = getDay(date);
  const hasSpecial = config.specialDates.includes(dateStr);
  if (!config.openDays.includes(dayOfWeek) && !hasSpecial) return true;

  if (options?.isSubscriber && dayOfWeek === 6) return true;

  return false;
};

/**
 * Escuta alterações em tempo real na agenda (blocked_dates, special_hours e time_slots).
 */
export const subscribeScheduleChanges = (onChange: () => void): (() => void) => {
  const channel = supabase
    .channel(`schedule-sync-${Math.random().toString(36).slice(2)}`)
    .on("postgres_changes", { event: "*", schema: "public", table: "blocked_dates" }, onChange)
    .on("postgres_changes", { event: "*", schema: "public", table: "special_hours" }, onChange)
    .on("postgres_changes", { event: "*", schema: "public", table: "time_slots" }, onChange)
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
};

export const listSpecialHours = async (fromDate: string): Promise<SpecialHours[]> => {
  const { data, error } = await table().select("*").gte("special_date", fromDate).order("special_date");
  if (error) throw error;
  return (data as SpecialHours[]) || [];
};

export const upsertSpecialHours = async (row: { special_date: string; start_time: string; end_time: string; note?: string | null }) => {
  const { error } = await table().upsert(row, { onConflict: "special_date" });
  if (error) throw error;
};

export const deleteSpecialHours = async (id: string) => {
  const { error } = await table().delete().eq("id", id);
  if (error) throw error;
};
