import { format, parseISO } from "date-fns";
import { FileText } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { APPOINTMENT_STATUS_LABELS, isManualUse } from "@/lib/subscriptionUsage";
import type { UsageAppointment } from "./SubscriptionUsageDialog";

interface SubscriptionHistoryDialogProps {
  clientName: string;
  /** Every subscription booking of the client, from all cycles */
  appointments: UsageAppointment[];
  onClose: () => void;
}

const getServiceNames = (appointment: UsageAppointment): string => {
  const names = [appointment.services?.name, ...(appointment.appointment_services ?? []).map((s) => s.services?.name)];
  return [...new Set(names.filter(Boolean))].join(" + ") || "Serviço";
};

export const SubscriptionHistoryDialog = ({ clientName, appointments, onClose }: SubscriptionHistoryDialogProps) => {
  const newestFirst = [...appointments].sort((a, b) =>
    `${b.appointment_date} ${b.appointment_time}`.localeCompare(`${a.appointment_date} ${a.appointment_time}`)
  );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <FileText className="w-4 h-4 text-primary" />
            Histórico da assinatura
          </DialogTitle>
          <DialogDescription className="text-left text-xs">
            {clientName}
            <br />
            {newestFirst.length} {newestFirst.length === 1 ? "registro" : "registros"}, do mais recente ao mais antigo
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          {newestFirst.length === 0 && (
            <p className="text-sm text-muted-foreground text-center py-4">Nenhum agendamento pela assinatura.</p>
          )}
          {newestFirst.map((appointment) => (
            <div key={appointment.id} className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-border">
              <div className="min-w-0">
                <p className="text-xs font-medium">{getServiceNames(appointment)}</p>
                <p className="text-[11px] text-muted-foreground">
                  {format(parseISO(appointment.appointment_date), "dd/MM/yy")}
                  {isManualUse(appointment) ? " • Pelo Admin" : ` às ${appointment.appointment_time.slice(0, 5)}`}
                </p>
              </div>
              <Badge variant="outline" className="shrink-0 text-[10px]">
                {APPOINTMENT_STATUS_LABELS[appointment.status] ?? appointment.status}
              </Badge>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
};
