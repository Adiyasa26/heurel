import type { LearnVisualPrimitiveSpec as Spec } from "@heurel/contracts/learn";
import { T, useGT } from "gt-react";
import { useId, useState } from "react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import { LearnDataFigureView } from "./LearnDataFigure";

type Visual<K extends Spec["kind"]> = Extract<Spec, { kind: K }>;

function StateMemoryDiffView({ spec }: { readonly spec: Visual<"state-memory-diff"> }) {
  const gt = useGT();
  const [index, setIndex] = useState(0);
  const frame = spec.frames[index] ?? spec.frames[0];
  if (!frame) return null;
  const labels = {
    changed: gt`Changed`,
    unchanged: gt`Unchanged`,
    zero: gt`Zero`,
    missing: gt`Missing`,
    aliased: gt`Aliased`,
  };
  return (
    <>
      <div className="flex flex-wrap gap-1">
        {spec.frames.map((item, i) => (
          <Button
            key={item.id}
            size="xs"
            variant={item === frame ? "default" : "outline"}
            aria-pressed={item === frame}
            onClick={() => setIndex(i)}
          >
            {item.label}
          </Button>
        ))}
      </div>
      <div aria-live="polite" className="grid gap-2">
        <dl className="divide-y rounded-lg border">
          {frame.slots.map((slot) => (
            <div
              key={slot.name}
              className="flex flex-wrap items-center gap-x-4 gap-y-1 p-2 font-mono text-xs"
            >
              <dt className="font-semibold">{slot.name}</dt>
              <dd className="flex flex-1 flex-wrap items-center gap-2">
                {slot.value}
                {slot.address ? (
                  <code className="text-muted-foreground">{slot.address}</code>
                ) : null}
                {slot.pointsTo ? <span className="text-primary">→ {slot.pointsTo}</span> : null}
                {slot.status ? (
                  <Badge size="sm" variant={slot.status === "changed" ? "warning" : "outline"}>
                    {labels[slot.status]}
                  </Badge>
                ) : null}
              </dd>
            </div>
          ))}
        </dl>
        {frame.caption}
      </div>
    </>
  );
}

function ExecutionTimelineScrubber({ spec }: { readonly spec: Visual<"execution-timeline"> }) {
  const gt = useGT();
  const [index, setIndex] = useState(0);
  const current = Math.min(index, spec.steps.length - 1);
  const step = spec.steps[current];
  if (!step) return null;
  return (
    <>
      <div className="flex items-center gap-3">
        <Button
          size="xs"
          variant="outline"
          disabled={!current}
          onClick={() => setIndex(current - 1)}
        >
          <T>Previous</T>
        </Button>
        <input
          className="min-w-0 flex-1 accent-primary"
          type="range"
          aria-label={spec.title}
          aria-valuetext={step.label}
          min={0}
          max={spec.steps.length - 1}
          value={current}
          onChange={(e) => setIndex(e.currentTarget.valueAsNumber)}
        />
        <Button
          size="xs"
          variant="outline"
          disabled={current === spec.steps.length - 1}
          onClick={() => setIndex(current + 1)}
        >
          <T>Next</T>
        </Button>
      </div>
      {spec.code ? (
        <pre className="overflow-auto rounded-lg bg-muted py-2 text-xs">
          <code>
            {spec.code.split("\n").map((line, i) => (
              <span
                key={`${i + 1}:${line}`}
                aria-current={i + 1 === step.activeLine ? "step" : undefined}
                className="block min-h-4 w-max min-w-full px-3 aria-current:bg-primary/15 aria-current:font-bold"
              >
                {line}
              </span>
            ))}
          </code>
        </pre>
      ) : null}
      <div aria-live="polite" className="grid gap-1">
        <div className="flex items-center gap-2">
          <strong>{step.label}</strong>
          {step.outcome ? (
            <Badge
              variant={
                step.outcome === "ok" ? "success" : step.outcome === "warn" ? "warning" : "error"
              }
            >
              {{ ok: gt`OK`, warn: gt`Warning`, error: gt`Error` }[step.outcome]}
            </Badge>
          ) : null}
        </div>
        <code>{step.stateSummary}</code>
        {step.caption}
      </div>
    </>
  );
}

