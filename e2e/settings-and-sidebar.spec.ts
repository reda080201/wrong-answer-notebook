import { expect, test } from "@playwright/test";
import { seedBrowserStorage, syntheticLifecycleEntry } from "./fixtures/syntheticLifecycle";

test("settings keeps its final dimensions while the settings module loads", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 750 });
  await seedBrowserStorage(page, []);
  const { promise, resolve } = Promise.withResolvers<void>();
  await page.route(/\/(?:assets\/SettingsModal-[^/]+\.js|src\/components\/SettingsModal\.tsx)(?:\?.*)?$/, async route => {
    await promise;
    await route.continue();
  });
  await page.goto("/");
  const trigger = page.getByRole("button", { name: "설정", exact: true });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "설정", exact: true });
  let loadingBounds;
  try {
    await expect(dialog).toHaveAttribute("aria-busy", "true");
    await expect(dialog.getByRole("button", { name: "닫기", exact: true })).toBeFocused();
    loadingBounds = await dialog.boundingBox();
    expect(loadingBounds).not.toBeNull();
  } finally {
    resolve();
  }
  await expect(dialog.getByRole("button", { name: "일반", exact: true })).toBeVisible();
  expect(await dialog.boundingBox()).toEqual(loadingBounds);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("opens the notebook when optional theme and AI preferences cannot be read", async ({ page }) => {
  await page.addInitScript(() => {
    const original = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      if (key === "wrong-answer-theme" || key === "wrong-answer-ai-backup-include") {
        throw new DOMException("설정 읽기 테스트 오류", "SecurityError");
      }
      return original.call(this, key);
    };
  });
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("button", { name: "설정", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "설정", exact: true })).toBeVisible();
});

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
    if (width === 1100) {
      await dialog.locator(".template-edit-form").getByRole("button", { name: "저장", exact: true }).click();
      const name = dialog.getByLabel("이름", { exact: true });
      await expect(name).toHaveAccessibleDescription("템플릿 이름을 입력하세요.");
      await expect(name).toBeFocused();
    }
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

for (const [width, height, theme] of [[800, 600, "dark"], [1100, 750, "light"]] as const) {
  test(`primary navigation and control sizing stay consistent at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await seedBrowserStorage(page, []);
    await page.goto("/");
    if (theme === "dark") {
      await page.evaluate(() => localStorage.setItem("wrong-answer-theme", "dark"));
      await page.reload();
    }
    const sidebar = page.getByRole("complementary", { name: "주요 탐색" });
    const bank = sidebar.getByRole("button", { name: "문제 은행", exact: true });
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await expect(bank).toBeVisible();
    await bank.press("Enter");
    await expect(bank).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("region", { name: "문제 은행" })).toBeVisible();

    const tools = sidebar.locator(".sidebar-secondary-navigation");
    await tools.getByText("학습 도구", { exact: true }).press("Enter");
    await tools.getByRole("button", { name: "학습 허브" }).click();
    await expect(page.getByRole("button", { name: "학습 카드", exact: true })).toBeVisible();
    await expect(page.getByText("학습 카드 0개")).toBeVisible();
    await expect(page.getByText("아직 학습 카드가 없습니다.")).toBeVisible();

    await sidebar.getByRole("button", { name: "개념노트", exact: true }).click();
    await expect(page.getByRole("button", { name: /개념 (추가|만들기)$|^새 개념$/ })).toHaveCount(1);
    await expect(page.getByRole("button", { name: "첫 개념 만들기" })).toBeInViewport();

    await sidebar.getByRole("button", { name: "시험지함", exact: true }).click();
    const firstImport = page.getByRole("button", { name: "첫 시험지 가져오기" });
    const exams = page.getByRole("button", { name: "생성한 모의고사 열기" });
    await expect(firstImport).toHaveCSS("font-size", "14px");
    await expect(exams).toHaveCSS("font-size", "14px");

    await sidebar.getByRole("button", { name: "오답노트", exact: true }).click();
    const search = page.getByRole("searchbox", { name: "자료 검색" });
    const toolbar = page.locator(".toolbar").filter({ has: search });
    const filter = toolbar.getByRole("button", { name: "필터", exact: true });
    const review = toolbar.getByRole("button", { name: "복습 메뉴" });
    await search.fill("미분");
    for (const control of [search, filter, review]) await expect(control).toHaveCSS("font-size", "14px");
    for (const control of [toolbar.locator(".ui-search-field"), filter, review]) {
      expect((await control.boundingBox())?.height).toBe(38);
      await expect(control).toBeInViewport();
    }
    await filter.press("Enter");
    const dialog = page.getByRole("dialog", { name: "자료 필터" });
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(filter).toBeFocused();
  });
}

test("concept list keeps quick creation when a saved concept is filtered out", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 750 });
  await seedBrowserStorage(page, [{ ...syntheticLifecycleEntry, title: "미분 개념", entryKind: "concept" }]);
  await page.goto("/");
  await page.getByRole("button", { name: "개념노트", exact: true }).click();
  const list = page.getByRole("complementary", { name: "항목 목록" });
  const create = list.getByRole("button", { name: "새 개념", exact: true });
  await expect(create).toBeVisible();
  await page.getByRole("searchbox", { name: "자료 검색" }).fill("일치하지 않는 검색어");
  await expect(page.getByRole("button", { name: "검색·필터 초기화" })).toBeVisible();
  await create.click();
  await expect(page.getByRole("dialog", { name: "새 개념" })).toBeVisible();
});

test("sidebar and workspace follow the same back and forward destination", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 750 });
  await seedBrowserStorage(page, []);
  await page.goto("/");
  const sidebar = page.getByRole("complementary", { name: "주요 탐색" });
  const bank = sidebar.getByRole("button", { name: "문제 은행", exact: true });
  const hub = sidebar.getByRole("button", { name: "학습 허브", exact: true });
  const library = sidebar.getByRole("button", { name: "보관함", exact: true });
  const assertDestination = async (button: typeof bank, body: typeof bank) => {
    await expect(button).toHaveAttribute("aria-current", "page");
    await expect(sidebar.locator('button[aria-current="page"]')).toHaveCount(1);
    await expect(body).toBeVisible();
  };
  const bankBody = page.getByRole("region", { name: "문제 은행" });
  const hubBody = page.getByRole("heading", { name: "학습 허브", exact: true });
  const libraryBody = page.locator(".library-explorer");

  await bank.click();
  await assertDestination(bank, bankBody);
  await sidebar.getByText("학습 도구", { exact: true }).click();
  await hub.click();
  await assertDestination(hub, hubBody);
  await library.click();
  await assertDestination(library, libraryBody);
  await page.goBack();
  await assertDestination(hub, hubBody);
  await page.goBack();
  await assertDestination(bank, bankBody);
  await page.goForward();
  await assertDestination(hub, hubBody);
});
