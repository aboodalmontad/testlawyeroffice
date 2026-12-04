import { to_input_date_string } from "./dateUtils";

export interface ParsedVoiceTask {
  rawTranscript: string;
  normalizedTranscript: string;
  title: string;
  details: string;
  dueDate: string | null;
  dueTime: string | null;
  dueTimeDisplay: string | null;
  matchedDatePhrase?: string;
  matchedTimePhrase?: string;
}

const ARABIC_INDIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";

/**
 * Converts Arabic-Indic digits (٠-٩) to ASCII digits (0-9) for internal date/time analysis only.
 * Never mutates user-visible person names or case numbers.
 */
export function toAsciiDigits(text: string): string {
  return text.replace(/[٠-٩]/g, (d) => String(ARABIC_INDIC_DIGITS.indexOf(d)));
}

/**
 * Normalizes spacing and Arabic punctuation cleanly in RTL while preserving all spoken words,
 * person/client names, and case numbers verbatim.
 */
export function formatArabicDictationText(raw: string): string {
  if (!raw) return "";
  return raw
    .replace(/\s+/g, " ")
    .replace(/\s+([،.؛:!؟])/g, "$1")
    .replace(/([،؛:!؟])(?=[^\s\d])/g, "$1 ")
    .replace(/\s+/g, " ")
    .trim();
}

export function formatTimeArabicLabel(time24: string | null | undefined): string {
  if (!time24 || !/^\d{2}:\d{2}$/.test(time24)) return "";
  const [hStr, mStr] = time24.split(":");
  const h = parseInt(hStr, 10);
  const m = parseInt(mStr, 10);
  if (isNaN(h) || isNaN(m)) return "";
  let period = "صباحاً";
  if (h === 12) period = "ظهراً";
  else if (h > 12 && h < 17) period = "عصراً";
  else if (h >= 17) period = "مساءً";
  else if (h === 0) period = "ليلاً";
  const displayHour = h % 12 || 12;
  return `${displayHour}:${String(m).padStart(2, "0")} ${period}`;
}

interface MatchResult<T> {
  value: T;
  matchedPhrase: string;
  start: number;
  end: number;
}

const MONTH_MAP: Array<{ names: string[]; month: number }> = [
  { names: ["كانون الثاني", "يناير"], month: 1 },
  { names: ["شباط", "فبراير"], month: 2 },
  { names: ["آذار", "اذار", "مارس"], month: 3 },
  { names: ["نيسان", "أبريل", "ابريل"], month: 4 },
  { names: ["أيار", "ايار", "مايو"], month: 5 },
  { names: ["حزيران", "يونيو"], month: 6 },
  { names: ["تموز", "يوليو"], month: 7 },
  { names: ["آب", "اب", "أغسطس", "اغسطس"], month: 8 },
  { names: ["أيلول", "ايلول", "سبتمبر"], month: 9 },
  { names: ["تشرين الأول", "تشرين الاول", "أكتوبر", "اكتوبر"], month: 10 },
  { names: ["تشرين الثاني", "نوفمبر"], month: 11 },
  { names: ["كانون الأول", "كانون الاول", "ديسمبر"], month: 12 },
];

const WEEKDAY_MAP: Array<{ names: string[]; dayIndex: number }> = [
  { names: ["الأحد", "الاحد"], dayIndex: 0 },
  { names: ["الاثنين", "الإثنين"], dayIndex: 1 },
  { names: ["الثلاثاء", "الثلاثا"], dayIndex: 2 },
  { names: ["الأربعاء", "الاربعاء", "الاربعا"], dayIndex: 3 },
  { names: ["الخميس"], dayIndex: 4 },
  { names: ["الجمعة", "الجمعه"], dayIndex: 5 },
  { names: ["السبت"], dayIndex: 6 },
];

const COUNT_WORDS: Record<string, number> = {
  يومين: 2,
  ثلاث: 3,
  ثلاثة: 3,
  تلات: 3,
  أربع: 4,
  اربع: 4,
  أربعة: 4,
  اربعة: 4,
  خمس: 5,
  خمسة: 5,
  ست: 6,
  ستة: 6,
  سبع: 7,
  سبعة: 7,
  عشرة: 10,
  عشر: 10,
};

