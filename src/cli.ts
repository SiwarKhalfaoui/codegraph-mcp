#!/usr/bin/env node
import { buildGraph } from "./parser.js";
import { saveGraph, loadGraph, DEFAULT_GRAPH_PATH } from "./graphStore.js";
import { GraphIndex } from "./queries.js";
import { exportImportGraphMermaid, exportCallGraphMermaid } from "./mermaid.js";
import { writeFileSync } from "node:fs";

function printUsage() {
  console.log(`codegraph — index and query a TypeScript/JavaScript codebase as a graph

Usage:
  codegraph index <rootDir> [--out <path>]
  codegraph summary [--graph <path>]
  codegraph find-definition <name> [--graph <path>]
  codegraph find-callers <symbolId> [--graph <path>]
  codegraph find-callees <symbolId> [--graph <path>]
  codegraph deps <filePath> [--graph <path>]
  codegraph impact <filePath> [--graph <path>] [--depth <n>]
  codegraph export-mermaid <imports|calls> [--graph <path>] [--out <path>]

Default graph path: ${DEFAULT_GRAPH_PATH}`);
}

function getFlag(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  return idx >= 0 ? args[idx + 1] : undefined;
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);

  if (!command || command === "--help" || command === "-h") {
    printUsage();
    return;
  }

  if (command === "index") {
    const rootDir = rest[0];
    if (!rootDir) {
      console.error("Usage: codegraph index <rootDir> [--out <path>]");
      process.exitCode = 1;
      return;
    }
    const outPath = getFlag(rest, "--out") ?? DEFAULT_GRAPH_PATH;
    console.log(`Indexing ${rootDir} ...`);
    const graph = buildGraph(rootDir);
    saveGraph(graph, outPath);
    console.log(
      `Indexed ${graph.fileCount} file(s): ${graph.symbols.length} symbol(s), ${graph.callEdges.length} call edge(s), ${graph.importEdges.length} import edge(s).`,
    );
    console.log(`Graph written to ${outPath}`);
    return;
  }

  const graphPath = getFlag(rest, "--graph") ?? DEFAULT_GRAPH_PATH;
  const graph = loadGraph(graphPath);
  const index = new GraphIndex(graph);

  switch (command) {
    case "summary": {
      console.log(JSON.stringify(index.getSummary(), null, 2));
      break;
    }
    case "find-definition": {
      const name = rest[0];
      console.log(JSON.stringify(index.findDefinition(name), null, 2));
      break;
    }
    case "find-callers": {
      const symbolId = rest[0];
      console.log(JSON.stringify(index.findCallers(symbolId), null, 2));
      break;
    }
    case "find-callees": {
      const symbolId = rest[0];
      console.log(JSON.stringify(index.findCallees(symbolId), null, 2));
      break;
    }
    case "deps": {
      const filePath = rest[0];
      console.log(JSON.stringify(index.getFileDependencies(filePath), null, 2));
      break;
    }
    case "impact": {
      const filePath = rest[0];
      const depth = Number(getFlag(rest, "--depth") ?? "5");
      console.log(JSON.stringify(index.impactAnalysis(filePath, depth), null, 2));
      break;
    }
    case "export-mermaid": {
      const kind = rest[0];
      const outPath = getFlag(rest, "--out");
      const mermaid = kind === "calls" ? exportCallGraphMermaid(graph) : exportImportGraphMermaid(graph);
      if (outPath) {
        writeFileSync(outPath, mermaid, "utf-8");
        console.log(`Mermaid diagram written to ${outPath}`);
      } else {
        console.log(mermaid);
      }
      break;
    }
    default:
      printUsage();
      process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("codegraph failed:", err instanceof Error ? err.message : err);
  process.exitCode = 2;
});
