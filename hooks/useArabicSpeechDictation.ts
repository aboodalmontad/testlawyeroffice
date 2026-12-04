import * as React from "react";
import { formatArabicDictationText } from "../utils/arabicTaskSpeechParser";

export type SpeechDictationStatus =
  | "idle"
  | "listening"
  | "error"
  | "unsupported";

export type SpeechDictationErrorCode =
  | "unsupported"
  | "permission-denied"
  | "no-microphone"
  | "no-speech"
  | "network"
  | "unknown";

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike extends Event {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike extends Event {
  error: string;
  message?: string;
}

interface SpeechRecognitionLike extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onstart: ((this: SpeechRecognitionLike, ev: Event) => any) | null;
  onresult:
    | ((this: SpeechRecognitionLike, ev: SpeechRecognitionEventLike) => any)
    | null;
  onerror:
    | ((
        this: SpeechRecognitionLike,
        ev: SpeechRecognitionErrorEventLike,
      ) => any)
    | null;
  onend: ((this: SpeechRecognitionLike, ev: Event) => any) | null;
}

const ARABIC_LOCALE_FALLBACKS = ["ar-SY", "ar-SA", "ar"] as const;

export function getSpeechRecognitionConstructor():
  | (new () => SpeechRecognitionLike)
  | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

export function getArabicLocaleDisplayName(locale: string): string {
  if (locale === "ar-SY") return "العربية (سورية)";
  if (locale === "ar-SA") return "العربية";
  return "العربية";
}

interface UseArabicSpeechDictationOptions {
  onTranscriptUpdate?: (fullText: string, isFinalChunk: boolean) => void;
  onComplete?: (finalText: string) => void;
  onCancel?: () => void;
}

