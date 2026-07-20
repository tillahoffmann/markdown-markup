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
  hasReplySeparator,
  hasReservedMarkup,
  parseMarks,
  sanitizeAuthor,
  type Reply,
} from "./format";
import { parseDocument, type Mark } from "./parser";
import { MarkupComments, type MarkComment } from "./comments";
import { Decorator } from "./decorations";
import { extendMarkdownIt } from "./preview";
import { snapToWordEnd, padInsertion, collapseOnRemoval } from "./spacing";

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
        void syncDocument(document);
      }, DEBOUNCE_MS),
    );
  };

  context.subscriptions.push(
    // Clear any pending debounce timers on teardown.
    { dispose: () => debouncers.forEach((t) => clearTimeout(t)) },
    vscode.commands.registerCommand("markdown-markup.comment", commentOnSelection),
    vscode.commands.registerCommand("markdown-markup.addComment", addComment),
    vscode.commands.registerCommand("markdown-markup.reply", reply),
    vscode.commands.registerCommand("markdown-markup.resolve", resolve),
    vscode.commands.registerCommand("markdown-markup.editComment", editComment),
    vscode.commands.registerCommand("markdown-markup.saveComment", saveComment),
    vscode.commands.registerCommand("markdown-markup.cancelComment", cancelComment),
    vscode.commands.registerCommand("markdown-markup.deleteComment", deleteComment),
    vscode.commands.registerCommand("markdown-markup.next", () => jump(1)),
    vscode.commands.registerCommand("markdown-markup.prev", () => jump(-1)),
    vscode.commands.registerCommand("markdown-markup.debugCommentCommands", async () => {
      const all = await vscode.commands.getCommands(true);
      const list = all.filter((c) => /comment/i.test(c)).sort();
      await vscode.env.clipboard.writeText(list.join("\n"));
      void vscode.window.showInformationMessage(
        `Markdown Markup: ${list.length} comment-related command ids copied to clipboard.`,
      );
    }),

    // Editor hover over a mark with clickable Reply/Edit/Resolve command links.
    vscode.commands.registerCommand("markdown-markup.replyFromHover", replyFromHover),
    vscode.commands.registerCommand("markdown-markup.editFromHover", editFromHover),
    vscode.commands.registerCommand("markdown-markup.resolveFromHover", resolveFromHover),
    vscode.languages.registerHoverProvider("markdown", { provideHover: markHover }),

    vscode.workspace.onDidChangeTextDocument((e) => {
      if (applying || e.document.languageId !== "markdown") {
        return;
      }
      scheduleReconcile(e.document);
    }),
    vscode.workspace.onDidOpenTextDocument((document) => {
      void syncDocument(document);
    }),
    vscode.workspace.onDidCloseTextDocument((document) => {
      clearTimeout(debouncers.get(document.uri.toString()));
      debouncers.delete(document.uri.toString());
      comments.disposeForUri(document.uri);
    }),
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      if (editor) {
        void syncDocument(editor.document);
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

// Hover command links carry only what a hover knows: which mark, in which file.
type HoverTarget = { uri: string; id: string };
const HOVER_COMMANDS = [
  "markdown-markup.replyFromHover",
  "markdown-markup.editFromHover",
  "markdown-markup.resolveFromHover",
];

/**
 * Editor hover over a mark: shows the thread plus clickable Reply/Edit/Resolve
 * command links (option 2). The links carry the mark id + document uri so the
 * commands can act without a Comments-API thread object.
 */
function markHover(
  document: vscode.TextDocument,
  position: vscode.Position,
): vscode.Hover | undefined {
  const mark = parseDocument(document).find((m) => m.markRange.contains(position));
  if (!mark) {
    return undefined;
  }
  const rows = [{ author: mark.author, text: mark.body }, ...mark.replies]
    .map((s) => `**${s.author || "unknown"}:** ${s.text}`)
    .join("  \n");
  const args = encodeURIComponent(JSON.stringify([{ uri: document.uri.toString(), id: mark.id }]));
  const link = (cmd: string, icon: string, label: string) =>
    `[$(${icon}) ${label}](command:${cmd}?${args})`;
  const actions = [
    link("markdown-markup.replyFromHover", "reply", "Reply"),
    link("markdown-markup.editFromHover", "pencil", "Edit"),
    link("markdown-markup.resolveFromHover", "check", "Resolve"),
  ].join(" &nbsp;·&nbsp; ");

  const md = new vscode.MarkdownString(`${rows}\n\n${actions}`);
  md.isTrusted = { enabledCommands: HOVER_COMMANDS };
  md.supportThemeIcons = true; // render $(reply) etc. as codicons
  return new vscode.Hover(md, mark.anchorRange ?? mark.markRange);
}

/** Reply to a mark from its hover link: prompt, then append. */
async function replyFromHover(target: HoverTarget): Promise<void> {
  const document = await vscode.workspace.openTextDocument(vscode.Uri.parse(target.uri));
  const mark = parseDocument(document).find((m) => m.id === target.id);
  if (!mark) {
    return;
  }
  const text = await vscode.window.showInputBox({ prompt: "Reply", placeHolder: "Your reply…" });
  if (text === undefined || text.trim() === "" || rejectReservedNote(text.trim())) {
    return;
  }
  const author = await resolveAuthor();
  await applyEdit(document, (edit) => {
    edit.insert(document.uri, mark.commentInnerRange.end, buildReplySuffix(author, text.trim()));
  });
}

/** Edit the head note of a mark from its hover link: prompt prefilled, then rewrite. */
async function editFromHover(target: HoverTarget): Promise<void> {
  const document = await vscode.workspace.openTextDocument(vscode.Uri.parse(target.uri));
  const mark = parseDocument(document).find((m) => m.id === target.id);
  if (!mark) {
    return;
  }
  const text = await vscode.window.showInputBox({ prompt: "Edit comment", value: mark.body });
  if (text === undefined || rejectReservedNote(text.trim())) {
    return;
  }
  const segments = markSegments(mark);
  segments[0] = { ...segments[0], text: text.trim() };
  await applyEdit(document, (edit) => {
    edit.replace(document.uri, mark.commentInnerRange, buildCommentInner(segments));
  });
}

/** Resolve a mark from its hover link. */
async function resolveFromHover(target: HoverTarget): Promise<void> {
  const document = await vscode.workspace.openTextDocument(vscode.Uri.parse(target.uri));
  await resolveMarkById(document, target.id);
}

/** Warn and return true if the note text would break the grammar when written. */
function rejectReservedNote(text: string): boolean {
  if (hasReservedMarkup(text) || hasReplySeparator(text)) {
    void vscode.window.showWarningMessage(
      "Markdown Markup: a note can't contain review-mark syntax ({== ==}, {>> <<}) or the \" | @name:\" reply separator. Please rephrase.",
    );
    return true;
  }
  return false;
}

/** Warn and return true if the selected span already contains marks (no nesting). */
function rejectReservedSpan(span: string): boolean {
  if (hasReservedMarkup(span)) {
    void vscode.window.showWarningMessage(
      "Markdown Markup: can't comment on text that already contains review marks — nested comments aren't supported.",
    );
    return true;
  }
  return false;
}

function commentOnSelection(): void {
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.document.languageId !== "markdown") {
    return;
  }
  const document = editor.document;
  const selection = editor.selection;

  if (!selection.isEmpty) {
    if (rejectReservedSpan(document.getText(selection))) {
      return;
    }
    // Anchor to the exact selection; addComment wraps it as an anchored mark.
    comments.startNewThread(document.uri, new vscode.Range(selection.start, selection.end));
  } else {
    // Point comment: snap to the end of the word if mid-word, then open the widget there.
    const at = snapToWordEnd(document.getText(), document.offsetAt(selection.active));
    const pos = document.positionAt(at);
    comments.startNewThread(document.uri, new vscode.Range(pos, pos));
  }
  void focusNewCommentBox();
}

/**
 * Move focus into the just-opened comment editor. Programmatically created threads
 * don't reliably auto-focus, so drive VS Code's "Focus Comment on Current Line"
 * command (added in 1.94; our thread is on the cursor line). The id is discovered
 * at runtime to avoid guessing; falls back to next-thread navigation.
 */
async function focusNewCommentBox(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 30)); // let the thread render
  const all = await vscode.commands.getCommands(true);
  const focusCmd =
    all.find((c) => /focusComment.*CurrentLine/i.test(c)) ?? all.find((c) => /focusComment/i.test(c));
  for (const cmd of [focusCmd, "editor.action.nextCommentThreadAction"]) {
    if (!cmd) {
      continue;
    }
    try {
      await vscode.commands.executeCommand(cmd);
      return;
    } catch {
      /* try the next candidate */
    }
  }
}

