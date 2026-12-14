import test from "node:test";
import assert from "node:assert/strict";
import {
  EMPTY_ASSISTANT_PERMISSIONS,
  type Permissions,
  type Profile,
} from "../types";
import {
  canAssistantAccessOffice,
  groupUsersForAdminTable,
  hasAnyGrantedAssistantPermission,
  isAssistantAcceptedByLawyer,
  mergeRegisteredAssistantsIntoDropdown,
  normalizePermissions,
} from "../utils/visibilityControl";

const LAWYER_ID = "lawyer-office-main";
const OTHER_LAWYER_ID = "lawyer-office-other";

const makeAssistantProfile = (overrides: Partial<Profile> = {}): Profile => ({
  id: "assistant-new-1",
  full_name: "ليلى المساعدة",
  mobile_number: "0999111222",
  is_approved: false,
  is_active: true,
  subscription_start_date: null,
  subscription_end_date: null,
  role: "user",
  lawyer_id: LAWYER_ID,
  permissions: null,
  ...overrides,
});

test("المرحلة 0: المساعد المسجل حديثاً قبل تفعيل إدارة المنصة يُمنع من دخول المكتب ولا يضاف للقائمة", () => {
  const newAssistant = makeAssistantProfile({
    is_approved: false,
    permissions: { ...EMPTY_ASSISTANT_PERMISSIONS, office_approved: false },
  });

  const normalized = normalizePermissions(newAssistant.permissions, newAssistant);
  assert.deepEqual(normalized, EMPTY_ASSISTANT_PERMISSIONS);
  assert.equal(hasAnyGrantedAssistantPermission(normalized), false);
  assert.equal(isAssistantAcceptedByLawyer(newAssistant, normalized), false);
  assert.equal(canAssistantAccessOffice(newAssistant, normalized), false);

  const dropdown = mergeRegisteredAssistantsIntoDropdown(
    ["بدون تخصيص"],
    [newAssistant],
    LAWYER_ID,
  );
  assert.deepEqual(dropdown, ["بدون تخصيص"]);
});

test("المرحلة 1: بعد تفعيل المنصة فقط وقبل قبول المحامي ومنح الصلاحيات يبقى المساعد ممنوعاً من الدخول", () => {
  const platformActivatedOnly = makeAssistantProfile({
    is_approved: true,
    is_active: true,
    permissions: { ...EMPTY_ASSISTANT_PERMISSIONS, office_approved: false },
  });

  assert.equal(hasAnyGrantedAssistantPermission(platformActivatedOnly.permissions), false);
  assert.equal(
    isAssistantAcceptedByLawyer(platformActivatedOnly, platformActivatedOnly.permissions),
    false,
  );
  assert.equal(
    canAssistantAccessOffice(platformActivatedOnly, platformActivatedOnly.permissions),
    false,
  );

  // حتى لو كانت هناك صلاحيات دون قبول المحامي (office_approved: false)
  const unacceptedWithPerms = makeAssistantProfile({
    is_approved: true,
    is_active: true,
    permissions: {
      ...EMPTY_ASSISTANT_PERMISSIONS,
      can_view_sessions: true,
      office_approved: false,
    },
  });
  assert.equal(
    isAssistantAcceptedByLawyer(unacceptedWithPerms, unacceptedWithPerms.permissions),
    false,
  );
  assert.equal(
    canAssistantAccessOffice(unacceptedWithPerms, unacceptedWithPerms.permissions),
    false,
  );
});

test("المرحلة 2: قبول المحامي ومنح الصلاحيات بعد تفعيل المنصة يسمح بالدخول ويضيف المساعد للقائمة المنسدلة", () => {
  const grantedPerms: Permissions = {
    ...EMPTY_ASSISTANT_PERMISSIONS,
    can_view_sessions: true,
    can_view_admin_tasks: true,
    only_assigned_tasks_and_sessions: true,
    office_approved: true,
  };

  const acceptedAssistant = makeAssistantProfile({
    is_approved: true,
    is_active: true,
    permissions: grantedPerms,
  });

  const normalized = normalizePermissions(acceptedAssistant.permissions, acceptedAssistant);
  assert.equal(hasAnyGrantedAssistantPermission(normalized), true);
  assert.equal(isAssistantAcceptedByLawyer(acceptedAssistant, normalized), true);
  assert.equal(canAssistantAccessOffice(acceptedAssistant, normalized), true);
  assert.equal(normalized.can_view_sessions, true);
  assert.equal(normalized.can_view_admin_tasks, true);
  assert.equal(normalized.only_assigned_tasks_and_sessions, true);
  assert.equal(normalized.office_approved, true);
  assert.equal(normalized.can_view_clients, false);
  assert.equal(normalized.can_view_cases, false);

  const dropdown = mergeRegisteredAssistantsIntoDropdown(
    ["بدون تخصيص"],
    [acceptedAssistant],
    LAWYER_ID,
  );
  const names = dropdown.map((i) => (typeof i === "string" ? i : i.name));
  assert.deepEqual(names, ["بدون تخصيص", "ليلى المساعدة"]);
});

test("التوافق الرجعي: المساعد المعتمد سابقاً بصلاحيات دون حقل office_approved يستمر بالعمل، وتعطيل is_active يوقفه", () => {
  const legacyApproved = makeAssistantProfile({
    is_approved: true,
    is_active: true,
    permissions: {
      ...EMPTY_ASSISTANT_PERMISSIONS,
      can_view_clients: true,
      can_view_cases: true,
      office_approved: undefined,
    },
  });
  assert.equal(isAssistantAcceptedByLawyer(legacyApproved, legacyApproved.permissions), true);
  assert.equal(canAssistantAccessOffice(legacyApproved, legacyApproved.permissions), true);

  const deactivatedAssistant = { ...legacyApproved, is_active: false };
  assert.equal(
    canAssistantAccessOffice(deactivatedAssistant, deactivatedAssistant.permissions),
    false,
  );
});

