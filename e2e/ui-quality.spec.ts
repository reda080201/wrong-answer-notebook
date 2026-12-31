import { expect, test } from "@playwright/test";
import { openSyntheticSheet, seedBrowserStorage, syntheticLifecycleEntry } from "./fixtures/syntheticLifecycle";

const longQuestions = syntheticLifecycleEntry.structuredQuestions.map(q => q.questionNumber !== "20" ? q : {
  ...q, contentSegments: [...q.contentSegments, ...Array.from({ length: 8 }, (_, i) => ({ id: `long-${i}`, type: "equation", latex: `\\sum_{k=1}^{n}a_k=\\frac{${i + 1}}{n}`, display: true }))],
});
const longEntry = { ...syntheticLifecycleEntry, structuredQuestions: longQuestions, questionContentSegments: Object.fromEntries(longQuestions.map(q => [q.questionNumber, q.contentSegments])) };

test("hidden AI panel does not steal focus or Escape from question theater", async ({ page }) => {
  await page.setViewportSize({ width: 1536, height: 970 });
  await seedBrowserStorage(page); await page.goto("/"); await openSyntheticSheet(page);
  await page.getByRole("button", { name: "문항별", exact: true }).click();
  await page.getByRole("button", { name: "AI 학습 대화 열기" }).click();
  const ai = page.getByRole("dialog", { name: "AI 학습 대화", exact: true });
  await ai.getByRole("textbox", { name: "메시지", exact: true }).fill("전송하지 않은 질문");
  const opener = page.getByRole("button", { name: "1번 크게 보기", exact: true });
  // The desktop AI pane is nonmodal; keyboard interaction with the sheet is allowed.
  await opener.press("Enter");
  const theater = page.getByRole("dialog", { name: "문제 크게 보기", exact: true });
  await expect(theater).toBeVisible(); await expect(ai).toBeHidden();
  const close = theater.getByRole("button", { name: "문제 크게 보기 닫기" });
  await close.press("Shift+Tab");
  await expect(theater.getByRole("button", { name: "문제 크게 보기 추가 작업" })).toBeFocused();
  await page.keyboard.press("Tab"); await expect(close).toBeFocused();
  await close.press("Escape"); await expect(theater).toHaveCount(0);
  await expect(opener).toBeFocused(); await expect(ai).toBeVisible();
  await expect(ai.getByRole("textbox", { name: "메시지", exact: true })).toHaveValue("전송하지 않은 질문");
});

test("question theater divider changes pane widths and restores the saved ratio", async ({ page }) => {
  await page.setViewportSize({ width: 1536, height: 970 });
  await seedBrowserStorage(page); await page.goto("/"); await openSyntheticSheet(page);
  await page.getByRole("button", { name: "문항별", exact: true }).click();
  const opener = page.getByRole("button", { name: "1번 크게 보기", exact: true });
  await opener.click(); await page.getByRole("button", { name: "해설 보기", exact: true }).click();
  const theater = page.getByRole("dialog", { name: "문제 크게 보기", exact: true });
  const question = theater.locator(".question-theater-question-pane");
  const solution = theater.locator(".question-theater-solution-pane");
  const divider = theater.locator(".question-theater-divider");
  const before = (await question.boundingBox())!.width;
  const handle = (await divider.boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + 80);
  await page.mouse.down(); await page.mouse.move(handle.x - 160, handle.y + 80, { steps: 8 }); await page.mouse.up();
  await expect.poll(async () => (await question.boundingBox())!.width).toBeLessThan(before - 80);
  expect((await divider.boundingBox())!.width).toBeGreaterThanOrEqual(16);
  await expect(divider).toHaveAttribute("role", "separator");
  const dragged = Number(await divider.getAttribute("aria-valuenow"));
  await divider.press("ArrowRight"); await expect(divider).toHaveAttribute("aria-valuenow", String(dragged + 1));
  await divider.press("Home"); await expect(divider).toHaveAttribute("aria-valuenow", "45");
  await divider.press("End"); await expect(divider).toHaveAttribute("aria-valuenow", "72");
  await expect(theater.getByText("1 / 30", { exact: true })).toBeVisible();
  expect((await solution.boundingBox())!.width).toBeGreaterThanOrEqual(340);
  const savedWidth = (await question.boundingBox())!.width;
  await theater.getByRole("button", { name: "문제 크게 보기 닫기" }).click();
  await opener.click(); await page.getByRole("button", { name: "해설 보기", exact: true }).click();
  await expect(divider).toHaveAttribute("aria-valuenow", "72");
  expect((await question.boundingBox())!.width).toBeCloseTo(savedWidth, 0);
  await page.setViewportSize({ width: 1101, height: 750 });
  expect((await solution.boundingBox())!.width).toBeGreaterThanOrEqual(340);
  const main = await theater.locator(".question-theater-main").boundingBox();
  const solutionBox = (await solution.boundingBox())!;
  expect(solutionBox.x + solutionBox.width).toBeLessThanOrEqual(main!.x + main!.width + 1);
});

