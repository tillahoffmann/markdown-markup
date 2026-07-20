# Changelog

All notable changes to the **Markdown Markup** extension are documented here.
The format is based on [Keep a Changelog](https://keepachangelog.com/).

## [0.1.0] - 2026-07-20

### Added

- Anchored and point comments on Markdown via VS Code's native Comments UI.
- Inline storage as CriticMarkup: `{==span==}{>>#id @author: note<<}`.
- Threaded replies (` | @author: text`) and resolve (removes the marks, keeps the prose).
- Inline decorations: highlighted anchor spans, dimmed mark syntax.
- `Comment on Selection` (`cmd/ctrl+alt+m`) and `Next`/`Previous Mark` navigation.
- `markdown-markup.author` setting with `git config user.name` fallback.
- `sample.md` and a `CLAUDE.md` legend so a coding agent honors the format.
