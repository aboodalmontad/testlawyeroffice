import * as React from "react";
import {
  Calendar,
  Scale,
  Calculator,
  Users,
  CheckCircle2,
  FileText,
  X,
  ZoomIn,
  Maximize2,
  Minimize2,
  ChevronRight,
  ChevronLeft,
  Monitor,
  Smartphone,
  ShieldCheck,
  Clock,
  FolderOpen,
} from "lucide-react";
import { LandingScreenshot } from "../utils/landingConfig";
import Logo from "./Logo";

export type ScreenPreviewId = "agenda" | "cases" | "accounting" | "team";

export interface ScreenPreviewMeta {
  id: ScreenPreviewId;
  title: string;
  subtitle: string;
  moduleLabel: string;
  highlights: string[];
}

export const APP_SCREEN_PREVIEWS: ScreenPreviewMeta[] = [
  {
    id: "agenda",
    title: "المفكرة اليومية والتقويم وجدول الجلسات",
    subtitle: "استعراض جلسات اليوم ومواعيد المكتب والمهام الإدارية المصنفة حسب المحكمة في شاشة واحدة.",
    moduleLabel: "شاشة المفكرة والتقويم",
    highlights: ["تقويم شهري مع مؤشرات الجلسات", "جدول الجلسات وأسباب التأجيل", "مواعيد المكتب والتنبيهات"],
  },
  {
    id: "cases",
    title: "ملف الموكل والأضابير والمراحل والمستندات",
    subtitle: "هيكل مترابط يجمع بيانات الموكل، القضايا، المراحل القضائية، المهام، الملاحظات القابلة للإتمام، وأرشيف المستندات.",
    moduleLabel: "شاشة الموكلين والقضايا",
    highlights: ["المراحل القضائية وقرارات الحسم", "ملاحظات القضية مع حالة الإتمام", "معاينة وأرشفة الوثائق والصور"],
  },
  {
    id: "accounting",
    title: "المحاسبة المالية والفواتير والتقارير",
    subtitle: "متابعة المقبوضات والمصروفات والرصيد الصافي للمكتب ولكل قضية بالليرة السورية مع فواتير قابلة للطباعة.",
    moduleLabel: "شاشة المحاسبة والفواتير",
    highlights: ["بطاقات إجمالي المقبوضات والمصروفات", "سجل القيود اليومية وفواتير A4", "تقارير مالية ورسوم بيانية"],
  },
  {
    id: "team",
    title: "إدارة المساعدين والصلاحيات وسجل النشاطات",
    subtitle: "تحديد صلاحيات الوصول بدقة لكل مساعد في المكتب مع متابعة سجل العمليات وتفاصيل كل تعديل.",
    moduleLabel: "شاشة الصلاحيات والفريق",
    highlights: ["29 صلاحية وصول قابلة للتخصيص", "ربط المساعدين برقم المحامي", "سجل نشاطات المكتب التدقيقي"],
  },
];

