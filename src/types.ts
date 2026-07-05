/**
 * Core data model for the codebase graph.
 *
 * Design note: symbols are identified by a stable string ID rather than by
 * reference, since the graph gets serialized to JSON between the `build`
 * and `query` steps (see graphStore.ts) — object references don't survive
 * that round trip, so everything downstream operates on IDs and a lookup
 * map instead of live AST nodes.
 */

export type SymbolKind = "function" | "method" | "class" | "arrow-function";

export interface SymbolInfo {
  id: string; // stable id: `${relativeFilePath}#${name}#${line}`
  name: string; // e.g. "handleLogin" or "UserService.findById"
  kind: SymbolKind;
  filePath: string; // relative to the scanned root
  line: number; // 1-indexed
  exported: boolean;
}

export interface CallEdge {
  callerId: string;
  calleeId: string;
}

export interface ImportEdge {
  fromFile: string; // relative path of the file containing the import
  toFile: string; // relative path of the resolved local module
  specifier: string; // the raw string written in the import, e.g. "./userService"
}

export interface CodeGraph {
  rootDir: string;
  generatedAt: string; // ISO timestamp
  fileCount: number;
  symbols: SymbolInfo[];
  callEdges: CallEdge[];
  importEdges: ImportEdge[];
  /** Import specifiers that could not be resolved to a local file (external packages, or unresolved paths). Kept for transparency, not used in graph queries. */
  externalImports: { fromFile: string; specifier: string }[];
}
