import { randomBytes } from "node:crypto";
import {
  PROTOCOL_VERSION,
  type EventFrame,
  type Params,
  type RequestFrame,
  type ResponseFrame,
} from "@chaeyn/maru-protocol";
import { checkHello } from "../devices/devices.js";
import { deviceAsks, type DeviceConnection } from "../join/ask.js";
import { readDataId } from "../documents/data-id.js";
import { dropDocumentConnection } from "../documents/store.js";
import { dispatch, type Services } from "./dispatch.js";
import { newestSeq, planResume } from "./events.js";
import type { Subscriber } from "./hub.js";

export const CLOSE_REFUSED = 4401;

export interface Transport {
  send(text: string): void;
  close(code: number, reason: string): void;
}

type State =
  | { readonly kind: "challenged"; readonly nonce: string }
  | { readonly kind: "live"; readonly subscriber: Subscriber; readonly connection: DeviceConnection }
  | { readonly kind: "closed" };

export class Session {
  readonly #services: Services;
  readonly #transport: Transport;
  #state: State;
  #tail: Promise<void> = Promise.resolve();

  constructor(services: Services, transport: Transport) {
    this.#services = services;
    this.#transport = transport;
    const nonce = randomBytes(32).toString("base64url");
    this.#state = { kind: "challenged", nonce };
    this.#sendEvent({
      event: "challenge",
      seq: newestSeq(services.db),
      data: { nonce, protocol: PROTOCOL_VERSION },
    });
  }

  receive(request: RequestFrame): void {
    this.#tail = this.#tail.then(() => this.#handle(request)).then(
      () => undefined,
      () => undefined,
    );
  }

  async #handle(request: RequestFrame): Promise<void> {
    try {
      const state = this.#state;
      if (state.kind === "closed") return;
      if (state.kind === "challenged") {
        if (request.method === "hello") {
          this.#hello(request.id, request.params, state.nonce);
          return;
        }
        this.#refuse(request.id, "hello_required", "send hello first");
        return;
      }
      if (!this.#services.hub.has(state.subscriber)) return;
      const frame = await dispatch(
        this.#services,
        { kind: "device", id: state.subscriber.device, connection: state.subscriber },
        request,
      );
      if (this.#state.kind === "closed") return;
      this.#send(frame);
      this.#services.hub.flush();
    } catch (error) {
      if (this.#state.kind === "closed") return;
      const message = error instanceof Error && error.name === "Cancelled" ? "cancelled" : "internal error";
      this.#send({ id: request.id, ok: false, error: { code: "internal", message } });
    }
  }

  deviceFrame(value: unknown): void {
    const state = this.#state;
    if (state.kind !== "live" || !this.#services.hub.has(state.subscriber)) return;
    deviceAsks(this.#services.db).receive(state.connection, value);
  }

  /** Returns the device that was live on this connection, or null if hello never passed. */
  closed(): string | null {
    const state = this.#state;
    this.#state = { kind: "closed" };
    if (state.kind !== "live") return null;
    dropDocumentConnection(this.#services.db, state.subscriber);
    this.#services.hub.remove(state.subscriber);
    deviceAsks(this.#services.db).detach(state.connection);
    return state.subscriber.device;
  }

  #hello(id: number, params: Params<"hello">, nonce: string): void {
    const { db, hub, now } = this.#services;
    if (params.protocol !== PROTOCOL_VERSION) {
      this.#refuseAndClose(id, "version_mismatch", `this server speaks protocol ${String(PROTOCOL_VERSION)}`);
      return;
    }
    const check = checkHello(db, params.device, nonce, params.signature, now().toISOString());
    if (!check.ok) {
      const message = check.code === "revoked" ? "this device was revoked" : "unknown device or bad signature";
      this.#refuseAndClose(id, check.code, message);
      return;
    }
    const eventSeq = newestSeq(db);
    const resume = planResume(db, params.lastSeq);
    this.#send({ id, ok: true, result: { device: params.device, eventSeq, dataId: readDataId(db) } });
    if (resume.kind === "reset") this.#sendEvent({ event: "reset", seq: eventSeq, data: {} });
    const transport = this.#transport;
    const subscriber: Subscriber = {
      device: params.device,
      sentSeq: resume.kind === "reset" ? eventSeq : resume.after,
      send: (frame) => {
        transport.send(JSON.stringify(frame));
      },
      close: (code, reason) => {
        transport.close(code, reason);
      },
    };
    const connection: DeviceConnection = {
      device: params.device,
      send: (text) => {
        transport.send(text);
      },
    };
    this.#state = { kind: "live", subscriber, connection };
    hub.add(subscriber);
    deviceAsks(db).attach(connection);
  }

  #refuse(id: number, code: "hello_required", message: string): void {
    this.#send({ id, ok: false, error: { code, message } });
  }

  #refuseAndClose(id: number, code: "version_mismatch" | "unauthorized" | "revoked", message: string): void {
    this.#send({ id, ok: false, error: { code, message } });
    this.#state = { kind: "closed" };
    this.#transport.close(CLOSE_REFUSED, code);
  }

  #send(frame: ResponseFrame): void {
    this.#transport.send(JSON.stringify(frame));
  }

  #sendEvent(frame: EventFrame): void {
    this.#transport.send(JSON.stringify(frame));
  }
}
