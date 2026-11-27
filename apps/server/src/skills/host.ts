import type { LoopHost } from "../loop/engine.js";
import { announceSkill } from "../wakes/wakes.js";
import type { SkillLoopHost } from "./loop.js";

export function skillLoopHost(host: LoopHost & { readonly dataDir: string }): SkillLoopHost {
  return {
    ...host,
    announce: (notice) => announceSkill(host, notice),
  };
}
