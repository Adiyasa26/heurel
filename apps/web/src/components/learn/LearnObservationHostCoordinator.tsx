import { useLearnObservationHost } from "./useLearnObservationHost";

/** Single main-window host for desktop Hands-On observation requests; renders no UI. */
export function LearnObservationHostCoordinator() {
  useLearnObservationHost();
  return null;
}
