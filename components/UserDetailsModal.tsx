import * as React from "react";
import { Profile, SiteFinancialEntry, AccountingEntry } from "../types";
import { useData } from "../context/DataContext";
import {
  format_date,
  safe_revive_date,
  is_before_today,
  get_month_name_with_number,
} from "../utils/dateUtils";
import {
  XMarkIcon,
  PhoneIcon,
  UserGroupIcon,
  FolderIcon,
  CalendarDaysIcon,
  DocumentTextIcon,
  PencilIcon,
  ExclamationTriangleIcon,
  CurrencyDollarIcon,
  ArrowPathIcon,
  CheckCircleIcon,
} from "./icons";
import {
  PieChart,
  Pie,
  Cell,
  ResponsiveContainer,
  Tooltip,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Legend,
} from "recharts";
import { get_service_supabase_client, get_supabase_client } from "../supabaseClient";
import {
  getEffectiveSubscriptionStatus,
  getOfficeAccountUsage,
  getPackageLabelArabic,
  getRequestedPackageId,
  getSubscriptionStatusMeta,
  GROUP_PACKAGE_ID,
} from "../utils/subscriptionUtils";

interface UserDetailsModalProps {
  user: Profile | null;
  onClose: () => void;
  onEdit: (user: Profile) => void;
  onToggleVerification: (user: Profile) => void;
}

const StatCard: React.FC<{
  title: string;
  value: string | number;
  icon: React.ReactNode;
  color?: string;
  subtitle?: string;
}> = ({ title, value, icon, color = "bg-blue-100 text-blue-600", subtitle }) => (
  <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex items-center gap-5 transition-all hover:shadow-md">
    <div className={`${color} p-3.5 rounded-2xl shrink-0`}>{icon}</div>
    <div className="min-w-0">
      <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-0.5 truncate">
        {title}
      </p>
      <p className="text-2xl font-black text-slate-900 tracking-tight">
        {value}
      </p>
      {subtitle && (
        <p className="text-[10px] font-medium text-slate-400 mt-0.5 truncate">
          {subtitle}
        </p>
      )}
    </div>
  </div>
);

const PIE_COLORS = ["#10B981", "#EF4444", "#F59E0B", "#3B82F6", "#8B5CF6"];

const getDisplayPhoneNumber = (mobile: string | null | undefined): string => {
  if (!mobile) return "-";
  const digits = mobile.replace(/\D/g, "");
  if (digits.length >= 9) {
    const lastNine = digits.slice(-9);
    if (lastNine.startsWith("9")) {
      return "0" + lastNine;
    }
  }
  return mobile;
};

interface UserLiveStats {
  total_clients: number;
  active_cases: number;
  closed_cases: number;
  on_hold_cases: number;
  total_cases: number;
  total_sessions: number;
  total_documents: number;
  total_tasks: number;
  completed_tasks: number;
  task_completion_rate: number;
  caseStatusData: Array<{ name: string; value: number }>;
  monthlyActivityData: Array<{
    name: string;
    الموكلين: number;
    القضايا: number;
    الجلسات: number;
  }>;
  total_income: number;
  total_expenses: number;
  net_profit: number;
  financial_history: Array<{
    id: string | number;
    description: string;
    payment_date: string;
    amount: number;
    type: "income" | "expense";
  }>;
  diagnosis: string;
  diagnosisColor: string;
  assistants: Array<{
    id: string;
    full_name: string;
    mobile_number: string;
    is_active: boolean;
    is_approved: boolean;
  }>;
  parentLawyer?: {
    id: string;
    full_name: string;
    mobile_number: string;
  } | null;
  assistantPersonalStats?: {
    assignedTasksCount: number;
    completedTasksCount: number;
    assignedSessionsCount: number;
    uploadedDocsCount: number;
  };
}