test("المساعد غير المفعّل أو غير المقبول لا يظهر في قائمة المساعدين المنسدلة وتُعزل المكاتب الأخرى تماماً", () => {
  const grantedPerms: Permissions = {
    ...EMPTY_ASSISTANT_PERMISSIONS,
    can_view_sessions: true,
    office_approved: true,
  };

  const profiles: Partial<Profile>[] = [
    {
      id: LAWYER_ID,
      full_name: "الأستاذ طارق",
      role: "user",
      lawyer_id: null,
      is_approved: true,
    },
    {
      id: "assistant-pending-platform",
      full_name: "مساعد بانتظار المنصة",
      role: "user",
      lawyer_id: LAWYER_ID,
      is_approved: false,
      permissions: { ...EMPTY_ASSISTANT_PERMISSIONS, office_approved: false },
    },
    {
      id: "assistant-pending-lawyer",
      full_name: "مساعد بانتظار قبول المحامي",
      role: "user",
      lawyer_id: LAWYER_ID,
      is_approved: true,
      permissions: { ...EMPTY_ASSISTANT_PERMISSIONS, office_approved: false },
    },
    {
      id: "assistant-accepted",
      full_name: "  رنا   يوسف  ",
      role: "user",
      lawyer_id: LAWYER_ID,
      is_approved: true,
      is_active: true,
      permissions: grantedPerms,
    },
    {
      id: "assistant-dup",
      full_name: "رنا يوسف",
      role: "user",
      lawyer_id: LAWYER_ID,
      is_approved: true,
      is_active: true,
      permissions: grantedPerms,
    },
    {
      id: "assistant-deleted",
      full_name: "مساعد محذوف",
      role: "user",
      lawyer_id: LAWYER_ID,
      is_approved: true,
      is_active: true,
      permissions: grantedPerms,
    },
    {
      id: "assistant-other-office",
      full_name: "مساعد مكتب آخر",
      role: "user",
      lawyer_id: OTHER_LAWYER_ID,
      is_approved: true,
      is_active: true,
      permissions: grantedPerms,
    },
  ];

  const existingDropdown = [
    "بدون تخصيص",
    { name: "عنصر من مكتب آخر", user_id: OTHER_LAWYER_ID },
  ];

  const merged = mergeRegisteredAssistantsIntoDropdown(
    existingDropdown,
    profiles,
    LAWYER_ID,
    ["مساعد محذوف"],
  );

  const names = merged.map((item) => (typeof item === "string" ? item : item.name));
  assert.deepEqual(names, ["بدون تخصيص", "رنا   يوسف"]);
});

test("لوحة التحكم: المساعد المعلق أو المطابق للبحث يظهر دائماً حتى لو لم يطابق المحامي المدير الفلتر", () => {
  const approvedLawyer: Profile = {
    id: LAWYER_ID,
    full_name: "الأستاذ طارق",
    mobile_number: "0991000001",
    is_approved: true,
    is_active: true,
    subscription_start_date: null,
    subscription_end_date: null,
    role: "user",
    lawyer_id: null,
    created_at: "2026-12-01T10:00:00.000Z",
  };
  const pendingAssistant = makeAssistantProfile({
    id: "assistant-pending-1",
    full_name: "سارة المعلقة",
    mobile_number: "0992000002",
    is_approved: false,
    lawyer_id: LAWYER_ID,
    created_at: "2026-12-13T10:00:00.000Z",
  });
  const orphanAssistant = makeAssistantProfile({
    id: "assistant-orphan-1",
    full_name: "رامي اليتيم",
    mobile_number: "0993000003",
    is_approved: false,
    lawyer_id: "missing-lawyer-uuid",
    created_at: "2026-12-13T11:00:00.000Z",
  });

  const allUsers = [approvedLawyer, pendingAssistant, orphanAssistant];

  // 1) تصفية بانتظار الموافقة: المحامي مفعل فلا يدخل في filteredUsers
  const pendingFiltered = allUsers.filter((u) => !u.is_approved);
  const pendingGrouped = groupUsersForAdminTable(allUsers, pendingFiltered);
  assert.equal(pendingGrouped.groups.length, 1);
  assert.equal(pendingGrouped.groups[0].lawyer.id, LAWYER_ID);
  assert.equal(pendingGrouped.groups[0].isParentMatchedFilter, false);
  assert.deepEqual(
    pendingGrouped.groups[0].assistants.map((a) => a.id),
    ["assistant-pending-1"],
  );
  assert.deepEqual(
    pendingGrouped.orphanAssistants.map((a) => a.id),
    ["assistant-orphan-1"],
  );

  // 2) البحث باسم المساعد فقط
  const searchFiltered = allUsers.filter((u) =>
    (u.full_name || "").includes("سارة"),
  );
  const searchGrouped = groupUsersForAdminTable(allUsers, searchFiltered);
  assert.equal(searchGrouped.groups.length, 1);
  assert.deepEqual(
    searchGrouped.groups[0].assistants.map((a) => a.id),
    ["assistant-pending-1"],
  );
  assert.equal(searchGrouped.orphanAssistants.length, 0);
});
