import { Button } from "../shared/ui/Button";
import { useMemo, useState, type ReactNode } from "react";
import { Maximize2, Star } from "lucide-react";
import type {
  QuestionMeta,
  SheetAnswerItem,
  SheetFigureItem,
  TextRangeAnnotation,
  WrongAnswerEntry,
} from "../types";
import type { ConceptLinkResolveContext } from "../features/learning/utils/conceptIndex";
import { renderAnnotatedText } from "../utils/annotations";
import {
  parseQuestionText,
  splitMarkdownTableSegments,
  type MarkdownTableSegment,
  type QuestionBodySegment as ParsedQuestionBodySegment,
  type QuestionBlock,
  type QuestionTextBlock,
} from "../utils/textLayout";
import { renderWikiLinksInNodes } from "../utils/wikiLinks";
import { useConceptLinkRuntime } from "../features/learning/components/ConceptLinkProvider";
import {
  difficultyScoreBand,
  difficultyScoreLabel,
  normalizeDifficultyScore,
  resolveQuestionDifficultyScore,
} from "../utils/difficulty";
import type { SuspiciousTextSegment } from "../utils/suspiciousText";
import ImageGallery from "./ImageGallery";
import MathText, { renderMathInNodes, splitMathText } from "./MathText";
import InlineQuestionText from "./InlineQuestionText";
import { figureTokenWarning, readFigureTokenReferences, unresolvedFigureTokens } from "../utils/figureTokens";

interface QuestionBodySegment {
  kind: "body" | "condition" | "view";
  text: string;
  start: number;
  end: number;
  label?: string;
}

interface BodyLine {
  text: string;
  start: number;
  end: number;
  rawEnd: number;
}

function getBodyLines(text: string): BodyLine[] {
  const lines: BodyLine[] = [];
  const re = /.*(?:\r\n|\n|\r|$)/g;
  let match: RegExpExecArray | null;

  while ((match = re.exec(text)) !== null) {
    if (match[0] === "" && match.index === text.length) break;
    const raw = match[0];
    const lineText = raw.replace(/\r?\n|\r$/, "");
    lines.push({
      text: lineText,
      start: match.index,
      end: match.index + lineText.length,
      rawEnd: match.index + raw.length,
    });
    if (re.lastIndex === text.length) break;
  }

  return lines;
}

function classifyBodyLine(line: string): QuestionBodySegment["kind"] {
  const trimmed = line.trim();
  if (/^<?\s*보기\s*>?$/.test(trimmed) || /^<[^>]{1,20}>$/.test(trimmed)) return "view";
  if (/^(조건|자료|제시문|그림|도표|그래프|표)\s*[:：]/.test(trimmed)) return "condition";
  return "body";
}

function splitQuestionBodySegments(text: string, absoluteStart: number): QuestionBodySegment[] {
  if (!text.trim()) return [];
  const lines = getBodyLines(text);
  const segments: Array<{ kind: QuestionBodySegment["kind"]; start: number; end: number }> = [];

  for (const line of lines) {
    const previous = segments.at(-1);
    const rawKind = line.text.trim() ? classifyBodyLine(line.text) : previous?.kind ?? "body";
    const kind =
      rawKind === "body" && (previous?.kind === "view" || previous?.kind === "condition")
        ? previous.kind
        : rawKind;
    if (previous && previous.kind === kind) {
      previous.end = line.rawEnd;
    } else {
      segments.push({ kind, start: line.start, end: line.rawEnd });
    }
  }

  return segments
    .map((segment) => {
      const rawText = text.slice(segment.start, segment.end);
      const leading = rawText.match(/^\s*/)?.[0].length ?? 0;
      const trailing = rawText.match(/\s*$/)?.[0].length ?? 0;
      const start = segment.start + leading;
      const end = Math.max(start, segment.end - trailing);
      return {
        kind: segment.kind,
        text: text.slice(start, end),
        start: absoluteStart + start,
        end: absoluteStart + end,
      };
    })
    .filter((segment) => segment.text.trim());
}

