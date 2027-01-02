import console from "node:console";
import process from "node:process";
import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";

const directory = resolve(process.argv[2] ?? "dist");
const html = await readFile(resolve(directory, "index.html"), "utf8");
const assets = new Set();
for (const [tag] of html.matchAll(/<(?:script|link)\b[^>]*>/gi)) {
  const path = tag.match(/\b(?:src|href)="(\/assets\/[^"]+\.(?:js|css))"/i)?.[1];
  if (path) assets.add(path);
}

const budgets = { js: 675_000, css: 285_000 };
const total = { js: 0, css: 0 };
for (const path of assets) total[path.split(".").at(-1)] += (await stat(resolve(directory, "." + path))).size;
for (const [type, budget] of Object.entries(budgets)) {
  console.log(`Initial HTML ${type.toUpperCase()} assets: ${total[type]} bytes (budget ${budget})`);
  if (!total[type] || total[type] > budget) process.exitCode = 1;
}
