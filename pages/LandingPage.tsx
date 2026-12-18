import * as React from "react";
import {
  Scale,
  Users,
  FolderOpen,
  CalendarDays,
  CheckSquare,
  Calculator,
  UserCheck,
  FileText,
  RefreshCw,
  Smartphone,
  ShieldCheck,
  ArrowLeft,
  ChevronDown,
  Menu,
  X,
  MessageCircle,
  Printer,
  Check,
  Building2,
  ClipboardList,
  HardDrive,
  Lock,
  Mic,
  ArrowUpDown,
  PauseCircle,
  BookOpen,
} from "lucide-react";
import {
  HeroAppShowcase,
  ScreenshotsGallery,
} from "../components/LandingAppShowcase";
import {
  DEFAULT_LANDING_CONTACT,
  DEFAULT_SUBSCRIPTION_PACKAGES,
  fetchLandingConfig,
  LandingContactConfig,
  LandingScreenshot,
  SubscriptionPackage,
} from "../utils/landingConfig";
import Logo from "../components/Logo";

interface LandingPageProps {
  on_open_login: () => void;
  on_open_signup: () => void;
  on_open_guide?: () => void;
}

const PROBLEMS_SOLUTIONS = [
  {
    problem: "تشتت ملفات القضايا والوكالات والأرشيف الورقي",
    solution:
      "هيكل موحد للموكلين والأضابير والمراحل مع مزامنة ثنائية لمجلد الأرشيف على الكمبيوتر تنشئ مجلدات كل الموكلين والقضايا تلقائياً.",
    icon: FolderOpen,
  },
  {
    problem: "تداخل أرقام الأساس بين السنوات عند تأجيل الجلسات",
    solution:
      "عند ترحيل جلسة إلى سنة ميلادية جديدة يُنشئ النظام مرحلة جديدة مترابطة تلقائياً مع حفظ أرقام وسجلات السنوات السابقة دون تغيير.",
    icon: ArrowUpDown,
  },
  {
    problem: "الحاجة إلى ضبط دخول المساعدين وحماية سرية الملفات",
    solution:
      "موافقة مرحلية تبدأ بتفعيل المنصة ثم اعتماد المحامي المدير وتخصيص الصلاحيات، مع خيار حصر المساعد بالمهام والجلسات الموكلة له فقط.",
    icon: UserCheck,
  },
  {
    problem: "انقطاع الإنترنت داخل قاعات المحاكم",
    solution:
      "تسجيل دخول محلي يفحص قاعدة البيانات المحفوظة على جهازك لتعمل فوراً دون انتظار، وتجري المزامنة مع السحابة تلقائياً عند الاتصال.",
    icon: Smartphone,
  },
  {
    problem: "نسيان الجلسات غير المرحلة أو استمرار تنبيهات القضايا الموقوفة",
    solution:
      "متابعة ذكية للجلسات غير المرحلة، مع زر «وقف المتابعة للقضية» والانتقال المباشر من جدول اليوم إلى تفاصيل القضية.",
    icon: PauseCircle,
  },
  {
    problem: "عدم وضوح المقبوضات والمصروفات ومتابعة عمل الفريق",
    solution:
      "محاسبة دقيقة بالليرة السورية للمكتب ولكل قضية، فواتير A4 قابلة للطباعة، مهام صوتية، وسجل نشاطات تدقيقي شامل.",
    icon: Calculator,
  },
];

const RECENT_HIGHLIGHTS = [
  {
    title: "ترحيل الجلسات التلقائي عبر السنوات",
    description:
      "تأجيل أي جلسة إلى سنة جديدة ينشئ مرحلة جديدة مرتبطة ضمن القضية نفسها مع نقل كامل البيانات وحماية السجل التاريخي.",
    icon: ArrowUpDown,
  },
  {
    title: "دخول محلي أولاً ومزامنة سحابية ذكية",
    description:
      "يفحص التطبيق قاعدة بيانات جهازك عند الدخول لتبدأ فوراً حتى بدون إنترنت، ويرفع التعديلات ويجري المزامنة فور عودة الاتصال.",
    icon: RefreshCw,
  },
  {
    title: "وقف المتابعة والانتقال المباشر للقضية",
    description:
      "أوقف متابعة أي قضية مؤقتاً لتخرج من قائمة «غير مرحلة»، وانتقل بنقرة واحدة من جدول الجلسات إلى ملف القضية الكامل.",
    icon: PauseCircle,
  },
  {
    title: "المهام الصوتية وسجل النشاطات",
    description:
      "سجّل مهاماً صوتية ومصورة للمساعدين داخل المحاكم والمكتب، وراجع سجل كل تعديل وإضافة ودخول بالوقت والتاريخ.",
    icon: Mic,
  },
];

