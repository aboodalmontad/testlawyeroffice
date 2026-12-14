import * as React from "react";
import {
  Mic,
  MicOff,
  Square,
  X,
  Clock,
  RotateCcw,
  AlertCircle,
  CheckCircle2,
} from "lucide-react";
import DatePicker from "./DatePicker";
import { AdminTask } from "../types";
import { to_input_date_string, safe_revive_date } from "../utils/dateUtils";
import { CameraIcon, PhotoIcon, TrashIcon } from "./icons";
import AudioRecorder from "./AudioRecorder";
import {
  formatTimeArabicLabel,
  parseArabicVoiceTask,
} from "../utils/arabicTaskSpeechParser";
import { useArabicSpeechDictation } from "../hooks/useArabicSpeechDictation";

interface AdminTaskModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (
    taskData: Omit<AdminTask, "id" | "completed"> & { id?: string },
  ) => void;
  initialData?: Partial<Omit<AdminTask, "due_date">> & {
    due_date?: string | Date;
    id?: string;
    case_id?: string;
    image_url?: string;
    task_type?: "admin" | "office";
  };
  assistants: (string | { name: string; user_id?: string })[];
  restrictedAssigneeName?: string;
}

interface VoiceReviewState {
  title: string;
  details: string;
  time: string;
  rawTranscript: string;
  initialParsedTime: string;
  matchedTimePhrase?: string;
  dateMissing: boolean;
  timeMissing: boolean;
}

const compressImage = (
  file: File,
  maxWidth = 700,
  maxHeight = 700,
  quality = 0.65,
): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        let width = img.width;
        let height = img.height;

        if (width > maxWidth || height > maxHeight) {
          if (width > height) {
            height = Math.round((height * maxWidth) / width);
            width = maxWidth;
          } else {
            width = Math.round((width * maxHeight) / height);
            height = maxHeight;
          }
        }

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL("image/jpeg", quality));
        } else {
          resolve(e.target?.result as string);
        }
      };
      img.onerror = () => reject(new Error("فشل قراءة الصورة"));
      img.src = e.target?.result as string;
    };
    reader.onerror = () => reject(new Error("فشل تحويل الملف"));
    reader.readAsDataURL(file);
  });
};

const combinePrefixAndDictation = (prefix: string, dictated: string): string => {
  const cleanDictated = dictated.trim();
  if (!prefix) return cleanDictated;
  if (!cleanDictated) return prefix;
  const separator = /[\s\-:]$/.test(prefix) ? "" : " ";
  return `${prefix}${separator}${cleanDictated}`;
};