function addDays(base: Date, days: number): Date {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  d.setDate(d.getDate() + days);
  return d;
}

function addMonths(base: Date, months: number): Date {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  d.setMonth(d.getMonth() + months);
  return d;
}

function isValidYMD(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(year, month - 1, day);
  return (
    d.getFullYear() === year &&
    d.getMonth() === month - 1 &&
    d.getDate() === day
  );
}

function extractArabicDate(
  asciiText: string,
  referenceDate: Date,
): MatchResult<string> | null {
  // 1. Explicit YYYY-MM-DD
  const isoMatch = asciiText.match(
    /(?:^|\s)(?:في\s+|بتاريخ\s+|يوم\s+)?(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?=\s|$|[،.؛])/,
  );
  if (isoMatch && isoMatch.index !== undefined) {
    const year = parseInt(isoMatch[1], 10);
    const month = parseInt(isoMatch[2], 10);
    const day = parseInt(isoMatch[3], 10);
    if (isValidYMD(year, month, day)) {
      const start = isoMatch.index + (isoMatch[0].startsWith(" ") ? 1 : 0);
      const end = isoMatch.index + isoMatch[0].length;
      return {
        value: to_input_date_string(new Date(year, month - 1, day)),
        matchedPhrase: asciiText.slice(start, end),
        start,
        end,
      };
    }
  }

  // 2. Explicit DD/MM/YYYY or DD/MM
  const dmyMatch = asciiText.match(
    /(?:^|\s)(?:في\s+|بتاريخ\s+|يوم\s+)?(\d{1,2})[-/](\d{1,2})(?:[-/](\d{2,4}))?(?=\s|$|[،.؛])/,
  );
  if (dmyMatch && dmyMatch.index !== undefined) {
    const day = parseInt(dmyMatch[1], 10);
    const month = parseInt(dmyMatch[2], 10);
    let year = referenceDate.getFullYear();
    if (dmyMatch[3]) {
      const parsedY = parseInt(dmyMatch[3], 10);
      year = parsedY < 100 ? 2000 + parsedY : parsedY;
    }
    if (isValidYMD(year, month, day)) {
      const start = dmyMatch.index + (dmyMatch[0].startsWith(" ") ? 1 : 0);
      const end = dmyMatch.index + dmyMatch[0].length;
      return {
        value: to_input_date_string(new Date(year, month - 1, day)),
        matchedPhrase: asciiText.slice(start, end),
        start,
        end,
      };
    }
  }

  // 3. Named month e.g. "15 كانون الأول" or "في 3 شباط 2027"
  const allMonthNames = MONTH_MAP.flatMap((m) => m.names).sort(
    (a, b) => b.length - a.length,
  );
  const monthRegex = new RegExp(
    `(?:^|\\s)(?:في\\s+|بتاريخ\\s+|يوم\\s+)?(\\d{1,2})\\s+(?:من\\s+)?(${allMonthNames.join("|")})(?:\\s+(\\d{4}))?(?=\\s|$|[،.؛])`,
  );
  const namedMonthMatch = asciiText.match(monthRegex);
  if (namedMonthMatch && namedMonthMatch.index !== undefined) {
    const day = parseInt(namedMonthMatch[1], 10);
    const monthName = namedMonthMatch[2];
    const monthEntry = MONTH_MAP.find((m) => m.names.includes(monthName));
    const year = namedMonthMatch[3]
      ? parseInt(namedMonthMatch[3], 10)
      : referenceDate.getFullYear();
    if (monthEntry && isValidYMD(year, monthEntry.month, day)) {
      const start =
        namedMonthMatch.index + (namedMonthMatch[0].startsWith(" ") ? 1 : 0);
      const end = namedMonthMatch.index + namedMonthMatch[0].length;
      return {
        value: to_input_date_string(new Date(year, monthEntry.month - 1, day)),
        matchedPhrase: asciiText.slice(start, end),
        start,
        end,
      };
    }
  }

  // 4. Relative day after tomorrow ("بعد غد" / "بعد بكرا" / "بعد بكرة") — check before "غداً"
  const afterTomorrowMatch = asciiText.match(
    /(?:^|\s)(?:في\s+|يوم\s+)?بعد\s+(?:غدٍ|غداً|غدا|غد|بكرا|بكرة|بكره)(?=\s|$|[،.؛])/,
  );
  if (afterTomorrowMatch && afterTomorrowMatch.index !== undefined) {
    const start =
      afterTomorrowMatch.index + (afterTomorrowMatch[0].startsWith(" ") ? 1 : 0);
    const end = afterTomorrowMatch.index + afterTomorrowMatch[0].length;
    return {
      value: to_input_date_string(addDays(referenceDate, 2)),
      matchedPhrase: asciiText.slice(start, end),
      start,
      end,
    };
  }

  // 5. Relative "بعد يومين" / "بعد N أيام" / "بعد أسبوع" / "الأسبوع القادم" / "بعد شهر"
  const afterTwoDays = asciiText.match(/(?:^|\s)بعد\s+يومين(?=\s|$|[،.؛])/);
  if (afterTwoDays && afterTwoDays.index !== undefined) {
    const start = afterTwoDays.index + (afterTwoDays[0].startsWith(" ") ? 1 : 0);
    const end = afterTwoDays.index + afterTwoDays[0].length;
    return {
      value: to_input_date_string(addDays(referenceDate, 2)),
      matchedPhrase: asciiText.slice(start, end),
      start,
      end,
    };
  }

  const afterNDays = asciiText.match(
    /(?:^|\s)بعد\s+(\d{1,2}|ثلاثة|ثلاث|تلات|أربعة|أربع|اربعة|اربع|خمسة|خمس|ستة|ست|سبعة|سبع|عشرة|عشر)\s+(?:أيام|ايام|يوم)(?=\s|$|[،.؛])/,
  );
  if (afterNDays && afterNDays.index !== undefined) {
    const token = afterNDays[1];
    const num = /^\d+$/.test(token) ? parseInt(token, 10) : COUNT_WORDS[token];
    if (num && num > 0 && num <= 60) {
      const start = afterNDays.index + (afterNDays[0].startsWith(" ") ? 1 : 0);
      const end = afterNDays.index + afterNDays[0].length;
      return {
        value: to_input_date_string(addDays(referenceDate, num)),
        matchedPhrase: asciiText.slice(start, end),
        start,
        end,
      };
    }
  }

  const nextWeekMatch = asciiText.match(
    /(?:^|\s)(?:في\s+)?(?:بعد\s+(?:أسبوع|اسبوع)|(?:الأسبوع|الاسبوع)\s+(?:القادم|الجاي|المقبل))(?=\s|$|[،.؛])/,
  );
  if (nextWeekMatch && nextWeekMatch.index !== undefined) {
    const start =
      nextWeekMatch.index + (nextWeekMatch[0].startsWith(" ") ? 1 : 0);
    const end = nextWeekMatch.index + nextWeekMatch[0].length;
    return {
      value: to_input_date_string(addDays(referenceDate, 7)),
      matchedPhrase: asciiText.slice(start, end),
      start,
      end,
    };
  }

  const nextMonthMatch = asciiText.match(
    /(?:^|\s)(?:في\s+)?(?:بعد\s+شهر|الشهر\s+(?:القادم|الجاي|المقبل))(?=\s|$|[،.؛])/,
  );
  if (nextMonthMatch && nextMonthMatch.index !== undefined) {
    const start =
      nextMonthMatch.index + (nextMonthMatch[0].startsWith(" ") ? 1 : 0);
    const end = nextMonthMatch.index + nextMonthMatch[0].length;
    return {
      value: to_input_date_string(addMonths(referenceDate, 1)),
      matchedPhrase: asciiText.slice(start, end),
      start,
      end,
    };
  }

  // 6. Tomorrow ("غداً" / "بكرا" / "بكرة")
  const tomorrowMatch = asciiText.match(
    /(?:^|\s)(?:في\s+|يوم\s+)?(?:غدٍ|غداً|غدا|غد|بكرا|بكرة|بكره)(?=\s|$|[،.؛])/,
  );
  if (tomorrowMatch && tomorrowMatch.index !== undefined) {
    const start =
      tomorrowMatch.index + (tomorrowMatch[0].startsWith(" ") ? 1 : 0);
    const end = tomorrowMatch.index + tomorrowMatch[0].length;
    return {
      value: to_input_date_string(addDays(referenceDate, 1)),
      matchedPhrase: asciiText.slice(start, end),
      start,
      end,
    };
  }

  // 7. Today ("اليوم")
  const todayMatch = asciiText.match(
    /(?:^|\s)(?:في\s+)?اليوم(?=\s|$|[،.؛])/,
  );
  if (todayMatch && todayMatch.index !== undefined) {
    const start = todayMatch.index + (todayMatch[0].startsWith(" ") ? 1 : 0);
    const end = todayMatch.index + todayMatch[0].length;
    return {
      value: to_input_date_string(addDays(referenceDate, 0)),
      matchedPhrase: asciiText.slice(start, end),
      start,
      end,
    };
  }

  // 8. Weekday name ("يوم الاثنين" / "الخميس القادم")
  const weekdayNames = WEEKDAY_MAP.flatMap((w) => w.names);
  const weekdayRegex = new RegExp(
    `(?:^|\\s)(?:في\\s+)?(?:يوم\\s+)?(${weekdayNames.join("|")})(?:\\s+(?:القادم|الجاي|المقبل))?(?=\\s|$|[،.؛])`,
  );
  const weekdayMatch = asciiText.match(weekdayRegex);
  if (weekdayMatch && weekdayMatch.index !== undefined) {
    const weekdayName = weekdayMatch[1];
    const entry = WEEKDAY_MAP.find((w) => w.names.includes(weekdayName));
    if (entry) {
      const refDay = referenceDate.getDay();
      let diff = (entry.dayIndex - refDay + 7) % 7;
      if (diff === 0) diff = 7;
      const start =
        weekdayMatch.index + (weekdayMatch[0].startsWith(" ") ? 1 : 0);
      const end = weekdayMatch.index + weekdayMatch[0].length;
      return {
        value: to_input_date_string(addDays(referenceDate, diff)),
        matchedPhrase: asciiText.slice(start, end),
        start,
        end,
      };
    }
  }

  return null;
}

