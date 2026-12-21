import { Client } from "../types";

export type ClientDuplicateMatchType = "exact" | "contact" | "similar";

export interface ClientDuplicateMatch {
  client: Client;
  matchType: ClientDuplicateMatchType;
  reason: string;
  score: number;
}

const ARABIC_DIACRITICS_REGEX = /[\u064B-\u065F\u0670\u0640]/g;
const PUNCTUATION_REGEX = /[.,،؛:!?()[\]{}"'_\-/\\]+/g;

export function normalizeArabicClientName(name: string): string {
  if (!name) return "";
  return name
    .toLowerCase()
    .replace(ARABIC_DIACRITICS_REGEX, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/[ىئ]/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ة/g, "ه")
    .replace(/عبد\s+الله/g, "عبدالله")
    .replace(/عبد\s+ال/g, "عبدال")
    .replace(PUNCTUATION_REGEX, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeContactDigits(contact: string): string {
  if (!contact) return "";
  return contact
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\D+/g, "");
}

function areContactsMatching(aDigits: string, bDigits: string): boolean {
  if (aDigits.length < 7 || bDigits.length < 7) return false;
  if (aDigits === bDigits) return true;
  if (aDigits.length >= 8 && bDigits.length >= 8) {
    return aDigits.slice(-8) === bDigits.slice(-8);
  }
  return false;
}

function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  const prev = new Array<number>(n + 1);
  const curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(
        curr[j - 1] + 1,
        prev[j] + 1,
        prev[j - 1] + cost,
      );
    }
    for (let j = 0; j <= n; j++) prev[j] = curr[j];
  }
  return prev[n];
}

function stringSimilarity(a: string, b: string): number {
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 1;
  return 1 - levenshteinDistance(a, b) / maxLen;
}

const MATCH_TYPE_RANK: Record<ClientDuplicateMatchType, number> = {
  exact: 3,
  contact: 2,
  similar: 1,
};

export function findSimilarClients(
  candidateName: string,
  candidateContact: string,
  existingClients: Client[],
  options?: { excludeClientId?: string; maxResults?: number },
): ClientDuplicateMatch[] {
  const normCandidate = normalizeArabicClientName(candidateName);
  const candidateDigits = normalizeContactDigits(candidateContact);
  const excludeId = options?.excludeClientId;
  const maxResults = options?.maxResults ?? 5;

  if (normCandidate.length < 2 && candidateDigits.length < 7) {
    return [];
  }

  const candidateTokens = normCandidate
    ? normCandidate.split(" ").filter((t) => t.length >= 2)
    : [];

  const matches: ClientDuplicateMatch[] = [];

  for (const client of existingClients || []) {
    if (!client) continue;
    if (excludeId && client.id === excludeId) continue;

    const normExisting = normalizeArabicClientName(client.name || "");
    const existingDigits = normalizeContactDigits(client.contact_info || "");

    // 1. Exact normalized Arabic name match
    if (normCandidate.length > 0 && normExisting === normCandidate) {
      matches.push({
        client,
        matchType: "exact",
        reason: "تطابق تام بالاسم",
        score: 1,
      });
      continue;
    }

    // 2. Contact number match
    if (areContactsMatching(candidateDigits, existingDigits)) {
      matches.push({
        client,
        matchType: "contact",
        reason: "رقم اتصال مطابق",
        score: 0.95,
      });
      continue;
    }

    if (normCandidate.length < 3 || normExisting.length < 3) continue;

    // 3. Containment match (e.g. "أحمد محمد" in "أحمد محمد العلي")
    const shorterLen = Math.min(normCandidate.length, normExisting.length);
    if (
      shorterLen >= 4 &&
      (normExisting.includes(normCandidate) ||
        normCandidate.includes(normExisting))
    ) {
      const ratio =
        shorterLen / Math.max(normCandidate.length, normExisting.length);
      matches.push({
        client,
        matchType: "similar",
        reason: "اسم مشابه",
        score: Math.max(0.82, Math.min(0.92, ratio + 0.2)),
      });
      continue;
    }

    // 4. Shared token overlap (catches reordered or partial multi-word names)
    const existingTokens = normExisting.split(" ").filter((t) => t.length >= 2);
    if (candidateTokens.length >= 2 && existingTokens.length >= 2) {
      const existingTokenSet = new Set(existingTokens);
      let sharedCount = 0;
      for (const tok of candidateTokens) {
        if (existingTokenSet.has(tok)) sharedCount += 1;
      }
      if (sharedCount >= 2) {
        const unionSize = new Set([...candidateTokens, ...existingTokens]).size;
        const jaccard = unionSize > 0 ? sharedCount / unionSize : 0;
        matches.push({
          client,
          matchType: "similar",
          reason: "اسم مشابه",
          score: Math.max(0.75, Math.min(0.9, jaccard + 0.25)),
        });
        continue;
      }
    }

    // 5. Fuzzy typo similarity (Levenshtein)
    if (normCandidate.length >= 4 && normExisting.length >= 4) {
      const sim = stringSimilarity(normCandidate, normExisting);
      if (sim >= 0.78) {
        matches.push({
          client,
          matchType: "similar",
          reason: "اسم مشابه",
          score: sim,
        });
      }
    }
  }

  matches.sort((a, b) => {
    const rankDiff = MATCH_TYPE_RANK[b.matchType] - MATCH_TYPE_RANK[a.matchType];
    if (rankDiff !== 0) return rankDiff;
    return b.score - a.score;
  });

  return matches.slice(0, maxResults);
}
