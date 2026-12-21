import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "src", "styles");
const read = (relativePath) => readFile(resolve(root, relativePath), "utf8");

const listSurfaces = async () => (await readdir(resolve(root, "surfaces"))).filter(path => path.endsWith(".css"));
const readSurfaces = async () => (await Promise.all((await listSurfaces()).map(path => read(`surfaces/${path}`)))).join("\n");

test("feature styles are loaded once and do not redefine entry and toolbar selectors", async () => {
  const [imports, files, surfaces] = await Promise.all([read("../App.css"), listSurfaces(), readSurfaces()]);
  assert.doesNotMatch(imports, /styles\/legacy\//);
  const loaded = [...imports.matchAll(/"\.\/styles\/surfaces\/([^"]+)"/g)].map(match => match[1]).sort();
  assert.deepEqual(loaded, files.sort());
  assert.doesNotMatch(surfaces, /\.entry-card(?:[\s:{>])/);
  assert.doesNotMatch(surfaces, /\.detail-toolbar(?:[\s:{>_-])/);
});

test("current feature layers own the migrated selectors", async () => {
  const foundation = await read("ui-foundation.css");
  const consolidation = await read("ui-consolidation.css");
  assert.match(foundation, /\.entry-card/);
  assert.match(consolidation, /\.detail-toolbar--problem-sheet/);
});

test("shared controls use the foundation variants and typography", async () => {
  const [foundation, consolidation, surfaces, tokens] = await Promise.all([
    read("ui-foundation.css"), read("ui-consolidation.css"), readSurfaces(), read("tokens.css"),
  ]);
  assert.doesNotMatch([foundation, consolidation, surfaces].join("\n"), /\.btn-(?:primary|secondary|danger|new)\b/);
  assert.match(foundation, /font:\s*600 var\(--type-control\)/);
  assert.match(foundation, /outline:\s*var\(--focus-ring-width\) solid var\(--accent-primary\)/);
  assert.match(tokens, /--type-control:\s*var\(--text-ui\)\/1\.4 var\(--font-ui\)/);
});

test("shell geometry has one owner and the documented breakpoint contract", async () => {
  const foundation = await read("ui-foundation.css");
  const surfaces = await readSurfaces();
  assert.equal((foundation.match(/^\.app-sidebar\s*\{/gm) ?? []).length, 1);
  assert.doesNotMatch(surfaces, /\.app-sidebar\s*\{/);
  assert.doesNotMatch(foundation, /@media\s*\([^)]*(?:960|820|760|720|680)px/);
});

test("shared colors have one theme source and the reset stays in the base layer", async () => {
  const [index, tokens, base] = await Promise.all([read("../index.css"), read("tokens.css"), read("base.css")]);
  assert.doesNotMatch(index, /\[data-theme/);
  assert.match(tokens, /--surface:\s*var\(--surface-primary\)/);
  assert.match(tokens, /--text:\s*var\(--ink-primary\)/);
  assert.match(tokens, /--accent:\s*var\(--accent-primary\)/);
  assert.match(base, /@layer base\s*\{\s*\*, \*::before, \*::after/);
});

test("shared layout rules have one stylesheet owner across the application imports", async () => {
  const appImports = await read("../App.css");
  const indexImports = await read("../index.css");
  const paths = [...new Set(
    [...(appImports + indexImports).matchAll(/@import "\.\/styles\/([^"]+\.css)"/g)].map(match => match[1]),
  )];
  const sheets = await Promise.all(paths.map(async path => [path, await read(path)]));
  const owners = {
    toolbar: "ui-foundation.css",
    "import-grid": "dialog-foundation.css",
    "import-modal": "dialog-foundation.css",
    "study-control-bar": "surfaces/study-controls.css",
    "study-control-row--primary": "surfaces/study-controls.css",
    "solution-book": "surfaces/paper-and-solution-presentation.css",
    "review-panel": "review-workspace.css",
  };
  for (const [className, owner] of Object.entries(owners)) {
    const matches = new RegExp(String.raw`(?:^|,)\s*\.${className}\s*(?:,|\{)`, "m");
    assert.deepEqual(
      sheets.filter(([, css]) => matches.test(css)).map(([path]) => path),
      [owner],
      `Unexpected stylesheet owner for .${className}`,
    );
  }
});
