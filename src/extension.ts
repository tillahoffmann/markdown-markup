import * as vscode from "vscode";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  buildAnchoredMark,
  buildPointMark,
  buildReplySuffix,
  collectIds,
  generateId,
} from "./format";
import { parseDocument, type Mark } from "./parser";
import { MarkupComments } from "./comments";
import { Decorator } from "./decorations";
import { extendMarkdownIt } from "./preview";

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
    vscode.commands.registerCommand("markdown-markup.addComment", addComment),
    vscode.commands.registerCommand("markdown-markup.reply", reply),
    vscode.commands.registerCommand("markdown-markup.resolve", resolve),
    vscode.commands.registerCommand("markdown-markup.editComment", editComment),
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

// Visual-only stubs — the buttons render now; the file-rewrite logic comes later.
async function editComment(): Promise<void> {
  await vscode.window.showInformationMessage("Editing comments isn't wired up yet.");
}

async function deleteComment(): Promise<void> {
  await vscode.window.showInformationMessage("Deleting comments isn't wired up yet.");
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
