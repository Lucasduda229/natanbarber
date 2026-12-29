import { supabase } from "@/integrations/supabase/client";
import { fetchAllProfiles } from "@/lib/fetchAllProfiles";
import { fetchAllRows } from "@/lib/fetchAllRows";

interface ServicePrice {
  name: string;
  price: number;
}

/**
 * Appointments dated before `beforeDate` (and from `fromDate` on, when given), for the financial report.
 * The admin screen itself only keeps the most recent ones loaded.
 */
export const fetchReportAppointments = async (fromDate: string | null, beforeDate: string) => {
  const [rows, profiles] = await Promise.all([
    fetchAllRows((from, to) => {
      const query = supabase
        .from("appointments")
        .select(`
          id, user_id, appointment_date, appointment_time, status, payment_status, payment_method,
          notes, price, used_referral_redemption_id, used_store_redemption_id,
          services:service_id (name, price),
          appointment_services (price, services (name, price))
        `)
        .lt("appointment_date", beforeDate)
        .order("appointment_date", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to);
      return fromDate ? query.gte("appointment_date", fromDate) : query;
    }),
    fetchAllProfiles(),
  ]);

  const profilesById = new Map(profiles.map((p) => [p.user_id, p]));

  return rows.map(({ services, appointment_services, price, ...appointment }) => {
    // The price is frozen when the booking is made; older rows fall back to the current price
    const all = [{ price, services }, ...appointment_services] as { price: number | null; services: ServicePrice | null }[];
    const profile = profilesById.get(appointment.user_id);

    return {
      ...appointment,
      profiles: profile ? { full_name: profile.full_name, phone: profile.phone } : null,
      services: all.flatMap((item) =>
        item.services ? [{ name: item.services.name, price: Number(item.price ?? item.services.price ?? 0) }] : []
      ),
    };
  });
};
