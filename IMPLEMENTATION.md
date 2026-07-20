# markdown-markup — Implementation Handoff

> **Status:** greenfield — no source files exist yet. You are running inside the project directory.
> This doc is written so a fresh agent with **none** of the originating conversation can execute it.
> Read it top to bottom, then follow **"Execution order"** at the end. Paths below are relative to
> the project root (your current directory).

## 1. Context / why this exists

The user annotates Claude Code plan documents, ADRs, and RFCs and wants to leave **comments on
markdown through a nice UI, where the comments are stored in the markdown file itself** in a form a
coding agent (Claude Code) can read and act on directly.

Existing tools were evaluated and rejected:
- **jloow/vscode-criticmarkup** — archived (2024), syntax-coloring + snippets only, no comment UI.
- **Obsidian Track Changes / Redline (nicolasassi)** — nice, but Obsidian-only or sidecar storage.
- **md-redline** — great match but a standalone web app, not in VS Code; comment-first (agent does edits).
- **Markco / Redline Mark** — offset-based JSON or `.redline/` sidecar; drifts or not in-file.

Decision: **build a small VS Code extension** that pairs VS Code's native **Comments API** (polished
threaded gutter + Comments-panel UI, same as PR-review extensions) with **CriticMarkup stored inline
in the `.md` file**. The UI is the nice part; the file stays plain, portable, and agent-native. No
sidecar, no database, no server.

User environment: macOS, Node 24.6, npm 11.5. Primary editor VS Code; Obsidian secondary. Workflow is
**just the user + the agent** — user leaves anchored notes, agent reads/replies/resolves in-file.

## 2. On-disk format (the source of truth)

CriticMarkup highlight + comment, with a light convention inside the comment:

```
{==anchored span==}{>>#a1b2 @till: is this cap right? | @agent: capped at 3<<}
```

Grammar:
- `{==…==}` CriticMarkup **highlight** = the anchored span.
- `{>>…<<}` CriticMarkup **comment**, placed **immediately after** the anchor (no space).
- `#a1b2` — 4-char base36 **stable id**; reconciles the live Comments thread with the file as text
  shifts, and lets the agent reference a specific note.
- `@author:` — author prefix. **Replies** appended after ` | ` each with their own `@author:`.
- **Point comment** (no span): a bare `{>>#id @author: text<<}` on its own.
- **Resolve = delete the mark(s).** So "open comments" == count of `{>>` in the file — a trivial
  grep for the agent. This is the agent-facing protocol: *address a note, then remove its marks.*

Rationale for CriticMarkup over HTML-comment JSON (md-redline/Markco style): it wraps the exact span
(true anchoring), is hand-readable, portable to Obsidian, and many models already recognize the
syntax. The id/author convention is the minimal addition needed for threading + stable UI mapping.

## 3. Architecture

Comments API for UI ⇄ parser ⇄ CriticMarkup text in the buffer. The **file is authoritative**; the
Comments model is a projection rebuilt from the file on open and on every relevant edit.

```
src/
  format.ts       # grammar: id gen, build a mark string, parse one mark, append reply, splice-to-resolve
  parser.ts       # scan a TextDocument -> Mark[] (single regex pass, tolerant of malformed marks)
  comments.ts     # CommentController; reconcile CommentThreads from Mark[] keyed by #id
  decorations.ts  # TextEditorDecorationType: tint {==…==} spans, de-emphasize {== >> << punctuation
  extension.ts    # activate(): wire controller, commands, listeners; deactivate(): dispose
```

### Data model
```ts
type Mark = {
  id: string;              // 'a1b2'
  kind: 'anchored' | 'point';
  author: string;          // first author
  body: string;            // first comment text
  replies: { author: string; text: string }[];
  anchorRange?: vscode.Range;  // the {==…==} inner span (anchored only)
  markRange: vscode.Range;     // full {==…==}{>>…<<} (or {>>…<<}) extent, for resolve/replace
};
```

### Parsing notes
- Regex, run over `document.getText()`, convert offsets with `document.positionAt`:
  - anchored: `\{==([\s\S]*?)==\}\{>>\s*#(\w+)\s+([\s\S]*?)<<\}`
  - point: `\{>>\s*#(\w+)\s+([\s\S]*?)<<\}` (exclude ones already consumed by the anchored match)
- Split the comment body on ` | ` into first comment + replies; each segment starts `@author: text`.
- Generate ids as 4 chars base36; on write, ensure uniqueness within the doc.

### Comments API wiring (key specifics a fresh agent needs)
- `const controller = vscode.comments.createCommentController('markdown-markup', 'Markdown Markup')`.
- `controller.commentingRangeProvider` = whole document (so the gutter "+" appears on any line).
- Per Mark: `controller.createCommentThread(uri, anchorRange ?? markRange line, comments)`.
  - Each `vscode.Comment`: `{ body: MarkdownString, mode: Preview, author: {name}, ... }`.
  - Set `thread.canReply = true`; stash `thread.contextValue = mark.id` for command routing.
- Replies + resolve are **command-driven**, contributed via `contributes.menus`:
  - `comments/commentThread/context` → reply submit → `markdown-markup.reply`.
  - `comments/commentThread/title` → `markdown-markup.resolve`.
- On `workspace.onDidChangeTextDocument` (debounced ~150ms) and `onDidOpenTextDocument` /
  `window.onDidChangeActiveTextEditor`: re-parse, diff by `#id`, create/update/dispose threads,
  refresh decorations. Guard against feedback loops when *we* are the ones editing (set a flag while
  applying a `WorkspaceEdit`).

