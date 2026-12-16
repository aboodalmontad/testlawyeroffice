# دليل استعادة الملفات المحذوفة من النسخة الاحتياطية (Cleanup Backup)

تم إنشاء هذه النسخة الاحتياطية قبل تنفيذ عملية التنظيف التلقائي بتاريخ 15 ديسمبر 2026.

## محتويات النسخة الاحتياطية:
- DIR  28-11-2025-2-main
- DIR  testlawyeroffice-main
- DIR  site
- FILE alter.ts (645 bytes)
- FILE check_db.ts (1324 bytes)
- FILE fix.cjs (479 bytes)
- FILE fix2.js (458 bytes)
- FILE fix3.js (1257 bytes)
- FILE patch_clients.cjs (1137 bytes)
- FILE patch_logs_page.cjs (1215 bytes)
- FILE patch_logs_page.js (1139 bytes)
- FILE get_hijri.js (40 bytes)
- FILE build.cjs (1377 bytes)
- FILE build.js (1063 bytes)
- FILE server.js (324 bytes)
- FILE bun.lock (36358 bytes)
- FILE public/index.js (410647 bytes)
- FILE public/index.js.map (1038016 bytes)
- FILE public/index.html (2806 bytes)
- FILE public/app-logo.jpg (1209946 bytes)
- FILE public/assets/aistudio/WhatsApp_Image_2026-12-04_at_9.07.24_AM_d88b0fba.jpeg (32168 bytes)

## طريقة الاستعادة السريعة لأي ملف أو مجلد:

1. لاستعادة ملف محدد إلى مكانه الأصلي:
   `cp cleanup_backup_20261215/<path_to_file> ./<path_to_file>`

   مثال:
   `cp cleanup_backup_20261215/alter.ts ./alter.ts`
   `cp cleanup_backup_20261215/public/app-logo.jpg ./public/app-logo.jpg`

2. لاستعادة مجلد بالكامل:
   `cp -r cleanup_backup_20261215/<dir_name> ./<dir_name>`

   مثال:
   `cp -r cleanup_backup_20261215/site ./site`

3. لاستعادة جميع العناصر المحذوفة دفعة واحدة:
   `cp -r cleanup_backup_20261215/* ./`
