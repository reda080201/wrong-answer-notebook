import { Button } from "../../../shared/ui/Button";
import Field from "../../../shared/ui/Field";
import { useLayoutEffect, useRef, useState } from "react";
import { v4 as uuidv4 } from "uuid";
import type { EntryFormData, EntryKind, EntryTemplate, MemoTemplate, MistakeCauseType, ReviewStrategy, WrongAnswerEntry } from "../../../types";
import { hasEntryContent } from "../../../utils/entry";
import {
  MISTAKE_CAUSE_OPTIONS,
  PRACTICE_MODE_LABELS,
  mistakeCauseLabel,
  recommendedStrategyForCause,
} from "../../../utils/mistakeAnalysis";
import { cleanQuestionText } from "../../../utils/textCleanup";
import { normalizeDifficultyScore } from "../../../utils/difficulty";
import { SUBJECTS } from "../../../types";
import ImageField from "../../../components/ImageField";
import { useAppDialog } from "../../../shared/ui/AppDialogProvider";
import Dialog from "../../../shared/ui/Dialog";
import StructuredQuestionReviewEditor from "../../import/components/StructuredQuestionReviewEditor";
import { editableEntryQuestions, hasAmbiguousEntryQuestionData, saveEntryQuestionEdits } from "../model/questionEditing";
import {
  createEntryDraftFromEntry,
  createEmptyEntryDraft,
  mergeEntryDraft,
} from "../model/entryDraft";

export type EntryTransitionRef = React.RefObject<((proceed: () => void) => void) | null>;

interface EntryFormProps {
  transitionRef?: EntryTransitionRef;
  entry?: WrongAnswerEntry;
  onSave: (data: EntryFormData, removedImages: string[]) => Promise<void>;
  onClose: () => void;
  defaultEntryKind?: EntryKind;
  prefilledTitle?: string;
  initialData?: Partial<EntryFormData>;
  templates?: EntryTemplate[];
  memoTemplates?: MemoTemplate[];
  onSaveTemplate?: (template: EntryTemplate) => Promise<void>;
}

const emptyPart = () => ({
  id: uuidv4(),
  text: "",
  images: [] as string[],
});

const emptyForm: EntryFormData = {
  subject: "수학",
  title: "",
  question: "",
  questionImages: [],
  entryKind: "wrong_answer",
  difficult: false,
  difficulty: "none",
  difficultyScore: undefined,
  annotations: [],
  myAnswer: "",
  correctAnswer: "",
  explanationParts: [emptyPart()],
  memo: "",
  tags: [],
  answerKey: [],
  figures: [],
  mistakeAnalysis: { causes: [] },
  learningBlocks: [],
  sourceType: undefined,
  linkedEntryIds: [],
  concepts: [],
  sheetGroup: undefined,
  mastered: false,
};

function entryHadQuestionImage(e: WrongAnswerEntry | undefined, f: string) {
  return e?.questionImages.includes(f) ?? false;
}

function entryHadExplanationImage(e: WrongAnswerEntry | undefined, f: string) {
  if (!e) return false;
  return (
    e.explanationParts.some((p) => p.images.includes(f)) ||
    (e.explanationImages?.includes(f) ?? false)
  );
}

function suggestedDifficultyScore(difficulty: EntryFormData["difficulty"]): number | undefined {
  if (difficulty === "high") return 80;
  if (difficulty === "medium") return 55;
  if (difficulty === "low") return 25;
  return undefined;
}

function prepareInitialForm(
  entry: WrongAnswerEntry | undefined,
  initialData: Partial<EntryFormData> | undefined,
  defaultEntryKind: EntryKind | undefined,
  prefilledTitle: string | undefined,
) {
  if (entry) {
    const form = createEntryDraftFromEntry(entry);
    const questions = editableEntryQuestions(form);
    return {
      form: questions.length ? { ...form, structuredQuestions: questions } : form,
      questionEditBase: form,
      difficultyScoreTouched: entry.difficultyScore !== undefined,
    };
  }
  const nextForm = mergeEntryDraft({
    ...initialData,
    entryKind: initialData?.entryKind ?? defaultEntryKind ?? "wrong_answer",
    title: initialData?.title ?? prefilledTitle ?? "",
    difficulty: initialData?.difficulty ?? "none",
    difficultyScore: initialData?.difficultyScore,
    explanationParts: initialData?.explanationParts ?? [emptyPart()],
  }, createEmptyEntryDraft(initialData?.entryKind ?? defaultEntryKind ?? "wrong_answer"));
  const questions = editableEntryQuestions(nextForm);
  return {
    form: questions.length ? { ...nextForm, structuredQuestions: questions } : nextForm,
    questionEditBase: nextForm,
    difficultyScoreTouched: initialData?.difficultyScore !== undefined,
  };
}