/**
 * Submit button on an empty thread — from the gutter "+" or from Cmd/Ctrl+Alt+M
 * (which opens the native multi-line editor). A non-empty range becomes an
 * anchored mark; an empty range becomes a point comment at that position.
 */
async function addComment(replyInfo: vscode.CommentReply): Promise<void> {
  const thread = replyInfo.thread;
  const text = replyInfo.text.trim();
  if (!text || rejectReservedNote(text)) {
    return;
  }
  const document = await vscode.workspace.openTextDocument(thread.uri);
  const range = thread.range;
  if (range && !range.isEmpty && rejectReservedSpan(document.getText(range))) {
    return;
  }
  const author = await resolveAuthor();
  const newId = generateId(collectIds(document.getText()));
  await applyEdit(document, (edit) => {
    if (range && !range.isEmpty) {
      const span = document.getText(range);
      edit.replace(document.uri, range, buildAnchoredMark(span, newId, author, text));
    } else {
      const docText = document.getText();
      const pos = (range ?? new vscode.Range(0, 0, 0, 0)).start;
      const at = document.offsetAt(pos);
      const markStr = buildPointMark(newId, author, text);
      edit.insert(document.uri, pos, padInsertion(docText, at, markStr));
    }
  });
  thread.dispose(); // transient thread; reconcile recreates it from the file
}