const HOUR_WORDS: Array<{ words: string[]; hour: number }> = [
  {
    words: [
      "الثانية عشرة",
      "الثانية عشر",
      "ثانية عشرة",
      "ثانية عشر",
      "اثنتا عشرة",
      "اثنا عشر",
      "اتنا عشر",
      "طنعش",
    ],
    hour: 12,
  },
  {
    words: [
      "الحادية عشرة",
      "الحادية عشر",
      "حادية عشرة",
      "حادية عشر",
      "إحدى عشرة",
      "احدى عشرة",
      "إحدى عشر",
      "احدى عشر",
      "حدعش",
    ],
    hour: 11,
  },
  { words: ["العاشرة", "عاشرة", "العشرة", "عشرة", "عشر"], hour: 10 },
  { words: ["التاسعة", "تاسعة", "تسعة", "تسع"], hour: 9 },
  { words: ["الثامنة", "ثامنة", "ثمانية", "تمانية", "ثماني"], hour: 8 },
  { words: ["السابعة", "سابعة", "سبعة", "سبع"], hour: 7 },
  { words: ["السادسة", "سادسة", "ستة", "ست"], hour: 6 },
  { words: ["الخامسة", "خامسة", "خمسة", "خمس"], hour: 5 },
  { words: ["الرابعة", "رابعة", "أربعة", "اربعة", "أربع", "اربع"], hour: 4 },
  { words: ["الثالثة", "ثالثة", "ثلاثة", "تلاتة", "ثلاث", "تلات"], hour: 3 },
  { words: ["الثانية", "ثانية", "تنتين", "اثنتين"], hour: 2 },
  { words: ["الواحدة", "واحدة", "وحدة", "الأولى", "الاولى"], hour: 1 },
];

