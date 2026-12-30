import type { RomMetadata } from "./types";
import { isRomFile, makeId, MAX_ROM_BYTES, parseRomHeader } from "./emulator/rom";

const DB_NAME = "dsi-link-library";
const DB_VERSION = 1;
const ROM_STORE = "roms";
const INDEX_STORE = "index";

interface RomRecord {
  id: string;
  bytes: ArrayBuffer;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) {
      reject(new Error("This browser does not provide IndexedDB storage."));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(ROM_STORE)) db.createObjectStore(ROM_STORE, { keyPath: "id" });
      if (!db.objectStoreNames.contains(INDEX_STORE)) db.createObjectStore(INDEX_STORE, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open the ROM library."));
    request.onblocked = () => reject(new Error("The ROM library is open in another tab. Close it and try again."));
  });
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Library storage request failed."));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("Library write failed."));
    transaction.onabort = () => reject(transaction.error ?? new Error("Library write was cancelled."));
  });
}

export async function importRomFile(file: File): Promise<RomMetadata> {
  if (!isRomFile(file.name)) {
    throw new Error("Choose a .nds, .dsi, .srl or .ids ROM file.");
  }
  if (file.size === 0) throw new Error("That ROM file is empty.");
  if (file.size > MAX_ROM_BYTES) throw new Error("ROM files must be smaller than 512 MB.");

  const bytes = new Uint8Array(await file.arrayBuffer());
  const metadata: RomMetadata = {
    ...parseRomHeader(bytes, file.name),
    id: makeId(),
    addedAt: new Date().toISOString(),
  };
  const db = await openDatabase();
  try {
    const transaction = db.transaction([ROM_STORE, INDEX_STORE], "readwrite");
    transaction.objectStore(ROM_STORE).put({ id: metadata.id, bytes: bytes.buffer } satisfies RomRecord);
    transaction.objectStore(INDEX_STORE).put(metadata);
    await transactionDone(transaction);
  } finally {
    db.close();
  }
  return metadata;
}

export async function listRoms(): Promise<RomMetadata[]> {
  const db = await openDatabase();
  try {
    const items = await requestResult<RomMetadata[]>(db.transaction(INDEX_STORE).objectStore(INDEX_STORE).getAll());
    return items.sort((a, b) => b.addedAt.localeCompare(a.addedAt));
  } finally {
    db.close();
  }
}

export async function getRomBytes(id: string): Promise<Uint8Array> {
  const db = await openDatabase();
  try {
    const record = await requestResult<RomRecord | undefined>(db.transaction(ROM_STORE).objectStore(ROM_STORE).get(id));
    if (!record) throw new Error("That ROM is no longer in this browser's library.");
    return new Uint8Array(record.bytes);
  } finally {
    db.close();
  }
}

export async function markRomPlayed(id: string): Promise<void> {
  const db = await openDatabase();
  try {
    const transaction = db.transaction(INDEX_STORE, "readwrite");
    const store = transaction.objectStore(INDEX_STORE);
    const metadata = await requestResult<RomMetadata | undefined>(store.get(id));
    if (metadata) {
      metadata.lastPlayed = new Date().toISOString();
      store.put(metadata);
    }
    await transactionDone(transaction);
  } finally {
    db.close();
  }
}

export async function deleteRom(id: string): Promise<void> {
  const db = await openDatabase();
  try {
    const transaction = db.transaction([ROM_STORE, INDEX_STORE], "readwrite");
    transaction.objectStore(ROM_STORE).delete(id);
    transaction.objectStore(INDEX_STORE).delete(id);
    await transactionDone(transaction);
  } finally {
    db.close();
  }
}