function parsedBodySegments(block: QuestionBlock): QuestionBodySegment[] {
  let previousConditionLabel: string | undefined;
  return (block.bodySegments ?? []).map((segment: ParsedQuestionBodySegment) => {
    const rawText = segment.text;
    const label = segment.kind === "condition" ? segment.label : undefined;
    const leadingWhitespace = rawText.length - rawText.trimStart().length;
    const text = label && rawText.trimStart().startsWith(label)
      ? rawText.slice(leadingWhitespace + label.length).trimStart()
      : rawText;
    const repeatedLabel = Boolean(label && label === previousConditionLabel);
    if (label && !repeatedLabel) previousConditionLabel = label;
    else if (segment.kind !== "condition" && segment.kind !== "body") previousConditionLabel = undefined;
    return {
      kind: segment.kind,
      text,
      start: segment.start,
      end: segment.end,
      label: repeatedLabel ? undefined : label,
    };
  });
}

export function questionBodySegmentsForBlock(block: QuestionBlock): QuestionBodySegment[] {
  return block.bodySegments?.length
    ? parsedBodySegments(block)
    : splitQuestionBodySegments(block.body, block.bodyStart);
}

export function clipTextAnnotations(
  annotations: TextRangeAnnotation[],
  start: number,
  end: number,
): TextRangeAnnotation[] {
  return annotations
    .filter((ann) => ann.end > start && ann.start < end)
    .map((ann) => ({
      ...ann,
      start: Math.max(ann.start, start) - start,
      end: Math.min(ann.end, end) - start,
    }));
}

export function StructuredTextSegment({
  text,
  start,
  annotations,
  figures = [],
  className,
  onWikiLinkClick,
  existingTargets,
  searchQuery,
  suspiciousSegments = [],
  conceptContext,
}: {
  text: string;
  start: number;
  annotations: TextRangeAnnotation[];
  figures?: SheetFigureItem[];
  className?: string;
  onWikiLinkClick: (target: string) => void;
  existingTargets: Set<string>;
  searchQuery?: string;
  suspiciousSegments?: SuspiciousTextSegment[];
  conceptContext?: ConceptLinkResolveContext;
}) {
  const conceptRuntime = useConceptLinkRuntime();
  // Split warning ranges without cutting a formula or changing annotation coordinates.
  const mathRanges = splitMathText(text).reduce<{ ranges: Array<{ start: number; end: number }>; cursor: number }>(
    (state, segment) => {
      const length = segment.type === "text" ? segment.value.length : segment.raw.length;
      const range = { start: state.cursor, end: state.cursor + length };
      return {
        cursor: range.end,
        ranges: segment.type === "text" ? state.ranges : [...state.ranges, range],
      };
    },
    { ranges: [], cursor: 0 },
  ).ranges;
  const boundaries = [...new Set([0, text.length, ...suspiciousSegments.flatMap(segment =>
    [segment.start - start, segment.end - start].filter(offset => offset > 0 && offset < text.length
      && !mathRanges.some(range => offset > range.start && offset < range.end)),
  )])].sort((a, b) => a - b);
  if (boundaries.length > 2) return <span className={className}>{boundaries.slice(0, -1).map((offset, index) => {
    const end = boundaries[index + 1];
    return <StructuredTextSegment key={offset} text={text.slice(offset, end)} start={start + offset}
      annotations={clipTextAnnotations(annotations, offset, end)} figures={figures}
      onWikiLinkClick={onWikiLinkClick} existingTargets={existingTargets} searchQuery={searchQuery}
      suspiciousSegments={suspiciousSegments} conceptContext={conceptContext} />;
  })}</span>;
  const suspicious = suspiciousSegments.find((segment) => segment.end > start && segment.start < start + text.length);
  const mergedClassName = [className, suspicious ? "suspicious-text-segment" : ""].filter(Boolean).join(" ");
  const renderChunk = (chunk: string, offset: number) => {
    const chunkAnnotations = clipTextAnnotations(annotations, offset, offset + chunk.length);
    const nodes = chunkAnnotations.length > 0 ? renderAnnotatedText(chunk, chunkAnnotations) : [chunk];
    if (chunkAnnotations.length === 0) {
      const segments = splitMarkdownTableSegments(chunk);
      if (segments.some((segment) => typeof segment !== "string")) {
        return (
          <span>
            {segments.map((segment, index) => typeof segment === "string"
              ? <span key={`text-${index}`}>{renderMathInNodes(highlightSearchNodes(renderWikiLinksInNodes([segment], onWikiLinkClick, existingTargets, conceptRuntime, conceptContext), searchQuery))}</span>
              : <MarkdownTable key={`table-${index}`} table={segment} />)}
          </span>
        );
      }
    }
    return renderMathInNodes(highlightSearchNodes(
      renderWikiLinksInNodes(nodes, onWikiLinkClick, existingTargets, conceptRuntime, conceptContext),
      searchQuery,
    ));
  };

  if (/\[FIGURE(?::|\]|$)/i.test(text)) {
    return (
      <span className={mergedClassName} data-text-start={start} title={suspicious?.reason}>
        <InlineQuestionText text={text} figures={figures} renderText={renderChunk} />
      </span>
    );
  }

  const nodes = annotations.length > 0 ? renderAnnotatedText(text, annotations) : [text];

  if (annotations.length === 0) {
    const segments = splitMarkdownTableSegments(text);
    if (segments.some((segment) => typeof segment !== "string")) {
      return (
        <div className={mergedClassName} data-text-start={start} title={suspicious?.reason}>
          {segments.map((segment, index) =>
            typeof segment === "string" ? (
              <span key={`text-${index}`}>
                {renderMathInNodes(highlightSearchNodes(
                  renderWikiLinksInNodes([segment], onWikiLinkClick, existingTargets, conceptRuntime, conceptContext),
                  searchQuery,
                ))}
              </span>
            ) : (
              <MarkdownTable key={`table-${index}`} table={segment} />
            ),
          )}
        </div>
      );
    }
  }

  return (
    <span className={mergedClassName} data-text-start={start} title={suspicious?.reason}>
      {renderMathInNodes(highlightSearchNodes(
        renderWikiLinksInNodes(nodes, onWikiLinkClick, existingTargets, conceptRuntime, conceptContext),
        searchQuery,
      ))}
    </span>
  );
}