const HOUR_WORD_PATTERNS = HOUR_WORDS.flatMap((h) => h.words).sort(
  (a, b) => b.length - a.length,
);

function resolveHourWord(token: string): number | null {
  if (/^\d{1,2}$/.test(token)) {
    const n = parseInt(token, 10);
    return n >= 0 && n <= 23 ? n : null;
  }
  const found = HOUR_WORDS.find((h) => h.words.includes(token));
  return found ? found.hour : null;
}

function extractArabicTime(
  asciiText: string,
): MatchResult<{ time24: string; displayLabel: string }> | null {
  // 1. Explicit HH:MM format (e.g. "الساعة 10:30" or "14:00" or "10:30 صباحاً")
  const colonMatch = asciiText.match(
    /(?:^|\s)(?:في\s+تمام\s+|عند\s+الساعة\s+|في\s+الساعة\s+|الساعة\s+|ساعة\s+|تمام\s+|حوالي\s+|بحدود\s+)?(\d{1,2}):(\d{2})(?:\s*(صباحاً|صباحا|الصبح|فجراً|ص|ظهراً|ظهرا|الظهر|عصراً|عصرا|العصر|مساءً|مساءا|مساء|ليلاً|بالليل|م))?(?=\s|$|[،.؛])/,
  );
  if (colonMatch && colonMatch.index !== undefined) {
    let h = parseInt(colonMatch[1], 10);
    const m = parseInt(colonMatch[2], 10);
    const period = colonMatch[3] || "";
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      if (/(مساء|عصر|م$|ليل)/.test(period)) {
        if (h >= 1 && h <= 11) h += 12;
      } else if (/(ظهر)/.test(period)) {
        if (h >= 1 && h <= 5) h += 12;
      } else if (/(صباح|صبح|فجر|ص$)/.test(period)) {
        if (h === 12) h = 0;
      }
      const time24 = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
      const start = colonMatch.index + (colonMatch[0].startsWith(" ") ? 1 : 0);
      const end = colonMatch.index + colonMatch[0].length;
      return {
        value: { time24, displayLabel: formatTimeArabicLabel(time24) },
        matchedPhrase: asciiText.slice(start, end),
        start,
        end,
      };
    }
  }

  // 2. Spoken Arabic / numeric hour with explicit time cue OR explicit AM/PM qualifier
  const hourAlternatives = `(\\d{1,2}|${HOUR_WORD_PATTERNS.join("|")})`;
  const minuteModifier =
    "(?:\\s+(?:و\\s*(?:نصف|نص|ربع|ثلث|عشرة|عشر|خمسة|خمس|\\d{1,2}(?:\\s*دقيقة)?)|إلا\\s+(?:ربع|ثلث|عشر|عشرة|خمس|خمسة)|الا\\s+(?:ربع|ثلث|عشر|عشرة|خمس|خمسة)))?";
  const periodModifier =
    "(?:\\s+(صباحاً|صباحا|الصبح|فجراً|ص|ظهراً|ظهرا|الظهر|عصراً|عصرا|العصر|المغرب|مساءً|مساءا|مساء|ليلاً|بالليل|م))?";

  // Pattern A: Has explicit "الساعة / ساعة / تمام / عند" cue
  const cuedRegex = new RegExp(
    `(?:^|\\s)(?:في\\s+تمام\\s+|عند\\s+الساعة\\s+|في\\s+الساعة\\s+|الساعة\\s+|ساعة\\s+|تمام\\s+)${hourAlternatives}(${minuteModifier})${periodModifier}(?=\\s|$|[،.؛])`,
  );

  // Pattern B: No "الساعة" word, but explicit period qualifier like "10 صباحاً" or "العاشرة صباحاً"
  const periodRegex = new RegExp(
    `(?:^|\\s)(?:في\\s+|عند\\s+)?${hourAlternatives}(${minuteModifier})\\s+(صباحاً|صباحا|الصبح|فجراً|ظهراً|ظهرا|عصراً|عصرا|العصر|مساءً|مساءا|مساء|ليلاً|بالليل)(?=\\s|$|[،.؛])`,
  );

  const match = asciiText.match(cuedRegex) || asciiText.match(periodRegex);
  if (match && match.index !== undefined) {
    const rawHourToken = match[1];
    const rawMinutePart = (match[2] || "").trim();
    const period = (match[3] || "").trim();

    let h = resolveHourWord(rawHourToken);
    if (h !== null && h >= 0 && h <= 23) {
      let m = 0;

      if (rawMinutePart) {
        if (/إلا|الا/.test(rawMinutePart)) {
          h = h === 1 ? 12 : h === 0 ? 23 : h - 1;
          if (/ربع/.test(rawMinutePart)) m = 45;
          else if (/ثلث/.test(rawMinutePart)) m = 40;
          else if (/عشر/.test(rawMinutePart)) m = 50;
          else if (/خمس/.test(rawMinutePart)) m = 55;
        } else {
          if (/نصف|نص/.test(rawMinutePart)) m = 30;
          else if (/ربع/.test(rawMinutePart)) m = 15;
          else if (/ثلث/.test(rawMinutePart)) m = 20;
          else if (/عشر/.test(rawMinutePart)) m = 10;
          else if (/خمس/.test(rawMinutePart)) m = 5;
          else {
            const minDigits = rawMinutePart.match(/\d{1,2}/);
            if (minDigits) {
              const parsedM = parseInt(minDigits[0], 10);
              if (parsedM >= 0 && parsedM <= 59) m = parsedM;
            }
          }
        }
      }

      if (period) {
        if (/(مساء|عصر|مغرب|م$|ليل)/.test(period)) {
          if (h >= 1 && h <= 11) h += 12;
        } else if (/ظهر/.test(period)) {
          if (h >= 1 && h <= 5) h += 12;
        } else if (/(صباح|صبح|فجر|ص$)/.test(period)) {
          if (h === 12) h = 0;
        }
      } else {
        // When AM/PM is omitted for spoken 12-hour working times:
        // 8..11 -> morning (08:00..11:00), 12 -> noon (12:00), 1..5 -> afternoon (13:00..17:00)
        if (h >= 1 && h <= 5) {
          h += 12;
        }
      }

      const time24 = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
      const start = match.index + (match[0].startsWith(" ") ? 1 : 0);
      const end = match.index + match[0].length;
      return {
        value: { time24, displayLabel: formatTimeArabicLabel(time24) },
        matchedPhrase: asciiText.slice(start, end),
        start,
        end,
      };
    }
  }

  return null;
}