/** Submit button on an existing thread: append a reply to the mark. */
async function reply(replyInfo: vscode.CommentReply): Promise<void> {
  const thread = replyInfo.thread;
  const text = replyInfo.text.trim();
  const id = typeof thread.contextValue === "string" ? thread.contextValue : undefined;
  if (!text || !id || rejectReservedNote(text)) {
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
  // Guard before leaving edit mode, so a rejected edit stays open to fix.
  if (rejectReservedNote(newText)) {
    return;
  }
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
        removePointMark(document, mark, edit);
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

/** Delete a point mark and collapse the whitespace it was padded with back to normal. */
function removePointMark(
  document: vscode.TextDocument,
  mark: Mark,
  edit: vscode.WorkspaceEdit,
): void {
  const text = document.getText();
  const start = document.offsetAt(mark.markRange.start);
  const end = document.offsetAt(mark.markRange.end);
  const collapsed = collapseOnRemoval(text, start, end);
  const range = new vscode.Range(
    document.positionAt(collapsed.start),
    document.positionAt(collapsed.end),
  );
  edit.replace(document.uri, range, collapsed.replacement);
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
  await resolveMarkById(document, id);
}

/** Remove a mark by id: unwrap the anchored prose, or delete a point mark (with whitespace collapse). */
async function resolveMarkById(document: vscode.TextDocument, id: string): Promise<void> {
  const mark = parseDocument(document).find((m) => m.id === id);
  if (!mark) {
    return;
  }
  await applyEdit(document, (edit) => {
    if (mark.kind === "anchored" && mark.anchorRange) {
      edit.replace(document.uri, mark.markRange, document.getText(mark.anchorRange));
    } else {
      removePointMark(document, mark, edit);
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
  let ok = false;
  try {
    ok = await vscode.workspace.applyEdit(edit);
  } finally {
    applying = false;
  }
  if (!ok) {
    void vscode.window.showWarningMessage(
      "Markdown Markup: couldn't apply the change (is the file read-only?).",
    );
  }
  comments.reconcile(document);
  decorator.updateVisible();
}

function reconcileVisible(): void {
  for (const editor of vscode.window.visibleTextEditors) {
    void syncDocument(editor.document);
  }
}

/** Heal duplicate ids first, then reconcile threads + decorations for a document. */
async function syncDocument(document: vscode.TextDocument): Promise<void> {
  if (document.languageId !== "markdown") {
    return;
  }
  // healDuplicateIds applies an edit (which reconciles) when it changes anything.
  const healed = await healDuplicateIds(document);
  if (!healed) {
    comments.reconcile(document);
    decorator.updateVisible();
  }
}

/**
 * Copy/pasting a whole mark yields two marks sharing an id, which collapses to one
 * thread and misroutes commands. Detect duplicates and re-id the later occurrences
 * to fresh unique ids so the file self-heals. Returns whether it changed anything.
 */
async function healDuplicateIds(document: vscode.TextDocument): Promise<boolean> {
  const text = document.getText();
  const marks = parseMarks(text);
  const seen = new Set<string>();
  const duplicates: typeof marks = [];
  for (const mark of marks) {
    if (seen.has(mark.id)) {
      duplicates.push(mark);
    } else {
      seen.add(mark.id);
    }
  }
  if (duplicates.length === 0) {
    return false;
  }
  const used = new Set(marks.map((m) => m.id));
  await applyEdit(document, (edit) => {
    for (const dup of duplicates) {
      const fresh = generateId(used);
      used.add(fresh);
      const range = new vscode.Range(
        document.positionAt(dup.idStart),
        document.positionAt(dup.idEnd),
      );
      edit.replace(document.uri, range, fresh);
    }
  });
  return true;
}

/** Author label: setting, else `git config user.name`, else "me". Sanitized; cached (except the fallback). */
async function resolveAuthor(): Promise<string> {
  if (cachedAuthor !== undefined) {
    return cachedAuthor;
  }
  const configured = vscode.workspace
    .getConfiguration("markdown-markup")
    .get<string>("author")
    ?.trim();
  if (configured) {
    cachedAuthor = sanitizeAuthor(configured) || "me";
    return cachedAuthor;
  }
  const cwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  try {
    const { stdout } = await execFileAsync("git", ["config", "user.name"], { cwd });
    const name = sanitizeAuthor(stdout.trim());
    if (name) {
      cachedAuthor = name;
      return cachedAuthor;
    }
  } catch {
    // git not available or no user.name configured; fall through
  }
  return "me"; // not cached, so a later git identity is picked up
}
