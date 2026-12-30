import {
  LEARN_MATERIAL_MAX_COURSES,
  LEARN_MATERIAL_MAX_FILES,
  LEARN_OBSERVATION_MAX_BYTES,
  LEARN_SAVED_ROUTE_LIMIT,
  LearnChapterProblem,
  LearnMaterialProblem,
  LearnResultsIssue,
  type LearnRequestProblem,
  LearnRpcError,
  type LearnRpcErrorCode,
  type LearnSaveProblem,
} from "@heurel/contracts/learn";
import * as Schema from "effect/Schema";

export class LearnWorkspaceInvalidError extends Schema.TaggedError<LearnWorkspaceInvalidError>()(
  "LearnWorkspaceInvalidError",
  {
    workspaceRoot: Schema.String,
    reason: Schema.Literals(["not-absolute", "null-byte", "not-found", "not-directory"]),
  },
) {
  override get message(): string {
    return this.reason === "not-absolute"
      ? "The workspace root must be an absolute path."
      : this.reason === "null-byte"
        ? "The workspace root contains a null byte."
        : `The workspace root ${this.reason === "not-found" ? "does not exist" : "is not a folder"}: ${this.workspaceRoot}`;
  }
}

export class LearnPathEscapeError extends Schema.TaggedError<LearnPathEscapeError>()(
  "LearnPathEscapeError",
  {
    path: Schema.String,
    boundary: Schema.Literals(["learn-data", "workspace", "course"]),
  },
) {
  override get message(): string {
    const boundary =
      this.boundary === "learn-data"
        ? "the workspace's Learn data folder"
        : this.boundary === "course"
          ? "the course folder"
          : "the workspace";
    return `${this.path} resolves outside ${boundary}.`;
  }
}

export class LearnCourseNotFoundError extends Schema.TaggedError<LearnCourseNotFoundError>()(
  "LearnCourseNotFoundError",
  { courseDir: Schema.String },
) {
  override get message(): string {
    return `No course tree at ${this.courseDir}. Add course/LEARNING_TREE.md or start the starter course.`;
  }
}

export class LearnCourseIdMismatchError extends Schema.TaggedError<LearnCourseIdMismatchError>()(
  "LearnCourseIdMismatchError",
  { requested: Schema.String, actual: Schema.String },
) {
  override get message(): string {
    return `This workspace holds course ${this.actual}, not ${this.requested}.`;
  }
}

export class LearnNodeNotFoundError extends Schema.TaggedError<LearnNodeNotFoundError>()(
  "LearnNodeNotFoundError",
  { courseId: Schema.String, nodeSlug: Schema.String },
) {
  override get message(): string {
    return `Course ${this.courseId} has no node ${this.nodeSlug}.`;
  }
}

export class LearnPatchNotFoundError extends Schema.TaggedError<LearnPatchNotFoundError>()(
  "LearnPatchNotFoundError",
  { courseId: Schema.String, patchId: Schema.String },
) {
  override get message(): string {
    return `Course ${this.courseId} has no patch ${this.patchId}.`;
  }
}

export class LearnJournalEntryNotFoundError extends Schema.TaggedError<LearnJournalEntryNotFoundError>()(
  "LearnJournalEntryNotFoundError",
  { courseId: Schema.String, entryId: Schema.String },
) {
  override get message(): string {
    return `Course ${this.courseId} has no journal entry or proposal ${this.entryId}.`;
  }
}

export class LearnClusterNotFoundError extends Schema.TaggedError<LearnClusterNotFoundError>()(
  "LearnClusterNotFoundError",
  { courseId: Schema.String, clusterId: Schema.String },
) {
  override get message(): string {
    return `Course ${this.courseId} has no cluster ${this.clusterId}.`;
  }
}

export class LearnRouteNotFoundError extends Schema.TaggedError<LearnRouteNotFoundError>()(
  "LearnRouteNotFoundError",
  { courseId: Schema.String, routeId: Schema.String },
) {
  override get message(): string {
    return `Course ${this.courseId} has no saved route ${this.routeId}.`;
  }
}

export class LearnPatchConflictError extends Schema.TaggedError<LearnPatchConflictError>()(
  "LearnPatchConflictError",
  {
    patchId: Schema.String,
    status: Schema.String,
    action: Schema.String,
  },
) {
  override get message(): string {
    return `Patch ${this.patchId} is ${this.status}, so it cannot be ${this.action === "reanchor" ? "re-anchored" : `${this.action}ed`}.`;
  }
}