const AgendaPreviewContent: React.FC<{ compact?: boolean }> = ({ compact = false }) => (
  <div className="bg-slate-50 text-slate-800 p-3 sm:p-4 rounded-xl border border-slate-200/80 text-right select-none" dir="rtl">
    {/* App top bar */}
    <div className="flex items-center justify-between bg-white px-3 py-2 rounded-lg border border-slate-200 mb-3">
      <div className="flex items-center gap-2">
        <Logo alt="مكتب المحامي" className="w-6 h-6 rounded object-contain bg-white p-0.5" />
        <span className="font-bold text-xs text-slate-900">مكتب المحامي</span>
        <span className="hidden sm:inline text-[11px] text-slate-400">· المفكرة اليومية</span>
      </div>
      <div className="flex items-center gap-1.5 text-[10px]">
        <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 font-semibold">متصل · تمت المزامنة</span>
      </div>
    </div>

    <div className={`grid grid-cols-1 ${compact ? "lg:grid-cols-12" : "md:grid-cols-12"} gap-3`}>
      {/* Calendar Mini Panel */}
      <div className={`${compact ? "lg:col-span-4" : "md:col-span-4"} bg-white rounded-lg border border-slate-200 p-3`}>
        <div className="flex items-center justify-between mb-2 pb-1.5 border-b border-slate-100">
          <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
            <Calendar className="w-3.5 h-3.5 text-[#0F213B]" />
            التقويم الشهري
          </span>
          <span className="text-[10px] text-slate-500">الأسبوع الحالي</span>
        </div>
        <div className="grid grid-cols-7 gap-1 text-center text-[10px] text-slate-400 mb-1">
          <span>س</span><span>ح</span><span>ن</span><span>ث</span><span>ر</span><span>خ</span><span>ج</span>
        </div>
        <div className="grid grid-cols-7 gap-1 text-center text-[11px]">
          {[10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23].map((d) => (
            <div
              key={d}
              className={`py-1 rounded font-medium tabular-nums relative ${
                d === 14
                  ? "bg-[#0F213B] text-white font-bold"
                  : d === 12 || d === 18 || d === 21
                    ? "bg-amber-50 text-amber-900 border border-amber-200"
                    : "text-slate-700 hover:bg-slate-50"
              }`}
            >
              {d}
            </div>
          ))}
        </div>
        <div className="mt-3 pt-2 border-t border-slate-100 space-y-1.5 text-[10px] text-slate-600">
          <div className="flex items-center justify-between">
            <span>جلسات اليوم</span>
            <span className="font-bold text-[#0F213B] tabular-nums">3 جلسات</span>
          </div>
          <div className="flex items-center justify-between">
            <span>مواعيد مجدولة</span>
            <span className="font-bold text-[#9E7B2F] tabular-nums">2 موعد</span>
          </div>
        </div>
      </div>

      {/* Sessions & Tasks Panel */}
      <div className={`${compact ? "lg:col-span-8" : "md:col-span-8"} space-y-3`}>
        <div className="bg-white rounded-lg border border-slate-200 overflow-hidden">
          <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
            <span className="text-xs font-bold text-slate-800">جلسات المحاكم</span>
            <span className="text-[10px] text-slate-500">ترحيل · حسم · مشاركة</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[11px] text-right">
              <thead className="bg-slate-50/70 text-slate-500 border-b border-slate-100">
                <tr>
                  <th className="py-1.5 px-2.5 font-semibold">المحكمة والأساس</th>
                  <th className="py-1.5 px-2.5 font-semibold">الأطراف</th>
                  <th className="py-1.5 px-2.5 font-semibold">سبب التأجيل</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                <tr>
                  <td className="py-2 px-2.5">
                    <div className="font-bold text-slate-800">البداية المدنية الأولى</div>
                    <div className="text-[10px] text-slate-500 tabular-nums">أساس: 1428</div>
                  </td>
                  <td className="py-2 px-2.5 text-slate-700">موكل مدعي · ضد خصم</td>
                  <td className="py-2 px-2.5 text-slate-600">لإبراز الوكالة والمذكرات</td>
                </tr>
                <tr>
                  <td className="py-2 px-2.5">
                    <div className="font-bold text-slate-800">محكمة الاستئناف</div>
                    <div className="text-[10px] text-slate-500 tabular-nums">أساس: 615</div>
                  </td>
                  <td className="py-2 px-2.5 text-slate-700">ملف عقاري · مرافعة</td>
                  <td className="py-2 px-2.5 text-slate-600">للتدقيق وتقديم البينات</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div className="bg-white rounded-lg border border-slate-200 p-2.5">
            <div className="text-[11px] font-bold text-slate-800 mb-1.5">المهام الإدارية (حسب الموقع)</div>
            <div className="space-y-1 text-[10px] text-slate-600">
              <div className="flex items-center gap-1.5">
                <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
                <span>القصر العدلي · استخراج صورة قرار</span>
              </div>
              <div className="flex items-center gap-1.5">
                <Clock className="w-3 h-3 text-amber-600 shrink-0" />
                <span>دائرة التنفيذ · متابعة تبليغ</span>
              </div>
            </div>
          </div>
          <div className="bg-white rounded-lg border border-slate-200 p-2.5">
            <div className="text-[11px] font-bold text-slate-800 mb-1.5">المواعيد والتنبيهات</div>
            <div className="space-y-1 text-[10px] text-slate-600">
              <div className="flex items-center justify-between">
                <span>اجتماع مع موكل جديد</span>
                <span className="font-semibold text-[#0F213B] tabular-nums">11:30 ص</span>
              </div>
              <div className="flex items-center justify-between">
                <span>مراجعة عقد صلح</span>
                <span className="font-semibold text-[#9E7B2F] tabular-nums">02:00 م</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
);

