import { useRoom } from "../RoomContext";
import { SteamFileImportPanel } from "./SteamFileImportPanel";

export function SteamImportPanel() {
  const { steamImportGames, applySteamImport } = useRoom();
  return <SteamFileImportPanel games={steamImportGames} onApply={applySteamImport}
    onClear={() => applySteamImport([])} />;
}
