import type { EntryFormData, MistakeCauseType, ReviewStrategy } from "../../../types";
import {
  MISTAKE_CAUSE_OPTIONS,
  PRACTICE_MODE_LABELS,
  mistakeCauseLabel,
  recommendedStrategyForCause,
} from "../../../utils/mistakeAnalysis";

import type { Dispatch, SetStateAction } from "react";

export default function EntryMistakeAnalysisEditor({
  analysis,
  setForm,
}: {
  analysis: EntryFormData["mistakeAnalysis"];
  setForm: Dispatch<SetStateAction<EntryFormData>>;
}) {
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
            analysis.practiceMode ?? (primaryCause ? recommendedStrategyForCause(primaryCause) : undefined),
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

  return (
    <div className="mistake-analysis-editor">
      <div className="explanation-parts-header">
        <h3 className="form-section-title">오답 원인</h3>
      </div>
      <p className="form-hint">왜 틀렸는지를 구조화해 두면 약점 분석과 복습 방식 추천에 사용됩니다.</p>
      <div className="mistake-cause-chips" aria-label="오답 원인 선택">
        {MISTAKE_CAUSE_OPTIONS.map((option) => {
          const active = (analysis?.causes ?? []).some((cause) => cause.type === option.type);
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
      {(analysis?.causes ?? []).length > 0 && (
        <>
          <div className="form-row form-row--2">
            <div className="form-field">
              <label htmlFor="primaryCause">대표 원인</label>
              <select
                id="primaryCause"
                value={analysis?.primaryCause ?? ""}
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
                {(analysis?.causes ?? []).map((cause) => (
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
                value={analysis?.practiceMode ?? ""}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    mistakeAnalysis: {
                      ...(current.mistakeAnalysis ?? { causes: [] }),
                      practiceMode: event.target.value ? (event.target.value as ReviewStrategy) : undefined,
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
            {(analysis?.causes ?? []).map((cause) => (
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
                  onChange={(event) => updateMistakeCause(cause.type, { note: event.target.value })}
                  placeholder="원인 메모"
                />
              </div>
            ))}
          </div>
          <div className="form-field full">
            <label htmlFor="preventionNote">다음에 피할 방법</label>
            <textarea
              id="preventionNote"
              value={analysis?.preventionNote ?? ""}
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
  );
}
