import "./ImportWorkspaceView.css";
import { importSourcePreview } from "../../import/services/importSourcePreview";
import { resolveAssessmentConflict } from "../services/resolveAssessmentConflict";
import { X } from "lucide-react";
import { IconButton } from "../../../shared/ui/IconButton";
import { Button } from "../../../shared/ui/Button";
import { updateWorkspaceAssessment } from "../../import/vision/updateWorkspaceAssessment";
import AssessmentCard from "../../import/vision/AssessmentCard";
import { normalizeQuestionNumber } from "../../../utils/questionNumber";
import { confirmAssessmentAnswer, needsAssessmentConfirmation } from "../../../utils/studyAssessment";
import { VisionImportBridge } from "../../import/vision/VisionImportBridge";
import FigureReviewCard from "../../figures/components/FigureReviewCard";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import HotspotLinkEditor from "../../solutions/HotspotLinkEditor";
import { entrySolutionQuestions } from "../../solutions/solutionModel";
import { questionDraftToEntryData } from "../model/importWorkspace";
import type { EntryFormData, QuestionContentSegment, SheetAnswerItem } from "../../../types";
import { getEditableContentSegments, hasAmbiguousLegacySourceText, updateDraftContentSegment } from "../model/importWorkspace";
import type { ImportQuestionDraft, ImportWorkspace } from "../model/importWorkspace";
import { commitImportWorkspace } from "../services/commitImportWorkspace";
import { moveQuestion } from "../services/reorderQuestions";
import { renameQuestionNumber } from "../services/renameQuestionNumber";
import { validateImportWorkspace } from "../services/validateImportWorkspace";
import { clearImportWorkspaceDraft, loadImportWorkspaceDraft, saveImportWorkspaceDraft, useImportWorkspaceAutosave } from "../hooks/useImportWorkspaceAutosave";
import { useImportWorkspaceHistory } from "../hooks/useImportWorkspaceHistory";
import Dialog from "../../../shared/ui/Dialog";
import WorkspaceQuestionPreview from "./WorkspaceQuestionPreview";
import ImportSourcePreview from "../../import/components/ImportSourcePreview";
import WorkspaceReviewNotice from "./WorkspaceReviewNotice";
import MathText from "../../../components/MathText";
import type { TransientWriteRegistration } from "../../../hooks/useAppWriteRegistrations";

interface Props {
  initialWorkspace: ImportWorkspace;
  visionOriginalFiles?: File[];
  resolvePageUrl?(filename: string, session?: ImportWorkspace["assetSession"]): Promise<string>;
  onSave: (entries: Partial<EntryFormData>[], assetSession?: ImportWorkspace["assetSession"], plannedIds?: string[]) => Promise<string[] | void> | void;
  onClose: () => void;
  registerDraftFlush: (registration: TransientWriteRegistration) => void;
  validateRecoveryAssets?: (workspace: ImportWorkspace) => Promise<{ valid: boolean; message?: string }>;
  discardWorkspaceAssets?: (workspace: ImportWorkspace) => Promise<void>;
}

function segmentLabel(segment: QuestionContentSegment): string {
  if (segment.type === "text") return "본문";
  if (segment.type === "condition") return segment.label ? `조건 · ${segment.label}` : "조건";
  if (segment.type === "equation") return "수식";
  if (segment.type === "figure") return `그림 · ${segment.figureId}`;
  return "표";
}

function segmentValue(segment: QuestionContentSegment): string {
  if (segment.type === "text" || segment.type === "condition") return segment.text;
  if (segment.type === "equation") return segment.latex;
  return "";
}

