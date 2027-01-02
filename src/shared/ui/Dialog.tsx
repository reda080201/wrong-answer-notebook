import { createPortal } from "react-dom";
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import "../../styles/dialog-shell.css";
import { NotificationDialogHost } from "./NotificationProvider";

const FOCUSABLE_SELECTOR = [
  "summary",
  "button:not([disabled])",
  "[href]",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");
let nextDialogLayer = 0;

// Multiple dialogs can cover the same element and close in any order.
const hiddenBackgrounds = new WeakMap<HTMLElement, { count: number; inert: boolean; aria: string | null }>();
function hideBackground(element: HTMLElement) {
  const state = hiddenBackgrounds.get(element) ?? {
    count: 0, inert: element.inert, aria: element.getAttribute("aria-hidden"),
  };
  state.count++;
  hiddenBackgrounds.set(element, state);
  element.inert = true;
  element.setAttribute("aria-hidden", "true");
  return () => {
    if (--state.count) return;
    hiddenBackgrounds.delete(element);
    element.inert = state.inert;
    if (state.aria === null) element.removeAttribute("aria-hidden");
    else element.setAttribute("aria-hidden", state.aria);
  };
}

export type DialogSize = "sm" | "md" | "lg" | "xl" | "fullscreen";
export type DialogScrollMode = "body" | "custom";

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  ariaLabel?: string;
  title?: ReactNode;
  titleId?: string;
  backdropClassName?: string;
  className?: string;
  surfaceOnly?: boolean;
  closeOnBackdrop?: boolean;
  closeDisabled?: boolean;
  busy?: boolean;
  size?: DialogSize;
  fitContent?: boolean;
  header?: ReactNode;
  footer?: ReactNode;
  bodyClassName?: string;
  scrollMode?: DialogScrollMode;
  initialFocusRef?: RefObject<HTMLElement | null>;
  /** Scoped fallback when navigation has removed the original opener. */
  returnFocusFallback?: () => HTMLElement | null;
}

function OpenDialog({
  open,
  onClose,
  children,
  ariaLabel,
  title,
  titleId,
  backdropClassName = "modal-backdrop",
  className = "modal-card",
  surfaceOnly = false,
  closeOnBackdrop = true,
  closeDisabled = false,
  busy = false,
  size,
  fitContent = false,
  header,
  footer,
  bodyClassName,
  scrollMode = "body",
  initialFocusRef,
  returnFocusFallback,
}: DialogProps) {
  const generatedTitleId = useId();
  const resolvedTitleId = title ? (titleId ?? generatedTitleId) : undefined;
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeDisabledRef = useRef(closeDisabled);
  const onCloseRef = useRef(onClose);
  const returnFocusFallbackRef = useRef(returnFocusFallback);
  const [dialogLayer] = useState(() => ++nextDialogLayer);
  useEffect(() => { returnFocusFallbackRef.current = returnFocusFallback; }, [returnFocusFallback]);

  useEffect(() => {
    closeDisabledRef.current = closeDisabled;
  }, [closeDisabled]);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = dialogRef.current;
    const root = document.getElementById("root");
    const background = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"][data-dialog-layer]'))
      .filter((candidate) => candidate !== dialog && Number(candidate.dataset.dialogLayer) < dialogLayer)
      .filter(candidate => !candidate.contains(dialog));
    if (root && !root.contains(dialog)) background.push(root);
    if (background.some(element => element.contains(previousFocus))) dialog?.focus({ preventScroll: true });
    const restoreBackground = background.map(hideBackground);
    const available = (element: HTMLElement) => {
      if (!element.isConnected || !dialog?.contains(element) || element.matches(":disabled")) return false;
      if (element.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
      const closed = element.closest("details:not([open])");
      if (closed && !closed.querySelector(":scope > summary")?.contains(element)) return false;
      for (let node: HTMLElement | null = element; node && node !== dialog; node = node.parentElement) {
        const style = window.getComputedStyle(node);
        if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse") return false;
      }
      return true;
    };
    const focusable = () => Array.from(dialog?.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR) ?? []).filter(available);
    const isTopmost = () => !Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"][data-dialog-layer]'))
      .some(candidate => Number(candidate.dataset.dialogLayer) > dialogLayer);
    const frame = window.requestAnimationFrame(() => {
      if (!isTopmost()) return;
      const candidates = [initialFocusRef?.current, dialog?.querySelector<HTMLElement>("[data-dialog-initial-focus]"), ...focusable(), dialog];
      for (const target of new Set(candidates)) {
        if (!target || !available(target)) continue;
        target.focus();
        if (document.activeElement === target) break;
      }
    });
    const handleKeyDown = (event: KeyboardEvent) => {
      const openDialogs = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"][data-dialog-layer]'));
      const topmost = openDialogs.reduce<HTMLElement | null>((current, candidate) => {
        if (!current) return candidate;
        return Number(candidate.dataset.dialogLayer) > Number(current.dataset.dialogLayer) ? candidate : current;
      }, null);
      if (topmost !== dialog) return;
      if (event.key === "Escape") {
        if (closeDisabledRef.current || event.isComposing || event.keyCode === 229) return;
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusable();
      if (!items.length) {
        event.preventDefault();
        dialog?.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog || !dialog?.contains(document.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !dialog?.contains(document.activeElement))) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("keydown", handleKeyDown, true);
      restoreBackground.forEach(restore => restore());
      const resolveReturnTarget = () => previousFocus?.isConnected && previousFocus !== document.body
        ? previousFocus
        : returnFocusFallbackRef.current?.();
      resolveReturnTarget()?.focus();
      window.requestAnimationFrame(() => {
        if (document.activeElement !== document.body || document.querySelector('[role="dialog"][data-dialog-layer]')) return;
        resolveReturnTarget()?.focus();
      });
    };
  }, [dialogLayer, initialFocusRef, open]);

  if (!open) return null;

  if (surfaceOnly) return createPortal(
    <div ref={dialogRef} className={className} role="dialog" aria-modal="true"
      aria-label={ariaLabel} data-dialog-layer={dialogLayer} tabIndex={-1}>
      {children}
      <NotificationDialogHost layer={dialogLayer} />
    </div>,
    document.body,
  );

  const resolvedClassName = ["modal-card", className, size && `dialog-size-${size}`, fitContent && "dialog-fit-content", `dialog-scroll-${scrollMode}`].filter(Boolean).join(" ");
  const titleNode = title ? <h2 id={resolvedTitleId}>{title}</h2> : null;

  const dialogTree = (
    <div
      className={backdropClassName}
      role="presentation"
      style={{ zIndex: `calc(var(--z-dialog-stack) + ${dialogLayer})` }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && closeOnBackdrop && !closeDisabled) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className={resolvedClassName}
        role="dialog"
        aria-modal="true"
        aria-label={resolvedTitleId ? undefined : ariaLabel}
        aria-labelledby={resolvedTitleId}
        aria-busy={busy || undefined}
        data-dialog-layer={dialogLayer}
        tabIndex={-1}
      >
        {(header || titleNode) && <header className="dialog-header">{titleNode}{header}</header>}
        <div className={["dialog-body", bodyClassName].filter(Boolean).join(" ")}>{children}</div>
        <NotificationDialogHost layer={dialogLayer} />
        {footer && <footer className="dialog-footer">{footer}</footer>}
      </div>
    </div>
  );
  return createPortal(dialogTree, document.body);
}

/** Allocate a fresh layer when opened, including dialogs mounted closed in advance. */
export default function Dialog(props: DialogProps) {
  return props.open ? <OpenDialog {...props} /> : null;
}
