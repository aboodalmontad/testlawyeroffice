import * as React from "react";
import {
  ArrowPathIcon,
  NoSymbolIcon,
  CheckCircleIcon,
  ExclamationCircleIcon,
  ListBulletIcon,
  WifiSlashIcon,
} from "./icons";
import { SyncStatus, SyncLogEntry } from "../hooks/useSync";
import SyncLogModal from "./SyncLogModal";

interface SyncStatusIndicatorProps {
  status: SyncStatus;
  last_error: string | null;
  is_dirty: boolean;
  is_online: boolean;
  on_manual_sync: () => void;
  on_cancel_sync?: () => void;
  is_sync_paused?: boolean;
  is_auto_sync_enabled: boolean;
  className?: string;
  sync_log?: SyncLogEntry[];
  on_clear_log?: () => void;
  is_offline_session?: boolean;
}

const SyncStatusIndicator: React.FC<SyncStatusIndicatorProps> = ({
  status,
  last_error,
  is_dirty,
  is_online,
  on_manual_sync,
  on_cancel_sync,
  is_sync_paused = false,
  is_auto_sync_enabled,
  className = "",
  sync_log = [],
  on_clear_log = () => {},
  is_offline_session = false,
}) => {
  const [isLogOpen, setIsLogOpen] = React.useState(false);
  const [isManualSyncing, setIsManualSyncing] = React.useState(false);

  React.useEffect(() => {
    if (status !== "syncing") {
      const timer = setTimeout(() => {
        setIsManualSyncing(false);
      }, 500);
      return () => clearTimeout(timer);
    }
  }, [status]);

  const isSyncingNow = status === "syncing" || isManualSyncing;

  const handleManualSyncClick = () => {
    if (isSyncingNow) {
      setIsManualSyncing(false);
      on_cancel_sync?.();
      return;
    }
    setIsManualSyncing(true);
    on_manual_sync();
  };

  let displayStatus;
  if (!is_online) {
    displayStatus = {
      icon: (
        <span className="relative inline-flex items-center justify-center">
          <WifiSlashIcon className="w-5 h-5 text-red-500 stroke-2" />
          {is_dirty && (
            <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-amber-500 ring-2 ring-white" />
          )}
        </span>
      ),
      text: "",
      className: "text-red-600 font-bold",
      title: is_dirty
        ? "غير متصل بالإنترنت. لديك تغييرات محفوظة محلياً بانتظار المزامنة التلقائية عند عودة الشبكة."
        : "غير متصل بالإنترنت. يمكنك متابعة العمل محلياً وسيتم الحفظ والمزامنة تلقائياً عند عودة الشبكة.",
    };
  } else if (isSyncingNow) {
    displayStatus = {
      icon: <ArrowPathIcon className="w-5 h-5 text-blue-500 animate-spin" />,
      text: "جارٍ المزامنة...",
      className: "text-blue-600 font-medium",
      title: on_cancel_sync
        ? "جارٍ مزامنة بياناتك مع السحابة — اضغط لإيقاف المزامنة."
        : "جارٍ مزامنة بياناتك مع السحابة...",
    };
  } else if (is_sync_paused) {
    displayStatus = {
      icon: <NoSymbolIcon className="w-5 h-5 text-amber-600" />,
      text: "تم إيقاف المزامنة",
      className: "text-amber-600 font-medium",
      title: is_dirty
        ? "تم إيقاف المزامنة. التغييرات محفوظة محلياً، اضغط لاستئناف المزامنة."
        : "تم إيقاف المزامنة. اضغط لاستئناف المزامنة.",
    };
  } else if (status === "error") {
    displayStatus = {
      icon: <ExclamationCircleIcon className="w-5 h-5 text-red-500" />,
      text: "يوجد خطأ في المزامنة",
      className: "text-red-600 font-medium",
      title: `يوجد خطأ في المزامنة: ${last_error || "تعذر الاتصال بالخادم."} — اضغط لإعادة المحاولة.`,
    };
  } else if (status === "unconfigured" || status === "uninitialized") {
    displayStatus = {
      icon: <ExclamationCircleIcon className="w-5 h-5 text-red-500" />,
      text: "الإعداد مطلوب",
      className: "text-red-500",
      title: "قاعدة البيانات غير مهيأة.",
    };
  } else if (status === "loading") {
    displayStatus = {
      icon: <ArrowPathIcon className="w-5 h-5 text-gray-500 animate-spin" />,
      text: "جاري التحميل...",
      className: "text-gray-500",
      title: "جاري تحميل البيانات...",
    };
  } else if (is_dirty) {
    displayStatus = {
      icon: <ArrowPathIcon className="w-5 h-5 text-amber-600" />,
      text: is_auto_sync_enabled ? "تغييرات بانتظار المزامنة" : "مزامنة يدوية مطلوبة",
      className: "text-amber-600 font-medium",
      title: is_auto_sync_enabled
        ? "لديك تغييرات محلية بانتظار المزامنة التلقائية — اضغط للمزامنة الآن."
        : "المزامنة التلقائية متوقفة. اضغط للمزامنة الآن.",
    };
  } else {
    displayStatus = {
      icon: <CheckCircleIcon className="w-5 h-5 text-green-500" />,
      text: is_offline_session ? "تمت المزامنة (جلسة محلية)" : "تمت المزامنة",
      className: "text-green-600",
      title: is_offline_session
        ? "البيانات المحلية محدثة. أنت تعمل حالياً بجلسة محلية."
        : "جميع بياناتك محدثة ومتزامنة.",
    };
  }

  const canSyncManually = is_online || (isSyncingNow && Boolean(on_cancel_sync));

  return (
    <div className="flex items-center gap-1">
      <button
        onClick={canSyncManually ? handleManualSyncClick : undefined}
        disabled={!canSyncManually}
        className={`flex items-center gap-2 text-sm font-semibold p-2 rounded-lg ${canSyncManually ? "cursor-pointer hover:bg-gray-100" : "cursor-default"} ${className}`}
        title={displayStatus.title}
        aria-label={displayStatus.title}
      >
        {displayStatus.icon}
        {displayStatus.text && (
          <span className={`${displayStatus.className} hidden sm:inline`}>
            {displayStatus.text}
          </span>
        )}
      </button>

      {sync_log.length > 0 && (
        <button
          onClick={() => setIsLogOpen(true)}
          className="p-2 text-gray-500 hover:bg-gray-100 rounded-lg transition-colors"
          title="عرض سجل المزامنة"
        >
          <ListBulletIcon className="w-5 h-5" />
        </button>
      )}

      <SyncLogModal
        isOpen={isLogOpen}
        onClose={() => setIsLogOpen(false)}
        logs={sync_log}
        onClear={on_clear_log}
      />
    </div>
  );
};

export default SyncStatusIndicator;
