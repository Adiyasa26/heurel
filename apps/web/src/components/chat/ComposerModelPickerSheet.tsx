import { RegistryContext } from "@effect/atom-react";
import { rankModelPickerSearch } from "@heurel/client-runtime/model-search";
import { selectableProviderOptionChoices } from "@heurel/client-runtime/model-traits";
import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import { ANTIGRAVITY_DEFAULT_MODEL, type ProviderOptionDescriptor } from "@heurel/contracts/model";
import type { ProviderDriverKind, ProviderInstanceId } from "@heurel/contracts/providerInstance";
import type { RuntimeMode } from "@heurel/contracts/providerPolicy";
import { resolveSelectableModel } from "@heurel/shared/model";
import { T, useGT, useMessages } from "gt-react";
import {
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  ListFilterIcon,
  SearchIcon,
  StarIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useContext, useEffect, useEffectEvent, useRef, useState } from "react";
import { createPortal } from "react-dom";

import {
  useEnvironmentModelPreferences,
  useToggleEnvironmentModelFavorite,
} from "~/hooks/useSettings";
import { cn } from "~/lib/utils";
import { providerModelKey, sortProviderModelItems } from "@heurel/client-runtime/model-ordering";
import {
  isProviderInstancePickerReady,
  isProviderInstancePickerVisible,
  type ProviderInstanceEntry,
  shouldShowInstanceBadge,
} from "../../providerInstances";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { Switch } from "../ui/switch";
import { ComposerControl, type ComposerControlSize } from "./ComposerControl";
import type { RuntimeModeOption } from "./ComposerFooterControls";
import { composerFloatingLayerProps } from "./composerEventScope";
import { resolveModelPickerSelectedModel } from "./ModelPickerContent";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import {
  getDisplayModelName,
  getTriggerDisplayModelName,
  type ModelEsque,
} from "./providerIconUtils";
import {
  getTraitsSectionVisibility,
  type TraitsSelectionInput,
  useTraitsSelection,
} from "./TraitsPicker";

type SelectDescriptor = Extract<ProviderOptionDescriptor, { type: "select" }>;

const GROUPED_CARD =
  "overflow-hidden rounded-xl border border-border/70 bg-card divide-y divide-border/50";
const CARD_ROW =
  "flex min-h-11 w-full cursor-pointer items-center gap-3 px-3 py-2 text-left text-sm outline-none hover:bg-control-hover focus-visible:bg-control-hover disabled:cursor-not-allowed disabled:opacity-64";

interface ComposerModelPickerSheetModelProps {
  readonly environmentId: EnvironmentId | null;
  readonly activeInstanceId: ProviderInstanceId;
  readonly model: string;
  readonly lockedProvider: ProviderDriverKind | null;
  readonly lockedContinuationGroupKey: string | null;
  readonly instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly modelOptionsByInstance: ReadonlyMap<ProviderInstanceId, ReadonlyArray<ModelEsque>>;
  readonly getModelDisabledReason?:
    | ((instanceId: ProviderInstanceId, model: string) => string | null)
    | undefined;
  readonly onSelectModel: (instanceId: ProviderInstanceId, model: string) => void;
  readonly traits: TraitsSelectionInput | null;
  readonly runtimeMode: RuntimeMode;
  readonly runtimeModeOptions: ReadonlyArray<RuntimeModeOption>;
  readonly onRuntimeModeChange: (mode: RuntimeMode) => void;
}

interface ComposerModelPickerSheetProps extends ComposerModelPickerSheetModelProps {
  /** Covers this element; without one the sheet covers the window. */
  readonly portalContainer: HTMLElement | null;
  readonly onClose: () => void;
}

