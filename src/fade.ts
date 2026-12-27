import { z } from "zod";

/** The longest fade the bridge takes. */
const MAX_FADE_MS = 6_000_000;
const TOO_LONG = "a fade can last at most 100 minutes";

/** How long the lamps take to get there. The bridge does it by itself, so nothing here has to keep running. */
export const fadeSchema = z.number().int().min(0).max(MAX_FADE_MS, TOO_LONG);
/** The same in seconds, for an agent. */
export const fadeSecondsSchema = z.number().min(0).max(MAX_FADE_MS / 1_000, TOO_LONG);

const UNIT_MS = { s: 1_000, m: 60_000, h: 3_600_000 } as const;
/** Speech is often written down with small numbers as words. */
const WORDS: Readonly<Record<string, number>> = {
  "half an": 0.5, a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, fifteen: 15, twenty: 20, thirty: 30,
};
// A single letter is a unit only after digits, because "in a s…" is the start of many sentences.
const FADE = new RegExp(
  String.raw`\s(?:over|in|for)\s+(?:the\s+next\s+)?(?:(\d+(?:\.\d+)?)\s*(s|m|h|secs?|mins?|hrs?|seconds?|minutes?|hours?)|(${Object.keys(WORDS).join("|")})\s+(seconds?|minutes?|hours?))(?![\w-])`,
  "g",
);

/**
 * Takes a time such as "over 30 minutes" out of a sentence, so that its number is not read as a brightness. `names` are left
 * whole, because a scene can be called "Wake in 30 minutes".
 */
export function takeFade(sentence: string, names: readonly string[]): { rest: string; durationMs?: number } {
  const text = ` ${sentence}`;
  const spoken = names.filter((name) => text.includes(name));
  const found = [...text.matchAll(FADE)].filter(([words]) => !spoken.some((name) => name.includes(words.trim())));
  const [fade] = found;
  if (fade === undefined) return { rest: sentence };
  if (found.length > 1) throw new Error("name one time to fade over");
  const [words, digits, unit, word = "", longUnit = ""] = fade;
  const amount = digits === undefined ? WORDS[word] : Number(digits);
  const unitMs = Object.entries(UNIT_MS).find(([letter]) => (unit ?? longUnit).startsWith(letter))?.[1];
  if (amount === undefined || unitMs === undefined) throw new Error(`could not read the time in: ${sentence}`);
  const durationMs = Math.round(amount * unitMs);
  if (durationMs > MAX_FADE_MS) throw new Error(TOO_LONG);
  return { rest: (text.slice(0, fade.index) + text.slice(fade.index + words.length)).trim(), durationMs };
}
