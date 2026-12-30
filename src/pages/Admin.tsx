import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { cn } from "@/lib/utils";
import { useNavigate } from "react-router-dom";
import { format, parseISO, subDays, subMonths, subYears, startOfWeek, startOfMonth, startOfYear, isAfter, addMonths, setDate, isBefore, isEqual, getDaysInMonth } from "date-fns";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { ptBR } from "date-fns/locale";
import { Menu, Calendar as CalendarIcon, Clock, Scissors, ChevronLeft, Check, X, Lock, Unlock, Users, Settings, BarChart3, RotateCcw, RefreshCw, MessageCircle, Image, History, UserCheck, Trophy, Download, CreditCard, Banknote, Filter, Crown, Trash2, Pencil, Save, XCircle, Bell, BellOff, CheckCircle, Search, Store, Gift, ShoppingBag, Sparkles } from "lucide-react";
import { checkServerVersion, forceAppUpdate } from "@/utils/pwaUpdate";
import { playNotificationSound } from "@/utils/notificationSound";
import { gsap } from "gsap";
import AnimatedBackground from "@/components/AnimatedBackground";
import AdminStatusToggle from "@/components/AdminStatusToggle";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Sheet, SheetContent, SheetTrigger, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import logoImage from "@/assets/logo-barbershop.png";
import pixIcon from "@/assets/pix-icon.png";
import whatsappIcon from "@/assets/whatsapp-icon.svg";
import { AIAssistantPanel } from "@/components/AIAssistantPanel";
import { GalleryManager } from "@/components/GalleryManager";
import { WhatsAppButton } from "@/components/WhatsAppButton";
import { CustomerHistory } from "@/components/CustomerHistory";
import { ClientsList } from "@/components/ClientsList";
import { NotificationsDropdown } from "@/components/NotificationsDropdown";
import { getConfirmationMessage, getCancellationMessage, openWhatsApp } from "@/lib/whatsapp";
import RewardsManager from "@/components/RewardsManager";
import { ServicesManager } from "@/components/ServicesManager";
import VIPPackagesManager from "@/components/VIPPackagesManager";
import OperatingHoursEditor from "@/components/OperatingHoursEditor";
import FinancialReport from "@/components/FinancialReport";
import { fetchAllRows } from "@/lib/fetchAllRows";
import { fetchReportAppointments } from "@/lib/reportAppointments";
import { getTotalAfterReward } from "@/lib/rewardDiscount";
import { getBookingDates, getCycleStart, isInCycle } from "@/lib/subscriptionUsage";
import DataManager from "@/components/DataManager";
import RemindersManager from "@/components/RemindersManager";
import { Input } from "@/components/ui/input";
import { usePushNotifications } from "@/hooks/usePushNotifications";
import { useWebPush } from "@/hooks/useWebPush";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SubscribersHistory } from "@/components/SubscribersHistory";
import ReferralsTab from "@/components/admin/ReferralsTab";
import ReferralRedemptionsManager from "@/components/admin/ReferralRedemptionsManager";
import { StoreManager } from "@/components/admin/StoreManager";
import { useExtraFee, isExtraFeeApplicable, ExtraFeeConfig } from "@/hooks/useExtraFee";
import {
  getAppointmentClientInfo,
  isDifferentManualGuest,
  replaceClientNameInNotes,
} from "@/lib/clientInfo";

interface AppointmentService {
  name: string;
  price: number;
}

interface PendingCatalogSync {
  appointmentId: string;
  newPrimaryPrice?: number;
  serviceUpdates: { id: string; price: number }[];
  catalogServicesTotal: number;
}

interface Appointment {
  id: string;
  user_id: string;
  appointment_date: string;
  appointment_time: string;
  status: string;
  payment_status: string;
  payment_method: string | null;
  notes: string | null;
  updated_at?: string;
  used_referral_redemption_id?: string | null;
  used_store_redemption_id?: string | null;
  pendingCatalogSync?: PendingCatalogSync | null;
  profiles: {
    full_name: string | null;
    phone: string | null;
  } | null;
  services: AppointmentService[];
}

interface ActiveSubscription {
  user_id: string;
  package_name: string | null;
  monthly_cuts_limit: number;
  cuts_used_this_month: number;
  is_active: boolean;
}

interface BlockedDate {
  id: string;
  blocked_date: string;
  blocked_time: string | null;
  reason: string | null;
}

interface RevenueAdjustment {
  id: string;
  appointment_id: string;
  original_value: number;
  adjusted_value: number;
  adjustment_reason: string | null;
}

interface PackagePayment {
  id: string;
  user_id: string;
  package_id: string | null;
  package_name: string;
  amount: number;
  payment_date: string;
  payment_method: string | null;
  notes: string | null;
  created_at: string;
  profiles?: {
    full_name: string | null;
  } | null;
}

const statusColors: Record<string, string> = {
  pending: "bg-yellow-500/20 text-yellow-500 border-yellow-500/30",
  confirmed: "bg-blue-500/20 text-blue-500 border-blue-500/30",
  completed: "bg-green-500/20 text-green-500 border-green-500/30",
  cancelled: "bg-red-500/20 text-red-500 border-red-500/30",
  no_show: "bg-orange-500/20 text-orange-500 border-orange-500/30",
};

const statusLabels: Record<string, string> = {
  pending: "Pendente",
  confirmed: "Confirmado",
  completed: "Concluído",
  cancelled: "Cancelado",
  no_show: "Falta",
};

// Helper function to get client display info - prioritizes per-appointment notes over shared profile
const getClientDisplayInfo = (appointment: Appointment): { name: string; phone: string } => {
  return getAppointmentClientInfo(appointment);
};

// Helper functions for services array
const getServicesNames = (services: AppointmentService[]): string => {
  if (!services || services.length === 0) return "Serviço";
  return services.map(s => s.name).join(", ");
};

let cachedExtraFeeConfig: ExtraFeeConfig = {
  enabled: false,
  name: "Taxa adicional",
  amount: 5,
  days: [0, 1, 2, 3, 4, 5, 6],
};

// Helper function to detect night surcharge from appointment notes OR time (19h+)
const getNightSurcharge = (
  notes: string | null,
  time?: string | null,
  defaultAmount: number = 5
): number => {
  if (notes) {
    // 1. Tenta extrair o valor real salvo na nota: "Adicional noturno (18h+): +R$X,XX"
    const m = notes.match(/Adicional noturno[^:]*:\s*\+R\$\s?(\d+(?:[.,]\d{1,2})?)/i);
    if (m) return parseFloat(m[1].replace(",", ".")) || 0;
    if (notes.includes("Adicional noturno")) return defaultAmount;
  }

  // 2. Fallback por horário: se o agendamento foi marcado para 19h ou depois
  if (time) {
    const hour = parseInt(time.split(":")[0], 10);
    if (!isNaN(hour) && hour >= 19) {
      return defaultAmount;
    }
  }

  return 0;
};

// Helper to detect configurable extra fee saved in notes or based on day of week
const getExtraFeeFromNotes = (
  notes: string | null,
  date?: string | null,
  isNight: boolean = false,
  extraFeeConfig?: ExtraFeeConfig | null
): number => {
  if (notes) {
    const m = notes.match(/Taxa adicional \([^)]+\): \+R\$\s?(\d+(?:[.,]\d{1,2})?)/i);
    if (m) return parseFloat(m[1].replace(",", ".")) || 0;
  }

  const cfg = extraFeeConfig || cachedExtraFeeConfig;
  // Se não for horário noturno (evita taxa dupla) e a taxa adicional estiver ativa para a data
  if (!isNight && date && cfg?.enabled && cfg.amount > 0) {
    if (isExtraFeeApplicable(cfg, date)) {
      return cfg.amount;
    }
  }

  return 0;
};

const getExtrasTotal = (
  notes: string | null,
  time?: string | null,
  date?: string | null,
  extraFeeConfig?: ExtraFeeConfig | null
): number => {
  const cfg = extraFeeConfig || cachedExtraFeeConfig;
  const defaultNightAmount = (cfg?.enabled && cfg.amount > 0) ? cfg.amount : 5;
  const night = getNightSurcharge(notes, time, defaultNightAmount);
  const extra = getExtraFeeFromNotes(notes, date, night > 0, cfg);
  return night + extra;
};

const getServicesTotal = (
  services: AppointmentService[],
  notes?: string | null,
  isReward?: boolean,
  time?: string | null,
  date?: string | null,
  extraFeeConfig?: ExtraFeeConfig | null
): number => {
  const extras = getExtrasTotal(notes ?? null, time ?? null, date ?? null, extraFeeConfig);
  const baseTotal = (!services || services.length === 0)
    ? extras
    : services.reduce((sum, s) => sum + (s.price || 0), 0) + extras;

  if (isReward && notes) {
    // If it's a coupon discount (not a free service), apply the discount from notes
    const couponMatch = notes.match(/Cupom:.*?\(-R\$(\d+(?:\.\d+)?)\)/);
    if (couponMatch) {
      const discountAmount = parseFloat(couponMatch[1]);
      return Math.max(0, baseTotal - discountAmount);
    }
    // It's a free service reward (Prêmio:), return 0
    if (notes.includes('Prêmio:')) return 0;
  }
  
  if (isReward && !notes) return 0;
  
  return baseTotal;
};

type RevenueAppointment = Pick<
  Appointment,
  | "services"
  | "payment_method"
  | "notes"
  | "appointment_time"
  | "appointment_date"
  | "used_referral_redemption_id"
  | "used_store_redemption_id"
>;

// Amount charged for an appointment: R$ 0 for subscriptions, otherwise services + fees - coupon/reward
const getAppointmentRevenue = (appointment: RevenueAppointment): number => {
  if (appointment.payment_method === 'subscription') return 0;
  const usedReward = appointment.used_referral_redemption_id || appointment.used_store_redemption_id;
  return getTotalAfterReward(
    appointment.services || [],
    getExtrasTotal(appointment.notes, appointment.appointment_time, appointment.appointment_date),
    usedReward ? appointment.notes : null
  );
};

// The admin screen keeps this many days of past appointments loaded
const RECENT_DAYS = 30;
const getRecentCutoff = () => format(subDays(new Date(), RECENT_DAYS), "yyyy-MM-dd");

// Bookings made by the team or on the public order page have no "subscription" option to choose
const isBookingWithoutSubscriptionOption = (notes: string | null): boolean =>
  /^(Agendamento Manual|Pedido via Site)\b/i.test(notes ?? "");

// Helper function to get payment method display info
const getPaymentMethodInfo = (method: string | null): { label: string; icon: "pix" | "cash" | "card" | "reception"; color: string } => {
  switch (method) {
    case "pix":
      return { label: "PIX", icon: "pix", color: "text-[#00D4AA] bg-[#00D4AA]/10 border-[#00D4AA]/30" };
    case "dinheiro":
      return { label: "Dinheiro", icon: "cash", color: "text-green-500 bg-green-500/10 border-green-500/30" };
    case "cartao":
      return { label: "Cartão", icon: "card", color: "text-blue-500 bg-blue-500/10 border-blue-500/30" };
    case "reception":
      return { label: "Recepção", icon: "reception", color: "text-amber-500 bg-amber-500/10 border-amber-500/30" };
    case "subscription":
      return { label: "Assinatura", icon: "card", color: "text-amber-500 bg-amber-500/10 border-amber-500/30" };
    default:
      return { label: "PIX", icon: "pix", color: "text-[#00D4AA] bg-[#00D4AA]/10 border-[#00D4AA]/30" };
  }
};

// playNotificationSound imported from @/utils/notificationSound (shared, mobile-compatible)


