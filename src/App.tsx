import { RoomContext } from "./features/RoomContext";
import { AppShellView } from "./features/layout/AppShellView";
import { useAppController } from "./hooks/useAppController";

export default function App() {
  const { room, ...appShellProps } = useAppController();

  return <RoomContext.Provider value={room}><AppShellView {...appShellProps} /></RoomContext.Provider>;
}
