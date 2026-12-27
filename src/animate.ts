import { NO_EFFECT } from "./bulb-effects.ts";
import type { AnimationName } from "./command.ts";
import type { HouseLight } from "./house.ts";

export type LightWrite = {
  lightId: string;
  on: boolean;
  brightness: number;
  mirek?: number;
  xy?: { x: number; y: number };
};

const AURORA: Array<{ x: number; y: number }> = [
  { x: 0.17, y: 0.34 },
  { x: 0.25, y: 0.52 },
  { x: 0.38, y: 0.48 },
  { x: 0.51, y: 0.41 },
];

export function planAnimation(name: AnimationName, lights: HouseLight[], steps: number): LightWrite[][] {
  if (lights.length === 0) throw new Error("that room has no lights to animate");
  if (steps < 1) throw new Error("animation needs at least one step");
  const plan: LightWrite[][] = [];
  for (let step = 0; step < steps; step += 1) {
    plan.push(lights.map((light, index) => frame(name, light, index, lights.length, step)));
  }
  return plan;
}

function frame(name: AnimationName, light: HouseLight, index: number, count: number, step: number): LightWrite {
  switch (name) {
    case "breathe": {
      const brightness = step % 2 === 0 ? 28 : 82;
      return { lightId: light.id, on: true, brightness };
    }
    case "chase": {
      const active = step % count;
      return { lightId: light.id, on: true, brightness: index === active ? 90 : 8 };
    }
    case "ember": {
      const hot = (step + index) % 2 === 0;
      return { lightId: light.id, on: true, brightness: hot ? 46 : 22, mirek: hot ? 450 : 370 };
    }
    case "tide": {
      const phase = (step + index) % 4;
      const brightness = [18, 40, 72, 40][phase] ?? 40;
      return { lightId: light.id, on: true, brightness };
    }
    case "aurora": {
      const color = AURORA[(step + index) % AURORA.length];
      const write: LightWrite = { lightId: light.id, on: true, brightness: 55 };
      if (light.color && color !== undefined) write.xy = color;
      else write.mirek = 320 + ((step + index) % 3) * 40;
      return write;
    }
    default: {
      const exhaustive: never = name;
      throw new Error(`unknown animation ${exhaustive}`);
    }
  }
}

/** `endsEffect` also ends what the bulb runs by itself, because a brightness alone leaves that going. */
export function lightWriteBody(write: LightWrite, endsEffect: boolean): string {
  const body: Record<string, unknown> = {
    on: { on: write.on },
    dimming: { brightness: write.brightness },
    dynamics: { duration: 700 },
  };
  if (write.mirek !== undefined) body.color_temperature = { mirek: write.mirek };
  if (write.xy !== undefined) body.color = { xy: write.xy };
  if (endsEffect) body.effects = { effect: NO_EFFECT };
  return JSON.stringify(body);
}
