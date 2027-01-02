import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { openSyntheticSheet, seedBrowserStorage } from "./fixtures/syntheticLifecycle";

for (const theme of ["light", "dark"] as const) {
  test(`primary controls and settings have accessible names and contrast in ${theme}`, async ({ page }) => {
    await seedBrowserStorage(page, []);
    await page.goto("/");
    await page.evaluate(value => localStorage.setItem("wrong-answer-theme", value), theme);
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);

    const scan = (selector: string) => new AxeBuilder({ page }).include(selector)
      .withRules(["button-name", "label", "aria-valid-attr-value", "color-contrast"]).analyze();
    await expect(page.locator(".toolbar")).toBeVisible();
    expect((await scan(".toolbar")).violations).toEqual([]);

    await page.getByRole("button", { name: "설정", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "설정", exact: true });
    await expect(dialog.getByRole("button", { name: "일반", exact: true })).toBeVisible();
    expect((await scan(".settings-modal")).violations).toEqual([]);
  });
}

test("sidebar respects reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await seedBrowserStorage(page, []);
  await page.goto("/");
  const sidebar = page.getByRole("complementary", { name: "주요 탐색" });
  await expect(sidebar).toHaveCSS("transition-duration", "0s");
  await sidebar.getByRole("button", { name: "앱 사이드바 접기" }).click();
  await expect(sidebar.getByRole("button", { name: "앱 사이드바 펼치기" })).toBeFocused();
});

test.describe("touch controls", () => {
  test.use({ hasTouch: true, viewport: { width: 800, height: 750 } });

  test("enlarge the sidebar and filter controls for touch", async ({ page }) => {
    await seedBrowserStorage(page, []);
    await page.goto("/");
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
    for (const name of ["앱 사이드바 접기", "오답노트", "설정", "필터", "복습 메뉴"]) {
      const control = page.getByRole("button", { name, exact: true });
      await expect(control).toBeVisible();
      const bounds = await control.boundingBox();
      expect(bounds?.height).toBeGreaterThanOrEqual(44);
      expect(bounds?.width).toBeGreaterThanOrEqual(44);
    }
  });

  test("exam sheet zoom buttons have 44px touch targets", async ({ page }) => {
    await seedBrowserStorage(page);
    await page.goto("/");
    await openSyntheticSheet(page);
    await page.getByTestId("problem-sheet-display-exam").click();
    await page.getByRole("button", { name: "줌 조절 열기" }).click();
    for (const name of ["줌 조절 접기", "문제지 축소", "문제지 확대", "초기화", "줌 컨트롤 숨기기"]) {
      const button = page.getByRole("button", { name, exact: true });
      await expect(button).toBeVisible();
      const bounds = (await button.boundingBox())!;
      expect(bounds.width).toBeGreaterThanOrEqual(44);
      expect(bounds.height).toBeGreaterThanOrEqual(44);
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    }
  });
});

test("forced colors preserves keyboard focus on search and settings controls", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active" });
  await seedBrowserStorage(page, []);
  await page.goto("/");
  const search = page.locator(".toolbar .ui-search-field");
  await search.locator("input").focus();
  await expect(search).toHaveCSS("outline-style", "solid");
  await expect(search).toHaveCSS("outline-width", "2px");
  const opener = page.getByRole("button", { name: "설정", exact: true });
  await opener.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "설정", exact: true });
  await expect(dialog.getByRole("button", { name: "일반", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(opener).toBeFocused();
  await expect(opener).toHaveCSS("outline-style", "solid");
});

test("saving an entry reports validation and successful persistence", async ({ page }) => {
  await seedBrowserStorage(page, []);
  await page.goto("/");
  await page.getByRole("button", { name: "오답노트", exact: true }).click();
  await page.locator(".sidebar-create-button").click();
  const form = page.getByRole("dialog", { name: "오답 추가", exact: true });
  const title = form.getByRole("textbox", { name: "제목", exact: true });
  await form.getByRole("button", { name: "저장", exact: true }).click();
  await expect(title).toBeFocused();
  await expect(title).toHaveAccessibleDescription(/제목, 문제, 이미지 또는 학습 내용/);
  await title.fill("접근성 저장 검사");
  await form.getByRole("button", { name: "저장", exact: true }).click();
  await expect(form).toBeHidden();
  await expect(page.getByRole("region", { name: "알림" }).getByRole("status")).toContainText("자료를 저장했습니다.");
  await expect(page.locator(".entry-list")).toContainText("접근성 저장 검사");
});

test("real exam isolates background, keeps the answer field inside its cell and restores the app", async ({ page }) => {
  await seedBrowserStorage(page);
  await page.goto("/");
  await openSyntheticSheet(page);
  await page.getByRole("button", { name: "실전 모드", exact: true }).click();
  await page.getByRole("button", { name: "실전 모드 시작", exact: true }).click();
  const exam = page.getByRole("dialog", { name: "실전 시험", exact: true });
  const root = page.locator("#root");
  await expect(exam).toHaveAttribute("aria-modal", "true");
  await expect(root).toHaveJSProperty("inert", true);
  await expect(root).toHaveAttribute("aria-hidden", "true");
  await expect.poll(() => exam.evaluate(node => node.contains(document.activeElement))).toBe(true);
  const sheet = exam.getByRole("complementary", { name: "답안지" });
  const field = sheet.getByLabel("2번 답안", { exact: true });
  await expect(field).toBeVisible();
  await expect(sheet.locator(".is-current .real-exam-answer-status-label").first()).toBeVisible();
  await expect.poll(() => field.evaluate(node => {
    const cell = node.closest(".real-exam-answer-item")!.getBoundingClientRect();
    const box = node.getBoundingClientRect();
    return box.left >= cell.left && box.right <= cell.right;
  })).toBe(true);
  await exam.getByRole("button", { name: "시험 닫기", exact: true }).click();
  await expect(exam).toHaveCount(0);
  await expect(root).toHaveJSProperty("inert", false);
  await expect(root).not.toHaveAttribute("aria-hidden", "true");
});
