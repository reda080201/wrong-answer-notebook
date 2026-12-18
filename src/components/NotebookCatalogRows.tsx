import { useLayoutEffect, useRef, useState } from "react";
import type { NotebookEntrySummary } from "../services/storageBackend";
import { getListNavigationIndex } from "../shared/ui/listKeyboardNavigation";

const ROW_HEIGHT = 76;
const OVERSCAN = 7;

export default function NotebookCatalogRows({ items, selectedId, onSelect }: {
  items: NotebookEntrySummary[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<number | null>(null);
  const [window, setWindow] = useState({ start: 0, end: 30 });
  const virtual = items.length > 45;
  useLayoutEffect(() => {
    const list = root.current;
    const scroller = list?.closest(".entry-list");
    if (!virtual || !list || !scroller) return;
    const update = () => {
      const top = scroller.getBoundingClientRect().top - list.getBoundingClientRect().top;
      const start = Math.max(0, Math.min(items.length - 1, Math.floor(top / ROW_HEIGHT) - OVERSCAN));
      const end = Math.min(items.length, Math.ceil((top + scroller.clientHeight) / ROW_HEIGHT) + OVERSCAN);
      setWindow(previous => previous.start === start && previous.end === end ? previous : { start, end: Math.max(start, end) });
    };
    update();
    const resize = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(update);
    resize?.observe(scroller);
    resize?.observe(list);
    scroller.addEventListener("scroll", update, { passive: true });
    return () => { resize?.disconnect(); scroller.removeEventListener("scroll", update); };
  }, [items.length, virtual]);
  const start = virtual ? Math.min(window.start, items.length) : 0;
  const end = virtual ? Math.min(window.end, items.length) : items.length;
  useLayoutEffect(() => {
    const index = pendingFocus.current;
    if (index === null || index < start || index >= end) return;
    pendingFocus.current = null;
    root.current?.querySelector<HTMLButtonElement>(`[data-catalog-index="${index}"]`)?.focus();
  }, [start, end]);

  return <div ref={root} style={virtual ? { paddingTop: start * ROW_HEIGHT, paddingBottom: (items.length - end) * ROW_HEIGHT } : undefined}
    onKeyDown={(event) => {
      const target = event.target;
      if (!(target instanceof HTMLButtonElement) || target.dataset.catalogIndex === undefined) return;
      const index = getListNavigationIndex(event, Number(target.dataset.catalogIndex), items.length);
      if (index === undefined) return;
      event.preventDefault();
      const list = event.currentTarget;
      const button = list.querySelector<HTMLButtonElement>(`[data-catalog-index="${index}"]`);
      if (button) {
        button.focus();
        return;
      }
      const scroller = list.closest<HTMLElement>(".entry-list");
      if (!scroller) return;
      pendingFocus.current = index;
      scroller.scrollTop += list.getBoundingClientRect().top - scroller.getBoundingClientRect().top + index * ROW_HEIGHT;
    }}>
    {items.slice(start, end).map((item, index) => <article
      className={`entry-card${selectedId === item.id ? " selected" : ""}`}
      key={`${item.id}:${index + start}`} style={virtual ? { height: ROW_HEIGHT, marginBlock: 0, overflow: "hidden" } : undefined}>
      <button type="button" className="entry-card__main entry-card__main--preview" data-catalog-index={index + start} onClick={() => onSelect(item.id)}
        aria-current={selectedId === item.id ? "page" : undefined}>
        <p className="entry-card-question">{item.title}</p>
        <span className="entry-card-meta">{item.subject}</span>
      </button>
    </article>)}
  </div>;
}
