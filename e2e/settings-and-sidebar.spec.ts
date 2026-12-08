import { expect, test } from "@playwright/test";
import { seedBrowserStorage } from "./fixtures/syntheticLifecycle";

for (const width of [1100, 821, 820, 680]) {
  test(`settings stays in place and keeps a draft at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 });
    await seedBrowserStorage(page, []);
    await page.goto("/");
    const settings = page.getByRole("button", { name: "설정", exact: true });
    await settings.click();
    const dialog = page.getByRole("dialog", { name: "설정", exact: true });
    const closeButton = dialog.getByRole("button", { name: "닫기" });
    await expect(dialog.getByRole("button", { name: "일반", exact: true })).toBeVisible();
    const heading = dialog.getByRole("heading", { name: "설정", exact: true });
    await expect(heading).toHaveCSS("font-size", "20px");
    await expect(heading).toHaveCSS("font-weight", "650");
    const themeButton = dialog.getByRole("button", { name: "라이트", exact: true });
    await expect(themeButton).toHaveCSS("font-size", "14px");
    const wraps = await themeButton.evaluate((button) => {
      const text = document.createRange();
      text.selectNodeContents(button);
      return text.getClientRects().length > 1;
    });
    expect(wraps).toBe(false);
    const originalBounds = await dialog.boundingBox();
    const originalCloseBounds = await closeButton.boundingBox();
    for (const name of ["보기", "데이터", "일반", "학습"]) {
      await dialog.getByRole("button", { name, exact: true }).click();
      expect(await dialog.boundingBox()).toEqual(originalBounds);
      expect(await closeButton.boundingBox()).toEqual(originalCloseBounds);
      const horizontalOverflow = await dialog.locator(".settings-modal-panel").evaluate(el => el.scrollWidth - el.clientWidth);
      expect(horizontalOverflow).toBeLessThanOrEqual(1);
    }
    await dialog.getByRole("button", { name: "템플릿", exact: true }).click();
    await expect(dialog.getByRole("button", { name: "복사", exact: true }).first()).toHaveCSS("height", "32px");
    await dialog.getByRole("button", { name: "메모 템플릿 추가" }).click();
    await dialog.getByLabel("이름", { exact: true }).fill("복습 초안");
    await dialog.getByLabel("내용", { exact: true }).fill("다시 풀기");
    await dialog.getByRole("button", { name: "시험", exact: true }).click();
    await dialog.getByRole("button", { name: "템플릿", exact: true }).click();
    await expect(dialog.getByLabel("이름", { exact: true })).toHaveValue("복습 초안");
    await closeButton.click();
    await page.getByRole("button", { name: "계속 작성" }).click();
    await expect(page.getByRole("dialog", { name: "템플릿 변경사항을 버릴까요?" })).toHaveCount(0);
    await expect(page.locator(".settings-modal textarea")).toHaveValue("다시 풀기");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "변경사항 버리기" }).click();
    await expect(dialog).toBeHidden();
    await expect(settings).toBeFocused();
  });
}

test("sidebar create menu leaves navigation in place and settings stays available", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 750 });
  await seedBrowserStorage(page, []);
  await page.goto("/");
  const sidebar = page.getByRole("complementary", { name: "주요 탐색" });
  const exams = sidebar.getByRole("button", { name: "시험지함" });
  await exams.click();
  const before = await exams.boundingBox();
  const create = sidebar.getByRole("button", { name: "새로 만들기" });
  await expect(create).toHaveCSS("display", "flex");
  await expect(create).toHaveCSS("font-size", "14px");
  await expect(sidebar.getByRole("button", { name: "설정", exact: true })).toHaveCSS("display", "flex");
  await create.click();
  const menu = sidebar.getByRole("menu");
  await expect(menu.getByRole("menuitem", { name: "모의고사 만들기" })).toBeInViewport();
  expect((await menu.boundingBox())!.y).toBeLessThan((await create.boundingBox())!.y);
  expect(await exams.boundingBox()).toEqual(before);
  await page.keyboard.press("Escape");
  await expect(create).toBeFocused();
  await sidebar.getByRole("button", { name: "앱 사이드바 접기" }).click();
  await create.click();
  await expect(menu.getByRole("menuitem", { name: "새 문제지 추가" })).toBeInViewport();
  await page.keyboard.press("Escape");
  await sidebar.getByRole("button", { name: "개념노트" }).click();
  await expect(create).toHaveCount(0);
  await sidebar.getByRole("button", { name: "문제 은행" }).click();
  await sidebar.getByRole("button", { name: "설정", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "설정", exact: true })).toBeVisible();
});
