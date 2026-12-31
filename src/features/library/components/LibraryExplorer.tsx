import { Button } from "../../../shared/ui/Button";
import { createContext, useCallback, useContext, useMemo, useState, type MouseEvent } from "react";
import { ArrowLeft, ChevronDown, ChevronRight, FileText, Folder, FolderInput, FolderPlus, MoreHorizontal, Pencil, Star, Trash2 } from "lucide-react";
import { IconButton } from "../../../shared/ui/IconButton";
import SearchField from "../../../shared/ui/SearchField";
import type { LibraryFolder, LibraryNavigationGroup, LibraryNavigationPreference, LibraryPreferences, LearningResourceClassification } from "../../../types";
import { compareLibraryClassifications, getLibraryResourceGroup, normalizeLibraryPreferences, projectLibraryResource, resourceTypeLabel, type LibraryResourceEntry } from "../../../utils/libraryClassification";
import type { EntryPatch } from "../../../hooks/useEntries";
import Dialog from "../../../shared/ui/Dialog";
import Menu from "../../../shared/ui/Menu";

export interface LibraryExplorerProps {
  folders: LibraryFolder[];
  entries: LibraryResourceEntry[];
  preferences?: LibraryPreferences;
  navigation?: LibraryNavigationPreference;
  onNavigationChange?(navigation: LibraryNavigationPreference): void;
  onOpenEntry(entryId: string): void;
  onCreateFolder(parentId?: string): void;
  onRenameFolder(folder: LibraryFolder): void;
  onMoveFolder(folder: LibraryFolder, parentId?: string): void;
  onMoveEntries(entryIds: string[], folderId?: string): Promise<void> | void;
  onUpdateEntries?(entryIds: string[], patch: EntryPatch): Promise<void> | void;
  onDeleteFolder(folder: LibraryFolder): void;
}

type ResourceGroup = LibraryNavigationGroup;
type SortKey = "name" | "updated" | "created" | "type";

const DEFAULT_LIBRARY_PREFERENCES: LibraryPreferences = {
  separateMockExams: false,
  defaultUnitView: "home",
  listDensity: "standard",
  showUserFolders: true,
  displayMode: "standard",
};

interface LibraryRowContextValue { displayMode: "standard" | "file"; folders: LibraryFolder[]; onFavorite?(entry: LibraryResourceEntry): Promise<void>; onClassify?(entryId: string): void; onMoveToFolder?(entryId: string, folderId?: string): void; }
const LibraryRowContext = createContext<LibraryRowContextValue>({ displayMode: "standard", folders: [] });

function childrenOf(folders: LibraryFolder[], parentId?: string) {
  return folders.filter((folder) => (folder.parentId ?? undefined) === parentId).sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "ko"));
}

function folderPath(folder: LibraryFolder, folders: LibraryFolder[]): string[] {
  const result = [folder.name]; let current = folder; const seen = new Set([folder.id]);
  while (current.parentId) { const parent = folders.find((item) => item.id === current.parentId); if (!parent || seen.has(parent.id)) break; result.unshift(parent.name); seen.add(parent.id); current = parent; }
  return result;
}

function countQuestions(entry: LibraryResourceEntry): number {
  const count = entry.libraryQuestionCount ?? entry.structuredQuestions?.length ?? entry.answerKey?.length;
  if (entry.entryKind === "wrong_answer") return Math.max(1, count ?? 1);
  return count ?? (entry.entryKind === "problem_sheet" ? Math.max(1, (entry.question ?? "").split(/\n(?=\s*(?:\d+|[①-⑳])[.)、:])/).filter(Boolean).length) : 1);
}

