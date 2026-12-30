// Small readers of untrusted input that every adapter shares: API answers and what an agent typed.

export const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Collapse whitespace; undefined when nothing is left. */
export function tidy(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const s = v.replace(/\s+/g, ' ').trim();
  return s || undefined;
}

/** Cut to `cap` characters, ending in an ellipsis. Counts code points, so a surrogate pair is never split. */
export function clip(text: string | undefined, cap: number): string | undefined {
  if (text === undefined) return text;
  const points = [...text];
  if (points.length <= cap) return text;
  return `${points.slice(0, cap - 1).join('').trimEnd()}…`;
}

/** YYYY-MM-DD of a date in any form `Date.parse` reads. */
export function dateOf(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const ms = Date.parse(v);
  return Number.isNaN(ms) ? undefined : new Date(ms).toISOString().slice(0, 10);
}

/** A URL, with or without scheme; null when the text does not look like one. */
export function asUrl(text: string): URL | null {
  try {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return new URL(text);
    if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:[/?#]|$)/i.test(text)) return new URL(`https://${text}`);
  } catch {
    // fall through
  }
  return null;
}
