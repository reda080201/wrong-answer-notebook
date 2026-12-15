import { useLayoutEffect, useRef, useState } from "react";
import type { NotebookEntrySummary } from "../services/storageBackend";

const ROW_HEIGHT = 76;
const OVERSCAN = 7;

export default function NotebookCatalogRows({ items, selectedId, onSelect }: {
  items: NotebookEntrySummary[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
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
  return <div ref={root} style={virtual ? { paddingTop: start * ROW_HEIGHT, paddingBottom: (items.length - end) * ROW_HEIGHT } : undefined}>
    {items.slice(start, end).map((item, index) => <article
      className={`entry-card${selectedId === item.id ? " selected" : ""}`}
      key={`${item.id}:${index + start}`} style={virtual ? { height: ROW_HEIGHT, marginBlock: 0, overflow: "hidden" } : undefined}>
      <button type="button" className="entry-card__main entry-card__main--preview" onClick={() => onSelect(item.id)}
        aria-current={selectedId === item.id ? "page" : undefined}>
        <p className="entry-card-question">{item.title}</p>
        <span className="entry-card-meta">{item.subject}</span>
      </button>
    </article>)}
  </div>;
}
