import * as vscode from "vscode";
import { parseMarks, type ParsedMark, type Reply } from "./format";

/** A parsed mark with offsets resolved to editor ranges. */
export type Mark = {
  id: string;
  kind: "anchored" | "point";
  author: string;
  body: string;
  replies: Reply[];
  /** The `{==…==}` inner span (anchored only). */
  anchorRange?: vscode.Range;
  /** The full `{==…==}{>>…<<}` (or `{>>…<<}`) extent — used for resolve/replace. */
  markRange: vscode.Range;
  /** The comment's inner text range — where a reply is appended. */
  commentInnerRange: vscode.Range;
};

/** Scan a document and project every mark into `Mark[]`. */
export function parseDocument(document: vscode.TextDocument): Mark[] {
  const text = document.getText();
  return parseMarks(text).map((p) => toMark(document, p));
}

function toMark(document: vscode.TextDocument, p: ParsedMark): Mark {
  return {
    id: p.id,
    kind: p.kind,
    author: p.author,
    body: p.body,
    replies: p.replies,
    anchorRange: p.anchor
      ? new vscode.Range(document.positionAt(p.anchor.start), document.positionAt(p.anchor.end))
      : undefined,
    markRange: new vscode.Range(document.positionAt(p.markStart), document.positionAt(p.markEnd)),
    commentInnerRange: new vscode.Range(
      document.positionAt(p.commentInnerStart),
      document.positionAt(p.commentInnerEnd),
    ),
  };
}