### Editing the file
All mutations go through `WorkspaceEdit` on the document (never write disk directly), so undo works:
- **comment**: wrap selection with `{==…==}`, insert `{>>#id @author: <text><<}` right after.
- **reply**: replace the comment's inner range, appending ` | @author: <text>`.
- **resolve**: delete `markRange` (and if the anchor should stay highlighted-free, just remove marks).

## 4. Commands / contributes (package.json)

Commands (all `when: editorLangId == markdown`):
- `markdown-markup.comment` — "Markdown Markup: Comment on selection". Keybinding
  `cmd+alt+m` (mac) / `ctrl+alt+m` (win/linux). **Avoid `ctrl+shift+*`** (jloow conflict history).
- `markdown-markup.reply`, `markdown-markup.resolve`, `markdown-markup.next`, `markdown-markup.prev`.

Configuration:
- `markdown-markup.author` (string) — author label; if empty, fall back to `git config user.name`
  (via `child_process`), else `"me"`.

Activation: `onLanguage:markdown`.

## 5. Scaffolding / tooling

- **Build: esbuild** (VS Code's current default). `esbuild.js` bundles `src/extension.ts` → `dist/extension.js`,
  `platform: node`, `format: cjs`, `external: ['vscode']`, sourcemaps in dev. npm scripts:
  `compile` (esbuild), `watch`, `package` (esbuild --minify), `vscode:prepublish`.
- `package.json`: `engines.vscode` `^1.90.0`, `main: ./dist/extension.js`, `categories: ['Other']`,
  the `contributes` above, `activationEvents`. devDeps: `@types/vscode`, `@types/node`, `esbuild`,
  `typescript`, `@vscode/vsce`.
- `tsconfig.json`: target ES2022, module Node16, strict, `outDir` unused (esbuild bundles) but keep
  for typecheck (`tsc --noEmit`).
- `.vscode/launch.json` + `tasks.json`: F5 → Extension Development Host with the esbuild watch task.
- `.vscodeignore`, `.gitignore` (node_modules, dist, out), `README.md`, `CHANGELOG.md`, `LICENSE` (MIT).
- `sample.md`: a short fake ADR **pre-seeded** with 2–3 marks (one anchored w/ a reply, one point,
  one resolvable) for immediate testing.
- `CLAUDE.md`: the legend below, so Claude Code honors the format in this repo.
- `git init` + initial commit.

### CLAUDE.md legend to include
```markdown
## Review marks (CriticMarkup)
This repo uses inline review marks a coding agent should honor:
- `{==text==}` highlight (anchor) · `{>>#id @author: note | @author: reply<<}` comment thread.
- Address a note by editing the doc, then **remove its `{== ==}`/`{>> <<}` marks** to resolve it.
- Reply by appending ` | @agent: …` inside the `{>> <<}`. Open notes = remaining `{>>` marks.
```

## 6. Scope

**In (MVP):** anchored + point comments, threaded replies, resolve, next/prev, inline highlight
decorations, author setting, sample doc, CLAUDE.md legend, F5-runnable + git-init'd project.

**Out (future):** MCP server / "send to agent" button (unnecessary — the agent reads the raw file
directly; that is the core advantage); suggested-edit accept/reject via `{++…++}`/`{--…--}`;
marketplace publish; multi-human authorship beyond a name prefix.

## 7. Verification

1. `npm install && npm run compile` — clean build; `tsc --noEmit` clean.
2. **F5** → Extension Development Host. Open `sample.md`: pre-seeded marks show as gutter threads +
   Comments-panel entries, anchor spans highlighted inline.
3. Select a phrase → **Cmd/Ctrl+Alt+M** → type a note → verify `{==sel==}{>>#id @till: note<<}` is
   written and a thread appears. Undo (Cmd+Z) cleanly reverses it.
4. Reply → ` | @author: …` appended in-file. Resolve → marks removed, thread disposed.
   next/prev → cursor jumps between marks.
5. Close & reopen `sample.md` → threads reconstruct purely from file text (no sidecar anywhere).
6. `grep -c '{>>' sample.md` → equals the number of open threads shown.
7. Disable the extension → marks are still readable plain text; confirms agent-readability.

## 8. Execution order (for the implementing agent)

1. Scaffold: `package.json`, `tsconfig.json`, `esbuild.js`, `.vscode/*`, ignores, README/CHANGELOG/LICENSE.
   `npm install`. Confirm F5 opens a dev host with a no-op `activate()`.
2. `format.ts` (+ a tiny unit check of parse/build round-trip) — get the grammar right first.
3. `parser.ts` — document → `Mark[]`.
4. `decorations.ts` — visual highlight of marks (fast feedback that parsing works).
5. `comments.ts` — reconcile threads from `Mark[]`; then `extension.ts` listeners.
6. Commands: comment → reply → resolve → next/prev, each verified in the dev host.
7. Seed `sample.md` + `CLAUDE.md`; run the full Verification checklist; initial git commit.

**Key pitfalls:** (a) re-parse feedback loop when applying our own edits — guard with an "applying"
flag; (b) debounce change handling; (c) dispose threads/decorations on deactivate and on doc close;
(d) map string offsets ↔ `vscode.Range` via `document.positionAt`/`offsetAt`, not manual math.
