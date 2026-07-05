#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { buildGraph } from "./parser.js";
import { saveGraph, loadGraph, DEFAULT_GRAPH_PATH } from "./graphStore.js";
import { GraphIndex } from "./queries.js";

const server = new McpServer({
  name: "codegraph-mcp",
  version: "1.0.0",
});

server.registerTool(
  "index_codebase",
  {
    title: "Index a codebase",
    description:
      "Parse a TypeScript/JavaScript codebase into a call graph and import graph, using the real TypeScript type checker for symbol resolution (not regex matching). Run this first before using any query tool.",
    inputSchema: {
      root_dir: z.string().describe("Absolute path to the codebase root to index"),
      graph_path: z
        .string()
        .optional()
        .describe(`Where to save the resulting graph (default: ${DEFAULT_GRAPH_PATH})`),
    },
  },
  async ({ root_dir, graph_path }) => {
    const graph = buildGraph(root_dir);
    saveGraph(graph, graph_path ?? DEFAULT_GRAPH_PATH);
    return {
      content: [
        {
          type: "text",
          text: `Indexed ${graph.fileCount} file(s): ${graph.symbols.length} symbol(s), ${graph.callEdges.length} call edge(s), ${graph.importEdges.length} import edge(s).`,
        },
      ],
    };
  },
);

function loadIndex(graphPath?: string): GraphIndex {
  return new GraphIndex(loadGraph(graphPath ?? DEFAULT_GRAPH_PATH));
}

const graphPathSchema = z
  .string()
  .optional()
  .describe(`Path to a previously saved graph (default: ${DEFAULT_GRAPH_PATH})`);

server.registerTool(
  "find_definition",
  {
    title: "Find where a symbol is defined",
    description: "Find the file and line where a function, method, or class is defined, by name.",
    inputSchema: { name: z.string().describe("Symbol name, e.g. 'createUser' or 'UserRepository.findById'"), graph_path: graphPathSchema },
  },
  async ({ name, graph_path }) => {
    const matches = loadIndex(graph_path).findDefinition(name);
    return { content: [{ type: "text", text: JSON.stringify(matches, null, 2) }] };
  },
);

server.registerTool(
  "find_callers",
  {
    title: "Find callers of a symbol",
    description:
      "Find every function/method that calls a given symbol, resolved via the real TypeScript type checker (handles cross-file calls correctly, not just same-file text matches). Use find_definition first to get the exact symbol id.",
    inputSchema: { symbol_id: z.string().describe("Exact symbol id from find_definition, e.g. 'userService.ts#createUser#10'"), graph_path: graphPathSchema },
  },
  async ({ symbol_id, graph_path }) => {
    const callers = loadIndex(graph_path).findCallers(symbol_id);
    return { content: [{ type: "text", text: JSON.stringify(callers, null, 2) }] };
  },
);

server.registerTool(
  "find_callees",
  {
    title: "Find what a symbol calls",
    description: "Find every function/method called from within a given symbol.",
    inputSchema: { symbol_id: z.string().describe("Exact symbol id from find_definition"), graph_path: graphPathSchema },
  },
  async ({ symbol_id, graph_path }) => {
    const callees = loadIndex(graph_path).findCallees(symbol_id);
    return { content: [{ type: "text", text: JSON.stringify(callees, null, 2) }] };
  },
);

server.registerTool(
  "get_file_dependencies",
  {
    title: "Get a file's direct import relationships",
    description: "Show what a file imports, and what imports that file, directly (one hop).",
    inputSchema: { file_path: z.string().describe("Relative file path as it appears in the graph, e.g. 'src/userService.ts'"), graph_path: graphPathSchema },
  },
  async ({ file_path, graph_path }) => {
    const deps = loadIndex(graph_path).getFileDependencies(file_path);
    return { content: [{ type: "text", text: JSON.stringify(deps, null, 2) }] };
  },
);

server.registerTool(
  "impact_analysis",
  {
    title: "Impact analysis — what depends on this file",
    description:
      "Find every file that transitively depends on a given file, directly or indirectly, up to a depth limit. Answers 'what could break if I change this file' — the main practical use case for an AI agent about to edit code.",
    inputSchema: {
      file_path: z.string().describe("Relative file path to analyze"),
      max_depth: z.number().int().min(1).max(20).optional().describe("How many hops to follow (default 5)"),
      graph_path: graphPathSchema,
    },
  },
  async ({ file_path, max_depth, graph_path }) => {
    const impacted = loadIndex(graph_path).impactAnalysis(file_path, max_depth ?? 5);
    return { content: [{ type: "text", text: JSON.stringify(impacted, null, 2) }] };
  },
);

server.registerTool(
  "get_graph_summary",
  {
    title: "Get a high-level summary of the indexed codebase",
    description: "Summary stats: file/symbol/edge counts, most-called functions, most-depended-on files.",
    inputSchema: { graph_path: graphPathSchema },
  },
  async ({ graph_path }) => {
    const summary = loadIndex(graph_path).getSummary();
    return { content: [{ type: "text", text: JSON.stringify(summary, null, 2) }] };
  },
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("codegraph-mcp server running on stdio");
}

main().catch((err) => {
  console.error("Fatal error starting server:", err);
  process.exit(1);
});
