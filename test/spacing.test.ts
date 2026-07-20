import { test } from "node:test";
import assert from "node:assert/strict";
import { snapToWordEnd, padInsertion, collapseOnRemoval } from "../src/spacing.ts";

// Convenience: apply an insertion the way extension.ts would.
function insertAt(text: string, cursor: number, mark: string): string {
  const at = snapToWordEnd(text, cursor);
  const padded = padInsertion(text, at, mark);
  return text.slice(0, at) + padded + text.slice(at);
}

// Convenience: apply a removal the way extension.ts would.
function removeSpan(text: string, start: number, end: number): string {
  const r = collapseOnRemoval(text, start, end);
  return text.slice(0, r.start) + r.replacement + text.slice(r.end);
}

test("snaps to the end of the word, including trailing punctuation", () => {
  const text = "token! Is";
  // cursor between "to" and "ken!"
  assert.equal(snapToWordEnd(text, 2), "token!".length);
});

test("does not snap when the cursor is at a word boundary", () => {
  const text = "token bucket";
  assert.equal(snapToWordEnd(text, "token".length), "token".length); // before the space
  assert.equal(snapToWordEnd(text, "token ".length), "token ".length); // at start of next word
});

test("insert mid-word lands after the word with single spaces", () => {
  // "to|ken! Is" -> "token! {M} Is"
  assert.equal(insertAt("token! Is", 2, "{M}"), "token! {M} Is");
});

test("insert pads both sides when abutting text", () => {
  assert.equal(insertAt("ab", 1, "{M}"), "ab {M}"); // "a|b": mid-word -> end of "ab", then trailing EOL, lead space
});

test("insert adds no leading space at line start, no trailing at line end", () => {
  assert.equal(insertAt("word", 0, "{M}"), "{M} word"); // cursor at start, not mid-word
  assert.equal(insertAt("word", 4, "{M}"), "word {M}"); // cursor at end
});

test("removal collapses the injected spaces back to a single space", () => {
  const text = "token! {M} Is";
  const start = text.indexOf("{M}");
  assert.equal(removeSpan(text, start, start + 3), "token! Is");
});

test("removal collapses doubled whitespace around the mark", () => {
  const text = "token!  {M}  Is";
  const start = text.indexOf("{M}");
  assert.equal(removeSpan(text, start, start + 3), "token! Is");
});

test("removal leaves nothing extra at a line boundary", () => {
  const text = "{M} Is";
  assert.equal(removeSpan(text, 0, 3), "Is");
  const text2 = "token! {M}";
  const s2 = text2.indexOf("{M}");
  assert.equal(removeSpan(text2, s2, s2 + 3), "token!");
});