/** The composer's model trigger for a sheet host: the same pill, opening the sheet over the host. */
export function ComposerModelPickerSheetTrigger(
  props: ComposerModelPickerSheetModelProps & {
    readonly portalContainer: HTMLElement | null;
    readonly open: boolean;
    readonly onOpenChange: (open: boolean) => void;
    readonly disabled: boolean;
    readonly size: ComposerControlSize;
    readonly className?: string | undefined;
    readonly triggerSuffix: ReactNode;
    readonly triggerDetail: string | null;
  },
) {
  const gt = useGT();
  const activeEntry =
    props.instanceEntries.find((entry) => entry.instanceId === props.activeInstanceId) ?? null;
  const selectedModel = resolveModelPickerSelectedModel({
    driverKind: activeEntry?.driverKind,
    model: props.model,
    options: props.modelOptionsByInstance.get(props.activeInstanceId) ?? [],
  });
  const label = selectedModel
    ? getTriggerDisplayModelName(selectedModel, activeEntry?.driverKind)
    : props.model === ANTIGRAVITY_DEFAULT_MODEL || props.model === ""
      ? gt`Choose model`
      : props.model;
  return (
    <>
      <ComposerControl
        type="button"
        size={props.size}
        data-chat-provider-model-picker="true"
        data-popup-open={props.open || undefined}
        aria-haspopup="dialog"
        aria-expanded={props.open}
        aria-label={[label, props.triggerDetail].filter(Boolean).join(", ")}
        disabled={props.disabled}
        className={cn("min-w-0 shrink justify-between whitespace-nowrap", props.className)}
        onClick={() => props.onOpenChange(!props.open)}
      >
        <span
          className={cn(
            "flex min-w-0 flex-1 items-center",
            props.size === "xs" ? "gap-1" : "gap-1.5",
          )}
        >
          {activeEntry ? (
            <span data-chat-provider-model-picker-icon className="contents">
              <ProviderInstanceIcon
                driverKind={activeEntry.driverKind}
                displayName={activeEntry.displayName}
                accentColor={activeEntry.accentColor}
                acpRegistryAgentId={activeEntry.acpRegistryAgentId}
                acpRegistryIconUrl={activeEntry.acpRegistryIconUrl}
                showBadge={shouldShowInstanceBadge(activeEntry, props.instanceEntries)}
                className="size-4"
                iconClassName="size-4"
                badgeClassName="right-[-0.125rem] bottom-[-0.125rem] h-3 min-w-3 px-0.5 text-5xs"
              />
            </span>
          ) : null}
          <span
            data-chat-provider-model-picker-label="true"
            className="min-w-0 max-w-40 flex-1 overflow-hidden truncate"
          >
            {label}
          </span>
          {props.triggerSuffix}
        </span>
      </ComposerControl>
      {props.open ? (
        <ComposerModelPickerSheet {...props} onClose={() => props.onOpenChange(false)} />
      ) : null}
    </>
  );
}

type SheetScreen =
  | { readonly kind: "main" }
  | { readonly kind: "choice"; readonly descriptorId: string }
  | { readonly kind: "runtime" };

type SheetModel = {
  readonly slug: string;
  readonly name: string;
  readonly shortName?: string | undefined;
  readonly subProvider?: string | undefined;
  readonly isDefault?: boolean | undefined;
  readonly isLegacy?: boolean | undefined;
  readonly instanceId: ProviderInstanceId;
  readonly entry: ProviderInstanceEntry;
  readonly isFavorite: boolean;
};

/**
 * The model picker as a full-surface sheet, after the mobile app's: providers as collapsible
 * groups of models, then the model's options, each nested choice one screen deeper.
 */
