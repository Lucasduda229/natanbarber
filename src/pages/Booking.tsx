import { useState, useEffect, useRef, useCallback } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { format, getDay, startOfWeek, endOfWeek, parseISO, isSameWeek, isSameMonth, startOfMonth, endOfMonth, addDays, isAfter, isBefore, isEqual, startOfDay, endOfDay } from "date-fns";
import { ptBR } from "date-fns/locale";
import { MapPin, Clock, Scissors, CreditCard, Calendar as CalendarIcon, Check, ChevronLeft, ChevronDown, User, Phone, Copy, Navigation, Instagram, Package, Crown, Banknote, Store, Gift, Lock } from "lucide-react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { NotificationsDropdown } from "@/components/NotificationsDropdown";
import { ProfileMenu } from "@/components/ProfileMenu";
import CancellationPolicy from "@/components/CancellationPolicy";
import PackageBenefits from "@/components/PackageBenefits";
import SubscriptionProgress from "@/components/SubscriptionProgress";
import { gsap } from "gsap";
import AnimatedBackground from "@/components/AnimatedBackground";
import OpenClosedBadge from "@/components/OpenClosedBadge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Calendar } from "@/components/ui/calendar";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { getSpecialSlotsForDate, applySpecialSlots, fetchUpcomingSpecialDates, areAppointmentSlotsValid } from "@/lib/specialHours";
import { useAuth } from "@/hooks/useAuth";
import { generatePixPayload } from "@/lib/pix";
import { QRCodeSVG } from "qrcode.react";
import logoImage from "@/assets/logo-barbershop.png";
import natanHeroImage from "@/assets/natan-barber-hero.png";
import pixIcon from "@/assets/pix-icon-new.png";
import cardIcon from "@/assets/card-icon.png";
import cashIcon from "@/assets/cash-icon.png";
import whatsappIcon from "@/assets/whatsapp-icon.svg";
import nIconImage from "@/assets/n-icone.png";
import { useExtraFee, buildExtraFeeNote, isExtraFeeApplicable } from "@/hooks/useExtraFee";

// Step progress indicator component
const StepIndicator = ({ currentStep, totalSteps }: { currentStep: number; totalSteps: number }) => {
  const steps = ["Serviços", "Data/Hora", "Dados e Pagamento", "Concluído"];
  
  return (
    <div className="flex items-center justify-center gap-1 sm:gap-2 mb-6 sm:mb-8">
      {steps.slice(0, totalSteps).map((label, index) => {
        const stepNumber = index + 1;
        const isActive = stepNumber === currentStep;
        const isCompleted = stepNumber < currentStep;
        
        return (
          <div key={index} className="flex items-center">
            <div className="flex flex-col items-center">
              <div 
                className={`
                  w-8 h-8 sm:w-10 sm:h-10 rounded-full flex items-center justify-center text-xs sm:text-sm font-semibold
                  transition-all duration-500 ease-out
                  ${isCompleted 
                    ? "bg-primary text-background scale-90" 
                    : isActive 
                      ? "bg-gold-gradient text-background shadow-gold-glow scale-110" 
                      : "bg-card/60 text-muted-foreground border border-primary/20"
                  }
                `}
              >
                {isCompleted ? <Check className="w-4 h-4" /> : stepNumber}
              </div>
              <span className={`
                text-[10px] sm:text-xs mt-1 transition-colors duration-300 hidden sm:block
                ${isActive ? "text-primary font-medium" : "text-muted-foreground"}
              `}>
                {label}
              </span>
            </div>
            {index < totalSteps - 1 && (
              <div 
                className={`
                  w-6 sm:w-12 h-0.5 mx-1 sm:mx-2 transition-all duration-500
                  ${isCompleted ? "bg-primary" : "bg-border"}
                `} 
              />
            )}
          </div>
        );
      })}
    </div>
  );
};

interface Service {
  id: string;
  name: string;
  description: string;
  price: number;
  duration_minutes: number;
  subscribers_only: boolean | null;
}

interface Package {
  id: string;
  name: string;
  description: string;
  price: number;
  items: PackageItem[];
}

interface PackageItem {
  id: string;
  service_name: string;
  service_id: string | null;
  quantity: number;
}

interface TimeSlot {
  id: string;
  slot_time: string;
  is_blocked: boolean;
}

const LOCATION = {
  address: "Rua Visconde de Barbacena, 99999",
  neighborhood: "Barro Branco, Lauro Müller - SC",
  cep: "CEP: 88882-000, Brasil",
};

const PIX_KEY = "48992107035";
const PHONE = "(48) 99210-7035";
const INSTAGRAM = "@_natan_barber_";
const GOOGLE_MAPS_URL = "https://www.google.com/maps/search/?api=1&query=Rua+Visconde+de+Barbacena+99999+Barro+Branco+Lauro+Muller+SC";

