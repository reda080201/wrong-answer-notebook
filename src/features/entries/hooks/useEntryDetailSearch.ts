import { useEffect, useMemo, useRef, useState } from "react";
import type { QuestionBlock } from "../../../utils/textLayout";
import type { ResolvedEntryQuestion } from "../../../utils/entryQuestions";

interface EntryDetailSearchOptions {
  entryId: string;
  structured: boolean;
  canOpenWithShortcut: boolean;
  questionAnchors: QuestionBlock[];
  resolvedSheetQuestions: ResolvedEntryQuestion[];
  scrollToQuestion: (start: number) => void;
}

export function useEntryDetailSearch({
  entryId,
  structured,
  canOpenWithShortcut,
  questionAnchors,
  resolvedSheetQuestions,
  scrollToQuestion,
}: EntryDetailSearchOptions) {
  const [sheetSearch, setSheetSearch] = useState("");
  const [sheetSearchOpen, setSheetSearchOpen] = useState(false);
  const [activeSearchIndex, setActiveSearchIndex] = useState(0);
  const sheetSearchTriggerRef = useRef<HTMLButtonElement>(null);
  const sheetSearchInputRef = useRef<HTMLInputElement>(null);

  const sheetMatches = useMemo(() => {
    const q = sheetSearch.trim().toLowerCase();
    if (!q) return [];
    if (structured) {
      return questionAnchors.filter((_block, index) => {
        const question = resolvedSheetQuestions[index];
        return `${question?.questionNumber ?? ""} ${question?.questionText ?? ""} ${question?.conditions.join(" ") ?? ""} ${question?.equations.join(" ") ?? ""} ${question?.choices.join(" ") ?? ""} ${
          question?.contentSegments
            ?.filter((segment) => segment.type === "table")
            .flatMap((segment) => segment.rows.flat())
            .join(" ") ?? ""
        }`
          .toLowerCase()
          .includes(q);
      });
    }
    return questionAnchors.filter((block) =>
      `${block.numberLabel} ${block.body} ${block.choices.map((choice) => choice.text).join(" ")}`
        .toLowerCase()
        .includes(q),
    );
  }, [structured, questionAnchors, resolvedSheetQuestions, sheetSearch]);
  const searchKey = JSON.stringify([entryId, sheetSearch]);
  const [previousSearchKey, setPreviousSearchKey] = useState(searchKey);
  if (previousSearchKey !== searchKey) {
    setPreviousSearchKey(searchKey);
    setActiveSearchIndex(0);
  }

  useEffect(() => {
    if (!sheetSearchOpen) return undefined;
    const frame = window.requestAnimationFrame(() => sheetSearchInputRef.current?.focus());
    const closeSearch = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setSheetSearchOpen(false);
        sheetSearchTriggerRef.current?.focus();
      }
    };
    document.addEventListener("keydown", closeSearch);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("keydown", closeSearch);
    };
  }, [sheetSearchOpen]);

  useEffect(() => {
    if (!canOpenWithShortcut) return undefined;
    const openSearch = (event: KeyboardEvent) => {
      if (event.defaultPrevented || document.querySelector('[role="dialog"]')) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
        event.preventDefault();
        setSheetSearchOpen(true);
      }
    };
    document.addEventListener("keydown", openSearch);
    return () => document.removeEventListener("keydown", openSearch);
  }, [canOpenWithShortcut]);

  const moveSearch = (delta: number) => {
    if (sheetMatches.length === 0) return;
    const nextIndex = (activeSearchIndex + delta + sheetMatches.length) % sheetMatches.length;
    setActiveSearchIndex(nextIndex);
    const match = sheetMatches[nextIndex];
    if (match?.kind === "question") scrollToQuestion(match.start);
  };

  return {
    sheetSearch,
    setSheetSearch,
    sheetSearchOpen,
    setSheetSearchOpen,
    sheetSearchTriggerRef,
    sheetSearchInputRef,
    sheetMatches,
    activeSearchIndex,
    moveSearch,
  };
}