const FEATURES = [
  {
    title: "إدارة الموكلين",
    description:
      "حفظ بيانات الموكلين ومعلومات التواصل مع بحث فوري، واستيراد جهات الاتصال، وطباعة كشف حساب شامل للموكل.",
    icon: Users,
  },
  {
    title: "إدارة الأضابير والمراحل المتعددة",
    description:
      "تسجيل موضوع القضية والخصم واتفاق الأتعاب وحالة القضية (نشطة، مغلقة، موقوفة المتابعة) مع ملاحظات قابلة للإتمام.",
    icon: Scale,
  },
  {
    title: "مزامنة الأرشيف المحلي مع الجهاز",
    description:
      "ربط مباشر لمجلد الأرشيف على الكمبيوتر بصيغة (الموكل ← القضية ← الوثائق) مع حماية الحذف وحل التعارضات وسجل دائم.",
    icon: HardDrive,
  },
  {
    title: "حفظ الوكالات والماسح الضوئي",
    description:
      "رفع ملفات PDF وWord والصور (كالوكالات والعقود) أو التقاطها بالكاميرا عبر ماسح المستندات الضوئي ومعاينتها فوراً.",
    icon: FileText,
  },
  {
    title: "متابعة المحاكم والترحيل السنوي",
    description:
      "إدارة جلسات كل مرحلة وسنة أساسها، أسباب التأجيل، الترحيل التلقائي عبر السنوات الميلادية، وتسجيل رقم وملخص قرار الحسم.",
    icon: Building2,
  },
  {
    title: "التقويم والمواعيد والتنبيهات",
    description:
      "مفكرة يومية وتقويم شهري يوضح الجلسات والمواعيد حسب التاريخ، مع تنبيهات صوتية وبصرية قبل الموعد بمدة محددة.",
    icon: CalendarDays,
  },
  {
    title: "المهام الميدانية والمهام الصوتية",
    description:
      "تقسيم الأعمال داخل المكتب وخارجه حسب المحكمة والمكلف، تسجيل مهام صوتية أو مصورة، ومشاركة جدول الأعمال عبر واتساب.",
    icon: ClipboardList,
  },
  {
    title: "تفعيل المساعدين وعزل الصلاحيات",
    description:
      "اعتماد المساعد من إدارة المنصة ثم قبوله من مدير المكتب وتخصيص الصلاحيات وحصر ما يراه بالمهام والجلسات الموكلة له فقط.",
    icon: Lock,
  },
  {
    title: "المحاسبة والفواتير والتقارير",
    description:
      "تسجيل المقبوضات والمصروفات للمكتب ولكل قضية، حساب الرصيد الصافي تلقائياً، وإصدار فواتير A4 ورسوم بيانية مالية.",
    icon: Calculator,
  },
  {
    title: "العمل دون إنترنت والنسخ الاحتياطي",
    description:
      "تخزين محلي سريع عبر IndexedDB مع مزامنة ثنائية عند الاتصال، وتصدير/استيراد نسخ JSON احتياطية كاملة.",
    icon: RefreshCw,
  },
  {
    title: "الطباعة وسجل النشاطات والـ PWA",
    description:
      "تثبيت مباشر كتطبيق على الكمبيوتر والهاتف والتابلت مع طباعة منظمة لجداول الأعمال وسجل نشاطات تدقيقي للفريق.",
    icon: Printer,
  },
  {
    title: "دليل استخدام تفاعلي محدث",
    description:
      "دليل عملي خطوة بخطوة بأسماء الأزرار الحقيقية وأمثلة مكتبية يغطي كل أقسام التطبيق والميزات المستحدثة.",
    icon: BookOpen,
  },
];

const STEPS = [
  {
    number: "01",
    title: "إنشاء الحساب أو طلب الانضمام كمساعد",
    description:
      "سجّل حساب المحامي برقم الجوال وفعّل الفترة التجريبية (45 يوماً)، أو سجّل كمساعد بإدخال رقم المحامي الرئيسي للربط بمكتبه.",
  },
  {
    number: "02",
    title: "تفعيل المساعد وتحديد الصلاحيات من المدير",
    description:
      "بعد تفعيل الحساب من المنصة، يقبل المحامي المدير انضمام المساعد من الإعدادات ويحدد صلاحياته أو يحصره بالمهام والجلسات الموكلة له.",
  },
  {
    number: "03",
    title: "تنظيم الأضابير وربط الأرشيف المحلي",
    description:
      "أضف الموكلين والقضايا وارفع الوثائق أو صورها، ثم اربط مجلد الأرشيف المحلي لتُنشأ مجلدات كل الموكلين والقضايا على جهازك تلقائياً.",
  },
  {
    number: "04",
    title: "متابعة الجلسات، الترحيل، والمزامنة الذكية",
    description:
      "أدر جلساتك يومياً مع الترحيل التلقائي عند عبور السنة الجديدة والعمل المحلي الكامل مع المزامنة السحابية الفورية عند توفر الإنترنت.",
  },
];

const FAQS = [
  {
    q: "كيف تعمل ميزة مزامنة الأرشيف المحلي؟ وهل تنشئ مجلدات للقضايا الفارغة؟",
    a: "من الإعدادات ← مزامنة الأرشيف، تحدد مجلداً على حاسوبك ليقوم التطبيق تلقائياً بإنشاء مجلد لكل موكل وداخله مجلد لكل قضية حتى لو لم تحتوِ على وثائق بعد، ثم ينفذ مزامنة ثنائية للملفات المحمّلة مع حماية كاملة تطلب تأكيدك قبل أي حذف وتتيح حل التعارضات يدوياً ومراجعة سجل العمليات المحفوظ.",
  },
  {
    q: "كيف يتم تسجيل وتفعيل حساب المساعد من قبل المدير؟",
    a: "يسجل المساعد حسابه مع تفعيل خيار «التسجيل كمساعد لمحامي» وإدخال رقم جوال المحامي الرئيسي. تمر العملية بمرحلتين: أولاً تفعيل الحساب من إدارة المنصة، ثم يظهر إشعار لدى المحامي المدير في لوحة تعريف المساعدين ليضغط «قبول الانضمام ومنح الصلاحيات»، ويختار الصلاحيات المطلوبة (مع إمكانية تفعيل قيد عرض المهام والجلسات الموكلة لهذا المساعد فقط).",
  },
  {
    q: "ماذا يحدث عند ترحيل جلسة إلى سنة ميلادية جديدة؟",
    a: "عند ترحيل جلسة إلى موعد يقع في سنة ميلادية جديدة، ينشئ التطبيق تلقائياً مرحلة قضائية جديدة ضمن القضية نفسها مرتبطة بالمرحلة السابقة، وينقل إليها بيانات الجلسة (المحكمة، سبب التأجيل، الملاحظات، المكلف)، مع إبقاء المرحلة السابقة وجلساتها وأرقام أساسها التاريخية سليمة دون تغيير. وعند صدور رقم الأساس الجديد من المحكمة يمكنك تعديله للمرحلة الجديدة وحدها.",
  },
  {
    q: "هل يعمل التطبيق محلياً عند انقطاع الإنترنت؟ وماذا يحدث عند تسجيل الدخول؟",
    a: "نعم. عند تسجيل الدخول يفحص التطبيق قاعدة البيانات المحلية على جهازك أولاً؛ فإذا وُجدت بياناتك يفتح مباشرة لتبدأ العمل فوراً، وإذا توفر الإنترنت تُجرى المزامنة الذكية مع السحابة تلقائياً. أما عند الدخول من جهاز جديد بقاعدة محلية فارغة فيسجل الدخول سحابياً ثم ينزّل نسخة كاملة إلى جهازك.",
  },
  {
    q: "ما فائدة خيار «وقف المتابعة للقضية» والانتقال المباشر من المفكرة؟",
    a: "تسمح لك ميزة «وقف المتابعة للقضية» بإبعاد الدعاوى المتوقفة أو المعلقة مؤقتاً عن قائمة الجلسات غير المرحلة دون حذفها أو فقدان بياناتها، مع إمكانية استئناف متابعتها لاحقاً. كما يمكنك من المفكرة أو جدول الجلسات الانتقال مباشرة إلى ملف القضية الكامل.",
  },
  {
    q: "هل يمكن تجربة التطبيق مجاناً وكيف يتم التواصل للاشتراك؟",
    a: "نعم، عند إنشاء حساب جديد وطلب رمز التفعيل لأول مرة من الإدارة عبر واتساب وإدخاله، يتفعّل حسابك تلقائياً بفترة تجريبية مجانية لمدة 45 يوماً. وللاستفسار عن الباقات أو تجديد الاشتراك والدعم الفني يمكنك التواصل مباشرة عبر زر واتساب.",
  },
];

