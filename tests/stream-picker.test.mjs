import assert from "node:assert/strict";
import { test } from "node:test";
import { orderStreamAddons, settleStreamSource } from "../src/lib/streamPickerState.ts";

test("account order is independent of response order and same-name addons stay separate", () => {
  const addons = orderStreamAddons([
    { url: "second", sort_order: 2 },
    { url: "first", sort_order: 1 },
    { url: "third", sort_order: 2 },
  ]);
  const initial = addons.map(({ url: id }) => ({ id, name: "Same name", status: "loading", streams: [] }));
  const partial = settleStreamSource(initial, "second", [{ name: "Fast result" }]);
  assert.deepEqual(partial.map(({ id, status }) => [id, status]),
    [["first", "loading"], ["second", "ready"], ["third", "loading"]]);

  const complete = settleStreamSource(partial, "first", [{ name: "Slow result" }]);
  assert.deepEqual(complete.flatMap(({ streams }) => streams.map(({ name }) => name)),
    ["Slow result", "Fast result"]);
  assert.equal(settleStreamSource(complete, "third", null)[2].status, "failed");
  assert.equal(settleStreamSource(complete, "third", [])[2].status, "empty");
});
