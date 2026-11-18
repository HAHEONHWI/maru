#!/usr/bin/env node
/**
 * The protocol package is shared by the server (Node) and the desktop
 * renderer (a browser), so the built output must load in Node and the source
 * must bundle for a browser with no Node built-ins.
 */
import { builtinModules } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "vite";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const builtins = new Set(builtinModules);

const built = /** @type {typeof import("../src/index.js")} */ (
  await import(pathToFileURL(path.join(root, "dist/index.js")).href)
);
const parsed = built.parseRequestFrame({ id: 1, method: "bot.list", params: {} });
if (!parsed.ok) throw new Error("dist/index.js loaded in Node but rejected a valid frame");
console.log(`protocol: dist loads in Node (protocol version ${String(built.PROTOCOL_VERSION)})`);

await build({
  configFile: false,
  logLevel: "warn",
  root,
  plugins: [
    {
      name: "refuse-node-builtins",
      enforce: "pre",
      resolveId(source, importer) {
        if (source.startsWith("node:") || builtins.has(source)) {
          throw new Error(`${importer ?? "entry"} imports the Node built-in ${source}`);
        }
        return null;
      },
    },
  ],
  build: {
    write: false,
    target: "es2023",
    lib: { entry: path.join(root, "src/index.ts"), formats: ["es"], fileName: "browser" },
  },
});
console.log("protocol: browser bundle built with no Node built-ins");
