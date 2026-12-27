import type { LearnMaterialProblem } from "@heurel/contracts/learn";
import type { useGT } from "gt-react";

export function learnMaterialProblem(
  gt: ReturnType<typeof useGT>,
  code: LearnMaterialProblem = "failed",
) {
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
    case "failed":
      return gt`Heurel could not save this material.`;
    case "too-many-files":
      return gt`You can add up to 10 files.`;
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
    case "not-editable":
      return gt`You cannot change this material now.`;
  }
}