export class LearnInvalidRequestError extends Schema.TaggedError<LearnInvalidRequestError>()(
  "LearnInvalidRequestError",
  {
    reason: Schema.Literals([
      "anchor-required",
      "anchor-unresolved",
      "split-slug-taken",
      "no-node-to-check",
      "lesson-has-no-check",
      "check-cwd-missing",
      "node-locked",
      "node-not-owned",
      "observation-check-required",
      "observation-too-large",
      "twin-rep-not-ready",
      "quick-help-unavailable",
      "attachment-not-allowed",
      "attachment-needs-file-check",
      "no-twin-check",
      "wager-mismatch",
      "route-step-unknown",
      "route-steps-repeat",
      "route-inactive",
      "route-limit",
      "course-not-duplicate",
      "other-course-material",
      "material-unknown",
      "material-removed",
      "material-missing",
      "material-needs-consent",
      "web-pages-off",
      "web-pages-no-course",
      "web-pages-limit",
      "web-address-too-long",
      "web-page-secret",
      "likely-secret",
      "note-secret",
      "note-full",
      "note-changed",
      "journal-entry-not-whole",
      "private-notes-require-confirmation",
      "notes-too-long",
      "simplify-scope-too-large",
      "simplify-nothing-to-rewrite",
      "simplify-overlap",
      "simplification-unknown",
      "conflict-missing",
      "invalid-image",
      "image-too-large",
      "hands-on-prerequisite-required",
      "unlock-check-unavailable",
      "unlock-check-changed",
      "unlock-check-failed",
      "pretest-unavailable",
      "pretest-changed",
      "capstone-challenge-unavailable",
      "capstone-challenge-finished",
    ]),
    nodeSlug: Schema.optional(Schema.String),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "attachment-not-allowed":
        return "Only a learn-check upload, or a file attached to the calling thread, can be checked.";
      case "attachment-needs-file-check":
        return `Node ${this.nodeSlug ?? ""} is not checked by grading a saved file, so an uploaded file cannot check it.`;
      case "anchor-required":
        return "Re-anchoring a patch needs the new anchor.";
      case "anchor-unresolved":
        return "The anchor's text was not found in the node's material.";
      case "split-slug-taken":
        return `The course already has a node ${this.nodeSlug ?? ""}.`;
      case "lesson-has-no-check":
        return "This lesson has no check. Ask for a hint instead.";
      case "no-node-to-check":
        return "Name the node to check: no node matches that file and none is active.";
      case "check-cwd-missing":
        return "The check's working folder does not exist.";
      case "node-locked":
        return `Node ${this.nodeSlug ?? ""} is locked until its prerequisites are owned; pass recordProgress: false to try its check without recording it.`;
      case "node-not-owned":
        return `Node ${this.nodeSlug ?? ""} is not owned yet, so it has no spaced review.`;
      case "observation-check-required":
        return `Node ${this.nodeSlug ?? ""} is checked by observation, not a command: snap the target window, judge it against the node's rubric, and record the verdict with learn_record_external_check.`;
      case "observation-too-large":
        return `The accessibility observation exceeds the ${LEARN_OBSERVATION_MAX_BYTES}-byte limit.`;
      case "twin-rep-not-ready":
        return `Node ${this.nodeSlug ?? ""} has no twin rep waiting to start: pass the assisted attempt first.`;
      case "no-twin-check":
        return `Node ${this.nodeSlug ?? ""} has no twin rep check to run.`;
      case "wager-mismatch":
        return `Node ${this.nodeSlug ?? ""} has no wager with that id, or the chosen option is not one of its options.`;
      case "route-step-unknown":
        return `The course has no node ${this.nodeSlug ?? ""} to put on the route.`;
      case "route-steps-repeat":
        return `Node ${this.nodeSlug ?? ""} appears on the route more than once.`;
      case "route-inactive":
        return "That route is deactivated: reactivate it before following it.";
      case "route-limit":
        return `A course keeps at most ${LEARN_SAVED_ROUTE_LIMIT} saved routes; delete one first.`;
      case "quick-help-unavailable":
        return `Quick Help is off on node ${this.nodeSlug ?? ""}: it is locked, or a capstone that proves the course without help.`;
      case "course-not-duplicate":
        return "That folder holds the only copy of this course, so there is nothing to separate.";
      case "other-course-material":
        return "You can only read the learner's files of the course in this chat's own project folder.";
      case "material-unknown":
        return "This course has no file with that sourceId. Leave sourceId out to list its files.";
      case "material-removed":
        return "The learner removed this file, so it cannot be read any more.";
      case "material-missing":
        return "This file is not on this computer. The learner can add it again under Your material.";
      case "material-needs-consent":
        return "This file waits for the learner's permission. They can allow it under Your material.";
      case "web-pages-off":
        return "Opening web pages is switched off here. Go on without it.";
      case "web-pages-no-course":
        return "Web pages can only be opened in the chat of a course.";
      case "web-pages-limit":
        return "The limit of different web pages for this turn is reached. Go on with what you have.";
      case "web-address-too-long":
        return "This address, or the one it leads to, is too long to be opened.";
      case "web-page-secret":
        return "This page may contain a password or key, so its text is not shown.";
      case "likely-secret":
        return "Your profile text looks like it contains a password, token, or API key, so it was not saved. Remove any secrets and try again.";
      case "note-secret":
        return "This looks like it contains a password, token, or API key, so it was not saved with the course. Remove it, or keep the note private.";
      case "note-full":
        return "This thread is full. Continue in the tutor chat.";
      case "note-changed":
        return "Someone changed who can read this card. Look at the card, then try again.";
      case "journal-entry-not-whole":
        return "This journal entry is too long to keep private, or its marker is in .heurel-learn/journal.md twice. Change it there, then try again.";
      case "private-notes-require-confirmation":
        return "Some of these notes are private. Choose again whether the new course may use them.";
      case "notes-too-long":
        return "These notes are too long together. Choose fewer notes.";
      case "simplify-scope-too-large":
        return "That is too much text. Select a sentence, a paragraph, or a section.";
      case "simplify-nothing-to-rewrite":
        return "This part has no sentences to make simpler.";
      case "simplify-overlap":
        return "Part of this text has a simpler version already. Remove that one first.";
      case "simplification-unknown":
        return "This simpler version is gone. Reopen the lesson.";
      case "conflict-missing":
        return "That disagreement is gone. Reopen the course.";
      case "invalid-image":
        return "That screenshot is not a supported PNG, JPEG, or WebP image.";
      case "image-too-large":
        return "That screenshot exceeds the 2 MB size limit.";
      case "hands-on-prerequisite-required":
        return "Complete the hands-on prerequisites before opening this lesson.";
      case "unlock-check-unavailable":
        return "This lesson has no available prerequisite check.";
      case "unlock-check-changed":
        return "The prerequisites changed. Reopen the lesson to try again.";
      case "unlock-check-failed":
        return "Complete this check without help and score at least 90% to unlock the lesson.";
      case "pretest-unavailable":
        return "This course does not have enough eligible concept questions for a pretest.";
      case "pretest-changed":
        return "The pretest changed. Close and reopen it to answer the current questions.";
      case "capstone-challenge-unavailable":
        return "This lesson is not a final project that you can start early.";
      case "capstone-challenge-finished":
        return "You already passed the final project, so it stays open.";
    }
  }
}

