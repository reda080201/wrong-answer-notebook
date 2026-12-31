import { useEffect, useRef, useState } from "react";
import { GripVertical } from "lucide-react";

interface SubjectListProps {
  subjectOrder: string[];
  subjectFilter: string | null;
  subjectCounts: Record<string, number>;
  totalCount: number;
  onSelect: (subject: string | null) => void;
  onReorder: (fromIndex: number, toIndex: number) => void;
}

export default function SubjectList({
  subjectOrder,
  subjectFilter,
  subjectCounts,
  totalCount,
  onSelect,
  onReorder,
}: SubjectListProps) {
  const optionsRef = useRef<HTMLDivElement>(null);
  useEffect(() => { optionsRef.current?.querySelector<HTMLElement>(".subject-item.active")?.scrollIntoView({ block: "nearest" }); }, [subjectFilter]);
  const [manageOrder, setManageOrder] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);

  const handleDrop = (toIndex: number) => {
    if (dragIndex !== null && dragIndex !== toIndex) {
      onReorder(dragIndex, toIndex);
    }
    setDragIndex(null);
    setOverIndex(null);
  };

  return (
    <nav className="subject-list" aria-label="과목 선택">
      <div className="subject-list-heading"><span>과목</span><button type="button" className="btn-ghost btn-sm" aria-pressed={manageOrder} onClick={() => setManageOrder((value) => !value)}>{manageOrder ? "관리 완료" : "관리"}</button></div>
      <div ref={optionsRef} className="subject-list-options">
      <button
        type="button"
        className={`subject-item ${!subjectFilter ? "active" : ""}`}
        aria-pressed={!subjectFilter}
        onClick={() => onSelect(null)}
      >
        <span>전체</span>
        <span className="subject-count">{totalCount}</span>
      </button>

      {subjectOrder.map((s, index) => (
        <div
          key={s}
          className={`subject-row ${overIndex === index ? "drag-over" : ""} ${dragIndex === index ? "dragging" : ""}`}
          draggable={manageOrder}
          onDragStart={() => { if (manageOrder) setDragIndex(index); }}
          onDragEnd={() => {
            setDragIndex(null);
            setOverIndex(null);
          }}
          onDragOver={(e) => {
            if (!manageOrder) return;
            e.preventDefault();
            setOverIndex(index);
          }}
          onDragLeave={() => { if (manageOrder) setOverIndex((v) => (v === index ? null : v)); }}
          onDrop={(e) => {
            if (!manageOrder) return;
            e.preventDefault();
            handleDrop(index);
          }}
        >
          <button
            type="button"
            className={`subject-item ${subjectFilter === s ? "active" : ""}`}
            aria-pressed={subjectFilter === s}
            onClick={() => onSelect(subjectFilter === s ? null : s)}
          >
            {manageOrder && <GripVertical className="subject-drag-handle" size={16} aria-hidden="true" />}
            <span>{s}</span>
            <span className="subject-count">{subjectCounts[s] ?? 0}</span>
          </button>
          {manageOrder && <div className="subject-order-actions">
            <button type="button" aria-label={s + " 위로 이동"} aria-disabled={index === 0} onClick={() => { if (index > 0) onReorder(index, index - 1); }}>↑</button>
            <button type="button" aria-label={s + " 아래로 이동"} aria-disabled={index === subjectOrder.length - 1} onClick={() => { if (index < subjectOrder.length - 1) onReorder(index, index + 1); }}>↓</button>
          </div>}
        </div>
      ))}

      </div>
      {manageOrder && <p className="subject-hint">드래그하거나 위·아래 버튼으로 순서를 바꿀 수 있습니다</p>}
    </nav>
  );
}
