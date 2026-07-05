import type { CodeGraph, SymbolInfo } from "./types.js";

/**
 * Wraps a loaded CodeGraph with fast in-memory lookup indices. Built once
 * per query session (cheap — even a large repo's graph is small enough to
 * hold entirely in memory) rather than re-scanning arrays on every call.
 */
export class GraphIndex {
  private readonly byId = new Map<string, SymbolInfo>();
  private readonly byName = new Map<string, SymbolInfo[]>();
  /** calleeId -> caller SymbolInfo[] */
  private readonly callers = new Map<string, SymbolInfo[]>();
  /** callerId -> callee SymbolInfo[] */
  private readonly callees = new Map<string, SymbolInfo[]>();
  /** file -> files it imports (relative paths) */
  private readonly importsOf = new Map<string, string[]>();
  /** file -> files that import it (relative paths) — the reverse edge, needed for impact analysis */
  private readonly importedBy = new Map<string, string[]>();

  constructor(public readonly graph: CodeGraph) {
    for (const symbol of graph.symbols) {
      this.byId.set(symbol.id, symbol);
      const list = this.byName.get(symbol.name) ?? [];
      list.push(symbol);
      this.byName.set(symbol.name, list);
    }

    for (const edge of graph.callEdges) {
      const caller = this.byId.get(edge.callerId);
      const callee = this.byId.get(edge.calleeId);
      if (!caller || !callee) continue;

      const callerList = this.callers.get(edge.calleeId) ?? [];
      callerList.push(caller);
      this.callers.set(edge.calleeId, callerList);

      const calleeList = this.callees.get(edge.callerId) ?? [];
      calleeList.push(callee);
      this.callees.set(edge.callerId, calleeList);
    }

    for (const edge of graph.importEdges) {
      const outList = this.importsOf.get(edge.fromFile) ?? [];
      outList.push(edge.toFile);
      this.importsOf.set(edge.fromFile, outList);

      const inList = this.importedBy.get(edge.toFile) ?? [];
      inList.push(edge.fromFile);
      this.importedBy.set(edge.toFile, inList);
    }
  }

  /** Find all symbols with this exact name (name collisions across files are returned as multiple matches, not merged). */
  findDefinition(name: string): SymbolInfo[] {
    return this.byName.get(name) ?? [];
  }

  /** Who calls this symbol, by exact symbol id (get the id from findDefinition first). */
  findCallers(symbolId: string): SymbolInfo[] {
    return this.callers.get(symbolId) ?? [];
  }

  /** What does this symbol call, by exact symbol id. */
  findCallees(symbolId: string): SymbolInfo[] {
    return this.callees.get(symbolId) ?? [];
  }

  /** Direct import relationships for a file, in both directions. */
  getFileDependencies(filePath: string): { imports: string[]; importedBy: string[] } {
    return {
      imports: this.importsOf.get(filePath) ?? [],
      importedBy: this.importedBy.get(filePath) ?? [],
    };
  }

  /**
   * Transitive closure of files that would be affected by a change to
   * `filePath` — i.e. everything that depends on it, directly or
   * indirectly, up to `maxDepth` hops. This is the actual "what would
   * break if I change this" answer, not just the direct importers.
   */
  impactAnalysis(filePath: string, maxDepth = 5): { file: string; depth: number }[] {
    const visited = new Map<string, number>();
    const queue: { file: string; depth: number }[] = [{ file: filePath, depth: 0 }];

    while (queue.length > 0) {
      const { file, depth } = queue.shift()!;
      if (depth > maxDepth) continue;
      if (visited.has(file) && visited.get(file)! <= depth) continue;
      visited.set(file, depth);

      const dependents = this.importedBy.get(file) ?? [];
      for (const dependent of dependents) {
        queue.push({ file: dependent, depth: depth + 1 });
      }
    }

    visited.delete(filePath); // don't report the file itself as "affected by itself"
    return [...visited.entries()]
      .map(([file, depth]) => ({ file, depth }))
      .sort((a, b) => a.depth - b.depth);
  }

  getSummary() {
    const callCountBySymbol = new Map<string, number>();
    for (const edge of this.graph.callEdges) {
      callCountBySymbol.set(edge.calleeId, (callCountBySymbol.get(edge.calleeId) ?? 0) + 1);
    }
    const mostCalled = [...callCountBySymbol.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([id, count]) => ({ symbol: this.byId.get(id), callCount: count }))
      .filter((entry) => entry.symbol);

    const dependentCountByFile = new Map<string, number>();
    for (const [file, dependents] of this.importedBy) {
      dependentCountByFile.set(file, dependents.length);
    }
    const mostDependedOnFiles = [...dependentCountByFile.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([file, count]) => ({ file, dependentCount: count }));

    return {
      fileCount: this.graph.fileCount,
      symbolCount: this.graph.symbols.length,
      callEdgeCount: this.graph.callEdges.length,
      importEdgeCount: this.graph.importEdges.length,
      generatedAt: this.graph.generatedAt,
      mostCalledSymbols: mostCalled,
      mostDependedOnFiles,
    };
  }
}
