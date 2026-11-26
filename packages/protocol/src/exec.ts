import { DEVICE_WAIT_MAX_SECONDS } from "./device-work.js";
import { id } from "./model.js";
import { array, boolean, integer, nullable, object, string, type Infer } from "./schema.js";

/** The longest a command may wait for, in seconds, interactive or not. */
export const EXEC_TIMEOUT_MAX_S = 3600;
/** How long a command waits when the caller names no timeout. */
export const EXEC_TIMEOUT_DEFAULT_S = 60;
/** How long an interactive command waits for the person when the caller names no timeout. */
export const EXEC_INTERACTIVE_TIMEOUT_DEFAULT_S = 600;
/** The tail of stdout and of stderr a result keeps, in characters, before the trim marker. */
export const EXEC_OUTPUT_MAX = 16_000;

/** One argv list: the program, then its arguments. No shell reads it. */
export const execCommand = array(string({ min: 1, max: 8000 }), { min: 1, max: 200 });

const execOutput = string({ max: EXEC_OUTPUT_MAX + 100 });
const cwd = string({ min: 1, max: 4096 });
/** A file on the device, or a command line run there. Its output is the command's stdin and goes nowhere else. */
const stdinFrom = string({ min: 1, max: 8000 });

export const execResult = object({
  exitCode: integer({ min: 0, max: 255 }),
  stdout: execOutput,
  stderr: execOutput,
});
export type ExecResult = Infer<typeof execResult>;

/** `device.exec`, the client method (spec 0027 §2.9, Running a command on a device). */
export const execParams = object(
  { device: id, command: execCommand },
  {
    cwd,
    timeout: integer({ min: 1, max: EXEC_TIMEOUT_MAX_S }),
    interactive: boolean,
    stdinFrom,
    waitSeconds: integer({ min: 1, max: DEVICE_WAIT_MAX_SECONDS }),
  },
);
export type ExecParams = Infer<typeof execParams>;

/** `device.exec`, the request the primary asks a joined device. */
export const execAskParams = object(
  {
    exec: id,
    command: execCommand,
    cwd: nullable(cwd),
    timeoutMs: integer({ min: 1000, max: EXEC_TIMEOUT_MAX_S * 1000 }),
    interactive: boolean,
  },
  { stdinFrom },
);

/** The one part an interactive ask sends: the tmux target of the window the command runs in. */
export const execAskPart = object({ tmux: string({ min: 1, max: 300 }) });
