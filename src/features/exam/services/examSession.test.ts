import { applyExamCorrections, previewExamCorrections } from "./examCorrections";
import { describe, expect, it } from "vitest";
import type { GeneratedExam, WrongAnswerEntry } from "../../../types";
import { createExamSession, publicExamQuestion, resolveEntryQuestionStimuli, updateExamResponse } from "./examSession";
import { normalizeExamAnswer, scoreExamSession } from "./examScoring";
import { createSessionFromGeneratedExam } from "../../exam-builder/services/createSessionFromGeneratedExam";

const entry = {
  id: "sheet-1", subject: "수학", title: "모의고사", question: "1. 함수의 값은?\n① 1\n② 2", questionImages: [], entryKind: "problem_sheet", difficult: false, myAnswer: "", correctAnswer: "", explanationParts: [], memo: "", annotations: [], tags: [], answerKey: [{ id: "a1", questionNumber: "1", answer: "②", explanation: "해설", importantPoints: [] }], figures: [], mastered: false, createdAt: "", updatedAt: "",
} as WrongAnswerEntry;

describe("exam session foundation", () => {
  it("projects an explicit passage to every following question until the next passage", () => {
    const source = { question: "[지문]\n공통 내용\n\n1. 첫 문제\n\n2. 둘째 문제\n\n[지문]\n다음 내용\n\n3. 셋째 문제" } as Pick<WrongAnswerEntry, "question">;
    const stimuli = resolveEntryQuestionStimuli(source);
    expect(stimuli.get("1")?.id).toBe(stimuli.get("2")?.id);
    expect(stimuli.get("1")?.text).toContain("공통 내용");
    expect(stimuli.get("3")?.text).toContain("다음 내용");
  });
  it("creates a snapshot that hides answers in public question payloads", () => {
    const session = createExamSession(entry);
    const payload = publicExamQuestion(session);
    expect(payload?.question.correctAnswer).toBeUndefined();
    expect(payload?.question.explanation).toBeUndefined();
    expect(payload?.answerAvailable).toBe(false);
  });

  it.each([
    ["short_answer", "(1,2)", "(2,1)", false],
    ["short_answer", "2*(3+4)", "2*3+4", false],
    ["short_answer", "(1,2)", " (1,2) ", true],
    ["multiple_choice", "①,②", "2번,1번", true],
  ] as const)("compares %s answers %s and %s", (questionType, correctAnswer, response, correct) => {
    const session = createExamSession(entry);
    session.questions[0] = { ...session.questions[0], questionType, correctAnswer };
    const answered = updateExamResponse(session, { questionNumber: "1", response, scratchNote: "", markedForReview: false, updatedAt: "" });
    expect(scoreExamSession(answered).questionResults[0].correct).toBe(correct);
  });

  it("scores submitted responses", () => {
    const session = updateExamResponse(createExamSession(entry), { questionNumber: "1", response: "②", scratchNote: "", markedForReview: false, updatedAt: "" });
    const score = scoreExamSession(session);
    expect(score.correctCount).toBe(1);
  });

  it("matches answer keys and figures using normalized question numbers", () => {
    const normalizedEntry = {
      ...entry,
      question: "10. 함수의 값은?\n① 1\n② 2",
      sourcePageImages: ["problem.png"],
      figures: [{ id: "f1", questionNumber: "10번", title: "도표", caption: "", image: "figure.png", source: "original", needsReview: false }],
      answerKey: [{ id: "a10", questionNumber: "10.", answer: "②", explanation: "해설", importantPoints: [] }],
    } as WrongAnswerEntry;
    const session = createExamSession(normalizedEntry);
    expect(session.questions[0]?.correctAnswer).toBe("②");
    expect(session.questions[0]?.figures).toHaveLength(1);
    expect(session.questions[0]?.questionImages).toEqual(["figure.png"]);
    expect(session.questions[0]?.sourcePageImages).toEqual([]);
  });

  it("selects only question-linked source pages by default in real exams", () => {
    const withPages = {
      ...entry,
      question: "1. 첫 문항\n답을 쓰시오.\n\n2. 둘째 문항\n답을 쓰시오.",
      sourcePageImages: ["problem-1.png", "problem-2.png", "answer-key.png"],
      questionSourceCrops: [
        { id: "crop-1", questionNumber: "1", image: "q1.png", sourcePageImage: "problem-1.png", page: 1, order: 0 },
        { id: "crop-2", questionNumber: "2", image: "q2.png", sourcePageImage: "problem-2.png", page: 2, order: 0 },
      ],
    } as WrongAnswerEntry;

    const real = createExamSession(withPages, new Date(), { mode: "real" });
    const practice = createExamSession(withPages, new Date(), { mode: "practice" });
    expect(real.selectedSourcePageImages).toEqual(["problem-1.png", "problem-2.png"]);
    expect(practice.selectedSourcePageImages).toBeUndefined();
  });

  it("keeps legacy real-exam source pages unselected when no question mapping exists", () => {
    const legacy = { ...entry, sourcePageImages: ["unknown-1.png", "unknown-2.png"] } as WrongAnswerEntry;
    const session = createExamSession(legacy, new Date(), { mode: "real" });
    expect(session.sourcePageQuestionMap).toEqual({});
    expect(session.selectedSourcePageImages).toEqual([]);
  });

  it("projects structured question semantics into a detached exam snapshot", () => {
    const structuredEntry = {
      ...entry,
      question: "호환용 본문",
      structuredQuestions: [{
        questionNumber: "03",
        section: "수학 II",
        questionType: "multiple_choice",
        points: 4,
        questionText: "정답을 고르시오.",
        conditions: ["x > 0"],
        equations: ["x = 1"],
        choices: [],
        contentSegments: [{ id: "text-1", type: "text", text: "정답을 고르시오." }],
        source: { title: "기출", page: 2, reference: "p. 2" },
        needsReview: false,
        warning: "원본 확인 필요",
        figureIds: ["figure-1"],
      }],
    } as WrongAnswerEntry;

    const session = createExamSession(structuredEntry);
    const snapshot = session.questions[0];
    expect(snapshot).toMatchObject({
      questionNumber: "3",
      section: "수학 II",
      questionType: "multiple_choice",
      question: "정답을 고르시오.",
      conditions: ["x > 0"],
      equations: ["x = 1"],
      choices: [],
      needsReview: true,
      warning: expect.stringContaining("선택지가 없어"),
      sourceWarning: expect.stringContaining("선택지가 없어"),
      points: 4,
      figureIds: ["figure-1"],
      source: { title: "기출", page: 2, reference: "p. 2" },
    });
    expect(snapshot?.contentSegments).toEqual([
      { id: "text-1", type: "text", text: "정답을 고르시오." },
      { id: "condition-1", type: "condition", text: "x > 0" },
      { id: "equation-1", type: "equation", latex: "x = 1", display: true },
    ]);

    structuredEntry.structuredQuestions![0].conditions.push("changed");
    structuredEntry.structuredQuestions![0].contentSegments[0] = { id: "changed", type: "text", text: "changed" };
    expect(snapshot?.conditions).toEqual(["x > 0"]);
    expect(snapshot?.contentSegments?.[0]).toEqual({ id: "text-1", type: "text", text: "정답을 고르시오." });
  });

  it("does not attach a stale figure by question number when canonical IDs exist", () => {
    const canonicalEntry = {
      ...entry,
      question: "호환용 본문",
      structuredQuestions: [{
        questionNumber: "9",
        questionText: "문항 9",
        conditions: [],
        equations: [],
        choices: ["① 보기"],
        contentSegments: [{ id: "text-9", type: "text", text: "문항 9" }],
        figureIds: ["f9"],
      }],
      figures: [
        { id: "f9", questionNumber: "9", title: "9번 그림", caption: "", image: "f9.png", source: "original" as const },
        { id: "f10", questionNumber: "9", title: "오래된 연결", caption: "", image: "f10.png", source: "original" as const },
      ],
    } as WrongAnswerEntry;

    const session = createExamSession(canonicalEntry);
    expect(session.questions[0]?.figures.map((figure) => figure.id)).toEqual(["f9"]);
  });

  it("normalizes common objective and numeric answer forms before scoring", () => {
    expect(normalizeExamAnswer("③")).toBe("3");
    expect(normalizeExamAnswer("3번")).toBe("3");
    expect(normalizeExamAnswer("024")).toBe("24");
    expect(normalizeExamAnswer("1, 3")).toBe("1,3");
    expect(normalizeExamAnswer("3,1")).toBe("1,3");
  });

  it("keeps a shared passage in every question snapshot", () => {
    const withPassage = {
      ...entry,
      question: "[자료]\n함수 f(x)의 성질을 이용한다.\n\n1. 첫 문제\n① 1\n② 2\n\n2. 둘째 문제\n① 3\n② 4",
    } as WrongAnswerEntry;
    const session = createExamSession(withPassage);
    expect(session.questions).toHaveLength(2);
    expect(session.questions[0]?.passage).toContain("함수 f(x)");
    expect(session.questions[1]?.passage).toContain("함수 f(x)");
  });

  it("assigns the latest stimulus to each question group", () => {
    const withMultipleStimuli = {
      ...entry,
      question: "[자료 A]\nA 자료\n\n1. 첫 문제\n① 1\n② 2\n\n2. 둘째 문제\n① 3\n② 4\n\n[자료 B]\nB 자료\n\n3. 셋째 문제\n① 5\n② 6\n\n4. 넷째 문제\n① 7\n② 8",
    } as WrongAnswerEntry;
    const session = createExamSession(withMultipleStimuli);
    expect(session.questions.map((item) => item.passage)).toEqual([
      "[자료 A]\nA 자료",
      "[자료 A]\nA 자료",
      "[자료 B]\nB 자료",
      "[자료 B]\nB 자료",
    ]);
    expect(session.questions[1]?.question).not.toContain("자료 B");
  });
});

