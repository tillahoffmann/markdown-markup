# Markdown Markup

[![CI](https://github.com/tillahoffmann/markdown-markup/actions/workflows/ci.yml/badge.svg)](https://github.com/tillahoffmann/markdown-markup/actions/workflows/ci.yml)

Leave threaded comments on Markdown through VS Code's **native Comments UI** — the
same polished gutter threads and Comments panel used by PR-review extensions — while
the comments live **inline in the `.md` file** as [CriticMarkup](http://fletcher.github.io/MultiMarkdown-6/syntax/critic.html).

No sidecar, no database, no server. The file stays plain, portable (Obsidian reads it),
and **agent-native**: a coding agent like Claude Code can read, reply to, and resolve
your notes by editing the raw text.

## On-disk format

```
{==anchored span==}{>>#a1b2 @till: is this cap right? | @agent: capped at 3<<}
```

- `{==…==}` — the highlighted **anchor** span (CriticMarkup highlight).
- `{>>…<<}` — the **comment**, immediately after the anchor (no space between them).
- `#a1b2` — a 4-char stable id that keeps the live thread mapped to the text as it shifts.
- `@author:` — author prefix. **Replies** are appended after ` | `, each with its own `@author:`.
- **Point comment** (no anchor): a bare `{>>#id @author: text<<}`.
- **Resolve = remove the marks.** Open comments == the count of `{>>` in the file
  (`grep -c '{>>' file.md`). Resolving an anchored note keeps the underlying prose and
  just unwraps `{==…==}`.

## Usage

- **Comment:** select a phrase → `Cmd/Ctrl+Alt+M` (or right-click → *Comment on Selection*),
  type your note in the input box. With no selection you get a point comment at the end
  of the word under the cursor. Prefer a multi-line, wrapping editor? Use the gutter **`+`**,
  which opens VS Code's native comment widget.
- **Reply / Edit / Delete:** use the buttons on a thread and its comments (reply box,
  ✎ edit, 🗑 delete), or the **hover** actions below.
- **Resolve:** the ✓ **Resolve** button in a thread's header removes its marks (keeping
  anchored prose).
- **Hover a mark** in the editor to see the thread with **Reply · Edit · Resolve** links —
  quick actions without opening the widget.
- **Navigate:** `Cmd/Ctrl+Alt+]` / `Cmd/Ctrl+Alt+[` jump between marks.

The author label comes from `markdown-markup.author`; if unset it falls back to
`git config user.name`, then `"me"`. Author labels may contain spaces.

Marks that already contain review syntax can't be nested, and notes containing the
grammar's delimiters (`{== ==}`, `{>> <<}`, or the ` | @name:` reply separator) are
refused with a toast rather than silently corrupting the file.

### Highlighting

In the editor, the anchored span gets a highlighter-yellow background (like `==mark==`)
and the rest of the mark is muted like a `<!-- -->` comment. The colors are
theme-contributed and overridable via `workbench.colorCustomizations`:

```jsonc
"workbench.colorCustomizations": {
  "markdownMarkup.anchorBackground": "#ffe44040",
  "markdownMarkup.commentForeground": "#7aa96b"
}
```

## Comments in the secondary sidebar

The threaded Comments list lives in the bottom panel by default (it's a core VS Code
view, so an extension can't relocate it). To move it to the **secondary sidebar**:

1. Show the secondary sidebar: `View → Appearance → Secondary Side Bar` (`Cmd/Ctrl+Alt+B`).
2. **Drag the `Comments` view tab** into it. VS Code remembers this placement.

The extension defaults `comments.openView` to `"never"` so the Comments view stays
closed until you open it — it won't pop back open each time you add a comment. Set
it to `"file"` if you'd prefer it to reveal itself whenever the open file has comments.

## Markdown preview

Marks render in VS Code's built-in Markdown preview (read-only): anchored spans are
highlighted (with a colored left-edge bar), the raw `{== >> <<}` syntax is hidden, and hovering
a mark shows the thread — one message per line, author names bold. The highlighted span
and the note text are markdown-processed, so `**bold**`/`` `code` ``/links render.

You still author and resolve comments in the editor — the preview is a sandboxed webview
that can't write back to the file (VS Code deliberately blocks `command:` links, `fetch`,
and cross-origin requests from it), so it stays display-only. True interactivity in a
rendered view would require a separate custom webview.

## Development

```bash
npm install
npm run compile      # bundle with esbuild -> dist/extension.js
npm run check-types  # tsc --noEmit
npm run lint         # eslint
npm test             # node:test unit tests for the grammar
```

Press **F5** to launch an Extension Development Host, then open `sample.md`.

## Scope

**MVP:** anchored + point comments, threaded replies, resolve, next/prev, inline
highlights, author setting, sample doc, agent legend.

**Not yet:** suggested edits (`{++…++}` / `{--…--}`), marketplace publish, an MCP
"send to agent" bridge (unnecessary — the agent reads the raw file directly).
