import type { LoopHost } from "../loop/engine.js";
import { announceSkill } from "../wakes/wakes.js";
import type { SkillLoopHost } from "./loop.js";

/** The skill loop's host in the server: its notices start a wake turn (spec 0036 §Notice). */
export function skillLoopHost(host: LoopHost & { readonly dataDir: string }): SkillLoopHost {
  return {
    ...host,
    announce: (notice) => announceSkill(host, notice),
  };
}
