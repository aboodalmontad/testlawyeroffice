import * as React from "react";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  Compass,
  FileWarning,
  HelpCircle,
  Info,
  Layers,
  Lightbulb,
  Menu,
  PlayCircle,
  Search,
  Sparkles,
  Video,
  X,
  ZoomIn,
} from "lucide-react";
import {
  DEFAULT_USER_GUIDE_LESSONS,
  GUIDE_SUBSCRIPTION_FAQS,
  GUIDE_SUGGESTED_QUESTIONS,
  GuideLesson,
  GuideTargetPage,
  normalizeArabicSearchText,
  searchGuideLessons,
} from "../data/userGuideData";
import {
  fetchUserGuideLessons,
  LandingScreenshot,
} from "../utils/landingConfig";
import {
  FullscreenImageLightbox,
  renderScreenPreview,
} from "../components/LandingAppShowcase";
import Logo from "../components/Logo";
import type { Permissions } from "../types";

interface UserGuidePageProps {
  isAuthenticated: boolean;
  permissions?: Permissions | Record<string, boolean>;
  onBackToApp: () => void;
  onTrySection: (target: GuideTargetPage) => void;
  onOpenLogin?: () => void;
  onOpenSignup?: () => void;
  initialSlug?: string;
}

function getEmbeddableVideoInfo(
  rawUrl?: string,
): { kind: "iframe" | "video" | "link"; src: string } | null {
  const url = (rawUrl || "").trim();
  if (!url) return null;

  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();

    if (host.includes("youtube.com") || host.includes("youtu.be")) {
      let videoId = "";
      if (host.includes("youtu.be")) {
        videoId = parsed.pathname.replace("/", "").trim();
      } else if (parsed.pathname.includes("/embed/")) {
        videoId = parsed.pathname.split("/embed/")[1]?.split("/")[0] || "";
      } else {
        videoId = parsed.searchParams.get("v") || "";
      }
      if (videoId) {
        return {
          kind: "iframe",
          src: `https://www.youtube-nocookie.com/embed/${videoId}`,
        };
      }
    }

    if (host.includes("vimeo.com")) {
      const id = parsed.pathname.split("/").filter(Boolean).pop() || "";
      if (id && /^\d+$/.test(id)) {
        return {
          kind: "iframe",
          src: `https://player.vimeo.com/video/${id}`,
        };
      }
    }

    if (/\.(mp4|webm|ogg|mov)(\?.*)?$/i.test(parsed.pathname)) {
      return { kind: "video", src: url };
    }

    return { kind: "link", src: url };
  } catch {
    return null;
  }
}

