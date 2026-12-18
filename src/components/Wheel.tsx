import { formatCount } from "../lib/appUtils";
import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";

interface WheelProps {
  games: string[];
  rotation: number;
  spinning: boolean;
  spinDurationMs?: number;
  onSpinEnd: () => void;
  winnerIndex?: number;
}

// A compact reveal shows eight consecutive pool numbers, wrapping at the end.
// The selector owns randomness. Mapping its frozen result to a slot is visual only.
export function Wheel({ games, rotation, spinning, spinDurationMs = 4800, onSpinEnd, winnerIndex }: WheelProps) {
  const { t, i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const size = games.length;
  const compact = size > 12;
  const count = compact ? 8 : Math.max(size, 1);
  const slot = (winnerIndex ?? 0) % count;
  const offset = (winnerIndex ?? 0) - slot;
  const indices = Array.from({ length: size ? count : 0 }, (_, i) => (i + offset) % size);
  const segment = 360 / count;
  const labels = size <= 6;
  const turn = compact && winnerIndex !== undefined
    ? Math.round(rotation / 360) * 360 + 360 - (slot + .5) * segment
    : rotation;
  const background = size ? "conic-gradient(" + indices.map((_, i) => {
    const color = "abcdef"[i % 6];
    return `var(--slice-${color}) ${i * segment}deg ${(i + 1) * segment}deg`;
  }).join(",") + ")" : "var(--paper)";

  return <div className="wheel-shell">
    <div className="wheel-pointer" aria-hidden="true" />
    <div className="wheel-rim">
    <div className="wheel" role="img" aria-label={size ? t("wheelAriaLoaded", { count: size }) : t("wheelAriaEmpty")}
      style={{
        "--rotation": `${turn}deg`,
        "--wheel-bg": background,
        "--transition": spinning && spinDurationMs ? `transform ${spinDurationMs}ms cubic-bezier(.15,.65,.15,1)` : "none",
      } as CSSProperties}
      onTransitionEnd={(event) => {
        if (event.target === event.currentTarget && event.propertyName === "transform") onSpinEnd();
      }}>
      {indices.map((index, i) => {
        const angle = (i + .5) * segment;
        return <div key={i} aria-hidden="true" className="wheel-label"
          style={{ "--label-angle": angle + "deg", "--label-flip": angle > 180 ? "180deg" : "0deg",
            color: i % 2 === 0 ? "var(--slice-light)" : "var(--slice-dark)" } as CSSProperties}>
          <span>{labels ? games[index] : formatCount(index + 1, i18n.resolvedLanguage)}</span>
        </div>;
      })}
    </div>
    </div>
    <div className="wheel-center" aria-hidden="true">
      {size ? es ? <>UN BUEN<br/>JUEGO</> : <>ONE GOOD<br/>GAME</> : t("wheelEmpty")}
    </div>
  </div>;
}
