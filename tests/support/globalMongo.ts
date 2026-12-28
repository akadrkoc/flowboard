import type { TestProject } from "vitest/node";
import { startMongo } from "./localMongo";

declare module "vitest" {
  export interface ProvidedContext {
    mongoUri: string;
  }
}

/** Vitest global setup: one MongoDB per project run, shared with the test files. */
export default async function setup(project: TestProject) {
  const mongo = await startMongo();
  project.provide("mongoUri", mongo.uriFor("flowboard-test"));
  return () => mongo.stop();
}
