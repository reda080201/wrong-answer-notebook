import type { ReactNode } from "react";

export interface TabItem<T extends string> {
  id: T;
  label: ReactNode;
}

interface TabsProps<T extends string> {
  items: TabItem<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  className?: string;
  panelId?: string;
}

export default function Tabs<T extends string>({ items, value, onChange, ariaLabel, className, panelId }: TabsProps<T>) {
  return (
    <nav className={className} aria-label={ariaLabel} role="tablist">
      {items.map((item, index) => (
        <button
          key={item.id}
          type="button"
          role="tab"
          aria-controls={panelId}
          aria-selected={value === item.id}
          tabIndex={value === item.id ? 0 : -1}
          className={value === item.id ? "active" : ""}
          onKeyDown={(event) => {
            const last = items.length - 1;
            let next: number;
            switch (event.key) {
              case "ArrowLeft": next = index === 0 ? last : index - 1; break;
              case "ArrowRight": next = index === last ? 0 : index + 1; break;
              case "Home": next = 0; break;
              case "End": next = last; break;
              default: return;
            }
            event.preventDefault();
            event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
            onChange(items[next].id);
          }}
          onClick={() => onChange(item.id)}
        >
          {item.label}
        </button>
      ))}
    </nav>
  );
}
