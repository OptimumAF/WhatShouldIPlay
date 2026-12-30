import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { PoolGame } from "../lib/appConfig";
import type { SelectionAttributeMap } from "../lib/selection";
import { canonicalGroupCatalog, deriveGroupPool, drawGroupResult, MAX_VETO_ROUNDS, type GroupEvidence, type GroupParticipant, type GroupPlatform } from "../lib/groupSelection";
import { formatCount, formatCountLabel, formatOdds } from "../lib/appUtils";
import "./socialTools.css";

interface GroupPickPanelProps {
  catalog: readonly PoolGame[];
  attributes?: SelectionAttributeMap;
}
const createParticipant = (index: number, spanish: boolean | undefined, existing: readonly GroupParticipant[] = []): GroupParticipant => {
  const prefix = spanish ? "Jugador" : "Player";
  while (existing.some((participant) => participant.name.trim() === `${prefix} ${index}`)) index++;
  return { id: crypto.randomUUID(), name: `${prefix} ${index}`, platform: "windows", confirmedGameIds: [], ready: false };
};

export const GroupPickPanel = ({ catalog, attributes = {} }: GroupPickPanelProps) => {
  const { i18n } = useTranslation();
  const spanish = i18n.resolvedLanguage?.startsWith("es");
  const l = (english: string, translated: string) => spanish ? translated : english;
  const number = (value: number) => formatCount(value, i18n.resolvedLanguage);
  const countLabel = (value: number, enOne: string, enMany: string, esOne: string, esMany: string) =>
    formatCountLabel(value, i18n.resolvedLanguage, enOne, enMany, esOne, esMany);
  const [participants, setParticipants] = useState<GroupParticipant[]>(() => [createParticipant(1, spanish), createParticipant(2, spanish)]);
  const [evidence, setEvidence] = useState<GroupEvidence>({ capacity: {}, crossplayConfirmedIds: [] });
  const [vetoedIds, setVetoedIds] = useState<string[]>([]);
  const [result, setResult] = useState<ReturnType<typeof drawGroupResult>>(null);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(24);
  const [accepted, setAccepted] = useState(false);
  const [open, setOpen] = useState(false);
  const drawLock = useRef(false);
  const candidateCatalog = useMemo(() => open ? canonicalGroupCatalog(catalog, attributes) : [], [open, catalog, attributes]);
  const matching = useMemo(() => candidateCatalog.filter((game) => game.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
    .sort((a,b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)), [candidateCatalog, query]);
  const group = useMemo(() => deriveGroupPool(open ? catalog : [], participants, evidence, vetoedIds, attributes), [open, catalog, participants, evidence, vetoedIds, attributes]);
  const capacity = (id: string) => Object.hasOwn(evidence.capacity, id) ? evidence.capacity[id] : attributes[id]?.players;
  const clearResult = () => { drawLock.current = false; setResult(null); setAccepted(false); };
  const clearReady = () => {
    setParticipants((current) => current.map((participant) => ({ ...participant, ready: false })));
    clearResult();
  };
  const changeRoster = (members: GroupParticipant[]) => {
    setEvidence((current) => ({ ...current, crossplayConfirmedIds: [] }));
    setParticipants(members.map((member) => ({ ...member, ready: false })));
    clearResult();
  };
  const updateParticipant = (id: string, update: (participant: GroupParticipant) => GroupParticipant) => {
    setParticipants((current) => current.map((participant) => participant.id === id ? update(participant) : { ...participant, ready: false }));
    clearResult();
  };
  const reset = () => {
    setParticipants([createParticipant(1, spanish), createParticipant(2, spanish)]);
    setEvidence({ capacity: {}, crossplayConfirmedIds: [] }); setVetoedIds([]); setQuery(""); setLimit(24); clearResult();
  };
  useEffect(() => {
    if (open && result && !accepted && !group.eligible.some((game) => game.id === result.game.id)) {
      drawLock.current = false; setResult(null);
      setParticipants((current) => current.map((participant) => ({ ...participant, ready: false })));
    }
  }, [open, result, accepted, group.eligible]);
  return (
    <details className="social-group social-disclosure" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{l("Pick for a group", "Elegir para un grupo")}</summary>
      {open && <>
        <p>{l("Pass this device between participants. Each person confirms titles they own and can play on their platform. Vetoes are public and the session stays on this device.", "Pasa el dispositivo entre participantes. Cada persona confirma los títulos que posee y puede jugar en su plataforma. Los vetos son públicos y la sesión permanece en este dispositivo.")}</p>
        <p>{l("The group chooses a title. Confirm launcher, account and game compatibility before playing.", "El grupo elige un título. Confirma la compatibilidad del lanzador, cuenta y juego antes de jugar.")}</p>
        <label>{l("Find group titles", "Buscar títulos del grupo")} <input type="search" value={query} onChange={(event) => { setQuery(event.target.value); setLimit(24); }} /></label>
        <div className="group-people">
          {participants.map((participant, index) => <fieldset key={participant.id} className="group-person">
            <legend>{participant.name || l(`Player ${index + 1}`, `Jugador ${index + 1}`)}</legend>
            <div className="group-inputs">
              <label>{l("Participant name", "Nombre del participante")} <input maxLength={80} value={participant.name}
                onChange={(event) => updateParticipant(participant.id, (entry) => ({ ...entry, name: event.target.value, ready: false }))} /></label>
              <label>{l("Platform", "Plataforma")} <select value={participant.platform} onChange={(event) => {
                setEvidence((current) => ({ ...current, crossplayConfirmedIds: [] }));
                updateParticipant(participant.id, (entry) => ({ ...entry, platform: event.target.value as GroupPlatform, confirmedGameIds: [], ready: false }));
              }}>
                <option value="windows">Windows</option><option value="mac">Mac</option><option value="linux">Linux</option>
              </select></label>
            </div>
            <details className="social-disclosure">
              <summary>{l("Own and can play", "Posee y puede jugar")} · {countLabel(participant.confirmedGameIds.length, "confirmed", "confirmed", "confirmado", "confirmados")}</summary>
              <div className="social-title-list">
                {matching.slice(0, limit).map((game) => {
                  const knownPlatforms = attributes[game.id]?.platforms ?? game.platforms;
                  return <label key={game.id} className="social-title-choice">
                    <input type="checkbox" checked={participant.confirmedGameIds.includes(game.id)} onChange={() => updateParticipant(participant.id, (entry) => ({
                      ...entry, ready: false,
                      confirmedGameIds: entry.confirmedGameIds.includes(game.id) ? entry.confirmedGameIds.filter((id) => id !== game.id) : [...entry.confirmedGameIds, game.id],
                    }))} />
                    <span>{game.name}{knownPlatforms?.length && !knownPlatforms.includes(participant.platform) ? <small className="social-warning">{l("Provider lists another platform · confirm only if verified", "El proveedor indica otra plataforma · confirma solo si se ha verificado")}</small> : !knownPlatforms?.length ? <small>{l("Provider platform unknown", "Plataforma del proveedor desconocida")}</small> : null}</span>
                  </label>;
                })}
                {!matching.length && <p>{l("No matching titles.", "No hay títulos coincidentes.")}</p>}
              </div>
              {matching.length > limit && <button type="button" className="ghost" onClick={() => setLimit((current) => current + 24)}>{l("More group titles", "Más títulos del grupo")}</button>}
            </details>
            <label className="social-title-choice"><input type="checkbox" checked={participant.ready}
              disabled={!participant.name.trim() || !participant.confirmedGameIds.length}
              onChange={(event) => {
                const ready = event.target.checked;
                setParticipants((current) => current.map((entry) => entry.id === participant.id ? { ...entry, ready } : entry));
                if (!ready && !accepted) clearResult();
              }} /><span>{l("Ready and consent to the group draw", "Listo y de acuerdo con la selección grupal")}</span></label>
            {participants.length > 2 && <button type="button" className="ghost" onClick={() =>
              changeRoster(participants.filter((entry) => entry.id !== participant.id))
            }>{l("Remove participant", "Eliminar participante")}</button>}
          </fieldset>)}
        </div>
        {participants.length < 8 && <button type="button" className="ghost" onClick={() =>
          changeRoster([...participants, createParticipant(participants.length + 1, spanish, participants)])
        }>{l("Add participant", "Añadir participante")}</button>}
        {!!group.commonAvailability.length && <fieldset className="group-capabilities">
          <legend>{l("Confirm group capability", "Confirmar capacidad de grupo")}</legend>
          {group.commonAvailability.map((game) => <div key={game.id} className="group-capability-row">
            <strong>{game.name}</strong>
            <label>{l("Maximum simultaneous players", "Máximo de jugadores simultáneos")}
              <input type="number" min={1} max={999} value={capacity(game.id) ?? ""} placeholder={l("Unknown", "Desconocido")}
                onChange={(event) => {
                  const value = event.target.value;
                  setEvidence((current) => ({ ...current, capacity: { ...current.capacity, [game.id]: value ? Number(value) : null } }));
                  clearReady();
                }} />
            </label>
            {group.mixedPlatforms && <label className="social-title-choice"><input type="checkbox" checked={evidence.crossplayConfirmedIds.includes(game.id)}
              onChange={() => {
                setEvidence((current) => ({ ...current, crossplayConfirmedIds: current.crossplayConfirmedIds.includes(game.id)
                  ? current.crossplayConfirmedIds.filter((id) => id !== game.id) : [...current.crossplayConfirmedIds, game.id] }));
                clearReady();
              }} /><span>{l("Cross-platform play confirmed for this group", "Juego multiplataforma confirmado para este grupo")}</span></label>}
          </div>)}
        </fieldset>}
        <p className="group-pool-summary" role="status"><strong>{countLabel(group.eligible.length, "common eligible game", "common eligible games", "juego común elegible", "juegos comunes elegibles")}</strong> · {[
          countLabel(group.unavailableCount, "lacks all-participant confirmation", "lack all-participant confirmation", "sin confirmación de todos", "sin confirmación de todos"),
          countLabel(group.capacityExcludedCount, "lacks player capacity", "lack player capacity", "sin capacidad suficiente", "sin capacidad suficiente"),
          countLabel(group.crossplayExcludedCount, "lacks cross-platform confirmation", "lack cross-platform confirmation", "sin confirmación multiplataforma", "sin confirmación multiplataforma"),
          countLabel(group.vetoExcludedCount, "vetoed", "vetoed", "vetado", "vetados"),
        ].join(", ")}.</p>
        {!group.eligible.length && <p>{l("Confirm more titles, correct player or cross-platform evidence, or change participants to recover.", "Confirma más títulos, corrige la capacidad o el juego multiplataforma, o cambia participantes para recuperar opciones.")}</p>}
        {group.eligible.length > 0 && <details className="social-disclosure"><summary>{l("Review common eligible titles", "Revisar títulos comunes elegibles")}</summary>
          <ul className="group-eligible-list">{group.eligible.map((game) => <li key={game.id}>{game.name}</li>)}</ul>
        </details>}
        <button type="button" disabled={!group.ready || !group.eligible.length || !!result} onClick={() => {
          if (drawLock.current) return; const next = drawGroupResult(group); if (next) { drawLock.current = true; setResult(next); }
        }}>{l("Pick for the group", "Elegir para el grupo")}</button>
        {result && <div className="group-result" role="status">
          <h3>{result.game.name}</h3>
          <p>{l("Equal odds among all common eligible titles", "Probabilidad igual entre todos los títulos comunes elegibles")} · {formatOdds(result.trace.candidates.find(candidate => candidate.id === result.game.id)!.odds, i18n.resolvedLanguage)}</p>
          {!accepted && <div className="button-row">
            <button type="button" onClick={() => setAccepted(true)}>{l("Accept group result", "Aceptar resultado grupal")}</button>
            <button type="button" className="ghost" disabled={vetoedIds.length >= MAX_VETO_ROUNDS} onClick={() => {
              setVetoedIds((current) => [...current, result.game.id]); clearReady();
            }}>{l(`Public veto (${number(MAX_VETO_ROUNDS - vetoedIds.length)} left)`, `Veto público (${MAX_VETO_ROUNDS - vetoedIds.length === 1 ? "queda" : "quedan"} ${number(MAX_VETO_ROUNDS - vetoedIds.length)})`)}</button>
          </div>}
          {accepted && <p>{l("Group result accepted.", "Resultado grupal aceptado.")}</p>}
        </div>}
        <div className="button-row">
          <button type="button" className="ghost" onClick={reset}>{l("Reset local group", "Restablecer grupo local")}</button>
          <button type="button" className="ghost" onClick={() => { reset(); setOpen(false); }}>{l("End group session", "Terminar sesión grupal")}</button>
        </div>
      </>}
    </details>
  );
};
