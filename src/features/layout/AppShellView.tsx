import type { ComponentProps } from "react";
import { AppHeader } from "./AppHeader";
import { UpdateBanners } from "./UpdateBanners";
import { WorkspaceShell } from "./WorkspaceShell";
import { OnboardingModal, type OnboardingModalProps } from "./OnboardingModal";
import { ToastStack } from "./ToastStack";
import { WinnerModal, type WinnerModalProps } from "../play/WinnerModal";
import { SettingsContent, type SettingsContentProps } from "../settings/SettingsContent";
import { MainContentPanels, type MainContentPanelsProps } from "./MainContentPanels";

interface ScreenReaderAnnouncement {
  id: string | number;
  text: string;
}

import { useRoom } from "../RoomContext";
import { useTranslation } from "react-i18next";

function SaveWarning() {
  const { workspace: { persistence }, openSettings } = useRoom();
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  if (["saving", "saved"].includes(persistence.status)) return null;
  return <div role="alert" className="panel">
    {es ? "Cambios sin guardar. Revisa el espacio local antes de salir." : "Unsaved changes. Review your local workspace before leaving."}
    <button type="button" onClick={openSettings}>{es ? "Abrir ajustes" : "Review settings"}</button>
  </div>;
}

export interface AppShellViewProps {
  skipToMainLabel: string;
  appHeaderProps: ComponentProps<typeof AppHeader>;
  updateBannerProps: ComponentProps<typeof UpdateBanners>;
  workspaceShellProps: Omit<ComponentProps<typeof WorkspaceShell>, "settingsContent" | "mainContent"> & {
    showSettingsPane: boolean;
  };
  settingsContentProps: SettingsContentProps;
  mainContentProps: MainContentPanelsProps;
  onboardingModalProps: OnboardingModalProps;
  toastStackProps: ComponentProps<typeof ToastStack>;
  winnerModalProps: WinnerModalProps;
  screenReaderPolite: ScreenReaderAnnouncement;
  screenReaderAssertive: ScreenReaderAnnouncement;
}

export function AppShellView({
  skipToMainLabel,
  appHeaderProps,
  updateBannerProps,
  workspaceShellProps,
  settingsContentProps,
  mainContentProps,
  onboardingModalProps,
  toastStackProps,
  winnerModalProps,
  screenReaderPolite,
  screenReaderAssertive,
}: AppShellViewProps) {
  const modalOpen = winnerModalProps.show || onboardingModalProps.show;
  return (
    <main className="layout">
      {/* Keep announcements in the accessibility tree when the workspace
          becomes inert on the same render as a result or a settings sheet. */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        <span key={screenReaderPolite.id}>{screenReaderPolite.text}</span>
      </div>
      <div className="sr-only" aria-live="assertive" aria-atomic="true">
        <span key={screenReaderAssertive.id}>{screenReaderAssertive.text}</span>
      </div>
      <div style={{ display: "contents" }} inert={modalOpen}>
      <div style={{display: "contents"}} inert={workspaceShellProps.settingsSheetMode}>
      <a className="skip-link" href="#main-content" onClick={event => { event.preventDefault(); document.getElementById("main-content")?.focus(); }}>
        {skipToMainLabel}
      </a>
      <AppHeader {...appHeaderProps} />
      <SaveWarning />
      <UpdateBanners {...updateBannerProps} />
      </div>
      <WorkspaceShell
        {...workspaceShellProps}
        settingsContent={
          workspaceShellProps.showSettingsPane ? (
            <SettingsContent {...settingsContentProps} />
          ) : null
        }
        mainContent={<MainContentPanels {...mainContentProps} />}
      />

      <div inert={workspaceShellProps.settingsSheetMode} style={{display: "contents"}}><ToastStack {...toastStackProps} /></div>
      </div>
      {onboardingModalProps.show && <OnboardingModal {...onboardingModalProps} />}
      <WinnerModal {...winnerModalProps} />
    </main>
  );
}
