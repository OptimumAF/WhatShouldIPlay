import { List, Plus } from "lucide-react";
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
    <section className="panel secondary-panel" aria-labelledby="manual-heading">
      <h2 id="manual-heading" className="section-heading">
        <span className="heading-label">
          <List className="ui-icon" aria-hidden="true" />
          {title}
        </span>
      </h2>
      <p className="muted">{description}</p>
      <label htmlFor="manual-input" className="sr-only">
        {title}
      </label>
      <textarea
        id="manual-input"
        rows={5}
        value={inputValue}
        onChange={(event) => onInputChange(event.target.value)}
        placeholder={placeholder}
      />
      <div className="button-row">
        <button type="button" onClick={onAdd}>
          <span className="button-label">
            <Plus className="ui-icon" aria-hidden="true" />
            {addLabel}
          </span>
        </button>
      </div>
    </section>
  );
}
