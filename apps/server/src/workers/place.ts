export interface PlaceDevice {
  readonly id: string;
  readonly primary: boolean;
  readonly problem: string | null;
  readonly freeMemory: number | null;
}

export interface PlaceInput {
  readonly devices: readonly PlaceDevice[];
  readonly folder: string;
  readonly jobDevice: string | null;
  readonly workspacePins: readonly WorkspacePin[];
  readonly botPin: string | null;
  readonly botChoice: string | null;
  readonly defaultDevice: string | null;
}

export interface WorkspacePin {
  readonly folder: string;
  readonly device: string;
}

export type Placement =
  | { readonly placed: true; readonly device: string; readonly reason: string }
  | { readonly placed: false; readonly device: string | null; readonly reason: string };

export const PLACEMENT_REASONS = {
  job: "pinned for this job",
  workspace: "pinned to the workspace",
  bot: "pinned to the bot",
  choice: "chosen by the bot",
  memory: "most free memory",
  default: "the default device",
  primary: "the primary device",
} as const;

export function placeWorker(input: PlaceInput): Placement {
  if (input.jobDevice !== null) return pinned(input.devices, input.jobDevice, PLACEMENT_REASONS.job);
  const workspace = workspacePinFor(input.workspacePins, input.folder);
  if (workspace !== null) return pinned(input.devices, workspace, PLACEMENT_REASONS.workspace);
  if (input.botPin !== null) return pinned(input.devices, input.botPin, PLACEMENT_REASONS.bot);
  if (isReady(input.devices, input.botChoice)) {
    return { placed: true, device: input.botChoice, reason: PLACEMENT_REASONS.choice };
  }
  return automatic(input);
}

export function workspacePinFor(pins: readonly WorkspacePin[], folder: string): string | null {
  const covering = pins.filter((pin) => covers(pin.folder, folder));
  if (covering.length === 0) return null;
  return covering.reduce((best, pin) => (trimmed(pin.folder).length > trimmed(best.folder).length ? pin : best)).device;
}

function pinned(devices: readonly PlaceDevice[], id: string, reason: string): Placement {
  const device = devices.find((candidate) => candidate.id === id);
  if (device === undefined) return { placed: false, device: null, reason: `${reason}, but the device ${id} is not registered` };
  if (device.problem !== null) return { placed: false, device: id, reason: `${reason}, but ${device.problem}` };
  return { placed: true, device: id, reason };
}

function automatic(input: PlaceInput): Placement {
  const ready = input.devices.filter((device) => device.problem === null);
  const roomiest = mostFreeMemory(ready);
  if (roomiest !== null) return { placed: true, device: roomiest.id, reason: PLACEMENT_REASONS.memory };
  if (isReady(ready, input.defaultDevice)) {
    return { placed: true, device: input.defaultDevice, reason: PLACEMENT_REASONS.default };
  }
  const primary = ready.find((device) => device.primary);
  if (primary !== undefined) return { placed: true, device: primary.id, reason: PLACEMENT_REASONS.primary };
  return { placed: false, device: null, reason: "no device can run this job" };
}

function mostFreeMemory(devices: readonly PlaceDevice[]): PlaceDevice | null {
  let best: PlaceDevice | null = null;
  for (const device of devices) {
    if (device.freeMemory === null || device.freeMemory <= 0) continue;
    if (best === null || best.freeMemory === null || device.freeMemory > best.freeMemory) best = device;
    else if (device.freeMemory === best.freeMemory && device.primary) best = device;
  }
  return best;
}

function isReady(devices: readonly PlaceDevice[], id: string | null): id is string {
  if (id === null) return false;
  return devices.some((device) => device.id === id && device.problem === null);
}

function covers(pinFolder: string, folder: string): boolean {
  const base = trimmed(pinFolder);
  const target = trimmed(folder);
  return target === base || target.startsWith(`${base}/`);
}

function trimmed(folder: string): string {
  const cut = folder.replace(/\/+$/, "");
  return cut.length === 0 ? "/" : cut;
}
