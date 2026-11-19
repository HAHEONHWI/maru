import type { DatabaseSync } from "node:sqlite";
import type { MethodName, Params, RequestFrame, ResponseFrame, Result } from "@chaeyn/maru-protocol";
import { addAccount, listAccounts, removeAccount, testAccount } from "../accounts/accounts.js";
import { createBot, deleteBot, listBots, readBot, updateBot, updateConversationSettings } from "../bots/bots.js";
import { deleteBotFile, listBotFiles, provisionBotFolder, readBotFile, removeBotFolder, writeBotFile } from "../bots/files.js";
import {
  addConnection,
  addConnector,
  listConnectors,
  removeConnection,
  removeConnector,
  testConnection,
  updateConnection,
  updateConnector,
  type McpClient,
} from "../connectors/connectors.js";
import { readConversationPage } from "../conversations/messages.js";
import { displayCode, type PairingCodes } from "../devices/pairing.js";
import { listDevices, revokeDevice } from "../devices/devices.js";
import { retryConversation, sendConversation, stopConversation, type ProviderSource } from "../loop/engine.js";
import { noteAccountAdded, refreshModels } from "../models/refresh.js";
import { listModelAccounts } from "../models/store.js";
import { Cancelled, safeMessage, type FetchLike } from "../providers/index.js";
import { listSkills } from "../skills/skills.js";
import type { SecretStore } from "../secrets/store.js";
import { MethodError } from "./errors.js";
import type { Hub } from "./hub.js";

export interface Services {
  readonly db: DatabaseSync;
  readonly hub: Hub;
  readonly pairing: PairingCodes;
  readonly secrets: SecretStore;
  readonly fetch: FetchLike;
  readonly mcp: McpClient;
  readonly now: () => Date;
  readonly dataDir: string;
  readonly mediaLimitBytes?: number;
  /** Defaults to the account's provider. Tests pass a fake. */
  readonly loadProvider?: ProviderSource;
}

/** Who is calling: the local owner over the Unix socket, or a paired device after `hello`. */
export type Caller = { readonly kind: "local" } | { readonly kind: "device"; readonly id: string };

type Handler<M extends MethodName> = (
  services: Services,
  caller: Caller,
  params: Params<M>,
) => Result<M> | Promise<Result<M>>;

const HANDLERS: { readonly [M in MethodName]?: Handler<M> } = {
  "bot.list": ({ db }) => listBots(db),
  "bot.create": async ({ db, now, dataDir }, _caller, params) => {
    const bot = createBot(db, params, now().toISOString());
    await provisionBotFolder(dataDir, bot.id, bot.name);
    return bot;
  },
  "bot.update": ({ db, now }, _caller, params) => updateBot(db, params, now().toISOString()),
  "bot.delete": async ({ db, now, dataDir }, _caller, params) => {
    await removeBotFolder(dataDir, params.id);
    deleteBot(db, params.id, now().toISOString());
    return {};
  },
  "bot.files.list": async ({ db, dataDir }, _caller, params) => {
    requireBot(db, params.bot);
    return { files: await listBotFiles(dataDir, params.bot, params.dir) };
  },
  "bot.files.read": async ({ db, dataDir }, _caller, params) => {
    requireBot(db, params.bot);
    return readBotFile(dataDir, params.bot, params.path);
  },
  "bot.files.write": async ({ db, dataDir }, _caller, params) => {
    requireBot(db, params.bot);
    return writeBotFile(dataDir, params.bot, params.path, params.text, params.baseModifiedAt);
  },
  "bot.files.delete": async ({ db, dataDir }, _caller, params) => {
    requireBot(db, params.bot);
    await deleteBotFile(dataDir, params.bot, params.path);
    return {};
  },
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
  "account.list": ({ db }) => listAccounts(db),
  "account.add": async (services, _caller, params) => {
    const account = await addAccount(services.db, services.secrets, params, services.now().toISOString(), services.fetch);
    noteAccountAdded(services, account.id);
    return account;
  },
  "account.remove": ({ db, secrets, now }, _caller, params) => removeAccount(db, secrets, params.id, now().toISOString()),
  "account.test": ({ db, secrets, fetch, now }, _caller, params) =>
    testAccount(db, secrets, fetch, params.id, now().toISOString()),
  "model.list": ({ db, now }, _caller, params) => listModelAccounts(db, now(), params.account),
  "model.refresh": (services, _caller, params) => refreshModels(services, params.key, params.account),
  "skill.list": ({ dataDir }) => ({ skills: listSkills(dataDir) }),
  "conversation.read": (services, _caller, params) => readConversationPage(services.db, params),
  "conversation.send": (services, _caller, params) => sendConversation(services, params),
  "conversation.stop": (services, _caller, params) => stopConversation(services, params),
  "conversation.retry": (services, _caller, params) => retryConversation(services, params),
  "conversation.settings": ({ db, now }, _caller, params) => updateConversationSettings(db, params, now().toISOString()),
  "connector.list": ({ db }) => listConnectors(db),
  "connector.add": ({ db, now }, _caller, params) => addConnector(db, params, now().toISOString()),
  "connector.update": ({ db, mcp, now }, _caller, params) => updateConnector(db, params, now().toISOString(), mcp),
  "connector.remove": ({ db, secrets, mcp, now }, _caller, params) =>
    removeConnector(db, secrets, params.id, now().toISOString(), mcp),
  "connection.add": ({ db, secrets, now }, _caller, params) =>
    addConnection(db, secrets, params, now().toISOString()),
  "connection.update": ({ db, now }, _caller, params) => updateConnection(db, params, now().toISOString()),
  "connection.remove": ({ db, secrets, mcp, now }, _caller, params) =>
    removeConnection(db, secrets, params.id, now().toISOString(), mcp),
  "connection.test": ({ db, secrets, mcp, now }, _caller, params) =>
    testConnection(db, secrets, mcp, params.id, now().toISOString()),
};

/**
 * Answer one method call. The caller sends the response, then calls
 * `hub.flush()` so every connection gets the events the call stored.
 * `hello` is the connection's own step and is refused here.
 */
export async function dispatch(services: Services, caller: Caller, request: RequestFrame): Promise<ResponseFrame> {
  try {
    if (request.method === "hello") throw new MethodError("conflict", "hello is sent once, first");
    const handler: Handler<MethodName> | undefined = HANDLERS[request.method];
    if (handler === undefined) throw new MethodError("unavailable", `${request.method} is not available yet`);
    const result = await handler(services, caller, request.params);
    return { id: request.id, ok: true, result };
  } catch (error) {
    if (error instanceof MethodError) {
      return { id: request.id, ok: false, error: { code: error.code, message: error.message } };
    }
    if (error instanceof Cancelled) {
      return { id: request.id, ok: false, error: { code: "unavailable", message: "cancelled" } };
    }
    const raw = error instanceof Error ? error.message : "internal error";
    const message = safeMessage(raw).slice(0, 2000);
    return { id: request.id, ok: false, error: { code: "internal", message: message.length > 0 ? message : "internal error" } };
  }
}

function actorOf(caller: Caller): string {
  return caller.kind === "local" ? "local" : `device:${caller.id}`;
}

function requireBot(db: Services["db"], id: string): void {
  if (readBot(db, id) === null) throw new MethodError("not_found", `no bot ${id}`);
}
