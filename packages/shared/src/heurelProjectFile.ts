import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import {
  HeurelProjectFile,
  HEUREL_PROJECT_FILE_SCHEMA_URL,
} from "@heurel/contracts/heurelProjectFile";

import { fromLenientJson } from "./schemaJson.ts";

export const HeurelProjectFileFromJson = fromLenientJson(HeurelProjectFile);

const decodeHeurelProjectFile = Schema.decodeExit(HeurelProjectFileFromJson);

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
