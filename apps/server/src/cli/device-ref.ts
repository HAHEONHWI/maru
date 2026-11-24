import { UsageError } from "../daemon/errors.js";
import { callMethod } from "./client.js";

const PRIMARY = "primary";

/**
 * The id of the device a command names. An id is used as given; a name stands for the one device that has it,
 * and `primary`, when no device has that name, for the primary.
 */
export async function deviceIdFor(socketPath: string, env: NodeJS.ProcessEnv | undefined, ref: string): Promise<string> {
  const { devices } = await callMethod(socketPath, "device.list", {}, undefined, env);
  if (devices.some((device) => device.id === ref)) return ref;
  const wanted = ref.toLowerCase();
  const named = devices.filter((device) => !device.revoked && device.name.toLowerCase() === wanted);
  if (named.length > 1) throw new UsageError(`more than one device is named ${ref}; give its id from maru device ls`);
  const primary = wanted === PRIMARY ? devices.find((device) => device.kind === PRIMARY) : undefined;
  return named[0]?.id ?? primary?.id ?? ref;
}
