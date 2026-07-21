# Changelog

All notable changes to the **Markdown Markup** extension are documented here.
The format is based on [Keep a Changelog](https://keepachangelog.com/).

## [0.2.0] - 2026-07-21

First public release, published to the [Open VSX registry](https://open-vsx.org/extension/tillahoffmann/markdown-markup).

### Added

- Extension icon: the Markdown mark with its arrow split into a down/up pair (mark·down, mark·up).

### Changed

- Markdown preview: anchored spans are marked with a colored **left-edge bar** (previously a
  leading dot), so the marker never wraps onto its own line.
- `Cmd/Ctrl+Alt+M` opens a **single-line input box** for the note, which reliably takes focus
  (replacing the native multi-line editor that could open the wrong thread on a second comment).

## [0.1.18] - 2026-07-20

Consolidated summary of everything since 0.1.0 (shipped across many small local builds).

### Added

- **Edit and delete** individual comments and replies — via the comment widget's per-comment
  ✎ / 🗑 buttons, and via the editor hover.
- **Editor hover** over a mark: shows the thread and clickable **Reply · Edit · Resolve**
  command links (icon + text). Edit lets you pick which reply to change.
- `Cmd/Ctrl+Alt+M` now opens the **native multi-line comment editor** (focused) at the
  selection / snapped cursor, instead of a single-line input box.
- **Markdown preview rendering** (read-only): highlighted anchors with a ● marker, hidden
  raw syntax, and a hover tooltip showing the thread one message per line (bold authors).
  The span and note text are markdown-processed (bold/code/links render).
- **Theme-contributed editor colors** — `markdownMarkup.anchorBackground` (highlighter
  yellow, like `==mark==`) and `markdownMarkup.commentForeground` (muted, like `<!-- -->`),
  overridable via `workbench.colorCustomizations`.
- **Write-time guards**: refuse commenting on text that already contains marks (no nesting),
  refuse notes containing grammar delimiters, and sanitize author labels — instead of
  silently corrupting the file. Duplicate ids (from copy/paste) self-heal.
- **Whitespace handling** for point comments: snap to word end, pad with single spaces, and
  collapse back on removal.

### Changed

- Default `comments.openView` to `"never"` (was `"file"`) so the Comments view stays closed
  until you open it.

### Fixed

- Code-review hardening: mid-edit reconcile race, debounce-timer cleanup on teardown, a
  warning when an edit is rejected (read-only file), and not caching the `"me"` author fallback.

## [0.1.0] - 2026-07-20

### Added

- Anchored and point comments on Markdown via VS Code's native Comments UI.
- Inline storage as CriticMarkup: `{==span==}{>>#id @author: note<<}`.
- Threaded replies (` | @author: text`) and resolve (removes the marks, keeps the prose).
- Inline decorations: highlighted anchor spans, dimmed mark syntax.
- `Comment on Selection` (`cmd/ctrl+alt+m`) and `Next`/`Previous Mark` navigation.
- `markdown-markup.author` setting with `git config user.name` fallback.
- `sample.md` and a `CLAUDE.md` legend so a coding agent honors the format.
