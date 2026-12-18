import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useRoom } from "../RoomContext";
import type { GameStatusRecord } from "../../lib/appConfig";
import { canonicalIdentity } from "../../lib/selection";

export function OutcomeNotice({id}: {id?:string}) {
  const { t, i18n } = useTranslation();
  const { outcomes } = useRoom();
  const event = outcomes.recent;
  if (!event || (id && id !== event.gameId)) return null;
  return <div className="outcome-note" role="status">
    <span>{event.name} · {t(`journalKinds.${event.kind}`)}</span>
    <button type="button" className="ghost" onClick={outcomes.undo}>{i18n.language.startsWith("es") ? "Deshacer" : "Undo"}</button>
  </div>;
}

export function OutcomeActions({game}: {game: GameStatusRecord}) {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const l = (en:string, spanish:string) => es ? spanish : en;
  const {attributes, outcomes} = useRoom();
  const id = canonicalIdentity(game.id, attributes);
  const attr = attributes[id] ?? {};
  const [reason,setReason] = useState("");
  const [until,setUntil] = useState("");
  const invalid = !Number.isFinite(Date.parse(until)) || Date.parse(until) <= Date.now();
  return <>
    <div className="button-row">
      <button type="button" onClick={() => outcomes.record(game,"started")}>{l("I’ll play this", "Voy a jugar")}</button>
      <button type="button" className="ghost" onClick={() => outcomes.record(game,"saved")}>{l("Save for later", "Guardar para después")}</button>
    </div>
    <OutcomeNotice id={id} />
    <details className="receipt-more">
      <summary>{l("Not tonight", "Esta noche no")}</summary>
      <label>{l("Reason (optional)", "Motivo (opcional)")}<input maxLength={280} value={reason} onChange={event=>setReason(event.target.value)} /></label>
      <div className="button-row">
        <button type="button" className="ghost" onClick={()=>outcomes.record(game,"abandoned",{reason})}>{l("Record pass", "Registrar descarte")}</button>
        <button type="button" className="ghost" onClick={()=>outcomes.record(game,"snoozed",{until:new Date(Date.now()+86400000).toISOString()})}>{l("Snooze 24 hours","Posponer 24 horas")}</button>
      </div>
      <label>{l("Or snooze until (local time)", "O posponer hasta (hora local)")}
        <input type="datetime-local" value={until} onChange={e=>setUntil(e.target.value)}/>
      </label>
      {until && invalid && <p role="status">{l("Choose a future time.","Elige una hora futura.")}</p>}
      <button type="button" className="ghost" disabled={invalid} onClick={()=>outcomes.record(game,"snoozed",{until})}>{l("Set snooze","Posponer")}</button>
      {attr.snoozeUntil && Date.parse(attr.snoozeUntil)>Date.now() && <p>{l("Paused until","Pausa hasta")} {new Date(attr.snoozeUntil).toLocaleString(i18n.language)}</p>}
    </details>
    <details className="receipt-more">
      <summary>{l("Progress & feedback","Progreso y valoración")}</summary>
      <div className="button-row">
        <button type="button" className="ghost" aria-pressed={attr.status==="playing"} onClick={()=>outcomes.record(game,"playing")}>{l("Playing","En curso")}</button>
        <button type="button" className="ghost" aria-pressed={!!attr.favorite} onClick={()=>outcomes.record(game,"favorite")}>{l("Favorite","Favorito")}</button>
        <button type="button" className="ghost" aria-pressed={attr.enjoyed===true} onClick={()=>outcomes.record(game,"feedback",{enjoyed:true})}>{l("Enjoyed it","Me gustó")}</button>
        <button type="button" className="ghost" aria-pressed={attr.enjoyed===false} onClick={()=>outcomes.record(game,"feedback",{enjoyed:false})}>{l("Didn’t enjoy it","No me gustó")}</button>
      </div>
    </details>
  </>;
}

export function ContinueShelf() {
  const { workspace, attributes, showReceipt, history } = useRoom();
  const {i18n, t} = useTranslation();
  const [limit, setLimit] = useState(8);
  const es = i18n.language.startsWith("es");
  const records = workspace.catalog.filter(game => {
    const attr = attributes[game.id];
    return attr && (attr.favorite || attr.status === "started" || attr.status === "playing" || attr.status === "saved" ||
      (attr.snoozeUntil && Date.parse(attr.snoozeUntil)>Date.now()));
  }).sort((a,b)=>(attributes[b.id].updatedAt ?? "").localeCompare(attributes[a.id].updatedAt ?? ""));
  if (!records.length) return null;
  return <section className="continue-shelf">
    <h3>{es ? "Seguir jugando y guardados" : "Continue playing & saved games"}</h3>
    {records.slice(0,limit).map(game=>{
      const attr = attributes[game.id];
      const result = history.find(entry=>entry.id===game.id);
      return <div key={game.id} className="button-row">
        <b>{game.name}</b>
        <span>{[attr.status && t(`journalKinds.${attr.status}`),attr.favorite && (es ? "Favorito" : "Favorite"),
          attr.snoozeUntil && Date.parse(attr.snoozeUntil)>Date.now() && (es ? "Hasta " : "Until ")+new Date(attr.snoozeUntil).toLocaleString(i18n.language)].filter(Boolean).join(" · ")}</span>
        {result && <button type="button" className="ghost" onClick={()=>showReceipt(result)}>{es ? "Ver resultado" : "View receipt"}</button>}
      </div>;
    })}
    {records.length>limit && <button type="button" className="ghost" onClick={()=>setLimit(limit+20)}>{es?"Ver más":"More games"}</button>}
  </section>;
}
