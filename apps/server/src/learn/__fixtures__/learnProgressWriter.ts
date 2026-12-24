// oxlint-disable effecttsgo/node-builtin-import -- runs itself as a second real process
// A second app: imports or opens the course file given as argument and adds checks to it.
import * as NodeChildProcess from "node:child_process";
import * as NodeEvents from "node:events";

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";

import * as LearnProgressStore from "../LearnProgressStore.ts";
import { SAMPLE_IMPORT, SAMPLE_MAP, SAMPLE_OVERVIEW } from "./learnProgressRecords.ts";

export const WRITER_SAVES = 20;

export const importAndSave = Effect.fn("importAndSave")(function* (file: string, name: string) {
  const store = yield* LearnProgressStore.LearnProgressStore;
  const imported = yield* store.importCourse(file, {
    ...SAMPLE_IMPORT,
    course: { uid: `uid-${name}`, courseId: "sample" },
  });
  for (let index = 0; index < WRITER_SAVES; index++) {
    yield* store.save(file, {
      map: SAMPLE_MAP,
      update: ({ progress, routes }) => {
        const node = progress.nodes.unread ?? { hintLevel: 0 as const, checkHistory: [] };
        const check = { ranAt: `${name}-${index}`, passed: true };
        const unread = { ...node, checkHistory: [...node.checkHistory, check] };
        return Result.succeed({
          records: { progress: { ...progress, nodes: { ...progress.nodes, unread } }, routes },
          overview: SAMPLE_OVERVIEW,
          value: undefined,
        });
      },
    });
  }
  return imported;
});

export const startWriter = (file: string, name: string) =>
  Effect.acquireRelease(
    Effect.promise(async () => {
      const child = NodeChildProcess.spawn(process.execPath, [import.meta.filename, file, name], {
        stdio: ["pipe", "pipe", "inherit"],
      });
      let output = "";
      child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
      const closed = NodeEvents.EventEmitter.once(child, "close");
      await NodeEvents.EventEmitter.once(child.stdout, "data");
      return {
        go: () => child.stdin.end("go\n"),
        result: closed.then(([code]) => ({ code: code as number, output })),
        child,
      };
    }),
    ({ child }) => Effect.sync(() => child.kill()),
  );

if (import.meta.main) {
  const [file = "", name = ""] = process.argv.slice(2);
  // Every writer starts on the parent's signal, so none is done before the others begin.
  process.stdout.write("ready\n");
  process.stdin.once("data", () => {
    process.stdin.pause();
    importAndSave(file, name).pipe(
      Effect.tap((imported) => Effect.sync(() => process.stdout.write(`imported:${imported}\n`))),
      Effect.provide(LearnProgressStore.layer),
      NodeRuntime.runMain,
    );
  });
}