export class LearnNoteNotFoundError extends Schema.TaggedError<LearnNoteNotFoundError>()(
  "LearnNoteNotFoundError",
  { noteId: Schema.String },
) {
  override get message(): string {
    return "That note is gone.";
  }
}

export class LearnDraftNotFoundError extends Schema.TaggedError<LearnDraftNotFoundError>()(
  "LearnDraftNotFoundError",
  { draftId: Schema.String },
) {
  override get message(): string {
    return `There is no course draft ${this.draftId}.`;
  }
}

export class LearnDraftConflictError extends Schema.TaggedError<LearnDraftConflictError>()(
  "LearnDraftConflictError",
  {
    draftId: Schema.String,
    reason: Schema.Literals([
      "not-editable",
      "pending-proposal",
      "no-proposal",
      "tutor-stopping",
      "no-tutor",
    ]),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "not-editable":
        return "This course is being created or is ready, so its plan can no longer change.";
      case "pending-proposal":
        return "Your tutor suggested an updated plan. Keep your edits or use the new plan first.";
      case "no-proposal":
        return "This draft has no course goal to generate from yet.";
      case "tutor-stopping":
        return "Your old tutor is still stopping. Try again in a moment.";
      case "no-tutor":
        return "No tutor is connected to write this course.";
    }
  }
}

