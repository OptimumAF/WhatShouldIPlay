import { SlidersHorizontal, WandSparkles } from "lucide-react";
import { useRoom } from "../RoomContext";
import { useTranslation } from "react-i18next";
import { HelpTip } from "../../components/HelpTip";
import { formatNumber } from "../../lib/appUtils";

type SourceToggleKey = "steamcharts" | "steamdb" | "twitchmetrics" | "itchio" | "manual" | "steamImport";
type SpinSpeedProfile = "cinematic" | "balanced" | "rapid";

interface PresetCard {
  id: string;
  label: string;
  description: string;
}

interface WeightRow {
  source: SourceToggleKey;
  label: string;
  value: number;
  suggested: number;
}

interface SpinSpeedOption {
  id: SpinSpeedProfile;
  label: string;
}

interface SelectionRulesPanelProps {
  presetCards: PresetCard[];
  activePreset: string;
  onApplyPreset: (presetId: string) => void;
  weightedMode: boolean;
  onWeightedModeChange: (value: boolean) => void;
  cooldownSpins: number;
  onCooldownSpinsChange: (value: number) => void;
  adaptiveRecommendations: boolean;
  onAdaptiveRecommendationsChange: (value: boolean) => void;
  onApplySuggestedWeights: () => void;
  behaviorSignalsCount: number;
  spinSpeedProfile: SpinSpeedProfile;
  spinSpeedOptions: SpinSpeedOption[];
  onSpinSpeedProfileChange: (value: SpinSpeedProfile) => void;
  effectiveSpinDurationMs: number;
  reducedSpinAnimation: boolean;
  onReducedSpinAnimationChange: (value: boolean) => void;
  weightRows: WeightRow[];
  onSourceWeightChange: (source: SourceToggleKey, value: number) => void;
  loadingData: boolean;
  loadingError: string | null;
}

