import { get_service_supabase_client, get_supabase_client } from "../supabaseClient";
import {
  DEFAULT_USER_GUIDE_LESSONS,
  GuideLesson,
  UserGuideOverrides,
} from "../data/userGuideData";

function getLandingSupabase() {
  return get_service_supabase_client() || get_supabase_client();
}

export interface SubscriptionPackage {
  id: string;
  name: string;
  tagline: string;
  price_label: string;
  billing_note: string;
  highlighted: boolean;
  cta_type: "signup" | "whatsapp";
  cta_label: string;
  features: string[];
}

export interface LandingContactConfig {
  whatsapp_number: string;
  facebook_url: string;
  support_note: string;
}

export interface LandingScreenshot {
  id: string;
  title: string;
  subtitle: string;
  module_label: string;
  image_url: string;
  storage_path: string;
  show_in_hero: boolean;
}

export const LANDING_SCREENSHOTS_BUCKET = "landing_screenshots";
export const USER_GUIDE_OVERRIDES_KEY = "user_guide_overrides";
export const SITE_LOGO_SETTING_KEY = "site_logo";
export const SITE_LOGO_CACHE_KEY = "lawyerAppSiteLogoUrl";
export const SITE_LOGO_EVENT = "site-logo-updated";

export interface SiteLogoConfig {
  image_url: string;
  storage_path: string;
  updated_at?: string;
}

export const DEFAULT_SUBSCRIPTION_PACKAGES: SubscriptionPackage[] = [
  {
    id: "trial",
    name: "التجربة المجانية",
    tagline: "لتقييم المنصة عملياً داخل مكتبك قبل الاشتراك",
    price_label: "مجانية لمدة 45 يوماً",
    billing_note: "تُفعَّل فور إدخال كود التفعيل عند إنشاء الحساب لأول مرة",
    highlighted: false,
    cta_type: "signup",
    cta_label: "ابدأ تجربتك المجانية",
    features: [
      "إدارة الموكلين والقضايا والمراحل القضائية",
      "متابعة الجلسات والتقويم والمواعيد والتنبيهات",
      "المهام الإدارية وملاحظات القضايا والمستندات",
      "العمل دون إنترنت مع المزامنة السحابية",
    ],
  },
  {
    id: "solo-lawyer",
    name: "باقة المحامي المستقل",
    tagline: "مصممة لإدارة أعمال المكتب الفردي بكفاءة يومية",
    price_label: "تواصل معنا لمعرفة الباقات",
    billing_note: "يتم التفعيل والتجديد بالتنسيق المباشر مع الإدارة",
    highlighted: true,
    cta_type: "whatsapp",
    cta_label: "تواصل للاشتراك",
    features: [
      "كافة مزايا إدارة القضايا والجلسات والتقويم",
      "المحاسبة المالية (المقبوضات والمصروفات) والفواتير",
      "أرشفة المستندات ومعاينتها ونسخ احتياطي للبيانات",
      "دعم العمل على الهاتف والكمبيوتر (تطبيق ويب PWA)",
    ],
  },
  {
    id: "law-office-team",
    name: "باقة المكتب والفريق",
    tagline: "للمكاتب التي تضم أكثر من محامٍ ومساعدين بصلاحيات محددة",
    price_label: "قريباً · تواصل معنا",
    billing_note: "خطط مرنة حسب احتياج المكتب وعدد المساعدين",
    highlighted: false,
    cta_type: "whatsapp",
    cta_label: "استفسر عن باقة المكتب",
    features: [
      "ربط حسابات المساعدين بحساب المحامي الرئيسي",
      "تحديد 29 صلاحية وصول ومشاهدة بدقة لكل مساعد",
      "توزيع المهام والمهام الصوتية وسجل نشاطات المكتب",
      "تقارير مالية وإدارية قابلة للطباعة والمشاركة",
    ],
  },
];

export const DEFAULT_LANDING_CONTACT: LandingContactConfig = {
  whatsapp_number: "963958932922",
  facebook_url: "",
  support_note: "الدعم الفني والتفعيل متاح عبر واتساب",
};

export interface LandingDynamicConfig {
  packages: SubscriptionPackage[];
  contact: LandingContactConfig;
  screenshots: LandingScreenshot[];
}