function MarkdownTable({ table }: { table: MarkdownTableSegment }) {
  const [head, ...body] = table.rows;
  return (
    <table className="question-markdown-table">
      <thead>
        <tr>
          {head.map((cell, index) => (
            <th key={`${cell}-${index}`}><MathText text={cell} /></th>
          ))}
        </tr>
      </thead>
      <tbody>
        {body.map((row, rowIndex) => (
          <tr key={rowIndex}>
            {row.map((cell, cellIndex) => (
              <td key={`${cell}-${cellIndex}`}><MathText text={cell} /></td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function highlightSearchNodes(nodes: ReactNode[], query?: string): ReactNode[] {
  const needle = query?.trim();
  if (!needle) return nodes;
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`(${escaped})`, "gi");

  return nodes.flatMap((node, nodeIndex) => {
    if (typeof node !== "string") return node;
    const parts = node.split(pattern);
    return parts.map((part, partIndex) =>
      part.toLowerCase() === needle.toLowerCase() ? (
        <mark key={`${nodeIndex}-${partIndex}`} className="question-search-mark">
          {part}
        </mark>
      ) : (
        part
      ),
    );
  });
}

function StructuredQuestionBlock({
  block,
  textAnnotations,
  figures,
  onWikiLinkClick,
  existingTargets,
  searchQuery,
  suspiciousSegments = [],
  questionIndex,
  onOpenQuestionTheater,
  questionMeta = [],
  answerKey = [],
  onToggleQuestionImportant,
  onQuestionDifficultyScoreChange,
  selectionMode = false,
  selectedQuestionNumbers = [],
  onToggleQuestionSelected,
  sourceEntry,
  presentation = "questions",
  revealedAnswerNumbers,
  onToggleAnswerReveal,
  onOpenQuestionSolution,
}: {
  block: QuestionTextBlock;
  textAnnotations: TextRangeAnnotation[];
  figures: SheetFigureItem[];
  onWikiLinkClick: (target: string) => void;
  existingTargets: Set<string>;
  searchQuery?: string;
  suspiciousSegments?: SuspiciousTextSegment[];
  questionIndex?: number;
  onOpenQuestionTheater?: (questionIndex: number) => void;
  questionMeta?: QuestionMeta[];
  answerKey?: SheetAnswerItem[];
  onToggleQuestionImportant?: (questionNumber: string) => void;
  onQuestionDifficultyScoreChange?: (questionNumber: string, score: number | undefined) => void;
  selectionMode?: boolean;
  selectedQuestionNumbers?: string[];
  onToggleQuestionSelected?: (questionNumber: string) => void;
  sourceEntry?: WrongAnswerEntry;
  presentation?: "questions" | "exam";
  revealedAnswerNumbers?: Set<string>;
  onToggleAnswerReveal?: (questionNumber: string) => void;
  onOpenQuestionSolution?: (questionNumber: string) => void;
}) {
  if (block.kind === "passage" || block.kind === "paragraph") {
    return (
      <section className={`question-text-block question-text-block--${block.kind}`}>
        <StructuredTextSegment
          text={block.text}
          start={block.start}
          annotations={clipTextAnnotations(textAnnotations, block.start, block.end)}
          figures={figures}
          onWikiLinkClick={onWikiLinkClick}
          existingTargets={existingTargets}
          searchQuery={searchQuery}
          suspiciousSegments={suspiciousSegments}
        />
      </section>
    );
  }

  const tokenReferences = readFigureTokenReferences([block.body, ...block.choices.map((choice) => choice.text)]);
  const placedFigureIds = new Set(tokenReferences.map(({ id }) => id).filter(Boolean));
  const tokenWarning = figureTokenWarning(unresolvedFigureTokens(tokenReferences.map(({ raw }) => raw), figures));
  const matchedFigures = figures.filter((figure) => figureMatchesQuestion(figure, block) && !placedFigureIds.has(figure.id));
  const bodySegments = questionBodySegmentsForBlock(block);
  const meta = questionMeta.find((item) => {
    const normalized = normalizeNumberLabel(item.questionNumber);
    return normalized === String(block.displayNumber) || normalized === normalizeNumberLabel(block.numberLabel);
  });
  const isImportant = Boolean(meta?.important);
  const questionNumber = String(block.displayNumber);
  const isSelected = selectedQuestionNumbers.includes(questionNumber);
  const difficultyScore = resolveQuestionDifficultyScore(questionMeta, answerKey, block);
  const answer = answerKey.find((item) =>
    normalizeNumberLabel(item.questionNumber) === normalizeNumberLabel(questionNumber)
    || normalizeNumberLabel(item.questionNumber) === normalizeNumberLabel(block.numberLabel),
  );
  const answerAvailable = Boolean(answer?.answer.trim());
  const answerRevealed = Boolean(revealedAnswerNumbers?.has(normalizeNumberLabel(questionNumber)));
  const answerPopoverId = `exam-answer-${block.start}`;

  const questionHeading = (
    <div className="question-number">
      {selectionMode && (
        <label className="question-select-check">
          <input
            type="checkbox"
            checked={isSelected}
            onChange={() => onToggleQuestionSelected?.(questionNumber)}
          />
          선택
        </label>
      )}
      <span className="question-number-main" data-number={block.displayNumber}>{block.displayNumber}</span>
      {normalizeNumberLabel(block.numberLabel) !== String(block.displayNumber) && (
        <small>원문 {block.numberLabel}</small>
      )}
    </div>
  );

  return (
    <section
      id={`sheet-question-${block.start}`}
      className={`question-text-block question-text-block--question question-text-block--${presentation}`}
    >
      {presentation === "questions" ? (
        <header className="question-card-header">
          {questionHeading}
          {onToggleQuestionImportant && (
            <button
              type="button"
              className={`question-important-btn ${isImportant ? "active" : ""}`}
              aria-label={`${questionNumber}번 문제 중요 표시${isImportant ? " 해제" : ""}`}
              aria-pressed={isImportant}
              onClick={() => onToggleQuestionImportant(questionNumber)}
            >
              <Star size={14} fill={isImportant ? "currentColor" : "none"} aria-hidden="true" /> 중요
            </button>
          )}
          <QuestionDifficultyEditor
            questionNumber={questionNumber}
            difficultyScore={difficultyScore}
            onChange={onQuestionDifficultyScoreChange}
          />
          {onOpenQuestionTheater && typeof questionIndex === "number" && (
            <button
              type="button"
              className="question-theater-open"
              onClick={() => onOpenQuestionTheater(questionIndex)}
              aria-label={`문제 ${block.displayNumber} 크게 보기`}
            >
              <Maximize2 size={16} aria-hidden="true" />
            </button>
          )}
        </header>
      ) : questionHeading}
      <QuestionBodySegments
        segments={bodySegments}
        textAnnotations={textAnnotations}
        figures={figures}
        onWikiLinkClick={onWikiLinkClick}
        existingTargets={existingTargets}
        searchQuery={searchQuery}
        suspiciousSegments={suspiciousSegments}
        conceptContext={sourceEntry ? { sourceEntry } : undefined}
      />
      {block.choices.length > 0 && (
        <ol className="question-choices">
          {block.choices.map((choice) => (
            <li key={`${choice.start}-${choice.end}`} className="question-choice">
              <span className="question-choice-marker" aria-hidden="true">
                {choice.marker}
              </span>
              <StructuredTextSegment
                text={choice.text}
                start={choice.start}
                annotations={clipTextAnnotations(textAnnotations, choice.start, choice.end)}
                figures={figures}
                onWikiLinkClick={onWikiLinkClick}
                existingTargets={existingTargets}
                searchQuery={searchQuery}
                suspiciousSegments={suspiciousSegments}
                conceptContext={sourceEntry ? { sourceEntry } : undefined}
              />
            </li>
          ))}
        </ol>
      )}
      {matchedFigures.length > 0 && <FigureList figures={matchedFigures} />}
      {tokenWarning && <p className="structured-problem-sheet-warning" role="note">{tokenWarning}</p>}
      {presentation === "exam" && onToggleAnswerReveal && (
        <div className="exam-question-answer">
          <button
            type="button"
            className="exam-answer-trigger"
            disabled={!answerAvailable}
            title={answerAvailable ? "이 문항의 정답 보기" : "연결된 정답이 없습니다."}
            aria-label={`${questionNumber}번 정답 ${answerRevealed ? "숨기기" : "보기"}`}
            aria-expanded={answerAvailable ? answerRevealed : undefined}
            aria-controls={answerAvailable ? answerPopoverId : undefined}
            onClick={() => onToggleAnswerReveal(questionNumber)}
          >
            답
          </button>
          {answerRevealed && answer && (
            <div
              id={answerPopoverId}
              className="exam-answer-popover"
              role="status"
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  onToggleAnswerReveal(questionNumber);
                }
              }}
            >
              <strong>정답</strong>
              <MathText text={answer.answer} />
              {onOpenQuestionSolution && (
                <button type="button" className="exam-answer-solution-link" onClick={() => onOpenQuestionSolution(questionNumber)}>
                  해설 보기
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export function QuestionBodySegments({
  segments,
  textAnnotations,
  figures = [],
  onWikiLinkClick,
  existingTargets,
  searchQuery,
  suspiciousSegments = [],
  conceptContext,
}: {
  segments: QuestionBodySegment[];
  textAnnotations: TextRangeAnnotation[];
  figures?: SheetFigureItem[];
  onWikiLinkClick: (target: string) => void;
  existingTargets: Set<string>;
  searchQuery?: string;
  suspiciousSegments?: SuspiciousTextSegment[];
  conceptContext?: ConceptLinkResolveContext;
}) {
  if (!segments.length) return null;
  return (
    <div className="question-body">
      {segments.map((segment) => (
        <section
          key={`${segment.kind}-${segment.start}-${segment.end}`}
          className={`question-body-segment question-body-segment--${segment.kind}`}
        >
          {segment.kind !== "body" && (
            <div className="question-body-segment-title">
              <span />
              <strong>{segment.kind === "view" ? "<보기>" : segment.label || "조건"}</strong>
              <span />
            </div>
          )}
          <StructuredTextSegment
            text={segment.text}
            start={segment.start}
            annotations={clipTextAnnotations(textAnnotations, segment.start, segment.end)}
            figures={figures}
            onWikiLinkClick={onWikiLinkClick}
            existingTargets={existingTargets}
            searchQuery={searchQuery}
            suspiciousSegments={suspiciousSegments}
            conceptContext={conceptContext}
          />
        </section>
      ))}
    </div>
  );
}

function QuestionDifficultyEditor({
  questionNumber,
  difficultyScore,
  onChange,
}: {
  questionNumber: string;
  difficultyScore?: number;
  onChange?: (questionNumber: string, score: number | undefined) => void;
}) {
  const [editingScore, setEditingScore] = useState(false);
  const [draftScore, setDraftScore] = useState(`${difficultyScore ?? ""}`);

  return (
    <>
      <div className="question-difficulty-tools">
        {difficultyScore && (
          <span
            className={`difficulty-score-pill difficulty-score-pill--${difficultyScoreBand(difficultyScore)}`}
          >
            {difficultyScoreLabel(difficultyScore)}
          </span>
        )}
        {onChange && (
          <button
            type="button"
            className="question-score-edit-btn"
            onClick={() => {
              setDraftScore(`${difficultyScore ?? ""}`);
              setEditingScore((value) => !value);
            }}
          >
            난이도 수정
          </button>
        )}
      </div>
      {editingScore && onChange && (
        <div className="question-score-editor">
          <input
            type="range"
            min={1}
            max={100}
            value={normalizeDifficultyScore(draftScore) ?? difficultyScore ?? 50}
            onChange={(event) => setDraftScore(event.target.value)}
            aria-label={`${questionNumber}번 난이도 점수`}
          />
          <input
            type="number"
            min={1}
            max={100}
            value={draftScore}
            onChange={(event) => setDraftScore(event.target.value)}
            placeholder="1~100"
          />
          <Button
            type="button"
            size="compact"
            onClick={() => {
              onChange(questionNumber, normalizeDifficultyScore(draftScore));
              setEditingScore(false);
            }}
          >
            저장
          </Button>
          <Button
            type="button"
            size="compact"
            onClick={() => {
              onChange(questionNumber, undefined);
              setDraftScore("");
              setEditingScore(false);
            }}
          >
            자동
          </Button>
        </div>
      )}
    </>
  );
}

function normalizeNumberLabel(label: string): string {
  return label.replace(/^#/, "").replace(/^0+/, "") || label;
}

export function figureMatchesQuestion(figure: SheetFigureItem, block: QuestionBlock): boolean {
  const normalized = normalizeNumberLabel(figure.questionNumber);
  return normalized === String(block.displayNumber) || normalized === normalizeNumberLabel(block.numberLabel);
}

export function FigureList({ figures }: { figures: SheetFigureItem[] }) {
  return (
    <div className="sheet-figure-list">
      {figures.map((figure) => (
        <figure key={figure.id} className="sheet-figure-card">
          <figcaption>
            <strong>{figure.title || "GPT 정리 도표"}</strong>
            <span>{figure.source === "original" ? "원본 첨부" : "GPT 정리 이미지"}</span>
            {figure.needsReview && <small className="answer-review-badge">검토 필요</small>}
          </figcaption>
          {figure.caption && <p>{figure.caption}</p>}
          {figure.image ? (
            <ImageGallery filenames={[figure.image]} variant="fill" />
          ) : (
            <div className="image-fill-error">연결된 이미지가 없습니다</div>
          )}
        </figure>
      ))}
    </div>
  );
}

export function shouldShowSourceNumber(block: QuestionBlock): boolean {
  return normalizeNumberLabel(block.numberLabel) !== String(block.displayNumber);
}

export function StructuredQuestionText({
  question,
  textAnnotations,
  sheetLayout,
  figures,
  onWikiLinkClick,
  existingTargets,
  searchQuery,
  suspiciousSegments = [],
  onOpenQuestionTheater,
  questionMeta = [],
  answerKey = [],
  onToggleQuestionImportant,
  onQuestionDifficultyScoreChange,
  selectionMode = false,
  selectedQuestionNumbers = [],
  onToggleQuestionSelected,
  sourceEntry,
  presentation = "questions",
  revealedAnswerNumbers,
  onToggleAnswerReveal,
  onOpenQuestionSolution,
}: {
  question: string;
  textAnnotations: TextRangeAnnotation[];
  sheetLayout: "single" | "columns";
  figures: SheetFigureItem[];
  onWikiLinkClick: (target: string) => void;
  existingTargets: Set<string>;
  searchQuery?: string;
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
  presentation?: "questions" | "exam";
  revealedAnswerNumbers?: Set<string>;
  onToggleAnswerReveal?: (questionNumber: string) => void;
  onOpenQuestionSolution?: (questionNumber: string) => void;
}) {
  const blocks = useMemo(() => parseQuestionText(question), [question]);
  const questionIndexes = useMemo(() => {
    const indexes = new Map<number, number>();
    let index = 0;
    for (const block of blocks) {
      if (block.kind === "question") {
        indexes.set(block.start, index);
        index += 1;
      }
    }
    return indexes;
  }, [blocks]);
  const className = `structured-question-text structured-question-text--${sheetLayout}`;

  return (
    <div className={className}>
      {blocks.map((block) => (
          <StructuredQuestionBlock
            key={`${block.kind}-${block.start}-${block.end}`}
            block={block}
            questionIndex={block.kind === "question" ? questionIndexes.get(block.start) : undefined}
            textAnnotations={textAnnotations}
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
      ))}
    </div>
  );
}
