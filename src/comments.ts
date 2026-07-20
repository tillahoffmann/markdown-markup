import * as vscode from "vscode";
import { parseDocument, type Mark } from "./parser";

/**
 * Owns the `CommentController` and keeps its threads in sync with the marks in
 * each markdown document. The file is authoritative: threads are a projection
 * rebuilt by `reconcile`, keyed by `uri#id` so a thread survives text shifting
 * around it and is disposed when its mark disappears from the file.
 */
export class MarkupComments implements vscode.Disposable {
  private readonly controller: vscode.CommentController;
  private readonly threads = new Map<string, vscode.CommentThread>();

  constructor() {
    this.controller = vscode.comments.createCommentController(
      "markdown-markup",
      "Markdown Markup",
    );
    // Allow the gutter "+" on every line of a markdown document.
    this.controller.commentingRangeProvider = {
      provideCommentingRanges: (document) => {
        if (document.languageId !== "markdown") {
          return [];
        }
        const last = Math.max(0, document.lineCount - 1);
        return [new vscode.Range(0, 0, last, 0)];
      },
    };
  }

  /** Rebuild the threads for one document from its current text. */
  reconcile(document: vscode.TextDocument): void {
    if (document.languageId !== "markdown") {
      return;
    }
    const uri = document.uri;
    const prefix = uri.toString() + "#";
    const seen = new Set<string>();

    for (const mark of parseDocument(document)) {
      const key = prefix + mark.id;
      seen.add(key);
      // Anchor the thread to a single point at the mark's start. A multi-line/
      // multi-column range makes VS Code draw the gutter icon on every screen row
      // the range touches, so a soft-wrapped line would show one icon per wrapped
      // row. The full span stays highlighted via decorations, not the thread range.
      const start = (mark.anchorRange ?? mark.markRange).start;
      const range = new vscode.Range(start, start);
      const comments = toComments(mark);

      let thread = this.threads.get(key);
      if (!thread) {
        thread = this.controller.createCommentThread(uri, range, comments);
        thread.collapsibleState = vscode.CommentThreadCollapsibleState.Collapsed;
        this.threads.set(key, thread);
      } else {
        thread.range = range;
        thread.comments = comments;
      }
      thread.canReply = true;
      thread.contextValue = mark.id; // routed back to us by reply/resolve commands
      thread.label = headerLabel(document, mark);
    }

    for (const [key, thread] of this.threads) {
      if (key.startsWith(prefix) && !seen.has(key)) {
        thread.dispose();
        this.threads.delete(key);
      }
    }
  }

  /** Drop all threads belonging to a document (e.g. when it closes). */
  disposeForUri(uri: vscode.Uri): void {
    const prefix = uri.toString() + "#";
    for (const [key, thread] of this.threads) {
      if (key.startsWith(prefix)) {
        thread.dispose();
        this.threads.delete(key);
      }
    }
  }

  dispose(): void {
    for (const thread of this.threads.values()) {
      thread.dispose();
    }
    this.threads.clear();
    this.controller.dispose();
  }
}

const LABEL_MAX = 60;

/** Thread header text: the referenced span for anchored marks, or "Note" for points. */
function headerLabel(document: vscode.TextDocument, mark: Mark): string {
  if (mark.kind === "point" || !mark.anchorRange) {
    return "Note";
  }
  const text = document.getText(mark.anchorRange).replace(/\s+/g, " ").trim();
  const shown = text.length > LABEL_MAX ? text.slice(0, LABEL_MAX - 1).trimEnd() + "…" : text;
  return `“${shown}”`;
}

function toComments(mark: Mark): vscode.Comment[] {
  const first: vscode.Comment = comment(mark.author, mark.body);
  return [first, ...mark.replies.map((r) => comment(r.author, r.text))];
}

function comment(author: string, text: string): vscode.Comment {
  return {
    author: { name: author || "unknown" },
    body: new vscode.MarkdownString(text),
    mode: vscode.CommentMode.Preview,
  };
}
