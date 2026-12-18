import { expect, test, type Page } from "@playwright/test";

const entries = [
  {
    id: "shell-sheet",
    subject: "수학",
    title: "합성 UI 시험지",
    question: "1. 다음 식의 값을 구하여라.\n① 1\n② 2\n③ 3",
    questionImages: [],
    entryKind: "problem_sheet",
    difficult: false,
    difficulty: "none",
    myAnswer: "",
    correctAnswer: "",
    explanationParts: [],
    memo: "",
    annotations: [],
    tags: ["shell-e2e"],
    createdAt: "2026-08-12T00:00:00.000Z",
    updatedAt: "2026-08-12T00:00:00.000Z",
    mastered: false,
  },
  {
    id: "shell-sheet-other",
    subject: "수학",
    title: "두 번째 시험지",
    question: "1. 다른 문항",
    questionImages: [],
    entryKind: "problem_sheet",
    difficult: false,
    difficulty: "none",
    myAnswer: "",
    correctAnswer: "",
    explanationParts: [],
    memo: "",
    annotations: [],
    tags: ["shell-e2e"],
    createdAt: "2026-08-13T00:00:00.000Z",
    updatedAt: "2026-08-13T00:00:00.000Z",
    mastered: false,
  },
  {
    id: "shell-lecture",
    subject: "수학",
    title: "합성 함수 특강",
    question: "함수의 핵심 개념",
    questionImages: [],
    entryKind: "lecture",
    difficult: false,
    difficulty: "none",
    myAnswer: "",
    correctAnswer: "",
    explanationParts: [],
    learningBlocks: [{ id: "lecture-block", type: "concept", title: "핵심 개념", content: "함수의 정의와 그래프를 연결한다." }],
    memo: "",
    annotations: [],
    tags: ["shell-e2e"],
    createdAt: "2026-08-12T00:00:00.000Z",
    updatedAt: "2026-08-12T00:00:00.000Z",
    mastered: false,
  },
];

async function seedEntries(page: Page) {
  await page.addInitScript((seed) => {
    if (!localStorage.getItem("wrong-answer-entries")) {
      localStorage.setItem("wrong-answer-entries", JSON.stringify({ schemaVersion: 2, entries: seed }));
      localStorage.removeItem("wrong-answer-app-sidebar-collapsed");
      localStorage.removeItem("wrong-answer-entry-pane-collapsed");
      localStorage.removeItem("wrong-answer-entry-pane-width");
      localStorage.removeItem("wrong-answer-entry-pane-overrides");
    }
  }, entries);
}

for (const viewport of [
  { width: 1100, height: 750 },
  { width: 1280, height: 720 },
  { width: 1366, height: 768 },
  { width: 1536, height: 864 },
  { width: 1920, height: 1080 },
]) {
  test(`shell panes stay usable at ${viewport.width}x${viewport.height}`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    await seedEntries(page);
    await page.goto("/", { waitUntil: "domcontentloaded" });

    await page.getByRole("button", { name: "시험지함" }).click();
    await page.locator(".entry-card", { hasText: "합성 UI 시험지" }).click();
    const detail = page.locator(".detail-panel");
    await expect(detail).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem("wrong-answer-entry-pane-collapsed"))).not.toBe("true");
    const expandEntryPane = page.getByRole("button", { name: "항목 목록 펼치기" });
    if (await expandEntryPane.isVisible()) {
      await expandEntryPane.click();
    }
    const initialWidth = (await detail.boundingBox())?.width ?? 0;

    await page.getByRole("button", { name: "항목 목록 접기" }).click();
    const afterEntryCollapse = (await detail.boundingBox())?.width ?? 0;
    expect(afterEntryCollapse).toBeGreaterThan(initialWidth);
    await expect(page.getByRole("button", { name: "항목 목록 펼치기" })).toBeVisible();

    await page.getByRole("button", { name: "앱 사이드바 접기" }).click();
    await expect(page.getByRole("button", { name: "앱 사이드바 펼치기" })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);

    const toolbar = page.locator(".problem-sheet-primary-toolbar").first();
    if (await toolbar.isVisible()) {
      const toolbarBox = await toolbar.boundingBox();
      expect(toolbarBox?.x ?? -1).toBeGreaterThanOrEqual(0);
      expect((toolbarBox?.x ?? 0) + (toolbarBox?.width ?? 0)).toBeLessThanOrEqual(viewport.width + 1);
    }

    await page.screenshot({ path: testInfo.outputPath(`ui-shell-${viewport.width}x${viewport.height}.png`), fullPage: true });
  });
}