function EntryRow({ entry, separateMockExams, onOpen, selected, onSelect }: { entry: LibraryResourceEntry; separateMockExams: boolean; onOpen(): void; selected?: boolean; onSelect?(): void }) {
  const projection = projectLibraryResource(entry, { separateMockExams });
  const context = useContext(LibraryRowContext);
  const [favoriteSaving, setFavoriteSaving] = useState(false);
  const [favoriteError, setFavoriteError] = useState(false);
  const toggleFavorite = async (event: MouseEvent<HTMLButtonElement>) => { event.stopPropagation(); if (!context.onFavorite || favoriteSaving) return; setFavoriteSaving(true); setFavoriteError(false); try { await context.onFavorite(entry); } catch { setFavoriteError(true); } finally { setFavoriteSaving(false); } };
  if (context.displayMode === "file") return <div className={`library-resource-row library-resource-row--file${selected ? " is-selected" : ""}`} draggable onDragStart={(event) => event.dataTransfer.setData("application/x-entry-ids", entry.id)}><input type="checkbox" aria-label={`${entry.title || "제목 없음"} 선택`} checked={selected === true} onChange={onSelect} onClick={(event) => event.stopPropagation()} /><FileText className="library-file-icon" aria-hidden="true" size={18} /><button type="button" className="library-resource-open library-file-open" onClick={onOpen} title={entry.title || "제목 없음"}><span className="library-resource-name">{entry.title || "제목 없음"}</span><span className="library-resource-subject">{projection.classification.subject}</span><span className="library-resource-type">{getLibraryResourceGroup(entry, { separateMockExams })}</span><span className="library-resource-count">{countQuestions(entry)}문항</span><time dateTime={entry.updatedAt}>{new Date(entry.updatedAt).toLocaleDateString("ko-KR")}</time></button><button type="button" className="library-file-favorite" aria-pressed={entry.libraryFavorite === true} aria-label={entry.libraryFavorite === true ? "즐겨찾기에서 제거" : "즐겨찾기에 추가"} title={entry.libraryFavorite === true ? "즐겨찾기에서 제거" : "즐겨찾기에 추가"} disabled={favoriteSaving} onClick={(event) => void toggleFavorite(event)}><Star size={17} fill={entry.libraryFavorite === true ? "currentColor" : "none"} /></button><Menu label={<MoreHorizontal size={18} />} triggerAriaLabel={`${entry.title || "제목 없음"} 더보기`} className="library-file-menu" stopPropagation><button type="button" onClick={onOpen}>열기</button>{context.onClassify ? <button type="button" onClick={() => context.onClassify?.(entry.id)}>분류 수정</button> : null}{context.folders.length ? <><span className="menu-section-label">폴더로 이동</span>{context.folders.map((folder) => <button key={folder.id} type="button" onClick={() => context.onMoveToFolder?.(entry.id, folder.id)}><FolderInput size={14} />{folder.name}</button>)}</> : null}</Menu>{favoriteError ? <span className="library-file-action-error" role="status">저장하지 못했습니다. 다시 시도해 주세요.</span> : null}</div>;
  return <div className={`library-resource-row${selected ? " is-selected" : ""}`} draggable onDragStart={(event) => event.dataTransfer.setData("application/x-entry-ids", entry.id)}><input type="checkbox" aria-label={`${entry.title || "제목 없음"} 선택`} checked={selected === true} onChange={onSelect} /><button type="button" className="library-resource-open" onClick={onOpen}>
    <span className="library-resource-name">{entry.title || "제목 없음"}</span>
    <span className="library-resource-type">{getLibraryResourceGroup(entry, { separateMockExams })}</span>
    <span className="library-resource-subject">{projection.classification.subject}</span>
    <span className="library-resource-count">{countQuestions(entry)}문항</span>
    <time dateTime={entry.updatedAt}>{new Date(entry.updatedAt).toLocaleDateString("ko-KR")}</time>
  </button></div>;
}

function groupForNavigation(navigation?: LibraryNavigationPreference): ResourceGroup {
  if (navigation?.group) return navigation.group;
  if (navigation?.section === "lectures") return "lectures";
  if (navigation?.section === "problems") return "problems";
  return "all";
}

function groupLabel(group: ResourceGroup): string {
  return { all: "전체", lectures: "특강", problems: "문제", past: "기출", nset: "N제", mocks: "모의고사", unclassified: "미분류" }[group];
}

