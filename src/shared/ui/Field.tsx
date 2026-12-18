import { useId, type ReactNode } from "react";

interface FieldControlProps {
  id: string;
  "aria-describedby"?: string;
  "aria-invalid"?: true;
}

interface FieldProps {
  label: ReactNode;
  htmlFor?: string;
  hint?: ReactNode;
  error?: ReactNode;
  children: ReactNode | ((props: FieldControlProps) => ReactNode);
  className?: string;
}

export default function Field({ label, htmlFor, hint, error, children, className = "" }: FieldProps) {
  const generatedId = useId();
  const id = htmlFor ?? generatedId;
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;
  return (
    <div className={`form-field ${className}`.trim()}>
      <label htmlFor={typeof children === "function" ? id : htmlFor}>{label}</label>
      {typeof children === "function"
        ? children({ id, "aria-describedby": describedBy, "aria-invalid": error ? true : undefined })
        : children}
      {hint && <p id={hintId} className="form-hint">{hint}</p>}
      {error && <p id={errorId} className="form-error" role="alert">{error}</p>}
    </div>
  );
}
