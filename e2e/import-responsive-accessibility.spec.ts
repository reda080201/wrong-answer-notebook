import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { seedBrowserStorage } from "./fixtures/syntheticLifecycle";

for (const theme of ["light", "dark"]) {
  test(`import controls stay keyboard-accessible across layout boundaries in ${theme}`, async ({ page }) => {
    await seedBrowserStorage(page, []);
    await page.addInitScript(value => localStorage.setItem("wrong-answer-theme", value), theme);
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await page.getByRole("button", { name: "시험지함", exact: true }).click();
    await page.getByRole("button", { name: "첫 시험지 가져오기", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "시험지 가져오기", exact: true });
    const launcher = dialog.locator(".import-source-launcher");
    const packageInput = launcher.locator("#gpt-all-in-one-file");
    await expect(packageInput).toBeEnabled();
    await dialog.getByRole("button", { name: "파일 / ZIP / JSON", exact: true }).focus();
    for (let i = 0; i < 20; i++) {
      await page.keyboard.press("Tab");
      if (await packageInput.evaluate(input => document.activeElement === input)) break;
    }
    await expect(packageInput).toBeFocused();
    await expect(launcher.locator('label[for="gpt-all-in-one-file"]')).toHaveCSS("outline-style", "solid");
    for (const width of [639, 640, 641, 767, 768, 769, 1099, 1100, 1101, 1439, 1440, 1441]) {
      await page.setViewportSize({ width, height: 800 });
      await expect(dialog).toBeVisible();
      const box = await dialog.boundingBox();
      expect(box?.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
      await expect(packageInput).toBeFocused();
    }
    expect((await new AxeBuilder({ page }).include(".import-source-launcher")
      .withRules(["button-name", "label", "color-contrast"]).analyze()).violations).toEqual([]);
  });
}
