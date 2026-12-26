import { describe, expect, it } from "@effect/vitest";
import type { LearnSaveProblem } from "@heurel/contracts/learn";

import { createLearnAnswerQueue } from "./learnAnswerQueue.ts";

type Reply = "ok" | "refused" | LearnSaveProblem;

/** A server that answers only when the test says so. */
const makeCourse = () => {
  const sent: Array<string> = [];
  const events: Array<string> = [];
  const replies = new Map<string, (reply: Reply) => void>();
  const queue = createLearnAnswerQueue({
    onSavedLater: () => void events.push("saved later"),
    onRefusedLater: () => void events.push("refused later"),
  });
  const save = (name: string, nodeSlug: string, resultsKey = "first") => {
    const saved = queue.save<string>({
      lesson: { courseId: "course", nodeSlug, lessonId: undefined, resultsKey },
      send: async (lesson) => {
        sent.push(`${name} ${lesson.resultsKey}`);
        const reply = await new Promise<Reply>((resolve) => replies.set(name, resolve));
        if (reply === "ok") return { ok: true, data: name };
        return reply === "refused"
          ? { ok: false, code: "not_found", message: `${name} refused` }
          : { ok: false, code: "unavailable", message: reply, saveProblem: reply };
      },
      onSaved: (data) => void events.push(`${data} saved`),
      onRefused: (message) => void events.push(message),
    });
    void saved.then((isSaved) => events.push(`${name} ${isSaved}`));
  };
  const check = (name: string, nodeSlug?: string) =>
    void queue.sendWaiting(nodeSlug).then((problem) => events.push(`${name} ${problem}`));
  const settled = async () => {
    for (let turn = 0; turn < 20; turn++) await Promise.resolve();
  };
  const reply = async (name: string, answer: Reply) => {
    replies.get(name)!(answer);
    await settled();
  };
  const take = (list: Array<string>) => list.splice(0);
  return { check, queue, reply, save, sent: () => take(sent), events: () => take(events) };
};

describe("createLearnAnswerQueue", () => {
  it("sends the oldest answer first and each one once, also when asked twice", async () => {
    const { events, queue, reply, save, sent } = makeCourse();
    save("one", "loops");
    await reply("one", "busy");
    expect(sent()).toEqual(["one first"]);
    expect(events()).toEqual(["one false"]);
    expect(queue.getState()).toEqual({ problem: "busy", retrying: false, waiting: 1 });

    // A newer answer never goes before the older one.
    save("two", "loops");
    save("three", "types");
    queue.retry();
    queue.retry();
    expect(sent()).toEqual(["one first"]);
    expect(queue.getState()).toEqual({ problem: "busy", retrying: true, waiting: 3 });
    await reply("one", "ok");
    expect(sent()).toEqual(["two first", "three first"]);
    await reply("three", "ok");
    await reply("two", "ok");
    expect(events()).toEqual(["saved later", "three saved", "three true", "two saved", "two true"]);
    expect(sent()).toEqual([]);
    expect(queue.getState()).toEqual({ problem: undefined, retrying: false, waiting: 0 });
  });

  it("answers in one lesson wait for each other, and a refused one stops nothing", async () => {
    const { events, reply, save, sent } = makeCourse();
    save("check", "loops");
    save("quiz", "loops");
    save("other", "types");
    expect(sent()).toEqual(["check first", "other first"]);
    await reply("check", "refused");
    expect(sent()).toEqual(["quiz first"]);
    expect(events()).toEqual(["check refused", "check false"]);
    await reply("quiz", "ok");
    expect(events()).toEqual(["quiz saved", "quiz true"]);
  });

  it("after another choice of results, only the learner can save or give up an answer", async () => {
    const { events, queue, reply, save, sent } = makeCourse();
    save("one", "loops");
    await reply("one", "results-changed");
    save("two", "types");
    queue.retry();
    await reply("one", "ok");
    expect(sent()).toEqual(["one first"]);
    expect(events()).toEqual(["one false", "two false"]);

    // These results have no place for it, but the learner may still choose the right ones.
    queue.saveHere("wrong");
    expect(sent()).toEqual(["one wrong"]);
    await reply("one", "refused");
    expect(events()).toEqual(["refused later"]);
    expect(queue.getState()).toEqual({ problem: "results-changed", retrying: false, waiting: 2 });

    queue.saveHere("second");
    expect(sent()).toEqual(["one second"]);
    await reply("one", "ok");
    expect(sent()).toEqual(["two first"]);
    await reply("two", "results-changed");
    const waiting = queue.sendWaiting();
    expect(await waiting).toBe("results-changed");
    queue.discard();
    expect(await queue.sendWaiting()).toBeUndefined();
    expect(sent()).toEqual([]);
    expect(queue.getState().waiting).toBe(0);
  });

  it("an answer from other results stays, also when saving it here first fails shortly", async () => {
    const { events, queue, reply, save, sent } = makeCourse();
    save("one", "loops");
    await reply("one", "results-changed");
    queue.saveHere("second");
    await reply("one", "busy");
    queue.retry();
    await reply("one", "refused");
    expect(events()).toEqual(["one false", "refused later"]);
    expect(queue.getState()).toEqual({ problem: "results-changed", retrying: false, waiting: 1 });
    sent();
    queue.saveHere("first");
    await reply("one", "ok");
    expect(sent()).toEqual(["one first"]);
    expect(queue.getState().waiting).toBe(0);
  });

  it("a check waits for the older answers that it could change", async () => {
    const { check, events, reply, save } = makeCourse();
    save("one", "loops");
    check("same lesson", "loops");
    check("any lesson");
    check("other lesson", "types");
    save("two", "loops");
    await reply("one", "ok");
    // What the learner did after the check does not hold it up.
    expect(events()).toEqual([
      "other lesson undefined",
      "one saved",
      "same lesson undefined",
      "any lesson undefined",
      "one true",
    ]);
    check("behind two", "loops");
    await reply("two", "busy");
    expect(events()).toEqual(["two false", "behind two busy"]);
  });
});
