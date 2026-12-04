import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOf, tableKeys } from "./repo-rules.mjs";

const GOOD = {
  "apps/server/vitest.config.ts": `export default { test: { env: { MARU_ENGINE_GUARD: "1" } } };`,
  "apps/desktop/src/main/server/client.ts": `import { WebSocket } from 'ws'\nimport { parseServerFrame } from '@chaeyn/maru-protocol'`,
  "apps/desktop/src/main/server/bots.ts": `import { createClient } from './client'`,
  "apps/server/src/workers/tmux.test.ts": `import { systemPath } from "../test/system-path.test-util.js";\nspawnSync("tmux", [], { env: { PATH: systemPath() } });`,
  "apps/server/src/cli/doctor.test.ts": `const env = { HOME: box, PATH: "/usr/bin:/bin" };`,
  "docs/PROVENANCE.md": "| `apps/desktop/src/vendor/` | upstream |\n",
  "apps/desktop/src/vendor/LICENSE.txt": "MIT",
  "packages/protocol/src/methods.ts": `export const METHODS = {\n  hello: {\n    params: x,\n  },\n  "bot.list": {\n  },\n};\n`,
  "packages/protocol/src/device-requests.ts": `export const DEVICE_REQUESTS = {\n  "device.ping": {\n  },\n};\n`,
};

function treeOf(files, base = null) {
  const merged = { ...GOOD, ...files };
  for (const [file, text] of Object.entries(merged)) if (text === null) delete merged[file];
  return {
    files: Object.keys(merged),
    read: (file) => merged[file],
    base: base && { read: (file) => ({ ...GOOD, ...base.files })[file], changed: base.changed },
  };
}

const ADDED_METHOD = `export const METHODS = {\n  hello: {\n  },\n  "bot.list": {\n  },\n  "bot.rename": {\n  },\n};\n`;

test("a tree that follows every rule has no problems", () => {
  assert.deepEqual(problemsOf(treeOf({}, { files: {}, changed: [] })), []);
});

test("tableKeys reads quoted and bare keys of one exported table", () => {
  assert.deepEqual(tableKeys(GOOD["packages/protocol/src/methods.ts"], "METHODS"), ["hello", "bot.list"]);
  assert.deepEqual(tableKeys(undefined, "METHODS"), []);
});

test("server tests without MARU_ENGINE_GUARD fail", () => {
  const problems = problemsOf(treeOf({ "apps/server/vitest.config.ts": `export default { test: { env: {} } };` }));
  assert.equal(problems.length, 1);
  assert.match(problems[0], /^engine-guard:/);
});

test("a server test that starts tmux with a literal system PATH fails", () => {
  const problems = problemsOf(treeOf({
    "apps/server/src/workers/tmux.test.ts": `spawnSync("tmux", [], { env: { PATH: \`\${bin}:/usr/bin:/bin\` } });`,
  }));
  assert.deepEqual(problems.map((p) => p.split(":")[0]), ["system-path"]);
  assert.match(problems[0], /apps\/server\/src\/workers\/tmux\.test\.ts/);
});

test("desktop code that opens its own server socket or parses frames fails", () => {
  const problems = problemsOf(treeOf({
    "apps/desktop/src/main/server/bots.ts": `import { WebSocket } from 'ws'`,
    "apps/desktop/src/renderer/raw.ts": `import { parseServerFrame } from '@chaeyn/maru-protocol'`,
    "apps/desktop/src/main/server/fake-server.ts": `import { WebSocketServer } from 'ws'`,
    "apps/desktop/src/main/documents/types.ts": `import type { WebSocket } from 'ws'`,
  }));
  assert.deepEqual(problems.map((p) => p.split(" ")[1]), ["apps/desktop/src/main/server/bots.ts", "apps/desktop/src/renderer/raw.ts"]);
});

test("a new method without an old-peer test fails", () => {
  const problems = problemsOf(treeOf(
    { "packages/protocol/src/methods.ts": ADDED_METHOD },
    { files: {}, changed: ["packages/protocol/src/methods.ts"] },
  ));
  assert.equal(problems.length, 1);
  assert.match(problems[0], /^old-peer-test: bot\.rename is new/);
});

test("a new method with a changed test that refuses it on an old peer passes", () => {
  const test = `it("shows the update notice", () => { expect(call("bot.rename")).rejects.toThrow(FeatureMissingError) })`;
  assert.deepEqual(problemsOf(treeOf(
    { "packages/protocol/src/methods.ts": ADDED_METHOD, "apps/desktop/src/main/server/bots.test.ts": test },
    { files: {}, changed: ["packages/protocol/src/methods.ts", "apps/desktop/src/main/server/bots.test.ts"] },
  )), []);
});

test("a new device request without an old-peer test fails", () => {
  const problems = problemsOf(treeOf(
    { "packages/protocol/src/device-requests.ts": `export const DEVICE_REQUESTS = {\n  "device.ping": {\n  },\n  "device.wipe": {\n  },\n};\n` },
    { files: {}, changed: ["packages/protocol/src/device-requests.ts"] },
  ));
  assert.match(problems.join("\n"), /device\.wipe is new/);
});

test("without a merge base the old-peer rule is skipped", () => {
  assert.deepEqual(problemsOf(treeOf({ "packages/protocol/src/methods.ts": ADDED_METHOD })), []);
});

test("a vendored license outside a PROVENANCE.md folder fails", () => {
  const problems = problemsOf(treeOf({
    "apps/server/src/borrowed/LICENSE": "MIT",
    "packages/runner/src/lifted.ts": "// SPDX-License-Identifier: MIT\nexport {}",
  }));
  assert.deepEqual(problems.map((p) => p.split(" ")[1]), ["apps/server/src/borrowed/LICENSE", "packages/runner/src/lifted.ts"]);
});

test("a PROVENANCE.md path that left the tree fails", () => {
  const problems = problemsOf(treeOf({
    "docs/PROVENANCE.md": "| `apps/desktop/src/vendor/` | upstream |\n| `apps/desktop/src/gone/` | upstream |\n",
  }));
  assert.deepEqual(problems, ["provenance: docs/PROVENANCE.md lists apps/desktop/src/gone/, which is not in the tree"]);
});
