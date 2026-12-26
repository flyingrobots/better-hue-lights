import { z } from "zod";

export const bridgeConfigSchema = z.object({
  name: z.string(),
  bridgeid: z.string().regex(/^[0-9A-Fa-f]{16}$/),
  modelid: z.string(),
});

export type BridgeConfig = z.infer<typeof bridgeConfigSchema>;

const pairSuccessSchema = z.object({
  success: z.object({
    username: z.string().min(1),
    clientkey: z.string().min(1),
  }),
});

const pairErrorSchema = z.object({
  error: z.object({
    type: z.number(),
    description: z.string(),
  }),
});

const pairResponseSchema = z.array(z.union([pairSuccessSchema, pairErrorSchema]));

export type PairResult =
  | { kind: "paired"; applicationKey: string; clientKey: string }
  | { kind: "link_button_not_pressed" }
  | { kind: "rejected"; description: string };

export function parsePairResponse(text: string): PairResult {
  const parsed: unknown = JSON.parse(text);
  const rows = pairResponseSchema.parse(parsed);
  const first = rows[0];
  if (first === undefined) {
    return { kind: "rejected", description: "bridge returned an empty pairing response" };
  }
  if ("success" in first) {
    return {
      kind: "paired",
      applicationKey: first.success.username,
      clientKey: first.success.clientkey,
    };
  }
  if (first.error.type === 101) {
    return { kind: "link_button_not_pressed" };
  }
  return { kind: "rejected", description: first.error.description };
}

const lightSchema = z.object({
  id: z.string().min(1),
  metadata: z.object({
    name: z.string(),
  }),
  on: z.object({
    on: z.boolean(),
  }),
  dimming: z
    .object({
      brightness: z.number(),
    })
    .optional(),
});

const lightListSchema = z.object({
  errors: z.array(z.unknown()),
  data: z.array(lightSchema),
});

export type ListedLight = {
  id: string;
  name: string;
  on: boolean;
  brightness: number | null;
};

export function parseLightList(text: string): ListedLight[] {
  const parsed: unknown = JSON.parse(text);
  const list = lightListSchema.parse(parsed);
  if (list.errors.length > 0) {
    throw new Error("bridge returned light list errors");
  }
  return list.data.map((light) => ({
    id: light.id,
    name: light.metadata.name,
    on: light.on.on,
    brightness: light.dimming?.brightness ?? null,
  }));
}

export function deviceType(hostname: string): string {
  const raw = `better-hue-lights#${hostname}`.slice(0, 40);
  return raw;
}
