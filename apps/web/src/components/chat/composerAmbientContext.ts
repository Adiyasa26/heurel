import type {
  KnownComposerContextRecord,
  OrchestrationMessageContext,
} from "@heurel/contracts/composerContext";
import {
  formatComposerContextHref,
  formatComposerContextReference,
} from "@heurel/shared/composerContextReferences";
import { createContext, type ReactNode, use } from "react";

import type { ComposerBannerStackItem } from "./ComposerBannerStack";

/**
 * Context a host surface attaches to every turn its embedded composer sends, without the
 * learner adding it (Heurel's tutor sends the module and hint rung this way).
 */
export interface ComposerAmbientContextValue {
  /** Read at send time, so the record reflects the host's state when the turn leaves. */
  readonly readRecord: () => KnownComposerContextRecord | null;
  /** Extra banners the host shows above the composer. */
  readonly bannerItems?: ReadonlyArray<ComposerBannerStackItem> | undefined;
  /** Host actions in the composer's ⋯ menu, which then stays on screen. */
  readonly menuItems?: ReadonlyArray<ComposerAmbientMenuItem> | undefined;
  /** Extra host actions in the composer's attach menu beside the file picker. */
  readonly attachMenuItems?: ReadonlyArray<ComposerAmbientMenuItem> | undefined;
  /**
   * When true and the active model reports `capabilities.imageInput === false`, outgoing turns
   * drop image attachments and preserve any captured-window `source` text as a fallback note.
   */
  readonly dropImagesWhenUnsupported?: boolean | undefined;
}

/** One host action in the composer's ⋯ menu. */
export interface ComposerAmbientMenuItem {
  readonly id: string;
  readonly label: string;
  readonly icon?: ReactNode;
  readonly disabled?: boolean;
  readonly onSelect: () => void;
}

export const ComposerAmbientContext = createContext<ComposerAmbientContextValue | null>(null);

export function useComposerAmbientContext(): ComposerAmbientContextValue | null {
  return use(ComposerAmbientContext);
}

/** The text with a reference to `record` appended, unless it already references it. */
export function withAmbientContextReference(
  text: string,
  record: KnownComposerContextRecord | null,
): string {
  if (record === null) return text;
  if (text.includes(formatComposerContextHref(record.kind, record.contextId))) return text;
  const reference = formatComposerContextReference(record);
  return text.trim().length === 0 ? reference : `${text}\n\n${reference}`;
}

/** The message's context with `record` added, unless it already carries it. */
export function withAmbientRecord(
  context: OrchestrationMessageContext | undefined,
  record: KnownComposerContextRecord | null,
): OrchestrationMessageContext | undefined {
  if (record === null) return context;
  const records = context?.records ?? [];
  if (records.some((existing) => existing.contextId === record.contextId)) return context;
  return { version: 1, records: [...records, record] };
}
