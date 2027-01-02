import assert from "node:assert/strict";
import test from "node:test";
import {
  extractFunctions,
  extractFunctionBodies,
  analyzeComplexity,
  suggestTestCases,
} from "../dist/analysis.js";

test("extractFunctions identifies declared functions and arrow functions directly", () => {
  const source = [
    "export function calculateTotal(items: number[]) {",
    "  return items.reduce((a, b) => a + b, 0);",
    "}",
    "",
    "export const formatPrice = (val: number) => {",
    "  return `$${val}`;",
    "};",
    "",
    "export async function fetchCatalog() {",
    "  return [];",
    "}",
  ].join("\n");

  const funcs = extractFunctions(source);
  assert.equal(funcs.length, 3);
  assert.equal(funcs[0]?.name, "calculateTotal");
  assert.equal(funcs[0]?.kind, "function");
  assert.equal(funcs[0]?.line, 1);

  assert.equal(funcs[1]?.name, "formatPrice");
  assert.equal(funcs[1]?.kind, "arrow");
  assert.equal(funcs[1]?.line, 5);

  assert.equal(funcs[2]?.name, "fetchCatalog");
  assert.equal(funcs[2]?.kind, "async-function");
  assert.equal(funcs[2]?.line, 9);
});

test("extractFunctions identifies private async methods", () => {
  const source = [
    "class Cache {",
    "  async #load() { return 1; }",
    "}",
  ].join("\n");

  assert.deepEqual(extractFunctions(source), [
    { name: "#load", line: 2, kind: "async-method" },
  ]);
});

test("extractFunctions resumes discovery after a block comment closes", () => {
  const source = "/* comment\n */ function visible() {}";

  assert.deepEqual(extractFunctions(source), [
    { name: "visible", line: 2, kind: "function" },
  ]);
});

test("analyzeComplexity measures cyclomatic decision points directly", () => {
  const body = [
    "function process(val: number | null, flag: boolean) {",
    "  if (val && flag) {",
    "    return val ?? 0;",
    "  }",
    "  return 0;",
    "}",
  ].join("\n");

  const metrics = analyzeComplexity("process", 1, body);
  // Decision points: if (1), && (1), ?? (1) = 3 branches. McCabe cyclomatic = 1 + 3 = 4.
  assert.equal(metrics.cyclomaticComplexity, 4);
  assert.equal(metrics.branches, 3);
  assert.equal(metrics.priority, "medium");
});

test("analyzeComplexity ignores keywords and operators inside comments", () => {
  const body = [
    "function processComments(val: number) {",
    "  // if (foo && bar) return early",
    "  /* while (pending) {",
    "       if (retry) { return; }",
    "     } */",
    "  return val;",
    "}",
  ].join("\n");

  const metrics = analyzeComplexity("processComments", 1, body);
  assert.equal(metrics.cyclomaticComplexity, 1);
  assert.equal(metrics.branches, 0);
  assert.equal(metrics.loops, 0);
  assert.equal(metrics.earlyReturns, 1);
  assert.equal(metrics.priority, "low");
});

test("suggestTestCases ignores commented-out control flow", () => {
  const body = [
    "function process() {",
    "  // if (shouldRetry) return;",
    "  return 1;",
    "}",
  ].join("\n");

  assert.deepEqual(
    suggestTestCases(body, "process").map((suggestion) => suggestion.description),
    ["should return expected result for valid input"],
  );
});

test("analyzeComplexity preserves regular expression literals containing comment sequences", () => {
  const body = [
    "function parsePatterns(url: string, code: string) {",
    "  // if (ignored) return false;",
    "  /* while (ignored) { return false; } */",
    "  const urlPattern = /https?:\\/\\//;",
    "  const commentPattern = /\\/\\*|\\/\\//; if (commentPattern.test(code)) return true;",
    "  const blockPattern = /\\/*/; if (blockPattern.test(code)) return true;",
    "  const slashClass = /[/]/;",
    "  if (urlPattern.test(url) && slashClass.test(code)) {",
    "    return true;",
    "  }",
    "  return false;",
    "}",
  ].join("\n");

  const metrics = analyzeComplexity("parsePatterns", 1, body);
  assert.equal(metrics.cyclomaticComplexity, 5);
  assert.equal(metrics.branches, 4);
  assert.equal(metrics.loops, 0);
  assert.equal(metrics.earlyReturns, 4);
  assert.equal(metrics.priority, "medium");
});

