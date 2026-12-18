import * as React from "react";
import { useData } from "../context/DataContext";
import { useFeedback } from "../context/FeedbackContext";
import {
  ArrowPathIcon,
  CheckCircleIcon,
  ClockIcon,
  ExclamationTriangleIcon,
  XMarkIcon,
} from "./icons";
import {
  buildRolloverPreviewItems,
  RolloverPreviewItem,
  RolloverStageRequestItem,
} from "../utils/caseRolloverUtils";
import { format_date } from "../utils/dateUtils";

interface CaseRolloverModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialStageId?: string;
}

const CaseRolloverModal: React.FC<CaseRolloverModalProps> = ({
  isOpen,
  onClose,
  initialStageId,
}) => {
  const { clients, stage_rollovers, rollover_stages, permissions } = useData();
  const { showFeedback } = useFeedback();

  const currentYear = new Date().getFullYear();
  const [activeTab, setActiveTab] = React.useState<"execute" | "history">(
    "execute",
  );
  const [targetYear, setTargetYear] = React.useState<number>(currentYear);
  const [searchQuery, setSearchQuery] = React.useState<string>("");
  const [filterMode, setFilterMode] = React.useState<
    "eligible" | "all" | "rolled_over"
  >("eligible");
  const [selectedStageIds, setSelectedStageIds] = React.useState<Set<string>>(
    new Set(),
  );
  const [newNumbersByStage, setNewNumbersByStage] = React.useState<
    Record<string, string>
  >({});
  const [manualOldYearByStage, setManualOldYearByStage] = React.useState<
    Record<string, string>
  >({});
  const [notesByStage, setNotesByStage] = React.useState<
    Record<string, string>
  >({});
  const [step, setStep] = React.useState<"select" | "confirm">("select");
  const [validationError, setValidationError] = React.useState<string | null>(
    null,
  );
  const [isSubmitting, setIsSubmitting] = React.useState<boolean>(false);

  // Reset modal transient state whenever opened
  React.useEffect(() => {
    if (!isOpen) return;
    setActiveTab("execute");
    setStep("select");
    setValidationError(null);
    setSearchQuery("");
    setNewNumbersByStage({});
    setManualOldYearByStage({});
    setNotesByStage({});
    setIsSubmitting(false);

    if (initialStageId) {
      setFilterMode("all");
      setSelectedStageIds(new Set([initialStageId]));
    } else {
      setFilterMode("eligible");
      setSelectedStageIds(new Set());
    }
  }, [isOpen, initialStageId]);

  const previewItems = React.useMemo<RolloverPreviewItem[]>(() => {
    const validYear =
      Number.isInteger(targetYear) && targetYear >= 1900 && targetYear <= 2200
        ? targetYear
        : currentYear;
    return buildRolloverPreviewItems({
      clients,
      rollovers: stage_rollovers || [],
      targetYear: validYear,
      stageIdFilter: initialStageId,
    });
  }, [clients, stage_rollovers, targetYear, initialStageId, currentYear]);

  const filteredItems = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return previewItems.filter((item) => {
      if (!initialStageId) {
        if (filterMode === "eligible" && item.alreadyRolledOver) return false;
        if (filterMode === "rolled_over" && !item.alreadyRolledOver)
          return false;
      }
      if (!q) return true;
      return (
        item.clientName.toLowerCase().includes(q) ||
        item.caseSubject.toLowerCase().includes(q) ||
        item.court.toLowerCase().includes(q) ||
        item.oldCaseNumber.toLowerCase().includes(q) ||
        String(item.inferredOldYear ?? "").includes(q)
      );
    });
  }, [previewItems, filterMode, searchQuery, initialStageId]);

  const eligibleVisibleItems = React.useMemo(
    () => filteredItems.filter((item) => !item.alreadyRolledOver),
    [filteredItems],
  );

  // Keep selected set restricted to stages eligible for targetYear
  React.useEffect(() => {
    setSelectedStageIds((prev) => {
      const eligibleIds = new Set(
        previewItems.filter((i) => !i.alreadyRolledOver).map((i) => i.stageId),
      );
      const next = new Set<string>();
      prev.forEach((id) => {
        if (eligibleIds.has(id)) next.add(id);
      });
      return next;
    });
  }, [previewItems]);

  const toggleStageSelection = (stageId: string) => {
    setValidationError(null);
    setSelectedStageIds((prev) => {
      const next = new Set(prev);
      if (next.has(stageId)) {
        next.delete(stageId);
      } else {
        next.add(stageId);
      }
      return next;
    });
  };

  const handleToggleSelectAllVisible = () => {
    setValidationError(null);
    const allSelected =
      eligibleVisibleItems.length > 0 &&
      eligibleVisibleItems.every((i) => selectedStageIds.has(i.stageId));
    setSelectedStageIds((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        eligibleVisibleItems.forEach((i) => next.delete(i.stageId));
      } else {
        eligibleVisibleItems.forEach((i) => next.add(i.stageId));
      }
      return next;
    });
  };

  const resolvedRequests = React.useMemo<
    Array<{
      item: RolloverPreviewItem;
      oldYear: number | null;
      newCaseNumber: string;
      notes: string;
    }>
  >(() => {
    return previewItems
      .filter((item) => selectedStageIds.has(item.stageId))
      .map((item) => {
        const manualRaw = (manualOldYearByStage[item.stageId] || "").trim();
        const manualParsed = manualRaw ? parseInt(manualRaw, 10) : NaN;
        const oldYear = Number.isInteger(manualParsed)
          ? manualParsed
          : item.inferredOldYear;
        return {
          item,
          oldYear,
          newCaseNumber: (newNumbersByStage[item.stageId] || "").trim(),
          notes: (notesByStage[item.stageId] || "").trim(),
        };
      });
  }, [
    previewItems,
    selectedStageIds,
    manualOldYearByStage,
    newNumbersByStage,
    notesByStage,
  ]);

  const handleProceedToConfirm = () => {
    setValidationError(null);
    if (!Number.isInteger(targetYear) || targetYear < 1900 || targetYear > 2200) {
      setValidationError("يرجى إدخال سنة جديدة صالحة للتدوير (مثال: 2027).");
      return;
    }
    if (resolvedRequests.length === 0) {
      setValidationError("يرجى اختيار مرحلة قضائية واحدة على الأقل للتدوير.");
      return;
    }
    for (const req of resolvedRequests) {
      if (req.item.alreadyRolledOver) {
        setValidationError(
          `المرحلة (${req.item.court} - ${req.item.caseSubject}) مدورة مسبقاً لعام ${targetYear}.`,
        );
        return;
      }
      if (
        req.oldYear === null ||
        !Number.isInteger(req.oldYear) ||
        req.oldYear < 1900 ||
        req.oldYear > 2200
      ) {
        setValidationError(
          `سنة الأساس القديمة غير محددة للمرحلة (${req.item.court} - ${req.item.caseSubject}). يرجى إدخالها يدوياً قبل المتابعة.`,
        );
        return;
      }
      if (req.oldYear >= targetYear) {
        setValidationError(
          `يجب أن تكون السنة الجديدة (${targetYear}) أكبر من سنة الأساس القديمة (${req.oldYear}) للمرحلة (${req.item.court}).`,
        );
        return;
      }
      if (!req.newCaseNumber) {
        setValidationError(
          `يرجى إدخال رقم الأساس الجديد للمرحلة (${req.item.court} - ${req.item.caseSubject}).`,
        );
        return;
      }
    }
    setStep("confirm");
  };

  const handleConfirmExecute = () => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    setValidationError(null);

    try {
      const requestItems: RolloverStageRequestItem[] = resolvedRequests.map(
        (req) => ({
          stageId: req.item.stageId,
          newCaseNumber: req.newCaseNumber,
          oldYear: req.oldYear,
          notes: req.notes || null,
        }),
      );

      const res = rollover_stages(requestItems, targetYear);
      if (!res.success) {
        setValidationError(res.error || "تعذر تنفيذ تدوير الدعاوى.");
        setStep("select");
        setIsSubmitting(false);
        return;
      }

      const totalUpdatedSessions = res.summaryItems.reduce(
        (sum, s) => sum + s.affectedSessionCount,
        0,
      );
      showFeedback(
        `تم تدوير ${res.summaryItems.length} مرحلة إلى عام ${targetYear} وتحديث ${totalUpdatedSessions} جلسة بنجاح.`,
        "success",
      );
      setIsSubmitting(false);
      onClose();
    } catch (err: any) {
      setValidationError(err?.message || "حدث خطأ غير متوقع أثناء التدوير.");
      setStep("select");
      setIsSubmitting(false);
    }
  };

  // Resolve client/case/court display labels for history tab
  const historyRows = React.useMemo(() => {
    const stageMap = new Map<
      string,
      { clientName: string; caseSubject: string; court: string }
    >();
    for (const c of clients || []) {
      for (const cs of c.cases || []) {
        for (const st of cs.stages || []) {
          stageMap.set(st.id, {
            clientName: c.name,
            caseSubject: cs.subject,
            court: st.court,
          });
        }
      }
    }

    return [...(stage_rollovers || [])]
      .filter((r) => !initialStageId || r.stage_id === initialStageId)
      .sort((a, b) => {
        const ta = Date.parse(a.rolled_over_at || a.updated_at || "") || 0;
        const tb = Date.parse(b.rolled_over_at || b.updated_at || "") || 0;
        return tb - ta;
      })
      .map((r) => ({
        record: r,
        meta: stageMap.get(r.stage_id),
      }));
  }, [stage_rollovers, clients, initialStageId]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 bg-black bg-opacity-50 flex items-start justify-center z-50 no-print p-3 sm:p-4 overflow-y-auto"
      onClick={onClose}
      dir="rtl"
    >
      <div
        className="bg-white rounded-lg shadow-xl w-full max-w-5xl my-4 sm:my-8 flex flex-col max-h-[90vh] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-200 bg-gray-50">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-blue-100 text-blue-700 rounded-lg">
              <ArrowPathIcon className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg sm:text-xl font-bold text-gray-800">
                تدوير الدعاوى السنوي
              </h2>
              <p className="text-xs text-gray-500">
                تحديث أرقام أساس المراحل القضائية وجلسات السنة الجديدة مع حفظ أرقام الجلسات السابقة
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-gray-400 hover:text-gray-600 rounded-lg hover:bg-gray-200 transition-colors"
            aria-label="إغلاق"
          >
            <XMarkIcon className="w-5 h-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-gray-200 px-5 bg-white">
          <button
            type="button"
            onClick={() => {
              setActiveTab("execute");
              setValidationError(null);
            }}
            className={`px-4 py-3 text-sm font-semibold border-b-2 transition-colors ${
              activeTab === "execute"
                ? "border-blue-600 text-blue-600"
                : "border-transparent text-gray-500 hover:text-gray-700"
            }`}
          >
            تدوير المراحل القضائية
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab("history");
              setValidationError(null);
            }}
            className={`px-4 py-3 text-sm font-semibold border-b-2 transition-colors flex items-center gap-2 ${
              activeTab === "history"
                ? "border-blue-600 text-blue-600"
                : "border-transparent text-gray-500 hover:text-gray-700"
            }`}
          >
            <ClockIcon className="w-4 h-4" />
            <span>سجل التدوير ({historyRows.length})</span>
          </button>
        </div>

        {/* Content */}
        {!permissions.can_rollover_cases && activeTab === "execute" ? (
          <div className="p-8 text-center space-y-2">
            <ExclamationTriangleIcon className="w-10 h-10 text-amber-500 mx-auto" />
            <p className="text-base font-semibold text-gray-800">
              ليس لديك صلاحية تنفيذ تدوير الدعاوى السنوي.
            </p>
            <p className="text-sm text-gray-500">
              يرجى مراجعة مدير المكتب لتفعيل صلاحية «تدوير الدعاوى السنوي».
            </p>
          </div>
        ) : activeTab === "execute" ? (
          step === "select" ? (
            <>
              {/* Controls bar */}
              <div className="p-4 border-b border-gray-200 bg-gray-50 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                  <div className="flex flex-wrap items-end gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1">
                        السنة الجديدة للتدوير
                      </label>
                      <input
                        type="number"
                        min={1990}
                        max={2150}
                        value={targetYear}
                        onChange={(e) => {
                          const v = parseInt(e.target.value, 10);
                          setTargetYear(Number.isNaN(v) ? currentYear : v);
                          setStep("select");
                          setValidationError(null);
                        }}
                        className="w-28 px-3 py-2 border border-gray-300 rounded-lg text-sm font-bold text-gray-800 bg-white focus:ring-blue-500 focus:border-blue-500 tabular-nums"
                      />
                    </div>
                    {!initialStageId && (
                      <div className="flex items-center gap-1 bg-white p-1 border border-gray-200 rounded-lg">
                        {[
                          {
                            id: "eligible",
                            label: `المتاحة للتدوير (${previewItems.filter((i) => !i.alreadyRolledOver).length})`,
                          },
                          {
                            id: "rolled_over",
                            label: `المدورة لعام ${targetYear} (${previewItems.filter((i) => i.alreadyRolledOver).length})`,
                          },
                          {
                            id: "all",
                            label: `الكل (${previewItems.length})`,
                          },
                        ].map((tab) => (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => setFilterMode(tab.id as any)}
                            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                              filterMode === tab.id
                                ? "bg-blue-600 text-white"
                                : "text-gray-600 hover:bg-gray-100"
                            }`}
                          >
                            {tab.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="w-full sm:w-72">
                    <input
                      type="search"
                      placeholder="ابحث بالموكل، الدعوى، المحكمة، رقم الأساس..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg bg-white focus:ring-blue-500 focus:border-blue-500"
                    />
                  </div>
                </div>

                {eligibleVisibleItems.length > 0 && (
                  <div className="flex items-center justify-between text-xs text-gray-600 pt-1">
                    <label className="inline-flex items-center gap-2 cursor-pointer font-semibold text-gray-700">
                      <input
                        type="checkbox"
                        checked={
                          eligibleVisibleItems.length > 0 &&
                          eligibleVisibleItems.every((i) =>
                            selectedStageIds.has(i.stageId),
                          )
                        }
                        onChange={handleToggleSelectAllVisible}
                        className="w-4 h-4 text-blue-600 rounded border-gray-300 focus:ring-blue-500"
                      />
                      <span>
                        تحديد الكل المتاح ({eligibleVisibleItems.length})
                      </span>
                    </label>
                    <span className="tabular-nums">
                      المحدد حالياً: <strong>{selectedStageIds.size}</strong> مرحله
                    </span>
                  </div>
                )}

                {validationError && (
                  <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs sm:text-sm flex items-start gap-2">
                    <ExclamationTriangleIcon className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
                    <span>{validationError}</span>
                  </div>
                )}
              </div>

              {/* Stages List */}
              <div className="flex-1 overflow-y-auto p-4 space-y-3">
                {filteredItems.length === 0 ? (
                  <div className="p-8 text-center text-gray-500 text-sm">
                    لا توجد مراحل قضائية مطابقة للعرض الحالي.
                  </div>
                ) : (
                  filteredItems.map((item) => {
                    const isSelected = selectedStageIds.has(item.stageId);
                    const requiresManualOldYear =
                      !item.alreadyRolledOver &&
                      (item.isOldYearAmbiguous || item.inferredOldYear === null);
                    const manualYearVal = manualOldYearByStage[item.stageId] ?? "";
                    const newNumberVal = newNumbersByStage[item.stageId] ?? "";
                    const noteVal = notesByStage[item.stageId] ?? "";

                    return (
                      <div
                        key={item.stageId}
                        className={`border rounded-lg p-3.5 transition-colors ${
                          item.alreadyRolledOver
                            ? "bg-emerald-50/60 border-emerald-200"
                            : isSelected
                              ? "bg-blue-50/60 border-blue-300"
                              : "bg-white border-gray-200 hover:border-gray-300"
                        }`}
                      >
                        <div className="flex items-start gap-3">
                          <div className="pt-1">
                            <input
                              type="checkbox"
                              disabled={item.alreadyRolledOver}
                              checked={isSelected}
                              onChange={() => toggleStageSelection(item.stageId)}
                              aria-label={`تحديد مرحلة ${item.court}`}
                              className="w-4 h-4 text-blue-600 rounded border-gray-300 focus:ring-blue-500 disabled:opacity-40 cursor-pointer"
                            />
                          </div>

                          <div className="flex-1 min-w-0 space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                <span className="font-bold text-gray-900">
                                  {item.clientName}
                                </span>
                                <span className="text-gray-400">•</span>
                                <span className="text-sm font-semibold text-indigo-800">
                                  {item.caseSubject}
                                </span>
                                <span className="text-gray-400">•</span>
                                <span className="text-sm font-medium text-yellow-800">
                                  {item.court}
                                </span>
                              </div>

                              {item.alreadyRolledOver && (
                                <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 bg-emerald-100 border border-emerald-300 px-2.5 py-1 rounded-md">
                                  <CheckCircleIcon className="w-4 h-4" />
                                  <span>
                                    تم التدوير لعام {targetYear} (أساس{" "}
                                    {item.existingRollover?.new_case_number ||
                                      item.oldCaseNumber}
                                    )
                                  </span>
                                </span>
                              )}
                            </div>

                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs text-gray-700 bg-gray-50 p-2.5 rounded-md border border-gray-100">
                              <div>
                                <span className="text-gray-500 block">
                                  رقم الأساس القديم
                                </span>
                                <span className="font-bold tabular-nums text-gray-900">
                                  {item.oldCaseNumber || "غير مسجل"}
                                </span>
                              </div>
                              <div>
                                <span className="text-gray-500 block">
                                  سنة الأساس القديمة
                                </span>
                                <span
                                  className={`font-bold tabular-nums ${
                                    requiresManualOldYear
                                      ? "text-amber-700"
                                      : "text-gray-900"
                                  }`}
                                >
                                  {item.inferredOldYear ?? "غير محددة (تحديد يدوي)"}
                                </span>
                              </div>
                              <div>
                                <span className="text-gray-500 block">
                                  جلسات سنة {targetYear}
                                </span>
                                <span className="font-bold tabular-nums text-blue-700">
                                  {item.targetYearSessionCount} جلسة
                                </span>
                              </div>
                              <div>
                                <span className="text-gray-500 block">
                                  جلسات سابقة محفوظة
                                </span>
                                <span className="font-bold tabular-nums text-gray-700">
                                  {item.priorSessionsCount} جلسة
                                </span>
                              </div>
                            </div>

                            {isSelected && !item.alreadyRolledOver && (
                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                                <div>
                                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                                    رقم الأساس الجديد لعام {targetYear}{" "}
                                    <span className="text-red-500">*</span>
                                  </label>
                                  <input
                                    type="text"
                                    placeholder="مثال: 1200"
                                    value={newNumberVal}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setNewNumbersByStage((prev) => ({
                                        ...prev,
                                        [item.stageId]: val,
                                      }));
                                      setValidationError(null);
                                    }}
                                    className="w-full px-3 py-1.5 text-sm border border-gray-300 rounded-md bg-white focus:ring-blue-500 focus:border-blue-500 tabular-nums"
                                  />
                                </div>

                                <div>
                                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                                    سنة الأساس القديمة{" "}
                                    {requiresManualOldYear && (
                                      <span className="text-amber-700">
                                        (مطلوب تحديدها)
                                      </span>
                                    )}
                                  </label>
                                  <input
                                    type="number"
                                    min={1990}
                                    max={2150}
                                    placeholder={
                                      item.inferredOldYear
                                        ? String(item.inferredOldYear)
                                        : "أدخل السنة القديمة"
                                    }
                                    value={
                                      manualYearVal ||
                                      (item.inferredOldYear
                                        ? String(item.inferredOldYear)
                                        : "")
                                    }
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setManualOldYearByStage((prev) => ({
                                        ...prev,
                                        [item.stageId]: val,
                                      }));
                                      setValidationError(null);
                                    }}
                                    className={`w-full px-3 py-1.5 text-sm border rounded-md bg-white tabular-nums ${
                                      requiresManualOldYear && !manualYearVal
                                        ? "border-amber-400 focus:ring-amber-500"
                                        : "border-gray-300 focus:ring-blue-500"
                                    }`}
                                  />
                                  {requiresManualOldYear &&
                                    item.candidateYears.length > 0 && (
                                      <div className="flex flex-wrap gap-1 mt-1">
                                        {item.candidateYears.map((cy) => (
                                          <button
                                            key={cy}
                                            type="button"
                                            onClick={() =>
                                              setManualOldYearByStage((prev) => ({
                                                ...prev,
                                                [item.stageId]: String(cy),
                                              }))
                                            }
                                            className="px-2 py-0.5 text-[11px] bg-amber-100 text-amber-800 rounded hover:bg-amber-200 tabular-nums"
                                          >
                                            {cy}
                                          </button>
                                        ))}
                                      </div>
                                    )}
                                </div>

                                <div>
                                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                                    ملاحظة (اختياري)
                                  </label>
                                  <input
                                    type="text"
                                    placeholder="ملاحظة عن التدوير..."
                                    value={noteVal}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setNotesByStage((prev) => ({
                                        ...prev,
                                        [item.stageId]: val,
                                      }));
                                    }}
                                    className="w-full px-3 py-1.5 text-sm border border-gray-300 rounded-md bg-white focus:ring-blue-500 focus:border-blue-500"
                                  />
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Footer */}
              <div className="px-5 py-3.5 border-t border-gray-200 bg-gray-50 flex flex-col sm:flex-row items-center justify-between gap-3">
                <div className="text-xs text-gray-600 tabular-nums">
                  {selectedStageIds.size > 0 ? (
                    <span>
                      سيتم تحديث <strong>{selectedStageIds.size}</strong> مرحلة و{" "}
                      <strong>
                        {resolvedRequests.reduce(
                          (acc, r) => acc + r.item.targetYearSessionCount,
                          0,
                        )}
                      </strong>{" "}
                      جلسة في سنة {targetYear}.
                    </span>
                  ) : (
                    <span>اختر مرحلة واحدة أو أكثر للمتابعة.</span>
                  )}
                </div>
                <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-4 py-2 text-sm bg-gray-200 text-gray-700 font-semibold rounded-lg hover:bg-gray-300"
                  >
                    إلغاء
                  </button>
                  <button
                    type="button"
                    onClick={handleProceedToConfirm}
                    disabled={selectedStageIds.size === 0}
                    className="px-5 py-2 text-sm bg-blue-600 text-white font-semibold rounded-lg hover:bg-blue-700 disabled:bg-gray-300 disabled:cursor-not-allowed transition-colors"
                  >
                    مراجعة وتأكيد التدوير
                  </button>
                </div>
              </div>
            </>
          ) : (
            /* Step 2: Confirmation Table */
            <>
              <div className="p-5 flex-1 overflow-y-auto space-y-4">
                <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs sm:text-sm space-y-1">
                  <p className="font-bold">تأكيد قبل تنفيذ التدوير السنوي:</p>
                  <p>
                    سيتم تحديث رقم الأساس وسنة الأساس للمراحل التالية وتعديل أرقام جلسات سنة{" "}
                    <strong className="tabular-nums">{targetYear}</strong> فقط، مع الإبقاء على أرقام جميع الجلسات السابقة وتواريخها وباقي بيانات القضايا دون أي تغيير.
                  </p>
                </div>

                <div className="overflow-x-auto border border-gray-200 rounded-lg">
                  <table className="w-full text-sm text-right text-gray-700">
                    <thead className="bg-gray-100 text-xs text-gray-700">
                      <tr>
                        <th className="px-3 py-2.5">الموكل والقضية</th>
                        <th className="px-3 py-2.5">المحكمة</th>
                        <th className="px-3 py-2.5">الأساس القديم</th>
                        <th className="px-3 py-2.5">الأساس الجديد</th>
                        <th className="px-3 py-2.5">جلسات {targetYear} المتأثرة</th>
                        <th className="px-3 py-2.5">جلسات سابقة محفوظة</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-200 bg-white">
                      {resolvedRequests.map((req) => (
                        <tr key={req.item.stageId}>
                          <td className="px-3 py-2.5">
                            <div className="font-bold text-gray-900">
                              {req.item.clientName}
                            </div>
                            <div className="text-xs text-gray-500">
                              {req.item.caseSubject}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 font-medium">
                            {req.item.court}
                          </td>
                          <td className="px-3 py-2.5 tabular-nums text-gray-600">
                            {req.item.oldCaseNumber || "—"} / {req.oldYear}
                          </td>
                          <td className="px-3 py-2.5 tabular-nums font-bold text-blue-700">
                            {req.newCaseNumber} / {targetYear}
                          </td>
                          <td className="px-3 py-2.5 tabular-nums font-bold text-emerald-700">
                            {req.item.targetYearSessionCount}
                          </td>
                          <td className="px-3 py-2.5 tabular-nums text-gray-600">
                            {req.item.priorSessionsCount}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {validationError && (
                  <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs sm:text-sm">
                    {validationError}
                  </div>
                )}
              </div>

              <div className="px-5 py-3.5 border-t border-gray-200 bg-gray-50 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setStep("select")}
                  disabled={isSubmitting}
                  className="px-4 py-2 text-sm bg-gray-200 text-gray-700 font-semibold rounded-lg hover:bg-gray-300"
                >
                  رجوع للتعديل
                </button>
                <button
                  type="button"
                  onClick={handleConfirmExecute}
                  disabled={isSubmitting}
                  className="px-6 py-2 text-sm bg-emerald-600 text-white font-bold rounded-lg hover:bg-emerald-700 disabled:bg-gray-300 transition-colors"
                >
                  {isSubmitting ? "جارٍ التنفيذ..." : "تأكيد وتنفيذ التدوير"}
                </button>
              </div>
            </>
          )
        ) : (
          /* Tab 2: Audit Log History */
          <div className="p-4 flex-1 overflow-y-auto">
            {historyRows.length === 0 ? (
              <div className="p-10 text-center text-gray-500 text-sm">
                لا توجد عمليات تدوير مسجلة حتى الآن.
              </div>
            ) : (
              <div className="overflow-x-auto border border-gray-200 rounded-lg">
                <table className="w-full text-sm text-right text-gray-700">
                  <thead className="bg-gray-100 text-xs text-gray-700">
                    <tr>
                      <th className="px-3 py-2.5">التاريخ</th>
                      <th className="px-3 py-2.5">الموكل والقضية</th>
                      <th className="px-3 py-2.5">المحكمة</th>
                      <th className="px-3 py-2.5">الأساس القديم</th>
                      <th className="px-3 py-2.5">الأساس الجديد</th>
                      <th className="px-3 py-2.5">الجلسات المحدّثة</th>
                      <th className="px-3 py-2.5">بواسطة</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-200 bg-white">
                    {historyRows.map(({ record, meta }) => (
                      <tr key={record.id}>
                        <td className="px-3 py-2.5 whitespace-nowrap text-xs text-gray-600 tabular-nums">
                          {format_date(record.rolled_over_at)}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="font-semibold text-gray-900">
                            {meta?.clientName || "—"}
                          </div>
                          <div className="text-xs text-gray-500">
                            {meta?.caseSubject || "—"}
                          </div>
                        </td>
                        <td className="px-3 py-2.5">
                          {meta?.court || "مرحلة محذوفة"}
                        </td>
                        <td className="px-3 py-2.5 tabular-nums text-gray-600">
                          {record.old_case_number || "—"} / {record.old_year}
                        </td>
                        <td className="px-3 py-2.5 tabular-nums font-bold text-blue-700">
                          {record.new_case_number} / {record.new_year}
                        </td>
                        <td className="px-3 py-2.5 tabular-nums font-semibold">
                          {record.affected_session_count}
                        </td>
                        <td className="px-3 py-2.5 text-xs text-gray-600">
                          {record.performed_by_name || "مدير المكتب"}
                          {record.notes ? (
                            <div className="text-gray-400 mt-0.5">
                              {record.notes}
                            </div>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default CaseRolloverModal;
