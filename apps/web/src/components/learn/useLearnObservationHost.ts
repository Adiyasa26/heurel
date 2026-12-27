import { EnvironmentId, ThreadId } from "@heurel/contracts/baseSchemas";
import { useEffect } from "react";

import {
  desktopLearnOverlay,
  hasDesktopLearnOverlay,
  useDesktopLearnOverlayState,
} from "../../lib/desktopLearnOverlay";
import {
  respondLearnObservationRequest,
  subscribeLearnObservationRequests,
  useCanHostLearnObservation,
} from "../../rpc/learn";
import { dispatchLearnObservationRequest } from "./useLearnObservationHost.logic";

/**
 * Headless main-window bridge connecting an active desktop Hands-On session to server
 * `learn_request_snapshot` requests for its tutor thread. Opens zero streams at rest.
 */
export function useLearnObservationHost(): void {
  const overlay = useDesktopLearnOverlayState();
  const active = overlay.active;
  const environmentId = overlay.environmentId;
  const tutorThreadId = overlay.tutorThreadId;
  const canHost = useCanHostLearnObservation(
    environmentId === null ? null : EnvironmentId.make(environmentId),
  );

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- subscribes the desktop host to server observation requests while Hands-On runs
  useEffect(() => {
    if (
      !hasDesktopLearnOverlay() ||
      !active ||
      !canHost ||
      environmentId === null ||
      tutorThreadId === null
    ) {
      return;
    }
    const envId = EnvironmentId.make(environmentId);
    const threadId = ThreadId.make(tutorThreadId);
    return subscribeLearnObservationRequests({
      environmentId: envId,
      threadId,
      onRequest: (event) => {
        void dispatchLearnObservationRequest({
          event,
          requestSnapshot: (request) => desktopLearnOverlay.requestObservationSnapshot(request),
          respond: (response) => respondLearnObservationRequest({ environmentId: envId, response }),
        });
      },
    });
  }, [active, canHost, environmentId, tutorThreadId]);
}