type Explorer = Visual<"causal-parameter-explorer">;
function valuesFor(spec: Explorer, values: Readonly<Record<string, number>>) {
  return Object.fromEntries(
    spec.parameters.map((p) => {
      const raw = Object.hasOwn(values, p.id) ? (values[p.id] ?? p.defaultValue) : p.defaultValue;
      const ticks = Math.min(
        Math.floor((p.max - p.min) / p.step + 1e-9),
        Math.max(0, Math.round((raw - p.min) / p.step)),
      );
      return [p.id, Math.min(p.max, Number((p.min + ticks * p.step).toPrecision(14)))];
    }),
  );
}
function evaluate(spec: Explorer, values: Readonly<Record<string, number>>) {
  return spec.rules?.find((rule) =>
    rule.when.every(({ parameterId, op, value }) => {
      const n = values[parameterId];
      if (typeof n !== "number") return false;
      switch (op) {
        case "lt":
          return n < value;
        case "lte":
          return n <= value;
        case "gt":
          return n > value;
        case "gte":
          return n >= value;
        case "eq":
          return n === value;
      }
    }),
  )?.outcomeId;
}

function CausalParameterExplorer({ spec }: { readonly spec: Explorer }) {
  const name = useId();
  const [prediction, setPrediction] = useState<string>();
  const [overrides, setOverrides] = useState<Record<string, number>>({});
  const values = valuesFor(spec, overrides);
  const actual = prediction ? evaluate(spec, values) : undefined;
  return (
    <>
      <fieldset>
        <legend className="font-medium">
          <T>Predict before changing</T>
        </legend>
        <p>{spec.predictPrompt}</p>
        <div className="mt-2 grid gap-1">
          {spec.outcomes.map((o) => (
            <label key={o.id} className="flex cursor-pointer items-center gap-2">
              <input
                type="radio"
                name={name}
                checked={prediction === o.id}
                disabled={!!prediction}
                onChange={() => setPrediction(o.id)}
              />
              {o.label}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset disabled={!prediction} className="grid gap-2 disabled:opacity-60">
        {spec.parameters.map((p) => (
          <label key={p.id} className="grid gap-1">
            <span className="flex justify-between gap-2">
              {p.label}
              <output className="font-mono">
                {values[p.id]} {p.unit}
              </output>
            </span>
            <input
              type="range"
              aria-label={p.label}
              min={p.min}
              max={p.max}
              step={p.step}
              value={values[p.id]}
              onChange={(e) =>
                setOverrides({ ...overrides, [p.id]: e.currentTarget.valueAsNumber })
              }
            />
          </label>
        ))}
        <div className="flex flex-wrap gap-1">
          {spec.presets?.map((p) => (
            <Button
              key={p.id}
              disabled={!prediction}
              size="xs"
              variant="outline"
              onClick={() => setOverrides(p.values)}
            >
              {p.label}
            </Button>
          ))}
        </div>
      </fieldset>
      {prediction ? (
        <div aria-live="polite" className="grid gap-2">
          {spec.outcomes.map((o) => (
            <div
              key={o.id}
              className={cn(
                "rounded-lg border p-2",
                actual === o.id && "border-primary bg-primary/5",
              )}
            >
              <div className="flex flex-wrap items-center gap-2 font-medium">
                {o.label}
                {prediction === o.id ? (
                  <Badge variant="outline">
                    <T>Prediction</T>
                  </Badge>
                ) : null}
                {actual === o.id ? (
                  <Badge>
                    <T>Outcome</T>
                  </Badge>
                ) : null}
              </div>
              <p>{o.description}</p>
              <code>{o.thresholdHint}</code>
            </div>
          ))}
          {!spec.outcomes.some((o) => o.id === actual) ? <T>No matching rule</T> : null}
          <Button
            size="xs"
            variant="outline"
            onClick={() => {
              setPrediction(undefined);
              setOverrides({});
            }}
          >
            <T>Reset</T>
          </Button>
        </div>
      ) : null}
    </>
  );
}

export function LearnVisualPrimitives({
  specs,
}: {
  readonly specs: ReadonlyArray<Spec> | undefined;
}) {
  return specs?.map((spec) => (
    <section
      key={spec.id}
      aria-label={spec.title}
      className="mx-auto grid w-full max-w-2xl grid-cols-1 gap-3 rounded-xl border bg-card p-4 text-sm wrap-anywhere"
    >
      <header>
        <h3 className="font-semibold">{spec.title}</h3>
        <p className="text-muted-foreground">{spec.summary}</p>
      </header>
      {spec.kind === "state-memory-diff" ? (
        <StateMemoryDiffView spec={spec} />
      ) : spec.kind === "execution-timeline" ? (
        <ExecutionTimelineScrubber spec={spec} />
      ) : spec.kind === "data-figure" ? (
        <LearnDataFigureView spec={spec} />
      ) : (
        <CausalParameterExplorer spec={spec} />
      )}
    </section>
  ));
}
