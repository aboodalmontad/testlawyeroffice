import { useState, useEffect, useRef } from "react";
import type { Session as AuthSession, User } from "@supabase/supabase-js";

import ClientsPage from "./pages/ClientsPage";
import HomePage from "./pages/HomePage";
import AccountingPage from "./pages/AccountingPage";
import SettingsPage from "./pages/SettingsPage";
import ActivityLogsPage from "./pages/ActivityLogsPage";
import LoginPage from "./pages/LoginPage";
import LandingPage from "./pages/LandingPage";
import UserGuidePage from "./pages/UserGuidePage";
import AdminDashboard from "./pages/AdminDashboard";
import PendingApprovalPage from "./pages/PendingApprovalPage";
import SubscriptionExpiredPage from "./pages/SubscriptionExpiredPage";

import ConfigurationModal from "./components/ConfigurationModal";
import LegalConsentGateModal from "./components/LegalConsentGateModal";
import PhoneVerificationModal from "./components/PhoneVerificationModal";
import TrialReminderBanner from "./components/TrialReminderBanner";
import Logo from "./components/Logo";
import { useSupabaseData, SyncStatus } from "./hooks/useSupabaseData";
import {
  UserIcon,
  CalculatorIcon,
  Cog6ToothIcon,
  PowerIcon,
  CalendarDaysIcon,
  ClipboardDocumentCheckIcon,
  ExclamationTriangleIcon,
  ArrowPathIcon,
  PrintIcon,
  ShareIcon,
  DatabaseIcon,
  XMarkIcon,
} from "./components/icons";
import ContextMenu, { MenuItem } from "./components/ContextMenu";
import AdminTaskModal from "./components/AdminTaskModal";
import { WhatsAppChooserModal } from "./components/WhatsAppChooserModal";
import {
  get_supabase_client,
  clear_supabase_auth_storage,
} from "./supabaseClient";
import { useOnlineStatus, checkInternetConnection } from "./hooks/useOnlineStatus";
import { DataProvider } from "./context/DataContext";
import {
  safe_revive_date,
  format_date,
  format_time,
  is_same_day,
  is_before_today,
  to_input_date_string,
} from "./utils/dateUtils";
import { printElement } from "./utils/printUtils";
import SyncStatusIndicator from "./components/SyncStatusIndicator";
import NotificationCenter from "./components/RealtimeNotifier";
import {
  AdminTask,
  EMPTY_ASSISTANT_PERMISSIONS,
  SubscriptionPackageId,
  SubscriptionStatus,
} from "./types";
import { fetchSiteLogo } from "./utils/landingConfig";
import {
  canAssistantAccessOffice,
  isAssistantAcceptedByLawyer,
} from "./utils/visibilityControl";
import {
  canLawyerManageAssistants,
  getEffectiveSubscriptionStatus,
  getPackageLabelArabic,
  getRequestedPackageId,
  resolveSubscriptionPhase,
} from "./utils/subscriptionUtils";
import { AppealAppointmentPrefill } from "./utils/appealReminderUtils";
import {
  clearActiveOfflineSession,
  createOfflineAuthUser,
  getActiveOfflineSession,
  getOfflineCredentialByUserId,
  migrateAndPurgeLegacyPlaintextCredentials,
  updateOfflineProfileSnapshot,
} from "./utils/offlineAuth";
import {
  getQueuedOfflineActions,
  popNextPendingWhatsAppAction,
  removeQueuedOfflineAction,
} from "./utils/offlineActionQueue";

type Page = "home" | "admin-tasks" | "clients" | "accounting" | "settings" | "logs" | "guide";

interface NavbarProps {
  currentPage: Page;
  onNavigate: (page: Page) => void;
  onLogout: () => void;
  sync_status: SyncStatus;
  last_sync_error: string | null;
  is_dirty: boolean;
  is_online: boolean;
  on_manual_sync: () => void;
  on_cancel_sync?: () => void;
  is_sync_paused?: boolean;
  on_generate_agenda: (e: React.MouseEvent) => void;
  userName: string;
  is_auto_sync_enabled: boolean;
  permissions: any;
  sync_log?: any[];
  on_clear_log?: () => void;
  pending_assistants_count?: number;
  is_offline_session?: boolean;
}

