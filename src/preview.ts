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

function anchorHtml(md: MarkdownIt, span: string, comment: string): string {
  return (
    `<span class="mm-mark" data-mm-tip="${md.utils.escapeHtml(tipText(comment))}">` +
    `<span class="mm-dot">●</span>` +
    `<span class="mm-anchor">${md.utils.escapeHtml(span)}</span>` +
    `</span>`
  );
}

function pointHtml(md: MarkdownIt, comment: string): string {
  return `<span class="mm-mark mm-point" data-mm-tip="${md.utils.escapeHtml(tipText(comment))}">💬</span>`;
}

/** One-line rendering of a thread for the hover bubble: "author: body · author: reply". */
function tipText(comment: string): string {
  const { author, body, replies } = splitComment(comment);
  const parts = [
    `${author || "unknown"}: ${body}`,
    ...replies.map((r) => `${r.author || "unknown"}: ${r.text}`),
  ];
  return parts.join("  ·  ");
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
  inline: { ruler: { before(beforeName: string, name: string, rule: InlineRule): void } };
};
