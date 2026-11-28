export interface AppointmentClientSource {
  notes?: string | null;
  profiles?: {
    full_name?: string | null;
    phone?: string | null;
  } | null;
  profile?: {
    full_name?: string | null;
    phone?: string | null;
  } | null;
}

/**
 * Extracts individual client name and phone from manual, site order, or AI-generated notes.
 */
export function extractClientInfoFromNotes(notes: string | null | undefined): {
  name: string | null;
  phone: string | null;
} {
  if (!notes) return { name: null, phone: null };

  // Pattern 1: "Cliente: Nome do Cliente | Tel: 123456789 | observações"
  const legacyClientMatch = notes.match(/^Cliente:\s*([^|\r\n]+)/i);
  // Pattern 2: "Agendamento Manual - Nome - Tel: 123456789" or "Pedido via Site - Nome - Tel: 123456789"
  const structuredMatch = notes.match(
    /^(?:Agendamento Manual|Pedido via Site)\s*-\s*([^\r\n]+?)(?:\s+-\s+Tel:\s*([^\r\n|]+))?(?:\r?\n|$)/i
  );
  const phoneMatch = notes.match(/Tel:\s*([^|\r\n]+)/i);

  return {
    name: (legacyClientMatch?.[1] || structuredMatch?.[1])?.trim() || null,
    phone: (structuredMatch?.[2] || phoneMatch?.[1])?.trim() || null,
  };
}

/**
 * Resolves the display name and phone for an appointment, prioritizing per-appointment notes over the shared profile.
 */
export function getAppointmentClientInfo(appointment: AppointmentClientSource): {
  name: string;
  phone: string;
} {
  const notesInfo = extractClientInfoFromNotes(appointment.notes);
  const profile = appointment.profiles ?? appointment.profile ?? null;

  return {
    name: notesInfo.name || profile?.full_name || "Cliente",
    phone: notesInfo.phone || profile?.phone || "Sem telefone",
  };
}

/**
 * Returns true when notes specify a distinct client name from the linked profile (e.g. family members sharing a WhatsApp number).
 */
export function isDifferentManualGuest(
  notes: string | null | undefined,
  profileName: string | null | undefined
): boolean {
  const notesName = extractClientInfoFromNotes(notes).name;
  if (!notesName || !profileName?.trim()) return false;
  return notesName.trim().toLowerCase() !== profileName.trim().toLowerCase();
}

/**
 * Updates or inserts the client name in an appointment's notes while preserving service/fee lines.
 */
export function replaceClientNameInNotes(
  notes: string | null | undefined,
  newName: string,
  fallbackPhone?: string | null
): string {
  const trimmedName = newName.trim();
  const cleanPhone =
    fallbackPhone && fallbackPhone !== "Sem telefone" ? fallbackPhone.trim() : "";

  if (!notes || !notes.trim()) {
    return `Agendamento Manual - ${trimmedName}${cleanPhone ? ` - Tel: ${cleanPhone}` : ""}`;
  }

  if (/^Cliente:\s*[^|\r\n]+/i.test(notes)) {
    return notes.replace(/^Cliente:\s*[^|\r\n]+/i, `Cliente: ${trimmedName}`);
  }

  if (/^(?:Agendamento Manual|Pedido via Site)\s*-\s*[^\r\n]+/i.test(notes)) {
    return notes.replace(
      /^((?:Agendamento Manual|Pedido via Site)\s*-\s*)([^\r\n]+?)(\s+-\s+Tel:\s*[^\r\n|]+)?(\r?\n|$)/i,
      (_match, prefix, _oldName, telPart, lineEnd) =>
        `${prefix}${trimmedName}${telPart || ""}${lineEnd}`
    );
  }

  const header = `Agendamento Manual - ${trimmedName}${cleanPhone ? ` - Tel: ${cleanPhone}` : ""}`;
  return `${header}\n${notes}`;
}
