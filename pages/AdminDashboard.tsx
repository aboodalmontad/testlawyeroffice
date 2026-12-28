import * as React from "react";
import Logo from "../components/Logo";
import AdminPage from "./AdminPage";
import {
  PowerIcon,
  UserGroupIcon,
  ChartPieIcon,
  Bars3Icon,
  XMarkIcon,
  CurrencyDollarIcon,
  Cog6ToothIcon,
  ArrowPathIcon,
  ListBulletIcon,
  DatabaseIcon,
  WifiSlashIcon,
} from "../components/icons";
import { useData } from "../context/DataContext";
import AdminAnalyticsPage from "./AdminAnalyticsPage";
import SiteFinancesPage from "./SiteFinancesPage";
import AdminSettingsPage from "./AdminSettingsPage";
import AdminActivityLogsPage from "./AdminActivityLogsPage";
import FullOfficeBackupPanel from "../components/FullOfficeBackupPanel";
import { useOnlineStatus } from "../hooks/useOnlineStatus";
import { useFeedback } from "../context/FeedbackContext";

interface AdminDashboardProps {
  on_logout: () => void;
  on_open_config: () => void;
}

type AdminView =
  | "analytics"
  | "users"
  | "activity_logs"
  | "finances"
  | "backup"
  | "settings";

const NavLink: React.FC<{
  label: string;
  icon: React.ReactNode;
  is_active: boolean;
  on_click: () => void;
  badge_count?: number;
}> = ({ label, icon, is_active, on_click, badge_count }) => (
  <button
    onClick={on_click}
    className={`w-full flex items-center justify-between gap-3 px-4 py-3 rounded-lg text-right transition-colors ${
      is_active ? "bg-blue-600 text-white" : "text-gray-700 hover:bg-gray-200"
    }`}
  >
    <div className="flex items-center gap-3">
      {icon}
      <span className="font-semibold">{label}</span>
    </div>
    {Boolean(badge_count && badge_count > 0) && (
      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-red-500 text-xs font-bold text-white animate-pulse">
        {badge_count}
      </span>
    )}
  </button>
);

