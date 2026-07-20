// Renders the inline review marks in VS Code's built-in Markdown preview.
//
// This is intentionally READ-ONLY: it makes {==span==}{>>#id @author: note<<}
// look nice (a highlighted anchor + a hover bubble with the thread) and hides the
// raw CriticMarkup syntax. Authoring, replies, and resolve stay in the editor via
// the Comments API — the preview webview cannot write back to the file, so we do
// not try to. See README "Markdown preview".
//
// Wired via `contributes.markdown.markdownItPlugins` + the `extendMarkdownIt`
// return value of `activate()`, with styles from `contributes.markdown.previewStyles`.

import { splitComment } from "./format";

// Matched against the source text starting at a `{`. Anchored first, then point.
const ANCHORED = /^\{==([\s\S]*?)==\}\{>>\s*#(\w+)\s+([\s\S]*?)<<\}/;
const POINT = /^\{>>\s*#(\w+)\s+([\s\S]*?)<<\}/;

const OPEN_BRACE = 0x7b; // '{'

/**
 * markdown-it hook. `{` and `}` are already terminator characters in markdown-it's
 * text rule, so an inline rule registered at `{` reliably gets a chance to match.
 */
export function extendMarkdownIt(md: MarkdownIt): MarkdownIt {
  md.inline.ruler.before("emphasis", "markdown_markup", (state, silent) => {
    if (state.src.charCodeAt(state.pos) !== OPEN_BRACE) {
      return false;
    }
    const rest = state.src.slice(state.pos);

    const anchored = ANCHORED.exec(rest);
    if (anchored) {
      if (!silent) {
        pushHtml(state, anchorHtml(md, anchored[1], anchored[3]));
      }
      state.pos += anchored[0].length;
      return true;
    }

    const point = POINT.exec(rest);
    if (point) {
      if (!silent) {
        pushHtml(state, pointHtml(md, point[2]));
      }
      state.pos += point[0].length;
      return true;
    }
    return false;
  });
  return md;
}

function pushHtml(state: InlineState, html: string): void {
  const token = state.push("html_inline", "", 0);
  token.content = html;
}

// U+2060 WORD JOINER: a zero-width "no line break here" between the dot and the
// text, so word-wrap can't strand the dot on its own line. Not whitespace, so the
// preview's HTML sanitizer won't turn it into a breakable space (unlike &nbsp;).
const WORD_JOINER = "⁠";

function anchorHtml(md: MarkdownIt, span: string, comment: string): string {
  return (
    `<span class="mm-mark">` +
    `<span class="mm-anchor"><span class="mm-dot">●</span>${WORD_JOINER}${renderInline(md, span)}</span>` +
    tipHtml(md, comment) +
    `</span>`
  );
}

function pointHtml(md: MarkdownIt, comment: string): string {
  return `<span class="mm-mark mm-point">💬${tipHtml(md, comment)}</span>`;
}

/**
 * Hover tooltip for a thread: one row per message, each with the author's name
 * (bold) and their text — so different people land on different lines. The note
 * text is markdown-processed (bold, code, links); the author is kept as plain text.
 */
function tipHtml(md: MarkdownIt, comment: string): string {
  const { author, body, replies } = splitComment(comment);
  const segments = [{ author, text: body }, ...replies];
  const rows = segments
    .map(
      (s) =>
        `<span class="mm-row">` +
        `<span class="mm-who">${md.utils.escapeHtml(s.author || "unknown")}:</span>` +
        `${renderInline(md, s.text)}` +
        `</span>`,
    )
    .join("");
  return `<span class="mm-tip">${rows}</span>`;
}

/** Render a fragment as inline markdown (bold/italic/code/links), no block wrapper. */
function renderInline(md: MarkdownIt, text: string): string {
  return md.renderInline(text);
}

// Minimal structural types for the bits of markdown-it we touch (it is provided by
// the host at runtime, so we do not depend on the package).
type Token = { content: string };
type InlineState = {
  src: string;
  pos: number;
  push(type: string, tag: string, nesting: number): Token;
};
type InlineRule = (state: InlineState, silent: boolean) => boolean;
type MarkdownIt = {
  utils: { escapeHtml(s: string): string };
  renderInline(src: string): string;
  inline: { ruler: { before(beforeName: string, name: string, rule: InlineRule): void } };
};
