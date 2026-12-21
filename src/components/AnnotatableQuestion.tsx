import { Button } from "../shared/ui/Button";
import type { CanonicalAnnotationContext } from "../utils/canonicalAnnotations";
import { useCallback, useRef, useState } from "react";
import type {
  Annotation,
  AnnotationTool,
  QuestionContentSegment,
  QuestionMeta,
  SheetAnswerItem,
  SheetFigureItem,
  WrongAnswerEntry,
} from "../types";
import {
  createTextAnnotation,
  filterQuestionAnnotations,
  getTextSelectionOffsets,
  EraseTextAnnotationContext,
} from "../utils/annotations";
import type { SuspiciousTextSegment } from "../utils/suspiciousText";
import ZoomableImageViewer from "./ZoomableImageViewer";
import { resolveCanonicalQuestionPresentation } from "../utils/canonicalQuestionPresentation";
import QuestionContentView, { resolveCanonicalAnnotationRanges } from "./QuestionContentView";

import AnnotatableImage from "./AnnotatableImage";
import { StructuredQuestionText } from "./StructuredQuestionText";

interface AnnotatableQuestionProps {
  question: string;
  questionImages: string[];
  figures?: SheetFigureItem[];
  annotations: Annotation[];
  memoMode: boolean;
  activeTool: AnnotationTool | "erase";
  onAnnotationsChange: (annotations: Annotation[]) => void;
  onWikiLinkClick: (target: string) => void;
  existingTargets: Set<string>;
  sheetLayout?: "single" | "columns";
  searchQuery?: string;
  zoomableImages?: boolean;
  suspiciousSegments?: SuspiciousTextSegment[];
  onOpenQuestionTheater?: (questionIndex: number) => void;
  questionMeta?: QuestionMeta[];
  answerKey?: SheetAnswerItem[];
  onToggleQuestionImportant?: (questionNumber: string) => void;
  onQuestionDifficultyScoreChange?: (questionNumber: string, score: number | undefined) => void;
  selectionMode?: boolean;
  selectedQuestionNumbers?: string[];
  onToggleQuestionSelected?: (questionNumber: string) => void;
  sourceEntry?: WrongAnswerEntry;
  canonicalAnnotationContext?: CanonicalAnnotationContext;
  canonicalSegments?: QuestionContentSegment[];
  canonicalChoices?: string[];
  canonicalPassage?: string;

  canonicalReviewRequired?: boolean;
  canonicalReviewMessage?: string;
  presentation?: "questions" | "exam";
  revealedAnswerNumbers?: Set<string>;
  onToggleAnswerReveal?: (questionNumber: string) => void;
  onOpenQuestionSolution?: (questionNumber: string) => void;
}