export async function fetchLandingConfig(): Promise<LandingDynamicConfig> {
  const fallback: LandingDynamicConfig = {
    packages: DEFAULT_SUBSCRIPTION_PACKAGES,
    contact: DEFAULT_LANDING_CONTACT,
    screenshots: [],
  };

  try {
    const supabase = getLandingSupabase();
    if (!supabase) return fallback;

    const { data, error } = await supabase
      .from("system_settings")
      .select("key, value")
      .in("key", ["subscription_packages", "landing_contact", "landing_screenshots"]);

    if (error || !data) return fallback;

    let packages = DEFAULT_SUBSCRIPTION_PACKAGES;
    let contact = DEFAULT_LANDING_CONTACT;
    let screenshots: LandingScreenshot[] = [];

    for (const row of data) {
      if (row.key === "subscription_packages" && row.value) {
        try {
          const parsed = JSON.parse(row.value);
          if (Array.isArray(parsed) && parsed.length > 0) {
            packages = parsed;
          }
        } catch {
          // Keep default packages if JSON is invalid
        }
      }
      if (row.key === "landing_contact" && row.value) {
        try {
          const parsed = JSON.parse(row.value);
          if (parsed && typeof parsed === "object") {
            contact = {
              whatsapp_number:
                typeof parsed.whatsapp_number === "string" && parsed.whatsapp_number.trim()
                  ? parsed.whatsapp_number.trim()
                  : DEFAULT_LANDING_CONTACT.whatsapp_number,
              facebook_url:
                typeof parsed.facebook_url === "string" ? parsed.facebook_url.trim() : "",
              support_note:
                typeof parsed.support_note === "string" && parsed.support_note.trim()
                  ? parsed.support_note.trim()
                  : DEFAULT_LANDING_CONTACT.support_note,
            };
          }
        } catch {
          // Keep default contact if JSON is invalid
        }
      }
      if (row.key === "landing_screenshots" && row.value) {
        try {
          const parsed = JSON.parse(row.value);
          if (Array.isArray(parsed)) {
            screenshots = parsed.filter(
              (item) => item && typeof item.image_url === "string" && item.image_url.trim(),
            );
          }
        } catch {
          // Keep empty array if JSON is invalid
        }
      }
    }

    return { packages, contact, screenshots };
  } catch {
    return fallback;
  }
}

export async function saveLandingConfig(
  packages: SubscriptionPackage[],
  contact: LandingContactConfig,
  screenshots?: LandingScreenshot[],
): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = getLandingSupabase();
    if (!supabase) return { success: false, error: "تعذر الاتصال بقاعدة البيانات" };

    const now = new Date().toISOString();
    const rows = [
      {
        key: "subscription_packages",
        value: JSON.stringify(packages),
        updated_at: now,
      },
      {
        key: "landing_contact",
        value: JSON.stringify(contact),
        updated_at: now,
      },
    ];

    if (screenshots !== undefined) {
      rows.push({
        key: "landing_screenshots",
        value: JSON.stringify(screenshots),
        updated_at: now,
      });
    }

    const { error } = await supabase
      .from("system_settings")
      .upsert(rows, { onConflict: "key" });

    if (error) return { success: false, error: error.message };
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || "خطأ غير متوقع" };
  }
}

export async function fetchUserGuideLessons(): Promise<{
  lessons: GuideLesson[];
  overrides: UserGuideOverrides;
}> {
  const defaultOverrides: UserGuideOverrides = {};
  try {
    const supabase = getLandingSupabase();
    if (!supabase) {
      return { lessons: DEFAULT_USER_GUIDE_LESSONS, overrides: defaultOverrides };
    }

    const { data, error } = await supabase
      .from("system_settings")
      .select("key, value")
      .in("key", [USER_GUIDE_OVERRIDES_KEY]);

    if (error || !data || data.length === 0) {
      return { lessons: DEFAULT_USER_GUIDE_LESSONS, overrides: defaultOverrides };
    }

    let overrides: UserGuideOverrides = {};
    const row = data.find((r) => r.key === USER_GUIDE_OVERRIDES_KEY);
    if (row?.value) {
      try {
        const parsed = JSON.parse(row.value);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          overrides = parsed;
        }
      } catch {
        overrides = {};
      }
    }

    const mergedLessons = DEFAULT_USER_GUIDE_LESSONS.map((lesson) => {
      const ov = overrides[lesson.id];
      if (!ov) return lesson;
      return {
        ...lesson,
        summary: ov.summary?.trim() ? ov.summary.trim() : lesson.summary,
        overview: ov.overview?.trim() ? ov.overview.trim() : lesson.overview,
        practicalExample: ov.practicalExample?.trim()
          ? ov.practicalExample.trim()
          : lesson.practicalExample,
        image_url: ov.image_url?.trim() ? ov.image_url.trim() : lesson.image_url,
        storage_path: ov.storage_path?.trim()
          ? ov.storage_path.trim()
          : lesson.storage_path,
        video_url: ov.video_url?.trim() ? ov.video_url.trim() : lesson.video_url,
        needsRealScreenshot: ov.image_url?.trim()
          ? false
          : lesson.needsRealScreenshot,
      };
    });

    return { lessons: mergedLessons, overrides };
  } catch {
    return { lessons: DEFAULT_USER_GUIDE_LESSONS, overrides: defaultOverrides };
  }
}

