import { useRoom } from "../features/RoomContext";
import { useState } from "react";
import { History } from "lucide-react";
import { useTranslation } from "react-i18next";

export interface SpinHistoryDisplayItem {
  key: string;
  name: string;
  meta: string;
  odds: string;
}

interface SpinHistoryPanelProps {
  title: string;
  emptyLabel: string;
  items: SpinHistoryDisplayItem[];
}

export function SpinHistoryPanel({ title, emptyLabel, items }: SpinHistoryPanelProps) {
  const { t, i18n } = useTranslation();
  const {history, showReceipt} = useRoom();
  const [query,setQuery] = useState("");
  const es = i18n.language.startsWith("es");
  const matches = items.map((item,index)=>({item, entry:history[index]}))
    .filter(({item})=>(item.name+" "+item.meta).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));

  return (
    <section className="panel secondary-panel" aria-labelledby="history-heading">
      <h2 id="history-heading" className="section-heading">
        <span className="heading-label">
          <History className="ui-icon" aria-hidden="true" />
          {title}
        </span>
      </h2>
      {!!items.length && <label>{es ? "Buscar resultados" : "Search results"}
        <input type="search" value={query} onChange={event=>setQuery(event.target.value)}/>
      </label>}
      {!!items.length && !matches.length && <p>{es?"Sin resultados":"No matching results"}</p>}
      {items.length === 0 ? (
        <p className="muted">{emptyLabel}</p>
      ) : (
        <ul className="history-list" aria-label={t("recentSpinResults")}>
          {matches.map(({item,entry}) => (
            <li key={item.key}>
              <div>
                <strong>{item.name}</strong>
                <small>{item.meta}</small>
              </div>
              <span>{entry?.choiceMethod && (es ? "Ruleta · " : "Wheel · ")}{item.odds}</span>
              {entry && <button type="button" className="ghost" aria-label={(es?"Resultado de ":"Receipt for ")+item.name}
                onClick={()=>showReceipt(entry)}>{es?"Ver":"View"}</button>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