for (const [width, theme] of [[1100, "light"], [680, "dark"]] as const) {
  test(`focus panes and controls remain separate at ${width} ${theme}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 750 });
    await seedBrowserStorage(page, [longEntry]);
    await page.addInitScript(t => localStorage.setItem("wrong-answer-theme", t), theme);
    await page.goto("/"); await openSyntheticSheet(page);
    await page.getByRole("button", { name: "문항별", exact: true }).click();
    await page.getByRole("button", { name: "20번 크게 보기", exact: true }).click();
    await page.getByRole("button", { name: "해설 보기", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "문제 크게 보기" });
    const boxes = await dialog.evaluate(el => {
      const rect = (selector: string) => el.querySelector(selector)!.getBoundingClientRect().toJSON();
      return { question: rect(".question-theater-question-pane"), solution: rect(".question-theater-solution-pane"), dock: rect(".question-theater-dock") };
    });
    expect(boxes.question.bottom).toBeLessThanOrEqual(boxes.solution.top + 1);
    expect(boxes.solution.bottom).toBeLessThanOrEqual(boxes.dock.top + 1);
    expect(boxes.question.height).toBeGreaterThan(100);
    expect(boxes.solution.height).toBeGreaterThan(100);
    await expect(page.getByRole("button", { name: "AI 학습 대화 열기" })).toBeHidden();
    const next = dialog.getByRole("button", { name: "다음", exact: true });
    expect((await next.boundingBox())!.height).toBeGreaterThanOrEqual(40);
    await next.click(); await expect(dialog.getByText("21 / 30", { exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: "문제 크게 보기 추가 작업" }).click();
    await dialog.getByRole("menuitem", { name: "난이도 수정", exact: true }).click();
    await expect(dialog.getByRole("slider", { name: "현재 문제 난이도 점수" })).toBeVisible();
    const edited = await dialog.evaluate(el => ({ main: el.querySelector(".question-theater-main")!.getBoundingClientRect().toJSON(), dock: el.querySelector(".question-theater-dock")!.getBoundingClientRect().toJSON() }));
    expect(edited.main.height).toBeGreaterThan(100);
    expect(edited.main.bottom).toBeLessThanOrEqual(edited.dock.top + 1);
    await dialog.getByRole("button", { name: "자동", exact: true }).click();
    await page.screenshot({ path: testInfo.outputPath("focus.png") });
    await dialog.getByRole("button", { name: "문제 크게 보기 닫기" }).click();
    await expect(page.getByRole("button", { name: "AI 학습 대화 열기" })).toBeVisible();
  });
}

test("long reading lists defer bodies, while navigation, search and print expose content", async ({ page }) => {
  await seedBrowserStorage(page); await page.goto("/"); await openSyntheticSheet(page);
  await page.getByRole("button", { name: "문항별", exact: true }).click();
  await expect(page.locator('[data-question-body="deferred"]').first()).toBeAttached();
  expect(await page.locator('[data-question-body="mounted"]').count()).toBeLessThan(30);
  await page.getByRole("button", { name: "30번 크게 보기", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "문제 크게 보기" }).getByText("문제 30", { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "문제 크게 보기 닫기" }).click();
  await page.getByRole("button", { name: "시험지 검색", exact: true }).click();
  await page.getByRole("searchbox", { name: "시험지 안에서 검색" }).fill("30번");
  await expect(page.locator('[data-question-body="mounted"]')).toHaveCount(30);
  await page.getByRole("button", { name: "시험지 검색 닫기" }).click();
  await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
  await expect(page.locator('[data-question-body="mounted"]')).toHaveCount(30);
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await page.getByRole("button", { name: "AI 학습 대화 열기" }).click();
  const message = page.getByRole("textbox", { name: "메시지", exact: true }); await message.fill("전송 전 보존할 문장");
  await expect(page.getByRole("button", { name: "전송", exact: true })).toBeDisabled();
  await message.press("Enter"); await expect(message).toHaveValue("전송 전 보존할 문장");
  await expect(page.getByRole("button", { name: "기록 다시 불러오기" })).toHaveCount(0);
  await expect(page.getByText("응답에 실패했습니다.", { exact: true })).toHaveCount(0);
});

test("view settings open on the first selection and yield focus to the keyboard shortcut", async ({ page }) => {
  await seedBrowserStorage(page);
  await page.goto("/");
  await openSyntheticSheet(page);
  const more = page.getByRole("button", { name: "문제지 더보기", exact: true });
  const settings = page.getByRole("group", { name: "보기 설정", exact: true });
  const openSettings = async () => {
    await more.click();
    await page.getByRole("menuitem", { name: "보기 설정", exact: true }).click();
    await expect(settings).toBeVisible();
    await expect(settings.getByRole("button").first()).toBeFocused();
  };
  await openSettings();
  await page.keyboard.press("Escape");
  await expect(settings).toHaveCount(0);
  await expect(more).toBeFocused();
  await openSettings();
  await page.keyboard.press("Control+k");
  await expect(settings).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "명령 팔레트", exact: true }).getByRole("combobox")).toBeFocused();
});

test("narrow sheet toolbar keeps the menu on one line and opens export by keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 780 });
  await seedBrowserStorage(page);
  await page.addInitScript(() => localStorage.setItem("wrong-answer-theme", "dark"));
  await page.goto("/");
  await openSyntheticSheet(page);
  await page.getByRole("button", { name: "문항별", exact: true }).click();
  const more = page.getByRole("button", { name: "문제지 더보기" });
  for (const width of [900, 850, 821, 820, 800]) {
    await page.setViewportSize({ width, height: 780 });
    await expect(more).toBeInViewport({ ratio: 1 });
    const box = (await more.boundingBox())!;
    const search = (await page.getByRole("button", { name: "시험지 검색", exact: true }).boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(38);
    expect(box.height).toBeLessThanOrEqual(44);
    expect(Math.abs(box.y + box.height / 2 - search.y - search.height / 2)).toBeLessThanOrEqual(1);
  }
  const previous = page.getByRole("button", { name: "하단 이전 문제" });
  await expect(previous).toHaveAccessibleDescription("첫 번째 문항입니다");
  await expect(page.locator(".study-control-row--primary .sr-only")).toHaveCSS("width", "1px");
  await more.press("Enter");
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem", { name: "수정", exact: true })).toBeFocused();
  await expect(menu.getByRole("menuitem", { name: "해설지", exact: true })).toHaveCount(0);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitem", { name: "공유·내보내기" })).toBeFocused();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "공유·내보내기" });
  const heading = (await dialog.getByRole("heading", { name: "공유·내보내기" }).boundingBox())!;
  const close = (await dialog.getByRole("button", { name: "닫기", exact: true }).boundingBox())!;
  expect(close.x).toBeGreaterThan(heading.x + heading.width);
  expect(close.y).toBeLessThan(heading.y + heading.height);
  const options = dialog.locator(".export-hub-option");
  await expect(options).toHaveCount(4);
  for (const option of await options.all()) expect((await option.boundingBox())!.height).toBeLessThan(80);
  await dialog.getByRole("button", { name: /문항만 추출/ }).press("Enter");
  await expect(dialog.getByRole("button", { name: "문항 ZIP 다운로드" })).toBeVisible();
});

test("practice and real exam navigation use the same control size", async ({ page }) => {
  await seedBrowserStorage(page);
  await page.goto("/");
  await openSyntheticSheet(page);
  await page.getByRole("button", { name: "문제 풀기", exact: true }).click();
  const checkNavigation = async (name: string) => {
    const navigation = page.getByRole("navigation", { name, exact: true });
    await expect(navigation.getByRole("button", { name: "이전", exact: true })).toBeDisabled();
    await expect(navigation.getByRole("button", { name: "다음", exact: true })).toBeEnabled();
    for (const label of ["이전", "다음"]) {
      const control = navigation.getByRole("button", { name: label, exact: true });
      await expect(control).toHaveCSS("font-size", "14px");
      await expect(control).toHaveCSS("height", "38px");
    }
  };
  await checkNavigation("문항 이동");
  await page.reload();
  await openSyntheticSheet(page);
  await page.getByRole("button", { name: "실전 모드", exact: true }).click();
  await page.getByRole("button", { name: "실전 모드 시작", exact: true }).click();
  await checkNavigation("실전 문항 이동");
});

for (const [width, theme] of [[1440, "light"], [800, "dark"]] as const) {
  test(`filter surfaces share control dimensions at ${width}px in ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 780 });
    await seedBrowserStorage(page);
    await page.addInitScript(value => localStorage.setItem("wrong-answer-theme", value), theme);
    await page.goto("/");
    const sidebar = page.getByRole("complementary", { name: "주요 탐색" });
    const openSection = async (name: string) => {
      const button = sidebar.getByRole("button", { name, exact: true });
      if (!await button.isVisible()) await sidebar.locator(".sidebar-secondary-navigation > summary").click();
      await button.click();
    };
    const checkDimensions = async (selector: string, count: number) => {
      const controls = page.locator(selector);
      await expect(controls).toHaveCount(count);
      for (const control of await controls.all()) {
        await expect(control).toHaveCSS("font-size", "14px");
        await expect(control).toHaveCSS("height", "38px");
      }
    };
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await checkDimensions(".toolbar .ui-search-field, .toolbar-filter-button", 2);
    await openSection("보관함");
    await checkDimensions(".library-toolbar-controls .ui-search-field, .library-toolbar-controls select", 2);
    await openSection("문제 은행");
    await checkDimensions(".question-bank-actions .ui-search-field, .question-bank-actions select, .question-bank-actions > button", 4);
    await checkDimensions(".question-bank-commands > button", 3);
    await expect(page.getByRole("button", { name: "AI 학습 대화 열기" })).toBeVisible();
    const bankSearch = page.locator(".question-bank-search .ui-search-field");
    const searchBox = (await bankSearch.boundingBox())!;
    const title = (await page.locator(".question-bank-view__header h2").boundingBox())!;
    expect(searchBox.x).toBe(title.x);
    await bankSearch.getByRole("searchbox").fill("임시 검색어");
    await bankSearch.getByRole("button", { name: "검색어 지우기" }).click();
    await expect(bankSearch.getByRole("searchbox")).toBeFocused();
    await expect(bankSearch.getByRole("searchbox")).toHaveValue("");
    await page.getByRole("region", { name: "문제 은행" }).getByRole("button", { name: "필터", exact: true }).click();
    const bankFilters = page.getByRole("dialog", { name: "문제 은행 필터" });
    await checkDimensions(".question-bank-filters .ui-search-field, .question-bank-filter-grid--basic :is(select, input)", 5);
    const bankFilterBox = (await bankFilters.locator(".ui-search-field").boundingBox())!;
    expect(bankFilterBox.width).toBe((await bankFilters.locator(".question-bank-filter-grid--basic").boundingBox())!.width);
    for (const check of await bankFilters.getByRole("checkbox").all()) {
      const gap = await check.evaluate(input => {
        const box = input.getBoundingClientRect();
        const label = input.closest("label")!.getBoundingClientRect();
        return Math.abs(box.y + box.height / 2 - label.y - label.height / 2);
      });
      expect(gap).toBeLessThanOrEqual(1);
    }
    await bankFilters.getByText("고급 필터", { exact: true }).click();
    const explanation = bankFilters.locator(".question-bank-advanced-filters label").filter({ has: page.getByText("해설", { exact: true }) });
    await expect(explanation.locator("option:checked")).toHaveText("제한 없음");
    await page.keyboard.press("Escape");
    await openSection("학습 허브");
    await checkDimensions(".learning-hub-filters .ui-search-field, .learning-hub-filters select, .learning-hub-filters > button", 4);
    const hubSearch = (await page.locator(".learning-hub-filters .ui-search-field").boundingBox())!;
    expect(hubSearch.x).toBe(searchBox.x);
    expect(hubSearch.y).toBe(searchBox.y);
    for (const search of await page.locator(".learning-hub-filters .ui-search-field input").all()) {
      await expect(search).toHaveCSS("padding-inline-start", "36px");
      await expect(search).toHaveCSS("font-size", "14px");
    }
  });
}