export async function saveUserGuideOverrides(
  overrides: UserGuideOverrides,
): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = getLandingSupabase();
    if (!supabase) return { success: false, error: "تعذر الاتصال بقاعدة البيانات" };

    const { error } = await supabase.from("system_settings").upsert(
      [
        {
          key: USER_GUIDE_OVERRIDES_KEY,
          value: JSON.stringify(overrides),
          updated_at: new Date().toISOString(),
        },
      ],
      { onConflict: "key" },
    );

    if (error) return { success: false, error: error.message };
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || "خطأ غير متوقع" };
  }
}

export async function ensureLandingScreenshotsBucket() {
  const supabase = getLandingSupabase();
  if (!supabase) throw new Error("تعذر الاتصال بقاعدة البيانات");

  const { data: buckets, error: listError } = await supabase.storage.listBuckets();
  if (listError) {
    console.warn("listBuckets note:", listError.message);
  }

  const exists = buckets?.some(
    (b) => b.name === LANDING_SCREENSHOTS_BUCKET || b.id === LANDING_SCREENSHOTS_BUCKET,
  );

  if (!exists) {
    const { error: createError } = await supabase.storage.createBucket(
      LANDING_SCREENSHOTS_BUCKET,
      {
        public: true,
        fileSizeLimit: 8 * 1024 * 1024, // 8 MB
        allowedMimeTypes: ["image/jpeg", "image/png", "image/webp", "image/gif"],
      },
    );
    if (createError && !createError.message.toLowerCase().includes("already exists")) {
      throw createError;
    }
  }
  return supabase;
}

export async function uploadLandingScreenshot(
  file: File,
): Promise<{ image_url: string; storage_path: string }> {
  if (!file.type.startsWith("image/")) {
    throw new Error("يرجى اختيار ملف صورة صالح (PNG, JPG, WebP).");
  }
  if (file.size > 8 * 1024 * 1024) {
    throw new Error("حجم الصورة يتجاوز الحد المسموح (8 ميغابايت).");
  }

  const supabase = await ensureLandingScreenshotsBucket();
  const extMatch = file.name.split(".").pop()?.toLowerCase() || "png";
  const safeExt = ["jpg", "jpeg", "png", "webp", "gif"].includes(extMatch)
    ? extMatch
    : "png";
  const storagePath = `screens/app-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${safeExt}`;

  const { error: uploadError } = await supabase.storage
    .from(LANDING_SCREENSHOTS_BUCKET)
    .upload(storagePath, file, {
      contentType: file.type,
      cacheControl: "3600",
      upsert: false,
    });

  if (uploadError) {
    throw new Error(uploadError.message || "فشل رفع الصورة إلى التخزين السحابي");
  }

  const { data: urlData } = supabase.storage
    .from(LANDING_SCREENSHOTS_BUCKET)
    .getPublicUrl(storagePath);

  if (!urlData?.publicUrl) {
    throw new Error("تعذر الحصول على رابط الصورة المرفوعة");
  }

  return {
    image_url: urlData.publicUrl,
    storage_path: storagePath,
  };
}

export async function deleteLandingScreenshotFile(storagePath: string): Promise<void> {
  if (!storagePath) return;
  try {
    const supabase = getLandingSupabase();
    if (!supabase) return;
    await supabase.storage.from(LANDING_SCREENSHOTS_BUCKET).remove([storagePath]);
  } catch (e) {
    console.warn("Could not delete screenshot file from storage:", e);
  }
}

