import { describe, expect, it } from "vite-plus/test";
import type { EnvironmentProject } from "@heurel/client-runtime/state/models";
import type { EnvironmentConnectionPhase } from "@heurel/client-runtime/connection";
import { EnvironmentId } from "@heurel/contracts/baseSchemas";
import { pullRequestFallbackEnvironment } from "./pullRequestEnvironmentFallback";

const project = (environmentId: string, id: string, canonicalKey: string) =>
  ({
    environmentId,
    id,
    repositoryIdentity: { canonicalKey },
  }) as unknown as EnvironmentProject;

const projects = [
  project("laptop", "heurel", "github.com/adiyasa26/heurel"),
  project("desktop", "other", "github.com/adiyasa26/other"),
  project("server", "heurel-copy", "github.com/adiyasa26/heurel"),
];
const target = {
  environmentId: "laptop",
  projectId: "heurel",
  repository: "adiyasa26/heurel",
  host: "github.com",
};
const environment = (
  environmentId: string,
  connectionState: EnvironmentConnectionPhase = "connected",
  isEnabled = true,
) => ({ environmentId: EnvironmentId.make(environmentId), connectionState, isEnabled });

describe("pullRequestFallbackEnvironment", () => {
  it("moves to a connected copy of the repository when the original is down", () => {
    expect(
      pullRequestFallbackEnvironment(target, projects, [
        environment("desktop"),
        environment("server"),
      ]),
    ).toEqual({ environmentId: "server", projectId: "heurel-copy" });
  });

  it("stays put while the original is connected or nothing else holds the repository", () => {
    expect(
      pullRequestFallbackEnvironment(target, projects, [
        environment("laptop"),
        environment("server"),
      ]),
    ).toBe(null);
    expect(pullRequestFallbackEnvironment(target, projects, [environment("desktop")])).toBe(null);
  });
});
