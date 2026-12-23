import type { APIRoute } from "astro";

import { buildHeurelProjectFileJsonSchema } from "@heurel/shared/heurelProjectFile";

export const GET: APIRoute = () =>
  new Response(`${JSON.stringify(buildHeurelProjectFileJsonSchema(), null, 2)}\n`, {
    headers: { "Content-Type": "application/json" },
  });