test("study tabs retain keyboard focus across paper and other views", async ({ page }) => {
  await seedBrowserStorage(page);
  await page.goto("/");
  await openSyntheticSheet(page);
  const tabs = page.getByRole("tablist", { name: "학습 보기 모드" });
  const paper = tabs.getByRole("tab", { name: "문제지" });
  await paper.focus();
  for (const [key, name, mode] of [
    ["ArrowRight", "해설지", "solution"],
    ["ArrowRight", "특강", "learning"],
    ["End", "분석", "analysis"],
    ["ArrowRight", "문제지", "paper"],
    ["ArrowLeft", "분석", "analysis"],
    ["Home", "문제지", "paper"],
  ]) {
    await page.keyboard.press(key);
    await expect(tabs.getByRole("tab", { name })).toBeFocused();
    await expect(tabs.getByRole("tab", { name, selected: true })).toBeVisible();
    await expect(page.getByRole("tabpanel", { name: `${mode} 학습 패널` })).toBeVisible();
  }
  await page.keyboard.press("Tab");
  await expect(tabs.locator(":focus")).toHaveCount(0);
});

for (const theme of ["light", "dark"]) {
  test(`command palette interaction text keeps readable contrast in ${theme}`, async ({ page }) => {
    await seedBrowserStorage(page);
    await page.addInitScript(value => localStorage.setItem("wrong-answer-theme", value), theme);
    await page.goto("/");
    await openSyntheticSheet(page);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await page.keyboard.press("Control+k");
    const dialog = page.getByRole("dialog", { name: "명령 팔레트", exact: true });
    await expect(dialog).toBeVisible();
    const option = dialog.getByRole("option").first();
    for (const interaction of ["hover", "focus"] as const) {
      await option[interaction]();
      const ratios = await option.evaluate(element => {
        const luminance = (rgb: string) => {
          const [r, g, b] = (rgb.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number).map(value => {
            const channel = value / 255;
            return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
          });
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        const background = luminance(getComputedStyle(element).backgroundColor);
        return [element, ...element.querySelectorAll("small")].map(text => {
          const foreground = luminance(getComputedStyle(text).color);
          return (Math.max(background, foreground) + 0.05) / (Math.min(background, foreground) + 0.05);
        });
      });
      for (const ratio of ratios) expect(ratio).toBeGreaterThanOrEqual(4.5);
    }
  });
}

test("study zoom cancels modified wheel events while preserving regular scrolling", async ({ page }) => {
  await seedBrowserStorage(page);
  await page.goto("/");
  await openSyntheticSheet(page);
  await page.getByRole("button", { name: "문제 풀기", exact: true }).click();
  const viewport = page.locator(".exam-session-body .study-zoom-viewport");
  await expect(viewport).toBeVisible();
  for (const ctrlKey of [false, true]) {
    const scrollAllowed = await viewport.evaluate((element, ctrlKey) => element.dispatchEvent(
      new WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey, deltaY: -100 }),
    ), ctrlKey);
    expect(scrollAllowed).toBe(!ctrlKey);
  }
  await expect.poll(() => viewport.evaluate(element => (element as HTMLElement).style.getPropertyValue("--study-zoom-scale"))).toBe("1.1");
});

