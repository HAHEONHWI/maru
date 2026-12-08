# 0036. Maru Server downloads one pinned built-in voice engine

- Status: accepted
- Date: 2026-12-09
- Issue: #1603
- Related: [ADR 0034](0034-voice-engines-on-maru-server.md), spec [0068](../specs/0068-voice.md), spec [0048](../specs/0048-joint-update.md)

## Context

ADR 0034 let any of six engines serve voice: mlx-audio and whisper.cpp on Maru Server, vLLM speech-to-text and Qwen3-TTS on a GPU server, Supertonic 3 for read aloud, and Soniox as a paid API. The person installed each local engine by hand. Settings listed every engine, a GPU address, and a Soniox key. Few people finished the setup, and the issue asks for two choices: one that works after one click, and one address for anything else.

A benchmark on Korean speech compared small engines that fit a CPU-only server. Cohere Transcribe 2 Nano, converted to ONNX int8 and run with onnxruntime-node and the memory arena off, matched the accuracy of the full-precision model. It made fewer errors than whisper.cpp at about a sixteenth of the time, and its whole Node process peaked under 1.5 GB. It is Apache-2.0. It needs no Python and no torch, and onnxruntime-node ships binaries for Linux x64 and macOS arm64.

## Decision

1. **Two choices.** *Built-in* is the default. *External* is one OpenAI-compatible base URL with an optional key. Every other engine is removed: mlx-audio, whisper.cpp, the vLLM and Qwen3-TTS engines, and Soniox with `voice.api.set`.
2. **Built-in is pinned.** Speech-to-text is Cohere Transcribe 2 Nano ONNX int8 at revision `c0ae7fc1`, on onnxruntime-node 1.31.1. Read aloud stays Supertonic 3 through sherpa-onnx 2.0.3. Each file has a fixed URL, size, and digest in `apps/server/src/voice/pinned.ts`.
3. **Maru Server downloads it on request.** The app download carries none of it. **Install** in Settings makes Maru Server fetch the pinned files into `<data folder>/voice/`, check each digest, and record what it finished. A changed pin downloads again. Decision 6 of ADR 0034 changes from "Maru ships no engine" to "Maru ships no engine in the app, and downloads only pinned files the person asked for".
4. **Speech-to-text runs in a child process.** Maru Server forks one worker on the first utterance and keeps it while it is used. The worker runs on the CPU with 4 intra-op threads and the arena and memory pattern off. Maru Server ends it above 2 GB of resident memory, after a timeout, or after 5 minutes idle, and starts a new one on the next utterance. A worker crash never takes Maru Server down.
5. **External comes first when chosen.** The registry order becomes `external`, then `builtin`. Saving an address is the person's choice from ADR 0034 decision 4. When the external server fails or is unreachable, the request moves to the built-in engine with no error in the chat. Clearing the address picks Built-in.
6. **The key is bound to its address.** The key is sealed with the address it was saved for. A new address without a new key sends no key.
7. **Old settings move once.** A saved GPU address becomes the External address. A saved Soniox key is deleted, and the next `voice.status` carries a one-time notice.

## Consequences

- Voice works on a fresh Linux x64 or Apple silicon server after one click and about 1 GB of download. Other systems need External.
- Maru now trusts three download sources (Hugging Face, the npm registry, GitHub releases). Pinned digests limit that trust to the exact bytes reviewed. A source that removes a file breaks new installs until the pin moves.
- The model conversion is a third-party upload. If it goes away, whisper.cpp medium is the fallback named in the benchmark.
- `voice.gpu.set` stays for older apps and sets the External address. Older servers lack `voice.install` and `voice.external.set`, so a newer app shows the update notice in place of the engine choice.
- A new engine is no longer one registry row. Adding one means a new pinned set or an External server that already speaks the OpenAI audio API.