const LandingPage: React.FC<LandingPageProps> = ({
  on_open_login,
  on_open_signup,
  on_open_guide,
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);
  const [openFaqIndex, setOpenFaqIndex] = React.useState<number | null>(0);
  const [packages, setPackages] = React.useState<SubscriptionPackage[]>(
    DEFAULT_SUBSCRIPTION_PACKAGES,
  );
  const [contact, setContact] = React.useState<LandingContactConfig>(
    DEFAULT_LANDING_CONTACT,
  );
  const [screenshots, setScreenshots] = React.useState<LandingScreenshot[]>([]);
  const [legalModal, setLegalModal] = React.useState<"privacy" | "terms" | null>(
    null,
  );

  React.useEffect(() => {
    let mounted = true;
    fetchLandingConfig().then((cfg) => {
      if (!mounted) return;
      setPackages(cfg.packages);
      setContact(cfg.contact);
      setScreenshots(cfg.screenshots || []);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const cleanWaNumber =
    contact.whatsapp_number.replace(/\D/g, "") || "963958932922";

  const openWhatsApp = (customText: string) => {
    const url = `https://wa.me/${cleanWaNumber}?text=${encodeURIComponent(customText)}`;
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const scrollToSection = (id: string) => {
    setMobileMenuOpen(false);
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  return (
    <div
      className="min-h-screen bg-white text-slate-900 font-sans selection:bg-[#C69C43]/25 selection:text-[#0B192C]"
      dir="rtl"
    >
      {/* Top Navigation Bar — Strictly 3 balanced zones */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-slate-200/80">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 sm:h-20 flex items-center justify-between gap-4">
          {/* Zone 1: Brand Lockup */}
          <a
            href="#hero"
            onClick={(e) => {
              e.preventDefault();
              scrollToSection("hero");
            }}
            className="flex items-center gap-3 shrink-0"
          >
            <Logo
              alt="شعار مكتب المحامي"
              className="w-10 h-10 rounded-xl object-contain bg-white border border-slate-200 shadow-sm p-0.5"
            />
            <span className="font-display text-xl font-extrabold text-[#0B192C] whitespace-nowrap">
              مكتب المحامي
            </span>
          </a>

          {/* Zone 2: 5 concise single-line navigation links */}
          <nav className="hidden lg:flex items-center gap-6 text-sm font-semibold text-slate-700">
            <button
              type="button"
              onClick={() => scrollToSection("archive-and-team")}
              className="hover:text-[#0B192C] transition-colors whitespace-nowrap"
            >
              الأرشيف والفريق
            </button>
            <button
              type="button"
              onClick={() => scrollToSection("features")}
              className="hover:text-[#0B192C] transition-colors whitespace-nowrap"
            >
              المميزات
            </button>
            <button
              type="button"
              onClick={() => scrollToSection("screenshots")}
              className="hover:text-[#0B192C] transition-colors whitespace-nowrap"
            >
              معاينة التطبيق
            </button>
            <button
              type="button"
              onClick={() => scrollToSection("pricing")}
              className="hover:text-[#0B192C] transition-colors whitespace-nowrap"
            >
              الاشتراكات
            </button>
            {on_open_guide ? (
              <button
                type="button"
                onClick={on_open_guide}
                className="text-[#9E7B2F] hover:text-[#0B192C] font-bold transition-colors whitespace-nowrap"
              >
                دليل الاستخدام
              </button>
            ) : (
              <button
                type="button"
                onClick={() => scrollToSection("faq")}
                className="hover:text-[#0B192C] transition-colors whitespace-nowrap"
              >
                الأسئلة الشائعة
              </button>
            )}
          </nav>

          {/* Zone 3: Single Primary Header CTA */}
          <div className="hidden md:flex items-center shrink-0">
            <button
              type="button"
              onClick={on_open_signup}
              className="px-5 py-2.5 rounded-xl bg-[#0B192C] hover:bg-[#132642] text-white text-sm font-bold shadow-sm transition-colors whitespace-nowrap border border-[#C69C43]/40 shrink-0"
            >
              ابدأ تجربتك المجانية
            </button>
          </div>

          {/* Mobile Hamburger */}
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="lg:hidden min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50"
            aria-label="قائمة التنقل"
          >
            {mobileMenuOpen ? (
              <X className="w-6 h-6" />
            ) : (
              <Menu className="w-6 h-6" />
            )}
          </button>
        </div>

        {/* Mobile Dropdown Drawer */}
        {mobileMenuOpen && (
          <div className="lg:hidden bg-white border-t border-slate-200 px-4 py-4 space-y-1.5 shadow-lg max-h-[80vh] overflow-y-auto">
            {[
              { id: "archive-and-team", label: "مزامنة الأرشيف وتفعيل المساعدين" },
              { id: "problems", label: "التحديات والحلول" },
              { id: "features", label: "كافة مميزات التطبيق" },
              { id: "screenshots", label: "معاينة واجهات التطبيق" },
              { id: "pricing", label: "الاشتراكات" },
              { id: "faq", label: "الأسئلة الشائعة" },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => scrollToSection(item.id)}
                className="flex items-center w-full text-right px-3 min-h-[44px] rounded-xl text-sm font-bold text-slate-700 hover:bg-slate-100"
              >
                {item.label}
              </button>
            ))}
            {on_open_guide && (
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  on_open_guide();
                }}
                className="flex items-center w-full text-right px-3 min-h-[44px] rounded-xl text-sm font-bold text-[#9E7B2F] bg-amber-50/60 hover:bg-amber-100/60"
              >
                دليل الاستخدام التفاعلي
              </button>
            )}
            <div className="pt-3 border-t border-slate-100 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  on_open_signup();
                }}
                className="w-full min-h-[48px] py-3 rounded-xl bg-[#0B192C] text-white text-sm font-bold"
              >
                ابدأ تجربتك المجانية
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  on_open_login();
                }}
                className="w-full min-h-[46px] py-2.5 rounded-xl border border-slate-300 text-[#0B192C] text-sm font-bold"
              >
                تسجيل الدخول
              </button>
            </div>
          </div>
        )}
      </header>

      <main>
        {/* 1. Asymmetric Hero Section */}
        <section
          id="hero"
          className="relative overflow-hidden bg-gradient-to-b from-[#0B192C] via-[#102440] to-[#0B192C] text-white"
        >
          <div
            className="absolute inset-0 opacity-[0.05] pointer-events-none"
            style={{
              backgroundImage:
                "linear-gradient(to right, #DFB968 1px, transparent 1px), linear-gradient(to bottom, #DFB968 1px, transparent 1px)",
              backgroundSize: "52px 52px",
            }}
          />

          <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16 lg:py-20">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
              {/* Editorial Narrative & Primary Actions (5 cols) */}
              <div className="lg:col-span-5 space-y-6 text-right">
                <p className="text-xs sm:text-sm font-bold text-[#DFB968] tracking-wide">
                  إدارة محلية أولاً · مزامنة سحابية · أرشفة آمنة للمكاتب القانونية
                </p>

                <h1 className="font-display text-3xl sm:text-4xl lg:text-[2.75rem] font-extrabold leading-[1.2] text-white">
                  مكتبك القانوني منظم بالكامل... على جهازك وفي السحابة
                </h1>

                <p className="text-base sm:text-lg text-slate-200 leading-relaxed">
                  أدر الموكلين والأضابير، رحّل الجلسات تلقائياً عبر السنوات، زامن أرشيف الوثائق مباشرة مع مجلد حاسوبك، وتابع فريق مساعديك بصلاحيات يعتمدها المدير بدقة.
                </p>

                <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={on_open_signup}
                    className="w-full sm:w-auto justify-center min-h-[48px] px-6 py-3.5 rounded-xl bg-[#C69C43] hover:bg-[#B58B34] text-[#0B192C] font-extrabold text-sm sm:text-base shadow-lg transition-colors whitespace-nowrap inline-flex items-center gap-2 shrink-0"
                  >
                    <span>ابدأ تجربتك المجانية</span>
                    <ArrowLeft className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={on_open_login}
                    className="w-full sm:w-auto justify-center min-h-[48px] px-6 py-3.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/25 text-white font-bold text-sm sm:text-base transition-colors whitespace-nowrap inline-flex items-center shrink-0"
                  >
                    تسجيل الدخول
                  </button>

                  {on_open_guide && (
                    <button
                      type="button"
                      onClick={on_open_guide}
                      className="w-full sm:w-auto justify-center min-h-[44px] px-4 py-3 rounded-xl text-[#DFB968] hover:text-white hover:bg-white/5 font-bold text-sm transition-colors whitespace-nowrap inline-flex items-center gap-1.5 shrink-0"
                    >
                      <BookOpen className="w-4 h-4" />
                      <span>تصفح دليل الاستخدام</span>
                    </button>
                  )}
                </div>

                <div className="pt-4 border-t border-white/15 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs sm:text-sm text-slate-300">
                  <span>تجربة مجانية 45 يوماً</span>
                  <span className="text-[#C69C43]">·</span>
                  <span>مزامنة الأرشيف مع الحاسوب</span>
                  <span className="text-[#C69C43]">·</span>
                  <span>تفعيل المساعدين من المدير</span>
                  <span className="text-[#C69C43]">·</span>
                  <span>ترحيل تلقائي للجلسات سنوياً</span>
                </div>
              </div>

              {/* Interactive App Showcase (7 cols) */}
              <div className="lg:col-span-7">
                <HeroAppShowcase uploadedScreenshots={screenshots} />
              </div>
            </div>
          </div>
        </section>

        {/* 2. Flagship Capabilities Spotlight: Archive Sync + Assistant Activation + New Enhancements */}
        <section
          id="archive-and-team"
          className="py-16 sm:py-20 bg-white border-b border-slate-200/80"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-12">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
              <div className="max-w-3xl">
                <p className="text-sm font-bold text-[#9E7B2F] mb-2">
                  أبرز القدرات الهندسية الحديثة في التطبيق
                </p>
                <h2 className="font-display text-2xl sm:text-3xl lg:text-4xl font-extrabold text-[#0B192C]">
                  مزامنة أرشيف المكتب، إدارة المساعدين من المدير، واستمرارية العمل دون انقطاع
                </h2>
              </div>
              {on_open_guide && (
                <button
                  type="button"
                  onClick={on_open_guide}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-300 hover:bg-slate-50 text-[#0B192C] text-sm font-bold transition-colors whitespace-nowrap self-start shrink-0"
                >
                  <BookOpen className="w-4 h-4 text-[#9E7B2F]" />
                  <span>اقرأ الشرح التفصيلي في الدليل</span>
                </button>
              )}
            </div>

            {/* Asymmetric Two-Column Flagship Bento */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8">
              {/* Flagship 1: Local Archive Sync */}
              <div className="lg:col-span-6 rounded-2xl bg-[#0B192C] text-white p-6 sm:p-8 flex flex-col justify-between border border-[#1E3556]">
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="w-12 h-12 rounded-xl bg-[#132642] border border-[#C69C43]/40 text-[#DFB968] flex items-center justify-center shrink-0">
                      <HardDrive className="w-6 h-6" />
                    </div>
                    <span className="text-xs font-bold text-[#DFB968]">
                      الإعدادات ← مزامنة الأرشيف المحلي
                    </span>
                  </div>

                  <h3 className="font-display text-xl sm:text-2xl font-extrabold text-white">
                    مزامنة الأرشيف المحلي الثنائية مع مجلدات جهازك
                  </h3>
                  <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
                    اربط مجلداً على جهاز الكمبيوتر ليتحول تلقائياً إلى مرآة منظمة لملفات مكتبك وفق الشجرة النظامية: <strong className="text-white">مجلد الأرشيف ← الموكل ← القضية ← الوثائق</strong>.
                  </p>

                  <ul className="space-y-2.5 pt-2 text-xs sm:text-sm text-slate-200">
                    <li className="flex items-start gap-2.5">
                      <Check className="w-4 h-4 text-[#DFB968] mt-0.5 shrink-0" />
                      <span>
                        <strong className="text-white">تهيئة المجلدات تلقائياً:</strong> إنشاء مجلدات لجميع الموكلين والقضايا المسجلة حتى وإن كانت لا تحتوي على وثائق بعد.
                      </span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <Check className="w-4 h-4 text-[#DFB968] mt-0.5 shrink-0" />
                      <span>
                        <strong className="text-white">أمان ضد الحذف والتعارض:</strong> لا يُحذف أي ملف دون تأكيدك، ومع أي تعديل مزدوج تختار بين نسخة التطبيق أو الجهاز أو الاحتفاظ بالنسختين.
                      </span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <Check className="w-4 h-4 text-[#DFB968] mt-0.5 shrink-0" />
                      <span>
                        <strong className="text-white">تشغيل تلقائي وسجل محفوظ:</strong> مفتاح مزامنة الأرشيف التلقائية، فحص بصمة SHA-256، وإمكانية استعادة الملفات من السجل ووضع قراءة/حفظ للجوال.
                      </span>
                    </li>
                  </ul>
                </div>

                <div className="pt-6 mt-6 border-t border-white/10 text-xs text-slate-300 flex flex-wrap items-center justify-between gap-2">
                  <span>يعمل محلياً بين التطبيق والقرص دون استهلاك إعادة تنزيل سحابي</span>
                  <span className="font-bold text-[#DFB968]">تحكم كامل للمدير</span>
                </div>
              </div>

              {/* Flagship 2: Manager Assistant Activation & Privacy Isolation */}
              <div className="lg:col-span-6 rounded-2xl bg-[#F8FAFC] text-slate-900 p-6 sm:p-8 flex flex-col justify-between border border-slate-200">
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="w-12 h-12 rounded-xl bg-[#0B192C] text-[#DFB968] flex items-center justify-center shrink-0">
                      <ShieldCheck className="w-6 h-6" />
                    </div>
                    <span className="text-xs font-bold text-[#9E7B2F]">
                      الإعدادات ← فتح لوحة تعريف المساعدين
                    </span>
                  </div>

                  <h3 className="font-display text-xl sm:text-2xl font-extrabold text-[#0B192C]">
                    تفعيل حساب المساعد من قبل المدير وحصر المهام والجلسات
                  </h3>
                  <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                    نظام أمان ثنائي المراحل يضمن عدم دخول أي مساعد إلى بيانات المكتب قبل تفعيله من المنصة ثم قبوله صراحةً وتحديد صلاحياته من المحامي المدير.
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div className="bg-white rounded-xl p-3.5 border border-slate-200 space-y-1">
                      <div className="text-xs font-bold text-[#9E7B2F]">
                        الخطوة 1 · تفعيل المنصة
                      </div>
                      <p className="text-xs text-slate-600 leading-relaxed">
                        يسجل المساعد برقم جوال المحامي الرئيسي وتتحقق الإدارة من الحساب قبل ظهور طلب الدخول للمكتب.
                      </p>
                    </div>
                    <div className="bg-white rounded-xl p-3.5 border border-slate-200 space-y-1">
                      <div className="text-xs font-bold text-[#0B192C]">
                        الخطوة 2 · موافقة المدير والصلاحيات
                      </div>
                      <p className="text-xs text-slate-600 leading-relaxed">
                        يظهر إشعار في الإعدادات ليقبل المدير المساعد، يخصص صلاحياته (بما فيها الأرشيف والمحاسبة)، ويضيفه لقوائم التخصيص تلقائياً.
                      </p>
                    </div>
                  </div>

                  <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs sm:text-sm text-amber-950 flex items-start gap-2.5">
                    <Lock className="w-4 h-4 text-[#9E7B2F] shrink-0 mt-0.5" />
                    <span>
                      <strong>خيار الخصوصية للمكتب:</strong> فعّل «عرض المهام والجلسات الموكلة لهذا المساعد فقط» ليقتصر وصوله على ما أسندته إليه شخصياً دون بقية قضايا المكتب.
                    </span>
                  </div>
                </div>

                <div className="pt-6 mt-6 border-t border-slate-200 text-xs text-slate-600 flex flex-wrap items-center justify-between gap-2">
                  <span>صلاحيات مستقلة لتدوير الدعاوى ومزامنة الأرشيف والحسم</span>
                  <span className="font-bold text-[#0B192C]">إيقاف/تفعيل دخول المكتب فوراً</span>
                </div>
              </div>
            </div>

            {/* 4-Card Row for Recent System Upgrades */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
              {RECENT_HIGHLIGHTS.map((item, idx) => {
                const Icon = item.icon;
                return (
                  <div
                    key={idx}
                    className="rounded-2xl border border-slate-200 bg-white p-5 space-y-2.5 hover:border-[#C69C43]/60 transition-colors"
                  >
                    <div className="w-10 h-10 rounded-xl bg-slate-100 text-[#0B192C] flex items-center justify-center">
                      <Icon className="w-5 h-5" />
                    </div>
                    <h3 className="font-display text-base font-bold text-[#0B192C]">
                      {item.title}
                    </h3>
                    <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                      {item.description}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* 3. Problems & Solutions Section */}
        <section id="problems" className="py-16 sm:py-20 bg-[#F8FAFC]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="max-w-3xl mb-12">
              <p className="text-sm font-bold text-[#9E7B2F] mb-2">
                تحديات المكتب القانوني وحلولها العملية
              </p>
              <h2 className="font-display text-2xl sm:text-3xl lg:text-4xl font-extrabold text-[#0B192C]">
                من العمل الورقي المتفرّق إلى نظام مكتبي مترابط
              </h2>
              <p className="text-slate-600 mt-3 text-base leading-relaxed">
                صُمّم تطبيق مكتب المحامي لمعالجة العقبات اليومية التي تواجه المحامي في متابعة الأضابير والجلسات والأرشيف والفريق والحسابات.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {PROBLEMS_SOLUTIONS.map((item, idx) => {
                const Icon = item.icon;
                return (
                  <div
                    key={idx}
                    className="bg-white rounded-2xl border border-slate-200/90 p-6 shadow-sm hover:shadow-md transition-shadow flex flex-col justify-between"
                  >
                    <div>
                      <div className="w-11 h-11 rounded-xl bg-[#0B192C] text-[#DFB968] flex items-center justify-center mb-4">
                        <Icon className="w-5 h-5" />
                      </div>
                      <div className="text-xs font-bold text-rose-700 mb-1">
                        المشكلة
                      </div>
                      <h3 className="font-display text-lg font-bold text-[#0B192C] mb-3">
                        {item.problem}
                      </h3>
                    </div>
                    <div className="pt-3 border-t border-slate-100">
                      <div className="text-xs font-bold text-[#9E7B2F] mb-1">
                        الحل في التطبيق
                      </div>
                      <p className="text-sm text-slate-600 leading-relaxed">
                        {item.solution}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* 4. Full Capabilities Grid */}
        <section id="features" className="py-16 sm:py-20 bg-white">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="max-w-3xl mb-12">
              <p className="text-sm font-bold text-[#9E7B2F] mb-2">
                الوظائف الفعلية المتوفرة في المنصة
              </p>
              <h2 className="font-display text-2xl sm:text-3xl lg:text-4xl font-extrabold text-[#0B192C]">
                أدوات متكاملة لكل جانب من عمل المحامي
              </h2>
              <p className="text-slate-600 mt-3 text-base leading-relaxed">
                كافة المزايا المعروضة أدناه منفّذة وتعمل فعلياً داخل التطبيق فور تفعيل حسابك.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
              {FEATURES.map((feat, idx) => {
                const Icon = feat.icon;
                return (
                  <div
                    key={idx}
                    className="rounded-2xl border border-slate-200 bg-white p-6 hover:border-[#C69C43]/60 transition-colors"
                  >
                    <div className="flex items-center gap-3.5 mb-3">
                      <div className="w-10 h-10 rounded-xl bg-slate-100 text-[#0B192C] flex items-center justify-center shrink-0">
                        <Icon className="w-5 h-5" />
                      </div>
                      <h3 className="font-display text-lg font-bold text-[#0B192C]">
                        {feat.title}
                      </h3>
                    </div>
                    <p className="text-sm text-slate-600 leading-relaxed">
                      {feat.description}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* 5. How It Works Section */}
        <section
          id="how-it-works"
          className="py-16 sm:py-20 bg-[#0B192C] text-white"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="max-w-3xl mb-12">
              <p className="text-sm font-bold text-[#DFB968] mb-2">
                مسار التشغيل المعتمد
              </p>
              <h2 className="font-display text-2xl sm:text-3xl lg:text-4xl font-extrabold text-white">
                كيف يعمل التطبيق في مكتبك؟
              </h2>
              <p className="text-slate-300 mt-3 text-base">
                أربع خطوات واضحة للانتقال بمكتبك وفريقك وأرشيفك إلى العمل الرقمي المنظم.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
              {STEPS.map((step) => (
                <div
                  key={step.number}
                  className="bg-[#132642] border border-white/10 rounded-2xl p-6"
                >
                  <div className="font-display text-3xl font-extrabold text-[#DFB968] tabular-nums mb-4">
                    {step.number}
                  </div>
                  <h3 className="font-display text-lg font-bold text-white mb-2.5">
                    {step.title}
                  </h3>
                  <p className="text-sm text-slate-300 leading-relaxed">
                    {step.description}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* 6. App Screenshots / Interactive Previews */}
        <section id="screenshots" className="py-16 sm:py-20 bg-[#F8FAFC]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="max-w-3xl mb-12">
              <p className="text-sm font-bold text-[#9E7B2F] mb-2">
                معاينة الشاشات الفعلية
              </p>
              <h2 className="font-display text-2xl sm:text-3xl lg:text-4xl font-extrabold text-[#0B192C]">
                استعرض واجهات التطبيق ومزاياه التفاعلية
              </h2>
              <p className="text-slate-600 mt-3 text-base">
                اضغط على أي شاشة أو زر «تكبير» لاستعراض تفاصيل الواجهة، بما فيها مزامنة الأرشيف واعتماد المساعدين والترحيل السنوي.
              </p>
            </div>

            <ScreenshotsGallery uploadedScreenshots={screenshots} />
          </div>
        </section>

        {/* 7. Subscriptions & Packages Section */}
        <section id="pricing" className="py-16 sm:py-20 bg-white">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="max-w-3xl mb-12">
              <p className="text-sm font-bold text-[#9E7B2F] mb-2">
                الباقات والاشتراكات
              </p>
              <h2 className="font-display text-2xl sm:text-3xl lg:text-4xl font-extrabold text-[#0B192C]">
                ابدأ بالتجربة المجانية واختر الباقة المناسبة لمكتبك
              </h2>
              <p className="text-slate-600 mt-3 text-base leading-relaxed">
                التجربة المجانية لمدة 45 يوماً مفعلة فعلياً عند تفعيل الحساب الجديد، وللاستفسار عن تفاصيل الباقات وتجديد الاشتراك يمكنك التواصل المباشر مع الإدارة.
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 lg:gap-8 items-stretch">
              {packages.map((pkg) => (
                <div
                  key={pkg.id}
                  className={`rounded-2xl p-6 sm:p-8 flex flex-col justify-between transition-shadow ${
                    pkg.highlighted
                      ? "bg-[#0B192C] text-white border-2 border-[#C69C43] shadow-xl"
                      : "bg-white text-slate-900 border border-slate-200 shadow-sm"
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-3">
                      <h3
                        className={`font-display text-xl font-extrabold ${
                          pkg.highlighted ? "text-white" : "text-[#0B192C]"
                        }`}
                      >
                        {pkg.name}
                      </h3>
                      {pkg.highlighted && (
                        <span className="text-xs font-bold text-[#DFB968]">
                          الأكثر طلباً
                        </span>
                      )}
                    </div>

                    <p
                      className={`text-sm leading-relaxed mb-6 ${
                        pkg.highlighted ? "text-slate-300" : "text-slate-600"
                      }`}
                    >
                      {pkg.tagline}
                    </p>

                    <div
                      className={`pb-5 mb-5 border-b ${
                        pkg.highlighted ? "border-white/15" : "border-slate-100"
                      }`}
                    >
                      <div
                        className={`font-display text-2xl font-extrabold ${
                          pkg.highlighted ? "text-[#DFB968]" : "text-[#0B192C]"
                        }`}
                      >
                        {pkg.price_label}
                      </div>
                      <p
                        className={`text-xs mt-1.5 ${
                          pkg.highlighted ? "text-slate-300" : "text-slate-500"
                        }`}
                      >
                        {pkg.billing_note}
                      </p>
                    </div>

                    <ul className="space-y-3 mb-8">
                      {pkg.features.map((feat, i) => (
                        <li key={i} className="flex items-start gap-2.5 text-sm">
                          <Check
                            className={`w-4 h-4 mt-0.5 shrink-0 ${
                              pkg.highlighted
                                ? "text-[#DFB968]"
                                : "text-[#9E7B2F]"
                            }`}
                          />
                          <span
                            className={
                              pkg.highlighted
                                ? "text-slate-100"
                                : "text-slate-700"
                            }
                          >
                            {feat}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  {pkg.cta_type === "signup" ? (
                    <button
                      type="button"
                      onClick={on_open_signup}
                      className={`w-full py-3.5 px-4 rounded-xl font-bold text-sm transition-colors ${
                        pkg.highlighted
                          ? "bg-[#C69C43] hover:bg-[#B58B34] text-[#0B192C]"
                          : "bg-[#0B192C] hover:bg-[#132642] text-white"
                      }`}
                    >
                      {pkg.cta_label}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        openWhatsApp(
                          `مرحباً، أود الاستفسار عن تفاصيل (${pkg.name}) في تطبيق مكتب المحامي.`,
                        )
                      }
                      className={`w-full py-3.5 px-4 rounded-xl font-bold text-sm transition-colors inline-flex items-center justify-center gap-2 ${
                        pkg.highlighted
                          ? "bg-[#C69C43] hover:bg-[#B58B34] text-[#0B192C]"
                          : "border border-[#0B192C] text-[#0B192C] hover:bg-slate-50"
                      }`}
                    >
                      <MessageCircle className="w-4 h-4" />
                      <span>{pkg.cta_label}</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* 8. FAQ Section */}
        <section id="faq" className="py-16 sm:py-20 bg-[#F8FAFC]">
          <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="mb-10">
              <p className="text-sm font-bold text-[#9E7B2F] mb-2">
                إجابات واضحة حول التشغيل والمزامنة والصلاحيات
              </p>
              <h2 className="font-display text-2xl sm:text-3xl lg:text-4xl font-extrabold text-[#0B192C]">
                الأسئلة الشائعة
              </h2>
            </div>

            <div className="space-y-3">
              {FAQS.map((item, idx) => {
                const isOpen = openFaqIndex === idx;
                return (
                  <div
                    key={idx}
                    className="bg-white rounded-2xl border border-slate-200 overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => setOpenFaqIndex(isOpen ? null : idx)}
                      className="w-full px-5 py-4 text-right flex items-center justify-between gap-4 hover:bg-slate-50/70 transition-colors"
                      aria-expanded={isOpen}
                    >
                      <span className="font-display font-bold text-base sm:text-lg text-[#0B192C]">
                        {item.q}
                      </span>
                      <ChevronDown
                        className={`w-5 h-5 text-slate-500 shrink-0 transition-transform ${
                          isOpen ? "rotate-180 text-[#9E7B2F]" : ""
                        }`}
                      />
                    </button>
                    {isOpen && (
                      <div className="px-5 pb-5 pt-2 text-sm sm:text-base text-slate-600 leading-relaxed border-t border-slate-100">
                        {item.a}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* 9. Final Conversion CTA Section */}
        <section className="py-16 sm:py-20 bg-[#0B192C] text-white">
          <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 text-center space-y-6">
            <h2 className="font-display text-3xl sm:text-4xl font-extrabold text-white">
              ابدأ بتنظيم مكتبك القانوني اليوم
            </h2>
            <p className="text-base sm:text-lg text-slate-200 max-w-2xl mx-auto leading-relaxed">
              أنشئ حسابك الآن وفعّل التجربة المجانية لمدة 45 يوماً لإدارة موكليك وقضاياك وأرشيف جهازك وفريق مكتبك من مكان واحد.
            </p>
            <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center justify-center gap-3 sm:gap-4 pt-2">
              <button
                type="button"
                onClick={on_open_signup}
                className="w-full sm:w-auto justify-center min-h-[48px] px-8 py-4 rounded-xl bg-[#C69C43] hover:bg-[#B58B34] text-[#0B192C] font-extrabold text-base shadow-lg transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0"
              >
                <span>ابدأ تجربتك المجانية</span>
                <ArrowLeft className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={on_open_login}
                className="w-full sm:w-auto justify-center min-h-[48px] px-6 py-4 rounded-xl border border-white/25 hover:bg-white/10 text-white font-bold text-base transition-colors whitespace-nowrap inline-flex items-center shrink-0"
              >
                لديك حساب بالفعل؟ تسجيل الدخول
              </button>
            </div>
          </div>
        </section>
      </main>

      {/* Footer & Contact */}
      <footer className="bg-[#07111E] text-slate-300 border-t border-white/10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-8 pb-8 border-b border-white/10">
            <div className="space-y-3">
              <div className="flex items-center gap-3">
                <Logo
                  alt="مكتب المحامي"
                  className="w-10 h-10 rounded-xl object-contain bg-white/10 border border-white/15 p-0.5"
                />
                <span className="font-display text-lg font-extrabold text-white">
                  مكتب المحامي
                </span>
              </div>
              <p className="text-sm text-slate-400 leading-relaxed">
                نظام متكامل لإدارة مكاتب المحاماة: الموكلون، الأضابير، الترحيل السنوي، مزامنة الأرشيف المحلي، تفعيل المساعدين، والمحاسبة المالية.
              </p>
            </div>

            <div>
              <h4 className="font-display text-sm font-bold text-white mb-3">
                روابط سريعة
              </h4>
              <ul className="space-y-2 text-sm">
                <li>
                  <button
                    type="button"
                    onClick={() => scrollToSection("archive-and-team")}
                    className="hover:text-[#DFB968] transition-colors"
                  >
                    مزامنة الأرشيف وإدارة الفريق
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => scrollToSection("features")}
                    className="hover:text-[#DFB968] transition-colors"
                  >
                    مميزات التطبيق
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => scrollToSection("screenshots")}
                    className="hover:text-[#DFB968] transition-colors"
                  >
                    معاينة الشاشات
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => scrollToSection("pricing")}
                    className="hover:text-[#DFB968] transition-colors"
                  >
                    الاشتراكات والتجربة المجانية
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={on_open_login}
                    className="hover:text-[#DFB968] transition-colors"
                  >
                    تسجيل الدخول للمشتركين
                  </button>
                </li>
                {on_open_guide && (
                  <li>
                    <button
                      type="button"
                      onClick={on_open_guide}
                      className="text-[#DFB968] hover:underline font-bold transition-colors"
                    >
                      دليل الاستخدام التفاعلي
                    </button>
                  </li>
                )}
              </ul>
            </div>

            <div className="space-y-3">
              <h4 className="font-display text-sm font-bold text-white mb-3">
                التواصل والدعم الفني
              </h4>
              <p className="text-sm text-slate-400">{contact.support_note}</p>
              <div className="flex flex-wrap gap-2.5">
                <button
                  type="button"
                  onClick={() =>
                    openWhatsApp(
                      "مرحباً، أرغب بالتواصل مع الدعم الفني لتطبيق مكتب المحامي.",
                    )
                  }
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold transition-colors"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>تواصل عبر واتساب</span>
                </button>

                {contact.facebook_url && (
                  <a
                    href={contact.facebook_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-white text-sm font-bold transition-colors"
                  >
                    <span>صفحة فيسبوك الرسمية</span>
                  </a>
                )}
              </div>
              <div className="pt-2 flex items-center gap-4 text-xs text-slate-400">
                <button
                  type="button"
                  onClick={() => setLegalModal("privacy")}
                  className="hover:text-white underline underline-offset-4"
                >
                  سياسة الخصوصية
                </button>
                <button
                  type="button"
                  onClick={() => setLegalModal("terms")}
                  className="hover:text-white underline underline-offset-4"
                >
                  شروط الاستخدام
                </button>
              </div>
            </div>
          </div>

          <div className="pt-6 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
            <span>
              جميع الحقوق محفوظة © {new Date().getFullYear()} مكتب المحامي · شركة الحلول التقنية (الإصدار 18-12-2026)
            </span>
            <span>نظام العمل المحلي أولاً والأرشفة الآمنة</span>
          </div>
        </div>
      </footer>

      {/* Floating WhatsApp Support Button */}
      <button
        type="button"
        onClick={() =>
          openWhatsApp(
            "مرحباً، أود الاستفسار عن تطبيق مكتب المحامي والتجربة المجانية.",
          )
        }
        className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-4 z-40 inline-flex items-center gap-2 p-3.5 sm:px-4 sm:py-3 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm shadow-xl transition-transform hover:scale-105 active:scale-95"
        aria-label="التواصل عبر واتساب"
      >
        <MessageCircle className="w-5 h-5" />
        <span className="hidden sm:inline">تواصل واتساب</span>
      </button>

      {/* Legal Policy Modal */}
      {legalModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setLegalModal(null)}
          dir="rtl"
        >
          <div
            className="bg-white rounded-2xl shadow-2xl max-w-2xl w-full max-h-[85vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 bg-[#0B192C] text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-[#DFB968]" />
                <h3 className="font-display text-lg font-bold">
                  {legalModal === "privacy"
                    ? "سياسة الخصوصية وحفظ البيانات"
                    : "شروط الاستخدام"}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setLegalModal(null)}
                className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10"
                aria-label="إغلاق"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto space-y-4 text-sm text-slate-700 leading-relaxed">
              {legalModal === "privacy" ? (
                <>
                  <p>
                    يعتمد تطبيق <strong>مكتب المحامي</strong> على حفظ بيانات مكتبك (الموكلين، القضايا، الجلسات، المواعيد، الحسابات، والمرفقات) محلياً داخل متصفحك (IndexedDB) ومزامنتها سحابياً لتمكينك من العمل عبر أجهزتك وحتى عند انقطاع الاتصال.
                  </p>
                  <p>
                    تعمل ميزة «مزامنة الأرشيف المحلي» حصراً بين نسخة التطبيق على جهازك والمجلد الذي تحدده أنت على الحاسوب مع طلب تأكيد صريح قبل أي حذف، كما يخضع وصول المساعدين لموافقة المحامي المدير وتخصيص الصلاحيات.
                  </p>
                  <p className="text-xs text-slate-500">
                    ملاحظة: يوضح هذا النص آلية حفظ البيانات الفعلية في النظام، ويمكن تعديله أو استبداله بنص قانوني معتمد من إدارة المنصة.
                  </p>
                </>
              ) : (
                <>
                  <p>
                    يتيح التسجيل في منصة <strong>مكتب المحامي</strong> فترة تجريبية مجانية لمدة 45 يوماً تبدأ عند تفعيل الحساب عبر رمز التفعيل المستلم من الإدارة، ويشترط لاستمرار الخدمة بعد انتهائها تجديد الاشتراك لدى الإدارة.
                  </p>
                  <p>
                    المستخدم (المحامي المدير) مسؤول عن إدارة وقبول حسابات المساعدين المرتبطين بمكتبه وتحديد صلاحياتهم وعن صحة البيانات القانونية والمالية المدخلة والاحتفاظ بنسخ احتياطية دورية وفق تقديره.
                  </p>
                  <p className="text-xs text-slate-500">
                    ملاحظة: يوضح هذا النص ضوابط التشغيل الحالية للتطبيق، ويمكن تحديثه بنص الشروط القانونية الرسمي فور اعتماده من الإدارة.
                  </p>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default LandingPage;
