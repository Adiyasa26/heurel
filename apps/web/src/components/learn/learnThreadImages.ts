import type { ThreadStructure } from "@heurel/client-runtime/state/models";
import type { ChatAttachment, ChatImageAttachment } from "@heurel/contracts/chatAttachment";

import { isImageAttachment } from "~/types";

/**
 * The images the learner sent in a chat, by attachment id. The timeline's user turn items and the
 * thread's messages can each hold a message the other has paged out, so both are read.
 */
export function learnTutorThreadImages(
  projection: Pick<ThreadStructure, "messages" | "turnItems">,
): ReadonlyMap<string, ChatImageAttachment> {
  const images = new Map<string, ChatImageAttachment>();
  const add = (attachments: ReadonlyArray<ChatAttachment>) => {
    for (const attachment of attachments) {
      if (isImageAttachment(attachment)) images.set(attachment.id, attachment);
    }
  };
  for (const item of projection.turnItems) {
    if (item.type === "user_message") add(item.attachments);
  }
  for (const message of projection.messages) {
    if (message.role === "user") add(message.attachments);
  }
  return images;
}
