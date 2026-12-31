import { Search, X } from "lucide-react";
import { useRef, useState, type RefObject } from "react";
import { IconButton } from "./IconButton";

interface SearchFieldProps {
  value: string;
  onChange(value: string): void;
  placeholder?: string;
  ariaLabel: string;
  className?: string;
  inputRef?: RefObject<HTMLInputElement | null>;
  id?: string;
  disabled?: boolean;
  deferComposition?: boolean;
}

export default function SearchField({ value, onChange, placeholder, ariaLabel, className, inputRef, id, disabled, deferComposition }: SearchFieldProps) {
  const fallbackRef = useRef<HTMLInputElement>(null);
  const ref = inputRef ?? fallbackRef;
  const composing = useRef(false);
  const [compositionText, setCompositionText] = useState<string>();
  const displayedValue = compositionText ?? value;
  return <span className={`ui-search-field ${className ?? ""}`.trim()}>
    <Search aria-hidden="true" size={16} />
    <input ref={ref} id={id} data-search-field type="search" value={displayedValue} placeholder={placeholder}
      aria-label={ariaLabel} disabled={disabled}
      onCompositionStart={deferComposition ? () => { composing.current = true; } : undefined}
      onCompositionEnd={deferComposition ? event => {
        composing.current = false;
        setCompositionText(undefined);
        onChange(event.currentTarget.value);
      } : undefined}
      onChange={event => {
        if (composing.current) setCompositionText(event.target.value);
        else onChange(event.target.value);
      }} />
    {displayedValue && <IconButton size="compact" label="검색어 지우기" disabled={disabled} onClick={() => {
      ref.current?.focus();
      composing.current = false;
      setCompositionText(undefined);
      onChange("");
    }}><X size={16} aria-hidden="true" /></IconButton>}
  </span>;
}
