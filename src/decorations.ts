import * as vscode from "vscode";
import { parseDocument } from "./parser";

/**
 * Renders the two visual layers for review marks:
 * - anchor spans (`{==…==}` inner text) get a subtle tint so you can see what a
 *   comment is attached to;
 * - the mark syntax itself (`{==`, `==}`, and the whole `{>>…<<}` comment) is
 *   dimmed, since the comment text is shown in the Comments UI, not the buffer.
 */
export class Decorator implements vscode.Disposable {
  private readonly highlight: vscode.TextEditorDecorationType;
  private readonly syntax: vscode.TextEditorDecorationType;

  constructor() {
    this.highlight = vscode.window.createTextEditorDecorationType({
      backgroundColor: new vscode.ThemeColor("editor.wordHighlightBackground"),
      borderRadius: "2px",
      rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
    });
    this.syntax = vscode.window.createTextEditorDecorationType({
      opacity: "0.45",
      rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
    });
  }

  /** Recompute and apply decorations for a single editor. */
  update(editor: vscode.TextEditor | undefined): void {
    if (!editor || editor.document.languageId !== "markdown") {
      return;
    }
    const highlights: vscode.Range[] = [];
    const dimmed: vscode.Range[] = [];

    for (const mark of parseDocument(editor.document)) {
      if (mark.kind === "anchored" && mark.anchorRange) {
        highlights.push(mark.anchorRange);
        // Dim `{==` before the span and `==}{>>…<<}` after it; keep the prose bright.
        dimmed.push(new vscode.Range(mark.markRange.start, mark.anchorRange.start));
        dimmed.push(new vscode.Range(mark.anchorRange.end, mark.markRange.end));
      } else {
        dimmed.push(mark.markRange);
      }
    }

    editor.setDecorations(this.highlight, highlights);
    editor.setDecorations(this.syntax, dimmed);
  }

  /** Refresh every visible markdown editor (e.g. after an edit or on activation). */
  updateVisible(): void {
    for (const editor of vscode.window.visibleTextEditors) {
      this.update(editor);
    }
  }

  dispose(): void {
    this.highlight.dispose();
    this.syntax.dispose();
  }
}