function cleanReminderPrefix(text: string): string {
  let out = text.trim();
  const reminderPatterns = [
    /^(?:لو سمحت|من فضلك)\s+/,
    /^(?:ذك[ّ]?رني|تذكير|أضف مهمة|اضف مهمة|سج[ّ]?ل مهمة|اكتب مهمة|مهمة جديدة|مهمة)\s*(?:في\s+|بـ\s*)?/,
    /^(?:بدي|أريد أن|اريد ان|لازم|علي[ّ]? أن|يجب أن|يجب)\s+/,
  ];
  for (let pass = 0; pass < 2; pass++) {
    for (const pat of reminderPatterns) {
      out = out.replace(pat, "").trim();
    }
  }
  return out;
}

function stripLeadingTaskPreposition(text: string): string {
  let out = text.trim();
  // Convert "بالاتصال..." -> "الاتصال..." after removing "ذكّرني ... بـ"
  out = out.replace(/^بال([\u0621-\u064A]{2,})/, "ال$1");
  // Strip "بـ" before common Arabic verbal nouns without touching personal names (e.g. باسم، باسل)
  out = out.replace(
    /^ب(مراجعة|متابعة|إرسال|ارسال|تقديم|تحضير|تجهيز|كتابة|دفع|سداد|توقيع|استلام|تسليم|إحضار|احضار|تحديث|تعديل|صياغة|رفع|فتح|طلب|تسجيل|تأكيد|تحديد)\b/,
    "$1",
  );
  out = out.replace(/^بـ\s*/, "");
  out = out.replace(/^(?:أن|ان)\s+/, "");
  return out.trim();
}

