import { expect, test } from "@playwright/test";

const key = "wrong-answer-ai-study-v1";
test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
        if (!localStorage.getItem("wrong-answer-theme")) localStorage.setItem("wrong-answer-theme", "light");
    });
});
test("AI browser guidance retains input across panel and general settings", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1100, height: 750 });
    await page.goto("/", { waitUntil: "domcontentloaded" });
    const launcher = page.getByRole("button", { name: "AI 학습 대화 열기" });
    await launcher.click();
    const panel = page.getByRole("dialog", { name: "AI 학습 대화" });
    const message = panel.getByRole("textbox", { name: "메시지", exact: true });
    await expect(panel.locator(".ai-connection-notice")).toContainText("Windows 설치 앱");
    await expect(panel.getByRole("button", { name: "AI 연결 설정", exact: true })).toHaveCount(0);
    await expect(panel.getByRole("heading", { name: "무엇을 공부하고 있나요?" })).toBeVisible();
    await panel.screenshot({ path: testInfo.outputPath("welcome.png") });
    const example = "오답을 복습하는 방법을 알려 줘";
    await panel.getByRole("button", { name: example }).click();
    await expect(message).toBeFocused();
    await expect(message).toHaveValue(example);
    await message.fill("전송하지 않은 입력");
    await expect(panel.getByRole("button", { name: "전송", exact: true })).toBeDisabled();
    await panel.getByRole("button", { name: "AI 대화 닫기" }).click();
    await expect(panel).toBeHidden();

    await page.getByRole("button", { name: "설정", exact: true }).click();
    const settings = page.getByRole("dialog", { name: "설정", exact: true });
    await expect(settings).toBeVisible();
    await expect(launcher).toBeHidden();
    await settings.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(settings).toBeHidden();
    await expect(launcher).toBeVisible();
    await launcher.click();
    await expect(panel).toBeVisible();
    await expect(message).toHaveValue("전송하지 않은 입력");
});
for (const width of [1100, 680]) {
    test(`browser mode blocks AI sends and does not create transcript records at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 750 });
        await page.goto("/", { waitUntil: "domcontentloaded" });
        await page.getByRole("button", { name: "AI 학습 대화 열기" }).click();
        const panel = page.getByRole("dialog", { name: "AI 학습 대화" });
        await panel.getByRole("textbox", { name: "메시지", exact: true }).fill("수식 $f^{\\prime}(x)$를 설명해 줘");
        await expect(panel.getByRole("button", { name: "전송", exact: true })).toBeDisabled();
        await expect(panel.getByRole("button", { name: "마지막 질문 재시도" })).toHaveCount(0);
        await expect(panel.getByRole("textbox", { name: "메시지", exact: true })).toHaveValue(/설명해 줘$/);
        await expect(panel.locator(".ai-message--user")).toHaveCount(0);
        const users = await page.evaluate(storageKey => {
            const stored = localStorage.getItem(storageKey);
            return stored ? JSON.parse(stored).conversations.flatMap((conversation: { messages: { role: string }[] }) => conversation.messages.filter(message => message.role === "user")) : [];
        }, key);
        expect(users).toEqual([]);
    });
}

for (const width of [1100, 680]) {
test(`AI deletion failure preserves the conversation and owned draft in real browser storage at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 750 });
    const sharing = { body: true, choices: true, images: false, answers: false, explanations: false, memo: false, learning: false };
    const store = { version: 1, conversations: [{ id: "delete-e2e", title: "삭제 검증", updatedAt: "2026-10-19", contextId: "ctx", materials: [], sharing, messages: [] }], drafts: [{ id: "conversation:delete-e2e", materials: [], sharing, config: { title: "초안", subject: "수학", count: 1, minutes: 30, points: 10, maxPerSource: 1, easy: 0, medium: 0, hard: 0, unitCounts: {}, prioritizeImportance: true, instruction: "" }, excluded: [], template: "free" }] };
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.evaluate(({ storageKey, value }) => { localStorage.setItem(storageKey, JSON.stringify(value)); }, { storageKey: key, value: store });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "AI 학습 대화 열기" }).click();
    const panel = page.getByRole("dialog", { name: "AI 학습 대화" });
    await panel.locator(".ai-conversation-management > summary").click();
    await expect(panel.getByRole("button", { name: "삭제", exact: true })).toBeVisible();
    await page.evaluate(storageKey => {
        const write = Storage.prototype.setItem;
        Storage.prototype.setItem = function(name, value) {
            if (name === storageKey && !JSON.parse(value).conversations.some((c:{id:string})=>c.id==="delete-e2e")) throw new DOMException("injected deletion failure", "QuotaExceededError");
            return write.call(this, name, value);
        };
    }, key);
    await panel.getByRole("button", { name: "삭제", exact: true }).click();
    await page.getByRole("dialog", { name: "대화 삭제" }).getByRole("button", { name: "확인", exact: true }).click();
    await expect(panel.getByRole("alert")).toContainText("injected deletion failure");
    expect(await page.evaluate(storageKey=>JSON.parse(localStorage.getItem(storageKey)!),key)).toEqual(store);
    await page.reload({waitUntil:"domcontentloaded"});
    await page.getByRole("button",{name:"AI 학습 대화 열기"}).click();
    await panel.locator(".ai-conversation-management > summary").click();
    await expect(panel.getByRole("combobox",{name:"대화 기록"})).toHaveValue("delete-e2e");
});
}

