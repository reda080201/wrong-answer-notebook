import { Children, Fragment, cloneElement, isValidElement, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

interface MenuProps {
  label: ReactNode;
  children: ReactNode;
  className?: string;
  triggerAriaLabel?: string;
  stopPropagation?: boolean;
}

export default function Menu({ label, children, className = "", triggerAriaLabel, stopPropagation = false }: MenuProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const getEnabledItems = () => Array.from(menuRef.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? []).filter(
    (item) => !item.matches("[disabled]")
      && item.getAttribute("aria-disabled") !== "true"
      && item.tabIndex >= 0,
  );

  const closeMenu = (restoreFocus = false) => {
    if (restoreFocus) {
      const focusTarget = previousFocusRef.current && previousFocusRef.current !== document.body
        ? previousFocusRef.current
        : triggerRef.current;
      focusTarget?.focus();
    }
    setOpen(false);
  };

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) closeMenu();
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const firstItem = getEnabledItems()[0];
    firstItem?.focus();
  }, [open]);

  const handleMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const items = getEnabledItems();
    const currentIndex = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeMenu(true);
      return;
    }
    if (!items.length || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const nextIndex = event.key === "Home"
      ? 0
      : event.key === "End"
        ? items.length - 1
        : (currentIndex + (event.key === "ArrowUp" ? -1 : 1) + items.length) % items.length;
    items[nextIndex]?.focus();
  };

  const addMenuItemRole = (child: ReactNode): ReactNode => {
    if (!isValidElement(child)) return child;
    if (child.type === Fragment) {
      const fragment = child as React.ReactElement<{ children?: ReactNode }>;
      return Children.map(fragment.props.children, addMenuItemRole);
    }
    const element = child as React.ReactElement<{ role?: string; children?: ReactNode; onClick?: (event: React.MouseEvent) => void }>;
    if (element.props.role === "group") {
      return cloneElement(element, {}, Children.map(element.props.children, addMenuItemRole));
    }
    const elementType = typeof element.type === "string" ? element.type : "";
    const isInteractive = element.props.role === "menuitem"
      || Boolean(element.props.onClick)
      || ["a", "button", "input", "select", "textarea"].includes(elementType);
    if (!isInteractive) return child;
    return cloneElement(element, {
      role: "menuitem",
      onClick: (event) => {
        element.props.onClick?.(event);
        setOpen(false);
      },
    });
  };
  const menuChildren = Children.map(children, addMenuItemRole);

  return (
    <div
      ref={ref}
      className={className}
      onClick={stopPropagation ? (event) => event.stopPropagation() : undefined}
      onKeyDown={stopPropagation ? (event) => event.stopPropagation() : undefined}
    >
      <button
        ref={triggerRef}
        type="button"
        className="btn-icon"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={triggerAriaLabel}
        onClick={() => {
          if (open) {
            closeMenu(true);
          } else {
            previousFocusRef.current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body
              ? document.activeElement
              : null;
            setOpen(true);
          }
        }}
      >{label}</button>
      {open && <div ref={menuRef} className="detail-more-menu-popover" role="menu" onKeyDown={handleMenuKeyDown}
        onClickCapture={event => {
          if (event.target instanceof Element && event.target.closest('[role="menuitem"]:not([disabled])')) triggerRef.current?.focus();
        }}>{menuChildren}</div>}
    </div>
  );
}
