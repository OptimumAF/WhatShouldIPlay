import { createContext, useContext } from "react";
import type { useAppController } from "../hooks/useAppController";

export const RoomContext = createContext<ReturnType<typeof useAppController>["room"] | null>(null);
export function useRoom() {
  const room = useContext(RoomContext);
  if (!room) throw new Error("Missing workspace provider");
  return room;
}
