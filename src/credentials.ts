import { z } from "zod";

const credentialsSchema = z.object({
  bridgeHost: z.string().min(1),
  bridgeId: z.string().regex(/^[0-9A-Fa-f]{16}$/),
  applicationKey: z.string().min(1),
  clientKey: z.string().min(1),
});

export type Credentials = z.infer<typeof credentialsSchema>;

export function parseCredentials(text: string): Credentials {
  const parsed: unknown = JSON.parse(text);
  return credentialsSchema.parse(parsed);
}

export function serializeCredentials(credentials: Credentials): string {
  return `${JSON.stringify(credentials, null, 2)}\n`;
}
