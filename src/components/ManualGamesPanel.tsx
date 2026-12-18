import { pasteTitleList } from "./bulkTitlePaste";
import { Plus } from "lucide-react";
import type { ManualGameRecord } from "../lib/manualIdentity";

interface ManualGamesPanelProps {
  title: string;
  description: string;
  inputValue: string;
  onInputChange: (value: string) => void;
  onAdd: () => void;
  onClear: () => void;
  addLabel: string;
  clearLabel: string;
  placeholder: string;
  records: ManualGameRecord[];
  onRename: (id: string, name: string) => void;
  renameLabel: string;
  saveNameLabel: string;
}

export function ManualGamesPanel({
  title,
  description,
  inputValue,
  onInputChange,
  onAdd,
  addLabel,
  placeholder,
}: ManualGamesPanelProps) {
  return (
    <section className="library-quick-add" aria-labelledby="manual-heading">
      <div className="library-quick-copy">
        <h2 id="manual-heading">{title}</h2>
        <span id="manual-description">{description}</span>
      </div>
      <label htmlFor="manual-input" className="sr-only">{title}</label>
      <textarea
        id="manual-input"
        rows={1}
        aria-describedby="manual-description"
        value={inputValue}
        onPaste={(event) => pasteTitleList(event, onInputChange)}
        onChange={(event) => onInputChange(event.target.value)}
        placeholder={placeholder.split(/\r?\n/)[0]}
      />
      <button type="button" onClick={onAdd}>
        <Plus size={17} aria-hidden="true" />
        {addLabel}
      </button>
    </section>
  );
}