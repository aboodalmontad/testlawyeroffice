import * as React from "react";
import Calendar from "../components/Calendar";
import DatePicker from "../components/DatePicker";
import { Session, AdminTask, Appointment, Stage, Client, Case } from "../types";
import {
  format_date,
  is_same_day,
  is_before_today,
  to_input_date_string,
  safe_revive_date,
  parse_input_date_string,
  get_holiday_warning_details,
} from "../utils/dateUtils";
import {
  PrintIcon,
  PlusIcon,
  PencilIcon,
  TrashIcon,
  SearchIcon,
  ExclamationTriangleIcon,
  CalendarIcon,
  ChevronLeftIcon,
  ScaleIcon,
  BuildingLibraryIcon,
  ShareIcon,
  UserIcon,
  ClipboardDocumentIcon,
  ClipboardDocumentCheckIcon,
  HomeIcon,
  ListBulletIcon,
  ViewColumnsIcon,
  MicrophoneIcon,
  PauseCircleIcon,
  PlayCircleIcon,
  FolderOpenIcon,
} from "../components/icons";
import AudioPlayer from "../components/AudioPlayer";
import SessionsTable from "../components/SessionsTable";
import PrintableReport from "../components/PrintableReport";
import { printElement } from "../utils/printUtils";
import { MenuItem } from "../components/ContextMenu";
import { useDebounce } from "../hooks/useDebounce";
import { useData } from "../context/DataContext";
import { useFeedback } from "../context/FeedbackContext";
import TrialReminderBanner from "../components/TrialReminderBanner";
import TasksSessionsViewToggle from "../components/TasksSessionsViewToggle";
import { canAccessSpecificRecord } from "../utils/visibilityControl";
import {
  APPEAL_REMINDER_CANCEL_TEXT,
  APPEAL_REMINDER_CONFIRM_TEXT,
  APPEAL_REMINDER_PROMPT_MESSAGE,
  APPEAL_REMINDER_PROMPT_TITLE,
  AppealAppointmentPrefill,
  AppointmentFormState,
  applyAppealPrefillToForm,
  buildAppealAppointmentPrefill,
  buildAppointmentSubtitle,
  createEmptyAppointmentForm,
  findSessionDecisionContext,
  shouldPromptAppealReminder,
} from "../utils/appealReminderUtils";

// ... (Constants importanceMap, importanceMapAdminTasks, formatTime, and AppointmentsTable remain the same)
const importance_map: { [key: string]: { text: string; className: string } } = {
  normal: { text: "عادي", className: "bg-gray-100 text-gray-800" },
  important: { text: "مهم", className: "bg-yellow-100 text-yellow-800" },
  urgent: { text: "عاجل", className: "bg-red-100 text-red-800" },
};

const importance_map_admin_tasks: {
  [key: string]: { text: string; className: string };
} = {
  normal: { text: "عادي", className: "bg-gray-200 text-gray-800" },
  important: { text: "مهم", className: "bg-yellow-200 text-yellow-800" },
  urgent: { text: "عاجل", className: "bg-red-200 text-red-800" },
};

const format_time = (time: string) => {
  if (!time) return "";
  let [hours, minutes] = time.split(":");
  let hh = parseInt(hours, 10);
  const ampm = hh >= 12 ? "مساءً" : "صباحًا";
  hh = hh % 12;
  hh = hh ? hh : 12;
  const finalHours = hh.toString().padStart(2, "0");
  return `${finalHours}:${minutes} ${ampm}`;
};

