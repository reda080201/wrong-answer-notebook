import { expect, test } from "@playwright/test";
import { seedBrowserStorage, syntheticLifecycleEntry } from "./fixtures/syntheticLifecycle";

test("quick filters clear prior picks and saved searches survive a reload", async ({ page }) => {
  await seedBrowserStorage(page, [syntheticLifecycleEntry]);
  await page.goto("/");
  const openBank = () => page.getByRole("button", { name: "문제 은행", exact: true }).click();
  await openBank();
  const bank = page.getByRole("region", { name: "문제 은행" });
  const quick = bank.getByRole("group", { name: "빠른 필터" });
  await bank.getByRole("button", { name: "10개 추출", exact: true }).click();
  await expect(bank.getByRole("button", { name: "이 10개 복습 시작" })).toBeVisible();
  await quick.getByRole("button", { name: "중요 문제" }).click();
  await expect(bank.getByText("문항 0개", { exact: true })).toBeVisible();
  await expect(bank.getByRole("button", { name: /복습 시작|개 추출/ })).toHaveCount(0);
  await bank.getByRole("button", { name: "전체 문항 보기" }).click();

  const search = bank.getByRole("searchbox");
  await search.fill("유일한 검색 문구");
  await bank.getByRole("button", { name: "필터", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "문제 은행 필터" });
  await dialog.locator("summary", { hasText: "저장한 필터" }).click();
  await dialog.getByLabel("필터 이름").fill("시험지 검색");
  await dialog.getByLabel("검색어 포함").check();
  await dialog.getByRole("button", { name: "현재 필터 저장" }).click();
  await expect.poll(async () => page.evaluate(() => JSON.stringify(localStorage))).toContain("시험지 검색");
  await page.reload();
  await openBank();
  await bank.getByRole("button", { name: "필터", exact: true }).click();
  await dialog.locator("summary", { hasText: "저장한 필터" }).click();
  await dialog.getByRole("combobox", { name: "저장한 필터" }).selectOption({ label: "시험지 검색" });
  await dialog.getByRole("button", { name: "적용", exact: true }).click();
  await expect(search).toHaveValue("유일한 검색 문구");
});
