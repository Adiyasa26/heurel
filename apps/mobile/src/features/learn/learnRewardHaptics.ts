import type { LearnNodeStatus } from "@t3tools/contracts/learn";
import * as Haptics from "expo-haptics";
import { AccessibilityInfo } from "react-native";

/** Mastery (`* -> owned`) earns one haptic; `assisted` and repeat passes never do. */
export function shouldPlayLearnMasteryHaptic(input: {
  readonly previous: LearnNodeStatus | undefined;
  readonly next: LearnNodeStatus;
  readonly reduceMotion: boolean;
}): boolean {
  return input.next === "owned" && input.previous !== "owned" && !input.reduceMotion;
}

/**
 * Mobile's whole Learn reward: one Success haptic on mastery, skipped under Reduce Motion. Mobile
 * plays no lesson audio and shows no confetti. Resolves whether the haptic fired.
 */
export async function playLearnMasteryHaptic(
  previous: LearnNodeStatus | undefined,
  next: LearnNodeStatus,
): Promise<boolean> {
  if (!shouldPlayLearnMasteryHaptic({ previous, next, reduceMotion: false })) return false;
  // An unreadable setting counts as reduced, so the learner is never buzzed against their wish.
  const reduceMotion = await AccessibilityInfo.isReduceMotionEnabled().catch(() => true);
  if (reduceMotion) return false;
  try {
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    return true;
  } catch {
    return false;
  }
}
