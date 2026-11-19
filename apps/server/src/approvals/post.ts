import { stat } from "node:fs/promises";
import { basename, isAbsolute, resolve } from "node:path";
import type { Params, Result } from "@chaeyn/maru-protocol";
import { insertMessage } from "../conversations/messages.js";
import { appendEvent, withTransaction } from "../db/database.js";
import { text } from "../db/rows.js";
import { botFolder, contained } from "../permissions/paths.js";
import { MethodError } from "../protocol/errors.js";
import type { Caller, Services } from "../protocol/dispatch.js";
import { hushRoutineTurn } from "../loop/engine.js";
import { assertTurnConversation } from "./token.js";

export async function postConversation(
  services: Services,
  caller: Caller,
  params: Params<"conversation.post">,
): Promise<Result<"conversation.post">> {
  if (caller.kind !== "bot") throw new MethodError("forbidden", "conversation.post is only for a bot turn");
  const conversationId = params.conversation ?? caller.conversationId;
  assertTurnConversation(caller.conversationId, conversationId);
  if (params.post === "quiet") return quiet(services, caller, params.id, conversationId);

  const file = params.post === "file" ? await fileInfo(services, caller.botId, params.file) : null;
  const body = params.text.length > 0 ? params.text : file?.name ?? "";
  const stored = withTransaction(services.db, () => {
    const existing = services.db.prepare("SELECT conversation_id FROM messages WHERE id = ?").get(params.id);
    if (existing !== undefined) {
      if (text(existing, "conversation_id") !== conversationId) {
        throw new MethodError("conflict", "that message id belongs to another conversation");
      }
      return params.id;
    }
    const now = services.now().toISOString();
    insertMessage(services.db, {
      id: params.id,
      conversationId,
      kind: params.post === "file" ? "file" : "progress",
      authorBotId: caller.botId,
      turnId: caller.turnId,
      text: body,
      data: file === null ? {} : { name: file.name, size: file.size },
      createdAt: now,
      unread: params.post === "file",
    });
    appendEvent(services.db, { type: "message", ref: params.id, createdAt: now });
    return params.id;
  });
  services.hub.flush();
  return { message: stored };
}

function quiet(
  services: Services,
  caller: Extract<Caller, { kind: "bot" }>,
  id: string,
  conversationId: string,
): Result<"conversation.post"> {
  const existing = services.db.prepare("SELECT conversation_id FROM messages WHERE id = ?").get(id);
  if (existing !== undefined && text(existing, "conversation_id") !== conversationId) {
    throw new MethodError("conflict", "that message id belongs to another conversation");
  }
  const turn = services.db.prepare("SELECT trigger FROM turns WHERE id = ?").get(caller.turnId);
  if (turn !== undefined && text(turn, "trigger") === "routine") {
    hushRoutineTurn(services, caller.turnId);
    return { message: null };
  }
  if (existing === undefined) return { message: null };
  return { message: id };
}

async function fileInfo(
  services: Services,
  botId: string,
  file: string | undefined,
): Promise<{ readonly name: string; readonly size: number }> {
  if (file === undefined || file.length === 0) throw new MethodError("invalid_params", "a file post needs a path");
  const folder = botFolder(services.dataDir, botId);
  const target = isAbsolute(file) ? file : resolve(folder, file);
  if (!contained(target, [folder])) throw new MethodError("forbidden", "the file is outside the bot folder");
  let info;
  try {
    info = await stat(target);
  } catch {
    throw new MethodError("not_found", "the file is not in the bot folder");
  }
  if (!info.isFile()) throw new MethodError("invalid_params", "the path is not a file");
  return { name: basename(target), size: info.size };
}