const CasesPreviewContent: React.FC = () => (
  <div className="bg-slate-50 text-slate-800 p-3 sm:p-4 rounded-xl border border-slate-200/80 text-right select-none" dir="rtl">
    <div className="bg-white rounded-lg border border-slate-200 p-3 mb-3">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
        <div>
          <div className="text-xs font-bold text-slate-900">ملف الموكل · إضبارة القضية</div>
          <div className="text-[11px] text-slate-500">الموضوع: دعوى إزالة شيوع / تثبيت ملكية · الحالة: جارية</div>
        </div>
        <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded">قضية نشطة</span>
      </div>

      {/* Tabs mimicking ClientsTreeView */}
      <div className="flex flex-wrap gap-1.5 py-2 border-b border-slate-100 text-[10px] font-bold">
        <span className="px-2.5 py-1 rounded bg-[#0F213B] text-white">المراحل القضائية</span>
        <span className="px-2.5 py-1 rounded bg-slate-100 text-slate-600">المهام</span>
        <span className="px-2.5 py-1 rounded bg-amber-50 text-amber-900 border border-amber-200">الملاحظات</span>
        <span className="px-2.5 py-1 rounded bg-slate-100 text-slate-600">المستندات</span>
        <span className="px-2.5 py-1 rounded bg-slate-100 text-slate-600">محاسبة القضية</span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3">
        <div className="bg-slate-50 rounded-lg p-2.5 border border-slate-200">
          <div className="text-[11px] font-bold text-slate-800 mb-1.5 flex items-center gap-1.5">
            <Scale className="w-3.5 h-3.5 text-[#0F213B]" />
            المرحلة الابتدائية · رقم الأساس 842
          </div>
          <div className="text-[10px] text-slate-600 space-y-1">
            <div>اتفاق الأتعاب: دفعة أولى + نسبة عند التحصيل</div>
            <div>تاريخ أول جلسة · سجل الجلسات المتعاقبة</div>
            <div>ملخص القرار ورقم القرار عند الحسم</div>
          </div>
        </div>
        <div className="bg-slate-50 rounded-lg p-2.5 border border-slate-200">
          <div className="text-[11px] font-bold text-slate-800 mb-1.5 flex items-center gap-1.5">
            <FileText className="w-3.5 h-3.5 text-[#9E7B2F]" />
            ملاحظات القضية وأرشيف الوثائق
          </div>
          <div className="space-y-1.5 text-[10px] text-slate-600">
            <div className="flex items-center gap-1.5">
              <input type="checkbox" checked readOnly className="w-3 h-3 accent-[#0F213B]" />
              <span className="line-through text-slate-400">إيداع صورة الوكالة والهوية في ملف القضية</span>
            </div>
            <div className="flex items-center gap-1.5">
              <input type="checkbox" checked={false} readOnly className="w-3 h-3 accent-[#0F213B]" />
              <span>تجهيز لائحة الجواب والبينات الخطية</span>
            </div>
            <div className="pt-1 flex items-center gap-2 text-[10px] text-blue-700">
              <FolderOpen className="w-3 h-3" />
              <span>مستندات مرفقة: PDF · DOCX · صور كاميرا</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
);

