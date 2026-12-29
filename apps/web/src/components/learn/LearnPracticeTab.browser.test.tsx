import { EnvironmentId } from "@heurel/contracts/baseSchemas";
import type { LearnReviewPracticeSnapshotResult } from "@heurel/contracts/learn";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";
import { AppAtomRegistryProvider } from "~/rpc/atomRegistry";
import type { LearnCallResult } from "~/rpc/learn";
import { act, render } from "../../../test/render";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import { LearnPracticeTab, type PracticeSnapshotReviewRequest } from "./LearnPracticeTab";

const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const TINY_PNG_DATA_URL = `data:image/png;base64,${TINY_PNG_BASE64}`;

describe("LearnPracticeTab", () => {
  it("shows the privacy notice, blocks private URLs, hides unsafe external links, and closes cleanly", async () => {
    window.localStorage.removeItem("heurel:learn-practice-tab:privacy-dismissed");
    const onClose = vi.fn();
    await using _screen = await render(
      <SharedTooltipProvider>
        <LearnPracticeTab
          environmentId={EnvironmentId.make("env-1")}
          courseId="course-design"
          url="http://127.0.0.1:3000/"
          visible
          onClose={onClose}
        />
      </SharedTooltipProvider>,
    );

    const banner = page.getByTestId("learn-practice-tab-privacy-banner");
    await expect
      .element(
        banner.getByText("Your tutor cannot see or click here until you press 'Show my tutor'."),
      )
      .toBeVisible();
    await userEvent.click(page.getByTestId("learn-practice-tab-privacy-dismiss"));
    await expect.element(banner).not.toBeInTheDocument();

    const errorAlert = page.getByTestId("learn-practice-tab-error");
    await expect
      .element(errorAlert.getByText("Practice tabs only open public web pages."))
      .toBeVisible();
    await expect
      .element(errorAlert.getByRole("button", { name: "Open in browser" }))
      .not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Open in browser" })).toBeDisabled();

    const urlInput = page.getByLabelText("Practice URL");
    await userEvent.clear(urlInput);
    await userEvent.type(urlInput, "http://169.254.169.254/latest/meta-data/{Enter}");
    await expect.element(page.getByTestId("learn-practice-tab-address-error")).toBeVisible();

    await userEvent.click(page.getByTestId("learn-practice-tab-close"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("previews before sending, drops image on cancel, sends with Silver check, and shows vision_unsupported clearly", async () => {
    const envId = EnvironmentId.make("env-snapshot-1");
    const requests: PracticeSnapshotReviewRequest[] = [];
    let nextResult: LearnCallResult<LearnReviewPracticeSnapshotResult> = {
      ok: true,
      data: { hint: "Look at the right panel width field.", verdict: "pass", recordedCheck: true },
    };

    const { applyPreviewServerSnapshot, resetPreviewStateForTests } =
      await import("~/previewStateStore");
    const { scopeThreadRef } = await import("@heurel/client-runtime/environment");
    const { ThreadId } = await import("@heurel/contracts/baseSchemas");
    resetPreviewStateForTests();
    const threadRef = scopeThreadRef(envId, ThreadId.make("learn-practice:course-snapshot"));

    const captureSnapshot = vi.fn(async () => ({
      imageBase64: TINY_PNG_BASE64,
      mimeType: "image/png" as const,
      previewDataUrl: TINY_PNG_DATA_URL,
      sizeBytes: 68,
    }));
    const onReviewSnapshot = vi.fn(async (request: PracticeSnapshotReviewRequest) => {
      requests.push(request);
      return nextResult;
    });

    await using _screen = await render(
      <AppAtomRegistryProvider>
        <SharedTooltipProvider>
          <LearnPracticeTab
            environmentId={envId}
            courseId="course-snapshot"
            lessonSlug="first-frame"
            url="https://excalidraw.com/"
            visible
            canShowTutor
            canCheckWithPicture
            captureSnapshot={captureSnapshot}
            onReviewSnapshot={onReviewSnapshot}
            onClose={vi.fn()}
          />
        </SharedTooltipProvider>
      </AppAtomRegistryProvider>,
    );

    // Publish an active learnerOnly preview session after mount so "Show my tutor" is enabled.
    await act(() => {
      applyPreviewServerSnapshot(threadRef, {
        threadId: ThreadId.make("learn-practice:course-snapshot"),
        tabId: "tab-practice-1",
        navStatus: {
          _tag: "Success",
          url: "https://excalidraw.com/",
          title: "Excalidraw",
        },
        runtime: "server",
        learnerOnly: true,
        canGoBack: false,
        canGoForward: false,
        updatedAt: "2026-12-29T00:00:00.000Z",
      });
    });

    // 1. Click "Show my tutor" -> shows preview + privacy notice; Cancel discards without sending.
    await userEvent.click(page.getByTestId("learn-practice-show-tutor"));
    await expect.element(page.getByTestId("learn-practice-snapshot-preview")).toBeVisible();
    await expect
      .element(
        page
          .getByTestId("learn-practice-snapshot-privacy")
          .getByText(
            "This picture goes to your chosen AI provider and is not saved. Use a practice file without private info.",
          ),
      )
      .toBeVisible();
    await userEvent.click(page.getByTestId("learn-practice-snapshot-cancel"));
    await expect
      .element(page.getByTestId("learn-practice-snapshot-preview"))
      .not.toBeInTheDocument();
    expect(onReviewSnapshot).toHaveBeenCalledTimes(0);

    // 2. Capture again, enter a question + tick "Check with this picture", and Send -> shows Silver hint.
    await userEvent.click(page.getByTestId("learn-practice-show-tutor"));
    await userEvent.type(
      page.getByLabelText("Optional question for your tutor"),
      "Is my width right?",
    );
    await userEvent.click(page.getByTestId("learn-practice-snapshot-check-toggle"));
    await userEvent.click(page.getByTestId("learn-practice-snapshot-send"));

    expect(requests).toEqual([
      {
        imageBase64: TINY_PNG_BASE64,
        mimeType: "image/png",
        learnerQuestion: "Is my width right?",
        recordAsCheck: true,
      },
    ]);
    await expect
      .element(
        page
          .getByTestId("learn-practice-snapshot-hint")
          .getByText("Look at the right panel width field."),
      )
      .toBeVisible();
    await expect
      .element(
        page
          .getByTestId("learn-practice-snapshot-verdict")
          .getByText("Passed (Silver, tutor picture check)"),
      )
      .toBeVisible();

    // 3. When the chosen model does not support vision, shows the clear vision_unsupported message.
    nextResult = {
      ok: false,
      code: "vision_unsupported",
      message: "Backend error",
    };
    await userEvent.click(page.getByTestId("learn-practice-show-tutor"));
    await userEvent.click(page.getByTestId("learn-practice-snapshot-send"));
    await expect
      .element(
        page
          .getByTestId("learn-practice-snapshot-preview-error")
          .getByText(
            "Your selected tutor model doesn't support pictures. Switch to a vision-capable model to use 'Show my tutor'.",
          ),
      )
      .toBeVisible();

    // 4. When the chosen model is rate-limited, shows the typed rate_limited message clearly.
    nextResult = {
      ok: false,
      code: "rate_limited",
      message: "Rate limited",
    };
    await userEvent.click(page.getByTestId("learn-practice-snapshot-send"));
    await expect
      .element(
        page
          .getByTestId("learn-practice-snapshot-preview-error")
          .getByText(
            "Your selected tutor model is currently rate-limited. Wait or switch models in Settings.",
          ),
      )
      .toBeVisible();
  });

  it("hides 'Show my tutor' when capability/permission is off and discards stale async captures across lesson switches", async () => {
    const envId = EnvironmentId.make("env-snapshot-2");
    const { applyPreviewServerSnapshot, resetPreviewStateForTests } =
      await import("~/previewStateStore");
    const { scopeThreadRef } = await import("@heurel/client-runtime/environment");
    const { ThreadId } = await import("@heurel/contracts/baseSchemas");
    resetPreviewStateForTests();
    const threadRef = scopeThreadRef(envId, ThreadId.make("learn-practice:course-switch"));

    let resolveCapture:
      | ((
          value: {
            readonly imageBase64: string;
            readonly mimeType: "image/png";
            readonly previewDataUrl: string;
            readonly sizeBytes: number;
          } | null,
        ) => void)
      | null = null;
    const captureSnapshot = vi.fn(
      () =>
        new Promise<{
          readonly imageBase64: string;
          readonly mimeType: "image/png";
          readonly previewDataUrl: string;
          readonly sizeBytes: number;
        } | null>((resolve) => {
          resolveCapture = resolve;
        }),
    );
    const onReviewSnapshot = vi.fn(async () => ({
      ok: true as const,
      data: { hint: "late hint" },
    }));

    const tree = (props: { readonly canShowTutor: boolean; readonly lessonKey: string }) => (
      <AppAtomRegistryProvider>
        <SharedTooltipProvider>
          <LearnPracticeTab
            environmentId={envId}
            courseId="course-switch"
            lessonSlug={props.lessonKey}
            lessonKey={props.lessonKey}
            targetModelLabel="Claude (Sonnet)"
            url="https://excalidraw.com/"
            visible
            canShowTutor={props.canShowTutor}
            captureSnapshot={captureSnapshot}
            onReviewSnapshot={onReviewSnapshot}
            onClose={vi.fn()}
          />
        </SharedTooltipProvider>
      </AppAtomRegistryProvider>
    );

    await using screen = await render(tree({ canShowTutor: false, lessonKey: "lesson-1" }));
    await expect.element(page.getByTestId("learn-practice-show-tutor")).not.toBeInTheDocument();

    await screen.rerender(tree({ canShowTutor: true, lessonKey: "lesson-1" }));
    await act(() => {
      applyPreviewServerSnapshot(threadRef, {
        threadId: ThreadId.make("learn-practice:course-switch"),
        tabId: "tab-practice-switch",
        navStatus: { _tag: "Success", url: "https://excalidraw.com/", title: "Excalidraw" },
        runtime: "server",
        learnerOnly: true,
        canGoBack: false,
        canGoForward: false,
        updatedAt: "2026-12-29T00:00:00.000Z",
      });
    });

    // Start async capture on lesson-1, switch to lesson-2 before it resolves -> must NOT open preview.
    await userEvent.click(page.getByTestId("learn-practice-show-tutor"));
    await screen.rerender(tree({ canShowTutor: true, lessonKey: "lesson-2" }));
    await act(async () => {
      resolveCapture?.({
        imageBase64: TINY_PNG_BASE64,
        mimeType: "image/png",
        previewDataUrl: TINY_PNG_DATA_URL,
        sizeBytes: 68,
      });
    });
    await expect
      .element(page.getByTestId("learn-practice-snapshot-preview"))
      .not.toBeInTheDocument();
  });
});