export class LearnLibraryCourseNotFoundError extends Schema.TaggedError<LearnLibraryCourseNotFoundError>()(
  "LearnLibraryCourseNotFoundError",
  { courseUid: Schema.String },
) {
  override get message(): string {
    return `There is no course ${this.courseUid} in the library.`;
  }
}

export class LearnCourseConflictError extends Schema.TaggedError<LearnCourseConflictError>()(
  "LearnCourseConflictError",
  {
    courseUid: Schema.String,
    reason: Schema.Literals(["not-deletable", "duplicate", "live-run", "chapter-writing"]),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "not-deletable":
        return "This course lives outside Heurel's courses folder and cannot be deleted here.";
      case "duplicate":
        return "Separate this duplicate course before deleting it.";
      case "live-run":
        return "A tutor or authoring run is still active on this course. Stop it before deleting.";
      case "chapter-writing":
        return "A chapter is being written or paused in this course. Wait or stop it before renaming.";
    }
  }
}

export class LearnChapterWriteConflictError extends Schema.TaggedError<LearnChapterWriteConflictError>()(
  "LearnChapterWriteConflictError",
  {
    courseUid: Schema.String,
    reason: LearnChapterProblem,
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "archived":
        return "This course is archived. Restore it before writing the next chapter.";
      case "duplicate":
        return "Separate this copy of the course before writing the next chapter.";
      case "tutor-busy":
        return "Your tutor is working in this course. Try again when it is free.";
      case "tutor-stopping":
        return "Your old tutor is still stopping. Try again in a moment.";
      case "no-tutor":
        return "No tutor is connected to write this chapter.";
      case "missing-folder":
        return "This course's folder is missing.";
    }
  }
}

/** `course/tree.json` is there and is no course map, so its results belong to no lesson for now. */
export class LearnCourseMapError extends Schema.TaggedError<LearnCourseMapError>()(
  "LearnCourseMapError",
  { path: Schema.String, problem: Schema.String },
) {
  override get message(): string {
    return `${this.path} cannot be used: ${this.problem}`;
  }
}

/** The learner has a decision to make, or an update to install, before anything can be saved. */
export class LearnResultsIssueError extends Schema.TaggedError<LearnResultsIssueError>()(
  "LearnResultsIssueError",
  { issue: LearnResultsIssue },
) {
  override get message(): string {
    switch (this.issue) {
      case "other-results":
        return "Other results were found for this course. Open the course in Heurel and choose which ones to use. Nothing is saved until then.";
      case "results-missing":
        return "The latest results of this course cannot be found. Open the course in Heurel and choose which ones to use. Nothing is saved until then.";
      case "newer-app":
        return "A newer Heurel saved the results of this course. Update Heurel to use them.";
      case "update-failed":
        return "The results of this course could not be updated. Nothing was changed.";
    }
  }
}

export const LearnResultsUnavailableReason = Schema.Literals([
  "disk-full",
  "no-permission",
  "busy",
  "failed",
]);
export type LearnResultsUnavailableReason = typeof LearnResultsUnavailableReason.Type;

/** The results are there, and could not be read or saved right now. Trying again can help. */
export class LearnResultsUnavailableError extends Schema.TaggedError<LearnResultsUnavailableError>()(
  "LearnResultsUnavailableError",
  {
    operation: Schema.Literals(["read", "save"]),
    reason: LearnResultsUnavailableReason,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    const what =
      this.operation === "save"
        ? "Your results could not be saved."
        : "The results of this course cannot be opened.";
    switch (this.reason) {
      case "disk-full":
        return `${what} The disk is full.`;
      case "no-permission":
        return `${what} Heurel does not have permission to use the course folder.`;
      case "busy":
        return `${what} Another program is using this course.`;
      case "failed":
        return `${what} Try again.`;
    }
  }
}

/** The folder holds another course than the one that the answer was given in. */
export class LearnOtherCourseError extends Schema.TaggedError<LearnOtherCourseError>()(
  "LearnOtherCourseError",
  { workspaceRoot: Schema.String },
) {
  override get message(): string {
    return "This folder holds another course now, so nothing was saved. Open the course again.";
  }
}

