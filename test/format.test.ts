import { test } from "node:test";
import assert from "node:assert/strict";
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
  splitComment,
} from "../src/format.ts";

test("build then parse an anchored mark round-trips", () => {
  const s = buildAnchoredMark("token bucket", "a1b2", "till", "is this cap right?");
  assert.equal(s, "{==token bucket==}{>>#a1b2 @till: is this cap right?<<}");

  const marks = parseMarks(s);
  assert.equal(marks.length, 1);
  const [m] = marks;
  assert.equal(m.kind, "anchored");
  assert.equal(m.id, "a1b2");
  assert.equal(m.author, "till");
  assert.equal(m.body, "is this cap right?");
  assert.deepEqual(m.replies, []);
  assert.equal(s.slice(m.anchor!.start, m.anchor!.end), "token bucket");
  assert.equal(s.slice(m.markStart, m.markEnd), s);
});

test("point comment parses with no anchor", () => {
  const s = buildPointMark("e5f6", "till", "add a note about bursts");
  const marks = parseMarks(s);
  assert.equal(marks.length, 1);
  assert.equal(marks[0].kind, "point");
  assert.equal(marks[0].anchor, undefined);
  assert.equal(marks[0].body, "add a note about bursts");
});

test("replies split on ' | ' and each keep their author", () => {
  const s = "{==x==}{>>#c3d4 @till: q? | @agent: capped at 3 | @till: thanks<<}";
  const [m] = parseMarks(s);
  assert.equal(m.author, "till");
  assert.equal(m.body, "q?");
  assert.deepEqual(m.replies, [
    { author: "agent", text: "capped at 3" },
    { author: "till", text: "thanks" },
  ]);
});

test("author labels may contain spaces", () => {
  const s = buildPointMark("aa11", "Till Faelligen", "note");
  const [m] = parseMarks(s);
  assert.equal(m.author, "Till Faelligen");
  assert.equal(m.body, "note");
});

test("a body containing ' | ' without an @author is not split", () => {
  const { author, body, replies } = splitComment("@till: choose a | b | c layout");
  assert.equal(author, "till");
  assert.equal(body, "choose a | b | c layout");
  assert.deepEqual(replies, []);
});

test("appending a reply suffix produces a parseable thread", () => {
  const base = buildPointMark("d4e5", "till", "first");
  const withReply = base.replace("<<}", buildReplySuffix("agent", "second") + "<<}");
  const [m] = parseMarks(withReply);
  assert.equal(m.body, "first");
  assert.deepEqual(m.replies, [{ author: "agent", text: "second" }]);
});

test("buildCommentInner is the inverse of splitComment", () => {
  const inner = "@till: q? | @agent: capped at 3 | @till: thanks";
  const { author, body, replies } = splitComment(inner);
  const segments = [{ author, text: body }, ...replies];
  assert.equal(buildCommentInner(segments), inner);
});

test("buildCommentInner rebuilds a parseable mark after dropping a segment", () => {
  const [m] = parseMarks("{==x==}{>>#c3d4 @till: q? | @agent: a | @till: b<<}");
  const segments = [{ author: m.author, text: m.body }, ...m.replies];
  segments.splice(1, 1); // delete the first reply
  const rebuilt = `{==x==}{>>#${m.id} ${buildCommentInner(segments)}<<}`;
  const [m2] = parseMarks(rebuilt);
  assert.equal(m2.body, "q?");
  assert.deepEqual(m2.replies, [{ author: "till", text: "b" }]);
});

test("multiple marks are returned in document order", () => {
  const doc = [
    "intro",
    buildAnchoredMark("span one", "0001", "till", "a"),
    "middle",
    buildPointMark("0002", "till", "b"),
    "end",
  ].join("\n");
  const marks = parseMarks(doc);
  assert.deepEqual(
    marks.map((m) => m.id),
    ["0001", "0002"],
  );
});

test("an anchored comment is not double-counted as a point comment", () => {
  const doc = buildAnchoredMark("x", "1234", "till", "note");
  const marks = parseMarks(doc);
  assert.equal(marks.length, 1);
  assert.equal(marks[0].kind, "anchored");
});

test("tolerant of a malformed mark (missing id) — it is skipped", () => {
  const doc = "text {>> no id here <<} and " + buildPointMark("9999", "till", "ok");
  const marks = parseMarks(doc);
  assert.deepEqual(
    marks.map((m) => m.id),
    ["9999"],
  );
});

test("collectIds gathers every id in the document", () => {
  const doc =
    buildAnchoredMark("a", "0001", "till", "x") + "\n" + buildPointMark("0002", "till", "y");
  assert.deepEqual([...collectIds(doc)].sort(), ["0001", "0002"]);
});

test("parseMarks reports the id character offsets", () => {
  const doc = "x " + buildPointMark("9f8e", "till", "note") + " y";
  const [m] = parseMarks(doc);
  assert.equal(doc.slice(m.idStart, m.idEnd), "9f8e");
  const doc2 = buildAnchoredMark("span", "abcd", "till", "note");
  const [m2] = parseMarks(doc2);
  assert.equal(doc2.slice(m2.idStart, m2.idEnd), "abcd");
});

test("hasReservedMarkup detects mark delimiters", () => {
  assert.equal(hasReservedMarkup("plain text"), false);
  assert.equal(hasReservedMarkup("use x <<} y"), true);
  assert.equal(hasReservedMarkup("a {== b"), true);
  assert.equal(hasReservedMarkup("a ==} b"), true);
  assert.equal(hasReservedMarkup("a {>> b"), true);
});

test("hasReplySeparator detects the reply separator but not plain pipes", () => {
  assert.equal(hasReplySeparator("choose a | b | c"), false);
  assert.equal(hasReplySeparator("note | @agent: reply"), true);
});

test("sanitizeAuthor strips grammar-breaking characters", () => {
  assert.equal(sanitizeAuthor("Doe: Jane"), "Doe Jane");
  assert.equal(sanitizeAuthor("a|b"), "a b");
  assert.equal(sanitizeAuthor("  Till   Hoffmann "), "Till Hoffmann");
});

test("generateId avoids existing ids and is 4 base36 chars by default", () => {
  const id = generateId(new Set());
  assert.match(id, /^[0-9a-z]{4}$/);
  const existing = new Set(["aaaa"]);
  for (let i = 0; i < 200; i++) {
    assert.notEqual(generateId(existing), "aaaa");
  }
});