const AdminDashboard: React.FC<AdminDashboardProps> = ({
  on_logout,
  on_open_config,
}) => {
  const {
    profiles,
    is_data_loading: loading,
    is_update_available,
    manual_sync,
    cancel_sync,
    sync_status,
  } = useData();
  const { showFeedback, confirm } = useFeedback();
  const [view, set_view] = React.useState<AdminView>("users");
  const [is_mobile_menu_open, set_is_mobile_menu_open] = React.useState(false);
  const [is_syncing, set_is_syncing] = React.useState(false);
  const is_online = useOnlineStatus();

  const isSyncActive = is_syncing || sync_status === "syncing";

  const handle_admin_sync = async () => {
    if (isSyncActive) {
      cancel_sync();
      set_is_syncing(false);
      showFeedback("تم إيقاف المزامنة.", "warning");
      return;
    }
    if (!is_online) {
      return;
    }
    set_is_syncing(true);
    try {
      showFeedback("جاري مزامنة وتحديث كافة بيانات لوحة التحكم من السحابة...", "info");
      const result = await manual_sync({ force: true });
      if (result === "completed") {
        showFeedback("تمت مزامنة وتحديث جميع بيانات لوحة التحكم بنجاح.", "success");
      }
    } catch (error: any) {
      console.error("Admin sync failed:", error);
      showFeedback(`فشلت المزامنة: ${error?.message || "تعذر إكمال العملية"}`, "error");
    } finally {
      set_is_syncing(false);
    }
  };

  const pending_users_count = React.useMemo(() => {
    return profiles.filter(
      (p) => p.role !== "admin" && !p.is_approved && p.is_active !== false,
    ).length;
  }, [profiles]);

  const handle_hard_refresh = () => {
    confirm({
      title: "تحديث النظام",
      message:
        "هل تريد مسح الذاكرة المؤقتة وتحديث النظام؟ سيتم إعادة تحميل الصفحة.",
      confirmText: "تحديث ومسح الكاش",
      cancelText: "إلغاء",
      variant: "danger",
      onConfirm: async () => {
        try {
          if ("serviceWorker" in navigator) {
            const registrations =
              await navigator.serviceWorker.getRegistrations();
            for (let registration of registrations) {
              await registration.unregister();
            }
          }
          if ("caches" in window) {
            const cacheNames = await caches.keys();
            for (let name of cacheNames) {
              await caches.delete(name);
            }
          }
          localStorage.setItem("app_version", "13-12-2026");
          window.location.reload();
        } catch (error) {
          console.error("Error clearing cache:", error);
          window.location.reload();
        }
      },
    });
  };

  // Automatically unlock audio and vibration on component mount.
  React.useEffect(() => {
    const unlock_audio_and_vibration = () => {
      const silent_audio = new Audio(
        "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=",
      );
      const try_vibrate = () => {
        if ("vibrate" in navigator && typeof navigator.vibrate === "function") {
          navigator.vibrate(0);
        }
      };
      const attempt_play = () => silent_audio.play();
      attempt_play()
        .then(() => {
          try_vibrate();
        })
        .catch(() => {
          const enable_on_interaction = () => {
            attempt_play().catch(() => {});
            try_vibrate();
          };
          window.addEventListener("click", enable_on_interaction, {
            once: true,
          });
          window.addEventListener("touchend", enable_on_interaction, {
            once: true,
          });
        });
    };
    unlock_audio_and_vibration();
  }, []);

  const render_view = () => {
    switch (view) {
      case "analytics":
        return <AdminAnalyticsPage />;
      case "users":
        return <AdminPage />;
      case "activity_logs":
        return <AdminActivityLogsPage />;
      case "finances":
        return <SiteFinancesPage />;
      case "backup":
        return <FullOfficeBackupPanel />;
      case "settings":
        return <AdminSettingsPage on_open_config={on_open_config} />;
      default:
        return <AdminPage />;
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center items-center h-screen">
        جاري تحميل...
      </div>
    );
  }

  const nav_items = [
    {
      id: "users",
      label: "المستخدمين",
      icon: <UserGroupIcon className="w-5 h-5" />,
      badge: pending_users_count,
    },
    {
      id: "activity_logs",
      label: "سجل النشاطات",
      icon: <ListBulletIcon className="w-5 h-5" />,
    },
    {
      id: "analytics",
      label: "التحليلات",
      icon: <ChartPieIcon className="w-5 h-5" />,
    },
    {
      id: "finances",
      label: "المالية",
      icon: <CurrencyDollarIcon className="w-5 h-5" />,
    },
    {
      id: "backup",
      label: "النسخ الاحتياطي والاستعادة",
      icon: <DatabaseIcon className="w-5 h-5" />,
    },
    {
      id: "settings",
      label: "الإعدادات",
      icon: <Cog6ToothIcon className="w-5 h-5" />,
    },
  ];

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col" dir="rtl">
      {/* Fixed Top Navigation */}
      <header className="sticky top-0 z-50 bg-white border-b border-slate-200 shadow-sm no-print">
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6">
          <div className="flex justify-between items-center h-16">
            {/* Logo & Title */}
            <div className="flex items-center gap-3">
              <Logo size="sm" className="h-9 w-9" />
              <span className="font-bold text-slate-800 hidden md:block">
                لوحة الإدارة - مكتب المحامي
              </span>
            </div>

            {/* Desktop Navigation */}
            <nav className="hidden md:flex items-center gap-1">
              {nav_items.map((item) => (
                <button
                  key={item.id}
                  onClick={() => set_view(item.id as AdminView)}
                  className={`flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-bold transition-all relative ${
                    view === item.id
                      ? "bg-blue-50 text-blue-600"
                      : "text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                  {Boolean(item.badge && item.badge > 0) && (
                    <span className="absolute -top-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-red-500 text-[10px] font-bold text-white">
                      {item.badge}
                    </span>
                  )}
                </button>
              ))}
            </nav>

            {/* User Actions */}
            <div className="flex items-center gap-2">
              <button
                onClick={handle_admin_sync}
                disabled={!is_online && !isSyncActive}
                className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white rounded-lg sm:rounded-full shadow-sm transition-all active:scale-95 disabled:opacity-90 ${
                  !is_online && !isSyncActive
                    ? "bg-red-500 cursor-default"
                    : "bg-emerald-600 hover:bg-emerald-700"
                }`}
                title={
                  !is_online && !isSyncActive
                    ? "غير متصل بالإنترنت"
                    : isSyncActive
                      ? "اضغط لإيقاف المزامنة"
                      : "مزامنة وتحديث كافة بيانات لوحة التحكم من السحابة"
                }
                aria-label={
                  !is_online && !isSyncActive
                    ? "غير متصل بالإنترنت"
                    : isSyncActive
                      ? "إيقاف المزامنة"
                      : "مزامنة البيانات"
                }
              >
                {!is_online && !isSyncActive ? (
                  <WifiSlashIcon className="w-4 h-4 text-white" />
                ) : (
                  <>
                    <ArrowPathIcon
                      className={`w-3.5 h-3.5 ${isSyncActive ? "animate-spin" : ""}`}
                    />
                    <span className="hidden sm:inline">
                      {isSyncActive ? "جاري المزامنة..." : "مزامنة البيانات"}
                    </span>
                    <span className="sm:hidden">
                      {isSyncActive ? "مزامنة..." : "مزامنة"}
                    </span>
                  </>
                )}
              </button>
              {is_update_available && (
                <button
                  onClick={handle_hard_refresh}
                  className="hidden sm:flex items-center gap-2 px-3 py-1.5 text-[10px] font-black text-white bg-blue-600 hover:bg-blue-700 rounded-full shadow-sm transition-all active:scale-95 animate-pulse"
                  title="تحديث النظام ومسح الكاش"
                >
                  <ArrowPathIcon className="w-3 h-3" />
                  تحديث (13-12-2026)
                </button>
              )}
              {is_online && (
                <div className="hidden sm:flex items-center gap-2 px-3 py-1 rounded-full border text-xs font-bold bg-green-50 text-green-700 border-green-100">
                  <div className="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse"></div>
                  متصل
                </div>
              )}
              <button
                onClick={on_logout}
                className="p-2 text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                title="تسجيل الخروج"
              >
                <PowerIcon className="w-5 h-5" />
              </button>

              {/* Mobile Menu Toggle */}
              <button
                onClick={() => set_is_mobile_menu_open(!is_mobile_menu_open)}
                className="md:hidden p-2 text-slate-600 hover:bg-slate-100 rounded-lg"
              >
                {is_mobile_menu_open ? (
                  <XMarkIcon className="w-6 h-6" />
                ) : (
                  <Bars3Icon className="w-6 h-6" />
                )}
              </button>
            </div>
          </div>
        </div>

        {/* Mobile Navigation Dropdown */}
        {is_mobile_menu_open && (
          <div className="md:hidden bg-white border-t border-slate-100 p-2 space-y-2 shadow-lg animate-in slide-in-from-top-2 duration-200">
            <button
              onClick={() => {
                handle_admin_sync();
                set_is_mobile_menu_open(false);
              }}
              disabled={isSyncActive || !is_online}
              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-sm font-bold shadow-sm transition-colors disabled:opacity-50"
            >
              <ArrowPathIcon
                className={`w-4 h-4 ${isSyncActive ? "animate-spin" : ""}`}
              />
              <span>
                {isSyncActive
                  ? "جاري المزامنة والتحديث..."
                  : "مزامنة وتحديث كافة بيانات لوحة التحكم"}
              </span>
            </button>
            <div className="border-t border-slate-100 my-1"></div>
            {nav_items.map((item) => (
              <button
                key={item.id}
                onClick={() => {
                  set_view(item.id as AdminView);
                  set_is_mobile_menu_open(false);
                }}
                className={`w-full flex items-center justify-between gap-3 px-4 py-3 rounded-lg text-right transition-colors ${
                  view === item.id
                    ? "bg-blue-600 text-white"
                    : "text-gray-700 hover:bg-gray-100"
                }`}
              >
                <div className="flex items-center gap-3">
                  {item.icon}
                  <span className="font-bold">{item.label}</span>
                </div>
                {Boolean(item.badge && item.badge > 0) && (
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-red-500 text-[10px] font-bold text-white">
                    {item.badge}
                  </span>
                )}
              </button>
            ))}
          </div>
        )}
      </header>

      {/* Main Content Area */}
      <main className="flex-grow p-4 md:p-6 lg:p-10 max-w-[1600px] mx-auto w-full">
        <div className="mb-6">
          <h1 className="text-2xl font-bold text-slate-800">
            {view === "users" && "إدارة المستخدمين"}
            {view === "analytics" && "التحليلات والإحصائيات"}
            {view === "finances" && "المحاسبة المالية"}
            {view === "backup" && "النسخ الاحتياطي والاستعادة"}
            {view === "settings" && "إعدادات الإدارة"}
          </h1>
        </div>
        <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
          {render_view()}
        </div>
      </main>

      {/* Footer / Info */}
      <footer className="bg-white border-t border-slate-200 py-3 px-6 text-center no-print">
        <p className="text-[10px] text-slate-400 font-medium">
          نظام إدارة المحاماة - الإصدار: 26-12-2026
        </p>
      </footer>
    </div>
  );
};

export default AdminDashboard;
