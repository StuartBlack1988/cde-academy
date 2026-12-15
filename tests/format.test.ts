import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays, formatDate, rands, randsInText, randsWhole, todaySast } from "../lib/format.ts";

const plain = (text: string) => text.replace(/\s/g, " ");

test("rands shows two decimals, randsWhole none, randsInText only when needed", () => {
  assert.equal(plain(rands(782000)), "R7 820,00");
  assert.equal(plain(randsWhole(782050)), "R7 821");
  assert.equal(plain(randsInText(782000)), "R7 820");
  assert.equal(plain(randsInText(782050)), "R7 820,50");
});

test("todaySast is the South African date, not the UTC one", () => {
  // 23:30 UTC on 14 Dec is 01:30 on 15 Dec in South Africa.
  assert.equal(todaySast(new Date("2026-12-14T23:30:00Z")), "2026-12-15");
  assert.equal(todaySast(new Date("2026-12-14T21:59:00Z")), "2026-12-14");
});

test("formatDate reads the date in South African time", () => {
  assert.match(formatDate("2026-12-14T23:30:00Z"), /15 Dec 2026/);
});

test("addDays crosses month and year ends", () => {
  assert.equal(addDays("2026-12-29", 7), "2027-01-05");
  assert.equal(addDays("2026-03-01", -1), "2026-02-28");
});
