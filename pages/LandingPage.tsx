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
  Sparkles,
  Building2,
  ClipboardList,
} from "lucide-react";
import { HeroAppShowcase, ScreenshotsGallery } from "../components/LandingAppShowcase";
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
    problem: "تشتت ملفات القضايا والوكالات والمستندات",
    solution:
      "تنظيم بيانات الموكلين والأضابير والمراحل القضائية مع حفظ صور الوكالات والمذكرات والملاحظات في ملف واحد لكل قضية.",
    icon: FolderOpen,
  },
  {
    problem: "نسيان مواعيد الجلسات أو المواعيد المهمة",
    solution:
      "مفكرة يومية وتقويم شهري يجمع الجلسات والمواعيد مع تنبيهات استباقية ومتابعة للجلسات غير المرحلة.",
    icon: CalendarDays,
  },
  {
    problem: "صعوبة متابعة المهام الإدارية والمكتبية",
    solution:
      "نظام مهام مصنّف حسب المحكمة أو الموقع مع مستويات أولوية، ومهام خاصة بكل قضية، وإمكانية إرسال مهام صوتية للفريق.",
    icon: CheckSquare,
  },
  {
    problem: "عدم وضوح الحسابات والأتعاب والمصاريف",
    solution:
      "سجل قيود مالية للمقبوضات والمصروفات للمكتب ولكل قضية بالليرة السورية، مع إصدار فواتير وتقارير قابلة للطباعة.",
    icon: Calculator,
  },
  {
    problem: "صعوبة متابعة عمل المساعدين والموظفين",
    solution:
      "ربط حسابات المساعدين بمكتب المحامي مع تحديد دقيق لـ 29 صلاحية وصول ومراقبة العمليات عبر سجل النشاطات.",
    icon: UserCheck,
  },
  {
    problem: "صعوبة الوصول إلى المعلومات خارج المكتب",
    solution:
      "استخدام مباشر من الهاتف أو التابلت أو الكمبيوتر مع تخزين محلي يتيح العمل دون إنترنت ومزامنة سحابية عند الاتصال.",
    icon: Smartphone,
  },
];

const FEATURES = [
  {
    title: "إدارة الموكلين",
    description:
      "حفظ بيانات الموكلين ومعلومات التواصل مع بحث فوري، واستيراد جهات الاتصال في المتصفحات المدعومة، وكشف حساب للطباعة.",
    icon: Users,
  },
  {
    title: "إدارة الأضابير والقضايا",
    description:
      "تسجيل موضوع القضية والخصم واتفاق الأتعاب وحالة القضية (جارية، مغلقة، معلقة) مع ملاحظات قابلة للتحديد عند الإتمام.",
    icon: Scale,
  },
  {
    title: "حفظ الوكالات والمستندات والمرفقات",
    description:
      "رفع ملفات PDF وWord والصور (كالوكالات والعقود والمذكرات) أو التقاطها مباشرة بالكاميرا مع معاينة فورية داخل القضية.",
    icon: FileText,
  },
  {
    title: "متابعة المحاكم والجلسات",
    description:
      "إدارة تعدد المراحل القضائية، تواريخ الجلسات، أسباب التأجيل، ترحيل الجلسات، وتسجيل رقم وملخص القرار عند الحسم.",
    icon: Building2,
  },
  {
    title: "التقويم والمواعيد",
    description:
      "مفكرة يومية وتقويم شهري يوضح الجلسات والمواعيد حسب التاريخ، مع تنبيهات صوتية وبصرية قبل الموعد بمدة قابلة للتحديد.",
    icon: CalendarDays,
  },
  {
    title: "المهام والتذكيرات والمهام الصوتية",
    description:
      "تقسيم المهام الإدارية والمكتبية حسب المحكمة والمكلف، ومشاركة جدول الأعمال عبر واتساب، مع دعم تسجيل المهام الصوتية.",
    icon: ClipboardList,
  },
  {
    title: "الحسابات والإيرادات والمصروفات",
    description:
      "تسجيل المقبوضات والمصروفات للمكتب ولكل قضية، حساب الرصيد الصافي تلقائياً، وإنشاء فواتير مع الضريبة والحسم وطباعتها.",
    icon: Calculator,
  },
  {
    title: "إدارة الموظفين والمساعدين",
    description:
      "إنشاء حساب مساعد مرتبط برقم المحامي الرئيسي، تفعيل أو إيقاف الحساب، وتخصيص الصلاحيات وسجل نشاطات المكتب.",
    icon: UserCheck,
  },
  {
    title: "المزامنة والنسخ الاحتياطي",
    description:
      "حفظ محلي عبر IndexedDB للعمل حتى عند انقطاع الإنترنت، مع مزامنة سحابية تلقائية ويدوية وتصدير/استيراد نسخ JSON.",
    icon: RefreshCw,
  },
  {
    title: "العمل عبر الأجهزة المدعومة (PWA)",
    description:
      "تصميم متجاوب يعمل بسلاسة على الكمبيوتر والهاتف والتابلت مع إمكانية تثبيت التطبيق على الشاشة الرئيسية.",
    icon: Smartphone,
  },
  {
    title: "الطباعة والتقارير",
    description:
      "تقارير مالية ومخططات بيانية وطباعة كشوفات الموكلين والفواتير وجدول الأعمال اليومي بتنسيق منظم للطباعة.",
    icon: Printer,
  },
];

