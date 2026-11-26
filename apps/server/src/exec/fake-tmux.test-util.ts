import type { Tmux, TmuxResult } from "@chaeyn/maru-runner";

/** One window of the fake tmux: what it shows, whether its program ended, and with what code. */
export interface FakePane {
  readonly target: string;
  args: readonly string[];
  screen: string;
  dead: boolean;
  status: number;
  killed: boolean;
  /** Bytes the person typed into this window. The test's program decides what they do. */
  input(text: string): void;
}

export interface FakeTmux {
  readonly tmux: Tmux;
  readonly calls: (readonly string[])[];
  /** Windows by target, including closed ones. */
  readonly panes: Map<string, FakePane>;
}

type Program = (pane: FakePane) => (text: string) => void;

/**
 * A tmux that keeps windows in memory. `program` starts when a window's pane is respawned with the
 * command, and returns what the pane does with typed input.
 */
export function fakeTmux(program: Program): FakeTmux {
  const calls: (readonly string[])[] = [];
  const panes = new Map<string, FakePane>();
  const programs = new Map<string, (text: string) => void>();
  let session = false;
  let next = 1;
  const ok = (stdout = ""): Promise<TmuxResult> => Promise.resolve({ ok: true, stdout });
  const fail = (error: string): Promise<TmuxResult> => Promise.resolve({ ok: false, error });
  const open = (): Promise<TmuxResult> => {
    const target = `maru-exec:@${String(next)}`;
    next += 1;
    panes.set(target, {
      target,
      args: [],
      screen: "",
      dead: false,
      status: 0,
      killed: false,
      input: (text) => {
        programs.get(target)?.(text);
      },
    });
    return ok(`${target}\n`);
  };
  const tmux: Tmux = (args) => {
    calls.push(args);
    const [command] = args;
    if (command === "new-window") return session ? open() : fail("no server running");
    if (command === "new-session") {
      session = true;
      return open();
    }
    const target = args[args.indexOf("-t") + 1] ?? "";
    const pane = panes.get(target);
    if (pane === undefined || pane.killed) return fail(`can't find window: ${target}`);
    switch (command) {
      case "set-option":
        return ok();
      case "respawn-pane":
        pane.args = args.slice(args.indexOf("-t") + 2);
        programs.set(target, program(pane));
        return ok();
      case "display-message":
        return ok(`${pane.dead ? "1" : "0"} ${String(pane.status)}\n`);
      case "capture-pane":
        return ok(pane.screen);
      case "kill-window":
        pane.killed = true;
        return ok();
      default:
        return fail(`unknown command ${command ?? ""}`);
    }
  };
  return { tmux, calls, panes };
}

/**
 * A program that prints a prompt, reads one line the way a terminal does (echoing what is typed),
 * then prints what it got and exits 0.
 */
export function readsOneLine(pane: FakePane): (text: string) => void {
  pane.screen = "Paste your secret: ";
  let line = "";
  return (text) => {
    for (const char of text) {
      if (pane.dead) return;
      if (char === "\r" || char === "\n") {
        pane.screen += `\nread ${String(line.length)} characters: ${line}\nDone.\n`;
        pane.dead = true;
        pane.status = 0;
        return;
      }
      line += char;
      pane.screen += char;
    }
  };
}