const Admin = () => {
  const navigate = useNavigate();
  const { isAdmin, loading: authLoading } = useAuth();
  const { isEnabled: pushEnabled, isSupported: pushSupported, requestPermission, notifyNewAppointment } = usePushNotifications();
  const { isSupported: webPushSupported, isSubscribed: webPushSubscribed, isLoading: webPushLoading, toggleSubscription: toggleWebPush } = useWebPush();
  const { config: extraFeeConfig } = useExtraFee();
  useEffect(() => {
    if (extraFeeConfig) {
      cachedExtraFeeConfig = extraFeeConfig;
    }
  }, [extraFeeConfig]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [blockedDates, setBlockedDates] = useState<BlockedDate[]>([]);
  const [activeSubscriptions, setActiveSubscriptions] = useState<ActiveSubscription[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [filterDate, setFilterDate] = useState<string>("");
  const [stats, setStats] = useState({ today: 0, pending: 0, confirmed: 0, revenue: 0 });
  const [lastUpdate, setLastUpdate] = useState<Date>(new Date());
  const [isConnected, setIsConnected] = useState(true);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [blockDateInput, setBlockDateInput] = useState<string>("");
  const [blockTimeInput, setBlockTimeInput] = useState<string>("");
  const [statsPeriod, setStatsPeriod] = useState<string>("7days");
  const [statsCustomStartDate, setStatsCustomStartDate] = useState<Date | undefined>(undefined);
  const [statsCustomEndDate, setStatsCustomEndDate] = useState<Date | undefined>(undefined);
  const [reportStartDate, setReportStartDate] = useState<Date | undefined>(subDays(new Date(), 29));
  const [reportEndDate, setReportEndDate] = useState<Date | undefined>(new Date());
  const [olderReportAppointments, setOlderReportAppointments] = useState<Appointment[]>([]);
  const [loadingReport, setLoadingReport] = useState(false);
  const [revenueAdjustments, setRevenueAdjustments] = useState<RevenueAdjustment[]>([]);
  const [editingAppointmentId, setEditingAppointmentId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState<string>("");
  const [cashClosingDay, setCashClosingDay] = useState<number>(15);
  const [editingClosingDay, setEditingClosingDay] = useState<boolean>(false);
  const [closingDayInput, setClosingDayInput] = useState<string>("15");
  const [packagePayments, setPackagePayments] = useState<PackagePayment[]>([]);
  const [clientSearch, setClientSearch] = useState<string>("");
  const [completedFilter, setCompletedFilter] = useState<string>("all");
  const [completedDateFilter, setCompletedDateFilter] = useState<string>("today");
  const [completedCustomDate, setCompletedCustomDate] = useState<Date | undefined>(undefined);
  const [completedCustomMonth, setCompletedCustomMonth] = useState<string>("");
  const [completedShowCount, setCompletedShowCount] = useState(10);
  const [completedSearchTerm, setCompletedSearchTerm] = useState("");
  const [completionDialogOpen, setCompletionDialogOpen] = useState(false);
  const [completionAppointmentId, setCompletionAppointmentId] = useState<string | null>(null);
  const [selectedCompletedAppointment, setSelectedCompletedAppointment] = useState<Appointment | null>(null);
  const [renamingAppointment, setRenamingAppointment] = useState<Appointment | null>(null);
  const [renameClientName, setRenameClientName] = useState<string>("");
  const [savingClientName, setSavingClientName] = useState(false);
  const [appointmentToCancel, setAppointmentToCancel] = useState<Appointment | null>(null);
  const [activeTab, setActiveTab] = useState<string>(() => {
    return localStorage.getItem("adminActiveTab") || "appointments";
  });

  useEffect(() => {
    localStorage.setItem("adminActiveTab", activeTab);
  }, [activeTab]);

  const [checkingPWA, setCheckingPWA] = useState(false);

  const handleUpdatePWA = async () => {
    setCheckingPWA(true);
    toast.loading("Verificando se há nova versão do aplicativo...", { id: "check-pwa" });
    try {
      const { hasUpdate } = await checkServerVersion();
      if (hasUpdate) {
        toast.success("Nova versão encontrada! Atualizando aplicativo...", { id: "check-pwa" });
        await forceAppUpdate();
      } else {
        toast.success("Você já está na versão mais recente!", {
          id: "check-pwa",
          description: "Deseja forçar recarregamento e limpeza de cache mesmo assim?",
          action: {
            label: "Recarregar",
            onClick: () => forceAppUpdate(),
          },
        });
        setCheckingPWA(false);
      }
    } catch {
      toast.error("Erro ao verificar atualizações. Forçando reload...", { id: "check-pwa" });
      await forceAppUpdate();
    }
  };

  const appointmentsRef = useRef<Appointment[]>([]);
  const autoSyncedPriceIdsRef = useRef<Map<string, number>>(new Map());
  useEffect(() => {
    appointmentsRef.current = appointments;
  }, [appointments]);

  // Helper function to check if user has active subscription
  const getUserSubscription = (userId: string): ActiveSubscription | null => {
    return activeSubscriptions.find(s => s.user_id === userId && s.is_active) || null;
  };

  // Avoid applying a subscriber's plan to a different person booked manually with the same phone
  const getEffectiveSubscription = (appointment: Appointment): ActiveSubscription | null => {
    if (
      appointment.payment_method !== "subscription" &&
      isDifferentManualGuest(appointment.notes, appointment.profiles?.full_name)
    ) {
      return null;
    }
    return getUserSubscription(appointment.user_id);
  };

  // Whether the subscription covers this appointment. When the client chose another payment method
  // in the app (e.g. PIX for a service outside the plan), it doesn't.
  const isCoveredBySubscription = (appointment: Appointment): boolean =>
    appointment.payment_method === "subscription" ||
    (isBookingWithoutSubscriptionOption(appointment.notes) &&
      hasRemainingCuts(getEffectiveSubscription(appointment)));

  // Check if subscription has remaining cuts
  const hasRemainingCuts = (subscription: ActiveSubscription | null): boolean => {
    if (!subscription) return false;
    return subscription.cuts_used_this_month < subscription.monthly_cuts_limit;
  };

  // Builds the WhatsApp confirmation message with itemized service/fee breakdown and conditional 19h+ notice
  const getAppointmentConfirmationMessage = (appointment: Appointment): string => {
    const clientInfo = getClientDisplayInfo(appointment);

    const dateStr = format(parseISO(appointment.appointment_date), "dd/MM/yyyy");
    const timeStr = appointment.appointment_time.slice(0, 5);
    const serviceNames = getServicesNames(appointment.services);

    if (isCoveredBySubscription(appointment)) {
      return getConfirmationMessage(
        clientInfo.name,
        serviceNames,
        dateStr,
        timeStr,
        "0,00 (Assinatura)",
        { nightFee: 0 }
      );
    }

    const isReward = !!(appointment?.used_referral_redemption_id || appointment?.used_store_redemption_id);
    const defaultNightAmount = (extraFeeConfig?.enabled && extraFeeConfig.amount > 0) ? extraFeeConfig.amount : 5;
    const rawNightAmt = getNightSurcharge(appointment.notes, appointment.appointment_time, defaultNightAmount);
    const rawExtraAmt = getExtraFeeFromNotes(appointment.notes, appointment.appointment_date, rawNightAmt > 0, extraFeeConfig);
    const total = getServicesTotal(
      appointment.services,
      appointment.notes,
      isReward,
      appointment.appointment_time,
      appointment.appointment_date,
      extraFeeConfig
    );

    const effectiveNightAmt = rawNightAmt > 0 && total >= rawNightAmt ? rawNightAmt : 0;
    const effectiveExtraAmt = effectiveNightAmt === 0 && rawExtraAmt > 0 && total >= rawExtraAmt ? rawExtraAmt : 0;
    const serviceValue = Math.max(0, total - effectiveNightAmt - effectiveExtraAmt);

    return getConfirmationMessage(
      clientInfo.name,
      serviceNames,
      dateStr,
      timeStr,
      total,
      {
        servicePrice: serviceValue,
        nightFee: effectiveNightAmt,
        extraFee: effectiveExtraAmt,
        extraFeeName: extraFeeConfig?.name,
      }
    );
  };

  // Filter appointments by date range for reports
  const getFilteredAppointmentsForReports = useCallback(() => {
    if (!reportStartDate || !reportEndDate) return appointments;
    
    return appointments.filter(a => {
      const appointmentDate = parseISO(a.appointment_date);
      const afterStart = isAfter(appointmentDate, reportStartDate) || isEqual(appointmentDate, reportStartDate);
      const beforeEnd = isBefore(appointmentDate, reportEndDate) || isEqual(appointmentDate, reportEndDate);
      return afterStart && beforeEnd;
    });
  }, [appointments, reportStartDate, reportEndDate]);

  // Filter appointments by period for stats cards
  const getFilteredAppointmentsForStats = useCallback(() => {
    const now = new Date();
    const todayStr = format(now, "yyyy-MM-dd");
    
    switch (statsPeriod) {
      case "today":
        return appointments.filter(a => a.appointment_date === todayStr);
      case "7days":
        const start7 = subDays(now, 7);
        return appointments.filter(a => {
          const appointmentDate = parseISO(a.appointment_date);
          return isAfter(appointmentDate, start7) || isEqual(appointmentDate, start7);
        });
      case "30days":
        const start30 = subDays(now, 30);
        return appointments.filter(a => {
          const appointmentDate = parseISO(a.appointment_date);
          return isAfter(appointmentDate, start30) || isEqual(appointmentDate, start30);
        });
      case "custom":
        if (!statsCustomStartDate || !statsCustomEndDate) return appointments;
        return appointments.filter(a => {
          const appointmentDate = parseISO(a.appointment_date);
          const start = new Date(statsCustomStartDate);
          start.setHours(0, 0, 0, 0);
          const end = new Date(statsCustomEndDate);
          end.setHours(23, 59, 59, 999);
          return appointmentDate >= start && appointmentDate <= end;
        });
      case "all":
        return appointments;
      default:
        return appointments.filter(a => a.appointment_date === todayStr);
    }
  }, [appointments, statsPeriod, statsCustomStartDate, statsCustomEndDate]);

  const filteredStatsAppointments = getFilteredAppointmentsForStats();

  const filteredReportAppointments = getFilteredAppointmentsForReports();

  // Manual refresh function
  const handleManualRefresh = useCallback(async () => {
    setRefreshing(true);
    await fetchData(false, true); // skip auto-complete for faster refresh
    setRefreshing(false);
    toast.success("Dashboard atualizado!", { duration: 2000 });
  }, []);

  useEffect(() => {
    if (!authLoading && !isAdmin) {
      toast.error("Acesso negado", { description: "Você não tem permissão para acessar esta página." });
      navigate("/booking");
      return;
    }

    gsap.fromTo(".admin-container", { opacity: 0, y: 20 }, { opacity: 1, y: 0, duration: 0.6, ease: "power3.out" });
    fetchData();

    // Set up realtime subscription for appointments with reconnection logic
    const appointmentsChannel = supabase
      .channel('admin-appointments-realtime')
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'appointments'
        },
        (payload) => {
          console.log('📡 Realtime event received:', payload.eventType);

          if (payload.eventType === 'UPDATE') {
            const newRecord = payload.new as { id?: string; status?: string };
            const syncedAt = newRecord?.id ? autoSyncedPriceIdsRef.current.get(newRecord.id) : undefined;
            const existing = appointmentsRef.current.find(a => a.id === newRecord.id);
            if (syncedAt && Date.now() - syncedAt < 8000 && (!existing || existing.status === newRecord.status)) {
              autoSyncedPriceIdsRef.current.delete(newRecord.id);
              return;
            }
          }

          setLastUpdate(new Date());
          fetchData(true, true); // skip auto-complete on realtime updates
          
          // Show notification and play sound for new appointments
          if (payload.eventType === 'INSERT') {
            playNotificationSound();
            toast.info("🔔 Novo agendamento!", { 
              description: "Um novo pedido foi recebido.",
              duration: 5000
            });
            // Send push notification (works even with tab minimized)
            const newRecord = payload.new as any;
            notifyNewAppointment(
              'Novo cliente',
              'Agendamento recebido',
              newRecord?.appointment_time?.slice(0, 5) || 'horário pendente'
            );
          } else if (payload.eventType === 'UPDATE') {
            const newRecord = payload.new as any;
            const existing = appointmentsRef.current.find(a => a.id === newRecord.id);
            if (existing && existing.status !== 'cancelled' && newRecord.status === 'cancelled') {
              const clientInfo = getClientDisplayInfo(existing);
              toast.error(`❌ O cliente ${clientInfo.name} cancelou o agendamento das ${existing.appointment_time.slice(0, 5)}!`, { duration: 6000 });
              playNotificationSound();
            } else {
              toast.info("📝 Agendamento atualizado", { duration: 2000 });
            }
          } else if (payload.eventType === 'DELETE') {
            toast.info("🗑️ Agendamento removido", { duration: 2000 });
          }
        }
      )
      .subscribe((status, err) => {
        console.log('📡 Appointments channel status:', status);
        if (status === 'SUBSCRIBED') {
          setIsConnected(true);
          console.log('✅ Realtime connected - auto-refresh enabled');
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          setIsConnected(false);
          console.error('❌ Appointments channel error:', err);
          toast.error("Conexão perdida. Tentando reconectar...", { duration: 3000 });
          // Try to reconnect after a delay
          setTimeout(() => {
            appointmentsChannel.subscribe();
          }, 3000);
        } else if (status === 'CLOSED') {
          setIsConnected(false);
        }
      });

    // Set up realtime subscription for blocked_dates
    const blockedDatesChannel = supabase
      .channel('admin-blocked-dates-realtime')
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'blocked_dates'
        },
        (payload) => {
          setLastUpdate(new Date());
          fetchBlockedDates();
          
          if (payload.eventType === 'INSERT') {
            toast.info("🚫 Horário bloqueado", { duration: 2000 });
          } else if (payload.eventType === 'DELETE') {
            toast.info("✅ Horário desbloqueado", { duration: 2000 });
          }
        }
      )
      .subscribe();

    // Set up realtime subscription for barbershop_status
    const statusChannel = supabase
      .channel('admin-status-realtime')
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'barbershop_status'
        },
        (payload) => {
          setLastUpdate(new Date());
        }
      )
      .subscribe();

    // Set up realtime subscription for package_payments (client renewal/purchase requests)
    const packagePaymentsChannel = supabase
      .channel('admin-package-payments-realtime')
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'package_payments'
        },
        (payload) => {
          const record = payload.new as any;
          // Only alert for pending payments (client-initiated)
          if (record?.payment_status === 'pending') {
            playNotificationSound();
            const isRenewal = record?.notes?.toLowerCase().includes('renova');
            toast.info(
              isRenewal ? '🔄 Solicitação de Renovação!' : '🆕 Nova Compra de Assinatura!',
              {
                description: `${record?.package_name || 'Pacote'} - R$ ${Number(record?.amount || 0).toFixed(2)}. Confirme na aba Pedidos.`,
                duration: 8000,
              }
            );
            fetchPackagePayments();
          }
        }
      )
      .subscribe();

    // Auto-complete check every 5 minutes
    const autoCompleteInterval = setInterval(async () => {
      try {
        const { data } = await supabase.functions.invoke("auto-complete-appointments");
        if (data?.completed > 0) {
          fetchAppointments();
          toast.success(`✅ ${data.completed} agendamento(s) concluído(s) automaticamente`);
        }
      } catch (e) {
        console.error("Auto-complete interval error:", e);
      }
    }, 5 * 60 * 1000);

    // Cleanup subscriptions on unmount
    return () => {
      supabase.removeChannel(appointmentsChannel);
      supabase.removeChannel(blockedDatesChannel);
      supabase.removeChannel(statusChannel);
      supabase.removeChannel(packagePaymentsChannel);
      clearInterval(autoCompleteInterval);
    };
  }, [isAdmin, authLoading, notifyNewAppointment]);

  const autoCompleteAppointments = async () => {
    try {
      await supabase.functions.invoke("auto-complete-appointments");
    } catch (error) {
      console.error("Error auto-completing appointments:", error);
    }
  };

  const fetchData = async (showSyncing = false, skipAutoComplete = false) => {
    if (showSyncing) setSyncing(true);
    try {
      // CRITICAL PATH: Only fetch appointments + subscriptions (stats calculated from appointments)
      if (!skipAutoComplete) {
        autoCompleteAppointments(); // Fire-and-forget
      }
      await Promise.all([
        fetchAppointments(),
        fetchActiveSubscriptions(),
      ]);
      setLastUpdate(new Date());
      setLoading(false);
      if (showSyncing) setSyncing(false);

      // DEFERRED: Fetch non-critical data in background
      Promise.all([
        fetchBlockedDates(),
        fetchRevenueAdjustments(),
        fetchCashClosingDay(),
        fetchPackagePayments(),
      ]).catch(err => console.error("Error fetching deferred data:", err));
    } catch (error) {
      console.error("Error fetching data:", error);
      setLoading(false);
      if (showSyncing) setSyncing(false);
    }
  };

  const fetchActiveSubscriptions = async () => {
    const { data, error } = await supabase
      .from("subscription_progress")
      .select("user_id, package_name, monthly_cuts_limit, is_active, usage_reset_date, subscription_start_date")
      .eq("is_active", true)
      .not("package_id", "is", null);

    if (error) {
      console.error("Error fetching subscriptions:", error);
      return;
    }

    if (!data || data.length === 0) {
      setActiveSubscriptions([]);
      return;
    }

    const cycleStarts = new Map(data.map((sub) => [sub.user_id, getCycleStart(sub)]));
    const oldestStart = new Date(Math.min(...[...cycleStarts.values()].map((d) => d.getTime())));

    try {
      const bookings = await fetchAllRows((from, to) =>
        supabase
          .from("appointments")
          .select("id, user_id, appointment_date, created_at, notes")
          .eq("payment_method", "subscription")
          .neq("status", "cancelled")
          .gte("created_at", oldestStart.toISOString())
          .order("id")
          .range(from, to)
      );

      // Counted from the bookings, so that cancelling or deleting one gives the credit back
      setActiveSubscriptions(data.map((sub) => ({
        ...sub,
        cuts_used_this_month: getBookingDates(
          bookings.filter((b) => b.user_id === sub.user_id && isInCycle(b, cycleStarts.get(sub.user_id)!))
        ).length,
      })));
    } catch (bookingsError) {
      console.error("Error fetching subscription bookings:", bookingsError);
    }
  };

  const fetchAppointments = async () => {
    // Only fetch recent appointments for performance; the financial report loads older ones on demand
    const cutoffDate = getRecentCutoff();
    
    // Fetch appointments with primary service
    const { data: appointmentsData, error: appointmentsError } = await supabase
      .from("appointments")
      .select(`
        id,
        appointment_date,
        appointment_time,
        status,
        payment_status,
        payment_method,
        user_id,
        notes,
        updated_at,
        used_referral_redemption_id,
        used_store_redemption_id,
        service_id,
        price,
        services:service_id (
          name,
          price
        )
      `)
      .gte("appointment_date", cutoffDate)
      .order("appointment_date", { ascending: true })
      .order("appointment_time", { ascending: true });

    if (appointmentsError) {
      console.error("Error fetching appointments:", appointmentsError);
      return;
    }

    if (!appointmentsData || appointmentsData.length === 0) {
      setAppointments([]);
      return;
    }

    // Get unique user_ids and appointment_ids
    const userIds = [...new Set(appointmentsData.map(a => a.user_id))];
    const appointmentIds = appointmentsData.map(a => a.id);

    // Batch ALL queries in chunks of 50 to avoid massive URLs
    const chunkArray = (arr: string[], size: number) => {
      const chunks: string[][] = [];
      for (let i = 0; i < arr.length; i += size) {
        chunks.push(arr.slice(i, i + size));
      }
      return chunks;
    };

    const profileChunks = chunkArray(userIds, 50);
    const appointmentChunks = chunkArray(appointmentIds, 50);

    // Fetch profiles AND appointment_services in batched parallel
    const [profilesResults, appointmentServicesResults] = await Promise.all([
      Promise.all(
        profileChunks.map(chunk =>
          supabase
            .from("profiles")
            .select("user_id, full_name, phone")
            .in("user_id", chunk)
        )
      ),
      Promise.all(
        appointmentChunks.map(chunk =>
          supabase
            .from("appointment_services")
            .select(`
              id,
              appointment_id,
              service_id,
              price,
              services (
                name,
                price
              )
            `)
            .in("appointment_id", chunk)
        )
      ),
    ]);

    const allProfiles = profilesResults.flatMap(r => r.data || []);
    const allAppointmentServices = appointmentServicesResults.flatMap(r => r.data || []);

    const additionalServicesMap = new Map<
      string,
      { id: string; name: string; price: number; catalogPrice: number }[]
    >();
    allAppointmentServices.forEach(as => {
      const existing = additionalServicesMap.get(as.appointment_id) || [];
      const linkedService = as.services as { name: string; price: number } | null;
      if (linkedService) {
        const catalogPrice = Number(linkedService.price ?? 0);
        const storedPrice = as.price;
        existing.push({
          id: as.id,
          name: linkedService.name,
          // Preço congelado no momento do agendamento (fallback: preço atual)
          price: storedPrice !== null && storedPrice !== undefined ? Number(storedPrice) : catalogPrice,
          catalogPrice,
        });
      }
      additionalServicesMap.set(as.appointment_id, existing);
    });

    // Create a map of user_id to profile
    const profilesMap = new Map(
      allProfiles.map(p => [p.user_id, { full_name: p.full_name, phone: p.phone }])
    );

    const todayStr = format(new Date(), "yyyy-MM-dd");
    const priceSyncPromises: PromiseLike<unknown>[] = [];

    // Combine appointments with profiles and all services (primary + additional)
    const appointmentsWithData = appointmentsData.map(appointment => {
      const primaryService = appointment.services as { name: string; price: number } | null;
      const additionalServices = additionalServicesMap.get(appointment.id) || [];

      const isActiveUnpaid =
        (appointment.status === "pending" || appointment.status === "confirmed") &&
        appointment.payment_status === "pending" &&
        appointment.payment_method !== "subscription" &&
        appointment.appointment_date >= todayStr;

      const shouldAutoSyncCatalogPrice =
        isActiveUnpaid &&
        (appointment.payment_method === "reception" || !appointment.payment_method);

      const primaryCatalogPrice = primaryService ? Number(primaryService.price ?? 0) : 0;
      const rawPrimaryPrice = appointment.price;
      const storedPrimaryPrice =
        rawPrimaryPrice !== null && rawPrimaryPrice !== undefined
          ? Number(rawPrimaryPrice)
          : primaryCatalogPrice;

      let effectivePrimaryPrice = storedPrimaryPrice;
      const primaryNeedsSync =
        Boolean(primaryService) &&
        rawPrimaryPrice !== null &&
        rawPrimaryPrice !== undefined &&
        storedPrimaryPrice !== primaryCatalogPrice;

      if (shouldAutoSyncCatalogPrice && primaryNeedsSync) {
        effectivePrimaryPrice = primaryCatalogPrice;
        autoSyncedPriceIdsRef.current.set(appointment.id, Date.now());
        priceSyncPromises.push(
          supabase
            .from("appointments")
            .update({ price: primaryCatalogPrice })
            .eq("id", appointment.id)
        );
      }

      // Build full services array: primary service first, then additional
      const allServices: AppointmentService[] = [];
      if (primaryService && primaryService.name) {
        allServices.push({
          name: primaryService.name,
          price: effectivePrimaryPrice,
        });
      }

      const pendingAdditionalUpdates: { id: string; price: number }[] = [];
      let catalogServicesTotal = primaryService && primaryService.name ? primaryCatalogPrice : 0;

      for (const extra of additionalServices) {
        catalogServicesTotal += extra.catalogPrice;
        let effectiveExtraPrice = extra.price;
        if (extra.price !== extra.catalogPrice) {
          if (shouldAutoSyncCatalogPrice && extra.id) {
            effectiveExtraPrice = extra.catalogPrice;
            priceSyncPromises.push(
              supabase
                .from("appointment_services")
                .update({ price: extra.catalogPrice })
                .eq("id", extra.id)
            );
          } else if (isActiveUnpaid && extra.id) {
            pendingAdditionalUpdates.push({ id: extra.id, price: extra.catalogPrice });
          }
        }
        allServices.push({
          name: extra.name,
          price: effectiveExtraPrice,
        });
      }

      const hasPendingManualSync =
        isActiveUnpaid &&
        !shouldAutoSyncCatalogPrice &&
        (primaryNeedsSync || pendingAdditionalUpdates.length > 0);

      return {
        ...appointment,
        profiles: profilesMap.get(appointment.user_id) || null,
        services: allServices,
        pendingCatalogSync: hasPendingManualSync
          ? {
              appointmentId: appointment.id,
              newPrimaryPrice: primaryNeedsSync ? primaryCatalogPrice : undefined,
              serviceUpdates: pendingAdditionalUpdates,
              catalogServicesTotal,
            }
          : null,
      };
    });

    if (priceSyncPromises.length > 0) {
      Promise.all(priceSyncPromises).catch(err =>
        console.error("Error syncing active reception appointment prices:", err)
      );
    }

    // Sort: active appointments first (by date/time ascending), then completed/cancelled at the end
    const sortedAppointments = (appointmentsWithData as Appointment[]).sort((a, b) => {
    const completedStatuses = ['completed', 'cancelled', 'no_show'];
      const aIsCompleted = completedStatuses.includes(a.status);
      const bIsCompleted = completedStatuses.includes(b.status);
      
      // If one is completed and the other isn't, put completed at the end
      if (aIsCompleted && !bIsCompleted) return 1;
      if (!aIsCompleted && bIsCompleted) return -1;
      
      // Both same category: sort by date then time ascending
      const dateCompare = a.appointment_date.localeCompare(b.appointment_date);
      if (dateCompare !== 0) return dateCompare;
      return a.appointment_time.localeCompare(b.appointment_time);
    });

    setAppointments(sortedAppointments);
  };

  const fetchBlockedDates = async () => {
    // Only fetch future and recent blocked dates
    const cutoffDate = format(subDays(new Date(), 7), "yyyy-MM-dd");
    const { data, error } = await supabase
      .from("blocked_dates")
      .select("*")
      .gte("blocked_date", cutoffDate)
      .order("blocked_date", { ascending: true });

    if (!error && data) {
      setBlockedDates(data);
    }
  };

  // Stats are now calculated from appointments data - no separate queries needed
  useEffect(() => {
    if (appointments.length === 0 && !loading) {
      setStats({ today: 0, pending: 0, confirmed: 0, revenue: 0 });
      return;
    }
    const today = format(new Date(), "yyyy-MM-dd");
    const todayCount = appointments.filter(a => a.appointment_date === today && a.status !== "cancelled").length;
    const pendingCount = appointments.filter(a => a.status === "pending").length;
    const confirmedCount = appointments.filter(a => a.status === "confirmed").length;
    const revenue = appointments
      .filter(a => a.status === "completed" || a.status === "confirmed")
      .reduce((sum, a) => sum + getAppointmentRevenue(a), 0);
    setStats({ today: todayCount, pending: pendingCount, confirmed: confirmedCount, revenue });
  }, [appointments, loading]);

  // Load appointments older than the recent window when the report period needs them
  const reportStart = reportStartDate ? format(reportStartDate, "yyyy-MM-dd") : null;
  const reportNeedsOlder = activeTab === "reports" && (!reportStart || reportStart < getRecentCutoff());

  useEffect(() => {
    if (!isAdmin || !reportNeedsOlder) {
      setOlderReportAppointments([]);
      return;
    }

    let ignore = false;
    setLoadingReport(true);
    fetchReportAppointments(reportStart, getRecentCutoff())
      .then((rows) => {
        if (!ignore) setOlderReportAppointments(rows);
      })
      .catch((error) => {
        if (ignore) return;
        console.error("Error fetching report appointments:", error);
        setOlderReportAppointments([]);
        toast.error("Erro ao carregar os atendimentos antigos", {
          description: "O relatório está mostrando só os últimos 30 dias.",
        });
      })
      .finally(() => {
        if (!ignore) setLoadingReport(false);
      });

    return () => {
      ignore = true;
      setLoadingReport(false);
    };
  }, [isAdmin, reportNeedsOlder, reportStart]);

  const reportAppointments = useMemo(
    () => [...olderReportAppointments, ...appointments],
    [olderReportAppointments, appointments]
  );

  const fetchRevenueAdjustments = async () => {
    try {
      const data = await fetchAllRows((from, to) =>
        supabase.from("revenue_adjustments").select("*").order("id").range(from, to)
      );
      setRevenueAdjustments(data as RevenueAdjustment[]);
    } catch (error) {
      console.error("Error fetching revenue adjustments:", error);
    }
  };

  const fetchCashClosingDay = async () => {
    const { data, error } = await supabase
      .from("admin_settings")
      .select("setting_value")
      .eq("setting_key", "cash_closing_day")
      .single();

    if (!error && data) {
      const day = parseInt(data.setting_value, 10);
      if (!isNaN(day) && day >= 1 && day <= 28) {
        setCashClosingDay(day);
        setClosingDayInput(day.toString());
      }
    }
  };

  const fetchPackagePayments = async () => {
    const { data, error } = await supabase
      .from("package_payments")
      .select("*")
      .order("payment_date", { ascending: false });

    if (!error && data) {
      // Fetch profiles separately since there's no direct FK relation
      const userIds = [...new Set(data.map(p => p.user_id))];
      const { data: profiles } = await supabase
        .from("profiles")
        .select("user_id, full_name")
        .in("user_id", userIds);

      const profilesMap = new Map(profiles?.map(p => [p.user_id, p.full_name]) || []);
      
      const paymentsWithProfiles = data.map(p => ({
        ...p,
        profiles: { full_name: profilesMap.get(p.user_id) || null }
      }));
      
      setPackagePayments(paymentsWithProfiles as PackagePayment[]);
    }
  };

  const saveCashClosingDay = async (day: number) => {
    if (day < 1 || day > 28) {
      toast.error("O dia deve ser entre 1 e 28");
      return;
    }

    const { error } = await supabase
      .from("admin_settings")
      .upsert({
        setting_key: "cash_closing_day",
        setting_value: day.toString(),
        description: "Dia do mês para fechamento de caixa"
      }, { onConflict: 'setting_key' });

    if (error) {
      console.error("Error saving closing day:", error);
      toast.error("Erro ao salvar dia de fechamento");
      return;
    }

    setCashClosingDay(day);
    setEditingClosingDay(false);
    toast.success(`Dia de fechamento atualizado para dia ${day}`);
  };

  // Calculate the current billing period based on cash closing day
  const getCurrentBillingPeriod = useCallback(() => {
    const now = new Date();
    const currentDay = now.getDate();
    const currentMonth = now.getMonth();
    const currentYear = now.getFullYear();

    // If we're past the closing day, period starts on closing_day + 1 of current month
    // If we're before or on closing day, period started on closing_day + 1 of previous month
    let startDate: Date;
    let endDate: Date;

    if (currentDay > cashClosingDay) {
      // Period: (closing_day + 1) of current month to closing_day of next month
      startDate = new Date(currentYear, currentMonth, cashClosingDay + 1);
      endDate = new Date(currentYear, currentMonth + 1, cashClosingDay);
    } else {
      // Period: (closing_day + 1) of previous month to closing_day of current month
      startDate = new Date(currentYear, currentMonth - 1, cashClosingDay + 1);
      endDate = new Date(currentYear, currentMonth, cashClosingDay);
    }

    return { startDate, endDate };
  }, [cashClosingDay]);

  // Get adjusted value for an appointment
  const getAdjustedValue = (appointmentId: string, originalValue: number): number => {
    const adjustment = revenueAdjustments.find(a => a.appointment_id === appointmentId);
    return adjustment ? adjustment.adjusted_value : originalValue;
  };

  // Save revenue adjustment
  const saveRevenueAdjustment = async (appointmentId: string, originalValue: number, adjustedValue: number) => {
    const { error } = await supabase
      .from("revenue_adjustments")
      .upsert({
        appointment_id: appointmentId,
        original_value: originalValue,
        adjusted_value: adjustedValue,
        updated_at: new Date().toISOString()
      }, { onConflict: 'appointment_id' });

    if (error) {
      console.error("Error saving adjustment:", error);
      toast.error("Erro ao salvar ajuste");
      return;
    }

    toast.success("Valor atualizado com sucesso!");
    setEditingAppointmentId(null);
    setEditValue("");
    fetchRevenueAdjustments();
  };

  const deletePackagePayment = async (paymentId: string, packageName: string) => {
    if (!confirm(`Excluir o pagamento de "${packageName}"?`)) return;

    const { error } = await supabase
      .from("package_payments")
      .delete()
      .eq("id", paymentId);

    if (error) {
      console.error("Error deleting package payment:", error);
      toast.error("Erro ao excluir pagamento");
      return;
    }

    toast.success("Pagamento excluído com sucesso!");
    fetchPackagePayments();
  };

  const updateAppointmentStatus = async (id: string, status: string) => {
    // Intercept "completed" to ask for payment method
    if (status === "completed") {
      // Only bookings made with the subscription skip the payment dialog
      const appointment = appointments.find(a => a.id === id);
      if (appointment?.payment_method === 'subscription') {
        const { error } = await supabase
          .from("appointments")
          .update({ status: "completed", payment_status: "paid_subscription" })
          .eq("id", id);
        if (error) {
          toast.error("Erro ao concluir agendamento");
          return;
        }
        await executeStatusNotification(id, "completed");
        toast.success("Agendamento de assinante concluído automaticamente!");
        fetchData();
        return;
      }

      setCompletionAppointmentId(id);
      setCompletionDialogOpen(true);
      return;
    }

    await executeStatusUpdate(id, status);
  };

  const completionAppointment = appointments.find(a => a.id === completionAppointmentId);
  const completionSubscription = completionAppointment ? getEffectiveSubscription(completionAppointment) : null;

  const handleCompleteWithPayment = async (paymentStatus: string) => {
    if (!completionAppointmentId) return;
    setCompletionDialogOpen(false);

    // Update status to completed AND set payment
    let payment_method: string | undefined;
    if (paymentStatus === 'paid_pix') payment_method = 'pix';
    else if (paymentStatus === 'paid_cash') payment_method = 'dinheiro';
    else if (paymentStatus === 'paid_card') payment_method = 'cartao';
    else if (paymentStatus === 'paid_reception') payment_method = 'reception';
    else if (paymentStatus === 'paid_subscription') payment_method = 'subscription';

    const { error } = await supabase
      .from("appointments")
      .update({ status: "completed", payment_status: paymentStatus, ...(payment_method ? { payment_method } : {}) })
      .eq("id", completionAppointmentId);

    if (error) {
      toast.error("Erro ao concluir agendamento");
      setCompletionAppointmentId(null);
      return;
    }

    // Send notification
    await executeStatusNotification(completionAppointmentId, "completed");
    toast.success("Agendamento concluído e pagamento registrado!");
    setCompletionAppointmentId(null);
    fetchData();
  };

  const executeStatusNotification = async (id: string, status: string) => {
    const appointment = appointments.find(a => a.id === id);
    if ((status === "confirmed" || status === "cancelled") && appointment) {
      const { data: appointmentData } = await supabase
        .from("appointments")
        .select("user_id, appointment_date, appointment_time, services(name, price)")
        .eq("id", id)
        .single();

      if (appointmentData) {
        const dateFormatted = format(parseISO(appointmentData.appointment_date), "dd/MM/yyyy", { locale: ptBR });
        const timeFormatted = appointmentData.appointment_time.slice(0, 5);
        const serviceName = appointmentData.services?.name || "Serviço";
        const servicePrice = appointmentData.services?.price || 0;
        const clientInfo = getClientDisplayInfo(appointment);

        const title = status === "confirmed" 
          ? "Agendamento Confirmado! ✓" 
          : "Agendamento Cancelado";
        
        const message = status === "confirmed"
          ? `Seu agendamento de ${serviceName} para ${dateFormatted} às ${timeFormatted} foi confirmado! Valor: R$ ${servicePrice.toFixed(2)}`
          : `Seu agendamento de ${serviceName} para ${dateFormatted} às ${timeFormatted} foi cancelado.`;

        await supabase.from("notifications").insert({
          user_id: appointmentData.user_id,
          title,
          message,
          type: status,
          appointment_id: id
        });
      }
    }
  };

  const executeStatusUpdate = async (id: string, status: string) => {
    const { error } = await supabase
      .from("appointments")
      .update({ status })
      .eq("id", id);

    if (error) {
      toast.error("Erro ao atualizar status");
      return;
    }

    await executeStatusNotification(id, status);
    toast.success(`Status atualizado para ${statusLabels[status]}`);
    fetchData();
  };

  const updatePaymentStatus = async (id: string, payment_status: string) => {
    // Sync payment_method with payment_status
    let payment_method: string | undefined;
    if (payment_status === 'paid_pix') {
      payment_method = 'pix';
    } else if (payment_status === 'paid_cash') {
      payment_method = 'dinheiro';
    } else if (payment_status === 'paid_card') {
      payment_method = 'cartao';
    } else if (payment_status === 'paid_reception') {
      payment_method = 'reception';
    }

    const updateData: { payment_status: string; payment_method?: string } = { payment_status };
    if (payment_method) {
      updateData.payment_method = payment_method;
    }

    const { error } = await supabase
      .from("appointments")
      .update(updateData)
      .eq("id", id);

    if (error) {
      toast.error("Erro ao atualizar pagamento");
      return;
    }

    toast.success("Pagamento atualizado");
    fetchData();
  };

  const handleSaveClientName = async () => {
    if (!renamingAppointment) return;
    const trimmed = renameClientName.trim();
    if (!trimmed) {
      toast.error("Informe o nome do cliente");
      return;
    }

    setSavingClientName(true);
    try {
      const clientInfo = getClientDisplayInfo(renamingAppointment);
      const updatedNotes = replaceClientNameInNotes(
        renamingAppointment.notes,
        trimmed,
        clientInfo.phone
      );

      const { error } = await supabase
        .from("appointments")
        .update({ notes: updatedNotes })
        .eq("id", renamingAppointment.id);

      if (error) throw error;

      toast.success("Nome do agendamento atualizado!");
      setRenamingAppointment(null);
      setRenameClientName("");
      fetchData(true, true);
    } catch (err) {
      console.error("Error updating appointment client name:", err);
      toast.error("Erro ao atualizar nome do cliente");
    } finally {
      setSavingClientName(false);
    }
  };

  const syncAppointmentCatalogPrice = async (sync: PendingCatalogSync) => {
    try {
      const updates: PromiseLike<unknown>[] = [];
      if (sync.newPrimaryPrice !== undefined) {
        autoSyncedPriceIdsRef.current.set(sync.appointmentId, Date.now());
        updates.push(
          supabase
            .from("appointments")
            .update({ price: sync.newPrimaryPrice })
            .eq("id", sync.appointmentId)
        );
      }
      for (const item of sync.serviceUpdates) {
        updates.push(
          supabase
            .from("appointment_services")
            .update({ price: item.price })
            .eq("id", item.id)
        );
      }
      await Promise.all(updates);
      toast.success("Valor atualizado para o preço atual da tabela!");
      fetchData(true, true);
    } catch (err) {
      console.error("Error updating appointment price to catalog:", err);
      toast.error("Erro ao atualizar valor do agendamento");
    }
  };

  const deleteAppointment = async (id: string) => {
    // First delete related appointment_services
    const { error: servicesError } = await supabase
      .from("appointment_services")
      .delete()
      .eq("appointment_id", id);

    if (servicesError) {
      console.error("Error deleting appointment services:", servicesError);
    }

    // Then delete the appointment itself
    const { error } = await supabase
      .from("appointments")
      .delete()
      .eq("id", id);

    if (error) {
      toast.error("Erro ao excluir agendamento");
      return;
    }

    toast.success("Agendamento excluído com sucesso");
    fetchData();
  };

  /**
   * Exclui um agendamento finalizado (Falta ou Concluído) e DEVOLVE o crédito semanal
   * ao assinante, permitindo que ele reagende na mesma semana.
   */
  const deleteFinalizedAndRestoreCredit = async (appointment: Appointment) => {
    const isSubscription = appointment.payment_method === 'subscription';

    // 1. Delete appointment_services first
    await supabase
      .from("appointment_services")
      .delete()
      .eq("appointment_id", appointment.id);

    // 2. Delete the appointment
    const { error } = await supabase
      .from("appointments")
      .delete()
      .eq("id", appointment.id);

    if (error) {
      toast.error("Erro ao excluir agendamento");
      return;
    }

    // The credit is given back by itself: the usage is counted from the remaining appointments
    toast.success(isSubscription
      ? "Agendamento excluído e crédito devolvido ao assinante!"
      : "Agendamento excluído com sucesso!");

    fetchData();
  };

  const blockDate = async (date: string, time?: string) => {
    if (!date) {
      toast.error("Selecione uma data para bloquear");
      return;
    }

    const isFullDay = !time;
    const normalizedTime = time ? (time.length === 5 ? `${time}:00` : time) : null;

    // Verificar se o dia inteiro já está bloqueado
    const existingFullDay = blockedDates.find(
      b => b.blocked_date === date && !b.blocked_time
    );
    if (existingFullDay) {
      toast.error(isFullDay ? "Este dia inteiro já está bloqueado" : "Este dia já está com o dia inteiro bloqueado");
      return;
    }

    if (!isFullDay) {
      const existingBlock = blockedDates.find(
        b => b.blocked_date === date && b.blocked_time === normalizedTime
      );
      if (existingBlock) {
        toast.error(
          existingBlock.reason === "Fora do horário especial"
            ? "Este horário já está bloqueado pelo Horário para Dia Específico"
            : "Este horário já está bloqueado"
        );
        return;
      }
    } else {
      // Ao bloquear o dia inteiro, remove bloqueios manuais avulsos do mesmo dia
      // mantendo reservas de agendamentos e bloqueios automáticos de horário especial
      await supabase
        .from("blocked_dates")
        .delete()
        .eq("blocked_date", date)
        .not("blocked_time", "is", null)
        .or("reason.is.null,and(reason.neq.Horário reservado,reason.neq.Fora do horário especial)");
    }

    const { error } = await supabase
      .from("blocked_dates")
      .insert({
        blocked_date: date,
        blocked_time: normalizedTime,
        reason: isFullDay ? "Dia inteiro bloqueado" : "Bloqueado manualmente",
      });

    if (error) {
      console.error("Erro ao bloquear:", error);
      toast.error("Erro ao bloquear data/horário");
      return;
    }

    toast.success(isFullDay ? "Dia inteiro bloqueado com sucesso!" : "Horário bloqueado");
    setBlockDateInput("");
    setBlockTimeInput("");
    fetchBlockedDates();
  };

  const unblockDate = async (id: string, fullDayDate?: string) => {
    if (fullDayDate) {
      // Desbloqueia o registro de dia inteiro e eventuais bloqueios manuais daquela data
      const { error } = await supabase
        .from("blocked_dates")
        .delete()
        .eq("blocked_date", fullDayDate)
        .or("blocked_time.is.null,reason.is.null,and(reason.neq.Horário reservado,reason.neq.Fora do horário especial)");

      if (error) {
        toast.error("Erro ao desbloquear dia");
        return;
      }
      toast.success("Dia inteiro desbloqueado com sucesso!");
      fetchBlockedDates();
      return;
    }

    const { error } = await supabase
      .from("blocked_dates")
      .delete()
      .eq("id", id);

    if (error) {
      toast.error("Erro ao desbloquear");
      return;
    }

    toast.success("Desbloqueado com sucesso");
    fetchBlockedDates();
  };

  const unblockAllDates = async () => {
    const { error } = await supabase
      .from("blocked_dates")
      .delete()
      .or("reason.is.null,reason.neq.Fora do horário especial");

    if (error) {
      toast.error("Erro ao desbloquear horários");
      console.error("Error unblocking all:", error);
      return;
    }

    toast.success("Todos os horários foram desbloqueados!");
    fetchBlockedDates();
  };

  const resetStats = async () => {
    setLoading(true);
    
    try {
      // Get current admin user id to exclude from deletion
      const { data: { user } } = await supabase.auth.getUser();
      const adminUserId = user?.id;

      // DELETE ALL appointments permanently
      const { error: appointmentsError } = await supabase
        .from("appointments")
        .delete()
        .neq("id", "00000000-0000-0000-0000-000000000000");

      if (appointmentsError) {
        console.error("Error deleting appointments:", appointmentsError);
        toast.error("Erro ao deletar agendamentos");
        setLoading(false);
        return;
      }

      // DELETE ALL blocked dates
      const { error: blockedError } = await supabase
        .from("blocked_dates")
        .delete()
        .neq("id", "00000000-0000-0000-0000-000000000000");

      if (blockedError) {
        console.error("Error deleting blocked dates:", blockedError);
      }

      // DELETE ALL notifications
      const { error: notificationsError } = await supabase
        .from("notifications")
        .delete()
        .neq("id", "00000000-0000-0000-0000-000000000000");

      if (notificationsError) {
        console.error("Error deleting notifications:", notificationsError);
      }

      // DELETE ALL reviews
      const { error: reviewsError } = await supabase
        .from("reviews")
        .delete()
        .neq("id", "00000000-0000-0000-0000-000000000000");

      if (reviewsError) {
        console.error("Error deleting reviews:", reviewsError);
      }

      // DELETE ALL profiles EXCEPT admin
      if (adminUserId) {
        const { error: profilesError } = await supabase
          .from("profiles")
          .delete()
          .neq("user_id", adminUserId);

        if (profilesError) {
          console.error("Error deleting profiles:", profilesError);
        }

        // DELETE ALL user roles EXCEPT admin
        const { error: rolesError } = await supabase
          .from("user_roles")
          .delete()
          .neq("user_id", adminUserId);

        if (rolesError) {
          console.error("Error deleting user roles:", rolesError);
        }
      }

      toast.success("Painel resetado!", { 
        description: "Todos os dados foram excluídos permanentemente." 
      });
      fetchData();
    } catch (error) {
      console.error("Reset error:", error);
      toast.error("Erro ao resetar painel");
    } finally {
      setLoading(false);
    }
  };

  const filteredAppointments = appointments.filter((a) => {
    // Filter by date
    if (filterDate && a.appointment_date !== filterDate) return false;
    
    // Filter by client name search
    if (clientSearch.trim()) {
      const searchTerm = clientSearch.trim().toLowerCase();
      const clientInfo = getClientDisplayInfo(a);
      const nameMatch = clientInfo.name.toLowerCase().includes(searchTerm);
      const phoneMatch = clientInfo.phone.toLowerCase().includes(searchTerm);
      if (!nameMatch && !phoneMatch) return false;
    }
    
    return true;
  });

  // Separate active and completed/cancelled appointments
  const completedStatuses = ['completed', 'cancelled', 'no_show'];
  const activeAppointments = filteredAppointments.filter(a => !completedStatuses.includes(a.status));
  const allCompletedAppointments = filteredAppointments.filter(a => {
    if (!completedStatuses.includes(a.status)) return false;
    
    // Se o usuário usou o filtro global de data, ignoramos o filtro específico de finalizados
    if (filterDate) return true;

    // Apply date filter (considera tanto a data do agendamento quanto a data em que foi finalizado/cancelado)
    const todayStr = format(new Date(), "yyyy-MM-dd");
    const updatedDateStr = a.updated_at ? format(parseISO(a.updated_at), "yyyy-MM-dd") : "";
    switch (completedDateFilter) {
      case "today":
        if (a.appointment_date !== todayStr && updatedDateStr !== todayStr) return false;
        break;
      case "7days": {
        const start7 = subDays(new Date(), 7);
        const aptDate = parseISO(a.appointment_date);
        const updDate = a.updated_at ? parseISO(a.updated_at) : null;
        const aptIn7 = isAfter(aptDate, start7) || isEqual(aptDate, start7);
        const updIn7 = updDate ? (isAfter(updDate, start7) || isEqual(updDate, start7)) : false;
        if (!aptIn7 && !updIn7) return false;
        break;
      }
      case "30days": {
        const start30 = subDays(new Date(), 30);
        const aptDate = parseISO(a.appointment_date);
        const updDate = a.updated_at ? parseISO(a.updated_at) : null;
        const aptIn30 = isAfter(aptDate, start30) || isEqual(aptDate, start30);
        const updIn30 = updDate ? (isAfter(updDate, start30) || isEqual(updDate, start30)) : false;
        if (!aptIn30 && !updIn30) return false;
        break;
      }
      case "month": {
        if (completedCustomMonth) {
          const [year, month] = completedCustomMonth.split("-");
          const aptDate = parseISO(a.appointment_date);
          if (format(aptDate, "yyyy-MM") !== completedCustomMonth) return false;
        }
        break;
      }
      case "custom": {
        if (completedCustomDate) {
          if (a.appointment_date !== format(completedCustomDate, "yyyy-MM-dd")) return false;
        }
        break;
      }
      case "all":
        break;
    }
    
    return true;
  });
  const completedAppointments = (completedFilter === "all" 
    ? allCompletedAppointments 
    : allCompletedAppointments.filter(a => a.status === completedFilter))
    .filter(a => {
      if (!completedSearchTerm) return true;
      const clientName = getClientDisplayInfo(a).name.toLowerCase();
      return clientName.includes(completedSearchTerm.toLowerCase());
    });

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <span className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="min-h-screen relative overflow-hidden safe-bottom">
      <AnimatedBackground />

      {/* Header */}
      <header className="relative z-10 flex items-center justify-between px-3 sm:px-6 py-3 sm:py-4 max-w-7xl mx-auto safe-top">
        <Button 
          variant="ghost" 
          onClick={() => {
            if (activeTab === "appointments") {
              navigate("/booking");
            } else {
              setActiveTab("appointments");
            }
          }} 
          className="text-foreground hover:text-primary px-2 sm:px-4 touch-target"
        >
          <ChevronLeft className="w-5 h-5 sm:mr-2" />
          <span className="hidden sm:inline">Voltar</span>
        </Button>
        <div className="flex items-center gap-2 sm:gap-3">
          <NotificationsDropdown />
          <img src={logoImage} alt="Natan Barber" className="w-8 h-8 sm:w-10 sm:h-10 rounded-full object-cover border-2 border-primary/30" />
          <Badge className="bg-primary/20 text-primary border-primary/30 text-xs sm:text-sm">Admin</Badge>
        </div>
      </header>

      {/* Main Content */}
      <main className="admin-container relative z-10 px-3 sm:px-4 py-4 sm:py-6 max-w-7xl mx-auto pb-8">
        <div className="flex flex-col gap-3 sm:gap-4 mb-4 sm:mb-6">
          <div className="flex flex-col xs:flex-row xs:items-center justify-between gap-2 sm:gap-3">
            <h1 className="text-lg xs:text-xl sm:text-2xl md:text-3xl font-bold text-foreground">Painel Admin</h1>
            <div className="flex items-center gap-2 self-start xs:self-auto">
              {syncing ? (
                <>
                  <span className="w-3 h-3 border-2 border-primary border-t-transparent rounded-full animate-spin" />
                  <span className="text-xs text-primary font-medium">Sincronizando...</span>
                </>
              ) : (
                <>
                  <div className={`w-2.5 h-2.5 rounded-full ${isConnected ? 'bg-green-500 animate-pulse shadow-[0_0_8px_rgba(34,197,94,0.6)]' : 'bg-red-500'}`} />
                  <span className={`text-xs font-medium ${isConnected ? 'text-green-500' : 'text-red-500'}`}>
                    {isConnected ? '🔴 Ao vivo' : 'Desconectado'}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4 sm:space-y-6">


          {/* Reports Tab */}
          <TabsContent value="reports" className="space-y-6">
            <FinancialReport
              appointments={reportAppointments}
              loading={loadingReport}
              packagePayments={packagePayments}
              revenueAdjustments={revenueAdjustments}
              cashClosingDay={cashClosingDay}
              reportStartDate={reportStartDate}
              reportEndDate={reportEndDate}
              setReportStartDate={setReportStartDate}
              setReportEndDate={setReportEndDate}
              getAdjustedValue={getAdjustedValue}
              getAppointmentRevenue={getAppointmentRevenue}
              getServicesNames={getServicesNames}
              saveRevenueAdjustment={saveRevenueAdjustment}
              deletePackagePayment={deletePackagePayment}
              editingAppointmentId={editingAppointmentId}
              setEditingAppointmentId={setEditingAppointmentId}
              editValue={editValue}
              setEditValue={setEditValue}
              editingClosingDay={editingClosingDay}
              setEditingClosingDay={setEditingClosingDay}
              closingDayInput={closingDayInput}
              setClosingDayInput={setClosingDayInput}
              saveCashClosingDay={saveCashClosingDay}
            />
          </TabsContent>

          {/* AI Assistant Tab */}
          <TabsContent value="ai-assistant">
            <AIAssistantPanel />
          </TabsContent>

          {/* Appointments Tab */}
          <TabsContent value="appointments" className="space-y-6">
          <div className="w-full">
            <AdminStatusToggle />
          </div>
        
        {/* Last update indicator */}
        <div className="text-xs text-muted-foreground mb-3 sm:mb-4 flex items-center gap-2">
          <Clock className="w-3 h-3" />
          Atualizado: {format(lastUpdate, "HH:mm:ss", { locale: ptBR })}
        </div>

        <div className="flex flex-col gap-3 mb-4">
          <div className="flex flex-wrap items-center gap-2">
            
            <Button
              variant="outline"
              size="sm"
              onClick={handleManualRefresh}
              disabled={refreshing}
              className="border-primary/30 hover:bg-primary/10 h-9 text-xs sm:text-sm touch-target flex-1 xs:flex-none"
            >
              <RefreshCw className={`w-4 h-4 mr-1.5 ${refreshing ? 'animate-spin' : ''}`} />
              Atualizar
            </Button>

            {/* Botão de atualização do PWA instalado */}
            <Button
              variant="outline"
              size="sm"
              onClick={handleUpdatePWA}
              disabled={checkingPWA}
              className="border-amber-500/40 text-amber-500 hover:bg-amber-500/10 h-9 text-xs sm:text-sm touch-target"
              title="Sincronizar versão mais recente do aplicativo e limpar cache do PWA"
            >
              <Sparkles className={`w-4 h-4 mr-1.5 text-amber-500 ${checkingPWA ? 'animate-spin' : ''}`} />
              <span className="hidden xs:inline">Atualizar PWA</span>
              <span className="xs:hidden">PWA</span>
            </Button>

            {/* Web Push Notifications Button (works when PWA is closed) */}
            {webPushSupported && (
              <Button
                variant="outline"
                size="sm"
                onClick={toggleWebPush}
                disabled={webPushLoading}
                className={cn(
                  "h-9 text-xs sm:text-sm touch-target",
                  webPushSubscribed 
                    ? "border-green-500/50 text-green-500 hover:bg-green-500/10" 
                    : "border-amber-500/50 text-amber-500 hover:bg-amber-500/10"
                )}
                title={webPushSubscribed ? "Push ativo (funciona com app fechado)" : "Ativar notificações push"}
              >
                {webPushLoading ? (
                  <span className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
                ) : webPushSubscribed ? (
                  <>
                    <Bell className="w-4 h-4 sm:mr-1.5" />
                    <span className="hidden sm:inline">Push Ativo</span>
                  </>
                ) : (
                  <>
                    <BellOff className="w-4 h-4 sm:mr-1.5" />
                    <span className="hidden sm:inline">Ativar Push</span>
                  </>
                )}
              </Button>
            )}
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button 
                  variant="outline" 
                  size="sm" 
                  className="border-destructive/50 text-destructive hover:bg-destructive/10 h-9 text-xs sm:text-sm touch-target"
                  disabled={appointments.filter(a => a.status !== "archived").length === 0}
                >
                  <RotateCcw className="w-4 h-4 sm:mr-1.5" />
                  <span className="hidden sm:inline">Reset</span>
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>⚠️ Resetar Sistema</AlertDialogTitle>
                  <AlertDialogDescription className="max-h-[50vh] overflow-y-auto">
                    Isso vai <strong>EXCLUIR PERMANENTEMENTE</strong> todos os dados:
                    <br /><br />
                    • {stats.pending} pendentes, {appointments.filter(a => a.status === "confirmed").length} confirmados
                    <br />
                    • Receita perdida: R$ {stats.revenue.toFixed(2)}
                    <br />
                    • Clientes, notificações, avaliações
                    <br /><br />
                    <strong className="text-destructive">Esta ação NÃO pode ser desfeita!</strong>
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogAction 
                    onClick={resetStats}
                  >
                    Confirmar Reset
                  </AlertDialogAction>
                  <AlertDialogCancel>Cancelar</AlertDialogCancel>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
          <h2 className="text-sm sm:text-base font-semibold text-foreground">Resumo Financeiro</h2>
          <div className="flex items-center gap-2 flex-wrap">
            <Select value={statsPeriod} onValueChange={setStatsPeriod}>
              <SelectTrigger className="w-[170px] h-8 text-xs border-primary/30 bg-card/60">
                <SelectValue placeholder="Período" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="today">Hoje</SelectItem>
                <SelectItem value="7days">Últimos 7 dias</SelectItem>
                <SelectItem value="30days">Últimos 30 dias</SelectItem>
                <SelectItem value="custom">Personalizado</SelectItem>
                <SelectItem value="all">Todo Período</SelectItem>
              </SelectContent>
            </Select>
            {statsPeriod === "custom" && (
              <div className="flex items-center gap-1.5">
                <Popover>
                  <PopoverTrigger asChild>
                    <Button variant="outline" size="sm" className="h-8 text-xs border-primary/30 bg-card/60 px-2">
                      <CalendarIcon className="w-3 h-3 mr-1" />
                      {statsCustomStartDate ? format(statsCustomStartDate, "dd/MM/yy") : "Início"}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0" align="start">
                    <Calendar
                      mode="single"
                      selected={statsCustomStartDate}
                      onSelect={setStatsCustomStartDate}
                      locale={ptBR}
                      className="p-3 pointer-events-auto"
                    />
                  </PopoverContent>
                </Popover>
                <span className="text-xs text-muted-foreground">até</span>
                <Popover>
                  <PopoverTrigger asChild>
                    <Button variant="outline" size="sm" className="h-8 text-xs border-primary/30 bg-card/60 px-2">
                      <CalendarIcon className="w-3 h-3 mr-1" />
                      {statsCustomEndDate ? format(statsCustomEndDate, "dd/MM/yy") : "Fim"}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0" align="end">
                    <Calendar
                      mode="single"
                      selected={statsCustomEndDate}
                      onSelect={setStatsCustomEndDate}
                      locale={ptBR}
                      className="p-3 pointer-events-auto"
                    />
                  </PopoverContent>
                </Popover>
              </div>
            )}
          </div>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 sm:gap-3 mb-4 sm:mb-6">
          <Card className="bg-card/40 backdrop-blur-xl border-primary/20">
            <CardContent className="p-2.5 sm:p-4 flex items-center gap-2 sm:gap-3">
              <div className="w-9 h-9 sm:w-11 sm:h-11 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0">
                <CalendarIcon className="w-4 h-4 sm:w-5 sm:h-5 text-primary" />
              </div>
              <div className="min-w-0">
                <p className="text-lg sm:text-2xl font-bold text-foreground">
                  {filteredStatsAppointments.filter(a => a.status !== 'cancelled').length}
                </p>
                <p className="text-[10px] sm:text-xs text-muted-foreground">
                  {statsPeriod === 'today' ? 'Hoje' : statsPeriod === '7days' ? '7 dias' : statsPeriod === '30days' ? '30 dias' : statsPeriod === 'all' ? 'Total' : 'Personalizado'}
                </p>
              </div>
            </CardContent>
          </Card>

          <Card className="bg-card/40 backdrop-blur-xl border-yellow-500/20">
            <CardContent className="p-2.5 sm:p-4 flex items-center gap-2 sm:gap-3">
              <div className="w-9 h-9 sm:w-11 sm:h-11 rounded-full bg-yellow-500/10 flex items-center justify-center flex-shrink-0">
                <Clock className="w-4 h-4 sm:w-5 sm:h-5 text-yellow-500" />
              </div>
              <div className="min-w-0">
                <p className="text-lg sm:text-2xl font-bold text-foreground">
                  {filteredStatsAppointments.filter(a => a.status === 'pending').length}
                </p>
                <p className="text-[10px] sm:text-xs text-muted-foreground">Pendentes</p>
              </div>
            </CardContent>
          </Card>

          <Card className="bg-card/40 backdrop-blur-xl border-blue-500/20">
            <CardContent className="p-2.5 sm:p-4 flex items-center gap-2 sm:gap-3">
              <div className="w-9 h-9 sm:w-11 sm:h-11 rounded-full bg-blue-500/10 flex items-center justify-center flex-shrink-0">
                <Check className="w-4 h-4 sm:w-5 sm:h-5 text-blue-500" />
              </div>
              <div className="min-w-0">
                <p className="text-lg sm:text-2xl font-bold text-foreground">
                  {filteredStatsAppointments.filter(a => a.status === 'confirmed' || a.status === 'completed').length}
                </p>
                <p className="text-[10px] sm:text-xs text-muted-foreground">Confirmados</p>
              </div>
            </CardContent>
          </Card>

          <Card className="bg-card/40 backdrop-blur-xl border-orange-500/20">
            <CardContent className="p-2.5 sm:p-4 flex items-center gap-2 sm:gap-3">
              <div className="w-9 h-9 sm:w-11 sm:h-11 rounded-full bg-orange-500/10 flex items-center justify-center flex-shrink-0">
                <XCircle className="w-4 h-4 sm:w-5 sm:h-5 text-orange-500" />
              </div>
              <div className="min-w-0">
                <p className="text-lg sm:text-2xl font-bold text-foreground">
                  {filteredStatsAppointments.filter(a => a.status === 'no_show').length}
                </p>
                <p className="text-[10px] sm:text-xs text-muted-foreground">Faltas</p>
              </div>
            </CardContent>
          </Card>

          <Card className="bg-card/40 backdrop-blur-xl border-primary/20">
            <CardContent className="p-2.5 sm:p-4 flex items-center gap-2 sm:gap-3">
              <div className="w-9 h-9 sm:w-11 sm:h-11 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0">
                <BarChart3 className="w-4 h-4 sm:w-5 sm:h-5 text-primary" />
              </div>
              <div className="min-w-0">
                <p className="text-base sm:text-xl font-bold text-primary">
                  R$ {filteredStatsAppointments
                    .filter(a => (a.status === 'confirmed' || a.status === 'completed') && a.payment_method !== 'subscription')
                    .reduce((sum, a) => sum + getServicesTotal(a.services, a.notes, !!(a.used_referral_redemption_id || a.used_store_redemption_id), a.appointment_time, a.appointment_date, extraFeeConfig), 0)
                    .toFixed(0)}
                </p>
                <p className="text-[10px] sm:text-xs text-muted-foreground">Receita</p>
              </div>
            </CardContent>
          </Card>

          <Card className="bg-card/40 backdrop-blur-xl border-amber-500/20">
            <CardContent className="p-2.5 sm:p-4 flex items-center gap-2 sm:gap-3">
              <div className="w-9 h-9 sm:w-11 sm:h-11 rounded-full bg-amber-500/10 flex items-center justify-center flex-shrink-0">
                <Crown className="w-4 h-4 sm:w-5 sm:h-5 text-amber-500" />
              </div>
              <div className="min-w-0">
                <p className="text-lg sm:text-2xl font-bold text-foreground">
                  {activeSubscriptions.filter(s => s.is_active).length}
                </p>
                <p className="text-[10px] sm:text-xs text-muted-foreground">Assinantes Ativos</p>
              </div>
            </CardContent>
          </Card>
        </div>
            {/* Pending Appointments Section - Always visible at top */}
            {appointments.filter(a => a.status === "pending").length > 0 && (
              <Card className="bg-yellow-500/5 backdrop-blur-xl border-yellow-500/30">
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2 text-yellow-500">
                    <Clock className="w-5 h-5" />
                    Pedidos Aguardando Aprovação ({appointments.filter(a => a.status === "pending").length})
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {appointments
                    .filter(a => a.status === "pending")
                    .sort((a, b) => {
                      const dateA = new Date(`${a.appointment_date}T${a.appointment_time}`);
                      const dateB = new Date(`${b.appointment_date}T${b.appointment_time}`);
                      return dateA.getTime() - dateB.getTime();
                    })
                    .map((appointment) => (
                    <div 
                      key={appointment.id} 
                      className="flex flex-col gap-3 p-3 sm:p-4 rounded-lg bg-card/40 border border-yellow-500/20"
                    >
                      <div className="flex items-start gap-3">
                        <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-xl bg-yellow-500/10 flex flex-col items-center justify-center flex-shrink-0">
                          <span className="text-base sm:text-lg font-bold text-yellow-500">
                            {format(parseISO(appointment.appointment_date), "dd")}
                          </span>
                          <span className="text-[10px] sm:text-xs text-yellow-500 uppercase">
                            {format(parseISO(appointment.appointment_date), "MMM", { locale: ptBR })}
                          </span>
                        </div>
                        <div className="flex-1 min-w-0">
                          <h3 className="font-semibold text-foreground flex items-center gap-2 text-sm sm:text-base flex-wrap">
                            <Users className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-yellow-500 flex-shrink-0" />
                            <span className="truncate">{getClientDisplayInfo(appointment).name}</span>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-5 w-5 sm:h-6 sm:w-6 p-0 text-muted-foreground hover:text-primary flex-shrink-0"
                              onClick={() => {
                                setRenamingAppointment(appointment);
                                setRenameClientName(getClientDisplayInfo(appointment).name);
                              }}
                              title="Editar nome do cliente neste agendamento"
                            >
                              <Pencil className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                            </Button>
                            {(() => {
                              const subscription = getEffectiveSubscription(appointment);
                              if (subscription) {
                                const hasCredits = isCoveredBySubscription(appointment) || hasRemainingCuts(subscription);
                                return (
                                  <Badge 
                                    variant="outline" 
                                    className={cn(
                                      "text-[10px] px-1.5 py-0.5 flex items-center gap-1",
                                      hasCredits 
                                        ? "border-amber-500/50 bg-amber-500/10 text-amber-400" 
                                        : "border-red-500/50 bg-red-500/10 text-red-400"
                                    )}
                                  >
                                    <Crown className="w-3 h-3" />
                                    {hasCredits 
                                      ? `Assinante (${subscription.cuts_used_this_month}/${subscription.monthly_cuts_limit})` 
                                      : "Limite atingido"}
                                  </Badge>
                                );
                              }
                              return null;
                            })()}
                          </h3>
                          <p className="text-xs sm:text-sm text-muted-foreground truncate">{getClientDisplayInfo(appointment).phone}</p>
                          <div className="flex flex-wrap items-center gap-2 sm:gap-4 mt-1 text-xs sm:text-sm text-muted-foreground">
                            <span className="flex items-center gap-1">
                              <Clock className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                              {appointment.appointment_time.slice(0, 5)}
                            </span>
                            <span className="flex items-center gap-1">
                              <Scissors className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                              <span className="truncate max-w-[150px] sm:max-w-none">{getServicesNames(appointment.services)}</span>
                            </span>
                            {/* Payment Method Badge */}
                            {(() => {
                              if (appointment.used_referral_redemption_id || appointment.used_store_redemption_id) {
                                return (
                                  <Badge 
                                    variant="outline" 
                                    className="text-[10px] px-1.5 py-0.5 flex items-center gap-1 text-purple-500 bg-purple-500/10 border-purple-500/30"
                                  >
                                    <Gift className="w-3 h-3" />
                                    {appointment.notes?.includes('Cupom:') ? 'Cupom' : 'Prêmio'}
                                  </Badge>
                                );
                              }
                              
                              const paymentInfo = getPaymentMethodInfo(appointment.payment_method);
                              return (
                                <Badge 
                                  variant="outline" 
                                  className={`text-[10px] px-1.5 py-0.5 flex items-center gap-1 ${paymentInfo.color}`}
                                >
                                  {paymentInfo.icon === "pix" && <img src={pixIcon} alt="PIX" className="w-3 h-3" />}
                                  {paymentInfo.icon === "cash" && <Banknote className="w-3 h-3" />}
                                  {paymentInfo.icon === "card" && <CreditCard className="w-3 h-3" />}
                                  {paymentInfo.icon === "reception" && <Store className="w-3 h-3" />}
                                  {paymentInfo.label}
                                </Badge>
                              );
                            })()}
                            {(() => {
                              if (isCoveredBySubscription(appointment)) {
                                return (
                                  <span className="font-bold text-green-500 flex items-center gap-1">
                                    <Check className="w-3 h-3" /> Incluso
                                  </span>
                                );
                              }
                              const total = getServicesTotal(appointment.services, appointment.notes, !!(appointment?.used_referral_redemption_id || appointment?.used_store_redemption_id), appointment.appointment_time, appointment.appointment_date, extraFeeConfig);
                              return (
                                <span className="inline-flex items-center gap-2 flex-wrap">
                                  <span className="font-bold text-primary">R$ {total.toFixed(2)}</span>
                                  {appointment.pendingCatalogSync && (
                                    <button
                                      type="button"
                                      onClick={() => syncAppointmentCatalogPrice(appointment.pendingCatalogSync!)}
                                      className="text-[10px] px-1.5 py-0.5 rounded border border-amber-500/40 bg-amber-500/10 text-amber-400 hover:bg-amber-500/20 transition-colors"
                                      title="O preço desse serviço foi alterado após o agendamento. Clique para atualizar."
                                    >
                                      Atualizar p/ tabela
                                    </button>
                                  )}
                                </span>
                              );
                            })()}
                          </div>
                        </div>
                      </div>
                      
                      <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
                        <AlertDialog>
                          <AlertDialogTrigger asChild>
                            <Button 
                              size="sm" 
                              className="bg-green-600 hover:bg-green-700 text-white h-8 sm:h-9 px-2.5 sm:px-3 text-xs sm:text-sm flex-1 sm:flex-none"
                            >
                              <Check className="w-3.5 h-3.5 sm:w-4 sm:h-4 sm:mr-1" />
                              <span className="hidden sm:inline">Aceitar</span>
                            </Button>
                          </AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle>Confirmar Agendamento</AlertDialogTitle>
                              <AlertDialogDescription>
                                Deseja confirmar o agendamento de {getClientDisplayInfo(appointment).name} para {format(parseISO(appointment.appointment_date), "dd/MM/yyyy")} às {appointment.appointment_time.slice(0, 5)}?
                              </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogAction 
                                onClick={() => updateAppointmentStatus(appointment.id, "confirmed")}
                                className="text-green-500"
                              >
                                Confirmar
                              </AlertDialogAction>
                              <AlertDialogCancel>Cancelar</AlertDialogCancel>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                        
                        <AlertDialog>
                          <AlertDialogTrigger asChild>
                            <Button 
                              size="sm" 
                              variant="outline"
                              className="border-red-500/50 text-red-500 hover:bg-red-500/10 h-8 sm:h-9 px-2.5 sm:px-3 text-xs sm:text-sm flex-1 sm:flex-none"
                            >
                              <X className="w-3.5 h-3.5 sm:w-4 sm:h-4 sm:mr-1" />
                              <span className="hidden sm:inline">Recusar</span>
                            </Button>
                          </AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle>Recusar Agendamento</AlertDialogTitle>
                              <AlertDialogDescription>
                                Tem certeza que deseja recusar o agendamento de {getClientDisplayInfo(appointment).name}? Esta ação não pode ser desfeita.
                              </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogAction 
                                onClick={() => updateAppointmentStatus(appointment.id, "cancelled")}
                              >
                                Recusar
                              </AlertDialogAction>
                              <AlertDialogCancel>Voltar</AlertDialogCancel>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>

                        <AlertDialog>
                          <AlertDialogTrigger asChild>
                            <Button 
                              size="sm" 
                              variant="outline"
                              className="border-destructive/50 text-destructive hover:bg-destructive/10 h-8 sm:h-9 px-2.5 sm:px-3 text-xs sm:text-sm"
                            >
                              <Trash2 className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                            </Button>
                          </AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle>Excluir Agendamento</AlertDialogTitle>
                              <AlertDialogDescription>
                                Tem certeza que deseja excluir permanentemente o agendamento de {getClientDisplayInfo(appointment).name}? Esta ação não pode ser desfeita.
                              </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogAction 
                                onClick={() => deleteAppointment(appointment.id)}
                              >
                                Excluir
                              </AlertDialogAction>
                              <AlertDialogCancel>Cancelar</AlertDialogCancel>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>

                        <WhatsAppButton
                          phone={getClientDisplayInfo(appointment).phone !== "Sem telefone" ? getClientDisplayInfo(appointment).phone : ""}
                          message={getAppointmentConfirmationMessage(appointment)}
                          disabled={getClientDisplayInfo(appointment).phone === "Sem telefone"}
                        />
                      </div>
                    </div>
                  ))}
                </CardContent>
              </Card>
            )}

            {/* All Appointments Section */}
            <div className="flex flex-col gap-3 mb-4">
              {/* Client Search */}
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <Input
                  type="text"
                  placeholder="Pesquisar cliente por nome ou telefone..."
                  value={clientSearch}
                  onChange={(e) => setClientSearch(e.target.value)}
                  className="pl-9 bg-card/40 border-primary/20 text-sm h-10"
                />
                {clientSearch && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="absolute right-1 top-1/2 -translate-y-1/2 h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
                    onClick={() => setClientSearch("")}
                  >
                    <X className="w-4 h-4" />
                  </Button>
                )}
              </div>
              
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 sm:gap-4">
                <input
                  type="date"
                  value={filterDate}
                  onChange={(e) => setFilterDate(e.target.value)}
                  className="bg-card/40 border border-primary/20 rounded-lg px-3 sm:px-4 py-2 text-foreground text-sm w-full sm:w-auto"
                />
                <Button variant="outline" onClick={() => { setFilterDate(""); setClientSearch(""); }} className="w-full sm:w-auto">
                  Ver Todos
                </Button>
                <Button 
                  variant="outline" 
                  onClick={() => navigate("/admin/history")} 
                  className="w-full sm:w-auto gap-2"
                >
                  <History className="w-4 h-4" />
                  Histórico Completo
                </Button>
              </div>

              {/* Search results info */}
              {clientSearch.trim() && (
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Search className="w-3.5 h-3.5" />
                  <span>
                    {filteredAppointments.length} resultado(s) para "<strong className="text-foreground">{clientSearch}</strong>"
                  </span>
                </div>
              )}
            </div>

          <Sheet>
            <SheetTrigger asChild>
              <Button variant="outline" className="flex items-center gap-2 border-primary/30 bg-card/60 hover:bg-primary/10">
                <Menu className="w-5 h-5" />
                <span className="text-sm font-medium">Menu</span>
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="w-[280px] p-0">
              <SheetHeader className="p-4 border-b text-left">
                <SheetTitle>Menu Administrativo</SheetTitle>
              </SheetHeader>
              <div className="overflow-y-auto h-[calc(100vh-5rem)] p-3">
                <TabsList className="flex flex-col w-full h-auto bg-transparent p-0 gap-1 items-stretch">
                  <TabsTrigger value="appointments" className="justify-start data-[state=active]:bg-primary data-[state=active]:text-primary-foreground flex items-center gap-3 px-4 py-3 text-sm rounded-lg w-full" title="Agendamentos">
                    <Scissors className="w-5 h-5 shrink-0" />
                    <span>Agenda</span>
                  </TabsTrigger>
                  <TabsTrigger value="ai-assistant" className="justify-start data-[state=active]:bg-primary data-[state=active]:text-primary-foreground flex items-center gap-3 px-4 py-3 text-sm rounded-lg w-full" title="Assistente IA">
                    <img src={whatsappIcon} alt="WhatsApp" className="w-5 h-5 shrink-0 object-contain" />
                    <span>Assistente IA</span>
                  </TabsTrigger>
                  <TabsTrigger value="schedule" className="justify-start data-[state=active]:bg-primary data-[state=active]:text-primary-foreground flex items-center gap-3 px-4 py-3 text-sm rounded-lg w-full" title="Horários">
                    <Lock className="w-5 h-5 shrink-0" />
                    <span>Horários</span>
                  </TabsTrigger>
                  <TabsTrigger value="subscriptions" className="justify-start data-[state=active]:bg-primary data-[state=active]:text-primary-foreground flex items-center gap-3 px-4 py-3 text-sm rounded-lg w-full" title="Assinaturas">
                    <Crown className="w-5 h-5 shrink-0" />
                    <span>Assinaturas</span>
                  </TabsTrigger>
                  <TabsTrigger value="subscribers-history" className="justify-start data-[state=active]:bg-primary data-[state=active]:text-primary-foreground flex items-center gap-3 px-4 py-3 text-sm rounded-lg w-full" title="Histórico de Assinaturas">
                    <History className="w-5 h-5 shrink-0" />
                    <span>Hist. Assinaturas</span>
                  </TabsTrigger>
                  <TabsTrigger value="reports" className="justify-start data-[state=active]:bg-primary data-[state=active]:text-primary-foreground flex items-center gap-3 px-4 py-3 text-sm rounded-lg w-full" title="Relatórios">
                    <BarChart3 className="w-5 h-5 shrink-0" />
                    <span>Relatórios</span>
                  </TabsTrigger>
                  <TabsTrigger value="gallery" className="justify-start data-[state=active]:bg-primary data-[state=active]:text-primary-foreground flex items-center gap-3 px-4 py-3 text-sm rounded-lg w-full" title="Galeria">
                    <Image className="w-5 h-5 shrink-0" />
                    <span>Galeria</span>
                  </TabsTrigger>
                  <TabsTrigger value="clients" className="justify-start data-[state=active]:bg-primary data-[state=active]:text-primary-foreground flex items-center gap-3 px-4 py-3 text-sm rounded-lg w-full" title="Clientes">
                    <UserCheck className="w-5 h-5 shrink-0" />
                    <span>Clientes</span>
                  </TabsTrigger>
                  <TabsTrigger value="loyalty" className="justify-start data-[state=active]:bg-primary data-[state=active]:text-primary-foreground flex items-center gap-3 px-4 py-3 text-sm rounded-lg w-full" title="Premiações">
                    <Trophy className="w-5 h-5 shrink-0" />
                    <span>Premiações</span>
                  </TabsTrigger>
                  <TabsTrigger value="referrals" className="justify-start data-[state=active]:bg-primary data-[state=active]:text-primary-foreground flex items-center gap-3 px-4 py-3 text-sm rounded-lg w-full" title="Indicações">
                    <Gift className="w-5 h-5 shrink-0" />
                    <span>Indicações</span>
                  </TabsTrigger>
                  <TabsTrigger value="store" className="justify-start data-[state=active]:bg-primary data-[state=active]:text-primary-foreground flex items-center gap-3 px-4 py-3 text-sm rounded-lg w-full" title="Loja de Produtos">
                    <Store className="w-5 h-5 shrink-0" />
                    <span>Loja de Produtos</span>
                  </TabsTrigger>
                  <TabsTrigger value="redemptions" className="justify-start data-[state=active]:bg-primary data-[state=active]:text-primary-foreground flex items-center gap-3 px-4 py-3 text-sm rounded-lg w-full" title="Resgates">
                    <ShoppingBag className="w-5 h-5 shrink-0" />
                    <span>Resgates</span>
                  </TabsTrigger>
                  <TabsTrigger value="services" className="justify-start data-[state=active]:bg-primary data-[state=active]:text-primary-foreground flex items-center gap-3 px-4 py-3 text-sm rounded-lg w-full" title="Serviços">
                    <Settings className="w-5 h-5 shrink-0" />
                    <span>Serviços</span>
                  </TabsTrigger>
                  <TabsTrigger value="reminders" className="justify-start data-[state=active]:bg-primary data-[state=active]:text-primary-foreground flex items-center gap-3 px-4 py-3 text-sm rounded-lg w-full" title="Lembretes">
                    <Bell className="w-5 h-5 shrink-0" />
                    <span>Lembretes</span>
                  </TabsTrigger>
                  <TabsTrigger value="data" className="justify-start data-[state=active]:bg-primary data-[state=active]:text-primary-foreground flex items-center gap-3 px-4 py-3 text-sm rounded-lg w-full" title="Dados">
                    <Download className="w-5 h-5 shrink-0" />
                    <span>Dados</span>
                  </TabsTrigger>
                </TabsList>
              </div>
            </SheetContent>
          </Sheet>

            {loading ? (
              <div className="space-y-3">
                {[1, 2, 3, 4].map(i => (
                  <Card key={i} className="bg-card/40 border-primary/10">
                    <CardContent className="p-4">
                      <div className="flex items-center gap-4 animate-pulse">
                        <div className="h-10 w-10 rounded-full bg-muted" />
                        <div className="flex-1 space-y-2">
                          <div className="h-4 bg-muted rounded w-1/3" />
                          <div className="h-3 bg-muted rounded w-1/4" />
                        </div>
                        <div className="h-8 w-20 bg-muted rounded" />
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            ) : filteredAppointments.length === 0 ? (
              <Card className="bg-card/40 backdrop-blur-xl border-primary/20">
                <CardContent className="py-12 text-center">
                  <p className="text-muted-foreground">Nenhum agendamento encontrado</p>
                </CardContent>
              </Card>
            ) : (
              <div className="space-y-4">
                {/* Active Appointments Section */}
                {activeAppointments.length > 0 && (
                  <div className="space-y-3">
                    <div className="flex items-center gap-2 text-sm font-medium text-primary">
                      <Clock className="w-4 h-4" />
                      <span>Agendamentos Ativos ({activeAppointments.length})</span>
                    </div>
                    {activeAppointments.map((appointment) => (
                  <Card key={appointment.id} className="bg-card/40 backdrop-blur-xl border-primary/20">
                    <CardContent className="p-3 sm:p-4">
                      <div className="flex flex-col gap-3 sm:gap-4">
                        <div className="flex items-start gap-3">
                          <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-xl bg-primary/10 flex flex-col items-center justify-center flex-shrink-0">
                            <span className="text-base sm:text-lg font-bold text-primary">
                              {format(parseISO(appointment.appointment_date), "dd")}
                            </span>
                            <span className="text-[10px] sm:text-xs text-primary uppercase">
                              {format(parseISO(appointment.appointment_date), "MMM", { locale: ptBR })}
                            </span>
                          </div>
                          <div className="flex-1 min-w-0">
                            <h3 className="font-semibold text-foreground flex items-center gap-1.5 sm:gap-2 text-sm sm:text-base flex-wrap">
                              <Users className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-primary flex-shrink-0" />
                              <span className="truncate">{getClientDisplayInfo(appointment).name}</span>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-5 w-5 sm:h-6 sm:w-6 p-0 text-muted-foreground hover:text-primary flex-shrink-0"
                                onClick={() => {
                                  setRenamingAppointment(appointment);
                                  setRenameClientName(getClientDisplayInfo(appointment).name);
                                }}
                                title="Editar nome do cliente neste agendamento"
                              >
                                <Pencil className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-5 w-5 sm:h-6 sm:w-6 p-0 text-muted-foreground hover:text-primary flex-shrink-0"
                                onClick={() => setSelectedCustomerId(appointment.user_id)}
                                title="Ver histórico do cliente"
                              >
                                <History className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                              </Button>
                              {(() => {
                                const subscription = getEffectiveSubscription(appointment);
                                if (subscription) {
                                  const hasCredits = isCoveredBySubscription(appointment) || hasRemainingCuts(subscription);
                                  return (
                                    <Badge 
                                      variant="outline" 
                                      className={cn(
                                        "text-[10px] px-1.5 py-0.5 flex items-center gap-1",
                                        hasCredits 
                                          ? "border-amber-500/50 bg-amber-500/10 text-amber-400" 
                                          : "border-red-500/50 bg-red-500/10 text-red-400"
                                      )}
                                    >
                                      <Crown className="w-3 h-3" />
                                      {hasCredits 
                                        ? `${subscription.cuts_used_this_month}/${subscription.monthly_cuts_limit}` 
                                        : "Limite"}
                                    </Badge>
                                  );
                                }
                                return null;
                              })()}
                            </h3>
                            <p className="text-xs sm:text-sm text-muted-foreground truncate">{getClientDisplayInfo(appointment).phone}</p>
                            <div className="flex flex-wrap items-center gap-2 sm:gap-4 mt-1 text-xs sm:text-sm text-muted-foreground">
                              <span className="flex items-center gap-1">
                                <Clock className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                                {appointment.appointment_time.slice(0, 5)}
                              </span>
                              <span className="flex items-center gap-1">
                                <Scissors className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                                <span className="truncate max-w-[150px] sm:max-w-none">{getServicesNames(appointment.services)}</span>
                              </span>
                              {/* Payment Method Badge */}
                              {(() => {
                                if (appointment.used_referral_redemption_id || appointment.used_store_redemption_id) {
                                  return (
                                    <Badge 
                                      variant="outline" 
                                      className="text-[10px] px-1.5 py-0.5 flex items-center gap-1 text-purple-500 bg-purple-500/10 border-purple-500/30"
                                    >
                                      <Gift className="w-3 h-3" />
                                      {appointment.notes?.includes('Cupom:') ? 'Cupom' : 'Prêmio'}
                                    </Badge>
                                  );
                                }
                                
                                const paymentInfo = getPaymentMethodInfo(appointment.payment_method);
                                return (
                                  <Badge 
                                    variant="outline" 
                                    className={`text-[10px] px-1.5 py-0.5 flex items-center gap-1 ${paymentInfo.color}`}
                                  >
                                    {paymentInfo.icon === "pix" && <img src={pixIcon} alt="PIX" className="w-3 h-3" />}
                                    {paymentInfo.icon === "cash" && <Banknote className="w-3 h-3" />}
                                    {paymentInfo.icon === "card" && <CreditCard className="w-3 h-3" />}
                                    {paymentInfo.icon === "reception" && <Store className="w-3 h-3" />}
                                    {paymentInfo.label}
                                  </Badge>
                                );
                              })()}
                              {(() => {
                                // If paid via subscription, show R$ 0
                                if (appointment.payment_method === 'subscription') {
                                  return (
                                    <span className="font-bold text-green-500 flex items-center gap-1">
                                      <Check className="w-3 h-3" /> Assinatura (R$ 0)
                                    </span>
                                  );
                                }
                                if (isCoveredBySubscription(appointment)) {
                                  return (
                                    <span className="font-bold text-green-500 flex items-center gap-1">
                                      <Check className="w-3 h-3" /> Incluso
                                    </span>
                                  );
                                }
                              const total = getServicesTotal(appointment.services, appointment.notes, !!(appointment?.used_referral_redemption_id || appointment?.used_store_redemption_id), appointment.appointment_time, appointment.appointment_date, extraFeeConfig);
                              return (
                                <span className="inline-flex items-center gap-2 flex-wrap">
                                  <span className="font-bold text-primary">R$ {total.toFixed(2)}</span>
                                  {appointment.pendingCatalogSync && (
                                    <button
                                      type="button"
                                      onClick={() => syncAppointmentCatalogPrice(appointment.pendingCatalogSync!)}
                                      className="text-[10px] px-1.5 py-0.5 rounded border border-amber-500/40 bg-amber-500/10 text-amber-400 hover:bg-amber-500/20 transition-colors"
                                      title="O preço desse serviço foi alterado após o agendamento. Clique para atualizar."
                                    >
                                      Atualizar p/ tabela
                                    </button>
                                  )}
                                </span>
                              );
                            })()}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 sm:gap-3 pt-2 sm:pt-0 border-t sm:border-0 border-border">
                        <Badge variant="outline" className={`${statusColors[appointment.status]} text-xs`}>
                          {statusLabels[appointment.status]}
                        </Badge>

                        {(() => {
                          if (isCoveredBySubscription(appointment)) {
                            return <span className="font-bold text-green-500 text-sm sm:text-base">Incluso</span>;
                          }
                          const total2 = getServicesTotal(appointment.services, appointment.notes, !!(appointment?.used_referral_redemption_id || appointment?.used_store_redemption_id), appointment.appointment_time, appointment.appointment_date, extraFeeConfig);
                          return (
                            <span className="font-bold text-primary text-sm sm:text-base">R$ {total2.toFixed(2)}</span>
                          );
                        })()}

                          <Select
                            value={appointment.status}
                            onValueChange={(value) => {
                              if (value === "cancelled") {
                                setAppointmentToCancel(appointment);
                                return;
                              }
                              updateAppointmentStatus(appointment.id, value);
                            }}
                          >
                            <SelectTrigger className="w-[110px] sm:w-32 h-7 sm:h-8 bg-card/60 text-xs sm:text-sm">
                              <SelectValue placeholder="Status" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="pending">Pendente</SelectItem>
                              <SelectItem value="confirmed">Confirmado</SelectItem>
                              <SelectItem value="completed">Concluído</SelectItem>
                              <SelectItem value="cancelled">Cancelado</SelectItem>
                              <SelectItem value="no_show">Falta</SelectItem>
                            </SelectContent>
                          </Select>

                          {appointment.payment_method === 'subscription' ? (
                            <span className="inline-flex items-center h-7 sm:h-8 px-3 rounded-md text-xs sm:text-sm font-medium bg-green-500/20 text-green-700 dark:text-green-400 border border-green-500/30">
                              ✓ Pago
                            </span>
                          ) : (
                            <Select
                              value={appointment.payment_status}
                              onValueChange={(value) => updatePaymentStatus(appointment.id, value)}
                            >
                              <SelectTrigger className={cn(
                                "w-[120px] sm:w-32 h-7 sm:h-8 text-xs sm:text-sm font-medium",
                                appointment.payment_status === 'pending' && "bg-yellow-500/20 text-yellow-700 dark:text-yellow-400 border-yellow-500/30",
                                (appointment.payment_status === 'paid_pix' || appointment.payment_status === 'paid_cash' || appointment.payment_status === 'paid_card' || appointment.payment_status === 'paid_reception' || appointment.payment_status === 'paid') && "bg-green-500/20 text-green-700 dark:text-green-400 border-green-500/30",
                                appointment.payment_status === 'refunded' && "bg-red-500/20 text-red-700 dark:text-red-400 border-red-500/30"
                              )}>
                                <SelectValue placeholder="Pagamento" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="pending" className="text-yellow-700 dark:text-yellow-400">Aguardando</SelectItem>
                                <SelectItem value="paid_pix" className="text-green-700 dark:text-green-400">Pago PIX</SelectItem>
                                <SelectItem value="paid_cash" className="text-green-700 dark:text-green-400">Pago Dinheiro</SelectItem>
                                <SelectItem value="paid_card" className="text-blue-700 dark:text-blue-400">Pago Cartão</SelectItem>
                                <SelectItem value="paid_reception" className="text-amber-700 dark:text-amber-400">Pago Recepção</SelectItem>
                                <SelectItem value="refunded" className="text-red-700 dark:text-red-400">Reembolsado</SelectItem>
                              </SelectContent>
                            </Select>
                          )}

                          <WhatsAppButton
                            phone={getClientDisplayInfo(appointment).phone !== "Sem telefone" ? getClientDisplayInfo(appointment).phone : ""}
                            message={getAppointmentConfirmationMessage(appointment)}
                            disabled={getClientDisplayInfo(appointment).phone === "Sem telefone"}
                          />

                          <AlertDialog>
                            <AlertDialogTrigger asChild>
                              <Button 
                                size="sm" 
                                variant="outline"
                                className="border-destructive/50 text-destructive hover:bg-destructive/10 h-7 sm:h-8 px-2"
                              >
                                <Trash2 className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                              </Button>
                            </AlertDialogTrigger>
                            <AlertDialogContent>
                              <AlertDialogHeader>
                                <AlertDialogTitle>Excluir Agendamento</AlertDialogTitle>
                                <AlertDialogDescription>
                                  Tem certeza que deseja excluir permanentemente o agendamento de {getClientDisplayInfo(appointment).name}? Esta ação não pode ser desfeita.
                                </AlertDialogDescription>
                              </AlertDialogHeader>
                              <AlertDialogFooter>
                                <AlertDialogAction 
                                  onClick={() => deleteAppointment(appointment.id)}
                                >
                                  Excluir
                                </AlertDialogAction>
                                <AlertDialogCancel>Cancelar</AlertDialogCancel>
                              </AlertDialogFooter>
                            </AlertDialogContent>
                          </AlertDialog>
                        </div>
                      </div>
                    </CardContent>
                    </Card>
                  ))}
                  </div>
                )}

                {/* Finalizados Section - Compact */}
                {allCompletedAppointments.length > 0 && (
                  <div className="space-y-2 mt-4">
                    <div className="flex items-center gap-3 py-1">
                      <div className="flex-1 h-px bg-muted-foreground/20" />
                      <span className="text-xs text-muted-foreground flex items-center gap-1.5">
                        <CheckCircle className="w-3 h-3" />
                        Finalizados ({completedAppointments.length})
                      </span>
                      <div className="flex-1 h-px bg-muted-foreground/20" />
                    </div>

                    {/* Compact filter bar */}
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {[
                        { value: "today", label: "Hoje" },
                        { value: "7days", label: "7d" },
                        { value: "30days", label: "30d" },
                        { value: "all", label: "Todos" },
                      ].map(opt => (
                        <Button
                          key={opt.value}
                          variant={completedDateFilter === opt.value ? "default" : "ghost"}
                          size="sm"
                          className="h-6 text-[10px] px-2 rounded-full"
                          onClick={() => setCompletedDateFilter(opt.value)}
                        >
                          {opt.label}
                        </Button>
                      ))}
                      <input
                        type="month"
                        value={completedDateFilter === "month" ? completedCustomMonth : ""}
                        onChange={(e) => {
                          setCompletedCustomMonth(e.target.value);
                          setCompletedDateFilter("month");
                        }}
                        className="h-6 text-[10px] px-2 rounded-full border border-input bg-card/30 text-foreground w-[100px]"
                        style={{ colorScheme: "dark" }}
                      />
                      <Select value={completedFilter} onValueChange={setCompletedFilter}>
                        <SelectTrigger className="w-[90px] h-6 text-[10px] bg-card/30 border-muted-foreground/20 rounded-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">Todos</SelectItem>
                          <SelectItem value="completed">Concluídos</SelectItem>
                          <SelectItem value="cancelled">Cancelados</SelectItem>
                          <SelectItem value="no_show">Faltas</SelectItem>
                        </SelectContent>
                      </Select>
                      <input
                        type="text"
                        placeholder="Buscar cliente..."
                        value={completedSearchTerm}
                        onChange={(e) => setCompletedSearchTerm(e.target.value)}
                        className="h-6 text-[10px] px-2 rounded-full border border-input bg-card/30 text-foreground w-[100px] sm:w-[120px]"
                      />
                    </div>

                    {/* Compact list rows */}
                    <div className="space-y-1">
                      {completedAppointments.slice(0, completedShowCount).map((appointment) => (
                        <div
                          key={appointment.id}
                          onClick={() => {
                            setSelectedCompletedAppointment(appointment);
                          }}
                          className="flex items-center gap-2 px-3 py-2 rounded-lg bg-card/15 border border-muted-foreground/10 opacity-70 text-xs cursor-pointer hover:bg-card/25 transition-colors"
                        >
                          <span className="text-muted-foreground font-medium w-10 flex-shrink-0">
                            {format(parseISO(appointment.appointment_date), "dd/MM")}
                          </span>
                          <span className="text-muted-foreground w-10 flex-shrink-0">
                            {appointment.appointment_time.slice(0, 5)}
                          </span>
                          <span className="flex-1 truncate text-foreground/70">
                            {getClientDisplayInfo(appointment).name}
                          </span>
                          <span className="truncate max-w-[80px] text-muted-foreground hidden sm:inline">
                            {getServicesNames(appointment.services)}
                          </span>
                          <div className="flex flex-col items-end sm:flex-row sm:items-center sm:gap-1.5">
                            {(() => {
                              const nightAmt = getNightSurcharge(appointment.notes, appointment.appointment_time);
                              const extraAmt = getExtraFeeFromNotes(appointment.notes, appointment.appointment_date, nightAmt > 0, extraFeeConfig);
                              const feeTotal = nightAmt + extraAmt;
                              const isPaid = appointment.payment_status?.startsWith("paid_");
                              const adj = revenueAdjustments.find(r => r.appointment_id === appointment.id);
                              return (
                                <>
                                  {feeTotal > 0 && (
                                    <Badge variant="outline" className="text-[9px] px-1.5 py-0 h-4 border-amber-500/40 text-amber-500 bg-amber-500/10">
                                      {nightAmt > 0 ? `🌙 +R${nightAmt.toFixed(0)}` : `💰 +R${extraAmt.toFixed(0)}`}
                                    </Badge>
                                  )}
                                  {(appointment.status === "cancelled" || appointment.status === "no_show") && isPaid && (
                                    <Badge variant="outline" className="text-[9px] px-1.5 py-0 h-4 border-green-500/40 text-green-500 bg-green-500/10">
                                      ✓ Pago R${(adj ? adj.adjusted_value : feeTotal || 5).toFixed(0)}
                                    </Badge>
                                  )}
                                </>
                              );
                            })()}
                            <Badge className={cn("text-[9px] px-1.5 py-0 h-4", statusColors[appointment.status as keyof typeof statusColors])}>
                              {statusLabels[appointment.status as keyof typeof statusLabels]}
                            </Badge>
                            {appointment.status === "cancelled" && appointment.updated_at && (
                              <span className="text-[9px] sm:text-[10px] text-muted-foreground whitespace-nowrap hidden xs:inline-block mt-1 sm:mt-0">
                                Cancelado em: {format(parseISO(appointment.updated_at), "dd/MM 'às' HH:mm", { locale: ptBR })}
                              </span>
                            )}
                          </div>
                          {appointment.status === "completed" && (
                            <AlertDialog>
                              <AlertDialogTrigger asChild>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-5 w-5 p-0 text-orange-500 hover:bg-orange-500/10 z-10 relative"
                                  title="Marcar falta"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <XCircle className="w-3 h-3" />
                                </Button>
                              </AlertDialogTrigger>
                              <AlertDialogContent>
                                <AlertDialogHeader>
                                  <AlertDialogTitle>Marcar como Falta</AlertDialogTitle>
                                  <AlertDialogDescription>
                                    Deseja marcar o agendamento de {getClientDisplayInfo(appointment).name} como falta?
                                  </AlertDialogDescription>
                                </AlertDialogHeader>
                                <AlertDialogFooter>
                                  <AlertDialogAction 
                                    onClick={() => updateAppointmentStatus(appointment.id, "no_show")}
                                    className="text-orange-500"
                                  >
                                    Marcar Falta
                                  </AlertDialogAction>
                                  <AlertDialogCancel>Cancelar</AlertDialogCancel>
                                </AlertDialogFooter>
                              </AlertDialogContent>
                            </AlertDialog>
                          )}
                          {(appointment.status === "no_show" || appointment.status === "completed" || appointment.status === "cancelled") && (
                            <AlertDialog>
                              <AlertDialogTrigger asChild>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-5 w-5 p-0 text-destructive hover:bg-destructive/10 z-10 relative"
                                  title="Excluir agendamento e devolver crédito"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <Trash2 className="w-3 h-3" />
                                </Button>
                              </AlertDialogTrigger>
                              <AlertDialogContent>
                                <AlertDialogHeader>
                                  <AlertDialogTitle>Excluir Agendamento Finalizado</AlertDialogTitle>
                                  <AlertDialogDescription>
                                    {appointment.payment_method === 'subscription'
                                      ? `Deseja excluir o agendamento de ${getClientDisplayInfo(appointment).name}? O crédito semanal da assinatura será devolvido, permitindo que ele reagende na mesma semana.`
                                      : `Deseja excluir permanentemente o agendamento de ${getClientDisplayInfo(appointment).name}? Esta ação não pode ser desfeita.`
                                    }
                                  </AlertDialogDescription>
                                </AlertDialogHeader>
                                <AlertDialogFooter>
                                  <AlertDialogAction
                                    onClick={() => deleteFinalizedAndRestoreCredit(appointment)}
                                    className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                                  >
                                    {appointment.payment_method === 'subscription' ? 'Excluir e Devolver Crédito' : 'Excluir'}
                                  </AlertDialogAction>
                                  <AlertDialogCancel>Cancelar</AlertDialogCancel>
                                </AlertDialogFooter>
                              </AlertDialogContent>
                            </AlertDialog>
                          )}
                        </div>
                      ))}
                    </div>

                    {/* Show more / less */}
                    {completedAppointments.length > 10 && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="w-full h-7 text-xs text-muted-foreground"
                        onClick={() => setCompletedShowCount(prev => 
                          prev >= completedAppointments.length ? 10 : prev + 20
                        )}
                      >
                        {completedShowCount >= completedAppointments.length 
                          ? "Mostrar menos" 
                          : `Ver mais (${completedAppointments.length - completedShowCount} restantes)`}
                      </Button>
                    )}
                  </div>
                )}
              </div>
            )}
          </TabsContent>

          {/* Schedule Tab */}
          <TabsContent value="schedule" className="space-y-4 sm:space-y-6">
            {/* Block Date/Time */}
            <Card className="bg-card/40 backdrop-blur-xl border-primary/20">
              <CardHeader className="pb-3 sm:pb-6">
                <CardTitle className="flex items-center gap-2 text-foreground text-base sm:text-lg">
                  <Lock className="w-4 h-4 sm:w-5 sm:h-5 text-primary" />
                  Bloquear Data/Horário
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <input
                    type="date"
                    value={blockDateInput}
                    onChange={(e) => setBlockDateInput(e.target.value)}
                    className="bg-card/40 border border-primary/20 rounded-lg px-3 sm:px-4 py-2.5 text-foreground text-sm w-full"
                  />
                  <input
                    type="time"
                    value={blockTimeInput}
                    onChange={(e) => setBlockTimeInput(e.target.value)}
                    className="bg-card/40 border border-primary/20 rounded-lg px-3 sm:px-4 py-2.5 text-foreground text-sm w-full"
                    placeholder="Opcional"
                  />
                  <Button
                    onClick={() => blockDate(blockDateInput, blockTimeInput || undefined)}
                    disabled={!blockDateInput}
                    className="bg-gold-gradient text-background w-full h-10 sm:h-auto disabled:opacity-50"
                  >
                    <Lock className="w-4 h-4 mr-2" />
                    Bloquear
                  </Button>
                </div>
                <p className="text-xs sm:text-sm text-muted-foreground">
                  Deixe o horário em branco para bloquear o dia inteiro
                </p>
              </CardContent>
            </Card>

            <Card className="bg-card/40 backdrop-blur-xl border-primary/20">
              <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 sm:pb-6">
                <CardTitle className="flex items-center gap-2 text-foreground text-base sm:text-lg">
                  <Unlock className="w-4 h-4 sm:w-5 sm:h-5 text-primary" />
                  Bloqueados ({blockedDates.filter(b => b.blocked_date >= format(new Date(), "yyyy-MM-dd") && b.reason !== "Fora do horário especial").length})
                </CardTitle>
                {blockedDates.filter(b => b.blocked_date >= format(new Date(), "yyyy-MM-dd") && b.reason !== "Fora do horário especial").length > 0 && (
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button
                        variant="outline"
                        size="sm"
                        className="border-destructive/50 text-destructive hover:bg-destructive/10 w-full sm:w-auto h-9"
                      >
                        <Unlock className="w-4 h-4 mr-2" />
                        Desbloquear Todos
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Desbloquear Todos</AlertDialogTitle>
                        <AlertDialogDescription>
                          Isso vai desbloquear <strong>{blockedDates.filter(b => b.reason !== "Fora do horário especial").length} horário(s)</strong>, incluindo:
                          <br /><br />
                          • Horários bloqueados manualmente
                          <br />
                          • Horários bloqueados automaticamente
                          <br /><br />
                          <strong>Atenção:</strong> Os horários ficarão disponíveis novamente.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogAction
                          onClick={unblockAllDates}
                        >
                          Desbloquear Todos
                        </AlertDialogAction>
                        <AlertDialogCancel>Cancelar</AlertDialogCancel>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                )}
              </CardHeader>
              <CardContent>
                {(() => {
                  const today = format(new Date(), "yyyy-MM-dd");
                  const futureBlockedDates = blockedDates.filter(
                    blocked => blocked.blocked_date >= today && blocked.reason !== "Fora do horário especial"
                  );

                  // Datas que estão com o DIA INTEIRO bloqueado (blocked_time === null)
                  const fullDayBlockedSet = new Set(
                    futureBlockedDates.filter(b => !b.blocked_time).map(b => b.blocked_date)
                  );

                  // Quando o dia inteiro está bloqueado, NÃO exibe horários avulsos daquele mesmo dia
                  const visibleBlockedDates = futureBlockedDates
                    .filter(b => !b.blocked_time || !fullDayBlockedSet.has(b.blocked_date))
                    .sort((a, b) => {
                      // Coloca bloqueios de Dia Inteiro e bloqueios manuais no topo
                      const aIsFull = !a.blocked_time ? 0 : (a.reason === "Horário reservado" ? 2 : 1);
                      const bIsFull = !b.blocked_time ? 0 : (b.reason === "Horário reservado" ? 2 : 1);
                      if (aIsFull !== bIsFull) return aIsFull - bIsFull;
                      if (a.blocked_date !== b.blocked_date) return a.blocked_date.localeCompare(b.blocked_date);
                      return (a.blocked_time || "").localeCompare(b.blocked_time || "");
                    });
                  
                  if (visibleBlockedDates.length === 0) {
                    return <p className="text-muted-foreground text-center py-6 text-sm">Nenhum bloqueio ativo</p>;
                  }
                  
                  return (
                    <div className="space-y-2 max-h-[50vh] overflow-y-auto">
                      {visibleBlockedDates.map((blocked) => {
                        const isFullDay = !blocked.blocked_time;
                        return (
                          <div
                            key={blocked.id}
                            className={cn(
                              "flex items-center justify-between p-2.5 sm:p-3 rounded-lg gap-2",
                              isFullDay
                                ? "bg-destructive/20 border-2 border-destructive/50"
                                : "bg-destructive/10 border border-destructive/20"
                            )}
                          >
                            <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
                              <Lock className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-destructive flex-shrink-0" />
                              <div className="min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="text-foreground text-sm font-medium truncate">
                                    {format(parseISO(blocked.blocked_date), "dd/MM/yyyy")}
                                    {blocked.blocked_time ? ` às ${blocked.blocked_time.slice(0, 5)}` : " — Dia inteiro bloqueado"}
                                  </span>
                                  {isFullDay && (
                                    <Badge className="bg-destructive text-destructive-foreground text-[10px] px-1.5 py-0 h-4">
                                      DIA INTEIRO
                                    </Badge>
                                  )}
                                </div>
                                <span className="text-muted-foreground text-xs truncate block">
                                  {isFullDay
                                    ? "Todos os horários deste dia estão bloqueados"
                                    : (blocked.reason || "Horário bloqueado manualmente")}
                                </span>
                              </div>
                            </div>
                            <Button
                              variant={isFullDay ? "outline" : "ghost"}
                              size="sm"
                              onClick={() => unblockDate(blocked.id, isFullDay ? blocked.blocked_date : undefined)}
                              className={cn(
                                "text-destructive hover:bg-destructive/20 flex-shrink-0",
                                isFullDay ? "border-destructive/40 h-8 px-2.5 text-xs gap-1" : "h-8 w-8 p-0"
                              )}
                              title={isFullDay ? "Desbloquear dia inteiro" : "Desbloquear horário"}
                            >
                              <Unlock className="w-4 h-4" />
                              {isFullDay && <span className="hidden xs:inline">Desbloquear</span>}
                            </Button>
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}
              </CardContent>
            </Card>

            {/* Operating Hours Editor */}
            <OperatingHoursEditor />
          </TabsContent>

          {/* Gallery Tab */}
          <TabsContent value="gallery">
            <GalleryManager />
          </TabsContent>

          {/* Clients Tab */}
          <TabsContent value="clients">
            <ClientsList />
          </TabsContent>

          {/* Rewards Tab */}
          <TabsContent value="loyalty">
            <RewardsManager />
          </TabsContent>

          {/* Referrals Tab */}
          <TabsContent value="referrals" className="space-y-6">
            <ReferralsTab />
          </TabsContent>
          {/* Store Tab */}
          <TabsContent value="store" className="space-y-6">
            <StoreManager />
          </TabsContent>

          {/* Redemptions Tab */}
          <TabsContent value="redemptions" className="space-y-6">
            <ReferralRedemptionsManager />
          </TabsContent>

          {/* Subscriptions Tab */}
          <TabsContent value="subscriptions">
            <VIPPackagesManager />
          </TabsContent>

          {/* Subscribers History Tab */}
          <TabsContent value="subscribers-history">
            <SubscribersHistory />
          </TabsContent>

          {/* Services Tab */}
          <TabsContent value="services">
            <ServicesManager />
          </TabsContent>

          {/* Reminders Tab */}
          <TabsContent value="reminders">
            <RemindersManager />
          </TabsContent>

          {/* Data Export/Import Tab */}
          <TabsContent value="data">
            <DataManager />
          </TabsContent>
        </Tabs>
      </main>

      {/* Customer History Modal */}
      <CustomerHistory
        userId={selectedCustomerId || ""}
        isOpen={!!selectedCustomerId}
        onClose={() => setSelectedCustomerId(null)}
      />
      {/* Payment Method Dialog on Completion */}
      <Dialog open={completionDialogOpen} onOpenChange={(open) => {
        if (!open) {
          setCompletionDialogOpen(false);
          setCompletionAppointmentId(null);
        }
      }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>💰 Forma de Pagamento</DialogTitle>
            <DialogDescription>
              Como o cliente pagou este serviço?
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-1 gap-3 pt-2">
            {completionSubscription && (
              <Button
                variant="outline"
                className="h-14 justify-start gap-3 text-base border-yellow-500/30 hover:bg-yellow-500/10 hover:border-yellow-500"
                onClick={() => handleCompleteWithPayment('paid_subscription')}
              >
                <Crown className="w-6 h-6 text-yellow-500" />
                <span>Usar assinatura (R$ 0)</span>
              </Button>
            )}
            <Button
              variant="outline"
              className="h-14 justify-start gap-3 text-base border-[#00D4AA]/30 hover:bg-[#00D4AA]/10 hover:border-[#00D4AA]"
              onClick={() => handleCompleteWithPayment('paid_pix')}
            >
              <img src={pixIcon} alt="PIX" className="w-6 h-6" />
              <span>PIX</span>
            </Button>
            <Button
              variant="outline"
              className="h-14 justify-start gap-3 text-base border-green-500/30 hover:bg-green-500/10 hover:border-green-500"
              onClick={() => handleCompleteWithPayment('paid_cash')}
            >
              <Banknote className="w-6 h-6 text-green-500" />
              <span>Dinheiro</span>
            </Button>
            <Button
              variant="outline"
              className="h-14 justify-start gap-3 text-base border-blue-500/30 hover:bg-blue-500/10 hover:border-blue-500"
              onClick={() => handleCompleteWithPayment('paid_card')}
            >
              <CreditCard className="w-6 h-6 text-blue-500" />
              <span>Cartão</span>
            </Button>
            <Button
              variant="outline"
              className="h-14 justify-start gap-3 text-base border-amber-500/30 hover:bg-amber-500/10 hover:border-amber-500"
              onClick={() => handleCompleteWithPayment('paid_reception')}
            >
              <Store className="w-6 h-6 text-amber-500" />
              <span>Recepção</span>
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Completed/Cancelled Details Dialog */}
      <Dialog open={!!selectedCompletedAppointment} onOpenChange={(open) => !open && setSelectedCompletedAppointment(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Detalhes do Agendamento</DialogTitle>
          </DialogHeader>
          {selectedCompletedAppointment && (() => {
            const clientInfo = getClientDisplayInfo(selectedCompletedAppointment);
            const nightAmt = getNightSurcharge(selectedCompletedAppointment.notes, selectedCompletedAppointment.appointment_time);
            const extraAmt = getExtraFeeFromNotes(selectedCompletedAppointment.notes, selectedCompletedAppointment.appointment_date, nightAmt > 0, extraFeeConfig);
            const baseAmt = selectedCompletedAppointment.services.reduce((s, sv) => s + (sv.price || 0), 0);
            const total = getServicesTotal(selectedCompletedAppointment.services, selectedCompletedAppointment.notes, !!(selectedCompletedAppointment.used_referral_redemption_id || selectedCompletedAppointment.used_store_redemption_id), selectedCompletedAppointment.appointment_time, selectedCompletedAppointment.appointment_date, extraFeeConfig);
            const currentAdjusted = getAdjustedValue(selectedCompletedAppointment.id, total);
            const hasAdjustment = revenueAdjustments.some(a => a.appointment_id === selectedCompletedAppointment.id);
            const suggestedFee = (nightAmt + extraAmt) > 0 ? (nightAmt + extraAmt) : 5;

            const handleChargeFee = async (method: "paid_pix" | "paid_cash" | "paid_card", feeValue: number) => {
              await saveRevenueAdjustment(selectedCompletedAppointment.id, total, feeValue);
              await updatePaymentStatus(selectedCompletedAppointment.id, method);
              setSelectedCompletedAppointment(prev => prev ? { ...prev, payment_status: method } : null);
            };

            return (
              <div className="space-y-4 text-sm mt-2">
                <div className="grid grid-cols-[105px_1fr] gap-2.5 items-center">
                  <span className="text-muted-foreground font-medium">Cliente:</span>
                  <span className="font-semibold">{clientInfo.name}</span>
                  
                  <span className="text-muted-foreground font-medium">Telefone:</span>
                  <div className="flex items-center gap-2">
                    <span>{clientInfo.phone || "Não informado"}</span>
                    {clientInfo.phone && clientInfo.phone !== "Sem telefone" && (
                      <WhatsAppButton
                        phone={clientInfo.phone}
                        message={`Olá ${clientInfo.name}! Sobre seu agendamento de ${getServicesNames(selectedCompletedAppointment.services)} em ${format(parseISO(selectedCompletedAppointment.appointment_date), "dd/MM/yyyy")} às ${selectedCompletedAppointment.appointment_time.slice(0, 5)}:`}
                      />
                    )}
                  </div>

                  <span className="text-muted-foreground font-medium">Serviço(s):</span>
                  <span>{getServicesNames(selectedCompletedAppointment.services)}</span>

                  <span className="text-muted-foreground font-medium">Data/Hora:</span>
                  <span>
                    {format(parseISO(selectedCompletedAppointment.appointment_date), "dd/MM/yyyy")} às {selectedCompletedAppointment.appointment_time.slice(0,5)}
                  </span>

                  <span className="text-muted-foreground font-medium self-start">Valores:</span>
                  <div className="space-y-1">
                    <span className="block text-muted-foreground text-xs">Serviços: R$ {baseAmt.toFixed(2).replace('.', ',')}</span>
                    {nightAmt > 0 && (
                      <span className="block text-amber-500 text-xs font-medium">⚠️ Adicional noturno: +R$ {nightAmt.toFixed(2).replace('.', ',')}</span>
                    )}
                    {extraAmt > 0 && (
                      <span className="block text-amber-500 text-xs font-medium">💰 Taxa adicional: +R$ {extraAmt.toFixed(2).replace('.', ',')}</span>
                    )}
                    <span className="font-semibold text-green-500 block">
                      Total: R$ {currentAdjusted.toFixed(2).replace('.', ',')}
                      {hasAdjustment && <span className="text-[10px] text-amber-400 ml-1">(ajustado de R$ {total.toFixed(2).replace('.', ',')})</span>}
                    </span>
                  </div>

                  {selectedCompletedAppointment.notes && (
                    <>
                      <span className="text-muted-foreground font-medium self-start">Observações:</span>
                      <span className="text-xs text-muted-foreground whitespace-pre-line bg-muted/30 p-2 rounded-md border border-border/40">
                        {selectedCompletedAppointment.notes}
                      </span>
                    </>
                  )}

                  {selectedCompletedAppointment.status === "cancelled" && selectedCompletedAppointment.updated_at && (
                    <>
                      <span className="text-muted-foreground font-medium">Cancelado em:</span>
                      <span className="font-semibold text-red-500">
                        {format(parseISO(selectedCompletedAppointment.updated_at), "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })}
                      </span>
                    </>
                  )}

                  <span className="text-muted-foreground font-medium">Status:</span>
                  <Select
                    value={selectedCompletedAppointment.status}
                    onValueChange={async (value) => {
                      if (value === "cancelled") {
                        setAppointmentToCancel(selectedCompletedAppointment);
                        return;
                      }
                      await updateAppointmentStatus(selectedCompletedAppointment.id, value);
                      setSelectedCompletedAppointment(prev => prev ? { ...prev, status: value } : null);
                    }}
                  >
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="pending">Pendente (voltar p/ Agenda)</SelectItem>
                      <SelectItem value="confirmed">Confirmado (voltar p/ Agenda)</SelectItem>
                      <SelectItem value="completed">Concluído</SelectItem>
                      <SelectItem value="cancelled">Cancelado</SelectItem>
                      <SelectItem value="no_show">Falta</SelectItem>
                    </SelectContent>
                  </Select>

                  <span className="text-muted-foreground font-medium">Pagamento:</span>
                  <Select
                    value={selectedCompletedAppointment.payment_status}
                    onValueChange={async (value) => {
                      await updatePaymentStatus(selectedCompletedAppointment.id, value);
                      setSelectedCompletedAppointment(prev => prev ? { ...prev, payment_status: value } : null);
                    }}
                  >
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="pending">Aguardando</SelectItem>
                      <SelectItem value="paid_pix">Pago PIX</SelectItem>
                      <SelectItem value="paid_cash">Pago Dinheiro</SelectItem>
                      <SelectItem value="paid_card">Pago Cartão</SelectItem>
                      <SelectItem value="paid_reception">Pago Recepção</SelectItem>
                      <SelectItem value="refunded">Reembolsado</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {/* Cobrança rápida de taxa (Cancelamento / Falta / Taxa Noturna) */}
                <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-amber-400">
                      💰 Cobrar Taxa (Cancelamento / Falta / Noite)
                    </span>
                    <Badge variant="outline" className="text-[10px] border-amber-500/40 text-amber-400">
                      R$ {suggestedFee.toFixed(2).replace('.', ',')}
                    </Badge>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Registra no financeiro apenas o valor da taxa (R$ {suggestedFee.toFixed(2).replace('.', ',')}) como pago:
                  </p>
                  <div className="grid grid-cols-3 gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 text-xs border-[#00D4AA]/40 text-[#00D4AA] hover:bg-[#00D4AA]/10"
                      onClick={() => handleChargeFee("paid_pix", suggestedFee)}
                    >
                      Taxa no PIX
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 text-xs border-green-500/40 text-green-500 hover:bg-green-500/10"
                      onClick={() => handleChargeFee("paid_cash", suggestedFee)}
                    >
                      Taxa Dinheiro
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 text-xs border-blue-500/40 text-blue-500 hover:bg-blue-500/10"
                      onClick={() => handleChargeFee("paid_card", suggestedFee)}
                    >
                      Taxa Cartão
                    </Button>
                  </div>
                </div>
              </div>
            );
          })()}
        </DialogContent>
      </Dialog>

      {/* Confirmação antes de cancelar um agendamento */}
      <AlertDialog
        open={!!appointmentToCancel}
        onOpenChange={(open) => {
          if (!open) setAppointmentToCancel(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancelar Agendamento?</AlertDialogTitle>
            <AlertDialogDescription>
              {appointmentToCancel &&
                `Tem certeza que deseja cancelar o agendamento de ${getClientDisplayInfo(appointmentToCancel).name} em ${format(parseISO(appointmentToCancel.appointment_date), "dd/MM/yyyy")} às ${appointmentToCancel.appointment_time.slice(0, 5)}? O cliente será notificado.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction
              onClick={async () => {
                if (!appointmentToCancel) return;
                const { id } = appointmentToCancel;
                await updateAppointmentStatus(id, "cancelled");
                setSelectedCompletedAppointment(prev => prev && prev.id === id ? { ...prev, status: "cancelled" } : prev);
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Sim, cancelar
            </AlertDialogAction>
            <AlertDialogCancel>Voltar</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Dialog para editar nome do cliente em agendamento */}
      <Dialog
        open={!!renamingAppointment}
        onOpenChange={(open) => {
          if (!open) {
            setRenamingAppointment(null);
            setRenameClientName("");
          }
        }}
      >
        <DialogContent className="bg-card border-primary/20">
          <DialogHeader>
            <DialogTitle>Editar nome do cliente</DialogTitle>
            <DialogDescription>
              Altera o nome exibido apenas neste agendamento, sem sobrescrever o cadastro de outros familiares.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <Input
              value={renameClientName}
              onChange={(e) => setRenameClientName(e.target.value)}
              placeholder="Nome completo do cliente"
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleSaveClientName();
                }
              }}
              autoFocus
            />
            <div className="flex justify-end gap-2">
              <Button
                variant="outline"
                onClick={() => {
                  setRenamingAppointment(null);
                  setRenameClientName("");
                }}
                disabled={savingClientName}
              >
                Cancelar
              </Button>
              <Button onClick={handleSaveClientName} disabled={savingClientName}>
                {savingClientName ? "Salvando..." : "Salvar"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default Admin;
