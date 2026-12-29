import { supabase } from "@/integrations/supabase/client";
import { fetchAllRows } from "@/lib/fetchAllRows";

export interface ClientProfileRow {
  user_id: string;
  full_name: string | null;
  phone: string | null;
  created_at: string;
}

/** Loads every client profile. A single select would drop those beyond the API's 1000-row limit. */
export const fetchAllProfiles = (): Promise<ClientProfileRow[]> =>
  fetchAllRows((from, to) =>
    supabase
      .from("profiles")
      .select("user_id, full_name, phone, created_at")
      .order("user_id", { ascending: true })
      .range(from, to)
  );
