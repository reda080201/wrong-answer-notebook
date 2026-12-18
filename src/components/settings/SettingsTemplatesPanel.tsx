import { Button } from "../../shared/ui/Button";
import Field from "../../shared/ui/Field";
import { useRef, useState } from "react";
import { useAppDialog } from "../../shared/ui/AppDialogProvider";
import type { EntryKind, EntryTemplate, PromptTemplate } from "../../types";

type TemplateDraft = { kind: "entry" | "prompt" | "memo"; id?: string; name: string; content: string };

interface SettingsTemplatesPanelProps {
  templates: EntryTemplate[];
  promptTemplates: PromptTemplate[];
  memoTemplates: Array<{ id: string; name: string; content: string; builtIn?: boolean }>;
  saveTemplate(template: EntryTemplate): Promise<void>;
  deleteTemplate(id: string): Promise<void> | void;
  savePromptTemplate(template: { id: string; name: string; content: string }): Promise<void>;
  deletePromptTemplate(id: string): Promise<void> | void;
  saveMemoTemplate(template: { id: string; name: string; content: string }): Promise<void>;
  deleteMemoTemplate(id: string): Promise<void> | void;
  onError(message: string): void;
  onDirtyChange(dirty: boolean): void;
}

export default function SettingsTemplatesPanel(props: SettingsTemplatesPanelProps) {
  const { confirm } = useAppDialog();
  const [draft, setDraftValue] = useState<TemplateDraft | null>(null);
  const [original, setOriginal] = useState<TemplateDraft | null>(null);
  const [validation, setValidation] = useState<{ field: "name" | "content"; message: string } | null>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const contentInput = useRef<HTMLTextAreaElement>(null);
  const setDraft = (next: TemplateDraft | null) => {
    setValidation(null);
    setOriginal(next);
    setDraftValue(next);
    props.onDirtyChange(false);
  };
  const updateDraft = (next: TemplateDraft) => {
    if (validation && draft?.[validation.field] !== next[validation.field]) setValidation(null);
    setDraftValue(next);
    props.onDirtyChange(next.name !== original?.name || next.content !== original?.content);
  };
  const { templates, promptTemplates, memoTemplates } = props;
  const deleteWithConfirmation = async (name: string, remove: () => Promise<void> | void) => {
    if (!await confirm({ title: "템플릿 삭제", message: `‘${name}’ 템플릿을 삭제할까요?`, confirmLabel: "삭제", variant: "destructive" })) return;
    try { await remove(); }
    catch (error) { props.onError(error instanceof Error ? error.message : "템플릿을 삭제하지 못했습니다."); }
  };
  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft) return;
    const name = draft.name.trim();
    const content = draft.content.trim();
    if (!name || !content) {
      setValidation(!name
        ? { field: "name", message: "템플릿 이름을 입력하세요." }
        : { field: "content", message: "템플릿 내용을 입력하세요." });
      requestAnimationFrame(() => (!name ? nameInput.current : contentInput.current)?.focus());
      return;
    }
    let entryData: EntryTemplate["data"] | undefined;
    if (draft.kind === "entry") {
      try {
        const parsed = JSON.parse(content);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) entryData = parsed;
      } catch {
        // The content field explains how to correct invalid JSON.
      }
      if (!entryData) {
        setValidation({ field: "content", message: "템플릿 내용을 올바른 JSON 객체로 입력하세요." });
        requestAnimationFrame(() => contentInput.current?.focus());
        return;
      }
    }
    try {
      if (draft.kind === "prompt") await props.savePromptTemplate({ id: draft.id ?? crypto.randomUUID(), name, content });
      else if (entryData) {
        const entryKind: EntryKind = entryData.entryKind === "concept" || entryData.entryKind === "problem_sheet" || entryData.entryKind === "lecture" ? entryData.entryKind : "wrong_answer";
        await props.saveTemplate({ id: draft.id ?? crypto.randomUUID(), name, entryKind, data: entryData });
      } else await props.saveMemoTemplate({ id: draft.id ?? crypto.randomUUID(), name, content });
      setDraft(null);
    } catch (error) {
      props.onError(error instanceof Error ? error.message : "템플릿 저장에 실패했습니다.");
    }
  };
  return <div className="settings-pref-panel">
    <p className="settings-label">입력 템플릿</p>
    <TemplateList empty="저장된 템플릿이 없습니다." items={templates.map((template) => ({ id: template.id, name: template.name, builtIn: false, onDelete: () => void deleteWithConfirmation(template.name, () => props.deleteTemplate(template.id)), onEdit: () => setDraft({ kind: "entry", id: template.id, name: template.name, content: JSON.stringify(template.data, null, 2) }) }))} />
    <p className="settings-label">GPT 프롬프트 템플릿</p>
    <TemplateList items={promptTemplates.map((template) => ({ id: template.id, name: template.name, builtIn: template.builtIn, onDelete: () => void deleteWithConfirmation(template.name, () => props.deletePromptTemplate(template.id)), onEdit: () => setDraft({ kind: "prompt", id: template.id, name: template.name, content: template.content }), onCopy: () => setDraft({ kind: "prompt", name: `${template.name} 복사본`, content: template.content }) }))} />
    <p className="settings-label">메모 템플릿</p>
    <button type="button" className="theme-btn" onClick={() => setDraft({ kind: "memo", name: "", content: "" })}>메모 템플릿 추가</button>
    <TemplateList items={memoTemplates.map((template) => ({ id: template.id, name: template.name, builtIn: template.builtIn, onDelete: () => void deleteWithConfirmation(template.name, () => props.deleteMemoTemplate(template.id)), onEdit: () => setDraft({ kind: "memo", id: template.id, name: template.name, content: template.content }), onCopy: () => setDraft({ kind: "memo", name: `${template.name} 복사본`, content: template.content }) }))} />
    {draft && <form className="template-edit-form" onSubmit={(event) => void submit(event)}>
      <Field label="이름" error={validation?.field === "name" ? validation.message : undefined}>
        {(field) => <input {...field} ref={nameInput} aria-required="true" value={draft.name} onChange={(event) => updateDraft({ ...draft, name: event.target.value })} />}
      </Field>
      <Field label="내용" error={validation?.field === "content" ? validation.message : undefined}>
        {(field) => <textarea {...field} ref={contentInput} aria-required="true" value={draft.content} onChange={(event) => updateDraft({ ...draft, content: event.target.value })} />}
      </Field>
      <div className="settings-actions"><button type="submit" className="theme-btn">저장</button><button type="button" className="theme-btn" onClick={() => setDraft(null)}>취소</button></div>
    </form>}
  </div>;
}

function TemplateList({ items, empty = "템플릿이 없습니다." }: { items: Array<{ id: string; name: string; builtIn?: boolean; onDelete: () => void; onEdit?: () => void; onCopy?: () => void }>; empty?: string }) {
  if (items.length === 0) return <span className="template-empty">{empty}</span>;
  return <div className="template-list">{items.map((item) => <div key={item.id} className="template-item"><span>{item.name}{item.builtIn ? " · 기본" : ""}</span>{!item.builtIn && <><Button size="compact" onClick={item.onEdit}>편집</Button><Button size="compact" onClick={item.onDelete}>삭제</Button></>}{item.builtIn && item.onCopy && <Button size="compact" onClick={item.onCopy}>복사</Button>}</div>)}</div>;
}