test("original practice controls stay separate near the compact breakpoint", async ({ page }) => {
  const source = "img_ui_quality_original";
  await seedBrowserStorage(page, [{ ...syntheticLifecycleEntry, sourcePageImages: [source] }]);
  await page.addInitScript(name => localStorage.setItem(name, "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='200' height='280'/%3E"), source);
  await page.setViewportSize({ width: 1000, height: 750 });
  await page.goto("/");
  await openSyntheticSheet(page);
  await page.getByRole("button", { name: "문제 풀기", exact: true }).click();
  const modes = page.locator(".exam-source-view-switch__modes");
  const answers = page.locator(".exam-source-answer-toggle");
  await expect(modes).toBeVisible();
  await modes.getByRole("button", { name: "원본 문제지", exact: true }).click();
  await expect(answers).toBeVisible();
  for (const width of [820, 821, 900, 1000]) {
    await page.setViewportSize({ width, height: 750 });
    const modeBox = (await modes.boundingBox())!;
    const answerBox = (await answers.boundingBox())!;
    expect(modeBox.x + modeBox.width <= answerBox.x || modeBox.y + modeBox.height <= answerBox.y).toBe(true);
  }
});

test("AI chat remains reachable above the original paper focus view", async ({ page }) => {
  await seedBrowserStorage(page, [{ ...syntheticLifecycleEntry, sourcePageImages: ["img_ui_quality_original"] }]);
  await page.goto("/");
  await page.evaluate(() => localStorage.setItem("img_ui_quality_original", "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='200' height='280'/%3E"));
  await openSyntheticSheet(page);
  await page.getByRole("button", { name: "원본 집중 보기", exact: true }).click();
  const launcher = page.getByRole("button", { name: "AI 학습 대화 열기" });
  await launcher.click({ timeout: 5000 });
  const chat = page.getByRole("dialog", { name: "AI 학습 대화", exact: true });
  await expect(chat).toBeVisible();
  await chat.getByRole("textbox", { name: "메시지", exact: true }).click({ timeout: 5000 });
});

