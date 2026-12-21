import test from "node:test";
import assert from "node:assert/strict";
import { type Client } from "../types";
import {
  findSimilarClients,
  normalizeArabicClientName,
  normalizeContactDigits,
} from "../utils/clientDuplicateUtils";

const sampleClients: Client[] = [
  {
    id: "c-1",
    name: "أحمد محمد العلي",
    contact_info: "0911-223-344",
    cases: [],
  },
  {
    id: "c-2",
    name: "فاطمة عبد الله الحسن",
    contact_info: "0933445566",
    cases: [],
  },
  {
    id: "c-3",
    name: "محمود الخالد",
    contact_info: "0944556677",
    cases: [],
  },
];

test("1. Arabic normalization unifies alef, ya, ta marbuta, diacritics, and compound spacing", () => {
  assert.equal(
    normalizeArabicClientName("أَحْمَدُ   مُحمّد العلى"),
    normalizeArabicClientName("احمد محمد العلي"),
  );
  assert.equal(
    normalizeArabicClientName("فاطمة عبد الله"),
    normalizeArabicClientName("فاطمه عبدالله"),
  );
  assert.equal(normalizeContactDigits("٠٩١١-٢٢٣-٣٤٤"), "0911223344");
});

test("2. Detects exact normalized Arabic matches across orthographic variants", () => {
  const matches = findSimilarClients(
    "احمد محمد العلى",
    "",
    sampleClients,
  );
  assert.equal(matches.length, 1);
  assert.equal(matches[0].client.id, "c-1");
  assert.equal(matches[0].matchType, "exact");

  const matchesCompound = findSimilarClients(
    "فاطمه عبدالله الحسن",
    "",
    sampleClients,
  );
  assert.equal(matchesCompound.length, 1);
  assert.equal(matchesCompound[0].client.id, "c-2");
  assert.equal(matchesCompound[0].matchType, "exact");
});

test("3. Detects similar names (partial, shared tokens, fuzzy typo)", () => {
  // Partial / containment
  const partial = findSimilarClients("أحمد محمد", "", sampleClients);
  assert.ok(partial.some((m) => m.client.id === "c-1" && m.matchType === "similar"));

  // Shared token overlap
  const shared = findSimilarClients("أحمد محمد السالم", "", sampleClients);
  assert.ok(shared.some((m) => m.client.id === "c-1" && m.matchType === "similar"));

  // Fuzzy typo
  const typo = findSimilarClients("محود الخالد", "", sampleClients);
  assert.ok(typo.some((m) => m.client.id === "c-3" && m.matchType === "similar"));
});

test("4. Detects matching phone/contact digits including country code and Arabic digits", () => {
  const matches = findSimilarClients(
    "شخص جديد مختلف",
    "+963 ٩١١ ٢٢٣ ٣٤٤",
    sampleClients,
  );
  assert.equal(matches.length, 1);
  assert.equal(matches[0].client.id, "c-1");
  assert.equal(matches[0].matchType, "contact");
});

test("5. Excludes current client when editing and returns empty for distinct unrelated clients", () => {
  const editingSelf = findSimilarClients(
    "أحمد محمد العلي",
    "0911223344",
    sampleClients,
    { excludeClientId: "c-1" },
  );
  assert.equal(editingSelf.length, 0);

  const distinct = findSimilarClients(
    "سعيد يوسف البركات",
    "0999888777",
    sampleClients,
  );
  assert.equal(distinct.length, 0);
});
