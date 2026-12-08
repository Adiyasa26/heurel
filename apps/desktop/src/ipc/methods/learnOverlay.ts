import {
  DesktopLearnCaptureTargetResult,
  DesktopLearnDiscoverAppsInput,
  DesktopLearnFocusTimerActionInput,
  DesktopLearnNotchInteractiveInput,
  DesktopLearnNotchPositionInput,
  DesktopLearnNotchShapeInput,
  DesktopLearnNotchUpdateInput,
  DesktopLearnOverlayState,
  DesktopLearnQuickHelp,
  DesktopLearnRequestObservationSnapshotInput,
  DesktopLearnRequestObservationSnapshotResult,
  DesktopLearnResolveObservationRequestInput,
  DesktopLearnReturnToAppInput,
  DesktopLearnShowBeaconInput,
  DesktopLearnShowBeaconResult,
  DesktopLearnSnapRegionInput,
  DesktopLearnSnapToTutorInput,
  DesktopLearnStartHandsOnInput,
  DesktopLearnTargetLockInput,
  DesktopLearnTargetWindow,
  DesktopLearnTutorModeInput,
  DesktopLearnTutorPositionInput,
  LearnDiscoveredApp,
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
  payload: Schema.UndefinedOr(DesktopLearnReturnToAppInput),
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.learnOverlay.returnToApp")(function* (input) {
    yield* (yield* DesktopLearnOverlay.DesktopLearnOverlay).returnToApp(input);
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

export const discoverLearnApps = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.LEARN_OVERLAY_DISCOVER_APPS_CHANNEL,
  payload: Schema.UndefinedOr(DesktopLearnDiscoverAppsInput),
  result: Schema.Array(LearnDiscoveredApp),
  handler: Effect.fn("desktop.ipc.learnOverlay.discoverApps")(function* (input) {
    return yield* (yield* DesktopLearnOverlay.DesktopLearnOverlay).discoverApps(input);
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

export const setLearnQuickHelp = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.LEARN_OVERLAY_SET_QUICK_HELP_CHANNEL,
  payload: Schema.NullOr(DesktopLearnQuickHelp),
  result: DesktopLearnOverlayState,
  handler: Effect.fn("desktop.ipc.learnOverlay.setQuickHelp")(function* (input) {
    return yield* (yield* DesktopLearnOverlay.DesktopLearnOverlay).setQuickHelp(input);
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

export const requestLearnObservationSnapshot = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.LEARN_OVERLAY_REQUEST_OBSERVATION_SNAPSHOT_CHANNEL,
  payload: DesktopLearnRequestObservationSnapshotInput,
  result: DesktopLearnRequestObservationSnapshotResult,
  handler: Effect.fn("desktop.ipc.learnOverlay.requestObservationSnapshot")(function* (input) {
    return yield* (yield* DesktopLearnOverlay.DesktopLearnOverlay).requestObservationSnapshot(
      input,
    );
  }),
});

export const resolveLearnObservationRequest = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.LEARN_OVERLAY_RESOLVE_OBSERVATION_REQUEST_CHANNEL,
  payload: DesktopLearnResolveObservationRequestInput,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.learnOverlay.resolveObservationRequest")(function* (input) {
    yield* (yield* DesktopLearnOverlay.DesktopLearnOverlay).resolveObservationRequest(input);
  }),
});

export const revokeLearnObservationGrant = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.LEARN_OVERLAY_REVOKE_OBSERVATION_GRANT_CHANNEL,
  payload: Schema.Void,
  result: DesktopLearnOverlayState,
  handler: Effect.fn("desktop.ipc.learnOverlay.revokeObservationGrant")(function* () {
    return yield* (yield* DesktopLearnOverlay.DesktopLearnOverlay).revokeObservationGrant;
  }),
});

export const snapLearnToTutor = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.LEARN_OVERLAY_SNAP_TO_TUTOR_CHANNEL,
  payload: Schema.UndefinedOr(DesktopLearnSnapToTutorInput),
  result: DesktopLearnCaptureTargetResult,
  handler: Effect.fn("desktop.ipc.learnOverlay.snapToTutor")(function* (input) {
    return yield* (yield* DesktopLearnOverlay.DesktopLearnOverlay).snapToTutor(input);
  }),
});

export const snapLearnRegion = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.LEARN_OVERLAY_SNAP_REGION_CHANNEL,
  payload: Schema.UndefinedOr(DesktopLearnSnapRegionInput),
  result: DesktopLearnCaptureTargetResult,
  handler: Effect.fn("desktop.ipc.learnOverlay.snapRegion")(function* (input) {
    return yield* (yield* DesktopLearnOverlay.DesktopLearnOverlay).snapRegion(input);
  }),
});

export const takeLearnSnap = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.LEARN_OVERLAY_TAKE_SNAP_CHANNEL,
  payload: Schema.Void,
  result: Schema.NullOr(DesktopLearnCaptureTargetResult),
  handler: Effect.fn("desktop.ipc.learnOverlay.takeSnap")(function* () {
    return yield* (yield* DesktopLearnOverlay.DesktopLearnOverlay).takeSnap;
  }),
});

export const showLearnBeacon = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.LEARN_OVERLAY_SHOW_BEACON_CHANNEL,
  payload: DesktopLearnShowBeaconInput,
  result: DesktopLearnShowBeaconResult,
  handler: Effect.fn("desktop.ipc.learnOverlay.showBeacon")(function* (input) {
    return yield* (yield* DesktopLearnOverlay.DesktopLearnOverlay).showBeacon(input);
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
