import * as React from "react";
import { useState, useEffect } from "react";
import { FolderOpenIcon } from "./icons";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

interface PWAInstallButtonProps {
  className?: string;
  label?: string;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  className,
  label = "تثبيت التطبيق على الجهاز",
}) => {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);
  const [showGuideMode, setShowGuideMode] = useState<"ios" | "generic" | null>(null);

  useEffect(() => {
    const isStandalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const userAgent = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(userAgent));

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
      setShowGuideMode(null);
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    window.addEventListener("appinstalled", handleAppInstalled);

    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
      window.removeEventListener("appinstalled", handleAppInstalled);
    };
  }, []);

  const handleInstallClick = async () => {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === "accepted") {
        setIsInstalled(true);
        setDeferredPrompt(null);
      }
    } else if (isIOS) {
      setShowGuideMode("ios");
    } else {
      setShowGuideMode("generic");
    }
  };

  if (isInstalled) {
    return null;
  }

  return (
    <>
      <button
        type="button"
        onClick={handleInstallClick}
        className={
          className ||
          "inline-flex items-center justify-center gap-2 bg-[#0B192C] hover:bg-[#132642] text-white px-4 py-2 rounded-lg text-xs font-bold shadow-sm transition-colors no-print"
        }
        title="تثبيت التطبيق على الشاشة الرئيسية للجوال أو سطح المكتب للعمل دون إنترنت"
      >
        <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
        </svg>
        <span>{label}</span>
      </button>

      {showGuideMode && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 no-print"
          dir="rtl"
          onClick={() => setShowGuideMode(null)}
        >
          <div
            className="w-full max-w-sm rounded-xl bg-white p-6 shadow-xl text-right"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-lg font-bold text-gray-900 mb-2">
              {showGuideMode === "ios"
                ? "تثبيت التطبيق على آيفون / آيباد"
                : "تثبيت التطبيق على الجهاز"}
            </h3>
            {showGuideMode === "ios" ? (
              <p className="mt-2 text-sm text-gray-600 leading-relaxed">
                1. اضغط على زر <strong>مشاركة (Share)</strong> في شريط متصفح سفاري.
                <br />
                2. انزل لأسفل القائمة واختر{" "}
                <strong>إضافة إلى الشاشة الرئيسية (Add to Home Screen)</strong>.
                <br />
                3. بعد التثبيت سيفتح التطبيق مباشرة حتى دون إنترنت.
              </p>
            ) : (
              <p className="mt-2 text-sm text-gray-600 leading-relaxed">
                1. افتح قائمة المتصفح (النقاط الثلاث أعلى الشاشة أو أيقونة التثبيت في شريط العنوان).
                <br />
                2. اختر <strong>تثبيت التطبيق (Install App)</strong> أو{" "}
                <strong>إضافة إلى الشاشة الرئيسية (Add to Home screen)</strong>.
                <br />
                3. بعد التثبيت يمكنك فتح التطبيق والعمل على نسختك المحلية دون اتصال.
              </p>
            )}
            <button
              type="button"
              onClick={() => setShowGuideMode(null)}
              className="mt-6 w-full rounded-lg bg-[#0B192C] py-2.5 text-sm font-bold text-white hover:bg-[#132642] transition-colors"
            >
              حسناً، فهمت
            </button>
          </div>
        </div>
      )}
    </>
  );
};
