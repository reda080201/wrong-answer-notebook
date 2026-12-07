interface FilterDialogActionsProps {
  onReset(): void;
  onCancel(): void;
  onApply(): void;
  disabled?: boolean;
}

export default function FilterDialogActions({ onReset, onCancel, onApply, disabled }: FilterDialogActionsProps) {
  return <>
    <button type="button" className="btn-secondary" onClick={onReset} disabled={disabled}>초기화</button>
    <button type="button" className="btn-secondary" onClick={onCancel}>취소</button>
    <button type="button" className="btn-primary" onClick={onApply} disabled={disabled}>적용</button>
  </>;
}
