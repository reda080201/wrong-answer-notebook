import { useEffect, useId, useRef, useState, type RefObject } from "react";

export type QuickViewSheetLayout = "auto" | "single" | "columns";
export type QuickViewFontSize = "normal" | "large" | "xlarge";

interface QuickViewSettingsMenuProps {
  externalTriggerRef?: RefObject<HTMLButtonElement | null>;
  onDismiss?: (open: boolean) => void;
  layout?: QuickViewSheetLayout;
  onLayoutChange?: (layout: QuickViewSheetLayout) => void;
  fontSize?: QuickViewFontSize;
  onFontSizeChange?: (size: QuickViewFontSize) => void;
  hideAnswers?: boolean;
  onHideAnswersChange?: (hidden: boolean) => void;
  onOpenHelp?: () => void;
  onOpenAllSettings?: () => void;
}

/** Small, local display controls. It deliberately does not contain destructive actions. */
export default function QuickViewSettingsMenu({
  externalTriggerRef,
  onDismiss,
  layout,
  onLayoutChange,
  fontSize,
  onFontSizeChange,
  hideAnswers,
  onHideAnswersChange,
  onOpenHelp,
  onOpenAllSettings,
}: QuickViewSettingsMenuProps) {
  const [triggerOpen, setTriggerOpen] = useState(false);
  const open = Boolean(externalTriggerRef) || triggerOpen;
  const setOpen = onDismiss ?? setTriggerOpen;
  const localTriggerRef = useRef<HTMLButtonElement>(null);
  const triggerRef = externalTriggerRef ?? localTriggerRef;
  const menuId = useId();
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return undefined;
    menuRef.current?.querySelector<HTMLElement>(".quick-view-settings__menu button")?.focus();
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnShortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || document.querySelector('[role="dialog"]:not([aria-hidden="true"])')) return;
      const escape = event.key === "Escape";
      const palette = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k";
      if (!escape && !palette) return;
      if (escape) {
        event.preventDefault();
        event.stopPropagation();
      }
      triggerRef.current?.focus();
      setOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnShortcut, true);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnShortcut, true);
    };
  }, [open, setOpen, triggerRef]);

  return (
    <div className="quick-view-settings" ref={menuRef}>
      {!externalTriggerRef && <button
        ref={localTriggerRef}
        type="button"
        className="btn-icon quick-view-settings__trigger"
        aria-label="보기 설정"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen(!open)}
      >
        보기 설정
      </button>}
      {open && (
        <section className="quick-view-settings__menu" id={menuId} role="group" aria-label="보기 설정">
          <div className="quick-view-settings__section">
            <strong>화면 보기</strong>
            {layout && onLayoutChange && (
              <div className="quick-view-settings__choices" aria-label="문제지 배치">
                <button type="button" aria-pressed={layout === "auto"} className={layout === "auto" ? "active" : ""} onClick={() => onLayoutChange("auto")}>자동</button>
                <button type="button" aria-pressed={layout === "single"} className={layout === "single" ? "active" : ""} onClick={() => onLayoutChange("single")}>한 단</button>
                <button type="button" aria-pressed={layout === "columns"} className={layout === "columns" ? "active" : ""} onClick={() => onLayoutChange("columns")}>2단</button>
              </div>
            )}
            {fontSize && onFontSizeChange && (
              <div className="quick-view-settings__choices" aria-label="글자 크기">
                {(["normal", "large", "xlarge"] as const).map((size) => (
                  <button key={size} type="button" aria-pressed={fontSize === size} className={fontSize === size ? "active" : ""} onClick={() => onFontSizeChange(size)}>
                    {size === "normal" ? "기본" : size === "large" ? "크게" : "아주 크게"}
                  </button>
                ))}
              </div>
            )}
          </div>
          {onHideAnswersChange && (
            <label className="quick-view-settings__toggle">
              <input type="checkbox" checked={Boolean(hideAnswers)} onChange={(event) => onHideAnswersChange(event.target.checked)} />
              정답 가리기
            </label>
          )}
          <button type="button" className="quick-view-settings__advanced" onClick={() => setAdvancedOpen((current) => !current)} aria-expanded={advancedOpen}>
            더 많은 보기 설정
          </button>
          {advancedOpen && (
            <div className="quick-view-settings__advanced-panel">
              {onOpenHelp && <button type="button" onClick={() => { triggerRef.current?.focus(); setOpen(false); setAdvancedOpen(false); onOpenHelp(); }}>도움말</button>}
              {onOpenAllSettings && <button type="button" onClick={() => { setOpen(false); setAdvancedOpen(false); onOpenAllSettings(); }}>전체 설정 열기</button>}
              {!onOpenHelp && !onOpenAllSettings && <span>추가 설정은 앱 설정에서 관리합니다.</span>}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