const AccountingPreviewContent: React.FC = () => (
  <div className="bg-slate-50 text-slate-800 p-3 sm:p-4 rounded-xl border border-slate-200/80 text-right select-none" dir="rtl">
    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 mb-3">
      <div className="bg-emerald-50/90 border border-emerald-200 p-2.5 rounded-lg">
        <div className="text-[10px] font-semibold text-emerald-800">إجمالي المقبوضات</div>
        <div className="text-xs sm:text-sm font-bold text-emerald-700 tabular-nums mt-0.5">مقبوضات الأتعاب ل.س</div>
      </div>
      <div className="bg-rose-50/90 border border-rose-200 p-2.5 rounded-lg">
        <div className="text-[10px] font-semibold text-rose-800">إجمالي المصروفات</div>
        <div className="text-xs sm:text-sm font-bold text-rose-700 tabular-nums mt-0.5">رسوم ومصاريف ل.س</div>
      </div>
      <div className="col-span-2 sm:col-span-1 bg-blue-50/90 border border-blue-200 p-2.5 rounded-lg">
        <div className="text-[10px] font-semibold text-blue-800">الرصيد الصافي</div>
        <div className="text-xs sm:text-sm font-bold text-blue-700 tabular-nums mt-0.5">صافي المكتب ل.س</div>
      </div>
    </div>

    <div className="bg-white rounded-lg border border-slate-200 p-3">
      <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-100">
        <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
          <Calculator className="w-3.5 h-3.5 text-[#0F213B]" />
          القيود اليومية · الفواتير · التقارير
        </span>
        <span className="text-[10px] text-slate-500">طباعة فواتير A4</span>
      </div>
      <div className="space-y-1.5 text-[11px]">
        <div className="flex items-center justify-between py-1 border-b border-slate-100">
          <span className="text-slate-700">دفعة أتعاب محاماة — مرتبطة بملف الموكل والقضية</span>
          <span className="font-bold text-emerald-700">مقبوض</span>
        </div>
        <div className="flex items-center justify-between py-1 border-b border-slate-100">
          <span className="text-slate-700">رسوم وطوابع واستدعاء محكمة</span>
          <span className="font-bold text-rose-700">مصروف</span>
        </div>
        <div className="flex items-center justify-between py-1">
          <span className="text-slate-700">فاتورة موكل مع الضريبة والحسم وإمكانية الطباعة</span>
          <span className="font-bold text-[#0F213B]">فاتورة</span>
        </div>
      </div>
    </div>
  </div>
);

const TeamPreviewContent: React.FC = () => (
  <div className="bg-slate-50 text-slate-800 p-3 sm:p-4 rounded-xl border border-slate-200/80 text-right select-none" dir="rtl">
    <div className="bg-white rounded-lg border border-slate-200 p-3">
      <div className="flex items-center justify-between pb-2 mb-2.5 border-b border-slate-100">
        <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
          <Users className="w-3.5 h-3.5 text-[#0F213B]" />
          إدارة المساعدين وتحديد الصلاحيات الدقيقة
        </span>
        <span className="text-[10px] text-[#9E7B2F] font-semibold">29 صلاحية قابلة للتخصيص</span>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[10px]">
        <div className="p-2 bg-slate-50 rounded border border-slate-200 space-y-1">
          <div className="font-bold text-slate-800 mb-1">صلاحيات القضايا والجلسات</div>
          <div className="flex items-center gap-1.5"><ShieldCheck className="w-3 h-3 text-emerald-600" /> عرض وإضافة الجلسات وترحيلها</div>
          <div className="flex items-center gap-1.5"><ShieldCheck className="w-3 h-3 text-emerald-600" /> رفع ومعاينة وثائق القضايا</div>
          <div className="flex items-center gap-1.5 text-slate-400">تقييد الحذف أو حسم المراحل حسب الرغبة</div>
        </div>
        <div className="p-2 bg-slate-50 rounded border border-slate-200 space-y-1">
          <div className="font-bold text-slate-800 mb-1">المالية وسجل النشاطات</div>
          <div className="flex items-center gap-1.5"><ShieldCheck className="w-3 h-3 text-[#0F213B]" /> التحكم بإظهار أو إخفاء المحاسبة</div>
          <div className="flex items-center gap-1.5"><ShieldCheck className="w-3 h-3 text-[#0F213B]" /> إرسال المهام الصوتية للفريق</div>
          <div className="flex items-center gap-1.5"><ShieldCheck className="w-3 h-3 text-[#0F213B]" /> تسجيل تلقائي للنشاطات بالوقت والتاريخ</div>
        </div>
      </div>
    </div>
  </div>
);