export default function ImportWorkspaceView({ initialWorkspace, visionOriginalFiles, resolvePageUrl, onSave, onClose, registerDraftFlush, validateRecoveryAssets, discardWorkspaceAssets }: Props) {
  const { workspace, setWorkspace, replaceWorkspace, undo, redo, canUndo, canRedo } = useImportWorkspaceHistory(initialWorkspace);
  const [selectedGroupId, setSelectedGroupId] = useState(initialWorkspace.groups[0]?.id ?? "");
  const [selectedQuestionId, setSelectedQuestionId] = useState(initialWorkspace.groups[0]?.questions[0]?.id ?? "");
  const [filter, setFilter] = useState<"all" | "review">("all");
  const [hotspotEditorOpen, setHotspotEditorOpen] = useState(false);
  const recoveryPendingRef = useRef(true);
  const actionBusyRef = useRef(false);
  const mountedRef = useRef(true);
  const recoveryGenerationRef = useRef(0);
  const recoverDraftRef = useRef<() => Promise<void>>(() => Promise.resolve());
  const [recoveryChecking, setRecoveryChecking] = useState(true);
  const [commitUncertain, setCommitUncertain] = useState(Boolean(initialWorkspace.commitAttempt));
  const [busy, setBusy] = useState(false);
  const [recoveryAvailable, setRecoveryAvailable] = useState(false);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [closePromptOpen, setClosePromptOpen] = useState(false);
  const [closeBusy, setCloseBusy] = useState(false);
  const [closeError, setCloseError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [draftSaveState, setDraftSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [draftSaveError, setDraftSaveError] = useState<string | null>(null);
  const [committedAwaitingDraftCleanup, setCommittedAwaitingDraftCleanup] = useState(false);
  const committedAwaitingDraftCleanupRef = useRef(false);
  const [maintenanceBlocked, setMaintenanceBlocked] = useState(false);
  const workspaceRef = useRef(workspace);
  const maintenanceBlockedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      recoveryGenerationRef.current += 1;
    };
  }, []);
  const selectedGroup = workspace.groups.find((group) => group.id === selectedGroupId);
  const questions = selectedGroup?.questions ?? [];
  const selectedQuestion = questions.find((question) => question.id === selectedQuestionId);
  const selectedQuestionIndex = questions.findIndex((question) => question.id === selectedQuestionId);
  const warnings = useMemo(() => validateImportWorkspace(workspace), [workspace]);
  const needsReview = (question: ImportQuestionDraft) => question.status !== "ready" || warnings.some(issue => issue.questionId === question.id);
  const hasBlockingErrors = warnings.some(issue => issue.severity === "error");
  const visibleQuestions = filter === "review" ? questions.filter(needsReview) : questions;
  const memoryOnlyWithAssets = workspace.assetSession?.mode === "memory-only" && workspace.assetSession.assets.length > 0;
  const loadPageUrl = useCallback((filename: string) => { if (!resolvePageUrl) return Promise.reject(new Error("원본 이미지 미리보기를 사용할 수 없습니다.")); return resolvePageUrl(filename, workspace.assetSession); }, [resolvePageUrl, workspace.assetSession]);
  const editLocked = busy || maintenanceBlocked || recoveryBusy || recoveryAvailable || recoveryChecking || Boolean(workspace.commitAttempt);
  const selectedMeta = selectedGroup?.entryMetadata?.questionMeta?.filter(meta => normalizeQuestionNumber(meta.questionNumber) === normalizeQuestionNumber(selectedQuestion?.displayQuestionNumber ?? ""));
  const sourceQuestion = selectedQuestion ? {
    questionNumber: selectedQuestion.displayQuestionNumber,
    source: selectedQuestion.source,
    figureIds: selectedQuestion.figureIds ?? [],
  } : undefined;
  const sourceDraft = {
    structuredQuestions: questions.map(item => ({ questionNumber: item.displayQuestionNumber })),
    questionSourceCrops: selectedGroup?.entryMetadata?.questionSourceCrops,
    sourcePageImages: selectedQuestion?.sourcePageAssets,
    questionImages: selectedQuestion?.questionImageAssets,
    figures: selectedQuestion?.figures,
  };
  const source = sourceQuestion && resolvePageUrl ? importSourcePreview(sourceQuestion, sourceDraft) : undefined;
  const selectedIssues = warnings.filter(warning => warning.questionId === selectedQuestionId);
  const selectedContentSegments = selectedQuestion ? getEditableContentSegments(selectedQuestion) : [];

  useLayoutEffect(() => { workspaceRef.current = workspace; }, [workspace]);
  const persistDraft = useCallback(async (snapshot: ImportWorkspace) => {
    setDraftSaveState("saving");
    setDraftSaveError(null);
    try {
      await saveImportWorkspaceDraft(snapshot);
      setDraftSaveState("saved");
    } catch (error) {
      const message = error instanceof Error ? error.message : "초안을 저장하지 못했습니다.";
      setDraftSaveState("error");
      setDraftSaveError(message);
      throw new Error(message, { cause: error });
    }
  }, []);
  const updateMaintenanceBlocked = useCallback((blocked: boolean) => {
    maintenanceBlockedRef.current = blocked;
    setMaintenanceBlocked(blocked);
  }, []);
  const rejectMaintenanceMutation = () => {
    if (!maintenanceBlockedRef.current && !workspaceRef.current.commitAttempt && !actionBusyRef.current && !recoveryPendingRef.current) return false;
    setSaveError(workspaceRef.current.commitAttempt ? "확정 저장 기록이 남아 있습니다. 저장 결과 확인 또는 초안 정리만 실행할 수 있습니다." : recoveryPendingRef.current ? "기존 초안을 확인한 뒤 현재 자료를 편집할 수 있습니다." : "진행 중인 저장·백업·복원이 끝난 뒤 다시 시도해 주세요.");
    return true;
  };
  const cancelAutosaveAndDrain = useImportWorkspaceAutosave(workspace, !busy && !recoveryAvailable && !recoveryChecking && !closePromptOpen && !maintenanceBlocked && !workspace.commitAttempt && !committedAwaitingDraftCleanup, {
    onSaving: () => setDraftSaveState("saving"),
    onSaved: () => {
      setDraftSaveState("saved");
      setDraftSaveError(null);
    },
    onError: (error) => {
      setDraftSaveState("error");
      setDraftSaveError(error instanceof Error ? error.message : "초안을 저장하지 못했습니다.");
    },
  });
  useEffect(() => {
    registerDraftFlush({
      flush: async () => { await cancelAutosaveAndDrain(); if (!workspaceRef.current.commitAttempt && !recoveryPendingRef.current) await persistDraft(workspaceRef.current); },
      setMaintenanceBlocked: updateMaintenanceBlocked,
    });
    return () => registerDraftFlush(null);
  }, [cancelAutosaveAndDrain, persistDraft, registerDraftFlush, updateMaintenanceBlocked]);


  const retryDraftSave = async () => {
    if (rejectMaintenanceMutation()) return;
    actionBusyRef.current = true;
    setBusy(true);
    try {
      await cancelAutosaveAndDrain();
      await persistDraft(workspaceRef.current);
    } catch { /* persistDraft exposes the failure and retry in the workspace. */ }
    finally { actionBusyRef.current = false; setBusy(false); }
  };

  const requestClose = () => {
    if (busy || recoveryBusy || closeBusy || maintenanceBlockedRef.current || actionBusyRef.current) return;
    if (workspaceRef.current.commitAttempt) { onClose(); return; }
    setCloseError(null);
    setClosePromptOpen(true);
  };

  const preserveAndClose = async () => {
    if (memoryOnlyWithAssets || rejectMaintenanceMutation()) return;
    actionBusyRef.current = true;
    setCloseBusy(true);
    setCloseError(null);
    try {
      await cancelAutosaveAndDrain();
      await persistDraft(workspaceRef.current);
      setClosePromptOpen(false);
      onClose();
    } catch (error) {
      setCloseError(error instanceof Error ? error.message : "초안을 저장하지 못했습니다.");
    } finally {
      actionBusyRef.current = false;
      setCloseBusy(false);
    }
  };

  const discardAndClose = async () => {
    if (rejectMaintenanceMutation()) return;
    const generation = ++recoveryGenerationRef.current;
    const isCurrent = () => mountedRef.current && recoveryGenerationRef.current === generation;
    actionBusyRef.current = true;
    setCloseBusy(true);
    setCloseError(null);
    try {
      await cancelAutosaveAndDrain();
      if (!isCurrent()) return;
      await discardWorkspaceAssets?.(workspace);
      if (!isCurrent()) return;
      await clearImportWorkspaceDraft();
      if (!isCurrent()) return;
      setClosePromptOpen(false);
      onClose();
    } catch (error) {
      if (!isCurrent()) return;
      setCloseError(error instanceof Error ? error.message : "임시 이미지 자산을 폐기하지 못했습니다.");
    } finally {
      if (isCurrent()) {
        actionBusyRef.current = false;
        setCloseBusy(false);
      }
    }
  };

  const recoverDraft = async () => {
    if (maintenanceBlockedRef.current || actionBusyRef.current) return;
    const generation = ++recoveryGenerationRef.current;
    const isCurrent = () => mountedRef.current && recoveryGenerationRef.current === generation;
    actionBusyRef.current = true;
    setRecoveryBusy(true);
    setRecoveryError(null);
    try {
      const recovered = await loadImportWorkspaceDraft();
      if (!isCurrent()) return;
      if (!recovered) throw new Error("복구 초안을 읽지 못했습니다.");
      if (recovered.commitAttempt) {
        workspaceRef.current = recovered;
        replaceWorkspace(recovered);
        setSelectedGroupId(recovered.groups[0]?.id ?? "");
        setSelectedQuestionId(recovered.groups[0]?.questions[0]?.id ?? "");
        recoveryPendingRef.current = false;
        setRecoveryAvailable(false);
        await resolveCommit(recovered, isCurrent);
        return;
      }
      const validation = await validateRecoveryAssets?.(recovered);
      if (!isCurrent()) return;
      if (validation && !validation.valid) {
        setRecoveryError(validation.message ?? "복구 초안의 이미지 자산을 검증하지 못했습니다.");
        return;
      }
      const current = workspaceRef.current;
      const currentSession = current.assetSession;
      const recoveredSession = recovered.assetSession;
      if (currentSession?.mode === "tauri-staged" && currentSession.id !== recoveredSession?.id) {
        await discardWorkspaceAssets?.(current);
        if (!isCurrent()) return;
      }
      replaceWorkspace(recovered);
      setSelectedGroupId(recovered.groups[0]?.id ?? "");
      setSelectedQuestionId(recovered.groups[0]?.questions[0]?.id ?? "");
      recoveryPendingRef.current = false;
      setRecoveryAvailable(false);
    } catch (error) {
      if (!isCurrent()) return;
      setRecoveryError(error instanceof Error ? error.message : "복구 초안을 적용하지 못했습니다.");
    } finally {
      if (isCurrent()) {
        actionBusyRef.current = false;
        setRecoveryBusy(false);
      }
    }
  };

  const discardRecoveryDraft = async () => {
    if (maintenanceBlockedRef.current || actionBusyRef.current) return;
    const generation = ++recoveryGenerationRef.current;
    const isCurrent = () => mountedRef.current && recoveryGenerationRef.current === generation;
    actionBusyRef.current = true;
    setRecoveryBusy(true);
    try {
      const recovered = await loadImportWorkspaceDraft();
      if (!isCurrent()) return;
      if (recovered?.commitAttempt) {
        workspaceRef.current = recovered; replaceWorkspace(recovered); setSelectedGroupId(recovered.groups[0]?.id ?? ""); setSelectedQuestionId(recovered.groups[0]?.questions[0]?.id ?? ""); recoveryPendingRef.current = false; setRecoveryAvailable(false);
        await resolveCommit(recovered, isCurrent);
        return;
      }
      await cancelAutosaveAndDrain();
      if (!isCurrent()) return;
      if (recovered) await discardWorkspaceAssets?.(recovered);
      if (!isCurrent()) return;
      await clearImportWorkspaceDraft();
      if (!isCurrent()) return;
      recoveryPendingRef.current = false;
      setRecoveryAvailable(false);
      setRecoveryError(null);
    } catch (error) {
      if (!isCurrent()) return;
      setRecoveryError(error instanceof Error ? error.message : "복구 초안의 임시 자산을 폐기하지 못했습니다.");
    } finally {
      if (isCurrent()) {
        actionBusyRef.current = false;
        setRecoveryBusy(false);
      }
    }
  };

  const keepCurrentUpload = async () => {
    await discardRecoveryDraft();
  };

  const resolveFigureUrl = useCallback((filename: string) => resolvePageUrl ? resolvePageUrl(filename, workspace.assetSession) : Promise.reject(new Error("임시 이미지 경로를 확인할 수 없습니다.")), [resolvePageUrl, workspace.assetSession]);

  const chooseAssessment = (index: number) => {
    if (!selectedQuestion || rejectMaintenanceMutation()) return;
    setWorkspace(current => ({
      ...current,
      groups: current.groups.map(group => group.id === selectedGroupId
        ? resolveAssessmentConflict(group, selectedQuestion.id, index)
        : group),
    }));
  };

  const updateQuestion = (patch: Partial<ImportQuestionDraft>) => {
    if (rejectMaintenanceMutation() || (patch.needsReview === false && (selectedMeta?.length ?? 0) > 1)) return;
    setWorkspace((current) => {
    const rename = patch.displayQuestionNumber && selectedQuestion && patch.displayQuestionNumber !== selectedQuestion.displayQuestionNumber;
    return {
      ...current,
      groups: current.groups.map((group) => {
        if (group.id !== selectedGroupId) return group;
        if (rename) return renameQuestionNumber(group, selectedQuestionId, patch.displayQuestionNumber!);
        return {
          ...group,
          ...(patch.needsReview === false ? { entryMetadata: { ...group.entryMetadata, questionMeta: group.entryMetadata?.questionMeta?.map(meta => normalizeQuestionNumber(meta.questionNumber) === normalizeQuestionNumber(selectedQuestion?.displayQuestionNumber ?? "") ? { ...meta, needsReview: false } : meta) } } : {}),
          questions: group.questions.map((question) => question.id !== selectedQuestionId ? question : {
            ...question, ...patch, confirmed: { ...question.confirmed, content: true },
          }),
        };
      }),
    };
    });
  };

  const updateQuestionSegment = (segmentId: string, value: string) => {
    if (rejectMaintenanceMutation()) return;
    setWorkspace((current) => ({
      ...current,
      groups: current.groups.map((group) => group.id !== selectedGroupId ? group : {
        ...group,
        questions: group.questions.map((question) => {
          if (question.id !== selectedQuestionId) return question;
          return updateDraftContentSegment(question, segmentId, value);
        }),
      }),
    }));
  };

  const moveSelectedQuestion = (targetGroupId: string, targetIndex: number) => {
    if (!selectedQuestion || rejectMaintenanceMutation()) return;
    setWorkspace((current) => ({ ...current, groups: moveQuestion(current.groups, selectedQuestion.id, targetGroupId, targetIndex) }));
    setSelectedGroupId(targetGroupId);
  };

  const resolveCommit = async (snapshot: ImportWorkspace, isCurrent: () => boolean = () => true): Promise<boolean> => {
    const latestDraft = await loadImportWorkspaceDraft();
    if (!isCurrent()) return false;
    if (latestDraft?.id === snapshot.id) snapshot = latestDraft;
    const attempt = snapshot.commitAttempt;
    if (!attempt || !attempt.entryIds.length) throw new Error("확정 저장 기록이 올바르지 않습니다.");
    if (!attempt.attemptId) throw new Error("이전 확정 기록의 저장 내용을 입증할 수 없습니다. 항목 목록과 백업을 확인해 주세요.");
    const ids = await onSave(attempt.preparedEntries ?? commitImportWorkspace(snapshot).entries, snapshot.assetSession, attempt.entryIds);
    if (!isCurrent()) return false;
    if (JSON.stringify(ids) === JSON.stringify(attempt.entryIds)) {
      committedAwaitingDraftCleanupRef.current = true;
      setCommittedAwaitingDraftCleanup(true);
      setCommitUncertain(false);
      return true;
    }
    setCommitUncertain(true);
    throw new Error("이전 가져오기 저장 결과를 모두 확인할 수 없습니다. 항목 목록과 백업을 확인하세요. 중복 생성을 막기 위해 재가져오기를 중단했습니다.");
  };

  useLayoutEffect(() => { recoverDraftRef.current = recoverDraft; });
  useEffect(() => {
    const generation = ++recoveryGenerationRef.current;
    const isCurrent = () => mountedRef.current && recoveryGenerationRef.current === generation;
    void loadImportWorkspaceDraft().then((draft) => {
      if (!isCurrent()) return;
      recoveryPendingRef.current = Boolean(draft);
      setRecoveryAvailable(Boolean(draft));
      setRecoveryChecking(false);
      if (draft?.id === initialWorkspace.id) void recoverDraftRef.current();
    }).catch((error) => {
      if (!isCurrent()) return;
      setRecoveryAvailable(true);
      setRecoveryError(error instanceof Error ? error.message : "복구 초안을 읽지 못했습니다.");
      setRecoveryChecking(false);
    });
    return () => {
      if (recoveryGenerationRef.current === generation) recoveryGenerationRef.current += 1;
    };
  }, [initialWorkspace.id]);

  const save = async () => {
    if (maintenanceBlockedRef.current || actionBusyRef.current || recoveryAvailable || recoveryChecking) return;
    actionBusyRef.current = true;
    setBusy(true);
    setSaveError(null);
    try {
      await cancelAutosaveAndDrain();
      let snapshot = workspaceRef.current;
      if (snapshot.commitAttempt) {
        await resolveCommit(snapshot);
      } else {
        const result = commitImportWorkspace(snapshot);
        const groupIds = snapshot.groups.filter(group => group.questions.length).map(group => group.id);
        const attempt = { entryIds: result.entries.map(() => crypto.randomUUID()), groupIds, state: "pending" as const, attemptId: crypto.randomUUID(), createdAt: new Date().toISOString() };
        snapshot = { ...snapshot, commitAttempt: attempt };
        // The durable receipt must exist before any entry or asset is committed.
        await persistDraft(snapshot);
        workspaceRef.current = snapshot;
        replaceWorkspace(snapshot);
        setCommitUncertain(true);
        const ids = await onSave(result.entries, snapshot.assetSession, attempt.entryIds);
        if (JSON.stringify(ids) !== JSON.stringify(attempt.entryIds)) throw new Error("실제 저장된 항목 ID를 모두 확인하지 못했습니다.");
      }
      snapshot = await loadImportWorkspaceDraft() ?? snapshot;
      committedAwaitingDraftCleanupRef.current = true;
      setCommittedAwaitingDraftCleanup(true);
      setCommitUncertain(false);
      snapshot = { ...snapshot, commitAttempt: { ...snapshot.commitAttempt!, state: "completed" } };
      workspaceRef.current = snapshot;
      replaceWorkspace(snapshot);
      await persistDraft(snapshot);
      await clearImportWorkspaceDraft();
      onClose();
    } catch (error) {
      const message = error instanceof Error ? error.message : "작업실을 저장하지 못했습니다.";
      setSaveError(committedAwaitingDraftCleanupRef.current ? `항목은 저장됐지만 초안을 정리하지 못했습니다. ${message}` : message);
    } finally {
      actionBusyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={requestClose}
      returnFocusFallback={() => document.querySelector<HTMLButtonElement>("[data-import-launcher]")}
      className="import-workspace"
      backdropClassName="modal-backdrop import-workspace-backdrop"
      ariaLabel="가져오기 작업실"
      closeDisabled={busy || recoveryBusy || closeBusy || maintenanceBlocked}
      busy={busy || recoveryBusy || closeBusy}
    >
      {hotspotEditorOpen &&
        selectedGroup &&
        (() => {
          const data = questionDraftToEntryData(selectedGroup);
          return (
            <HotspotLinkEditor
              loadPageUrl={resolvePageUrl ? loadPageUrl : undefined}
              pages={data.sourcePageImages ?? []}
              questions={entrySolutionQuestions({
                question: data.question ?? "",
                structuredQuestions: data.structuredQuestions,
                questionContentSegments: data.questionContentSegments,
                answerKey: data.answerKey,
                figures: data.figures,
              })}
              hotspots={selectedGroup.entryMetadata?.questionSolutionHotspots ?? []}
              initialCandidates={selectedGroup.solutionHotspotCandidates}
              onCandidatesChange={(candidates) => {
                if (rejectMaintenanceMutation()) return;
                setWorkspace((current) => ({
                  ...current,
                  groups: current.groups.map((group) =>
                    group.id === selectedGroupId ? { ...group, solutionHotspotCandidates: candidates } : group,
                  ),
                }));
              }}
              onSave={(hotspots) => {
                if (rejectMaintenanceMutation()) throw new Error("현재 가져오기 작업을 변경할 수 없습니다.");
                setWorkspace((current) => ({
                  ...current,
                  groups: current.groups.map((group) =>
                    group.id === selectedGroupId
                      ? {
                          ...group,
                          entryMetadata: { ...group.entryMetadata, questionSolutionHotspots: hotspots },
                        }
                      : group,
                  ),
                }));
              }}
              onClose={() => setHotspotEditorOpen(false)}
            />
          );
        })()}
      <header className="modal-header">
        <div>
          <h2>자료를 검토한 뒤 저장하세요</h2>
          <p>자동 분석 결과는 제안으로만 사용되며, 저장 전 수정할 수 있습니다.</p>
        </div>
        <div className="import-workspace-header-actions">
          <Button
            type="button"
            onClick={undo}
            disabled={
              Boolean(workspace.commitAttempt) || !canUndo || busy || recoveryBusy || maintenanceBlocked
            }
          >
            되돌리기
          </Button>
          <Button
            type="button"
            onClick={redo}
            disabled={
              Boolean(workspace.commitAttempt) || !canRedo || busy || recoveryBusy || maintenanceBlocked
            }
          >
            다시 실행
          </Button>
          <IconButton
            onClick={requestClose}
            label="작업실 닫기"
            disabled={busy || recoveryBusy || closeBusy || maintenanceBlocked}
          >
            <X size={18} aria-hidden="true" />
          </IconButton>
        </div>
      </header>
      {maintenanceBlocked && (
        <p className="form-hint" role="status">
          백업 또는 복원 중에는 작업실이 읽기 전용입니다.
        </p>
      )}
      {recoveryAvailable && (
        <div className="import-workspace-recovery" role="status">
          {recoveryError
            ? "이전 초안을 확인하지 못했습니다. 다시 불러오거나 확인 후 폐기하세요."
            : "이전에 저장된 가져오기 초안이 있습니다. 자산 검증 후 저장된 초안을 열 수 있습니다."}{" "}
          {recoveryError && <p className="form-error">{recoveryError}</p>}
          <Button onClick={() => void recoverDraft()} disabled={recoveryBusy || maintenanceBlocked}>
            저장 초안 열기
          </Button>
          <Button onClick={() => void keepCurrentUpload()} disabled={recoveryBusy || maintenanceBlocked}>
            현재 업로드 유지
          </Button>
          <Button onClick={() => void discardRecoveryDraft()} disabled={recoveryBusy || maintenanceBlocked}>
            복구 초안 삭제
          </Button>
        </div>
      )}
      {!recoveryAvailable && recoveryError && (
        <p className="form-error" role="alert">
          {recoveryError}
        </p>
      )}
      {workspace.visionJob && !workspace.commitAttempt && (
        <VisionImportBridge
          key={workspace.visionJob.id}
          initialAnalysis={workspace.visionJob.analysisText}
          initialFiles={visionOriginalFiles}
          expectedSources={workspace.visionJob.sourceFiles}
          onApplyAssessment={(text) => {
            if (maintenanceBlockedRef.current || actionBusyRef.current || recoveryPendingRef.current)
              throw new Error("현재 작업을 마친 뒤 다시 시도하세요.");
            const next = updateWorkspaceAssessment(workspaceRef.current, text);
            setWorkspace(next);
          }}
          autoOpen={false}
          initialDraftText={workspace.visionJob.draftAnalysisText}
          disabled={maintenanceBlocked || busy || recoveryBusy}
          onDraftChange={(text) => {
            if (maintenanceBlocked || workspace.commitAttempt) return;
            setWorkspace((current) =>
              current.visionJob
                ? { ...current, visionJob: { ...current.visionJob, draftAnalysisText: text } }
                : current,
            );
          }}
        />
      )}
      <div
        className="import-workspace-grid"
        inert={
          Boolean(workspace.commitAttempt) ||
          busy ||
          recoveryBusy ||
          recoveryAvailable ||
          recoveryChecking ||
          maintenanceBlocked
        }
      >
        <aside className="import-workspace-sidebar">
          <label className="workspace-group-picker">
            자료 및 회차
            <select
              value={selectedGroupId}
              onChange={(event) => {
                const group = workspace.groups.find((item) => item.id === event.target.value);
                setSelectedGroupId(event.target.value);
                setSelectedQuestionId(group?.questions[0]?.id ?? "");
              }}
            >
              {workspace.groups.map((group) => (
                <option key={group.id} value={group.id}>
                  {group.title}
                </option>
              ))}
            </select>
          </label>
          <h3>자료 및 회차</h3>
          {workspace.groups.map((group) => (
            <button
              type="button"
              key={group.id}
              className={group.id === selectedGroupId ? "is-selected" : ""}
              onClick={() => {
                setSelectedGroupId(group.id);
                setSelectedQuestionId(group.questions[0]?.id ?? "");
              }}
            >
              {group.title}
              <small>
                {group.questions.length}문항 · 검토 필요 {group.questions.filter(needsReview).length}문항
              </small>
            </button>
          ))}
          {workspace.unassignedBlocks.length > 0 && (
            <p className="form-error">미분류 블록 {workspace.unassignedBlocks.length}개</p>
          )}
        </aside>
        <main className="import-workspace-list">
          <header>
            <strong>{selectedGroup?.title ?? "문항"}</strong>
            <div>
              <button
                type="button"
                className={filter === "all" ? "is-selected" : ""}
                onClick={() => setFilter("all")}
              >
                전체
              </button>
              <button
                type="button"
                className={filter === "review" ? "is-selected" : ""}
                onClick={() => setFilter("review")}
              >
                검토 필요
              </button>
            </div>
          </header>
          <div className="workspace-question-list-scroll">
            {visibleQuestions.map((question) => (
              <article key={question.id} className={question.id === selectedQuestionId ? "is-selected" : ""}>
                <button
                  type="button"
                  className="import-workspace-question-select"
                  aria-pressed={question.id === selectedQuestionId}
                  aria-label={`${question.displayQuestionNumber}번 문항 선택`}
                  onClick={() => setSelectedQuestionId(question.id)}
                >
                  <div>
                    <strong>{question.displayQuestionNumber}번</strong>
                    <p>
                      <MathText
                        text={
                          getEditableContentSegments(question)
                            .filter((segment) => segment.type === "text")
                            .map((segment) => segment.text)
                            .join(" ")
                            .slice(0, 110) || "수식·그림 문항 · 선택하여 미리보기"
                        }
                      />
                    </p>
                    <small>
                      {warnings.some((issue) => issue.questionId === question.id && issue.severity === "error")
                        ? "수정 필요"
                        : needsReview(question)
                          ? (question.warnings[0] ?? "검토 필요")
                          : "준비됨"}
                    </small>
                  </div>
                </button>
              </article>
            ))}
          </div>
        </main>
        <aside className="import-workspace-editor">
          <div className="import-workspace-learning-cards">
            {selectedGroup?.entryMetadata?.learningBlocks?.length ? (
              <details>
                <summary>학습 카드 후보 {selectedGroup.entryMetadata.learningBlocks.length}개</summary>
                <p>
                  검토한 자료를 저장할 때 함께 추가합니다. 기존 특강이나 개념 관계는 자동 생성하지 않습니다.
                </p>
                <Button
                  type="button"
                  disabled={busy || Boolean(workspace.commitAttempt)}
                  onClick={() => {
                    if (rejectMaintenanceMutation()) return;
                    setWorkspace((current) => ({
                      ...current,
                      groups: current.groups.map((group) =>
                        group.id === selectedGroupId ? { ...group, excludedLearningBlockIds: [] } : group,
                      ),
                    }));
                  }}
                >
                  전체 포함
                </Button>
                <Button
                  type="button"
                  disabled={busy || Boolean(workspace.commitAttempt)}
                  onClick={() => {
                    if (rejectMaintenanceMutation()) return;
                    setWorkspace((current) => ({
                      ...current,
                      groups: current.groups.map((group) =>
                        group.id === selectedGroupId
                          ? {
                              ...group,
                              excludedLearningBlockIds: group.entryMetadata?.learningBlocks?.map(
                                (block) => block.id,
                              ),
                            }
                          : group,
                      ),
                    }));
                  }}
                >
                  전체 제외
                </Button>
                {selectedGroup.entryMetadata.learningBlocks.map((block) => (
                  <label key={block.id} className="import-workspace-learning-card-option">
                    <input
                      type="checkbox"
                      disabled={busy || Boolean(workspace.commitAttempt)}
                      checked={!selectedGroup.excludedLearningBlockIds?.includes(block.id)}
                      onChange={(event) => {
                        if (rejectMaintenanceMutation()) return;
                        const include = event.target.checked;
                        setWorkspace((current) => ({
                          ...current,
                          groups: current.groups.map((group) =>
                            group.id === selectedGroupId
                              ? {
                                  ...group,
                                  excludedLearningBlockIds: include
                                    ? (group.excludedLearningBlockIds ?? []).filter((id) => id !== block.id)
                                    : [...(group.excludedLearningBlockIds ?? []), block.id],
                                }
                              : group,
                          ),
                        }));
                      }}
                    />
                    {block.sourceQuestionNumber}번 · {block.title}
                  </label>
                ))}
              </details>
            ) : null}
          </div>
          {selectedQuestion && (
            <>
              <WorkspaceReviewNotice
                question={selectedQuestion}
                issues={selectedIssues}
                disabled={editLocked || (selectedMeta?.length ?? 0) > 1}
                onConfirm={() =>
                  updateQuestion({
                    status: "ready",
                    needsReview: false,
                    warnings: [],
                    warning: undefined,
                    answer: selectedQuestion.answer
                      ? { ...selectedQuestion.answer, needsReview: false }
                      : undefined,
                  })
                }
              />
              {(selectedMeta?.length ?? 0) > 1 && (
                <section className="workspace-assessment-conflict" aria-label="중복 평가 선택">
                  <p>같은 문항에 평가가 여러 건 있습니다. 사용할 평가를 선택하면 나머지는 보관됩니다.</p>
                  {selectedMeta?.map((meta, index) => (
                    <details key={index}>
                      <summary>후보 {index + 1} · 추정 답 {meta.studyAssessment?.solution.proposedAnswer ?? "없음"}</summary>
                      <AssessmentCard meta={meta} disabled />
                      {meta.note && <p>{meta.note}</p>}
                      <Button disabled={editLocked} onClick={() => chooseAssessment(index)}>후보 {index + 1} 사용</Button>
                    </details>
                  ))}
                </section>
              )}
              {(selectedMeta?.length ?? 0) <= 1 && !selectedMeta?.[0]?.studyAssessment && selectedQuestion.answer &&
                needsAssessmentConfirmation(selectedQuestion.answer as SheetAnswerItem) && (
                <section className="workspace-answer-confirmation" aria-label="관측 답안 확인">
                  {selectedQuestion.answer.sourceNote?.trim() && <p>{selectedQuestion.answer.sourceNote}</p>}
                  <label>확인할 정답
                    <input value={selectedQuestion.answer.answer ?? ""} disabled={editLocked}
                      onChange={event => updateQuestion({ answer: { ...selectedQuestion.answer!, answer: event.target.value } })} />
                  </label>
                  <Button type="button" disabled={editLocked || !selectedQuestion.answer.answer?.trim()}
                    onClick={() => updateQuestion({ answer: confirmAssessmentAnswer(selectedQuestion.answer as SheetAnswerItem) })}>
                    이 정답 확인
                  </Button>
                </section>
              )}
              {selectedMeta?.length === 1 && selectedMeta[0].studyAssessment && (
                <AssessmentCard
                  key={selectedQuestion.id}
                  meta={selectedMeta[0]}
                  answer={selectedQuestion.answer as import("../../../types").SheetAnswerItem | undefined}
                  disabled={editLocked}
                  onAnswerChange={(answer) =>
                    updateQuestion({ answer: { ...selectedQuestion.answer, ...answer } })
                  }
                  onMetaChange={(meta) => {
                    if (rejectMaintenanceMutation()) return;
                    setWorkspace((current) => ({
                      ...current,
                      groups: current.groups.map((group) =>
                        group.id !== selectedGroupId || group.entryMetadata?.questionMeta?.filter(item => normalizeQuestionNumber(item.questionNumber) === normalizeQuestionNumber(meta.questionNumber)).length !== 1
                          ? group
                          : {
                              ...group,
                              entryMetadata: {
                                ...group.entryMetadata,
                                questionMeta: group.entryMetadata?.questionMeta?.map((item) =>
                                  normalizeQuestionNumber(item.questionNumber) ===
                                  normalizeQuestionNumber(meta.questionNumber)
                                    ? meta
                                    : item,
                                ),
                              },
                            },
                      ),
                    }));
                  }}
                />
              )}{" "}
              <div className="workspace-question-comparison">
                <WorkspaceQuestionPreview
                  question={selectedQuestion}
                  resolveImage={resolvePageUrl ? loadPageUrl : undefined}
                />
                {sourceQuestion && source && Boolean(source.images.length || source.regions?.length) ? (
                  <aside aria-label="문항 원본 대조">
                    <ImportSourcePreview
                      key={selectedQuestion.id}
                      question={sourceQuestion}
                      draft={sourceDraft}
                      resolveImageUrl={loadPageUrl}
                    />
                  </aside>
                ) : null}
              </div>
            </>
          )}
          <details className="workspace-content-editor">
            <summary>내용 편집</summary>
            <p className="form-hint">
              수식은 LaTeX로 입력합니다. 줄을 나누려면 수식 안에 aligned 환경을 사용하고 줄 끝에 {"\\\\"}를
              입력하세요. 미리보기에서 표시를 확인할 수 있습니다.
            </p>
            <Button
              type="button"
              disabled={editLocked}
              onClick={() => setHotspotEditorOpen(true)}
            >
              파란 점·해설 연결
            </Button>
            {selectedQuestion ? (
              <>
                <label>
                  현재 문항 번호
                  <input
                    disabled={editLocked}
                    value={selectedQuestion.displayQuestionNumber}
                    onChange={(event) => updateQuestion({ displayQuestionNumber: event.target.value })}
                  />
                </label>
                <label>
                  원본 문항 번호
                  <input
                    disabled={editLocked}
                    value={selectedQuestion.sourceQuestionNumber ?? ""}
                    onChange={(event) => updateQuestion({ sourceQuestionNumber: event.target.value })}
                  />
                </label>
                {hasAmbiguousLegacySourceText(selectedQuestion) && (
                  <p className="form-error" role="alert">
                    기존 본문이 여러 text segment로 나뉘어 있어 자동 병합할 수 없습니다. 각 본문 segment를
                    확인한 뒤 저장하세요.
                  </p>
                )}
                <h4>문항 내용</h4>
                {selectedContentSegments.map((segment) =>
                  segment.type === "figure" || segment.type === "table" ? (
                    <div className="import-workspace-segment-anchor" key={segment.id} role="note">
                      <strong>{segmentLabel(segment)}</strong>
                      <span>문항 내 배치를 유지합니다.</span>
                      {segment.type === "table" && (
                        <pre>{segment.rows.map((row) => row.join(" | ")).join("\n")}</pre>
                      )}
                    </div>
                  ) : (
                    <label key={segment.id}>
                      {segmentLabel(segment)}
                      <textarea
                        disabled={editLocked}
                        value={segmentValue(segment)}
                        onChange={(event) => updateQuestionSegment(segment.id, event.target.value)}
                      />
                    </label>
                  ),
                )}
                <h4>선택지</h4>
                {selectedQuestion.choices.map((choice, index) => (
                  <label key={choice.id}>
                    {choice.marker || `선지 ${index + 1}`}
                    <input
                      disabled={editLocked}
                      value={choice.content}
                      onChange={(event) =>
                        updateQuestion({
                          choices: selectedQuestion.choices.map((item) =>
                            item.id === choice.id ? { ...item, content: event.target.value } : item,
                          ),
                        })
                      }
                    />
                  </label>
                ))}
                {selectedQuestion.figures.map((figure) => (
                  <FigureReviewCard
                    key={figure.id}
                    figure={figure}
                    disabled={busy || maintenanceBlocked || Boolean(workspace.commitAttempt)}
                    resolveImageUrl={resolveFigureUrl}
                    onChange={(patch) =>
                      updateQuestion({
                        figures: selectedQuestion.figures.map((item) =>
                          item.id === figure.id ? { ...item, ...patch } : item,
                        ),
                      })
                    }
                  />
                ))}
                <p className="import-workspace-note">
                  그림 {selectedQuestion.figures.length}개 · 원본 페이지{" "}
                  {selectedQuestion.sourcePageAssets.length}개
                </p>
                <div className="import-workspace-move">
                  <label>
                    회차 이동
                    <select
                      disabled={editLocked}
                      value={selectedGroupId}
                      onChange={(event) => moveSelectedQuestion(event.target.value, 0)}
                    >
                      {workspace.groups.map((group) => (
                        <option key={group.id} value={group.id}>
                          {group.title}
                        </option>
                      ))}
                    </select>
                  </label>
                  <Button
                    type="button"
                    size="compact"
                    onClick={() => moveSelectedQuestion(selectedGroupId, selectedQuestionIndex - 1)}
                    disabled={editLocked || selectedQuestionIndex <= 0}
                  >
                    위로
                  </Button>
                  <Button
                    type="button"
                    size="compact"
                    onClick={() => moveSelectedQuestion(selectedGroupId, selectedQuestionIndex + 1)}
                    disabled={
                      editLocked ||
                      selectedQuestionIndex < 0 ||
                      selectedQuestionIndex >= questions.length - 1
                    }
                  >
                    아래로
                  </Button>
                </div>
              </>
            ) : (
              <p>문항을 선택하세요.</p>
            )}
          </details>
        </aside>
      </div>
      <footer className="import-workspace-footer">
        <span>
          {workspace.groups.reduce((sum, group) => sum + group.questions.length, 0)}문항 · 수정 필요{" "}
          {warnings.filter((issue) => issue.severity === "error").length}개 · 검토 권장{" "}
          {warnings.filter((warning) => warning.severity === "warning").length}개
        </span>
        <span role="status">
          {draftSaveState === "saving"
            ? "초안 저장 중…"
            : draftSaveState === "saved"
              ? memoryOnlyWithAssets
                ? "이 창에서만 임시 유지됨"
                : "초안 저장됨"
              : draftSaveState === "error"
                ? "초안 저장 실패"
                : ""}
        </span>
        <Button type="button" onClick={requestClose} disabled={busy || recoveryBusy || maintenanceBlocked}>
          {workspace.commitAttempt ? "완료하고 닫기" : "닫기"}
        </Button>
        <Button
          type="button"
          variant="primary"
          disabled={
            busy ||
            recoveryBusy ||
            maintenanceBlocked ||
            recoveryAvailable ||
            recoveryChecking ||
            (!workspace.commitAttempt && hasBlockingErrors)
          }
          onClick={() => void save()}
        >
          {busy
            ? "저장 중…"
            : committedAwaitingDraftCleanup
              ? "초안 정리 재시도"
              : commitUncertain
                ? "저장 결과 다시 확인"
                : "시험지 저장"}
        </Button>
      </footer>
      {saveError && (
        <p className="form-error" role="alert">
          {saveError}
          {!workspace.commitAttempt && (
            <Button type="button" onClick={() => void save()} disabled={busy}>
              다시 저장
            </Button>
          )}
        </p>
      )}
      {draftSaveError && (
        <p className="form-error" role="alert">
          {draftSaveError}
          <Button
            type="button"
            onClick={() => void retryDraftSave()}
            disabled={
              draftSaveState === "saving" || Boolean(workspace.commitAttempt) || maintenanceBlocked || busy
            }
          >
            초안 다시 저장
          </Button>
        </p>
      )}
      <Dialog
        open={closePromptOpen}
        onClose={() => setClosePromptOpen(false)}
        title="가져오기 작업실을 닫을까요?"
        closeDisabled={closeBusy}
        busy={closeBusy}
      >
        <p>
          {memoryOnlyWithAssets
            ? "이 창의 임시 이미지는 닫은 뒤 복구할 수 없습니다. 계속 편집하거나 이번 가져오기를 취소하세요."
            : "검토 중인 내용을 보관하고 나중에 이어서 작업하거나, 이번 가져오기를 취소할 수 있습니다."}
        </p>
        {closeError && (
          <p className="form-error" role="alert">
            {closeError}
          </p>
        )}
        {memoryOnlyWithAssets && <p className="form-hint">이미 저장된 시험지는 유지됩니다.</p>}
        <footer className="dialog-actions">
          <Button type="button" onClick={() => setClosePromptOpen(false)} disabled={closeBusy}>
            계속 편집
          </Button>
          {!memoryOnlyWithAssets && (
            <Button type="button" onClick={() => void preserveAndClose()} disabled={closeBusy}>
              보관하고 닫기
            </Button>
          )}
          <Button type="button" variant="danger" onClick={() => void discardAndClose()} disabled={closeBusy}>
            {closeBusy ? "폐기 중…" : "가져오기 취소"}
          </Button>
        </footer>
      </Dialog>
    </Dialog>
  );
}