export function useArabicSpeechDictation(
  options: UseArabicSpeechDictationOptions = {},
) {
  const isSupported = React.useMemo(
    () => getSpeechRecognitionConstructor() !== null,
    [],
  );

  const [status, setStatus] = React.useState<SpeechDictationStatus>(
    isSupported ? "idle" : "unsupported",
  );
  const [activeLocale, setActiveLocale] = React.useState<string>("ar-SY");
  const [interimText, setInterimText] = React.useState<string>("");
  const [finalText, setFinalText] = React.useState<string>("");
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [errorCode, setErrorCode] =
    React.useState<SpeechDictationErrorCode | null>(null);

  const recognitionRef = React.useRef<SpeechRecognitionLike | null>(null);
  const finalSegmentsRef = React.useRef<Map<number, string>>(new Map());
  const latestInterimRef = React.useRef<string>("");
  const isCancellingRef = React.useRef<boolean>(false);
  const isManualStopRef = React.useRef<boolean>(false);
  const localeIndexRef = React.useRef<number>(0);
  const callbacksRef = React.useRef(options);
  callbacksRef.current = options;

  const disposeRecognition = React.useCallback(() => {
    const rec = recognitionRef.current;
    if (rec) {
      rec.onstart = null;
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.abort();
      } catch {
        // Ignore abort errors on already-ended instances
      }
      recognitionRef.current = null;
    }
    finalSegmentsRef.current.clear();
    latestInterimRef.current = "";
  }, []);

  React.useEffect(() => {
    return () => {
      disposeRecognition();
    };
  }, [disposeRecognition]);

  const buildCombinedTranscript = React.useCallback(() => {
    const orderedFinal = Array.from(finalSegmentsRef.current.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([, txt]) => txt)
      .filter(Boolean)
      .join(" ");
    const combined = [orderedFinal, latestInterimRef.current]
      .filter(Boolean)
      .join(" ");
    return formatArabicDictationText(combined);
  }, []);

  const launchRecognition = React.useCallback(
    (localeIdx: number) => {
      const Ctor = getSpeechRecognitionConstructor();
      if (!Ctor) {
        setStatus("unsupported");
        setErrorCode("unsupported");
        setErrorMessage(
          "المتصفح أو الجهاز الحالي لا يدعم ميزة التعرف على الكلام (Web Speech API). يمكنك المتابعة بكتابة المهمة يدوياً.",
        );
        return;
      }

      disposeRecognition();
      isCancellingRef.current = false;
      isManualStopRef.current = false;
      localeIndexRef.current = localeIdx;

      const locale =
        ARABIC_LOCALE_FALLBACKS[localeIdx] ||
        ARABIC_LOCALE_FALLBACKS[ARABIC_LOCALE_FALLBACKS.length - 1];
      setActiveLocale(locale);
      setErrorMessage(null);
      setErrorCode(null);
      setInterimText("");
      setFinalText("");

      try {
        const recognition = new Ctor();
        recognition.lang = locale;
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.maxAlternatives = 1;

        recognition.onstart = () => {
          setStatus("listening");
        };

        recognition.onresult = (event: SpeechRecognitionEventLike) => {
          if (isCancellingRef.current) return;

          let interimAcc = "";
          for (let i = event.resultIndex; i < event.results.length; i++) {
            const result = event.results[i];
            const segment = result?.[0]?.transcript?.trim() || "";
            if (!segment) continue;

            if (result.isFinal) {
              finalSegmentsRef.current.set(i, segment);
            } else {
              interimAcc = interimAcc ? `${interimAcc} ${segment}` : segment;
            }
          }

          latestInterimRef.current = interimAcc;
          const full = buildCombinedTranscript();
          setInterimText(interimAcc);
          setFinalText(full);
          callbacksRef.current.onTranscriptUpdate?.(full, interimAcc === "");
        };

        recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
          if (isCancellingRef.current) return;

          const err = event?.error || "unknown";

          if (
            err === "language-not-supported" &&
            localeIndexRef.current + 1 < ARABIC_LOCALE_FALLBACKS.length
          ) {
            const nextIdx = localeIndexRef.current + 1;
            launchRecognition(nextIdx);
            return;
          }

          if (err === "aborted") {
            return;
          }

          let code: SpeechDictationErrorCode = "unknown";
          let msg =
            "حدث خطأ غير متوقع أثناء الاستماع الصوتي. يمكنك المحاولة مرة أخرى أو المتابعة بالكتابة اليدوية.";

          if (err === "not-allowed" || err === "service-not-allowed") {
            code = "permission-denied";
            msg =
              "تم رفض صلاحية الميكروفون. يرجى السماح بالوصول إلى الميكروفون من إعدادات المتصفح أو إكمال كتابة المهمة يدوياً.";
          } else if (err === "audio-capture") {
            code = "no-microphone";
            msg =
              "لم يتم العثور على ميكروفون متصل بهذا الجهاز. يمكنك المتابعة بإدخال المهمة يدوياً.";
          } else if (err === "no-speech") {
            code = "no-speech";
            msg =
              "لم يتم التقاط أي كلام. يرجى التحدث بوضوح قرب الميكروفون ثم المحاولة مرة أخرى، أو الكتابة يدوياً.";
          } else if (err === "network") {
            code = "network";
            msg =
              "تعذّر الاتصال بخدمة التعرف على الكلام في المتصفح. تحقق من الاتصال أو أكمل الإدخال يدوياً.";
          }

          setErrorCode(code);
          setErrorMessage(msg);
          setStatus("error");
          disposeRecognition();
        };

        recognition.onend = () => {
          const finalCaptured = buildCombinedTranscript();
          const wasCancelled = isCancellingRef.current;

          recognitionRef.current = null;
          finalSegmentsRef.current.clear();
          latestInterimRef.current = "";
          setInterimText("");

          if (wasCancelled) {
            setStatus("idle");
            setFinalText("");
            callbacksRef.current.onCancel?.();
            return;
          }

          setStatus((prev) => (prev === "error" ? "error" : "idle"));

          if (finalCaptured) {
            setFinalText(finalCaptured);
            callbacksRef.current.onComplete?.(finalCaptured);
          } else if (isManualStopRef.current) {
            setErrorCode("no-speech");
            setErrorMessage(
              "لم يتم التقاط نص صوتي واضح. يمكنك إعادة المحاولة أو إدخال المهمة يدوياً.",
            );
            setStatus("error");
          }
        };

        recognitionRef.current = recognition;
        setStatus("listening");
        recognition.start();
      } catch (err: any) {
        disposeRecognition();
        setStatus("error");
        setErrorCode("unknown");
        setErrorMessage(
          err?.message ||
            "تعذّر تشغيل الإملاء الصوتي. يمكنك المتابعة بكتابة المهمة يدوياً.",
        );
      }
    },
    [buildCombinedTranscript, disposeRecognition],
  );

  const startListening = React.useCallback(() => {
    launchRecognition(0);
  }, [launchRecognition]);

  const stopListening = React.useCallback(() => {
    isManualStopRef.current = true;
    const rec = recognitionRef.current;
    if (rec) {
      try {
        rec.stop();
      } catch {
        const finalCaptured = buildCombinedTranscript();
        disposeRecognition();
        setStatus("idle");
        if (finalCaptured) {
          setFinalText(finalCaptured);
          callbacksRef.current.onComplete?.(finalCaptured);
        }
      }
    } else {
      setStatus("idle");
    }
  }, [buildCombinedTranscript, disposeRecognition]);

  const cancelListening = React.useCallback(() => {
    isCancellingRef.current = true;
    disposeRecognition();
    setInterimText("");
    setFinalText("");
    setErrorMessage(null);
    setErrorCode(null);
    setStatus(isSupported ? "idle" : "unsupported");
    callbacksRef.current.onCancel?.();
  }, [disposeRecognition, isSupported]);

  const resetDictation = React.useCallback(() => {
    isCancellingRef.current = false;
    isManualStopRef.current = false;
    disposeRecognition();
    setInterimText("");
    setFinalText("");
    setErrorMessage(null);
    setErrorCode(null);
    setStatus(isSupported ? "idle" : "unsupported");
  }, [disposeRecognition, isSupported]);

  return {
    isSupported,
    status,
    activeLocale,
    localeLabel: getArabicLocaleDisplayName(activeLocale),
    interimText,
    finalText,
    errorMessage,
    errorCode,
    startListening,
    stopListening,
    cancelListening,
    resetDictation,
  };
}
