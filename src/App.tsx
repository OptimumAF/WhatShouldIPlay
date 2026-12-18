import { useState } from "react";
import { RoomContext } from "./features/RoomContext";
import { AppShellView } from "./features/layout/AppShellView";
import { useAppController } from "./hooks/useAppController";

import { ReceivedShareView, useIncomingShare } from "./components/ResultSharePanel";

function PrivateWorkspace() {
  const { room, ...appShellProps } = useAppController();

  return <RoomContext.Provider value={room}><AppShellView {...appShellProps} /></RoomContext.Provider>;
}

// A public URL opens without reading or rendering the recipient's library.
function PublicEntry({ finish }: { finish: () => void }) {
  const share = useIncomingShare();
  if (!share.active) return <PrivateWorkspace />;
  return <main className="layout">
    <header className="hero hero-masthead"><h1 className="wordmark" aria-label="WhatShouldIPlay">What should<br/>I <em>play?</em></h1></header>
    <ReceivedShareView payload={share.payload} onContinue={() => { share.clear(); finish(); }} />
  </main>;
}

export default function App() {
  const [publicEntry, setPublicEntry] = useState(() => location.hash.startsWith("#share="));
  return publicEntry ? <PublicEntry finish={() => setPublicEntry(false)} /> : <PrivateWorkspace />;
}