const AppointmentsTable: React.FC<{
  appointments: Appointment[];
  on_add_appointment: () => void;
  on_edit: (appointment: Appointment) => void;
  on_delete: (appointment: Appointment) => void;
  on_context_menu: (event: React.MouseEvent, appointment: Appointment) => void;
  on_toggle_complete: (id: string) => void;
}> = React.memo(
  ({
    appointments,
    on_add_appointment,
    on_edit,
    on_delete,
    on_context_menu,
    on_toggle_complete,
  }) => {
    const long_press_timer = React.useRef<number | null>(null);

    const handle_touch_start = (
      e: React.TouchEvent,
      appointment: Appointment,
    ) => {
      long_press_timer.current = window.setTimeout(() => {
        const touch = e.touches[0];
        const mock_event = {
          preventDefault: () => e.preventDefault(),
          clientX: touch.clientX,
          clientY: touch.clientY,
        };
        on_context_menu(mock_event as any, appointment);
      }, 500);
    };

    const handle_touch_end = () => {
      if (long_press_timer.current !== null) {
        window.clearTimeout(long_press_timer.current);
        long_press_timer.current = null;
      }
    };

    return (
      <div className="bg-white rounded-lg shadow overflow-hidden print:overflow-visible">
        <div className="flex justify-between items-center p-3 sm:p-4 bg-gray-50 border-b gap-2">
          <h3 className="text-base sm:text-lg font-bold">سجل المواعيد</h3>
          <button
            onClick={on_add_appointment}
            className="no-print flex items-center gap-1.5 px-3 sm:px-4 min-h-[42px] py-2 bg-blue-600 text-white font-semibold rounded-lg hover:bg-blue-700 transition-colors text-xs sm:text-sm whitespace-nowrap"
          >
            <PlusIcon className="w-4 h-4 sm:w-5 sm:h-5" />
            <span>موعد جديد</span>
          </button>
        </div>
        {appointments.length > 0 ? (
          <>
            {/* Mobile Card List for Appointments */}
            <div className="md:hidden print:hidden divide-y divide-gray-100">
              {appointments.map((a) => (
                <div
                  key={a.id}
                  onContextMenu={(e) => on_context_menu(e, a)}
                  onTouchStart={(e) => handle_touch_start(e, a)}
                  onTouchEnd={handle_touch_end}
                  onTouchMove={handle_touch_end}
                  className={`p-3 transition-colors flex items-start justify-between gap-2 ${
                    a.completed ? "bg-green-50/70 text-gray-500" : "bg-white"
                  }`}
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <input
                      type="checkbox"
                      checked={a.completed}
                      onChange={() => on_toggle_complete(a.id)}
                      className="w-5 h-5 mt-0.5 text-blue-600 bg-gray-100 border-gray-300 rounded focus:ring-blue-500 shrink-0"
                      aria-label={`Mark appointment ${a.title} as ${a.completed ? "incomplete" : "complete"}`}
                    />
                    <div className="min-w-0 space-y-1">
                      <div className={`font-bold text-sm text-gray-900 ${a.completed ? "line-through text-gray-500" : ""}`}>
                        {a.title}
                      </div>
                      {buildAppointmentSubtitle(a) && (
                        <div className="text-[11px] text-blue-700 font-medium leading-snug">
                          {buildAppointmentSubtitle(a)}
                        </div>
                      )}
                      {a.notes && (
                        <div className="text-[11px] text-gray-500 leading-snug">
                          {a.notes}
                        </div>
                      )}
                      <div className="flex flex-wrap items-center gap-2 text-xs text-gray-600">
                        <span className="font-semibold tabular-nums">{format_time(a.time)}</span>
                        {a.assignee && (
                          <>
                            <span>·</span>
                            <span>{a.assignee}</span>
                          </>
                        )}
                        <span
                          className={`px-2 py-0.5 text-[11px] font-medium rounded-full ${importance_map[a.importance]?.className}`}
                        >
                          {importance_map[a.importance]?.text}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0 no-print">
                    <button
                      onClick={() => on_edit(a)}
                      className="min-w-[40px] min-h-[40px] flex items-center justify-center text-gray-500 hover:text-blue-600 rounded-lg"
                      aria-label="تعديل"
                    >
                      <PencilIcon className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => on_delete(a)}
                      className="min-w-[40px] min-h-[40px] flex items-center justify-center text-gray-500 hover:text-red-600 rounded-lg"
                      aria-label="حذف"
                    >
                      <TrashIcon className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop & Print Table */}
            <div className="hidden md:block print:block overflow-x-auto print:overflow-visible">
              <table className="w-full text-sm text-right text-gray-600">
                <thead className="text-xs text-gray-700 uppercase bg-gray-100">
                  <tr>
                    <th className="px-6 py-3 no-print">تم</th>
                    <th className="px-6 py-3">الموعد</th>
                    <th className="px-6 py-3">الوقت</th>
                    <th className="px-6 py-3">الشخص المسؤول</th>
                    <th className="px-6 py-3">الأهمية</th>
                    <th className="px-6 py-3 no-print">إجراءات</th>
                  </tr>
                </thead>
                <tbody>
                  {appointments.map((a) => (
                    <tr
                      key={a.id}
                      onContextMenu={(e) => on_context_menu(e, a)}
                      onTouchStart={(e) => handle_touch_start(e, a)}
                      onTouchEnd={handle_touch_end}
                      onTouchMove={handle_touch_end}
                      className={`border-b transition-colors ${a.completed ? "bg-green-50 text-gray-500 hover:bg-green-100" : "bg-white hover:bg-gray-50"}`}
                    >
                      <td className="px-6 py-4 no-print">
                        <input
                          type="checkbox"
                          checked={a.completed}
                          onChange={() => on_toggle_complete(a.id)}
                          className="w-5 h-5 text-blue-600 bg-gray-100 border-gray-300 rounded focus:ring-blue-500"
                          aria-label={`Mark appointment ${a.title} as ${a.completed ? "incomplete" : "complete"}`}
                        />
                      </td>
                      <td
                        className={`px-6 py-4 ${a.completed ? "line-through" : ""}`}
                      >
                        <div className="font-medium text-gray-900">{a.title}</div>
                        {buildAppointmentSubtitle(a) && (
                          <div className="text-xs text-blue-700 mt-0.5">
                            {buildAppointmentSubtitle(a)}
                          </div>
                        )}
                        {a.notes && (
                          <div className="text-xs text-gray-500 mt-0.5">
                            {a.notes}
                          </div>
                        )}
                      </td>
                      <td
                        className={`px-6 py-4 ${a.completed ? "line-through" : ""}`}
                      >
                        {format_time(a.time)}
                      </td>
                      <td
                        className={`px-6 py-4 ${a.completed ? "line-through" : ""}`}
                      >
                        {a.assignee}
                      </td>
                      <td className="px-6 py-4">
                        <span
                          className={`px-2 py-1 text-xs font-medium rounded-full ${importance_map[a.importance]?.className}`}
                        >
                          {importance_map[a.importance]?.text}
                        </span>
                      </td>
                      <td className="px-6 py-4 flex items-center gap-2 no-print">
                        <button
                          onClick={() => on_edit(a)}
                          className="p-2 text-gray-500 hover:text-blue-600"
                          aria-label="تعديل"
                        >
                          <PencilIcon className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => on_delete(a)}
                          className="p-2 text-gray-500 hover:text-red-600"
                          aria-label="حذف"
                        >
                          <TrashIcon className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <p className="p-4 text-gray-500 text-sm">لا توجد مواعيد لهذا اليوم.</p>
        )}
      </div>
    );
  },
);

interface HomePageProps {
  on_open_admin_task_modal: (initialData?: any) => void;
  show_context_menu: (event: React.MouseEvent, menuItems: MenuItem[]) => void;
  main_view: "agenda" | "admin_tasks";
  selected_date: Date;
  set_selected_date: (date: Date) => void;
  on_navigate_to_case?: (clientId: string, caseId: string) => void;
  initial_appointment_prefill?: AppealAppointmentPrefill | null;
  clear_initial_appointment_prefill?: () => void;
}

const HomePage: React.FC<HomePageProps> = ({
  on_open_admin_task_modal,
  show_context_menu,
  main_view,
  selected_date,
  set_selected_date,
  on_navigate_to_case,
  initial_appointment_prefill,
  clear_initial_appointment_prefill,
}) => {
  const {
    appointments,
    all_sessions,
    set_appointments,
    admin_tasks,
    set_admin_tasks,
    assistants,
    delete_admin_task,
    delete_appointment,
    unpostponed_sessions,
    postpone_session,
    set_clients,
    clients,
    admin_tasks_layout,
    set_admin_tasks_layout,
    location_order: saved_location_order,
    set_location_order: set_saved_location_order,
    permissions, // Destructure permissions
    effective_user_id, // Use effective_user_id
    share_via_whatsapp,
    current_user_profile,
    assistant_view_mode,
    set_assistant_view_mode,
    visibility_state,
  } = useData();
  const { confirm, showFeedback } = useFeedback();

  // ... (State variables and effects remain the same)
  const [selected_task_image_url, set_selected_task_image_url] =
    React.useState<string | null>(null);
  const [calendar_view_date, set_calendar_view_date] =
    React.useState(selected_date);
  type ViewMode = "daily" | "unpostponed" | "upcoming";
  const [view_mode, set_view_mode] = React.useState<ViewMode>("daily");
  const [is_appointment_modal_open, set_is_appointment_modal_open] =
    React.useState(false);
  const [editing_appointment, set_editing_appointment] =
    React.useState<Appointment | null>(null);
  const [new_appointment, set_new_appointment] =
    React.useState<AppointmentFormState>(() => createEmptyAppointmentForm());
  const [date_warning, set_date_warning] = React.useState<string | null>(null);
  const is_saving_appointment_ref = React.useRef(false);
  const decide_submitting_ref = React.useRef(false);

  const [active_task_tab, set_active_task_tab] = React.useState<
    "pending" | "completed" | "office_pending" | "office_completed"
  >("pending");
  const [admin_task_search, set_admin_task_search] = React.useState("");
  const debounced_admin_task_search = useDebounce(admin_task_search, 300);

  const dragged_task_id = React.useRef<string | null>(null);
  const [is_dragging, set_is_dragging] = React.useState(false);
  const [drag_over_task_id, set_drag_over_task_id] = React.useState<
    string | null
  >(null);
  const [drop_position, set_drop_position] = React.useState<
    "before" | "after" | null
  >(null);

  const [location_order, set_location_order] = React.useState<string[]>([]);
  const [dragged_group_location, set_dragged_group_location] = React.useState<
    string | null
  >(null);
  const [active_location_tab, set_active_location_tab] =
    React.useState<string>("");
  const [drag_over_location, set_drag_over_location] = React.useState<
    string | null
  >(null);

  const [editing_assignee_task_id, set_editing_assignee_task_id] =
    React.useState<string | null>(null);

  const [decide_modal, set_decide_modal] = React.useState<{
    is_open: boolean;
    session?: Session;
    stage?: Stage;
  }>({ is_open: false });
  const [decide_form_data, set_decide_form_data] = React.useState({
    decision_number: "",
    decision_summary: "",
    decision_notes: "",
  });

  const [session_modal, set_session_modal] = React.useState<{
    is_open: boolean;
    session: Session | null;
    stage: Stage | null;
    caseItem: Case | null;
    client: Client | null;
  }>({
    is_open: false,
    session: null,
    stage: null,
    caseItem: null,
    client: null,
  });
  const [session_form_data, set_session_form_data] = React.useState<any>({});

  const find_session_context = (sessionId: string) => {
    for (const client of clients) {
      for (const caseItem of client.cases) {
        for (const stage of caseItem.stages) {
          const session = stage.sessions.find((s) => s.id === sessionId);
          if (session) {
            return { client, caseItem, stage, session };
          }
        }
      }
    }
    return null;
  };

  const handle_toggle_case_hold = (session: Session) => {
    if (!permissions.can_edit_case || !visibility_state.canViewCases || !visibility_state.canViewClients) {
      showFeedback("ليس لديك صلاحية تعديل حالة متابعة القضية.", "error");
      return;
    }
    const context = find_session_context(session.id);
    if (!context || !context.caseItem) {
      showFeedback("لم يتم العثور على بيانات القضية.", "error");
      return;
    }

    const { client, caseItem } = context;
    const isCurrentlyOnHold = caseItem.status === "on_hold";

    if (isCurrentlyOnHold) {
      confirm({
        title: "استئناف متابعة القضية",
        message: `هل تريد استئناف متابعة قضية "${caseItem.subject || caseItem.id}" (الموكل: ${client.name} ضد ${caseItem.opponent_name}) وإعادتها للقضايا النشطة الجارية؟`,
        confirmText: "نعم، استئناف المتابعة",
        cancelText: "إلغاء",
        variant: "default",
        onConfirm: () => {
          set_clients((prev) =>
            prev.map((c) =>
              c.id === client.id
                ? {
                    ...c,
                    updated_at: new Date().toISOString(),
                    cases: c.cases.map((cs) =>
                      cs.id === caseItem.id
                        ? {
                            ...cs,
                            status: "active",
                            updated_at: new Date().toISOString(),
                          }
                        : cs,
                    ),
                  }
                : c,
            ),
          );
          showFeedback(
            `تم استئناف متابعة قضية "${caseItem.subject}" بنجاح.`,
            "success",
          );
          set_session_modal({ is_open: false, session: null, stage: null, caseItem: null, client: null });
        },
      });
    } else {
      confirm({
        title: "وقف متابعة القضية",
        message: `هل أنت متأكد من وقف متابعة قضية "${caseItem.subject || caseItem.id}" (الموكل: ${client.name} ضد ${caseItem.opponent_name})؟\n\nستعتبر القضية غير متابعة، ولن تظهر جلساتها بعد الآن في الجلسات غير المرحلة ولا حاجة لترحيلها.`,
        confirmText: "نعم، وقف المتابعة",
        cancelText: "إلغاء",
        variant: "danger",
        onConfirm: () => {
          set_clients((prev) =>
            prev.map((c) =>
              c.id === client.id
                ? {
                    ...c,
                    updated_at: new Date().toISOString(),
                    cases: c.cases.map((cs) =>
                      cs.id === caseItem.id
                        ? {
                            ...cs,
                            status: "on_hold",
                            updated_at: new Date().toISOString(),
                          }
                        : cs,
                    ),
                  }
                : c,
            ),
          );
          showFeedback(
            `تم وقف متابعة قضية "${caseItem.subject}" بنجاح، ولن تظهر في الجلسات غير المرحلة.`,
            "success",
          );
          set_session_modal({ is_open: false, session: null, stage: null, caseItem: null, client: null });
        },
      });
    }
  };

  const handle_navigate_to_case = (session: Session) => {
    if (!visibility_state.canViewCases || !visibility_state.canViewClients) {
      showFeedback("ليس لديك صلاحية الاطلاع على تفاصيل الموكلين والقضايا.", "error");
      return;
    }
    const context = find_session_context(session.id);
    if (context && context.client && context.caseItem && on_navigate_to_case) {
      on_navigate_to_case(context.client.id, context.caseItem.id);
    } else {
      showFeedback("تعذر الانتقال إلى تفاصيل القضية.", "error");
    }
  };

  const handle_edit_session = (session: Session) => {
    if (!permissions.can_edit_session) {
      showFeedback("ليس لديك صلاحية تعديل الجلسات.", "error");
      return;
    }
    const context = find_session_context(session.id);
    if (context) {
      set_session_modal({
        is_open: true,
        session: context.session,
        stage: context.stage,
        caseItem: context.caseItem,
        client: context.client,
      });
      set_session_form_data({
        ...context.session,
        date: to_input_date_string(context.session.date),
        next_session_date: to_input_date_string(context.session.next_session_date),
      });
    }
  };

  const handle_submit_session_edit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!session_modal.session || !session_modal.client || !session_modal.caseItem || !session_modal.stage) return;

    const session_data = { ...session_form_data };
    const parsed_date = parse_input_date_string(session_data.date);
    if (!parsed_date) {
      showFeedback("تاريخ الجلسة غير صالح.", "error");
      return;
    }
    session_data.date = to_input_date_string(parsed_date);
    const parsed_next = parse_input_date_string(session_data.next_session_date);
    session_data.next_session_date = parsed_next ? to_input_date_string(parsed_next) : undefined;

    const original_session_date = to_input_date_string(session_modal.session.date);
    const original_next_date = to_input_date_string(session_modal.session.next_session_date);

    const next_holiday =
      session_data.next_session_date &&
      session_data.next_session_date !== original_next_date
        ? get_holiday_warning_details(session_data.next_session_date, "ترحيل الجلسة")
        : null;
    const date_holiday =
      session_data.date !== original_session_date
        ? get_holiday_warning_details(session_data.date, "حفظ موعد الجلسة")
        : null;

    const perform_session_edit = () => {
      set_clients((prev) =>
        prev.map((c) =>
          c.id === session_modal.client!.id
            ? {
                ...c,
                updated_at: new Date().toISOString(),
                cases: c.cases.map((cs) =>
                  cs.id === session_modal.caseItem!.id
                    ? {
                        ...cs,
                        updated_at: new Date().toISOString(),
                        stages: cs.stages.map((st) => {
                          if (st.id === session_modal.stage!.id) {
                            const session_index = st.sessions.findIndex(
                              (s) => s.id === session_modal.session!.id
                            );
                            const original_session = st.sessions[session_index];
                            const original_date = original_session?.date;

                            const updated_sessions = st.sessions.map((s, idx) => {
                              if (s.id === session_modal.session!.id) {
                                const effectiveNextDate =
                                  session_data.next_session_date !== undefined
                                    ? session_data.next_session_date
                                    : s.next_session_date;
                                return {
                                  ...s,
                                  ...session_data,
                                  is_postponed:
                                    Boolean(s.is_postponed) ||
                                    Boolean(session_data.is_postponed) ||
                                    Boolean(effectiveNextDate),
                                  updated_at: new Date().toISOString(),
                                };
                              }
                              const is_previous_by_index = idx === session_index - 1;
                              const is_previous_by_date = s.next_session_date === original_date;
                              if (is_previous_by_index || is_previous_by_date) {
                                return {
                                  ...s,
                                  is_postponed: true,
                                  next_session_date: session_data.date,
                                  next_postponement_reason: session_data.postponement_reason,
                                  updated_at: new Date().toISOString(),
                                };
                              }
                              return s;
                            });

                            const is_first = session_modal.session!.id.endsWith("-first");
                            const new_first_date = is_first && session_data.date !== undefined ? session_data.date : st.first_session_date;
                            const new_court = is_first && session_data.court !== undefined ? session_data.court : st.court;
                            const new_case_number = is_first && session_data.case_number !== undefined ? session_data.case_number : st.case_number;

                            return {
                              ...st,
                              first_session_date: new_first_date,
                              court: new_court,
                              case_number: new_case_number,
                              sessions: updated_sessions,
                              updated_at: new Date().toISOString(),
                            };
                          }
                          return st;
                        }),
                      }
                    : cs,
                ),
              }
            : c,
        ),
      );

      set_session_modal({ is_open: false, session: null, stage: null, caseItem: null, client: null });
      showFeedback("تم تحديث الجلسة بنجاح.", "success");
    };

    if (next_holiday && date_holiday) {
      confirm({
        title: "تنبيه: تواريخ الجلسة تصادف عطلة",
        message: `تاريخ الجلسة: ${date_holiday.shortMessage.replace("تنبيه: ", "")} (${date_holiday.formattedDate}).\nتاريخ الجلسة القادمة: ${next_holiday.shortMessage.replace("تنبيه: ", "")} (${next_holiday.formattedDate}).\nهل توافق على حفظ التعديلات رغم ذلك؟`,
        confirmText: "نعم، موافق",
        cancelText: "إلغاء",
        variant: "warning",
        onConfirm: perform_session_edit,
      });
      return;
    }

    const active_holiday = next_holiday || date_holiday;
    if (active_holiday) {
      confirm({
        title: active_holiday.title,
        message: active_holiday.message,
        confirmText: "نعم، موافق",
        cancelText: "إلغاء",
        variant: "warning",
        onConfirm: perform_session_edit,
      });
      return;
    }

    perform_session_edit();
  };

  React.useEffect(() => {
    set_calendar_view_date(selected_date);
  }, [selected_date]);

  // ... (Appointment and Task Handlers remain same)
  const open_prefilled_appointment_modal = React.useCallback(
    (prefill: AppealAppointmentPrefill) => {
      if (!permissions.can_add_admin_task || !permissions.can_view_agenda) {
        return;
      }
      is_saving_appointment_ref.current = false;
      set_editing_appointment(null);
      set_new_appointment(
        applyAppealPrefillToForm(prefill, {
          isManagerRestricted: visibility_state.isManagerRestricted,
          currentUserFullName: current_user_profile?.full_name,
        }),
      );
      set_date_warning(null);
      set_is_appointment_modal_open(true);
    },
    [
      permissions.can_add_admin_task,
      permissions.can_view_agenda,
      visibility_state.isManagerRestricted,
      current_user_profile?.full_name,
    ],
  );

  React.useEffect(() => {
    if (!initial_appointment_prefill) return;
    open_prefilled_appointment_modal(initial_appointment_prefill);
    clear_initial_appointment_prefill?.();
  }, [
    initial_appointment_prefill,
    clear_initial_appointment_prefill,
    open_prefilled_appointment_modal,
  ]);

  const handle_open_add_appointment_modal = () => {
    is_saving_appointment_ref.current = false;
    set_editing_appointment(null);
    set_new_appointment(
      createEmptyAppointmentForm({
        defaultDate: to_input_date_string(selected_date),
        isManagerRestricted: visibility_state.isManagerRestricted,
        currentUserFullName: current_user_profile?.full_name,
      }),
    );
    set_is_appointment_modal_open(true);
    set_date_warning(null);
  };

  const handle_open_edit_appointment_modal = (apt: Appointment) => {
    is_saving_appointment_ref.current = false;
    set_editing_appointment(apt);
    set_new_appointment({
      title: apt.title,
      date: to_input_date_string(apt.date),
      time: apt.time,
      importance: apt.importance,
      reminder_time_in_minutes: apt.reminder_time_in_minutes ?? 15,
      assignee:
        visibility_state.isManagerRestricted && current_user_profile?.full_name
          ? current_user_profile.full_name
          : apt.assignee ?? "بدون تخصيص",
      notes: apt.notes ?? "",
      client_id: apt.client_id,
      client_name: apt.client_name,
      case_id: apt.case_id,
      case_subject: apt.case_subject,
      case_number: apt.case_number,
      court: apt.court,
      stage_id: apt.stage_id,
      session_id: apt.session_id,
    });
    set_is_appointment_modal_open(true);
  };

  const handle_close_appointment_modal = () => {
    is_saving_appointment_ref.current = false;
    set_is_appointment_modal_open(false);
    set_editing_appointment(null);
    set_date_warning(null);
  };

  const handle_toggle_appointment_complete = (id: string) => {
    set_appointments((prev) =>
      prev.map((apt) =>
        apt.id === id
          ? {
              ...apt,
              completed: !apt.completed,
              updated_at: new Date().toISOString(),
            }
          : apt,
      ),
    );
  };

  const handle_appointment_form_change = (
    e: React.ChangeEvent<
      HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
    >,
  ) => {
    const { name, value } = e.target;

    if (name === "date" && !editing_appointment) {
      const selectedInputDate = safe_revive_date(value);
      if (is_before_today(selectedInputDate)) {
        set_date_warning("تنبيه: التاريخ المحدد في الماضي.");
      } else {
        set_date_warning(null);
      }
    }

    const processedValue =
      name === "reminder_time_in_minutes" ? Number(value) : value;
    set_new_appointment((prev) => ({ ...prev, [name]: processedValue }));
  };

  const handle_save_appointment = (e: React.FormEvent) => {
    e.preventDefault();
    if (!is_appointment_modal_open) return;
    if (is_saving_appointment_ref.current) return;
    if (
      !new_appointment.title.trim() ||
      !new_appointment.time ||
      !new_appointment.date
    ) {
      return;
    }

    is_saving_appointment_ref.current = true;
    const appointmentDate = safe_revive_date(new_appointment.date);
    const effectiveAssignee =
      visibility_state.isManagerRestricted && current_user_profile?.full_name
        ? current_user_profile.full_name
        : new_appointment.assignee;
    const trimmedNotes = new_appointment.notes.trim() || undefined;
    const nowIso = new Date().toISOString();

    if (editing_appointment) {
      set_appointments((prev) =>
        prev.map((apt) =>
          apt.id === editing_appointment.id
            ? {
                ...apt,
                title: new_appointment.title.trim(),
                date: to_input_date_string(appointmentDate),
                time: new_appointment.time,
                importance: new_appointment.importance,
                reminder_time_in_minutes:
                  new_appointment.reminder_time_in_minutes,
                assignee: effectiveAssignee,
                notes: trimmedNotes,
                client_id: new_appointment.client_id,
                client_name: new_appointment.client_name,
                case_id: new_appointment.case_id,
                case_subject: new_appointment.case_subject,
                case_number: new_appointment.case_number,
                court: new_appointment.court,
                stage_id: new_appointment.stage_id,
                session_id: new_appointment.session_id,
                notified: false,
                updated_at: nowIso,
              }
            : apt,
        ),
      );
    } else {
      const newAppointmentObject: Appointment = {
        id: `apt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: new_appointment.title.trim(),
        time: new_appointment.time,
        date: to_input_date_string(appointmentDate),
        importance: new_appointment.importance,
        completed: false,
        reminder_time_in_minutes: new_appointment.reminder_time_in_minutes,
        assignee: effectiveAssignee,
        notes: trimmedNotes,
        client_id: new_appointment.client_id,
        client_name: new_appointment.client_name,
        case_id: new_appointment.case_id,
        case_subject: new_appointment.case_subject,
        case_number: new_appointment.case_number,
        court: new_appointment.court,
        stage_id: new_appointment.stage_id,
        session_id: new_appointment.session_id,
        notified: false,
        updated_at: nowIso,
        user_id: effective_user_id,
      };
      set_appointments((prevAppointments) => [
        ...prevAppointments,
        newAppointmentObject,
      ]);
      set_selected_date(appointmentDate);
      set_calendar_view_date(appointmentDate);
    }
    showFeedback(
      editing_appointment
        ? "تم تعديل الموعد بنجاح."
        : "تم حفظ الموعد بنجاح.",
      "success",
    );
    handle_close_appointment_modal();
  };

  const open_delete_appointment_modal = (appointment: Appointment) => {
    confirm({
      title: "تأكيد حذف الموعد",
      message: `هل أنت متأكد من حذف موعد "${appointment.title}"؟\nهذا الإجراء لا يمكن التراجع عنه.`,
      confirmText: "نعم، قم بالحذف",
      cancelText: "إلغاء",
      variant: "danger",
      onConfirm: () => {
        delete_appointment(appointment.id);
      },
    });
  };

  const open_delete_task_modal = (task: AdminTask) => {
    confirm({
      title: "تأكيد حذف المهمة",
      message: `هل أنت متأكد من حذف مهمة "${task.task}"؟\nهذا الإجراء لا يمكن التراجع عنه.`,
      confirmText: "نعم، قم بالحذف",
      cancelText: "إلغاء",
      variant: "danger",
      onConfirm: () => {
        delete_admin_task(task.id);
      },
    });
  };

  const handle_toggle_task_complete = (id: string) => {
    const taskToToggle = admin_tasks.find((t) => t.id === id);
    if (!taskToToggle) return;
    if (
      !canAccessSpecificRecord({
        table: "admin_tasks",
        record: taskToToggle,
        permissions,
        profile: current_user_profile,
        expectedOfficeOwnerId: effective_user_id,
      })
    ) {
      showFeedback("ليس لديك صلاحية الوصول إلى هذه المهمة.", "error");
      return;
    }

    const newCompletedStatus = !taskToToggle.completed;

    set_admin_tasks((prev) =>
      prev.map((t) =>
        t.id === id
          ? {
              ...t,
              completed: newCompletedStatus,
              updated_at: new Date().toISOString(),
            }
          : t,
      ),
    );

    if (!visibility_state.canViewCases || !visibility_state.canViewClients) {
      return;
    }

    // Sync with CaseTask
    let foundCaseId = taskToToggle.case_id;

    // Search for case_id if it's missing in admin_tasks
    if (!foundCaseId) {
      for (const client of clients) {
        for (const caseItem of client.cases) {
          if (caseItem.tasks?.some((t) => t.id === id)) {
            foundCaseId = caseItem.id;
            break;
          }
        }
        if (foundCaseId) break;
      }
    }

    if (foundCaseId) {
      set_clients((prevClients) =>
        prevClients.map((client) => ({
          ...client,
          cases: client.cases.map((caseItem) =>
            caseItem.id === foundCaseId
              ? {
                  ...caseItem,
                  tasks: caseItem.tasks.map((task) =>
                    task.id === id
                      ? { ...task, completed: newCompletedStatus }
                      : task,
                  ),
                }
              : caseItem,
          ),
        })),
      );
    }
  };

  const handle_assignee_change = (taskId: string, newAssignee: string) => {
    if (!permissions.can_edit_admin_task || visibility_state.isManagerRestricted) {
      set_editing_assignee_task_id(null);
      return;
    }
    set_admin_tasks((prevTasks) =>
      prevTasks.map((t) =>
        t.id === taskId
          ? {
              ...t,
              assignee: newAssignee,
              updated_at: new Date().toISOString(),
            }
          : t,
      ),
    );
    set_editing_assignee_task_id(null);
  };

  const handle_share_task = (task: AdminTask) => {
    const lines = [
      `*مهمة إدارية:*`,
      `*المهمة:* ${task.task}`,
      `*المكان:* ${task.location || "غير محدد"}`,
      task.due_date ? `*تاريخ الاستحقاق:* ${format_date(task.due_date)}` : `*تاريخ الاستحقاق:* غير محدد`,
      `*الأهمية:* ${importance_map_admin_tasks[task.importance]?.text}`,
      `*المسؤول:* ${task.assignee || "غير محدد"}`,
    ];
    if (task.image_url) {
      lines.push(`*ملاحظة:* يوجد صورة مرفقة مع هذه المهمة في التطبيق.`);
    }
    const message = lines.join("\n");

    share_via_whatsapp(message);
  };

  // ... (Drag and Drop Handlers remain the same)
  const handle_drag_start = (
    e: React.DragEvent,
    type: "task" | "group",
    id: string,
  ) => {
    e.stopPropagation();
    document.body.classList.add("grabbing");
    if (type === "task") {
      e.dataTransfer.setData("application/lawyer-app-task-id", id);
      e.dataTransfer.effectAllowed = "move";
      dragged_task_id.current = id;
    } else {
      e.dataTransfer.setData("application/lawyer-app-group-location", id);
      e.dataTransfer.effectAllowed = "move";
      set_dragged_group_location(id);
    }
    set_is_dragging(true);
  };
  const handle_drag_end = () => {
    document.body.classList.remove("grabbing");
    dragged_task_id.current = null;
    set_dragged_group_location(null);
    set_is_dragging(false);
    set_drag_over_task_id(null);
    set_drop_position(null);
    set_drag_over_location(null);
  };

  const handle_main_tab_drop = (targetType: "admin" | "office") => {
    const currentDraggedId = dragged_task_id.current;
    if (!currentDraggedId) return;

    set_admin_tasks((currentTasks) => {
      const updatedTasks = currentTasks.map((t) => ({ ...t }));
      const draggedTask = updatedTasks.find((t) => t.id === currentDraggedId);
      if (!draggedTask) return currentTasks;

      draggedTask.task_type = targetType;
      draggedTask.updated_at = new Date().toISOString();
      return updatedTasks;
    });

    if (targetType === "office") {
      set_active_task_tab("office_pending");
    } else {
      set_active_task_tab("pending");
    }
  };

  const handle_task_drop = (
    targetTaskId: string | null,
    targetLocation: string,
    position: "before" | "after",
  ) => {
    const currentDraggedId = dragged_task_id.current;
    if (!currentDraggedId) return;

    set_admin_tasks((currentTasks) => {
      const updatedTasks = currentTasks.map((t) => ({ ...t }));

      const draggedTask = updatedTasks.find((t) => t.id === currentDraggedId);
      if (!draggedTask) return currentTasks;

      const sourceLocation = draggedTask.location || "غير محدد";
      const isChangingGroup = sourceLocation !== targetLocation;

      draggedTask.location = targetLocation;
      draggedTask.updated_at = new Date().toISOString();

      let targetGroup = updatedTasks
        .filter((t) => (t.location || "غير محدد") === targetLocation)
        .sort((a, b) => (a.order_index || 0) - (b.order_index || 0));

      const draggedTaskIndexInTarget = targetGroup.findIndex(
        (t) => t.id === currentDraggedId,
      );
      if (draggedTaskIndexInTarget > -1) {
        targetGroup.splice(draggedTaskIndexInTarget, 1);
      }

      let insertIndex = targetGroup.length;
      if (targetTaskId) {
        const targetTaskIndexInTarget = targetGroup.findIndex(
          (t) => t.id === targetTaskId,
        );
        if (targetTaskIndexInTarget > -1) {
          insertIndex =
            position === "before"
              ? targetTaskIndexInTarget
              : targetTaskIndexInTarget + 1;
        }
      }

      targetGroup.splice(insertIndex, 0, draggedTask);

      targetGroup.forEach((task, index) => {
        const originalTask = updatedTasks.find((t) => t.id === task.id);
        if (originalTask && originalTask.order_index !== index) {
          originalTask.order_index = index;
          originalTask.updated_at = new Date().toISOString();
        }
      });

      if (isChangingGroup) {
        const sourceGroup = updatedTasks
          .filter(
            (t) =>
              (t.location || "غير محدد") === sourceLocation &&
              t.id !== currentDraggedId,
          )
          .sort((a, b) => (a.order_index || 0) - (b.order_index || 0));

        sourceGroup.forEach((task, index) => {
          const originalTask = updatedTasks.find((t) => t.id === task.id);
          if (originalTask && originalTask.order_index !== index) {
            originalTask.order_index = index;
            originalTask.updated_at = new Date().toISOString();
          }
        });
      }

      return updatedTasks;
    });
  };

  const handle_group_drag_over = (e: React.DragEvent) => {
    e.preventDefault();
  };
  const handle_group_drop = (e: React.DragEvent, targetLocation: string) => {
    e.preventDefault();
    const taskId = e.dataTransfer.getData("application/lawyer-app-task-id");
    if (taskId) {
      handle_task_drop(null, targetLocation, "after");
    }
  };

  // Session Handlers
  const handle_postpone_session = (
    sessionId: string,
    newDate: Date,
    newReason: string,
  ) => {
    const warning = postpone_session(
      sessionId,
      to_input_date_string(newDate),
      newReason,
    );
    if (warning) {
      showFeedback(warning, "warning");
    }
  };
  const handle_update_session = (
    sessionId: string,
    updatedFields: Partial<Session>,
  ) => {
    set_clients((currentClients) => {
      return currentClients.map((client) => ({
        ...client,
        updated_at: new Date().toISOString(),
        cases: client.cases.map((caseItem) => ({
          ...caseItem,
          updated_at: new Date().toISOString(),
          stages: caseItem.stages.map((stage) => {
            const sessionIndex = stage.sessions.findIndex(
              (s) => s.id === sessionId,
            );
            if (sessionIndex === -1) {
              return stage;
            }

            const original_session = stage.sessions[sessionIndex];
            const original_date = original_session?.date;

            const updatedSessions = stage.sessions.map((s, idx) => {
              if (s.id === sessionId) {
                const effectiveNextDate =
                  updatedFields.next_session_date !== undefined
                    ? updatedFields.next_session_date
                    : s.next_session_date;
                return {
                  ...s,
                  ...updatedFields,
                  is_postponed:
                    Boolean(s.is_postponed) ||
                    Boolean(updatedFields.is_postponed) ||
                    Boolean(effectiveNextDate),
                  updated_at: new Date().toISOString(),
                };
              }

              // Update the next session's date if next_session_date was changed
              if (idx === sessionIndex + 1 && updatedFields.next_session_date) {
                return {
                  ...s,
                  date: updatedFields.next_session_date,
                  updated_at: new Date().toISOString(),
                };
              }

              const is_previous_by_index = idx === sessionIndex - 1;
              const is_previous_by_date = s.next_session_date === original_date;
              if (is_previous_by_index || is_previous_by_date) {
                return {
                  ...s,
                  is_postponed: true,
                  next_session_date: updatedFields.date || s.next_session_date,
                  next_postponement_reason:
                    updatedFields.postponement_reason !== undefined
                      ? updatedFields.postponement_reason
                      : s.next_postponement_reason,
                  updated_at: new Date().toISOString(),
                };
              }
              return s;
            });

            const isFirst = sessionId.endsWith("-first");
            const newFirstDate = isFirst && updatedFields.date !== undefined ? updatedFields.date : stage.first_session_date;
            const newCourt = isFirst && updatedFields.court !== undefined ? updatedFields.court : stage.court;
            const newCaseNumber = isFirst && updatedFields.case_number !== undefined ? updatedFields.case_number : stage.case_number;

            return {
              ...stage,
              first_session_date: newFirstDate,
              court: newCourt,
              case_number: newCaseNumber,
              sessions: updatedSessions,
              updated_at: new Date().toISOString(),
            };
          }),
        })),
      }));
    });
  };
  const handle_open_decide_modal = (session: Session) => {
    if (!session.stage_id) {
      console.error("Cannot decide session: stage_id is missing.", session);
      return;
    }
    const decisionCtx = findSessionDecisionContext(clients, session);
    const foundStage = decisionCtx.stage;
    if (!foundStage) {
      console.error(
        "Cannot decide session: Corresponding stage not found for stage_id:",
        session.stage_id,
      );
      return;
    }
    decide_submitting_ref.current = false;
    set_decide_form_data({
      decision_number: foundStage.decision_number || "",
      decision_summary: foundStage.decision_summary || "",
      decision_notes: foundStage.decision_notes || "",
    });
    set_decide_modal({ is_open: true, session, stage: foundStage });
  };
  const handle_close_decide_modal = () => {
    decide_submitting_ref.current = false;
    set_decide_modal({ is_open: false });
  };
  const handle_decide_submit = (e: React.FormEvent) => {
    e.preventDefault();
    const { session, stage } = decide_modal;
    if (!decide_modal.is_open || !session || !stage) return;
    if (decide_submitting_ref.current) return;
    decide_submitting_ref.current = true;

    const decisionCtx = findSessionDecisionContext(clients, session);
    const liveStage = decisionCtx.stage || stage;
    const previousDecisionDate = liveStage.decision_date;
    const nextDecisionDate = liveStage.decision_date || session.date;

    set_clients((currentClients) =>
      currentClients.map((client) => ({
        ...client,
        updated_at: new Date().toISOString(),
        cases: client.cases.map((c) => ({
          ...c,
          updated_at: new Date().toISOString(),
          stages: c.stages.map((st) => {
            if (st.id === liveStage.id) {
              return {
                ...st,
                decision_date: st.decision_date || session.date,
                decision_number: decide_form_data.decision_number,
                decision_summary: decide_form_data.decision_summary,
                decision_notes: decide_form_data.decision_notes,
                updated_at: new Date().toISOString(),
              };
            }
            return st;
          }),
        })),
      })),
    );
    handle_close_decide_modal();
    showFeedback("تم تسجيل حسم الجلسة بنجاح.", "success");

    if (
      shouldPromptAppealReminder({
        previousDecisionDate,
        nextDecisionDate,
        canAddAppointment: Boolean(permissions.can_add_admin_task),
        canViewAgenda: Boolean(permissions.can_view_agenda),
      })
    ) {
      const prefill = buildAppealAppointmentPrefill({
        session,
        stage: liveStage,
        caseItem: decisionCtx.caseItem,
        client: decisionCtx.client,
        isManagerRestricted: visibility_state.isManagerRestricted,
        currentUserFullName: current_user_profile?.full_name,
      });

      confirm({
        title: APPEAL_REMINDER_PROMPT_TITLE,
        message: APPEAL_REMINDER_PROMPT_MESSAGE,
        confirmText: APPEAL_REMINDER_CONFIRM_TEXT,
        cancelText: APPEAL_REMINDER_CANCEL_TEXT,
        variant: "default",
        onConfirm: () => {
          open_prefilled_appointment_modal(prefill);
        },
      });
    }
  };

  const handle_date_select = (date: Date) => {
    set_selected_date(date);
    set_view_mode("daily");
  };
  const handle_show_todays_agenda = () => {
    const today = new Date();
    set_selected_date(today);
    set_calendar_view_date(today);
    set_view_mode("daily");
  };
  const get_title = () => {
    switch (view_mode) {
      case "unpostponed":
        return "الجلسات غير المرحلة";
      case "upcoming":
        return `الجلسات القادمة (بعد ${format_date(selected_date)})`;
      case "daily":
      default:
        return `جدول أعمال يوم: ${format_date(selected_date)}`;
    }
  };

  const handle_appointment_context_menu = (
    event: React.MouseEvent,
    appointment: Appointment,
  ) => {
    const menuItems: MenuItem[] = [
      {
        label: "إرسال إلى المهام الإدارية",
        icon: <BuildingLibraryIcon className="w-4 h-4" />,
        onClick: () => {
          const contextLine = buildAppointmentSubtitle(appointment);
          const description = [
            `متابعة موعد "${appointment.title}" يوم ${format_date(appointment.date)} الساعة ${format_time(appointment.time)}.`,
            contextLine ? contextLine : null,
            appointment.notes ? `ملاحظات: ${appointment.notes}` : null,
            `المكلف: ${appointment.assignee || "غير محدد"}.`,
            `الأهمية: ${importance_map[appointment.importance]?.text}.`,
          ]
            .filter(Boolean)
            .join("\n");
          on_open_admin_task_modal({
            task: description,
            assignee: appointment.assignee,
            importance: appointment.importance,
            ...(appointment.case_id ? { case_id: appointment.case_id } : {}),
          });
        },
      },
      {
        label: "مشاركة عبر واتساب",
        icon: <ShareIcon className="w-4 h-4" />,
        onClick: () => {
          const message = [
            `*موعد:* ${appointment.title}`,
            appointment.client_name ? `*الموكل:* ${appointment.client_name}` : null,
            appointment.case_subject ? `*القضية:* ${appointment.case_subject}` : null,
            appointment.case_number ? `*رقم الأساس:* ${appointment.case_number}` : null,
            appointment.court ? `*المحكمة:* ${appointment.court}` : null,
            `*التاريخ:* ${format_date(appointment.date)}`,
            `*الوقت:* ${format_time(appointment.time)}`,
            `*المسؤول:* ${appointment.assignee || "غير محدد"}`,
            `*الأهمية:* ${importance_map[appointment.importance]?.text}`,
            appointment.notes ? `*ملاحظات:* ${appointment.notes}` : null,
          ]
            .filter(Boolean)
            .join("\n");
          share_via_whatsapp(message);
        },
      },
    ];
    show_context_menu(event, menuItems);
  };
  const handle_session_context_menu = (
    event: React.MouseEvent,
    session: Session,
  ) => {
    const canSeeDetails =
      visibility_state.canViewCases && visibility_state.canViewClients;
    let client, caseItem, stage;
    if (canSeeDetails) {
      for (const c of clients) {
        for (const cs of c.cases) {
          const s = cs.stages.find((st) => st.id === session.stage_id);
          if (s) {
            client = c;
            caseItem = cs;
            stage = s;
            break;
          }
        }
        if (stage) break;
      }
    }
    let description = "";
    let message = "";
    if (canSeeDetails && client && caseItem && stage) {
      const details = [
        `*الموكل:* ${client.name}`,
        `*الخصم:* ${caseItem.opponent_name}`,
        `*القضية:* ${caseItem.subject}`,
        `*المحكمة:* ${stage.court}`,
        `*رقم الأساس:* ${stage.case_number}`,
        `*تاريخ الجلسة:* ${format_date(session.date)}`,
        `*المكلف بالحضور:* ${session.assignee || "غير محدد"}`,
        `*سبب التأجيل السابق:* ${session.postponement_reason || "لا يوجد"}`,
      ];
      if (session.stage_decision_date) {
        details.push("---");
        details.push(`*تم حسم المرحلة:*`);
        details.push(
          `*تاريخ الحسم:* ${format_date(session.stage_decision_date)}`,
        );
        if (stage.decision_number)
          details.push(`*رقم القرار:* ${stage.decision_number}`);
        if (stage.decision_summary)
          details.push(`*ملخص القرار:* ${stage.decision_summary}`);
      }
      description = `متابعة جلسة قضائية:\n- ${details.join("\n- ")}`;
      message = `*ملخص جلسة قضائية:*\n${details.join("\n")}`;
    } else {
      const safeClientLabel = visibility_state.canViewClients
        ? session.client_name
        : "موكل مقيد";
      const safePartiesLine = session.opponent_name
        ? `${safeClientLabel} ضد ${session.opponent_name}`
        : safeClientLabel;
      description = `متابعة جلسة قضائية (${safePartiesLine}) يوم ${format_date(session.date)} في محكمة ${session.court} (أساس: ${session.case_number}).\nسبب التأجيل السابق: ${session.postponement_reason || "لا يوجد"}.\nالمكلف بالحضور: ${session.assignee}.`;
      message = [
        `*جلسة قضائية:*`,
        `*القضية:* ${safePartiesLine}`,
        `*المحكمة:* ${session.court} (أساس: ${session.case_number})`,
        `*التاريخ:* ${format_date(session.date)}`,
        `*المسؤول:* ${session.assignee || "غير محدد"}`,
        `*سبب التأجيل السابق:* ${session.postponement_reason || "لا يوجد"}`,
      ].join("\n");
    }
    const isCaseOnHold = (session as any).case_status === "on_hold" || caseItem?.status === "on_hold";
    const menuItems: MenuItem[] = [];
    if (canSeeDetails && on_navigate_to_case) {
      menuItems.push({
        label: "الانتقال إلى تفاصيل القضية",
        icon: <FolderOpenIcon className="w-4 h-4 text-blue-600" />,
        onClick: () => {
          handle_navigate_to_case(session);
        },
      });
    }
    if (canSeeDetails && permissions.can_edit_case) {
      menuItems.push({
        label: isCaseOnHold ? "استئناف متابعة القضية" : "وقف المتابعة للقضية",
        icon: isCaseOnHold ? (
          <PlayCircleIcon className="w-4 h-4 text-emerald-600" />
        ) : (
          <PauseCircleIcon className="w-4 h-4 text-amber-600" />
        ),
        onClick: () => {
          handle_toggle_case_hold(session);
        },
      });
    }
    if (permissions.can_add_admin_task) {
      menuItems.push({
        label: "إرسال إلى المهام الإدارية",
        icon: <BuildingLibraryIcon className="w-4 h-4" />,
        onClick: () => {
          on_open_admin_task_modal({
            task: description,
            assignee: visibility_state.isManagerRestricted
              ? current_user_profile?.full_name || session.assignee
              : session.assignee,
          });
        },
      });
    }
    menuItems.push({
      label: "مشاركة عبر واتساب",
      icon: <ShareIcon className="w-4 h-4" />,
      onClick: () => {
        share_via_whatsapp(message);
      },
    });
    show_context_menu(event, menuItems);
  };

  // Memos
  const overdue_sessions = React.useMemo(() => {
    return unpostponed_sessions.filter((s) => is_before_today(s.date));
  }, [unpostponed_sessions]);

  const daily_data = React.useMemo(
    () => ({
      daily_sessions: all_sessions.filter((s) =>
        is_same_day(s.date, selected_date),
      ),
      daily_appointments: appointments.filter((a) =>
        is_same_day(a.date, selected_date),
      ),
    }),
    [selected_date, all_sessions, appointments],
  );
  const upcoming_sessions = React.useMemo(() => {
    const tomorrow = new Date(selected_date);
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(0, 0, 0, 0);
    return unpostponed_sessions
      .filter((s) => safe_revive_date(s.date) >= tomorrow)
      .sort(
        (a, b) =>
          safe_revive_date(a.date).getTime() -
          safe_revive_date(b.date).getTime(),
      );
  }, [unpostponed_sessions, selected_date]);
  const targetType = active_task_tab.startsWith("office") ? "office" : "admin";

  const grouped_tasks: Record<string, AdminTask[]> = React.useMemo(() => {
    const isCompleted = active_task_tab === "completed" || active_task_tab === "office_completed";

    const filtered = admin_tasks.filter((task) => {
      const taskType = task.task_type || "admin";
      if (taskType !== targetType) return false;

      const searchLower = debounced_admin_task_search.toLowerCase();
      const matchesSearch =
        searchLower === "" ||
        task.task.toLowerCase().includes(searchLower) ||
        (task.assignee && task.assignee.toLowerCase().includes(searchLower)) ||
        (task.location && task.location.toLowerCase().includes(searchLower));
      return task.completed === isCompleted && matchesSearch;
    });

    filtered.sort(
      (a, b) => (a.order_index ?? Infinity) - (b.order_index ?? Infinity),
    );

    return filtered.reduce(
      (acc, task) => {
        const location = task.location || "غير محدد";
        if (!acc[location]) {
          acc[location] = [];
        }
        acc[location].push(task);
        return acc;
      },
      {} as Record<string, AdminTask[]>,
    );
  }, [admin_tasks, active_task_tab, debounced_admin_task_search]);

  const office_tasks_list = React.useMemo(() => {
    const isCompleted = active_task_tab === "office_completed";
    return admin_tasks
      .filter((task) => {
        const taskType = task.task_type || "admin";
        if (taskType !== "office") return false;
        const searchLower = debounced_admin_task_search.toLowerCase();
        const matchesSearch =
          searchLower === "" ||
          task.task.toLowerCase().includes(searchLower) ||
          (task.assignee && task.assignee.toLowerCase().includes(searchLower));
        return task.completed === isCompleted && matchesSearch;
      })
      .sort((a, b) => (a.order_index ?? Infinity) - (b.order_index ?? Infinity));
  }, [admin_tasks, active_task_tab, debounced_admin_task_search]);

  React.useEffect(() => {
    const allKnownLocations = new Set(Object.keys(grouped_tasks));
    const currentSavedOrder = saved_location_order || [];
    const ordered = currentSavedOrder.filter((loc) =>
      allKnownLocations.has(loc),
    );
    const orderedSet = new Set(ordered);
    let changed = false;
    allKnownLocations.forEach((loc) => {
      if (!orderedSet.has(loc)) {
        ordered.push(loc);
        changed = true;
      }
    });
    if (changed || ordered.length !== currentSavedOrder.length) {
      set_saved_location_order(ordered);
    }
    set_location_order(ordered);
  }, [grouped_tasks, saved_location_order, set_saved_location_order]);
  React.useEffect(() => {
    if (active_location_tab && location_order.includes(active_location_tab)) {
      return;
    }
    if (location_order.length > 0) {
      set_active_location_tab(location_order[0]);
    } else {
      set_active_location_tab("");
    }
  }, [location_order, active_location_tab]);

  const handle_admin_task_context_menu = (
    event: React.MouseEvent,
    task: AdminTask,
  ) => {
    const menuItems: MenuItem[] = [
      {
        label: "مشاركة عبر واتساب",
        icon: <ShareIcon className="w-4 h-4" />,
        onClick: () => handle_share_task(task),
      },
    ];
    show_context_menu(event, menuItems);
  };

  const admin_task_long_press_timer = React.useRef<number | null>(null);
  const handle_admin_task_touch_start = (
    e: React.TouchEvent,
    task: AdminTask,
  ) => {
    admin_task_long_press_timer.current = window.setTimeout(() => {
      const touch = e.touches[0];
      const mockEvent = {
        preventDefault: () => e.preventDefault(),
        clientX: touch.clientX,
        clientY: touch.clientY,
      };
      handle_admin_task_context_menu(mockEvent as any, task);
    }, 500);
  };
  const handle_admin_task_touch_end = () => {
    if (admin_task_long_press_timer.current !== null) {
      window.clearTimeout(admin_task_long_press_timer.current);
      admin_task_long_press_timer.current = null;
    }
  };

  const render_task_item = (task: AdminTask, location: string) => {
    let taskAudio = task.audio_url;
    let cleanTaskText = task.task || "";
    if (!taskAudio && cleanTaskText.includes("<!--AUDIO:")) {
      const matchAudio = cleanTaskText.match(/<!--AUDIO:([\s\S]*?)-->/);
      if (matchAudio) taskAudio = matchAudio[1];
    }
    if (cleanTaskText.includes("<!--AUDIO:")) {
      cleanTaskText = cleanTaskText.replace(/<!--AUDIO:[\s\S]*?-->/g, "").trim();
    }
    let taskImg = task.image_url;
    if (!taskImg && cleanTaskText.includes("<!--IMG:")) {
      const matchImg = cleanTaskText.match(/<!--IMG:([\s\S]*?)-->/);
      if (matchImg) taskImg = matchImg[1];
    }
    if (cleanTaskText.includes("<!--IMG:")) {
      cleanTaskText = cleanTaskText.replace(/<!--IMG:[\s\S]*?-->/g, "").trim();
    }

    const canEditAssigneeInline =
      active_task_tab === "pending" &&
      Boolean(permissions.can_edit_admin_task) &&
      !visibility_state.isManagerRestricted;

    return (
      <div
        key={task.id}
        draggable={(active_task_tab === "pending" || active_task_tab === "office_pending") && Boolean(permissions.can_edit_admin_task)}
        onDragStart={(e) => handle_drag_start(e, "task", task.id)}
        onDragEnd={handle_drag_end}
        onDragOver={(e) => {
          if (
            (active_task_tab !== "pending" && active_task_tab !== "office_pending") ||
            !dragged_task_id.current ||
            dragged_task_id.current === task.id
          )
            return;
          e.preventDefault();
          set_drag_over_task_id(task.id);
          const rect = e.currentTarget.getBoundingClientRect();
          const midpoint = rect.top + rect.height / 2;
          set_drop_position(e.clientY < midpoint ? "before" : "after");
        }}
        onDragLeave={() => {
          set_drag_over_task_id(null);
          set_drop_position(null);
        }}
        onDrop={(e) => {
          if ((active_task_tab !== "pending" && active_task_tab !== "office_pending") || !drop_position) return;
          e.preventDefault();
          e.stopPropagation();
          handle_task_drop(task.id, location, drop_position);
          set_drag_over_task_id(null);
          set_drop_position(null);
        }}
        onContextMenu={(e) => handle_admin_task_context_menu(e, task)}
        onTouchStart={(e) => handle_admin_task_touch_start(e, task)}
        onTouchEnd={handle_admin_task_touch_end}
        onTouchMove={handle_admin_task_touch_end}
        className={`relative p-3 border rounded-lg transition-all duration-150 ${dragged_task_id.current === task.id ? "opacity-40 scale-95" : "opacity-100 scale-100"} ${task.completed ? "bg-green-50/70 border-green-200" : "bg-white border-gray-200 hover:bg-gray-50 hover:shadow-sm"} ${(active_task_tab === "pending" || active_task_tab === "office_pending") && permissions.can_edit_admin_task ? "cursor-move" : ""}`}
      >
        {drag_over_task_id === task.id && drop_position === "before" && (
          <div className="absolute top-0 left-0 right-0 h-1 bg-blue-500 rounded-full z-10"></div>
        )}
        <div className="flex items-start gap-3">
          <div className="flex-shrink-0 pt-1">
            <input
              type="checkbox"
              checked={task.completed}
              onChange={() => handle_toggle_task_complete(task.id)}
              className="w-5 h-5 text-blue-600 bg-gray-100 border-gray-300 rounded focus:ring-blue-500 cursor-pointer"
            />
          </div>
          <div className="flex-grow min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <p
                className={`font-medium text-base whitespace-pre-wrap ${task.completed ? "line-through text-gray-500" : "text-gray-900"}`}
              >
                {cleanTaskText || (taskAudio ? "مهمة صوتية" : "مهمة إدارية")}
              </p>
              {taskAudio && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800 border border-emerald-200">
                  <MicrophoneIcon className="w-3.5 h-3.5 text-emerald-600" />
                  <span>مهمة صوتية</span>
                </span>
              )}
            </div>
            {task.case_id && visibility_state.canViewCases && visibility_state.canViewClients && (
              <div className="text-xs text-blue-800 bg-blue-100 rounded-full px-2 py-0.5 mt-1 flex items-center gap-1 w-fit font-medium">
                <ScaleIcon className="w-3 h-3" />
                <span>
                  القضية:{" "}
                  {clients
                    .flatMap((c) => c.cases)
                    .find((cs) => cs.id === task.case_id)?.subject || "غير معروف"}
                </span>
              </div>
            )}
            {taskImg && (
              <div className="mt-2">
                <img
                  src={taskImg}
                  alt="صورة المهمة"
                  onClick={(e) => {
                    e.stopPropagation();
                    set_selected_task_image_url(taskImg!);
                  }}
                  className="w-24 h-24 sm:w-32 sm:h-32 object-cover rounded-lg border border-gray-200 cursor-pointer hover:opacity-90 hover:shadow-md transition-all"
                />
              </div>
            )}
            {taskAudio && (
              <div
                className="mt-2.5 max-w-md w-full"
                onClick={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                onTouchStart={(e) => e.stopPropagation()}
              >
                <AudioPlayer src={taskAudio} />
              </div>
            )}
          <div className="mt-2 flex items-center gap-x-4 gap-y-2 text-sm text-gray-600">
            {" "}
            <div
              className="flex items-center gap-1.5"
              onClick={() =>
                canEditAssigneeInline &&
                set_editing_assignee_task_id(task.id)
              }
            >
              {" "}
              <UserIcon className="w-4 h-4 text-gray-400" />{" "}
              {canEditAssigneeInline && editing_assignee_task_id === task.id ? (
                <select
                  value={task.assignee}
                  onChange={(e) =>
                    handle_assignee_change(task.id, e.target.value)
                  }
                  onBlur={() => set_editing_assignee_task_id(null)}
                  className="p-1 border rounded bg-white text-sm focus:ring-blue-500 focus:border-blue-500"
                  autoFocus
                >
                  {Array.from(
                    new Set(
                      assistants.map((a) => (typeof a === "string" ? a : a.name)),
                    ),
                  ).map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              ) : (
                <span
                  className={
                    canEditAssigneeInline
                      ? "cursor-pointer hover:text-blue-600"
                      : ""
                  }
                >
                  {" "}
                  {task.assignee || "-"}{" "}
                </span>
              )}
            </div>
            {task.due_date && (
              <div className="flex items-center gap-1.5">
                <CalendarIcon className="w-4 h-4 text-gray-400" />
                <span>{format_date(task.due_date)}</span>
              </div>
            )}
            <div className="flex items-center gap-1.5">
              {" "}
              <span
                className={`px-2 py-1 text-xs font-semibold rounded-full ${importance_map_admin_tasks[task.importance]?.className}`}
              >
                {" "}
                {importance_map_admin_tasks[task.importance]?.text}{" "}
              </span>{" "}
            </div>{" "}
          </div>{" "}
        </div>{" "}
        <div className="flex flex-col sm:flex-row items-center gap-0 sm:gap-1 flex-shrink-0">
          {" "}
          <button
            onClick={() => handle_share_task(task)}
            className="p-2 text-gray-500 hover:bg-gray-100 hover:text-green-600 rounded-full"
            title="مشاركة عبر واتساب"
          >
            <ShareIcon className="w-4 h-4" />
          </button>
          {permissions.can_edit_admin_task && (
            <button
              onClick={() => on_open_admin_task_modal(task)}
              className="p-2 text-gray-500 hover:bg-gray-100 hover:text-blue-600 rounded-full"
            >
              <PencilIcon className="w-4 h-4" />
            </button>
          )}
          {permissions.can_delete_admin_task && (
            <button
              onClick={() => open_delete_task_modal(task)}
              className="p-2 text-gray-500 hover:bg-gray-100 hover:text-red-600 rounded-full"
            >
              <TrashIcon className="w-4 h-4" />
            </button>
          )}
        </div>{" "}
      </div>{" "}
      {drag_over_task_id === task.id && drop_position === "after" && (
        <div className="absolute bottom-0 left-0 right-0 h-1 bg-blue-500 rounded-full z-10"></div>
      )}{" "}
    </div>
  );
};

  return (
    <div className="space-y-6">
      {/* Gentle Trial Expiration Reminder Banner (10 days warning, repeats every 2 days) */}
      <TrialReminderBanner
        user_profile={current_user_profile}
        on_contact_admin={(message, phone) => share_via_whatsapp(message, phone)}
      />

      {main_view === "agenda" && (
        <div className="grid grid-cols-1 lg:grid-cols-3 print:block gap-6 animate-fade-in">
          <div className="lg:col-span-1 bg-white p-4 rounded-lg shadow space-y-4 no-print overflow-visible">
            <Calendar
              onDateSelect={handle_date_select}
              selectedDate={selected_date}
              sessions={all_sessions}
              appointments={appointments}
              currentDate={calendar_view_date}
              setCurrentDate={set_calendar_view_date}
            />
            <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
              <div className="relative">
                <button
                  onClick={() => set_view_mode("unpostponed")}
                  className={`w-full min-h-[48px] flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 px-1 sm:px-4 py-1.5 sm:py-2 text-white rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-red-500 focus:ring-opacity-50 font-semibold ${view_mode === "unpostponed" ? "bg-red-700" : "bg-red-600 hover:bg-red-700"}`}
                >
                  <ExclamationTriangleIcon className="w-4 h-4 sm:w-5 sm:h-5" />
                  <span className="text-[11px] sm:text-sm text-center leading-tight">
                    غير مرحلة
                  </span>
                </button>
                {overdue_sessions.length > 0 && (
                  <span
                    className="absolute -top-2 -start-2 flex h-5 w-5 items-center justify-center rounded-full bg-yellow-400 text-black text-[10px] sm:text-xs font-bold ring-2 ring-white animate-pulse"
                    title={`${overdue_sessions.length} جلسات غير مرحلة`}
                  >
                    {overdue_sessions.length}
                  </span>
                )}
              </div>
              <button
                onClick={handle_show_todays_agenda}
                className={`w-full min-h-[48px] flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 px-1 sm:px-4 py-1.5 sm:py-2 text-white rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-orange-500 focus:ring-opacity-50 font-semibold ${view_mode === "daily" ? "bg-orange-600" : "bg-orange-500 hover:bg-orange-600"}`}
              >
                <CalendarIcon className="w-4 h-4 sm:w-5 sm:h-5" />
                <span className="text-[11px] sm:text-sm text-center leading-tight">
                  أجندة اليوم
                </span>
              </button>
              <button
                onClick={() => set_view_mode("upcoming")}
                className={`w-full min-h-[48px] flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 px-1 sm:px-4 py-1.5 sm:py-2 text-white rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-green-500 focus:ring-opacity-50 font-semibold ${view_mode === "upcoming" ? "bg-green-700" : "bg-green-600 hover:bg-green-700"}`}
              >
                <ChevronLeftIcon className="w-4 h-4 sm:w-5 sm:h-5" />
                <span className="text-[11px] sm:text-sm text-center leading-tight">
                  القادمة
                </span>
              </button>
            </div>
          </div>

          <div className="lg:col-span-2 space-y-5 sm:space-y-6">
            <div id="print-section">
              <div className="mb-3 sm:mb-4 flex flex-col gap-3">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <h2 className="text-lg sm:text-2xl font-bold text-gray-800">{get_title()}</h2>
                  <TasksSessionsViewToggle
                    context="agenda"
                    viewMode={assistant_view_mode}
                    visibilityState={visibility_state}
                    onChange={set_assistant_view_mode}
                  />
                </div>
              </div>
              <div className="space-y-6">
                {view_mode === "daily" && (
                  <>
                    <div className="bg-white rounded-lg shadow overflow-hidden print:overflow-visible">
                      <h3 className="text-lg font-bold p-4 bg-gray-50 border-b">
                        جدول الجلسات
                      </h3>
                      {visibility_state.canViewSessions ? (
                        <SessionsTable
                          sessions={daily_data.daily_sessions}
                          onPostpone={
                            permissions.can_postpone_session
                              ? handle_postpone_session
                              : undefined
                          }
                          onUpdate={
                            permissions.can_edit_session && visibility_state.canViewCases && visibility_state.canViewClients
                              ? handle_update_session
                              : undefined
                          }
                          onEdit={
                            permissions.can_edit_session && visibility_state.canViewCases && visibility_state.canViewClients
                              ? handle_edit_session
                              : undefined
                          }
                          onDecide={
                            permissions.can_decide_session && visibility_state.canViewCases && visibility_state.canViewClients
                              ? handle_open_decide_modal
                              : undefined
                          }
                          assistants={assistants.map((a) =>
                            typeof a === "string" ? a : a.name,
                          )}
                          allowPostponingPastSessions={true}
                          onContextMenu={handle_session_context_menu}
                          onNavigateToCase={
                            visibility_state.canViewCases && visibility_state.canViewClients
                              ? handle_navigate_to_case
                              : undefined
                          }
                        />
                      ) : (
                        <p className="p-6 text-center text-sm text-gray-500">
                          ليس لديك صلاحية الاطلاع على الجلسات.
                        </p>
                      )}
                    </div>
                    <AppointmentsTable
                      appointments={daily_data.daily_appointments}
                      on_add_appointment={
                        permissions.can_add_admin_task
                          ? handle_open_add_appointment_modal
                          : () => {}
                      }
                      on_edit={
                        permissions.can_edit_admin_task
                          ? handle_open_edit_appointment_modal
                          : () => {}
                      }
                      on_delete={
                        permissions.can_delete_admin_task
                          ? open_delete_appointment_modal
                          : () => {}
                      }
                      on_context_menu={handle_appointment_context_menu}
                      on_toggle_complete={handle_toggle_appointment_complete}
                    />
                  </>
                )}
                {view_mode === "unpostponed" && (
                  <div className="bg-white rounded-lg shadow overflow-hidden print:overflow-visible">
                    {visibility_state.canViewSessions ? (
                      <SessionsTable
                        sessions={overdue_sessions}
                        onPostpone={
                          permissions.can_postpone_session
                            ? handle_postpone_session
                            : undefined
                        }
                        onUpdate={
                          permissions.can_edit_session && visibility_state.canViewCases && visibility_state.canViewClients
                            ? handle_update_session
                            : undefined
                        }
                        onEdit={
                          permissions.can_edit_session && visibility_state.canViewCases && visibility_state.canViewClients
                            ? handle_edit_session
                            : undefined
                        }
                        onDecide={
                          permissions.can_decide_session && visibility_state.canViewCases && visibility_state.canViewClients
                            ? handle_open_decide_modal
                            : undefined
                        }
                        assistants={assistants.map((a) =>
                          typeof a === "string" ? a : a.name,
                        )}
                        allowPostponingPastSessions={true}
                        showSessionDate={true}
                        onContextMenu={handle_session_context_menu}
                        onNavigateToCase={
                          visibility_state.canViewCases && visibility_state.canViewClients
                            ? handle_navigate_to_case
                            : undefined
                        }
                      />
                    ) : (
                      <p className="p-6 text-center text-sm text-gray-500">
                        ليس لديك صلاحية الاطلاع على الجلسات.
                      </p>
                    )}
                  </div>
                )}
                {view_mode === "upcoming" && (
                  <div className="bg-white rounded-lg shadow overflow-hidden print:overflow-visible">
                    {visibility_state.canViewSessions ? (
                      <SessionsTable
                        sessions={upcoming_sessions}
                        onPostpone={
                          permissions.can_postpone_session
                            ? handle_postpone_session
                            : undefined
                        }
                        onUpdate={
                          permissions.can_edit_session && visibility_state.canViewCases && visibility_state.canViewClients
                            ? handle_update_session
                            : undefined
                        }
                        onEdit={
                          permissions.can_edit_session && visibility_state.canViewCases && visibility_state.canViewClients
                            ? handle_edit_session
                            : undefined
                        }
                        onDecide={
                          permissions.can_decide_session && visibility_state.canViewCases && visibility_state.canViewClients
                            ? handle_open_decide_modal
                            : undefined
                        }
                        assistants={assistants.map((a) =>
                          typeof a === "string" ? a : a.name,
                        )}
                        showSessionDate={true}
                        onContextMenu={handle_session_context_menu}
                        onNavigateToCase={
                          visibility_state.canViewCases && visibility_state.canViewClients
                            ? handle_navigate_to_case
                            : undefined
                        }
                      />
                    ) : (
                      <p className="p-6 text-center text-sm text-gray-500">
                        ليس لديك صلاحية الاطلاع على الجلسات.
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {main_view === "admin_tasks" && !visibility_state.canViewTasks && (
        <div className="bg-white p-8 rounded-lg shadow text-center space-y-2 no-print">
          <h2 className="text-lg font-bold text-gray-800">المهام</h2>
          <p className="text-sm text-gray-500">
            ليس لديك صلاحية الاطلاع على المهام الإدارية.
          </p>
        </div>
      )}

      {main_view === "admin_tasks" && visibility_state.canViewTasks && (
        <div className="bg-white p-3 sm:p-6 rounded-lg shadow space-y-4 no-print animate-fade-in">
          <div className="md:sticky md:-top-4 z-20 bg-white pt-2 sm:pt-4 pb-3 space-y-3 sm:space-y-4 -mx-3 px-3 sm:-mx-6 sm:px-6 shadow-sm border-b border-gray-200 rounded-t-lg">
            <div className="flex flex-col sm:flex-row justify-between items-stretch sm:items-center gap-3 sm:gap-4">
              <div className="flex items-center justify-between sm:justify-start gap-3 sm:gap-4">
                <h2 className="text-xl sm:text-2xl font-bold">
                  المهام
                </h2>
                {permissions.can_add_admin_task && (
                  <button
                    onClick={() => {
                      const isOffice = active_task_tab.startsWith("office");
                      on_open_admin_task_modal({
                        task_type: isOffice ? "office" : "admin",
                        location: active_location_tab || "",
                      });
                    }}
                    className="flex items-center gap-1.5 px-3.5 sm:px-4 min-h-[42px] py-2 bg-blue-600 text-white font-semibold rounded-lg hover:bg-blue-700 transition-colors text-xs sm:text-sm shadow-xs"
                  >
                    <PlusIcon className="w-4 h-4 sm:w-5 sm:h-5" />
                    <span>مهمة جديدة</span>
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2 sm:gap-4">
                <div className="flex items-center gap-1 p-1 bg-gray-200 rounded-lg shrink-0">
                  <button
                    onClick={() => set_admin_tasks_layout("horizontal")}
                    className={`min-w-[38px] min-h-[38px] flex items-center justify-center rounded-md transition-colors ${admin_tasks_layout === "horizontal" ? "bg-white shadow-sm" : "hover:bg-gray-300"}`}
                    title="عرض أفقي (قائمة)"
                  >
                    <ListBulletIcon className="w-5 h-5 text-gray-700" />
                  </button>
                  <button
                    onClick={() => set_admin_tasks_layout("vertical")}
                    className={`min-w-[38px] min-h-[38px] flex items-center justify-center rounded-md transition-colors ${admin_tasks_layout === "vertical" ? "bg-white shadow-sm" : "hover:bg-gray-300"}`}
                    title="عرض عمودي (أعمدة)"
                  >
                    <ViewColumnsIcon className="w-5 h-5 text-gray-700" />
                  </button>
                </div>
                <div className="relative flex-1 sm:flex-none">
                  <input
                    type="search"
                    placeholder="ابحث عن مهمة..."
                    value={admin_task_search}
                    onChange={(e) => set_admin_task_search(e.target.value)}
                    className="w-full sm:w-64 p-2 ps-10 text-sm border border-gray-300 rounded-lg bg-gray-50 focus:ring-blue-500 focus:border-blue-500"
                  />
                  <div className="absolute inset-y-0 start-0 flex items-center ps-3 pointer-events-none">
                    <SearchIcon className="w-4 h-4 text-gray-500" />
                  </div>
                </div>
              </div>
            </div>

            <TasksSessionsViewToggle
              context="admin_tasks"
              viewMode={assistant_view_mode}
              visibilityState={visibility_state}
              onChange={set_assistant_view_mode}
            />

             <div className="border-b border-gray-100 pt-1 space-y-3">
               <div className="grid grid-cols-2 sm:inline-flex w-full sm:w-auto p-1 bg-gray-100 rounded-xl gap-1.5 sm:gap-2 shadow-inner">
                 <button
                   onClick={() => set_active_task_tab("pending")}
                   onDragOver={(e) => {
                     if (dragged_task_id.current) e.preventDefault();
                   }}
                   onDrop={(e) => {
                     if (dragged_task_id.current) {
                       e.preventDefault();
                       e.stopPropagation();
                       handle_main_tab_drop("admin");
                     }
                   }}
                   className={`flex items-center justify-center gap-2 px-4 sm:px-6 min-h-[42px] py-2 rounded-lg font-bold text-xs sm:text-sm transition-all duration-200 ${
                     !active_task_tab.startsWith("office")
                       ? "bg-blue-600 text-white shadow-md shadow-blue-500/25"
                       : "text-gray-600 hover:text-gray-900 hover:bg-gray-200/60"
                   }`}
                 >
                   <span>خارج المكتب</span>
                 </button>
                 <button
                   onClick={() => set_active_task_tab("office_pending")}
                   onDragOver={(e) => {
                     if (dragged_task_id.current) e.preventDefault();
                   }}
                   onDrop={(e) => {
                     if (dragged_task_id.current) {
                       e.preventDefault();
                       e.stopPropagation();
                       handle_main_tab_drop("office");
                     }
                   }}
                   className={`flex items-center justify-center gap-2 px-4 sm:px-6 min-h-[42px] py-2 rounded-lg font-bold text-xs sm:text-sm transition-all duration-200 ${
                     active_task_tab.startsWith("office")
                       ? "bg-indigo-600 text-white shadow-md shadow-indigo-500/25"
                       : "text-gray-600 hover:text-gray-900 hover:bg-gray-200/60"
                   }`}
                 >
                   <span>مهام المكتب</span>
                 </button>
               </div>
               {!active_task_tab.startsWith("office") && (
                 <div className="flex items-center gap-2 pt-2 pb-1 animate-fade-in">
                   <span className="text-xs font-semibold text-gray-600">حالة المهام:</span>
                   <button
                     onClick={() => set_active_task_tab("pending")}
                     className={`px-3 py-1 rounded-full text-xs font-medium transition-colors ${active_task_tab === "pending" ? "bg-blue-600 text-white shadow-xs" : "bg-gray-100 text-gray-600 hover:bg-gray-200"}`}
                   >
                     المعلقة
                   </button>
                   <button
                     onClick={() => set_active_task_tab("completed")}
                     className={`px-3 py-1 rounded-full text-xs font-medium transition-colors ${active_task_tab === "completed" ? "bg-blue-600 text-white shadow-xs" : "bg-gray-100 text-gray-600 hover:bg-gray-200"}`}
                   >
                     المنجزة
                   </button>
                 </div>
               )}
               {active_task_tab.startsWith("office") && (
                 <div className="flex items-center gap-2 pt-2 pb-1 animate-fade-in">
                   <span className="text-xs font-semibold text-gray-600">حالة مهام المكتب:</span>
                   <button
                     onClick={() => set_active_task_tab("office_pending")}
                     className={`px-3 py-1 rounded-full text-xs font-medium transition-colors ${active_task_tab === "office_pending" ? "bg-indigo-600 text-white shadow-xs" : "bg-gray-100 text-gray-600 hover:bg-gray-200"}`}
                   >
                     المعلقة
                   </button>
                   <button
                     onClick={() => set_active_task_tab("office_completed")}
                     className={`px-3 py-1 rounded-full text-xs font-medium transition-colors ${active_task_tab === "office_completed" ? "bg-indigo-600 text-white shadow-xs" : "bg-gray-100 text-gray-600 hover:bg-gray-200"}`}
                   >
                     المنجزة
                   </button>
                 </div>
               )}
             </div>
          </div>

          {active_task_tab.startsWith("office") ? (
            <div className="pt-4">
              <div
                className="p-4 space-y-3 rounded-lg min-h-[200px] bg-gray-50 border border-gray-200"
              >
                {office_tasks_list.length > 0 ? (
                  office_tasks_list.map((task) => render_task_item(task, "المكتب"))
                ) : (
                  <p className="text-center text-gray-500 py-8">
                    لا توجد مهام مكتبية لعرضها.
                  </p>
                )}
              </div>
            </div>
          ) : admin_tasks_layout === "vertical" ? (
            <div className="flex flex-row gap-4 pt-4">
              {location_order.length > 0 && (
                <div className="flex flex-col gap-2 w-32 sm:w-40 flex-shrink-0 sticky top-32 self-start">
                  <div className="flex items-center pb-2 px-1 border-b border-gray-200 mb-1">
                    <span className="text-xs font-bold text-gray-700 uppercase tracking-wider">المكان</span>
                  </div>
                  <nav
                    className="flex flex-col gap-1.5"
                    aria-label="Location Tabs"
                  >
                    {location_order.map((location) => {
                      const locationTasks = grouped_tasks[location] || [];
                      const count = locationTasks.length;
                      const hasUrgentTask =
                        locationTasks.some((t) => t.importance === "urgent") ||
                        admin_tasks.some(
                          (t) =>
                            (t.location || "غير محدد") === location &&
                            !t.completed &&
                            t.importance === "urgent" &&
                            (t.task_type || "admin") === targetType,
                        );
                      const isSelected = active_location_tab === location;
                      return (
                        <button
                          key={location}
                          onClick={() => set_active_location_tab(location)}
                          draggable={active_task_tab === "pending"}
                          onDragStart={(e) =>
                            handle_drag_start(e, "group", location)
                          }
                          onDragEnd={handle_drag_end}
                          onDragOver={(e) => {
                            if (dragged_task_id.current) {
                              e.preventDefault();
                              set_drag_over_location(location);
                            } else if (dragged_group_location) {
                              e.preventDefault();
                            }
                          }}
                          onDragLeave={() => set_drag_over_location(null)}
                          onDrop={(e) => {
                            set_drag_over_location(null);
                            if (dragged_task_id.current) {
                              e.preventDefault();
                              e.stopPropagation();
                              handle_task_drop(null, location, "after");
                            } else {
                              if (active_task_tab !== "pending") return;
                              e.preventDefault();
                              e.stopPropagation();
                              if (
                                !dragged_group_location ||
                                dragged_group_location === location
                              )
                                return;
                              const newOrder = [...location_order];
                              const sourceIndex = newOrder.indexOf(
                                dragged_group_location,
                              );
                              const targetIndex = newOrder.indexOf(location);
                              if (sourceIndex === -1 || targetIndex === -1) return;
                              const [movedItem] = newOrder.splice(sourceIndex, 1);
                              newOrder.splice(targetIndex, 0, movedItem);
                              set_location_order(newOrder);
                              set_saved_location_order(newOrder);
                            }
                          }}
                          className={`whitespace-normal break-words w-full text-right px-3 py-2.5 border-r-4 font-semibold text-sm transition-all duration-150 focus:outline-none rounded-l-lg flex items-center justify-between gap-2 shadow-xs ${
                            active_task_tab === "pending" ? "cursor-grab" : ""
                          } ${
                            hasUrgentTask
                              ? isSelected
                                ? "border-red-700 bg-red-600 text-white font-bold shadow-md shadow-red-500/20"
                                : "border-red-400 bg-red-50 text-red-800 hover:bg-red-100 font-medium"
                              : isSelected
                                ? "border-blue-700 bg-blue-600 text-white font-bold shadow-md shadow-blue-500/20"
                                : "border-gray-200 bg-gray-50 text-gray-700 hover:bg-gray-100 hover:text-gray-900"
                          } ${
                            dragged_group_location === location
                              ? "opacity-30"
                              : "opacity-100"
                          } ${drag_over_location === location ? "bg-blue-200 border-blue-500" : ""}`}
                        >
                          <span className="truncate flex items-center gap-1.5">
                            {location}
                            {hasUrgentTask && (
                              <span
                                className={`w-2 h-2 rounded-full flex-shrink-0 ${
                                  isSelected ? "bg-white" : "bg-red-600 animate-pulse"
                                }`}
                                title="يوجد مهمة عاجلة في هذا المكان"
                              />
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </nav>
                </div>
              )}
              <div className="flex-grow min-w-0">
                {location_order.length > 0 && active_location_tab ? (
                  <div
                    onDragOver={handle_group_drag_over}
                    onDrop={(e) => handle_group_drop(e, active_location_tab)}
                    className={`p-2 rounded-lg min-h-[200px] transition-colors duration-200 ${is_dragging ? "border-dashed border-blue-500 bg-blue-50" : "bg-gray-50 border border-gray-200"}`}
                  >
                    {(grouped_tasks[active_location_tab] || []).length > 0 ? (
                      <div className="space-y-3">
                        {(grouped_tasks[active_location_tab] || []).map(
                          (task) => render_task_item(task, active_location_tab),
                        )}
                      </div>
                    ) : (
                      <p className="text-center text-gray-500 py-8">
                        لا توجد مهام في هذا المكان.
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="flex items-center justify-center bg-gray-50 border border-dashed rounded-lg min-h-[200px]">
                    <p className="text-center text-gray-500 py-8">
                      {location_order.length > 0
                        ? "اختر مجموعة لعرض المهام"
                        : "لا توجد مهام لعرضها."}
                    </p>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="pt-4">
              {location_order.length > 0 ? (
                <div>
                  <div className="flex items-center gap-2 mb-2">
                    <span className="text-xs font-bold text-gray-700">المكان:</span>
                  </div>
                  <nav
                    className="-mb-px flex space-x-2 overflow-x-auto pb-1"
                    aria-label="Location Tabs"
                  >
                    {location_order.map((location) => {
                      const locationTasks = grouped_tasks[location] || [];
                      const count = locationTasks.length;
                      const hasUrgentTask =
                        locationTasks.some((t) => t.importance === "urgent") ||
                        admin_tasks.some(
                          (t) =>
                            (t.location || "غير محدد") === location &&
                            !t.completed &&
                            t.importance === "urgent" &&
                            (t.task_type || "admin") === targetType,
                        );
                      const isSelected = active_location_tab === location;
                      return (
                        <button
                          key={location}
                          onClick={() => set_active_location_tab(location)}
                          draggable={active_task_tab === "pending"}
                          onDragStart={(e) =>
                            handle_drag_start(e, "group", location)
                          }
                          onDragEnd={handle_drag_end}
                          onDragOver={(e) => {
                            if (dragged_task_id.current) {
                              e.preventDefault();
                              set_drag_over_location(location);
                            } else if (dragged_group_location) {
                              e.preventDefault();
                            }
                          }}
                          onDragLeave={() => set_drag_over_location(null)}
                          onDrop={(e) => {
                            set_drag_over_location(null);
                            if (dragged_task_id.current) {
                              e.preventDefault();
                              e.stopPropagation();
                              handle_task_drop(null, location, "after");
                            } else {
                              // Existing group drop logic
                              if (active_task_tab !== "pending") return;
                              e.preventDefault();
                              e.stopPropagation();
                              if (
                                !dragged_group_location ||
                                dragged_group_location === location
                              )
                                return;
                              const newOrder = [...location_order];
                              const sourceIndex = newOrder.indexOf(
                                dragged_group_location,
                              );
                              const targetIndex = newOrder.indexOf(location);
                              if (sourceIndex === -1 || targetIndex === -1)
                                return;
                              const [movedItem] = newOrder.splice(sourceIndex, 1);
                              newOrder.splice(targetIndex, 0, movedItem);
                              set_location_order(newOrder);
                              set_saved_location_order(newOrder);
                            }
                          }}
                          className={`whitespace-nowrap py-2 px-3.5 border font-semibold text-sm rounded-t-lg transition-all duration-150 focus:outline-none flex items-center gap-2 shadow-xs ${
                            active_task_tab === "pending" ? "cursor-grab" : ""
                          } ${
                            hasUrgentTask
                              ? isSelected
                                ? "bg-red-600 border-red-600 text-white font-bold shadow-md shadow-red-500/20 -mb-px z-10"
                                : "bg-red-50 border-red-300 border-b-gray-200 text-red-800 hover:bg-red-100 font-medium"
                              : isSelected
                                ? "bg-blue-600 border-blue-600 text-white font-bold shadow-md shadow-blue-500/20 -mb-px z-10"
                                : "bg-gray-100 border-gray-200 border-b-gray-200 text-gray-700 hover:bg-gray-200 hover:text-gray-900"
                          } ${
                            dragged_group_location === location
                              ? "opacity-30"
                              : ""
                          } ${drag_over_location === location ? "bg-blue-200" : ""}`}
                        >
                          <span className="flex items-center gap-1.5">
                            {location}
                            {hasUrgentTask && (
                              <span
                                className={`w-2 h-2 rounded-full flex-shrink-0 ${
                                  isSelected ? "bg-white" : "bg-red-600 animate-pulse"
                                }`}
                                title="يوجد مهمة عاجلة في هذا المكان"
                              />
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </nav>
                  <div
                    onDragOver={handle_group_drag_over}
                    onDrop={(e) => handle_group_drop(e, active_location_tab)}
                    className={`p-2 sm:p-4 space-y-3 rounded-b-lg min-h-[100px] transition-colors duration-200 ${is_dragging ? "border-dashed border-blue-500 bg-blue-50" : "bg-gray-50 border border-gray-200"}`}
                  >
                    {(grouped_tasks[active_location_tab] || []).length > 0 ? (
                      (grouped_tasks[active_location_tab] || []).map((task) =>
                        render_task_item(task, active_location_tab),
                      )
                    ) : (
                      <p className="text-center text-gray-500 py-8">
                        لا توجد مهام في هذا المكان.
                      </p>
                    )}
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-center border border-dashed rounded-lg min-h-[200px]">
                  <p className="text-center text-gray-500 py-8">
                    لا توجد مهام لعرضها.
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {is_appointment_modal_open && (
        <div
          className="fixed inset-0 bg-black bg-opacity-50 flex items-start justify-center z-50 no-print p-4 overflow-y-auto"
          onClick={handle_close_appointment_modal}
        >
          <div
            className="bg-white p-6 rounded-lg shadow-xl w-full max-w-md"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-xl font-bold mb-4">
              {editing_appointment ? "تعديل موعد" : "إضافة موعد جديد"}
            </h2>
            <form onSubmit={handle_save_appointment}>
              {/* ... (Appointment form inputs) ... */}
              <div className="space-y-4">
                {(new_appointment.client_name ||
                  new_appointment.case_subject ||
                  new_appointment.case_number ||
                  new_appointment.court) && (
                  <div className="p-3 bg-blue-50 border border-blue-200 rounded-lg text-xs text-blue-900 space-y-1">
                    <div className="font-bold text-blue-800">
                      بيانات القضية المرتبطة
                    </div>
                    {new_appointment.client_name && (
                      <div>
                        <span className="font-semibold">الموكل:</span>{" "}
                        {new_appointment.client_name}
                      </div>
                    )}
                    {new_appointment.case_subject && (
                      <div>
                        <span className="font-semibold">القضية:</span>{" "}
                        {new_appointment.case_subject}
                      </div>
                    )}
                    {new_appointment.case_number && (
                      <div>
                        <span className="font-semibold">رقم الأساس:</span>{" "}
                        {new_appointment.case_number}
                      </div>
                    )}
                    {new_appointment.court && (
                      <div>
                        <span className="font-semibold">المحكمة:</span>{" "}
                        {new_appointment.court}
                      </div>
                    )}
                  </div>
                )}
                <div>
                  <label
                    htmlFor="title"
                    className="block text-sm font-medium text-gray-700"
                  >
                    الموعد
                  </label>
                  <input
                    type="text"
                    id="title"
                    name="title"
                    value={new_appointment.title}
                    onChange={handle_appointment_form_change}
                    className="mt-1 w-full p-2 border rounded"
                    required
                  />
                </div>
                <div>
                  <label
                    htmlFor="date"
                    className="block text-sm font-medium text-gray-700"
                  >
                    التاريخ
                  </label>
                  <DatePicker
                    name="date"
                    value={new_appointment.date}
                    onChange={(date, name) =>
                      handle_appointment_form_change({
                        target: { name, value: date },
                      } as any)
                    }
                    required
                  />
                  {date_warning && (
                    <p className="mt-1 text-xs text-yellow-600 flex items-center gap-1">
                      <ExclamationTriangleIcon className="w-4 h-4" />
                      {date_warning}
                    </p>
                  )}
                </div>
                <div>
                  <label
                    htmlFor="time"
                    className="block text-sm font-medium text-gray-700"
                  >
                    الوقت
                  </label>
                  <input
                    type="time"
                    id="time"
                    name="time"
                    value={new_appointment.time}
                    onChange={handle_appointment_form_change}
                    className="mt-1 w-full p-2 border rounded"
                    required
                  />
                </div>
                <div>
                  <label
                    htmlFor="assignee"
                    className="block text-sm font-medium text-gray-700"
                  >
                    الشخص المسؤول
                  </label>
                  <select
                    id="assignee"
                    name="assignee"
                    value={
                      visibility_state.isManagerRestricted &&
                      current_user_profile?.full_name
                        ? current_user_profile.full_name
                        : new_appointment.assignee
                    }
                    onChange={handle_appointment_form_change}
                    disabled={visibility_state.isManagerRestricted}
                    className={`mt-1 w-full p-2 border rounded ${
                      visibility_state.isManagerRestricted
                        ? "bg-gray-100 text-gray-600 cursor-not-allowed"
                        : ""
                    }`}
                  >
                    {Array.from(
                      new Set([
                        ...assistants.map((a) =>
                          typeof a === "string" ? a : a.name,
                        ),
                        ...(visibility_state.isManagerRestricted &&
                        current_user_profile?.full_name
                          ? [current_user_profile.full_name]
                          : []),
                      ]),
                    ).map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="importance"
                    className="block text-sm font-medium text-gray-700"
                  >
                    الأهمية
                  </label>
                  <select
                    id="importance"
                    name="importance"
                    value={new_appointment.importance}
                    onChange={handle_appointment_form_change}
                    className="mt-1 w-full p-2 border rounded"
                    required
                  >
                    <option value="normal">عادي</option>
                    <option value="important">مهم</option>
                    <option value="urgent">عاجل</option>
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="reminder_time_in_minutes"
                    className="block text-sm font-medium text-gray-700"
                  >
                    تذكير قبل
                  </label>
                  <select
                    id="reminder_time_in_minutes"
                    name="reminder_time_in_minutes"
                    value={new_appointment.reminder_time_in_minutes}
                    onChange={handle_appointment_form_change}
                    className="mt-1 w-full p-2 border rounded"
                    required
                  >
                    <option value="0">في وقت الموعد تماماً</option>
                    <option value="5">قبل 5 دقائق</option>
                    <option value="10">قبل 10 دقائق</option>
                    <option value="15">قبل 15 دقيقة</option>
                    <option value="30">قبل 30 دقيقة</option>
                    <option value="60">قبل ساعة واحدة</option>
                    <option value="120">قبل ساعتين</option>
                    <option value="1440">قبل يوم واحد (24 ساعة)</option>
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="notes"
                    className="block text-sm font-medium text-gray-700"
                  >
                    ملاحظات
                  </label>
                  <textarea
                    id="notes"
                    name="notes"
                    value={new_appointment.notes}
                    onChange={handle_appointment_form_change}
                    rows={2}
                    placeholder="أضف أي ملاحظات خاصة بالموعد..."
                    className="mt-1 w-full p-2 border rounded"
                  />
                </div>
              </div>
              <div className="mt-6 flex justify-end gap-4">
                <button
                  type="button"
                  onClick={handle_close_appointment_modal}
                  className="px-4 py-2 bg-gray-200 rounded-lg hover:bg-gray-300"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
                >
                  {editing_appointment ? "حفظ التعديلات" : "إضافة"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {decide_modal.is_open && decide_modal.session && (
        <div
          className="fixed inset-0 bg-black bg-opacity-50 flex items-start justify-center z-50 no-print p-4 overflow-y-auto"
          onClick={handle_close_decide_modal}
        >
          <div
            className="bg-white p-6 rounded-lg shadow-xl w-full max-w-lg"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-xl font-bold mb-4">تسجيل قرار الحسم</h2>
            <form onSubmit={handle_decide_submit} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700">
                  تاريخ الحسم
                </label>
                <DatePicker
                  value={to_input_date_string(decide_modal.session.date)}
                  onChange={() => {}}
                  disabled
                  className="bg-gray-100"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700">
                  رقم القرار
                </label>
                <input
                  type="text"
                  value={decide_form_data.decision_number}
                  onChange={(e) =>
                    set_decide_form_data((p) => ({
                      ...p,
                      decision_number: e.target.value,
                    }))
                  }
                  className="w-full p-2 border rounded"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700">
                  ملخص القرار
                </label>
                <textarea
                  value={decide_form_data.decision_summary}
                  onChange={(e) =>
                    set_decide_form_data((p) => ({
                      ...p,
                      decision_summary: e.target.value,
                    }))
                  }
                  className="w-full p-2 border rounded"
                  rows={3}
                ></textarea>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700">
                  ملاحظات
                </label>
                <textarea
                  value={decide_form_data.decision_notes}
                  onChange={(e) =>
                    set_decide_form_data((p) => ({
                      ...p,
                      decision_notes: e.target.value,
                    }))
                  }
                  className="w-full p-2 border rounded"
                  rows={2}
                ></textarea>
              </div>
              <div className="mt-6 flex justify-end gap-4">
                <button
                  type="button"
                  onClick={handle_close_decide_modal}
                  className="px-4 py-2 bg-gray-200 rounded-lg hover:bg-gray-300"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
                >
                  حفظ القرار
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {session_modal.is_open && session_modal.session && (
        <div
          className="fixed inset-0 bg-black bg-opacity-50 flex items-start justify-center z-50 no-print p-4 overflow-y-auto"
          onClick={() => set_session_modal({ is_open: false, session: null, stage: null, caseItem: null, client: null })}
        >
          <div
            className="bg-white p-6 rounded-lg shadow-xl w-full max-w-lg mt-10"
            onClick={(e) => e.stopPropagation()}
          >
             <h2 className="text-xl font-bold mb-4">تعديل الجلسة (جميع البيانات)</h2>
            <form onSubmit={handle_submit_session_edit} className="space-y-4">
              {visibility_state.canViewClients && (
                <div>
                  <label className="block text-sm font-medium text-gray-700">
                    اسم الموكل
                  </label>
                  <input
                    type="text"
                    value={session_form_data.client_name || ""}
                    onChange={(e) =>
                      set_session_form_data((p: any) => ({
                        ...p,
                        client_name: e.target.value,
                      }))
                    }
                    className="w-full p-2 border rounded mt-1"
                  />
                </div>
              )}

              {visibility_state.canViewCases && (
                <div>
                  <label className="block text-sm font-medium text-gray-700">
                    اسم الخصم
                  </label>
                  <input
                    type="text"
                    value={session_form_data.opponent_name || ""}
                    onChange={(e) =>
                      set_session_form_data((p: any) => ({
                        ...p,
                        opponent_name: e.target.value,
                      }))
                    }
                    className="w-full p-2 border rounded mt-1"
                  />
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-gray-700">
                  المحكمة
                </label>
                <input
                  type="text"
                  value={session_form_data.court || ""}
                  onChange={(e) =>
                    set_session_form_data((p: any) => ({
                      ...p,
                      court: e.target.value,
                    }))
                  }
                  className="w-full p-2 border rounded mt-1"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700">
                  رقم الدعوى / الأساس
                </label>
                <input
                  type="text"
                  value={session_form_data.case_number || ""}
                  onChange={(e) =>
                    set_session_form_data((p: any) => ({
                      ...p,
                      case_number: e.target.value,
                    }))
                  }
                  className="w-full p-2 border rounded mt-1"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700">
                  تاريخ الجلسة
                </label>
                {(() => {
                  const dateHolidayWarning = session_form_data.date
                    ? get_holiday_warning_details(session_form_data.date)
                    : null;
                  return (
                    <div className="mt-1">
                      <DatePicker
                        value={session_form_data.date}
                        onChange={(date) =>
                          set_session_form_data((p: any) => ({
                            ...p,
                            date,
                          }))
                        }
                        required
                        className={
                          dateHolidayWarning
                            ? "border-amber-400 focus:ring-amber-400 bg-amber-50/40"
                            : ""
                        }
                      />
                      {dateHolidayWarning && (
                        <p className="text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1 mt-1">
                          {dateHolidayWarning.shortMessage}
                        </p>
                      )}
                    </div>
                  );
                })()}
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700">
                  المكلف بالحضور
                </label>
                <select
                  value={
                    visibility_state.isManagerRestricted
                      ? current_user_profile?.full_name || session_form_data.assignee || "بدون تخصيص"
                      : session_form_data.assignee || "بدون تخصيص"
                  }
                  disabled={visibility_state.isManagerRestricted}
                  onChange={(e) =>
                    set_session_form_data((p: any) => ({
                      ...p,
                      assignee: e.target.value,
                    }))
                  }
                  className="w-full p-2 border rounded mt-1 disabled:bg-gray-100 disabled:text-gray-600"
                >
                  {visibility_state.isManagerRestricted && current_user_profile?.full_name ? (
                    <option value={current_user_profile.full_name}>
                      {current_user_profile.full_name}
                    </option>
                  ) : (
                    <>
                      <option value="بدون تخصيص">بدون تخصيص</option>
                      {Array.from(
                        new Set(
                          assistants.map((a) => (typeof a === "string" ? a : a.name)),
                        ),
                      )
                        .filter((name) => name !== "بدون تخصيص")
                        .map((name) => (
                          <option key={name} value={name}>
                            {name}
                          </option>
                        ))}
                    </>
                  )}
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700">
                  سبب التأجيل السابق
                </label>
                <textarea
                  value={session_form_data.postponement_reason || ""}
                  onChange={(e) =>
                    set_session_form_data((p: any) => ({
                      ...p,
                      postponement_reason: e.target.value,
                    }))
                  }
                  className="w-full p-2 border rounded mt-1"
                  rows={2}
                ></textarea>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700">
                  تاريخ الجلسة القادمة
                </label>
                {(() => {
                  const nextHolidayWarning = session_form_data.next_session_date
                    ? get_holiday_warning_details(session_form_data.next_session_date)
                    : null;
                  return (
                    <div className="mt-1">
                      <DatePicker
                        value={session_form_data.next_session_date || ""}
                        onChange={(date) =>
                          set_session_form_data((p: any) => ({
                            ...p,
                            next_session_date: date,
                          }))
                        }
                        className={
                          nextHolidayWarning
                            ? "border-amber-400 focus:ring-amber-400 bg-amber-50/40"
                            : ""
                        }
                      />
                      {nextHolidayWarning && (
                        <p className="text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1 mt-1">
                          {nextHolidayWarning.shortMessage}
                        </p>
                      )}
                    </div>
                  );
                })()}
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700">
                  سبب التأجيل القادم
                </label>
                <textarea
                  value={session_form_data.next_postponement_reason || ""}
                  onChange={(e) =>
                    set_session_form_data((p: any) => ({
                      ...p,
                      next_postponement_reason: e.target.value,
                    }))
                  }
                  className="w-full p-2 border rounded mt-1"
                  rows={2}
                ></textarea>
              </div>

              {session_modal.caseItem &&
                permissions.can_edit_case &&
                visibility_state.canViewCases &&
                visibility_state.canViewClients && (
                <div className="pt-2 border-t border-gray-100">
                  {session_modal.caseItem.status === "on_hold" ? (
                    <button
                      type="button"
                      onClick={() => handle_toggle_case_hold(session_modal.session!)}
                      className="w-full px-4 py-2.5 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-300 font-semibold rounded-lg transition-colors flex items-center justify-center gap-2"
                    >
                      <PlayCircleIcon className="w-5 h-5 text-emerald-600" />
                      <span>استئناف متابعة القضية</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handle_toggle_case_hold(session_modal.session!)}
                      className="w-full px-4 py-2.5 bg-amber-50 text-amber-800 hover:bg-amber-100 border border-amber-300 font-semibold rounded-lg transition-colors flex items-center justify-center gap-2"
                      title="وقف المتابعة للقضية (اعتبار القضية غير متابعة ولا حاجة لترحيلها)"
                    >
                      <PauseCircleIcon className="w-5 h-5 text-amber-600" />
                      <span>وقف المتابعة للقضية</span>
                    </button>
                  )}
                </div>
              )}

              <div className="mt-6 flex justify-end gap-4">
                <button
                  type="button"
                  onClick={() =>
                    set_session_modal({ is_open: false, session: null, stage: null, caseItem: null, client: null })
                  }
                  className="px-4 py-2 bg-gray-200 rounded-lg hover:bg-gray-300"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
                >
                  حفظ التعديلات
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Task Image Lightbox Modal */}
      {selected_task_image_url && (
        <div
          className="fixed inset-0 bg-black bg-opacity-80 flex items-center justify-center z-50 p-4"
          onClick={() => set_selected_task_image_url(null)}
        >
          <div className="relative max-w-4xl max-h-[90vh]" onClick={(e) => e.stopPropagation()}>
            <button
              onClick={() => set_selected_task_image_url(null)}
              className="absolute -top-10 left-0 text-white bg-gray-800 bg-opacity-70 px-3 py-1 rounded-lg text-sm hover:bg-gray-700"
            >
              إغلاق ✕
            </button>
            <img
              src={selected_task_image_url}
              alt="صورة المهمة مكبرة"
              className="max-w-full max-h-[85vh] object-contain rounded-lg shadow-2xl"
            />
          </div>
        </div>
      )}
    </div>
  );
};

export default HomePage;
