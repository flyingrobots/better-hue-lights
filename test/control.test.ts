import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { activeAnimation, executeCommand, finishAnimation, onAnimationChange, recallScene, setRoom, startAnimation, stopAnimation, stopRoomAnimation } from "../src/control.ts";
import type { House, HouseLight, HouseRoom, HouseScene } from "../src/house.ts";
import type { HueSession } from "../src/hue-session.ts";

const kitchen: HouseRoom = { id: "room-k", kind: "room", name: "Kitchen", groupedLightId: "group-k", lightIds: ["light-a"] };
const house: House = {
  homeGroupedLightId: null,
  rooms: [kitchen],
  lights: [{ id: "light-a", name: "Counter", roomName: "Kitchen", on: true, brightness: 70, color: false, xy: null, mirek: null, mirekMin: null, mirekMax: null, dimmable: true, capabilities: "dimmable", gamut: null, gamutType: null, effects: [], reachable: true }],
  scenes: [],
};

const relax: HouseScene = { id: "scene-r", name: "Relax", roomId: "room-k", roomName: "Kitchen", colors: [], allocation: [], brightness: 50, mirek: 400, active: false, hasPalette: false, dynamic: false };

function sessionThat(request: HueSession["request"]): HueSession {
  const unused = () => Promise.reject(new Error("not used"));
  return { credentials: { bridgeHost: "", bridgeId: "", applicationKey: "", clientKey: "" }, request, snapshot: unused, refreshLights: unused };
}

afterEach(() => {
  stopAnimation();
});

