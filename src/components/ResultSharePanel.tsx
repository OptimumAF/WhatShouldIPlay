import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  challengeWinnerIndex, createPublicResult, createSeededChallenge, decodePublicShare, publicShareLink,
  publicShareText, type PublicGame, type PublicShare,
} from "../lib/publicShare";
import type { PoolGame } from "../lib/appConfig";
import { formatCount } from "../lib/appUtils";
import "./socialTools.css";

interface ResultSharePanelProps {
  winner?: { name: string; appId?: number } | null;
  catalog?: readonly PoolGame[];
}
interface IncomingShare { active: boolean; payload: PublicShare | null; }
export const useIncomingShare = () => {
  const read = (): IncomingShare => {
    const hash = typeof window === "undefined" ? "" : window.location.hash;
    if (!hash.startsWith("#share=")) return { active: false, payload: null };
    try { return { active: true, payload: decodePublicShare(hash) }; }
    catch { return { active: true, payload: null }; }
  };
  const [incoming, setIncoming] = useState(read);
  useEffect(() => {
    const onHashChange = () => setIncoming(read());
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);
  return { ...incoming, clear: () => {
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    setIncoming({ active: false, payload: null });
  } };
};

const PublicGameCard = ({ game, spanish }: { game: PublicGame; spanish: boolean | undefined }) => (
  <div className="public-game-card">
    <div className="public-game-monogram" aria-hidden="true">{[...game.name][0]?.toUpperCase() ?? "?"}</div>
    <div><strong>{game.name}</strong>
      {game.appId && <a className="text-action" href={`https://store.steampowered.com/app/${game.appId}/`} target="_blank" rel="noreferrer">
        {spanish ? "Ver en Steam" : "View on Steam"} · App ID {game.appId}
      </a>}
    </div>
  </div>
);

export const ReceivedShareView = ({ payload, onContinue }: { payload: PublicShare | null; onContinue: () => void }) => {
  const { i18n } = useTranslation();
  const spanish = i18n.resolvedLanguage?.startsWith("es");
  const l = (english: string, translated: string) => spanish ? translated : english;
  const winner = payload?.kind === "result" ? payload.game : payload?.kind === "challenge" ? payload.games[challengeWinnerIndex(payload)] : null;
  return (
    <section className="received-share panel" aria-labelledby="received-share-heading">
      <p className="kicker">{l("From a shared link", "De un enlace compartido")}</p>
      <h2 id="received-share-heading">{payload?.kind === "challenge" ? l("A shared challenge", "Un reto compartido") : payload ? l("Shared result", "Resultado compartido") : l("Invalid share link", "Enlace no válido")}</h2>
      {!payload && <p role="alert">{l("This link has an unsupported or damaged payload.", "Este enlace tiene datos no compatibles o dañados.")}</p>}
      {winner && <PublicGameCard game={winner} spanish={spanish}/>}
      {payload?.kind === "challenge" && <div className="public-challenge">
        <p>{l("Reproduced result from the pinned pool", "Resultado reproducido de la lista fija")} · {payload.algorithm} · {l("Seed", "Semilla")} {payload.seed}</p>
        <ol>{payload.games.map((game, index) => <li key={index} data-selected={challengeWinnerIndex(payload) === index}>
          {game.name}{game.appId ? ` · App ID ${game.appId}` : ""}{challengeWinnerIndex(payload) === index && <strong>{l(" · Selected", " · Elegido")}</strong>}
        </li>)}</ol>
      </div>}
      <p>{l("Use your own library and launcher when you want to play.", "Usa tu biblioteca y lanzador cuando quieras jugar.")}</p>
      <button type="button" onClick={onContinue}>{l("Continue to Tonight", "Continuar a esta noche")}</button>
    </section>
  );
};

interface DraftGame extends PublicGame { localId: string; manual: boolean; }
export const ResultSharePanel = ({ winner, catalog = [] }: ResultSharePanelProps) => {
  const { i18n } = useTranslation();
  const spanish = i18n.resolvedLanguage?.startsWith("es");
  const l = (english: string, translated: string) => spanish ? translated : english;
  const [preview, setPreview] = useState<PublicShare | null>(null);
  const [selected, setSelected] = useState<DraftGame[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [seed, setSeed] = useState("42");
  const [consent, setConsent] = useState(false);
  const [message, setMessage] = useState("");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(24);
  const previewRef = useRef<HTMLHeadingElement>(null);
  const matching = useMemo(() => !expanded ? [] : catalog.filter((game) => game.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)), [expanded, catalog, query]);
  const setPreviewData = (payload: PublicShare) => { setPreview(payload); setConsent(false); setMessage(""); };
  const invalidateChallenge = () => { if (preview?.kind === "challenge") { setPreview(null); setConsent(false); setMessage(""); } };
  useEffect(() => {
    if (preview?.kind === "result" && (preview.game.name !== winner?.name || preview.game.appId !== winner?.appId)) {
      setPreview(null); setConsent(false);
    }
  }, [preview, winner?.name, winner?.appId]);
  useEffect(() => { if (preview) previewRef.current?.focus(); }, [preview]);
  const text = preview ? publicShareText(preview, spanish) : "";
  let link = "";
  let linkTooLarge = false;
  try { if (preview) link = publicShareLink(window.location, preview); }
  catch { linkTooLarge = true; }
  const copy = async (content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setMessage(l("Copied.", "Copiado."));
    } catch { setMessage(l("Clipboard unavailable. Select and copy from the preview.", "Portapapeles no disponible. Selecciona y copia desde la vista previa.")); }
  };
  return (
    <section className="social-share" aria-label={l("Share result and challenge", "Compartir resultado y reto")}>
      <h3>{l("Share a pick", "Compartir una elección")}</h3>
      {winner && <button type="button" className="ghost" onClick={() => {
        try { setPreviewData(createPublicResult(winner)); }
        catch { setMessage(l("This title is too long or invalid for a public link.", "Este título es demasiado largo o no válido para un enlace público.")); }
      }}>{l("Preview result to share", "Vista previa para compartir")}</button>}
      <details className="social-disclosure" onToggle={event => setExpanded(event.currentTarget.open)}>
        <summary>{l("Create a reproducible challenge", "Crear un reto reproducible")}</summary>
        <p>{l("Choose up to 12 titles for the exact public pool. Only the selected titles, optional public Steam App IDs, and seed are included.", "Elige hasta 12 títulos para la lista pública exacta. Solo se incluyen esos títulos, los IDs públicos de Steam opcionales y la semilla.")}</p>
        <label>{l("Find titles", "Buscar títulos")} <input type="search" value={query} onChange={(event) => { setQuery(event.target.value); setLimit(24); }} /></label>
        <div className="social-title-list">
          {matching.slice(0, limit).map((game) => {
            const checked = selected.some((entry) => entry.localId === game.id);
            return <label className="social-title-choice" key={game.id}><input type="checkbox" checked={checked} disabled={selected.length >= 12 && !checked}
              onChange={() => {
                invalidateChallenge();
                setSelected((current) => checked ? current.filter((entry) => entry.localId !== game.id) : [...current, {
                  localId: game.id, name: game.name, appId: game.appId, manual: game.sources.includes("manual"),
                }]);
              }} />
              <span>{game.name}{game.sources.includes("manual") && <small>{l("Manual title", "Título manual")}</small>}{game.appId && <small>{l("Steam App ID", "ID de aplicación de Steam")} {game.appId}</small>}</span>
            </label>;
          })}
          {!matching.length && <p>{l("No matching titles.", "No hay títulos coincidentes.")}</p>}
        </div>
        {matching.length > limit && <button type="button" className="ghost" onClick={() => setLimit((value) => value + 24)}>{l("More titles", "Más títulos")}</button>}
        <p role="status">{formatCount(selected.length, i18n.resolvedLanguage)}/12 {selected.length === 1
          ? l("title selected, in order", "título seleccionado, en orden") : l("titles selected, in order", "títulos seleccionados, en orden")}</p>
        {!!selected.length && <ol className="social-selected">{selected.map((game) => <li key={game.localId}>
          <span>{game.name}</span><button type="button" className="ghost" aria-label={l(`Remove ${game.name} from challenge`, `Quitar ${game.name} del reto`)} onClick={() => { invalidateChallenge(); setSelected((current) => current.filter((entry) => entry.localId !== game.localId)); }}>×</button>
        </li>)}</ol>}
        <div className="social-seed">
          <label>{l("Challenge seed", "Semilla del reto")} <input type="number" min={0} max={0xffffffff} step={1} value={seed} onChange={(event) => { invalidateChallenge(); setSeed(event.target.value); }} /></label>
          <button type="button" className="ghost" onClick={() => { invalidateChallenge(); setSeed(String(crypto.getRandomValues(new Uint32Array(1))[0])); }}>{l("Generate seed", "Generar semilla")}</button>
        </div>
        <button type="button" disabled={!selected.length} onClick={() => {
          try {
            if (!seed.trim()) throw new Error("seed");
            setPreviewData(createSeededChallenge(selected, Number(seed)));
          } catch { setMessage(l("Choose valid titles and a seed from 0 to 4294967295.", "Elige títulos válidos y una semilla entre 0 y 4294967295.")); }
        }}>{l("Preview challenge", "Vista previa del reto")}</button>
      </details>
      {preview && <div className="share-preview">
        <h4 tabIndex={-1} ref={previewRef}>{l("Public preview", "Vista previa pública")}</h4>
        <p>{l("Anyone receiving this content can read the titles, identifiers and seed shown below.", "Quien reciba este contenido podrá leer los títulos, identificadores y semilla de abajo.")}</p>
        <label>{l("Share text", "Texto para compartir")}<textarea readOnly rows={Math.min(12, text.split("\n").length + 2)} value={text} /></label>
        {link && <label>{l("Share link", "Enlace para compartir")}<textarea rows={2} readOnly value={link} /></label>}
        {linkTooLarge && <p role="status">{l("The link exceeds the size limit. Share the text instead.", "El enlace supera el límite de tamaño. Comparte el texto.")}</p>}
        <label className="social-title-choice"><input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
          <span>{l("I want to share this public content", "Quiero compartir este contenido público")}</span></label>
        <div className="button-row">
          <button type="button" disabled={!consent} onClick={() => void copy(text)}>{l("Copy text", "Copiar texto")}</button>
          {link && <button type="button" disabled={!consent} onClick={() => void copy(link)}>{l("Copy link", "Copiar enlace")}</button>}
          <button type="button" className="ghost" disabled={!consent} onClick={() => {
            const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
            const anchor = document.createElement("a"); anchor.href = url; anchor.download = "whatshouldiplay-share.txt"; anchor.click();
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
          }}>{l("Download text", "Descargar texto")}</button>
          {typeof navigator.share === "function" && <button type="button" className="ghost" disabled={!consent} onClick={async () => {
            try { await navigator.share({ title: "WhatShouldIPlay", text, ...(link ? { url: link } : {}) }); }
            catch { setMessage(l("Sharing was cancelled or unavailable. Copy or download instead.", "Se canceló el envío o no está disponible. Puedes copiar o descargar.")); }
          }}>{l("Share", "Compartir")}</button>}
          <button type="button" className="ghost" onClick={() => { setPreview(null); setConsent(false); }}>{l("Close preview", "Cerrar vista previa")}</button>
        </div>
      </div>}
      {message && <p role="status">{message}</p>}
    </section>
  );
};