const Booking = () => {
  const navigate = useNavigate();
  const { user, isAdmin } = useAuth();
  const { config: extraFee } = useExtraFee();
  const [searchParams] = useSearchParams();
  const [activeReward, setActiveReward] = useState<{
    id: string;
    type: 'referral' | 'store';
    name: string;
    isFreeService?: boolean;
    discountAmount?: number;
    discountPercentage?: number;
  } | null>(null);
  const toastedRewardId = useRef<string | null>(null);
  const [step, setStep] = useState(1);
  const [services, setServices] = useState<Service[]>([]);
  const [packages, setPackages] = useState<Package[]>([]);
  const [selectedServices, setSelectedServices] = useState<Service[]>([]);
  const [selectedPackage, setSelectedPackage] = useState<Package | null>(null);
  const [selectedDate, setSelectedDate] = useState<Date | undefined>(undefined);
  const [availableSlots, setAvailableSlots] = useState<TimeSlot[]>([]);
  const [selectedTime, setSelectedTime] = useState<string | null>(null);
  const [bookedTimes, setBookedTimes] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  
  // Subscription state
  const [activeSubscription, setActiveSubscription] = useState<{
    id: string;
    package_id: string | null;
    package_name: string;
    monthly_cuts_limit: number;
    cuts_used_this_month: number;
    weekly_credits_available: number;
    // Máximo de agendamentos permitidos na mesma semana (subscription_progress.weekly_credits_limit -> packages.weekly_credits -> padrão 1)
    weekly_booking_limit: number;
    subscription_start_date: Date;
    subscription_end_date: Date;
    usage_reset_date?: string | null;
    has_started: boolean;

  } | null>(null);
  const [hasExpiredSubscription, setHasExpiredSubscription] = useState(false);
  const [expiredSubscriptionDetails, setExpiredSubscriptionDetails] = useState<{ id: string, package_id: string, package_name: string, price: number } | null>(null);
  const [isRenewing, setIsRenewing] = useState(false);
  const [renewalLoading, setRenewalLoading] = useState(false);
  const [renewalSuccess, setRenewalSuccess] = useState(false);
  const [subscriptionPackageItems, setSubscriptionPackageItems] = useState<PackageItem[]>([]);
  const [usingSubscription, setUsingSubscription] = useState(false);
  const [subscriptionBookedWeeks, setSubscriptionBookedWeeks] = useState<Date[]>([]); // Dates of subscription bookings (1 entry per booking)
  const [earliestCycleCreatedAt, setEarliestCycleCreatedAt] = useState<string | null>(null);
  
  // Track usage per service for the current month
  const [serviceUsageThisMonth, setServiceUsageThisMonth] = useState<Record<string, number>>({});
  const [openDays, setOpenDays] = useState<number[]>([1, 2, 3, 4, 5]); // dias com horários cadastrados
  const [fullBlockedDates, setFullBlockedDates] = useState<string[]>([]);
  const [specialDates, setSpecialDates] = useState<string[]>([]);
  
  const [customerName, setCustomerName] = useState("");
  const [customerWhatsApp, setCustomerWhatsApp] = useState("");
  const [selectedPaymentMethod, setSelectedPaymentMethod] = useState<"pix" | "cartao" | "reception">("pix");
  const [formErrors, setFormErrors] = useState<{ name?: string; whatsapp?: string }>({});
  const stepContentRef = useRef<HTMLDivElement>(null);
  const prevStepRef = useRef(1);
  const slotsRequestIdRef = useRef(0);

  // Animated step transition
  const animateStepTransition = useCallback((direction: "forward" | "backward") => {
    if (stepContentRef.current) {
      const isForward = direction === "forward";
      
      // Exit animation
      gsap.to(stepContentRef.current, {
        opacity: 0,
        x: isForward ? -30 : 30,
        duration: 0.2,
        ease: "power2.in",
        onComplete: () => {
          // Entry animation
          gsap.fromTo(
            stepContentRef.current,
            { opacity: 0, x: isForward ? 40 : -40 },
            { 
              opacity: 1, 
              x: 0, 
              duration: 0.4, 
              ease: "power3.out",
              onComplete: () => {
                // Animate children with stagger
                const children = stepContentRef.current?.querySelectorAll(".animate-in");
                if (children && children.length > 0) {
                  gsap.fromTo(
                    children,
                    { opacity: 0, y: 15 },
                    { opacity: 1, y: 0, duration: 0.3, stagger: 0.05, ease: "power2.out" }
                  );
                }
              }
            }
          );
        }
      });
    }
  }, []);



  // Fetch active reward if provided in URL
  useEffect(() => {
    const normalizeString = (str: string) => str.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    
    const fetchReward = async () => {
      const referralRewardId = searchParams.get('referral_reward_id');
      const storeRewardId = searchParams.get('store_reward_id');

      const targetId = referralRewardId || storeRewardId;
      if (!targetId) return;
      
      const sessionKey = 'toasted_reward_' + targetId;

      if (referralRewardId) {
        const { data, error } = await supabase
          .from('referral_redemptions')
          .select('id, status, referral_rewards(name)')
          .eq('id', referralRewardId)
          .single();
          
        if (data && (data.status === 'completed' || data.status === 'approved')) { // Fallback to 'completed' for existing records
          const name = data.referral_rewards?.name || '';
          const isPercent = name.includes('%');
          const discountValue = parseInt(name.replace(/\D/g, '')) || 10;
          setActiveReward({
            id: data.id,
            type: 'referral',
            name: name,
            isFreeService: normalizeString(name).includes('gratis'),
            discountPercentage: (normalizeString(name).includes('desconto') && isPercent) ? discountValue : undefined,
            discountAmount: (normalizeString(name).includes('desconto') && !isPercent) ? discountValue : undefined,
          });
          if (!sessionStorage.getItem(sessionKey)) {
            toast.success(`Prêmio ativado: ${name}`, {
              description: "O benefício será aplicado no resumo do agendamento."
            });
            sessionStorage.setItem(sessionKey, 'true');
          }
          // Remove query param to avoid re-triggering
          window.history.replaceState({}, '', '/booking');
        }
      } else if (storeRewardId) {
        const { data, error } = await supabase
          .from('store_redemptions')
          .select('id, status, store_products(name, category)')
          .eq('id', storeRewardId)
          .single();
          
        if (data && data.status === 'pending') {
          const name = data.store_products?.name || '';
          const isPercent = name.includes('%');
          const discountValue = parseInt(name.replace(/\D/g, '')) || 10;
          setActiveReward({
            id: data.id,
            type: 'store',
            name: name,
            isFreeService: normalizeString(name).includes('gratis'),
            discountPercentage: (normalizeString(name).includes('desconto') && isPercent) ? discountValue : undefined,
            discountAmount: (normalizeString(name).includes('desconto') && !isPercent) ? discountValue : undefined,
          });
          if (!sessionStorage.getItem(sessionKey)) {
            toast.success(`Vale ativado: ${name}`, {
              description: "O benefício será aplicado no resumo do agendamento."
            });
            sessionStorage.setItem(sessionKey, 'true');
          }
          window.history.replaceState({}, '', '/booking');
        }
      }
    };
    
    if (user) {
      fetchReward();
    }
  }, [searchParams, user]);
  useEffect(() => {
    gsap.fromTo(".booking-container", { opacity: 0, y: 20 }, { opacity: 1, y: 0, duration: 0.6, ease: "power3.out" });
    fetchServices();
    fetchPackages();
    loadUserProfile();
    checkActiveSubscription();
    fetchOpenDays();
  }, []);

  useEffect(() => {
    if (user) {
      // Preenche imediatamente a partir dos dados do cadastro (metadata)
      const metaName = (user.user_metadata?.full_name as string)?.trim() || (user.user_metadata?.name as string)?.trim();
      if (metaName) {
        setCustomerName((prev) => prev || metaName);
      }
      const metaPhone = (user.user_metadata?.phone as string)?.trim();
      if (metaPhone) {
        setCustomerWhatsApp((prev) => prev || metaPhone);
      }

      loadUserProfile();
      checkActiveSubscription();
      fetchSubscriptionBookings();

      // Listen for subscription_progress changes in realtime.
      // When the admin activates/renews the subscription, update automatically
      // without requiring the client to refresh the page.
      const subChannel = supabase
        .channel(`booking-sub-progress-${user.id}`)
        .on(
          'postgres_changes',
          {
            event: 'UPDATE',
            schema: 'public',
            table: 'subscription_progress',
          },
          (payload) => {
            const updated = payload.new as any;
            if (!updated || updated.user_id !== user.id) return;

            // Re-check subscription status whenever our record changes
            checkActiveSubscription();
            fetchSubscriptionBookings();

            // If subscription was just activated, celebrate 🎉
            if (updated.is_active === true) {
              toast.success('🎉 Assinatura ativada!', {
                description: 'Seu pacote está ativo. Pode agendar agora!',
                duration: 6000,
              });
            }
          }
        )
        .subscribe();

      return () => {
        supabase.removeChannel(subChannel);
      };
    }
  }, [user]);

  useEffect(() => {
    if (selectedDate) {
      fetchAvailableSlots(selectedDate);
    }
  }, [selectedDate, selectedServices]);

  const fetchOpenDays = async () => {
    const todayStr = format(new Date(), "yyyy-MM-dd");
    const [{ data }, { data: fullBlocks }] = await Promise.all([
      supabase
        .from("time_slots")
        .select("day_of_week")
        .eq("is_blocked", false),
      supabase
        .from("blocked_dates")
        .select("blocked_date")
        .is("blocked_time", null)
        .gte("blocked_date", todayStr),
    ]);
    if (data) {
      const days = Array.from(new Set(data.map((r: any) => r.day_of_week as number)));
      if (days.length) setOpenDays(days);
    }
    if (fullBlocks) {
      setFullBlockedDates(fullBlocks.map((b: any) => b.blocked_date));
    }
    setSpecialDates(await fetchUpcomingSpecialDates(todayStr));
  };

  const loadUserProfile = async () => {
    if (!user) return;
    
    try {
      const { data: profile } = await supabase
        .from("profiles")
        .select("full_name, phone")
        .eq("user_id", user.id)
        .maybeSingle();
      
      const registeredName = (profile?.full_name?.trim())
        || (user.user_metadata?.full_name as string)?.trim()
        || (user.user_metadata?.name as string)?.trim()
        || "";

      const registeredPhone = (profile?.phone?.trim())
        || (user.user_metadata?.phone as string)?.trim()
        || "";

      if (registeredName) {
        setCustomerName(registeredName);
      }
      if (registeredPhone) {
        setCustomerWhatsApp((prev) => prev || registeredPhone);
      }

      // Se o perfil no banco não tem o nome completo mas temos pelo cadastro, sincroniza
      if (registeredName && (!profile || !profile.full_name)) {
        await supabase
          .from("profiles")
          .upsert({
            user_id: user.id,
            full_name: registeredName,
            phone: registeredPhone || null,
          }, { onConflict: "user_id" });
      }
    } catch (err) {
      console.error("Erro ao carregar perfil:", err);
      const fallback = (user.user_metadata?.full_name as string)?.trim() || (user.user_metadata?.name as string)?.trim();
      if (fallback) setCustomerName(fallback);
    }
  };

  const checkActiveSubscription = async () => {
    if (!user) {
      setActiveSubscription(null);
      setSubscriptionPackageItems([]);
      return;
    }

    const currentMonth = new Date();

    const { data: subscription } = await supabase
      .from("subscription_progress")
      .select("*")
      .eq("user_id", user.id)
      .eq("is_active", true)
      .maybeSingle();

    const findActivePackageByName = async (name: string) => {
      const { data } = await supabase
        .from("packages")
        .select("id, name, price, weekly_credits, duration_days")
        .eq("active", true)
        .ilike("name", name.trim())
        .maybeSingle();
      return data;
    };

    if (subscription) {
      const hasStarted = subscription.usage_reset_date !== null;
      
      // Calculate subscription period based on start date
      const startDate = (hasStarted && subscription.subscription_start_date) 
        ? parseISO(subscription.subscription_start_date) 
        : new Date();

      // Resolve authoritative package metadata from `packages`; if a legacy row has
      // mismatched package_name vs package_id, honor the matching active package by name.
      let resolvedPackageId = subscription.package_id;
      let pkgDetails: { id?: string; name?: string | null; price?: number | null; weekly_credits?: number | null; duration_days?: number | null } | null = null;
      if (subscription.package_id) {
        const { data: pkgData } = await supabase
          .from("packages")
          .select("id, name, price, weekly_credits, duration_days")
          .eq("id", subscription.package_id)
          .maybeSingle();
        pkgDetails = pkgData;
      }
      if (
        subscription.package_name &&
        (!pkgDetails?.name || subscription.package_name.trim().toLowerCase() !== pkgDetails.name.trim().toLowerCase())
      ) {
        const pkgByName = await findActivePackageByName(subscription.package_name);
        if (pkgByName) {
          pkgDetails = pkgByName;
          resolvedPackageId = pkgByName.id;
        }
      }
      const authoritativePackageName = pkgDetails?.name || subscription.package_name || "Assinatura";
      const durationDays = pkgDetails?.duration_days && pkgDetails.duration_days > 0 ? pkgDetails.duration_days : 30;
      const endDate = addDays(startDate, durationDays);
      
      // CHECK: If subscription period has expired AND it has started, treat as no active subscription
      const now = new Date();
      if (hasStarted && isAfter(now, endDate)) {
        console.log("Subscription period expired, treating as inactive");
        setActiveSubscription(null);
        setSubscriptionPackageItems([]);
        setHasExpiredSubscription(true);

        setExpiredSubscriptionDetails({
          id: subscription.id,
          package_id: resolvedPackageId || "",
          package_name: authoritativePackageName,
          price: pkgDetails?.price || 0,
        });
        return;
      }
      
      // Check if we need to reset monthly cuts (based on subscription period)
      const subMonthStart = subscription.current_month_start ? new Date(subscription.current_month_start) : null;
      let cutsUsed = subscription.cuts_used_this_month;
      
      if (!subMonthStart || 
          subMonthStart.getMonth() !== currentMonth.getMonth() || 
          subMonthStart.getFullYear() !== currentMonth.getFullYear()) {
        cutsUsed = 0;
      }

      // Fetch package items AND benefits for this subscription's package before finalizing monthly_cuts_limit
      const allItems: PackageItem[] = [];
      if (resolvedPackageId) {
        const [{ data: packageItems }, { data: packageBenefits }] = await Promise.all([
          supabase
            .from("package_items")
            .select("id, service_name, service_id, quantity")
            .eq("package_id", resolvedPackageId),
          supabase
            .from("package_benefits")
            .select(`
              id,
              service_id,
              quantity,
              services (name)
            `)
            .eq("package_id", resolvedPackageId),
        ]);

        if (packageItems) {
          packageItems.forEach(item => {
            if (!allItems.some(i => i.service_id === item.service_id)) {
              allItems.push(item);
            }
          });
        }

        if (packageBenefits) {
          packageBenefits.forEach(benefit => {
            const serviceName = (benefit.services as any)?.name || 'Serviço';
            if (!allItems.some(i => i.service_id === benefit.service_id)) {
              allItems.push({
                id: benefit.id,
                service_name: serviceName,
                service_id: benefit.service_id,
                quantity: benefit.quantity || 1
              });
            }
          });
        }
      }
      setSubscriptionPackageItems(allItems);

      const itemsMaxLimit = allItems.length > 0 ? Math.max(...allItems.map(i => i.quantity || 0)) : 0;
      const effectiveMonthlyLimit = itemsMaxLimit > 0 ? itemsMaxLimit : (subscription.monthly_cuts_limit || 4);

      // Limite de agendamentos por semana: primeiro verifica ajuste individual na assinatura,
      // depois o campo weekly_credits do pacote; se não configurado, mantém 1 agendamento por semana.
      const customWeeklyLimit = (subscription as { weekly_credits_limit?: number | null }).weekly_credits_limit;
      const packageWeeklyLimit = (pkgDetails?.weekly_credits && pkgDetails.weekly_credits > 0)
        ? pkgDetails.weekly_credits
        : null;
      const weeklyBookingLimit = (customWeeklyLimit && customWeeklyLimit > 0)
        ? customWeeklyLimit
        : (packageWeeklyLimit ?? 1);

      setActiveSubscription({
        id: subscription.id,
        package_id: resolvedPackageId,
        package_name: authoritativePackageName,
        monthly_cuts_limit: effectiveMonthlyLimit,
        cuts_used_this_month: cutsUsed,
        // IMPORTANT: 0 é um valor válido (sem créditos). Use ?? para não mascarar 0.
        weekly_credits_available: subscription.weekly_credits_available ?? Math.ceil(effectiveMonthlyLimit / 4),
        weekly_booking_limit: weeklyBookingLimit,
        subscription_start_date: startDate,
        subscription_end_date: endDate,
        usage_reset_date: subscription.usage_reset_date,
        has_started: hasStarted,
      });
    } else {
      setActiveSubscription(null);
      setSubscriptionPackageItems([]);
      
      // Check if user has an inactive/expired subscription (pega a mais recente)
      // IMPORTANT: Only consider as "expired" if it was previously activated (has last_payment_date).
      // Subscriptions with is_active=false and no last_payment_date are NEW purchases
      // pending admin activation — they should NOT show the renewal UI.
      const { data: inactiveSub } = await supabase
        .from("subscription_progress")
        .select(`
          id,
          package_id,
          package_name,
          last_payment_date,
          packages (name, price)
        `)
        .eq("user_id", user.id)
        .eq("is_active", false)
        .not("last_payment_date", "is", null)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      
      setHasExpiredSubscription(!!inactiveSub);
      if (inactiveSub) {
        // Tenta pegar nome e preço do join, mas faz fallback buscando diretamente
        const joinedPkg = inactiveSub.packages as { name?: string | null; price?: number | null } | null;
        let resolvedPkgId = inactiveSub.package_id || "";
        let packagePrice = joinedPkg?.price || 0;
        let packageName = joinedPkg?.name || "";
        if ((!packagePrice || !packageName) && inactiveSub.package_id) {
          const { data: pkgData } = await supabase
            .from("packages")
            .select("name, price")
            .eq("id", inactiveSub.package_id)
            .maybeSingle();
          if (pkgData) {
            if (!packagePrice) packagePrice = pkgData.price || 0;
            if (!packageName) packageName = pkgData.name || "";
          }
        }
        if (
          inactiveSub.package_name &&
          packageName &&
          inactiveSub.package_name.trim().toLowerCase() !== packageName.trim().toLowerCase()
        ) {
          const pkgByName = await findActivePackageByName(inactiveSub.package_name);
          if (pkgByName) {
            resolvedPkgId = pkgByName.id;
            packageName = pkgByName.name;
            packagePrice = pkgByName.price || packagePrice;
          }
        }
        setExpiredSubscriptionDetails({
          id: inactiveSub.id,
          package_id: resolvedPkgId,
          package_name: packageName || inactiveSub.package_name || "",
          price: packagePrice,
        });
      }
    }
  };

  const handleFastRenewal = async () => {
    if (!user || !expiredSubscriptionDetails) return;
    
    setRenewalLoading(true);
    
    try {
      const { error: paymentError } = await supabase.from("package_payments").insert({
        user_id: user.id,
        package_id: expiredSubscriptionDetails.package_id,
        package_name: expiredSubscriptionDetails.package_name,
        amount: expiredSubscriptionDetails.price,
        payment_method: "pix",
        payment_status: "pending",
        notes: "Renovação rápida pelo aplicativo (PIX)"
      });
      
      if (paymentError) throw paymentError;
      
      const { data: admins } = await supabase
        .from("user_roles")
        .select("user_id")
        .eq("role", "admin");

      if (admins) {
        const notifications = admins.map((admin) => ({
          user_id: admin.user_id,
          title: "🔄 Renovação Rápida",
          message: `${customerName || 'Um cliente'} solicitou RENOVAÇÃO do ${expiredSubscriptionDetails.package_name} - R$ ${expiredSubscriptionDetails.price.toFixed(2)}. Confira na aba Pedidos.`,
          type: "subscription_purchase",
        }));
        await supabase.from("notifications").insert(notifications);
      }
      
      setRenewalSuccess(true);
      toast.success("Pedido de renovação enviado!", { description: "O barbeiro confirmará seu pagamento." });
    } catch (error) {
      console.error("Erro na renovação:", error);
      toast.error("Ocorreu um erro ao processar sua renovação.");
    } finally {
      setRenewalLoading(false);
    }
  };

  // Fetch user's subscription bookings
  // Track usage per service for the CURRENT subscription period (based on subscription_start_date)
  // Also track weekly bookings against the weekly booking limit (supports multiple bookings in same week/day)
  const fetchSubscriptionBookings = async () => {
    if (!user) {
      setSubscriptionBookedWeeks([]);
      setServiceUsageThisMonth({});
      setEarliestCycleCreatedAt(null);
      return;
    }

    // First get the subscription to know the period and reset date
    const { data: subscription } = await supabase
      .from("subscription_progress")
      .select("subscription_start_date, usage_reset_date")
      .eq("user_id", user.id)
      .eq("is_active", true)
      .maybeSingle();

    const subscriptionStart = subscription?.subscription_start_date 
      ? parseISO(subscription.subscription_start_date) 
      : startOfMonth(new Date());
    
    // Usage reset date is used to filter out appointments from previous periods
    // This is updated when admin renews the subscription
    const usageResetDate = subscription?.usage_reset_date 
      ? new Date(subscription.usage_reset_date) 
      : subscriptionStart;

    // Fetch appointments with their services - from subscription start date
    // Also fetch created_at and notes to compare with usage_reset_date and group manual multi-service batches
    const { data: appointments } = await supabase
      .from("appointments")
      .select(`
        id,
        appointment_date,
        appointment_time,
        service_id,
        created_at,
        notes,
        appointment_services (service_id)
      `)
      .eq("user_id", user.id)
      .eq("payment_method", "subscription")
      .neq("status", "cancelled");

    if (appointments && appointments.length > 0) {
      // Filter appointments created after the usage reset date
      // This ensures that when subscription is renewed, old appointments don't count
      const validAppointments = appointments.filter(apt => {
        const createdAt = new Date(apt.created_at);
        return createdAt >= usageResetDate;
      });

      const earliestValid = validAppointments.reduce<string | null>((earliest, apt) => {
        if (!apt.created_at) return earliest;
        if (!earliest) return apt.created_at;
        return new Date(apt.created_at).getTime() < new Date(earliest).getTime() ? apt.created_at : earliest;
      }, null);
      setEarliestCycleCreatedAt(earliestValid);

      // Count 1 booking per appointment so 2 separate appointments on the same day use 2 weekly credits,
      // while grouping multi-service manual entries created together via admin "Registrar Uso".
      const bookingDates: Date[] = [];
      const manualBatchKeys = new Set<string>();
      for (const apt of validAppointments) {
        const isManualBatch = typeof apt.notes === "string" && apt.notes.startsWith("Uso manual de assinatura");
        if (isManualBatch) {
          const minuteBucket = Math.floor(new Date(apt.created_at).getTime() / 60000);
          const batchKey = `${apt.appointment_date}:${minuteBucket}`;
          if (manualBatchKeys.has(batchKey)) continue;
          manualBatchKeys.add(batchKey);
        }
        bookingDates.push(parseISO(apt.appointment_date));
      }
      setSubscriptionBookedWeeks(bookingDates);
      
      // Count ACTUAL per-service usage from appointments
      // Each service is tracked individually, so packages with different quantities
      // (e.g., Barba 4, Corte 2) allow remaining individual benefits to be booked
      const usageMap: Record<string, number> = {};
      
      for (const apt of validAppointments) {
        // Count the main service
        if (apt.service_id) {
          usageMap[apt.service_id] = (usageMap[apt.service_id] || 0) + 1;
        }
        // Count additional services from appointment_services
        if (apt.appointment_services && Array.isArray(apt.appointment_services)) {
          for (const as of apt.appointment_services) {
            if (as.service_id) {
              usageMap[as.service_id] = (usageMap[as.service_id] || 0) + 1;
            }
          }
        }
      }
      
      setServiceUsageThisMonth(usageMap);
    } else {
      setSubscriptionBookedWeeks([]);
      setServiceUsageThisMonth({});
      setEarliestCycleCreatedAt(null);
    }
  };

  const fetchServices = async () => {
    const { data, error } = await supabase
      .from("services")
      .select("*")
      .eq("active", true)
      .order("price");

    if (!error && data) {
      setServices(data);
    }
  };

  const fetchPackages = async () => {
    const { data: packagesData, error: packagesError } = await supabase
      .from("packages")
      .select("*")
      .eq("active", true)
      .order("price");

    if (packagesError || !packagesData) return;

    const packagesWithItems: Package[] = await Promise.all(
      packagesData.map(async (pkg) => {
        const { data: items } = await supabase
          .from("package_items")
          .select("*")
          .eq("package_id", pkg.id);
        
        return {
          ...pkg,
          items: items || []
        };
      })
    );

    setPackages(packagesWithItems);
  };

  const getEffectiveDuration = (services: Service[], isSubscriber: boolean): number => {
    return services.reduce((sum, s) => sum + s.duration_minutes, 0);
  };

  // Calculate total duration and required slots
  const totalDuration = getEffectiveDuration(selectedServices, usingSubscription);
  const requiredSlots = Math.ceil(totalDuration / 30);

  // Helper function to add minutes to a time string (HH:mm:ss)
  const addMinutesToTime = (timeStr: string, minutes: number): string => {
    const [hours, mins] = timeStr.split(':').map(Number);
    const totalMinutes = hours * 60 + mins + minutes;
    const newHours = Math.floor(totalMinutes / 60) % 24;
    const newMins = totalMinutes % 60;
    return `${String(newHours).padStart(2, '0')}:${String(newMins).padStart(2, '0')}:00`;
  };

  const fetchAvailableSlots = async (date: Date) => {
    const requestId = ++slotsRequestIdRef.current;
    setAvailableSlots([]);

    const dayOfWeek = getDay(date);
    const dateStr = format(date, "yyyy-MM-dd");

    // Calculate required slots inside function to ensure fresh value
    const currentTotalDuration = getEffectiveDuration(selectedServices, usingSubscription);
    const currentRequiredSlots = Math.ceil(currentTotalDuration / 30) || 1;

    try {
      const { data: weeklySlots, error: slotsError } = await supabase
        .from("time_slots")
        .select("*")
        .eq("day_of_week", dayOfWeek)
        .eq("is_blocked", false)
        .order("slot_time");

      if (slotsError) {
        console.error("Error fetching slots:", slotsError);
        return;
      }

      // Horário especial: substitui o semanal nesta data e/ou soma a madrugada
      // de um horário que virou a noite no dia anterior
      const special = await getSpecialSlotsForDate(dateStr);
      const slots = applySpecialSlots(weeklySlots as any[], special, dateStr) as TimeSlot[];

      // Fetch ALL blocked times (manual + auto-generated from appointments)
      // This is the primary source of truth for clients because RLS prevents
      // them from seeing other users' appointments
      const { data: allBlocks, error: blocksError } = await supabase
        .from("blocked_dates")
        .select("blocked_time")
        .eq("blocked_date", dateStr);

      if (blocksError) {
        console.error("Error fetching blocked dates:", blocksError);
        return;
      }

      if (requestId !== slotsRequestIdRef.current) return;

      // Se houver bloqueio de dia inteiro (blocked_time === null), nenhum horário fica disponível
      if (allBlocks?.some((b) => !b.blocked_time)) {
        setBookedTimes([]);
        setAvailableSlots([]);
        return;
      }

      const occupiedTimes = new Set<string>(
        allBlocks?.map((b) => b.blocked_time).filter(Boolean) as string[] || []
      );

      setBookedTimes(Array.from(occupiedTimes));

      // Filtrar horários que já passaram (para o dia atual)
      const now = new Date();
      const isToday = format(date, "yyyy-MM-dd") === format(now, "yyyy-MM-dd");
      const currentTime = format(now, "HH:mm:ss");

      // Get all slot times for checking consecutive availability
      const allSlotTimes = slots?.map(s => s.slot_time) || [];

      const availableSlots = slots?.filter((slot) => {
        // Excluir horários ocupados
        if (occupiedTimes.has(slot.slot_time)) {
          return false;
        }
        // Se for hoje, excluir horários que já passaram
        if (isToday && slot.slot_time <= currentTime) {
          return false;
        }

        // Check if we have enough consecutive slots for the total service duration
        if (currentRequiredSlots > 1) {
          for (let i = 1; i < currentRequiredSlots; i++) {
            const nextSlotTime = addMinutesToTime(slot.slot_time, i * 30);
            // The next required slot must exist within the day's operating hours.
            // If the shop closes at 18:30, a 60min service starting at 18:30 would
            // need a 19:00 slot that doesn't exist -> not available.
            if (!allSlotTimes.includes(nextSlotTime)) {
              return false;
            }
            // The next slot must also not be occupied/blocked
            if (occupiedTimes.has(nextSlotTime)) {
              return false;
            }
            // Check if next slot is not in the past for today
            if (isToday && nextSlotTime <= currentTime) {
              return false;
            }
          }
        }

        return true;
      }) || [];

      setAvailableSlots(availableSlots);
    } catch (err) {
      console.error("Error loading available slots:", err);
      if (requestId === slotsRequestIdRef.current) {
        setAvailableSlots([]);
        toast.error("Erro ao carregar horários disponíveis. Tente novamente.");
      }
    }
  };

  const handleServiceSelect = (service: Service) => {
    // Deselecionar pacote se selecionar serviço avulso
    setSelectedPackage(null);
    setSelectedServices(prev => {
      const isSelected = prev.some(s => s.id === service.id);
      if (isSelected) {
        return prev.filter(s => s.id !== service.id);
      } else {
        return [...prev, service];
      }
    });
  };

  const handlePackageSelect = (pkg: Package) => {
    // Limpar serviços avulsos e selecionar pacote
    setSelectedServices([]);
    setSelectedPackage(prev => prev?.id === pkg.id ? null : pkg);
  };

  const handleContinueToDate = () => {
    if (selectedServices.length === 0 && !selectedPackage) {
      toast.error("Selecione pelo menos um serviço ou pacote");
      return;
    }
    animateStepTransition("forward");
    setTimeout(() => setStep(2), 200);
  };

  // Verificar adicional noturno (18h+) — aplica em qualquer dia da semana
  const isNightSurcharge = (() => {
    if (!selectedTime) return false;
    const hour = parseInt(selectedTime.split(':')[0], 10);
    return hour >= 19;
  })();
  // Valor do adicional noturno usa o extraFee configurado (se ativo), senão R$ 5,00 padrão
  const nightSurchargeAmount = isNightSurcharge
    ? (extraFee.enabled && extraFee.amount > 0 ? extraFee.amount : 5)
    : 0;
  const thursdaySurcharge = nightSurchargeAmount;

  // Taxa adicional configurável (não aplica para assinantes; respeita dias da semana selecionados)
  // Quando o adicional noturno já usa o extraFee, não somamos novamente
  const extraFeeApplies = !usingSubscription && !isNightSurcharge && isExtraFeeApplicable(extraFee, selectedDate ?? null);
  const extraFeeAmount = extraFeeApplies ? extraFee.amount : 0;

  // Cálculos de totais
  const normalizeString = (str: string) => str.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

  const getServicePrice = (s: Service) => {
    if (activeReward?.isFreeService) {
      const rewardName = normalizeString(activeReward.name);
      const serviceName = normalizeString(s.name);
      
      if (rewardName.includes("corte") && serviceName.includes("corte")) return 0;
      if (rewardName.includes("barba") && serviceName.includes("barba")) return 0;
      if (rewardName.includes("pezinho") && serviceName.includes("pezinho")) return 0;
    }
    return s.price;
  }
  
  const basePrice = selectedPackage ? selectedPackage.price : selectedServices.reduce((sum, s) => sum + getServicePrice(s), 0);
  let computedTotal = basePrice + thursdaySurcharge + extraFeeAmount;
  
  // Apply percentage discount
  if (activeReward?.discountPercentage) {
    const discountAmt = computedTotal * (activeReward.discountPercentage / 100);
    computedTotal = Math.max(0, computedTotal - discountAmt);
  }
  // Apply fixed amount discount
  if (activeReward?.discountAmount) {
    computedTotal = Math.max(0, computedTotal - activeReward.discountAmount);
  }
  const totalPrice = computedTotal;
  // Compute the actual discount amount for display/notes
  const actualDiscountAmount = activeReward?.discountPercentage
    ? Math.round((basePrice + thursdaySurcharge + extraFeeAmount) * (activeReward.discountPercentage / 100) * 100) / 100
    : (activeReward?.discountAmount || 0);

  const handleDateSelect = (date: Date | undefined) => {
    setSelectedDate(date);
    setSelectedTime(null);
    setAvailableSlots([]);
  };

  const handleTimeSelect = (time: string) => {
    setSelectedTime(time);
    animateStepTransition("forward");
    setTimeout(() => setStep(3), 200);
  };

  const validateCustomerInfo = (): boolean => {
    const errors: { name?: string; whatsapp?: string } = {};
    
    const effectiveName = customerName.trim()
      || (user?.user_metadata?.full_name as string)?.trim()
      || (user?.user_metadata?.name as string)?.trim()
      || "";

    if (!customerName && effectiveName) {
      setCustomerName(effectiveName);
    }

    if (!effectiveName) {
      errors.name = "Nome não encontrado. Faça login novamente.";
    } else if (effectiveName.length < 2) {
      errors.name = "Nome deve ter pelo menos 2 caracteres";
    } else if (effectiveName.length > 100) {
      errors.name = "Nome deve ter no máximo 100 caracteres";
    }
    
    const cleanWhatsApp = customerWhatsApp.replace(/\D/g, "");
    if (!cleanWhatsApp) {
      errors.whatsapp = "WhatsApp é obrigatório";
    } else if (cleanWhatsApp.length < 10 || cleanWhatsApp.length > 11) {
      errors.whatsapp = "WhatsApp deve ter 10 ou 11 dígitos";
    }
    
    setFormErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleCustomerInfoSubmit = async (paymentMethod: "pix" | "cartao" | "reception") => {
    if (!validateCustomerInfo()) return;
    
    // Set payment method and confirm booking in one action
    setSelectedPaymentMethod(paymentMethod);
    
    // We need to pass the payment method directly since setState is async
    await handleConfirmBookingWithPayment(paymentMethod);
  };

  const isWithinSubscriptionPeriod = (targetDate: Date): boolean => {
    if (!activeSubscription) return true;
    const subStart = startOfDay(activeSubscription.subscription_start_date);
    const subEnd = endOfDay(activeSubscription.subscription_end_date);
    return (
      (isAfter(targetDate, subStart) || isEqual(targetDate, subStart)) &&
      (isBefore(targetDate, subEnd) || isEqual(targetDate, subEnd))
    );
  };

  const validateSubscriptionForBooking = (targetDate: Date): boolean => {
    if (!usingSubscription || !activeSubscription) return true;

    if (!isWithinSubscriptionPeriod(targetDate)) {
      const startFormatted = format(activeSubscription.subscription_start_date, "dd/MM", { locale: ptBR });
      const endFormatted = format(activeSubscription.subscription_end_date, "dd/MM", { locale: ptBR });
      toast.error("Data fora do período da assinatura", {
        description: `Sua assinatura é válida de ${startFormatted} até ${endFormatted}.`
      });
      return false;
    }

    if (subscriptionBookedWeeks.length >= activeSubscription.monthly_cuts_limit) {
      toast.error("Limite de agendamentos atingido", {
        description: `Você já agendou todos os ${activeSubscription.monthly_cuts_limit} cortes deste ciclo.`
      });
      return false;
    }

    if (isWeekBooked(targetDate)) {
      toast.error("Limite semanal atingido", {
        description: activeSubscription.weekly_booking_limit > 1
          ? `Seu pacote permite ${activeSubscription.weekly_booking_limit} agendamentos por semana e você já usou todos nesta semana. Escolha outra semana do ciclo.`
          : "Você já tem um agendamento nesta semana. Escolha uma data em outra semana."
      });
      return false;
    }

    // Validate real monthly quota per service (allows reserving all cycle cuts across future weeks within validity)
    for (const service of selectedServices) {
      const packageItem = subscriptionPackageItems.find(item =>
        item.service_id === service.id ||
        item.service_name.toLowerCase() === service.name.toLowerCase()
      );

      if (packageItem) {
        const limit = packageItem.quantity;
        const realUsed = serviceUsageThisMonth[service.id] || 0;

        if (realUsed >= limit) {
          toast.error(`Limite de ${service.name} atingido`, {
            description: `Você já utilizou todos os ${limit} créditos deste serviço neste ciclo.`
          });
          return false;
        }
      }
    }

    return true;
  };

  const handleConfirmBookingWithPayment = async (paymentMethod: "pix" | "cartao" | "reception") => {
    if (selectedServices.length === 0 || !selectedDate || !selectedTime) {
      toast.error("Dados incompletos", { description: "Selecione serviços, data e horário." });
      return;
    }
    
    if (!user) {
      toast.error("Login necessário", { description: "Faça login para confirmar seu agendamento." });
      navigate("/login");
      return;
    }

    const effectiveName = customerName.trim()
      || (user.user_metadata?.full_name as string)?.trim()
      || (user.user_metadata?.name as string)?.trim()
      || "";

    if (!effectiveName || !customerWhatsApp.replace(/\D/g, "")) {
      toast.error("Dados incompletos", { description: "Preencha seu WhatsApp corretamente." });
      return;
    }

    setLoading(true);

    // Atualiza apenas o telefone no perfil, preservando estritamente o nome original do cadastro
    const cleanPhone = customerWhatsApp.replace(/\D/g, "");
    const { error: profileError } = await supabase
      .from("profiles")
      .update({ phone: cleanPhone })
      .eq("user_id", user.id);

    if (profileError) {
      console.error("Error updating phone in profile:", profileError);
    }

    const appointmentDate = format(selectedDate, "yyyy-MM-dd");
    
    const totalDuration = selectedServices.reduce((sum, s) => sum + s.duration_minutes, 0);
    const requiredSlots = Math.ceil(totalDuration / 30);
    
    const timesToCheck = [selectedTime];
    for (let i = 1; i < requiredSlots; i++) {
      timesToCheck.push(addMinutesToTime(selectedTime, i * 30));
    }

    try {
      const slotValidation = await areAppointmentSlotsValid(appointmentDate, timesToCheck);
      if (!slotValidation.valid) {
        setLoading(false);
        toast.error("Horário indisponível", {
          description: slotValidation.reason || "Este horário não está disponível para a data selecionada.",
        });
        fetchAvailableSlots(selectedDate);
        return;
      }
    } catch (validationError) {
      console.error("Error validating appointment slots:", validationError);
      setLoading(false);
      toast.error("Erro ao validar horário", {
        description: "Não foi possível confirmar o expediente. Tente novamente.",
      });
      return;
    }

    const { data: existingAppointments } = await supabase
      .from("appointments")
      .select("id")
      .eq("appointment_date", appointmentDate)
      .in("appointment_time", timesToCheck)
      .neq("status", "cancelled");

    if (existingAppointments && existingAppointments.length > 0) {
      setLoading(false);
      toast.error("Horário indisponível", { 
        description: requiredSlots > 1
          ? "Um ou mais horários necessários já foram reservados. Por favor, escolha outro."
          : "Este horário já foi reservado. Por favor, escolha outro." 
      });
      fetchAvailableSlots(selectedDate);
      return;
    }

    if (!validateSubscriptionForBooking(selectedDate)) {
      setLoading(false);
      return;
    }

    const { data: appointment, error } = await supabase
      .from("appointments")
      .insert({
        user_id: user.id,
        service_id: selectedServices[0].id,
        appointment_date: appointmentDate,
        appointment_time: selectedTime,
        status: "pending",
        payment_status: (usingSubscription || (activeReward && totalPrice === 0)) ? "paid" : "pending",
        payment_method: usingSubscription ? "subscription" : (activeReward && totalPrice === 0 ? "reception" : paymentMethod),
        used_referral_redemption_id: activeReward?.type === 'referral' ? activeReward.id : null,
        used_store_redemption_id: activeReward?.type === 'store' ? activeReward.id : null,
        notes: (() => {
          if (usingSubscription) return "Agendamento via assinatura";
          const parts: string[] = [];
          if (activeReward) {
            if (activeReward.isFreeService) {
              parts.push(`🎁 Prêmio: ${activeReward.name}`);
            } else if (actualDiscountAmount > 0) {
              parts.push(`🎟️ Cupom: ${activeReward.name} (-R$${actualDiscountAmount.toFixed(2)})`);
            }
          }
          if (isNightSurcharge) parts.push(`⚠️ Adicional noturno (19h+): +R$${nightSurchargeAmount.toFixed(2).replace('.', ',')}`);
          const feeNote = extraFeeApplies ? buildExtraFeeNote(extraFee) : "";
          if (feeNote) parts.push(feeNote);
          return parts.length ? parts.join("\n") : null;
        })(),
      })
      .select()
      .single();

    if (error || !appointment) {
      setLoading(false);
      if (error?.code === '23505') {
        toast.error("Horário indisponível", { 
          description: "Este horário acabou de ser reservado. Por favor, escolha outro." 
        });
      } else {
        toast.error("Erro ao agendar", { description: "Tente novamente mais tarde." });
      }
      return;
    }

    // Marcar prêmio como usado
    if (activeReward) {
      if (activeReward.type === 'referral') {
        await supabase
          .from('referral_redemptions')
          .update({ status: 'used' })
          .eq('id', activeReward.id);
      } else if (activeReward.type === 'store') {
        await supabase
          .from('store_redemptions')
          .update({ status: 'fulfilled' })
          .eq('id', activeReward.id);
      }
    }

    if (selectedServices.length > 1) {
      const additionalServices = selectedServices.slice(1).map(service => ({
        appointment_id: appointment.id,
        service_id: service.id,
      }));

      const { error: servicesError } = await supabase
        .from("appointment_services")
        .insert(additionalServices);

      if (servicesError) {
        console.error("Error inserting appointment services:", servicesError);
      }
    }

    if (usingSubscription && activeSubscription) {
      if (!activeSubscription.has_started) {
        // First time starting the cycle from client booking; preserve any earlier appointments already in this unstarted cycle.
        const newApptMs = new Date(appointment.created_at || new Date().toISOString()).getTime();
        const earliestMs = earliestCycleCreatedAt ? new Date(earliestCycleCreatedAt).getTime() : newApptMs;
        const cycleStartMs = Math.min(newApptMs, earliestMs);
        const todayStr = format(new Date(cycleStartMs), "yyyy-MM-dd");
        const resetDate = new Date(cycleStartMs - 1000).toISOString();
        
        const startError = await supabase
          .from("subscription_progress")
          .update({
             subscription_start_date: todayStr,
             current_month_start: todayStr,
             current_week_start: todayStr,
             usage_reset_date: resetDate
          })
          .eq("id", activeSubscription.id);
          
        if (startError.error) {
          console.error("Error starting subscription:", startError.error);
        } else {
          // Update local state to reflect it has started
          setActiveSubscription({
            ...activeSubscription,
            has_started: true,
            usage_reset_date: resetDate,
            subscription_start_date: parseISO(todayStr),
            subscription_end_date: addDays(parseISO(todayStr), 30),
          });
        }
      }
      await fetchSubscriptionBookings();
    }

    setLoading(false);
    toast.success("Agendamento realizado!", { description: "Aguardando confirmação do barbeiro." });
    setStep(4);
    setTimeout(() => {
      if (stepContentRef.current) {
        gsap.fromTo(
          stepContentRef.current,
          { opacity: 0, scale: 0.9 },
          { opacity: 1, scale: 1, duration: 0.6, ease: "back.out(1.7)" }
        );
        const successIcon = stepContentRef.current.querySelector(".success-icon");
        if (successIcon) {
          gsap.fromTo(
            successIcon,
            { scale: 0, rotation: -180 },
            { scale: 1, rotation: 0, duration: 0.5, delay: 0.2, ease: "back.out(2)" }
          );
        }
      }
    }, 50);
  };

  const handleConfirmBooking = async () => {
    if (selectedServices.length === 0 || !selectedDate || !selectedTime) {
      toast.error("Dados incompletos", { description: "Selecione serviços, data e horário." });
      return;
    }
    
    if (!user) {
      toast.error("Login necessário", { description: "Faça login para confirmar seu agendamento." });
      navigate("/login");
      return;
    }

    const effectiveName = customerName.trim()
      || (user.user_metadata?.full_name as string)?.trim()
      || (user.user_metadata?.name as string)?.trim()
      || "";

    if (!effectiveName || !customerWhatsApp.replace(/\D/g, "")) {
      toast.error("Dados incompletos", { description: "Preencha seu WhatsApp corretamente." });
      return;
    }

    setLoading(true);

    // Atualiza apenas o telefone no perfil, preservando estritamente o nome do cadastro
    const cleanPhone = customerWhatsApp.replace(/\D/g, "");
    const { error: profileError } = await supabase
      .from("profiles")
      .update({ phone: cleanPhone })
      .eq("user_id", user.id);

    if (profileError) {
      console.error("Error updating phone in profile:", profileError);
    }

    // CRITICAL: Check if all required slots are still available before proceeding
    const appointmentDate = format(selectedDate, "yyyy-MM-dd");
    
    // Generate all time slots that will be occupied based on total duration
    const timesToCheck = [selectedTime];
    for (let i = 1; i < requiredSlots; i++) {
      timesToCheck.push(addMinutesToTime(selectedTime, i * 30));
    }

    try {
      const slotValidation = await areAppointmentSlotsValid(appointmentDate, timesToCheck);
      if (!slotValidation.valid) {
        setLoading(false);
        toast.error("Horário indisponível", {
          description: slotValidation.reason || "Este horário não está disponível para a data selecionada.",
        });
        fetchAvailableSlots(selectedDate);
        return;
      }
    } catch (validationError) {
      console.error("Error validating appointment slots:", validationError);
      setLoading(false);
      toast.error("Erro ao validar horário", {
        description: "Não foi possível confirmar o expediente. Tente novamente.",
      });
      return;
    }

    const { data: existingAppointments } = await supabase
      .from("appointments")
      .select("id")
      .eq("appointment_date", appointmentDate)
      .in("appointment_time", timesToCheck)
      .neq("status", "cancelled");

    if (existingAppointments && existingAppointments.length > 0) {
      setLoading(false);
      toast.error("Horário indisponível", { 
        description: requiredSlots > 1
          ? "Um ou mais horários necessários já foram reservados. Por favor, escolha outro."
          : "Este horário já foi reservado. Por favor, escolha outro." 
      });
      // Refresh available times
      fetchAvailableSlots(selectedDate);
      return;
    }

    if (!validateSubscriptionForBooking(selectedDate)) {
      setLoading(false);
      return;
    }

    // Criar o agendamento com o primeiro serviço (para compatibilidade)
    const { data: appointment, error } = await supabase
      .from("appointments")
      .insert({
        user_id: user.id,
        service_id: selectedServices[0].id,
        appointment_date: appointmentDate,
        appointment_time: selectedTime,
        status: "pending",
        payment_status: usingSubscription ? "paid" : "pending",
        payment_method: usingSubscription ? "subscription" : selectedPaymentMethod,
        notes: (() => {
          if (usingSubscription) return "Agendamento via assinatura";
          const parts: string[] = [];
          if (activeReward) {
            if (activeReward.isFreeService) {
              parts.push(`🎁 Prêmio: ${activeReward.name}`);
            } else if (actualDiscountAmount > 0) {
              parts.push(`🎟️ Cupom: ${activeReward.name} (-R$${actualDiscountAmount.toFixed(2)})`); 
            }
          }
          if (isNightSurcharge) parts.push(`⚠️ Adicional noturno (19h+): +R$${nightSurchargeAmount.toFixed(2).replace('.', ',')}`);
          const feeNote = extraFeeApplies ? buildExtraFeeNote(extraFee) : "";
          if (feeNote) parts.push(feeNote);
          return parts.length ? parts.join("\n") : null;
        })(),
      })
      .select()
      .single();

    if (error || !appointment) {
      setLoading(false);
      // Check if it's a unique constraint violation
      if (error?.code === '23505') {
        toast.error("Horário indisponível", { 
          description: "Este horário acabou de ser reservado. Por favor, escolha outro." 
        });
      } else {
        toast.error("Erro ao agendar", { description: "Tente novamente mais tarde." });
      }
      return;
    }

    // Inserir apenas serviços adicionais na tabela de junção (o primeiro já está em service_id)
    // Marcar prêmio como usado
    if (activeReward) {
      if (activeReward.type === 'referral') {
        await supabase
          .from('referral_redemptions')
          .update({ status: 'used' })
          .eq('id', activeReward.id);
      } else if (activeReward.type === 'store') {
        await supabase
          .from('store_redemptions')
          .update({ status: 'fulfilled' })
          .eq('id', activeReward.id);
      }
    }

    if (selectedServices.length > 1) {
      const additionalServices = selectedServices.slice(1).map(service => ({
        appointment_id: appointment.id,
        service_id: service.id,
      }));

      const { error: servicesError } = await supabase
        .from("appointment_services")
        .insert(additionalServices);

      if (servicesError) {
        console.error("Error inserting appointment services:", servicesError);
      }
    }

    // Refresh subscription bookings to update remaining count
    if (usingSubscription) {
      await fetchSubscriptionBookings();
    }

    setLoading(false);
    toast.success("Agendamento realizado!", { description: "Aguardando confirmação do barbeiro." });
    setStep(4);
    // Special success animation
    setTimeout(() => {
      if (stepContentRef.current) {
        gsap.fromTo(
          stepContentRef.current,
          { opacity: 0, scale: 0.9 },
          { opacity: 1, scale: 1, duration: 0.6, ease: "back.out(1.7)" }
        );
        const successIcon = stepContentRef.current.querySelector(".success-icon");
        if (successIcon) {
          gsap.fromTo(
            successIcon,
            { scale: 0, rotation: -180 },
            { scale: 1, rotation: 0, duration: 0.5, delay: 0.2, ease: "back.out(2)" }
          );
        }
      }
    }, 50);
  };

  const copyPixCode = (amount: number, description: string = "") => {
    const pixPayload = generatePixPayload({
      pixKey: PIX_KEY,
      merchantName: "NATAN BARBER",
      merchantCity: "LAURO MULLER",
      amount: amount,
      description: description.substring(0, 25),
    });
    navigator.clipboard.writeText(pixPayload);
    toast.success("Código PIX copiado!", { description: `Valor: R$ ${amount.toFixed(2).replace('.', ',')}` });
  };


  const goBack = () => {
    if (step > 1) {
      animateStepTransition("backward");
      setTimeout(() => setStep(step - 1), 200);
    }
  };

  // Disable days: past, dias fechados (não cadastrados em time_slots), Sábado para assinantes
  const disabledDays = (date: Date) => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const dayOfWeek = getDay(date);

    if (date < today) return true;

    // Bloquear dias que não estão configurados como abertos
    // (exceto se houver horário especial cadastrado para a data)
    const hasSpecial = specialDates.includes(format(date, "yyyy-MM-dd"));
    if (!openDays.includes(dayOfWeek) && !hasSpecial) return true;

    // Bloquear datas com dia inteiro bloqueado pelo admin
    if (fullBlockedDates.includes(format(date, "yyyy-MM-dd"))) return true;

    // Assinantes não podem agendar no sábado
    if (usingSubscription && dayOfWeek === 6) return true;

    return false;
  };

  // Count how many subscription bookings fall in the same week as the given date
  const getBookingsInWeek = (date: Date): number => {
    return subscriptionBookedWeeks.filter(bookedDate =>
      isSameWeek(date, bookedDate, { weekStartsOn: 0 })
    ).length;
  };

  // Check if a date is in a week that already reached the weekly booking limit
  const isWeekBooked = (date: Date): boolean => {
    const limit = activeSubscription?.weekly_booking_limit ?? 1;
    return getBookingsInWeek(date) >= limit;
  };

  // Modifiers for calendar to highlight booked weeks
  const calendarModifiers = usingSubscription ? {
    bookedWeek: (date: Date) => isWeekBooked(date) && !disabledDays(date),
  } : {};

  const calendarModifiersClassNames = {
    bookedWeek: "bg-amber-500/20 text-amber-500 hover:bg-amber-500/30 border border-amber-500/50",
  };

  return (
    <div className="min-h-screen relative overflow-hidden safe-bottom">
      <AnimatedBackground />

      {/* Header */}
      <header className="relative z-10 flex items-center justify-between px-3 sm:px-6 py-3 sm:py-4 max-w-7xl mx-auto safe-top">
        <div className="flex items-center gap-2 sm:gap-3">
          <img 
            src={logoImage} 
            alt="Natan Barber" 
            className="w-9 h-9 sm:w-12 sm:h-12 rounded-full object-cover border-2 border-primary/30 shadow-gold-glow" 
          />
          <OpenClosedBadge />
        </div>

        <nav className="flex items-center gap-1 sm:gap-2">
          <Button 
            variant="ghost" 
            size="icon"
            onClick={() => navigate('/indique')}
            className="text-primary hover:bg-primary/10 rounded-full shrink-0 animate-pulse-slow"
            title="Indique e Ganhe"
          >
            <Gift className="w-5 h-5" />
          </Button>
          <NotificationsDropdown />
          {isAdmin && (
            <Button 
              variant="ghost" 
              size="sm" 
              onClick={() => navigate("/admin")} 
              className="text-foreground hover:text-primary text-xs sm:text-sm touch-target"
            >
              Admin
            </Button>
          )}
          <ProfileMenu />
        </nav>
      </header>

      {/* Hero Section */}
      <section className="relative z-10 text-center py-4 sm:py-8 px-4">
        <img 
          src={natanHeroImage} 
          alt="Natan Barber" 
          className="w-40 xs:w-48 sm:w-56 h-auto mx-auto object-contain drop-shadow-2xl mb-3" 
        />
        
        {/* Contact Info */}
        <div className="flex items-center justify-center gap-4 sm:gap-6 text-muted-foreground text-xs sm:text-sm">
          <a 
            href="https://wa.me/554891824897" 
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1.5 sm:gap-2 hover:text-[#25D366] transition-colors touch-target"
          >
            <img src={whatsappIcon} alt="WhatsApp" className="w-4 h-4 sm:w-5 sm:h-5" />
            <span>(48) 9182-4897</span>
          </a>
          <a 
            href="https://www.instagram.com/_natan_barber_/" 
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1.5 sm:gap-2 hover:text-primary transition-colors touch-target"
          >
            <Instagram className="w-4 h-4 sm:w-5 sm:h-5" />
            <span>{INSTAGRAM}</span>
          </a>
        </div>
      </section>

      {/* Main Content */}
      <main className="booking-container relative z-10 px-3 sm:px-4 pb-8 sm:pb-12 max-w-5xl mx-auto">
        {/* Step Progress Indicator - Only show for steps 2-4 */}
        {step > 1 && step < 4 && (
          <StepIndicator currentStep={step} totalSteps={4} />
        )}
        
        <div ref={stepContentRef}>
        {/* Step 1: Services and Location */}
        {step === 1 && (
          <div className="step-content space-y-6 sm:space-y-8">
            {/* CTA Button */}
            <div className="flex justify-center w-full px-4 sm:px-0">
              <Button 
                onClick={() => document.getElementById('services-section')?.scrollIntoView({ behavior: 'smooth' })}
                className="bg-gold-gradient hover:opacity-90 text-background font-semibold px-6 sm:px-8 py-5 sm:py-6 text-base sm:text-lg rounded-xl shadow-gold-glow touch-target w-full sm:w-auto"
              >
                <CalendarIcon className="w-4 h-4 sm:w-5 sm:h-5 mr-2" />
                Agendar Horário
              </Button>
            </div>

            {/* Referral Card */}
            <div className="bg-card/60 backdrop-blur-xl rounded-xl border-l-4 border-l-primary border-y border-r border-primary/10 overflow-hidden shadow-md mx-4 sm:mx-0 relative">
              <div className="absolute top-0 right-0 bottom-0 w-1/2 opacity-50 sm:opacity-40 pointer-events-none z-0">
                <img src={natanHeroImage} alt="Natan" className="w-full h-full object-contain object-right-bottom" />
              </div>
              <div className="p-4 relative z-10">
                <h3 className="text-base font-bold text-foreground mb-3 flex items-center gap-2">
                  <Gift className="w-4 h-4 text-primary" />
                  Indique e Ganhe
                </h3>
                <div className="text-muted-foreground text-sm space-y-0.5 mb-4 max-w-[70%] sm:max-w-[80%] drop-shadow-md">
                  <p className="font-medium text-foreground">convide 5 amigos e ganhe um corte gratis</p>
                  <p className="text-xs">A cada amigo cadastrado, você ganha saldo e tickets para trocar por prêmios e produtos!</p>
                </div>
                <Button 
                  onClick={() => navigate('/indique')}
                  className="w-fit px-4 sm:px-6 text-xs sm:text-sm bg-primary/90 hover:bg-primary text-background font-medium h-9 sm:h-11 rounded-full active:scale-[0.98] transition-transform animate-pulse-slow shadow-gold-glow relative z-20"
                >
                  <Gift className="w-3.5 h-3.5 sm:w-4 sm:h-4 mr-1.5 sm:mr-2" />
                  Painel de Indicações
                </Button>
              </div>

            </div>


            {/* Services Section - Mobile Optimized */}
            <div id="services-section" className="space-y-3">
              <h3 className="text-base font-bold text-foreground flex items-center gap-2">
                <Scissors className="w-4 h-4 text-primary" />
                {usingSubscription ? `Serviços do ${activeSubscription?.package_name}` : "Nossos Serviços"}
              </h3>
              
              {usingSubscription && subscriptionPackageItems.length > 0 && (
                <p className="text-xs text-muted-foreground bg-green-500/10 p-2 rounded-lg border border-green-500/30">
                  💡 Selecione os serviços incluídos no seu pacote. Cada serviço tem uma quantidade mensal.
                </p>
              )}
              
              {/* Mobile: 2 columns, Desktop: 3 columns */}
              <div className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-4">
                {(() => {
                  // Get the services to display based on subscription mode
                  const getServicesToDisplay = () => {
                    if (usingSubscription && subscriptionPackageItems.length > 0) {
                      // Filter services that are in the package
                      return services.filter(service => {
                        return subscriptionPackageItems.some(item => 
                          item.service_id === service.id || 
                          item.service_name.toLowerCase() === service.name.toLowerCase()
                        );
                      });
                    }
                    // Normal mode - filter out subscription/premium AND subscribers_only
                    return services.filter(s => 
                      !s.subscribers_only &&
                      !s.name.toLowerCase().includes('assinatura') && 
                      !s.name.toLowerCase().includes('premium')
                    );
                  };

                  const servicesToDisplay = getServicesToDisplay()
                    .sort((a, b) => {
                      const order = ['Corte Tradicional', 'Corte Degradê', 'Sobrancelha', 'Barba', 'Pezinho'];
                      const indexA = order.indexOf(a.name);
                      const indexB = order.indexOf(b.name);
                      if (indexA !== -1 && indexB !== -1) return indexA - indexB;
                      if (indexA !== -1) return -1;
                      if (indexB !== -1) return 1;
                      return a.price - b.price;
                    });

                  return servicesToDisplay.map((service) => {
                    const isSelected = selectedServices.some(s => s.id === service.id);
                    
                    // Get package item info for this service (if using subscription)
                    const packageItem = usingSubscription 
                      ? subscriptionPackageItems.find(item => 
                          item.service_id === service.id || 
                          item.service_name.toLowerCase() === service.name.toLowerCase()
                        )
                      : null;

                    // Calculate usage for this specific service across the active cycle
                    const realUsed = serviceUsageThisMonth[service.id] || 0;
                    const serviceLimit = packageItem?.quantity || 0;
                    const serviceUsed = Math.min(serviceLimit, realUsed);
                    const serviceRemaining = Math.max(0, serviceLimit - serviceUsed);
                    const isServiceLimitReached = usingSubscription && packageItem && serviceRemaining === 0;

                    return (
                      <div
                        key={service.id}
                        className={`relative rounded-xl p-3 transition-all ${
                          isServiceLimitReached
                            ? "bg-muted/30 border border-muted cursor-not-allowed opacity-60"
                            : isSelected 
                              ? usingSubscription 
                                ? "bg-green-500/15 border-2 border-green-500 ring-2 ring-green-500/20 cursor-pointer active:scale-[0.97]"
                                : "bg-primary/15 border-2 border-primary ring-2 ring-primary/20 cursor-pointer active:scale-[0.97]" 
                              : "bg-card/60 backdrop-blur-xl border border-primary/10 cursor-pointer active:scale-[0.97]"
                        }`}
                        onClick={() => {
                          if (!isServiceLimitReached) {
                            handleServiceSelect(service);
                          } else {
                            toast.error(`Limite de ${service.name} atingido`, {
                              description: `Você já usou ${serviceUsed}/${serviceLimit} este mês.`
                            });
                          }
                        }}
                      >
                        {/* Selection indicator */}
                        {isSelected && !isServiceLimitReached && (
                          <div className={`absolute top-2 right-2 w-5 h-5 rounded-full flex items-center justify-center ${
                            usingSubscription ? "bg-green-500" : "bg-primary"
                          }`}>
                            <Check className="w-3 h-3 text-background" />
                          </div>
                        )}

                        {/* Package quantity badge - shows remaining/total */}
                        {usingSubscription && packageItem && (
                          <div className={`absolute top-2 left-2 px-2 py-0.5 rounded-full border ${
                            isServiceLimitReached 
                              ? "bg-destructive/20 border-destructive/50"
                              : "bg-green-500/20 border-green-500/50"
                          }`}>
                            <span className={`text-[10px] font-bold ${
                              isServiceLimitReached ? "text-destructive" : "text-green-500"
                            }`}>
                              {isServiceLimitReached ? "Esgotado" : `${serviceRemaining}/${serviceLimit}`}
                            </span>
                          </div>
                        )}
                        
                        {/* Icon */}
                        <div className={`w-9 h-9 rounded-lg flex items-center justify-center mb-2 ${
                          isServiceLimitReached
                            ? "bg-muted/30 mt-4"
                            : usingSubscription && packageItem 
                              ? "bg-green-500/10 mt-4" 
                              : "bg-primary/10"
                        }`}>
                          <img 
                            src={nIconImage} 
                            alt="Icon" 
                            className={`w-5 h-5 object-contain ${
                              isServiceLimitReached ? "opacity-50 grayscale" : ""
                            }`} 
                          />
                        </div>
                        
                        {/* Service Info */}
                        <h4 className={`font-semibold text-sm mb-0.5 pr-5 leading-tight ${
                          isServiceLimitReached
                            ? "text-muted-foreground"
                            : isSelected 
                              ? usingSubscription ? "text-green-500" : "text-primary" 
                              : "text-foreground"
                        }`}>
                          {service.name}
                        </h4>
                        <p className="text-[11px] text-muted-foreground mb-2 line-clamp-2 leading-relaxed">
                          {service.description || "Serviço profissional"}
                        </p>
                        
                        {/* Price and Duration */}
                        {isServiceLimitReached ? (
                          <p className="text-xs text-destructive font-medium">
                            🚫 Limite atingido ({serviceUsed}/{serviceLimit})
                          </p>
                        ) : usingSubscription ? (
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="text-xs text-muted-foreground line-through">R$ {service.price.toFixed(2)}</p>
                            <p className="text-base font-bold text-green-500">Grátis</p>
                            <span className="text-[10px] text-muted-foreground flex items-center gap-0.5">
                              <Clock className="w-2.5 h-2.5" />
                              {service.duration_minutes}min
                            </span>
                          </div>
                        ) : (
                          <div className="flex items-center gap-2 flex-wrap">
                            {activeReward && activeReward.isFreeService && getServicePrice(service) === 0 ? (
                              <>
                                <p className="text-xs text-muted-foreground line-through">R$ {service.price.toFixed(2)}</p>
                                <p className="text-base font-bold text-green-500">Grátis</p>
                              </>
                            ) : (
                              <p className="text-base font-bold text-primary">
                                R$ {service.price.toFixed(2)}
                              </p>
                            )}
                            <span className="text-[10px] text-muted-foreground flex items-center gap-0.5">
                              <Clock className="w-2.5 h-2.5" />
                              {service.duration_minutes}min
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  });
                })()}
              </div>

              {/* Spacer to prevent content from being hidden behind fixed bottom bar on mobile */}
              <div className="h-28 sm:h-0" />
            </div>

            {/* Active Subscription Card */}
            {activeSubscription && (
              <div className="mt-6 space-y-3">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-lg bg-green-500/20 flex items-center justify-center">
                    <Crown className="w-4 h-4 text-green-500" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-foreground">Sua Assinatura</h3>
                    <p className="text-xs text-muted-foreground">
                      {activeSubscription.has_started 
                        ? "Use seus benefícios para agendar"
                        : "O ciclo iniciará no seu primeiro agendamento"}
                    </p>
                  </div>
                </div>

                <div className="rounded-xl bg-gradient-to-br from-green-500/15 to-card/80 border-2 border-green-500/50 p-4">
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex flex-col">
                      <p className="font-bold text-foreground flex items-center gap-2">
                        {activeSubscription.package_name}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                        {!activeSubscription.has_started ? (
                          <span className="text-[10px] text-amber-500 font-medium flex items-center gap-1 bg-amber-500/10 w-fit px-1.5 py-0.5 rounded">
                            <Clock className="w-3 h-3" /> 1º agendamento pendente
                          </span>
                        ) : (
                          <span className="text-[10px] text-green-500 font-medium flex items-center gap-1 bg-green-500/10 w-fit px-1.5 py-0.5 rounded">
                            <Check className="w-3 h-3" /> Assinatura ativa
                          </span>
                        )}
                        <span className="text-[10px] text-green-500 font-medium bg-green-500/10 w-fit px-1.5 py-0.5 rounded">
                          {activeSubscription.weekly_booking_limit}x/semana
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 text-xs bg-green-500/20 text-green-500 px-2 py-1 rounded-full">
                      <CalendarIcon className="w-3 h-3" />
                      <span>
                        {activeSubscription.has_started 
                          ? `${format(activeSubscription.subscription_start_date, "dd/MM", { locale: ptBR })} - ${format(activeSubscription.subscription_end_date, "dd/MM", { locale: ptBR })}`
                          : "A iniciar"}
                      </span>
                    </div>
                  </div>
                  
                  {/* Service-by-service usage display */}
                  {subscriptionPackageItems.length > 0 && (
                    <div className="space-y-2 mb-4">
                      <p className="text-xs text-muted-foreground font-medium">Uso por serviço neste ciclo:</p>
                      {subscriptionPackageItems.map((item) => {
                        const realUsed = serviceUsageThisMonth[item.service_id || ''] || 0;
                        const total = item.quantity;
                        const used = Math.min(total, realUsed);
                        const remaining = Math.max(0, total - used);
                        const percentage = total > 0 ? (used / total) * 100 : 0;
                        const isExhausted = remaining === 0;
                        
                        return (
                          <div key={item.id} className="bg-muted/30 rounded-lg p-2">
                            <div className="flex items-center justify-between mb-1">
                              <span className="text-sm text-foreground">{item.service_name}</span>
                              <span className={`text-xs font-bold ${isExhausted ? 'text-destructive' : 'text-green-500'}`}>
                                {used}/{total}
                              </span>
                            </div>
                            <div className="w-full h-1.5 bg-muted rounded-full overflow-hidden">
                              <div 
                                className={`h-full transition-all ${isExhausted ? 'bg-destructive' : 'bg-green-500'}`}
                                style={{ width: `${Math.min(100, percentage)}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  
                  {/* Show booked dates in current cycle */}
                  {subscriptionBookedWeeks.length > 0 && (() => {
                    const trueLimit = subscriptionPackageItems.length > 0 
                      ? Math.max(...subscriptionPackageItems.map(i => i.quantity || 0)) 
                      : (activeSubscription.monthly_cuts_limit || 4);
                    return (
                    <div className="mb-3 p-2 bg-muted/30 rounded-lg">
                      <p className="text-[10px] text-muted-foreground mb-1">Agendamentos no ciclo ({subscriptionBookedWeeks.length}/{trueLimit}):</p>
                      <div className="flex flex-wrap gap-1">
                        {subscriptionBookedWeeks.map((date, i) => (
                          <span key={i} className="text-xs bg-amber-500/20 text-amber-500 px-2 py-0.5 rounded-full">
                            {format(date, "dd/MM")}
                          </span>
                        ))}
                      </div>
                    </div>
                  )})()}

                  {/* Check if ANY service still has credits available */}
                  {(() => {
                    const hasAnyCreditsLeft = subscriptionPackageItems.some(item => {
                      const used = serviceUsageThisMonth[item.service_id || ''] || 0;
                      return used < item.quantity;
                    });
                    
                    // Also check weekly booking limit
                    const hasWeeklySlots = subscriptionBookedWeeks.length < activeSubscription.monthly_cuts_limit;

                    if (hasAnyCreditsLeft && hasWeeklySlots) {
                      return !usingSubscription ? (
                        <Button
                          onClick={() => {
                            setUsingSubscription(true);
                            toast.success("Modo assinatura ativado!", { 
                              description: "Selecione os serviços que deseja usar."
                            });
                          }}
                          className="w-full bg-green-500 hover:bg-green-600 text-background font-semibold h-12 rounded-xl"
                        >
                          <CalendarIcon className="w-5 h-5 mr-2" />
                          Usar Benefícios da Assinatura
                        </Button>
                      ) : (
                        <div className="space-y-2">
                          <div className="flex items-center gap-2 p-3 bg-green-500/20 rounded-lg border border-green-500/50">
                            <Check className="w-5 h-5 text-green-500" />
                            <span className="text-sm font-medium text-green-500">
                              Modo assinatura ativo! Selecione os serviços acima.
                            </span>
                          </div>
                          <Button
                            variant="outline"
                            onClick={() => {
                              setUsingSubscription(false);
                              setSelectedServices([]);
                            }}
                            className="w-full border-muted-foreground/30 text-muted-foreground h-10"
                          >
                            Cancelar uso da assinatura
                          </Button>
                        </div>
                      );
                    } else {
                      return (
                        <div className="space-y-3">
                          <div className="text-center bg-destructive/10 p-3 rounded-lg border border-destructive/30">
                            <p className="text-destructive text-sm font-medium mb-1">
                              {!hasWeeklySlots 
                                ? "🚫 Limite de agendamentos do ciclo atingido!"
                                : "🚫 Todos os benefícios foram utilizados!"}
                            </p>
                            <p className="text-destructive/80 text-xs">
                              {!hasWeeklySlots 
                                ? `Você já agendou todos os ${activeSubscription.monthly_cuts_limit} horários deste ciclo.`
                                : "Você já usou todos os seus benefícios deste mês."}
                            </p>
                          </div>
                          <Button
                            className="w-full bg-gold-gradient hover:opacity-90 text-background font-semibold h-12 rounded-xl"
                            onClick={() => navigate("/buy-subscription")}
                          >
                            <Crown className="w-5 h-5 mr-2" />
                            Renovar Assinatura
                          </Button>
                        </div>
                      );
                    }
                  })()}
                </div>
              </div>
            )}

            {/* Subscribe/Renew CTA - Show if no active subscription */}
            {!activeSubscription && packages.length > 0 && (
              <div className="mt-6 space-y-3">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-lg bg-primary/20 flex items-center justify-center">
                    <Crown className="w-4 h-4 text-primary" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-foreground">
                      {hasExpiredSubscription ? "Renovar Assinatura" : "Pacotes Mensais"}
                    </h3>
                    <p className="text-xs text-muted-foreground">
                      {hasExpiredSubscription 
                        ? "Sua assinatura expirou. Renove para continuar aproveitando!" 
                        : "Economize com nossas assinaturas"}
                    </p>
                  </div>
                </div>

                {hasExpiredSubscription && (
                  <div className="flex items-center gap-2 p-3 bg-amber-500/10 rounded-lg border border-amber-500/30">
                    <Crown className="w-5 h-5 text-amber-500 flex-shrink-0" />
                    <p className="text-xs text-amber-400">
                      Renove agora e seus créditos semanais serão restaurados imediatamente!
                    </p>
                  </div>
                )}

                {hasExpiredSubscription && expiredSubscriptionDetails && expiredSubscriptionDetails.price > 0 ? (
                  <div className="flex flex-col gap-3">
                    <div className="rounded-xl bg-gradient-to-br from-primary/15 via-card/90 to-primary/5 border-2 border-primary/30 p-4">
                      {renewalSuccess ? (
                        <div className="text-center space-y-3 py-4 animate-in fade-in">
                          <div className="w-12 h-12 rounded-full bg-green-500/20 flex items-center justify-center mx-auto">
                            <Check className="w-6 h-6 text-green-500" />
                          </div>
                          <p className="font-bold text-foreground text-lg">Pedido Enviado!</p>
                          <p className="text-xs text-muted-foreground">O barbeiro confirmará o pagamento em breve.</p>
                        </div>
                      ) : isRenewing && expiredSubscriptionDetails ? (
                        <div className="space-y-4 animate-in fade-in zoom-in-95">
                          <div className="text-center">
                            <p className="text-sm font-bold text-foreground">Renovar {expiredSubscriptionDetails.package_name}</p>
                            <p className="text-xs text-muted-foreground">R$ {expiredSubscriptionDetails.price.toFixed(2)}</p>
                          </div>
                          <div className="bg-white p-2 rounded-xl w-fit mx-auto shadow-lg">
                            <QRCodeSVG
                              value={generatePixPayload({
                                pixKey: PIX_KEY,
                                merchantName: "NATAN BARBER",
                                merchantCity: "LAURO MULLER",
                                amount: expiredSubscriptionDetails.price,
                                description: `Renovacao ${expiredSubscriptionDetails.package_name}`.substring(0, 25),
                              })}
                              size={160}
                              level="M"
                              bgColor="#ffffff"
                              fgColor="#000000"
                            />
                          </div>
                          <p className="text-center text-[10px] text-muted-foreground">Escaneie o QR Code com seu banco</p>
                          <div className="flex flex-col gap-2 mt-2">
                            <Button 
                              onClick={handleFastRenewal} 
                              disabled={renewalLoading}
                              className="bg-gold-gradient hover:opacity-90 text-background font-bold shadow-gold-glow w-full"
                            >
                              {renewalLoading ? "Aguarde..." : "Confirmar Assinatura (PIX Pago)"}
                            </Button>
                            <Button variant="ghost" size="sm" onClick={() => setIsRenewing(false)} className="text-muted-foreground w-full">
                              Cancelar
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center gap-4 cursor-pointer active:scale-[0.98] transition-transform" onClick={() => setIsRenewing(true)}>
                          <div className="w-14 h-14 rounded-xl bg-gold-gradient flex items-center justify-center shadow-gold-glow flex-shrink-0">
                            <Crown className="w-7 h-7 text-background" />
                          </div>
                          <div className="flex-1">
                            <h4 className="font-bold text-foreground mb-1">Renovar Pacote</h4>
                            <p className="text-xs text-muted-foreground mb-2">Clique aqui para gerar o PIX de renovação e confirmar o pagamento.</p>
                          </div>
                        </div>
                      )}
                    </div>
                    
                    {!isRenewing && !renewalSuccess && (
                      <div 
                        className="rounded-xl bg-card border border-primary/20 p-3 cursor-pointer active:scale-[0.98] transition-transform flex items-center justify-between shadow-sm"
                        onClick={() => navigate("/buy-subscription")}
                      >
                        <div className="flex items-center gap-3">
                          <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center">
                            <Package className="w-5 h-5 text-primary" />
                          </div>
                          <div>
                            <h4 className="text-sm font-bold text-foreground">Escolher outro pacote</h4>
                            <p className="text-[10px] text-muted-foreground">Ver outras opções de assinatura</p>
                          </div>
                        </div>
                        <ChevronLeft className="w-4 h-4 text-primary rotate-180" />
                      </div>
                    )}
                  </div>
                ) : (
                  <div 
                    className="rounded-xl bg-gradient-to-br from-primary/15 via-card/90 to-primary/5 border-2 border-primary/30 p-4 cursor-pointer active:scale-[0.98] transition-transform"
                    onClick={() => navigate("/buy-subscription")}
                  >
                    <div className="flex items-center gap-4">
                      <div className="w-14 h-14 rounded-xl bg-gold-gradient flex items-center justify-center shadow-gold-glow flex-shrink-0">
                        <Crown className="w-7 h-7 text-background" />
                      </div>
                      <div className="flex-1">
                        <h4 className="font-bold text-foreground mb-1">
                          Assine um Pacote
                        </h4>
                        <p className="text-xs text-muted-foreground mb-2">
                          Pague mensalmente e agende seus cortes sem custo adicional
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <span className="text-[10px] bg-amber-600/20 text-amber-600 px-2 py-0.5 rounded-full font-medium">
                            Bronze a partir de R$ 65
                          </span>
                          <span className="text-[10px] bg-slate-400/20 text-slate-400 px-2 py-0.5 rounded-full font-medium">
                            Prata
                          </span>
                          <span className="text-[10px] bg-yellow-500/20 text-yellow-500 px-2 py-0.5 rounded-full font-medium">
                            Ouro
                          </span>
                        </div>
                      </div>
                    </div>
                    <Button 
                      className="w-full mt-4 bg-gold-gradient hover:opacity-90 text-background font-semibold h-12 rounded-xl"
                      onClick={(e) => {
                        e.stopPropagation();
                        navigate("/buy-subscription");
                      }}
                    >
                      Ver Pacotes e Assinar
                    </Button>
                  </div>
                )}
              </div>
            )}

            {/* Package Benefits - Subscriber Rewards - Always visible */}
            <div className="mt-6 space-y-4 mb-28 sm:mb-0">
              <PackageBenefits />
              <SubscriptionProgress />
            </div>
          </div>
        )}

        {/* Step 2: Select Date & Time */}
        {step === 2 && (
          <div className="step-content space-y-6">
            <div className="flex items-center gap-4 mb-4 sm:mb-6 animate-in">
              <Button variant="ghost" size="icon" onClick={goBack} className="hover:bg-primary/10">
                <ChevronLeft className="w-5 h-5" />
              </Button>
              <h2 className="text-xl sm:text-2xl font-bold text-foreground">Escolha Data e Horário</h2>
            </div>

            <div className="grid gap-4 sm:gap-6 lg:grid-cols-2">
              {/* Calendar */}
              <Card className="bg-card/60 backdrop-blur-xl border-primary/20 animate-in">
                <CardHeader className="pb-2 sm:pb-4">
                  <CardTitle className="flex items-center gap-2 text-foreground text-sm sm:text-base">
                    <CalendarIcon className="w-4 h-4 sm:w-5 sm:h-5 text-primary" />
                    Selecione a Data
                  </CardTitle>
                  {usingSubscription && subscriptionBookedWeeks.length > 0 && (
                    <p className="text-xs text-amber-500 flex items-center gap-1 mt-1">
                      <span className="w-3 h-3 rounded bg-amber-500/30 border border-amber-500/50"></span>
                      Semanas com limite semanal atingido
                    </p>
                  )}
                </CardHeader>
                <CardContent className="px-2 sm:px-6 pb-4">
                  <Calendar
                    mode="single"
                    selected={selectedDate}
                    onSelect={handleDateSelect}
                    disabled={disabledDays}
                    modifiers={calendarModifiers}
                    modifiersClassNames={calendarModifiersClassNames}
                    locale={ptBR}
                    className="rounded-md border-0 pointer-events-auto w-full"
                  />
                  {usingSubscription && selectedDate && !isWithinSubscriptionPeriod(selectedDate) && (
                    <div className="mt-3 p-2 bg-destructive/10 border border-destructive/30 rounded-lg">
                      <p className="text-xs text-destructive font-medium">
                        ⚠️ Data fora da validade do plano!
                      </p>
                      <p className="text-[10px] text-destructive/80">
                        {activeSubscription && `Escolha uma data entre ${format(activeSubscription.subscription_start_date, "dd/MM")} e ${format(activeSubscription.subscription_end_date, "dd/MM")}.`}
                      </p>
                    </div>
                  )}
                  {usingSubscription && selectedDate && isWithinSubscriptionPeriod(selectedDate) && isWeekBooked(selectedDate) && (
                    <div className="mt-3 p-2 bg-amber-500/10 border border-amber-500/30 rounded-lg">
                      <p className="text-xs text-amber-500 font-medium">
                        ⚠️ {(activeSubscription?.weekly_booking_limit ?? 1) > 1
                          ? `Você já usou os ${activeSubscription?.weekly_booking_limit} agendamentos desta semana!`
                          : "Você já tem um agendamento nesta semana!"}
                      </p>
                      <p className="text-[10px] text-amber-400/80">
                        Escolha uma data em outra semana do seu ciclo (ou cancele o agendamento existente).
                      </p>
                    </div>
                  )}
                  {usingSubscription && selectedDate && isWithinSubscriptionPeriod(selectedDate) && !isWeekBooked(selectedDate) && (() => {
                    const weeklyLimit = activeSubscription?.weekly_booking_limit ?? 1;
                    const usedInWeek = getBookingsInWeek(selectedDate);
                    const remainingInWeek = Math.max(0, weeklyLimit - usedInWeek);
                    return (
                      <div className="mt-3 p-2 bg-green-500/10 border border-green-500/30 rounded-lg">
                        <p className="text-xs text-green-500 font-medium">
                          ✓ Semana disponível para agendamento
                        </p>
                        <p className="text-[10px] text-green-400/90">
                          {usedInWeek}/{weeklyLimit} usado{usedInWeek === 1 ? "" : "s"} nesta semana • {remainingInWeek} crédito{remainingInWeek === 1 ? "" : "s"} disponíve{remainingInWeek === 1 ? "l" : "is"} nesta semana
                        </p>
                      </div>
                    );
                  })()}
                </CardContent>
              </Card>

              {/* Time Slots */}
              <Card className="bg-card/60 backdrop-blur-xl border-primary/20">
                <CardHeader className="pb-2 sm:pb-4">
                  <CardTitle className="flex items-center gap-2 text-foreground text-sm sm:text-base">
                    <Clock className="w-4 h-4 sm:w-5 sm:h-5 text-primary" />
                    Horários Disponíveis
                  </CardTitle>
                </CardHeader>
                <CardContent className="px-3 sm:px-6">
                  {!selectedDate ? (
                    <p className="text-muted-foreground text-center py-6 sm:py-8 text-sm">Selecione uma data primeiro</p>
                  ) : usingSubscription && (!isWithinSubscriptionPeriod(selectedDate) || isWeekBooked(selectedDate)) ? (
                    <p className="text-amber-500 text-center py-6 sm:py-8 text-sm">
                      {!isWithinSubscriptionPeriod(selectedDate)
                        ? "Selecione uma data dentro da validade da assinatura"
                        : "Limite desta semana atingido — selecione uma data em outra semana do ciclo"}
                    </p>
                  ) : availableSlots.length === 0 ? (
                    <p className="text-muted-foreground text-center py-6 sm:py-8 text-sm">Nenhum horário disponível nesta data</p>
                  ) : (
                    <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5 sm:gap-2 max-h-[250px] sm:max-h-[300px] overflow-y-auto pr-1 sm:pr-2">
                      {availableSlots.map((slot) => (
                        <Button
                          key={slot.id}
                          variant={selectedTime === slot.slot_time ? "default" : "outline"}
                          size="sm"
                          className={`h-9 sm:h-10 text-xs sm:text-sm ${
                            selectedTime === slot.slot_time
                              ? "bg-primary text-background"
                              : "border-primary/30 hover:border-primary hover:bg-primary/10"
                          }`}
                          onClick={() => handleTimeSelect(slot.slot_time)}
                        >
                          {slot.slot_time.slice(0, 5)}
                        </Button>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>

            {/* Night surcharge warning (18h+) */}
            {isNightSurcharge && (
              <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-3 flex items-start gap-2">
                <span className="text-lg">⚠️</span>
                <div>
                  <p className="text-sm font-semibold text-amber-500">Adicional Noturno</p>
                  <p className="text-xs text-muted-foreground">Horários a partir das 19h possuem um adicional de R$ 5,00.</p>
                </div>
              </div>
            )}

            {/* Selected Services Summary */}
            {selectedServices.length > 0 && (
              <Card className="bg-primary/5 border-primary/30">
                <CardContent className="p-3 sm:p-4 space-y-1.5 sm:space-y-2">
                  {selectedServices.map((service) => (
                    <div key={service.id} className="flex items-center justify-between text-sm">
                      <div className="flex items-center gap-2 sm:gap-3">
                        <Scissors className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-primary flex-shrink-0" />
                        <span className="text-foreground truncate">{service.name}</span>
                      </div>
                      <span className="text-muted-foreground flex-shrink-0">
                        {activeReward && activeReward.isFreeService && getServicePrice(service) === 0 ? (
                          <span className="text-green-500 font-bold">Grátis</span>
                        ) : (
                          `R$ ${service.price.toFixed(2)}`
                        )}
                      </span>
                    </div>
                  ))}
                  {isNightSurcharge && (
                    <div className="flex items-center justify-between text-sm text-amber-500">
                      <span className="flex items-center gap-2">⚠️ Adicional noturno (18h+)</span>
                      <span>+ R$ {nightSurchargeAmount.toFixed(2).replace('.', ',')}</span>
                    </div>
                  )}
                  {extraFeeAmount > 0 && (
                    <div className="flex items-center justify-between text-sm text-amber-500">
                      <span className="flex items-center gap-2">💰 {extraFee.name}</span>
                      <span>+ R$ {extraFeeAmount.toFixed(2)}</span>
                    </div>
                  )}
                  {activeReward && actualDiscountAmount > 0 && (
                    <div className="flex items-center justify-between text-sm text-green-500">
                      <span className="flex items-center gap-2">🎟️ Cupom: {activeReward.name}</span>
                      <span>- R$ {actualDiscountAmount.toFixed(2)}</span>
                    </div>
                  )}
                  <div className="flex items-center justify-between pt-2 border-t border-border mt-2">
                    <span className="font-semibold text-foreground text-sm sm:text-base">Total</span>
                    <span className="text-primary font-bold">R$ {totalPrice.toFixed(2)}</span>
                  </div>
                </CardContent>
              </Card>
            )}
          </div>
        )}

        {/* Step 3: Customer Info */}
        {step === 3 && (
          <div className="step-content space-y-6">
            <div className="flex items-center gap-4 mb-4 sm:mb-6 animate-in">
              <Button variant="ghost" size="icon" onClick={goBack} className="hover:bg-primary/10">
                <ChevronLeft className="w-5 h-5" />
              </Button>
              <h2 className="text-xl sm:text-2xl font-bold text-foreground">Seus Dados</h2>
            </div>

            <Card className="bg-card/60 backdrop-blur-xl border-primary/20 animate-in">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-foreground text-base">
                  <User className="w-5 h-5 text-primary" />
                  Informações de Contato
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label className="text-foreground">
                    Nome Completo
                  </Label>
                  <div className="flex items-center gap-2 px-3 py-2 rounded-md bg-muted/40 border border-border/50 text-foreground">
                    <User className="w-4 h-4 text-primary shrink-0" />
                    <span className="text-sm font-medium">
                      {customerName || (user?.user_metadata?.full_name as string) || (user?.user_metadata?.name as string) || 'Carregando...'}
                    </span>
                    <span className="ml-auto text-[10px] text-primary/80 bg-primary/10 border border-primary/20 px-1.5 py-0.5 rounded font-medium">
                      Fixo (Cadastro)
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">Nome registrado na sua conta. Não editável.</p>
                </div>
                
                <div className="space-y-2">
                  <Label htmlFor="customerWhatsApp" className="text-foreground">
                    WhatsApp <span className="text-destructive">*</span>
                  </Label>
                  <div className="relative">
                    <Phone className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                    <Input
                      id="customerWhatsApp"
                      placeholder="(00) 00000-0000"
                      value={customerWhatsApp}
                      onChange={(e) => {
                        setCustomerWhatsApp(e.target.value);
                        if (formErrors.whatsapp) setFormErrors(prev => ({ ...prev, whatsapp: undefined }));
                      }}
                      className={`pl-10 bg-card/60 border-primary/20 ${formErrors.whatsapp ? 'border-destructive' : ''}`}
                    />
                  </div>
                  {formErrors.whatsapp && (
                    <p className="text-sm text-destructive">{formErrors.whatsapp}</p>
                  )}
                  <p className="text-xs text-muted-foreground">
                    Usaremos este número para entrar em contato sobre seu agendamento
                  </p>
                </div>
              </CardContent>
            </Card>

            {/* Summary */}
            <Card className="bg-primary/5 border-primary/30">
              <CardContent className="p-4 space-y-2">
                {selectedServices.map((service) => (
                  <div key={service.id} className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Scissors className="w-4 h-4 text-primary" />
                      <span className="text-foreground">{service.name}</span>
                    </div>
                    <span className="text-muted-foreground">
                      {activeReward && activeReward.isFreeService && getServicePrice(service) === 0 ? (
                        <span className="text-green-500 font-bold">Grátis</span>
                      ) : (
                        `R$ ${service.price.toFixed(2)}`
                      )}
                    </span>
                  </div>
                ))}
                {isNightSurcharge && (
                  <div className="flex items-center justify-between text-sm text-amber-500">
                    <span>⚠️ Adicional noturno (18h+)</span>
                    <span>+ R$ {nightSurchargeAmount.toFixed(2).replace('.', ',')}</span>
                  </div>
                )}
                {extraFeeAmount > 0 && (
                  <div className="flex items-center justify-between text-sm text-amber-500">
                    <span>💰 {extraFee.name}</span>
                    <span>+ R$ {extraFeeAmount.toFixed(2)}</span>
                  </div>
                )}
                <div className="flex items-center gap-2 text-sm text-muted-foreground pt-2 border-t border-border">
                  <CalendarIcon className="w-4 h-4" />
                  <span>{selectedDate && format(selectedDate, "dd/MM/yyyy")}</span>
                  <Clock className="w-4 h-4 ml-2" />
                  <span>{selectedTime?.slice(0, 5)}</span>
                </div>
                {activeReward && actualDiscountAmount > 0 && (
                  <div className="flex items-center justify-between text-sm text-green-500">
                    <span className="flex items-center gap-2">🎟️ Cupom: {activeReward.name}</span>
                    <span>- R$ {actualDiscountAmount.toFixed(2)}</span>
                  </div>
                )}
                <div className="flex items-center justify-between pt-2">
                  <span className="font-semibold text-foreground">Total</span>
                  <span className="text-primary font-bold">R$ {totalPrice.toFixed(2)}</span>
                </div>
              </CardContent>
            </Card>

            {/* Payment Method Selection - confirms booking on click */}
            {!usingSubscription ? (
              <Card className="bg-card/80 backdrop-blur-xl border-primary/30 shadow-lg shadow-primary/10 animate-in">
                <CardContent className="p-4 sm:p-5 space-y-4">
                  <p className="text-sm font-semibold text-foreground flex items-center gap-2">
                    <CreditCard className="w-4 h-4 text-primary" />
                    Selecione a forma de pagamento para confirmar
                  </p>
                  <div className="grid grid-cols-3 gap-3">
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => handleCustomerInfoSubmit('pix')}
                      className="flex flex-col items-center gap-2.5 p-5 rounded-2xl border-2 border-[#32BCAD]/30 bg-[#32BCAD]/5 hover:bg-[#32BCAD]/15 hover:border-[#32BCAD]/60 transition-all duration-200 active:scale-95"
                    >
                      <img src={pixIcon} alt="PIX" className="w-9 h-9 object-contain" />
                      <span className="text-xs font-semibold text-[#32BCAD]">PIX</span>
                    </button>
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => handleCustomerInfoSubmit('cartao')}
                      className="flex flex-col items-center gap-2.5 p-5 rounded-2xl border-2 border-blue-500/30 bg-blue-500/5 hover:bg-blue-500/15 hover:border-blue-500/60 transition-all duration-200 active:scale-95"
                    >
                      <img src={cardIcon} alt="Cartão" className="w-9 h-9 object-contain" />
                      <span className="text-xs font-semibold text-blue-400">Cartão</span>
                    </button>
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => handleCustomerInfoSubmit('reception')}
                      className="flex flex-col items-center gap-2.5 p-5 rounded-2xl border-2 border-amber-500/30 bg-amber-500/5 hover:bg-amber-500/15 hover:border-amber-500/60 transition-all duration-200 active:scale-95"
                    >
                      <Store className="w-9 h-9 text-amber-400" />
                      <span className="text-xs font-semibold text-amber-400">Recepção</span>
                    </button>
                  </div>
                  {loading && (
                    <p className="text-xs text-center text-muted-foreground animate-pulse">
                      Criando agendamento...
                    </p>
                  )}
                </CardContent>
              </Card>
            ) : (
              <Button
                onClick={() => handleCustomerInfoSubmit('pix')}
                disabled={loading}
                className="w-full bg-gold-gradient hover:opacity-90 text-background font-semibold py-6 rounded-xl shadow-gold-glow animate-in"
              >
                {loading ? 'Criando agendamento...' : 'Confirmar Agendamento'}
              </Button>
            )}
          </div>
        )}

        {/* Step 4: Success (agendamento já foi criado automaticamente) */}
        {step === 4 && (
          <div className="step-content text-center space-y-6 py-8 sm:py-12">
            <div className="success-icon w-20 h-20 sm:w-24 sm:h-24 rounded-full bg-primary/20 flex items-center justify-center mx-auto">
              <Check className="w-10 h-10 sm:w-12 sm:h-12 text-primary" />
            </div>
            <div className="animate-success-child">
              <h2 className="text-2xl sm:text-3xl font-bold text-foreground">Agendamento Criado!</h2>
              <p className="text-muted-foreground max-w-md mx-auto mt-2">
                Seu agendamento foi enviado e está aguardando aprovação do barbeiro. Você receberá uma confirmação em breve.
              </p>
            </div>

            <Card className="bg-card/60 backdrop-blur-xl border-primary/20 max-w-md mx-auto">
              <CardContent className="p-6 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Cliente</span>
                  <span className="font-semibold text-foreground">{customerName}</span>
                </div>
                <div className="py-2">
                  <span className="text-muted-foreground block mb-1">Serviços</span>
                  {selectedServices.map((service) => (
                    <div key={service.id} className="flex items-center justify-between text-sm">
                      <span className="text-foreground">{service.name}</span>
                      <span className="text-muted-foreground">
                      {activeReward && activeReward.isFreeService && getServicePrice(service) === 0 ? (
                        <span className="text-green-500 font-bold">Grátis</span>
                      ) : (
                        `R$ ${service.price.toFixed(2)}`
                      )}
                    </span>
                    </div>
                  ))}
                </div>
                {isNightSurcharge && (
                  <div className="flex items-center justify-between text-amber-500">
                    <span>⚠️ Adicional noturno (18h+)</span>
                    <span className="font-semibold">+ R$ {nightSurchargeAmount.toFixed(2).replace('.', ',')}</span>
                  </div>
                )}
                {extraFeeAmount > 0 && (
                  <div className="flex items-center justify-between text-amber-500">
                    <span>💰 {extraFee.name}</span>
                    <span className="font-semibold">+ R$ {extraFeeAmount.toFixed(2)}</span>
                  </div>
                )}
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Data</span>
                  <span className="font-semibold text-foreground">
                    {selectedDate && format(selectedDate, "dd/MM/yyyy")}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Horário</span>
                  <span className="font-semibold text-foreground">{selectedTime?.slice(0, 5)}</span>
                </div>
                {activeReward && actualDiscountAmount > 0 && (
                  <div className="flex items-center justify-between text-green-500">
                    <span className="flex items-center gap-2">🎟️ Cupom: {activeReward.name}</span>
                    <span className="font-semibold">- R$ {actualDiscountAmount.toFixed(2)}</span>
                  </div>
                )}
                <div className="flex items-center justify-between pt-3 border-t border-border">
                  <span className="font-semibold text-foreground">Total</span>
                  <span className="text-xl font-bold text-primary">R$ {totalPrice.toFixed(2)}</span>
                </div>
              </CardContent>
            </Card>

            {/* Payment section - shown after booking is created */}
            {!usingSubscription && totalPrice > 0 && (
              <Card className="bg-card/60 backdrop-blur-xl border-primary/20 max-w-md mx-auto text-left">
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center gap-2 text-foreground text-sm sm:text-base">
                    <CreditCard className="w-4 h-4 sm:w-5 sm:h-5 text-primary" />
                    Pague quando quiser
                  </CardTitle>
                  <p className="text-xs text-muted-foreground mt-1">
                    Você pode pagar agora via PIX ou na hora do atendimento
                  </p>
                </CardHeader>
                <CardContent className="space-y-3">
                  {/* PIX QR Code */}
                  <div className="p-3 sm:p-4 bg-[#00D4AA]/5 rounded-xl border border-[#00D4AA]/20">
                    <div className="flex flex-col items-center gap-3">
                      <div className="bg-white p-3 rounded-xl shadow-lg">
                        <QRCodeSVG
                          value={generatePixPayload({
                            pixKey: PIX_KEY,
                            merchantName: "NATAN BARBER",
                            merchantCity: "LAURO MULLER",
                            amount: totalPrice,
                          })}
                          size={160}
                          level="M"
                          includeMargin={true}
                        />
                      </div>
                      <div className="text-center">
                        <p className="text-xs text-muted-foreground">Escaneie o QR Code para pagar via PIX</p>
                        <p className="text-sm sm:text-lg font-bold text-[#00D4AA] mt-1">
                          R$ {totalPrice.toFixed(2)}
                        </p>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        className="gap-2 border-[#00D4AA]/30 text-[#00D4AA] hover:bg-[#00D4AA]/10"
                        onClick={() => copyPixCode(totalPrice, selectedServices.map(s => s.name).join(", "))}
                      >
                        <Copy className="w-4 h-4" />
                        Copiar código PIX
                      </Button>
                    </div>
                  </div>
                  
                  <p className="text-xs text-center text-muted-foreground">
                    💵 Também aceitamos <strong>Dinheiro</strong> e <strong>Cartão</strong> na barbearia
                  </p>
                </CardContent>
              </Card>
            )}

            <div className="flex flex-col sm:flex-row gap-4 justify-center">
              <Button onClick={() => navigate("/my-appointments")} className="bg-gold-gradient text-background">
                Ver Meus Agendamentos
              </Button>
              <Button 
                variant="outline" 
                onClick={() => { 
                  setStep(1); 
                  setSelectedServices([]); 
                  setSelectedDate(undefined); 
                  setSelectedTime(null); 
                  // Mantém o nome e telefone do cliente logado
                }}
                className="border-primary/30 hover:bg-primary/10"
              >
                Novo Agendamento
              </Button>
            </div>
          </div>
        )}
        </div>
      </main>
      {/* Fixed Package Continue Bar - Always visible at bottom when package selected */}
      {step === 1 && selectedPackage && (
        <div className="fixed bottom-0 left-0 right-0 z-[100] p-3 bg-background/98 backdrop-blur-xl border-t-2 border-primary/30 shadow-2xl safe-bottom">
          <div className="max-w-5xl mx-auto">
            <div className={`rounded-xl border-2 p-3 ${
              selectedPackage.name.toLowerCase().includes('ouro') 
                ? "bg-yellow-500/15 border-yellow-500/50"
                : selectedPackage.name.toLowerCase().includes('prata') 
                  ? "bg-slate-400/15 border-slate-400/50" 
                  : "bg-amber-600/15 border-amber-600/50"
            }`}>
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className={`w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 ${
                    selectedPackage.name.toLowerCase().includes('ouro') 
                      ? "bg-yellow-500/30"
                      : selectedPackage.name.toLowerCase().includes('prata') 
                        ? "bg-slate-400/30" 
                        : "bg-amber-600/30"
                  }`}>
                    <Package className={`w-5 h-5 ${
                      selectedPackage.name.toLowerCase().includes('ouro') 
                        ? "text-yellow-500"
                        : selectedPackage.name.toLowerCase().includes('prata') 
                          ? "text-slate-400" 
                          : "text-amber-600"
                    }`} />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground truncate">{selectedPackage.name}</p>
                    <p className={`text-lg font-bold ${
                      selectedPackage.name.toLowerCase().includes('ouro') 
                        ? "text-yellow-500"
                        : selectedPackage.name.toLowerCase().includes('prata') 
                          ? "text-slate-400" 
                          : "text-amber-600"
                    }`}>
                      R$ {selectedPackage.price.toFixed(2)}
                    </p>
                  </div>
                </div>
                <Button 
                  onClick={handleContinueToDate}
                  size="lg"
                  className={`h-12 px-6 text-base rounded-xl font-bold active:scale-[0.97] transition-transform shadow-lg flex-shrink-0 ${
                    selectedPackage.name.toLowerCase().includes('ouro')
                      ? "bg-yellow-500 hover:bg-yellow-600 text-background"
                      : selectedPackage.name.toLowerCase().includes('prata')
                        ? "bg-slate-400 hover:bg-slate-500 text-background"
                        : "bg-amber-600 hover:bg-amber-700 text-background"
                  }`}
                >
                  Continuar →
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Fixed Bottom Bar - Step 1 only - Only shows when services are selected */}
      {step === 1 && selectedServices.length > 0 && (
        <div className="fixed bottom-0 left-0 right-0 z-[60] p-3 bg-background/95 backdrop-blur-lg border-t border-border shadow-2xl safe-bottom animate-in slide-in-from-bottom-4 duration-300">
          <div className="max-w-5xl mx-auto">
            <div className={`rounded-xl border p-3 ${
              usingSubscription 
                ? "bg-green-500/10 border-green-500/30" 
                : "bg-primary/10 border-primary/30"
            }`}>
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className={`w-10 h-10 rounded-full flex-shrink-0 flex items-center justify-center ${
                    usingSubscription ? "bg-green-500/20" : "bg-primary/20"
                  }`}>
                    <Check className={`w-5 h-5 ${usingSubscription ? "text-green-500" : "text-primary"}`} />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground truncate">
                      {selectedServices.length} serviço(s) {usingSubscription && "- Assinatura"}
                    </p>
                    {usingSubscription ? (
                      <div className="flex items-center gap-2">
                        <p className="text-sm text-muted-foreground line-through">R$ {totalPrice.toFixed(2)}</p>
                        <p className="text-lg font-bold text-green-500">Grátis</p>
                      </div>
                    ) : (
                      <p className="text-lg font-bold text-primary">R$ {totalPrice.toFixed(2)}</p>
                    )}
                  </div>
                </div>
                <Button 
                  onClick={handleContinueToDate}
                  className={`font-semibold h-11 px-5 text-sm rounded-xl active:scale-[0.97] transition-transform flex-shrink-0 ${
                    usingSubscription 
                      ? "bg-green-500 hover:bg-green-600 text-background" 
                      : "bg-gold-gradient hover:opacity-90 text-background"
                  }`}
                >
                  Continuar
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Booking;
