// Grammar for the inline review marks. This module is deliberately free of any
// `vscode` import so it can be unit-tested as pure string/offset logic. All
// positions returned by `parseMarks` are character offsets into the document
// text; `parser.ts` converts them to `vscode.Range` via `document.positionAt`.
//
//   {==anchored span==}{>>#a1b2 @till: note | @agent: reply<<}
//   \_____ anchor _____/\________________ comment ________________/
//
// - `{==…==}` CriticMarkup highlight = the anchored span (anchored marks only).
// - `{>>…<<}` CriticMarkup comment, placed immediately after the anchor.
// - `#id`     4-char base36 stable id (reconciles UI thread <-> file text).
// - `@author:`author prefix; replies appended after ` | `, each `@author: text`.
// Author labels may contain spaces (e.g. a `git config user.name`), so an author
// is parsed as everything up to the first `:`.

export type Reply = { author: string; text: string };

export type ParsedMark = {
  id: string;
  kind: "anchored" | "point";
  /** First comment's author. */
  author: string;
  /** First comment's text. */
  body: string;
  replies: Reply[];
  /** Inner text span of `{==…==}` (anchored marks only), as `[start, end)` offsets. */
  anchor?: { start: number; end: number };
  /** Full extent of the mark — `{==…==}{>>…<<}` or `{>>…<<}` — for resolve/replace. */
  markStart: number;
  markEnd: number;
  /** Offsets of just the id characters (after `#`), for re-iding duplicates. */
  idStart: number;
  idEnd: number;
  /** Inner text of the comment, between `{>>#id ` and `<<}`; where replies get appended. */
  commentInnerStart: number;
  commentInnerEnd: number;
};

const ID_ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";
const ID_LENGTH = 4;

// Delimiter lengths, used to derive inner offsets structurally (no `d`-flag needed).
const OPEN_ANCHOR = "{==".length; // 3
const CLOSE_ANCHOR = "==}".length; // 3
const OPEN_COMMENT = "{>>".length; // 3