export default function LibraryExplorer({ folders, entries, preferences, navigation, onNavigationChange, onOpenEntry, onCreateFolder, onRenameFolder, onMoveFolder, onMoveEntries, onUpdateEntries, onDeleteFolder }: LibraryExplorerProps) {
  const libraryPreferences = normalizeLibraryPreferences(preferences ?? DEFAULT_LIBRARY_PREFERENCES);
  const [subject, setSubject] = useState<string | null>(navigation?.subject ?? null); const [course, setCourse] = useState<string | null>(navigation?.course ?? null); const [unit, setUnit] = useState<string | null>(navigation?.unit ?? null);
  const [resourceGroup, setResourceGroup] = useState<ResourceGroup>(() => groupForNavigation(navigation)); const [search, setSearch] = useState(""); const [sort, setSort] = useState<SortKey>("updated");
  const [bulkError, setBulkError] = useState("");
  const [bulkPending, setBulkPending] = useState(false);
  const [tagInput, setTagInput] = useState("");
  const [folderTarget, setFolderTarget] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [unitHomeOpen, setUnitHomeOpen] = useState(Boolean(navigation?.unit && groupForNavigation(navigation) === "all"));
  const [classificationOpen, setClassificationOpen] = useState(false);
  const [classificationDraft, setClassificationDraft] = useState<LearningResourceClassification>({});
  const [clearFields, setClearFields] = useState<Set<keyof LearningResourceClassification>>(new Set());
  const [showFolders, setShowFolders] = useState(libraryPreferences.showUserFolders); const [currentFolderId, setCurrentFolderId] = useState<string | undefined>(); const [folderExpanded, setFolderExpanded] = useState<Set<string>>(new Set());
  const [previousShowUserFolders, setPreviousShowUserFolders] = useState(libraryPreferences.showUserFolders);
  if (libraryPreferences.showUserFolders !== previousShowUserFolders) {
    setPreviousShowUserFolders(libraryPreferences.showUserFolders);
    setShowFolders(libraryPreferences.showUserFolders);
  }
  const [previousNavigation, setPreviousNavigation] = useState(navigation);
  if (navigation !== previousNavigation) {
    setPreviousNavigation(navigation);
    if (navigation) {
      setSubject(navigation.subject ?? null); setCourse(navigation.course ?? null); setUnit(navigation.unit ?? null); setResourceGroup(groupForNavigation(navigation)); setUnitHomeOpen(Boolean(navigation.unit && groupForNavigation(navigation) === "all"));
    }
  }
  const updateNavigation = useCallback((next: { subject?: string | null; course?: string | null; unit?: string | null; group?: ResourceGroup }) => {
    const nextSubject = next.subject === undefined ? subject : next.subject;
    const nextCourse = next.course === undefined ? course : next.course;
    const nextUnit = next.unit === undefined ? unit : next.unit;
    const nextGroup = next.group ?? resourceGroup;
    setCurrentFolderId(undefined);
    if (!nextUnit || (next.group && next.group !== "all")) setUnitHomeOpen(false);
    setSubject(nextSubject); setCourse(nextCourse); setUnit(nextUnit); setResourceGroup(nextGroup);
    onNavigationChange?.({ subject: nextSubject ?? undefined, course: nextCourse ?? undefined, unit: nextUnit ?? undefined, group: nextGroup });
  }, [course, onNavigationChange, resourceGroup, subject, unit]);
  const projections = useMemo(() => entries.map((entry) => projectLibraryResource(entry, libraryPreferences)), [entries, libraryPreferences]);
  const subjects = useMemo(() => [...new Set(projections.map((item) => item.classification.subject))].sort((a, b) => a.localeCompare(b, "ko")), [projections]);
  const courses = useMemo(() => {
    const candidates = projections.filter((item) => !subject || item.classification.subject === subject);
    return [...new Set(candidates.map((item) => item.classification.course).filter(Boolean))].sort((left, right) => {
      const leftItem = candidates.find((item) => item.classification.course === left);
      const rightItem = candidates.find((item) => item.classification.course === right);
      return leftItem && rightItem
        ? compareLibraryClassifications(leftItem.classification, rightItem.classification, left ?? "", right ?? "")
        : (left ?? "").localeCompare(right ?? "", "ko");
    }) as string[];
  }, [projections, subject]);
  const units = useMemo(() => {
    const candidates = projections.filter((item) => (!subject || item.classification.subject === subject) && (!course || item.classification.course === course));
    return [...new Set(candidates.map((item) => item.classification.unit).filter(Boolean))].sort((left, right) => {
      const leftItem = candidates.find((item) => item.classification.unit === left);
      const rightItem = candidates.find((item) => item.classification.unit === right);
      return leftItem && rightItem
        ? compareLibraryClassifications(leftItem.classification, rightItem.classification, left ?? "", right ?? "")
        : (left ?? "").localeCompare(right ?? "", "ko");
    }) as string[];
  }, [course, projections, subject]);
  const currentFolder = folders.find(folder => folder.id === currentFolderId);
  const query = search.trim().toLocaleLowerCase("ko");
  const visible = useMemo(() => projections.filter((item) => {
    const c = item.classification;
    if (currentFolder) {
      if (item.entry.folderId !== currentFolder.id) return false;
    } else {
      if (subject && c.subject !== subject) return false;
      if (course && c.course !== course) return false;
      if (unit && c.unit !== unit) return false;
      if (resourceGroup === "lectures" && item.group !== "특강") return false;
      if (resourceGroup === "problems" && item.group === "특강") return false;
      if (resourceGroup === "past" && item.group !== "기출") return false;
      if (resourceGroup === "nset" && item.group !== "N제") return false;
      if (resourceGroup === "mocks" && item.group !== "모의고사") return false;
      if (resourceGroup === "unclassified" && item.group !== "미분류") return false;
    }
    return !query || `${item.entry.title} ${item.entry.subject} ${c.unit ?? ""} ${item.entry.tags.join(" ")}`.toLocaleLowerCase("ko").includes(query);
  }).sort((a, b) => {
    if (sort === "name") return a.entry.title.localeCompare(b.entry.title, "ko");
    if (sort === "created") return b.entry.createdAt.localeCompare(a.entry.createdAt);
    if (sort === "type") return resourceTypeLabel(a.classification.resourceType).localeCompare(resourceTypeLabel(b.classification.resourceType), "ko");
    return b.entry.updatedAt.localeCompare(a.entry.updatedAt) || compareLibraryClassifications(a.classification, b.classification, a.entry.id, b.entry.id);
  }), [course, currentFolder, projections, resourceGroup, query, sort, subject, unit]);
  const toggleFolder = (id: string) => setFolderExpanded((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
  const renderFolders = (parentId?: string) => childrenOf(folders, parentId).map((folder) => {
    const children = childrenOf(folders, folder.id);
    const open = folderExpanded.has(folder.id);
    const toggleLabel = `${folder.name} ${open ? "접기" : "펼치기"}`;
    return <li key={folder.id} className="library-folder-row">
      {children.length ? (
        <IconButton className="library-folder-toggle" size="compact" label={toggleLabel} title={toggleLabel}
          aria-expanded={open} onClick={() => toggleFolder(folder.id)}>
          {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
        </IconButton>
      ) : <Folder className="library-folder-icon" size={16} aria-hidden="true" />}
      <button type="button" className="library-folder-name" aria-current={currentFolder === folder ? "location" : undefined}
        title={folder.name} onClick={() => setCurrentFolderId(folder.id)} onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          const entryIds = event.dataTransfer.getData("application/x-entry-ids").split(",").filter(Boolean);
          const movedFolderId = event.dataTransfer.getData("application/x-folder-id");
          if (entryIds.length) void runBulk(async () => { await onMoveEntries(entryIds, folder.id); });
          else if (movedFolderId) {
            const moved = folders.find((item) => item.id === movedFolderId);
            if (moved) onMoveFolder(moved, folder.id);
          }
        }}>
        {folder.name}
      </button>
      <span className="library-folder-actions">
        <IconButton size="compact" label={`${folder.name} 이름 변경`} title="이름 변경" onClick={() => onRenameFolder(folder)}><Pencil size={15} /></IconButton>
        <IconButton size="compact" label={`${folder.name} 삭제`} title="삭제" onClick={() => onDeleteFolder(folder)}><Trash2 size={15} /></IconButton>
      </span>
      {open && children.length ? <ul>{renderFolders(folder.id)}</ul> : null}
    </li>;
  });
  const unitProjections = projections.filter((item) => (!subject || item.classification.subject === subject) && (!course || item.classification.course === course) && (!unit || item.classification.unit === unit));
  const unitHome = useMemo(() => ({
    lectures: unitProjections.filter((item) => item.group === "특강"),
    past: unitProjections.filter((item) => item.group === "기출"),
    nset: unitProjections.filter((item) => item.group === "N제"),
    recent: [...unitProjections].sort((a, b) => b.entry.updatedAt.localeCompare(a.entry.updatedAt)).slice(0, 5),
  }), [unitProjections]);
  const openClassification = () => {
    const selected = entries.filter((entry) => selectedIds.has(entry.id));
    const values = (field: keyof LearningResourceClassification) => [...new Set(selected.map((entry) => entry.resourceClassification?.[field]).filter((value): value is string | number => typeof value === "string" || typeof value === "number"))];
    const next: LearningResourceClassification = {};
    (["subject", "course", "majorUnit", "unit", "subunit", "resourceType", "courseOrder", "majorUnitOrder", "unitOrder", "subunitOrder"] as Array<keyof LearningResourceClassification>).forEach((field) => {
      const fieldValues = values(field);
      if (fieldValues.length === 1) next[field] = fieldValues[0] as never;
    });
    setClassificationDraft(next); setClearFields(new Set()); setClassificationOpen(true);
  };
  const saveClassification = async () => {
    if (!onUpdateEntries || selectedIds.size === 0) return;
    const changed = Object.fromEntries(Object.entries(classificationDraft)
      .filter(([, value]) => value !== undefined && value !== "")
      .map(([field, value]) => [field, typeof value === "string" ? value.trim() : value])
      .filter(([, value]) => value !== ""));
    await runBulk(async () => {
      await onUpdateEntries([...selectedIds], entry => ({
        ...(typeof changed.subject === "string" && changed.subject.trim() && !clearFields.has("subject") ? { subject: changed.subject.trim() } : {}),
        resourceClassification: { ...entry.resourceClassification, ...changed, ...Object.fromEntries([...clearFields].map(field => [field, undefined])) },
      }));
      setClassificationOpen(false);
      setSelectedIds(new Set());
    });
  };
  const runBulk = async (action: () => Promise<void>) => {
    if (bulkPending) return;
    setBulkPending(true);
    setBulkError("");
    try { await action(); }
    catch (error) { setBulkError(String(error)); }
    finally { setBulkPending(false); }
  };
  const updateTags = (remove: boolean) => void runBulk(async () => {
    const tags = tagInput.split(",").map(tag => tag.trim()).filter(Boolean);
    if (!onUpdateEntries || !tags.length) return;
    await onUpdateEntries([...selectedIds], entry => ({
      tags: remove ? entry.tags.filter(tag => !tags.includes(tag)) : [...new Set([...entry.tags, ...tags])],
    }));
    setTagInput("");
  });
  const visibleGroups: ResourceGroup[] = ["all", "lectures", "problems", "past", "nset", ...(libraryPreferences.separateMockExams ? ["mocks" as const] : []), "unclassified"];
  const showUnitHome = !currentFolder && unitHomeOpen && unit && !query;
  const listTitle = unit ?? course ?? subject ?? (query ? "검색 결과" : sort === "updated" ? "최근 자료" : "전체 자료");
  const openAll = () => updateNavigation({ subject: null, course: null, unit: null, group: "all" });
  const folderToggle = showFolders ? "사용자 폴더 접기" : "사용자 폴더 표시";
  const renderEntry = ({ entry }: { entry: LibraryResourceEntry }) => (
    <EntryRow key={entry.id} entry={entry} separateMockExams={libraryPreferences.separateMockExams}
      selected={selectedIds.has(entry.id)} onOpen={() => onOpenEntry(entry.id)}
      onSelect={() => setSelectedIds((current) => {
        const next = new Set(current);
        if (next.has(entry.id)) next.delete(entry.id);
        else next.add(entry.id);
        return next;
      })}
    />
  );
  return <LibraryRowContext.Provider value={{ displayMode: libraryPreferences.displayMode ?? "standard", folders, onFavorite: onUpdateEntries ? async (entry) => { await onUpdateEntries([entry.id], { libraryFavorite: !entry.libraryFavorite }); } : undefined, onClassify: (entryId) => { setSelectedIds(new Set([entryId])); setClassificationDraft(entries.find((entry) => entry.id === entryId)?.resourceClassification ?? {}); setClearFields(new Set()); setClassificationOpen(true); }, onMoveToFolder: (entryId, folderId) => void runBulk(async () => { await onMoveEntries([entryId], folderId); }) }}><section className="library-explorer" aria-label="학습 자료 보관함">
    <aside className="library-subject-pane">
      <header className="library-pane-header">
        <h2>보관함</h2>
        <IconButton label="새 폴더" title="새 폴더" onClick={() => onCreateFolder(currentFolder?.id)}><FolderPlus size={18} /></IconButton>
      </header>
      <button type="button" className="library-nav-item" aria-current={!currentFolder && !subject && !course && !unit ? "location" : undefined} onClick={openAll}>
        전체 자료 <span>{entries.length}</span>
      </button>
      {subjects.length > 0 && <nav aria-label="과목 목록">
        <h3>과목</h3>
        {subjects.map((item) => (
          <button type="button" key={item} className="library-nav-item"
            aria-current={!currentFolder && subject === item ? "location" : undefined}
            onClick={() => updateNavigation({ subject: item, course: null, unit: null, group: "all" })}>
            {item}<span>{projections.filter((p) => p.classification.subject === item).length}</span>
          </button>
        ))}
      </nav>}
      {libraryPreferences.showUserFolders && folders.length > 0 && <section className="library-user-folders">
        <div className="library-section-heading">
          <h3>사용자 폴더</h3>
          <IconButton label={folderToggle} title={folderToggle} size="compact" aria-expanded={showFolders} onClick={() => setShowFolders(!showFolders)}>
            {showFolders ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
          </IconButton>
        </div>
        {showFolders && <ul>{renderFolders()}</ul>}
      </section>}
    </aside>
    <main className="library-resource-pane">
      <header className="library-resource-toolbar">
        <div className="library-list-heading">
          {currentFolder ? (
            <button type="button" className="library-return" onClick={() => setCurrentFolderId(undefined)}>
              <ArrowLeft size={16} aria-hidden="true" />단원 탐색으로 돌아가기
            </button>
          ) : (subject || course || unit) && <nav aria-label="보관함 경로">
            <button type="button" onClick={openAll}>보관함</button>
            <ChevronRight size={15} aria-hidden="true" />
            {subject && (course || unit) && <>
              <button type="button" onClick={() => updateNavigation({ course: null, unit: null, group: "all" })}>{subject}</button>
              <ChevronRight size={15} aria-hidden="true" />
            </>}
            {course && unit && <>
              <button type="button" onClick={() => updateNavigation({ unit: null, group: "all" })}>{course}</button>
              <ChevronRight size={15} aria-hidden="true" />
            </>}
          </nav>}
          <h2>{currentFolder ? folderPath(currentFolder, folders).join(" / ") : listTitle}</h2>
          <span>{visible.length.toLocaleString()}개</span>
        </div>
        <div className="library-toolbar-controls ui-filter-fields">
          <SearchField ariaLabel="보관함 검색" value={search} onChange={setSearch} placeholder="자료 검색" />
          <label>정렬
            <select value={sort} onChange={(event) => setSort(event.target.value as SortKey)}>
              <option value="updated">최근 수정</option>
              <option value="name">이름</option>
              <option value="created">추가일</option>
              <option value="type">자료 유형</option>
            </select>
          </label>
        </div>
      </header>
      {!currentFolder && !query && subject && !course && courses.length > 0 && <section className="library-unit-outline">
        <p>과목의 강의와 문제를 단원별로 탐색합니다.</p>
        {courses.map((item) => (
          <button type="button" key={item} onClick={() => updateNavigation({ course: item, unit: null, group: "all" })}>
            {item}<span>{projections.filter((p) => p.classification.course === item && p.classification.subject === subject).length}개 자료</span>
          </button>
        ))}
      </section>}
      {!currentFolder && !query && course && !unit && units.length > 0 && <section className="library-unit-outline">
        {units.map((item) => (
          <button type="button" key={item} onClick={() => {
            const group = libraryPreferences.defaultUnitView === "lectures" ? "lectures" : libraryPreferences.defaultUnitView === "problems" ? "problems" : "all";
            setUnitHomeOpen(group === "all");
            updateNavigation({ unit: item, group });
          }}>
            {item}<span>{projections.filter((p) => p.classification.unit === item && p.classification.course === course).length}개 자료</span>
          </button>
        ))}
      </section>}
      {!currentFolder && unit && <div className="library-group-tabs" role="tablist" aria-label="단원 자료 유형">
        {visibleGroups.map((group) => (
          <button type="button" role="tab" aria-selected={resourceGroup === group && !showUnitHome} key={group}
            onClick={() => { setUnitHomeOpen(false); updateNavigation({ group }); }}>
            {groupLabel(group)}
          </button>
        ))}
      </div>}
      {!showUnitHome && visible.length > 0 && <Button type="button" size="compact" disabled={bulkPending} onClick={() => setSelectedIds(new Set(visible.map(({ entry }) => entry.id)))}>현재 결과 전체 선택</Button>}
      {bulkError && !classificationOpen && <p role="alert">{bulkError}</p>}
      {selectedIds.size > 0 && <div className="library-selection-bar" role="region" aria-label="자료 일괄 작업">
        <span>{selectedIds.size}개 자료 선택됨</span>
        <label>일괄 태그 <input value={tagInput} placeholder="쉼표로 구분" onChange={event => setTagInput(event.target.value)} disabled={bulkPending} /></label>
        <Button type="button" size="compact" disabled={bulkPending || !tagInput.trim() || !onUpdateEntries} onClick={() => updateTags(false)}>태그 추가</Button>
        <Button type="button" size="compact" disabled={bulkPending || !tagInput.trim() || !onUpdateEntries} onClick={() => updateTags(true)}>태그 제거</Button>
        <Button type="button" size="compact" disabled={bulkPending || !onUpdateEntries} onClick={() => void runBulk(async () => { await onUpdateEntries?.([...selectedIds], { libraryFavorite: true }); })}>즐겨찾기 추가</Button>
        <label>이동할 폴더 <select value={folderTarget} disabled={bulkPending} onChange={event => setFolderTarget(event.target.value)}>
          <option value="">폴더 없음</option>
          {folders.map(folder => <option key={folder.id} value={folder.id}>{folderPath(folder, folders).join(" / ")}</option>)}
        </select></label>
        <Button type="button" size="compact" disabled={bulkPending} onClick={() => void runBulk(async () => { await onMoveEntries([...selectedIds], folderTarget || undefined); })}>폴더 이동</Button>
        <Button type="button" variant="primary" size="compact" onClick={openClassification} disabled={bulkPending || !onUpdateEntries}>분류 편집</Button>
        <Button type="button" size="compact" disabled={bulkPending} onClick={() => setSelectedIds(new Set())}>선택 해제</Button>
      </div>}
      {showUnitHome ? (
        <section className="library-unit-home" aria-label={`${unit} 단원 홈`}>
          <p>이어서 볼 자료와 단원별 학습 자료를 빠르게 엽니다.</p>
          <div className="library-unit-home-summary">
            <span>특강 {unitHome.lectures.length}개</span>
            <span>기출 {unitHome.past.length}개</span>
            <span>N제 {unitHome.nset.length}개</span>
          </div>
          <h3>최근 본 자료</h3>
          <div className="library-unit-home-list">{unitHome.recent.map(renderEntry)}</div>
          <Button type="button" size="compact" onClick={() => setUnitHomeOpen(false)}>전체 자료 보기</Button>
        </section>
      ) : (
        <section className={`library-resource-list library-resource-list--${libraryPreferences.listDensity}`} aria-label="자료 목록">
          {visible.length ? visible.map(renderEntry) : (
            <div className="ui-workspace-empty" role="status">
              <p>{query ? "검색 조건에 맞는 자료가 없습니다." : "이 위치에 표시할 자료가 없습니다."}</p>
            </div>
          )}
        </section>
      )}
    </main>
    <Dialog open={classificationOpen} onClose={() => { if (!bulkPending) setClassificationOpen(false); }} ariaLabel="자료 분류 편집" size="lg"><header className="modal-head"><h2>자료 분류 편집</h2><p>{selectedIds.size}개 자료에 적용</p></header><div className="library-classification-form">{([['subject','과목'],['course','교육과정'],['majorUnit','대단원'],['unit','단원'],['subunit','소단원']] as const).map(([field, label]) => <label key={field}>{label}<input value={String(classificationDraft[field] ?? "")} placeholder="변경하지 않으면 기존 값 유지" onChange={(event) => { setClassificationDraft((current) => ({ ...current, [field]: event.target.value })); setClearFields((current) => { const next = new Set(current); next.delete(field); return next; }); }} /><Button type="button" size="compact" onClick={() => setClearFields((current) => { const next = new Set(current); if (next.has(field)) next.delete(field); else next.add(field); return next; })}>{clearFields.has(field) ? "분류 해제 예정" : "분류 해제"}</Button></label>)}<label>자료 유형<select value={String(classificationDraft.resourceType ?? "")} onChange={(event) => { setClassificationDraft((current) => ({ ...current, resourceType: event.target.value as LearningResourceClassification["resourceType"] })); setClearFields((current) => { const next = new Set(current); next.delete("resourceType"); return next; }); }}><option value="">변경하지 않음</option>{Object.entries({ past_collection: "기출", official_mock: "공식 모의고사", education_office_mock: "공식 모의고사", nset: "N제", problem_set: "문제 세트", private_mock: "사설 모의고사", lecture: "특강", other: "미분류" }).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select><Button type="button" size="compact" onClick={() => setClearFields((current) => { const next = new Set(current); if (next.has("resourceType")) next.delete("resourceType"); else next.add("resourceType"); return next; })}>{clearFields.has("resourceType") ? "분류 해제 예정" : "분류 해제"}</Button></label><fieldset><legend>계층 정렬 순서</legend>{([['courseOrder','교육과정'],['majorUnitOrder','대단원'],['unitOrder','단원'],['subunitOrder','소단원']] as const).map(([field, label]) => <label key={field}>{label}<input type="number" min="0" step="1" value={classificationDraft[field] == null ? "" : String(classificationDraft[field])} placeholder="자동 정렬" onChange={(event) => { const value = event.target.value; setClassificationDraft((current) => ({ ...current, [field]: value === "" ? undefined : Number(value) })); }} /><Button type="button" size="compact" onClick={() => setClearFields((current) => { const next = new Set(current); if (next.has(field)) next.delete(field); else next.add(field); return next; })}>{clearFields.has(field) ? "순서 해제 예정" : "순서 해제"}</Button></label>)}</fieldset></div>{bulkError && <p role="alert">{bulkError}</p>}<footer className="modal-actions"><Button type="button" disabled={bulkPending} onClick={() => setClassificationOpen(false)}>취소</Button><Button type="button" variant="primary" onClick={() => void saveClassification()} disabled={!onUpdateEntries || bulkPending}>{bulkPending ? "저장 중…" : "저장"}</Button></footer></Dialog>
  </section></LibraryRowContext.Provider>;
}