function extractTitleAndDetails(
  cleanSource: string,
  dateMatch: MatchResult<string> | null,
  timeMatch: MatchResult<{ time24: string; displayLabel: string }> | null,
): { title: string; details: string } {
  // Remove matched date & time ranges by index (highest index first to preserve offsets)
  const ranges: Array<{ start: number; end: number }> = [];
  if (dateMatch) ranges.push({ start: dateMatch.start, end: dateMatch.end });
  if (timeMatch) ranges.push({ start: timeMatch.start, end: timeMatch.end });
  ranges.sort((a, b) => b.start - a.start);

  let working = cleanSource;
  for (const r of ranges) {
    // Avoid double-splicing overlapping spans
    if (r.start >= 0 && r.end <= working.length) {
      working = `${working.slice(0, r.start)} ${working.slice(r.end)}`;
    }
  }

  working = working.replace(/\s+/g, " ").trim();
  working = cleanReminderPrefix(working);
  // Clean leftover stray connector words only at start after date/time removal
  working = working
    .replace(/^(?:في|عند|حوالي|تمام|و)\s+/, "")
    .replace(/^،\s*/, "")
    .trim();
  working = stripLeadingTaskPreposition(working);

  if (!working) {
    working = formatArabicDictationText(cleanSource);
  }

  // Split title and details using explicit Arabic purpose / detail connectors
  const splitPatterns: Array<{ regex: RegExp; keepConnector: boolean }> = [
    { regex: /\s*[:؛،—-]\s+/, keepConnector: false },
    { regex: /\s+(?:وذلك\s+)?(?:من أجل|لأجل)\s+/, keepConnector: false },
    { regex: /\s+(?:بخصوص|بشأن|حول|التفاصيل)\s+/, keepConnector: true },
    {
      regex:
        /\s+(?:وذلك\s+)?ل(?=متابعة|مراجعة|تقديم|تجهيز|تحضير|استلام|تسليم|سداد|دفع|توقيع|معرفة|تأكيد|تنفيذ|إحضار|احضار|إنهاء|انهاء|مناقشة|حضور|تعديل|تسجيل|فتح|رفع|كتابة|طلب|صياغة|استكمال|مقابلة|تسوية|تحصيل|فحص|دراسة|استخراج|تجديد|توثيق|إلغاء|الاطلاع|البحث|التأكد|التنسيق|الحصول|الرد)/,
      keepConnector: false,
    },
  ];

  for (const { regex, keepConnector } of splitPatterns) {
    const m = working.match(regex);
    if (m && m.index !== undefined && m.index > 2) {
      const titlePart = working.slice(0, m.index).trim();
      const restStart = keepConnector ? m.index : m.index + m[0].length;
      const detailsPart = working.slice(restStart).trim();
      if (titlePart && detailsPart) {
        return {
          title: formatArabicDictationText(titlePart),
          details: formatArabicDictationText(detailsPart),
        };
      }
    }
  }

  return {
    title: formatArabicDictationText(working),
    details: "",
  };
}

/**
 * Parses an Arabic dictated task string deterministically (zero AI / zero external API).
 * Leaves date and time as null if not explicitly and confidently recognized.
 */
export function parseArabicVoiceTask(
  rawText: string,
  referenceDate: Date = new Date(),
): ParsedVoiceTask {
  const normalizedTranscript = formatArabicDictationText(rawText);
  const asciiForAnalysis = toAsciiDigits(normalizedTranscript);

  const dateMatch = extractArabicDate(asciiForAnalysis, referenceDate);
  const timeMatch = extractArabicTime(asciiForAnalysis);

  const { title, details } = extractTitleAndDetails(
    normalizedTranscript,
    dateMatch,
    timeMatch,
  );

  return {
    rawTranscript: rawText.trim(),
    normalizedTranscript,
    title,
    details,
    dueDate: dateMatch ? dateMatch.value : null,
    dueTime: timeMatch ? timeMatch.value.time24 : null,
    dueTimeDisplay: timeMatch ? timeMatch.value.displayLabel : null,
    matchedDatePhrase: dateMatch?.matchedPhrase,
    matchedTimePhrase: timeMatch?.matchedPhrase,
  };
}
