import { expect, test } from "@playwright/test";
import { openSyntheticSheet, seedBrowserStorage } from "./fixtures/syntheticLifecycle";

for (const [width, height] of [[1100, 750], [1536, 970]]) {
  for (const theme of ["light", "dark"]) {
    test(`sheet controls and AI scroll at ${width}×${height} in ${theme}`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height });
      await seedBrowserStorage(page);
      await page.goto("/");
      await page.evaluate(theme => {
        localStorage.setItem("wrong-answer-theme", theme);
        localStorage.setItem("wrong-answer-ai-study-v1", JSON.stringify({
          version: 1, drafts: [], conversations: [{
            id: "layout", title: "스크롤 검증 대화", contextId: "layout-context",
            updatedAt: "2026-11-01T00:00:00Z", materials: [],
            sharing: { body: true, choices: true, images: false, answers: false, explanations: false, memo: false, learning: false },
            messages: Array.from({ length: 12 }, (_, index) => ({
              id: String(index), contextId: "layout-context", role: index % 2 ? "assistant" : "user",
              text: `합성 대화 ${index + 1} ${"메시지 영역을 확인합니다. ".repeat(8)}`,
            })),
          }],
        }));
      }, theme);
      await page.reload();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await openSyntheticSheet(page);
      const toolbar = page.locator(".problem-sheet-primary-toolbar");
      const trigger = toolbar.getByRole("button", { name: "시험지 검색", exact: true });
      await trigger.click();
      const search = toolbar.getByRole("searchbox");
      await expect(search).toBeFocused();
      const searchRow = toolbar.locator(".sheet-search--inline");
      const commands = toolbar.getByRole("group", { name: "기타 작업" });
      const controlsBox = await commands.boundingBox();
      const searchBox = await searchRow.boundingBox();
      expect(searchBox!.y).toBeGreaterThanOrEqual(controlsBox!.y + controlsBox!.height - 1);
      expect(await toolbar.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
      await page.screenshot({ path: testInfo.outputPath("sheet-search.png") });
      await search.press("Escape");
      await expect(trigger).toBeFocused();
      const more = toolbar.getByRole("button", { name: "문제지 더보기" });
      await more.press("Enter");
      const menu = toolbar.getByRole("menu");
      await expect(menu.getByRole("menuitem", { name: "해설지" })).toBeFocused();
      await page.keyboard.press("End");
      await expect(menu.getByRole("menuitem", { name: "삭제" })).toBeFocused();
      await page.screenshot({ path: testInfo.outputPath("sheet-menu.png") });
      await page.keyboard.press("Escape");
      await expect(more).toBeFocused();

      await page.getByRole("button", { name: "오답노트", exact: true }).click();
      await page.getByRole("button", { name: "AI 학습 대화 열기" }).click();
      const panel = page.getByRole("dialog", { name: "AI 학습 대화" });
      const chat = panel.locator(".ai-chat-scroll");
      await expect(panel.locator(".ai-message")).toHaveCount(12);
      await expect(panel.getByLabel("메시지")).toBeInViewport();
      expect(await chat.evaluate(node => node.scrollHeight > node.clientHeight)).toBe(true);
      expect(await panel.locator(".ai-messages").evaluate(node => getComputedStyle(node).overflowY)).toBe("visible");
      await page.screenshot({ path: testInfo.outputPath("ai-chat.png") });
      await panel.getByText(/범위 설정/).click();
      await expect(panel.locator(".ai-material-list")).toBeVisible();
      await expect(chat).toBeHidden();
      expect(await panel.locator(".ai-material-list").evaluate(node => node.clientHeight)).toBeGreaterThan(0);
      await page.screenshot({ path: testInfo.outputPath("ai-materials.png") });
    });
  }
}
