import * as vscode from "vscode";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  buildAnchoredMark,
  buildCommentInner,
  buildPointMark,
  buildReplySuffix,
  collectIds,
  generateId,
  type Reply,
} from "./format";
import { parseDocument, type Mark } from "./parser";
import { MarkupComments, type MarkComment } from "./comments";
import { Decorator } from "./decorations";
import { extendMarkdownIt } from "./preview";
import { locateSelection, type SelectionHint } from "./locate";

const execFileAsync = promisify(execFile);
const DEBOUNCE_MS = 150;

let comments: MarkupComments;
let decorator: Decorator;

// True while we are applying our own WorkspaceEdit, so the change listener does
// not re-parse mid-edit and fight itself. We reconcile explicitly afterwards.
let applying = false;

// Cached author label; invalidated when the setting changes.
let cachedAuthor: string | undefined;

export function activate(context: vscode.ExtensionContext) {
  comments = new MarkupComments();
  decorator = new Decorator();
  context.subscriptions.push(comments, decorator);

  // Initial paint of whatever is already open.
  reconcileVisible();

  const debouncers = new Map<string, ReturnType<typeof setTimeout>>();
  const scheduleReconcile = (document: vscode.TextDocument) => {
    const key = document.uri.toString();
    clearTimeout(debouncers.get(key));
    debouncers.set(
      key,
      setTimeout(() => {
        debouncers.delete(key);
        comments.reconcile(document);
        decorator.updateVisible();
      }, DEBOUNCE_MS),
    );
  };

  context.subscriptions.push(
    vscode.commands.registerCommand("markdown-markup.comment", commentOnSelection),
    vscode.commands.registerCommand("markdown-markup.addFromPreview", addFromPreview),
    vscode.commands.registerCommand("markdown-markup.addComment", addComment),
    vscode.commands.registerCommand("markdown-markup.reply", reply),
    vscode.commands.registerCommand("markdown-markup.resolve", resolve),
    vscode.commands.registerCommand("markdown-markup.editComment", editComment),
    vscode.commands.registerCommand("markdown-markup.saveComment", saveComment),
    vscode.commands.registerCommand("markdown-markup.cancelComment", cancelComment),
    vscode.commands.registerCommand("markdown-markup.deleteComment", deleteComment),
    vscode.commands.registerCommand("markdown-markup.next", () => jump(1)),
    vscode.commands.registerCommand("markdown-markup.prev", () => jump(-1)),

    vscode.workspace.onDidChangeTextDocument((e) => {
      if (applying || e.document.languageId !== "markdown") {
        return;
      }
      scheduleReconcile(e.document);
    }),
    vscode.workspace.onDidOpenTextDocument((document) => {
      comments.reconcile(document);
      decorator.updateVisible();
    }),
    vscode.workspace.onDidCloseTextDocument((document) => {
      comments.disposeForUri(document.uri);
    }),
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      if (editor) {
        comments.reconcile(editor.document);
      }
      decorator.update(editor);
    }),
    vscode.window.onDidChangeVisibleTextEditors(() => decorator.updateVisible()),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("markdown-markup.author")) {
        cachedAuthor = undefined;
      }
    }),
  );

  // Exposed to VS Code's built-in Markdown preview (contributes.markdown.markdownItPlugins).
  return { extendMarkdownIt };
}

export function deactivate(): void {
  // Disposables registered in `context.subscriptions` are cleaned up by VS Code.
}

// --- Commands ---------------------------------------------------------------

async function commentOnSelection(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.document.languageId !== "markdown") {
    return;
  }
  const text = await vscode.window.showInputBox({
    prompt: "Add a review note",
    placeHolder: "Your comment…",
  });
  if (text === undefined || text.trim() === "") {
    return;
  }

  const document = editor.document;
  const author = await resolveAuthor();
  const id = generateId(collectIds(document.getText()));
  const selection = editor.selection;

  await applyEdit(document, (edit) => {
    if (!selection.isEmpty) {
      const span = document.getText(selection);
      edit.replace(document.uri, selection, buildAnchoredMark(span, id, author, text.trim()));
    } else {
      const line = document.lineAt(selection.active.line);
      edit.insert(document.uri, line.range.end, buildPointMark(id, author, text.trim()));
    }
  });
}

/**
 * Invoked by a `command:` link from the Markdown preview's floating "Comment"
 * button (see media/preview-selection.js). The preview can't give us source
 * offsets, so it passes the selected text plus a line hint and context; we locate
 * that text in the source, prompt for a note, and wrap it with a mark.
 */
