import ts from "typescript";
import { existsSync, statSync } from "node:fs";
import { dirname, join, resolve as resolvePath } from "node:path";
import type { CallEdge, CodeGraph, ImportEdge, SymbolInfo, SymbolKind } from "./types.js";
import { discoverSourceFiles, toRelativePath } from "./fileDiscovery.js";

const RESOLVABLE_EXTENSIONS = [".ts", ".tsx", ".js", ".jsx"];

/**
 * Try to resolve a relative import specifier (e.g. "./userService") to one
 * of the actual source files we discovered, by trying common extension and
 * index-file conventions. Returns the absolute path if found, else null.
 *
 * This is a deliberately simple resolver rather than delegating to
 * TypeScript's own module resolution — we only care about "does this
 * relative import point at a file we're already tracking," and a simple
 * filesystem probe is more predictable than reproducing tsconfig-aware
 * resolution rules for that narrow question.
 */
const JS_TO_TS_EXTENSION_MAP: Record<string, string> = {
  ".js": ".ts",
  ".jsx": ".tsx",
  ".mjs": ".ts",
  ".cjs": ".ts",
};

function resolveRelativeImport(fromFileAbsolutePath: string, specifier: string): string | null {
  if (!specifier.startsWith(".")) return null;

  const baseDir = dirname(fromFileAbsolutePath);
  const candidateBase = resolvePath(baseDir, specifier);

  const candidates: string[] = [candidateBase];

  // Modern ESM-style TypeScript projects (NodeNext module resolution) write
  // imports with an explicit ".js" extension even though the real file on
  // disk is ".ts" — the extension refers to the *compiled output*, not the
  // source file. Without this swap, every such import in a real codebase
  // would silently fail to resolve (this was caught by testing against a
  // real project, not the hand-written fixture — see README).
  for (const [jsExt, tsExt] of Object.entries(JS_TO_TS_EXTENSION_MAP)) {
    if (candidateBase.endsWith(jsExt)) {
      candidates.push(candidateBase.slice(0, -jsExt.length) + tsExt);
    }
  }

  candidates.push(
    ...RESOLVABLE_EXTENSIONS.map((ext) => candidateBase + ext),
    ...RESOLVABLE_EXTENSIONS.map((ext) => join(candidateBase, "index" + ext)),
  );

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      try {
        const stat = statSync(candidate);
        if (stat.isFile()) return candidate;
      } catch {
        // ignore
      }
    }
  }
  return null;
}

function getExportedFlag(node: ts.Node): boolean {
  const modifiers = ts.canHaveModifiers(node) ? ts.getModifiers(node) : undefined;
  return !!modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
}

interface SymbolRegistration {
  info: SymbolInfo;
  declarationNodes: ts.Node[]; // one or more AST nodes that should map to this symbol when found as an ancestor
}

/**
 * Walk a single source file and register every function/method/class/arrow
 * function declaration it contains. Returns both the flat symbol list and a
 * node->SymbolInfo map used later for call-graph resolution (a call site's
 * enclosing function is found by walking up the AST until a node in this
 * map is reached).
 */
