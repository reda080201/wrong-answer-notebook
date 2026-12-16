import { createCanonicalAnnotationContext, getEntryCanonicalAnnotationContext } from "../utils/canonicalAnnotations";
import type { Annotation, AnnotationTool, WrongAnswerEntry } from "../types";
import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import ProgressiveQuestionBody from "./ProgressiveQuestionBody";
import { parseQuestionText } from "../utils/textLayout";
import { resolveQuestionFigures } from "../utils/questionAssets";
import { getEntryQuestions } from "../utils/entryQuestions";
import { normalizeQuestionNumber, normalizeQuestionMeta } from "../utils/questionMeta";
import type { SuspiciousTextSegment } from "../utils/suspiciousText";
import AnnotatableQuestion from "./AnnotatableQuestion";
import DiagramCard from "./DiagramCard";
import ZoomableImageViewer from "./ZoomableImageViewer";
import ExamPaperCompositor, { type ExamPaperLayout } from "./ExamPaperCompositor";
import type { PaperNavigationMode } from "./paperPagination";
import { Maximize2 } from "lucide-react";
import QuestionFocusPage, { type QuestionFocusItem } from "./QuestionFocusPage";
import QuestionContentView from "./QuestionContentView";
import { resolveEntryQuestionStimuli } from "../features/exam/services/examSession";
import { readFigureTokenReferences } from "../utils/figureTokens";
import { resolveGeneratedWrongAnswerContent } from "../utils/generatedWrongAnswerContent";
import "./StudyPaperView.css";

interface StudyPaperViewProps {
  entry: WrongAnswerEntry;
  compact?: boolean;
  showCover?: boolean;
  memoMode: boolean;
  activeTool: AnnotationTool | "erase";
  onAnnotationsChange: (annotations: Annotation[]) => void;
  onWikiLinkClick: (target: string) => void;
  existingTargets: Set<string>;
  sheetLayout: ExamPaperLayout;
  searchQuery?: string;
  suspiciousSegments?: SuspiciousTextSegment[];
  onOpenQuestionTheater?: (questionIndex: number) => void;
  onToggleQuestionImportant?: (questionNumber: string) => void;
  onQuestionDifficultyScoreChange?: (questionNumber: string, score: number | undefined) => void;
  selectionMode?: boolean;
  selectedQuestionNumbers?: string[];
  onToggleQuestionSelected?: (questionNumber: string) => void;
  displayMode?: "questions" | "exam";
  revealedAnswerNumbers?: Set<string>;
  onToggleAnswerReveal?: (questionNumber: string) => void;
  onOpenQuestionSolution?: (questionNumber: string) => void;
  paperNavigation?: PaperNavigationMode;
  paperPresentation?: "a4" | "two-question";
  currentQuestionNumber?: string;
  onCurrentQuestionChange?(number: string): void;
}