export function SelectionRulesPanel({
  presetCards,
  activePreset,
  onApplyPreset,
  weightedMode,
  onWeightedModeChange,
  cooldownSpins,
  onCooldownSpinsChange,
  adaptiveRecommendations,
  onAdaptiveRecommendationsChange,
  onApplySuggestedWeights,
  behaviorSignalsCount,
  spinSpeedProfile,
  spinSpeedOptions,
  onSpinSpeedProfileChange,
  effectiveSpinDurationMs,
  reducedSpinAnimation,
  onReducedSpinAnimationChange,
  weightRows,
  onSourceWeightChange,
  loadingData,
  loadingError,
}: SelectionRulesPanelProps) {
  const { t, i18n } = useTranslation();
  const { resetLearning, learningResetAt } = useRoom();
  const es = i18n.language.startsWith("es");
  const decimal = (value: number) => formatNumber(value, { minimumFractionDigits: 1, maximumFractionDigits: 1 }, i18n.resolvedLanguage);

  return (
    <>
      <section className="panel" aria-labelledby="mode-presets-heading">
        <h2 id="mode-presets-heading" className="section-heading">
          <span className="heading-label">
            <SlidersHorizontal className="ui-icon" aria-hidden="true" />
            {t("settingsSection.rules.title")}
          </span>
          <HelpTip text={t("helpTips.weightedWheel")} />
        </h2>
        <p className="muted">{t("settingsSection.rules.description")}</p>
        <div className="preset-grid">
          {presetCards.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className={`preset-card ${activePreset === preset.id ? "is-active" : ""}`}
              onClick={() => onApplyPreset(preset.id)}
            >
              <strong>{preset.label}</strong>
              <span>{preset.description}</span>
            </button>
          ))}
        </div>

        <div className="odds-controls">
          <label className="inline-check">
            <input type="checkbox" checked={weightedMode} onChange={(event) => onWeightedModeChange(event.target.checked)} />
            <span>{t("weightedWheel")}</span>
            <HelpTip text={t("helpTips.weightedWheel")} />
          </label>
          <label className="cooldown-control">
            <span>{t("cooldownSpins")}</span>
            <HelpTip text={t("helpTips.cooldown")} />
            <input
              type="range"
              min={0}
              max={20}
              value={cooldownSpins}
              onChange={(event) => onCooldownSpinsChange(Number(event.target.value))}
            />
            <strong>{cooldownSpins}</strong>
          </label>
        </div>

        <div className="odds-controls">
          <label className="inline-check">
            <input
              type="checkbox"
              checked={adaptiveRecommendations}
              onChange={(event) => onAdaptiveRecommendationsChange(event.target.checked)}
            />
            <span>{t("adaptiveRecommendations")}</span>
            <HelpTip text={t("helpTips.adaptive")} />
          </label>
          <button type="button" className="ghost" onClick={onApplySuggestedWeights} disabled={behaviorSignalsCount < 3}>
            <span className="button-label">
              <WandSparkles className="ui-icon" aria-hidden="true" />
              {t("applySuggestedWeights")}
            </span>
          </button>
        </div>
        <p className="muted">{t("behaviorSignalsTracked", { count: behaviorSignalsCount })}</p>
        <p>{es ? "En modo adaptativo, jugar, completar, marcar como favorito o valorar positivamente aumenta el peso de las fuentes de ese juego. Solo se cuenta la señal más fuerte de cada juego." :
          "Adaptive mode favors sources of games you play, finish, favorite or enjoy. Only the strongest signal per game counts."}</p>
        <button type="button" className="ghost" disabled={behaviorSignalsCount === 0} onClick={resetLearning}>
          {es ? "Reiniciar aprendizaje" : "Reset learning"}
        </button>
        {learningResetAt && <p role="status">{es ? "Solo se usan señales posteriores a " : "Learning uses only signals after "}{new Date(learningResetAt).toLocaleString(i18n.language)}. {es?"Se conserva el historial.":"History is preserved."}</p>}

        <div className="spin-motion-grid">
          <label className="filter-field">
            <span>{t("spinSpeedProfile")}</span>
            <select value={spinSpeedProfile} onChange={(event) => onSpinSpeedProfileChange(event.target.value as SpinSpeedProfile)}>
              {spinSpeedOptions.map((profile) => (
                <option key={profile.id} value={profile.id}>
                  {profile.label}
                </option>
              ))}
            </select>
            <small className="filter-help">{t("approxSpinTime", { seconds: decimal(effectiveSpinDurationMs / 1000) })}</small>
          </label>
          <label className="inline-check">
            <input
              type="checkbox"
              checked={reducedSpinAnimation}
              onChange={(event) => onReducedSpinAnimationChange(event.target.checked)}
            />
            <span>{t("reducedSpinAnimation")}</span>
            <HelpTip text={t("helpTips.reducedSpin")} />
          </label>
        </div>
      </section>

      <section className="panel" aria-labelledby="weights-heading">
        <h2 id="weights-heading" className="section-heading">
          <span className="heading-label">
            <WandSparkles className="ui-icon" aria-hidden="true" />
            {t("perSourceMultipliers")}
          </span>
          <HelpTip text={t("helpTips.perSourceMultipliers")} />
        </h2>
        <p className="muted">{t("settingsSection.rules.weightsDescription")}</p>

        <div className="weights-grid">
          {weightRows.map((weight) => (
            <label key={weight.source} className="weight-row">
              <span>{weight.label}</span>
              <input
                type="range"
                min={0.1}
                max={3}
                step={0.1}
                disabled={!weightedMode}
                value={weight.value}
                onChange={(event) => onSourceWeightChange(weight.source, Number(event.target.value))}
              />
              <strong>{decimal(weight.value)}x</strong>
            </label>
          ))}
        </div>

        <div className="weights-grid">
          <p className="muted">
            {t("suggestedMultipliers")}
            <HelpTip text={t("helpTips.suggestedMultipliers")} />
          </p>
          {weightRows.map((weight) => (
            <div key={`suggested-${weight.source}`} className="weight-row suggested-row" aria-live="polite">
              <span>{weight.label}</span>
              <div className="suggested-bar" aria-hidden="true" />
              <strong>{decimal(weight.suggested)}x</strong>
            </div>
          ))}
        </div>

        {loadingData ? (
          <p className="status" role="status" aria-live="polite">
            {t("loadingData")}
          </p>
        ) : null}
        {loadingError ? (
          <p className="status error" role="alert">
            {loadingError}
          </p>
        ) : null}
      </section>
    </>
  );
}
