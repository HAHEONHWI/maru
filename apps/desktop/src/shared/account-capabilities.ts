/** Settings → Account (spec 0018 phase 4). Tools and skills every bot shares. */

export type AccountTool = { id: string; label: string; description: string }

export type AccountToolGroup = { id: string; label: string; tools: readonly AccountTool[] }

/** `disabled`: turned off in Gateway config. `unavailable`: requirements are missing. */
export type AccountSkillState = 'ready' | 'disabled' | 'unavailable'

export type AccountSkill = { name: string; description: string | null; state: AccountSkillState }

export type AccountList<T> = { ok: true; items: readonly T[] } | { ok: false; error: string }

/** Each list loads on its own, so one failed Gateway call still shows the other list. */
export type AccountCapabilities = {
  tools: AccountList<AccountToolGroup>
  skills: AccountList<AccountSkill>
}
