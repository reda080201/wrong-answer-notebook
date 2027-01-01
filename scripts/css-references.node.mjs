import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import postcss from "postcss";

const root = new URL("../src/", import.meta.url);
const runtime = new Map([
  ["dialog-shell.css", ["--backdrop"]],
  ["question-theater.css", ["--question-split-ratio"]],
  ["ui-consolidation.css", ["--study-dock-height"]],
  ["ui-foundation.css", ["--entry-pane-width", "--entry-pane-min-width"]],
  ["text-review-and-study-zoom.css", ["--study-zoom-scale"]],
  ["RealExamSessionView.css", ["--paper-scale"]],
  ["ExamPaperCompositor.css", ["--paper-scale", "--study-zoom-scale"]],
]);
const variablePattern = /var\(\s*(--[\w-]+)/g;

function checkVariables(file, css, global) {
  const sheet = postcss.parse(css, { from: file });
  const local = new Map();
  sheet.walkDecls(/^--/, declaration => {
    const selectors = declaration.parent.selectors ?? [];
    local.set(declaration.prop, [...(local.get(declaration.prop) ?? []), ...selectors]);
  });
  const inScope = (name, rule) => (rule.selectors ?? []).every(selector =>
    (local.get(name) ?? []).some(owner => owner === selector || (/^\.[\w-]+$/.test(owner) && selector.endsWith(" " + owner)) ||
      [" ", ":", ">", "."].some(boundary => selector.startsWith(owner + boundary))),
  );
  const issues = [];
  sheet.walkDecls(declaration => {
    for (const [, name] of declaration.value.matchAll(variablePattern)) {
      if (!global.has(name) && !inScope(name, declaration.parent) && !runtime.get(file.split(/[\\/]/).at(-1))?.includes(name)) {
        issues.push(`${file}:${declaration.source.start.line} ${name}`);
      }
    }
  });
  return issues;
}

test("CSS variables use shared, file-local, or declared runtime definitions", async () => {
  const files = await readdir(root, { recursive: true });
  const tokens = postcss.parse(await readFile(new URL("styles/tokens.css", root), "utf8"));
  const global = new Set();
  tokens.walkDecls(/^--/, declaration => { global.add(declaration.prop); });
  const styles = await Promise.all(files.filter(file => file.endsWith(".css")).map(async file => [
    file, await readFile(new URL(file.replaceAll("\\", "/"), root), "utf8"),
  ]));
  assert.deepEqual(styles.flatMap(([file, css]) => checkVariables(file, css, global)), []);
});

test("fallbacks and unrelated file-local definitions cannot hide undefined variables", () => {
  const global = new Set(["--shared"]);
  assert.equal(checkVariables("workroom.css", ".row { color: var(--typo, red) }", global).length, 1);
  assert.equal(checkVariables("workroom.css", ".row { color: var(--private) }", global).length, 1);
  assert.equal(checkVariables("workroom.css", ".other { --private: red } .row { color: var(--private) }", global).length, 1);
  assert.deepEqual(checkVariables("workroom.css", ".row { --private: red; color: var(--private, var(--shared)) }", global), []);
});

test("viewport width queries use the four product breakpoints", async () => {
  const widths = new Set([640, 768, 1100, 1440]);
  const files = await readdir(root, { recursive: true });
  const invalid = [];
  for (const file of files.filter(file => /\.(css|tsx?)$/.test(file) && !file.endsWith(".test.tsx"))) {
    const source = await readFile(new URL(file.replaceAll("\\", "/"), root), "utf8");
    const queries = file.endsWith(".css") ? source.matchAll(/@media\s*([^{}]+)/g)
      : source.matchAll(/matchMedia\??\.?\(\s*["']([^"']+)["']/g);
    for (const [, query] of queries) {
      for (const [, lower, upper] of query.matchAll(/(\d+)px\s*[<>=]+\s*(?:width\b)|\bwidth\s*[:<>=]+\s*(\d+)px/g)) {
        if (!widths.has(Number(lower ?? upper))) invalid.push(`${file} ${query.trim()}`);
      }
    }
  }
  assert.deepEqual(invalid, []);
});

test("literal legacy button classes have a stylesheet selector", async () => {
  const files = await readdir(root, { recursive: true });
  const read = file => readFile(new URL(file.replaceAll("\\", "/"), root), "utf8");
  const classes = new Set();
  for (const file of files.filter(file => file.endsWith(".css"))) {
    postcss.parse(await read(file)).walkRules(rule => {
      for (const [, name] of rule.selector.matchAll(/\.(btn-[\w-]+)/g)) classes.add(name);
    });
  }
  const missing = [];
  for (const file of files.filter(file => file.endsWith(".tsx") && !file.endsWith(".test.tsx"))) {
    for (const [, literal] of (await read(file)).matchAll(/className=["']([^"']+)["']/g)) {
      for (const name of literal.split(/\s+/)) {
        if (name.startsWith("btn-") && !classes.has(name)) missing.push(`${file} ${name}`);
      }
    }
  }
  assert.deepEqual(missing, []);
});
