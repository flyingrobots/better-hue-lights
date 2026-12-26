export type RoomTab = "scenes" | "lights";

/** Keep the open Scenes or Lights tab when the same room is selected again. */
export function roomTabAfterSelect(
  previousRoomId: string | null,
  nextRoomId: string,
  currentTab: RoomTab,
): RoomTab {
  if (previousRoomId === nextRoomId) return currentTab;
  return "scenes";
}
