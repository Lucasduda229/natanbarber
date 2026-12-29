import { supabase } from "@/integrations/supabase/client";

export interface ClientProfileRow {
  user_id: string;
  full_name: string | null;
  phone: string | null;
  created_at: string;
}

const PAGE_SIZE = 1000;

/**
 * Loads every client profile, page by page.
 *
 * The API returns at most 1000 rows per request, without raising an error. A single select
 * silently drops the remaining profiles, and their owners show up as "Cliente / Sem telefone".
 */
export async function fetchAllProfiles(): Promise<ClientProfileRow[]> {
  const all: ClientProfileRow[] = [];

  for (;;) {
    const { data, error } = await supabase
      .from("profiles")
      .select("user_id, full_name, phone, created_at")
      // Unique column: keeps pages stable, with no repeated or skipped rows
      .order("user_id", { ascending: true })
      .range(all.length, all.length + PAGE_SIZE - 1);

    if (error) throw error;
    if (!data || data.length === 0) return all;
    all.push(...data);
  }
}