function ComposerModelPickerSheet(props: ComposerModelPickerSheetProps) {
  const gt = useGT();
  const messages = useMessages();
  const {
    environmentId,
    activeInstanceId,
    instanceEntries,
    modelOptionsByInstance,
    lockedProvider,
    lockedContinuationGroupKey,
    onClose,
  } = props;
  const [screen, setScreen] = useState<SheetScreen>({ kind: "main" });
  const [query, setQuery] = useState("");
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [providerFilter, setProviderFilter] = useState<ProviderInstanceId | "all">("all");
  const [showLegacy, setShowLegacy] = useState(false);
  const [expanded, setExpanded] = useState<ReadonlySet<ProviderInstanceId>>(
    () => new Set([activeInstanceId]),
  );
  const searchRef = useRef<HTMLInputElement>(null);
  const { favorites } = useEnvironmentModelPreferences(environmentId);
  const toggleFavorite = useToggleEnvironmentModelFavorite(environmentId);

  const registry = useContext(RegistryContext);
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const onOpened = useEffectEvent(() => {
    if (!window.matchMedia("(pointer: coarse)").matches) {
      searchRef.current?.focus({ preventScroll: true });
    }
    if (environmentId === null) return;
    // An older server drops the field and probes every provider.
    const config = registry.get(serverEnvironment.configValueAtom(environmentId));
    if (config?.environment.capabilities.modelCatalogRefresh !== true) return;
    void refreshProviders({ environmentId, input: { modelCatalogOnly: true } });
  });
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- the sheet mounts only while open, so mounting is when it takes focus and asks the server for newly released models
  useEffect(() => onOpened(), []);

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    // A menu inside the sheet closes itself first.
    if (document.querySelector("[data-model-picker-sheet-menu]") !== null) return;
    event.preventDefault();
    event.stopPropagation();
    if (screen.kind === "main") onClose();
    else setScreen({ kind: "main" });
  });
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- capture-phase window listener so Escape steps back through the sheet before the composer sees it
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKeyDown(event);
    window.addEventListener("keydown", listener, true);
    return () => window.removeEventListener("keydown", listener, true);
  }, []);

  const matchesLock = (entry: ProviderInstanceEntry) =>
    lockedProvider === null ||
    (entry.driverKind === lockedProvider &&
      (!lockedContinuationGroupKey || entry.continuationGroupKey === lockedContinuationGroupKey));
  const visibleEntries = instanceEntries.filter(
    (entry) => isProviderInstancePickerVisible(entry) && matchesLock(entry),
  );
  const activeEntry = instanceEntries.find((entry) => entry.instanceId === activeInstanceId);
  const activeSlug =
    resolveModelPickerSelectedModel({
      driverKind: activeEntry?.driverKind,
      model: props.model,
      options: modelOptionsByInstance.get(activeInstanceId) ?? [],
    })?.slug ?? props.model;
  const favoriteKeys = new Set(
    favorites.map((favorite) => providerModelKey(favorite.provider, favorite.model)),
  );
  const isSelected = (model: Pick<SheetModel, "instanceId" | "slug">) =>
    model.instanceId === activeInstanceId && model.slug === activeSlug;

  const allModels: ReadonlyArray<SheetModel> = visibleEntries.flatMap((entry) =>
    (modelOptionsByInstance.get(entry.instanceId) ?? []).flatMap((option) => {
      if (entry.driverKind === "antigravity" && option.slug === ANTIGRAVITY_DEFAULT_MODEL) {
        return [];
      }
      const current = entry.instanceId === activeInstanceId && option.slug === activeSlug;
      if (!isProviderInstancePickerReady(entry) && !current) return [];
      return [
        {
          slug: option.slug,
          name: option.name,
          shortName: option.shortName,
          subProvider: option.subProvider,
          isDefault: option.isDefault,
          isLegacy: option.isLegacy,
          instanceId: entry.instanceId,
          entry,
          isFavorite: favoriteKeys.has(providerModelKey(entry.instanceId, option.slug)),
        },
      ];
    }),
  );
  const hasLegacyModels = allModels.some((model) => model.isLegacy && !model.isFavorite);
  const filtered = allModels.filter(
    (model) =>
      (providerFilter === "all" || model.instanceId === providerFilter) &&
      (!favoritesOnly || model.isFavorite) &&
      (showLegacy || !model.isLegacy || model.isFavorite || isSelected(model)),
  );
  const searching = query.trim().length > 0;
  const ordered = searching
    ? rankModelPickerSearch(filtered, query, (model) => ({
        name: model.name,
        slug: model.slug,
        ...(model.shortName ? { shortName: model.shortName } : {}),
        ...(model.subProvider ? { subProvider: model.subProvider } : {}),
        driverKind: model.entry.driverKind,
        providerDisplayName: model.entry.displayName,
        isFavorite: model.isFavorite,
      }))
    : sortProviderModelItems(filtered, { favoriteModelKeys: favoriteKeys, groupFavorites: true });
  const groups = visibleEntries.flatMap((entry) => {
    const models = ordered.filter((model) => model.instanceId === entry.instanceId);
    return models.length === 0 ? [] : [{ entry, models }];
  });

  const pickModel = (model: SheetModel) => {
    if (props.getModelDisabledReason?.(model.instanceId, model.slug)) return;
    const resolved = resolveSelectableModel(
      model.entry.driverKind,
      model.slug,
      modelOptionsByInstance.get(model.instanceId) ?? [],
    );
    if (resolved) props.onSelectModel(model.instanceId, resolved);
  };
  const toggleGroup = (instanceId: ProviderInstanceId) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (!next.delete(instanceId)) next.add(instanceId);
      return next;
    });

  const traitsVisibility = props.traits
    ? getTraitsSectionVisibility({ ...props.traits, resolve: messages })
    : null;
  const showTraits =
    props.traits !== null &&
    traitsVisibility !== null &&
    traitsVisibility.hasAnyControls &&
    !traitsVisibility.modelIsUnavailable;
  const runtimeOption = props.runtimeModeOptions.find(
    (option) => option.mode === props.runtimeMode,
  );
  const goMain = () => setScreen({ kind: "main" });

  const sheet = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={gt`Choose model`}
      data-model-picker-sheet=""
      {...composerFloatingLayerProps}
      className={cn(
        "z-50 flex flex-col bg-background text-foreground",
        props.portalContainer ? "absolute inset-0" : "fixed inset-0",
      )}
      // The sheet is a React child of the composer; typing in its search must not reach it.
      onKeyDown={(event) => event.stopPropagation()}
    >
      {screen.kind === "main" ? (
        <>
          <div className="flex h-12 shrink-0 items-center gap-1.5 border-b border-border/70 px-2">
            <Button size="icon-sm" variant="ghost" aria-label={gt`Close`} onClick={onClose}>
              <XIcon />
            </Button>
            <InputGroup className="min-w-0 flex-1">
              <InputGroupAddon align="inline-start">
                <SearchIcon aria-hidden="true" />
              </InputGroupAddon>
              <InputGroupInput
                ref={searchRef}
                type="search"
                value={query}
                placeholder={gt`Search models`}
                aria-label={gt`Search models`}
                onChange={(event) => setQuery(event.target.value)}
              />
              {query !== "" ? (
                <InputGroupAddon align="inline-end">
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={gt`Clear search`}
                    onClick={() => {
                      setQuery("");
                      searchRef.current?.focus();
                    }}
                  >
                    <XIcon />
                  </Button>
                </InputGroupAddon>
              ) : null}
            </InputGroup>
            <Menu modal={false}>
              <MenuTrigger
                render={
                  <Button
                    size="icon-sm"
                    variant={favoritesOnly || providerFilter !== "all" ? "secondary" : "ghost"}
                    aria-label={gt`Filter models`}
                  />
                }
              >
                <ListFilterIcon />
              </MenuTrigger>
              <MenuPopup
                align="end"
                data-model-picker-sheet-menu=""
                {...composerFloatingLayerProps}
              >
                <MenuCheckboxItem
                  checked={favoritesOnly}
                  onCheckedChange={setFavoritesOnly}
                  variant="switch"
                >
                  <T>Favorites only</T>
                </MenuCheckboxItem>
                {hasLegacyModels ? (
                  <MenuCheckboxItem
                    checked={showLegacy}
                    onCheckedChange={setShowLegacy}
                    variant="switch"
                  >
                    <T>Show legacy models</T>
                  </MenuCheckboxItem>
                ) : null}
                <MenuSeparator />
                <MenuGroup>
                  <MenuGroupLabel>{gt`Provider`}</MenuGroupLabel>
                  <MenuRadioGroup
                    value={providerFilter}
                    onValueChange={(value: ProviderInstanceId | "all") => setProviderFilter(value)}
                  >
                    <MenuRadioItem value="all">{gt`All providers`}</MenuRadioItem>
                    {visibleEntries.map((entry) => (
                      <MenuRadioItem key={entry.instanceId} value={entry.instanceId}>
                        {entry.displayName}
                      </MenuRadioItem>
                    ))}
                  </MenuRadioGroup>
                </MenuGroup>
              </MenuPopup>
            </Menu>
            <Button size="sm" variant="ghost" onClick={onClose}>
              {gt`Done`}
            </Button>
          </div>
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain p-3">
            {groups.length === 0 ? (
              <p className="px-1 py-6 text-center text-sm text-muted-foreground">
                {gt`No models found`}
              </p>
            ) : null}
            {groups.map(({ entry, models }) => {
              const open = searching || expanded.has(entry.instanceId);
              return (
                <section key={entry.instanceId} className="flex flex-col gap-1.5">
                  <button
                    type="button"
                    aria-expanded={open}
                    className="flex cursor-pointer items-center gap-2 rounded-md px-1 py-1 text-left text-sm font-medium outline-none hover:bg-control-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    onClick={() => toggleGroup(entry.instanceId)}
                  >
                    <ProviderInstanceIcon
                      driverKind={entry.driverKind}
                      displayName={entry.displayName}
                      accentColor={entry.accentColor}
                      acpRegistryAgentId={entry.acpRegistryAgentId}
                      acpRegistryIconUrl={entry.acpRegistryIconUrl}
                      className="size-4"
                      iconClassName="size-4"
                    />
                    <span className="min-w-0 flex-1 truncate">{entry.displayName}</span>
                    {open ? null : (
                      <span className="rounded-full bg-muted px-1.5 text-xs text-muted-foreground tabular-nums">
                        {models.length}
                      </span>
                    )}
                    {open ? (
                      <ChevronUpIcon aria-hidden="true" className="size-4 text-muted-foreground" />
                    ) : (
                      <ChevronDownIcon
                        aria-hidden="true"
                        className="size-4 text-muted-foreground"
                      />
                    )}
                  </button>
                  {open ? (
                    <div role="radiogroup" aria-label={entry.displayName} className={GROUPED_CARD}>
                      {models.map((model) => (
                        <SheetModelRow
                          key={model.slug}
                          model={model}
                          selected={isSelected(model)}
                          disabledReason={
                            props.getModelDisabledReason?.(model.instanceId, model.slug) ?? null
                          }
                          onPick={() => pickModel(model)}
                          onToggleFavorite={() => void toggleFavorite(model.instanceId, model.slug)}
                        />
                      ))}
                    </div>
                  ) : null}
                </section>
              );
            })}
            {showTraits || runtimeOption ? (
              <section className="flex flex-col gap-1.5">
                <h3 className="px-1 text-sm font-medium">
                  {gt({ context: "heading for model options" })`Options`}
                </h3>
                <div className={GROUPED_CARD}>
                  {showTraits && props.traits ? (
                    <SheetTraitRows
                      traits={props.traits}
                      onOpenChoice={(descriptorId) => setScreen({ kind: "choice", descriptorId })}
                    />
                  ) : null}
                  {runtimeOption ? (
                    <button
                      type="button"
                      className={CARD_ROW}
                      onClick={() => setScreen({ kind: "runtime" })}
                    >
                      <span className="min-w-0 flex-1 truncate">{gt`Runtime`}</span>
                      <span className="truncate text-muted-foreground">{runtimeOption.label}</span>
                      <ChevronRightIcon
                        aria-hidden="true"
                        className="size-4 shrink-0 text-muted-foreground"
                      />
                    </button>
                  ) : null}
                </div>
              </section>
            ) : null}
          </div>
        </>
      ) : screen.kind === "choice" && props.traits ? (
        <SheetTraitChoiceScreen
          traits={props.traits}
          descriptorId={screen.descriptorId}
          onBack={goMain}
          onDone={onClose}
        />
      ) : (
        <SheetSubScreen title={gt`Runtime`} onBack={goMain} onDone={onClose}>
          {props.runtimeModeOptions.map((option) => (
            <SheetChoiceRow
              key={option.mode}
              label={option.label}
              description={option.disabledReason ?? option.description}
              selected={option.mode === props.runtimeMode}
              disabled={option.disabledReason !== undefined}
              onPick={() => {
                if (option.mode !== props.runtimeMode) props.onRuntimeModeChange(option.mode);
                goMain();
              }}
            />
          ))}
        </SheetSubScreen>
      )}
    </div>
  );

  return createPortal(sheet, props.portalContainer ?? document.body);
}

