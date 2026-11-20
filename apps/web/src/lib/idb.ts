/** A tiny promise wrapper around one IndexedDB database with key-value stores. */

const DB_NAME = "envelopr";
const STORES = ["cache", "outbox"] as const;
export type Store = (typeof STORES)[number];

let opening: Promise<IDBDatabase> | undefined;

function open(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      for (const store of STORES) {
        if (!request.result.objectStoreNames.contains(store)) {
          request.result.createObjectStore(store);
        }
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  opening.catch(() => {
    opening = undefined;
  });
  return opening;
}

async function run<T>(
  store: Store,
  mode: IDBTransactionMode,
  action: (objects: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(store, mode);
    const request = action(transaction.objectStore(store));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

export const idbGet = <T>(store: Store, key: string) =>
  run<T | undefined>(store, "readonly", (objects) => objects.get(key));

export const idbValues = <T>(store: Store) =>
  run<T[]>(store, "readonly", (objects) => objects.getAll() as IDBRequest<T[]>);

export const idbSet = (store: Store, key: string, value: unknown) =>
  run(store, "readwrite", (objects) => objects.put(value, key));

export const idbDelete = (store: Store, key: string) =>
  run(store, "readwrite", (objects) => objects.delete(key));
