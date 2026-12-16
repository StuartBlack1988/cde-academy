import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { startsSession } from "../lib/activity.ts";

describe("idle timeout", () => {
  it("lets the requests that start a new session through an idle one", () => {
    for (const path of ["/api/auth/login", "/api/auth/register", "/api/auth/forgot", "/api/auth/password"]) assert.equal(startsSession(path), true, path);
  });

  it("refuses everything else once idle", () => {
    for (const path of ["/api/cart", "/api/library", "/api/admin", "/api/auth/logout", "/api/auth/mfa", "/api/auth/loginx"]) {
      assert.equal(startsSession(path), false, path);
    }
  });
});
