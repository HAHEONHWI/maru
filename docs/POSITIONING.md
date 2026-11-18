# Maru positioning

> Status: **draft direction (2026-11-15)** · product lock lives in [PRODUCT.md](PRODUCT.md) §1  
> This page is the short public/internal wedge. Implementation detail stays in specs and ADRs.  
> Update 2026-11-18: the engine is moving from OpenClaw to Maru Server ([ADR 0013](adr/0013-replace-openclaw-with-maru-server.md)). Read "OpenClaw template" below as a Maru Bot folder and "OpenClaw gateway nodes" as machines Maru Server runs work on. The wedge does not change.

## One line

**Maru is the on-prem control plane for CLI-like agent bots across your machines.**

한국어: **Maru는 내 기기들 위에서 CLI처럼 돌아가는 에이전트 봇을 묶는 온프레미스 컨트롤 플레인이에요.**

## What we sell (wedge)

| Layer | Meaning |
| --- | --- |
| **On-premises** | Data, keys, memory, and workers stay on infrastructure you run (home server / your machines). Not a hosted bot SaaS. |
| **AI Agent Bot** | A package you *run* (skills + template), not only a chat thread. Standard Agent Skills (`SKILL.md`); Maru Bot = OpenClaw template package. |
| **CLI code-tool UX** | Intent in → execute in a real environment → leave an artifact (file, briefing, patch, run log). Chat is the surface, not the finish line. |
| **Multi-device orchestration (differentiator, not category name)** | One control plane routes work across nodes (e.g. Mac + home server; later optional workers). Hand-carrying context between devices is a **failure signal**. |

**Primary copy:** on-prem + CLI-like agent bots.  
**Secondary copy:** works across your machines — one control plane.  
Do **not** lead with “multi-agent orchestration” alone; that phrase is crowded and undersells on-prem + bot run UX.

## Failure we remove

| Failure | Maru response |
| --- | --- |
| Cloud bot lock-in / hard export | On-prem bots + portable skills |
| Coding CLI is strong but day-life bots live elsewhere | Same plane: CLI-like bots + workspace clients |
| Multi-agent work is opaque | Live runs in the app |
| Same job dies when you change device | Control plane routes steps; artifacts land in one sink |

OmO-style lesson we reuse: *human intervention mid-run is a failure signal.*  
Maru translation: *re-explaining context while hopping machines is a failure signal.*

## Layers (do not collapse)

```text
ulw / run trigger
    → Maru (orchestrator + UI)
        → Maru Bot(s)          # CLI-like unit of work
            → Skills (SKILL.md)
        → device workers       # OpenClaw gateway nodes, etc.
            → on-prem data/tools
```

- **Skill** = hammer.  
- **Maru Bot** = carpenter you can `run`.  
- **Device worker** = where it executes.  
- **Maru app** = control plane + live observation.  
- **ulw** = the one-shot invoke path (name TBD; behavior first: `run → route → exec → artifact`).

## Competitive frame

| Peer | Usual scope | Maru gap |
| --- | --- | --- |
| Coding harnesses (e.g. OmO, Claude Code, Codex) | Strong **single-machine** agent loops | Personal multi-device + on-prem day-life bots |
| Hosted assistant bots (e.g. Grok Bot) | Easy bots, cloud home | Your server, exportable skills/bots |
| Open agent runtimes (e.g. OpenClaw) | Runtime / gateway | Productized bots, UI, routing promise |
| Chat-only OSS bot apps | Conversation first | CLI-like completion + workspace + multi-node path |

Closest open chat-bot app: OpenMausBot — see PRODUCT.md comparison table.  
Maru is **not** trying to be “Korean OmO” or a 70k-star coding-harness clone. Success metrics: real dogfood (replace hosted bots), five-minute install path, portable bot/skill packs, then multi-node demos.

## Hero copy (safe to paste)

**English**

```text
Maru — on-prem agent bots, orchestrated across your machines.
Coding-CLI UX. Your data stays home.
```

**한국어**

```text
Maru: 내 기기 위에서, 코딩 CLI처럼 돌아가는 에이전트 봇 — 여러 대여도 한 곳에서.
```

## Not the hero line

- Full “Notion + second brain + calendar + everything” replacement (that is a **dogfood outcome**, not the wedge).
- “Multi-device multi-agent orchestration” as the only sentence.
- Model leaderboard claims.
- Unshipped mesh diagrams before a two-node demo exists.

## MVP orchestration scope

Ship story with **two nodes** first (local Mac client + home-server gateway worker).  
Windows computer-use and large device meshes stay in [FUTURE.md](FUTURE.md) until the control-plane contract is real.

## Related

- [PRODUCT.md](PRODUCT.md) §1 — product definition  
- [adr/0004-skills-first-and-maru-bots.md](adr/0004-skills-first-and-maru-bots.md)  
- [specs/0006-maru-bots-and-skills.md](specs/0006-maru-bots-and-skills.md)  
- [FUTURE.md](FUTURE.md) — Windows computer-use, later workers  
