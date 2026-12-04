import * as React from "react";
import DatePicker from "./DatePicker";
import { Session, Stage } from "../types";
import {
  format_date,
  is_before_today,
  is_today,
  is_weekend,
  get_public_holiday,
  parse_input_date_string,
  safe_revive_date,
} from "../utils/dateUtils";
import {
  PencilIcon,
  TrashIcon,
  ScaleIcon,
  GavelIcon,
  PauseCircleIcon,
  PlayCircleIcon,
  FolderOpenIcon,
} from "./icons";
import { useFeedback } from "../context/FeedbackContext";

interface SessionsTableProps {
  sessions: Session[];
  onPostpone?: (sessionId: string, newDate: Date, reason: string) => void;
  onEdit?: (session: Session) => void;
  onDelete?: (sessionId: string) => void;
  onDecide?: (session: Session) => void;
  showSessionDate?: boolean;
  onUpdate?: (sessionId: string, updatedFields: Partial<Session>) => void;
  assistants?: string[];
  allowPostponingPastSessions?: boolean;
  stage?: Stage;
  onContextMenu?: (event: React.MouseEvent, session: Session) => void;
  onToggleCaseHold?: (session: Session) => void;
  onNavigateToCase?: (session: Session) => void;
}

const SessionsTable: React.FC<SessionsTableProps> = ({
  sessions,
  onPostpone,
  onEdit,
  onDelete,
  onDecide,
  showSessionDate = false,
  onUpdate,
  assistants,
  allowPostponingPastSessions = false,
  stage,
  onContextMenu,
  onToggleCaseHold,
  onNavigateToCase,
}) => {
  const { confirm } = useFeedback();
  const [postponeData, setPostponeData] = React.useState<
    Record<string, { date: string; reason: string }>
  >({});
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const longPressTimer = React.useRef<number | null>(null);

  const handleTouchStart = (e: React.TouchEvent, session: Session) => {
    if (!onContextMenu) return;
    longPressTimer.current = window.setTimeout(() => {
      const touch = e.touches[0];
      const mockEvent = {
        preventDefault: () => e.preventDefault(),
        clientX: touch.clientX,
        clientY: touch.clientY,
      };
      onContextMenu(mockEvent as any, session);
    }, 500);
  };

  const handleTouchEnd = () => {
    if (longPressTimer.current !== null) {
      window.clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  };

  const handleDeleteClick = (session: Session) => {
    if (!onDelete) return;
    confirm({
      title: "تأكيد حذف الجلسة",
      message: `هل أنت متأكد من حذف الجلسة الخاصة بالمحكمة "${session.court || "غير محدد"}" برقم أساس "${session.case_number || "بدون"}" وتاريخ ${format_date(session.date)}؟\nهذا الإجراء لا يمكن التراجع عنه.`,
      confirmText: "نعم، قم بالحذف",
      cancelText: "إلغاء",
      variant: "danger",
      onConfirm: () => {
        onDelete(session.id);
      },
    });
  };

  const handleInputChange = (
    sessionId: string,
    field: "date" | "reason",
    value: string,
  ) => {
    setPostponeData((prev) => ({
      ...prev,
      [sessionId]: {
        ...(prev[sessionId] || { date: "", reason: "" }),
        [field]: value,
      },
    }));
    if (errors[sessionId]) {
      setErrors((prev) => {
        const newErrors = { ...prev };
        delete newErrors[sessionId];
        return newErrors;
      });
    }
  };

  const handlePostponeClick = (sessionId: string) => {
    if (!onPostpone) return;

    const data = postponeData[sessionId];
    const session = sessions.find((s) => s.id === sessionId);

    if (!session) {
      console.error("Could not find session to postpone");
      return;
    }

    if (data && data.date && data.reason) {
      const newDate = parse_input_date_string(data.date);

      if (!newDate) {
        setErrors((prev) => ({
          ...prev,
          [sessionId]: "التاريخ المحدد غير صالح.",
        }));
        return;
      }

      const newDateStart = new Date(
        newDate.getFullYear(),
        newDate.getMonth(),
        newDate.getDate(),
      );
      const sessionDate = safe_revive_date(session.date);
      const sessionDateStart = new Date(
        sessionDate.getFullYear(),
        sessionDate.getMonth(),
        sessionDate.getDate(),
      );

      if (newDateStart <= sessionDateStart) {
        setErrors((prev) => ({
          ...prev,
          [sessionId]:
            "تاريخ الجلسة القادمة يجب أن يكون بعد تاريخ الجلسة الحالية.",
        }));
        return;
      }

      const holidayName = get_public_holiday(newDate);
      const isWknd = is_weekend(newDate);

      const performPostpone = () => {
        setErrors((prev) => {
          const newErrors = { ...prev };
          delete newErrors[sessionId];
          return newErrors;
        });

        onPostpone(sessionId, newDate, data.reason);
        setPostponeData((prev) => {
          const newState = { ...prev };
          delete newState[sessionId];
          return newState;
        });
      };

      if (holidayName || isWknd) {
        let warningMessage = `تنبيه: التاريخ الذي اخترته هو يوم عطلة`;
        if (holidayName) {
          warningMessage += ` (${holidayName}).`;
        } else if (isWknd) {
          const dayName = new Intl.DateTimeFormat("ar-SY", {
            weekday: "long",
          }).format(newDate);
          warningMessage += ` (${dayName}).`;
        }
        warningMessage += `\nهل أنت متأكد من ترحيل الجلسة إلى هذا اليوم؟`;

        confirm({
          title: "تنبيه عطلة",
          message: warningMessage,
          confirmText: "نعم، ترحيل",
          cancelText: "إلغاء",
          onConfirm: performPostpone,
        });
      } else {
        performPostpone();
      }
    } else {
      setErrors((prev) => ({
        ...prev,
        [sessionId]: "يرجى إدخال تاريخ وسبب التأجيل.",
      }));
    }
  };

  if (sessions.length === 0) {
    return (
      <p className="p-4 text-gray-500 text-center">لا توجد جلسات لعرضها.</p>
    );
  }

  const renderStatusBadges = (
    s: Session,
    flags: {
      isCaseOnHold: boolean;
      isStageDecided: boolean;
      isEffectivelyPostponed: boolean;
      isOverdue: boolean;
      isUpcoming: boolean;
      isTodaySession: boolean;
    },
  ) => (
    <div className="flex flex-wrap gap-1">
      {flags.isCaseOnHold && (
        <span className="px-1.5 py-0.5 bg-amber-100 text-amber-800 border border-amber-300 text-[10px] rounded-md font-bold">
          غير متابعة (موقوفة)
        </span>
      )}
      {flags.isStageDecided && (
        <span className="px-1.5 py-0.5 bg-gray-100 text-gray-700 text-[10px] rounded-md font-bold border border-gray-300">
          حسمت
        </span>
      )}
      {flags.isEffectivelyPostponed && (
        <span className="px-1.5 py-0.5 bg-emerald-100 text-emerald-800 text-[10px] rounded-md font-bold border border-emerald-300">
          مرحلة (مؤجلة)
        </span>
      )}
      {flags.isOverdue && (
        <span className="px-1.5 py-0.5 bg-red-100 text-red-700 text-[10px] rounded-md font-bold">
          غير مرحلة
        </span>
      )}
      {flags.isUpcoming && (
        <span className="px-1.5 py-0.5 bg-blue-100 text-blue-700 text-[10px] rounded-md font-bold">
          جلسة قادمة
        </span>
      )}
      {flags.isTodaySession && (
        <span className="px-1.5 py-0.5 bg-orange-100 text-orange-800 border border-orange-300 text-[10px] rounded-md font-bold">
          جلسة اليوم
        </span>
      )}
    </div>
  );

  return (
    <>
      {/* Mobile Card View */}
      <div className="md:hidden print:hidden space-y-3 p-2.5 sm:p-3">
        {sessions.map((s) => {
          const isCaseOnHold = (s as any).case_status === "on_hold";
          const isStageDecided = stage
            ? !!stage.decision_date
            : !!s.stage_decision_date;
          const isEffectivelyPostponed =
            s.is_postponed || !!s.next_session_date;
          const isOverdue =
            is_before_today(s.date) &&
            !isEffectivelyPostponed &&
            !isStageDecided &&
            !isCaseOnHold;
          const isUpcoming =
            !is_before_today(s.date) &&
            !is_today(s.date) &&
            !isEffectivelyPostponed &&
            !isStageDecided &&
            !isCaseOnHold;
          const isTodaySession =
            is_today(s.date) &&
            !isEffectivelyPostponed &&
            !isStageDecided &&
            !isCaseOnHold;

          const showPostponeFields =
            !!onPostpone &&
            !isEffectivelyPostponed &&
            !isStageDecided &&
            !isCaseOnHold &&
            (!is_before_today(s.date) || allowPostponingPastSessions);

          return (
            <div
              key={s.id}
              onContextMenu={(e) => onContextMenu && onContextMenu(e, s)}
              onTouchStart={(e) => handleTouchStart(e, s)}
              onTouchEnd={handleTouchEnd}
              onTouchMove={handleTouchEnd}
              className={`rounded-xl border p-3.5 shadow-xs space-y-3 transition-colors ${
                isCaseOnHold
                  ? "bg-amber-50/40 border-amber-200"
                  : isOverdue
                    ? "bg-red-50/50 border-red-200"
                    : isTodaySession
                      ? "bg-orange-50/60 border-orange-200"
                      : "bg-white border-gray-200"
              }`}
            >
              {/* Card Header */}
              <div className="flex items-start justify-between gap-2">
                <div className="space-y-1 min-w-0">
                  <div className="font-bold text-sm text-gray-900 leading-snug">
                    {s.court || "غير محدد"}
                  </div>
                  {renderStatusBadges(s, {
                    isCaseOnHold,
                    isStageDecided,
                    isEffectivelyPostponed,
                    isOverdue,
                    isUpcoming,
                    isTodaySession,
                  })}
                </div>
                <div className="text-left shrink-0 space-y-1">
                  <div
                    className={`text-xs font-bold px-2 py-0.5 rounded-md inline-block tabular-nums ${
                      isEffectivelyPostponed
                        ? "text-emerald-700 bg-emerald-50 border border-emerald-200"
                        : "text-gray-700 bg-gray-100"
                    }`}
                  >
                    أساس: {s.case_number || "-"}
                  </div>
                  {showSessionDate && (
                    <div className="text-[11px] font-semibold text-gray-600 tabular-nums">
                      {format_date(s.date)}
                    </div>
                  )}
                </div>
              </div>

              {/* Card Body Details */}
              <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs text-gray-700 bg-gray-50/80 rounded-lg p-2.5 border border-gray-100">
                <div className="min-w-0">
                  <span className="text-gray-500">الموكل: </span>
                  <span className="font-semibold text-gray-900">{s.client_name}</span>
                </div>
                <div className="min-w-0">
                  <span className="text-gray-500">الخصم: </span>
                  <span className="font-semibold text-gray-900">{s.opponent_name}</span>
                </div>
                {s.assignee && (
                  <div className="col-span-2">
                    <span className="text-gray-500">المكلف بالحضور: </span>
                    <span className="font-semibold text-gray-800">{s.assignee}</span>
                  </div>
                )}
                <div className="col-span-2">
                  <span className="text-gray-500">سبب التأجيل: </span>
                  <span className="text-gray-800">{s.postponement_reason || "لا يوجد"}</span>
                </div>
              </div>

              {/* Postponement Controls or Next Session Summary */}
              {showPostponeFields ? (
                <div
                  className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 space-y-2 no-print"
                  onTouchStart={(e) => e.stopPropagation()}
                >
                  <div className="text-[11px] font-bold text-slate-700">
                    ترحيل الجلسة
                  </div>
                  <div className="grid grid-cols-1 gap-2">
                    <DatePicker
                      value={postponeData[s.id]?.date || ""}
                      onChange={(date) =>
                        handleInputChange(s.id, "date", date)
                      }
                      aria-label="تاريخ الجلسة القادمة"
                      className={
                        errors[s.id]
                          ? "border-red-500 focus:ring-red-500"
                          : ""
                      }
                    />
                    <input
                      type="text"
                      placeholder="سبب التأجيل القادم..."
                      className={`p-2.5 text-sm border rounded-lg w-full bg-white focus:outline-none focus:ring-2 ${errors[s.id] ? "border-red-500 focus:ring-red-500" : "focus:ring-blue-500"}`}
                      value={postponeData[s.id]?.reason || ""}
                      onChange={(e) =>
                        handleInputChange(s.id, "reason", e.target.value)
                      }
                      aria-label="سبب التأجيل القادم"
                    />
                  </div>
                  {errors[s.id] && (
                    <p className="text-red-600 text-xs">{errors[s.id]}</p>
                  )}
                  <button
                    onClick={() => handlePostponeClick(s.id)}
                    className="w-full min-h-[44px] px-3 py-2 bg-blue-600 text-white text-sm font-bold rounded-lg hover:bg-blue-700 transition-colors disabled:bg-gray-300"
                    disabled={
                      !postponeData[s.id]?.date ||
                      !postponeData[s.id]?.reason
                    }
                  >
                    ترحيل الجلسة
                  </button>
                </div>
              ) : (
                (isCaseOnHold || s.next_session_date) && (
                  <div className="text-xs rounded-lg p-2.5 bg-gray-50 border border-gray-200 space-y-1 no-print">
                    {isCaseOnHold ? (
                      <div className="text-amber-800 font-semibold flex items-center gap-1.5">
                        <PauseCircleIcon className="w-4 h-4 text-amber-600 shrink-0" />
                        <span>موقوفة المتابعة (لا حاجة لترحيلها)</span>
                      </div>
                    ) : (
                      s.next_session_date && (
                        <>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-gray-500">الجلسة القادمة:</span>
                            <span className="text-emerald-700 font-bold tabular-nums">
                              {format_date(s.next_session_date)}
                            </span>
                          </div>
                          {s.next_postponement_reason && (
                            <div className="text-gray-700">
                              <span className="text-gray-500">السبب: </span>
                              {s.next_postponement_reason}
                            </div>
                          )}
                        </>
                      )
                    )}
                  </div>
                )
              )}

              {/* Card Action Row */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-gray-100 no-print">
                <div className="flex flex-wrap items-center gap-1.5">
                  {onToggleCaseHold && isCaseOnHold && (
                    <button
                      onClick={() => onToggleCaseHold(s)}
                      className="min-h-[40px] px-2.5 py-1.5 bg-emerald-600 text-white hover:bg-emerald-700 text-xs font-semibold rounded-lg transition-colors flex items-center gap-1"
                    >
                      <PlayCircleIcon className="w-4 h-4 text-white" />
                      <span>استئناف المتابعة</span>
                    </button>
                  )}
                  {onToggleCaseHold && !isCaseOnHold && (
                    <button
                      onClick={() => onToggleCaseHold(s)}
                      className="min-h-[40px] px-2.5 py-1.5 bg-amber-50 text-amber-700 hover:bg-amber-100 border border-amber-300 text-xs font-semibold rounded-lg transition-colors flex items-center gap-1"
                    >
                      <PauseCircleIcon className="w-4 h-4 text-amber-600" />
                      <span>وقف المتابعة</span>
                    </button>
                  )}
                  {!onEdit && !onDelete && !isCaseOnHold && isStageDecided && (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-green-700">
                      <GavelIcon className="w-4 h-4 text-green-600" />
                      <span>تم حسم المرحلة</span>
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1 mr-auto">
                  {onNavigateToCase && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onNavigateToCase(s);
                      }}
                      onTouchStart={(e) => e.stopPropagation()}
                      className="min-w-[40px] min-h-[40px] flex items-center justify-center text-blue-600 hover:text-blue-800 hover:bg-blue-50 rounded-lg transition-colors"
                      aria-label="الانتقال إلى القضية"
                      title="الانتقال إلى تفاصيل القضية"
                    >
                      <FolderOpenIcon className="w-4 h-4" />
                    </button>
                  )}
                  {onDecide && showPostponeFields && (
                    <button
                      onClick={() => onDecide(s)}
                      className="min-w-[40px] min-h-[40px] flex items-center justify-center text-gray-600 hover:text-green-600 hover:bg-green-50 rounded-lg"
                      title="تسجيل قرار الحسم"
                    >
                      <ScaleIcon className="w-4 h-4" />
                    </button>
                  )}
                  {onEdit && (
                    <button
                      onClick={() => onEdit(s)}
                      className="min-w-[40px] min-h-[40px] flex items-center justify-center text-gray-600 hover:text-blue-600 hover:bg-blue-50 rounded-lg"
                      aria-label="تعديل الجلسة"
                      title="تعديل الجلسة"
                    >
                      <PencilIcon className="w-4 h-4" />
                    </button>
                  )}
                  {onDelete && (
                    <button
                      onClick={() => handleDeleteClick(s)}
                      className="min-w-[40px] min-h-[40px] flex items-center justify-center text-gray-600 hover:text-red-600 hover:bg-red-50 rounded-lg"
                      aria-label="حذف"
                    >
                      <TrashIcon className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Desktop & Print Table View */}
      <div className="hidden md:block print:block overflow-x-auto print:overflow-visible">
        <table className="w-full text-sm text-right text-gray-600">
          <thead className="text-xs text-gray-700 uppercase bg-gray-100">
            <tr>
              <th className="px-2 sm:px-6 py-3">المحكمة</th>
            <th className="px-2 sm:px-6 py-3">رقم الأساس</th>
            {showSessionDate && (
              <th className="px-2 sm:px-6 py-3">تاريخ الجلسة</th>
            )}
            <th className="px-2 sm:px-6 py-3">الموكل</th>
            <th className="px-2 sm:px-6 py-3">الخصم</th>
            <th className="px-2 sm:px-6 py-3">المكلف بالحضور</th>
            <th className="px-2 sm:px-6 py-3">سبب التأجيل</th>
            <th className="px-2 sm:px-6 py-3 min-w-[170px] no-print">
              تاريخ الجلسة القادمة
            </th>
            <th className="px-2 sm:px-6 py-3 min-w-[200px] no-print">
              سبب التأجيل القادم
            </th>
            <th className="px-2 sm:px-6 py-3 no-print">إجراءات</th>
          </tr>
        </thead>
        <tbody>
          {sessions.map((s) => {
            const isCaseOnHold = (s as any).case_status === "on_hold";
            const isStageDecided = stage
              ? !!stage.decision_date
              : !!s.stage_decision_date;
            const isEffectivelyPostponed =
              s.is_postponed || !!s.next_session_date;
            const isOverdue =
              is_before_today(s.date) &&
              !isEffectivelyPostponed &&
              !isStageDecided &&
              !isCaseOnHold;
            const isUpcoming =
              !is_before_today(s.date) &&
              !is_today(s.date) &&
              !isEffectivelyPostponed &&
              !isStageDecided &&
              !isCaseOnHold;
            const isTodaySession =
              is_today(s.date) &&
              !isEffectivelyPostponed &&
              !isStageDecided &&
              !isCaseOnHold;

            const showPostponeFields =
              !!onPostpone &&
              !isEffectivelyPostponed &&
              !isStageDecided &&
              !isCaseOnHold &&
              (!is_before_today(s.date) || allowPostponingPastSessions);

            return (
              <tr
                key={s.id}
                onContextMenu={(e) => onContextMenu && onContextMenu(e, s)}
                onTouchStart={(e) => handleTouchStart(e, s)}
                onTouchEnd={handleTouchEnd}
                onTouchMove={handleTouchEnd}
                className={`bg-white border-b hover:bg-gray-50 ${isCaseOnHold ? "bg-amber-50/40" : ""} ${isOverdue ? "bg-red-50/50" : ""} ${isTodaySession ? "bg-orange-50/60" : ""}`}
              >
                <td className="px-2 sm:px-6 py-4">
                  <div className="flex flex-col gap-1">
                    <span className="font-medium">{s.court}</span>
                    <div className="flex flex-wrap gap-1">
                      {isCaseOnHold && (
                        <span className="px-1.5 py-0.5 bg-amber-100 text-amber-800 border border-amber-300 text-[10px] rounded-md font-bold">
                          غير متابعة (موقوفة)
                        </span>
                      )}
                      {isStageDecided && (
                        <span className="px-1.5 py-0.5 bg-gray-100 text-gray-700 text-[10px] rounded-md font-bold border border-gray-300">
                          حسمت
                        </span>
                      )}
                      {isEffectivelyPostponed && (
                        <span className="px-1.5 py-0.5 bg-emerald-100 text-emerald-800 text-[10px] rounded-md font-bold border border-emerald-300">
                          مرحلة (مؤجلة)
                        </span>
                      )}
                      {isOverdue && (
                        <span className="px-1.5 py-0.5 bg-red-100 text-red-700 text-[10px] rounded-md font-bold">
                          غير مرحلة
                        </span>
                      )}
                      {isUpcoming && (
                        <span className="px-1.5 py-0.5 bg-blue-100 text-blue-700 text-[10px] rounded-md font-bold">
                          جلسة قادمة
                        </span>
                      )}
                      {isTodaySession && (
                        <span className="px-1.5 py-0.5 bg-orange-100 text-orange-800 border border-orange-300 text-[10px] rounded-md font-bold">
                          جلسة اليوم
                        </span>
                      )}
                    </div>
                  </div>
                </td>
                <td className="px-2 sm:px-6 py-4">
                  <span
                    className={
                      isEffectivelyPostponed
                        ? "text-emerald-600 font-bold bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md inline-block"
                        : ""
                    }
                  >
                    {s.case_number}
                  </span>
                </td>
                {showSessionDate && (
                  <td className="px-2 sm:px-6 py-4">{format_date(s.date)}</td>
                )}
                <td className="px-2 sm:px-6 py-4">{s.client_name}</td>
                <td className="px-2 sm:px-6 py-4">{s.opponent_name}</td>
                <td className="px-2 sm:px-6 py-4">{s.assignee || "-"}</td>
                <td className="px-2 sm:px-6 py-4">{s.postponement_reason || "لا يوجد"}</td>

                {showPostponeFields ? (
                  <>
                    <td className="px-2 sm:px-6 py-4 no-print">
                      <DatePicker
                        value={postponeData[s.id]?.date || ""}
                        onChange={(date) =>
                          handleInputChange(s.id, "date", date)
                        }
                        aria-label="تاريخ الجلسة القادمة"
                        className={
                          errors[s.id]
                            ? "border-red-500 focus:ring-red-500"
                            : ""
                        }
                      />
                    </td>
                    <td className="px-2 sm:px-6 py-4 no-print">
                      <input
                        type="text"
                        placeholder="سبب التأجيل..."
                        className={`p-2 border rounded-md w-full focus:outline-none focus:ring-2 ${errors[s.id] ? "border-red-500 focus:ring-red-500" : "focus:ring-blue-500"}`}
                        value={postponeData[s.id]?.reason || ""}
                        onChange={(e) =>
                          handleInputChange(s.id, "reason", e.target.value)
                        }
                        aria-label="سبب التأجيل القادم"
                      />
                    </td>
                    <td className="px-2 sm:px-6 py-4 no-print">
                      <div className="flex flex-col items-start gap-1">
                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => handlePostponeClick(s.id)}
                            className="px-3 py-2 bg-blue-600 text-white font-semibold rounded-lg hover:bg-blue-700 transition-colors disabled:bg-gray-300"
                            disabled={
                              !postponeData[s.id]?.date ||
                              !postponeData[s.id]?.reason
                            }
                            title="ترحيل"
                          >
                            ترحيل
                          </button>
                          {onToggleCaseHold && isCaseOnHold && (
                            <button
                              onClick={() => onToggleCaseHold(s)}
                              className="px-3 py-2 bg-emerald-600 text-white hover:bg-emerald-700 font-semibold rounded-lg transition-colors flex items-center gap-1.5 shadow-sm"
                              title="استئناف متابعة القضية"
                            >
                              <PlayCircleIcon className="w-4 h-4 text-white" />
                              <span>استئناف المتابعة</span>
                            </button>
                          )}
                          {onToggleCaseHold && !isCaseOnHold && (
                            <button
                              onClick={() => onToggleCaseHold(s)}
                              className="px-2.5 py-2 bg-amber-50 text-amber-700 hover:bg-amber-100 border border-amber-300 font-semibold rounded-lg transition-colors flex items-center gap-1"
                              title="وقف المتابعة للقضية"
                            >
                              <PauseCircleIcon className="w-4 h-4 text-amber-600" />
                              <span className="text-xs">وقف المتابعة</span>
                            </button>
                          )}
                          {onNavigateToCase && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onNavigateToCase(s);
                              }}
                              onTouchStart={(e) => e.stopPropagation()}
                              className="p-2 text-blue-600 hover:text-blue-800 hover:bg-blue-50 rounded-md transition-colors"
                              aria-label="الانتقال إلى القضية"
                              title="الانتقال إلى تفاصيل القضية"
                            >
                              <FolderOpenIcon className="w-4 h-4" />
                            </button>
                          )}
                          {onDecide && (
                            <button
                              onClick={() => onDecide(s)}
                              className="p-2 text-gray-500 hover:text-green-600"
                              title="تسجيل قرار الحسم"
                            >
                              <ScaleIcon className="w-4 h-4" />
                            </button>
                          )}
                          {onEdit && (
                            <button
                              onClick={() => onEdit(s)}
                              className="p-2 text-gray-500 hover:text-blue-600"
                              aria-label="تعديل الجلسة"
                              title="تعديل الجلسة"
                            >
                              <PencilIcon className="w-4 h-4" />
                            </button>
                          )}
                          {onDelete && (
                            <button
                              onClick={() => handleDeleteClick(s)}
                              className="p-2 text-gray-500 hover:text-red-600"
                              aria-label="حذف"
                            >
                              <TrashIcon className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                        {errors[s.id] && (
                          <p className="text-red-600 text-xs mt-1">
                            {errors[s.id]}
                          </p>
                        )}
                      </div>
                    </td>
                  </>
                ) : (
                  <>
                    <td className="px-2 sm:px-6 py-4 text-center no-print">
                      {isCaseOnHold ? (
                        <span className="text-amber-800 font-bold bg-amber-50 px-2 py-0.5 rounded border border-amber-200 text-xs inline-flex items-center gap-1">
                          <PauseCircleIcon className="w-3.5 h-3.5 text-amber-600" />
                          <span>غير متابعة</span>
                        </span>
                      ) : s.next_session_date ? (
                        <span className="text-emerald-600 font-bold bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                          {format_date(s.next_session_date)}
                        </span>
                      ) : (
                        "-"
                      )}
                    </td>
                    <td className="px-2 sm:px-6 py-4 no-print">
                      {isCaseOnHold ? (
                        <span className="text-xs text-amber-700 font-medium">موقوفة المتابعة (لا حاجة لترحيلها)</span>
                      ) : (
                        s.next_postponement_reason || "-"
                      )}
                    </td>
                    <td className="px-2 sm:px-6 py-4 text-center no-print">
                      <div className="flex items-center justify-center gap-2 flex-wrap">
                        {onToggleCaseHold && isCaseOnHold && (
                          <button
                            onClick={() => onToggleCaseHold(s)}
                            className="px-2.5 py-1 text-xs font-semibold bg-emerald-50 text-emerald-700 hover:bg-emerald-100 rounded-lg border border-emerald-300 transition-colors flex items-center gap-1"
                            title="استئناف متابعة القضية"
                          >
                            <PlayCircleIcon className="w-4 h-4 text-emerald-600" />
                            <span>استئناف المتابعة</span>
                          </button>
                        )}
                        {onToggleCaseHold && !isCaseOnHold && !showPostponeFields && (
                          <button
                            onClick={() => onToggleCaseHold(s)}
                            className="p-2 text-gray-500 hover:text-amber-600 hover:bg-amber-50 rounded-lg border border-transparent hover:border-amber-200 transition-colors"
                            title="وقف المتابعة للقضية"
                          >
                            <PauseCircleIcon className="w-4 h-4" />
                          </button>
                        )}
                        {onNavigateToCase && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onNavigateToCase(s);
                            }}
                            onTouchStart={(e) => e.stopPropagation()}
                            className="p-2 text-blue-600 hover:text-blue-800 hover:bg-blue-50 rounded-md transition-colors"
                            aria-label="الانتقال إلى القضية"
                            title="الانتقال إلى تفاصيل القضية"
                          >
                            <FolderOpenIcon className="w-4 h-4" />
                          </button>
                        )}
                        {onEdit && (
                          <button
                            onClick={() => onEdit(s)}
                            className="p-2 text-gray-500 hover:text-blue-600"
                            aria-label="تعديل الجلسة"
                            title="تعديل الجلسة"
                          >
                            <PencilIcon className="w-4 h-4" />
                          </button>
                        )}
                        {onDelete && (
                          <button
                            onClick={() => handleDeleteClick(s)}
                            className="p-2 text-gray-500 hover:text-red-600"
                            aria-label="حذف"
                          >
                            <TrashIcon className="w-4 h-4" />
                          </button>
                        )}
                        {!onEdit && !onDelete && !isCaseOnHold && isStageDecided && (
                          <GavelIcon
                            className="w-5 h-5 text-green-600 mx-auto"
                            title="تم حسم المرحلة"
                          />
                        )}
                      </div>
                    </td>
                  </>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
    </>
  );
};

export default SessionsTable;
