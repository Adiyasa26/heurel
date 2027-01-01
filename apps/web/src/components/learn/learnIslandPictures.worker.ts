import { type LearnIslandJob, paintLearnIslandPicture } from "./learnIslandPicture";

// Painting the first screen takes a quarter of a second, and it is the same at every start, so
// painted pictures stay on this device. Losing them costs nothing but that time.
const DATABASE_NAME = "heurel:learn-island-pictures";
const STORE_NAME = "pictures";
const MAX_SAVED = 300;

const openStore = async (mode: IDBTransactionMode) =>
  (await database).transaction(STORE_NAME, mode);
const database = new Promise<IDBDatabase>((resolve, reject) => {
  const request = indexedDB.open(DATABASE_NAME, 1);
  request.addEventListener("upgradeneeded", () => request.result.createObjectStore(STORE_NAME));
  request.addEventListener("success", () => resolve(request.result));
  request.addEventListener("error", () => reject(request.error));
});
database.then(
  (db) => db.addEventListener("versionchange", () => db.close()),
  () => undefined,
);

/** The name of this file changes with its code, so a new way of painting finds no old picture. */
const keyOf = (job: LearnIslandJob) => `${self.location.pathname} ${JSON.stringify(job)}`;

async function readSaved(key: string): Promise<Blob | undefined> {
  if (import.meta.env.DEV) return undefined;
  const request = (await openStore("readonly")).objectStore(STORE_NAME).get(key);
  return new Promise((resolve, reject) => {
    request.addEventListener("success", () => resolve(request.result as Blob | undefined));
    request.addEventListener("error", () => reject(request.error));
  });
}

async function save(key: string, picture: Blob) {
  if (import.meta.env.DEV) return;
  const store = (await openStore("readwrite")).objectStore(STORE_NAME);
  const count = store.count();
  count.addEventListener("success", () => {
    if (count.result >= MAX_SAVED) store.clear();
    store.put(picture, key);
  });
}

const answer = (picture?: Blob) => self.postMessage({ picture }, { transfer: [] });

self.addEventListener("message", ({ data }: MessageEvent<LearnIslandJob>) => {
  const key = keyOf(data);
  void readSaved(key)
    .catch(() => undefined)
    .then(async (saved) => {
      if (saved) return answer(saved);
      const picture = await paintLearnIslandPicture(data);
      answer(picture);
      await save(key, picture).catch(() => undefined);
    })
    .catch(() => answer());
});
