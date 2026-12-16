import * as React from "react";
import DatePicker from "./DatePicker";
import { Session } from "../types";
import {
  format_date,
  get_public_holiday,
  is_weekend,
  parse_input_date_string,
  safe_revive_date,
} from "../utils/dateUtils";
import { CalendarIcon } from "./icons";
import { useFeedback } from "../context/FeedbackContext";

interface UnpostponedSessionsModalProps {
  isOpen: boolean;
  onClose: () => void;
  sessions: Session[];
  onPostpone: (sessionId: string, newDate: Date, newReason: string) => void;
  assistants: string[];
}

const SessionPostponeItem: React.FC<{
  session: Session;
  onPostpone: (sessionId: string, newDate: Date, newReason: string) => void;
}> = ({ session, onPostpone }) => {
  const { confirm } = useFeedback();
  const [next_date, set_next_date] = React.useState("");
  const [next_reason, set_next_reason] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);

  const handle_postpone = () => {
    if (!next_date || !next_reason) {
      setError("يرجى إدخال تاريخ وسبب الجلسة القادمة.");
      return;
    }
    const newDate = parse_input_date_string(next_date);
    if (!newDate) {
      setError("التاريخ المحدد غير صالح.");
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
      setError("تاريخ الجلسة القادمة يجب أن يكون بعد تاريخ الجلسة الحالية.");
      return;
    }

    const executePostpone = () => {
      setError(null);
      onPostpone(session.id, newDate, next_reason);
      set_next_date("");
      set_next_reason("");
    };

    const holidayName = get_public_holiday(newDate);
    const isWknd = is_weekend(newDate);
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
        onConfirm: executePostpone,
      });
      return;
    }

    executePostpone();
  };

  return (
    <div className="p-4 border rounded-lg bg-gray-50 space-y-3">
      <div>
        <p className="font-semibold text-gray-800">
          {session.client_name} ضد {session.opponent_name}
        </p>
        <p className="text-sm text-gray-600 flex items-center gap-1.5">
          <span>{session.court} - أساس:</span>
          <span className="text-emerald-600 font-bold bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
            {session.case_number}
          </span>
        </p>
        <p className="text-sm text-red-600">
          تاريخ الجلسة الفائتة: {format_date(session.date)}
        </p>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="block text-xs font-medium text-gray-700">
            تاريخ الجلسة القادمة
          </label>
          <DatePicker
            value={next_date}
            onChange={(date) => set_next_date(date)}
            aria-label="تاريخ الجلسة القادمة"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-700">
            سبب التأجيل القادم
          </label>
          <input
            type="text"
            value={next_reason}
            onChange={(e) => set_next_reason(e.target.value)}
            className="mt-1 w-full p-2 border rounded-md text-sm"
            placeholder="سبب التأجيل..."
            aria-label="سبب التأجيل القادم"
          />
        </div>
      </div>
      {error && <p className="text-xs text-red-500">{error}</p>}
      <button
        onClick={handle_postpone}
        disabled={!next_date || !next_reason}
        className="w-full px-4 py-2 bg-blue-600 text-white font-semibold rounded-lg hover:bg-blue-700 disabled:bg-blue-300 transition-colors"
      >
        حفظ الترحيل
      </button>
    </div>
  );
};

const UnpostponedSessionsModal: React.FC<UnpostponedSessionsModalProps> = ({
  isOpen,
  onClose,
  sessions,
  onPostpone,
}) => {
  React.useEffect(() => {
    if (isOpen && sessions.length === 0) {
      onClose();
    }
  }, [isOpen, sessions, onClose]);

  if (!isOpen || sessions.length === 0) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 bg-black bg-opacity-60 flex items-center justify-center z-50 no-print p-4"
      onClick={onClose}
    >
      <div
        className="bg-white p-6 rounded-lg shadow-xl w-full max-w-2xl max-h-[90vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="text-center mb-4">
          <div className="mx-auto flex items-center justify-center h-16 w-16 rounded-full bg-yellow-100 mb-4">
            <CalendarIcon
              className="h-8 w-8 text-yellow-600"
              aria-hidden="true"
            />
          </div>
          <h2 className="text-2xl font-bold text-gray-900">جلسات غير مرحّلة</h2>
          <p className="text-gray-600 mt-2">
            لديك <strong className="font-bold">{sessions.length}</strong> جلسات
            بتاريخ سابق لم يتم ترحيلها. يرجى تحديد موعد للجلسة القادمة.
          </p>
        </div>

        <div className="flex-grow overflow-y-auto space-y-4 p-2 -m-2">
          {sessions.map((session) => (
            <SessionPostponeItem
              key={session.id}
              session={session}
              onPostpone={onPostpone}
            />
          ))}
        </div>

        <div className="mt-6 flex justify-end">
          <button
            type="button"
            className="px-6 py-2 bg-gray-200 text-gray-800 font-semibold rounded-lg hover:bg-gray-300 transition-colors"
            onClick={onClose}
          >
            ذكرني لاحقاً
          </button>
        </div>
      </div>
    </div>
  );
};

export default UnpostponedSessionsModal;