export default function AnnotatableQuestion({
  question,
  questionImages,
  figures = [],
  annotations,
  memoMode,
  activeTool,
  onAnnotationsChange,
  onWikiLinkClick,
  existingTargets,
  sheetLayout = "single",
  searchQuery,
  zoomableImages = false,
  suspiciousSegments = [],
  onOpenQuestionTheater,
  questionMeta,
  answerKey,
  onToggleQuestionImportant,
  onQuestionDifficultyScoreChange,
  selectionMode,
  selectedQuestionNumbers,
  onToggleQuestionSelected,
  sourceEntry,
  canonicalSegments,
  canonicalAnnotationContext,
  canonicalChoices,
  canonicalPassage,

  canonicalReviewRequired = false,
  canonicalReviewMessage = "문항 원문과 순서 연결을 확인해 주세요.",
  presentation = "questions",
  revealedAnswerNumbers,
  onToggleAnswerReveal,
  onOpenQuestionSolution,
}: AnnotatableQuestionProps) {
  const textRef = useRef<HTMLDivElement>(null);
  const [showOriginalAnnotations, setShowOriginalAnnotations] = useState(false);
  const questionAnns = filterQuestionAnnotations(annotations);
  const textAnns = questionAnns.filter(
    (a): a is Extract<Annotation, { kind: "text" }> => a.kind === "text",
  );

  const applyTextAnnotation = useCallback(() => {
    if (!memoMode || activeTool === "erase" || !textRef.current || (!question.trim() && !canonicalSegments?.length))
      return;
    if (canonicalSegments?.length && !showOriginalAnnotations) {
      if (canonicalAnnotationContext && !canonicalAnnotationContext.questionKey) return;
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed || !selection.rangeCount) return;
      const range = selection.getRangeAt(0);
      if (!textRef.current.contains(range.commonAncestorContainer)) return;
      const spans = [...textRef.current.querySelectorAll<HTMLElement>("[data-canonical-segment-id]")];
      const canonicalAnchors = spans.flatMap((span) => {
        try { if (!range.intersectsNode(span)) return []; } catch { return []; }
        const tokens = [...span.querySelectorAll<HTMLElement>("[data-canonical-raw-start][data-canonical-raw-end]")];
        const textLength = Math.max(0, ...tokens.map((token) => Number(token.dataset.canonicalRawEnd) || 0));
        const offsetAt = (node: Node, offset: number, endPoint: boolean) => {
          const token = (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>("[data-canonical-raw-start][data-canonical-raw-end]");
          if (token && span.contains(token)) {
            const start = Number(token.dataset.canonicalRawStart) || 0;
            const end = Number(token.dataset.canonicalRawEnd) || start;
            if (token.dataset.canonicalRawAtomic === "true") return endPoint ? end : start;
            const local = document.createRange();
            local.selectNodeContents(token);
            try { local.setEnd(node, offset); } catch { return endPoint ? end : start; }
            return Math.min(end, start + local.toString().length);
          }
          const local = document.createRange();
          local.selectNodeContents(span);
          try { local.setEnd(node, offset); } catch { return endPoint ? textLength : 0; }
          return Math.min(textLength, local.toString().length);
        };
        const start = span.contains(range.startContainer) ? offsetAt(range.startContainer, range.startOffset, false) : 0;
        const end = span.contains(range.endContainer) ? offsetAt(range.endContainer, range.endOffset, true) : textLength;
        const clippedStart = Math.max(0, Math.min(start, textLength));
        const clippedEnd = Math.max(0, Math.min(end, textLength));
        return clippedEnd > clippedStart ? [{ segmentId: span.dataset.canonicalSegmentId!, start: clippedStart, end: clippedEnd }] : [];
      });
      if (!canonicalAnchors.length) return;
      // Canonical anchors are authoritative. Keep legacy offsets empty so older
      // renderers never paint an unrelated range in the compatibility string.
      const ann = createTextAnnotation(0, 0, activeTool);
      onAnnotationsChange([...annotations, { ...ann, canonicalAnchors, ...(canonicalAnnotationContext?.questionKey ? { canonicalQuestionKey: canonicalAnnotationContext.questionKey } : {}) }]);
      selection.removeAllRanges();
      return;
    }
    const offsets = getTextSelectionOffsets(textRef.current, question);
    if (!offsets) return;
    const ann = createTextAnnotation(offsets.start, offsets.end, activeTool);
    onAnnotationsChange([...annotations, ann]);
    window.getSelection()?.removeAllRanges();
  }, [memoMode, activeTool, question, annotations, onAnnotationsChange, canonicalSegments, canonicalAnnotationContext, showOriginalAnnotations]);

  const erasingText = memoMode && activeTool === "erase";
  const eraseTextAnnotation = (id: string, restoreFocus: boolean) => {
    if (restoreFocus) textRef.current?.focus({ preventScroll: true });
    onAnnotationsChange(annotations.filter(annotation => annotation.id !== id));
  };

  const handleTextClick = (event: React.MouseEvent) => {
    if (!erasingText || !(event.target instanceof Element)) return;
    const id = event.target.closest<HTMLElement>("[data-ann-id]")?.dataset.annId;
    if (id) eraseTextAnnotation(id, false);
  };

  const hasText = Boolean(question.trim() || canonicalSegments?.length);
  const hasImages = questionImages.length > 0;

  if (!hasText && !hasImages) return null;

  return (
    <div className={`annotatable-question annotatable-question--${presentation} ${memoMode ? "memo-mode" : ""}`}>
      {hasText && memoMode && activeTool !== "erase" && <Button type="button" size="compact" onPointerDown={event => event.preventDefault()} onClick={applyTextAnnotation}>선택한 텍스트에 필기 적용</Button>}
      {hasText && (
        <div
          ref={textRef}
          tabIndex={erasingText ? -1 : undefined}
          className="content-block-text annotatable-text"
          onMouseUp={applyTextAnnotation}
          onClick={handleTextClick}
        >
          <EraseTextAnnotationContext.Provider value={erasingText ? eraseTextAnnotation : null}>
            {canonicalReviewRequired && (
              <p className="question-content-review-notice" role="status">
                {canonicalReviewMessage}
              </p>
            )}
            {canonicalSegments?.length && !showOriginalAnnotations ? (
              (() => {
                const presentation =
                  canonicalChoices === undefined
                    ? resolveCanonicalQuestionPresentation(question, canonicalSegments)
                    : { segments: canonicalSegments, choices: canonicalChoices };
                const normalized = presentation.segments;
                const unresolved = resolveCanonicalAnnotationRanges(
                  normalized,
                  textAnns,
                  question,
                  canonicalAnnotationContext,
                ).unresolved;
                return (
                  <>
                    {canonicalAnnotationContext && !canonicalAnnotationContext.questionKey && (
                      <p role="status">
                        문항 번호와 구분 정보가 중복되어 필기를 연결할 수 없습니다. 문항 정보를 먼저 확인해 주세요.
                      </p>
                    )}
                    {unresolved.length > 0 && (
                      <button type="button" className="text-button" onClick={() => setShowOriginalAnnotations(true)}>
                        기존 필기 {unresolved.length}개를 원문 보기에서 확인
                      </button>
                    )}
                    {unresolved.filter((annotation) => annotation.canonicalAnchors?.length).length > 0 && (
                      <p role="status">문항 연결을 확인할 수 없는 기존 필기는 자동 표시하지 않습니다.</p>
                    )}
                    {canonicalAnnotationContext?.questionKey &&
                      unresolved
                        .filter((annotation) => annotation.canonicalAnchors?.length)
                        .map((annotation) => (
                          <Button
                            key={annotation.id}
                            type="button"
                            size="compact"
                            onClick={() =>
                              onAnnotationsChange(
                                annotations.map((item) =>
                                  item.id === annotation.id
                                    ? { ...item, canonicalQuestionKey: canonicalAnnotationContext.questionKey }
                                    : item,
                                ),
                              )
                            }
                          >
                            기존 필기를 이 문항에 연결
                          </Button>
                        ))}
                    <QuestionContentView
                      referencedPassage={canonicalPassage}
                      annotationContext={canonicalAnnotationContext}
                      text={question}
                      segments={normalized}
                      figures={figures}
                      appendUnreferencedFigures={false}
                      choices={presentation.choices}
                      annotations={textAnns}
                      legacyQuestion={question}
                    />
                  </>
                );
              })()
            ) : (
              <StructuredQuestionText
                question={question}
                textAnnotations={textAnns.filter((annotation) => !annotation.canonicalAnchors?.length)}
                sheetLayout={sheetLayout}
                figures={figures}
                onWikiLinkClick={onWikiLinkClick}
                existingTargets={existingTargets}
                searchQuery={searchQuery}
                suspiciousSegments={suspiciousSegments}
                onOpenQuestionTheater={onOpenQuestionTheater}
                questionMeta={questionMeta}
                answerKey={answerKey}
                onToggleQuestionImportant={onToggleQuestionImportant}
                onQuestionDifficultyScoreChange={onQuestionDifficultyScoreChange}
                selectionMode={selectionMode}
                selectedQuestionNumbers={selectedQuestionNumbers}
                onToggleQuestionSelected={onToggleQuestionSelected}
                sourceEntry={sourceEntry}
                presentation={presentation}
                revealedAnswerNumbers={revealedAnswerNumbers}
                onToggleAnswerReveal={onToggleAnswerReveal}
                onOpenQuestionSolution={onOpenQuestionSolution}
              />
            )}
            {showOriginalAnnotations && Boolean(canonicalSegments?.length) && (
              <button type="button" className="text-button" onClick={() => setShowOriginalAnnotations(false)}>
                문항 순서 보기로 돌아가기
              </button>
            )}
          </EraseTextAnnotationContext.Provider>;
        </div>
      )}
      {hasImages && (
        <>
          {zoomableImages && <ZoomableImageViewer filenames={questionImages} />}
          <div className="image-gallery--fill">
            {questionImages.map((f) => (
              <AnnotatableImage
                key={f}
                filename={f}
                annotations={questionAnns}
                memoMode={memoMode}
                activeTool={activeTool}
                allAnnotations={annotations}
                onAnnotationsChange={onAnnotationsChange}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