export default function EntryForm({
  entry,
  onSave,
  onClose,
  transitionRef,
  defaultEntryKind,
  prefilledTitle,
  initialData,
  templates = [],
  memoTemplates = [],
  onSaveTemplate,
}: EntryFormProps) {
  const { prompt } = useAppDialog();
  const [initialInputs, setInitialInputs] = useState(() => ({ entry, initialData, defaultEntryKind, prefilledTitle }));
  const [initialForm, setInitialForm] = useState(() => prepareInitialForm(entry, initialData, defaultEntryKind, prefilledTitle));
  const [form, setForm] = useState<EntryFormData>(initialForm.form);
  const [tagInput, setTagInput] = useState("");
  const [removedImages, setRemovedImages] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveErrorType, setSaveErrorType] = useState<"validation" | "save" | null>(null);
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false);
  const initialSignatureRef = useRef(JSON.stringify(initialForm.form));
  const questionEditBaseRef = useRef<EntryFormData>(emptyForm);
  const [difficultyScoreTouched, setDifficultyScoreTouched] = useState(initialForm.difficultyScoreTouched);
  const hasCanonicalQuestions = Boolean(form.structuredQuestions?.length || Object.keys(form.questionContentSegments ?? {}).length);
  const questionEditingBlocked = hasAmbiguousEntryQuestionData(form);

  const shouldResetForm = initialInputs.entry?.id !== entry?.id ||
    (initialInputs.entry === undefined && entry === undefined && (
      initialInputs.initialData !== initialData ||
      initialInputs.prefilledTitle !== prefilledTitle
    ));
  if (shouldResetForm) {
    const nextInitialForm = prepareInitialForm(entry, initialData, defaultEntryKind, prefilledTitle);
    setInitialInputs({ entry, initialData, defaultEntryKind, prefilledTitle });
    setInitialForm(nextInitialForm);
    setForm(nextInitialForm.form);
    setTagInput("");
    setDifficultyScoreTouched(nextInitialForm.difficultyScoreTouched);
    setRemovedImages([]);
    setSaveError(null);
    setSaveErrorType(null);
    setDiscardConfirmOpen(false);
  }
  if (saveErrorType === "validation" && hasEntryContent(form)) {
    setSaveError(null);
    setSaveErrorType(null);
  }

  // Keep refs out of render: these baselines drive dirty checks and structured save reconciliation.
  useLayoutEffect(() => {
    questionEditBaseRef.current = structuredClone(initialForm.questionEditBase);
    initialSignatureRef.current = JSON.stringify(initialForm.form);
  }, [initialForm]);
  const validationError = saveErrorType === "validation" ? saveError : null;
  const titleInput = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (validationError) titleInput.current?.focus();
  }, [validationError]);

  const trackRemove = (filename: string, wasPersisted: boolean) => {
    if (wasPersisted) setRemovedImages((prev) => [...prev, filename]);
  };

  const removeQuestionImage = (filename: string) => {
    setForm((f) => ({
      ...f,
      questionImages: f.questionImages.filter((x) => x !== filename),
    }));
    trackRemove(filename, entryHadQuestionImage(entry, filename));
  };

  const updateExplanationPart = (
    index: number,
    patch: Partial<(typeof form.explanationParts)[0]>,
  ) => {
    setForm((f) => ({
      ...f,
      explanationParts: f.explanationParts.map((p, i) =>
        i === index ? { ...p, ...patch } : p,
      ),
    }));
  };

  const setPartImages = (index: number, images: string[]) => {
    setForm((f) => ({
      ...f,
      explanationParts: f.explanationParts.map((p, i) =>
        i === index ? { ...p, images } : p,
      ),
    }));
  };

  const removeExplanationImage = (partIndex: number, filename: string) => {
    const part = form.explanationParts[partIndex];
    setPartImages(
      partIndex,
      part.images.filter((x) => x !== filename),
    );
    trackRemove(filename, entryHadExplanationImage(entry, filename));
  };

  const addExplanationPart = () => {
    setForm((f) => ({
      ...f,
      explanationParts: [...f.explanationParts, emptyPart()],
    }));
  };

  const removeExplanationPart = (index: number) => {
    if (form.explanationParts.length <= 1) return;
    const part = form.explanationParts[index];
    for (const img of part.images) {
      trackRemove(img, entryHadExplanationImage(entry, img));
    }
    setForm((f) => ({
      ...f,
      explanationParts: f.explanationParts.filter((_, i) => i !== index),
    }));
  };

  const addTag = () => {
    const tag = tagInput.trim();
    if (tag && !form.tags.includes(tag)) {
      setForm((f) => ({ ...f, tags: [...f.tags, tag] }));
    }
    setTagInput("");
  };

  const addAnswerKeyItem = () => {
    setForm((current) => ({
      ...current,
      answerKey: [
        ...(current.answerKey ?? []),
        {
          id: uuidv4(),
          questionNumber: "",
          answer: "",
          explanation: "",
          strategy: "",
          steps: [],
          choiceJudgements: [],
          wrongPoint: "",
          reviewPoint: "",
          notes: "",
          importantPoints: [],
          concepts: [],
        },
      ],
    }));
  };

  const updateAnswerKeyItem = (
    id: string,
    patch: Partial<NonNullable<EntryFormData["answerKey"]>[number]>,
  ) => {
    setForm((current) => ({
      ...current,
      answerKey: (current.answerKey ?? []).map((item) =>
        item.id === id ? { ...item, ...patch } : item,
      ),
    }));
  };

  const toggleMistakeCause = (type: MistakeCauseType) => {
    setForm((current) => {
      const analysis = current.mistakeAnalysis ?? { causes: [] };
      const exists = analysis.causes.some((cause) => cause.type === type);
      const causes = exists
        ? analysis.causes.filter((cause) => cause.type !== type)
        : [
            ...analysis.causes,
            {
              type,
              label: mistakeCauseLabel(type),
              severity: "medium" as const,
              note: "",
            },
          ];
      const primaryCause = causes.some((cause) => cause.type === analysis.primaryCause)
        ? analysis.primaryCause
        : causes[0]?.type;
      return {
        ...current,
        mistakeAnalysis: {
          ...analysis,
          causes,
          primaryCause,
          practiceMode:
            analysis.practiceMode ??
            (primaryCause ? recommendedStrategyForCause(primaryCause) : undefined),
          confidence: "user",
        },
      };
    });
  };

  const updateMistakeCause = (
    type: MistakeCauseType,
    patch: Partial<NonNullable<EntryFormData["mistakeAnalysis"]>["causes"][number]>,
  ) => {
    setForm((current) => ({
      ...current,
      mistakeAnalysis: {
        ...(current.mistakeAnalysis ?? { causes: [] }),
        causes: (current.mistakeAnalysis?.causes ?? []).map((cause) =>
          cause.type === type ? { ...cause, ...patch } : cause,
        ),
        confidence: "user",
      },
    }));
  };

  const removeAnswerKeyItem = (id: string) => {
    setForm((current) => ({
      ...current,
      answerKey: (current.answerKey ?? []).filter((item) => item.id !== id),
    }));
  };

  const applyTemplate = (templateId: string) => {
    const template = templates.find((item) => item.id === templateId);
    if (!template) return;
    setForm((current) => ({
      ...current,
      ...template.data,
      ...(current.structuredQuestions?.length ? {
        question: current.question,
        structuredQuestions: current.structuredQuestions,
        questionContentSegments: current.questionContentSegments,
        annotations: current.annotations,
      } : {}),
      entryKind: template.entryKind,
      questionImages: template.data.questionImages
        ? [...template.data.questionImages]
        : current.questionImages,
      explanationParts: template.data.explanationParts
        ? template.data.explanationParts.map((part) => ({
            ...part,
            images: [...part.images],
          }))
        : current.explanationParts,
      tags: template.data.tags ? [...template.data.tags] : current.tags,
      figures: template.data.figures ? template.data.figures.map((figure) => ({ ...figure })) : current.figures,
      annotations: current.structuredQuestions?.length ? current.annotations : template.data.annotations ? [...template.data.annotations] : current.annotations,
    }));
  };

  const saveCurrentTemplate = async () => {
    if (!onSaveTemplate) return;
    const name = await prompt({ title: "템플릿 저장", message: "템플릿 이름을 입력하세요." });
    if (!name?.trim()) return;
    await onSaveTemplate({
      id: uuidv4(),
      name: name.trim(),
      entryKind: form.entryKind,
      data: {
        subject: form.subject,
        title: form.title,
        question: form.question,
        entryKind: form.entryKind,
        difficult: form.difficult,
        difficulty: form.difficulty,
        difficultyScore: form.difficultyScore,
        myAnswer: form.myAnswer,
        correctAnswer: form.correctAnswer,
        explanationParts: form.explanationParts,
        memo: form.memo,
        tags: form.tags,
        answerKey: form.answerKey,
        figures: form.figures,
        sheetGroup: form.sheetGroup,
        mistakeAnalysis: form.mistakeAnalysis,
        questionImages: [],
        annotations: [],
        mastered: false,
      },
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (!hasEntryContent(form)) {
      setSaveError("제목, 문제, 이미지 또는 학습 내용 중 하나를 입력해 주세요.");
      setSaveErrorType("validation");
      return;
    }
    setSaving(true);
    setSaveError(null);
    setSaveErrorType(null);
    try {
      const tag = tagInput.trim();
      const data = tag && !form.tags.includes(tag) ? { ...form, tags: [...form.tags, tag] } : form;
      await onSave(saveEntryQuestionEdits(questionEditBaseRef.current, data), removedImages);
      onClose();
    } catch (error) {
      setSaveError(
        error instanceof Error && error.message
          ? error.message
          : "저장 중 문제가 발생했습니다.",
      );
      setSaveErrorType("save");
    } finally {
      setSaving(false);
    }
  };

  const formTitle = entry
    ? entry.entryKind === "problem_sheet"
      ? "문제지 수정"
      : entry.entryKind === "concept"
        ? "개념 수정"
        : entry.entryKind === "lecture"
          ? "특강 수정"
        : "오답 수정"
    : form.entryKind === "problem_sheet"
      ? "문제지 추가"
      : form.entryKind === "concept"
        ? "개념 추가"
        : form.entryKind === "lecture"
          ? "특강 추가"
        : "오답 추가";

  const isDirty = () => Boolean(tagInput.trim()) || JSON.stringify(form) !== initialSignatureRef.current || removedImages.length > 0;

  const pendingTransition = useRef<(() => void) | null>(null);
  const lastField = useRef<HTMLElement | null>(null);
  const continueEditing = () => {
    pendingTransition.current = null;
    setDiscardConfirmOpen(false);
    requestAnimationFrame(() => lastField.current?.focus());
  };
  const discardDraft = () => {
    const proceed = pendingTransition.current;
    pendingTransition.current = null;
    setDiscardConfirmOpen(false);
    proceed?.();
  };
  const requestTransition = (proceed: () => void) => {
    if (saving) return;
    if (isDirty()) {
      pendingTransition.current = proceed;
      setDiscardConfirmOpen(true);
      return;
    }
    proceed();
  };
  useLayoutEffect(() => {
    if (!transitionRef) return;
    transitionRef.current = requestTransition;
    return () => { transitionRef.current = null; };
  });
  const handleClose = () => requestTransition(onClose);

  return (
    <>
      <Dialog
        open
        onClose={handleClose}
        title={formTitle}
        ariaLabel={formTitle}
        className="form-modal form-modal--wide entry-form-dialog"
        closeDisabled={saving}
        busy={saving}
        footer={<div className="form-footer">
          {saveErrorType === "save" && <p className="form-save-error" role="alert">{saveError}</p>}
          <Button type="button" onClick={handleClose} disabled={saving}>취소</Button>
          <Button type="submit" form="entry-edit-form" variant="primary" disabled={saving}>{saving ? "저장 중…" : "저장"}</Button>
        </div>}
      >
        <form id="entry-edit-form" onFocusCapture={event => { lastField.current = event.target; }} onSubmit={handleSubmit} onInvalidCapture={(event) => {
          const field = event.target as HTMLElement;
          let parent = field.parentElement;
          let revealed = false;
          while (parent) {
            if (parent instanceof HTMLDetailsElement && !parent.open) {
              parent.open = true;
              revealed = true;
            }
            parent = parent.parentElement;
          }
          if (revealed) {
            event.preventDefault();
            window.requestAnimationFrame(() => field.focus());
          }
        }}>
          <div className="form-body">
            <div className="form-row form-row--3 form-row--entry-meta">
              <div className="form-field">
                <label htmlFor="entryKind">유형</label>
                <select
                  id="entryKind"
                  value={form.entryKind}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      entryKind: e.target.value as EntryKind,
                    }))
                  }
                >
                  <option value="wrong_answer">오답</option>
                  <option value="concept">개념</option>
                  <option value="problem_sheet">문제지 전체</option>
                  <option value="lecture">특강자료</option>
                </select>
              </div>
              <div className="form-field">
                <label htmlFor="subject">과목</label>
                <select
                  id="subject"
                  value={form.subject}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, subject: e.target.value }))
                  }
                >
                  {SUBJECTS.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <Field label="제목" htmlFor="title" className="full" error={validationError}>
              {(field) => (
              <input
                {...field}
                ref={titleInput}
                type="text"
                value={form.title}
                onChange={(e) =>
                  setForm((f) => ({ ...f, title: e.target.value }))
                }
                placeholder="목록에 표시될 제목"
              />)}
            </Field>

            {form.entryKind === "problem_sheet" && (
              <div className="sheet-group-editor">
                <label className="settings-checkbox">
                  <input
                    type="checkbox"
                    checked={Boolean(form.sheetGroup)}
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        sheetGroup: event.target.checked
                          ? current.sheetGroup ?? {
                              groupId: "",
                              groupTitle: current.title.trim(),
                              partTitle: "",
                              partOrder: 1,
                              questionRange: "",
                            }
                          : undefined,
                      }))
                    }
                  />
                  시험지 묶음 사용
                </label>
                {form.sheetGroup && (
                  <div className="form-row form-row--4">
                    <div className="form-field">
                      <label htmlFor="sheet-group-title">묶음 이름</label>
                      <input
                        id="sheet-group-title"
                        value={form.sheetGroup.groupTitle}
                        onChange={(event) =>
                          setForm((current) => ({
                            ...current,
                            sheetGroup: current.sheetGroup
                              ? { ...current.sheetGroup, groupTitle: event.target.value }
                              : undefined,
                          }))
                        }
                        placeholder="예: ALPHA 모의고사 6회"
                      />
                    </div>
                    <div className="form-field">
                      <label htmlFor="sheet-part-title">파트 이름</label>
                      <input
                        id="sheet-part-title"
                        value={form.sheetGroup.partTitle}
                        onChange={(event) =>
                          setForm((current) => ({
                            ...current,
                            sheetGroup: current.sheetGroup
                              ? { ...current.sheetGroup, partTitle: event.target.value }
                              : undefined,
                          }))
                        }
                        placeholder="예: 1~20"
                      />
                    </div>
                    <div className="form-field">
                      <label htmlFor="sheet-question-range">문항 범위</label>
                      <input
                        id="sheet-question-range"
                        value={form.sheetGroup.questionRange ?? ""}
                        onChange={(event) =>
                          setForm((current) => ({
                            ...current,
                            sheetGroup: current.sheetGroup
                              ? { ...current.sheetGroup, questionRange: event.target.value }
                              : undefined,
                          }))
                        }
                        placeholder="예: 1-20"
                      />
                    </div>
                    <div className="form-field">
                      <label htmlFor="sheet-part-order">파트 순서</label>
                      <input
                        id="sheet-part-order"
                        type="number"
                        min={1}
                        value={form.sheetGroup.partOrder}
                        onChange={(event) =>
                          setForm((current) => ({
                            ...current,
                            sheetGroup: current.sheetGroup
                              ? { ...current.sheetGroup, partOrder: Number(event.target.value) || 1 }
                              : undefined,
                          }))
                        }
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            {Boolean(form.structuredQuestions?.length) && <div className="form-field full">
              <StructuredQuestionReviewEditor
                id="entry-question-editor"
                questions={form.structuredQuestions!}
                disabled={saving || questionEditingBlocked}
                onChange={questions => {
                  setForm(current => ({ ...current, structuredQuestions: questions }));
                }}
              />
            </div>}
            {questionEditingBlocked && <p className="form-field full" role="alert">문항 번호 또는 본문 연결이 모호해 안전하게 수정할 수 없습니다. 가져오기 작업실에서 문항 연결을 확인해 주세요.</p>}

            <div className="form-field full">
              <label htmlFor="question">
                {form.entryKind === "problem_sheet"
                  ? "문제지 · 지문 (텍스트)"
                  : form.entryKind === "concept"
                    ? "개념 설명 · 내용 (텍스트)"
                    : "문제 · 지문 (텍스트)"}
              </label>
              <textarea
                id="question"
                value={form.question}
                readOnly={hasCanonicalQuestions}
                aria-describedby={hasCanonicalQuestions ? "entry-question-source-help" : undefined}
                onChange={(e) =>
                  setForm((f) => ({ ...f, question: e.target.value }))
                }
                placeholder={
                  form.entryKind === "problem_sheet"
                    ? "문제지 전체 텍스트 또는 보조 설명"
                    : form.entryKind === "concept"
                      ? "개념 정리 또는 설명 본문"
                      : "문제 본문 (이미지와 함께 사용 가능)"
                }
              />
              {hasCanonicalQuestions ? <p id="entry-question-source-help">{questionEditingBlocked ? "문항 연결을 먼저 확인해 주세요. 확인 전에는 원문을 보존하며 본문 수정을 막습니다." : "본문·조건·수식·선택지는 위 문항별 편집에서 수정하세요. 이 원문은 저장할 때 함께 갱신됩니다. 연결이 모호하면 원문을 보존하고 저장 전에 안내합니다."}</p> : <div className="textarea-actions">
                <Button
                  type="button"
                  size="compact"
                  onClick={() =>
                    setForm((f) => ({ ...f, question: cleanQuestionText(f.question) }))
                  }
                >
                  텍스트 정리
                </Button>
              </div>}
            </div>

            <ImageField
              label={
                form.entryKind === "problem_sheet"
                  ? "문제지 이미지"
                  : form.entryKind === "concept"
                    ? "개념 이미지 / 참고 자료"
                    : "문제 이미지"
              }
              images={form.questionImages}
              onChange={(questionImages) =>
                setForm((f) => ({ ...f, questionImages }))
              }
              onRemove={removeQuestionImage}
            />

            {form.entryKind === "wrong_answer" && (
              <div className="form-row">
                <div className="form-field">
                  <label htmlFor="myAnswer">내 답</label>
                  <textarea
                    id="myAnswer"
                    value={form.myAnswer}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, myAnswer: e.target.value }))
                    }
                    placeholder="틀린 답"
                  />
                </div>
                <div className="form-field">
                  <label htmlFor="correctAnswer">정답</label>
                  <textarea
                    id="correctAnswer"
                    value={form.correctAnswer}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, correctAnswer: e.target.value }))
                    }
                    placeholder="올바른 답"
                  />
                </div>
              </div>
            )}

            {form.entryKind === "problem_sheet" && (
              <div className="answer-key-editor">
                <div className="explanation-parts-header">
                  <h3 className="form-section-title">답안지</h3>
                  <Button
                    type="button"
                    size="compact"
                    onClick={addAnswerKeyItem}
                  >
                    + 답안 추가
                  </Button>
                </div>
                <p className="form-hint">
                  GPT가 연결한 문항별 정답과 상세 풀이를 저장합니다.
                </p>
                {(form.answerKey ?? []).length === 0 ? (
                  <div className="answer-key-empty">아직 연결된 답안이 없습니다.</div>
                ) : (
                  (form.answerKey ?? []).map((item, index) => (
                    <div key={item.id} className="answer-key-card">
                      <div className="explanation-part-card-head">
                        <span className="explanation-part-label">답안 {index + 1}</span>
                        <button
                          type="button"
                          className="btn-icon danger btn-sm-text"
                          onClick={() => removeAnswerKeyItem(item.id)}
                        >
                          삭제
                        </button>
                      </div>
                      <div className="form-row form-row--2">
                        <div className="form-field">
                          <label htmlFor={`answer-number-${item.id}`}>문항 번호</label>
                          <input
                            id={`answer-number-${item.id}`}
                            value={item.questionNumber}
                            onChange={(event) =>
                              updateAnswerKeyItem(item.id, {
                                questionNumber: event.target.value,
                              })
                            }
                            placeholder="예: 1"
                          />
                        </div>
                        <div className="form-field">
                          <label htmlFor={`answer-value-${item.id}`}>정답</label>
                          <input
                            id={`answer-value-${item.id}`}
                            value={item.answer}
                            onChange={(event) =>
                              updateAnswerKeyItem(item.id, {
                                answer: event.target.value,
                              })
                            }
                            placeholder="예: ③"
                          />
                        </div>
                      </div>
                      <div className="form-row form-row--2">
                        <div className="form-field">
                          <label htmlFor={`answer-difficulty-${item.id}`}>문항 난이도</label>
                          <select
                            id={`answer-difficulty-${item.id}`}
                            value={item.difficulty ?? ""}
                            onChange={(event) =>
                              updateAnswerKeyItem(item.id, {
                                difficulty: event.target.value
                                  ? (event.target.value as NonNullable<typeof item.difficulty>)
                                  : undefined,
                              })
                            }
                          >
                            <option value="">자동/없음</option>
                            <option value="low">하</option>
                            <option value="medium">중</option>
                            <option value="high">상</option>
                          </select>
                        </div>
                        <div className="form-field">
                          <label htmlFor={`answer-difficulty-score-${item.id}`}>문항 난이도 점수</label>
                          <input
                            id={`answer-difficulty-score-${item.id}`}
                            type="number"
                            min={1}
                            max={100}
                            value={item.difficultyScore ?? ""}
                            placeholder="1~100"
                            onChange={(event) =>
                              updateAnswerKeyItem(item.id, {
                                difficultyScore: normalizeDifficultyScore(event.target.value),
                              })
                            }
                          />
                        </div>
                      </div>
                      <div className="form-row form-row--2">
                        <div className="form-field">
                          <label htmlFor={`answer-concepts-${item.id}`}>연결 개념</label>
                          <input
                            id={`answer-concepts-${item.id}`}
                            value={(item.concepts ?? []).join(", ")}
                            onChange={(event) =>
                              updateAnswerKeyItem(item.id, {
                                concepts: event.target.value
                                  .split(",")
                                  .map((concept) => concept.trim())
                                  .filter(Boolean),
                              })
                            }
                            placeholder="예: 함수, 그래프"
                          />
                        </div>
                      </div>
                      <div className="form-field full">
                        <label htmlFor={`answer-exp-${item.id}`}>상세 풀이</label>
                        <textarea
                          id={`answer-exp-${item.id}`}
                          value={item.explanation}
                          onChange={(event) =>
                            updateAnswerKeyItem(item.id, {
                              explanation: event.target.value,
                            })
                          }
                          placeholder="풀이 또는 정답 근거"
                        />
                      </div>
                      <div className="form-field full">
                        <label htmlFor={`answer-strategy-${item.id}`}>풀이 전략</label>
                        <textarea
                          id={`answer-strategy-${item.id}`}
                          value={item.strategy ?? ""}
                          onChange={(event) =>
                            updateAnswerKeyItem(item.id, {
                              strategy: event.target.value,
                            })
                          }
                          placeholder="예: 조건을 식으로 바꾼 뒤 대입"
                        />
                      </div>
                      <div className="form-field full">
                        <label htmlFor={`answer-steps-${item.id}`}>풀이 단계</label>
                        <textarea
                          id={`answer-steps-${item.id}`}
                          value={(item.steps ?? []).join("\n")}
                          onChange={(event) =>
                            updateAnswerKeyItem(item.id, {
                              steps: event.target.value
                                .split(/\r?\n/)
                                .map((step) => step.trim())
                                .filter(Boolean),
                            })
                          }
                          placeholder="한 줄에 한 단계씩 입력"
                        />
                      </div>
                      <div className="form-field full">
                        <label htmlFor={`answer-choice-judgements-${item.id}`}>보기별 판단</label>
                        <textarea
                          id={`answer-choice-judgements-${item.id}`}
                          value={(item.choiceJudgements ?? [])
                            .map((judgement) => [judgement.marker, judgement.text].filter(Boolean).join(": "))
                            .join("\n")}
                          onChange={(event) =>
                            updateAnswerKeyItem(item.id, {
                              choiceJudgements: event.target.value
                                .split(/\r?\n/)
                                .map((line) => {
                                  const match = line.match(/^\s*([^:：]{1,12})[:：]\s*(.+)$/);
                                  return match
                                    ? { marker: match[1].trim(), text: match[2].trim() }
                                    : { marker: "", text: line.trim() };
                                })
                                .filter((judgement) => judgement.text),
                            })
                          }
                          placeholder="예: ①: 조건 A를 만족하지 않음"
                        />
                      </div>
                      <div className="form-row form-row--2">
                        <div className="form-field">
                          <label htmlFor={`answer-wrong-point-${item.id}`}>오답 포인트</label>
                          <textarea
                            id={`answer-wrong-point-${item.id}`}
                            value={item.wrongPoint ?? ""}
                            onChange={(event) =>
                              updateAnswerKeyItem(item.id, {
                                wrongPoint: event.target.value,
                              })
                            }
                            placeholder="이 문제에서 틀리기 쉬운 지점"
                          />
                        </div>
                        <div className="form-field">
                          <label htmlFor={`answer-review-point-${item.id}`}>다음 복습 포인트</label>
                          <textarea
                            id={`answer-review-point-${item.id}`}
                            value={item.reviewPoint ?? ""}
                            onChange={(event) =>
                              updateAnswerKeyItem(item.id, {
                                reviewPoint: event.target.value,
                              })
                            }
                            placeholder="다시 볼 때 확인할 것"
                          />
                        </div>
                      </div>
                      <div className="form-field full">
                        <label htmlFor={`answer-notes-${item.id}`}>문제별 메모</label>
                        <textarea
                          id={`answer-notes-${item.id}`}
                          value={item.notes ?? ""}
                          onChange={(event) =>
                            updateAnswerKeyItem(item.id, {
                              notes: event.target.value,
                            })
                          }
                          placeholder="이 문항에만 붙일 메모"
                        />
                      </div>
                      <div className="form-field full">
                        <label htmlFor={`answer-points-${item.id}`}>중요 포인트</label>
                        <textarea
                          id={`answer-points-${item.id}`}
                          value={item.importantPoints.join("\n")}
                          onChange={(event) =>
                            updateAnswerKeyItem(item.id, {
                              importantPoints: event.target.value
                                .split(/\r?\n/)
                                .map((point) => point.trim())
                                .filter(Boolean),
                            })
                          }
                          placeholder="한 줄에 하나씩 입력"
                        />
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            <div className="explanation-parts-header">
              <h3 className="form-section-title">해설</h3>
              <Button
                type="button"
                size="compact"
                onClick={addExplanationPart}
              >
                + 해설 블록 추가
              </Button>
            </div>
            <p className="form-hint">
              해설을 여러 블록으로 나누면, 복습 화면에서 해설 1, 해설 2로
              구분됩니다.
            </p>

            {form.explanationParts.map((part, idx) => (
              <div key={part.id} className="explanation-part-card">
                <div className="explanation-part-card-head">
                  <span className="explanation-part-label">해설 {idx + 1}</span>
                  {form.explanationParts.length > 1 && (
                    <button
                      type="button"
                      className="btn-icon danger btn-sm-text"
                      onClick={() => removeExplanationPart(idx)}
                    >
                      이 블록 삭제
                    </button>
                  )}
                </div>
                <div className="form-field full">
                  <label htmlFor={`exp-${part.id}`}>텍스트</label>
                  <textarea
                    id={`exp-${part.id}`}
                    value={part.text}
                    onChange={(e) =>
                      updateExplanationPart(idx, { text: e.target.value })
                    }
                    placeholder="해설·풀이"
                  />
                </div>
                <ImageField
                  label="이미지"
                  images={part.images}
                  onChange={(images) => setPartImages(idx, images)}
                  onRemove={(filename) => removeExplanationImage(idx, filename)}
                />
              </div>
            ))}

            <details className="entry-form-options">
              <summary>부가 설정 <span>난이도 · 오답 분석 · 템플릿 · 복습 상태</span></summary>
              <div className="entry-form-options-body">
                <div className="form-row form-row--entry-meta">
                  <div className="form-field">
                    <label>난이도</label>
                    <div className="difficulty-selector">
                      {(
                        [
                          ["high", "상"],
                          ["medium", "중"],
                          ["low", "하"],
                          ["none", "없음"],
                        ] as const
                      ).map(([value, label]) => (
                        <button
                          key={value}
                          type="button"
                          className={`difficulty-btn difficulty-btn--${value} ${
                            (form.difficulty ?? "none") === value ? "active" : ""
                          }`}
                          onClick={() =>
                            setForm((f) => ({
                              ...f,
                              difficulty: value,
                              difficult: value === "high" || value === "medium",
                              difficultyScore: difficultyScoreTouched
                                ? f.difficultyScore
                                : suggestedDifficultyScore(value),
                            }))
                          }
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="form-field">
                    <label htmlFor="difficulty-score">난이도 점수</label>
                    <div className="difficulty-score-input">
                      <input
                        id="difficulty-score"
                        type="range"
                        min={1}
                        max={100}
                        value={form.difficultyScore ?? suggestedDifficultyScore(form.difficulty) ?? 1}
                        onChange={(event) => {
                          setDifficultyScoreTouched(true);
                          setForm((f) => ({
                            ...f,
                            difficultyScore: normalizeDifficultyScore(event.target.value),
                          }));
                        }}
                      />
                      <input
                        type="number"
                        min={1}
                        max={100}
                        value={form.difficultyScore ?? ""}
                        placeholder={`${suggestedDifficultyScore(form.difficulty) ?? ""}`}
                        onChange={(event) => {
                          setDifficultyScoreTouched(true);
                          setForm((f) => ({
                            ...f,
                            difficultyScore: normalizeDifficultyScore(event.target.value),
                          }));
                        }}
                        aria-label="난이도 점수 숫자 입력"
                      />
                      <Button
                        type="button"
                        size="compact"
                        onClick={() => {
                          setDifficultyScoreTouched(false);
                          setForm((f) => ({ ...f, difficultyScore: undefined }));
                        }}
                      >
                        자동
                      </Button>
                    </div>
                    <p className="form-hint">높을수록 어려움. 직접 입력하면 상/중/하 제안값보다 우선합니다.</p>
                  </div>
                </div>
                <div className="form-row form-row--template">
                  <div className="form-field">
                    <label htmlFor="template">템플릿</label>
                    <select
                      id="template"
                      defaultValue=""
                      onChange={(event) => {
                        applyTemplate(event.target.value);
                        event.currentTarget.value = "";
                      }}
                    >
                      <option value="">템플릿 선택</option>
                      {templates.map((template) => (
                        <option key={template.id} value={template.id}>
                          {template.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="form-field form-field--button">
                    <label aria-hidden="true">&nbsp;</label>
                    <Button type="button" onClick={saveCurrentTemplate}>
                      현재 내용 템플릿 저장
                    </Button>
                  </div>
                </div>

                <div className="form-row">
                  <div className="form-field checkbox-field">
                    <label>
                      <input
                        type="checkbox"
                        checked={form.mastered}
                        onChange={(e) =>
                          setForm((f) => ({ ...f, mastered: e.target.checked }))
                        }
                      />
                      복습 완료
                    </label>
                  </div>
                </div>

                {form.entryKind !== "concept" && (
                  <div className="mistake-analysis-editor">
                    <div className="explanation-parts-header">
                      <h3 className="form-section-title">오답 원인</h3>
                    </div>
                    <p className="form-hint">
                      왜 틀렸는지를 구조화해 두면 약점 분석과 복습 방식 추천에 사용됩니다.
                    </p>
                    <div className="mistake-cause-chips" aria-label="오답 원인 선택">
                      {MISTAKE_CAUSE_OPTIONS.map((option) => {
                        const active = (form.mistakeAnalysis?.causes ?? []).some(
                          (cause) => cause.type === option.type,
                        );
                        return (
                          <button
                            key={option.type}
                            type="button"
                            className={`mistake-cause-chip ${active ? "active" : ""}`}
                            onClick={() => toggleMistakeCause(option.type)}
                          >
                            {option.label}
                          </button>
                        );
                      })}
                    </div>
                    {(form.mistakeAnalysis?.causes ?? []).length > 0 && (
                      <>
                        <div className="form-row form-row--2">
                          <div className="form-field">
                            <label htmlFor="primaryCause">대표 원인</label>
                            <select
                              id="primaryCause"
                              value={form.mistakeAnalysis?.primaryCause ?? ""}
                              onChange={(event) => {
                                const primaryCause = event.target.value as MistakeCauseType;
                                setForm((current) => ({
                                  ...current,
                                  mistakeAnalysis: {
                                    ...(current.mistakeAnalysis ?? { causes: [] }),
                                    primaryCause,
                                    practiceMode: recommendedStrategyForCause(primaryCause),
                                    confidence: "user",
                                  },
                                }));
                              }}
                            >
                              {(form.mistakeAnalysis?.causes ?? []).map((cause) => (
                                <option key={cause.type} value={cause.type}>
                                  {mistakeCauseLabel(cause.type)}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="form-field">
                            <label htmlFor="practiceMode">추천 훈련</label>
                            <select
                              id="practiceMode"
                              value={form.mistakeAnalysis?.practiceMode ?? ""}
                              onChange={(event) =>
                                setForm((current) => ({
                                  ...current,
                                  mistakeAnalysis: {
                                    ...(current.mistakeAnalysis ?? { causes: [] }),
                                    practiceMode: event.target.value
                                      ? (event.target.value as ReviewStrategy)
                                      : undefined,
                                    confidence: "user",
                                  },
                                }))
                              }
                            >
                              <option value="">자동 추천</option>
                              {Object.entries(PRACTICE_MODE_LABELS).map(([value, label]) => (
                                <option key={value} value={value}>
                                  {label}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>
                        <div className="mistake-cause-detail-list">
                          {(form.mistakeAnalysis?.causes ?? []).map((cause) => (
                            <div key={cause.type} className="mistake-cause-detail">
                              <strong>{mistakeCauseLabel(cause.type)}</strong>
                              <select
                                aria-label={`${mistakeCauseLabel(cause.type)} 심각도`}
                                value={cause.severity}
                                onChange={(event) =>
                                  updateMistakeCause(cause.type, {
                                    severity: event.target.value as typeof cause.severity,
                                  })
                                }
                              >
                                <option value="low">낮음</option>
                                <option value="medium">보통</option>
                                <option value="high">높음</option>
                              </select>
                              <input
                                value={cause.note ?? ""}
                                onChange={(event) =>
                                  updateMistakeCause(cause.type, { note: event.target.value })
                                }
                                placeholder="원인 메모"
                              />
                            </div>
                          ))}
                        </div>
                        <div className="form-field full">
                          <label htmlFor="preventionNote">다음에 피할 방법</label>
                          <textarea
                            id="preventionNote"
                            value={form.mistakeAnalysis?.preventionNote ?? ""}
                            onChange={(event) =>
                              setForm((current) => ({
                                ...current,
                                mistakeAnalysis: {
                                  ...(current.mistakeAnalysis ?? { causes: [] }),
                                  preventionNote: event.target.value,
                                  confidence: "user",
                                },
                              }))
                            }
                            placeholder="예: 조건에 밑줄 긋고, 단위 변환을 마지막에 한 번 더 확인"
                          />
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            </details>

            <div className="form-field full">
              <div className="form-label-row">
                <label htmlFor="memo">메모</label>
                {memoTemplates.length > 0 && (
                  <select
                    aria-label="메모 템플릿"
                    className="memo-template-select"
                    defaultValue=""
                    onChange={(event) => {
                      const template = memoTemplates.find((item) => item.id === event.target.value);
                      if (template) {
                        setForm((current) => ({
                          ...current,
                          memo: current.memo.trim()
                            ? `${current.memo.trim()}\n\n${template.content}`
                            : template.content,
                        }));
                      }
                      event.currentTarget.value = "";
                    }}
                  >
                    <option value="">메모 템플릿</option>
                    {memoTemplates.map((template) => (
                      <option key={template.id} value={template.id}>
                        {template.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <textarea
                id="memo"
                value={form.memo}
                onChange={(e) =>
                  setForm((f) => ({ ...f, memo: e.target.value }))
                }
                placeholder="개인 메모"
              />
            </div>

            <div className="form-field full">
              <label>태그</label>
              <div className="entry-form-tag-controls">
                <input
                  type="text"
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                      e.preventDefault();
                      addTag();
                    }
                  }}
                  placeholder="태그 입력 후 Enter"
                />
                <Button type="button" onClick={addTag}>
                  추가
                </Button>
                {form.entryKind === "problem_sheet" && form.tags.length > 0 && (
                  <Button
                    type="button"

                    onClick={() => setForm((f) => ({ ...f, tags: [] }))}
                  >
                    태그 전체 삭제
                  </Button>
                )}
              </div>
              {form.tags.length > 0 && (
                <div className="tags" style={{ marginTop: "0.5rem" }}>
                  {form.tags.map((t) => (
                    <span key={t} className="tag">
                      #{t}
                      <button
                        type="button"
                        aria-label={`${t} 태그 삭제`}
                        style={{
                          marginLeft: "0.3rem",
                          color: "var(--danger)",
                          fontSize: "0.7rem",
                        }}
                        onClick={() =>
                          setForm((f) => ({
                            ...f,
                            tags: f.tags.filter((x) => x !== t),
                          }))
                        }
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        </form>
      </Dialog>
      <Dialog
        open={discardConfirmOpen}
        size="sm"
        title="작성 중인 내용이 있습니다"
        ariaLabel="작성 중인 내용 확인"
        onClose={continueEditing}
        footer={<><Button type="button" onClick={continueEditing}>계속 작성</Button><Button type="button" variant="danger" onClick={discardDraft}>변경사항 버리고 닫기</Button></>}
      >
        <p>아직 저장하지 않은 내용이 사라집니다.</p>
      </Dialog>
    </>
  );
}
