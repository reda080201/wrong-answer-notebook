/* global Event, HTMLInputElement, PerformanceObserver, document, performance, requestAnimationFrame, window */
import console from "node:console";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";
import process from "node:process";
import { setTimeout } from "node:timers";
import { URL } from "node:url";
import { chromium } from "playwright";
import { seedBrowserStorage, syntheticLifecycleEntry } from "../e2e/fixtures/syntheticLifecycle.ts";

const builds = process.argv.slice(2).map(dir => resolve(dir));
if (!builds.length) throw new Error("Usage: node scripts/benchmark-question-bank.mjs <dist> [comparison-dist]");
const rounds = Number(process.env.NOTEBOOK_BENCH_ROUNDS ?? 5);
if (!Number.isSafeInteger(rounds) || rounds < 1) throw new Error("NOTEBOOK_BENCH_ROUNDS must be a positive integer");
const mime = new Map([
  [".html", "text/html; charset=utf-8"], [".js", "text/javascript"], [".mjs", "text/javascript"],
  [".css", "text/css"], [".woff2", "font/woff2"], [".svg", "image/svg+xml"],
]);

async function serve(directory) {
  const server = createServer(async (request, response) => {
    try {
      const { pathname } = new URL(request.url, "http://127.0.0.1");
      const file = resolve(directory, `.${pathname === "/" ? "/index.html" : decodeURIComponent(pathname)}`);
      if (!file.startsWith(directory + sep)) return response.writeHead(404).end();
      const data = await readFile(file);
      response.writeHead(200, { "Content-Type": mime.get(extname(file)) ?? "application/octet-stream" }).end(data);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise((ok, fail) => server.once("error", fail).listen(0, "127.0.0.1", ok));
  return server;
}

async function measure(browser, server, sheets) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const entries = Array.from({ length: sheets }, (_, i) => ({
    ...syntheticLifecycleEntry,
    id: `sheet-${i}`,
    title: `${i === sheets - 1 ? "고유검색" : "일반자료"} 시험지 ${i}`,
  }));
  try {
    await seedBrowserStorage(page, entries);
    await page.addInitScript(() => {
      window.benchmarkLongTasks = [];
      new PerformanceObserver(list => window.benchmarkLongTasks.push(...list.getEntries().map(entry => entry.duration)))
        .observe({ type: "longtask", buffered: true });
    });
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    return await page.evaluate(async () => {
      const buttons = () => [...document.querySelectorAll("button")].find(button => button.innerText.trim() === "문제 은행");
      const cards = () => [...document.querySelectorAll(".question-bank-card__main")];
      const frame = () => new Promise(requestAnimationFrame);
      const visible = async test => {
        const deadline = performance.now() + 15_000;
        while (!test()) {
          if (performance.now() > deadline) throw new Error("Expected question bank view did not appear");
          await frame();
        }
        await frame();
        await frame();
        return performance.now();
      };
      const startup = await visible(buttons);
      const initialBytes = Object.fromEntries(["js", "css"].map(extension => [
        extension,
        performance.getEntriesByType("resource")
          .filter(entry => new URL(entry.name).pathname.endsWith(`.${extension}`))
          .reduce((bytes, entry) => bytes + entry.decodedBodySize, 0),
      ]));
      await new Promise(resolve => setTimeout(resolve, 400));
      const beginBank = performance.now();
      buttons().click();
      const bank = await visible(() => cards().length === 30 && cards().some(card => card.innerText.includes("일반자료"))) - beginBank;
      await new Promise(resolve => setTimeout(resolve, 350));
      const input = document.querySelector('[aria-label="문제 은행 빠른 검색"]');
      const beginSearch = performance.now();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "고유검색");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      const search = await visible(() => cards().length === 30 && cards().every(card => card.innerText.includes("고유검색"))) - beginSearch;
      return { startup, bank, search, initialBytes, longTasks: window.benchmarkLongTasks };
    });
  } finally {
    await page.close();
  }
}

const servers = [];
let browser;
try {
  for (const build of builds) servers.push(await serve(build));
  browser = await chromium.launch();
  for (const sheets of [10, 50]) {
    for (let round = 0; round < rounds; round++) {
      for (let i = 0; i < builds.length; i++) {
        const index = (round + i) % builds.length;
        const sample = await measure(browser, servers[index], sheets);
        console.log(JSON.stringify({ build: builds[index], questions: sheets * 30, round: round + 1, ...sample }));
      }
    }
  }
} finally {
  await browser?.close();
  for (const server of servers) server.close();
}
