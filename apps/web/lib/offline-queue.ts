/**
 * The device's outbox for inspection input (browser IndexedDB). Everything a technician enters
 * on the inspection form is written here first, then sent to the assurance service; while the
 * device has no connection it stays here, survives closing the browser, and is sent when the
 * connection returns. Each item carries a client mutation id, so sending it twice records it once.
 *
 * Client-only: import from client components.
 */

export type QueuedType = 'RESPONSE' | 'MEASUREMENT' | 'EVIDENCE';

export interface QueuedItem {
  clientMutationId: string;
  inspectionId: string;
  recordId: string;
  type: QueuedType;
  stepKey: string;
  /** Device time of capture (ISO). */
  capturedAt: string;
  /** Body of the online endpoint, without clientMutationId; evidence keeps its file as a Blob. */
  payload: Record<string, unknown>;
  file?: Blob;
}

const DB = 'mep-assurance-offline';
const STORE = 'items';
export const QUEUE_EVENT = 'mep-offline-queue-changed';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      const store = req.result.createObjectStore(STORE, { keyPath: 'clientMutationId' });
      store.createIndex('inspectionId', 'inspectionId');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await open();
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req ? req.result : undefined);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

function changed(inspectionId: string) {
  window.dispatchEvent(new CustomEvent(QUEUE_EVENT, { detail: { inspectionId } }));
}

export async function enqueue(item: QueuedItem): Promise<void> {
  await run('readwrite', (s) => s.put(item));
  changed(item.inspectionId);
}

export async function queued(inspectionId: string): Promise<QueuedItem[]> {
  const items = (await run<QueuedItem[]>('readonly', (s) => s.index('inspectionId').getAll(inspectionId))) ?? [];
  return items.sort((a, b) => a.capturedAt.localeCompare(b.capturedAt));
}

export async function dequeue(inspectionId: string, ids: string[]): Promise<void> {
  if (!ids.length) return;
  await run('readwrite', (s) => { for (const id of ids) s.delete(id); });
  changed(inspectionId);
}

/** RFC 4122 v4; crypto.randomUUID needs a secure context, which a site on a LAN address is not. */
export function uuid(): string {
  if (typeof crypto.randomUUID === 'function' && window.isSecureContext) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** A stable id for this browser, sent with each sync batch. */
export function deviceId(): string {
  const k = 'mep-assurance-device-id';
  let id = localStorage.getItem(k);
  if (!id) { id = uuid(); localStorage.setItem(k, id); }
  return id;
}

export async function base64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
