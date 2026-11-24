import type { Params, Result } from "@chaeyn/maru-protocol";
import { readDevice } from "../devices/devices.js";
import type { Services } from "../protocol/dispatch.js";
import { MethodError } from "../protocol/errors.js";
import { deviceAsks } from "../join/ask.js";
import { carryMove } from "./carry.js";
import { handOver, type HandOverSource } from "./handover.js";
import { checkWithTarget } from "./target-check.js";

/**
 * `primary.move`: checks again, locks the source, carries the data to the
 * target, and hands over, in the background. The move ends `handed-over`, or
 * `cancelled` with the reason when a step before the commit point fails. A
 * repeated id returns the same move.
 */
export async function startMove(
  services: Services,
  actor: string,
  params: Params<"primary.move">,
): Promise<Result<"primary.move">> {
  const current = services.move.current();
  if (current?.id === params.id) return { move: current };
  const carry = services.carry;
  if (carry === undefined)
    throw new MethodError("unavailable", "this server cannot carry a move");
  const checked = await checkWithTarget(
    {
      db: services.db,
      now: services.now,
      secretsLocked: services.secrets.locked(),
      moving: services.move.refusal(),
      dataDir: services.dataDir,
      secrets: services.secrets,
      targets: carry.targets,
    },
    { target: params.target, reach: params.reach },
  );
  if (checked.blockers.length > 0)
    throw new MethodError(
      "conflict",
      checked.blockers.map((entry) => entry.text).join(" "),
    );
  const device = readDevice(services.db, params.target);
  const target = device === null ? null : carry.targets(device);
  if (device === null || target === null)
    throw new MethodError("not_found", `no device ${params.target}`);
  const withoutSecrets = params.withoutSecrets === true;
  if (
    !checked.secrets.carry &&
    checked.secrets.lost.length > 0 &&
    !withoutSecrets
  )
    throw new MethodError(
      "confirmation_required",
      `${device.name} cannot seal secrets unattended. After the move these need their key or sign-in again: ${checked.secrets.lost.join(", ")}. Send withoutSecrets to move without them.`.slice(
        0,
        2000,
      ),
    );
  const move = services.move.lock({
    id: params.id,
    target: { device: device.id, name: device.name },
    reach: params.reach,
  });
  services.db
    .prepare(
      "INSERT INTO audit (time, actor, action, target) VALUES (?, ?, ?, ?)",
    )
    .run(services.now().toISOString(), actor, "primary.move", device.id);
  void carryMove(
    {
      db: services.db,
      dataDir: services.dataDir,
      secrets: services.secrets,
      port: carry.port,
      bundle: carry.bundle,
    },
    move,
    target,
    withoutSecrets,
  )
    .then(async () => {
      services.move.carried(move.id);
      await handOver(handOverSource(services), move);
    })
    .catch((error: unknown) => {
      const reason =
        error instanceof Error
          ? error.message.slice(0, 2000)
          : "the move failed";
      // After the commit point cancel does nothing, and a restart finishes the move.
      services.move.cancel(reason);
      services.log?.("error", "move.handover", {
        move: move.id,
        message: reason,
      });
    });
  return { move };
}

/** The hand-over for the daemon's services. Throws when this server cannot carry. */
export function handOverSource(services: Services): HandOverSource {
  const carry = services.carry;
  if (carry === undefined)
    throw new MethodError("unavailable", "this server cannot carry a move");
  return {
    db: services.db,
    dataDir: services.dataDir,
    move: services.move,
    asks: deviceAsks(services.db),
    retire: carry.retire,
    ...(carry.dial === undefined ? {} : { dial: carry.dial }),
  };
}