const Navbar: React.FC<NavbarProps> = ({
  currentPage,
  onNavigate,
  onLogout,
  sync_status,
  last_sync_error,
  is_dirty,
  is_online,
  on_manual_sync,
  on_cancel_sync,
  is_sync_paused,
  on_generate_agenda,
  userName,
  is_auto_sync_enabled,
  permissions,
  sync_log,
  on_clear_log,
  pending_assistants_count = 0,
  is_offline_session = false,
}) => {
  const navItems = [
    {
      id: "home",
      label: "المفكرة",
      icon: CalendarDaysIcon,
      visible: permissions.can_view_agenda,
    },
    {
      id: "admin-tasks",
      label: "المهام",
      icon: ClipboardDocumentCheckIcon,
      visible: permissions.can_view_admin_tasks,
    },
    {
      id: "clients",
      label: "الموكلين والقضايا",
      icon: UserIcon,
      visible: permissions.can_view_clients,
    },
    {
      id: "accounting",
      label: "المحاسبة",
      icon: CalculatorIcon,
      visible: permissions.can_view_finance,
    },
  ].filter((i) => i.visible);

  return (
    <header className="bg-white shadow-sm border-b border-gray-200 px-2.5 py-2 sm:p-4 flex justify-between items-center gap-2 no-print sticky top-0 z-30">
      <div className="flex items-center gap-2 sm:gap-3 min-w-0">
        <div className="flex items-center gap-2 cursor-pointer shrink-0" onClick={() => onNavigate("home")}>
          <Logo size="sm" className="h-8 w-8 sm:h-9 sm:w-9" />
          <h1 className="hidden sm:block text-lg font-bold text-gray-800 whitespace-nowrap">
            مكتب المحامي
          </h1>
        </div>
        <div className="flex items-center gap-1.5 px-2.5 py-1 bg-blue-50 rounded-full border border-blue-100 min-w-0">
          <UserIcon className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-blue-600 shrink-0" />
          <span className="text-[11px] sm:text-xs font-bold text-blue-800 truncate max-w-[82px] sm:max-w-[140px]">
            {userName}
          </span>
        </div>
        <div className="hidden md:flex items-center gap-1">
          {navItems.map((item) => (
            <button
              key={item.id}
              onClick={() => onNavigate(item.id as Page)}
              className={`px-3 py-2 rounded-md text-sm font-medium transition-colors whitespace-nowrap ${currentPage === item.id ? "bg-blue-100 text-blue-700" : "text-gray-600 hover:bg-gray-100"}`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>
      <div className="flex items-center gap-1 sm:gap-2 shrink-0">
        <button
          onClick={on_generate_agenda}
          className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full text-indigo-600 hover:bg-indigo-50"
          title="جدول الأعمال"
          aria-label="جدول الأعمال"
        >
          <ClipboardDocumentCheckIcon className="w-5 h-5" />
        </button>
        <SyncStatusIndicator
          status={sync_status}
          last_error={last_sync_error}
          is_dirty={is_dirty}
          is_online={is_online}
          on_manual_sync={on_manual_sync}
          on_cancel_sync={on_cancel_sync}
          is_sync_paused={is_sync_paused}
          is_auto_sync_enabled={is_auto_sync_enabled}
          sync_log={sync_log}
          on_clear_log={on_clear_log}
          is_offline_session={is_offline_session}
        />
        <button
          onClick={() => onNavigate("settings")}
          className="relative min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full text-gray-500 hover:bg-gray-100"
          title={
            pending_assistants_count > 0
              ? `الإعدادات — يوجد ${pending_assistants_count} طلب انضمام لمساعد`
              : "الإعدادات"
          }
          aria-label="الإعدادات"
        >
          <Cog6ToothIcon className="w-5 h-5" />
          {pending_assistants_count > 0 && (
            <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-[1rem] px-1 items-center justify-center rounded-full bg-amber-500 text-[10px] font-bold text-white shadow-sm">
              {pending_assistants_count}
            </span>
          )}
        </button>
        <button
          onClick={onLogout}
          className="min-w-[40px] min-h-[40px] flex items-center justify-center text-red-500 hover:bg-red-50 rounded-full"
          title="تسجيل الخروج"
          aria-label="تسجيل الخروج"
        >
          <PowerIcon className="w-5 h-5" />
        </button>
      </div>
    </header>
  );
};

interface BottomNavProps {
  currentPage: Page;
  onNavigate: (page: Page) => void;
  permissions: any;
}

const BottomNav: React.FC<BottomNavProps> = ({
  currentPage,
  onNavigate,
  permissions,
}) => {
  const navItems = [
    {
      id: "home",
      label: "المفكرة",
      icon: CalendarDaysIcon,
      visible: permissions.can_view_agenda,
    },
    {
      id: "admin-tasks",
      label: "المهام",
      icon: ClipboardDocumentCheckIcon,
      visible: permissions.can_view_admin_tasks,
    },
    {
      id: "clients",
      label: "الموكلين والقضايا",
      icon: UserIcon,
      visible: permissions.can_view_clients,
    },
    {
      id: "accounting",
      label: "المحاسبة",
      icon: CalculatorIcon,
      visible: permissions.can_view_finance,
    },
  ].filter((i) => i.visible);

  if (navItems.length === 0) return null;

  return (
    <nav className="md:hidden fixed bottom-0 left-0 right-0 bg-white/95 backdrop-blur-md border-t border-gray-200 grid grid-flow-col auto-cols-fr z-40 pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_12px_rgba(0,0,0,0.06)] no-print">
      {navItems.map((item) => {
        const Icon = item.icon;
        const isActive = currentPage === item.id;
        return (
          <button
            key={item.id}
            onClick={() => onNavigate(item.id as Page)}
            className={`relative flex flex-col items-center justify-center h-16 px-1 gap-1 transition-colors min-w-0 ${isActive ? "text-blue-700 bg-blue-50/40" : "text-gray-500 hover:text-gray-900 hover:bg-gray-50"}`}
          >
            {isActive && (
              <span className="absolute top-0 inset-x-3 h-0.5 rounded-full bg-blue-600" />
            )}
            <Icon
              className={`w-6 h-6 shrink-0 ${isActive ? "text-blue-600" : "text-gray-500"}`}
            />
            <span className={`text-[11px] truncate max-w-full ${isActive ? "font-bold" : "font-medium"}`}>
              {item.label}
            </span>
          </button>
        );
      })}
    </nav>
  );
};

const App: React.FC<{ onRefresh: () => void }> = ({ onRefresh }) => {
  const isLoggingOutRef = useRef(false);
  const authListenerAttachedRef = useRef(false);

  const [isOfflineSession, setIsOfflineSession] = useState<boolean>(() => {
    try {
      if (localStorage.getItem("lawyerAppManualLogout") === "true") return false;
      return Boolean(getActiveOfflineSession());
    } catch {
      return false;
    }
  });
  const isOfflineSessionRef = useRef(isOfflineSession);
  useEffect(() => {
    isOfflineSessionRef.current = isOfflineSession;
  }, [isOfflineSession]);

  const [sessionExpiredNotice, setSessionExpiredNotice] = useState<string | null>(null);
  const [pendingQueueCount, setPendingQueueCount] = useState<number>(0);

  const [session, setSession] = useState<AuthSession | null>(() => {
    try {
      migrateAndPurgeLegacyPlaintextCredentials();
      if (localStorage.getItem("lawyerAppManualLogout") === "true") {
        localStorage.removeItem("lawyerAppLastUser");
        clearActiveOfflineSession();
        clear_supabase_auth_storage();
        return null;
      }
      const activeOffline = getActiveOfflineSession();
      if (activeOffline) {
        const record = getOfflineCredentialByUserId(activeOffline.userId);
        if (record) {
          return { user: createOfflineAuthUser(record) } as any;
        }
        clearActiveOfflineSession();
      }
      const cached = localStorage.getItem("lawyerAppLastUser");
      if (cached) return { user: JSON.parse(cached) } as any;
    } catch (e) {}
    return null;
  });

  const [isAuthLoading, setIsAuthLoading] = useState(true);
  const [showConfigModal, setShowConfigModal] = useState(false);
  const [currentPage, setCurrentPage] = useState<Page>("home");
  const [lastAppPage, setLastAppPage] = useState<Page>("home");
  const [isAdminTaskModalOpen, setIsAdminTaskModalOpen] = useState(false);
  const [adminTaskInitialData, setAdminTaskInitialData] =
    useState<any>(undefined);
  const [contextMenu, setContextMenu] = useState<any>({
    isOpen: false,
    position: { x: 0, y: 0 },
    menuItems: [],
  });
  const [selectedDate, setSelectedDate] = useState(new Date());
  const [selectedCaseForView, setSelectedCaseForView] = useState<{ client_id: string; case_id: string } | null>(null);
  const [appointmentPrefill, setAppointmentPrefill] =
    useState<AppealAppointmentPrefill | null>(null);
  const [isPhoneVerifyModalOpen, setIsPhoneVerifyModalOpen] = useState(false);
  const [publicView, setPublicView] = useState<"landing" | "login" | "signup" | "guide">(() => {
    if (typeof window === "undefined") return "landing";
    const path = window.location.pathname.toLowerCase();
    const params = new URLSearchParams(window.location.search);
    const modeParam = (params.get("mode") || params.get("view") || "").toLowerCase();
    if (path === "/login" || modeParam === "login") return "login";
    if (path === "/signup" || path === "/register" || modeParam === "signup" || modeParam === "register") return "signup";
    if (path === "/guide" || path.startsWith("/guide/") || modeParam === "guide") return "guide";
    return "landing";
  });

  useEffect(() => {
    fetchSiteLogo().catch(() => {
      // Keep cached or default logo if offline
    });

    const handlePopState = () => {
      const path = window.location.pathname.toLowerCase();
      const params = new URLSearchParams(window.location.search);
      const modeParam = (params.get("mode") || params.get("view") || "").toLowerCase();
      if (path === "/login" || modeParam === "login") setPublicView("login");
      else if (path === "/signup" || path === "/register" || modeParam === "signup" || modeParam === "register") setPublicView("signup");
      else if (path === "/guide" || path.startsWith("/guide/") || modeParam === "guide") setPublicView("guide");
      else setPublicView("landing");
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  const navigatePublicView = (view: "landing" | "login" | "signup" | "guide") => {
    setPublicView(view);
    if (typeof window !== "undefined") {
      const nextUrl =
        view === "landing"
          ? "/"
          : view === "login"
            ? "/login"
            : view === "signup"
              ? "/signup"
              : "/guide";
      if (window.location.pathname !== nextUrl) {
        window.history.pushState({ publicView: view }, "", nextUrl);
      }
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  const supabase = get_supabase_client();
  const data = useSupabaseData(session?.user ?? null, isAuthLoading);

  const canAccessPage = (page: Page) => {
    switch (page) {
      case "home":
        return Boolean(data.permissions.can_view_agenda);
      case "admin-tasks":
        return Boolean(data.permissions.can_view_admin_tasks);
      case "clients":
        return Boolean(data.permissions.can_view_clients);
      case "accounting":
        return Boolean(data.permissions.can_view_finance);
      case "logs":
        return Boolean(data.permissions.can_view_reports);
      case "settings":
      case "guide":
        return true;
      default:
        return false;
    }
  };

  const handleNavigatePage = (page: Page) => {
    if (!canAccessPage(page)) {
      return;
    }
    if (page !== "guide") {
      setLastAppPage(page);
    }
    setCurrentPage(page);
  };

  const handleNavigateToCase = (clientId: string, caseId: string) => {
    if (!data.permissions.can_view_clients || !data.permissions.can_view_cases) {
      return;
    }
    setSelectedCaseForView({ client_id: clientId, case_id: caseId });
    handleNavigatePage("clients");
  };

  useEffect(() => {
    if (!data.permissions.can_view_clients || !data.permissions.can_view_cases) {
      setSelectedCaseForView(null);
    }
    if (!canAccessPage(currentPage)) {
      const fallbackOrder: Page[] = ["home", "admin-tasks", "clients", "accounting", "settings"];
      const nextAllowed = fallbackOrder.find((p) => canAccessPage(p)) || "settings";
      setCurrentPage(nextAllowed);
    }
  }, [
    currentPage,
    data.permissions.can_view_agenda,
    data.permissions.can_view_admin_tasks,
    data.permissions.can_view_clients,
    data.permissions.can_view_cases,
    data.permissions.can_view_finance,
    data.permissions.can_view_reports,
  ]);

  const handle_generate_agenda = (event: React.MouseEvent) => {
    const pending_tasks = data.permissions.can_view_admin_tasks
      ? data.admin_tasks.filter((t) => !t.completed && (t.task_type || "admin") === "admin")
      : [];
    const grouped_pending: Record<string, AdminTask[]> = pending_tasks.reduce(
      (acc, task) => {
        const location = task.location || "غير محدد";
        if (!acc[location]) acc[location] = [];
        acc[location].push(task);
        return acc;
      },
      {} as Record<string, AdminTask[]>,
    );

    const sessions = data.permissions.can_view_sessions
      ? data.all_sessions.filter((s) =>
          is_same_day(safe_revive_date(s.date), selectedDate),
        )
      : [];
    const appts = data.appointments.filter((a) =>
      is_same_day(safe_revive_date(a.date), selectedDate),
    );

    const menuItems: MenuItem[] = [
      {
        label: "مشاركة عبر واتساب",
        icon: <ShareIcon className="w-4 h-4" />,
        onClick: () => {
          let text = `*جدول أعمال يوم: ${format_date(selectedDate)}*\n\n`;

          if (sessions.length > 0) {
            text += `*--- الجلسات ---*\n`;
            sessions.forEach((s) => {
              text += `• ${s.client_name} ضد ${s.opponent_name}\n`;
              text += `  (${s.court} - ${s.case_number})\n`;
              if (s.assignee) text += `  المكلف: ${s.assignee}\n`;
            });
            text += `\n`;
          }

          if (appts.length > 0) {
            text += `*--- المواعيد ---*\n`;
            appts.forEach((a) => {
              text += `• ${a.title} (${format_time(a.time)})\n`;
              if (a.assignee) text += `  المسؤول: ${a.assignee}\n`;
            });
            text += `\n`;
          }

          const locations = Object.keys(grouped_pending);
          if (locations.length > 0) {
            text += `*--- الأعمال الإدارية المعلقة ---*\n`;
            locations.forEach((loc) => {
              text += `*📍 ${loc}:*\n`;
              grouped_pending[loc].forEach((t) => {
                text += `  - ${t.task}\n`;
                if (t.assignee) text += `    المسؤول: ${t.assignee}\n`;
              });
            });
          }

          data.share_via_whatsapp(text);
        },
      },
      {
        label: "طباعة جدول الأعمال",
        icon: <PrintIcon className="w-4 h-4" />,
        onClick: () => {
          const printWindow = window.open("", "_blank");
          if (!printWindow) return;

          const html = `
                        <html dir="rtl">
                        <head>
                            <title>جدول أعمال - ${format_date(selectedDate)}</title>
                            <style>
                                body { font-family: 'Inter', sans-serif; padding: 40px; color: #333; }
                                h1 { text-align: center; border-bottom: 2px solid #333; padding-bottom: 10px; }
                                h2 { color: #2563eb; border-bottom: 1px solid #ddd; padding-bottom: 5px; margin-top: 30px; }
                                h3 { color: #4b5563; margin-bottom: 5px; }
                                .section { margin-bottom: 20px; }
                                .item { margin-bottom: 10px; padding: 10px; background: #f9fafb; border-radius: 5px; }
                                .location-group { margin-bottom: 20px; }
                                .location-title { font-weight: bold; background: #e5e7eb; padding: 5px 10px; border-radius: 4px; margin-bottom: 10px; }
                                .meta { font-size: 0.9em; color: #666; }
                                .no-print-btn { 
                                    display: block; 
                                    width: 200px; 
                                    margin: 20px auto; 
                                    padding: 10px; 
                                    background: #2563eb; 
                                    color: white; 
                                    text-align: center; 
                                    text-decoration: none; 
                                    border-radius: 5px; 
                                    cursor: pointer;
                                    border: none;
                                    font-size: 16px;
                                    font-weight: bold;
                                }
                                @media print {
                                    .no-print-btn { display: none; }
                                }
                            </style>
                        </head>
                        <body>
                            <button class="no-print-btn" onclick="window.print()">طباعة التقرير</button>
                            <h1>جدول أعمال يوم: ${format_date(selectedDate)}</h1>
                            
                            ${
                              sessions.length > 0
                                ? `
                                <div class="section">
                                    <h2>الجلسات</h2>
                                    ${sessions
                                      .map(
                                        (s) => `
                                        <div class="item">
                                            <strong>${s.client_name} ضد ${s.opponent_name}</strong><br/>
                                            <span class="meta">${s.court} - ${s.case_number}</span>
                                            ${s.assignee ? `<br/><span class="meta">المكلف: ${s.assignee}</span>` : ""}
                                        </div>
                                    `,
                                      )
                                      .join("")}
                                </div>
                            `
                                : ""
                            }

                            ${
                              appts.length > 0
                                ? `
                                <div class="section">
                                    <h2>المواعيد</h2>
                                    ${appts
                                      .map(
                                        (a) => `
                                        <div class="item">
                                            <strong>${a.title}</strong> - ${format_time(a.time)}
                                            ${a.assignee ? `<br/><span class="meta">المسؤول: ${a.assignee}</span>` : ""}
                                        </div>
                                    `,
                                      )
                                      .join("")}
                                </div>
                            `
                                : ""
                            }

                            ${
                              Object.keys(grouped_pending).length > 0
                                ? `
                                <div class="section">
                                    <h2>الأعمال الإدارية المعلقة</h2>
                                    ${Object.keys(grouped_pending)
                                      .map(
                                        (loc) => `
                                        <div class="location-group">
                                            <div class="location-title" style="${grouped_pending[loc].some((t) => t.importance === "urgent") ? "background-color: #fee2e2; color: #991b1b; border-right: 4px solid #ef4444;" : ""}">${loc}${grouped_pending[loc].some((t) => t.importance === "urgent") ? ' <span style="font-size:0.8em; font-weight:normal; color:#b91c1c;">(⚠️ عاجل)</span>' : ""}</div>
                                            ${grouped_pending[loc]
                                              .map(
                                                (t) => `
                                                <div class="item">
                                                    ${t.task}
                                                    ${t.assignee ? `<br/><span class="meta">المسؤول: ${t.assignee}</span>` : ""}
                                                </div>
                                            `,
                                              )
                                              .join("")}
                                        </div>
                                    `,
                                      )
                                      .join("")}
                                </div>
                            `
                                : ""
                            }
                        </body>
                        </html>
                    `;
          printWindow.document.write(html);
          printWindow.document.close();
        },
      },
    ];
    setContextMenu({
      isOpen: true,
      position: { x: event.clientX, y: event.clientY },
      menuItems: menuItems,
    });
  };

  const { sync_log: syncLog, clear_sync_log: clearSyncLog } = data;
  const isOnline = data.is_online; // Use isOnline from data instead of calling useOnlineStatus again

  const [isCreatingProfile, setIsCreatingProfile] = useState(false);
  const [showAuditDownloadBanner, setShowAuditDownloadBanner] = useState(true);

  const createMissingProfile = async () => {
    if (!session?.user || !supabase) return;
    setIsCreatingProfile(true);
    try {
      const { user } = session;
      console.log("Attempting to create missing profile for:", user.id);

      const normalizedEmail = (user.email || "").trim().toLowerCase();
      const is_admin =
        normalizedEmail === "nahwiabdo@gmail.com" ||
        normalizedEmail === "avocat.nahwi@gmail.com" ||
        normalizedEmail === "sy963958932922@email.com";
      const now = new Date();
      const sixtyDaysLater = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() + 60
      );
      const oneYearLater = new Date(
        now.getFullYear() + 1,
        now.getMonth(),
        now.getDate()
      );

      const isAssistantMeta = Boolean(
        user.user_metadata?.lawyer_id || user.user_metadata?.lawyer_mobile_number,
      );
      const requestedPkg =
        user.user_metadata?.requested_subscription_package_id === "law-office-team"
          ? "law-office-team"
          : "solo-lawyer";
      const newProfile = {
        id: user.id,
        full_name: user.user_metadata?.full_name || "مستخدم جديد",
        mobile_number: user.user_metadata?.mobile_number || "",
        role: is_admin ? "admin" : "user",
        is_approved: is_admin || !isAssistantMeta,
        is_active: true,
        mobile_verified: is_admin,
        trial_used: !is_admin && !isAssistantMeta,
        trial_started_at: is_admin || isAssistantMeta ? null : now.toISOString(),
        trial_ends_at: is_admin || isAssistantMeta ? null : sixtyDaysLater.toISOString(),
        subscription_package_id: is_admin ? "law-office-team" : isAssistantMeta ? null : requestedPkg,
        requested_subscription_package_id: is_admin || isAssistantMeta ? null : requestedPkg,
        subscription_phase: is_admin ? "paid" : isAssistantMeta ? null : "trial",
        subscription_status: is_admin ? "paid" : isAssistantMeta ? "pending" : "trial",
        subscription_account_limit: is_admin ? 999 : isAssistantMeta ? null : requestedPkg === "law-office-team" ? 5 : 1,
        lawyer_id: user.user_metadata?.lawyer_id || null,
        permissions: isAssistantMeta ? { ...EMPTY_ASSISTANT_PERMISSIONS } : null,
        subscription_start_date: to_input_date_string(now),
        subscription_end_date: is_admin
          ? to_input_date_string(oneYearLater)
          : to_input_date_string(sixtyDaysLater),
      };

      const { data: existingProfile, error: lookupError } = await supabase
        .from("profiles")
        .select("id")
        .eq("id", user.id)
        .maybeSingle();
      if (lookupError) throw lookupError;

      if (!existingProfile) {
        const { error } = await supabase.from("profiles").insert([newProfile]);
        if (error && error.code !== "23505") throw error;
      }

      console.log("Profile created successfully");
      // Refresh data to pick up the new profile
      await data.fetch_and_refresh();
    } catch (err: any) {
      console.error("Failed to create profile:", err);
    } finally {
      setIsCreatingProfile(false);
    }
  };

  // Global Auth Watchdog: Don't let Auth hang more than 4s
  useEffect(() => {
    const timer = setTimeout(() => {
      if (isAuthLoading) {
        console.warn("Auth check timed out.");
        setIsAuthLoading(false);
      }
    }, 4000);
    return () => clearTimeout(timer);
  }, [isAuthLoading]);

  useEffect(() => {
    if (!supabase) {
      setIsAuthLoading(false);
      return;
    }
    if (authListenerAttachedRef.current) {
      return;
    }
    authListenerAttachedRef.current = true;
    let isMounted = true;

    // Restore persisted Supabase session cleanly on refresh/reopen without wiping on transient network failures
    supabase.auth
      .getSession()
      .then(({ data: sessionData, error: sessionError }) => {
        if (!isMounted) return;
        const isManualLogoutActive =
          isLoggingOutRef.current ||
          localStorage.getItem("lawyerAppManualLogout") === "true";
        if (isManualLogoutActive) {
          setIsAuthLoading(false);
          return;
        }
        if (sessionData?.session) {
          setSession(sessionData.session);
          setIsOfflineSession(false);
          clearActiveOfflineSession();
          setSessionExpiredNotice(null);
          localStorage.setItem(
            "lawyerAppLastUser",
            JSON.stringify(sessionData.session.user),
          );
        } else if (sessionError) {
          console.warn("Session restore encountered transient error; keeping local state:", sessionError.message);
        }
        setIsAuthLoading(false);
      })
      .catch(() => {
        if (isMounted) setIsAuthLoading(false);
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(async (event, newSession) => {
      if (!isMounted) return;
      console.log("Auth state changed:", event, newSession?.user?.id);

      const isManualLogoutActive =
        isLoggingOutRef.current ||
        localStorage.getItem("lawyerAppManualLogout") === "true";

      if (isManualLogoutActive) {
        localStorage.removeItem("lawyerAppLastUser");
        clearActiveOfflineSession();
        clear_supabase_auth_storage();
        setIsOfflineSession(false);
        setSession(null);
        setIsAuthLoading(false);
        return;
      }

      if (event === "SIGNED_OUT") {
        // NEVER kick out a user who intentionally works in an offline session or is offline/unreachable
        if (isOfflineSessionRef.current) {
          setIsAuthLoading(false);
          return;
        }

        const browserOffline =
          typeof navigator !== "undefined" && navigator.onLine === false;
        if (browserOffline) {
          console.log("Ignoring SIGNED_OUT while offline; preserving active work session.");
          setIsOfflineSession(true);
          setIsAuthLoading(false);
          return;
        }

        const reachable = await checkInternetConnection().catch(() => false);
        if (!reachable) {
          console.log("Ignoring SIGNED_OUT while server is unreachable; preserving active work session.");
          setIsOfflineSession(true);
          setIsAuthLoading(false);
          return;
        }

        // Defer the server recheck slightly so gotrue's auth lock is fully released before calling getSession()
        const recheckSession = await new Promise<AuthSession | null>((resolve) => {
          setTimeout(() => {
            const timeout = setTimeout(() => resolve(null), 6000);
            supabase.auth
              .getSession()
              .then(({ data: recheck }) => {
                clearTimeout(timeout);
                resolve(recheck?.session ?? null);
              })
              .catch(() => {
                clearTimeout(timeout);
                resolve(null);
              });
          }, 0);
        });
        if (!isMounted) return;
        if (recheckSession) {
          setSession(recheckSession);
          setIsOfflineSession(false);
          clearActiveOfflineSession();
          setIsAuthLoading(false);
          return;
        }

        // Distinguish real server-side expiry/revocation from transient loss
        localStorage.removeItem("lawyerAppLastUser");
        clearActiveOfflineSession();
        setIsOfflineSession(false);
        setSessionExpiredNotice(
          "انتهت صلاحية جلستك أو تم إلغاؤها من الخادم. يرجى إعادة تسجيل الدخول للمتابعة.",
        );
        setSession(null);
        setIsAuthLoading(false);
        return;
      }

      if (event === "SIGNED_IN" && newSession?.user?.id) {
        const sessionKey = "session_login_logged_" + newSession.user.id;
        if (!sessionStorage.getItem(sessionKey)) {
          sessionStorage.setItem(sessionKey, "true");
          import("./utils/auditLogger").then(({ logActivity }) => {
            logActivity(
              newSession.user.id,
              "LOGIN",
              "auth",
              newSession.user.id,
              "تسجيل دخول للنظام",
              newSession.user.user_metadata?.full_name || newSession.user.email || ""
            );
          });
        }
      }

      if (newSession) {
        setSession(newSession);
        setIsOfflineSession(false);
        clearActiveOfflineSession();
        setSessionExpiredNotice(null);
        localStorage.setItem(
          "lawyerAppLastUser",
          JSON.stringify(newSession.user),
        );
      } else {
        const hasCachedUser =
          Boolean(localStorage.getItem("lawyerAppLastUser")) ||
          Boolean(getActiveOfflineSession());
        if (hasCachedUser) {
          console.log(
            "Preserving active session to prevent unexpected logout during sync or token refresh.",
          );
        } else {
          setSession(null);
        }
      }
      setIsAuthLoading(false);
    });

    return () => {
      isMounted = false;
      authListenerAttachedRef.current = false;
      subscription.unsubscribe();
    };
  }, [supabase]);

  const normalizedSessionEmail = (session?.user?.email || "").trim().toLowerCase();
  const is_admin_email = Boolean(
    normalizedSessionEmail &&
      [
        "nahwiabdo@gmail.com",
        "avocat.nahwi@gmail.com",
        "sy963958932922@email.com",
      ].includes(normalizedSessionEmail),
  );

  // Effective Display Name Logic
  const matchedProfile = session
    ? data.profiles.find((p) => p.id === session.user.id)
    : undefined;
  const cachedAdminFlag = (() => {
    try {
      return Boolean(
        session?.user?.id &&
          localStorage.getItem(`lawyerAppIsAdmin_${session.user.id}`) === "true",
      );
    } catch {
      return false;
    }
  })();
  const is_admin_metadata =
    String(session?.user?.user_metadata?.role || "").trim().toLowerCase() ===
      "admin" ||
    String((session?.user as any)?.app_metadata?.role || "")
      .trim()
      .toLowerCase() === "admin";
  const is_admin_profile =
    String(matchedProfile?.role || "").trim().toLowerCase() === "admin";
  const is_admin_account = Boolean(
    session &&
      (is_admin_email ||
        is_admin_metadata ||
        is_admin_profile ||
        cachedAdminFlag),
  );
  const fallbackHasAssistantMeta = Boolean(
    session?.user?.user_metadata?.lawyer_id ||
      session?.user?.user_metadata?.lawyer_mobile_number,
  );
  const cachedOfflineProfile = session
    ? getOfflineCredentialByUserId(session.user.id)?.profile || null
    : null;
  const profile = session
    ? matchedProfile
      ? is_admin_email && matchedProfile.role !== "admin"
        ? {
            ...matchedProfile,
            role: "admin" as const,
            is_approved: true,
            is_active: true,
            mobile_verified: true,
          }
        : matchedProfile
      : cachedOfflineProfile
        ? is_admin_email && cachedOfflineProfile.role !== "admin"
          ? {
              ...cachedOfflineProfile,
              role: "admin" as const,
              is_approved: true,
              is_active: true,
              mobile_verified: true,
            }
          : cachedOfflineProfile
        : {
            id: session.user.id,
            full_name:
              session.user.user_metadata?.full_name ||
              session.user.email ||
              "مستخدم",
            mobile_number: session.user.user_metadata?.mobile_number || "",
            role: (is_admin_account ? "admin" : "user") as "user" | "admin",
            is_approved: is_admin_account || !fallbackHasAssistantMeta,
            is_active: true,
            mobile_verified: is_admin_account || fallbackHasAssistantMeta,
            lawyer_id: session.user.user_metadata?.lawyer_id || null,
            permissions: fallbackHasAssistantMeta
              ? { ...EMPTY_ASSISTANT_PERMISSIONS }
              : null,
            subscription_start_date: new Date().toISOString(),
            subscription_end_date: new Date(
              Date.now() + 60 * 24 * 60 * 60 * 1000,
            ).toISOString(),
            trial_started_at:
              is_admin_account || fallbackHasAssistantMeta
                ? null
                : new Date().toISOString(),
            trial_ends_at:
              is_admin_account || fallbackHasAssistantMeta
                ? null
                : new Date(Date.now() + 60 * 24 * 60 * 60 * 1000).toISOString(),
            subscription_package_id: (session.user.user_metadata
              ?.requested_subscription_package_id ||
              (is_admin_account ? "law-office-team" : "solo-lawyer")) as SubscriptionPackageId | null,
            requested_subscription_package_id: (session.user.user_metadata
              ?.requested_subscription_package_id || null) as SubscriptionPackageId | null,
            subscription_phase: (is_admin_account
              ? "paid"
              : fallbackHasAssistantMeta
                ? null
                : "trial") as "trial" | "paid" | null,
            subscription_status: (is_admin_account
              ? "paid"
              : fallbackHasAssistantMeta
                ? "pending"
                : "trial") as SubscriptionStatus | null,
            subscription_account_limit:
              is_admin_account
                ? 999
                : session.user.user_metadata?.requested_subscription_package_id === "law-office-team"
                  ? 5
                  : 1,
            subscription_approved_at: null as string | null,
            subscription_rejection_reason: null as string | null,
          }
    : null;

  // Persist resolved admin flag per user and keep offline profile/permissions snapshot fresh
  useEffect(() => {
    if (!session?.user?.id || !matchedProfile) return;
    try {
      const shouldBeAdmin =
        is_admin_email ||
        String(matchedProfile.role || "").trim().toLowerCase() === "admin";
      if (shouldBeAdmin) {
        localStorage.setItem(`lawyerAppIsAdmin_${session.user.id}`, "true");
      } else {
        localStorage.removeItem(`lawyerAppIsAdmin_${session.user.id}`);
      }
      if (!isOfflineSession) {
        updateOfflineProfileSnapshot(matchedProfile);
      }
    } catch {
      // Ignore storage errors
    }
  }, [session?.user?.id, is_admin_email, matchedProfile, isOfflineSession]);

  // Track queued offline-only actions (e.g., WhatsApp shares) and surface them gently when back online
  useEffect(() => {
    const refreshQueueCount = () => {
      const uid = session?.user?.id;
      setPendingQueueCount(uid ? getQueuedOfflineActions(uid).length : 0);
    };
    refreshQueueCount();
    window.addEventListener("app:online_restored", refreshQueueCount);
    window.addEventListener("storage", refreshQueueCount);
    return () => {
      window.removeEventListener("app:online_restored", refreshQueueCount);
      window.removeEventListener("storage", refreshQueueCount);
    };
  }, [session?.user?.id, isOnline, data.whatsapp_share_data]);

  // Admin Role Sync Watchdog: Ensure designated emails always have admin role in DB when online
  useEffect(() => {
    const syncAdminRole = async () => {
      if (!isOnline || isOfflineSession || !session?.user || !supabase || !matchedProfile) return;
      if (is_admin_email && matchedProfile.role !== "admin") {
        console.log("Upgrading user to admin role based on email...");
        const { error } = await supabase
          .from("profiles")
          .update({ role: "admin" })
          .eq("id", session.user.id);

        if (!error) {
          console.log("Admin role upgraded successfully");
          await data.fetch_and_refresh();
        } else {
          console.error("Failed to upgrade admin role:", error);
        }
      }
    };
    syncAdminRole();
  }, [session?.user?.id, is_admin_email, matchedProfile?.role]);

  useEffect(() => {
    if (session) {
      console.log("Current Session User ID:", session.user.id);
      console.log("Available Profiles:", data.profiles);
      if (!profile) {
        console.warn("Profile not found for user ID:", session.user.id);
      }
    }
  }, [session, data.profiles, profile]);

  const userName =
    profile?.full_name || session?.user.user_metadata?.full_name || "مستخدم";

  const handleLogout = async () => {
    if (isLoggingOutRef.current) return;
    isLoggingOutRef.current = true;
    try {
      try {
        data.cancel_sync?.();
      } catch (e) {}

      if (session?.user?.id) {
        try {
          localStorage.removeItem(`lawyerAppIsAdmin_${session.user.id}`);
        } catch {}
      }
      sessionStorage.clear();
      localStorage.removeItem("lawyerAppLastUser");
      clearActiveOfflineSession();
      setIsOfflineSession(false);
      localStorage.setItem("lawyerAppManualLogout", "true");
      localStorage.setItem("lawyerAppLoggedOut", "true");
      clear_supabase_auth_storage();
      setSession(null);

      if (supabase) {
        try {
          await Promise.race([
            supabase.auth.signOut({ scope: "local" }),
            new Promise((resolve) => setTimeout(resolve, 1500)),
          ]);
        } catch (e) {
          console.warn("Sign out error:", e);
        }
        clear_supabase_auth_storage();
      }
    } finally {
      localStorage.removeItem("lawyerAppLoggedOut");
      onRefresh();
    }
  };

  if (isAuthLoading && !session)
    return (
      <div className="fixed inset-0 bg-white flex items-center justify-center">
        <ArrowPathIcon className="w-10 h-10 animate-spin text-blue-600" />
      </div>
    );
  if (showConfigModal)
    return (
      <ConfigurationModal
        onRetry={() => {
          setShowConfigModal(false);
          data.manual_sync({ force: true });
        }}
      />
    );
  if (
    isOnline &&
    !isOfflineSession &&
    (data.sync_status === "unconfigured" ||
      data.sync_status === "uninitialized") &&
    data.is_local_empty
  )
    return (
      <ConfigurationModal onRetry={() => data.manual_sync({ force: true })} />
    );

  const has_metadata_mobile = session?.user?.user_metadata?.mobile_number;

  if (!session) {
    if (publicView === "guide") {
      const guideSlug =
        typeof window !== "undefined" &&
        window.location.pathname.toLowerCase().startsWith("/guide/")
          ? window.location.pathname.slice("/guide/".length).split("/")[0]
          : undefined;
      return (
        <UserGuidePage
          isAuthenticated={false}
          initialSlug={guideSlug}
          onBackToApp={() => navigatePublicView("landing")}
          onOpenLogin={() => navigatePublicView("login")}
          onOpenSignup={() => navigatePublicView("signup")}
          onTrySection={(target) =>
            navigatePublicView(target === "login" ? "login" : "signup")
          }
        />
      );
    }
    if (publicView === "landing") {
      return (
        <LandingPage
          on_open_login={() => navigatePublicView("login")}
          on_open_signup={() => navigatePublicView("signup")}
          on_open_guide={() => navigatePublicView("guide")}
        />
      );
    }
    return (
      <>
        {sessionExpiredNotice && (
          <div
            className="fixed top-3 inset-x-3 z-50 mx-auto max-w-lg rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs font-bold text-amber-900 shadow-lg flex items-center justify-between gap-3"
            dir="rtl"
          >
            <span>{sessionExpiredNotice}</span>
            <button
              onClick={() => setSessionExpiredNotice(null)}
              className="text-amber-700 hover:text-amber-900 shrink-0"
              aria-label="إغلاق"
            >
              <XMarkIcon className="w-4 h-4" />
            </button>
          </div>
        )}
        <LoginPage
          key={`auth-${publicView}`}
          initial_mode={publicView === "signup" ? "signup" : "login"}
          on_back_to_landing={() => navigatePublicView("landing")}
          on_force_setup={() => setShowConfigModal(true)}
          on_login_success={(u, isOfflineLogin, authSession) => {
            localStorage.removeItem("lawyerAppManualLogout");
            setSessionExpiredNotice(null);
            sessionStorage.setItem(`just_logged_in_user_${u.id}`, "true");
            if (
              typeof window !== "undefined" &&
              (window.location.pathname === "/login" ||
                window.location.pathname === "/signup" ||
                window.location.pathname === "/register" ||
                window.location.pathname.startsWith("/guide"))
            ) {
              window.history.replaceState({}, "", "/");
            }
            if (isOfflineLogin) {
              setIsOfflineSession(true);
              setSession({ user: u } as any);
            } else {
              setIsOfflineSession(false);
              clearActiveOfflineSession();
              localStorage.setItem("lawyerAppLastUser", JSON.stringify(u));
              setSession(authSession ? authSession : ({ user: u } as any));
            }
          }}
          sync_log={syncLog}
          on_clear_log={clearSyncLog}
          is_local_empty={data.is_local_empty}
          is_update_available={data.is_update_available}
        />
      </>
    );
  }

  // Admin accounts MUST go straight to AdminDashboard and never see the diary/lawyer interface.
  if (session && is_admin_account) {
    return (
      <DataProvider value={data}>
        <AdminDashboard
          on_logout={handleLogout}
          on_open_config={() => setShowConfigModal(true)}
        />
        <NotificationCenter
          appointmentAlerts={[]}
          realtimeAlerts={[]}
          userApprovalAlerts={data.user_approval_alerts}
          dismissAppointmentAlert={data.dismiss_alert}
          dismissRealtimeAlert={data.dismiss_realtime_alert}
          dismissUserApprovalAlert={data.dismiss_user_approval_alert}
        />
      </DataProvider>
    );
  }

  if (
    (data.is_data_loading ||
      data.sync_status === "syncing" ||
      data.sync_status === "loading" ||
      isCreatingProfile) &&
    !matchedProfile
  ) {
    // If we have a session and it's not a known admin, and we have mobile metadata, show OTP screen instead of loading
    if (session && !is_admin_email && has_metadata_mobile) {
      // Continue to OTP check below
    } else {
      return (
        <div className="fixed inset-0 bg-white flex flex-col items-center justify-center p-6 text-center">
          <div className="relative">
            <ArrowPathIcon className="w-16 h-16 animate-spin text-blue-600 mb-6" />
            <div className="absolute inset-0 flex items-center justify-center">
               <DatabaseIcon className="w-6 h-6 text-blue-400" />
            </div>
          </div>
          <h2 className="text-xl font-black text-slate-900 mb-2">جاري إعداد المكتب الرقمي</h2>
          <p className="text-slate-500 max-w-sm">
            يتم الآن تحميل وتحضير قاعدة البيانات للعمل بسرعة فائقة ولدعم الاستخدام بدون إنترنت...
          </p>
          <div className="mt-8 w-full max-w-xs bg-slate-100 h-1.5 rounded-full overflow-hidden">
             <div className="bg-blue-600 h-full w-2/3 animate-[shimmer_2s_infinite_linear] rounded-full" style={{
                backgroundImage: 'linear-gradient(90deg, transparent 0%, rgba(255,255,255,0.4) 50%, transparent 100%)',
                backgroundSize: '200% 100%'
             }} />
          </div>
          <p className="text-[10px] text-slate-400 mt-4 uppercase tracking-widest font-bold">
            {data.sync_status === 'syncing' ? 'مزامنة السحاب...' : 'تحضير الذاكرة المحلية...'}
          </p>
        </div>
      );
    }
  }

  if (
    !profile &&
    !data.is_data_loading &&
    data.sync_status !== "syncing" &&
    data.sync_status !== "loading" &&
    isOnline
  ) {
    // Automatically try to open config if profile is missing in the cloud
    return (
      <div
        className="flex flex-col items-center justify-center min-h-screen bg-gray-50 text-center p-6"
        dir="rtl"
      >
        <ArrowPathIcon className="w-16 h-16 text-blue-600 animate-spin mb-4" />
        <h2 className="text-2xl font-bold text-slate-900 mb-2">
          جاري تحميل بيانات مكتبك الرجاء الانتظار
        </h2>
        <p className="text-gray-500 mt-2">
          يتم الآن تهيئة ومزامنة التخزين المحلي السحابي...
        </p>

        <details className="mt-8 text-right bg-white p-4 rounded-lg border shadow-sm max-w-md w-full opacity-50 hover:opacity-100 transition-opacity">
          <summary className="text-sm font-bold text-gray-500 cursor-pointer outline-none">
            إظهار الدعم الفني وأدوات الإصلاح (في حال طال الانتظار)
          </summary>
          <div className="mt-4 p-4 bg-white rounded-lg border border-gray-200 shadow-sm max-w-md w-full text-right">
            <div className="bg-slate-50 rounded p-3 mb-4 text-xs font-mono overflow-auto text-left">
              <div className="text-slate-500 mb-1">معلومات التشخيص:</div>
              <div className="text-slate-700">User ID: {session.user.id}</div>
              <div className="text-slate-700">
                Sync Status: {data.sync_status}
              </div>
              <div className="text-slate-700">
                Profiles Count: {data.profiles.length}
              </div>
              {data.last_sync_error && (
                <div className="text-red-500 mt-2">
                  Error: {data.last_sync_error}
                </div>
              )}
            </div>

            <div className="flex flex-col gap-2">
              <button
                onClick={() =>
                  (data.sync_status as string) === "syncing"
                    ? data.cancel_sync()
                    : data.manual_sync({ force: true })
                }
                className="w-full py-2 bg-blue-600 text-white rounded-lg font-medium hover:bg-blue-700 flex items-center justify-center gap-2"
                title={
                  (data.sync_status as string) === "syncing"
                    ? "اضغط لإيقاف المزامنة"
                    : "إعادة محاولة المزامنة"
                }
              >
                {(data.sync_status as string) === "syncing" ? (
                  <ArrowPathIcon className="w-4 h-4 animate-spin" />
                ) : null}
                {(data.sync_status as string) === "syncing"
                  ? "جاري المزامنة..."
                  : "إعادة محاولة المزامنة"}
              </button>
              <button
                onClick={() => setShowConfigModal(true)}
                className="w-full py-2 bg-gray-100 text-gray-700 rounded-lg font-medium hover:bg-gray-200"
              >
                إصلاح قاعدة البيانات
              </button>
            </div>
          </div>

          <div className="mt-6 flex flex-col gap-2 w-full max-w-md">
            <p className="text-xs text-gray-400">
              إذا كنت متأكداً من وجود بياناتك، يرجى التحقق من أنك سجلت الدخول
              بالحساب الصحيح.
            </p>
            <button
              onClick={createMissingProfile}
              disabled={isCreatingProfile}
              className="px-6 py-2 bg-green-600 text-white rounded-lg disabled:opacity-50"
            >
              {isCreatingProfile
                ? "جاري الإنشاء..."
                : "إنشاء ملف شخصي جديد (إجباري)"}
            </button>
            <button
              onClick={handleLogout}
              className="px-6 py-2 text-red-600 hover:bg-red-50 rounded-lg"
            >
              تسجيل الخروج
            </button>
          </div>
        </details>
      </div>
    );
  }

  if (session && !profile) {
    return (
      <div className="flex flex-col items-center justify-center h-screen bg-slate-50 p-6 text-center">
        <ArrowPathIcon className="w-12 h-12 text-blue-600 animate-spin mb-4" />
        <h2 className="text-2xl font-bold text-slate-900 mb-2">
          جاري تحميل بيانات مكتبك الرجاء الانتظار
        </h2>
        <div className="mt-8 opacity-0 hover:opacity-100 focus-within:opacity-100 transition-opacity">
          <button
            onClick={handleLogout}
            className="text-sm text-slate-400 hover:text-red-500"
          >
            مشكلة بالتحميل؟ تسجيل الخروج
          </button>
        </div>
      </div>
    );
  }

  // NOTE: Under the instant 2-month free trial policy, new lawyers enter the app immediately
  // with `mobile_verified: false`. Phone verification happens inside the app during the trial
  // and is required only before transitioning to a paid subscription.

  const isAssistantAccount =
    Boolean(profile?.lawyer_id) || fallbackHasAssistantMeta;
  const linkedLawyer = profile?.lawyer_id
    ? data.profiles.find((p) => p.id === profile.lawyer_id)
    : undefined;
  const effectiveSub = getEffectiveSubscriptionStatus(
    profile,
    linkedLawyer,
    data.profiles,
  );
  const requestedPkgId = getRequestedPackageId(profile);
  const requestedPkgLabel = requestedPkgId
    ? getPackageLabelArabic(requestedPkgId)
    : undefined;

  if (profile && profile.role !== "admin") {
    if (effectiveSub.state === "rejected" && !isAssistantAccount) {
      return (
        <PendingApprovalPage
          onLogout={handleLogout}
          isAssistant={false}
          stage="rejected"
          requestedPackageName={requestedPkgLabel}
          rejectionReason={profile.subscription_rejection_reason}
          onRefreshStatus={() => data.fetch_and_refresh()}
          isRefreshing={data.sync_status === "syncing"}
        />
      );
    }

    if (
      effectiveSub.state === "expired" ||
      effectiveSub.state === "suspended" ||
      effectiveSub.state === "office_plan_downgraded" ||
      (effectiveSub.state === "rejected" && isAssistantAccount)
    ) {
      // Preserve existing deactivated message when assistant itself was deactivated while office is active
      if (isAssistantAccount && profile.is_active === false && !effectiveSub.isInheritedFromOffice) {
        return (
          <PendingApprovalPage
            onLogout={handleLogout}
            isAssistant={true}
            stage="deactivated"
            lawyerName={linkedLawyer?.full_name}
            onRefreshStatus={() => data.fetch_and_refresh()}
            isRefreshing={data.sync_status === "syncing"}
          />
        );
      }
      // Show clear subscription block page (covers solo/group expiry, suspension, and assistant inheritance / downgrade)
      if (
        profile.is_approved ||
        effectiveSub.state === "office_plan_downgraded" ||
        effectiveSub.state === "expired"
      ) {
        return (
          <>
            <SubscriptionExpiredPage
              onLogout={handleLogout}
              isAssistant={isAssistantAccount}
              lawyerName={linkedLawyer?.full_name}
              reason={effectiveSub.state}
              userProfile={profile}
              isTrialExpired={resolveSubscriptionPhase(profile) === "trial"}
              rejectionReason={
                isAssistantAccount
                  ? linkedLawyer?.subscription_rejection_reason ||
                    profile.subscription_rejection_reason
                  : profile.subscription_rejection_reason
              }
              onRefreshStatus={() => data.fetch_and_refresh()}
              isRefreshing={data.sync_status === "syncing"}
              onOpenVerifyPhone={() => setIsPhoneVerifyModalOpen(true)}
            />
            <PhoneVerificationModal
              isOpen={isPhoneVerifyModalOpen}
              onClose={() => setIsPhoneVerifyModalOpen(false)}
              profile={profile}
              onVerified={async () => {
                await data.fetch_and_refresh();
              }}
            />
          </>
        );
      }
    }
  }

  const assistantStage = !isAssistantAccount
    ? "admin_review"
    : profile?.is_active === false
      ? "deactivated"
      : !profile?.is_approved
        ? "platform_activation"
        : "lawyer_acceptance";

  if (
    profile &&
    profile.role !== "admin" &&
    (!profile.is_approved ||
      !profile.is_active ||
      (!isAssistantAccount && profile.subscription_status === "pending") ||
      !canAssistantAccessOffice(profile, data.permissions))
  ) {
    return (
      <>
        <PendingApprovalPage
          onLogout={handleLogout}
          isAssistant={isAssistantAccount}
          needsPermissionsOnly={assistantStage === "lawyer_acceptance"}
          stage={assistantStage}
          lawyerName={linkedLawyer?.full_name}
          requestedPackageName={!isAssistantAccount ? requestedPkgLabel : undefined}
          rejectionReason={profile.subscription_rejection_reason}
          mobileVerified={Boolean(profile.mobile_verified)}
          onOpenVerifyPhone={() => setIsPhoneVerifyModalOpen(true)}
          onRefreshStatus={() => data.fetch_and_refresh()}
          isRefreshing={data.sync_status === "syncing"}
        />
        <PhoneVerificationModal
          isOpen={isPhoneVerifyModalOpen}
          onClose={() => setIsPhoneVerifyModalOpen(false)}
          profile={profile}
          onVerified={async () => {
            await data.fetch_and_refresh();
          }}
        />
      </>
    );
  }
  if (
    profile &&
    profile.role !== "admin" &&
    profile.subscription_end_date &&
    is_before_today(profile.subscription_end_date)
  ) {
    return (
      <>
        <SubscriptionExpiredPage
          onLogout={handleLogout}
          isAssistant={isAssistantAccount}
          lawyerName={linkedLawyer?.full_name}
          reason="expired"
          userProfile={profile}
          isTrialExpired={resolveSubscriptionPhase(profile) === "trial"}
          onRefreshStatus={() => data.fetch_and_refresh()}
          isRefreshing={data.sync_status === "syncing"}
          onOpenVerifyPhone={() => setIsPhoneVerifyModalOpen(true)}
        />
        <PhoneVerificationModal
          isOpen={isPhoneVerifyModalOpen}
          onClose={() => setIsPhoneVerifyModalOpen(false)}
          profile={profile}
          onVerified={async () => {
            await data.fetch_and_refresh();
          }}
        />
      </>
    );
  }

  if (currentPage === "guide") {
    return (
      <DataProvider value={data}>
        <UserGuidePage
          isAuthenticated={true}
          permissions={data.permissions}
          onBackToApp={() => handleNavigatePage(lastAppPage)}
          onTrySection={(target) => {
            if (target === "login" || target === "signup") {
              handleNavigatePage(lastAppPage);
            } else {
              handleNavigatePage(target as Page);
            }
          }}
        />
        <NotificationCenter
          appointmentAlerts={data.triggered_alerts}
          realtimeAlerts={data.realtime_alerts}
          userApprovalAlerts={data.user_approval_alerts}
          dismissAppointmentAlert={data.dismiss_alert}
          dismissRealtimeAlert={data.dismiss_realtime_alert}
          dismissUserApprovalAlert={data.dismiss_user_approval_alert}
        />
      </DataProvider>
    );
  }

  return (
    <DataProvider value={data}>
      <div className="flex flex-col h-screen print:h-auto bg-gray-50 print:bg-white">
        <Navbar
          currentPage={currentPage}
          onNavigate={handleNavigatePage}
          onLogout={handleLogout}
          sync_status={data.sync_status}
          last_sync_error={data.last_sync_error}
          is_dirty={data.is_dirty}
          is_online={isOnline}
          on_manual_sync={() => data.manual_sync({ force: true })}
          on_cancel_sync={data.cancel_sync}
          is_sync_paused={data.is_sync_paused}
          on_generate_agenda={handle_generate_agenda}
          userName={userName}
          is_auto_sync_enabled={true}
          permissions={data.permissions}
          sync_log={syncLog}
          on_clear_log={clearSyncLog}
          pending_assistants_count={
            profile &&
            !profile.lawyer_id &&
            profile.role !== "admin" &&
            canLawyerManageAssistants(profile, data.profiles).allowed
              ? (data.profiles || []).filter(
                  (p) =>
                    p.lawyer_id === profile.id &&
                    p.is_approved &&
                    p.is_active !== false &&
                    !isAssistantAcceptedByLawyer(p, p.permissions),
                ).length
              : 0
          }
          is_offline_session={isOfflineSession}
        />
        {isOfflineSession && isOnline && (
          <div className="bg-amber-50 border-b border-amber-200 px-3 py-1.5 text-[11px] sm:text-xs font-semibold text-amber-800 flex items-center justify-center gap-2 text-center no-print">
            <ExclamationTriangleIcon className="w-4 h-4 shrink-0 text-amber-600" />
            <span>
              أنت تعمل حالياً بجلسة محلية — للمزامنة الكاملة والعمليات السحابية يرجى تسجيل الدخول أثناء الاتصال.
            </span>
          </div>
        )}
        {isOnline && pendingQueueCount > 0 && session?.user?.id && (
          <div className="bg-emerald-50 border-b border-emerald-200 px-3 py-1.5 text-[11px] sm:text-xs font-semibold text-emerald-800 flex items-center justify-center gap-3 text-center no-print">
            <span>
              لديك {pendingQueueCount} رسالة واتساب في قائمة الانتظار لم تُرسل بعد.
            </span>
            <button
              type="button"
              onClick={() => {
                const next = popNextPendingWhatsAppAction(session.user.id);
                if (!next) return;
                removeQueuedOfflineAction(next.id);
                setPendingQueueCount(getQueuedOfflineActions(session.user.id).length);
                data.set_whatsapp_share_data({
                  text: String(next.payload?.text || ""),
                  phone: next.payload?.phone ? String(next.payload.phone) : undefined,
                });
              }}
              className="px-2.5 py-0.5 rounded-md bg-emerald-600 text-white hover:bg-emerald-700 transition-colors"
            >
              إرسال الآن
            </button>
          </div>
        )}
        <main className="flex-grow p-3 sm:p-4 overflow-y-auto print:overflow-visible print:p-0 pb-[calc(5.25rem+env(safe-area-inset-bottom))] md:pb-4 print:pb-0">
          {profile && !isAssistantAccount && profile.role !== "admin" && (
            <TrialReminderBanner
              user_profile={profile}
              is_offline={isOfflineSession || !isOnline}
              on_open_verify_phone={() => setIsPhoneVerifyModalOpen(true)}
              on_contact_admin={(msg, phone) => {
                data.set_whatsapp_share_data({ text: msg, phone });
              }}
            />
          )}
          {profile &&
            isAssistantAccount &&
            profile.role !== "admin" &&
            !profile.mobile_verified && (
              <div
                dir="rtl"
                className="mb-3 rounded-xl border border-amber-200 bg-amber-50/90 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 no-print"
              >
                <div className="flex items-center gap-2">
                  <ExclamationTriangleIcon className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>
                    حالة هاتفك: <strong>رقم هاتف غير موثّق</strong>. يرجى تأكيد رقم جوالك عبر رمز واتساب بنفس خطة التحقق المعتمدة.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setIsPhoneVerifyModalOpen(true)}
                  className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold transition-colors shrink-0"
                >
                  توثيق رقم الهاتف
                </button>
              </div>
            )}
          {data.is_data_loading && (
            <div className="p-4 text-center text-gray-500 flex items-center justify-center gap-2">
              <ArrowPathIcon className="w-4 h-4 animate-spin" /> جاري جلب آخر
              التحديثات...
            </div>
          )}
          {currentPage === "home" && (
            <HomePage
              on_open_admin_task_modal={(initialData) => {
                setAdminTaskInitialData(initialData);
                setIsAdminTaskModalOpen(true);
              }}
              show_context_menu={(e, m) =>
                setContextMenu({
                  isOpen: true,
                  position: { x: e.clientX, y: e.clientY },
                  menuItems: m,
                })
              }
              main_view="agenda"
              selected_date={selectedDate}
              set_selected_date={setSelectedDate}
              on_navigate_to_case={handleNavigateToCase}
              initial_appointment_prefill={appointmentPrefill}
              clear_initial_appointment_prefill={() =>
                setAppointmentPrefill(null)
              }
            />
          )}
          {currentPage === "clients" && (
            <ClientsPage
              on_open_admin_task_modal={(initialData) => {
                setAdminTaskInitialData(initialData);
                setIsAdminTaskModalOpen(true);
              }}
              on_open_appointment_modal={(prefill) => {
                if (!data.permissions.can_view_agenda || !data.permissions.can_add_admin_task) {
                  return;
                }
                setAppointmentPrefill(prefill);
                handleNavigatePage("home");
              }}
              show_context_menu={(e, m) =>
                setContextMenu({
                  isOpen: true,
                  position: { x: e.clientX, y: e.clientY },
                  menuItems: m,
                })
              }
              on_create_invoice={() => {}}
              selected_case_id={selectedCaseForView}
              clear_selected_case={() => setSelectedCaseForView(null)}
            />
          )}
          {currentPage === "accounting" && (
            <AccountingPage clear_initial_invoice_data={() => {}} />
          )}
          {currentPage === "settings" && (
            <SettingsPage
              onNavigate={(page) => handleNavigatePage(page as Page)}
              onLogout={handleLogout}
              onOpenVerifyPhone={() => setIsPhoneVerifyModalOpen(true)}
            />
          )}
          {currentPage === "logs" && <ActivityLogsPage />}
          {currentPage === "admin-tasks" && (
            <HomePage
              on_open_admin_task_modal={(initialData) => {
                setAdminTaskInitialData(initialData);
                setIsAdminTaskModalOpen(true);
              }}
              show_context_menu={(e, m) =>
                setContextMenu({
                  isOpen: true,
                  position: { x: e.clientX, y: e.clientY },
                  menuItems: m,
                })
              }
              main_view="admin_tasks"
              selected_date={selectedDate}
              set_selected_date={setSelectedDate}
            />
          )}
        </main>
        <AdminTaskModal
          isOpen={isAdminTaskModalOpen}
          onClose={() => setIsAdminTaskModalOpen(false)}
          initialData={adminTaskInitialData}
          onSubmit={(taskData) => {
            if (taskData.id) {
              data.set_admin_tasks((prev: any[]) =>
                prev.map((t) =>
                  t.id === taskData.id
                    ? {
                        ...t,
                        ...taskData,
                        user_id: data.effective_user_id,
                        updated_at: new Date().toISOString(),
                      }
                    : t,
                ),
              );
              // Sync with CaseTask if case_id exists and user has case/client access
              if ((taskData as any).case_id && data.permissions.can_view_cases && data.permissions.can_view_clients) {
                data.set_clients((prev: any[]) => prev.map(client => ({
                    ...client,
                    cases: client.cases.map((c: any) => c.id === (taskData as any).case_id ? {
                        ...c,
                        tasks: c.tasks.map((t: any) => t.id === taskData.id ? { ...t, ...taskData } : t)
                    } : c)
                })));
              }
            } else {
              const newTaskId = `task-${Date.now()}`;
              const newTaskObj = {
                ...taskData,
                id: newTaskId,
                completed: false,
                user_id: data.effective_user_id,
                updated_at: new Date().toISOString(),
              };
              data.set_admin_tasks((prev: any[]) => [
                ...prev,
                newTaskObj,
              ]);

              if ((taskData as any).is_voice_task && (taskData as any).audio_url) {
                try {
                  const recipientIds = data.profiles ? data.profiles.map((p: any) => p.id) : [];
                  fetch((taskData as any).audio_url)
                    .then((r) => r.blob())
                    .then((blob) => {
                      if (data.addVoiceTask) {
                        data.addVoiceTask(blob, taskData.task || "مهمة صوتية", recipientIds).catch((err: any) => {
                          console.warn("Notice: Cloud voice task upload:", err);
                        });
                      }
                    })
                    .catch((e) => console.warn("Notice: Audio blob conversion:", e));
                } catch (e) {
                  console.warn("Notice: Audio dispatch:", e);
                }
              }

              if ((taskData as any).case_id && data.permissions.can_view_cases && data.permissions.can_view_clients) {
                data.set_clients((prev: any[]) =>
                  prev.map((client) => ({
                    ...client,
                    cases: client.cases.map((c: any) =>
                      c.id === (taskData as any).case_id
                        ? {
                            ...c,
                            tasks: [
                              ...(c.tasks || []),
                              {
                                id: newTaskId,
                                task: taskData.task,
                                due_date: taskData.due_date,
                                completed: false,
                                importance: taskData.importance,
                                assignee: taskData.assignee,
                                image_url: taskData.image_url,
                                updated_at: newTaskObj.updated_at,
                              },
                            ],
                          }
                        : c,
                    ),
                  })),
                );
              }
            }
            setIsAdminTaskModalOpen(false);
          }}
          assistants={data.assistants.map((a) =>
            typeof a === "string" ? a : a.name,
          )}
          restrictedAssigneeName={
            data.visibility_state?.isManagerRestricted
              ? data.current_user_profile?.full_name
              : undefined
          }
        />
        <ContextMenu
          isOpen={contextMenu.isOpen}
          position={contextMenu.position}
          menuItems={contextMenu.menuItems}
          onClose={() => setContextMenu({ ...contextMenu, isOpen: false })}
        />
        <NotificationCenter
          appointmentAlerts={data.triggered_alerts}
          realtimeAlerts={data.realtime_alerts}
          userApprovalAlerts={data.user_approval_alerts}
          dismissAppointmentAlert={data.dismiss_alert}
          dismissRealtimeAlert={data.dismiss_realtime_alert}
          dismissUserApprovalAlert={data.dismiss_user_approval_alert}
        />

        <BottomNav
          currentPage={currentPage}
          onNavigate={handleNavigatePage}
          permissions={data.permissions}
        />
        {data.whatsapp_share_data && (
          <WhatsAppChooserModal
            text={data.whatsapp_share_data.text}
            phone={data.whatsapp_share_data.phone}
            onClose={() => data.set_whatsapp_share_data(null)}
            userId={session?.user?.id}
            isOnline={isOnline}
          />
        )}
        {session?.user?.id && (
          <LegalConsentGateModal
            userId={session.user.id}
            userRole={profile?.role}
            userName={profile?.full_name || userName}
            userMobile={profile?.mobile_number}
            onLogout={handleLogout}
          />
        )}
        <PhoneVerificationModal
          isOpen={isPhoneVerifyModalOpen}
          onClose={() => setIsPhoneVerifyModalOpen(false)}
          profile={profile}
          onVerified={async () => {
            await data.fetch_and_refresh();
          }}
          onOpenWhatsApp={(text, phone) => {
            data.set_whatsapp_share_data({ text, phone });
          }}
        />
      </div>
    </DataProvider>
  );
};

export default App;
