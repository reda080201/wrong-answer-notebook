import { expect, test } from "@playwright/test";
import { seedBrowserStorage, syntheticLifecycleEntry } from "./fixtures/syntheticLifecycle";

const sizes = [
  { width: 1100, height: 750 },
  { width: 1280, height: 720 },
  { width: 1440, height: 900 },
];

test("library search and sort stay inside the pane at narrow desktop widths", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 780 });
  await seedBrowserStorage(page);
  await page.goto("/");
  const navigation = page.locator(".sidebar-secondary-navigation");
  if (await navigation.getAttribute("open") === null) await navigation.locator("summary").click();
  await page.getByRole("button", { name: "보관함", exact: true }).click();

  const toolbar = page.locator(".library-resource-toolbar");
  const breadcrumb = toolbar.getByRole("button", { name: "보관함" });
  const search = toolbar.getByRole("searchbox");
  const sort = toolbar.getByRole("combobox", { name: "정렬" });
  await expect(toolbar.getByRole("heading", { name: "최근 자료" })).toBeVisible();
  await expect(breadcrumb).toHaveCount(0);
  await page.getByRole("navigation", { name: "과목 목록" }).getByRole("button", { name: /수학/ }).click();
  await expect(search).toHaveCSS("font-size", "14px");
  await expect(toolbar.locator(".ui-search-field")).toHaveCSS("height", "38px");
  await expect(sort).toHaveCSS("height", "38px");
  for (const width of [900, 850, 821, 820, 800, 768]) {
    await page.setViewportSize({ width, height: 780 });
    await expect(breadcrumb).toBeInViewport({ ratio: 1 });
    await expect(search).toBeInViewport({ ratio: 1 });
    await expect(sort).toBeInViewport({ ratio: 1 });
    const pane = (await page.locator(".library-resource-pane").boundingBox())!;
    await expect.poll(() => toolbar.evaluate(element => {
      const heading = element.querySelector('[aria-label="보관함 경로"]')?.getBoundingClientRect();
      const field = element.querySelector(".ui-search-field")?.getBoundingClientRect();
      return heading && field ? Math.abs(field.x - heading.x) : Infinity;
    })).toBeLessThan(1);
    const box = (await sort.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(pane.x + pane.width);
    const crumb = (await breadcrumb.boundingBox())!;
    expect(crumb.height).toBeLessThan(38);
  }
  await sort.selectOption("name");
  await expect(sort).toHaveValue("name");
  await breadcrumb.click();
  await expect(toolbar.getByRole("heading", { name: "전체 자료" })).toBeVisible();
});

test.describe("Library file view", () => {
  for (const size of sizes) {
    test(`${size.width}x${size.height} keeps file rows compact and usable`, async ({ page }, testInfo) => {
      await page.setViewportSize(size);
      const entries = [1, 2, 3].map((index) => ({
        ...syntheticLifecycleEntry,
        id: `library-file-${index}`,
        title: index === 1 ? "매우 긴 보관함 자료 제목이 한 줄에서 줄임표로 표시되는지 확인하는 자료" : `파일형 자료 ${index}`,
        updatedAt: `2026-08-${String(10 + index).padStart(2, "0")}T00:00:00.000Z`,
      }));
      await seedBrowserStorage(page, entries);
      await page.addInitScript(() => {
        localStorage.setItem("wrong-answer-settings", JSON.stringify({
          libraryPreferences: {
            separateMockExams: false,
            defaultUnitView: "home",
            listDensity: "standard",
            showUserFolders: true,
            displayMode: "file",
          },
        }));
      });
      await page.goto("/", { waitUntil: "domcontentloaded" });
      if (await page.locator(".sidebar-secondary-navigation").getAttribute("open") === null) await page.locator(".sidebar-secondary-navigation > summary").click();
      await page.getByRole("button", { name: "보관함", exact: true }).click();

      const library = page.getByRole("region", { name: "학습 자료 보관함" });
      const row = library.locator(".library-resource-row--file").first();
      await expect(row).toBeVisible();
      await expect.poll(async () => (await row.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      await expect.poll(async () => (await row.boundingBox())?.height ?? 0).toBeLessThanOrEqual(52);
      await expect(row.locator(".library-resource-name")).toHaveCSS("white-space", "nowrap");
      await expect(row.locator(".library-file-favorite")).toBeVisible();
      await expect(row.locator(".library-file-menu > button")).toBeVisible();
      await expect(row.locator(".library-file-favorite")).toHaveAttribute("aria-pressed", "false");
      await expect.poll(async () => library.evaluate((element) => Math.max(element.scrollWidth - element.clientWidth, 0))).toBeLessThanOrEqual(1);

      const [titleButton, star, menuTrigger] = await Promise.all([
        row.locator(".library-file-open").boundingBox(),
        row.locator(".library-file-favorite").boundingBox(),
        row.locator(".library-file-menu > button").boundingBox(),
      ]);
      expect(titleButton).not.toBeNull();
      expect(star).not.toBeNull();
      expect(menuTrigger).not.toBeNull();
      if (titleButton && star && menuTrigger) {
        expect(star.y).toBeGreaterThanOrEqual(titleButton.y);
        expect(star.y + star.height).toBeLessThanOrEqual(titleButton.y + titleButton.height + 2);
        expect(menuTrigger.y).toBeGreaterThanOrEqual(titleButton.y);
        expect(menuTrigger.y + menuTrigger.height).toBeLessThanOrEqual(titleButton.y + titleButton.height + 2);
        expect(star.x - (titleButton.x + titleButton.width)).toBeLessThanOrEqual(16);
        expect(menuTrigger.x - (star.x + star.width)).toBeLessThanOrEqual(16);
      }
      await page.screenshot({ path: testInfo.outputPath(`library-file-${size.width}x${size.height}.png`), fullPage: true });
    });
  }
});
