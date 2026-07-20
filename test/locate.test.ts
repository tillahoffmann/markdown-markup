import { test } from "node:test";
import assert from "node:assert/strict";
import { locateSelection } from "../src/locate.ts";

test("locates a unique occurrence", () => {
  const src = "We use a token bucket at the gateway.";
  const span = locateSelection(src, { text: "token bucket" });
  assert.deepEqual(span, { start: src.indexOf("token bucket"), end: src.indexOf("token bucket") + 12 });
});

test("returns null when the text is not present", () => {
  assert.equal(locateSelection("nothing here", { text: "token bucket" }), null);
});

test("returns null for empty selection", () => {
  assert.equal(locateSelection("anything", { text: "   " }), null);
});

test("disambiguates repeated text by the line hint", () => {
  const src = ["alpha limit", "beta", "gamma", "alpha limit"].join("\n");
  const first = locateSelection(src, { text: "alpha limit", line: 0 });
  const last = locateSelection(src, { text: "alpha limit", line: 3 });
  assert.equal(first!.start, 0);
  assert.equal(last!.start, src.lastIndexOf("alpha limit"));
});

test("disambiguates repeated text by surrounding context", () => {
  const src = "the cap here and the cap there";
  const span = locateSelection(src, { text: "cap", before: "the ", after: " there" });
  assert.equal(span!.start, src.indexOf("cap there"));
});

test("matches across a source line break the render collapsed to a space", () => {
  const src = "protect the api\nfrom abuse today";
  // In the preview this rendered as one line: "...api from abuse..."
  const span = locateSelection(src, { text: "api from abuse" });
  assert.ok(span);
  assert.equal(src.slice(span!.start, span!.end), "api\nfrom abuse");
});

test("prefers the context-matching occurrence even against a nearer line", () => {
  const src = ["x limit y", "limit", "a limit b"].join("\n");
  // "limit" appears 3x; context uniquely points at the third.
  const span = locateSelection(src, { text: "limit", before: "a ", after: " b", line: 0 });
  assert.equal(span!.start, src.lastIndexOf("limit"));
});