// Capture groups: 1=anchor inner, 2=`#id ` prefix, 3=id, 4=comment inner.
const ANCHORED_RE = /\{==([\s\S]*?)==\}\{>>(\s*#(\w+)\s+)([\s\S]*?)<<\}/g;
// Capture groups: 1=`#id ` prefix, 2=id, 3=comment inner.
const COMMENT_RE = /\{>>(\s*#(\w+)\s+)([\s\S]*?)<<\}/g;

/** Generate a 4-char base36 id not present in `existing`, widening if it keeps colliding. */
export function generateId(existing: ReadonlySet<string> = new Set()): string {
  let length = ID_LENGTH;
  for (let attempt = 0; ; attempt++) {
    let id = "";
    for (let i = 0; i < length; i++) {
      id += ID_ALPHABET[Math.floor(Math.random() * ID_ALPHABET.length)];
    }
    if (!existing.has(id)) {
      return id;
    }
    if (attempt > 0 && attempt % 50 === 0) {
      length++; // pathological collisions: enlarge the id space
    }
  }
}

/** `{==span==}{>>#id @author: text<<}` */
export function buildAnchoredMark(span: string, id: string, author: string, text: string): string {
  return `{==${span}==}${buildPointMark(id, author, text)}`;
}

/** `{>>#id @author: text<<}` */
export function buildPointMark(id: string, author: string, text: string): string {
  return `{>>#${id} @${author}: ${text}<<}`;
}

/** The fragment inserted (right before `<<}`) to append a reply to a comment. */
export function buildReplySuffix(author: string, text: string): string {
  return ` | @${author}: ${text}`;
}

/**
 * Rebuild a comment's inner text (everything after `{>>#id `) from its segments —
 * the first comment plus replies. Inverse of the ` | `-splitting done by
 * `splitComment`. Used to rewrite a `{>>…<<}` after an edit or delete.
 */
export function buildCommentInner(segments: readonly Reply[]): string {
  return segments.map((s) => `@${s.author}: ${s.text}`).join(" | ");
}

/** Collect every id already used in the document, for uniqueness on write. */
export function collectIds(text: string): Set<string> {
  const ids = new Set<string>();
  for (const mark of parseMarks(text)) {
    ids.add(mark.id);
  }
  return ids;
}

/**
 * Scan the document text and return every well-formed mark. Two tolerant passes:
 * anchored marks first (recording the comment they consume), then bare point
 * comments that were not already consumed by an anchor. Malformed marks (missing
 * id, unbalanced delimiters) simply don't match and are skipped.
 */
export function parseMarks(text: string): ParsedMark[] {
  const marks: ParsedMark[] = [];
  const consumedCommentStarts = new Set<number>();

  ANCHORED_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ANCHORED_RE.exec(text)) !== null) {
    const [full, anchorInner, idPrefix, id, commentInner] = m;
    const markStart = m.index;
    const anchorStart = markStart + OPEN_ANCHOR;
    const anchorEnd = anchorStart + anchorInner.length;
    const commentMarkStart = anchorEnd + CLOSE_ANCHOR;
    const idStart = commentMarkStart + OPEN_COMMENT + idPrefix.indexOf("#") + 1;
    const commentInnerStart = commentMarkStart + OPEN_COMMENT + idPrefix.length;
    consumedCommentStarts.add(commentMarkStart);

    const { author, body, replies } = splitComment(commentInner);
    marks.push({
      id,
      kind: "anchored",
      author,
      body,
      replies,
      anchor: { start: anchorStart, end: anchorEnd },
      markStart,
      markEnd: markStart + full.length,
      idStart,
      idEnd: idStart + id.length,
      commentInnerStart,
      commentInnerEnd: commentInnerStart + commentInner.length,
    });
  }

  COMMENT_RE.lastIndex = 0;
  while ((m = COMMENT_RE.exec(text)) !== null) {
    const markStart = m.index;
    if (consumedCommentStarts.has(markStart)) {
      continue; // already part of an anchored mark
    }
    const [full, idPrefix, id, commentInner] = m;
    const idStart = markStart + OPEN_COMMENT + idPrefix.indexOf("#") + 1;
    const commentInnerStart = markStart + OPEN_COMMENT + idPrefix.length;

    const { author, body, replies } = splitComment(commentInner);
    marks.push({
      id,
      kind: "point",
      author,
      body,
      replies,
      markStart,
      markEnd: markStart + full.length,
      idStart,
      idEnd: idStart + id.length,
      commentInnerStart,
      commentInnerEnd: commentInnerStart + commentInner.length,
    });
  }

  marks.sort((a, b) => a.markStart - b.markStart);
  return marks;
}

/**
 * Split a comment's inner text (`@till: note | @agent: reply`) into the first
 * comment plus replies. Segments are separated by ` | ` — but only where the ` | `
 * is followed by an `@author:` prefix, so prose containing ` | ` survives intact.
 */
export function splitComment(inner: string): { author: string; body: string; replies: Reply[] } {
  const segments = inner.split(/ \| (?=@[^:|]+:)/);
  const [first, ...rest] = segments.map(parseSegment);
  return {
    author: first?.author ?? "",
    body: first?.text ?? inner.trim(),
    replies: rest,
  };
}

function parseSegment(segment: string): Reply {
  const match = /^@\s*([^:]+?)\s*:\s?([\s\S]*)$/.exec(segment);
  if (match) {
    return { author: match[1], text: match[2] };
  }
  // Malformed segment (no `@author:`): keep the raw text, empty author.
  return { author: "", text: segment.trim() };
}

// --- Write-time guards ------------------------------------------------------
// The grammar's delimiters are rare in prose but not impossible (code, templates,
// or writing *about* CriticMarkup). Writing them verbatim would silently corrupt
// the file on the next parse, so callers refuse instead of encoding — keeping the
// on-disk text plain and agent-readable.

/** True if the text contains a CriticMarkup delimiter that would break a mark. */
export function hasReservedMarkup(s: string): boolean {
  return s.includes("{==") || s.includes("==}") || s.includes("{>>") || s.includes("<<}");
}

/** True if the text contains the ` | @author:` reply separator (would fabricate a reply). */
export function hasReplySeparator(s: string): boolean {
  return / \| (?=@[^:|]+:)/.test(s);
}

/** Strip characters from an author label that would break the `@author:` grammar. */
export function sanitizeAuthor(s: string): string {
  return s
    .replace(/[:|]/g, " ")
    .replace(/[{}<>=]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
