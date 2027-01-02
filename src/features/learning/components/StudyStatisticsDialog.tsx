import { loadExamCorrections } from "../../../services/api/examCorrections";
import { applyExamCorrectionsToSessions } from "../../exam/services/examCorrections";
import { useEffect, useMemo, useState } from "react";
import { getStorageBackend } from "../../../services/storageBackend";
import { loadExamSessions } from "../../../services/api/examStorage";
import Dialog from "../../../shared/ui/Dialog";
import { Button } from "../../../shared/ui/Button";
import type { ExamSession, ReviewSession } from "../../../types";
import { buildStudyStatistics } from "../utils/studyStatistics";
import "./StudyStatisticsDialog.css";

export default function StudyStatisticsDialog({ onClose }: { onClose(): void }) {
  const [period, setPeriod] = useState(7);
  const [request, setRequest] = useState(0);
  const [state, setState] = useState<{ data?: [ExamSession[], ReviewSession[]]; error?: string }>({});
  useEffect(() => {
    let active = true;
    const backend = getStorageBackend();
    void Promise.all([loadExamSessions(), backend.loadReviewSessions?.() ?? Promise.resolve([]), loadExamCorrections()])
      .then(([exams, reviews, corrections]) => {
        if (active) setState({ data: [applyExamCorrectionsToSessions(exams, corrections), reviews] });
      })
      .catch(error => { if (active) setState({ error: String(error) }); });
    return () => { active = false; };
  }, [request]);
  const stats = useMemo(() => state.data ? buildStudyStatistics(...state.data, period) : null, [state.data, period]);
  const rate = (correct: number, total: number) => total ? `${Math.round(correct * 100 / total)}%` : "—";
  return <Dialog open onClose={onClose} title="학습 통계" size="lg">
    <div className="study-statistics">
      <label>기간 <select value={period} onChange={event => setPeriod(Number(event.target.value))}><option value={7}>최근 7일</option><option value={30}>최근 30일</option></select></label>
      {state.error && <p role="alert">{state.error} <Button onClick={() => { setState({}); setRequest(value => value + 1); }}>다시 불러오기</Button></p>}
      {!state.error && !stats && <p role="status">학습 기록을 불러오는 중…</p>}
      {stats && <>
        <dl className="study-statistics-totals">
          <div><dt>제출한 시험</dt><dd>{stats.submittedExams}회</dd></div>
          <div><dt>채점 문항 정답률</dt><dd>{rate(stats.correct, stats.graded)}</dd></div>
          <div><dt>복습 완료</dt><dd>{stats.completedReviews}회</dd></div>
        </dl>
        <h3>날짜별 학습량</h3>
        <table><thead><tr><th scope="col">날짜</th><th scope="col">시험 응답</th><th scope="col">복습 평가</th></tr></thead>
          <tbody>{[...stats.activity].reverse().map(day => <tr key={day.day}><th scope="row">{day.day}</th><td>{day.examAnswers}</td><td>{day.reviewRatings}</td></tr>)}</tbody>
        </table>
        <h3>과목별 성과</h3>
        {stats.subjects.length ? <table><thead><tr><th scope="col">과목</th><th scope="col">채점 문항</th><th scope="col">정답률</th></tr></thead>
          <tbody>{stats.subjects.map(item => <tr key={item.subject}><th scope="row">{item.subject}</th><td>{item.graded}</td><td>{rate(item.correct, item.graded)}</td></tr>)}</tbody>
        </table> : <p>선택한 기간에 채점된 문항이 없습니다.</p>}
        {stats.units.length > 0 && <><h3>오답이 많은 단원</h3><ul>{stats.units.map(unit => <li key={unit.label}>{unit.label} · 오답 {unit.wrong}/{unit.graded}</li>)}</ul></>}
        {stats.repeatedMistakes.length > 0 && <><h3>두 번 이상 틀린 시험 문항</h3><ul>{stats.repeatedMistakes.map(item => <li key={item.key}>{item.title} {item.number}번 · {item.wrong}회</li>)}</ul></>}
      </>}
    </div>
  </Dialog>;
}
