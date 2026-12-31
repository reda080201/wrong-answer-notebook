import { useState } from "react";
import { Button } from "../../../shared/ui/Button";
import type { QuestionBankPreset } from "../../../types";
import { v4 as uuidv4 } from "uuid";

export default function QuestionBankPresets({ presets, current, disabled, onLoad, onChange }: {
  presets: QuestionBankPreset[];
  current: Pick<QuestionBankPreset, "filters" | "sort" | "search" | "viewMode">;
  disabled?: boolean;
  onLoad(preset: QuestionBankPreset): void;
  onChange(presets: QuestionBankPreset[]): void;
}) {
  const [name, setName] = useState("");
  const [selected, setSelected] = useState("");
  const [includeSearch, setIncludeSearch] = useState(false);
  const cleanName = name.trim();
  const selectedPreset = presets.find(preset => preset.id === selected);
  const duplicate = presets.find(preset => preset.name.toLocaleLowerCase() === cleanName.toLocaleLowerCase());
  const save = (replace?: QuestionBankPreset, source: typeof current = { ...current, search: includeSearch ? current.search?.trim() || undefined : undefined }) => {
    const preset = {
      ...source,
      id: replace?.id ?? uuidv4(),
      name: cleanName || replace?.name || "",
    };
    onChange(replace ? presets.map(item => item.id === replace.id ? preset : item) : [...presets, preset]);
    setName("");
  };
  return <details className="question-bank-presets ui-filter-fields">
    <summary>저장한 필터</summary>
    {presets.length > 0 && <label>저장한 필터
      <select value={selectedPreset?.id ?? ""} disabled={disabled} onChange={event => {
        const preset = presets.find(item => item.id === event.target.value);
        setSelected(preset?.id ?? "");
        setName("");
        if (preset) onLoad(preset);
      }}>
        <option value="">선택</option>
        {presets.map(preset => <option key={preset.id} value={preset.id}>{preset.name}</option>)}
      </select>
    </label>}
    <div className="question-bank-preset-actions">
      <input aria-label="필터 이름" placeholder="필터 이름" value={name} disabled={disabled} onChange={event => setName(event.target.value)} />
      <label><input type="checkbox" checked={includeSearch} disabled={disabled} onChange={event => setIncludeSearch(event.target.checked)} /> 검색어 포함</label>
      <Button disabled={disabled || !cleanName || Boolean(duplicate)} onClick={() => save()}>현재 필터 저장</Button>
      {selectedPreset && <>
        <Button disabled={disabled || !cleanName || Boolean(duplicate && duplicate.id !== selected)} onClick={() => save(selectedPreset, selectedPreset)}>이름 변경</Button>
        <Button disabled={disabled || Boolean(duplicate && duplicate.id !== selected)} onClick={() => save(selectedPreset)}>현재 조건으로 덮어쓰기</Button>
        <Button disabled={disabled} onClick={() => {
          onChange(presets.filter(item => item.id !== selected));
          setSelected("");
        }}>삭제</Button>
      </>}
      {duplicate && duplicate.id !== selected && <span role="status">같은 이름의 필터가 있습니다.</span>}
    </div>
  </details>;
}
