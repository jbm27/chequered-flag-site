import assert from "node:assert/strict";
import test from "node:test";
import { staffForcePasswordEnabled } from "./staffPassword";

test("force password reset only turns on for clear yes values", () => {
  assert.equal(staffForcePasswordEnabled(undefined), false);
  assert.equal(staffForcePasswordEnabled(""), false);
  assert.equal(staffForcePasswordEnabled("0"), false);
  assert.equal(staffForcePasswordEnabled("false"), false);
  assert.equal(staffForcePasswordEnabled("no"), false);
  assert.equal(staffForcePasswordEnabled("1"), true);
  assert.equal(staffForcePasswordEnabled("true"), true);
  assert.equal(staffForcePasswordEnabled("YES"), true);
  assert.equal(staffForcePasswordEnabled(" True "), true);
});
