import type { DatabaseSync } from "node:sqlite";
import type { MethodName, Params, RequestFrame, ResponseFrame, Result } from "@chaeyn/maru-protocol";
import { createBot, listBots } from "../bots/bots.js";
import { displayCode, type PairingCodes } from "../devices/pairing.js";
import { listDevices, revokeDevice } from "../devices/devices.js";
import { MethodError } from "./errors.js";
import type { Hub } from "./hub.js";

export interface Services {
  readonly db: DatabaseSync;
  readonly hub: Hub;
  readonly pairing: PairingCodes;
  readonly now: () => Date;
}

/** Who is calling: the local owner over the Unix socket, or a paired device after `hello`. */
export type Caller = { readonly kind: "local" } | { readonly kind: "device"; readonly id: string };

type Handler<M extends MethodName> = (services: Services, caller: Caller, params: Params<M>) => Result<M>;

const HANDLERS: { readonly [M in MethodName]?: Handler<M> } = {
  "bot.list": ({ db }) => listBots(db),
  "bot.create": ({ db, now }, _caller, params) => createBot(db, params, now().toISOString()),
  "device.list": ({ db }) => ({ devices: listDevices(db) }),
  "device.add": ({ pairing }, _caller, params) => {
    const pending = pairing.issue(params.name, params.kind, params.key);
    return { code: displayCode(pending.code), expiresAt: new Date(pending.expiresAt).toISOString() };
  },
  "device.revoke": ({ db, hub, now }, caller, params) => {
    revokeDevice(db, params.id, actorOf(caller), now().toISOString());
    hub.disconnect(params.id);
    return {};
  },
};

/**
 * Answer one method call. The caller sends the response, then calls
 * `hub.flush()` so every connection gets the events the call stored.
 * `hello` is the connection's own step and is refused here.
 */
export function dispatch(services: Services, caller: Caller, request: RequestFrame): ResponseFrame {
  try {
    if (request.method === "hello") throw new MethodError("conflict", "hello is sent once, first");
    const handler: Handler<MethodName> | undefined = HANDLERS[request.method];
    if (handler === undefined) throw new MethodError("unavailable", `${request.method} is not available yet`);
    const result = handler(services, caller, request.params);
    return { id: request.id, ok: true, result };
  } catch (error) {
    if (error instanceof MethodError) {
      return { id: request.id, ok: false, error: { code: error.code, message: error.message } };
    }
    throw error;
  }
}

function actorOf(caller: Caller): string {
  return caller.kind === "local" ? "local" : `device:${caller.id}`;
}