function extractSymbols(
  sourceFile: ts.SourceFile,
  relativeFilePath: string,
): { symbols: SymbolInfo[]; nodeToSymbol: Map<ts.Node, SymbolInfo> } {
  const symbols: SymbolInfo[] = [];
  const nodeToSymbol = new Map<ts.Node, SymbolInfo>();

  function lineOf(node: ts.Node): number {
    return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
  }

  function register(name: string, kind: SymbolKind, node: ts.Node, exported: boolean, extraNodes: ts.Node[] = []) {
    const line = lineOf(node);
    const info: SymbolInfo = {
      id: `${relativeFilePath}#${name}#${line}`,
      name,
      kind,
      filePath: relativeFilePath,
      line,
      exported,
    };
    symbols.push(info);
    nodeToSymbol.set(node, info);
    for (const n of extraNodes) nodeToSymbol.set(n, info);
  }

  function visit(node: ts.Node, enclosingClassName: string | null) {
    if (ts.isFunctionDeclaration(node) && node.name) {
      register(node.name.text, "function", node, getExportedFlag(node));
    } else if (ts.isClassDeclaration(node) && node.name) {
      register(node.name.text, "class", node, getExportedFlag(node));
      node.forEachChild((child) => visit(child, node.name!.text));
      return; // children already visited with class context
    } else if (ts.isMethodDeclaration(node) && enclosingClassName && ts.isIdentifier(node.name)) {
      register(`${enclosingClassName}.${node.name.text}`, "method", node, false);
    } else if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))
    ) {
      // Exported-ness lives on the enclosing VariableStatement, not the declaration itself.
      let exported = false;
      let cursor: ts.Node = node;
      while (cursor.parent) {
        if (ts.isVariableStatement(cursor.parent)) {
          exported = getExportedFlag(cursor.parent);
          break;
        }
        cursor = cursor.parent;
      }
      register(node.name.text, "arrow-function", node, exported, [node.initializer]);
    }

    node.forEachChild((child) => visit(child, enclosingClassName));
  }

  visit(sourceFile, null);
  return { symbols, nodeToSymbol };
}

function findEnclosingSymbol(node: ts.Node, nodeToSymbol: Map<ts.Node, SymbolInfo>): SymbolInfo | null {
  let cursor: ts.Node | undefined = node;
  while (cursor) {
    const match = nodeToSymbol.get(cursor);
    if (match) return match;
    cursor = cursor.parent;
  }
  return null;
}

function resolveToRealSymbol(symbol: ts.Symbol, checker: ts.TypeChecker): ts.Symbol {
  // Identifiers that came from an `import { x } from "..."` resolve to an
  // *alias* symbol pointing at the import binding, not the original
  // declaration. Without this step, cross-file call resolution silently
  // fails — the callee looks up to the import statement itself, which
  // isn't in our symbol table, so the edge is dropped.
  if (symbol.flags & ts.SymbolFlags.Alias) {
    return checker.getAliasedSymbol(symbol);
  }
  return symbol;
}

function collectCallEdges(
  sourceFile: ts.SourceFile,
  nodeToSymbol: Map<ts.Node, SymbolInfo>,
  allDeclNodeToSymbol: Map<ts.Node, SymbolInfo>,
  checker: ts.TypeChecker,
): CallEdge[] {
  const edges: CallEdge[] = [];

  function visit(node: ts.Node) {
    if (ts.isCallExpression(node)) {
      const caller = findEnclosingSymbol(node, nodeToSymbol);
      if (caller) {
        const rawCalleeSymbol = checker.getSymbolAtLocation(node.expression);
        const calleeSymbol = rawCalleeSymbol ? resolveToRealSymbol(rawCalleeSymbol, checker) : undefined;
        const decl = calleeSymbol?.valueDeclaration ?? calleeSymbol?.declarations?.[0];
        const calleeInfo = decl ? allDeclNodeToSymbol.get(decl) : undefined;
        if (calleeInfo && calleeInfo.id !== caller.id) {
          edges.push({ callerId: caller.id, calleeId: calleeInfo.id });
        }
      }
    }
    node.forEachChild(visit);
  }

  visit(sourceFile);
  return edges;
}

function collectImportEdges(
  sourceFile: ts.SourceFile,
  absoluteFilePath: string,
  relativeFilePath: string,
  rootDir: string,
  discoveredAbsolutePaths: Set<string>,
): { importEdges: ImportEdge[]; externalImports: { fromFile: string; specifier: string }[] } {
  const importEdges: ImportEdge[] = [];
  const externalImports: { fromFile: string; specifier: string }[] = [];

  function visit(node: ts.Node) {
    let specifier: string | null = null;
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      specifier = node.moduleSpecifier.text;
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      specifier = node.moduleSpecifier.text;
    }

    if (specifier) {
      if (specifier.startsWith(".")) {
        const resolved = resolveRelativeImport(absoluteFilePath, specifier);
        if (resolved && discoveredAbsolutePaths.has(resolved)) {
          importEdges.push({
            fromFile: relativeFilePath,
            toFile: toRelativePath(rootDir, resolved),
            specifier,
          });
        } else {
          externalImports.push({ fromFile: relativeFilePath, specifier });
        }
      } else {
        externalImports.push({ fromFile: relativeFilePath, specifier });
      }
    }

    node.forEachChild(visit);
  }

  visit(sourceFile);
  return { importEdges, externalImports };
}

