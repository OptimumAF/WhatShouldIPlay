import { pasteTitleList } from "../../components/bulkTitlePaste";
import type { RefObject } from "react";
import { useState } from "react";
import { useRoom } from "../RoomContext";
import { useTranslation } from "react-i18next";

interface OnboardingStepItem {
  titleKey: string;
  descriptionKey: string;
}

export interface OnboardingModalProps {
  show: boolean;
  onboardingCardRef: RefObject<HTMLDivElement | null>;
  steps: OnboardingStepItem[];
  currentStep: number;
  onStepSelect: (index: number) => void;
  onSkip: () => void;
  onBack: () => void;
  onNext: () => void;
  onFinish: () => void;
}

export function OnboardingModal({ show, onboardingCardRef, onSkip }: OnboardingModalProps) {
  const { t, i18n } = useTranslation();
  const { startWithList, openImport, manualInput, setManualInput } = useRoom();
  const [sample, setSample] = useState<string | null>(null);
  if (!show) return null;
  const es = i18n.language.startsWith("es");
  const l = (en: string, translated: string) => es ? translated : en;
  const examples = ["Lighthouse Letters", "Amber Arches", "Pinecone Rally"];
  return <div className="onboarding-overlay">
    <div ref={onboardingCardRef} className="onboarding-card" role="dialog" aria-modal="true"
      aria-labelledby="onboarding-title" aria-describedby="onboarding-description" tabIndex={-1}>
      <p className="winner-tag">{t("quickStart")}</p>
      <h2 id="onboarding-title">{l("What could you play tonight?", "¿A qué podrías jugar esta noche?")}</h2>
      <p id="onboarding-description">{l("Start with a few titles. Your list stays on this device.", "Empieza con unos títulos. La lista se guarda en este dispositivo.")}</p>
      <label htmlFor="starter-list">{l("Paste titles, one per line or separated by commas", "Pega títulos, uno por línea o separados por comas")}</label>
      <textarea id="starter-list" onPaste={event => pasteTitleList(event, setManualInput)} value={manualInput} rows={3} onChange={e=>setManualInput(e.target.value)} />
      <div className="start-options">
        <button type="button" disabled={!/[^,\s]/.test(manualInput)} onClick={startWithList}>{l("Use my list", "Usar mi lista")}</button>
        <button type="button" className="ghost" onClick={openImport}>{l("Import a file", "Importar archivo")}</button>
      </div>
      <details onToggle={event => { if (!event.currentTarget.open) setSample(null); }}>
        <summary>{l("Try a sample shelf", "Probar una lista de ejemplo")}</summary>
        <p>{l("Fictional titles. Nothing from this demo is saved.", "Títulos ficticios. Esta demostración no guarda nada.")}</p>
        <p>{examples.join(" · ")}</p>
        <button onClick={() => setSample(examples[Math.floor(Math.random() * examples.length)])}>{l("Try a sample pick", "Probar un sorteo")}</button>
        {sample && <p role="status">{l("Sample result", "Ejemplo")} · <strong>{sample}</strong></p>}
      </details>
      <div className="button-row"><button type="button" className="text-action ghost" onClick={onSkip}>{t("skip")}</button></div>
    </div>
  </div>;
}
