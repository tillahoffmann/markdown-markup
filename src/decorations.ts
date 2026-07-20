import * as vscode from "vscode";
import { parseDocument } from "./parser";

/**
 * Renders three visual layers for review marks so they read as distinct annotations:
 * - the anchored span (`{==…==}` inner text) gets a highlight — what's commented;
 * - the note itself (`@author: text …`, i.e. the comment's inner text) gets its own
 *   tint + italic so it looks like a margin note, not prose;
 * - the surrounding syntax (`{==`, `==}`, `{>>#id `, `<<}`) is muted so it recedes.
 * Colors come from theme-contributed color IDs (see contributes.colors in
 * package.json), which default to the theme's semantic colors and are overridable
 * via `workbench.colorCustomizations`.
 */
export class Decorator implements vscode.Disposable {
  private readonly anchor: vscode.TextEditorDecorationType;
  private readonly note: vscode.TextEditorDecorationType;
  private readonly syntax: vscode.TextEditorDecorationType;

  constructor() {
    this.anchor = vscode.window.createTextEditorDecorationType({
      backgroundColor: new vscode.ThemeColor("markdownMarkup.anchorBackground"),
      borderRadius: "2px",
      rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
    });
    this.note = vscode.window.createTextEditorDecorationType({
      backgroundColor: new vscode.ThemeColor("markdownMarkup.noteBackground"),
      fontStyle: "italic",
      borderRadius: "2px",
      rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
    });
    this.syntax = vscode.window.createTextEditorDecorationType({
      color: new vscode.ThemeColor("markdownMarkup.syntaxForeground"),
      rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
    });
  }

  /** Recompute and apply decorations for a single editor. */
  update(editor: vscode.TextEditor | undefined): void {
    if (!editor || editor.document.languageId !== "markdown") {
      return;
    }
    const anchors: vscode.Range[] = [];
    const notes: vscode.Range[] = [];
    const syntax: vscode.Range[] = [];

    for (const mark of parseDocument(editor.document)) {
      // The note text (author + body + replies) is always the styled part.
      notes.push(mark.commentInnerRange);

      if (mark.kind === "anchored" && mark.anchorRange) {
        anchors.push(mark.anchorRange);
        // `{==` before the span, then `==}{>>#id ` between span and note, then `<<}`.
        syntax.push(new vscode.Range(mark.markRange.start, mark.anchorRange.start));
        syntax.push(new vscode.Range(mark.anchorRange.end, mark.commentInnerRange.start));
        syntax.push(new vscode.Range(mark.commentInnerRange.end, mark.markRange.end));
      } else {
        // `{>>#id ` before the note, then `<<}` after.
        syntax.push(new vscode.Range(mark.markRange.start, mark.commentInnerRange.start));
        syntax.push(new vscode.Range(mark.commentInnerRange.end, mark.markRange.end));
      }
    }

    editor.setDecorations(this.anchor, anchors);
    editor.setDecorations(this.note, notes);
    editor.setDecorations(this.syntax, syntax);
  }

  /** Refresh every visible markdown editor (e.g. after an edit or on activation). */
  updateVisible(): void {
    for (const editor of vscode.window.visibleTextEditors) {
      this.update(editor);
    }
  }

  dispose(): void {
    this.anchor.dispose();
    this.note.dispose();
    this.syntax.dispose();
  }
}
