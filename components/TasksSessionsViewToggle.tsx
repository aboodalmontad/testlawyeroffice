import * as React from "react";
import {
  TaskAndSessionVisibilityState,
  TasksAndSessionsViewMode,
} from "../utils/visibilityControl";

interface TasksSessionsViewToggleProps {
  context: "agenda" | "admin_tasks";
  viewMode: TasksAndSessionsViewMode;
  visibilityState: TaskAndSessionVisibilityState;
  onChange: (mode: TasksAndSessionsViewMode) => void;
}

const TasksSessionsViewToggle: React.FC<TasksSessionsViewToggleProps> = ({
  context,
  viewMode,
  visibilityState,
  onChange,
}) => {
  if (!visibilityState.isAssistant) {
    return null;
  }

  const isContextVisible =
    context === "agenda"
      ? visibilityState.canViewSessions
      : visibilityState.canViewTasks;

  if (!isContextVisible) {
    return null;
  }

  if (visibilityState.isManagerRestricted) {
    return null;
  }

  return (
    <div className="flex flex-col gap-1.5 no-print" data-testid="assistant-visibility-toggle">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex w-full sm:w-auto p-1 bg-gray-100 rounded-xl gap-1 shadow-inner border border-gray-200/70">
          {visibilityState.canChooseViewAll && (
            <button
              type="button"
              onClick={() => onChange("all")}
              className={`flex-1 sm:flex-none px-3.5 py-1.5 min-h-[38px] rounded-lg text-xs sm:text-sm font-bold transition-all whitespace-nowrap ${
                viewMode === "all"
                  ? "bg-white text-blue-700 shadow-sm border border-blue-100"
                  : "text-gray-600 hover:text-gray-900 hover:bg-gray-200/60"
              }`}
            >
              جميع المهام والجلسات
            </button>
          )}
          <button
            type="button"
            onClick={() => onChange("assigned")}
            className={`flex-1 sm:flex-none px-3.5 py-1.5 min-h-[38px] rounded-lg text-xs sm:text-sm font-bold transition-all whitespace-nowrap ${
              viewMode === "assigned"
                ? "bg-blue-600 text-white shadow-sm"
                : "text-gray-600 hover:text-gray-900 hover:bg-gray-200/60"
            }`}
          >
            المهام والجلسات الموكلة إليّ
          </button>
        </div>
        {!visibilityState.hasBroadOfficeView && (
          <span className="text-[11px] text-gray-500">
            نطاق العرض يلتزم بحدود صلاحياتك العامة الممنوحة
          </span>
        )}
      </div>
    </div>
  );
};

export default TasksSessionsViewToggle;
