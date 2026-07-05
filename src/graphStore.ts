import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { CodeGraph } from "./types.js";

export const DEFAULT_GRAPH_PATH = ".codegraph/graph.json";

export function saveGraph(graph: CodeGraph, outputPath: string = DEFAULT_GRAPH_PATH): void {
  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, JSON.stringify(graph, null, 2), "utf-8");
}

export function loadGraph(inputPath: string = DEFAULT_GRAPH_PATH): CodeGraph {
  const raw = readFileSync(inputPath, "utf-8");
  return JSON.parse(raw) as CodeGraph;
}
