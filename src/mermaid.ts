import type { CodeGraph } from "./types.js";

function sanitizeId(id: string): string {
  // Mermaid node IDs can't contain most punctuation — replace with underscores.
  return id.replace(/[^a-zA-Z0-9_]/g, "_");
}

/** Render the file-level import graph as a Mermaid flowchart. */
export function exportImportGraphMermaid(graph: CodeGraph): string {
  const lines = ["flowchart LR"];
  const seenFiles = new Set<string>();

  for (const edge of graph.importEdges) {
    seenFiles.add(edge.fromFile);
    seenFiles.add(edge.toFile);
  }
  for (const file of seenFiles) {
    lines.push(`  ${sanitizeId(file)}["${file}"]`);
  }
  for (const edge of graph.importEdges) {
    lines.push(`  ${sanitizeId(edge.fromFile)} --> ${sanitizeId(edge.toFile)}`);
  }

  return lines.join("\n");
}

/** Render the function-level call graph as a Mermaid flowchart. */
export function exportCallGraphMermaid(graph: CodeGraph): string {
  const lines = ["flowchart LR"];
  const symbolsById = new Map(graph.symbols.map((s) => [s.id, s]));
  const involvedIds = new Set<string>();

  for (const edge of graph.callEdges) {
    involvedIds.add(edge.callerId);
    involvedIds.add(edge.calleeId);
  }
  for (const id of involvedIds) {
    const symbol = symbolsById.get(id);
    const label = symbol ? `${symbol.name} (${symbol.filePath})` : id;
    lines.push(`  ${sanitizeId(id)}["${label}"]`);
  }
  for (const edge of graph.callEdges) {
    lines.push(`  ${sanitizeId(edge.callerId)} --> ${sanitizeId(edge.calleeId)}`);
  }

  return lines.join("\n");
}
