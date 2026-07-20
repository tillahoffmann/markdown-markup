import * as vscode from "vscode";
import { parseDocument } from "./parser";

/**
 * Two visual layers for review marks in the editor:
 * - the anchored span (`{==…==}` inner text) gets a highlighter-yellow background,
 *   like `==highlighted==` text — the thing you're commenting on;
 * - everything else in the mark (`{==`, `==}`, and the whole `{>>#id …<<}` comment)
 *   is recolored muted, so it reads like a `<!-- … -->` comment and recedes.
 * Colors come from theme-contributed IDs (contributes.colors) that default to a
 * literal yellow and the theme's `descriptionForeground`, both overridable via
 * `workbench.colorCustomizations`.
 */
export class Decorator implements vscode.Disposable {
  private readonly highlight: vscode.TextEditorDecorationType;
  private readonly comment: vscode.TextEditorDecorationType;

  constructor() {
    this.highlight = vscode.window.createTextEditorDecorationType({
      backgroundColor: new vscode.ThemeColor("markdownMarkup.anchorBackground"),
      borderRadius: "2px",
      rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
    });
    this.comment = vscode.window.createTextEditorDecorationType({
      color: new vscode.ThemeColor("markdownMarkup.commentForeground"),
      rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
    });
  }

  /** Recompute and apply decorations for a single editor. */
  update(editor: vscode.TextEditor | undefined): void {
    if (!editor || editor.document.languageId !== "markdown") {
      return;
    }
    const highlights: vscode.Range[] = [];
    const comments: vscode.Range[] = [];

    for (const mark of parseDocument(editor.document)) {
      if (mark.kind === "anchored" && mark.anchorRange) {
        highlights.push(mark.anchorRange);
        // Everything around the highlighted span: `{==` … then `==}{>>#id …<<}`.
        comments.push(new vscode.Range(mark.markRange.start, mark.anchorRange.start));
        comments.push(new vscode.Range(mark.anchorRange.end, mark.markRange.end));
      } else {
        comments.push(mark.markRange);
      }
    }

    editor.setDecorations(this.highlight, highlights);
    editor.setDecorations(this.comment, comments);
  }

  /** Refresh every visible markdown editor (e.g. after an edit or on activation). */
  updateVisible(): void {
    for (const editor of vscode.window.visibleTextEditors) {
      this.update(editor);
    }
  }

  dispose(): void {
    this.highlight.dispose();
    this.comment.dispose();
  }
}
