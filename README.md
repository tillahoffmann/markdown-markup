# Markdown Markup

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
  type your note. With no selection you get a point comment at the cursor. You can also
  click the **`+`** in the gutter and type in the thread box.
- **Reply:** type in a thread's reply box and hit **Reply**.
- **Resolve:** the **Resolve** button in a thread's header removes its marks.
- **Navigate:** `Cmd/Ctrl+Alt+]` / `Cmd/Ctrl+Alt+[` jump between marks.

The author label comes from `markdown-markup.author`; if unset it falls back to
`git config user.name`, then `"me"`. Author labels may contain spaces.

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
highlighted, the raw `{== >> <<}` syntax is hidden, and hovering a mark shows the
thread in a bubble. You still author and resolve comments in the editor — the preview
is a sandboxed webview that can't write back to the file, so it stays display-only.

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