const AdminTaskModal: React.FC<AdminTaskModalProps> = ({
  isOpen,
  onClose,
  onSubmit,
  initialData,
  assistants,
  restrictedAssigneeName,
}) => {
  const [task_form_data, set_task_form_data] = React.useState({
    task: "",
    due_date: to_input_date_string(new Date()),
    importance: "normal" as "normal" | "important" | "urgent",
    assignee: "بدون تخصيص",
    location: "",
    image_url: undefined as string | undefined,
    audio_url: undefined as string | undefined,
    case_id: undefined as string | undefined,
    task_type: "admin" as "admin" | "office",
    is_voice_task: false,
  });
  const [activeTab, setActiveTab] = React.useState<"text" | "voice">("text");

  const [isProcessingImage, setIsProcessingImage] = React.useState(false);
  const cameraInputRef = React.useRef<HTMLInputElement>(null);
  const galleryInputRef = React.useRef<HTMLInputElement>(null);

  // Voice dictation & structured review states (ephemeral in-memory only)
  const [voiceReview, setVoiceReview] = React.useState<VoiceReviewState | null>(
    null,
  );
  const [showUnsupportedNotice, setShowUnsupportedNotice] =
    React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);
  const baseTextBeforeVoiceRef = React.useRef<string>("");
  const hasCompletedVoiceDraftRef = React.useRef<boolean>(false);
  const isSubmittingRef = React.useRef<boolean>(false);

  const speechDictation = useArabicSpeechDictation({
    onTranscriptUpdate: (fullText) => {
      const combined = combinePrefixAndDictation(
        baseTextBeforeVoiceRef.current,
        fullText,
      );
      set_task_form_data((prev) => ({
        ...prev,
        task: combined,
      }));
    },
    onComplete: (finalText) => {
      const parsed = parseArabicVoiceTask(finalText);
      const combined = combinePrefixAndDictation(
        baseTextBeforeVoiceRef.current,
        parsed.normalizedTranscript,
      );
      hasCompletedVoiceDraftRef.current = true;

      set_task_form_data((prev) => ({
        ...prev,
        task: combined,
        due_date: parsed.dueDate
          ? parsed.dueDate
          : initialData?.id
            ? prev.due_date
            : "",
      }));

      setVoiceReview({
        title: parsed.title,
        details: parsed.details,
        time: parsed.dueTime || "",
        rawTranscript: parsed.normalizedTranscript,
        initialParsedTime: parsed.dueTime || "",
        matchedTimePhrase: parsed.matchedTimePhrase,
        dateMissing: !parsed.dueDate,
        timeMissing: !parsed.dueTime,
      });
    },
    onCancel: () => {
      if (!hasCompletedVoiceDraftRef.current) {
        set_task_form_data((prev) => ({
          ...prev,
          task: baseTextBeforeVoiceRef.current,
        }));
      }
    },
  });

  // Effect to reset and populate form state when the modal opens or closes.
  React.useEffect(() => {
    if (isOpen) {
      const defaultState = {
        task: "",
        due_date: to_input_date_string(new Date()),
        importance: "normal" as const,
        assignee: restrictedAssigneeName || "بدون تخصيص",
        location: "",
        image_url: undefined as string | undefined,
        case_id: undefined as string | undefined,
        task_type: "admin" as "admin" | "office",
      };
      const initialTaskType = initialData?.task_type || "admin";
      set_task_form_data({
        ...defaultState,
        ...initialData,
        assignee: restrictedAssigneeName || initialData?.assignee || defaultState.assignee,
        due_date: initialData?.due_date
          ? to_input_date_string(initialData.due_date)
          : defaultState.due_date,
        case_id: initialData?.case_id,
        image_url: initialData?.image_url,
        audio_url: initialData?.audio_url,
        task_type: initialTaskType,
        location:
          initialData?.location ||
          (initialTaskType === "office" ? "المكتب" : ""),
        is_voice_task: !!initialData?.audio_url,
      });
      setActiveTab(initialData?.audio_url ? "voice" : "text");
      setVoiceReview(null);
      setShowUnsupportedNotice(false);
      setFormError(null);
      baseTextBeforeVoiceRef.current = initialData?.task || "";
      hasCompletedVoiceDraftRef.current = false;
      isSubmittingRef.current = false;
      speechDictation.resetDictation();
    } else {
      speechDictation.resetDictation();
      setVoiceReview(null);
      setShowUnsupportedNotice(false);
      setFormError(null);
      isSubmittingRef.current = false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialData]);

  const handleStartVoiceDictation = () => {
    setFormError(null);
    if (!speechDictation.isSupported) {
      setShowUnsupportedNotice(true);
      return;
    }

    // If user hasn't dictated yet in this modal session, preserve any existing prefix/text.
    // On retry after a previous dictation, replace only the previous voice dictation segment
    // so retries never create duplicate text or tasks.
    if (!hasCompletedVoiceDraftRef.current) {
      baseTextBeforeVoiceRef.current = task_form_data.task || "";
    }
    speechDictation.startListening();
  };

  const handleClearVoiceReview = () => {
    speechDictation.resetDictation();
    setVoiceReview(null);
    hasCompletedVoiceDraftRef.current = false;
    set_task_form_data((prev) => ({
      ...prev,
      task: baseTextBeforeVoiceRef.current,
      due_date: initialData?.due_date
        ? to_input_date_string(initialData.due_date)
        : to_input_date_string(new Date()),
    }));
  };

  const handleStructuredTitleOrDetailsChange = (
    field: "title" | "details",
    nextVal: string,
  ) => {
    setVoiceReview((prev) => {
      if (!prev) return prev;
      const updated = { ...prev, [field]: nextVal };
      const composedBody = updated.details.trim()
        ? `${updated.title.trim()}${updated.title.trim() ? " — " : ""}${updated.details.trim()}`
        : updated.title.trim();

      const combined = combinePrefixAndDictation(
        baseTextBeforeVoiceRef.current,
        composedBody,
      );
      set_task_form_data((formPrev) => ({
        ...formPrev,
        task: combined,
      }));
      return updated;
    });
  };

  const handleRestoreFullDictationText = () => {
    if (!voiceReview) return;
    const combined = combinePrefixAndDictation(
      baseTextBeforeVoiceRef.current,
      voiceReview.rawTranscript,
    );
    set_task_form_data((prev) => ({
      ...prev,
      task: combined,
    }));
  };

  const handle_task_form_change = (
    e: React.ChangeEvent<
      HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
    >,
  ) => {
    const { name, value } = e.target;
    if (name === "due_date" && value) {
      setFormError(null);
      setVoiceReview((prev) => (prev ? { ...prev, dateMissing: false } : prev));
    }
    if (name === "task") {
      setFormError(null);
    }
    set_task_form_data((prev) => {
      const updated = { ...prev, [name]: value };
      if (
        name === "task_type" &&
        value === "office" &&
        (!prev.location || prev.location === "")
      ) {
        updated.location = "المكتب";
      }
      return updated;
    });
  };

  const handle_image_select = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      setIsProcessingImage(true);
      const compressedBase64 = await compressImage(file);
      set_task_form_data((prev) => ({ ...prev, image_url: compressedBase64 }));
    } catch (err) {
      console.error("Error processing image:", err);
      setFormError("حدث خطأ أثناء معالجة الصورة. يرجى المحاولة مرة أخرى.");
    } finally {
      setIsProcessingImage(false);
      if (e.target) e.target.value = "";
    }
  };

  const remove_image = () => {
    set_task_form_data((prev) => ({ ...prev, image_url: undefined }));
  };

  const handle_audio_change = (newAudioUrl: string | undefined) => {
    set_task_form_data((prev) => ({
      ...prev,
      audio_url: newAudioUrl,
      is_voice_task: !!newAudioUrl,
    }));
  };

  const handle_task_submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingRef.current) return;

    if (speechDictation.status === "listening") {
      speechDictation.stopListening();
      setFormError(
        "تم إيقاف الاستماع الصوتي. يرجى مراجعة البيانات ثم الضغط على «حفظ المهمة».",
      );
      return;
    }

    let taskText = task_form_data.task.trim();
    if (!taskText) {
      if (task_form_data.audio_url) {
        taskText = "مهمة صوتية";
      } else if (task_form_data.image_url) {
        taskText = "صورة مرفقة";
      }
    }

    if (!taskText && !task_form_data.image_url && !task_form_data.audio_url) {
      setFormError(
        "يرجى إدخال تفاصيل المهمة أو الإملاء الصوتي أو تسجيل ملاحظة صوتية أو إرفاق صورة.",
      );
      return;
    }

    // Preserve any manually added/adjusted time inside the existing task text without altering DB schema
    if (voiceReview?.time) {
      const formattedTime = formatTimeArabicLabel(voiceReview.time);
      const timeChangedByUser =
        voiceReview.time !== voiceReview.initialParsedTime;
      const hasTimePhraseAlready =
        (voiceReview.matchedTimePhrase &&
          taskText.includes(voiceReview.matchedTimePhrase)) ||
        taskText.includes(formattedTime) ||
        taskText.includes(voiceReview.time);

      if ((timeChangedByUser || !hasTimePhraseAlready) && formattedTime) {
        taskText = `${taskText} (الوقت: ${formattedTime})`;
      }
    }

    isSubmittingRef.current = true;
    const taskDate = task_form_data.due_date ? safe_revive_date(task_form_data.due_date) : undefined;

    onSubmit({
      ...task_form_data,
      assignee: restrictedAssigneeName || task_form_data.assignee,
      task: taskText,
      case_id: initialData?.case_id,
      id: initialData?.id,
      due_date: taskDate ? to_input_date_string(taskDate) : undefined,
      location:
        task_form_data.location ||
        (task_form_data.task_type === "office" ? "المكتب" : "غير محدد"),
      image_url: task_form_data.image_url,
      audio_url: task_form_data.audio_url,
      is_voice_task: !!task_form_data.audio_url || activeTab === "voice",
    } as Omit<AdminTask, "completed"> & { id?: string; is_voice_task?: boolean });
  };

  if (!isOpen) return null;

  const isListening = speechDictation.status === "listening";

  return (
    <div
      className="fixed inset-0 bg-black bg-opacity-50 flex items-start justify-center z-50 no-print p-3 sm:p-4 overflow-y-auto"
      onClick={onClose}
      dir="rtl"
    >
      <div
        className="bg-white p-4 sm:p-6 rounded-lg shadow-xl w-full max-w-lg my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-xl font-bold mb-4">
          {initialData?.id ? "تعديل مهمة" : "إضافة مهمة جديدة"}
        </h2>
        <form onSubmit={handle_task_submit} className="space-y-4">
          <div className="flex border-b border-gray-200">
            <button
              type="button"
              className={`flex-1 py-2 text-sm font-medium ${activeTab === "text" ? "text-blue-600 border-b-2 border-blue-600" : "text-gray-500"}`}
              onClick={() => setActiveTab("text")}
            >
              مهمة نصية
            </button>
            <button
              type="button"
              className={`flex-1 py-2 text-sm font-medium ${activeTab === "voice" ? "text-blue-600 border-b-2 border-blue-600" : "text-gray-500"}`}
              onClick={() => setActiveTab("voice")}
            >
              مهمة صوتية
            </button>
          </div>

          {activeTab === "text" && (
            <div className="space-y-3">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                  <label className="block text-sm font-medium text-gray-700">
                    المهمة / ملاحظات نصية
                  </label>

                  {!isListening ? (
                    <button
                      type="button"
                      onClick={handleStartVoiceDictation}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] text-xs font-bold rounded-lg border transition-all shadow-xs ${
                        speechDictation.isSupported
                          ? "bg-[#0B192C] hover:bg-[#132642] text-white border-[#0B192C]"
                          : "bg-gray-100 hover:bg-gray-200 text-gray-600 border-gray-300"
                      }`}
                      title={
                        speechDictation.isSupported
                          ? "إملاء المهمة صوتياً باللغة العربية"
                          : "التعرف الصوتي غير مدعوم في هذا المتصفح"
                      }
                    >
                      {speechDictation.isSupported ? (
                        <Mic className="w-4 h-4 text-[#DFB968]" />
                      ) : (
                        <MicOff className="w-4 h-4 text-gray-500" />
                      )}
                      <span>
                        {hasCompletedVoiceDraftRef.current
                          ? "إعادة الإملاء الصوتي"
                          : "إملاء صوتي"}
                      </span>
                    </button>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-red-100 text-red-700 text-xs font-bold border border-red-200">
                      <span className="w-2 h-2 rounded-full bg-red-600 animate-ping" />
                      <span>جاري الاستماع...</span>
                    </span>
                  )}
                </div>

                {/* Live Listening Panel */}
                {isListening && (
                  <div className="mb-2.5 p-3 bg-red-50 border border-red-200 rounded-xl space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="relative flex h-3 w-3 shrink-0">
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75" />
                          <span className="relative inline-flex rounded-full h-3 w-3 bg-red-600" />
                        </span>
                        <span className="text-xs font-bold text-red-800">
                          استماع مباشر ({speechDictation.localeLabel}) — تكلّم الآن
                        </span>
                      </div>
                      <span className="text-[11px] text-red-600">
                        مثال: ذكّرني غداً الساعة العاشرة...
                      </span>
                    </div>

                    {speechDictation.interimText && (
                      <div
                        className="text-xs text-gray-700 bg-white/90 px-2.5 py-1.5 rounded-lg border border-red-100"
                        dir="rtl"
                      >
                        <span className="text-gray-400">يتم التقاط: </span>
                        {speechDictation.interimText}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => speechDictation.cancelListening()}
                        className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[38px] text-xs font-semibold text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-100 transition-colors"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>إلغاء التسجيل</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => speechDictation.stopListening()}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 min-h-[38px] text-xs font-bold text-white bg-red-600 hover:bg-red-700 rounded-lg shadow-xs transition-colors"
                      >
                        <Square className="w-3.5 h-3.5 fill-current" />
                        <span>إيقاف التسجيل</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Unsupported Browser/Device Notice */}
                {showUnsupportedNotice && (
                  <div className="mb-2.5 p-3 bg-amber-50 border border-amber-200 rounded-lg flex items-start justify-between gap-2 text-xs text-amber-900">
                    <div className="flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      <div>
                        <p className="font-bold mb-0.5">
                          التعرف الصوتي غير مدعوم على هذا المتصفح أو الجهاز
                        </p>
                        <p className="text-amber-800 leading-relaxed">
                          يدعم التطبيق الإملاء الصوتي عبر متصفحات Chrome وEdge وSafari الحديثة. يمكنك المتابعة بكتابة المهمة يدوياً في الحقل أدناه دون أي مشكلة.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowUnsupportedNotice(false)}
                      className="text-amber-700 hover:text-amber-900 p-1"
                      aria-label="إغلاق التنبيه"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                )}

                {/* Speech Error / Permission Denied Banner */}
                {speechDictation.errorMessage && (
                  <div className="mb-2.5 p-3 bg-red-50 border border-red-200 rounded-lg space-y-2 text-xs text-red-800">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2">
                        <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                        <p className="leading-relaxed">
                          {speechDictation.errorMessage}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => speechDictation.resetDictation()}
                        className="text-red-600 hover:text-red-900 p-1 shrink-0"
                        aria-label="إغلاق رسالة الخطأ"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {speechDictation.isSupported && (
                        <button
                          type="button"
                          onClick={handleStartVoiceDictation}
                          className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-red-300 text-red-700 font-semibold rounded hover:bg-red-100 transition-colors"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>إعادة المحاولة</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => speechDictation.resetDictation()}
                        className="px-2.5 py-1 bg-white border border-gray-300 text-gray-700 font-semibold rounded hover:bg-gray-100 transition-colors"
                      >
                        العودة للإدخال اليدوي
                      </button>
                    </div>
                  </div>
                )}

                <textarea
                  name="task"
                  dir="rtl"
                  value={task_form_data.task || ""}
                  onChange={handle_task_form_change}
                  className="w-full p-2.5 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none text-right"
                  rows={3}
                  placeholder={
                    task_form_data.image_url
                      ? "أدخل نص أو ملاحظات مع الصورة (اختياري)..."
                      : "أدخل تفاصيل المهمة أو اضغط «إملاء صوتي» للتحدث بالعربية..."
                  }
                  required={!task_form_data.image_url && !task_form_data.audio_url}
                />
              </div>

              {/* Extracted Voice Data Review Panel (No AI — Local Rule-Based Parser) */}
              {voiceReview && (
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-3 text-right">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-[#0B192C]">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>مراجعة البيانات المستخرجة قبل الحفظ</span>
                    </div>
                    <button
                      type="button"
                      onClick={handleClearVoiceReview}
                      className="text-[11px] font-semibold text-gray-500 hover:text-red-600 transition-colors"
                    >
                      مسح نتائج الإملاء
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-2.5">
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 mb-1">
                        عنوان المهمة
                      </label>
                      <input
                        type="text"
                        dir="rtl"
                        value={voiceReview.title}
                        onChange={(e) =>
                          handleStructuredTitleOrDetailsChange(
                            "title",
                            e.target.value,
                          )
                        }
                        className="w-full px-2.5 py-1.5 text-sm bg-white border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none"
                        placeholder="عنوان المهمة..."
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-gray-600 mb-1">
                        التفاصيل
                      </label>
                      <input
                        type="text"
                        dir="rtl"
                        value={voiceReview.details}
                        onChange={(e) =>
                          handleStructuredTitleOrDetailsChange(
                            "details",
                            e.target.value,
                          )
                        }
                        className="w-full px-2.5 py-1.5 text-sm bg-white border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none"
                        placeholder="تفاصيل إضافية (اختياري)..."
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-xs font-semibold text-gray-600 flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5 text-gray-500" />
                          <span>الوقت</span>
                        </label>
                        {voiceReview.time ? (
                          <span className="text-[11px] font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded">
                            {formatTimeArabicLabel(voiceReview.time)}
                          </span>
                        ) : (
                          <span className="text-[11px] text-amber-700">
                            لم يُحدَّد وقت — يمكنك إدخاله يدوياً أو تركه فارغاً
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="time"
                          value={voiceReview.time}
                          onChange={(e) =>
                            setVoiceReview((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    time: e.target.value,
                                    timeMissing: !e.target.value,
                                  }
                                : prev,
                            )
                          }
                          className="flex-1 px-2.5 py-1.5 text-sm bg-white border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none"
                        />
                        {voiceReview.time && (
                          <button
                            type="button"
                            onClick={() =>
                              setVoiceReview((prev) =>
                                prev
                                  ? { ...prev, time: "", timeMissing: true }
                                  : prev,
                              )
                            }
                            className="px-2.5 py-1.5 text-xs text-gray-600 bg-white border border-gray-300 rounded-lg hover:bg-gray-100"
                          >
                            مسح
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="pt-1 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
                    <span className="truncate max-w-full">
                      النص المُملَى كاملاً: «{voiceReview.rawTranscript}»
                    </span>
                    <button
                      type="button"
                      onClick={handleRestoreFullDictationText}
                      className="text-blue-600 hover:underline font-semibold shrink-0"
                    >
                      استعادة النص الكامل كما قيل
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {activeTab === "voice" && (
            <div className="space-y-3">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  عنوان أو وصف المهمة الصوتية (اختياري)
                </label>
                <input
                  type="text"
                  name="task"
                  value={task_form_data.task || ""}
                  onChange={handle_task_form_change}
                  className="w-full p-2 border rounded text-sm"
                  placeholder="مثال: تعليمات مراجعة ملف الدعوى (اختياري)..."
                />
              </div>

              <div className="p-3 bg-gray-50 border border-gray-200 rounded-lg">
                <label className="block text-sm font-semibold text-gray-700 mb-2">
                  تسجيل الرسالة الصوتية
                </label>
                <AudioRecorder
                  audioUrl={task_form_data.audio_url}
                  onAudioChange={handle_audio_change}
                />
              </div>
            </div>
          )}

          {/* Image Upload Section */}
          <div className="border border-dashed border-gray-300 p-3 rounded-lg bg-gray-50">
            <label className="block text-sm font-medium text-gray-700 mb-2">
              صورة المهمة (كاميرا الجوال أو من الجهاز)
            </label>

            {/* Hidden file inputs */}
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handle_image_select}
              className="hidden"
            />
            <input
              ref={galleryInputRef}
              type="file"
              accept="image/*"
              onChange={handle_image_select}
              className="hidden"
            />

            {task_form_data.image_url ? (
              <div className="relative inline-block mt-1">
                <img
                  src={task_form_data.image_url}
                  alt="معاينة المهمة"
                  className="w-32 h-32 object-cover rounded-lg border shadow-sm"
                />
                <button
                  type="button"
                  onClick={remove_image}
                  className="absolute -top-2 -right-2 bg-red-600 text-white p-1.5 rounded-full hover:bg-red-700 shadow"
                  title="حذف الصورة"
                >
                  <TrashIcon className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => cameraInputRef.current?.click()}
                  disabled={isProcessingImage}
                  className="flex items-center gap-2 px-3 py-2 bg-emerald-600 text-white text-xs font-semibold rounded-lg hover:bg-emerald-700 transition-colors disabled:opacity-50"
                >
                  <CameraIcon className="w-4 h-4" />
                  <span>التقاط صورة بالكاميرا</span>
                </button>
                <button
                  type="button"
                  onClick={() => galleryInputRef.current?.click()}
                  disabled={isProcessingImage}
                  className="flex items-center gap-2 px-3 py-2 bg-blue-600 text-white text-xs font-semibold rounded-lg hover:bg-blue-700 transition-colors disabled:opacity-50"
                >
                  <PhotoIcon className="w-4 h-4" />
                  <span>اختيار من الصور</span>
                </button>
              </div>
            )}
            {isProcessingImage && (
              <p className="text-xs text-blue-600 mt-2 font-semibold">
                جاري معالجة الصورة...
              </p>
            )}
          </div>

          {task_form_data.task_type !== "office" && (
            <div>
              <label className="block text-sm font-medium text-gray-700">
                المكان
              </label>
              <input
                type="text"
                name="location"
                list="locations"
                value={task_form_data.location || ""}
                onChange={handle_task_form_change}
                className="w-full p-2 border rounded"
                placeholder="مثال: القصر العدلي"
              />
              <datalist id="locations">
                <option value="القصر العدلي" />
                <option value="المكتب" />
                <option value="السجل العقاري" />
                <option value="السجل المدني" />
                <option value="المالية" />
              </datalist>
            </div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                تاريخ الاستحقاق (اختياري)
              </label>
              <DatePicker
                name="due_date"
                value={task_form_data.due_date || ""}
                placeholder="اختر التاريخ يدوياً (اختياري)..."
                onChange={(date, name) =>
                  handle_task_form_change({
                    target: { name, value: date },
                  } as any)
                }
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                الأهمية
              </label>
              <select
                name="importance"
                value={task_form_data.importance || "normal"}
                onChange={handle_task_form_change}
                className="w-full p-2 border rounded"
                required
              >
                <option value="normal">عادي</option>
                <option value="important">مهم</option>
                <option value="urgent">عاجل</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700">
              نوع المهمة
            </label>
            <select
              name="task_type"
              value={task_form_data.task_type || "admin"}
              onChange={handle_task_form_change}
              className="w-full p-2 border rounded"
              required
            >
              <option value="admin">مهمة إدارية عامة</option>
              <option value="office">مهمة مكتب</option>
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700">
              تخصيص لـ (المستلم)
            </label>
            <select
              name="assignee"
              value={restrictedAssigneeName || task_form_data.assignee || "بدون تخصيص"}
              onChange={handle_task_form_change}
              disabled={Boolean(restrictedAssigneeName)}
              className="w-full p-2 border rounded disabled:bg-gray-100 disabled:text-gray-600"
            >
              {restrictedAssigneeName ? (
                <option value={restrictedAssigneeName}>
                  {restrictedAssigneeName}
                </option>
              ) : (
                <>
                  <option value="الجميع">جميع مستخدمي المكتب</option>
                  <option value="بدون تخصيص">بدون تخصيص</option>
                  {Array.from(
                    new Set(
                      assistants.map((assistant) =>
                        typeof assistant === "string"
                          ? assistant
                          : assistant.name,
                      ),
                    ),
                  )
                    .filter((name) => name !== "الجميع" && name !== "بدون تخصيص")
                    .map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                </>
              )}
            </select>
            {restrictedAssigneeName && (
              <p className="mt-1 text-xs text-amber-700">
                تم تثبيت المهمة باسمك لأن مدير المكتب فعّل عرض المهام الموكلة إليك فقط.
              </p>
            )}
          </div>

          {formError && (
            <div className="p-3 text-xs font-semibold text-red-800 bg-red-50 border border-red-200 rounded-lg flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          {activeTab === "voice" && !task_form_data.audio_url && (
            <p className="text-xs text-amber-700 bg-amber-50 p-2 rounded border border-amber-200">
              يرجى الضغط على زر التسجيل أو رفع ملف صوتي لتسجيل رسالتك أولاً ثم الضغط على إرسال.
            </p>
          )}
          <div className="mt-6 flex justify-end gap-4">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 min-h-[42px] bg-gray-200 rounded-lg hover:bg-gray-300"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={
                isProcessingImage ||
                (activeTab === "voice" && !task_form_data.audio_url)
              }
              className="px-4 py-2 min-h-[42px] bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 font-semibold"
            >
              {activeTab === "voice" ? "إرسال المهمة الصوتية" : "حفظ المهمة"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default AdminTaskModal;
