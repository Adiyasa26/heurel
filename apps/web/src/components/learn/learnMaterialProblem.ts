import type { LearnMaterialProblem } from "@heurel/contracts/learn";
import type { useGT } from "gt-react";

/** Sentences where a web page needs other words than a file does. */
function learnPageProblem(
  gt: ReturnType<typeof useGT>,
  code: LearnMaterialProblem,
  computer: string,
) {
  switch (code) {
    case "encrypted":
      return gt`This document needs a password.`;
    case "no-text":
      return gt`We couldn't find any text on this page.`;
    case "only-pictures":
      return gt`This document has only pictures. Heurel can't read those yet.`;
    case "unsupported":
      return gt`Heurel can't read this type of content.`;
    case "already-added":
      return gt`You already added this page.`;
    case "too-large":
      return gt`This page is larger than 16 MB.`;
    case "timeout":
      return gt`This page took too long to load.`;
    case "unreadable":
      return gt`Heurel couldn't read the text on this page.`;
    case "failed":
      return gt`Heurel could not save this page.`;
    case "no-connection":
      return gt`${{ computer }} can't connect to the internet.`;
    default:
      return undefined;
  }
}

export function learnMaterialProblem(
  gt: ReturnType<typeof useGT>,
  code: LearnMaterialProblem = "failed",
  /** Set for a web page: the name of the computer that opens it. */
  page?: { readonly computer: string },
) {
  const forPage = page && learnPageProblem(gt, code, page.computer);
  if (forPage !== undefined) return forPage;
  switch (code) {
    case "encrypted":
      return gt`This file has a password. Save it without one, then add it.`;
    case "no-text":
      return gt`There is no text in this file.`;
    case "only-pictures":
      return gt`This file has only pictures. Heurel cannot read those yet.`;
    case "convert-first":
      return gt`Save it as PDF or Word first, then add it.`;
    case "unsupported":
      return gt`Heurel cannot read this kind of file yet.`;
    case "already-added":
      return gt`You already added this file.`;
    case "too-large":
      return gt`Choose a file up to 16 MB.`;
    case "timeout":
      return gt`Reading this file took too long.`;
    case "unreadable":
      return gt`Heurel could not read this file.`;
    // Only a page can have no connection, and it has its own sentence above.
    case "no-connection":
    case "failed":
      return gt`Heurel could not save this material.`;
    case "too-many-files":
      return gt`You can add up to 10 files and web pages in total.`;
    case "too-many-courses":
      return gt`You can add up to 3 courses.`;
    case "too-much-together":
      return gt`Choose files totaling up to 100 MB.`;
    case "upload-gone":
      return gt`The upload expired. Add the file again.`;
    case "course-unreadable":
      return gt`Heurel could not read this course.`;
    case "same-course":
      return gt`Choose a different course.`;
    case "disk-full":
      return gt`Free up space on the computer that runs Heurel.`;
    // Only returned by updateConnectedCourse, which renders its own message with the course name.
    case "course-writing":
    case "not-editable":
      return gt`You cannot change this material now.`;
    case "bad-address":
      return gt`Enter a valid web address.`;
    case "private-address":
      return gt`Heurel can only open public websites.`;
    case "no-such-site":
      return gt`We couldn't find this website.`;
    case "needs-sign-in":
      return gt`You need to sign in to read this page.`;
    case "page-not-found":
      return gt`We couldn't find this page.`;
    case "site-refused":
      return gt`This website blocked Heurel.`;
    case "site-down":
      return gt`This website is unavailable right now.`;
    case "needs-browser":
      return gt`Heurel couldn't read the text on this page.`;
    case "video":
      return gt`Heurel can't read videos. You can paste a transcript.`;
  }
}