describe("exam snapshot stimulus handling", () => {
  it("ignores inline 자료:, 그림:, and 표: lines inside a question body", () => {
    const withInlineMarkers = {
      ...entry,
      question: "[자료 A]\n공통 지문\n\n1. 첫 문제\n자료: 위 지문을 참고하라.\n그림: 아래 그림을 보라.\n표: 다음 표를 보라.\n① 1\n② 2\n\n2. 둘째 문제\n① 3\n② 4",
    } as WrongAnswerEntry;
    const session = createExamSession(withInlineMarkers);
    expect(session.questions).toHaveLength(2);
    expect(session.questions[0]?.passage).toBe("[자료 A]\n공통 지문");
    expect(session.questions[1]?.passage).toBe("[자료 A]\n공통 지문");
    expect(session.questions[0]?.question).toContain("자료: 위 지문을 참고하라.");
    expect(session.questions[0]?.question).toContain("그림: 아래 그림을 보라.");
    expect(session.questions[0]?.question).toContain("표: 다음 표를 보라.");
  });

  it("treats explicit table markers between questions as the next group passage", () => {
    const withTableMarkers = {
      ...entry,
      question: "[자료 A]\nA 자료\n\n1. 첫 문제\n① 1\n② 2\n\n[표]\n표 내용\n\n2. 둘째 문제\n① 3\n② 4\n\n표:\n다른 표\n\n3. 셋째 문제\n① 5\n② 6\n\n표 1\n번호 표\n\n4. 넷째 문제\n① 7\n② 8",
    } as WrongAnswerEntry;
    const session = createExamSession(withTableMarkers);
    expect(session.questions.map((item) => item.passage)).toEqual([
      "[자료 A]\nA 자료",
      "[표]\n표 내용",
      "표:\n다른 표",
      "표 1\n번호 표",
    ]);
    expect(session.questions[0]?.question).not.toContain("[표]");
    expect(session.questions[1]?.question).not.toContain("표:");
  });

  it("does not promote a marker that appears before the next question choices end", () => {
    const withPrematureMarker = {
      ...entry,
      question: "1. 첫 문제\n① 1\n② 2\n[자료 B]\nB 자료\n\n2. 둘째 문제\n① 3\n② 4",
    } as WrongAnswerEntry;
    const session = createExamSession(withPrematureMarker);
    expect(session.questions).toHaveLength(2);
    expect(session.questions[0]?.passage).toBeUndefined();
    expect(session.questions[1]?.passage).toBeUndefined();
    expect(session.questions[0]?.question).toContain("[자료 B]");
  });

  it("accepts a between-question marker after choices when no choices exist", () => {
    const subjectiveEntry = {
      ...entry,
      question: "1. 서술형 문제\n답을 쓰시오.\n\n[자료 B]\nB 자료\n\n2. 다음 문제\n답을 쓰시오.",
      answerKey: [
        { id: "a1", questionNumber: "1", answer: "①", explanation: "", importantPoints: [] },
        { id: "a2", questionNumber: "2", answer: "②", explanation: "", importantPoints: [] },
      ],
    } as WrongAnswerEntry;
    const session = createExamSession(subjectiveEntry);
    expect(session.questions[0]?.passage).toBeUndefined();
    expect(session.questions[1]?.passage).toBe("[자료 B]\nB 자료");
  });
});