/** The learner chose which results the course uses after the answer was given. */
export class LearnOtherResultsError extends Schema.TaggedError<LearnOtherResultsError>()(
  "LearnOtherResultsError",
  { workspaceRoot: Schema.String },
) {
  override get message(): string {
    return "Another choice of results was made for this course in the meantime, so nothing was saved. Read the lesson again.";
  }
}

/** The results changed after the learner was asked about them. */
export class LearnResultsChangedError extends Schema.TaggedError<LearnResultsChangedError>()(
  "LearnResultsChangedError",
  { workspaceRoot: Schema.String },
) {
  override get message(): string {
    return "The results of this course changed in the meantime. Choose again.";
  }
}

export class LearnMaterialNotFoundError extends Schema.TaggedError<LearnMaterialNotFoundError>()(
  "LearnMaterialNotFoundError",
  { sourceId: Schema.String },
) {
  override get message(): string {
    return "That file is not attached any more.";
  }
}

/** A file or course could not be added. */
export class LearnMaterialError extends Schema.TaggedError<LearnMaterialError>()(
  "LearnMaterialError",
  { reason: LearnMaterialProblem, cause: Schema.optional(Schema.Defect()) },
) {
  override get message(): string {
    switch (this.reason) {
      case "encrypted":
        return "This file has a password. Save it without one, then add it.";
      case "no-text":
        return "There is no text in this file.";
      case "only-pictures":
        return "This file has only pictures. Heurel cannot read those yet.";
      case "convert-first":
        return "Save it as PDF or Word first, then add it.";
      case "too-large":
        return "This file is larger than 16 MB.";
      case "timeout":
        return "Reading this file took too long.";
      case "unreadable":
        return "This file cannot be read.";
      case "unsupported":
        return "Heurel cannot read this kind of file yet.";
      case "failed":
        return "The file could not be read right now. Try again.";
      case "already-added":
        return "You already added this.";
      case "too-many-files":
        return `A course can use ${LEARN_MATERIAL_MAX_FILES} files.`;
      case "too-many-courses":
        return `A course can build on ${LEARN_MATERIAL_MAX_COURSES} of your courses.`;
      case "too-much-together":
        return "All files together can have 100 MB.";
      case "upload-gone":
        return "The upload is gone. Add the file again.";
      case "course-unreadable":
        return "This course cannot be opened right now.";
      case "course-writing":
        return "A tutor is writing in this course. Try again when it finishes.";
      case "same-course":
        return "A course cannot build on itself.";
      case "disk-full":
        return "There is not enough space on the disk.";
      case "not-editable":
        return "This course is being created, so its files cannot change now.";
      case "bad-address":
        return "Enter a valid web address.";
      case "private-address":
        return "Heurel can only open public websites.";
      case "no-such-site":
        return "This website could not be found.";
      case "no-connection":
        return "This computer cannot connect to the internet.";
      case "needs-sign-in":
        return "You need to sign in to read this page.";
      case "page-not-found":
        return "This page could not be found.";
      case "site-refused":
        return "This website blocked Heurel.";
      case "site-down":
        return "This website is unavailable right now.";
      case "needs-browser":
        return "Heurel could not read the text on this page.";
      case "video":
        return "Heurel cannot read videos.";
    }
  }
}

