# حزمة تدقيق نظام المزامنة السحابية (Smart Sync Audit Package)
مشروع: تطبيق «مكتب المحامي»

## 1. نظرة عامة على بنية نظام المزامنة
يعمل النظام بمعمارية Offline-First باستخدام IndexedDB محلياً وSupabase (PostgreSQL) سحابياً، مع نظام مزامنة تفاضلية ذكية (Smart Incremental Sync) يعتمد على مؤشرات التعديل (`updated_at`)، نوافذ الأمان التداخلية (`SAFETY_OVERLAP_MS` / `DELETION_SAFETY_OVERLAP_MS` / `DELETION_ID_LOOKBACK`)، والحذف الذري الموحّد عبر RPC (`atomic_delete_sync_record`) في قاعدة البيانات لمنع فقدان التعديلات أو الحذوفات المتأخرة أو تكرار سجلات `sync_deletions`.

## 2. وظيفة الملفات المرفقة في الحزمة
- `utils/smartSync.ts`: محرك المزامنة الذكية، ثوابت نوافذ الأمان التداخلية، دوال التخلص من التكرار (`deduplicateRecordsById` / `deduplicateSyncDeletions`)، إدارة القفل المتبادل (`CrossTabSyncMutex`)، التخزين المؤقت (`LookupCache`)، وحساب البصمات (`computeSyncRecordHash`).
- `hooks/useSync.ts`: إدارة دورات المزامنة الثنائية (`executeSmartSyncCycle`)، ربط تنظيف الوثائق المنتهية وطابور `deletedIds` بالحذف الذري وتفريغ السجلات المؤكدة فقط، ومنع تقدم `SyncCursorState` عند أي فشل.
- `hooks/useOnlineData.ts`: استعلامات الجلب التفاضلية بنوافذ الأمان التداخلية (بدون إقصاء `id > lastId`)، جلب `sync_deletions` بنظرة خلفية مزدوجة (`id.gt` + `deleted_at.gte`) مع رفع الأخطاء وعدم ابتلاعها، وتنفيذ الحذف عبر `supabase.rpc("atomic_delete_sync_record", ...)` حصراً.
- `hooks/useSupabaseData.ts`: تنسيق دورة المزامنة، اشتراكات Realtime، وإدارة التعديلات المحلية والحذف المحلي.
- `utils/syncSessionUtils.ts`: مقارنة السجلات (`diffFlatTableForSync`)، حماية السجل المحلي الأحدث من النسخة الأقدم، حماية تأجيل الجلسات متساوية التوقيت، ودمج الحقول غير المتعارضة.
- `utils/visibilityControl.ts`: إدارة صلاحيات المساعدين والمدير وعزل بيانات المكاتب بدقة تامة.
- `smart_sync_corrective_migration.sql`: سكربت الترحيل التصحيحي الآمن (Idempotent) لترقية قاعدة البيانات وإزالة Triggers الحذف المكررة وتحديث `atomic_delete_sync_record` وسياسات RLS وحماية `search_path`.
- `supabase_incremental_sync_indexes.sql`: الفهارس المركبة الآمنة للإنتاج، مشغلات `updated_at` الرتيبة، دوال RLS، والدالة الذرية `atomic_delete_sync_record`.
- `tests/smartSyncBenchmark.test.ts` (وكذلك بقية ملفات `tests/*.test.ts`): اختبارات شاملة تغطي الـ 5000 سجل، الحذف الذري RPC والتراجع، الحذوفات خارج الترتيب `BIGSERIAL`، نوافذ الأمان التداخلية، الإخفاق الجزئي، عزل المكاتب، وثبات المؤشر عند الأخطاء.
- الملفات المساندة (`utils/db.ts`, `utils/dateUtils.ts`, `utils/idUtils.ts`, `utils/auditLogger.ts`, `hooks/useOnlineStatus.ts`, `types.ts`, `supabaseClient.ts`, `components/RealtimeNotifier.tsx`, `supabase_schema.sql`, `schema.sql`).

## 3. جداول قاعدة البيانات المرتبطة بالمزامنة
- `profiles`, `clients`, `cases`, `stages`, `sessions`, `admin_tasks`, `appointments`, `accounting_entries`, `invoices`, `invoice_items`, `case_documents`, `assistants`, `site_finances`, `sync_deletions`, `voice_tasks`, `voice_task_recipients`.

## 4. تنبيه أمان
تم نسخ الشيفرة المصدرية الفعلية كما هي تماماً بدون تعديل أو إزالة، ولا تحتوي الحزمة على أي مفاتيح سرية (Service Role Key) أو ملفات بيئة أو مخرجات بناء.
