import "../features/learning/knowledgeGraph.css";
import type {
  AiProviderStatus,
  LearningBlock,
  QuestionBankPreferences,
  WrongAnswerEntry,
} from "../types";
import LearningHubView from "../features/learning/components/LearningHubView";
import QuestionBankView from "../features/question-bank/components/QuestionBankView";
import { patchQuestionClassification, type QuestionMetaPatch } from "../features/question-bank/utils/patchQuestionClassification";
import type { QuestionBankItem } from "../features/question-bank/model/questionBankTypes";
import type { TransientWriteRegistration } from "../hooks/useAppWriteRegistrations";
import KnowledgeGraphView from "../features/learning/components/KnowledgeGraphView";
import type { KnowledgeEntity, KnowledgeGraphStore, KnowledgeRelationType } from "../types";
import { useState } from "react";
import type { KnowledgeEntityUpdate } from "../hooks/useKnowledgeGraph";
import { projectLegacyKnowledgeGraph } from "../features/learning/utils/knowledgeGraphProjection";

type EntryPatch = Partial<WrongAnswerEntry> | ((entry: WrongAnswerEntry) => Partial<WrongAnswerEntry>);

interface NotebookKnowledgeWorkspaceProps {
  mode: "question-bank" | "learning-hub";
  entries: WrongAnswerEntry[];
  questionBankItems: QuestionBankItem[];
  questionBankRestriction?: string;
  learningHubTarget: { entryId: string; blockId: string } | null;
  questionBankPreferences?: QuestionBankPreferences;
  patchQuestionBankPreferences(patch: Partial<QuestionBankPreferences>): Promise<void>;
  registerQuestionBankPreferenceFlush(registration: TransientWriteRegistration): void;
  patchEntry(entryId: string, patch: EntryPatch): Promise<void>;
  openEntry(entry: WrongAnswerEntry, questionNumber?: string): void;
  openCandidateReview(entryId: string): void;
  aiProviderStatus?: AiProviderStatus | null;
  onOpenAiSettings?: () => void;
  onOpenImport?: () => void;
  onRegisterScrollContainer?(key: string, element: HTMLElement | null): void;
  onStartReview?(items: QuestionBankItem[]): void;
  knowledgeGraph?: {
    graph: KnowledgeGraphStore;
    error: string | null;
    ready?: boolean;
    maintenanceBlocked?: boolean;
    refresh(): Promise<void>;
    ensureEntity(entity: KnowledgeEntity): Promise<KnowledgeEntity>;
    createEntity(input: Omit<KnowledgeEntity, "createdAt" | "updatedAt">): Promise<KnowledgeEntity>;
    saveRelation(input: { id: string; fromEntityId: string; toEntityId: string; type: KnowledgeRelationType; provenance: "manual" }): Promise<void>;
    saveQuestionLink(input: { id: string; entityId: string; entryId: string; questionNumber: string; relation: "tests"; provenance: "manual" }): Promise<void>;
    removeRelation(id: string): Promise<void>;
    removeQuestionLink(id: string): Promise<void>;
    updateEntity(id: string, patch: KnowledgeEntityUpdate): Promise<void>;
    removeEntity(id: string): Promise<void>;
  };
  subjectFilter?: string | null;
}