export class LearnStorageError extends Schema.TaggedError<LearnStorageError>()(
  "LearnStorageError",
  {
    operation: Schema.Literals(["read", "write"]),
    path: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to ${this.operation} ${this.path}.`;
  }
}

export class LearnGenerationError extends Schema.TaggedError<LearnGenerationError>()(
  "LearnGenerationError",
  {
    operation: Schema.Literals([
      "planIntake",
      "generateWarmup",
      "regenerateTitle",
      "reviewPracticeSnapshot",
      "answerMarginQuestion",
      "simplifyPassage",
      "proposeSourcePatches",
      "compareSources",
      "checkFreshness",
    ]),
    reason: Schema.Literals([
      "provider_unavailable",
      "vision_unsupported",
      "rate_limited",
      "invalid_output",
      "timeout",
      "failed",
    ]),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    if (this.operation === "answerMarginQuestion" || this.operation === "simplifyPassage") {
      const isAnswer = this.operation === "answerMarginQuestion";
      switch (this.reason) {
        case "rate_limited":
          return "The selected model is currently rate-limited. Wait or choose another one.";
        case "provider_unavailable":
          return "The selected model is not available right now. Check Settings → Providers and try again.";
        case "timeout":
          return `${isAnswer ? "Answering" : "Making this simpler"} took too long. Try again.`;
        default:
          return isAnswer
            ? "The question could not be answered. Try again."
            : "This part could not be made simpler. Try again.";
      }
    }
    if (this.operation === "compareSources") {
      switch (this.reason) {
        case "provider_unavailable":
          return "No AI provider is available to compare the sources. Enable a provider in Settings.";
        case "timeout":
          return "Comparing took too long. Try again.";
        case "rate_limited":
          return "The selected model is currently rate-limited. Wait or choose another one.";
        case "invalid_output":
        case "vision_unsupported":
        case "failed":
          return "Failed to compare the sources. Try again.";
      }
    }
    if (this.operation === "checkFreshness") {
      switch (this.reason) {
        case "provider_unavailable":
          return "Something this course was written from has changed, but no AI provider is available to compare it with your lessons. Enable a provider in Settings.";
        case "timeout":
          return "Checking your lessons took too long. Try again.";
        case "rate_limited":
          return "The selected model is currently rate-limited. Wait or choose another one.";
        case "invalid_output":
        case "vision_unsupported":
        case "failed":
          return "Something this course was written from has changed, but your lessons could not be checked. Try again.";
      }
    }
    if (this.operation === "proposeSourcePatches") {
      switch (this.reason) {
        case "provider_unavailable":
          return "No AI provider is available to read this source. Enable a provider in Settings.";
        case "timeout":
          return "Reading this source took too long. Try again.";
        case "invalid_output":
          return "The model returned unusable suggestions. Try again.";
        case "vision_unsupported":
        case "failed":
          return "Failed to get suggestions from this source. Try again.";
        case "rate_limited":
          return "The selected model is currently rate-limited. Wait or choose another one.";
      }
    }
    switch (this.reason) {
      case "vision_unsupported":
        return "Your selected tutor model doesn't support pictures. Switch to a vision-capable model to use 'Show my tutor'.";
      case "rate_limited":
        return "Your selected tutor model is currently rate-limited. Wait or switch models in Settings.";
      case "provider_unavailable":
        return this.operation === "planIntake"
          ? "No text generation provider is available to plan this course. Enable a provider in Settings."
          : this.operation === "regenerateTitle"
            ? "No text generation provider is available to name this course. Enable a provider in Settings."
            : this.operation === "reviewPracticeSnapshot"
              ? "Your selected tutor model is not available right now. Check Settings → Providers and try again."
              : "No text generation provider is available to build this warm-up. Enable a provider in Settings.";
      case "timeout":
        return this.operation === "planIntake"
          ? "Planning took too long. Try again."
          : this.operation === "regenerateTitle"
            ? "Generating a title took too long. Try again."
            : this.operation === "reviewPracticeSnapshot"
              ? "Reviewing the picture took too long. Try again."
              : "Building the warm-up took too long. Try again.";
      case "invalid_output":
        return this.operation === "planIntake"
          ? "The model returned an unusable intake plan. Try again."
          : this.operation === "regenerateTitle"
            ? "The model returned an unusable course title. Try again."
            : this.operation === "reviewPracticeSnapshot"
              ? "The model returned an unusable picture hint. Try again."
              : "The model returned an unsafe or invalid warm-up widget. Try again.";
      case "failed":
        return this.operation === "planIntake"
          ? "Failed to plan this course intake. Try again."
          : this.operation === "regenerateTitle"
            ? "Failed to generate a new course title. Try again."
            : this.operation === "reviewPracticeSnapshot"
              ? "Failed to review the practice picture. Try again."
              : "Failed to build the warm-up activity. Try again.";
    }
  }
}

export type LearnError =
  | LearnWorkspaceInvalidError
  | LearnPathEscapeError
  | LearnCourseNotFoundError
  | LearnCourseIdMismatchError
  | LearnNodeNotFoundError
  | LearnPatchNotFoundError
  | LearnJournalEntryNotFoundError
  | LearnClusterNotFoundError
  | LearnRouteNotFoundError
  | LearnPatchConflictError
  | LearnInvalidRequestError
  | LearnNoteNotFoundError
  | LearnMaterialNotFoundError
  | LearnMaterialError
  | LearnStorageError
  | LearnGenerationError
  | LearnDraftNotFoundError
  | LearnDraftConflictError
  | LearnLibraryCourseNotFoundError
  | LearnCourseConflictError
  | LearnChapterWriteConflictError
  | LearnCourseMapError
  | LearnResultsIssueError
  | LearnResultsUnavailableError
  | LearnOtherCourseError
  | LearnOtherResultsError
  | LearnResultsChangedError;

const RPC_CODES = {
  LearnWorkspaceInvalidError: "invalid_request",
  LearnPathEscapeError: "invalid_request",
  LearnCourseNotFoundError: "not_found",
  LearnCourseIdMismatchError: "invalid_request",
  LearnNodeNotFoundError: "not_found",
  LearnPatchNotFoundError: "not_found",
  LearnJournalEntryNotFoundError: "not_found",
  LearnClusterNotFoundError: "not_found",
  LearnRouteNotFoundError: "not_found",
  LearnPatchConflictError: "conflict",
  LearnInvalidRequestError: "invalid_request",
  LearnNoteNotFoundError: "not_found",
  LearnMaterialNotFoundError: "not_found",
  LearnMaterialError: "invalid_request",
  LearnStorageError: "unavailable",
  LearnGenerationError: "unavailable",
  LearnDraftNotFoundError: "not_found",
  LearnDraftConflictError: "conflict",
  LearnLibraryCourseNotFoundError: "not_found",
  LearnCourseConflictError: "conflict",
  LearnChapterWriteConflictError: "conflict",
  LearnCourseMapError: "invalid_request",
  LearnResultsIssueError: "conflict",
  LearnResultsUnavailableError: "unavailable",
  LearnOtherCourseError: "conflict",
  LearnOtherResultsError: "conflict",
  LearnResultsChangedError: "conflict",
} as const satisfies Record<LearnError["_tag"], LearnRpcErrorCode>;

const saveProblemOf = (error: LearnError): LearnSaveProblem | undefined => {
  switch (error._tag) {
    case "LearnResultsIssueError":
      return error.issue;
    case "LearnResultsUnavailableError":
      return error.reason;
    case "LearnOtherCourseError":
    case "LearnCourseIdMismatchError":
      return "other-course";
    case "LearnOtherResultsError":
      return "results-changed";
    case "LearnCourseMapError":
    case "LearnCourseNotFoundError":
      return "course-unreadable";
    case "LearnWorkspaceInvalidError":
      return error.reason === "not-found" ? "course-unreadable" : undefined;
    case "LearnStorageError":
      return "failed";
    default:
      return undefined;
  }
};

const requestProblemOf = (error: LearnError): LearnRequestProblem | undefined => {
  if (error._tag === "LearnMaterialError" && error.reason === "course-writing") {
    return error.reason;
  }
  if (error._tag !== "LearnInvalidRequestError") return undefined;
  switch (error.reason) {
    case "note-secret":
      return "likely-secret";
    case "node-locked":
    case "anchor-unresolved":
    case "note-full":
    case "note-changed":
    case "journal-entry-not-whole":
    case "private-notes-require-confirmation":
    case "simplify-scope-too-large":
    case "simplify-nothing-to-rewrite":
    case "simplify-overlap":
    case "material-needs-consent":
    case "material-missing":
    case "conflict-missing":
      return error.reason;
    default:
      return undefined;
  }
};

/** Messages are built from each error's own attributes, never its cause, so clients may see them. */
export const toLearnRpcError = (error: LearnError) => {
  const requestProblem = requestProblemOf(error);
  const saveProblem = saveProblemOf(error);
  const code: LearnRpcErrorCode =
    error._tag === "LearnGenerationError" &&
    (error.reason === "vision_unsupported" || error.reason === "rate_limited")
      ? error.reason
      : RPC_CODES[error._tag];
  return new LearnRpcError({
    code,
    message: error.message,
    ...(saveProblem === undefined ? {} : { saveProblem }),
    ...(requestProblem === undefined ? {} : { requestProblem }),
    ...(error._tag === "LearnMaterialError" ? { materialProblem: error.reason } : {}),
    ...(error._tag === "LearnDraftConflictError" &&
    (error.reason === "tutor-stopping" || error.reason === "no-tutor")
      ? { draftProblem: error.reason }
      : {}),
    ...(error._tag === "LearnChapterWriteConflictError" ? { chapterProblem: error.reason } : {}),
    ...(error._tag === "LearnInvalidRequestError" && error.reason === "likely-secret"
      ? { profileProblem: "likely-secret" as const }
      : {}),
  });
};
