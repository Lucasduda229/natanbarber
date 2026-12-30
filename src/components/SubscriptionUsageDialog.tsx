import { format, parseISO } from "date-fns";
import { Eye } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { getAppointmentServiceIds, type SubscriptionUsageAppointment } from "@/lib/subscriptionUsage";

export interface UsageAppointment extends SubscriptionUsageAppointment {
  id: string;
  appointment_date: string;
  appointment_time: string;
  status: string;
  notes: string | null;
}

interface SubscriptionUsageDialogProps {
  clientName: string;
  cycleLabel: string;
  benefits: { service_id: string; service_name: string; quantity: number; used: number }[];
  /** Subscription bookings counted in the current cycle */
  appointments: UsageAppointment[];
  onClose: () => void;
}

const STATUS_LABELS: Record<string, string> = {
  pending: "Pendente",
  confirmed: "Confirmado",
  completed: "Concluído",
  no_show: "Falta",
};

/** Entries made with "Registrar Uso" have a made-up time: show when they were registered instead. */
const isManualUse = (appointment: UsageAppointment) =>
  Boolean(appointment.notes?.startsWith("Uso manual de assinatura"));

export const SubscriptionUsageDialog = ({
  clientName,
  cycleLabel,
  benefits,
  appointments,
  onClose,
}: SubscriptionUsageDialogProps) => {
  const sorted = [...appointments].sort((a, b) =>
    `${a.appointment_date} ${a.appointment_time}`.localeCompare(`${b.appointment_date} ${b.appointment_time}`)
  );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="w-[calc(100%-3rem)] max-w-sm max-h-[70vh] overflow-y-auto rounded-3xl sm:rounded-3xl p-5">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Eye className="w-4 h-4 text-primary" />
            Usos registrados
          </DialogTitle>
          <DialogDescription className="text-left text-xs">
            {clientName}
            <br />
            Ciclo: {cycleLabel}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {benefits.map((benefit) => {
            const uses = sorted.filter((a) => getAppointmentServiceIds(a).includes(benefit.service_id));
            return (
              <div key={benefit.service_id} className="space-y-2">
                <div className="flex items-center justify-between text-sm font-medium">
                  <span>{benefit.service_name}</span>
                  <span className={benefit.used >= benefit.quantity ? "text-destructive" : "text-primary"}>
                    {benefit.used}/{benefit.quantity}
                  </span>
                </div>
                {uses.length === 0 && (
                  <p className="text-xs text-muted-foreground">Nenhum uso neste ciclo.</p>
                )}
                {uses.map((use, index) => (
                  <div key={use.id} className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-border">
                    <div>
                      <p className="text-xs font-medium">
                        {index + 1}º uso: {format(parseISO(use.appointment_date), "dd/MM/yy")}
                        {!isManualUse(use) && ` às ${use.appointment_time.slice(0, 5)}`}
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        {isManualUse(use) ? "Pelo Admin" : "Agendado"} em{" "}
                        {format(new Date(use.created_at), "dd/MM, HH:mm")}
                      </p>
                    </div>
                    <Badge variant="outline" className="shrink-0 text-[10px]">
                      {STATUS_LABELS[use.status] ?? use.status}
                    </Badge>
                  </div>
                ))}
                {uses.length > benefit.quantity && (
                  <p className="text-xs text-destructive">
                    Há {uses.length} usos registrados, acima do limite de {benefit.quantity} do pacote.
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
};