export default function StudyPaperView({
  entry,
  compact = false,
  showCover = true,
  memoMode,
  activeTool,
  onAnnotationsChange,
  onWikiLinkClick,
  existingTargets,
  sheetLayout,
  searchQuery,
  suspiciousSegments = [],
  onOpenQuestionTheater,
  onToggleQuestionImportant,
  onQuestionDifficultyScoreChange,
  selectionMode = false,
  selectedQuestionNumbers = [],
  onToggleQuestionSelected,
  displayMode = "questions",
  revealedAnswerNumbers,
  onToggleAnswerReveal,
  onOpenQuestionSolution,
  paperNavigation = "vertical-pages",
  paperPresentation = "a4",
  currentQuestionNumber,
  onCurrentQuestionChange,
}: StudyPaperViewProps) {
  const [expandedDiagramsEntryId, setExpandedDiagramsEntryId] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    const before = () => flushSync(() => setPrinting(true));
    const after = () => setPrinting(false);
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => { window.removeEventListener("beforeprint", before); window.removeEventListener("afterprint", after); };
  }, []);
  const generatedWrongAnswerContent = entry.entryKind === "wrong_answer" && entry.generatedFromExamSessionId
    ? resolveGeneratedWrongAnswerContent({ generatedFromQuestionNumber: entry.generatedFromQuestionNumber, questionContentSegments: entry.questionContentSegments })
    : { status: "unavailable" as const };
  const canResolveGenerated = !entry.generatedFromExamSessionId || generatedWrongAnswerContent.status === "matched";
  const generatedContentReviewRequired = Boolean(entry.generatedFromExamSessionId && Object.keys(entry.questionContentSegments ?? {}).length && !canResolveGenerated);
  const hasResolvableSegments = Object.keys(entry.questionContentSegments ?? {}).length > 0 && canResolveGenerated;
  const structuredQuestions = entry.structuredQuestions?.length || (canResolveGenerated && (hasResolvableSegments || displayMode === "exam")) ? getEntryQuestions(entry) : [];
  const blocks = structuredQuestions.length ? [] : parseQuestionText(entry.question);
  const questionCount = structuredQuestions.length || blocks.filter((block) => block.kind === "question").length;
  const figureImages = generatedWrongAnswerContent.status === "matched"
    ? []
    : (entry.figures ?? []).flatMap((figure) => (figure.image ? [figure.image] : []));
  const diagramItems = [
    ...(entry.answerKey ?? [])
      .filter((item) => item.diagramSpec || item.diagramType)
      .map((item) => ({
        id: `answer-${item.id}`,
        label: item.questionNumber.trim() ? `${item.questionNumber.trim()}번 시각화` : "문항 시각화",
        diagramType: item.diagramType,
        diagramSpec: item.diagramSpec,
      })),
    ...(entry.learningBlocks ?? [])
      .filter((block) => block.diagramSpec || block.diagramType)
      .map((block) => ({
        id: `block-${block.id}`,
        label: block.title || "학습 시각화",
        diagramType: block.diagramType,
        diagramSpec: block.diagramSpec,
      })),
  ];
  const stimulusByQuestion = resolveEntryQuestionStimuli(entry);
  const seenStimuli = new Set<string>();
  const structuredQuestionNodes: QuestionFocusItem[] = structuredQuestions.map((question, index) => {
    const number = normalizeQuestionNumber(question.questionNumber);
    const stimulus = question.passage ?? stimulusByQuestion.get(number);
    const stimulusIncluded = Boolean(stimulus && !seenStimuli.has(stimulus.id));
    if (stimulus) seenStimuli.add(stimulus.id);
    const stimulusFigureIds = new Set(readFigureTokenReferences([stimulus?.text]).map(({ id }) => id));
    const stimulusFigures = (entry.figures ?? []).filter((figure) => stimulusFigureIds.has(figure.id));
    const answer = (entry.answerKey ?? []).find((item) => normalizeQuestionNumber(item.questionNumber) === number);
    const meta = normalizeQuestionMeta(entry.questionMeta).find((item) => normalizeQuestionNumber(item.questionNumber) === number);
    const selected = selectedQuestionNumbers.some((item) => normalizeQuestionNumber(item) === number);
    const revealed = revealedAnswerNumbers?.has(number);
    const questionBody = <AnnotatableQuestion question={entry.question} canonicalSegments={question.contentSegments ?? [{ id: "body", type: "text", text: question.questionText }]} canonicalChoices={question.choices} canonicalPassage={stimulus?.text} canonicalAnnotationContext={createCanonicalAnnotationContext(structuredQuestions, question)} figures={resolveQuestionFigures(entry, question)} questionImages={[]} annotations={entry.annotations ?? []} memoMode={memoMode} activeTool={activeTool} onAnnotationsChange={onAnnotationsChange} onWikiLinkClick={onWikiLinkClick} existingTargets={existingTargets} />;
    return {
      id: `${number || "question"}-${index}`,
      questionNumber: number,
      groupId: stimulus?.id,
      stimulusNode: stimulusIncluded && stimulus ? <section className="exam-passage"><QuestionContentView text={stimulus.text} figures={stimulusFigures} /></section> : undefined,
      stimulusIncluded,
      node: <article id={`sheet-question-canonical-${number}`} className={`structured-problem-sheet-question structured-problem-sheet-question--${displayMode}`}>
        <header>
          <div><span className="question-identity">{question.questionNumber}번</span><small className="question-sequence">{question.position} / {questionCount}</small>{question.points !== undefined && <small>{question.points}점</small>}{question.needsReview && <small className="answer-review-badge">검토 필요</small>}</div>
          <div className="structured-problem-sheet-actions">{selectionMode && <input aria-label={`${question.questionNumber}번 선택`} type="checkbox" checked={selected} onChange={() => onToggleQuestionSelected?.(number)} />}{onOpenQuestionTheater && <button type="button" className="btn-icon" aria-label={`${question.questionNumber}번 크게 보기`} title="크게 보기" onClick={() => onOpenQuestionTheater(index)}><Maximize2 size={16} aria-hidden="true" /></button>}{onToggleQuestionImportant && <button type="button" className="btn-secondary btn-sm" aria-pressed={Boolean(meta?.important)} onClick={() => onToggleQuestionImportant(number)}>{meta?.important ? "중요 해제" : "중요"}</button>}{answer ? <button type="button" className="btn-secondary btn-sm" aria-label={`${question.questionNumber}번 정답 ${revealed ? "숨기기" : "보기"}`} aria-expanded={revealed} onClick={() => onToggleAnswerReveal?.(number)}>답</button> : <button type="button" className="btn-secondary btn-sm" aria-label={`${question.questionNumber}번 정답 보기`} disabled title="연결된 정답이 없습니다.">답</button>}</div>
        </header>
        {stimulusIncluded && stimulus && !(displayMode === "exam" && paperPresentation === "two-question") && <section className="exam-passage"><QuestionContentView text={stimulus.text} figures={stimulusFigures} appendUnreferencedFigures={false} /></section>}
        {displayMode === "questions" && structuredQuestions.length > 12 ? <ProgressiveQuestionBody key={`${entry.id}:${index}`} eager={index === 0 || number === normalizeQuestionNumber(currentQuestionNumber ?? "") || memoMode || Boolean(searchQuery?.trim()) || printing} label={`${question.questionNumber}번 문항`}>
          {questionBody}
        </ProgressiveQuestionBody> : questionBody}
        {revealed && answer && <div role="status" className="structured-problem-sheet-answer"><strong>정답</strong> {answer.answer} {onOpenQuestionSolution && <button type="button" className="btn-secondary btn-sm" onClick={() => onOpenQuestionSolution(number)}>해설 보기</button>}</div>}
        {question.warning && <p className="structured-problem-sheet-warning">{question.warning}</p>}
      </article>,
    };
  });

  return (
    <div className={`study-paper study-paper--${displayMode}${compact ? " study-paper--compact" : ""}${!showCover && !printing && displayMode === "questions" ? " study-paper--embedded" : ""}`}>
      <div className="study-paper-sheet">
        {displayMode !== "exam" && !compact && (showCover || printing) && <header className="study-paper-cover">
          <div>
            <span className="study-paper-label">문제지</span>
            <h3>{entry.title.trim() || "문제"}</h3>
          </div>
          <dl>
            <div>
              <dt>문항</dt>
              <dd>{questionCount || 1}</dd>
            </div>
            <div>
              <dt>삽화</dt>
              <dd>{(entry.figures ?? []).length}</dd>
            </div>
          </dl>
        </header>}

        {structuredQuestions.length > 0 ? (
          <div className="structured-problem-sheet" data-source="structuredQuestions">
            {displayMode === "exam" && paperPresentation === "two-question" ? <QuestionFocusPage items={structuredQuestionNodes} currentQuestionNumber={currentQuestionNumber} onNavigateQuestion={onCurrentQuestionChange} title={entry.title} subject={entry.subject} /> : <ExamPaperCompositor enabled={displayMode === "exam"} windowVerticalPages={!memoMode && !searchQuery?.trim()} items={structuredQuestionNodes} navigation={paperNavigation} currentQuestionNumber={currentQuestionNumber} onQuestionChange={onCurrentQuestionChange} title={entry.title} subject={entry.subject} />}
          </div>
        ) : <AnnotatableQuestion
          key={entry.id}
          question={entry.question}
          canonicalAnnotationContext={getEntryCanonicalAnnotationContext(entry, entry.generatedFromQuestionNumber)}
          canonicalSegments={generatedWrongAnswerContent.status === "matched" ? generatedWrongAnswerContent.segments : undefined}
          canonicalReviewRequired={generatedContentReviewRequired}
          questionImages={entry.questionImages}
          figures={entry.figures ?? []}
          annotations={entry.annotations ?? []}
          memoMode={memoMode}
          activeTool={activeTool}
          onAnnotationsChange={onAnnotationsChange}
          onWikiLinkClick={onWikiLinkClick}
          existingTargets={existingTargets}
          sheetLayout={sheetLayout === "auto" ? "single" : sheetLayout}
          searchQuery={searchQuery}
          suspiciousSegments={suspiciousSegments}
          sourceEntry={entry}
          onOpenQuestionTheater={onOpenQuestionTheater}
          questionMeta={entry.questionMeta ?? []}
          answerKey={entry.answerKey ?? []}
          onToggleQuestionImportant={onToggleQuestionImportant}
          onQuestionDifficultyScoreChange={onQuestionDifficultyScoreChange}
          selectionMode={selectionMode}
          selectedQuestionNumbers={selectedQuestionNumbers}
          onToggleQuestionSelected={onToggleQuestionSelected}
          presentation={displayMode}
          revealedAnswerNumbers={revealedAnswerNumbers}
          onToggleAnswerReveal={onToggleAnswerReveal}
          onOpenQuestionSolution={onOpenQuestionSolution}
          zoomableImages
        />}

        {structuredQuestions.length > 0 && entry.questionImages.length > 0 && <section aria-label="첨부 문제 이미지">
          <AnnotatableQuestion
            question=""
            questionImages={entry.questionImages}
            annotations={entry.annotations ?? []}
            memoMode={memoMode}
            activeTool={activeTool}
            onAnnotationsChange={onAnnotationsChange}
            onWikiLinkClick={onWikiLinkClick}
            existingTargets={existingTargets}
            zoomableImages
          />
        </section>}

        {displayMode === "questions" && diagramItems.length > 0 && (
          <details key={`diagrams-${entry.id}`} className="study-paper-diagrams" aria-label="학습 시각화" onToggle={event => setExpandedDiagramsEntryId(event.currentTarget.open ? entry.id : null)}>
            <summary className="study-paper-section-title">
              <span />
              <strong>GPT 학습용 시각화 {diagramItems.length}개</strong>
              <span />
            </summary>
            <div className="study-paper-diagram-grid">
              {expandedDiagramsEntryId === entry.id && diagramItems.map((item) => (
                <div key={item.id} className="study-paper-diagram-item">
                  <span className="formula-chip">{item.label}</span>
                  <DiagramCard diagramType={item.diagramType} diagramSpec={item.diagramSpec} />
                </div>
              ))}
            </div>
          </details>
        )}

        {displayMode === "questions" && figureImages.length > 0 && (
          <section className="study-paper-figures" aria-label="문제 삽화 확대 보기">
            <div className="study-paper-section-title">
              <span />
              <strong>삽화 확대</strong>
              <span />
            </div>
            <ZoomableImageViewer filenames={[...new Set(figureImages)]} />
          </section>
        )}
      </div>
    </div>
  );
}
