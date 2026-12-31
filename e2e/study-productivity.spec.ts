import { expect, test, type Page } from "@playwright/test";
import { openSyntheticSheet, seedBrowserStorage, syntheticLifecycleEntry } from "./fixtures/syntheticLifecycle";

async function openStudyTool(page: Page, name: string) {
  const navigation = page.locator(".sidebar-secondary-navigation");
  if (await navigation.getAttribute("open") === null) await navigation.locator("summary").click();
  await navigation.getByRole("button", { name, exact: true }).click();
}

test("recent study opens the same question after reload and statistics open from study tools", async ({ page }) => {
  await seedBrowserStorage(page);
  await page.goto("/");
  await openSyntheticSheet(page);
  await page.getByRole("button", { name: "문항별", exact: true }).click();
  const next = page.getByRole("button", { name: "하단 다음 문제", exact: true });
  await next.click();
  await next.click();
  await expect.poll(() => page.evaluate(() => {
    const raw = localStorage.getItem("wrong-answer-recent-study-position");
    return raw ? JSON.parse(raw).questionNumber : null;
  })).toBe("3");
  await page.reload();
  await openStudyTool(page, "최근 학습 이어보기");
  await expect(next).toBeVisible();
  await expect.poll(() => page.evaluate(() => {
    const raw = localStorage.getItem("wrong-answer-recent-study-position");
    return raw ? JSON.parse(raw).questionNumber : null;
  })).toBe("3");
  await openStudyTool(page, "학습 통계");
  const dialog = page.getByRole("dialog", { name: "학습 통계", exact: true });
  await expect(dialog.getByText("선택한 기간에 채점된 문항이 없습니다.")).toBeVisible();
  await dialog.getByLabel("기간").selectOption("30");
  await expect(dialog.getByRole("table").first().locator("tbody tr")).toHaveCount(30);
});

test("library updates tags across selected entries and keeps their existing tags", async ({ page }) => {
  await seedBrowserStorage(page, [
    { ...syntheticLifecycleEntry, id: "bulk-a", title: "일괄 자료 하나", tags: ["원래 하나"] },
    { ...syntheticLifecycleEntry, id: "bulk-b", title: "일괄 자료 둘", tags: ["원래 둘"] },
  ]);
  await page.goto("/");
  await openStudyTool(page, "보관함");
  await page.getByRole("button", { name: "현재 결과 전체 선택" }).click();
  const bulk = page.getByRole("region", { name: "자료 일괄 작업" });
  await expect(bulk).toContainText("2개 자료 선택됨");
  await bulk.getByLabel("일괄 태그").fill("복습 준비");
  await bulk.getByRole("button", { name: "태그 추가" }).click();
  await expect.poll(() => page.evaluate(() => {
    const raw = localStorage.getItem("wrong-answer-entries");
    if (!raw) return [];
    return JSON.parse(raw).entries.map((entry: { tags: string[] }) => entry.tags);
  })).toEqual([["원래 하나", "복습 준비"], ["원래 둘", "복습 준비"]]);
});
