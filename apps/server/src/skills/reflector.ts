import type { DatabaseSync } from "node:sqlite";
import { text } from "../db/rows.js";
import { onTurnEnded } from "../loop/engine.js";
import { hasNewEvidence, noteBotReflected, readLoopState, runSkillReflection, type SkillLoopHost } from "./loop.js";

/**
 * Spec 0036 §Reflection during conversation: a bot's evidence is reflected on
 * at most once in this interval. Ten minutes lets a burst of corrections in one
 * sitting land in one run instead of one model call per turn, and is still
 * short enough that the skill exists while the user is around to hear about it.
 */
export const REFLECT_INTERVAL_MS = 10 * 60_000;

export interface ReflectorTimers {
  set(run: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export interface SkillReflector {
  /** Called when a turn ended. Returns at once; the work runs later. */
  turnEnded(conversationId: string): void;
  /** Resolves when no run started by the reflector is in progress. For tests. */
  idle(): Promise<void>;
  /** Stops new runs. A run in progress is not awaited. */
  stop(): void;
}

const realTimers: ReflectorTimers = {
  set: (run, ms) => {
    const handle = setTimeout(run, ms);
    handle.unref();
    return handle;
  },
  clear: (handle) => {
    clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
};

/**
 * Starts reflection runs after turns that left new evidence, one at a time,
 * in the background. Never delays a turn, the next message, or shutdown.
 */
export function createSkillReflector(
  host: SkillLoopHost,
  options: { readonly intervalMs?: number; readonly timers?: ReflectorTimers } = {},
): SkillReflector {
  const intervalMs = options.intervalMs ?? REFLECT_INTERVAL_MS;
  const timers = options.timers ?? realTimers;
  const conversations = new Set<string>();
  const bots = new Set<string>();
  let running: Promise<void> | null = null;
  let timer: { handle: unknown; at: number } | null = null;
  let stopped = false;

  const arm = (ms: number): void => {
    if (stopped) return;
    const at = host.now().getTime() + ms;
    if (timer !== null && timer.at <= at) return;
    if (timer !== null) timers.clear(timer.handle);
    timer = { handle: timers.set(pump, ms), at };
  };

  function pump(): void {
    timer = null;
    if (stopped) return;
    try {
      step();
    } catch {
      // The database may be closed during shutdown.
    }
  }

  function step(): void {
    const { db } = host;
    const state = readLoopState(db);
    if (!state.enabled) {
      conversations.clear();
      bots.clear();
      return;
    }
    const now = host.now();
    for (const conversationId of conversations) for (const bot of evidenceBots(db, conversationId)) bots.add(bot);
    conversations.clear();
    for (const bot of bots) if (!hasNewEvidence(db, now, bot)) bots.delete(bot);
    if (running !== null || bots.size === 0) return;
    let soonest = Number.POSITIVE_INFINITY;
    for (const bot of bots) {
      const mark = state.reflected[bot];
      const due = mark === undefined ? 0 : Date.parse(mark) + intervalMs;
      if (due > now.getTime()) {
        soonest = Math.min(soonest, due);
        continue;
      }
      bots.delete(bot);
      noteBotReflected(db, bot, now.toISOString());
      running = runSkillReflection(host, { trigger: "schedule", scope: bot }).then(
        () => undefined,
        () => undefined,
      );
      void running.then(() => {
        running = null;
        arm(0);
      });
      return;
    }
    if (Number.isFinite(soonest)) arm(soonest - now.getTime());
  }

  const turnEnded = (conversationId: string): void => {
    if (stopped) return;
    conversations.add(conversationId);
    arm(0);
  };
  const unsubscribe = onTurnEnded(host.db, (_turnId, conversationId) => {
    turnEnded(conversationId);
  });

  return {
    turnEnded,
    idle: async () => {
      let current = running;
      while (current !== null) {
        await current;
        current = running;
      }
    },
    stop() {
      stopped = true;
      unsubscribe();
      if (timer !== null) timers.clear(timer.handle);
      timer = null;
      conversations.clear();
      bots.clear();
    },
  };
}

/** The bots that have evidence in `conversationId` (a team conversation can have several). */
function evidenceBots(db: DatabaseSync, conversationId: string): string[] {
  return db
    .prepare("SELECT DISTINCT bot_id FROM skill_evidence WHERE conversation_id = ?")
    .all(conversationId)
    .map((row) => text(row, "bot_id"));
}
