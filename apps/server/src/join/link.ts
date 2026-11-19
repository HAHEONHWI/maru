import { sign, type KeyObject } from "node:crypto";
import {
  helloSignedText,
  parseJson,
  parseServerFrame,
  PROTOCOL_VERSION,
  type EventFrame,
  type ResponseFrame,
} from "@chaeyn/maru-protocol";
import { WebSocket, type RawData } from "ws";
import type { JoinState } from "../daemon/status.js";

export const RETRY_MS = 1_000;
export const MAX_RETRY_MS = 30_000;
export const IDLE_MS = 60_000;
const CLOSE_GOING_AWAY = 1001;
const CLOSE_REFUSED = 4401;
const CLOSE_REVOKED = 4403;
const CLOSE_WAIT_MS = 1_000;
const HELLO_ID = 1;

export type LinkLog = (level: "info" | "error", event: string, fields?: Readonly<Record<string, string | number>>) => void;

export interface LinkOptions {
  readonly socketUrl: string;
  readonly device: string;
  readonly privateKey: KeyObject;
  readonly lastSeq: number | null;
  readonly log: LinkLog;
  readonly onSeq: (seq: number) => void;
  readonly onEvent?: (frame: EventFrame) => void;
  readonly retryMs?: number;
  readonly maxRetryMs?: number;
  readonly idleMs?: number;
}

export class PrimaryLink {
  readonly #options: LinkOptions;
  #state: JoinState = "connecting";
  #lastSeq: number | null;
  #socket: WebSocket | null = null;
  #retry: NodeJS.Timeout | null = null;
  #idle: NodeJS.Timeout | null = null;
  #delay: number;
  #stopped = false;
  #halted = false;

  constructor(options: LinkOptions) {
    this.#options = options;
    this.#lastSeq = options.lastSeq;
    this.#delay = options.retryMs ?? RETRY_MS;
  }

  state(): JoinState {
    return this.#state;
  }

  lastSeq(): number | null {
    return this.#lastSeq;
  }

  start(): void {
    this.#dial();
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    this.#clearTimers();
    const socket = this.#socket;
    this.#socket = null;
    if (socket === null || socket.readyState === WebSocket.CLOSED) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        socket.terminate();
        resolve();
      }, CLOSE_WAIT_MS);
      socket.once("close", () => {
        clearTimeout(timer);
        resolve();
      });
      if (socket.readyState === WebSocket.CONNECTING) socket.terminate();
      else socket.close(CLOSE_GOING_AWAY, "going away");
    });
  }

  #dial(): void {
    if (this.#stopped || this.#halted) return;
    this.#retry = null;
    if (this.#state !== "offline") this.#state = "connecting";
    const socket = new WebSocket(this.#options.socketUrl, { perMessageDeflate: false, handshakeTimeout: 10_000 });
    this.#socket = socket;
    this.#touch(socket);
    socket.on("message", (data) => {
      this.#touch(socket);
      this.#receive(socket, data);
    });
    socket.on("ping", () => {
      this.#touch(socket);
    });
    socket.on("error", (error: Error) => {
      this.#options.log("error", "join-socket", { message: error.message });
    });
    socket.on("close", (code) => {
      this.#closed(socket, code);
    });
  }

  #touch(socket: WebSocket): void {
    if (this.#idle !== null) clearTimeout(this.#idle);
    this.#idle = setTimeout(() => {
      this.#options.log("info", "join-idle");
      socket.terminate();
    }, this.#options.idleMs ?? IDLE_MS);
    this.#idle.unref();
  }

  #receive(socket: WebSocket, data: RawData): void {
    if (socket !== this.#socket || !Buffer.isBuffer(data)) return;
    const json = parseJson(data.toString("utf8"));
    const parsed = json.ok ? parseServerFrame(json.value, (frameId) => (frameId === HELLO_ID ? "hello" : undefined)) : null;
    if (parsed === null || !parsed.ok) {
      this.#options.log("error", "join-frame", { message: "the primary sent a frame this build cannot read" });
      socket.terminate();
      return;
    }
    if (parsed.value.kind === "response") {
      this.#helloAnswered(socket, parsed.value.frame);
      return;
    }
    this.#event(socket, parsed.value.frame);
  }

  #event(socket: WebSocket, frame: EventFrame): void {
    if (frame.event === "challenge") {
      this.#sendHello(socket, frame.data.nonce);
      return;
    }
    this.#options.onEvent?.(frame);
    if (frame.event === "message.delta") return;
    this.#moveTo(frame.seq);
  }

  #sendHello(socket: WebSocket, nonce: string): void {
    const signature = sign(null, Buffer.from(helloSignedText(nonce), "utf8"), this.#options.privateKey).toString("base64url");
    const params = { protocol: PROTOCOL_VERSION, device: this.#options.device, signature, lastSeq: this.#lastSeq };
    socket.send(JSON.stringify({ id: HELLO_ID, method: "hello", params }));
  }

  #helloAnswered(socket: WebSocket, frame: ResponseFrame): void {
    if (frame.ok) {
      this.#state = "connected";
      this.#delay = this.#options.retryMs ?? RETRY_MS;
      this.#options.log("info", "join-connected", { lastSeq: this.#lastSeq ?? -1 });
      if (this.#lastSeq === null && "eventSeq" in frame.result && typeof frame.result.eventSeq === "number") {
        this.#moveTo(frame.result.eventSeq);
      }
      return;
    }
    const code = frame.error.code;
    if (code === "revoked") this.#halt("revoked");
    else if (code === "unauthorized") this.#halt("unauthorized");
    else if (code === "version_mismatch") this.#halt("version-mismatch");
    else socket.terminate();
  }

  #moveTo(seq: number): void {
    this.#lastSeq = seq;
    this.#options.onSeq(seq);
  }

  #halt(state: JoinState): void {
    if (this.#halted) return;
    this.#halted = true;
    this.#state = state;
    this.#clearTimers();
    this.#options.log("error", "join-stopped", { state });
  }

  #closed(socket: WebSocket, code: number): void {
    if (socket !== this.#socket) return;
    this.#socket = null;
    if (this.#idle !== null) clearTimeout(this.#idle);
    this.#idle = null;
    if (this.#stopped) return;
    if (code === CLOSE_REVOKED) this.#halt("revoked");
    if (this.#halted) return;
    if (code === CLOSE_REFUSED) {
      this.#halt("unauthorized");
      return;
    }
    if (this.#state === "connected") this.#options.log("info", "join-dropped", { code });
    this.#state = "offline";
    const max = this.#options.maxRetryMs ?? MAX_RETRY_MS;
    const wait = Math.round(this.#delay * (1 + Math.random() * 0.2));
    this.#delay = Math.min(this.#delay * 2, max);
    this.#retry = setTimeout(() => {
      this.#dial();
    }, wait);
  }

  #clearTimers(): void {
    if (this.#retry !== null) clearTimeout(this.#retry);
    if (this.#idle !== null) clearTimeout(this.#idle);
    this.#retry = null;
    this.#idle = null;
  }
}
