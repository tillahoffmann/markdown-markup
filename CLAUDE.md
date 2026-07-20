# markdown-markup

A small VS Code extension that lets a human leave threaded comments on Markdown
through VS Code's native Comments UI, stored **inline in the `.md` file** as
CriticMarkup. See `README.md` for usage and `IMPLEMENTATION.md` for the design.

## Review marks (CriticMarkup)

This repo — and any Markdown reviewed with this extension — uses inline review
marks that you, a coding agent, should honor:

- `{==text==}` is a highlight (the anchor) · `{>>#id @author: note | @author: reply<<}`
  is the comment thread attached to it.
- A bare `{>>#id @author: note<<}` (no preceding `{==…==}`) is a point comment.
- **Address a note** by editing the document to satisfy it, then **remove its
  `{==…==}` / `{>>…<<}` marks** to resolve it. When removing an anchored mark,
  keep the underlying prose — unwrap `{==span==}` back to `span`, don't delete it.
- **Reply** by appending ` | @agent: …` inside the `{>>…<<}`, before `<<}`.
- **Open notes = remaining `{>>` marks.** `grep -c '{>>' file.md` counts them.
- `#id` is a stable 4-char id; keep it when editing a mark so the live UI thread
  stays mapped. Author labels may contain spaces (parsed up to the first `:`).

## Working on the extension

- Source is TypeScript in `src/`, bundled by esbuild to `dist/extension.js`.
- `src/format.ts` is the grammar and is intentionally **free of any `vscode`
  import** so it stays unit-testable; keep it that way. Tests live in `test/`.
- Commands: `npm run compile`, `npm run check-types`, `npm run lint`, `npm test`.
- Press F5 in VS Code to launch the Extension Development Host.
