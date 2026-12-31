import { expect, test } from "@playwright/test";
import { openSyntheticSheet, seedBrowserStorage } from "./fixtures/syntheticLifecycle";

test.use({ viewport: { width: 800, height: 600 } });

test("문제 은행 상세는 문제 상단부터 열리고 가로로 넘치지 않는다", async ({ page }) => {
  await seedBrowserStorage(page);
  await page.goto("/");
  await page.getByRole("button", { name: "문제 은행", exact: true }).click();
  await page.locator(".question-bank-card__main").first().click();
  const dialog = page.getByRole("dialog", { name: /E2E 합성 30문항 시험지 1번/ });
  const body = dialog.locator(".dialog-body");
  await expect(dialog.locator("[data-dialog-initial-focus]")).toBeFocused();
  await expect.poll(() => body.evaluate(el => ({
    overflow: el.scrollWidth - el.clientWidth,
    top: el.scrollTop,
  }))).toEqual({ overflow: 0, top: 0 });
  await dialog.getByRole("button", { name: "닫기", exact: true }).click();
  await expect(dialog).toBeHidden();
});

test("시험지 하단 도구와 AI 추천 질문이 좁은 창에 들어간다", async ({ page }) => {
  await seedBrowserStorage(page);
  await page.goto("/");
  await openSyntheticSheet(page);
  const dock = page.locator(".study-control-row--primary");
  await expect(dock.getByTestId("question-chatgpt-help")).toBeVisible();
  await expect.poll(() => dock.evaluate(el => {
    const { left, right } = el.getBoundingClientRect();
    return [...el.querySelectorAll("button")].every(button => {
      const bounds = button.getBoundingClientRect();
      return button.scrollWidth <= button.clientWidth && bounds.left >= left - 1 && bounds.right <= right + 1;
    });
  })).toBe(true);
  await expect.poll(async () => {
    const zoom = await page.locator(".study-zoom-hud").first().boundingBox();
    const commands = await dock.boundingBox();
    return zoom && commands ? zoom.y + zoom.height <= commands.y : false;
  }).toBe(true);
  await dock.getByRole("button", { name: "AI 학습 대화 열기" }).click();
  const chat = page.getByRole("dialog", { name: "AI 학습 대화" });
  const examples = chat.locator(".ai-prompt-options button");
  await expect(examples.first()).toBeInViewport({ ratio: 1 });
  await expect(examples.last()).toBeInViewport({ ratio: 1 });
});

test("문제 은행 AI 버튼은 상단에 있고 문항 열기를 가리지 않는다", async ({ page }) => {
  await seedBrowserStorage(page);
  await page.goto("/");
  await page.getByRole("button", { name: "문제 은행", exact: true }).click();
  const bank = page.getByRole("region", { name: "문제 은행" });
  await expect(bank.getByRole("button", { name: "AI 학습 대화 열기" })).toBeVisible();
  await expect(page.getByRole("button", { name: "AI 학습 대화 열기" })).toHaveCount(1);
  const openQuestion = bank.getByRole("button", { name: /4번 문제 열기$/ }).first();
  await openQuestion.scrollIntoViewIfNeeded();
  expect(await openQuestion.evaluate(button => {
    const bounds = button.getBoundingClientRect();
    return button.contains(document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2));
  })).toBe(true);
});

test("외부 도구 연결의 설명이 선택 버튼 아래에 배치된다", async ({ page }) => {
  await seedBrowserStorage(page);
  await page.goto("/");
  await page.getByRole("button", { name: "설정", exact: true }).click();
  await page.getByRole("button", { name: "AI & 연결", exact: true }).click();
  await page.getByRole("button", { name: "외부 도구 연결", exact: true }).click();
  const hint = page.getByText(/^현재 문항은 선택한 문제의 문맥/);
  await expect(hint).toBeVisible();
  await expect.poll(() => hint.evaluate(el => {
    return el.getBoundingClientRect().top - el.previousElementSibling!.getBoundingClientRect().bottom;
  })).toBeGreaterThanOrEqual(8);
});
