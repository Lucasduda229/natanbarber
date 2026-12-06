import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

interface AppointmentData {
  service_id: string;
  additional_service_ids?: string[];
  appointment_date: string;
  appointment_time: string;
  notes?: string;
  payment_method?: string;
  check_availability?: boolean;
  enforce_operating_hours?: boolean;
  total_duration_minutes?: number;
}

const toMinutes = (t: string): number => {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};

const fromMinutes = (m: number): string =>
  `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}:00`;

const generateSlotTimes = (start: string, end: string): string[] => {
  const out: string[] = [];
  for (let m = toMinutes(start); m <= toMinutes(end); m += 30) {
    out.push(fromMinutes(m));
  }
  return out;
};

const getPreviousDateStr = (dateStr: string): string => {
  const d = new Date(`${dateStr}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
};

// Helper function to add minutes to a time string (HH:mm:ss)
const addMinutesToTime = (timeStr: string, minutes: number): string => {
  const [hours, mins] = timeStr.split(':').map(Number);
  const totalMinutes = hours * 60 + mins + minutes;
  const newHours = Math.floor(totalMinutes / 60) % 24;
  const newMins = totalMinutes % 60;
  return `${String(newHours).padStart(2, '0')}:${String(newMins).padStart(2, '0')}:00`;
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const { name, phone, appointment } = await req.json() as {
      name: string;
      phone: string;
      appointment?: AppointmentData;
    };

    if (!name || !phone) {
      return new Response(
        JSON.stringify({ error: "Nome e telefone são obrigatórios" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Clean phone number - keep only digits
    const cleanPhone = phone.replace(/\D/g, "");
    
    const supabaseAdmin = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
      { auth: { autoRefreshToken: false, persistSession: false } }
    );

    let userId: string;
    let isNewCustomer = false;

    // Check if a profile with this phone already exists (prefer exact name match when sharing phone)
    const { data: existingProfiles } = await supabaseAdmin
      .from("profiles")
      .select("user_id, full_name, created_at")
      .eq("phone", cleanPhone)
      .order("created_at", { ascending: true });
    const normalizedInputName = name.trim().toLowerCase();
    const exactNameMatch = existingProfiles?.find(
      (p) => (p.full_name || "").trim().toLowerCase() === normalizedInputName
    );
    const existingProfile = exactNameMatch || (existingProfiles && existingProfiles.length > 0 ? existingProfiles[0] : null);

    if (existingProfile) {
      userId = existingProfile.user_id;
      console.log("Found existing customer with phone:", cleanPhone);

      // Only fill full_name if empty — avoids overwriting another person's name when sharing a family WhatsApp
      if (!existingProfile.full_name?.trim()) {
        await supabaseAdmin
          .from("profiles")
          .update({ full_name: name })
          .eq("user_id", userId);
      }
    } else {
      // Create a new user with generated email
      const generatedEmail = `guest_${cleanPhone}@natanbarbershop.local`;
      const generatedPassword = `guest_${cleanPhone}_${Date.now()}`;

      const { data: newUser, error: createError } = await supabaseAdmin.auth.admin.createUser({
        email: generatedEmail,
        password: generatedPassword,
        email_confirm: true,
        user_metadata: {
          full_name: name,
          phone: cleanPhone,
          is_guest: true
        }
      });

      if (createError) {
        // Fallback: email already exists in auth — find existing user and reuse
        const msg = (createError.message || "").toLowerCase();
        if (msg.includes("already") || msg.includes("registered") || msg.includes("exists")) {
          const { data: list } = await supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 200 });
          const found = list?.users?.find((u) => u.email === generatedEmail);
          if (found) {
            userId = found.id;
            await supabaseAdmin
              .from("profiles")
              .upsert({ user_id: userId, full_name: name, phone: cleanPhone }, { onConflict: "user_id" });
          } else {
            console.error("User exists but not found in listUsers");
            return new Response(
              JSON.stringify({ error: "Erro ao localizar cliente existente" }),
              { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
            );
          }
        } else {
          console.error("Error creating user:", createError);
          return new Response(
            JSON.stringify({ error: "Erro ao criar conta: " + createError.message }),
            { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
      } else {
        userId = newUser.user.id;
      }
      isNewCustomer = true;

      // Create/ensure profile for the user
      const { error: profileError } = await supabaseAdmin
        .from("profiles")
        .upsert({
          user_id: userId,
          full_name: name,
          phone: cleanPhone
        }, { onConflict: "user_id" });

      if (profileError) {
        console.error("Error upserting profile:", profileError);
      }

      // Assign user role (ignore conflict)
      await supabaseAdmin
        .from("user_roles")
        .upsert({
          user_id: userId,
          role: "user"
        }, { onConflict: "user_id,role" });

      console.log("Created new guest customer:", userId);
    }

    // If appointment data is provided, create the appointment
    let appointmentResult = null;
    if (appointment) {
      // Check availability if requested - now checking all required slots based on duration
      if (appointment.check_availability) {
        // Calculate required slots based on total duration (default 30 min if not provided)
        const totalDuration = appointment.total_duration_minutes || 30;
        const requiredSlots = Math.ceil(totalDuration / 30);
        
        // Generate all time slots that will be occupied
        const startMins = toMinutes(appointment.appointment_time);
        const timesToCheck: string[] = [];
        for (let i = 0; i < requiredSlots; i++) {
          if (startMins + i * 30 >= 1440) {
            return new Response(
              JSON.stringify({
                success: false,
                error: "Horário ultrapassa o limite do expediente deste dia!"
              }),
              { headers: { ...corsHeaders, "Content-Type": "application/json" } }
            );
          }
          timesToCheck.push(addMinutesToTime(appointment.appointment_time, i * 30));
        }

        // Enforce special_hours / weekly time_slots for customer bookings
        if (appointment.enforce_operating_hours) {
          const prevDateStr = getPreviousDateStr(appointment.appointment_date);
          const dayOfWeek = new Date(`${appointment.appointment_date}T12:00:00Z`).getUTCDay();

          const [{ data: specialRows, error: specialErr }, { data: weeklySlots, error: weeklyErr }] = await Promise.all([
            supabaseAdmin
              .from("special_hours")
              .select("special_date, start_time, end_time")
              .in("special_date", [appointment.appointment_date, prevDateStr]),
            supabaseAdmin
              .from("time_slots")
              .select("slot_time")
              .eq("day_of_week", dayOfWeek)
              .eq("is_blocked", false),
          ]);

          if (specialErr || weeklyErr) {
            console.error("Error validating operating hours:", specialErr || weeklyErr);
            return new Response(
              JSON.stringify({ success: false, error: "Erro ao validar horário de funcionamento." }),
              { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
            );
          }

          const own = (specialRows || []).find((r: any) => r.special_date === appointment.appointment_date);
          const prev = (specialRows || []).find((r: any) => r.special_date === prevDateStr);

          const allowedSet = new Set<string>();
          if (own) {
            const ownOvernight = toMinutes(own.end_time) <= toMinutes(own.start_time);
            const ownSlots = ownOvernight
              ? generateSlotTimes(own.start_time, "23:30")
              : generateSlotTimes(own.start_time, own.end_time);
            ownSlots.forEach((s) => allowedSet.add(s));
          } else {
            (weeklySlots || []).forEach((s: any) => allowedSet.add(String(s.slot_time).slice(0, 8)));
          }

          if (prev && toMinutes(prev.end_time) <= toMinutes(prev.start_time)) {
            const prevEndMin = toMinutes(prev.end_time);
            if (prevEndMin > 0) {
              generateSlotTimes("00:00", fromMinutes(prevEndMin - 30)).forEach((s) => allowedSet.add(s));
            }
          }

          const outsideHours = timesToCheck.some((t) => !allowedSet.has(t.slice(0, 8)));
          if (outsideHours) {
            return new Response(
              JSON.stringify({
                success: false,
                error: "Horário fora do expediente configurado para esta data!"
              }),
              { headers: { ...corsHeaders, "Content-Type": "application/json" } }
            );
          }
        }

        // Check full-day block or specific blocked slots
        const { data: dayBlocks } = await supabaseAdmin
          .from("blocked_dates")
          .select("blocked_time")
          .eq("blocked_date", appointment.appointment_date);

        const isFullDayBlocked = (dayBlocks || []).some((b: any) => !b.blocked_time);
        if (isFullDayBlocked) {
          return new Response(
            JSON.stringify({
              success: false,
              error: "Este dia está bloqueado para agendamentos!"
            }),
            { headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }

        const blockedSet = new Set(
          (dayBlocks || []).filter((b: any) => b.blocked_time).map((b: any) => String(b.blocked_time).slice(0, 8))
        );
        if (timesToCheck.some((t) => blockedSet.has(t.slice(0, 8)))) {
          return new Response(
            JSON.stringify({ 
              success: false, 
              error: "Este horário está bloqueado e não pode ser agendado!" 
            }),
            { headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
        
        // Check if any of the required time slots are already booked by appointments
        const { data: existingAppointments } = await supabaseAdmin
          .from("appointments")
          .select("id, appointment_time")
          .eq("appointment_date", appointment.appointment_date)
          .in("appointment_time", timesToCheck)
          .neq("status", "cancelled");

        if (existingAppointments && existingAppointments.length > 0) {
          return new Response(
            JSON.stringify({ 
              success: false, 
              error: requiredSlots > 1 
                ? "Um ou mais horários necessários já estão ocupados!" 
                : "Este horário já está ocupado!" 
            }),
            { headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
      }

      const { data: newAppointment, error: appointmentError } = await supabaseAdmin
        .from("appointments")
        .insert({
          user_id: userId,
          service_id: appointment.service_id,
          appointment_date: appointment.appointment_date,
          appointment_time: appointment.appointment_time,
          status: "pending",
          payment_status: "pending",
          payment_method: appointment.payment_method || null,
          notes: appointment.notes || null,
        })
        .select()
        .single();

      if (appointmentError) {
        console.error("Error creating appointment:", appointmentError);
        return new Response(
          JSON.stringify({ success: false, error: "Erro ao criar agendamento: " + appointmentError.message }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      appointmentResult = newAppointment;

      // Insert additional services if provided
      if (appointment.additional_service_ids && appointment.additional_service_ids.length > 0) {
        const additionalServices = appointment.additional_service_ids.map(serviceId => ({
          appointment_id: newAppointment.id,
          service_id: serviceId,
        }));

        const { error: additionalError } = await supabaseAdmin
          .from("appointment_services")
          .insert(additionalServices);

        if (additionalError) {
          console.error("Error inserting additional services:", additionalError);
        }
      }

      console.log("Created appointment:", newAppointment.id);
    }

    return new Response(
      JSON.stringify({ 
        success: true,
        user_id: userId, 
        is_new: isNewCustomer,
        appointment: appointmentResult,
        message: isNewCustomer ? "Nova conta criada com sucesso" : "Cliente existente encontrado"
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );

  } catch (error: unknown) {
    console.error("Unexpected error:", error);
    const errorMessage = error instanceof Error ? error.message : "Erro desconhecido";
    return new Response(
      JSON.stringify({ error: "Erro inesperado: " + errorMessage }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
