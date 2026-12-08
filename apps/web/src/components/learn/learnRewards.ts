import type { LearnNodeStatus } from "@t3tools/contracts/learn";

import learnChimeUrl from "~/assets/learn-chime.wav";
import { getClientSettings, updateClientSettings } from "~/hooks/useSettings";
import { playUiSound, unlockNotificationAudio } from "~/threadNotifications";

/** What happened in a lesson that might earn a reward. */
export type LearnRewardEvent =
  | { readonly kind: "beat-step" }
  | { readonly kind: "section-complete" }
  | {
      readonly kind: "check";
      readonly previous: LearnNodeStatus | undefined;
      readonly next: LearnNodeStatus;
    };

/** Where and how the learner is looking when the event lands. */
export interface LearnRewardContext {
  readonly soundsEnabled: boolean;
  readonly reducedMotion: boolean;
  readonly hidden: boolean;
  /** Confetti belongs to Studio windows; the notch stays calm. */
  readonly surface: "studio" | "notch";
}

/** Which rewards an event earns. */
export interface LearnReward {
  readonly sound: boolean;
  readonly confetti: boolean;
}

/**
 * Only mastery (`* -> owned`) celebrates, so `assisted` never does: the reward schedule itself
 * steers learners toward a second unaided rep. Beat steps never earn anything.
 */
export function rewardFor(event: LearnRewardEvent, context: LearnRewardContext): LearnReward {
  const mastered = event.kind === "check" && event.next === "owned" && event.previous !== "owned";
  return {
    sound:
      context.soundsEnabled && !context.hidden && (event.kind === "section-complete" || mastered),
    confetti: mastered && context.surface === "studio" && !context.reducedMotion && !context.hidden,
  };
}

const prefersReducedMotion = () =>
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The live reward context for a Studio window. */
export function readLearnRewardContext(): LearnRewardContext {
  return {
    soundsEnabled: getClientSettings().learnSoundsEnabled,
    reducedMotion: prefersReducedMotion(),
    hidden: document.hidden,
    surface: "studio",
  };
}

/** Plays the lesson chime when the shared audio context is unlocked and the page is visible. */
export function playLearnChime(gain = 0.6): void {
  void playUiSound(learnChimeUrl, { gain, shouldPlay: () => !document.hidden });
}

/**
 * Call from a gesture. Turning sounds on unlocks the shared audio context and confirms with one
 * soft tick; turning them off patches only `learnSoundsEnabled`.
 */
export function setLearnSoundsEnabled(enabled: boolean): Promise<void> {
  if (enabled) void unlockNotificationAudio().then(() => playLearnChime(0.25));
  return updateClientSettings({ learnSoundsEnabled: enabled });
}

// canvas-confetti parses hex only; theme tokens are CSS Color 4 (oklch). Rasterize once per burst.
export function resolveTokenHex(
  tokens: ReadonlyArray<string>,
  fallback: ReadonlyArray<string>,
): string[] {
  const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!ctx) return [...fallback];
  const probe = document.createElement("span");
  probe.style.display = "none";
  document.body.append(probe);
  try {
    return tokens.map((token, index) => {
      const fallbackColor = fallback[index] ?? "#000000";
      const value = getComputedStyle(probe).getPropertyValue(token).trim();
      probe.style.color = "";
      if (value !== "") probe.style.color = value;
      // An unset token or a value the style system rejects would otherwise inherit text color.
      if (probe.style.color === "") return fallbackColor;
      ctx.clearRect(0, 0, 1, 1);
      // An unparsable computed color leaves fillStyle at the fallback; canvases ignore bad values.
      ctx.fillStyle = fallbackColor;
      ctx.fillStyle = getComputedStyle(probe).color;
      ctx.fillRect(0, 0, 1, 1);
      const [r = 0, g = 0, b = 0] = ctx.getImageData(0, 0, 1, 1).data;
      return `#${[r, g, b].map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
    });
  } finally {
    probe.remove();
  }
}

const CONFETTI_TOKENS = ["--primary", "--success", "--warning", "--info"] as const;
const CONFETTI_FALLBACK = ["#3b5bdb", "#10b981", "#f59e0b", "#3b82f6"] as const;

const DEFAULT_CONFETTI_ORIGIN = { x: 0.5, y: 0.4 } as const;

/**
 * The burst's origin as viewport fractions: the completion square's center while it is on screen,
 * else mid-window, so a square scrolled out of view never fires confetti off-screen.
 */
export function learnConfettiOrigin(
  rect: Pick<DOMRect, "left" | "top" | "width" | "height"> | undefined,
  viewport: { readonly width: number; readonly height: number },
): { readonly x: number; readonly y: number } {
  if (rect === undefined || rect.width <= 0 || viewport.width <= 0 || viewport.height <= 0) {
    return DEFAULT_CONFETTI_ORIGIN;
  }
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  if (x < 0 || x > viewport.width || y < 0 || y > viewport.height) return DEFAULT_CONFETTI_ORIGIN;
  return { x: x / viewport.width, y: y / viewport.height };
}

/**
 * One restrained burst (48 particles, about a second) from the lesson's completion square, or
 * mid-window without one. Reduced motion and hidden pages return before the chunk is fetched.
 */
export function fireLearnConfetti(): void {
  if (prefersReducedMotion() || document.hidden) return;
  const origin = learnConfettiOrigin(
    document.querySelector("[data-learn-completion-square]")?.getBoundingClientRect(),
    { width: window.innerWidth, height: window.innerHeight },
  );
  const colors = resolveTokenHex(CONFETTI_TOKENS, CONFETTI_FALLBACK);
  void import("canvas-confetti")
    .then(({ default: confetti }) =>
      confetti({
        particleCount: 48,
        spread: 70,
        startVelocity: 26,
        gravity: 1.3,
        ticks: 65,
        scalar: 0.8,
        origin,
        colors,
        disableForReducedMotion: true,
      }),
    )
    .catch(() => undefined);
}

/** Call from the gesture that starts a check, so its mastery chime can play when it lands. */
export function unlockLearnAudioForCheck(): void {
  if (getClientSettings().learnSoundsEnabled) void unlockNotificationAudio();
}

/** Rewards a check result handled in the Hands-On notch: the mastery chime, never confetti. */
export function celebrateLearnNotchCheck(
  previous: LearnNodeStatus | undefined,
  next: LearnNodeStatus,
): void {
  const context = { ...readLearnRewardContext(), surface: "notch" as const };
  if (rewardFor({ kind: "check", previous, next }, context).sound) playLearnChime();
}

/** Rewards a check result handled in a Studio window: chime and confetti only on mastery. */
export function celebrateLearnCheck(
  previous: LearnNodeStatus | undefined,
  next: LearnNodeStatus,
): void {
  const reward = rewardFor({ kind: "check", previous, next }, readLearnRewardContext());
  if (reward.sound) playLearnChime();
  if (reward.confetti) fireLearnConfetti();
}
