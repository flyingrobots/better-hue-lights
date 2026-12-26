import { describe, expect, test } from "bun:test";
import { beginPreview, clearPreview, commitPreview, restorePatch, type RoomSceneState } from "../web/src/lib/scene-audition.ts";

const idle: RoomSceneState = {
  activeSceneId: "scene-relax",
  previewSceneId: null,
  snapshot: null,
};

const snapshot = {
  roomId: "room-living",
  activeSceneId: "scene-relax",
  dynamic: false,
  lights: [{ id: "light-a", on: true, brightness: 40, xy: { x: 0.4, y: 0.3 }, mirek: null, color: true }],
};

describe("scene audition", () => {
  test("keeps the first snapshot when a second scene is previewed", () => {
    const later = {
      roomId: "room-living",
      activeSceneId: "scene-night",
      dynamic: false,
      lights: [{ id: "light-a", on: true, brightness: 10, xy: { x: 0.2, y: 0.2 }, mirek: null, color: true }],
    };
    const first = beginPreview(idle, "scene-night", snapshot);
    const second = beginPreview(first, "scene-read", later);
    expect(first.previewSceneId).toBe("scene-night");
    expect(second.previewSceneId).toBe("scene-read");
    expect(second.snapshot).toBe(snapshot);
    expect(second.activeSceneId).toBe("scene-relax");
  });

  test("commits the previewed scene and drops the snapshot", () => {
    const previewing = beginPreview(idle, "scene-night", snapshot);
    const committed = commitPreview(previewing);
    expect(committed.activeSceneId).toBe("scene-night");
    expect(committed.previewSceneId).toBeNull();
    expect(committed.snapshot).toBeNull();
  });

  test("cancel restores the committed scene and drops the preview", () => {
    const previewing = beginPreview(idle, "scene-night", snapshot);
    const cancelled = clearPreview(previewing);
    expect(cancelled.activeSceneId).toBe("scene-relax");
    expect(cancelled.previewSceneId).toBeNull();
    expect(cancelled.snapshot).toBeNull();
  });

  test("restores an off light without turning it back on", () => {
    expect(restorePatch({ id: "light-a", on: false, brightness: 40, xy: { x: 0.4, y: 0.3 }, mirek: 320, color: true })).toEqual({
      on: false,
    });
  });

  test("restores a white-mode light by its warmth rather than its reported xy", () => {
    expect(restorePatch({ id: "light-a", on: true, brightness: 40, xy: { x: 0.46, y: 0.41 }, mirek: 370, color: true })).toEqual({
      on: true,
      brightness: 40,
      mirek: 370,
    });
  });

  test("restores a color-mode light by its xy", () => {
    expect(restorePatch({ id: "light-a", on: true, brightness: 40, xy: { x: 0.2, y: 0.1 }, mirek: null, color: true })).toEqual({
      on: true,
      brightness: 40,
      xy: { x: 0.2, y: 0.1 },
    });
  });
});
