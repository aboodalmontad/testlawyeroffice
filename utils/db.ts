import { openDB, IDBPDatabase } from "idb";

export const DB_NAME = "LawyerAppData";
export const DB_VERSION = 16; // Synced to match existing browser DB version and prevent VersionError
export const DATA_STORE_NAME = "app_data";
export const DELETED_IDS_STORE_NAME = "deleted_ids";
export const DOCS_FILES_STORE_NAME = "case_document_files";
export const DOCS_METADATA_STORE_NAME = "case_document_metadata";
export const LOCAL_EXCLUDED_DOCS_STORE_NAME = "local_excluded_documents";
export const ARCHIVE_HANDLES_STORE_NAME = "local_archive_handles";
export const ARCHIVE_MANIFEST_STORE_NAME = "local_archive_manifest";
export const ARCHIVE_TOMBSTONES_STORE_NAME = "local_archive_tombstones";
export const ARCHIVE_JOURNAL_STORE_NAME = "local_archive_journal";
export const ARCHIVE_LOGS_STORE_NAME = "local_archive_logs";

const REQUIRED_STORES = [
  DATA_STORE_NAME,
  DELETED_IDS_STORE_NAME,
  DOCS_FILES_STORE_NAME,
  DOCS_METADATA_STORE_NAME,
  LOCAL_EXCLUDED_DOCS_STORE_NAME,
  ARCHIVE_HANDLES_STORE_NAME,
  ARCHIVE_MANIFEST_STORE_NAME,
  ARCHIVE_TOMBSTONES_STORE_NAME,
  ARCHIVE_JOURNAL_STORE_NAME,
  ARCHIVE_LOGS_STORE_NAME,
] as const;

function ensureObjectStores(db: IDBPDatabase, old_version: number): void {
  if (old_version < 11) {
    if (db.objectStoreNames.contains(DOCS_METADATA_STORE_NAME)) {
      db.deleteObjectStore(DOCS_METADATA_STORE_NAME);
    }
    db.createObjectStore(DOCS_METADATA_STORE_NAME);
  } else if (!db.objectStoreNames.contains(DOCS_METADATA_STORE_NAME)) {
    db.createObjectStore(DOCS_METADATA_STORE_NAME);
  }

  if (!db.objectStoreNames.contains(LOCAL_EXCLUDED_DOCS_STORE_NAME)) {
    db.createObjectStore(LOCAL_EXCLUDED_DOCS_STORE_NAME);
  }
  if (!db.objectStoreNames.contains(DATA_STORE_NAME)) {
    db.createObjectStore(DATA_STORE_NAME);
  }
  if (!db.objectStoreNames.contains(DELETED_IDS_STORE_NAME)) {
    db.createObjectStore(DELETED_IDS_STORE_NAME);
  }
  if (!db.objectStoreNames.contains(DOCS_FILES_STORE_NAME)) {
    db.createObjectStore(DOCS_FILES_STORE_NAME);
  }
  if (!db.objectStoreNames.contains(ARCHIVE_HANDLES_STORE_NAME)) {
    db.createObjectStore(ARCHIVE_HANDLES_STORE_NAME);
  }
  if (!db.objectStoreNames.contains(ARCHIVE_MANIFEST_STORE_NAME)) {
    db.createObjectStore(ARCHIVE_MANIFEST_STORE_NAME);
  }
  if (!db.objectStoreNames.contains(ARCHIVE_TOMBSTONES_STORE_NAME)) {
    db.createObjectStore(ARCHIVE_TOMBSTONES_STORE_NAME);
  }
  if (!db.objectStoreNames.contains(ARCHIVE_JOURNAL_STORE_NAME)) {
    db.createObjectStore(ARCHIVE_JOURNAL_STORE_NAME);
  }
  if (!db.objectStoreNames.contains(ARCHIVE_LOGS_STORE_NAME)) {
    db.createObjectStore(ARCHIVE_LOGS_STORE_NAME);
  }
}

export async function get_db(): Promise<IDBPDatabase> {
  try {
    return await openDB(DB_NAME, DB_VERSION, {
      upgrade(db, old_version) {
        ensureObjectStores(db, old_version);
      },
    });
  } catch (err: any) {
    const isVersionError =
      err?.name === "VersionError" ||
      /less than the existing version/i.test(String(err?.message || ""));
    if (!isVersionError) {
      throw err;
    }

    const existingDb = await openDB(DB_NAME);
    const missingStore = REQUIRED_STORES.some(
      (storeName) => !existingDb.objectStoreNames.contains(storeName),
    );
    if (!missingStore) {
      return existingDb;
    }

    const nextVersion = existingDb.version + 1;
    existingDb.close();
    return openDB(DB_NAME, nextVersion, {
      upgrade(db, old_version) {
        ensureObjectStores(db, old_version);
      },
    });
  }
}