async function addFromPreview(hint: SelectionHint & { source?: string }): Promise<void> {
  if (!hint || typeof hint.text !== "string" || !hint.text.trim()) {
    return;
  }
  const document = await resolvePreviewDocument(hint.source);
  if (!document) {
    await vscode.window.showWarningMessage("Markdown Markup: couldn't find the source file for this preview.");
    return;
  }
  const span = locateSelection(document.getText(), hint);
  if (!span) {
    await vscode.window.showWarningMessage(
      "Markdown Markup: couldn't locate that selection in the source. Try selecting plain text within a single paragraph.",
    );
    return;
  }
  const range = new vscode.Range(document.positionAt(span.start), document.positionAt(span.end));

  const text = await vscode.window.showInputBox({
    prompt: "Add a review note",
    placeHolder: "Your comment…",
  });
  if (text === undefined || text.trim() === "") {
    return;
  }

  const author = await resolveAuthor();
  const id = generateId(collectIds(document.getText()));
  const spanText = document.getText(range);
  await applyEdit(document, (edit) => {
    edit.replace(document.uri, range, buildAnchoredMark(spanText, id, author, text.trim()));
  });
}

/** Find the markdown document a preview belongs to: by its source path, else the visible/open one. */
async function resolvePreviewDocument(source: string | undefined): Promise<vscode.TextDocument | undefined> {
  if (source) {
    for (const toUri of [() => vscode.Uri.file(source), () => vscode.Uri.parse(source)]) {
      try {
        return await vscode.workspace.openTextDocument(toUri());
      } catch {
        // try the next interpretation
      }
    }
  }
  const active = vscode.window.activeTextEditor?.document;
  if (active?.languageId === "markdown") {
    return active;
  }
  const visible = vscode.window.visibleTextEditors
    .map((e) => e.document)
    .filter((d) => d.languageId === "markdown");
  if (visible.length === 1) {
    return visible[0];
  }
  const open = vscode.workspace.textDocuments.filter((d) => d.languageId === "markdown");
  return open.length === 1 ? open[0] : undefined;
}

/**
 * Submit button on an empty thread opened from the gutter "+": turn the thread's
 * range into a new mark. Shown as "Add Comment" (not "Reply").
 */
async function addComment(replyInfo: vscode.CommentReply): Promise<void> {
  const thread = replyInfo.thread;
  const text = replyInfo.text.trim();
  if (!text) {
    return;
  }
  const document = await vscode.workspace.openTextDocument(thread.uri);
  const author = await resolveAuthor();
  const newId = generateId(collectIds(document.getText()));
  const range = thread.range;
  await applyEdit(document, (edit) => {
    if (range && !range.isEmpty) {
      const span = document.getText(range);
      edit.replace(document.uri, range, buildAnchoredMark(span, newId, author, text));
    } else {
      const line = document.lineAt((range ?? new vscode.Range(0, 0, 0, 0)).start.line);
      edit.insert(document.uri, line.range.end, buildPointMark(newId, author, text));
    }
  });
  thread.dispose(); // transient "+" thread; reconcile recreates it from the file
}

/** Submit button on an existing thread: append a reply to the mark. */
async function reply(replyInfo: vscode.CommentReply): Promise<void> {
  const thread = replyInfo.thread;
  const text = replyInfo.text.trim();
  const id = typeof thread.contextValue === "string" ? thread.contextValue : undefined;
  if (!text || !id) {
    return;
  }
  const document = await vscode.workspace.openTextDocument(thread.uri);
  const author = await resolveAuthor();
  const mark = parseDocument(document).find((m) => m.id === id);
  if (!mark) {
    return;
  }
  await applyEdit(document, (edit) => {
    edit.insert(document.uri, mark.commentInnerRange.end, buildReplySuffix(author, text));
  });
}

/** Pencil button: put this comment into VS Code's inline edit mode. */
function editComment(comment: MarkComment): void {
  if (isMarkComment(comment)) {
    comments.beginEdit(comment);
  }
}

/** Cancel button: leave edit mode and rebuild the thread from the (unchanged) file. */
async function cancelComment(comment: MarkComment): Promise<void> {
  if (!isMarkComment(comment) || !comment.parent) {
    return;
  }
  comments.endEdit(comment);
  const document = await vscode.workspace.openTextDocument(comment.parent.uri);
  comments.reconcile(document);
}

/** Save button: write the edited text back into the mark's segment. */
async function saveComment(comment: MarkComment): Promise<void> {
  if (!isMarkComment(comment) || !comment.parent) {
    return;
  }
  const uri = comment.parent.uri;
  const markId = String(comment.parent.contextValue);
  const newText = bodyToText(comment.body);
  comments.endEdit(comment);

  const document = await vscode.workspace.openTextDocument(uri);
  const mark = parseDocument(document).find((m) => m.id === markId);
  if (!mark) {
    comments.reconcile(document);
    return;
  }
  const segments = markSegments(mark);
  if (comment.segmentIndex < segments.length) {
    segments[comment.segmentIndex] = { ...segments[comment.segmentIndex], text: newText };
  }
  await applyEdit(document, (edit) => {
    edit.replace(document.uri, mark.commentInnerRange, buildCommentInner(segments));
  });
}

