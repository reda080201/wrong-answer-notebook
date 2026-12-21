import { useEffect, useRef, useState } from "react";
import { getImageUrl } from "../api";
import type { Annotation, AnnotationTool } from "../types";
import { createImageAnnotation } from "../utils/annotations";

export default function AnnotatableImage({
  filename,
  annotations,
  memoMode,
  activeTool,
  onAnnotationsChange,
  allAnnotations,
}: {
  filename: string;
  annotations: Annotation[];
  memoMode: boolean;
  activeTool: AnnotationTool | "erase";
  onAnnotationsChange: (next: Annotation[]) => void;
  allAnnotations: Annotation[];
}) {
  const [src, setSrc] = useState("");
  const [imageError, setImageError] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const [drawing, setDrawing] = useState<{
    x: number;
    y: number;
    w: number;
    h: number;
  } | null>(null);
  const startRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    // Both callers key this image by filename, without remounting the question.
    getImageUrl(filename)
      .then((url) => {
        if (!cancelled) {
          setSrc(url);
          if (!url) setImageError(true);
        }
      })
      .catch(() => {
        if (!cancelled) setImageError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [filename]);

  const imgAnnotations = annotations.filter(
    (a): a is Extract<Annotation, { kind: "image" }> => a.kind === "image" && a.imageId === filename,
  );

  const toNorm = (clientX: number, clientY: number) => {
    const el = containerRef.current;
    if (!el) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (!memoMode || activeTool === "erase") return;
    const { x, y } = toNorm(e.clientX, e.clientY);
    startRef.current = { x, y };
    setDrawing({ x, y, w: 0, h: 0 });
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!startRef.current || !drawing) return;
    const { x: x2, y: y2 } = toNorm(e.clientX, e.clientY);
    const x = Math.min(startRef.current.x, x2);
    const y = Math.min(startRef.current.y, y2);
    const w = Math.abs(x2 - startRef.current.x);
    const h = Math.abs(y2 - startRef.current.y);
    setDrawing({ x, y, w, h });
  };

  const finishDraw = () => {
    if (!drawing || !startRef.current) {
      setDrawing(null);
      startRef.current = null;
      return;
    }
    if (drawing.w > 0.01 && drawing.h > 0.01 && activeTool !== "erase") {
      const ann = createImageAnnotation(filename, drawing.x, drawing.y, drawing.w, drawing.h, activeTool);
      onAnnotationsChange([...allAnnotations, ann]);
    }
    setDrawing(null);
    startRef.current = null;
  };

  const handleEraseClick = (annId: string) => {
    if (memoMode && activeTool === "erase") {
      onAnnotationsChange(allAnnotations.filter((a) => a.id !== annId));
    }
  };

  const handleEraseKeyDown = (event: React.KeyboardEvent, annId: string) => {
    if (memoMode && activeTool === "erase" && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      handleEraseClick(annId);
    }
  };

  if (imageError) {
    return <div className="image-fill-error">이미지를 불러올 수 없습니다</div>;
  }

  if (!src) return <div className="image-fill-loading" data-image-loading="true" />;

  return (
    <div ref={containerRef} className={`image-fill-wrap ${memoMode ? "memo-active" : ""}`}>
      <img src={src} alt="문제 이미지" className="image-fill-img" draggable={false} loading="lazy" />
      {imgAnnotations.map((ann) => (
        <div
          key={ann.id}
          className={`image-ann image-ann--${ann.tool}`}
          style={{
            left: `${ann.x * 100}%`,
            top: `${ann.y * 100}%`,
            width: `${ann.width * 100}%`,
            height: `${ann.height * 100}%`,
          }}
          role={memoMode && activeTool === "erase" ? "button" : undefined}
          tabIndex={memoMode && activeTool === "erase" ? 0 : undefined}
          aria-label={memoMode && activeTool === "erase" ? "이미지 주석 지우기" : undefined}
          onClick={() => handleEraseClick(ann.id)}
          onKeyDown={(event) => handleEraseKeyDown(event, ann.id)}
        />
      ))}
      {drawing && activeTool !== "erase" && (
        <div
          className={`image-ann image-ann--${activeTool} image-ann--draft`}
          style={{
            left: `${drawing.x * 100}%`,
            top: `${drawing.y * 100}%`,
            width: `${drawing.w * 100}%`,
            height: `${drawing.h * 100}%`,
          }}
        />
      )}
      {memoMode && activeTool !== "erase" && (
        <div
          className="image-draw-layer"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishDraw}
          onPointerCancel={() => {
            startRef.current = null;
            setDrawing(null);
          }}
          onPointerLeave={finishDraw}
        />
      )}
    </div>
  );
}