export const renderScreenPreview = (id: ScreenPreviewId, compact = false) => {
  switch (id) {
    case "agenda":
      return <AgendaPreviewContent compact={compact} />;
    case "cases":
      return <CasesPreviewContent />;
    case "accounting":
      return <AccountingPreviewContent />;
    case "team":
      return <TeamPreviewContent />;
  }
};

interface FullscreenImageLightboxProps {
  items: LandingScreenshot[];
  activeId: string | null;
  onChangeId: (id: string) => void;
  onClose: () => void;
}

export const FullscreenImageLightbox: React.FC<FullscreenImageLightboxProps> = ({
  items,
  activeId,
  onChangeId,
  onClose,
}) => {
  const [actualSize, setActualSize] = React.useState(false);

  const currentIndex = activeId
    ? items.findIndex((s) => s.id === activeId)
    : -1;
  const current = currentIndex >= 0 ? items[currentIndex] : null;

  React.useEffect(() => {
    setActualSize(false);
  }, [activeId]);

  React.useEffect(() => {
    if (!current) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      } else if (items.length > 1 && e.key === "ArrowRight") {
        const prevIdx = (currentIndex - 1 + items.length) % items.length;
        onChangeId(items[prevIdx].id);
      } else if (items.length > 1 && e.key === "ArrowLeft") {
        const nextIdx = (currentIndex + 1) % items.length;
        onChangeId(items[nextIdx].id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [current, currentIndex, items, onChangeId, onClose]);

  if (!current) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/95 backdrop-blur-sm flex items-center justify-center p-1 sm:p-3"
      onClick={onClose}
      dir="rtl"
    >
      <div
        className="w-[98vw] max-w-[1680px] h-[96vh] bg-[#070F1C] rounded-xl sm:rounded-2xl shadow-2xl border border-white/15 flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Slim Header */}
        <div className="px-3 sm:px-5 py-2.5 bg-[#0B192C] text-white border-b border-white/10 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="text-[11px] text-[#DFB968] font-bold truncate">
              {current.module_label || "واجهة التطبيق"}
            </div>
            <h3 className="text-sm sm:text-base font-bold truncate">
              {current.title}
            </h3>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setActualSize((v) => !v)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-bold transition-colors whitespace-nowrap"
              title={actualSize ? "ملاءمة الشاشة" : "الحجم الأصلي 100%"}
            >
              {actualSize ? (
                <>
                  <Minimize2 className="w-3.5 h-3.5 text-[#DFB968]" />
                  <span className="hidden sm:inline">ملاءمة الشاشة</span>
                </>
              ) : (
                <>
                  <Maximize2 className="w-3.5 h-3.5 text-[#DFB968]" />
                  <span className="hidden sm:inline">الحجم الأصلي 100%</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 sm:p-2 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors"
              aria-label="إغلاق المعاينة"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Maximum-size Image Viewport */}
        <div
          className={`flex-1 min-h-0 overflow-auto bg-[#070F1C] flex p-1 sm:p-2 ${
            actualSize ? "items-start justify-start" : "items-center justify-center"
          }`}
        >
          {actualSize ? (
            <img
              src={current.image_url}
              alt={current.title}
              onClick={() => setActualSize(false)}
              className="max-w-none w-auto h-auto m-auto cursor-zoom-out select-none rounded-lg shadow-lg"
              title="اضغط للعودة إلى ملاءمة الشاشة"
            />
          ) : (
            <img
              src={current.image_url}
              alt={current.title}
              onClick={() => setActualSize(true)}
              className="w-full h-full object-contain cursor-zoom-in select-none"
              title="اضغط لعرض الحجم الأصلي 100%"
            />
          )}
        </div>

        {/* Slim Footer */}
        {(current.subtitle || items.length > 1) && (
          <div className="px-3 sm:px-5 py-2 bg-[#0B192C] text-white border-t border-white/10 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="text-xs text-slate-300 truncate max-w-full sm:max-w-[55%]">
              {current.subtitle || ""}
            </div>
            {items.length > 1 && (
              <div className="flex items-center gap-2 mr-auto">
                <button
                  type="button"
                  onClick={() => {
                    const prevIdx =
                      (currentIndex - 1 + items.length) % items.length;
                    onChangeId(items[prevIdx].id);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-bold whitespace-nowrap"
                >
                  <ChevronRight className="w-4 h-4" />
                  <span>السابقة</span>
                </button>
                <span className="text-xs text-slate-300 font-medium tabular-nums">
                  {currentIndex + 1} / {items.length}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const nextIdx = (currentIndex + 1) % items.length;
                    onChangeId(items[nextIdx].id);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-bold whitespace-nowrap"
                >
                  <span>التالية</span>
                  <ChevronLeft className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

interface HeroAppShowcaseProps {
  uploadedScreenshots?: LandingScreenshot[];
}

export const HeroAppShowcase: React.FC<HeroAppShowcaseProps> = ({
  uploadedScreenshots = [],
}) => {
  const [activeTab, setActiveTab] = React.useState<ScreenPreviewId>("agenda");
  const heroImages = React.useMemo(
    () => uploadedScreenshots.filter((s) => s.show_in_hero),
    [uploadedScreenshots],
  );
  const [activeHeroId, setActiveHeroId] = React.useState<string>("");
  const [zoomedHeroId, setZoomedHeroId] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (heroImages.length > 0) {
      setActiveHeroId((prev) =>
        heroImages.some((s) => s.id === prev) ? prev : heroImages[0].id,
      );
    }
  }, [heroImages]);

  const activeHero =
    heroImages.find((s) => s.id === activeHeroId) || heroImages[0] || null;

  return (
    <>
      <div className="relative w-full">
        {/* Desktop Browser Frame */}
        <div className="bg-white rounded-2xl shadow-2xl border border-slate-200/90 overflow-hidden">
          {/* Browser Chrome */}
          <div className="bg-[#0F213B] px-4 py-2.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-white/20" />
              <span className="w-2.5 h-2.5 rounded-full bg-white/20" />
              <span className="w-2.5 h-2.5 rounded-full bg-[#C69C43]" />
            </div>
            <div className="flex items-center gap-1 text-[11px] text-slate-200 font-medium">
              <Monitor className="w-3.5 h-3.5 text-[#DFB968]" />
              <span>
                {activeHero
                  ? "لقطة حقيقية من واجهة مكتب المحامي"
                  : "معاينة حية من واجهة مكتب المحامي"}
              </span>
            </div>
            <div className="hidden sm:flex items-center gap-1 text-[10px] text-slate-300">
              <Smartphone className="w-3 h-3 text-[#DFB968]" />
              <span>ويب + جوال</span>
            </div>
          </div>

          {activeHero ? (
            <>
              {heroImages.length > 1 && (
                <div className="bg-slate-100/90 border-b border-slate-200 px-3 py-2 flex overflow-x-auto no-scrollbar sm:flex-wrap gap-1.5">
                  {heroImages.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setActiveHeroId(item.id)}
                      className={`px-3 min-h-[38px] py-1.5 rounded-lg text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                        activeHero.id === item.id
                          ? "bg-[#0F213B] text-white shadow-sm"
                          : "bg-white text-slate-700 hover:bg-slate-200/70"
                      }`}
                    >
                      {item.module_label || item.title}
                    </button>
                  ))}
                </div>
              )}

              <div className="p-3 sm:p-4 bg-slate-100/40">
                <div
                  onClick={() => setZoomedHeroId(activeHero.id)}
                  className="relative aspect-[16/10] bg-slate-50 rounded-xl border border-slate-200 overflow-hidden cursor-zoom-in group"
                  title="اضغط لعرض الصورة بأكبر مقاس"
                >
                  <img
                    src={activeHero.image_url}
                    alt={activeHero.title}
                    className="w-full h-full object-contain"
                  />
                  <div className="absolute bottom-2.5 left-2.5 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#0B192C]/85 text-white text-[11px] font-bold opacity-90 group-hover:opacity-100 transition-opacity">
                    <ZoomIn className="w-3.5 h-3.5 text-[#DFB968]" />
                    <span>تكبير</span>
                  </div>
                </div>
                {activeHero.title && (
                  <div className="mt-2.5 px-1 flex items-center justify-between gap-2 text-right">
                    <div>
                      <div className="text-xs font-bold text-[#0B192C]">
                        {activeHero.title}
                      </div>
                      {activeHero.subtitle && (
                        <div className="text-[11px] text-slate-500">
                          {activeHero.subtitle}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </>
          ) : (
            <>
              {/* Interactive Switcher Strip */}
              <div className="bg-slate-100/90 border-b border-slate-200 px-3 py-2 flex overflow-x-auto no-scrollbar sm:flex-wrap gap-1.5">
                {APP_SCREEN_PREVIEWS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    className={`px-3 min-h-[38px] py-1.5 rounded-lg text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                      activeTab === item.id
                        ? "bg-[#0F213B] text-white shadow-sm"
                        : "bg-white text-slate-700 hover:bg-slate-200/70"
                    }`}
                  >
                    {item.moduleLabel}
                  </button>
                ))}
              </div>

              {/* Rendered Preview */}
              <div className="p-3 sm:p-4 bg-slate-100/40">
                {renderScreenPreview(activeTab, true)}
              </div>
            </>
          )}
        </div>
      </div>

      <FullscreenImageLightbox
        items={heroImages}
        activeId={zoomedHeroId}
        onChangeId={(id) => setZoomedHeroId(id)}
        onClose={() => setZoomedHeroId(null)}
      />
    </>
  );
};

interface ScreenshotsGalleryProps {
  onSelectZoom?: (id: ScreenPreviewId) => void;
  uploadedScreenshots?: LandingScreenshot[];
}

export const ScreenshotsGallery: React.FC<ScreenshotsGalleryProps> = ({
  onSelectZoom,
  uploadedScreenshots = [],
}) => {
  const [zoomedId, setZoomedId] = React.useState<ScreenPreviewId | null>(null);
  const [zoomedUploadedId, setZoomedUploadedId] = React.useState<string | null>(
    null,
  );

  const hasUploaded = uploadedScreenshots.length > 0;

  const openZoom = (id: ScreenPreviewId) => {
    setZoomedId(id);
    if (onSelectZoom) onSelectZoom(id);
  };

  const currentIndex = zoomedId
    ? APP_SCREEN_PREVIEWS.findIndex((s) => s.id === zoomedId)
    : -1;

  const currentMeta = currentIndex >= 0 ? APP_SCREEN_PREVIEWS[currentIndex] : null;

  React.useEffect(() => {
    if (!zoomedId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setZoomedId(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zoomedId]);

  if (hasUploaded) {
    return (
      <>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 lg:gap-8">
          {uploadedScreenshots.map((shot) => (
            <div
              key={shot.id}
              className="bg-white rounded-2xl border border-slate-200 shadow-sm hover:shadow-lg transition-shadow overflow-hidden flex flex-col"
            >
              <div className="p-4 sm:p-5 border-b border-slate-100 flex items-start justify-between gap-3">
                <div>
                  <div className="text-xs font-bold text-[#9E7B2F] mb-1">
                    {shot.module_label || "واجهة التطبيق"}
                  </div>
                  <h3 className="text-lg font-bold text-[#0B192C]">
                    {shot.title}
                  </h3>
                  {shot.subtitle && (
                    <p className="text-sm text-slate-600 mt-1 leading-relaxed">
                      {shot.subtitle}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setZoomedUploadedId(shot.id)}
                  className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-[#0F213B] hover:text-white text-slate-700 text-xs font-bold transition-colors whitespace-nowrap"
                  title="تكبير الشاشة"
                >
                  <ZoomIn className="w-4 h-4" />
                  <span>تكبير</span>
                </button>
              </div>

              <div
                onClick={() => setZoomedUploadedId(shot.id)}
                className="p-3 sm:p-4 bg-slate-50/70 cursor-zoom-in group relative flex-grow"
              >
                <div className="aspect-[16/10] bg-white rounded-xl border border-slate-200 overflow-hidden">
                  <img
                    src={shot.image_url}
                    alt={shot.title}
                    loading="lazy"
                    className="w-full h-full object-contain transition-transform duration-200 group-hover:scale-[1.01]"
                  />
                </div>
              </div>
            </div>
          ))}
        </div>

        <FullscreenImageLightbox
          items={uploadedScreenshots}
          activeId={zoomedUploadedId}
          onChangeId={(id) => setZoomedUploadedId(id)}
          onClose={() => setZoomedUploadedId(null)}
        />
      </>
    );
  }

  return (
    <>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 lg:gap-8">
        {APP_SCREEN_PREVIEWS.map((screen) => (
          <div
            key={screen.id}
            className="bg-white rounded-2xl border border-slate-200 shadow-sm hover:shadow-lg transition-shadow overflow-hidden flex flex-col"
          >
            <div className="p-4 sm:p-5 border-b border-slate-100 flex items-start justify-between gap-3">
              <div>
                <div className="text-xs font-bold text-[#9E7B2F] mb-1">
                  {screen.moduleLabel}
                </div>
                <h3 className="text-lg font-bold text-[#0B192C]">
                  {screen.title}
                </h3>
                <p className="text-sm text-slate-600 mt-1 leading-relaxed">
                  {screen.subtitle}
                </p>
              </div>
              <button
                type="button"
                onClick={() => openZoom(screen.id)}
                className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-[#0F213B] hover:text-white text-slate-700 text-xs font-bold transition-colors whitespace-nowrap"
                title="تكبير الشاشة"
              >
                <ZoomIn className="w-4 h-4" />
                <span>تكبير</span>
              </button>
            </div>

            <div
              onClick={() => openZoom(screen.id)}
              className="p-3 sm:p-4 bg-slate-50/70 cursor-pointer group relative flex-grow"
            >
              <div className="transition-transform duration-200 group-hover:scale-[1.01]">
                {renderScreenPreview(screen.id)}
              </div>
            </div>

            <div className="px-4 py-3 bg-white border-t border-slate-100 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
              {screen.highlights.map((h, i) => (
                <span key={i} className="inline-flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#C69C43]" />
                  {h}
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>

      {/* Interactive Zoom / Lightbox Modal */}
      {zoomedId && currentMeta && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6"
          onClick={() => setZoomedId(null)}
          dir="rtl"
        >
          <div
            className="bg-white rounded-2xl shadow-2xl max-w-5xl w-full max-h-[92vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 sm:px-6 py-4 bg-[#0B192C] text-white flex items-center justify-between gap-4">
              <div>
                <div className="text-xs text-[#DFB968] font-bold">
                  {currentMeta.moduleLabel}
                </div>
                <h3 className="text-base sm:text-lg font-bold">
                  {currentMeta.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setZoomedId(null)}
                className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors"
                aria-label="إغلاق المعاينة"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 sm:p-6 overflow-y-auto bg-slate-100">
              <div className="max-w-4xl mx-auto">
                {renderScreenPreview(zoomedId)}
              </div>
              <p className="text-xs text-slate-600 text-center mt-4">
                {currentMeta.subtitle}
              </p>
            </div>

            <div className="px-4 sm:px-6 py-3 bg-white border-t border-slate-200 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => {
                  const prevIdx =
                    (currentIndex - 1 + APP_SCREEN_PREVIEWS.length) %
                    APP_SCREEN_PREVIEWS.length;
                  setZoomedId(APP_SCREEN_PREVIEWS[prevIdx].id);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 text-xs font-bold whitespace-nowrap"
              >
                <ChevronRight className="w-4 h-4" />
                <span>الشاشة السابقة</span>
              </button>
              <span className="text-xs text-slate-500 font-medium tabular-nums">
                {currentIndex + 1} من {APP_SCREEN_PREVIEWS.length}
              </span>
              <button
                type="button"
                onClick={() => {
                  const nextIdx =
                    (currentIndex + 1) % APP_SCREEN_PREVIEWS.length;
                  setZoomedId(APP_SCREEN_PREVIEWS[nextIdx].id);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 text-xs font-bold whitespace-nowrap"
              >
                <span>الشاشة التالية</span>
                <ChevronLeft className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
