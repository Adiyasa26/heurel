import { type LearnIslandJob, paintLearnIslandPicture } from "./learnIslandPicture";

/** More than a large library. A picture is about 150 KB. */
const MAX_PICTURES = 160;
const MAX_WORKERS = 3;

interface Waiting {
  readonly key: string;
  readonly job: LearnIslandJob;
  readonly done: (url: string | undefined) => void;
}

/** By key, the one used longest ago first. */
const pictures = new Map<string, string>();
const asked = new Map<string, Promise<string | undefined>>();
const queue: Waiting[] = [];
interface Painter {
  readonly worker: Worker;
  current: Waiting | undefined;
}
const painters: Painter[] = [];
let isBlocked = false;

export const learnIslandPictureKey = (job: LearnIslandJob): string => JSON.stringify(job);

/** The picture if it is there already, so that a page that comes back is complete at once. */
export function readLearnIslandPicture(key: string): string | undefined {
  const url = pictures.get(key);
  if (url !== undefined) {
    pictures.delete(key);
    pictures.set(key, url);
  }
  return url;
}

function keep({ done, key }: Waiting, picture: Blob | undefined) {
  asked.delete(key);
  if (picture === undefined) {
    done(undefined);
    return;
  }
  const url = URL.createObjectURL(picture);
  pictures.set(key, url);
  for (const [oldKey, old] of pictures) {
    if (pictures.size <= MAX_PICTURES) break;
    pictures.delete(oldKey);
    URL.revokeObjectURL(old);
  }
  done(url);
}

/** Workers can be blocked by a page's policy. Then the page paints one picture at a time itself. */
function paintHere(waiting: Waiting) {
  setTimeout(() => {
    void paintLearnIslandPicture(waiting.job).then(
      (picture) => keep(waiting, picture),
      () => keep(waiting, undefined),
    );
  });
}

function block() {
  isBlocked = true;
  for (const { current, worker } of painters.splice(0)) {
    worker.terminate();
    if (current) queue.unshift(current);
  }
  queue.splice(0).forEach(paintHere);
}

function hire(): Painter | undefined {
  const most = Math.max(1, Math.min(MAX_WORKERS, Math.floor(navigator.hardwareConcurrency / 2)));
  if (painters.length >= most) return undefined;
  try {
    const worker = new Worker(new URL("./learnIslandPictures.worker.ts", import.meta.url), {
      type: "module",
      name: "learn-island-pictures",
    });
    const painter: Painter = { worker, current: undefined };
    worker.addEventListener("error", block);
    worker.addEventListener("message", ({ data }: MessageEvent<{ readonly picture?: Blob }>) => {
      const waiting = painter.current;
      painter.current = undefined;
      if (waiting) keep(waiting, data.picture);
      hand();
    });
    painters.push(painter);
    return painter;
  } catch {
    block();
    return undefined;
  }
}

function hand() {
  while (queue.length > 0) {
    const painter = painters.find(({ current }) => current === undefined) ?? hire();
    if (painter === undefined) return;
    const next = queue.shift()!;
    painter.current = next;
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a worker takes no origin
    painter.worker.postMessage(next.job);
  }
}

/** Paints a picture once, off the page's own thread. Undefined when it cannot be painted. */
export function paintLearnIslandOnce(job: LearnIslandJob): Promise<string | undefined> {
  const key = learnIslandPictureKey(job);
  const known = readLearnIslandPicture(key);
  if (known !== undefined) return Promise.resolve(known);
  const running = asked.get(key);
  if (running) return running;
  const promise = new Promise<string | undefined>((done) => {
    const waiting = { key, job, done };
    if (isBlocked) paintHere(waiting);
    else {
      queue.push(waiting);
      hand();
    }
  });
  asked.set(key, promise);
  return promise;
}

/** Starts the painters while the page still waits for its data. */
export const warmLearnIslandPictures = (): void => {
  while (!isBlocked && hire());
};
