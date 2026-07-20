import * as vscode from "vscode";
import { parseDocument } from "./parser";

/**
 * Renders three visual layers for review marks so they read as distinct annotations:
 * - the anchored span (`{==…==}` inner text) gets a warm highlight — what's commented;
 * - the note itself (`@author: text …`, i.e. the comment's inner text) gets its own
 *   tint + italic so it looks like a margin note, not prose;
 * - the surrounding syntax (`{==`, `==}`, `{>>#id `, `<<}`) is dimmed so it recedes.
 * Colors are low-alpha literals so they work in both light and dark themes.
 */
export class Decorator implements vscode.Disposable {
  private readonly anchor: vscode.TextEditorDecorationType;
  private readonly note: vscode.TextEditorDecorationType;
  private readonly syntax: vscode.TextEditorDecorationType;

  constructor() {
    this.anchor = vscode.window.createTextEditorDecorationType({
      backgroundColor: "rgba(255, 199, 0, 0.22)",
      borderRadius: "2px",
      rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
    });
    this.note = vscode.window.createTextEditorDecorationType({
      backgroundColor: "rgba(101, 132, 247, 0.13)",
      fontStyle: "italic",
      borderRadius: "2px",
      rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
    });
    this.syntax = vscode.window.createTextEditorDecorationType({
      opacity: "0.4",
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
