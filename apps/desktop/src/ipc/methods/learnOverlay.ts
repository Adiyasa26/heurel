import {
  DesktopLearnCaptureTargetResult,
  DesktopLearnFocusTimerActionInput,
  DesktopLearnNotchInteractiveInput,
  DesktopLearnNotchPositionInput,
  DesktopLearnNotchShapeInput,
  DesktopLearnNotchUpdateInput,
  DesktopLearnOverlayState,
  DesktopLearnStartHandsOnInput,
  DesktopLearnTargetLockInput,
  DesktopLearnTargetWindow,
  DesktopLearnTutorModeInput,
  DesktopLearnTutorPositionInput,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as DesktopLearnOverlay from "../../window/DesktopLearnOverlay.ts";
import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

export const getLearnOverlayState = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.LEARN_OVERLAY_GET_STATE_CHANNEL,
  payload: Schema.Void,
  result: DesktopLearnOverlayState,
  handler: Effect.fn("desktop.ipc.learnOverlay.getState")(function* () {
    return yield* (yield* DesktopLearnOverlay.DesktopLearnOverlay).getState;
  }),
});

export const startLearnHandsOn = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.LEARN_OVERLAY_START_HANDS_ON_CHANNEL,
  payload: DesktopLearnStartHandsOnInput,
  result: DesktopLearnOverlayState,
  handler: Effect.fn("desktop.ipc.learnOverlay.startHandsOn")(function* (input) {
    return yield* (yield* DesktopLearnOverlay.DesktopLearnOverlay).startHandsOn(input);
  }),
});

export const endLearnHandsOn = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.LEARN_OVERLAY_END_HANDS_ON_CHANNEL,
  payload: Schema.Void,
  result: DesktopLearnOverlayState,
  handler: Effect.fn("desktop.ipc.learnOverlay.endHandsOn")(function* () {
    return yield* (yield* DesktopLearnOverlay.DesktopLearnOverlay).endHandsOn;
  }),
});

export const returnLearnToApp = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.LEARN_OVERLAY_RETURN_TO_APP_CHANNEL,
  payload: Schema.Void,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.learnOverlay.returnToApp")(function* () {
    yield* (yield* DesktopLearnOverlay.DesktopLearnOverlay).returnToApp;
  }),
});

export const updateLearnNotch = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.LEARN_OVERLAY_UPDATE_NOTCH_CHANNEL,
  payload: DesktopLearnNotchUpdateInput,
  result: DesktopLearnOverlayState,
  handler: Effect.fn("desktop.ipc.learnOverlay.updateNotch")(function* (input) {
    return yield* (yield* DesktopLearnOverlay.DesktopLearnOverlay).updateNotch(input);
  }),
});

export const setLearnNotchPosition = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.LEARN_OVERLAY_SET_NOTCH_POSITION_CHANNEL,
  payload: DesktopLearnNotchPositionInput,
  result: DesktopLearnOverlayState,
  handler: Effect.fn("desktop.ipc.learnOverlay.setNotchPosition")(function* (input) {
    return yield* (yield* DesktopLearnOverlay.DesktopLearnOverlay).setNotchPosition(input);
  }),
});

export const setLearnNotchInteractive = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.LEARN_OVERLAY_SET_NOTCH_INTERACTIVE_CHANNEL,
  payload: DesktopLearnNotchInteractiveInput,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.learnOverlay.setNotchInteractive")(function* (input) {
    yield* (yield* DesktopLearnOverlay.DesktopLearnOverlay).setNotchInteractive(input);
  }),
});

export const setLearnNotchShape = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.LEARN_OVERLAY_SET_NOTCH_SHAPE_CHANNEL,
  payload: DesktopLearnNotchShapeInput,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.learnOverlay.setNotchShape")(function* (input) {
    yield* (yield* DesktopLearnOverlay.DesktopLearnOverlay).setNotchShape(input);
  }),
});

export const setLearnTutorMode = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.LEARN_OVERLAY_SET_TUTOR_MODE_CHANNEL,
  payload: DesktopLearnTutorModeInput,
  result: DesktopLearnOverlayState,
  handler: Effect.fn("desktop.ipc.learnOverlay.setTutorMode")(function* (input) {
    return yield* (yield* DesktopLearnOverlay.DesktopLearnOverlay).setTutorMode(input);
  }),
});

export const setLearnTutorPosition = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.LEARN_OVERLAY_SET_TUTOR_POSITION_CHANNEL,
  payload: DesktopLearnTutorPositionInput,
  result: DesktopLearnOverlayState,
  handler: Effect.fn("desktop.ipc.learnOverlay.setTutorPosition")(function* (input) {
    return yield* (yield* DesktopLearnOverlay.DesktopLearnOverlay).setTutorPosition(input);
  }),
});

export const updateLearnFocusTimer = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.LEARN_OVERLAY_UPDATE_FOCUS_TIMER_CHANNEL,
  payload: DesktopLearnFocusTimerActionInput,
  result: DesktopLearnOverlayState,
  handler: Effect.fn("desktop.ipc.learnOverlay.updateFocusTimer")(function* (input) {
    return yield* (yield* DesktopLearnOverlay.DesktopLearnOverlay).updateFocusTimer(input);
  }),
});

export const listLearnTargetWindows = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.LEARN_OVERLAY_LIST_TARGET_WINDOWS_CHANNEL,
  payload: Schema.Void,
  result: Schema.Array(DesktopLearnTargetWindow),
  handler: Effect.fn("desktop.ipc.learnOverlay.listTargetWindows")(function* () {
    return yield* (yield* DesktopLearnOverlay.DesktopLearnOverlay).listTargetWindows;
  }),
});

export const setLearnTargetLock = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.LEARN_OVERLAY_SET_TARGET_LOCK_CHANNEL,
  payload: Schema.NullOr(DesktopLearnTargetLockInput),
  result: DesktopLearnOverlayState,
  handler: Effect.fn("desktop.ipc.learnOverlay.setTargetLock")(function* (input) {
    return yield* (yield* DesktopLearnOverlay.DesktopLearnOverlay).setTargetLock(input);
  }),
});

export const captureLearnTargetContext = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.LEARN_OVERLAY_CAPTURE_TARGET_CONTEXT_CHANNEL,
  payload: Schema.Void,
  result: DesktopLearnCaptureTargetResult,
  handler: Effect.fn("desktop.ipc.learnOverlay.captureTargetContext")(function* () {
    return yield* (yield* DesktopLearnOverlay.DesktopLearnOverlay).captureTargetContext;
  }),
});

export const dockLearnHuddleRail = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.LEARN_OVERLAY_DOCK_HUDDLE_RAIL_CHANNEL,
  payload: Schema.UndefinedOr(Schema.NullOr(DesktopLearnTargetLockInput)),
  result: DesktopLearnOverlayState,
  handler: Effect.fn("desktop.ipc.learnOverlay.dockHuddleRail")(function* (target) {
    return yield* (yield* DesktopLearnOverlay.DesktopLearnOverlay).dockHuddleRail(target);
  }),
});

export const restoreLearnHuddleRail = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.LEARN_OVERLAY_RESTORE_HUDDLE_RAIL_CHANNEL,
  payload: Schema.Void,
  result: DesktopLearnOverlayState,
  handler: Effect.fn("desktop.ipc.learnOverlay.restoreHuddleRail")(function* () {
    return yield* (yield* DesktopLearnOverlay.DesktopLearnOverlay).restoreHuddleRail;
  }),
});
