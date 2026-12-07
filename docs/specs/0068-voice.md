# 0068. Voice: talk to a bot and hear its reply

- Status: accepted (with first implementation)
- Milestone: after M2
- Issue: #1512
- Related: [ADR 0034](../adr/0034-voice-engines-on-maru-server.md), spec [0009](0009-composer-controls.md) (composer controls), spec [0048](0048-joint-update.md) (feature lists), [Set up voice input](../voice.md)

## Goal

A person cannot talk to a bot or hear its reply. The composer's microphone button only says that voice input is coming.

Maru gets speech-to-text and text-to-speech behind one interface, `VoiceProvider`. The interface works with a model on the machine that runs Maru Server, with a GPU server the person runs, and with a paid API the person brings a key for. No part of Maru depends on one engine.

This spec covers the whole feature. The first implementation ships the part marked "slice 1" in [Delivery](#delivery).

## User stories

- I click the microphone in the composer and speak. I click it again. My words appear in the draft, and I fix one word before I press Enter.
- I hold the microphone button while I speak and let go. The text appears in the draft.
- My Maru Server has no speech engine. I click the microphone, and a notice says what is missing and that the setup guide has the steps.
- I press Esc while recording. The recording is thrown away and nothing is transcribed.
- Later: I press play on a bot reply and hear it. I turn on "read replies aloud" and every new reply is spoken.
- Later: my GPU server is off. Voice input still works through the model on my Mac, and the chat shows no error.
- Later: I paste a Soniox key in Settings and choose to allow it. Only then does audio leave my machines.

## Scope / non-goals

| In | Out |
| --- | --- |
| `VoiceProvider` in Maru Server with streaming speech-to-text and text-to-speech | Live voice calls and the phone app (the issue lists them as a later extension) |
| Backends `gpu-server`, `local`, and `api`, tried in that order | Bundling an engine binary or model weights with Maru |
| Voice input in the desktop composer | Wake words and always-on listening |
| A play button on bot replies and "read replies aloud" | Voice cloning setup, speaker identification |
| Settings for the GPU server address and the API key | Phone numbers (SIP) |

## Design

### Where engines run

Engines run in Maru Server, never in the desktop app ([ADR 0034](../adr/0034-voice-engines-on-maru-server.md)). The desktop app records and plays audio. It sends audio to Maru Server over the connection it already has.

### `VoiceProvider`

The server has one module, `apps/server/src/voice/`, with these shapes:

```ts
interface SttEngine {
  readonly id: string;            // "whisper-cpp"
  readonly backend: VoiceBackend; // "gpu-server" | "local" | "api"
  readonly remote: boolean;       // true when audio leaves the Maru Server machine
  check(): Promise<{ ready: true } | { ready: false; reason: VoiceUnreadyReason }>;
  stream(audio: AsyncIterable<Uint8Array>, options: SttOptions): AsyncIterable<SttChunk>;
}

interface TtsEngine {
  readonly id: string;
  readonly backend: VoiceBackend;
  readonly remote: boolean;
  check(): Promise<{ ready: true } | { ready: false; reason: VoiceUnreadyReason }>;
  stream(text: AsyncIterable<string>, options: TtsOptions): AsyncIterable<Uint8Array>;
}
```

`SttOptions` is `{ language: string | null; signal: AbortSignal }`. `SttChunk` is `{ text: string; final: boolean }`. An engine that cannot stream reads all the audio and yields one final chunk. `VoiceUnreadyReason` is one of `not_installed`, `no_model`, `not_chosen`, and `unreachable`.

Audio between the desktop app and every engine is PCM, signed 16-bit little-endian, 16 kHz, mono. An engine converts from that format when its model needs another one.

Engines sit in one ordered list, the registry. The order is the pick order: every `gpu-server` engine, then every `local` engine, then every `api` engine.

| Backend | Speech-to-text | Text-to-speech | Notes |
| --- | --- | --- | --- |
| `gpu-server` | Qwen3-ASR served by vLLM | Qwen3-TTS | A server the person runs and names by address |
| `local` | whisper.cpp (slice 1), Qwen3-ASR through mlx-audio on a Mac | Supertonic 3 (ONNX, CPU) | Runs on the Maru Server machine, offline. The issue calls this backend `mac-local`. It has the name `local` here because whisper.cpp also runs on Linux. |
| `api` | Soniox | Soniox | The person's own key. One key covers both. |

### Picking and falling back

A request uses the first engine in the registry that is allowed and ready.

- An engine with `remote: true` is allowed only after the person chose it in Settings. A saved key alone is not a choice. An engine that is not chosen reports `not_chosen` and never receives audio.
- `check()` decides ready. It looks for the binary and the model, or asks the GPU server for its health.
- When the picked engine fails during a request, the server gives the same audio to the next allowed and ready engine. The person sees an error only when every engine failed.

### Speech-to-text sessions

A session is the audio of one utterance. Its states are `open`, `transcribing`, and `closed`.

- A session belongs to the connection that opened it. Each connection has at most one session. Opening a second session cancels the first.
- The server keeps the audio of an open session in memory only. It never writes audio to disk or to a log.
- A session holds at most 5 minutes of audio (9,600,000 bytes). A push past the limit is refused.
- The server drops a session and its audio when it closes, when it is cancelled, when its connection ends, and after 30 seconds with no push.

### API

Every method is a new feature under spec 0048. Only a paired device can call them. A bot cannot.

| Method | Params | Result |
| --- | --- | --- |
| `voice.status` | none | `{ stt: SttEngineState[] }` in pick order |
| `voice.stt.open` | `{ language: string \| null }` | `{ session }` |
| `voice.stt.push` | `{ session, audio }` | `{}` |
| `voice.stt.close` | `{ session }` | `{ text, engine }` |
| `voice.stt.cancel` | `{ session }` | `{}` |

`SttEngineState` is `{ engine, backend, remote, ready, reason }`. `engine`, `backend`, and `reason` are plain strings on the wire, so an app built before a new engine still reads the answer. `reason` is `null` when `ready` is true.

`audio` is base64 of PCM in the format above, at most 131,072 bytes after decoding (about 4 seconds). `language` is a two-letter code or `null` to let the engine detect it.

`voice.stt.open` fails with `unavailable` when no engine is allowed and ready. `voice.stt.close` returns the trimmed transcript. The transcript is an empty string when the engine heard no speech.

A later slice adds an event that carries partial text from a streaming engine. Text-to-speech methods follow the same pattern: open with text, receive audio chunks as events.

### whisper.cpp engine (slice 1)

The engine `whisper-cpp` is in the `local` backend. It runs the `whisper-cli` program that the person installed ([Set up voice input](../voice.md)).

- The server finds `whisper-cli` at `MARU_VOICE_WHISPER_CLI`, or in the same folders it searches for engine CLIs. A missing program gives `not_installed`.
- The model is the file at `MARU_VOICE_WHISPER_MODEL`. Without that variable the server uses the first of `ggml-large-v3-turbo.bin` and `ggml-large-v3-turbo-q5_0.bin` that exists in `<data folder>/voice/`. A missing model gives `no_model`.
- For each utterance the server starts `whisper-cli`, writes the audio to its standard input as a WAV stream (`-f -`), and reads the transcript from its standard output (`-otxt`). No audio file is created.
- whisper.cpp prints markers such as `[BLANK_AUDIO]` for silence, one segment to a line. The engine drops each segment that has only such markers, so a silent recording gives an empty transcript and a pause inside speech leaves no marker in the draft.
- A run is stopped after 120 seconds plus twice the length of the audio, and then counts as a failure. A CPU with no GPU acceleration needs more time than the audio lasts.

### Desktop composer

The microphone button in the full composer starts voice input. Compact composers still have no microphone.

| State | Button | What happens |
| --- | --- | --- |
| idle | Microphone icon, label "Voice input" | Click or hold starts |
| starting | Disabled | The app asks for the microphone and opens the session |
| recording | Stop icon in the accent color, label "Stop recording", elapsed time beside it | Audio streams to the server as it is captured |
| transcribing | Disabled, working indicator | The server transcribes |

- A click starts recording and a second click stops it. Holding the button for 500 ms or longer makes it push-to-talk: the release stops the recording.
- When recording stops, the transcript goes into the draft at the caret and the text box takes focus. The app does not send the message. Speech recognition gets words wrong, and a sent message cannot be taken back.
- Esc while starting or recording cancels and discards the audio. Leaving the conversation does the same.
- Recording stops by itself at 5 minutes and transcribes what it has.
- The app keeps no audio. Each captured chunk goes to the server and is released.

Notices use the title-bar toast, as other composer feedback does:

| Case | Notice |
| --- | --- |
| The server predates `voice.stt.open` | The update notice of spec 0048 |
| No engine is ready | What is missing (`whisper-cli`, the model), and that the setup guide has the steps |
| The microphone is refused or absent | "Maru cannot use the microphone." with where to allow it |
| Nothing was heard | "No speech was heard." |
| Transcription failed | "Voice input failed." with the server's message |

macOS needs `NSMicrophoneUsageDescription` and the `com.apple.security.device.audio-input` entitlement. The main process asks macOS for microphone access before the first recording.

### Playing replies (later slice)

Each bot reply gets a play button. A setting, "read replies aloud", plays each new reply. The server splits the text into sentences and gives the engine one sentence at a time. Supertonic 3 has cut Korean input near 57 characters in some builds, and sentence-sized input also lets audio start before the whole reply is synthesized.

### Engines that must not ship

- Kokoro has no Korean voice.
- Piper's Korean voice is CC BY-NC-SA, which forbids commercial use.
- Supertonic 3 weights are OpenRAIL-M. Its use restrictions go in the setup guide before it ships.

### Delivery

| Slice | Content |
| --- | --- |
| 1 (first implementation) | `VoiceProvider` speech-to-text shapes, the registry, sessions, the `voice.*` methods above, the `whisper-cpp` engine, voice input in the desktop composer |
| 2 | Qwen3-ASR through mlx-audio as the default `local` engine on a Mac, after the model comparison below |
| 3 | Text-to-speech: Supertonic 3, the play button, "read replies aloud" |
| 4 | `api` backend (Soniox) with a key and an explicit choice in Settings |
| 5 | `gpu-server` backend (Qwen3-ASR and Qwen3-TTS through vLLM), partial-text events, the fallback order across three backends |
| 6 | Setup from Settings > Voice, with a model download the person starts |

## Security & approvals

- Audio stays on the person's machines unless the person chose a remote engine. A remote engine that is not chosen never receives audio, and the registry enforces that in one place.
- The server holds audio in memory for one utterance and drops it when the session ends. Nothing writes audio to disk. Logs carry the engine name, the duration, and the outcome, never audio or transcript text.
- The transcript goes into the draft. The person sends it, so voice input needs no approval of its own.
- `voice.*` methods refuse bot callers. A bot cannot open the microphone, and the microphone is only read while the button shows the recording state.
- `whisper-cli` runs with a fixed argument list. No text from the person or from audio reaches a shell.

## Test plan

- Protocol: schemas accept and refuse the params above. The methods are in the feature list.
- Registry, with fake engines: pick order, a remote engine that is not chosen is skipped, the next engine answers when the first fails, every engine failing gives one error.
- Sessions: the 5-minute limit, one session per connection, the idle drop, the drop when the connection ends, cancel, and that a closed session keeps no audio.
- `whisper-cpp` engine, with a stub program: the WAV header and argument list, marker removal, a non-zero exit, the timeout, `not_installed`, and `no_model`.
- Composer: click to start and stop, hold to talk, Esc cancels, the transcript lands at the caret without sending, and each notice in the table.
- `npm run ui:audit`: `composer-voice-recording` and `composer-voice-unavailable` replace `composer-voice-notice`.
- By hand, once per engine: real speech through a real `whisper-cli` on Maru Server.

## Open questions

- The issue says push-to-talk sends the transcript as a message. This spec puts it in the draft instead. A setting can add send-on-release after people have used it.
- Models are not locked. Before slice 2, record a few minutes of real Korean and English speech and compare Qwen3-ASR, Whisper large-v3-turbo, and Soniox.
- `language` is `null` (detect) in slice 1. Detection is weak on short clips. A per-person language setting may be needed.
- `whisper-cli` loads the model for each utterance. If the load time is noticeable, the engine can keep `whisper-server` running instead.