function RadioMark({ selected }: { readonly selected: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-4.5 shrink-0 items-center justify-center rounded-full border-2",
        selected ? "border-primary" : "border-muted-foreground/40",
      )}
    >
      {selected ? <span className="size-2 rounded-full bg-primary" /> : null}
    </span>
  );
}

function SheetModelRow(props: {
  readonly model: SheetModel;
  readonly selected: boolean;
  readonly disabledReason: string | null;
  readonly onPick: () => void;
  readonly onToggleFavorite: () => void;
}) {
  const gt = useGT();
  const { model } = props;
  return (
    <div className="flex items-center">
      <button
        type="button"
        role="radio"
        aria-checked={props.selected}
        disabled={props.disabledReason !== null}
        className={cn(CARD_ROW, "min-w-0 flex-1")}
        onClick={props.onPick}
      >
        <RadioMark selected={props.selected} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate">{getDisplayModelName(model)}</span>
          {props.disabledReason ? (
            <span className="line-clamp-2 text-xs text-muted-foreground">
              {props.disabledReason}
            </span>
          ) : null}
        </span>
        {model.isDefault ? (
          <span className="shrink-0 text-xs text-muted-foreground">
            {gt({ context: "marks the default option" })`Default`}
          </span>
        ) : null}
      </button>
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label={model.isFavorite ? gt`Remove from favorites` : gt`Add to favorites`}
        aria-pressed={model.isFavorite}
        onClick={(event) => {
          event.stopPropagation();
          props.onToggleFavorite();
        }}
      >
        <StarIcon className={cn(model.isFavorite && "fill-current text-warning")} />
      </Button>
    </div>
  );
}

