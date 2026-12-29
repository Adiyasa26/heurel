import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import {
  LEARN_LEARNER_PROFILE_FIELD_MAX_CHARS,
  type LearnLearnerProfile,
  type LearnUpdateProfileInput,
} from "@heurel/contracts/learn";
import { T, useGT } from "gt-react";
import { useId, useState } from "react";

import { learnProfileQuery, useLearnProfileClient } from "../../rpc/learn";
import { useEnvironments } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import {
  AlertDialog,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Spinner } from "../ui/spinner";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { useOptionalSettingsScope } from "./SettingsScopeContext";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { ALL_ENVIRONMENTS_VALUE, settingsScopeEnvironmentLabel } from "./settingsScopeAxis";
import { useSearchableSetting } from "./settingsSearch";

interface ProfileTextDraft {
  readonly background: string;
  readonly learningStyle: string;
  readonly goals: string;
}

const textFromProfile = (profile: LearnLearnerProfile): ProfileTextDraft => ({
  background: profile.background,
  learningStyle: profile.learningStyle,
  goals: profile.goals,
});

function AboutYouForm({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const baseId = useId();
  const client = useLearnProfileClient(environmentId);
  const query = useEnvironmentQuery(
    client.canRead ? learnProfileQuery({ environmentId, input: {} }) : null,
  );
  const serverProfile = query.data;
  const [savedOverride, setSavedOverride] = useState<LearnLearnerProfile | null>(null);
  const activeSaved =
    savedOverride !== null &&
    (serverProfile === null || savedOverride.updatedAt >= serverProfile.updatedAt)
      ? savedOverride
      : serverProfile;

  const [draft, setDraft] = useState<ProfileTextDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);

  if (!client.canRead) {
    return (
      <p className="px-4 py-3 text-xs text-muted-foreground">
        <T>This connection cannot read your learner profile.</T>
      </p>
    );
  }

  if (activeSaved === null) {
    if (query.error) {
      return (
        <div className="flex items-center justify-between gap-3 px-4 py-3 text-xs text-destructive">
          <p role="alert">{query.error}</p>
          <Button type="button" size="xs" variant="outline" onClick={query.refresh}>
            <T>Try again</T>
          </Button>
        </div>
      );
    }
    return (
      <div className="flex items-center gap-2 px-4 py-4 text-xs text-muted-foreground">
        <Spinner size="xs" aria-label={gt`Loading…`} />
        <T>Loading your profile…</T>
      </div>
    );
  }

  const values = draft ?? textFromProfile(activeSaved);
  const dirty =
    values.background !== activeSaved.background ||
    values.learningStyle !== activeSaved.learningStyle ||
    values.goals !== activeSaved.goals;
  const hasAnyContent =
    values.background.length > 0 ||
    values.learningStyle.length > 0 ||
    values.goals.length > 0 ||
    activeSaved.background.length > 0 ||
    activeSaved.learningStyle.length > 0 ||
    activeSaved.goals.length > 0;
  const readOnly = !client.canUpdate;

  const commit = async (next: LearnUpdateProfileInput, clearDraft: boolean) => {
    if (saving || readOnly) return;
    setSaving(true);
    setError(null);
    setSavedNotice(false);
    const result = await client.updateProfile(next);
    setSaving(false);
    if (!result.ok) {
      setError(
        result.profileProblem === "likely-secret"
          ? gt`This looks like it contains a password, token, or API key, so it was not saved. Remove any secrets and try again.`
          : result.message,
      );
      return;
    }
    setSavedOverride(result.data);
    if (clearDraft) {
      setDraft(null);
    }
    setSavedNotice(true);
  };

  const updateField = (patch: Partial<ProfileTextDraft>) => {
    setSavedNotice(false);
    setError(null);
    setDraft({ ...values, ...patch });
  };

  const toggleIncludeInAi = (checked: boolean) => {
    void commit({ ...textFromProfile(activeSaved), includeInAi: checked }, false);
  };

  const fields = [
    {
      key: "background" as const,
      id: `${baseId}-background`,
      label: gt`What you already know`,
      placeholder: gt`Languages, tools, or subjects you already use…`,
      value: values.background,
    },
    {
      key: "learningStyle" as const,
      id: `${baseId}-style`,
      label: gt`How you like to learn`,
      placeholder: gt`Examples first, concise explanations, hands-on challenges…`,
      value: values.learningStyle,
    },
    {
      key: "goals" as const,
      id: `${baseId}-goals`,
      label: gt`Your learning goals`,
      placeholder: gt`What you want to build or achieve…`,
      value: values.goals,
    },
  ];

  return (
    <>
      <p className="px-4 pt-3 pb-2 text-xs leading-relaxed text-muted-foreground">
        <T>
          Sent to your chosen AI provider when creating or tutoring courses. Leave blank if you
          prefer. Never saved in course folders or Git.
        </T>
      </p>

      <SettingsRow
        title={gt`Share with AI tutors`}
        description={gt`Pause sharing without erasing what you wrote below.`}
        control={
          <Switch
            aria-label={gt`Share with AI tutors`}
            checked={activeSaved.includeInAi}
            disabled={saving || readOnly}
            onCheckedChange={(checked) => toggleIncludeInAi(Boolean(checked))}
          />
        }
      />

      <div className="space-y-4 px-4 py-3">
        {fields.map((field) => (
          <div key={field.key} className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-2">
              <label htmlFor={field.id} className="text-xs font-medium text-foreground">
                {field.label}
              </label>
              {field.value.length > 0 ? (
                <span className="text-2xs tabular-nums text-muted-foreground">
                  {`${field.value.length} / ${LEARN_LEARNER_PROFILE_FIELD_MAX_CHARS}`}
                </span>
              ) : null}
            </div>
            <Textarea
              id={field.id}
              rows={3}
              maxLength={LEARN_LEARNER_PROFILE_FIELD_MAX_CHARS}
              placeholder={field.placeholder}
              disabled={saving || readOnly}
              value={field.value}
              onChange={(event) => updateField({ [field.key]: event.currentTarget.value })}
            />
          </div>
        ))}

        {error ? (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              disabled={!dirty || saving || readOnly}
              onClick={() => void commit({ ...values, includeInAi: activeSaved.includeInAi }, true)}
            >
              {saving ? <Spinner size="xs" /> : null}
              <T>Save</T>
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!hasAnyContent || saving || readOnly}
              onClick={() => setConfirmClearOpen(true)}
            >
              <T>Clear all</T>
            </Button>
          </div>
          {readOnly ? (
            <span className="text-xs text-muted-foreground">
              <T>This connection cannot edit your profile.</T>
            </span>
          ) : savedNotice ? (
            <span role="status" className="text-xs text-muted-foreground">
              <T>Saved</T>
            </span>
          ) : null}
        </div>
      </div>

      <AlertDialog open={confirmClearOpen} onOpenChange={setConfirmClearOpen}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <T>Clear your “About you” profile?</T>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <T>
                This empties what you already know, how you like to learn, and your learning goals.
              </T>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={() => setConfirmClearOpen(false)}
            >
              <T>Cancel</T>
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={saving}
              onClick={() => {
                setConfirmClearOpen(false);
                void commit(
                  {
                    background: "",
                    learningStyle: "",
                    goals: "",
                    includeInAi: activeSaved.includeInAi,
                  },
                  true,
                );
              }}
            >
              <T>Clear all</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}

/** Settings → Learn → About you: private learner background, style, and goals for AI tutors. */
export function LearnAboutYouSettings() {
  const gt = useGT();
  const searchable = useSearchableSetting();
  const outerScope = useOptionalSettingsScope();
  const { environments } = useEnvironments();
  const computers = environments.filter(
    (item) =>
      item.connection.phase === "connected" &&
      item.serverConfig?.environment.capabilities.learnProfile === true,
  );
  const [selected, setSelected] = useState<string | null>(null);
  const preferred =
    selected ??
    (outerScope?.search.machine && outerScope.search.machine !== ALL_ENVIRONMENTS_VALUE
      ? outerScope.search.machine
      : null);
  const current = computers.find((item) => item.environmentId === preferred) ?? computers[0];
  if (!current) return null;

  return (
    <SettingsSection
      {...searchable("learn-about-you")}
      headerAction={
        computers.length > 1 ? (
          <Select value={current.environmentId} onValueChange={setSelected}>
            <SelectTrigger size="sm" aria-label={gt`Computer`}>
              <SelectValue>{settingsScopeEnvironmentLabel(current, computers)}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {computers.map((item) => (
                <SelectItem key={item.environmentId} value={item.environmentId}>
                  {settingsScopeEnvironmentLabel(item, computers)}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        ) : undefined
      }
    >
      <AboutYouForm key={current.environmentId} environmentId={current.environmentId} />
    </SettingsSection>
  );
}