export function getCachedSiteLogoUrl(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const val = window.localStorage.getItem(SITE_LOGO_CACHE_KEY);
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

export function applySiteLogoToDocument(url: string | null): void {
  if (typeof window === "undefined") return;
  const cleanUrl = url && url.trim() ? url.trim() : null;
  try {
    if (cleanUrl) {
      window.localStorage.setItem(SITE_LOGO_CACHE_KEY, cleanUrl);
    } else {
      window.localStorage.removeItem(SITE_LOGO_CACHE_KEY);
    }
  } catch {
    // ignore storage errors
  }

  try {
    const iconSelectors = ['link[rel="icon"]', 'link[rel="shortcut icon"]'];
    iconSelectors.forEach((selector) => {
      const link = document.querySelector(selector) as HTMLLinkElement | null;
      if (link) {
        link.href = cleanUrl || "/logo.jpg";
      }
    });
    const touchIcon = document.querySelector(
      'link[rel="apple-touch-icon"]',
    ) as HTMLLinkElement | null;
    if (touchIcon) {
      touchIcon.href = cleanUrl || "/icon-192.jpg";
    }
  } catch {
    // ignore DOM update errors
  }

  try {
    window.dispatchEvent(
      new CustomEvent(SITE_LOGO_EVENT, { detail: { url: cleanUrl } }),
    );
  } catch {
    // ignore event errors
  }
}

export async function fetchSiteLogo(): Promise<SiteLogoConfig | null> {
  try {
    const supabase = getLandingSupabase();
    if (!supabase) return null;

    const { data, error } = await supabase
      .from("system_settings")
      .select("key, value")
      .eq("key", SITE_LOGO_SETTING_KEY)
      .maybeSingle();

    if (error) {
      return null;
    }

    if (!data?.value) {
      applySiteLogoToDocument(null);
      return null;
    }

    const parsed = JSON.parse(data.value);
    if (parsed && typeof parsed.image_url === "string" && parsed.image_url.trim()) {
      const config: SiteLogoConfig = {
        image_url: parsed.image_url.trim(),
        storage_path:
          typeof parsed.storage_path === "string" ? parsed.storage_path.trim() : "",
        updated_at: typeof parsed.updated_at === "string" ? parsed.updated_at : undefined,
      };
      applySiteLogoToDocument(config.image_url);
      return config;
    }

    applySiteLogoToDocument(null);
    return null;
  } catch {
    return null;
  }
}

export async function uploadSiteLogo(
  file: File,
): Promise<{ image_url: string; storage_path: string }> {
  const allowedTypes = ["image/jpeg", "image/png", "image/webp", "image/gif"];
  if (!file.type.startsWith("image/") || !allowedTypes.includes(file.type.toLowerCase())) {
    throw new Error("يرجى اختيار ملف صورة صالح بصيغة PNG أو JPG أو WebP أو GIF.");
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error("حجم الشعار يتجاوز الحد المسموح (5 ميغابايت).");
  }

  const supabase = await ensureLandingScreenshotsBucket();
  const extMatch = file.name.split(".").pop()?.toLowerCase() || "png";
  const safeExt = ["jpg", "jpeg", "png", "webp", "gif"].includes(extMatch)
    ? extMatch
    : "png";
  const storagePath = `branding/site-logo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${safeExt}`;

  const { error: uploadError } = await supabase.storage
    .from(LANDING_SCREENSHOTS_BUCKET)
    .upload(storagePath, file, {
      contentType: file.type,
      cacheControl: "3600",
      upsert: false,
    });

  if (uploadError) {
    throw new Error(uploadError.message || "فشل رفع الشعار إلى التخزين السحابي");
  }

  const { data: urlData } = supabase.storage
    .from(LANDING_SCREENSHOTS_BUCKET)
    .getPublicUrl(storagePath);

  if (!urlData?.publicUrl) {
    throw new Error("تعذر الحصول على رابط الشعار المرفوع");
  }

  return {
    image_url: urlData.publicUrl,
    storage_path: storagePath,
  };
}

export async function saveSiteLogo(
  config: SiteLogoConfig | null,
): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = getLandingSupabase();
    if (!supabase) return { success: false, error: "تعذر الاتصال بقاعدة البيانات" };

    const now = new Date().toISOString();
    const payload = config ? { ...config, updated_at: now } : null;

    const { error } = await supabase.from("system_settings").upsert(
      [
        {
          key: SITE_LOGO_SETTING_KEY,
          value: payload ? JSON.stringify(payload) : "",
          updated_at: now,
        },
      ],
      { onConflict: "key" },
    );

    if (error) return { success: false, error: error.message };
    applySiteLogoToDocument(config?.image_url || null);
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || "خطأ غير متوقع" };
  }
}

export async function resetSiteLogo(
  previousStoragePath?: string,
): Promise<{ success: boolean; error?: string }> {
  const result = await saveSiteLogo(null);
  if (result.success && previousStoragePath) {
    await deleteLandingScreenshotFile(previousStoragePath);
  }
  return result;
}
