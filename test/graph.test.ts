/**
 * Lightweight assertion-based test suite, consistent with the other
 * projects in this portfolio. Builds a real graph from a real (small,
 * hand-written) multi-file TypeScript fixture — this is a proper
 * integration test of the parser + type checker + query engine working
 * together, not a mock.
 */
import { buildGraph } from "../src/parser.js";
import { GraphIndex } from "../src/queries.js";
import { exportImportGraphMermaid, exportCallGraphMermaid } from "../src/mermaid.js";
import { resolve } from "node:path";

let passed = 0;
let failed = 0;

function assert(label: string, condition: boolean) {
  if (condition) {
    console.log(`PASS: ${label}`);
    passed++;
  } else {
    console.log(`FAIL: ${label}`);
    failed++;
  }
}

const fixtureRoot = resolve(import.meta.dirname, "fixtures/sample-project");
const graph = buildGraph(fixtureRoot);
const index = new GraphIndex(graph);

console.log("--- Parsing correctness ---");
assert("Discovers exactly 3 files", graph.fileCount === 3);
assert("Extracts exactly 7 symbols", graph.symbols.length === 7);
assert(
  "hashPassword is correctly marked NOT exported",
  graph.symbols.find((s) => s.name === "hashPassword")?.exported === false,
);
assert(
  "createUser is correctly marked exported",
  graph.symbols.find((s) => s.name === "createUser")?.exported === true,
);
assert(
  "Class method UserRepository.findById is correctly namespaced and typed",
  graph.symbols.some((s) => s.name === "UserRepository.findById" && s.kind === "method"),
);

console.log("\n--- Import edges ---");
assert(
  "authController.ts imports userService.ts",
  graph.importEdges.some((e) => e.fromFile === "authController.ts" && e.toFile === "userService.ts"),
);
assert(
  "index.ts imports authController.ts",
  graph.importEdges.some((e) => e.fromFile === "index.ts" && e.toFile === "authController.ts"),
);
assert("Exactly 2 import edges (no false positives)", graph.importEdges.length === 2);

console.log("\n--- Call edges (the hard part: cross-file resolution via the type checker) ---");
const callPairs = graph.callEdges.map((e) => `${e.callerId} -> ${e.calleeId}`);
assert(
  "handleSignup calls createUser (CROSS-FILE — requires alias resolution)",
  callPairs.some((p) => p.includes("handleSignup") && p.includes("createUser")),
);
assert(
  "main calls handleSignup (CROSS-FILE — requires alias resolution)",
  callPairs.some((p) => p.includes("main") && p.includes("handleSignup")),
);
assert(
  "createUser calls hashPassword (same-file)",
  callPairs.some((p) => p.includes("createUser") && p.includes("hashPassword")),
);
assert("Exactly 3 call edges (no false positives)", graph.callEdges.length === 3);

console.log("\n--- Query engine ---");
const createUserSymbol = index.findDefinition("createUser")[0];
assert("findDefinition('createUser') finds exactly 1 match", index.findDefinition("createUser").length === 1);

const callersOfCreateUser = index.findCallers(createUserSymbol.id);
assert(
  "findCallers(createUser) returns exactly handleSignup",
  callersOfCreateUser.length === 1 && callersOfCreateUser[0].name === "handleSignup",
);

const impact = index.impactAnalysis("userService.ts");
assert(
  "impactAnalysis(userService.ts) finds authController.ts at depth 1",
  impact.some((i) => i.file === "authController.ts" && i.depth === 1),
);
assert(
  "impactAnalysis(userService.ts) finds index.ts at depth 2 (TRANSITIVE, not direct)",
  impact.some((i) => i.file === "index.ts" && i.depth === 2),
);

const summary = index.getSummary();
assert("getSummary reports correct symbol count", summary.symbolCount === 7);
assert("getSummary ranks createUser among most-called symbols", summary.mostCalledSymbols.some((m) => m.symbol?.name === "createUser"));

console.log("\n--- Mermaid export (smoke test — just confirm it doesn't throw and produces valid-looking output) ---");
const importMermaid = exportImportGraphMermaid(graph);
const callMermaid = exportCallGraphMermaid(graph);
assert("Import graph Mermaid output starts with 'flowchart'", importMermaid.startsWith("flowchart"));
assert("Call graph Mermaid output starts with 'flowchart'", callMermaid.startsWith("flowchart"));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
