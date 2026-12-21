import type { CanonicalAnnotationContext } from "../utils/canonicalAnnotations";
import type { Annotation, AnnotationTool, SheetFigureItem } from "../types";
import { filterQuestionAnnotations } from "../utils/annotations";
import { type PassageBlock, type ParagraphBlock, type QuestionBlock } from "../utils/textLayout";
import type { SuspiciousTextSegment } from "../utils/suspiciousText";
import ZoomableImageViewer from "./ZoomableImageViewer";
import InlineQuestionText from "./InlineQuestionText";
import { figureTokenWarning, readFigureTokenReferences, unresolvedFigureTokens } from "../utils/figureTokens";
import type { ResolvedEntryQuestion } from "../utils/entryQuestions";

import AnnotatableImage from "./AnnotatableImage";
import AnnotatableQuestion from "./AnnotatableQuestion";
import {
  clipTextAnnotations,
  StructuredTextSegment,
  questionBodySegmentsForBlock,
  QuestionBodySegments,
  figureMatchesQuestion,
  FigureList,
  shouldShowSourceNumber,
} from "./StructuredQuestionText";

interface FocusedQuestionViewProps {
  canonicalQuestion?: ResolvedEntryQuestion;
  canonicalAnnotationContext?: CanonicalAnnotationContext;

  legacyQuestion?: string;
  passage?: PassageBlock | ParagraphBlock;
  questionBlock: QuestionBlock;
  questionImages: string[];
  figures?: SheetFigureItem[];
  annotations: Annotation[];
  memoMode: boolean;
  activeTool: AnnotationTool | "erase";
  onAnnotationsChange: (annotations: Annotation[]) => void;
  onWikiLinkClick: (target: string) => void;
  existingTargets: Set<string>;
  showImages: boolean;
  suspiciousSegments?: SuspiciousTextSegment[];
}

export default function FocusedQuestionView({
  canonicalQuestion,
  canonicalAnnotationContext,

  legacyQuestion,
  passage,
  questionBlock,
  questionImages,
  figures = [],
  annotations,
  memoMode,
  activeTool,
  onAnnotationsChange,
  onWikiLinkClick,
  existingTargets,
  showImages,
  suspiciousSegments = [],
}: FocusedQuestionViewProps) {
  if (canonicalQuestion?.contentSegments?.length) {
    return <article className="focused-question-view">
      {passage && <section className="focused-passage"><span className="focused-section-label">지문</span><InlineQuestionText text={passage.text} figures={figures} /></section>}
      <section className="focused-question-card">
        <header className="focused-question-header"><h3>문제 {canonicalQuestion.questionNumber}</h3></header>
        <AnnotatableQuestion
          question={legacyQuestion ?? canonicalQuestion.questionText}
          canonicalSegments={canonicalQuestion.contentSegments}
          canonicalAnnotationContext={canonicalAnnotationContext}
          canonicalChoices={canonicalQuestion.choices}
          canonicalPassage={canonicalQuestion.passage?.text ?? passage?.text}

          figures={figures}
          questionImages={showImages ? questionImages : []}
          annotations={annotations}
          memoMode={memoMode}
          activeTool={activeTool}
          onAnnotationsChange={onAnnotationsChange}
          onWikiLinkClick={onWikiLinkClick}
          existingTargets={existingTargets}
          zoomableImages
        />
        {canonicalQuestion.warning && <p role="note">{canonicalQuestion.warning}</p>}
      </section>
    </article>;
  }
  const questionAnns = filterQuestionAnnotations(annotations);
  const textAnns = questionAnns.filter(
    (a): a is Extract<Annotation, { kind: "text" }> => a.kind === "text",
  );
  const tokenReferences = readFigureTokenReferences([questionBlock.body, ...questionBlock.choices.map((choice) => choice.text)]);
  const placedFigureIds = new Set(tokenReferences.map(({ id }) => id).filter(Boolean));
  const tokenWarning = figureTokenWarning(unresolvedFigureTokens(tokenReferences.map(({ raw }) => raw), figures));
  const matchedFigures = figures.filter((figure) => figureMatchesQuestion(figure, questionBlock) && !placedFigureIds.has(figure.id));
  const bodySegments = questionBodySegmentsForBlock(questionBlock);
  const focusImageFilenames = [
    ...matchedFigures.flatMap((figure) => figure.image ? [figure.image] : []),
    ...questionImages,
  ].filter((filename, index, values) => values.indexOf(filename) === index);

  return (
    <article className="focused-question-view">
      {passage && (
        <section className="focused-passage">
          <span className="focused-section-label">지문</span>
          <StructuredTextSegment
            text={passage.text}
            start={passage.start}
            annotations={clipTextAnnotations(textAnns, passage.start, passage.end)}
            figures={figures}
            onWikiLinkClick={onWikiLinkClick}
            existingTargets={existingTargets}
            suspiciousSegments={suspiciousSegments}
          />
        </section>
      )}

      <section className="focused-question-card" id={`sheet-question-${questionBlock.start}`}>
        <header className="focused-question-header">
          <div>
            <span className="focused-section-label">문제</span>
            <h3>
              문제 {questionBlock.displayNumber}
              {shouldShowSourceNumber(questionBlock) && (
                <small>원문 {questionBlock.numberLabel}</small>
              )}
            </h3>
          </div>
        </header>

        <div className="focused-question-body">
          <QuestionBodySegments
            segments={bodySegments}
            textAnnotations={textAnns}
            figures={figures}
            onWikiLinkClick={onWikiLinkClick}
            existingTargets={existingTargets}
            suspiciousSegments={suspiciousSegments}
          />
        </div>

        {questionBlock.choices.length > 0 && (
          <ol className="focused-question-choices">
            {questionBlock.choices.map((choice) => (
              <li key={`${choice.start}-${choice.end}`} className="focused-question-choice">
                <span className="focused-choice-marker" aria-hidden="true">
                  {choice.marker}
                </span>
                <StructuredTextSegment
                text={choice.text}
                start={choice.start}
                annotations={clipTextAnnotations(textAnns, choice.start, choice.end)}
                figures={figures}
                  onWikiLinkClick={onWikiLinkClick}
                  existingTargets={existingTargets}
                  suspiciousSegments={suspiciousSegments}
                />
              </li>
            ))}
          </ol>
        )}
        {matchedFigures.length > 0 && <FigureList figures={matchedFigures} />}
        {tokenWarning && <p className="structured-problem-sheet-warning" role="note">{tokenWarning}</p>}
      </section>

      {showImages && focusImageFilenames.length > 0 && (
        <section className="focused-image-panel">
          <span className="focused-section-label">첨부 이미지</span>
          <ZoomableImageViewer filenames={focusImageFilenames} />
          <div className="image-gallery--fill">
            {questionImages.map((filename) => (
              <AnnotatableImage
                key={filename}
                filename={filename}
                annotations={questionAnns}
                memoMode={memoMode}
                activeTool={activeTool}
                allAnnotations={annotations}
                onAnnotationsChange={onAnnotationsChange}
              />
            ))}
          </div>
        </section>
      )}
    </article>
  );
}