/** The model's own options: a select opens its choices on a screen, a toggle flips in place. */
function SheetTraitRows(props: {
  readonly traits: TraitsSelectionInput;
  readonly onOpenChoice: (descriptorId: string) => void;
}) {
  const gt = useGT();
  const traits = useTraitsSelection(props.traits);
  return (
    <>
      {traits.selectDescriptors.map((descriptor) => {
        const current = selectableProviderOptionChoices(descriptor).find(
          (choice) => choice.id === traits.selectValue(descriptor),
        );
        return (
          <button
            key={descriptor.id}
            type="button"
            className={CARD_ROW}
            onClick={() => props.onOpenChoice(descriptor.id)}
          >
            <span className="min-w-0 flex-1 truncate">{descriptor.label}</span>
            <span className="truncate text-muted-foreground">
              {current?.label ?? traits.currentLabel(descriptor) ?? ""}
            </span>
            <ChevronRightIcon
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground"
            />
          </button>
        );
      })}
      {traits.booleanDescriptors.map((descriptor) => (
        <label key={descriptor.id} className={CARD_ROW}>
          <span className="min-w-0 flex-1 truncate">{descriptor.label}</span>
          <Switch
            checked={descriptor.currentValue === true}
            onCheckedChange={(next) => traits.changeBoolean(descriptor.id, next)}
            aria-label={descriptor.label}
          />
          <span className="sr-only">
            {descriptor.currentValue === true
              ? gt({ context: "option state" })`On`
              : gt({ context: "option state" })`Off`}
          </span>
        </label>
      ))}
    </>
  );
}

