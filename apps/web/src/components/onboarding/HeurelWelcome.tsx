import { offersWebPageReader } from "@heurel/client-runtime/web-page-reader";
import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import { T, useGT } from "gt-react";
import { ArrowRightIcon, BookOpenIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { isElectron } from "../../env";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { completeOnboarding } from "../../onboarding/firstRun";
import { HeurelLogo } from "../HeurelLogo";
import { LearnPaperStack } from "../learn/LearnPaperStack";
import { ReaderDetails, ReaderExplanation, useWebPageReader } from "../learn/WebPageReader";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { Button, InlineButton } from "../ui/button";
import { SidebarInset } from "../ui/sidebar";
import { WelcomeAppearance } from "./WelcomeAppearance";
import { WelcomeLearningPreview } from "./WelcomeLearningPreview";
import { WelcomeTutorPicker } from "./WelcomeTutorPicker";

function focusHeading(heading: HTMLHeadingElement | null) {
  heading?.focus({ preventScroll: true });
}

export function HeurelWelcome({
  environmentId,
  onDone,
  children,
}: {
  readonly environmentId: EnvironmentId;
  readonly onDone: () => void | Promise<void>;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const reader = useWebPageReader(environmentId);
  const [offer, setOffer] = useState<boolean | null>(null);
  const [step, setStep] = useState(1);
  const [installed, setInstalled] = useState(false);
  if (offer === null && (!reader.loading || step > 1)) {
    setOffer(
      offersWebPageReader({
        status: reader.status,
        wasOffered: reader.offered,
        canChangeSettings: reader.writable,
      }),
    );
  }
  const total = offer ? 4 : 3;
  const readerStep = offer && step === 3;
  const chooseReader = async (action: "install" | "skip") => {
    if (!(await reader.run(action))) return;
    setInstalled(action === "install");
    setStep(4);
  };
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const finish = async () => {
    if (saving) return;
    setSaving(true);
    setFailed(false);
    try {
      await completeOnboarding();
      await onDone();
    } catch {
      setSaving(false);
      setFailed(true);
    }
  };

  return (
    <SidebarInset
      {...workspaceAreaProps("home", 1, gt`Welcome`)}
      role="main"
      className="h-dvh min-h-0 overflow-hidden"
    >
      {isElectron ? <WorkspacePageHeader electron /> : null}
      <div
        className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both text-foreground"
        key={step}
      >
        <div className="mx-auto flex min-h-full max-w-6xl flex-col gap-10 px-6 py-7 sm:px-12 sm:py-10">
          <header className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 font-serif text-2xl tracking-tight">
              <HeurelLogo
                className="size-8 rounded-md"
                backgroundColor="var(--primary)"
                markColor="var(--primary-foreground)"
              />
              <T>Heurel</T>
            </div>
            {offer !== null && (
              <div role="status" className="flex items-center gap-3 text-xs text-muted-foreground">
                {gt`Step ${{ step }} of ${{ total }}`}
                <span className="flex gap-1" aria-hidden="true">
                  {(offer ? [1, 2, 3, 4] : [1, 2, 3]).map((index) => (
                    <span
                      key={index}
                      className={
                        index <= step
                          ? "h-1 w-5 rounded-full bg-primary"
                          : "h-1 w-5 rounded-full bg-border"
                      }
                    />
                  ))}
                </span>
              </div>
            )}
          </header>
          {step === 1 ? (
            <section className="my-auto grid items-center gap-8 md:grid-cols-2 lg:gap-14">
              <div aria-hidden="true" className="mx-auto w-52 md:order-last md:w-80">
                <LearnPaperStack
                  seed="first-course"
                  title={gt`New course`}
                  status="draft"
                  size="desk"
                />
              </div>
              <div>
                <h1
                  ref={focusHeading}
                  tabIndex={-1}
                  data-slot="learn-welcome-title"
                  className="font-serif text-4xl leading-tight tracking-tight text-balance sm:text-5xl lg:text-6xl"
                >
                  <T>What would you like to understand?</T>
                </h1>
                <p className="mt-5 max-w-md text-base leading-relaxed text-pretty text-muted-foreground">
                  <T>
                    Start with a question. Your tutor will help you shape a course, explore each
                    lesson and make sense of tricky passages.
                  </T>
                </p>
                <div className="mt-8 flex flex-wrap items-center gap-3">
                  <Button size="lg" onClick={() => setStep(2)}>
                    <T>Get started</T>
                    <ArrowRightIcon />
                  </Button>
                  <WelcomeLearningPreview />
                </div>
              </div>
            </section>
          ) : (
            <section className="mx-auto my-auto grid w-full max-w-xl gap-6">
              <div className="space-y-3">
                <h1
                  ref={focusHeading}
                  tabIndex={-1}
                  data-slot="learn-welcome-title"
                  className="font-serif text-4xl tracking-tight sm:text-5xl"
                >
                  {step === 2
                    ? gt`Choose your tutor`
                    : readerStep
                      ? gt`Read more web pages`
                      : gt`Make it yours`}
                </h1>
                <p className="text-base leading-relaxed text-muted-foreground">
                  {step === 2 ? (
                    gt`Connect an account you already use. You can also set up a tutor later in Settings.`
                  ) : readerStep ? (
                    <ReaderExplanation computer={reader.computer} />
                  ) : (
                    gt`Choose how your lessons look. System follows your device as it changes between light and dark.`
                  )}
                </p>
              </div>
              {step === 2 ? (
                <WelcomeTutorPicker
                  environmentId={environmentId}
                  onBack={() => setStep(1)}
                  onNext={() => setStep(3)}
                />
              ) : readerStep ? (
                <>
                  <div className="rounded-xl border bg-muted/30 p-4 text-sm">
                    <p className="mb-1 font-medium">{gt`Optional`}</p>
                    <ReaderDetails reader={reader} />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <InlineButton tone="muted" disabled={reader.busy} onClick={() => setStep(2)}>
                      <T>Back</T>
                    </InlineButton>
                    <div className="grid auto-cols-fr grid-flow-col gap-2">
                      {reader.writable && reader.view?.actions.includes("install") ? (
                        <>
                          <Button
                            size="lg"
                            variant="outline"
                            disabled={reader.busy}
                            onClick={() => void chooseReader("skip")}
                          >{gt`Skip`}</Button>
                          <Button
                            size="lg"
                            variant="outline"
                            disabled={reader.busy}
                            onClick={() => void chooseReader("install")}
                          >{gt`Install`}</Button>
                        </>
                      ) : (
                        <Button
                          size="lg"
                          disabled={reader.busy}
                          onClick={() => setStep(4)}
                        >{gt`Continue`}</Button>
                      )}
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <WelcomeAppearance />
                  {installed && (
                    <p role="status" className="text-sm text-muted-foreground">
                      {reader.status?.work?.type === "downloading"
                        ? gt`Downloading on ${{ computer: reader.computer }}. See Settings → Learn.`
                        : reader.status?.enabled && reader.status.copy && !reader.status.work
                          ? gt`Ready on ${{ computer: reader.computer }}.`
                          : gt`See Settings → Learn for details.`}
                    </p>
                  )}
                  {failed ? (
                    <p role="alert" className="text-sm text-destructive">
                      <T>Your settings could not be saved. Try again.</T>
                    </p>
                  ) : null}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <InlineButton tone="muted" disabled={saving} onClick={() => setStep(total - 1)}>
                      <T>Back</T>
                    </InlineButton>
                    <Button size="lg" disabled={saving} onClick={() => void finish()}>
                      <BookOpenIcon />
                      <T>Open my library</T>
                    </Button>
                  </div>
                </>
              )}
            </section>
          )}
          <footer>{children}</footer>
        </div>
      </div>
    </SidebarInset>
  );
}
