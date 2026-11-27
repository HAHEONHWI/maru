import assert from "node:assert/strict";
import { test } from "node:test";
import { fillGoogleClient, googleClientSource } from "./google-client.mjs";

test("fills the default Google client only when both values are set", () => {
  const written = [];
  const write = (path, text) => written.push({ path, text });
  assert.equal(fillGoogleClient({}, write), false);
  assert.equal(fillGoogleClient({ MARU_GOOGLE_CLIENT_ID: "test.apps.googleusercontent.com" }, write), false);
  assert.equal(written.length, 0);
  assert.throws(() => fillGoogleClient({ MARU_GOOGLE_CLIENT_ID: "bad\"", MARU_GOOGLE_CLIENT_SECRET: "s" }, write), /not a Google client id/);
  assert.equal(
    fillGoogleClient({ MARU_GOOGLE_CLIENT_ID: "test.apps.googleusercontent.com", MARU_GOOGLE_CLIENT_SECRET: "test-secret" }, write),
    true,
  );
  assert.match(written[0].path, /packages\/sign-in\/src\/google-client\.ts$/);
  assert.equal(written[0].text, googleClientSource("test.apps.googleusercontent.com", "test-secret"));
  assert.match(written[0].text, /clientSecret: "test-secret"/);
});