describe("room effects", () => {
  test("an effect in another room keeps running", async () => {
    startAnimation(sessionThat(async () => "{}"), house, "Kitchen", "breathe");
    await stopRoomAnimation({ lightIds: ["light-z"] });
    expect(stopAnimation()).toEqual({ status: "stopped" });
    await stopRoomAnimation(kitchen);
  });

  test("names the running effect, and nothing once it is stopped, even while its lamps go back", async () => {
    const seen: unknown[] = [];
    const stopListening = onAnimationChange(() => seen.push(activeAnimation()?.animation ?? null));
    expect(activeAnimation()).toBeNull();
    startAnimation(sessionThat(async () => "{}"), house, "Kitchen", "breathe");
    expect(activeAnimation()).toEqual({ roomId: "room-k", room: "Kitchen", animation: "breathe" });
    startAnimation(sessionThat(async () => "{}"), house, "Kitchen", "tide");
    stopAnimation();
    expect(activeAnimation()).toBeNull();
    await stopRoomAnimation(kitchen);
    stopListening();
    expect(seen.slice(0, 3)).toEqual(["breathe", "tide", null]);
    expect(seen.at(-1)).toBeNull();
  });

  test("an effect that ends by itself says so before its lamps are back", async () => {
    const log = spyOn(console, "error").mockImplementation(() => undefined);
    const seen: unknown[] = [];
    const stopListening = onAnimationChange(() => seen.push(activeAnimation()));
    startAnimation(sessionThat(() => Promise.reject(new Error("bridge did not answer"))), house, "Kitchen", "breathe");
    await Bun.sleep(5);
    stopListening();
    log.mockRestore();
    expect(seen).toEqual([{ roomId: "room-k", room: "Kitchen", animation: "breathe" }, null]);
  });

  test("a room that does not exist leaves the running effect alone", async () => {
    startAnimation(sessionThat(async () => "{}"), house, "Kitchen", "breathe");
    expect(() => startAnimation(sessionThat(async () => "{}"), house, "Garage", "tide")).toThrow("Garage");
    expect(activeAnimation()?.animation).toBe("breathe");
    await stopRoomAnimation(kitchen);
  });

  test("an effect ends when a zone that shares one of its lamps takes over", async () => {
    startAnimation(sessionThat(async () => "{}"), house, "Kitchen", "breathe");
    await stopRoomAnimation({ lightIds: ["light-z", "light-a"] });
    expect(stopAnimation()).toEqual({ status: "idle" });
  });

  // The path that agents and the command line use. Oracle: the request is the last thing the bridge hears.
  test.each([
    ["setting its room", (session: HueSession, at: House) => setRoom(session, at, "Kitchen", false, undefined), "grouped_light/group-k"],
    ["a scene in its room", (session: HueSession, at: House) => recallScene(session, at, "Relax", "Kitchen"), "scene/scene-r"],
  ])("%s ends the effect first", async (_name, change, last) => {
    const paths: string[] = [];
    const stepped = Promise.withResolvers<void>();
    const session = sessionThat(async (call) => {
      paths.push(call.path.replace("/clip/v2/resource/", ""));
      stepped.resolve();
      return "{}";
    });
    const at = { ...house, scenes: [relax] };
    startAnimation(session, at, "Kitchen", "breathe");
    await stepped.promise;
    await change(session, at);
    expect(paths).toEqual(["light/light-a", "light/light-a", last]);
    expect(stopAnimation()).toEqual({ status: "idle" });
  });

  test("a request for a scene that does not exist leaves the running effect alone", async () => {
    const session = sessionThat(async () => "{}");
    startAnimation(session, house, "Kitchen", "breathe");
    await expect(recallScene(session, house, "Relax", "Kitchen")).rejects.toThrow("Relax");
    expect(activeAnimation()?.animation).toBe("breathe");
    await stopRoomAnimation(kitchen);
  });

  test("a typed stop answers once the lamps are back", async () => {
    const session = { ...sessionThat(async () => "{}"), snapshot: async () => house };
    startAnimation(session, house, "Kitchen", "breathe");
    expect(await executeCommand(session, "stop")).toEqual({ status: "stopped" });
    expect(stopAnimation()).toEqual({ status: "idle" });
  });

  test("switching effects waits for the first to end, and Stop goes back to the light before both", async () => {
    const levels: number[] = [];
    const session = sessionThat(async (call) => {
      levels.push((JSON.parse(call.body ?? "{}") as { dimming: { brightness: number } }).dimming.brightness);
      return "{}";
    });
    startAnimation(session, house, "Kitchen", "breathe");
    await Bun.sleep(5);
    // The house cache follows the bridge, so by now it holds a level the first effect wrote.
    const during = { ...house, lights: house.lights.map((light) => ({ ...light, brightness: 28 })) };
    startAnimation(session, during, "Kitchen", "tide");
    await Bun.sleep(5);
    await stopRoomAnimation(kitchen);
    expect(levels).toEqual([28, 70, 18, 70]);
  });

  // Oracle: every lamp has the power, brightness, and mode it had, so an off lamp does not come on later in an effect's color.
  test.each(["ember", "aurora"] as const)("%s gives every lamp its white or color back", async (animation) => {
    const [plain] = house.lights as [HouseLight];
    const tunable = { ...plain, color: true, mirekMin: 153, mirekMax: 500 };
    const lamps: HouseLight[] = [
      { ...tunable, id: "in-color", xy: { x: 0.2, y: 0.1 } },
      // The bridge reports the xy of a white too.
      { ...tunable, id: "in-white", xy: { x: 0.45, y: 0.41 }, mirek: 366 },
      { ...tunable, id: "off", on: false, brightness: 30, xy: { x: 0.6, y: 0.3 } },
      { ...plain, id: "dimmable" },
    ];
    const writes = new Map<string, unknown[]>(lamps.map(({ id }) => [id, []]));
    const session = sessionThat(async (call) => {
      writes.get(call.path.split("/").at(-1) ?? "")?.push(JSON.parse(call.body ?? "{}"));
      return "{}";
    });
    startAnimation(session, { ...house, lights: lamps, rooms: [{ ...kitchen, lightIds: lamps.map(({ id }) => id) }] }, "Kitchen", animation);
    await stopRoomAnimation({ lightIds: ["in-color"] });
    const dynamics = { duration: 500 };
    expect(Object.fromEntries([...writes].map(([id, bodies]) => [id, bodies.at(-1)]))).toEqual({
      "in-color": { on: { on: true }, dimming: { brightness: 70 }, color: { xy: { x: 0.2, y: 0.1 } }, dynamics },
      "in-white": { on: { on: true }, dimming: { brightness: 70 }, color_temperature: { mirek: 366 }, dynamics },
      off: { on: { on: false }, dimming: { brightness: 30 }, color: { xy: { x: 0.6, y: 0.3 } }, dynamics },
      dimmable: { on: { on: true }, dimming: { brightness: 70 }, dynamics },
    });
  });

  test("a bridge that stops answering ends the effect without an unhandled error", async () => {
    const log = spyOn(console, "error").mockImplementation(() => undefined);
    startAnimation(sessionThat(() => Promise.reject(new Error("bridge did not answer"))), house, "Kitchen", "breathe");
    await stopRoomAnimation(kitchen);
    expect(stopAnimation()).toEqual({ status: "idle" });
    expect(log.mock.calls).toEqual([["effect breathe ended: bridge did not answer"]]);
    log.mockRestore();
  });

  test("waiting for an effect ends once its lamps are back", async () => {
    const order: string[] = [];
    const answered = Promise.withResolvers<void>();
    const asked = Promise.withResolvers<void>();
    startAnimation(sessionThat(async (call) => {
      if (!(call.body ?? "").includes('"brightness":70')) return "{}";
      asked.resolve();
      await answered.promise;
      order.push("lamp is back");
      return "{}";
    }), house, "Kitchen", "breathe");
    const waiting = finishAnimation().then(() => order.push("wait is over"));
    stopAnimation();
    await asked.promise;
    answered.resolve();
    await waiting;
    await stopRoomAnimation(kitchen);
    expect(order).toEqual(["lamp is back", "wait is over"]);
  });

  test("waiting for an effect that fails rejects with the reason, and logs nothing of its own", async () => {
    const log = spyOn(console, "error").mockImplementation(() => undefined);
    startAnimation(sessionThat(() => Promise.reject(new Error("bridge did not answer"))), house, "Kitchen", "breathe");
    const outcome = await finishAnimation().then(() => "finished", (error: Error) => error.message);
    const logged = log.mock.calls.length;
    log.mockRestore();
    expect({ outcome, logged }).toEqual({ outcome: "bridge did not answer", logged: 0 });
  });

  test("waiting with no effect running ends at once", async () => {
    expect(await finishAnimation()).toBeUndefined();
  });
});