/** Trash button: drop this segment; if it was the last one, remove the whole mark. */
async function deleteComment(comment: MarkComment): Promise<void> {
  if (!isMarkComment(comment) || !comment.parent) {
    return;
  }
  const uri = comment.parent.uri;
  const markId = String(comment.parent.contextValue);
  comments.endEdit(comment);

  const document = await vscode.workspace.openTextDocument(uri);
  const mark = parseDocument(document).find((m) => m.id === markId);
  if (!mark) {
    comments.reconcile(document);
    return;
  }
  const segments = markSegments(mark);
  segments.splice(comment.segmentIndex, 1);
  await applyEdit(document, (edit) => {
    if (segments.length === 0) {
      // Nothing left to say: remove the mark, keeping anchored prose (same as resolve).
      if (mark.kind === "anchored" && mark.anchorRange) {
        edit.replace(document.uri, mark.markRange, document.getText(mark.anchorRange));
      } else {
        edit.delete(document.uri, mark.markRange);
      }
    } else {
      edit.replace(document.uri, mark.commentInnerRange, buildCommentInner(segments));
    }
  });
}

/** The head comment plus replies as an ordered segment list, indexable by segmentIndex. */
function markSegments(mark: Mark): Reply[] {
  return [{ author: mark.author, text: mark.body }, ...mark.replies];
}

function isMarkComment(comment: MarkComment | undefined): comment is MarkComment {
  return !!comment && typeof comment.segmentIndex === "number";
}

/** Read a comment body (which VS Code updates in place during editing) as plain text. */
function bodyToText(body: string | vscode.MarkdownString): string {
  const raw = typeof body === "string" ? body : body.value;
  return raw.replace(/[\r\n]+/g, " ").trim();
}

/**
 * Resolve a thread by removing its marks. For an anchored mark we unwrap the
 * `{==…==}` and keep the underlying prose; a point mark is deleted outright.
 */
async function resolve(thread: vscode.CommentThread): Promise<void> {
  const id = typeof thread.contextValue === "string" ? thread.contextValue : undefined;
  if (!id) {
    thread.dispose();
    return;
  }
  const document = await vscode.workspace.openTextDocument(thread.uri);
  const mark = parseDocument(document).find((m) => m.id === id);
  if (!mark) {
    thread.dispose();
    return;
  }
  await applyEdit(document, (edit) => {
    if (mark.kind === "anchored" && mark.anchorRange) {
      const span = document.getText(mark.anchorRange);
      edit.replace(document.uri, mark.markRange, span);
    } else {
      edit.delete(document.uri, mark.markRange);
    }
  });
}

function jump(direction: 1 | -1): void {
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.document.languageId !== "markdown") {
    return;
  }
  const marks = parseDocument(editor.document);
  if (marks.length === 0) {
    return;
  }
  const cursor = editor.selection.active;
  const anchorOf = (m: Mark) => (m.anchorRange ?? m.markRange).start;

  let target: Mark;
  if (direction === 1) {
    target = marks.find((m) => anchorOf(m).isAfter(cursor)) ?? marks[0];
  } else {
    const before = marks.filter((m) => anchorOf(m).isBefore(cursor));
    target = before.length > 0 ? before[before.length - 1] : marks[marks.length - 1];
  }

  const range = target.anchorRange ?? target.markRange;
  editor.selection = new vscode.Selection(range.start, range.start);
  editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
}

// --- Helpers ----------------------------------------------------------------

/** Apply an edit with the feedback-loop guard set, then reconcile UI from the file. */
async function applyEdit(
  document: vscode.TextDocument,
  build: (edit: vscode.WorkspaceEdit) => void,
): Promise<void> {
  const edit = new vscode.WorkspaceEdit();
  build(edit);
  applying = true;
  try {
    await vscode.workspace.applyEdit(edit);
  } finally {
    applying = false;
  }
  comments.reconcile(document);
  decorator.updateVisible();
}

function reconcileVisible(): void {
  for (const editor of vscode.window.visibleTextEditors) {
    comments.reconcile(editor.document);
  }
  decorator.updateVisible();
}

/** Author label: setting, else `git config user.name`, else "me". Cached. */
async function resolveAuthor(): Promise<string> {
  if (cachedAuthor !== undefined) {
    return cachedAuthor;
  }
  const configured = vscode.workspace
    .getConfiguration("markdown-markup")
    .get<string>("author")
    ?.trim();
  if (configured) {
    cachedAuthor = configured;
    return cachedAuthor;
  }
  const cwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  try {
    const { stdout } = await execFileAsync("git", ["config", "user.name"], { cwd });
    const name = stdout.trim();
    if (name) {
      cachedAuthor = name;
      return cachedAuthor;
    }
  } catch {
    // git not available or no user.name configured; fall through
  }
  cachedAuthor = "me";
  return cachedAuthor;
}
