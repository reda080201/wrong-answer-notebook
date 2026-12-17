import { Button } from "./Button";
interface FilterDialogActionsProps {
  onReset(): void;
  onCancel(): void;
  onApply(): void;
  disabled?: boolean;
}

export default function FilterDialogActions({ onReset, onCancel, onApply, disabled }: FilterDialogActionsProps) {
  return <>
    <Button onClick={onReset} disabled={disabled}>초기화</Button>
    <Button onClick={onCancel}>취소</Button>
    <Button variant="primary" onClick={onApply} disabled={disabled}>적용</Button>
  </>;
}