for (const [width, height] of [[800, 600], [1100, 750], [1440, 900]] as const) {
  test(`settings and question navigation keep their geometry at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const questions = syntheticLifecycleEntry.structuredQuestions.map(question => question.questionNumber === "2" ? {
      ...question,
      contentSegments: [
        ...question.contentSegments,
        ...Array.from({ length: 30 }, (_, i) => ({ id: `paragraph-${i}`, type: "text", text: `긴 문항의 문단 ${i + 1}` })),
      ],
    } : question);
    await seedBrowserStorage(page, [{
      ...syntheticLifecycleEntry,
      structuredQuestions: questions,
      questionContentSegments: Object.fromEntries(questions.map(question => [question.questionNumber, question.contentSegments])),
    }]);
    await page.goto("/");
    await page.getByRole("button", { name: "설정", exact: true }).click();
    const settings = page.getByRole("dialog", { name: "설정", exact: true });
    const tabs = settings.getByRole("navigation", { name: "설정 섹션" });
    const panel = settings.locator(".settings-modal-panel");
    await expect(tabs.getByRole("button", { name: "일반", exact: true })).toBeVisible();
    const panelWidth = () => panel.evaluate(el => el.clientWidth);
    const initialSettingsBox = await settings.boundingBox();
    const initialPanelWidth = await panelWidth();
    await expect(panel).toHaveCSS("scrollbar-gutter", "stable");
    for (const name of ["보기", "AI & 연결", "일반"]) {
      await tabs.getByRole("button", { name, exact: true }).click();
      if (name === "AI & 연결") expect(await panel.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
      expect(await panelWidth()).toBe(initialPanelWidth);
      expect(await settings.boundingBox()).toEqual(initialSettingsBox);
    }
    await settings.getByRole("button", { name: "닫기", exact: true }).click();

    await openSyntheticSheet(page);
    await page.getByRole("button", { name: "문항별", exact: true }).click();
    await page.getByRole("button", { name: "1번 크게 보기", exact: true }).click();
    const theater = page.getByRole("dialog", { name: "문제 크게 보기" });
    const question = theater.locator(".question-theater-question-pane");
    const solution = theater.locator(".question-theater-solution-pane");
    const dock = theater.locator(".question-theater-dock");
    const next = theater.getByRole("button", { name: "다음", exact: true });
    await expect(question).toHaveCSS("scrollbar-gutter", "stable");
    const initialQuestionBox = await question.boundingBox();
    const initialQuestionWidth = await question.evaluate(el => el.clientWidth);
    const initialDockBox = await dock.boundingBox();
    await next.click();
    await expect(theater.getByText("2 / 30", { exact: true })).toBeVisible();
    expect(await question.evaluate(el => el.scrollHeight - el.clientHeight)).toBeGreaterThan(500);
    expect(await question.evaluate(el => el.clientWidth)).toBe(initialQuestionWidth);
    expect(await question.boundingBox()).toEqual(initialQuestionBox);

    await theater.getByRole("button", { name: "해설 보기", exact: true }).click();
    await expect(solution).toHaveCSS("scrollbar-gutter", "stable");
    const splitQuestionBox = await question.boundingBox();
    const splitSolutionBox = await solution.boundingBox();
    expect(splitSolutionBox).not.toBeNull();
    await next.click();
    await expect(theater.getByText("3 / 30", { exact: true })).toBeVisible();
    expect(await question.boundingBox()).toEqual(splitQuestionBox);
    expect(await solution.boundingBox()).toEqual(splitSolutionBox);
    await theater.getByRole("button", { name: "해설 닫기", exact: true }).click();
    await expect(solution).toHaveCount(0);
    expect(await question.boundingBox()).toEqual(initialQuestionBox);
    expect(await dock.boundingBox()).toEqual(initialDockBox);
    await theater.getByRole("button", { name: "문제 크게 보기 닫기" }).click();

    await page.getByRole("button", { name: "실전 모드", exact: true }).click();
    await page.getByRole("button", { name: "실전 모드 시작", exact: true }).click();
    const expandAnswerSheet = page.getByRole("button", { name: "답안지 펼치기", exact: true });
    const collapseAnswerSheet = page.getByRole("button", { name: "답안지 접기", exact: true });
    await expect(expandAnswerSheet.or(collapseAnswerSheet)).toBeVisible();
    if (await expandAnswerSheet.isVisible()) await expandAnswerSheet.click();
    await page.getByRole("button", { name: /^9번 미응답/ }).click();
    const realNav = page.getByRole("navigation", { name: "실전 문항 이동" });
    const previousReal = realNav.getByRole("button", { name: "이전", exact: true });
    const nextReal = realNav.getByRole("button", { name: "다음", exact: true });
    await expect(realNav.getByText("9 / 30", { exact: true })).toBeVisible();
    const buttons = await Promise.all([previousReal.boundingBox(), nextReal.boundingBox()]);
    await nextReal.click();
    await expect(realNav.getByText("10 / 30", { exact: true })).toBeVisible();
    expect(await Promise.all([previousReal.boundingBox(), nextReal.boundingBox()])).toEqual(buttons);
  });
}
