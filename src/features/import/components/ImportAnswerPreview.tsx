import type { SheetAnswerItem } from "../../../types";
import { Button } from "../../../shared/ui/Button";

function answerDifficultyLabel(value: SheetAnswerItem["difficulty"]) {
  if (value === "high") return "상";
  if (value === "medium") return "중";
  if (value === "low") return "하";
  return "자동";
}

interface ImportAnswerPreviewProps {
  answerKey: SheetAnswerItem[];
  importDetailOpen: boolean;
  updateAnswer(id: string, patch: Partial<SheetAnswerItem>): void;
  removeAnswer(id: string): void;
}

export default function ImportAnswerPreview({ answerKey, importDetailOpen, updateAnswer, removeAnswer }: ImportAnswerPreviewProps) {
  return (
    <div className="import-answer-preview">
      <h4>답안지 미리보기</h4>
      <div className="import-answer-table">
        {answerKey.map((item) => (
          <div key={item.id} className="import-answer-row import-answer-row--editable">
            <input
              aria-label={`${item.questionNumber || "답안"} 문항 번호`}
              value={item.questionNumber}
              onChange={(event) => updateAnswer(item.id, { questionNumber: event.target.value })}
            />
            <input
              aria-label={`${item.questionNumber || "답안"} 정답`}
              value={item.answer}
              onChange={(event) => updateAnswer(item.id, { answer: event.target.value })}
            />
            <span className="import-answer-value">{item.answer || "정답 없음"}</span>
            {item.needsReview && <small className="answer-review-badge">검토 필요</small>}
            <select
              aria-label={`${item.questionNumber || "답안"} 난이도`}
              value={item.difficulty ?? ""}
              onChange={(event) =>
                updateAnswer(item.id, {
                  difficulty: event.target.value
                    ? (event.target.value as SheetAnswerItem["difficulty"])
                    : undefined,
                })
              }
            >
              <option value="">{answerDifficultyLabel(undefined)}</option>
              <option value="low">하</option>
              <option value="medium">중</option>
              <option value="high">상</option>
            </select>
            <textarea
              aria-label={`${item.questionNumber || "답안"} 풀이`}
              value={item.explanation}
              onChange={(event) => updateAnswer(item.id, { explanation: event.target.value })}
            />
            <details className="import-answer-details" open={importDetailOpen}>
              <summary>상세 편집</summary>
            <textarea
              aria-label={`${item.questionNumber || "답안"} 풀이 전략`}
              value={item.strategy ?? ""}
              onChange={(event) => updateAnswer(item.id, { strategy: event.target.value })}
              placeholder="풀이 전략"
            />
            <textarea
              aria-label={`${item.questionNumber || "답안"} 풀이 단계`}
              value={(item.steps ?? []).join("\n")}
              onChange={(event) =>
                updateAnswer(item.id, {
                  steps: event.target.value
                    .split(/\r?\n/)
                    .map((step) => step.trim())
                    .filter(Boolean),
                })
              }
              placeholder="한 줄에 한 단계"
            />
            <textarea
              aria-label={`${item.questionNumber || "답안"} 보기별 판단`}
              value={(item.choiceJudgements ?? [])
                .map((judgement) => [judgement.marker, judgement.text].filter(Boolean).join(": "))
                .join("\n")}
              onChange={(event) =>
                updateAnswer(item.id, {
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
              placeholder="①: 조건 불만족"
            />
            <textarea
              aria-label={`${item.questionNumber || "답안"} 오답 포인트`}
              value={item.wrongPoint ?? ""}
              onChange={(event) => updateAnswer(item.id, { wrongPoint: event.target.value })}
              placeholder="오답 포인트"
            />
            <textarea
              aria-label={`${item.questionNumber || "답안"} 복습 포인트`}
              value={item.reviewPoint ?? ""}
              onChange={(event) => updateAnswer(item.id, { reviewPoint: event.target.value })}
              placeholder="복습 포인트"
            />
            <textarea
              aria-label={`${item.questionNumber || "답안"} 문제별 메모`}
              value={item.notes ?? ""}
              onChange={(event) => updateAnswer(item.id, { notes: event.target.value })}
              placeholder="문제별 메모"
            />
            </details>
            <Button variant="danger" size="compact" onClick={() => removeAnswer(item.id)}>
              삭제
            </Button>
          </div>
        ))}
      </div>
    </div>
  );
}
