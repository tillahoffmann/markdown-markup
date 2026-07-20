// Maps a text selection made in the Markdown *preview* back to a character-offset
// range in the *source*. The preview can't hand us source offsets, only the
// rendered text — so we search the source for that text, disambiguated by a line
// hint (from VS Code's scroll-sync `data-line` attributes) and a little
// surrounding context. Pure and vscode-free so it can be unit-tested; `extension.ts`
// converts the returned offsets to a `vscode.Range`.

export interface SelectionHint {
  /** The selected text, as rendered in the preview. */
  text: string;
  /** 0-based source line of the nearest block element, if known. */
  line?: number;
  /** Rendered text immediately before the selection (for disambiguation). */
  before?: string;
  /** Rendered text immediately after the selection. */
  after?: string;
}

export interface Span {
  start: number;
  end: number;
}

/**
 * Find where `hint.text` lives in `source`. Returns null when it can't be located
 * or is too ambiguous to place confidently. Strategy:
 *  1. exact matches of the text; if none, a whitespace-normalized fallback (the
 *     rendered selection may have collapsed newlines the source still has);
 *  2. if one match, take it; if several, score by surrounding context and nearness
 *     to the line hint.
 */
export function locateSelection(source: string, hint: SelectionHint): Span | null {
  const text = hint.text;
  if (!text || !text.trim()) {
    return null;
  }

  let pool = exactSpans(source, text);
  if (pool.length === 0) {
    pool = normalizedSpans(source, text);
  }
  if (pool.length === 0) {
    return null;
  }
  if (pool.length === 1) {
    return pool[0];
  }
  return pickBest(source, pool, hint);
}

function exactSpans(source: string, needle: string): Span[] {
  const spans: Span[] = [];
  let from = 0;
  for (;;) {
    const i = source.indexOf(needle, from);
    if (i === -1) {
      break;
    }
    spans.push({ start: i, end: i + needle.length });
    from = i + Math.max(1, needle.length);
  }
  return spans;
}

/** Match with runs of whitespace treated as equivalent (source may wrap where the render didn't). */
function normalizedSpans(source: string, needle: string): Span[] {
  const collapsed = needle.trim().replace(/\s+/g, " ");
  if (!collapsed) {
    return [];
  }
  const pattern = escapeRegExp(collapsed).replace(/ /g, "\\s+");
  const re = new RegExp(pattern, "g");
  const spans: Span[] = [];
  for (let m = re.exec(source); m !== null; m = re.exec(source)) {
    spans.push({ start: m.index, end: m.index + m[0].length });
    if (m.index === re.lastIndex) {
      re.lastIndex++;
    }
  }
  return spans;
}

function pickBest(source: string, pool: Span[], hint: SelectionHint): Span {
  const scored = pool.map((span) => ({
    span,
    context: contextScore(source, span, hint),
    lineDist: hint.line == null ? 0 : Math.abs(lineOf(source, span.start) - hint.line),
  }));
  // Best context first, then closest to the line hint.
  scored.sort((a, b) => b.context - a.context || a.lineDist - b.lineDist);
  return scored[0].span;
}

function contextScore(source: string, span: Span, hint: SelectionHint): number {
  let score = 0;
  if (hint.before) {
    const pre = source.slice(Math.max(0, span.start - hint.before.length), span.start);
    if (pre.endsWith(hint.before)) {
      score += 2;
    } else if (pre.trimStart().length && pre.includes(hint.before.trim())) {
      score += 1;
    }
  }
  if (hint.after) {
    const post = source.slice(span.end, span.end + hint.after.length);
    if (post.startsWith(hint.after)) {
      score += 2;
    } else if (post.length && post.includes(hint.after.trim())) {
      score += 1;
    }
  }
  return score;
}

function lineOf(source: string, index: number): number {
  let line = 0;
  for (let i = 0; i < index && i < source.length; i++) {
    if (source.charCodeAt(i) === 0x0a) {
      line++;
    }
  }
  return line;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