test("analyzeComplexity ignores control-flow text inside regex literals", () => {
  const body = [
    "function match(source: string) {",
    "  const pattern = /if (x)/;",
    "  return pattern.test(source);",
    "}",
  ].join("\n");

  const metrics = analyzeComplexity("match", 1, body);
  assert.equal(metrics.cyclomaticComplexity, 1);
  assert.equal(metrics.branches, 0);
  assert.equal(metrics.loops, 0);
});

test("analyzeComplexity handles template literal interpolation and nested backticks", () => {
  const body = [
    "function formatUrl(url: string, path: string) {",
    "  // if (ignored) return false;",
    "  const full = `${`https://${url}`}/${path}`; if (full.length > 0) return full;",
    "  return null;",
    "}",
  ].join("\n");

  const metrics = analyzeComplexity("formatUrl", 1, body);
  assert.equal(metrics.cyclomaticComplexity, 2);
  assert.equal(metrics.branches, 1);
  assert.equal(metrics.loops, 0);
  assert.equal(metrics.earlyReturns, 2);
  assert.equal(metrics.priority, "low");
});

test("suggestTestCases generates recommendations based on function signature and contents", () => {
  const body = [
    "export async function verifyUser(id: string, roles: string[]) {",
    "  if (!id) {",
    "    throw new Error('ID required');",
    "  }",
    "  return roles.includes('admin');",
    "}",
  ].join("\n");

  const suggestions = suggestTestCases(body, "verifyUser");
  assert.ok(suggestions.length >= 3);
  const categories = new Set(suggestions.map((s) => s.category));
  assert.ok(categories.has("happy-path"));
  assert.ok(categories.has("error-handling"));
  assert.ok(categories.has("async"));
});

test("suggestTestCases reads parameters from method signatures", () => {
  const body = [
    "async load(id: string) {",
    "  return id;",
    "}",
  ].join("\n");

  const suggestions = suggestTestCases(body, "load");
  assert.ok(suggestions.some((s) => s.category === "edge-case" && s.description.includes("missing")));
});

test("extractFunctions recognizes generators with whitespace before the star", () => {
  const funcs = extractFunctions([
    "export function *items() {",
    "  yield 1;",
    "}",
    "export async function *asyncItems() {",
    "  yield 1;",
    "}",
  ].join("\n"));

  assert.deepEqual(funcs.map(({ name, kind }) => ({ name, kind })), [
    { name: "items", kind: "function" },
    { name: "asyncItems", kind: "async-function" },
  ]);
});

test("extractFunctions finds declarations after inline block comments", () => {
  const funcs = extractFunctions("/* exported helper */ function visible() {}\n");

  assert.deepEqual(funcs, [{ name: "visible", line: 1, kind: "function" }]);
});

test("extractFunctionBodies preserves comments in returned function bodies", () => {
  const source = "function visible() { /* keep this comment */ return 1; }\n";
  const bodies = extractFunctionBodies(source);

  assert.equal(bodies[0]?.body, source + "\n");
});

test("extractFunctionBodies does not treat a brace in an arrow result string as a block", () => {
  const source = [
    'const marker = () => "{";',
    "function next() { return 1; }",
  ].join("\n");

  const bodies = extractFunctionBodies(source);
  assert.deepEqual(bodies.map(({ name }) => name), ["marker", "next"]);
  assert.equal(bodies[0]?.body, 'const marker = () => "{";\n');
});

test("extractFunctionBodies preserves template state while probing multiline arrow results", () => {
  const source = [
    "const marker = () => `",
    "  {",
    "`;",
    "function next() { return 1; }",
  ].join("\n");

  const bodies = extractFunctionBodies(source);
  assert.deepEqual(bodies.map(({ name }) => name), ["marker", "next"]);
  assert.equal(bodies[0]?.body, "const marker = () => `\n  {\n`;\n");
});
