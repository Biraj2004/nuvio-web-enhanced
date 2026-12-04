import assert from "node:assert/strict";
import { test } from "node:test";
import { shouldShowDetailsScrollTop } from "../src/lib/detailsScrollTop.ts";

test("shows after one viewport of scrolling with a minimum distance on short screens", () => {
  assert.equal(shouldShowDetailsScrollTop(599, 600, false), false);
  assert.equal(shouldShowDetailsScrollTop(600, 600, false), true);
  assert.equal(shouldShowDetailsScrollTop(319, 200, false), false);
  assert.equal(shouldShowDetailsScrollTop(320, 200, false), true);
});

test("hides on return toward the top and while the details panel is closed", () => {
  assert.equal(shouldShowDetailsScrollTop(450, 600, true), true);
  assert.equal(shouldShowDetailsScrollTop(449, 600, true), false);
  assert.equal(shouldShowDetailsScrollTop(0, 600, true), false);
  assert.equal(shouldShowDetailsScrollTop(1500, 0, true), false);
});