test("entry pane resize controls match the rendered width across the compact breakpoint", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedEntries(page);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "시험지함" }).click();
  await page.locator(".entry-card", { hasText: "합성 UI 시험지" }).click();
  await page.getByRole("button", { name: "항목 목록 접기" }).click();
  await page.getByRole("button", { name: "항목 목록 펼치기" }).click();

  const pane = page.getByRole("complementary", { name: "항목 목록", exact: true });
  const handle = page.getByRole("separator", { name: "항목 목록 너비 조절" });
  const width = async () => Math.round((await pane.boundingBox())?.width ?? 0);
  await expect(handle).toHaveAttribute("aria-valuenow", "300");
  await expect.poll(width).toBe(300);
  await handle.focus();
  await handle.press("ArrowRight");
  await expect(handle).toHaveAttribute("aria-valuenow", "316");
  await expect.poll(width).toBe(316);

  await page.setViewportSize({ width: 768, height: 800 });
  await expect(handle).toBeHidden();
  await expect.poll(width).toBe(240);

  await page.setViewportSize({ width: 769, height: 800 });
  await expect(handle).toHaveAttribute("aria-valuenow", "316");
  await expect.poll(width).toBe(316);
});

test("problem sheet pane auto-collapses transiently and restores only explicit per-sheet choices", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 750 });
  await seedEntries(page);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "시험지함" }).click();
  await page.locator(".entry-card", { hasText: "합성 UI 시험지" }).click();
  const overrides = () => page.evaluate(() => JSON.parse(localStorage.getItem("wrong-answer-entry-pane-overrides") || "{}"));
  await expect(page.getByRole("button", { name: "항목 목록 펼치기" })).toBeVisible();
  expect(await overrides()).toEqual({});

  await page.setViewportSize({ width: 1120, height: 750 });
  await expect(page.getByRole("button", { name: "항목 목록 펼치기" })).toBeVisible();
  await page.setViewportSize({ width: 1090, height: 750 });
  await expect(page.getByRole("button", { name: "항목 목록 펼치기" })).toBeVisible();
  expect(await overrides()).toEqual({});

  await page.getByRole("button", { name: "항목 목록 펼치기" }).click();
  await expect(page.getByRole("button", { name: "항목 목록 접기" })).toBeVisible();
  expect(await overrides()).toEqual({ "shell-sheet": false });
  await page.setViewportSize({ width: 1120, height: 750 });
  await page.setViewportSize({ width: 1090, height: 750 });
  await expect(page.getByRole("button", { name: "항목 목록 접기" })).toBeVisible();

  await page.locator(".entry-card", { hasText: "두 번째 시험지" }).click();
  await expect(page.getByRole("button", { name: "항목 목록 펼치기" })).toBeVisible();
  await page.getByRole("button", { name: "항목 목록 펼치기" }).click();
  await page.locator(".entry-card", { hasText: "합성 UI 시험지" }).click();
  await expect(page.getByRole("button", { name: "항목 목록 접기" })).toBeVisible();

  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "시험지함" }).click();
  await page.locator(".entry-card", { hasText: "합성 UI 시험지" }).click();
  await expect(page.getByRole("button", { name: "항목 목록 접기" })).toBeVisible();
  expect(await overrides()).toEqual({ "shell-sheet": false, "shell-sheet-other": false });
});

test("wide viewport uses the default pane state and restores a manual collapse", async ({ page }) => {
  await page.setViewportSize({ width: 1536, height: 970 });
  await seedEntries(page);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "시험지함" }).click();
  await page.locator(".entry-card", { hasText: "합성 UI 시험지" }).click();
  await expect(page.getByRole("button", { name: "항목 목록 접기" })).toBeVisible();
  await page.getByRole("button", { name: "항목 목록 접기" }).click();
  await expect(page.getByRole("button", { name: "항목 목록 펼치기" })).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("wrong-answer-entry-pane-overrides") || "{}"))).toEqual({ "shell-sheet": true });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "시험지함" }).click();
  await page.locator(".entry-card", { hasText: "합성 UI 시험지" }).click();
  await expect(page.getByRole("button", { name: "항목 목록 펼치기" })).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("wrong-answer-entry-pane-overrides") || "{}"))).toEqual({ "shell-sheet": true });
});

test("lecture fullscreen occupies the viewport and closes with Escape", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1100, height: 750 });
  await seedEntries(page);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  if (await page.locator(".sidebar-secondary-navigation").getAttribute("open") === null) await page.locator(".sidebar-secondary-navigation > summary").click();
  await page.getByRole("button", { name: "특강자료" }).click();
  await page.locator(".entry-card", { hasText: "합성 함수 특강" }).click();
  const trigger = page.getByRole("button", { name: "특강 전체 화면" });
  await trigger.click();

  const dialog = page.getByRole("dialog", { name: "합성 함수 특강 전체 화면" });
  await expect(dialog).toBeVisible();
  const box = await dialog.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(1099);
  expect(box?.height).toBeGreaterThanOrEqual(749);
  await page.screenshot({ path: testInfo.outputPath("lecture-fullscreen-1100x750.png"), fullPage: true });

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});