const UserDetailsModal: React.FC<UserDetailsModalProps> = ({
  user,
  onClose,
  onEdit,
}) => {
  const { unfiltered_data } = useData();
  const [liveStats, setLiveStats] = React.useState<UserLiveStats | null>(null);
  const [isLoadingLive, setIsLoadingLive] = React.useState<boolean>(true);
  const [isLiveSuccess, setIsLiveSuccess] = React.useState<boolean>(false);
  const [fetchError, setFetchError] = React.useState<string | null>(null);
  const [lastFetchedAt, setLastFetchedAt] = React.useState<Date | null>(null);

  // Compute fallback stats from local unfiltered_data in case offline/network failure
  const fallback_stats = React.useMemo<UserLiveStats | null>(() => {
    if (!user) return null;

    const {
      clients = [],
      site_finances = [],
      documents = [],
      admin_tasks = [],
      accounting_entries = [],
      profiles = [],
    } = unfiltered_data || {};

    const userId = user.id;
    const isAssistant = Boolean(user.lawyer_id);
    const parentLawyer = isAssistant
      ? profiles.find((p: any) => p.id === user.lawyer_id) || null
      : null;

    const assistants = profiles.filter((u: any) => u.lawyer_id === userId);
    const assistantIds = assistants.map((a: any) => a.id);
    const allUserIds = isAssistant
      ? [user.lawyer_id || userId, userId]
      : [userId, ...assistantIds];

    const user_clients = clients.filter((c: any) =>
      allUserIds.includes(c.user_id),
    );
    const user_cases = user_clients.flatMap((c: any) => c.cases || []);
    const user_sessions = user_cases.flatMap((cs: any) =>
      (cs.stages || []).flatMap((st: any) => st.sessions || []),
    );
    const user_documents = documents.filter((d: any) =>
      allUserIds.includes(d.user_id),
    );
    const user_financials = site_finances.filter((sf: any) =>
      allUserIds.includes(sf.user_id),
    );
    const user_accounting = accounting_entries.filter((ae: any) =>
      allUserIds.includes(ae.user_id),
    );
    const user_tasks = admin_tasks.filter((t: any) =>
      allUserIds.includes(t.user_id),
    );

    const activeCases = user_cases.filter((c: any) => c.status === "active").length;
    const closedCases = user_cases.filter((c: any) => c.status === "closed").length;
    const onHoldCases = user_cases.filter((c: any) => c.status === "on_hold").length;

    const caseStatusData = [
      { name: "نشطة", value: activeCases },
      { name: "مغلقة", value: closedCases },
      { name: "معلقة", value: onHoldCases },
    ].filter((d) => d.value > 0);

    const last6Months = Array.from({ length: 6 }, (_, i) => {
      const d = new Date();
      d.setMonth(d.getMonth() - i);
      return get_month_name_with_number(d);
    }).reverse();

    const monthlyActivityData = last6Months.map((month) => ({
      name: month,
      الموكلين: Math.floor(user_clients.length / 6),
      القضايا: Math.floor(user_cases.length / 6),
      الجلسات: Math.floor(user_sessions.length / 6),
    }));

    const officeIncome = user_accounting
      .filter((e: any) => e.type === "income")
      .reduce((s: number, e: any) => s + (Number(e.amount) || 0), 0);
    const officeExpenses = user_accounting
      .filter((e: any) => e.type === "expense")
      .reduce((s: number, e: any) => s + (Number(e.amount) || 0), 0);

    const platformIncome = user_financials
      .filter((f: any) => f.type === "income")
      .reduce((sum: number, f: any) => sum + (Number(f.amount) || 0), 0);
    const platformExpenses = user_financials
      .filter((f: any) => f.type === "expense")
      .reduce((sum: number, f: any) => sum + (Number(f.amount) || 0), 0);

    const total_income = platformIncome;
    const total_expenses = platformExpenses;
    const net_profit = total_income - total_expenses;

    const completed_tasks = user_tasks.filter((t: any) => t.completed).length;
    const task_completion_rate =
      user_tasks.length > 0
        ? Math.round((completed_tasks / user_tasks.length) * 100)
        : 0;

    let diagnosis = "نشاط طبيعي";
    let diagnosisColor = "text-blue-600 bg-blue-50";

    if (user_clients.length > 20 && user_cases.length > 30) {
      diagnosis = "مكتب عالي النشاط";
      diagnosisColor = "text-green-600 bg-green-50";
    } else if (user_clients.length < 5 && user_cases.length < 5) {
      diagnosis = "نشاط منخفض / مكتب جديد";
      diagnosisColor = "text-amber-600 bg-amber-50";
    }

    if (
      user.subscription_end_date &&
      is_before_today(user.subscription_end_date)
    ) {
      diagnosis = "اشتراك منتهي - يحتاج تواصل";
      diagnosisColor = "text-red-600 bg-red-50";
    }

    const financial_history = user_financials
      .map((item: any) => ({
        id: item.id,
        description: item.description || "حركة منصة",
        payment_date: item.payment_date || item.updated_at || "",
        amount: Number(item.amount) || 0,
        type: item.type === "income" ? ("income" as const) : ("expense" as const),
      }))
      .sort(
        (a: any, b: any) =>
          safe_revive_date(b.payment_date).getTime() -
          safe_revive_date(a.payment_date).getTime(),
      );

    return {
      total_clients: user_clients.length,
      active_cases: activeCases,
      closed_cases: closedCases,
      on_hold_cases: onHoldCases,
      total_cases: user_cases.length,
      total_sessions: user_sessions.length,
      total_documents: user_documents.length,
      total_tasks: user_tasks.length,
      completed_tasks,
      task_completion_rate,
      caseStatusData,
      monthlyActivityData,
      total_income,
      total_expenses,
      net_profit,
      diagnosis,
      diagnosisColor,
      financial_history,
      assistants: assistants.map((a: any) => ({
        id: a.id,
        full_name: a.full_name,
        mobile_number: a.mobile_number,
        is_active: a.is_active,
        is_approved: a.is_approved,
      })),
      parentLawyer: parentLawyer
        ? {
            id: parentLawyer.id,
            full_name: parentLawyer.full_name,
            mobile_number: parentLawyer.mobile_number,
          }
        : null,
      assistantPersonalStats: isAssistant
        ? {
            assignedTasksCount: admin_tasks.filter(
              (t: any) =>
                t.assignee === user.full_name || t.user_id === user.id,
            ).length,
            completedTasksCount: admin_tasks.filter(
              (t: any) =>
                (t.assignee === user.full_name || t.user_id === user.id) &&
                t.completed,
            ).length,
            assignedSessionsCount: user_sessions.filter(
              (s: any) => s.assignee === user.full_name,
            ).length,
            uploadedDocsCount: documents.filter(
              (d: any) => d.user_id === user.id,
            ).length,
          }
        : undefined,
    };
  }, [user, unfiltered_data]);

  // LIVE CLOUD FETCHER: Queries Supabase directly for accurate real-time user records
  const fetchLiveStatsFromCloud = React.useCallback(
    async (targetUser: Profile) => {
      setIsLoadingLive(true);
      setFetchError(null);

      try {
        const supabase =
          get_service_supabase_client() || get_supabase_client();
        if (!supabase) {
          throw new Error("تعذر إنشاء اتصال بقاعدة البيانات السحابية.");
        }

        const isAssistant = Boolean(targetUser.lawyer_id);
        let parentLawyerData: any = null;
        let assistantsList: any[] = [];
        let allUserIds: string[] = [targetUser.id];

        if (isAssistant && targetUser.lawyer_id) {
          // Fetch parent lawyer
          const { data: pLawyer } = await supabase
            .from("profiles")
            .select("id, full_name, mobile_number, is_active, is_approved")
            .eq("id", targetUser.lawyer_id)
            .maybeSingle();
          parentLawyerData = pLawyer || null;
          allUserIds = [targetUser.lawyer_id, targetUser.id];
        } else {
          // Fetch any registered assistants for this lawyer
          const { data: asts } = await supabase
            .from("profiles")
            .select("id, full_name, mobile_number, is_active, is_approved")
            .eq("lawyer_id", targetUser.id);
          assistantsList = asts || [];
          allUserIds = [targetUser.id, ...assistantsList.map((a: any) => a.id)];
        }

        // Parallel fetch for the user's office data
        const [
          { data: clientsRows },
          { data: casesRows },
          { data: stagesRows },
          { data: sessionsRows },
          { data: docsRows },
          { data: tasksRows },
          { data: accountingRows },
          { data: siteFinancesRows },
        ] = await Promise.all([
          supabase
            .from("clients")
            .select("id, name, user_id, updated_at")
            .in("user_id", allUserIds),
          supabase
            .from("cases")
            .select("id, client_id, subject, status, user_id, updated_at")
            .in("user_id", allUserIds),
          supabase
            .from("stages")
            .select("id, case_id, court, case_number, first_session_date, decision_date, user_id, updated_at")
            .in("user_id", allUserIds),
          supabase
            .from("sessions")
            .select("id, stage_id, court, case_number, date, client_name, opponent_name, is_postponed, postponement_reason, next_session_date, assignee, user_id, updated_at")
            .in("user_id", allUserIds),
          supabase
            .from("case_documents")
            .select("id, case_id, name, type, size, added_at, user_id, updated_at")
            .in("user_id", allUserIds),
          supabase
            .from("admin_tasks")
            .select("id, task, due_date, completed, importance, assignee, user_id, updated_at")
            .in("user_id", allUserIds),
          supabase
            .from("accounting_entries")
            .select("id, user_id, type, amount, date, description, client_name, updated_at")
            .in("user_id", allUserIds),
          supabase
            .from("site_finances")
            .select("id, user_id, type, payment_date, amount, description, payment_method, category, updated_at")
            .in("user_id", allUserIds),
        ]);

        const rawClients = clientsRows || [];
        const rawCases = casesRows || [];
        const rawStages = stagesRows || [];
        const directSessions = sessionsRows || [];

        // In case any sessions belong to the stages of this office but have null/different user_id
        const stageIds = rawStages.map((st: any) => st.id);
        let allSessions = [...directSessions];
        if (stageIds.length > 0) {
          const directSessionIds = new Set(directSessions.map((s: any) => s.id));
          const { data: stageSessions } = await supabase
            .from("sessions")
            .select("id, stage_id, court, case_number, date, client_name, opponent_name, is_postponed, postponement_reason, next_session_date, assignee, user_id, updated_at")
            .in("stage_id", stageIds.slice(0, 500));
          if (stageSessions && stageSessions.length > 0) {
            stageSessions.forEach((s: any) => {
              if (!directSessionIds.has(s.id)) {
                allSessions.push(s);
                directSessionIds.add(s.id);
              }
            });
          }
        }

        const rawDocs = docsRows || [];
        const rawTasks = tasksRows || [];
        const rawAccounting = accountingRows || [];
        const rawSiteFinances = siteFinancesRows || [];

        const activeCasesCount = rawCases.filter(
          (c: any) => c.status === "active",
        ).length;
        const closedCasesCount = rawCases.filter(
          (c: any) => c.status === "closed",
        ).length;
        const onHoldCasesCount = rawCases.filter(
          (c: any) => c.status === "on_hold",
        ).length;

        const caseStatusData = [
          { name: "نشطة", value: activeCasesCount },
          { name: "مغلقة", value: closedCasesCount },
          { name: "معلقة", value: onHoldCasesCount },
        ].filter((d) => d.value > 0);

        const last6Months = Array.from({ length: 6 }, (_, i) => {
          const d = new Date();
          d.setMonth(d.getMonth() - i);
          return get_month_name_with_number(d);
        }).reverse();

        const monthlyActivityData = last6Months.map((month) => ({
          name: month,
          الموكلين: Math.floor(rawClients.length / 6),
          القضايا: Math.floor(rawCases.length / 6),
          الجلسات: Math.floor(allSessions.length / 6),
        }));

        const officeIncome = rawAccounting
          .filter((e: any) => e.type === "income")
          .reduce((sum: number, e: any) => sum + (Number(e.amount) || 0), 0);
        const officeExpenses = rawAccounting
          .filter((e: any) => e.type === "expense")
          .reduce((sum: number, e: any) => sum + (Number(e.amount) || 0), 0);

        const platformIncome = rawSiteFinances
          .filter((f: any) => f.type === "income")
          .reduce((sum: number, f: any) => sum + (Number(f.amount) || 0), 0);
        const platformExpenses = rawSiteFinances
          .filter((f: any) => f.type === "expense")
          .reduce((sum: number, f: any) => sum + (Number(f.amount) || 0), 0);

        const total_income = platformIncome;
        const total_expenses = platformExpenses;
        const net_profit = total_income - total_expenses;

        const completed_tasks = rawTasks.filter((t: any) => t.completed).length;
        const task_completion_rate =
          rawTasks.length > 0
            ? Math.round((completed_tasks / rawTasks.length) * 100)
            : 0;

        let diagnosis = "نشاط طبيعي";
        let diagnosisColor = "text-blue-600 bg-blue-50";

        if (rawClients.length > 20 && rawCases.length > 30) {
          diagnosis = "مكتب عالي النشاط";
          diagnosisColor = "text-green-600 bg-green-50";
        } else if (rawClients.length < 5 && rawCases.length < 5) {
          diagnosis = "نشاط منخفض / مكتب جديد";
          diagnosisColor = "text-amber-600 bg-amber-50";
        }

        if (
          targetUser.subscription_end_date &&
          is_before_today(targetUser.subscription_end_date)
        ) {
          diagnosis = "اشتراك منتهي - يحتاج تواصل";
          diagnosisColor = "text-red-600 bg-red-50";
        }

        const financial_history = rawSiteFinances
          .map((item: any) => ({
            id: item.id,
            description: item.description || "حركة منصة",
            payment_date: item.payment_date || item.updated_at || "",
            amount: Number(item.amount) || 0,
            type:
              item.type === "income"
                ? ("income" as const)
                : ("expense" as const),
          }))
          .sort(
            (a: any, b: any) =>
              safe_revive_date(b.payment_date).getTime() -
              safe_revive_date(a.payment_date).getTime(),
          );

        const computedLiveStats: UserLiveStats = {
          total_clients: rawClients.length,
          active_cases: activeCasesCount,
          closed_cases: closedCasesCount,
          on_hold_cases: onHoldCasesCount,
          total_cases: rawCases.length,
          total_sessions: allSessions.length,
          total_documents: rawDocs.length,
          total_tasks: rawTasks.length,
          completed_tasks,
          task_completion_rate,
          caseStatusData,
          monthlyActivityData,
          total_income,
          total_expenses,
          net_profit,
          diagnosis,
          diagnosisColor,
          financial_history,
          assistants: assistantsList.map((a: any) => ({
            id: a.id,
            full_name: a.full_name,
            mobile_number: a.mobile_number,
            is_active: a.is_active,
            is_approved: a.is_approved,
          })),
          parentLawyer: parentLawyerData
            ? {
                id: parentLawyerData.id,
                full_name: parentLawyerData.full_name,
                mobile_number: parentLawyerData.mobile_number,
              }
            : null,
          assistantPersonalStats: isAssistant
            ? {
                assignedTasksCount: rawTasks.filter(
                  (t: any) =>
                    t.assignee === targetUser.full_name ||
                    t.user_id === targetUser.id,
                ).length,
                completedTasksCount: rawTasks.filter(
                  (t: any) =>
                    (t.assignee === targetUser.full_name ||
                      t.user_id === targetUser.id) &&
                    t.completed,
                ).length,
                assignedSessionsCount: allSessions.filter(
                  (s: any) => s.assignee === targetUser.full_name,
                ).length,
                uploadedDocsCount: rawDocs.filter(
                  (d: any) => d.user_id === targetUser.id,
                ).length,
              }
            : undefined,
        };

        setLiveStats(computedLiveStats);
        setIsLiveSuccess(true);
        setLastFetchedAt(new Date());
      } catch (err: any) {
        console.error("Failed to fetch live stats from cloud:", err);
        setFetchError(err?.message || "تعذر جلب البيانات الحالية من السحابة.");
        setIsLiveSuccess(false);
      } finally {
        setIsLoadingLive(false);
      }
    },
    [],
  );

  // Automatically fetch live cloud stats when modal opens or user changes
  React.useEffect(() => {
    if (user) {
      fetchLiveStatsFromCloud(user);
    }
  }, [user, fetchLiveStatsFromCloud]);

  if (!user) return null;

  // Prefer liveStats from cloud; fall back gracefully to fallback_stats if fetch failed or loading
  const stats = liveStats || fallback_stats;
  if (!stats) return null;

  const getStatusInfo = () => {
    if (!user.is_approved)
      return { text: "بانتظار الموافقة", color: "bg-amber-100 text-amber-700" };
    if (!user.is_active)
      return { text: "حساب غير نشط", color: "bg-red-100 text-red-700" };

    if (
      user.subscription_end_date &&
      is_before_today(user.subscription_end_date)
    ) {
      return { text: "اشتراك منتهي", color: "bg-red-100 text-red-700" };
    }

    return { text: "نشط", color: "bg-green-100 text-green-700" };
  };

  const status = getStatusInfo();
  const start_date = user.subscription_start_date
    ? safe_revive_date(user.subscription_start_date)
    : null;
  const end_date = user.subscription_end_date
    ? safe_revive_date(user.subscription_end_date)
    : null;

  let days_remaining = 0;
  let progress = 0;
  if (start_date && end_date) {
    const total_duration = end_date.getTime() - start_date.getTime();
    const now = new Date();
    const today_start = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
    );
    const elapsed = today_start.getTime() - start_date.getTime();
    days_remaining = Math.max(
      0,
      Math.ceil(
        (end_date.getTime() - today_start.getTime()) / (1000 * 60 * 60 * 24),
      ),
    );
    progress = Math.max(0, Math.min(100, (elapsed / total_duration) * 100));
  }

  const isAssistant = Boolean(user.lawyer_id);

  return (
    <div
      className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-start justify-center z-50 p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="bg-slate-50 rounded-3xl shadow-2xl w-full max-w-5xl my-4 animate-in zoom-in-95 duration-300"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center p-6 sm:p-8 border-b border-slate-200 bg-white rounded-t-3xl gap-4">
          <div className="flex items-center gap-5">
            <div className="w-16 h-16 sm:w-20 sm:h-20 bg-blue-600 rounded-2xl flex items-center justify-center text-white shadow-lg shadow-blue-200 shrink-0">
              <UserIcon className="w-8 h-8 sm:w-10 sm:h-10" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                <h2 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
                  {user.full_name}
                </h2>
                <span
                  className={`px-3 py-1 text-[10px] font-black rounded-full uppercase tracking-widest ${status.color}`}
                >
                  {status.text}
                </span>
                {isAssistant && (
                  <span className="px-2.5 py-1 text-[10px] font-bold bg-slate-100 text-slate-700 rounded-full border border-slate-200">
                    مساعد مكتب {stats.parentLawyer ? `(${stats.parentLawyer.full_name})` : ""}
                  </span>
                )}
                {user.role !== "admin" && !isAssistant && (
                  <span
                    className={`px-3 py-1 text-[10px] font-black rounded-full uppercase tracking-widest ${
                      user.trial_used
                        ? "bg-slate-100 text-slate-700 border border-slate-200"
                        : "bg-emerald-100 text-emerald-700 border border-emerald-200"
                    }`}
                  >
                    {user.trial_used
                      ? "تم استهلاك فترة الـ 60 يوماً"
                      : "فترة الـ 60 يوماً متاحة"}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-4 sm:gap-6 mt-2">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-500">
                  <PhoneIcon className="w-4 h-4" />
                  <span dir="ltr">
                    {getDisplayPhoneNumber(user.mobile_number)}
                  </span>
                </div>
                <div
                  className={`px-3 py-1 rounded-lg text-[10px] font-black uppercase tracking-widest ${stats.diagnosisColor}`}
                >
                  التشخيص: {stats.diagnosis}
                </div>
              </div>
            </div>
          </div>

          {/* Action buttons & cloud status */}
          <div className="flex items-center gap-3 self-end sm:self-center">
            {/* Live Fetch Refresh Button */}
            <button
              onClick={() => fetchLiveStatsFromCloud(user)}
              disabled={isLoadingLive}
              className={`flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-bold transition-all shadow-sm ${
                isLoadingLive
                  ? "bg-slate-100 text-slate-400 cursor-wait"
                  : isLiveSuccess
                    ? "bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200"
                    : "bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200"
              }`}
              title="جلب وتحديث البيانات الحالية مباشرة من السحابة"
            >
              <ArrowPathIcon
                className={`w-4 h-4 ${isLoadingLive ? "animate-spin" : ""}`}
              />
              <span>
                {isLoadingLive
                  ? "جاري الجلب..."
                  : isLiveSuccess
                    ? "بيانات حية من السحابة"
                    : "تحديث من السحابة"}
              </span>
            </button>

            <button
              onClick={onClose}
              className="p-3 text-slate-400 hover:bg-slate-100 rounded-2xl transition-colors"
              title="إغلاق"
            >
              <XMarkIcon className="w-6 h-6" />
            </button>
          </div>
        </div>

        {/* Cloud sync status banner */}
        {isLoadingLive ? (
          <div className="bg-blue-50 px-8 py-3 border-b border-blue-100 flex items-center justify-between text-xs text-blue-700 font-medium">
            <div className="flex items-center gap-2">
              <ArrowPathIcon className="w-4 h-4 animate-spin text-blue-600" />
              <span>جاري جلب بيانات وإحصائيات المستخدم الحالية والمحدثة مباشرة من السحابة...</span>
            </div>
            <span className="text-[10px] text-blue-500 font-bold">فحص دقيق ومباشر</span>
          </div>
        ) : fetchError ? (
          <div className="bg-amber-50 px-8 py-3 border-b border-amber-200 flex items-center justify-between text-xs text-amber-800 font-medium">
            <div className="flex items-center gap-2">
              <ExclamationTriangleIcon className="w-4 h-4 text-amber-600" />
              <span>تعذر الاتصال المباشر بالسحابة ({fetchError}) — يتم عرض البيانات من الذاكرة المحلية.</span>
            </div>
            <button
              onClick={() => fetchLiveStatsFromCloud(user)}
              className="underline font-bold text-amber-900 hover:text-amber-950"
            >
              إعادة المحاولة
            </button>
          </div>
        ) : isLiveSuccess && lastFetchedAt ? (
          <div className="bg-emerald-50/70 px-8 py-2 border-b border-emerald-100 flex items-center justify-between text-[11px] text-emerald-800">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
              <span className="font-bold">تم التحقق وجلب البيانات الصحيحة والحالية مباشرة من السحابة</span>
            </div>
            <span className="text-emerald-600 font-mono text-[10px]">
              توقيت الجلب: {lastFetchedAt.toLocaleTimeString("ar-EG")}
            </span>
          </div>
        ) : null}

        {/* Body */}
        <div className="p-6 sm:p-8 max-h-[78vh] overflow-y-auto space-y-8">
          {/* Key Stats Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            <StatCard
              title="إجمالي الموكلين"
              value={stats.total_clients}
              icon={<UserGroupIcon className="w-6 h-6" />}
              subtitle={
                isAssistant
                  ? "موكلو مكتب المحامي"
                  : stats.assistants.length > 0
                    ? `شامل المكتب ومساعديه (${stats.assistants.length})`
                    : "المسجلون في قاعدة البيانات"
              }
            />
            <StatCard
              title="القضايا النشطة"
              value={stats.active_cases}
              icon={<FolderIcon className="w-6 h-6" />}
              color="bg-green-100 text-green-600"
              subtitle={`من أصل ${stats.total_cases} قضية مسجلة`}
            />
            <StatCard
              title="الجلسات المسجلة"
              value={stats.total_sessions}
              icon={<CalendarDaysIcon className="w-6 h-6" />}
              color="bg-amber-100 text-amber-600"
              subtitle="جلسات المحاكم المسجلة"
            />
            <StatCard
              title="الوثائق المرفوعة"
              value={stats.total_documents}
              icon={<DocumentTextIcon className="w-6 h-6" />}
              color="bg-purple-100 text-purple-600"
              subtitle="ملفات ووثائق القضايا"
            />
          </div>

          {/* Assistant-Specific Banner if applicable */}
          {isAssistant && stats.assistantPersonalStats && (
            <div className="bg-blue-50/70 border border-blue-200 p-5 rounded-2xl">
              <h4 className="text-sm font-black text-blue-900 mb-3 flex items-center gap-2">
                <CheckCircleIcon className="w-4 h-4 text-blue-600" />
                إحصائيات المساعد الشخصية ({user.full_name}):
              </h4>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-center">
                <div className="bg-white p-3 rounded-xl border border-blue-100 shadow-sm">
                  <p className="text-[10px] font-bold text-slate-400">المهام المسندة له</p>
                  <p className="text-xl font-black text-blue-700">
                    {stats.assistantPersonalStats.assignedTasksCount}
                  </p>
                </div>
                <div className="bg-white p-3 rounded-xl border border-blue-100 shadow-sm">
                  <p className="text-[10px] font-bold text-slate-400">المهام المنجزة</p>
                  <p className="text-xl font-black text-emerald-600">
                    {stats.assistantPersonalStats.completedTasksCount}
                  </p>
                </div>
                <div className="bg-white p-3 rounded-xl border border-blue-100 shadow-sm">
                  <p className="text-[10px] font-bold text-slate-400">الجلسات المكلف بها</p>
                  <p className="text-xl font-black text-amber-600">
                    {stats.assistantPersonalStats.assignedSessionsCount}
                  </p>
                </div>
                <div className="bg-white p-3 rounded-xl border border-blue-100 shadow-sm">
                  <p className="text-[10px] font-bold text-slate-400">الوثائق التي رفعها</p>
                  <p className="text-xl font-black text-purple-600">
                    {stats.assistantPersonalStats.uploadedDocsCount}
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Main Grid: Charts & Sidebar */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
            {/* Analytics Charts */}
            <div className="lg:col-span-2 space-y-8">
              {/* Case Status Distribution & Task Completion Rate */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
                  <h3 className="text-sm font-black text-slate-800 mb-4 flex items-center justify-between">
                    <span>توزيع حالات القضايا</span>
                    <span className="text-xs font-normal text-slate-400">
                      إجمالي: {stats.total_cases}
                    </span>
                  </h3>
                  <div className="h-44 w-full">
                    {stats.caseStatusData.length > 0 ? (
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            data={stats.caseStatusData}
                            cx="50%"
                            cy="50%"
                            innerRadius={40}
                            outerRadius={65}
                            paddingAngle={5}
                            dataKey="value"
                          >
                            {stats.caseStatusData.map((_, index) => (
                              <Cell
                                key={`cell-${index}`}
                                fill={PIE_COLORS[index % PIE_COLORS.length]}
                              />
                            ))}
                          </Pie>
                          <Tooltip />
                        </PieChart>
                      </ResponsiveContainer>
                    ) : (
                      <div className="h-full flex items-center justify-center text-xs text-slate-400">
                        لا توجد قضايا مسجلة
                      </div>
                    )}
                  </div>
                  <div className="flex justify-center gap-4 mt-2 text-[11px] font-bold">
                    <span className="flex items-center gap-1.5 text-emerald-600">
                      <span className="w-2.5 h-2.5 rounded-full bg-emerald-500"></span>
                      نشطة: {stats.active_cases}
                    </span>
                    <span className="flex items-center gap-1.5 text-red-600">
                      <span className="w-2.5 h-2.5 rounded-full bg-red-500"></span>
                      مغلقة: {stats.closed_cases}
                    </span>
                    <span className="flex items-center gap-1.5 text-amber-600">
                      <span className="w-2.5 h-2.5 rounded-full bg-amber-500"></span>
                      معلقة: {stats.on_hold_cases}
                    </span>
                  </div>
                </div>

                {/* Task Completion Rate */}
                <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm flex flex-col justify-center items-center text-center">
                  <h3 className="text-sm font-black text-slate-800 mb-2">
                    معدل إنجاز المهام
                  </h3>
                  <div className="relative w-32 h-32 flex items-center justify-center my-2">
                    <svg className="w-full h-full transform -rotate-90">
                      <circle
                        cx="64"
                        cy="64"
                        r="54"
                        stroke="currentColor"
                        strokeWidth="10"
                        fill="transparent"
                        className="text-slate-100"
                      />
                      <circle
                        cx="64"
                        cy="64"
                        r="54"
                        stroke="currentColor"
                        strokeWidth="10"
                        fill="transparent"
                        strokeDasharray={339.29}
                        strokeDashoffset={
                          339.29 -
                          (339.29 * stats.task_completion_rate) / 100
                        }
                        className="text-blue-600 transition-all duration-1000"
                        strokeLinecap="round"
                      />
                    </svg>
                    <span className="absolute text-2xl font-black text-slate-900">
                      {stats.task_completion_rate}%
                    </span>
                  </div>
                  <p className="text-xs font-bold text-slate-600 mt-1">
                    {stats.completed_tasks} من أصل {stats.total_tasks} مهمة منجزة
                  </p>
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-1">
                    كفاءة إدارة المكتب
                  </p>
                </div>
              </div>

              {/* Linked Assistants List (for lawyers) */}
              {!isAssistant && stats.assistants.length > 0 && (
                <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-4">
                  <h3 className="text-sm font-black text-slate-800 flex items-center justify-between">
                    <span className="flex items-center gap-2">
                      <UserGroupIcon className="w-4 h-4 text-blue-600" />
                      المساعدون المرتبطون بهذا المكتب ({stats.assistants.length})
                    </span>
                  </h3>
                  <div className="divide-y divide-slate-100">
                    {stats.assistants.map((ast) => (
                      <div
                        key={ast.id}
                        className="py-3 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="flex items-center gap-2.5">
                          <div className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-600 font-black">
                            {ast.full_name?.charAt(0) || "م"}
                          </div>
                          <div>
                            <p className="font-bold text-slate-900">
                              {ast.full_name}
                            </p>
                            <p className="text-[10px] text-slate-400 font-mono" dir="ltr">
                              {getDisplayPhoneNumber(ast.mobile_number)}
                            </p>
                          </div>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            ast.is_approved && ast.is_active
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-amber-100 text-amber-800"
                          }`}
                        >
                          {ast.is_approved && ast.is_active
                            ? "مفعّل"
                            : "غير مفعّل / معلق"}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Sidebar Info */}
            <div className="space-y-8">
              {/* Subscription Info */}
              <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-6">
                <h3 className="text-lg font-black text-slate-800 flex items-center gap-2">
                  <CalendarDaysIcon className="w-5 h-5 text-blue-600" />
                  حالة الاشتراك
                </h3>
                {start_date && end_date ? (
                  <div className="space-y-4">
                    <div className="flex justify-between text-[10px] font-black text-slate-400 uppercase tracking-widest">
                      <span>البداية: {format_date(start_date)}</span>
                      <span>النهاية: {format_date(end_date)}</span>
                    </div>
                    <div className="w-full bg-slate-100 rounded-full h-3 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-1000 ${
                          progress > 80 ? "bg-red-500" : "bg-blue-600"
                        }`}
                        style={{ width: `${progress}%` }}
                      ></div>
                    </div>
                    <div className="text-center">
                      <p className="text-2xl font-black text-slate-900">
                        {days_remaining}
                      </p>
                      <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">
                        يوم متبقي
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="text-center py-4 bg-slate-50 rounded-xl border border-dashed border-slate-200">
                    <ExclamationTriangleIcon className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                    <p className="text-xs font-bold text-slate-500">
                      لا يوجد اشتراك مفعل
                    </p>
                  </div>
                )}
                <div className="pt-4 border-t border-slate-100 space-y-3">
                  {(() => {
                    const allProfs = unfiltered_data?.profiles || [];
                    const parentProf = isAssistant && user.lawyer_id
                      ? allProfs.find((p: any) => p.id === user.lawyer_id) || null
                      : null;
                    const sub = getEffectiveSubscriptionStatus(user, parentProf, allProfs);
                    const subMeta = getSubscriptionStatusMeta(sub.state);
                    const reqPkg = !isAssistant ? getRequestedPackageId(user) : null;
                    const usage = !isAssistant ? getOfficeAccountUsage(user, allProfs) : null;
                    return (
                      <>
                        <div className="flex justify-between items-center text-sm gap-2">
                          <span className="text-slate-500 font-bold">نوع الباقة:</span>
                          <span className="text-slate-900 font-black">
                            {getPackageLabelArabic(sub.packageId)}
                            {sub.isInheritedFromOffice ? " (من المكتب)" : ""}
                          </span>
                        </div>
                        <div className="flex justify-between items-center text-sm gap-2">
                          <span className="text-slate-500 font-bold">حالة الاشتراك:</span>
                          <span className={`px-2 py-0.5 rounded-full text-xs font-bold border ${subMeta.badgeClass}`}>
                            {subMeta.label}
                          </span>
                        </div>
                        {reqPkg && reqPkg !== sub.packageId && (
                          <div className="flex justify-between items-center text-xs gap-2 text-amber-800 bg-amber-50 px-2.5 py-1.5 rounded-lg border border-amber-200">
                            <span className="font-bold">الباقة المطلوبة:</span>
                            <span className="font-black">{getPackageLabelArabic(reqPkg)}</span>
                          </div>
                        )}
                        {!isAssistant && sub.packageId === GROUP_PACKAGE_ID && usage && (
                          <div className="flex justify-between items-center text-sm gap-2">
                            <span className="text-slate-500 font-bold">عدد الحسابات:</span>
                            <span className="text-indigo-700 font-black">
                              {usage.usedAccounts} / {usage.accountLimit} حساب
                            </span>
                          </div>
                        )}
                      </>
                    );
                  })()}
                  <div className="flex justify-between text-sm">
                    <span className="text-slate-500 font-bold">
                      تاريخ التسجيل:
                    </span>
                    <span className="text-slate-900 font-black">
                      {user.created_at ? format_date(user.created_at) : "-"}
                    </span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-slate-500 font-bold">
                      إجمالي الإيرادات:
                    </span>
                    <span className="text-green-600 font-black">
                      {stats.total_income.toLocaleString()} ل.س
                    </span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-slate-500 font-bold">
                      إجمالي المصاريف:
                    </span>
                    <span className="text-red-600 font-black">
                      {stats.total_expenses.toLocaleString()} ل.س
                    </span>
                  </div>
                  <div className="flex justify-between text-sm pt-2 border-t border-slate-50">
                    <span className="text-slate-500 font-bold">
                      صافي الربح:
                    </span>
                    <span
                      className={`${stats.net_profit >= 0 ? "text-blue-600" : "text-red-600"} font-black`}
                    >
                      {stats.net_profit.toLocaleString()} ل.س
                    </span>
                  </div>
                </div>
                <button
                  onClick={() => {
                    onEdit(user);
                    onClose();
                  }}
                  className="w-full py-3 bg-slate-100 text-slate-700 rounded-xl font-bold text-sm hover:bg-slate-200 transition-all flex items-center justify-center gap-2"
                >
                  <PencilIcon className="w-4 h-4" />
                  تعديل بيانات الاشتراك
                </button>
              </div>

              {/* Financial History Summary */}
              <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-5">
                <h3 className="text-lg font-black text-slate-800 flex items-center gap-2">
                  <CurrencyDollarIcon className="w-5 h-5 text-green-600" />
                  آخر الحركات المالية
                </h3>
                <div className="space-y-2.5">
                  {stats.financial_history.slice(0, 5).map((entry) => (
                    <div
                      key={entry.id}
                      className="flex justify-between items-center p-3 bg-slate-50 rounded-xl border border-slate-100"
                    >
                      <div className="min-w-0 pr-1">
                        <p className="text-xs font-black text-slate-900 truncate">
                          {entry.description}
                        </p>
                        <p className="text-[10px] font-bold text-slate-400">
                          {entry.payment_date
                            ? format_date(entry.payment_date)
                            : "-"}
                        </p>
                      </div>
                      <p
                        className={`text-sm font-black shrink-0 ${
                          entry.type === "income"
                            ? "text-green-600"
                            : "text-red-600"
                        }`}
                      >
                        {entry.type === "income" ? "+" : "-"}
                        {entry.amount.toLocaleString()} ل.س
                      </p>
                    </div>
                  ))}
                  {stats.financial_history.length === 0 && (
                    <p className="text-center text-xs text-slate-400 py-4">
                      لا توجد حركات مالية مسجلة لهذا الحساب
                    </p>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

const UserIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    fill="none"
    viewBox="0 0 24 24"
    strokeWidth={1.5}
    stroke="currentColor"
    className={className}
  >
    <path
      strokeLinecap="round"
      strokeLinejoin="round"
      d="M15.75 6a3.75 3.75 0 1 1-7.5 0 3.75 3.75 0 0 1 7.5 0ZM4.501 20.118a7.5 7.5 0 0 1 14.998 0A17.933 17.933 0 0 1 12 21.75c-2.676 0-5.216-.584-7.499-1.632Z"
    />
  </svg>
);

export default UserDetailsModal;