const UserGuidePage: React.FC<UserGuidePageProps> = ({
  isAuthenticated,
  permissions,
  onBackToApp,
  onTrySection,
  onOpenLogin,
  onOpenSignup,
  initialSlug,
}) => {
  const [lessons, setLessons] = React.useState<GuideLesson[]>(
    DEFAULT_USER_GUIDE_LESSONS,
  );
  const [activeLessonId, setActiveLessonId] = React.useState<string>(() => {
    if (initialSlug) {
      const found = DEFAULT_USER_GUIDE_LESSONS.find(
        (l) => l.slug === initialSlug || l.id === initialSlug,
      );
      if (found) return found.id;
    }
    return DEFAULT_USER_GUIDE_LESSONS[0].id;
  });
  const [searchQuery, setSearchQuery] = React.useState("");
  const [mobileIndexOpen, setMobileIndexOpen] = React.useState(false);
  const [permissionNotice, setPermissionNotice] = React.useState<string | null>(
    null,
  );
  const [zoomedShotId, setZoomedShotId] = React.useState<string | null>(null);
  const [openFaqId, setOpenFaqId] = React.useState<string | null>(
    GUIDE_SUBSCRIPTION_FAQS[0]?.id || null,
  );

  const topAnchorRef = React.useRef<HTMLDivElement | null>(null);
  const lessonSectionRef = React.useRef<HTMLElement | null>(null);
  const faqSectionRef = React.useRef<HTMLElement | null>(null);

  React.useEffect(() => {
    let mounted = true;
    fetchUserGuideLessons().then(({ lessons: loaded }) => {
      if (!mounted) return;
      setLessons(loaded);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const searchResults = React.useMemo(
    () => searchGuideLessons(lessons, searchQuery),
    [lessons, searchQuery],
  );

  const isSearching = searchQuery.trim().length > 0;

  const matchingFaqs = React.useMemo(() => {
    const q = normalizeArabicSearchText(searchQuery);
    if (!q) return GUIDE_SUBSCRIPTION_FAQS;
    const tokens = q.split(" ").filter((t) => t.length >= 2);
    return GUIDE_SUBSCRIPTION_FAQS.filter((faq) => {
      const hay = normalizeArabicSearchText(`${faq.question} ${faq.answer}`);
      if (hay.includes(q)) return true;
      return tokens.some((tok) => hay.includes(tok));
    });
  }, [searchQuery]);

  const activeLesson = React.useMemo(() => {
    return lessons.find((l) => l.id === activeLessonId) || lessons[0];
  }, [lessons, activeLessonId]);

  const activeIndex = React.useMemo(
    () => lessons.findIndex((l) => l.id === activeLesson.id),
    [lessons, activeLesson.id],
  );

  const prevLesson = activeIndex > 0 ? lessons[activeIndex - 1] : null;
  const nextLesson =
    activeIndex >= 0 && activeIndex < lessons.length - 1
      ? lessons[activeIndex + 1]
      : null;

  const groupedLessons = React.useMemo(() => {
    const groups: { category: string; items: GuideLesson[] }[] = [];
    for (const lesson of lessons) {
      let existing = groups.find((g) => g.category === lesson.category);
      if (!existing) {
        existing = { category: lesson.category, items: [] };
        groups.push(existing);
      }
      existing.items.push(lesson);
    }
    return groups;
  }, [lessons]);

  const updatedLessons = React.useMemo(
    () => lessons.filter((l) => l.isNewOrUpdated),
    [lessons],
  );

  const zoomableItems: LandingScreenshot[] = React.useMemo(() => {
    if (!activeLesson.image_url) return [];
    return [
      {
        id: activeLesson.id,
        title: activeLesson.title,
        subtitle: activeLesson.summary,
        module_label: `الدرس ${activeLesson.order} · ${activeLesson.category}`,
        image_url: activeLesson.image_url,
        storage_path: activeLesson.storage_path || "",
        show_in_hero: false,
      },
    ];
  }, [activeLesson]);

  const selectLesson = (lessonId: string) => {
    setActiveLessonId(lessonId);
    setPermissionNotice(null);
    setMobileIndexOpen(false);
    if (lessonSectionRef.current) {
      lessonSectionRef.current.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    } else {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  const handleReturnToGuideTop = () => {
    setPermissionNotice(null);
    if (topAnchorRef.current) {
      topAnchorRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
    } else {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  const handleTryLessonAction = (lesson: GuideLesson) => {
    setPermissionNotice(null);
    if (!isAuthenticated) {
      if (lesson.targetPage === "login" && onOpenLogin) {
        onOpenLogin();
        return;
      }
      if (onOpenSignup && (lesson.targetPage === "signup" || lesson.targetPage !== "login")) {
        onOpenSignup();
        return;
      }
      onTrySection(lesson.targetPage);
      return;
    }

    if (
      lesson.requiredPermission &&
      permissions &&
      (permissions as unknown as Record<string, unknown>)[
        lesson.requiredPermission
      ] === false
    ) {
      setPermissionNotice(
        "لا تتوفر لديك صلاحية فتح هذا القسم في حسابك الحالي. يمكنك مراجعة المحامي الرئيسي لتعديل الصلاحيات من «إدارة المساعدين».",
      );
      return;
    }

    onTrySection(lesson.targetPage);
  };

  const videoInfo = getEmbeddableVideoInfo(activeLesson.video_url);

  return (
    <div
      ref={topAnchorRef}
      className="min-h-screen bg-[#F8FAFC] text-slate-900 font-sans selection:bg-[#C69C43]/25 selection:text-[#0B192C]"
      dir="rtl"
    >
      {/* Top Sticky Bar */}
      <header className="sticky top-0 z-40 bg-[#0B192C] text-white border-b border-white/10 shadow-sm">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileIndexOpen((v) => !v)}
              className="lg:hidden min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 text-white shrink-0"
              aria-label="فهرس الدروس"
            >
              {mobileIndexOpen ? (
                <X className="w-5 h-5" />
              ) : (
                <Menu className="w-5 h-5" />
              )}
            </button>
            <Logo
              alt="مكتب المحامي"
              className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg object-contain bg-white/10 border border-white/20 shrink-0 p-0.5"
            />
            <div className="min-w-0">
              <div className="font-display font-extrabold text-sm sm:text-base text-white truncate">
                دليل استخدام مكتب المحامي
              </div>
              <div className="text-[11px] text-[#DFB968] hidden sm:block">
                الشرح التعليمي الرسمي خطوة بخطوة · {lessons.length} درساً تطبيقياً
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {!isAuthenticated && onOpenSignup && (
              <button
                type="button"
                onClick={onOpenSignup}
                className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#C69C43] hover:bg-[#B58B34] text-[#0B192C] text-xs font-extrabold transition-colors whitespace-nowrap"
              >
                <span>ابدأ تجربتك المجانية</span>
              </button>
            )}
            <button
              type="button"
              onClick={onBackToApp}
              className="inline-flex items-center gap-1.5 px-3 sm:px-3.5 min-h-[40px] sm:min-h-[38px] rounded-xl bg-white/10 hover:bg-white/20 text-white border border-white/15 text-xs font-bold transition-colors whitespace-nowrap"
            >
              <span className="hidden xs:inline sm:inline">العودة إلى التطبيق</span>
              <span className="xs:hidden sm:hidden">التطبيق</span>
              <ArrowLeft className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Hero & Interactive Search Section */}
      <section className="bg-gradient-to-b from-[#0B192C] to-[#132642] text-white py-6 sm:py-10 border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-3.5 sm:px-6 lg:px-8 space-y-4 sm:space-y-5">
          <div className="max-w-3xl space-y-2">
            <div className="text-xs font-bold text-[#DFB968] flex flex-wrap items-center gap-2 tabular-nums">
              <BookOpen className="w-4 h-4 shrink-0" />
              <span>مركز المساعدة والتدريب العملي</span>
              <span>·</span>
              <span>{lessons.length} درساً تطبيقياً في {groupedLessons.length} محاور</span>
            </div>
            <h1 className="font-display text-xl sm:text-3xl font-extrabold text-white leading-snug">
              تعلّم إدارة مكتبك القانوني داخل التطبيق خطوة بخطوة
            </h1>
            <p className="text-xs sm:text-base text-slate-300 leading-relaxed">
              دليل عملي للمحامين والمساعدين يشرح كل شاشة حقيقية في «مكتب المحامي»، من اختيار نوع الاشتراك (الفردي أو الجماعي) وتفعيل الحسابات والمساعدين حتى مزامنة الأرشيف المحلي وترحيل الجلسات عبر السنوات.
            </p>
          </div>

          {/* Search Box */}
          <div className="max-w-3xl">
            <div className="relative">
              <Search className="w-5 h-5 text-slate-400 absolute right-4 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ابحث عن أي سؤال أو وظيفة (مثال: الاشتراك الفردي، الجماعي، الأرشيف المحلي، تفعيل المساعد، ترحيل)..."
                className="w-full pr-11 pl-11 py-3 sm:py-3.5 rounded-xl bg-white text-slate-900 placeholder-slate-400 text-sm sm:text-base font-medium shadow-lg focus:outline-none focus:ring-2 focus:ring-[#C69C43]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                  aria-label="مسح البحث"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Quick Suggested Questions - Horizontally scrollable on mobile */}
            <div className="mt-3 flex overflow-x-auto no-scrollbar sm:flex-wrap items-center gap-2 pb-1">
              <span className="text-xs text-slate-300 font-semibold ml-1 shrink-0">
                أسئلة شائعة:
              </span>
              {GUIDE_SUGGESTED_QUESTIONS.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => {
                    setSearchQuery(q);
                    const matches = searchGuideLessons(lessons, q);
                    if (matches.length > 0) {
                      setActiveLessonId(matches[0].id);
                    }
                    const qNorm = normalizeArabicSearchText(q);
                    const faqHit = GUIDE_SUBSCRIPTION_FAQS.find((f) =>
                      normalizeArabicSearchText(f.question).includes(qNorm),
                    );
                    if (faqHit) {
                      setOpenFaqId(faqHit.id);
                    }
                  }}
                  className={`px-3 min-h-[38px] rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    searchQuery === q
                      ? "bg-[#C69C43] text-[#0B192C]"
                      : "bg-white/10 hover:bg-white/20 text-slate-100 border border-white/15"
                  }`}
                >
                  {q}
                </button>
              ))}
            </div>

            {/* Direct Jump Strip for New & Updated Capabilities */}
            {!isSearching && updatedLessons.length > 0 && (
              <div className="mt-3 pt-3 border-t border-white/10 flex overflow-x-auto no-scrollbar sm:flex-wrap items-center gap-2 pb-1">
                <span className="text-xs text-[#DFB968] font-bold ml-1 shrink-0 inline-flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>دروس الميزات الجديدة والمحدّثة:</span>
                </span>
                {updatedLessons.map((item) => {
                  const isActive = item.id === activeLesson.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => selectLesson(item.id)}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-colors whitespace-nowrap shrink-0 border ${
                        isActive
                          ? "bg-white text-[#0B192C] border-white"
                          : "bg-[#0B192C]/60 hover:bg-white/15 text-slate-200 border-white/15"
                      }`}
                    >
                      <span className="tabular-nums opacity-75 ml-1">
                        {String(item.order).padStart(2, "0")}.
                      </span>
                      <span>{item.title}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Search Results Strip */}
          {isSearching && (
            <div className="bg-white/10 border border-white/15 rounded-xl p-4 space-y-3 max-w-4xl">
              <div className="flex items-center justify-between gap-3 text-xs sm:text-sm">
                <span className="font-bold text-[#DFB968]">
                  نتائج البحث عن «{searchQuery}» ({searchResults.length})
                </span>
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="text-slate-200 hover:text-white underline underline-offset-4 text-xs"
                >
                  عرض جميع الدروس
                </button>
              </div>

              {searchResults.length === 0 ? (
                <p className="text-xs sm:text-sm text-slate-200">
                  لم نعثر على درس مطابق تماماً لعبارة البحث. جرّب كلمات أبسط مثل: «الأرشيف المحلي»، «تفعيل المساعد»، «ترحيل»، «وقف المتابعة»، «مهمة صوتية»، أو «مزامنة».
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {searchResults.slice(0, 6).map((res) => (
                    <button
                      key={res.id}
                      type="button"
                      onClick={() => selectLesson(res.id)}
                      className={`text-right p-3 rounded-lg border transition-colors ${
                        activeLesson.id === res.id
                          ? "bg-white text-[#0B192C] border-[#C69C43]"
                          : "bg-[#0B192C]/60 hover:bg-[#0B192C] text-white border-white/15"
                      }`}
                    >
                      <div className="text-[11px] font-bold opacity-80">
                        الدرس {String(res.order).padStart(2, "0")} · {res.category}
                      </div>
                      <div className="text-xs sm:text-sm font-bold mt-0.5 line-clamp-1">
                        {res.title}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Main Content Layout: Index Sidebar + Lesson Canvas */}
      <div className="max-w-7xl mx-auto px-3.5 sm:px-6 lg:px-8 py-5 sm:py-8">
        {/* Mobile Bottom Sheet Index Drawer */}
        {mobileIndexOpen && (
          <div
            className="lg:hidden fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex flex-col justify-end"
            onClick={() => setMobileIndexOpen(false)}
          >
            <div
              className="bg-white rounded-t-3xl shadow-2xl border-t border-slate-200 max-h-[84vh] flex flex-col overflow-hidden pb-[env(safe-area-inset-bottom)]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex justify-center pt-2.5 pb-1">
                <span className="w-10 h-1 rounded-full bg-slate-300" />
              </div>
              <div className="flex items-center justify-between border-b border-slate-100 px-4 pb-3 pt-1">
                <div>
                  <div className="font-display font-extrabold text-base text-[#0B192C]">
                    فهرس دروس الدليل ({lessons.length})
                  </div>
                  <div className="text-[11px] text-slate-500">
                    اختر الدرس للانتقال إليه مباشرة
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileIndexOpen(false)}
                  className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl bg-slate-100 text-slate-600 hover:text-slate-900"
                  aria-label="إغلاق الفهرس"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="p-4 space-y-4 overflow-y-auto overscroll-contain">
                {groupedLessons.map((group) => (
                  <div key={group.category} className="space-y-1.5">
                    <div className="text-[11px] font-extrabold text-[#9E7B2F] px-1">
                      {group.category}
                    </div>
                    {group.items.map((item) => {
                      const isCurrent = item.id === activeLesson.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => selectLesson(item.id)}
                          className={`w-full text-right px-3 min-h-[48px] py-2.5 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-3 transition-colors ${
                            isCurrent
                              ? "bg-[#0B192C] text-white shadow-sm"
                              : "bg-slate-50 text-slate-700 hover:bg-slate-100"
                          }`}
                        >
                          <span
                            className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-extrabold shrink-0 tabular-nums ${
                              isCurrent
                                ? "bg-[#C69C43] text-[#0B192C]"
                                : "bg-white border border-slate-200 text-slate-600"
                            }`}
                          >
                            {item.order}
                          </span>
                          <span className="leading-snug flex-1">
                            {item.title}
                            {item.isNewOrUpdated && (
                              <span
                                className={`mr-1.5 text-[10px] font-extrabold ${
                                  isCurrent ? "text-[#DFB968]" : "text-[#9E7B2F]"
                                }`}
                              >
                                · {item.order >= 13 ? "جديد" : "محدّث"}
                              </span>
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Desktop Sticky Sidebar */}
          <aside className="hidden lg:block lg:col-span-4 sticky top-24">
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="px-5 py-4 bg-[#0B192C] text-white flex items-center justify-between gap-2">
                <div>
                  <h2 className="font-display font-bold text-base">
                    فهرس الدروس
                  </h2>
                  <p className="text-[11px] text-slate-300 mt-0.5 tabular-nums">
                    الدرس {activeLesson.order} من {lessons.length}
                  </p>
                </div>
                <Layers className="w-5 h-5 text-[#DFB968]" />
              </div>

              <div className="p-3 space-y-4 max-h-[calc(100vh-14rem)] overflow-y-auto">
                {groupedLessons.map((group) => (
                  <div key={group.category} className="space-y-1">
                    <div className="px-2.5 py-1 text-[11px] font-extrabold text-[#9E7B2F]">
                      {group.category}
                    </div>
                    {group.items.map((item) => {
                      const isCurrent = item.id === activeLesson.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => selectLesson(item.id)}
                          className={`w-full text-right px-3 py-2.5 rounded-xl text-xs font-bold flex items-start gap-2.5 transition-colors ${
                            isCurrent
                              ? "bg-[#0B192C] text-white shadow-sm"
                              : "text-slate-700 hover:bg-slate-100"
                          }`}
                        >
                          <span
                            className={`w-6 h-6 rounded-lg flex items-center justify-center text-[11px] font-extrabold shrink-0 mt-0.5 tabular-nums ${
                              isCurrent
                                ? "bg-[#C69C43] text-[#0B192C]"
                                : "bg-slate-100 text-slate-600"
                            }`}
                          >
                            {item.order}
                          </span>
                          <span className="leading-relaxed flex-1">
                            {item.title}
                            {item.isNewOrUpdated && (
                              <span
                                className={`mr-1.5 text-[10px] font-extrabold ${
                                  isCurrent ? "text-[#DFB968]" : "text-[#9E7B2F]"
                                }`}
                              >
                                · {item.order >= 13 ? "جديد" : "محدّث"}
                              </span>
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>

              <div className="p-3 border-t border-slate-100 bg-slate-50">
                <button
                  type="button"
                  onClick={onBackToApp}
                  className="w-full py-2.5 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-[#0B192C] text-xs font-bold flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
                >
                  <span>العودة إلى التطبيق</span>
                  <ArrowLeft className="w-4 h-4" />
                </button>
              </div>
            </div>
          </aside>

          {/* Active Lesson Main Content */}
          <main
            ref={lessonSectionRef}
            className="lg:col-span-8 space-y-4 sm:space-y-6 scroll-mt-20"
          >
            {/* Mobile Quick Bar + One-Thumb Horizontal Lesson Switcher */}
            <div className="lg:hidden space-y-2.5">
              <div className="flex items-center justify-between gap-2 bg-white p-2.5 rounded-xl border border-slate-200 shadow-sm">
                <button
                  type="button"
                  onClick={() => setMobileIndexOpen((v) => !v)}
                  className="inline-flex items-center gap-2 px-3 min-h-[44px] rounded-xl bg-[#0B192C] text-white text-xs font-bold whitespace-nowrap"
                >
                  <BookOpen className="w-4 h-4 text-[#DFB968]" />
                  <span>فهرس الدروس ({activeLesson.order} / {lessons.length})</span>
                  <ChevronDown className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={onBackToApp}
                  className="inline-flex items-center gap-1.5 px-3 min-h-[44px] rounded-xl border border-slate-300 text-slate-700 text-xs font-bold whitespace-nowrap"
                >
                  <span>العودة للتطبيق</span>
                  <ArrowLeft className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
                {lessons.map((item) => {
                  const isCurrent = item.id === activeLesson.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => selectLesson(item.id)}
                      className={`shrink-0 inline-flex items-center gap-1.5 px-3 min-h-[40px] rounded-xl text-xs font-bold transition-colors whitespace-nowrap border ${
                        isCurrent
                          ? "bg-[#0B192C] text-white border-[#0B192C] shadow-sm"
                          : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                      }`}
                    >
                      <span
                        className={`w-5 h-5 rounded-md flex items-center justify-center text-[10px] font-extrabold tabular-nums ${
                          isCurrent
                            ? "bg-[#C69C43] text-[#0B192C]"
                            : "bg-slate-100 text-slate-600"
                        }`}
                      >
                        {item.order}
                      </span>
                      <span className="max-w-[140px] truncate">{item.title}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Lesson Card */}
            <article className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
              {/* Header */}
              <div className="p-4 sm:p-8 border-b border-slate-100 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-extrabold text-[#9E7B2F] flex flex-wrap items-center gap-2 tabular-nums">
                    <span>الدرس {String(activeLesson.order).padStart(2, "0")} من {lessons.length}</span>
                    <span>·</span>
                    <span>{activeLesson.category}</span>
                    {activeLesson.isNewOrUpdated && (
                      <>
                        <span>·</span>
                        <span className="text-[#0B192C]">
                          {activeLesson.order >= 13 ? "قسم جديد" : "محدّث بآخر الميزات"}
                        </span>
                      </>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={onBackToApp}
                    className="hidden sm:inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 hover:text-[#0B192C] transition-colors whitespace-nowrap"
                  >
                    <span>العودة إلى التطبيق</span>
                    <ArrowLeft className="w-3.5 h-3.5" />
                  </button>
                </div>

                <h2 className="font-display text-xl sm:text-3xl font-extrabold text-[#0B192C] leading-snug">
                  {activeLesson.title}
                </h2>
                <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                  {activeLesson.summary}
                </p>

                {activeLesson.availabilityNote && (
                  <div className="mt-3 p-3 sm:p-3.5 rounded-xl bg-amber-50/75 border border-amber-200 text-xs sm:text-sm text-amber-950 flex items-start gap-2.5 leading-relaxed">
                    <Info className="w-4 h-4 text-[#9E7B2F] shrink-0 mt-0.5" />
                    <span>{activeLesson.availabilityNote}</span>
                  </div>
                )}
              </div>

              {/* Body Sections */}
              <div className="p-4 sm:p-8 space-y-6 sm:space-y-8">
                {/* 1. Simplified Explanation */}
                <section className="space-y-2.5">
                  <h3 className="font-display text-base sm:text-lg font-extrabold text-[#0B192C] flex items-center gap-2">
                    <Sparkles className="w-5 h-5 text-[#9E7B2F]" />
                    <span>الشرح المبسط</span>
                  </h3>
                  <p className="text-sm sm:text-base text-slate-700 leading-loose">
                    {activeLesson.overview}
                  </p>
                </section>

                {/* 2. Numbered Steps */}
                <section className="space-y-3 sm:space-y-4">
                  <h3 className="font-display text-base sm:text-lg font-extrabold text-[#0B192C] flex items-center gap-2">
                    <CheckCircle2 className="w-5 h-5 text-[#0B192C]" />
                    <span>خطوات التنفيذ المرقمة</span>
                  </h3>

                  <ol className="space-y-3">
                    {activeLesson.steps.map((step, idx) => (
                      <li
                        key={idx}
                        className="p-3.5 sm:p-4 rounded-xl bg-slate-50/80 border border-slate-200/80 flex items-start gap-3"
                      >
                        <span className="w-7 h-7 rounded-lg bg-[#0B192C] text-[#DFB968] font-display font-extrabold text-xs flex items-center justify-center shrink-0 mt-0.5 tabular-nums">
                          {idx + 1}
                        </span>
                        <div className="space-y-1.5 min-w-0 flex-1">
                          <div className="font-display font-bold text-sm sm:text-base text-[#0B192C]">
                            {step.title}
                          </div>
                          <p className="text-xs sm:text-sm text-slate-700 leading-relaxed">
                            {step.detail}
                          </p>
                          {step.uiLabels && step.uiLabels.length > 0 && (
                            <div className="pt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600">
                              <span className="font-semibold text-slate-500">
                                عناصر الواجهة المستخدمة:
                              </span>
                              {step.uiLabels.map((lbl, i) => (
                                <span
                                  key={i}
                                  className="px-2 py-0.5 rounded bg-white border border-slate-200 font-bold text-[#0B192C]"
                                >
                                  {lbl}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </li>
                    ))}
                  </ol>
                </section>

                {/* 3. Real Screenshot / Structural UI & Button Legend */}
                <section className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-display text-lg font-extrabold text-[#0B192C] flex items-center gap-2">
                      <Compass className="w-5 h-5 text-[#9E7B2F]" />
                      <span>معاينة الشاشة وتوضيح الأزرار</span>
                    </h3>
                    {activeLesson.image_url && (
                      <button
                        type="button"
                        onClick={() => setZoomedShotId(activeLesson.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-[#0B192C] hover:text-white text-slate-700 text-xs font-bold transition-colors whitespace-nowrap"
                      >
                        <ZoomIn className="w-4 h-4" />
                        <span>تكبير الصورة</span>
                      </button>
                    )}
                  </div>

                  {activeLesson.image_url ? (
                    <div className="space-y-2">
                      <div
                        onClick={() => setZoomedShotId(activeLesson.id)}
                        className="rounded-2xl border border-slate-200 bg-slate-100/60 p-3 cursor-zoom-in group relative overflow-hidden"
                        title="اضغط لعرض الصورة بأكبر مقاس"
                      >
                        <div className="aspect-[16/9] bg-white rounded-xl border border-slate-200 overflow-hidden">
                          <img
                            src={activeLesson.image_url}
                            alt={activeLesson.title}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-contain"
                          />
                        </div>
                        <div className="mt-2 flex items-center justify-between text-xs text-slate-600 px-1">
                          <span>لقطة شاشة حقيقية من واجهة التطبيق</span>
                          <span className="inline-flex items-center gap-1 font-bold text-[#0B192C]">
                            <ZoomIn className="w-3.5 h-3.5" />
                            اضغط للتكبير
                          </span>
                        </div>
                      </div>
                    </div>
                  ) : activeLesson.fallbackPreviewId ? (
                    <div className="space-y-2">
                      <div className="rounded-2xl border border-slate-200 bg-slate-100/50 p-3 sm:p-4">
                        {renderScreenPreview(activeLesson.fallbackPreviewId)}
                      </div>
                      <p className="text-xs text-slate-500">
                        تخطيط بصري مطابق للشاشة الفعلية في التطبيق، ويمكن لمدير المنصة رفع لقطة شاشة حقيقية مخصصة لهذا الدرس من «إعدادات المدير».
                      </p>
                    </div>
                  ) : (
                    <div className="p-4 rounded-xl bg-slate-50 border border-dashed border-slate-300 text-xs sm:text-sm text-slate-600 flex items-start gap-2.5 leading-relaxed">
                      <Info className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
                      <span>
                        بانتظار رفع لقطة شاشة حقيقية لهذه الشاشة من لوحة «إعدادات المدير ← دليل الاستخدام». يوضح الجدول أدناه أسماء الأزرار ومواقعها الفعلية كما تظهر داخل التطبيق.
                      </span>
                    </div>
                  )}

                  {/* Button Legend */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    {activeLesson.buttonLegend.map((btn, idx) => (
                      <div
                        key={idx}
                        className="p-3.5 rounded-xl bg-white border border-slate-200 space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-display font-bold text-xs sm:text-sm text-[#0B192C]">
                            {btn.label}
                          </span>
                          <span className="text-[11px] font-semibold text-[#9E7B2F]">
                            {btn.location}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 leading-relaxed">
                          {btn.purpose}
                        </p>
                      </div>
                    ))}
                  </div>
                </section>

                {/* 4. Practical Example */}
                <section className="p-5 rounded-2xl bg-[#0B192C]/[0.03] border border-[#0B192C]/15 space-y-2">
                  <h3 className="font-display text-base sm:text-lg font-extrabold text-[#0B192C] flex items-center gap-2">
                    <Lightbulb className="w-5 h-5 text-[#9E7B2F]" />
                    <span>مثال عملي من واقع عمل المكتب</span>
                  </h3>
                  <p className="text-xs sm:text-sm text-slate-700 leading-loose">
                    {activeLesson.practicalExample}
                  </p>
                </section>

                {/* 5. Common Mistakes */}
                <section className="space-y-3">
                  <h3 className="font-display text-lg font-extrabold text-[#0B192C] flex items-center gap-2">
                    <FileWarning className="w-5 h-5 text-rose-600" />
                    <span>الأخطاء الشائعة وكيفية تجنبها</span>
                  </h3>
                  <div className="space-y-2.5">
                    {activeLesson.commonMistakes.map((item, idx) => (
                      <div
                        key={idx}
                        className="p-4 rounded-xl bg-white border border-slate-200 grid grid-cols-1 md:grid-cols-2 gap-3 text-xs sm:text-sm"
                      >
                        <div className="space-y-1">
                          <div className="font-bold text-rose-700">
                            الخطأ الشائع:
                          </div>
                          <p className="text-slate-700 leading-relaxed">
                            {item.mistake}
                          </p>
                        </div>
                        <div className="space-y-1 md:border-r md:border-slate-100 md:pr-4">
                          <div className="font-bold text-emerald-700">
                            كيف تتجنبه:
                          </div>
                          <p className="text-slate-700 leading-relaxed">
                            {item.avoidance}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>

                {/* 6. Video Tutorial Slot */}
                <section className="space-y-3">
                  <h3 className="font-display text-lg font-extrabold text-[#0B192C] flex items-center gap-2">
                    <Video className="w-5 h-5 text-[#9E7B2F]" />
                    <span>الفيديو التعليمي لهذا القسم</span>
                  </h3>

                  {videoInfo ? (
                    <div className="rounded-2xl overflow-hidden border border-slate-200 bg-slate-950">
                      {videoInfo.kind === "iframe" && (
                        <div className="aspect-video w-full">
                          <iframe
                            src={videoInfo.src}
                            title={activeLesson.title}
                            className="w-full h-full"
                            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                            allowFullScreen
                          />
                        </div>
                      )}
                      {videoInfo.kind === "video" && (
                        <video
                          src={videoInfo.src}
                          controls
                          className="w-full max-h-[420px] bg-black"
                        />
                      )}
                      {videoInfo.kind === "link" && (
                        <div className="p-6 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
                          <span className="text-sm text-slate-700 font-semibold">
                            يتوفر فيديو تعليمي خارجي لهذا الدرس
                          </span>
                          <a
                            href={videoInfo.src}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#0B192C] text-white text-xs font-bold hover:bg-[#132642]"
                          >
                            <PlayCircle className="w-4 h-4 text-[#DFB968]" />
                            <span>مشاهدة الفيديو التعليمي</span>
                          </a>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="p-5 rounded-2xl bg-slate-50 border border-dashed border-slate-300 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                      <div className="flex items-start gap-3">
                        <div className="w-10 h-10 rounded-xl bg-white border border-slate-200 flex items-center justify-center shrink-0">
                          <PlayCircle className="w-5 h-5 text-slate-400" />
                        </div>
                        <div className="space-y-0.5">
                          <div className="text-xs sm:text-sm font-bold text-slate-800">
                            مساحة مخصصة لفيديو تعليمي قصير (قريباً)
                          </div>
                          <p className="text-xs text-slate-500">
                            لم يُضف فيديو توضيحي لهذا الدرس بعد، ويمكن لمدير المنصة ربط رابط فيديو YouTube أو MP4 مباشرة من لوحة الإدارة دون إعادة بناء الموقع.
                          </p>
                        </div>
                      </div>
                    </div>
                  )}
                </section>

                {/* Permission Notice when Assistant lacks access */}
                {permissionNotice && (
                  <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-xs sm:text-sm text-rose-800 flex items-start gap-2.5">
                    <HelpCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{permissionNotice}</span>
                  </div>
                )}

                {/* 7. Action & Navigation Footer */}
                <div className="pt-6 border-t border-slate-200 space-y-4">
                  {/* Try Yourself CTA */}
                  <div className="p-4 sm:p-5 rounded-2xl bg-[#0B192C] text-white flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <div className="text-xs font-bold text-[#DFB968]">
                        تطبيق عملي مباشر
                      </div>
                      <div className="font-display font-bold text-sm sm:text-base">
                        {isAuthenticated
                          ? "انتقل مباشرة إلى هذه الشاشة داخل مكتبك لتجربة الخطوات"
                          : "سجّل الدخول أو أنشئ حسابك المجاني لتطبيق هذه الخطوات عملياً"}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleTryLessonAction(activeLesson)}
                      className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#C69C43] hover:bg-[#B58B34] text-[#0B192C] text-xs sm:text-sm font-extrabold transition-colors whitespace-nowrap shrink-0"
                    >
                      <span>{activeLesson.targetButtonLabel}</span>
                      <ArrowLeft className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Lesson Prev / Guide Top / Next / Back to App */}
                  <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center justify-between gap-2.5 sm:gap-3">
                    <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
                      {prevLesson && (
                        <button
                          type="button"
                          onClick={() => selectLesson(prevLesson.id)}
                          className="inline-flex items-center justify-center gap-1.5 px-3.5 min-h-[44px] rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold transition-colors whitespace-nowrap"
                        >
                          <ArrowRight className="w-4 h-4 shrink-0" />
                          <span>الدرس السابق</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handleReturnToGuideTop}
                        className="inline-flex items-center justify-center gap-1.5 px-3.5 min-h-[44px] rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold transition-colors whitespace-nowrap"
                      >
                        <BookOpen className="w-4 h-4 text-[#9E7B2F] shrink-0" />
                        <span>العودة إلى الدليل</span>
                      </button>
                      <button
                        type="button"
                        onClick={onBackToApp}
                        className="col-span-2 sm:col-span-1 inline-flex items-center justify-center gap-1.5 px-3.5 min-h-[44px] rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-[#0B192C] text-xs font-bold transition-colors whitespace-nowrap"
                      >
                        <span>العودة إلى التطبيق</span>
                      </button>
                    </div>

                    {nextLesson && (
                      <button
                        type="button"
                        onClick={() => selectLesson(nextLesson.id)}
                        className="w-full sm:w-auto sm:mr-auto inline-flex items-center justify-between sm:justify-center gap-2 px-4 min-h-[46px] py-2.5 rounded-xl bg-[#0B192C] hover:bg-[#132642] text-white text-xs sm:text-sm font-bold transition-colors text-right whitespace-normal sm:whitespace-nowrap"
                      >
                        <span className="leading-snug">الدرس التالي: {nextLesson.title}</span>
                        <ChevronLeft className="w-4 h-4 text-[#DFB968] shrink-0" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </article>

            {/* Subscription FAQs Section */}
            <section
              ref={faqSectionRef}
              id="subscription-faqs"
              className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden scroll-mt-20"
            >
              <div className="p-4 sm:p-6 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <h2 className="font-display text-lg sm:text-xl font-extrabold text-[#0B192C] flex items-center gap-2">
                    <HelpCircle className="w-5 h-5 text-[#9E7B2F] shrink-0" />
                    <span>الأسئلة الشائعة حول الاشتراكات</span>
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-600">
                    إجابات مباشرة حول الاشتراك الفردي والجماعي، إضافة المساعدين، الانتهاء، وتغيير نوع الباقة.
                  </p>
                </div>
                {isSearching && (
                  <span className="text-xs font-bold text-[#9E7B2F]">
                    نتائج مطابقة: {matchingFaqs.length}
                  </span>
                )}
              </div>

              <div className="divide-y divide-slate-100">
                {(isSearching ? matchingFaqs : GUIDE_SUBSCRIPTION_FAQS).length === 0 ? (
                  <div className="p-5 text-xs sm:text-sm text-slate-500">
                    لا توجد أسئلة شائعة مطابقة لعبارة البحث الحالية.
                  </div>
                ) : (
                  (isSearching ? matchingFaqs : GUIDE_SUBSCRIPTION_FAQS).map((faq) => {
                    const isOpen = openFaqId === faq.id;
                    return (
                      <div key={faq.id} className="bg-white">
                        <button
                          type="button"
                          onClick={() => setOpenFaqId(isOpen ? null : faq.id)}
                          className="w-full text-right px-4 sm:px-6 py-4 flex items-center justify-between gap-3 hover:bg-slate-50 transition-colors"
                          aria-expanded={isOpen}
                        >
                          <span className="font-display font-bold text-sm sm:text-base text-[#0B192C]">
                            {faq.question}
                          </span>
                          <ChevronDown
                            className={`w-4 h-4 text-[#9E7B2F] shrink-0 transition-transform ${
                              isOpen ? "rotate-180" : ""
                            }`}
                          />
                        </button>
                        {isOpen && (
                          <div className="px-4 sm:px-6 pb-4 space-y-2.5 text-xs sm:text-sm text-slate-700 leading-relaxed">
                            <p>{faq.answer}</p>
                            {faq.relatedLessonId && (
                              <button
                                type="button"
                                onClick={() => selectLesson(faq.relatedLessonId!)}
                                className="inline-flex items-center gap-1 text-xs font-bold text-[#9E7B2F] hover:text-[#0B192C] transition-colors"
                              >
                                <span>عرض الدرس المرتبط</span>
                                <ArrowLeft className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </section>
          </main>
        </div>
      </div>

      {/* Fullscreen Lightbox for Uploaded Guide Screenshot */}
      <FullscreenImageLightbox
        items={zoomableItems}
        activeId={zoomedShotId}
        onChangeId={(id) => setZoomedShotId(id)}
        onClose={() => setZoomedShotId(null)}
      />
    </div>
  );
};

export default UserGuidePage;
