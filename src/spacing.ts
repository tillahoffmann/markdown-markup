// Placement helpers for point comments, kept pure (no vscode) so they're unit-tested:
// where to insert relative to the cursor, how to pad the inserted mark, and how to
// tidy whitespace when a point mark is removed. `extension.ts` maps offsets<->Range.

const isBoundary = (ch: string | undefined): boolean => ch === undefined || /\s/.test(ch);

/**
 * If the cursor sits strictly inside a word, return the offset at the end of that
 * word — the maximal run of non-whitespace, so trailing punctuation is included
 * (e.g. `to|ken!` snaps to just after `!`). Otherwise the offset is unchanged.
 */
export function snapToWordEnd(text: string, offset: number): number {
  if (!isBoundary(text[offset - 1]) && !isBoundary(text[offset])) {
    let p = offset;
    while (p < text.length && !/\s/.test(text[p])) {
      p++;
    }
    return p;
  }
  return offset;
}

/** Wrap `mark` with a single space on any side that would otherwise abut non-whitespace. */
export function padInsertion(text: string, offset: number, mark: string): string {
  const lead = isBoundary(text[offset - 1]) ? "" : " ";
  const trail = isBoundary(text[offset]) ? "" : " ";
  return lead + mark + trail;
}

/**
 * For a point mark spanning [start, end) in `text`, compute the range to remove and
 * the text to leave in its place so surrounding horizontal whitespace collapses to a
 * single space between words (and to nothing at a line boundary). Undoes what
 * `padInsertion` added, and merges any doubled spaces.
 */
export function collapseOnRemoval(
  text: string,
  start: number,
  end: number,
): { start: number; end: number; replacement: string } {
  const isHSpace = (ch: string) => ch === " " || ch === "\t";
  let s = start;
  let e = end;
  while (s > 0 && isHSpace(text[s - 1])) {
    s--;
  }
  while (e < text.length && isHSpace(text[e])) {
    e++;
  }
  const leftIsText = s > 0 && !/\s/.test(text[s - 1]);
  const rightIsText = e < text.length && !/\s/.test(text[e]);
  return { start: s, end: e, replacement: leftIsText && rightIsText ? " " : "" };
}
