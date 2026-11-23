import { describe, expect, it } from "vitest";
import { maruOnly } from "./maru-command.js";

describe("maruOnly", () => {
  it.each([
    "maru send hi",
    "maru worker ls; maru routine ls",
    "maru worker ls && maru routine ls || maru bot ls",
    "maru worker start --help 2>&1 | head -40",
    "maru worker start --help 2>&1|head -n 40",
    "maru worker ls 2>/dev/null",
    "maru worker ls > /dev/null 2>&1",
    "maru worker ls &>/dev/null",
    "maru worker ls | grep -i codex | wc -l",
    "maru worker ls | grep -e 'needs input' -A 2",
    "maru worker ls | tail -n +2 | sort -r | uniq -c",
    "maru bot message helper 'a | b > c; d'",
    'maru send "2>&1 is text here"',
    "maru worker ls |& cat",
    "maru worker ls | grep 'a*b'",
    "maru send *.md",
  ])("allows %s", (command) => {
    expect(maruOnly(command)).toBe(true);
  });

  it.each([
    "",
    "ls",
    "./maru send hi",
    "/tmp/maru send hi",
    "maru send $(touch ran)",
    "maru send `touch ran`",
    "maru send hi; touch ran",
    "maru send hi && touch ran",
    "maru send hi & touch ran",
    "maru worker ls > out.txt",
    "maru worker ls >> out.txt",
    "maru worker ls 2> errors.txt",
    "maru worker ls >&out.txt",
    "maru worker ls &> out.txt",
    "maru worker ls a2>&1b",
    "maru send < secrets.json",
    "maru send <<< hi",
    "maru worker ls | tee out.txt",
    "maru worker ls | head -40 secrets.json",
    "maru worker ls | cat secrets.json",
    "maru worker ls | grep -r token",
    "maru worker ls | grep -f patterns codex",
    "maru worker ls | grep codex secrets.json",
    "maru worker ls | sort -o out.txt",
    "maru worker ls | tail -f",
    "maru worker ls | sh",
    "maru worker ls |",
    "maru worker ls | ; maru bot ls",
    "maru worker ls; | head",
    "maru worker ls | grep /etc/*",
    "maru worker ls | grep {a,b}",
    "| head",
    "head -5 | maru send",
    "maru worker ls | head; head secrets.json",
    "maru send 'unterminated",
  ])("does not allow %s", (command) => {
    expect(maruOnly(command)).toBe(false);
  });
});
