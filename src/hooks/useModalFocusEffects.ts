import { useEffect, type RefObject } from "react";
import { getFocusableElements, keepFocusInContainer } from "../lib/appUtils";

interface UseModalFocusEffectsInput {
  showWinnerPopup: boolean;
  winnerPopupRef: RefObject<HTMLDivElement | null>;
  winnerPopupCloseRef: RefObject<HTMLButtonElement | null>;
  setShowWinnerPopup: (value: boolean) => void;
  showOnboarding: boolean;
  onboardingCardRef: RefObject<HTMLDivElement | null>;
  setShowOnboarding: (value: boolean) => void;
}

export const useModalFocusEffects = ({
  showWinnerPopup,
  winnerPopupRef,
  winnerPopupCloseRef,
  setShowWinnerPopup,
  showOnboarding,
  onboardingCardRef,
  setShowOnboarding,
}: UseModalFocusEffectsInput) => {
  useEffect(() => {
    if (!showWinnerPopup) return;
    const container = winnerPopupRef.current;
    if (!container) return;
    const previousFocus = document.activeElement instanceof HTMLElement && document.activeElement !== document.body
      ? document.activeElement : null;
    const focusable = getFocusableElements(container);
    const initialFocus = winnerPopupCloseRef.current ?? focusable[0] ?? container;
    initialFocus.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setShowWinnerPopup(false);
        return;
      }
      keepFocusInContainer(event, container);
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      requestAnimationFrame(() => {
        if (document.querySelector('[role="dialog"]:not([inert])')) return;
        const target = (previousFocus?.isConnected && previousFocus.tabIndex >= 0 && previousFocus.getClientRects().length &&
          !previousFocus.matches(":disabled") && !previousFocus.closest("[inert]") ? previousFocus : null) ??
          document.querySelector<HTMLElement>(".play-stage-actions button:enabled") ??
          document.querySelector<HTMLElement>(".task-trigger.is-active");
        target?.focus();
      });
    };
  }, [setShowWinnerPopup, showWinnerPopup, winnerPopupCloseRef, winnerPopupRef]);

  useEffect(() => {
    if (!showOnboarding) return;
    const container = onboardingCardRef.current;
    if (!container) return;
    const previousFocus = document.activeElement instanceof HTMLElement && document.activeElement !== document.body
      ? document.activeElement : null;
    const focusable = getFocusableElements(container);
    (focusable[0] ?? container).focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setShowOnboarding(false);
        return;
      }
      keepFocusInContainer(event, container);
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      requestAnimationFrame(() => {
        if (document.querySelector('[role="dialog"]:not([inert])')) return;
        const target = previousFocus?.isConnected ? previousFocus :
          document.querySelector<HTMLElement>(".play-stage-actions button:enabled") ??
          document.querySelector<HTMLElement>(".task-trigger.is-active");
        target?.focus();
      });
    };
  }, [onboardingCardRef, setShowOnboarding, showOnboarding]);
};
