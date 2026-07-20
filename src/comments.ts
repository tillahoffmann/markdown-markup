import * as vscode from "vscode";
import { parseDocument, type Mark } from "./parser";

/**
 * A rendered comment tagged with its origin. `parent` is the thread it lives in
 * (from which the mark id = `thread.contextValue` and document = `thread.uri` are
 * read); `segmentIndex` is which segment of `{>>#id a | b | c<<}` it is — 0 for
 * the head comment, 1+ for replies. That pair is all the edit/delete commands
 * need to route a change back to the file.
 */
export interface MarkComment extends vscode.Comment {
  segmentIndex: number;
  parent?: vscode.CommentThread;
}

/**
 * Owns the `CommentController` and keeps its threads in sync with the marks in
 * each markdown document. The file is authoritative: threads are a projection
 * rebuilt by `reconcile`, keyed by `uri#id` so a thread survives text shifting
 * around it and is disposed when its mark disappears from the file.
 */
export class MarkupComments implements vscode.Disposable {
  private readonly controller: vscode.CommentController;
  private readonly threads = new Map<string, vscode.CommentThread>();
  // Keys (uri#id) of threads with a comment currently in edit mode; reconcile
  // leaves these alone so an in-progress edit isn't clobbered by a re-parse.
  private readonly editing = new Set<string>();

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
      if (this.editing.has(key)) {
        continue; // a comment here is mid-edit; don't rebuild and lose the input
      }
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
      // Back-reference so edit/delete commands can reach the thread from a comment.
      for (const c of thread.comments as MarkComment[]) {
        c.parent = thread;
      }
    }

    for (const [key, thread] of this.threads) {
      if (key.startsWith(prefix) && !seen.has(key)) {
        thread.dispose();
        this.threads.delete(key);
        this.editing.delete(key); // don't leak edit state for a mark that's gone
      }
    }
  }

  /**
   * Open an empty, expanded comment thread at `range` so the user types in the
   * native multi-line comment editor (which wraps). Submitting hits the "Add
   * Comment" button → the addComment command, same as the gutter "+". The thread
   * is transient: addComment disposes it and reconcile recreates it from the file.
   */
  startNewThread(uri: vscode.Uri, range: vscode.Range): void {
    const thread = this.controller.createCommentThread(uri, range, []);
    thread.canReply = true;
    // VS Code focuses the reply editor on a Collapsed -> Expanded *transition*
    // (vscode PR #223924). Creating it already-expanded skips the transition and
    // leaves focus in the editor, so expand on the next tick instead.
    setTimeout(() => {
      try {
        thread.collapsibleState = vscode.CommentThreadCollapsibleState.Expanded;
      } catch {
        /* thread already disposed (e.g. submitted/cancelled) */
      }
    }, 0);
  }

  /** Drop all threads belonging to a document (e.g. when it closes). */
  disposeForUri(uri: vscode.Uri): void {
    const prefix = uri.toString() + "#";
    for (const [key, thread] of this.threads) {
      if (key.startsWith(prefix)) {
        thread.dispose();
        this.threads.delete(key);
        this.editing.delete(key);
      }
    }
  }

  /** Put a comment into edit mode: show its inline editor and freeze reconcile for the thread. */
  beginEdit(comment: MarkComment): void {
    const thread = comment.parent;
    if (!thread) {
      return;
    }
    this.editing.add(keyForThread(thread));
    thread.comments = thread.comments.map((c, i) =>
      i === comment.segmentIndex ? { ...(c as MarkComment), mode: vscode.CommentMode.Editing } : c,
    );
    for (const c of thread.comments as MarkComment[]) {
      c.parent = thread;
    }
  }

  /** Leave edit mode (on save or cancel); reconcile may rebuild the thread again. */
  endEdit(comment: MarkComment): void {
    if (comment.parent) {
      this.editing.delete(keyForThread(comment.parent));
    }
  }

  dispose(): void {
    for (const thread of this.threads.values()) {
      thread.dispose();
    }
    this.threads.clear();
    this.editing.clear();
    this.controller.dispose();
  }
}

/** Map a thread back to its reconcile key (`uri#id`). */
function keyForThread(thread: vscode.CommentThread): string {
  return thread.uri.toString() + "#" + String(thread.contextValue);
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

function toComments(mark: Mark): MarkComment[] {
  const segments = [{ author: mark.author, text: mark.body }, ...mark.replies];
  return segments.map((s, i) => comment(s.author, s.text, i));
}

function comment(author: string, text: string, segmentIndex: number): MarkComment {
  return {
    author: { name: author || "unknown" },
    body: new vscode.MarkdownString(text),
    mode: vscode.CommentMode.Preview,
    segmentIndex,
  };
}
