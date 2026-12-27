import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import {
  HEUREL_PROJECT_FILE_NAME,
  HEUREL_PROJECT_FILE_SCHEMA_URL,
  HeurelProjectFile,
} from "@heurel/contracts/heurelProjectFile";

import { LEGACY_PROJECT_FILE_NAME } from "./legacyNames.ts";
import { fromLenientJson } from "./schemaJson.ts";

export const HeurelProjectFileFromJson = fromLenientJson(HeurelProjectFile);

const decodeHeurelProjectFile = Schema.decodeExit(HeurelProjectFileFromJson);

/** Runs `read` for the project file, and for its older name when there is none. */
export const readProjectFile = <A, E, R>(
  read: (fileName: string) => Effect.Effect<A | null, E, R>,
): Effect.Effect<A | null, E, R> =>
  read(HEUREL_PROJECT_FILE_NAME).pipe(
    Effect.filterOrElse(
      (found) => found !== null,
      () => read(LEGACY_PROJECT_FILE_NAME),
    ),
  );

export function parseHeurelProjectFile(contents: string): HeurelProjectFile | null {
  const decoded = decodeHeurelProjectFile(contents);
  return Exit.isSuccess(decoded) ? decoded.value : null;
}

export function buildHeurelProjectFileJsonSchema(): Record<string, unknown> {
  const document = Schema.toJsonSchemaDocument(HeurelProjectFile, { onExcessProperty: "error" });
  const jsonSchema: Record<string, unknown> = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: HEUREL_PROJECT_FILE_SCHEMA_URL,
    ...document.schema,
  };
  if (document.definitions && Object.keys(document.definitions).length > 0) {
    jsonSchema.$defs = document.definitions;
  }
  return jsonSchema;
}
