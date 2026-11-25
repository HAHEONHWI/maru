import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CatalogPlugin } from "@chaeyn/maru-protocol";
import { afterEach, describe, expect, it } from "vitest";
import { formatPlugins, readInstalledPluginVersions } from "./plugin.js";

const directories: string[] = [];

afterEach(() => {
  for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("plugin ls versions", () => {
  it("prints the installed folder version beside the shipped catalog version", () => {
    const google = plugin({ id: "google", title: "Google", summary: "Mail, calendar, and files.", version: "1.1.0", installed: true });
    const slack = plugin({ id: "slack", title: "Slack", summary: "Team chat.", version: "1.0.0", installed: false });
    const notes = plugin({ id: "notes", title: "Notes", summary: "Notes", version: "0.9.0", installed: true });
    const catalog = new Set(["google", "slack"]);
    const installed = new Map([["google", "1.0.0"]]);
    expect(formatPlugins([google, notes, slack], installed, catalog, true)).toBe(
      [
        "google  Google  Mail, calendar, and files.  installed 1.0.0  shipped 1.1.0",
        "notes  Notes  Notes  installed",
        "slack  Slack  Team chat.  shipped 1.0.0",
        "",
      ].join("\n"),
    );
    expect(formatPlugins([google], new Map(), catalog, true)).toBe(
      "google  Google  Mail, calendar, and files.  installed  shipped 1.1.0\n",
    );
    expect(formatPlugins([notes], new Map([["notes", "0.9.0"]]), catalog, true)).toBe("notes  Notes  Notes  installed 0.9.0\n");
    expect(formatPlugins([notes], new Map(), new Set(), true)).toBe("notes  Notes  Notes  installed\n");
    expect(formatPlugins([google], installed, catalog, false)).toBe("google  Google  Mail, calendar, and files.  installed\n");
    expect(formatPlugins([slack], installed, catalog, false)).toBe("slack  Slack  Team chat.\n");
    expect(formatPlugins([], installed, catalog, true)).toBe("no plugins\n");
  });

  it("reads plugin.json versions and skips links and unreadable files", () => {
    const root = tempRoot();
    expect(readInstalledPluginVersions(join(root, "missing"))).toEqual(new Map());
    const plugins = join(root, "plugins");
    writeVersion(plugins, "demo", "1.2.3");
    writeVersion(plugins, "linked-target", "9.9.9");
    symlinkSync(join(plugins, "linked-target"), join(plugins, "linked"));
    mkdirSync(join(plugins, "file-link"));
    symlinkSync(join(plugins, "demo", "plugin.json"), join(plugins, "file-link", "plugin.json"));
    writeVersion(plugins, "long", "1".repeat(65));
    writeVersion(plugins, "empty", "");
    mkdirSync(join(plugins, "broken"));
    writeFileSync(join(plugins, "broken", "plugin.json"), "not-json");
    mkdirSync(join(plugins, "Bad"));
    writeFileSync(join(plugins, "Bad", "plugin.json"), JSON.stringify({ version: "1.0.0" }));
    expect(readInstalledPluginVersions(root)).toEqual(
      new Map([
        ["demo", "1.2.3"],
        ["linked-target", "9.9.9"],
      ]),
    );
  });
});

function plugin(value: CatalogPlugin): CatalogPlugin {
  return value;
}

function writeVersion(plugins: string, id: string, version: string): void {
  const dir = join(plugins, id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "plugin.json"), JSON.stringify({ version }));
}

function tempRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), "maru-plugin-ls-"));
  directories.push(dir);
  return dir;
}