function SheetTraitChoiceScreen(props: {
  readonly traits: TraitsSelectionInput;
  readonly descriptorId: string;
  readonly onBack: () => void;
  readonly onDone: () => void;
}) {
  const traits = useTraitsSelection(props.traits);
  const descriptor: SelectDescriptor | undefined = traits.selectDescriptors.find(
    (candidate) => candidate.id === props.descriptorId,
  );
  if (!descriptor) {
    return <SheetSubScreen title="" onBack={props.onBack} onDone={props.onDone} />;
  }
  const value = traits.selectValue(descriptor);
  // An Ultrathink prompt owns the primary select until the word leaves the prompt.
  const locked =
    traits.ultrathinkInBodyText && descriptor.id === traits.primarySelectDescriptor?.id;
  return (
    <SheetSubScreen title={descriptor.label} onBack={props.onBack} onDone={props.onDone}>
      {selectableProviderOptionChoices(descriptor).map((choice) => (
        <SheetChoiceRow
          key={choice.id}
          label={choice.label}
          description={choice.description}
          selected={choice.id === value}
          disabled={locked}
          onPick={() => {
            if (choice.id !== value) traits.changeSelect(descriptor, choice.id);
            props.onBack();
          }}
        />
      ))}
    </SheetSubScreen>
  );
}

function SheetSubScreen(props: {
  readonly title: string;
  readonly onBack: () => void;
  readonly onDone: () => void;
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  return (
    <>
      <div className="flex h-12 shrink-0 items-center gap-1.5 border-b border-border/70 px-2">
        <Button size="icon-sm" variant="ghost" aria-label={gt`Back`} onClick={props.onBack}>
          <ChevronLeftIcon />
        </Button>
        <h3 className="min-w-0 flex-1 truncate text-center text-sm font-medium">{props.title}</h3>
        <Button size="sm" variant="ghost" onClick={props.onDone}>
          {gt`Done`}
        </Button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain p-3">
        <div role="radiogroup" aria-label={props.title} className={GROUPED_CARD}>
          {props.children}
        </div>
      </div>
    </>
  );
}

function SheetChoiceRow(props: {
  readonly label: string;
  readonly description?: string | undefined;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly onPick: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={props.selected}
      disabled={props.disabled}
      className={CARD_ROW}
      onClick={props.onPick}
    >
      <RadioMark selected={props.selected} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate">{props.label}</span>
        {props.description ? (
          <span className="line-clamp-2 text-xs text-muted-foreground">{props.description}</span>
        ) : null}
      </span>
    </button>
  );
}