for (const [width, height, theme] of [[1100, 750, "light"], [390, 640, "dark"]] as const) {
    test(`chat separates speakers and keeps the composer visible at ${width}px`, async ({ page }, testInfo) => {
        await page.setViewportSize({ width, height });
        await page.goto("/");
        await page.evaluate(({ storageKey, theme }) => {
            localStorage.setItem("wrong-answer-theme", theme);
            const messages = [
                { role: "user", text: "일차함수의 기울기는 어떻게 구해?" },
                { role: "assistant", text: "x가 얼마나 변했을 때 y가 얼마나 변하는지 살펴보세요.\n\n예를 들어 x가 1에서 3으로, y가 2에서 6으로 변했다면 기울기는 $\\frac{6-2}{3-1}=2$예요." },
                { role: "user", text: "그럼 그래프가 오른쪽 아래로 내려가면?" },
                { role: "assistant", text: "그때는 x가 커질수록 y가 작아져서 기울기가 음수예요." },
            ].map((m, i) => ({ ...m, id: String(i), contextId: "ctx", status: "complete" }));
            localStorage.setItem(storageKey, JSON.stringify({ version: 1, conversations: [{
                id: "chat", title: "일차함수의 기울기", contextId: "ctx", updatedAt: "2026-10-19",
                materials: [], sharing: { body: true, choices: true, images: false, answers: false, explanations: false, memo: false, learning: false }, messages,
            }] }));
        }, { storageKey: key, theme });
        await page.reload();
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        await page.getByRole("button", { name: "AI 학습 대화 열기" }).click();
        const panel = page.getByRole("dialog", { name: "AI 학습 대화" });
        const log = panel.getByRole("log");
        const input = panel.getByRole("textbox", { name: "메시지" });
        await expect(log.getByRole("article")).toHaveCount(4);
        await expect(input).toBeInViewport();
        await expect(log.getByText("그때는", {exact: false})).toBeInViewport();
        const user = log.locator(".ai-message--user").last();
        const assistant = log.locator(".ai-message--assistant").last();
        expect((await user.boundingBox())!.x).toBeGreaterThan((await assistant.boundingBox())!.x);
        for (const element of [input, log.locator(".ai-message-content").last()]) {
            await expect(element).toHaveCSS("font-family", /Pretendard/);
            await expect(element).toHaveCSS("font-size", "16px");
        }
        expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
        await panel.screenshot({ path: testInfo.outputPath("chat.png") });
        if (width === 390) {
            await log.hover();
            await page.mouse.wheel(0, -1000);
            await expect.poll(() => log.evaluate(element => element.scrollTop)).toBe(0);
            await log.evaluate(async element => {
                const lastMessage = element.querySelector<HTMLElement>("article:last-child");
                if (!lastMessage) throw new Error("Expected a transcript to resize");
                lastMessage.style.paddingBottom = "160px";
                await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
            });
            expect(await log.evaluate(element => element.scrollTop)).toBe(0);
        }
    });
}