export default function NotebookKnowledgeWorkspace({
  mode,
  entries,
  questionBankItems,
  questionBankRestriction,
  learningHubTarget,
  questionBankPreferences,
  patchQuestionBankPreferences,
  registerQuestionBankPreferenceFlush,
  patchEntry,
  openEntry,
  openCandidateReview,
  aiProviderStatus,
  onOpenAiSettings,
  onOpenImport,
  onRegisterScrollContainer,
  onStartReview,
  knowledgeGraph,
  subjectFilter,
}: NotebookKnowledgeWorkspaceProps) {
  const [learningView, setLearningView] = useState<"blocks" | "graph">("blocks");
  const projectedGraph = knowledgeGraph ? projectLegacyKnowledgeGraph(knowledgeGraph.graph, entries) : undefined;
  const learningViewSwitcher = knowledgeGraph ? <div className="knowledge-view-switcher" role="group" aria-label="학습 허브 보기"><button type="button" aria-pressed={learningView === "blocks"} className={learningView === "blocks" ? "is-active" : ""} onClick={() => setLearningView("blocks")}>학습 카드</button><button type="button" aria-pressed={learningView === "graph"} className={learningView === "graph" ? "is-active" : ""} onClick={() => setLearningView("graph")}>개념 관계</button></div> : null;
  if (mode === "question-bank") {
    return (
      <QuestionBankView
        onOpenImport={onOpenImport}
        entries={entries}
        projectedItems={questionBankItems}
        availabilityNotice={questionBankRestriction}
        preferences={questionBankPreferences}
        onPreferencesChange={patchQuestionBankPreferences}
        onRegisterPreferenceFlush={registerQuestionBankPreferenceFlush}
        onPatchQuestionClassification={(entryId, questionNumber, patch: QuestionMetaPatch) => patchEntry(entryId, (current) => ({
          questionMeta: patchQuestionClassification(current.questionMeta, questionNumber, patch),
        }))}
        onOpenQuestion={(item) => {
          const entry = entries.find((candidate) => candidate.id === item.entryId);
          if (entry) openEntry(entry, item.questionNumber);
        }}
        onStartReview={onStartReview}
        onRegisterScrollContainer={onRegisterScrollContainer}
        subjectFilter={subjectFilter}
      />
    );
  }

  return (
    <>
      {learningView === "graph" && knowledgeGraph ? <KnowledgeGraphView
        graph={projectedGraph ?? knowledgeGraph.graph}
        persistenceError={knowledgeGraph.error}
        writeBlocked={knowledgeGraph.ready === false || knowledgeGraph.maintenanceBlocked}
        onRetryPersistence={knowledgeGraph.refresh}
        onEnsureEntity={knowledgeGraph.ensureEntity}
        questionBankItems={questionBankItems.filter((item) => !subjectFilter || item.subject === subjectFilter)}
        onCreateEntity={knowledgeGraph.createEntity}
        onSaveRelation={knowledgeGraph.saveRelation}
        onSaveQuestionLink={knowledgeGraph.saveQuestionLink}
        onRemoveRelation={knowledgeGraph.removeRelation}
        onRemoveQuestionLink={knowledgeGraph.removeQuestionLink}
        onUpdateEntity={knowledgeGraph.updateEntity}
        onRemoveEntity={knowledgeGraph.removeEntity}
        onOpenQuestion={(item) => {
          const entry = entries.find((candidate) => candidate.id === item.entryId);
          if (entry) openEntry(entry, item.questionNumber);
        }}
        onStartReview={onStartReview ?? (() => undefined)}
        subjectFilter={subjectFilter}
        headerAccessory={learningViewSwitcher}
      /> : <LearningHubView
      entries={subjectFilter ? entries.filter((entry) => entry.subject === subjectFilter) : entries}
      highlightedBlock={learningHubTarget}
      questionBankItems={questionBankItems}
      onOpenSource={(entryId, questionNumber) => {
        const entry = entries.find((item) => item.id === entryId);
        if (entry) openEntry(entry, questionNumber);
      }}
      onUpdateBlock={(entryId, blockId, patch) => patchEntry(entryId, (current) => {
        const index = (current.learningBlocks ?? []).findIndex((block) => block.id === blockId);
        if (index < 0) throw new Error("학습 카드를 찾지 못했습니다. 목록을 새로고침한 뒤 다시 시도해 주세요.");
        return {
          learningBlocks: (current.learningBlocks ?? []).map((block) => block.id === blockId
            ? { ...block, ...patch }
            : block),
        };
      })}
      onDuplicateBlock={(entryId, blockId) => patchEntry(entryId, (current) => {
        const source = (current.learningBlocks ?? []).find((block) => block.id === blockId);
        if (!source) throw new Error("학습 카드를 찾지 못했습니다. 목록을 새로고침한 뒤 다시 시도해 주세요.");
        const duplicate: LearningBlock = {
          ...source,
          id: crypto.randomUUID(),
          title: `${source.title || "학습 내용"} 복제`,
          reviewStatus: "draft",
        };
        return { learningBlocks: [...(current.learningBlocks ?? []), duplicate] };
      })}
      onDeleteBlock={(entryId, blockId) => patchEntry(entryId, (current) => {
        const blocks = current.learningBlocks ?? [];
        if (!blocks.some((block) => block.id === blockId)) {
          throw new Error("학습 카드를 찾지 못했습니다. 목록을 새로고침한 뒤 다시 시도해 주세요.");
        }
        return { learningBlocks: blocks.filter((block) => block.id !== blockId) };
      })}
      onOpenCandidateReview={openCandidateReview}
      aiProviderStatus={aiProviderStatus}
      onOpenAiSettings={onOpenAiSettings}
      onOpenImport={onOpenImport}
      onRegisterScrollContainer={onRegisterScrollContainer}
      headerAccessory={learningViewSwitcher}
      />}
    </>
  );
}
