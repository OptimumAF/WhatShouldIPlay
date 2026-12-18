import { useLayoutEffect, useRef, type ReactNode } from "react";
import { keepFocusInContainer } from "../../lib/appUtils";
import clsx from "clsx";
import { X } from "lucide-react";

interface WorkspaceShellProps {
  settingsSheetMode: boolean;
  hideSettingsLabel: string;
  onCloseSettings: () => void;
  settingsSidebarVisible: boolean;
  showSettingsPane: boolean;
  activeTab: string;
  gameSettingsAriaLabel: string;
  settingsSheetTitle: string;
  settingsContent: ReactNode;
  mainContent: ReactNode;
}

export function WorkspaceShell({
  settingsSheetMode,
  hideSettingsLabel,
  onCloseSettings,
  settingsSidebarVisible,
  showSettingsPane,
  activeTab,
  gameSettingsAriaLabel,
  settingsSheetTitle,
  settingsContent,
  mainContent,
}: WorkspaceShellProps) {
  const sheet = useRef<HTMLElement>(null);
  const close = useRef(onCloseSettings);
  close.current = onCloseSettings;
  useLayoutEffect(() => {
    const panel = sheet.current;
    if (!settingsSheetMode || !panel) return;
    const prior = document.activeElement as HTMLElement | null;
    const viewport = window.visualViewport;
    const resize = () => {
      if (!viewport) return;
      panel.style.setProperty("--sheet-height", viewport.height + "px");
      panel.style.setProperty("--sheet-bottom", Math.max(0, innerHeight - viewport.height - viewport.offsetTop) + "px");
      if (panel.contains(document.activeElement)) document.activeElement?.scrollIntoView({block: "nearest"});
    };
    const keyDown = (event: KeyboardEvent) => {
      if (panel.closest("[inert]")) return;
      if (event.key === "Escape") close.current();
      else keepFocusInContainer(event, panel);
    };
    panel.querySelector<HTMLElement>(".settings-sheet-close")?.focus();
    resize();
    viewport?.addEventListener("resize", resize);
    viewport?.addEventListener("scroll", resize);
    window.addEventListener("keydown", keyDown);
    return () => {
      viewport?.removeEventListener("resize", resize);
      viewport?.removeEventListener("scroll", resize);
      window.removeEventListener("keydown", keyDown);
      requestAnimationFrame(() => (prior?.isConnected && prior !== document.body ? prior :
        document.querySelector<HTMLElement>(".task-trigger.is-active"))?.focus());
    };
  }, [settingsSheetMode]);

  return (
    <>
      {settingsSheetMode ? (
        <button type="button" tabIndex={-1} aria-hidden="true" className="settings-sheet-backdrop" aria-label={hideSettingsLabel} onClick={onCloseSettings} />
      ) : null}

      <div
        className={clsx(
          "workspace",
          !settingsSidebarVisible && "sidebar-collapsed",
          !showSettingsPane && "settings-tab-hidden",
          `tab-${activeTab}`,
        )}
        id="main-content" tabIndex={-1}
      >
        <aside ref={sheet}
          id="settings-sidebar"
          aria-label={gameSettingsAriaLabel}
          className={clsx("settings-sidebar", !settingsSidebarVisible && "is-collapsed")}
          role={settingsSheetMode ? "dialog" : undefined}
          aria-modal={settingsSheetMode ? true : undefined}
        >
          {settingsSheetMode ? (
            <div className="settings-sheet-head">
              <strong>{settingsSheetTitle}</strong>
              <button type="button" className="ghost compact settings-sheet-close" onClick={onCloseSettings}>
                <span className="button-label">
                  <X className="ui-icon" aria-hidden="true" />
                  {hideSettingsLabel}
                </span>
              </button>
            </div>
          ) : null}
          {settingsContent}
        </aside>

        <div className="content-stack" inert={settingsSheetMode}>{mainContent}</div>
      </div>
    </>
  );
}