describe("generated exam original page defaults", () => {
  it("maps explicit generated question source pages and leaves unlinked pages unselected", () => {
    const generated = {
      id: "generated-pages",
      title: "생성 시험",
      subject: "수학",
      preset: "random",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      seed: "seed",
      status: "ready",
      generationReport: { candidateCount: 2, selectedCount: 2, excludedCounts: {}, difficultyDistribution: {}, unitDistribution: {}, sourceDistribution: {}, relaxedConstraints: [], warnings: [], usedGeminiEvaluation: false, generatedAt: "2026-01-01T00:00:00.000Z" },
      questions: [
        { position: 1, snapshot: { id: "q1", questionNumber: "1", question: "첫 문항", choices: [], questionImages: [], sourcePageImages: ["q1.png", "answer.png"], figures: [], source: { page: 1 } }, source: { sourceEntryId: "entry", sourceQuestionNumber: "1" }, locked: true, selectionScore: 1, selectionReasons: [] },
        { position: 2, snapshot: { id: "q2", questionNumber: "2", question: "둘째 문항", choices: [], questionImages: [], sourcePageImages: ["q2.png", "answer.png"], figures: [], source: { page: 1 } }, source: { sourceEntryId: "entry", sourceQuestionNumber: "2" }, locked: true, selectionScore: 1, selectionReasons: [] },
      ],
    } as unknown as GeneratedExam;

    const session = createSessionFromGeneratedExam(generated, new Date(), { mode: "real" });
    expect(session.sourcePageQuestionMap).toEqual({ "q1.png": ["1"], "q2.png": ["2"] });
    expect(session.selectedSourcePageImages).toEqual(["q1.png", "q2.png"]);
  });
});

