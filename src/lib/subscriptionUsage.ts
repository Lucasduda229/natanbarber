import { isSameWeek, parseISO } from "date-fns";

/** Columns needed to count the usage; only bookings made with the subscription may be loaded. */
export const SUBSCRIPTION_USAGE_COLUMNS =
  "id, user_id, appointment_date, appointment_time, status, service_id, created_at, notes, services:service_id (name), appointment_services (service_id, services (name))";

export interface SubscriptionUsageAppointment {
  service_id: string | null;
  created_at: string;
  appointment_services: { service_id: string | null }[] | null;
}

/** Services of an appointment. Older bookings repeat the main one among the additional ones: count it once. */
export const getAppointmentServiceIds = (
  appointment: Pick<SubscriptionUsageAppointment, "service_id" | "appointment_services">
): string[] => {
  const ids = [appointment.service_id, ...(appointment.appointment_services ?? []).map((s) => s.service_id)];
  return [...new Set(ids.filter((id): id is string => Boolean(id)))];
};

/** Moment the current cycle started counting: the last reset or, before it, the start date. */
export const getCycleStart = (sub: { usage_reset_date: string | null; subscription_start_date: string }): Date =>
  sub.usage_reset_date ? new Date(sub.usage_reset_date) : parseISO(sub.subscription_start_date);

export const isInCycle = (appointment: { created_at: string }, cycleStart: Date): boolean =>
  new Date(appointment.created_at) >= cycleStart;

/** Entries made with "Registrar Uso" have a made-up time. */
export const isManualUse = (appointment: { notes: string | null }): boolean =>
  Boolean(appointment.notes?.startsWith("Uso manual de assinatura"));

/**
 * Dates of the bookings, one per visit: 2 bookings on the same day use 2 weekly credits, while the services
 * registered together with "Registrar Uso" count as a single one.
 */
export const getBookingDates = (
  appointments: { appointment_date: string; created_at: string; notes: string | null }[]
): Date[] => {
  const manualBatches = new Set<string>();
  const dates: Date[] = [];

  for (const appointment of appointments) {
    if (isManualUse(appointment)) {
      const minute = Math.floor(new Date(appointment.created_at).getTime() / 60000);
      const batch = `${appointment.appointment_date}:${minute}`;
      if (manualBatches.has(batch)) continue;
      manualBatches.add(batch);
    }
    dates.push(parseISO(appointment.appointment_date));
  }

  return dates;
};

export const countBookingsInWeek = (bookingDates: Date[], date: Date): number =>
  bookingDates.filter((booked) => isSameWeek(date, booked, { weekStartsOn: 0 })).length;

/**
 * Times each service was used in the cycle. Shared by the admin panel and the client's booking page,
 * so that both always show the same numbers.
 */
export const countUsageByService = (
  appointments: SubscriptionUsageAppointment[],
  cycleStart: Date
): Record<string, number> => {
  const usage: Record<string, number> = {};

  for (const appointment of appointments) {
    if (!isInCycle(appointment, cycleStart)) continue;
    for (const id of getAppointmentServiceIds(appointment)) {
      usage[id] = (usage[id] || 0) + 1;
    }
  }

  return usage;
};

export const APPOINTMENT_STATUS_LABELS: Record<string, string> = {
  pending: "Pendente",
  confirmed: "Confirmado",
  completed: "Concluído",
  no_show: "Falta",
};