export function buildGraph(rootDir: string): CodeGraph {
  const absoluteRoot = resolvePath(rootDir);
  const absoluteFiles = discoverSourceFiles(absoluteRoot);
  const discoveredAbsolutePaths = new Set(absoluteFiles);

  const program = ts.createProgram(absoluteFiles, {
    allowJs: true,
    checkJs: false,
    target: ts.ScriptTarget.Latest,
    module: ts.ModuleKind.ESNext,
    jsx: ts.JsxEmit.Preserve,
    noEmit: true,
  });
  const checker = program.getTypeChecker();

  const allSymbols: SymbolInfo[] = [];
  const allCallEdges: CallEdge[] = [];
  const allImportEdges: ImportEdge[] = [];
  const allExternalImports: { fromFile: string; specifier: string }[] = [];
  const globalNodeToSymbol = new Map<ts.Node, SymbolInfo>();

  const perFileNodeMaps: { sourceFile: ts.SourceFile; nodeToSymbol: Map<ts.Node, SymbolInfo> }[] = [];

  // Pass 1: extract all symbols first, across all files, before resolving
  // any calls — a callee might be defined in a different file than the
  // caller, so the full symbol table needs to exist before pass 2 runs.
  for (const absPath of absoluteFiles) {
    const sourceFile = program.getSourceFile(absPath);
    if (!sourceFile) continue;
    const relativeFilePath = toRelativePath(absoluteRoot, absPath);
    const { symbols, nodeToSymbol } = extractSymbols(sourceFile, relativeFilePath);
    allSymbols.push(...symbols);
    for (const [node, info] of nodeToSymbol) globalNodeToSymbol.set(node, info);
    perFileNodeMaps.push({ sourceFile, nodeToSymbol });
  }

  // Pass 2: call edges (needs the full global symbol table for cross-file calls)
  for (const { sourceFile, nodeToSymbol } of perFileNodeMaps) {
    allCallEdges.push(...collectCallEdges(sourceFile, nodeToSymbol, globalNodeToSymbol, checker));
  }

  // Pass 3: import edges (independent of symbol resolution)
  for (const absPath of absoluteFiles) {
    const sourceFile = program.getSourceFile(absPath);
    if (!sourceFile) continue;
    const relativeFilePath = toRelativePath(absoluteRoot, absPath);
    const { importEdges, externalImports } = collectImportEdges(
      sourceFile,
      absPath,
      relativeFilePath,
      absoluteRoot,
      discoveredAbsolutePaths,
    );
    allImportEdges.push(...importEdges);
    allExternalImports.push(...externalImports);
  }

  return {
    rootDir: absoluteRoot,
    generatedAt: new Date().toISOString(),
    fileCount: absoluteFiles.length,
    symbols: allSymbols,
    callEdges: dedupeCallEdges(allCallEdges),
    importEdges: dedupeImportEdges(allImportEdges),
    externalImports: allExternalImports,
  };
}

function dedupeCallEdges(edges: CallEdge[]): CallEdge[] {
  const seen = new Set<string>();
  return edges.filter((e) => {
    const key = `${e.callerId}=>${e.calleeId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function dedupeImportEdges(edges: ImportEdge[]): ImportEdge[] {
  const seen = new Set<string>();
  return edges.filter((e) => {
    const key = `${e.fromFile}=>${e.toFile}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
