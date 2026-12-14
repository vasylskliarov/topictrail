import test from "node:test";
import assert from "node:assert/strict";
import { matches, maxLag, visibleRows } from "../web/dist/model.js";

const rows = [
  { id: 0, assignment: {member:"b"}, lag: {value:"0"} },
  { id: 1, assignment: {}, lag: {value:"9007199254740993"} },
  { id: 2, assignment: {member:"a"}, lag: {issue:"missing"} },
  { id: 3, assignment: {issue:"denied"}, lag: {value:"9007199254740992"} },
  { id: 4, assignment: {}, lag: {issue:"out-of-range"} },
];
const ids = (filter, column = "id", descending = false) =>
  visibleRows(rows, filter, {column, descending}).map(row => row.id);

test("search ignores case and surrounding spaces, and treats punctuation literally", () => {
  assert.ok(matches("orders.created", "  DeRs.C "));
  assert.ok(!matches("ordersXcreated", "orders."));
  assert.ok(matches("orders.created", ""));
});

test("filters distinguish visible members, positive lag and unavailable observations", () => {
  assert.deepEqual(ids("assigned"), [0, 2]);
  assert.deepEqual(ids("behind"), [1, 3]);
  assert.deepEqual(ids("unknown"), [2, 3, 4]);
});

test("sorts exact offsets in both directions with missing data last", () => {
  assert.deepEqual(ids("all", "lag"), [0, 3, 1, 2, 4]);
  assert.deepEqual(ids("all", "lag", true), [1, 3, 0, 2, 4]);
  assert.deepEqual(ids("all", "assignment"), [2, 0, 1, 3, 4]);
  assert.equal(maxLag(rows), 9007199254740993n);
  assert.deepEqual(rows.map(row => row.id), [0, 1, 2, 3, 4]);
});
