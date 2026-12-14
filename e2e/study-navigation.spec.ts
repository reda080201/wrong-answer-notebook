import { expect, test } from "@playwright/test";
import { openSyntheticSheet, seedBrowserStorage } from "./fixtures/syntheticLifecycle";

test("palette confirms replacing an edited sheet and can return to its draft", async ({ page }) => {
  await seedBrowserStorage(page);
  await page.goto("/");
  await openSyntheticSheet(page);
  await page.getByRole("button", { name: "문제지 더보기" }).click();
  await page.getByRole("menuitem", { name: "수정", exact: true }).click();
  const title = page.getByLabel("제목", { exact: true });
  await title.fill("작성 중인 제목");
  const requestNew = async () => {
    await page.keyboard.press("Control+k");
    await page.getByRole("option", { name: /새 문제지 추가/ }).click();
  };
  await requestNew();
  await page.getByRole("button", { name: "계속 작성" }).click();
  await expect(title).toHaveValue("작성 중인 제목");
  await expect(title).toBeFocused();
  await requestNew();
  await page.getByRole("button", { name: "변경사항 버리고 닫기" }).click();
  await expect(page.getByRole("dialog", { name: "문제지 추가" })).toBeVisible();
  await expect(title).toHaveValue("");
});

test("search history, filter cancellation and settings focus follow the active screen", async ({ page }) => {
  await seedBrowserStorage(page);
  await page.goto("/");
  await page.getByRole("button", { name: "시험지함", exact: true }).click();
  const search = page.getByRole("searchbox", { name: "자료 검색" });
  const count = await page.evaluate(() => history.length);
  await search.pressSequentially("E2E");
  expect(await page.evaluate(() => history.length)).toBe(count);
  await page.locator(".entry-card").first().click();
  await page.goBack();
  await expect(search).toHaveValue("E2E");
  await page.getByRole("button", { name: "필터", exact: true }).click();
  await page.getByRole("button", { name: "취소", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "필터", exact: true })).toBeVisible();
  await page.locator(".entry-card").first().click();
  await expect(page.getByRole("button", { name: "문제지 더보기" })).toBeVisible();
  const settings = page.getByRole("button", { name: "설정", exact: true });
  await settings.click();
  const settingsDialog = page.getByRole("dialog", { name: "설정", exact: true });
  await expect(settingsDialog.getByRole("button", { name: "닫기", exact: true })).toBeFocused();
  await page.keyboard.press("Control+f");
  await expect(settingsDialog).toBeVisible();
  await expect(page.getByLabel("시험지 안에서 검색")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(settings).toBeFocused();
  await page.keyboard.press("Control+f");
  await expect(page.getByLabel("시험지 안에서 검색")).toBeFocused();
});