it("regrades only a selected submitted record whose original question matches", () => {
  const session = updateExamResponse(createExamSession(entry), {
    questionNumber: "1", response: "①", scratchNote: "", markedForReview: false, updatedAt: "",
  });
  const submittedAt = "2026-12-30T05:00:00.000Z";
  const submitted = { ...session, status: "submitted" as const, submittedAt, score: scoreExamSession(session) };
  const other = { ...submitted, id: "other", entryId: "unrelated" };
  const changed = { ...submitted, id: "changed", questions: submitted.questions.map(question => ({ ...question, question: "새 문제" })) };
  const updated = { ...entry, answerKey: entry.answerKey?.map(answer => ({ ...answer, answer: "①" })) };
  const proposals = previewExamCorrections(updated, "1", [submitted, other, changed, session], []);
  expect(proposals).toHaveLength(1);
  expect(proposals[0].before.correctCount).toBe(0);
  expect(proposals[0].after.correctCount).toBe(1);
  const corrected = applyExamCorrections(submitted, [proposals[0].correction]);
  expect(corrected).toMatchObject({ submittedAt, responses: submitted.responses, score: { correctCount: 1 } });
  expect(submitted.score.correctCount).toBe(0);
  expect(applyExamCorrections({ ...submitted, updatedAt: "other-version" }, [proposals[0].correction]).score?.correctCount).toBe(0);
});