const STEPS = [
  {
    number: "01",
    title: "أنشئ حسابك",
    description:
      "سجّل حسابك باسمك ورقم جوالك (كمحامٍ رئيسي أو مساعد)، واطلب رمز التفعيل عبر واتساب لتفعيل الفترة التجريبية المجانية لمدة 45 يوماً.",
  },
  {
    number: "02",
    title: "أضف بيانات مكتبك وملفاتك",
    description:
      "أدخل الموكلين والقضايا والمراحل القضائية والجلسات وارفع الوثائق والمستندات اللازمة، أو استعد نسخة احتياطية سابقة بسهولة.",
  },
  {
    number: "03",
    title: "ابدأ بإدارة عملك ومتابعة جلساتك ومهامك",
    description:
      "تابع المفكرة اليومية وجدول الجلسات والمواعيد والحسابات، وشارك المهام عبر واتساب مع صلاحيات مخصصة لفريق مكتبك.",
  },
];

const FAQS = [
  {
    q: "هل يعمل التطبيق على الهاتف والكمبيوتر؟",
    a: "نعم، التطبيق مبني بواجهة متجاوبة بالكامل تعمل على الكمبيوتر والأجهزة اللوحية والهواتف الذكية عبر المتصفح، كما يدعم التثبيت كتطبيق ويب (PWA) على الشاشة الرئيسية والعمل دون إنترنت عبر التخزين المحلي.",
  },
  {
    q: "هل يمكن إدارة أكثر من محامٍ أو مساعد في المكتب؟",
    a: "نعم، يمكن للمحامي الرئيسي قبول حسابات المساعدين المرتبطين برقم جواله من قسم إدارة المساعدين في الإعدادات، وتحديد 29 صلاحية تفصيلية لكل مساعد (الموكلين، القضايا، الجلسات، المالية، الوثائق، المهام الإدارية، والتقارير).",
  },
  {
    q: "هل يمكن متابعة جلسات المحاكم وتأجيلاتها؟",
    a: "نعم، يتيح النظام تسجيل المراحل القضائية لكل قضية (المحكمة، رقم الأساس، تاريخ أول جلسة، بيانات القرار)، ومتابعة الجلسات مع أسباب التأجيل وترحيل الجلسات للجلسة القادمة وتنبيه بالجلسات غير المرحلة.",
  },
  {
    q: "كيف يتم حفظ البيانات وإدارتها؟",
    a: "تُحفظ البيانات محلياً على جهازك باستخدام IndexedDB لتتمكن من المتابعة حتى عند ضعف أو انقطاع الإنترنت، وتُزامَن مع قاعدة البيانات والتخزين السحابي عند الاتصال. كما تخضع الجداول لقواعد وصول تفصل بيانات كل مكتب، ويمكنك في أي وقت تنزيل نسخة احتياطية بصيغة JSON من الإعدادات.",
  },
  {
    q: "هل توجد نسخة تجريبية؟",
    a: "نعم، عند إنشاء حساب جديد وطلب رمز التحقق لأول مرة من الإدارة عبر واتساب وإدخاله، يتفعّل حسابك تلقائياً بفترة تجريبية مجانية لمدة 45 يوماً لتجربة المنصة داخل مكتبك.",
  },
  {
    q: "كيف يمكن الاشتراك أو التجديد بعد انتهاء الفترة التجريبية؟",
    a: "بعد انتهاء مدة الـ 45 يوماً التجريبية، يتم التواصل مع الإدارة مباشرة عبر واتساب لتجديد الاشتراك وتمديد صلاحية الحساب وفق الباقة المناسبة لمكتبك.",
  },
  {
    q: "هل يمكن التواصل مع الدعم الفني؟",
    a: "نعم، يمكنك التواصل مباشرة مع الإدارة والدعم الفني عبر زر واتساب المتوفر في الصفحة للحصول على رمز التفعيل، الاستفسار عن الباقات، أو المساعدة التقنية.",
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

  const cleanWaNumber = contact.whatsapp_number.replace(/\D/g, "") || "963958932922";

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
      {/* Top Navigation Bar — 3-zone structure */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-slate-200/80">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 sm:h-20 flex items-center justify-between gap-4">
          {/* Brand Lockup */}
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

          {/* Navigation Links */}
          <nav className="hidden lg:flex items-center gap-6 text-sm font-semibold text-slate-700">
            <button
              type="button"
              onClick={() => scrollToSection("problems")}
              className="hover:text-[#0B192C] transition-colors whitespace-nowrap"
            >
              الحلول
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
              صور التطبيق
            </button>
            <button
              type="button"
              onClick={() => scrollToSection("pricing")}
              className="hover:text-[#0B192C] transition-colors whitespace-nowrap"
            >
              الاشتراكات
            </button>
            <button
              type="button"
              onClick={() => scrollToSection("faq")}
              className="hover:text-[#0B192C] transition-colors whitespace-nowrap"
            >
              الأسئلة الشائعة
            </button>
            {on_open_guide && (
              <button
                type="button"
                onClick={on_open_guide}
                className="text-[#9E7B2F] hover:text-[#0B192C] font-bold transition-colors whitespace-nowrap"
              >
                دليل الاستخدام
              </button>
            )}
          </nav>

          {/* Action Zone */}
          <div className="hidden md:flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={on_open_login}
              className="px-4 py-2 rounded-xl border border-slate-300 text-[#0B192C] hover:bg-slate-50 text-sm font-bold transition-colors whitespace-nowrap"
            >
              تسجيل الدخول
            </button>
            <button
              type="button"
              onClick={on_open_signup}
              className="px-5 py-2.5 rounded-xl bg-[#0B192C] hover:bg-[#132642] text-white text-sm font-bold shadow-sm transition-colors whitespace-nowrap border border-[#C69C43]/40"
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
            {mobileMenuOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
          </button>
        </div>

        {/* Mobile Dropdown Drawer */}
        {mobileMenuOpen && (
          <div className="lg:hidden bg-white border-t border-slate-200 px-4 py-4 space-y-1.5 shadow-lg max-h-[80vh] overflow-y-auto">
            {[
              { id: "problems", label: "المشكلات والحلول" },
              { id: "features", label: "مميزات التطبيق" },
              { id: "how-it-works", label: "كيف يعمل التطبيق" },
              { id: "screenshots", label: "صور التطبيق" },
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
                دليل الاستخدام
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
        {/* 1. Hero Section */}
        <section
          id="hero"
          className="relative overflow-hidden bg-gradient-to-b from-[#0B192C] via-[#102440] to-[#0B192C] text-white"
        >
          {/* Subtle architectural grid pattern */}
          <div
            className="absolute inset-0 opacity-[0.06] pointer-events-none"
            style={{
              backgroundImage:
                "linear-gradient(to right, #DFB968 1px, transparent 1px), linear-gradient(to bottom, #DFB968 1px, transparent 1px)",
              backgroundSize: "48px 48px",
            }}
          />

          <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-20 lg:py-24">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
              {/* Text & CTAs */}
              <div className="lg:col-span-6 space-y-6 text-right">
                <p className="text-sm font-bold text-[#DFB968] tracking-wide">
                  منصة سحابية ومحلية لإدارة مكاتب المحاماة في سورية
                </p>

                <h1 className="font-display text-3xl sm:text-4xl lg:text-5xl font-extrabold leading-[1.2] text-white">
                  مكتبك القانوني... منظّم أينما كنت
                </h1>

                <p className="text-base sm:text-lg text-slate-200 leading-relaxed max-w-2xl">
                  إدارة متكاملة لملفاتك وقضاياك وجلساتك ومواعيدك وحسابات مكتبك، في منصة واحدة مصممة لتناسب عمل المحامي.
                </p>

                {/* Primary Hero CTAs */}
                <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={on_open_signup}
                    className="w-full sm:w-auto justify-center min-h-[48px] px-6 py-3.5 rounded-xl bg-[#C69C43] hover:bg-[#B58B34] text-[#0B192C] font-extrabold text-sm sm:text-base shadow-lg transition-colors whitespace-nowrap inline-flex items-center gap-2"
                  >
                    <span>ابدأ تجربتك المجانية</span>
                    <ArrowLeft className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={on_open_login}
                    className="w-full sm:w-auto justify-center min-h-[48px] px-6 py-3.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/25 text-white font-bold text-sm sm:text-base transition-colors whitespace-nowrap inline-flex items-center"
                  >
                    تسجيل الدخول
                  </button>

                  <button
                    type="button"
                    onClick={() => scrollToSection("features")}
                    className="w-full sm:w-auto justify-center min-h-[44px] px-4 py-3 rounded-xl text-[#DFB968] hover:text-white hover:bg-white/5 font-bold text-sm sm:text-base transition-colors whitespace-nowrap inline-flex items-center"
                  >
                    اكتشف مميزات التطبيق
                  </button>
                </div>

                {/* Grounded factual strip */}
                <div className="pt-4 border-t border-white/15 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs sm:text-sm text-slate-300">
                  <span>تجربة مجانية 45 يوماً عند تفعيل الحساب</span>
                  <span className="text-[#C69C43]">·</span>
                  <span>يعمل دون إنترنت مع مزامنة سحابية</span>
                  <span className="text-[#C69C43]">·</span>
                  <span>صلاحيات متعددة للمحامي والمساعدين</span>
                </div>
              </div>

              {/* Authentic UI Visual Showcase */}
              <div className="lg:col-span-6">
                <HeroAppShowcase uploadedScreenshots={screenshots} />
              </div>
            </div>
          </div>
        </section>

        {/* 2. Problems & Solutions Section */}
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
                صُمّم تطبيق مكتب المحامي لمعالجة العقبات اليومية التي تواجه المحامي في متابعة الأضابير والجلسات والفريق والحسابات.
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

        {/* 3. Real Features Section */}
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

        {/* 4. How It Works Section */}
        <section id="how-it-works" className="py-16 sm:py-20 bg-[#0B192C] text-white">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="max-w-3xl mb-12">
              <p className="text-sm font-bold text-[#DFB968] mb-2">
                خطوات البدء
              </p>
              <h2 className="font-display text-2xl sm:text-3xl lg:text-4xl font-extrabold text-white">
                كيف يعمل التطبيق؟
              </h2>
              <p className="text-slate-300 mt-3 text-base">
                ثلاث خطوات واضحة للانتقال بمكتبك إلى التنظيم الرقمي الكامل.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 lg:gap-8">
              {STEPS.map((step) => (
                <div
                  key={step.number}
                  className="bg-[#132642] border border-white/10 rounded-2xl p-6 sm:p-7"
                >
                  <div className="font-display text-3xl font-extrabold text-[#DFB968] tabular-nums mb-4">
                    {step.number}
                  </div>
                  <h3 className="font-display text-xl font-bold text-white mb-2.5">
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

        {/* 5. App Screenshots / Interactive Previews */}
        <section id="screenshots" className="py-16 sm:py-20 bg-[#F8FAFC]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="max-w-3xl mb-12">
              <p className="text-sm font-bold text-[#9E7B2F] mb-2">
                معاينة الشاشات الفعلية
              </p>
              <h2 className="font-display text-2xl sm:text-3xl lg:text-4xl font-extrabold text-[#0B192C]">
                صور ومعاينة واجهات التطبيق الحالية
              </h2>
              <p className="text-slate-600 mt-3 text-base">
                اضغط على أي شاشة أو زر «تكبير» لاستعراض تفاصيل الواجهة بالحجم الكامل.
              </p>
            </div>

            <ScreenshotsGallery uploadedScreenshots={screenshots} />
          </div>
        </section>

        {/* 6. Subscriptions & Packages Section */}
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
                التجربة المجانية لمدة 45 يوماً مفعلة فعلياً عند تفعيل الحساب الجديد، وللاستفسار عن تفاصيل الباقات المدفوعة وتجديد الاشتراك يمكنك التواصل المباشر مع الإدارة.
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
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-[#DFB968]">
                          <Sparkles className="w-3.5 h-3.5" />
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
                              pkg.highlighted ? "text-[#DFB968]" : "text-[#9E7B2F]"
                            }`}
                          />
                          <span
                            className={
                              pkg.highlighted ? "text-slate-100" : "text-slate-700"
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

        {/* 7. FAQ Section */}
        <section id="faq" className="py-16 sm:py-20 bg-[#F8FAFC]">
          <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="mb-10">
              <p className="text-sm font-bold text-[#9E7B2F] mb-2">
                إجابات واضحة وشفافة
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
                      <div className="px-5 pb-5 pt-1 text-sm sm:text-base text-slate-600 leading-relaxed border-t border-slate-100">
                        {item.a}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* 8. Final Conversion CTA Section */}
        <section className="py-16 sm:py-20 bg-[#0B192C] text-white">
          <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 text-center space-y-6">
            <h2 className="font-display text-3xl sm:text-4xl font-extrabold text-white">
              ابدأ بتنظيم مكتبك القانوني اليوم
            </h2>
            <p className="text-base sm:text-lg text-slate-200 max-w-2xl mx-auto leading-relaxed">
              أنشئ حسابك الآن وفعّل التجربة المجانية لمدة 45 يوماً لإدارة موكليك وقضاياك وجلساتك وحسابات مكتبك من مكان واحد.
            </p>
            <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center justify-center gap-3 sm:gap-4 pt-2">
              <button
                type="button"
                onClick={on_open_signup}
                className="w-full sm:w-auto justify-center min-h-[48px] px-8 py-4 rounded-xl bg-[#C69C43] hover:bg-[#B58B34] text-[#0B192C] font-extrabold text-base shadow-lg transition-colors inline-flex items-center gap-2 whitespace-nowrap"
              >
                <span>ابدأ تجربتك المجانية</span>
                <ArrowLeft className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={on_open_login}
                className="w-full sm:w-auto justify-center min-h-[48px] px-6 py-4 rounded-xl border border-white/25 hover:bg-white/10 text-white font-bold text-base transition-colors whitespace-nowrap inline-flex items-center"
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
                نظام متكامل لإدارة مكاتب المحاماة: الموكلون، الأضابير والقضايا، الجلسات، المواعيد، المهام، المستندات، والمحاسبة المالية.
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
                    صور التطبيق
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
                      دليل الاستخدام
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
              جميع الحقوق محفوظة © {new Date().getFullYear()} مكتب المحامي · شركة الحلول التقنية
            </span>
            <span>الإصدار: 12-11-2026</span>
          </div>
        </div>
      </footer>

      {/* Floating WhatsApp Support Button */}
      <button
        type="button"
        onClick={() =>
          openWhatsApp("مرحباً، أود الاستفسار عن تطبيق مكتب المحامي والتجربة المجانية.")
        }
        className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-4 z-40 inline-flex items-center gap-2 p-3.5 sm:px-4 sm:py-3 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm shadow-xl transition-transform hover:scale-105 active:scale-95"
        aria-label="التواصل عبر واتساب"
      >
        <MessageCircle className="w-5 h-5" />
        <span className="hidden sm:inline">تواصل واتساب</span>
      </button>

      {/* Legal Policy Modal (Privacy / Terms grounded in real platform operation) */}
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
                  {legalModal === "privacy" ? "سياسة الخصوصية وحفظ البيانات" : "شروط الاستخدام"}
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
                    يتم فصل الوصول إلى سجلات المكتب وفق حساب المستخدم المسجل وصلاحيات المساعدين التي يحددها المحامي الرئيسي، ويمكنك في أي وقت تصدير نسخة احتياطية كاملة من بياناتك أو حذفها من صفحة الإعدادات.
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
                    المستخدم (المحامي الرئيسي) مسؤول عن إدارة حسابات المساعدين المرتبطين بمكتبه وعن صحة البيانات القانونية والمالية المدخلة والاحتفاظ بنسخ احتياطية دورية وفق تقديره.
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
