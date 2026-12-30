import assert from "node:assert/strict";
import { test } from "node:test";
test("わざと失敗", () => assert.equal(1, 2));
