# 0068. Voice: talk to a bot and hear its reply

- Status: accepted (slices 1–6 implemented)
- Milestone: after M2
- Issue: #1512
- Related: [ADR 0034](../adr/0034-voice-engines-on-maru-server.md), spec [0009](0009-composer-controls.md) (composer controls), spec [0048](0048-joint-update.md) (feature lists), [Set up voice](../voice.md)

## Goal

A person cannot talk to a bot or hear its reply. The composer's microphone button only says that voice input is coming.

Maru gets speech-to-text and text-to-speech behind one interface, `VoiceProvider`. The interface works with a model on the machine that runs Maru Server, with a GPU server the person runs, and with a paid API the person brings a key for. No part of Maru depends on one engine.

This spec covers the whole feature. Slices 1 through 6 in [Delivery](#delivery) are implemented; slice 7 (in-app model download UI) remains planned.

## User stories

- I click the microphone in the composer and speak. I click it again. My words appear in the draft, and I fix one word before I press Enter.
- I hold the microphone button while I speak and let go. The text appears in the draft.
- My Maru Server has no speech engine. I click the microphone, and a notice says what is missing and that the setup guide has the steps.
- I press Esc while recording. The recording is thrown away and nothing is transcribed.
- I press the speaker button on a bot reply and hear it. I press it again and it stops.
- I type my GPU server's address in Settings > Voice. Voice input now goes to the GPU server. When the GPU server is off, voice input still works through the model on my Maru Server machine, and the chat shows no error.
- I turn on "Read replies aloud" in Settings > Voice and every new bot reply is spoken as it finishes.
- I paste a Soniox key in Settings > Voice and explicitly turn on "Allow Soniox API". Only then does audio or text leave my machines.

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
  stream(text: AsyncIterable<string>, options: TtsOptions): AsyncIterable<TtsChunk>;
}
```

`SttOptions` is `{ language: string | null; signal: AbortSignal }`. `SttChunk` is `{ text: string; final: boolean }`. An engine that cannot stream reads all the audio and yields one final chunk. `VoiceUnreadyReason` is one of `not_installed`, `no_model`, `not_chosen`, and `unreachable`.

`TtsOptions` is `{ signal: AbortSignal }`. Each string in the text stream is one sentence. `TtsChunk` is `{ audio: Uint8Array; rate: number }`, PCM at `rate` samples per second. A text-to-speech engine yields at least one chunk for each sentence, in order, and picks the language of each sentence itself.

Audio between the desktop app and every engine is PCM, signed 16-bit little-endian, mono. Speech-to-text audio is 16 kHz, and an engine converts from it when its model needs another rate. Text-to-speech audio keeps the rate the engine makes, and every chunk names it, because resampling a 44.1 kHz voice to 16 kHz makes it audibly worse.

Speech-to-text and text-to-speech engines sit in two ordered lists, the registries. The order is the pick order: every `gpu-server` engine, then every `local` engine, then every `api` engine.

| Backend | Speech-to-text | Text-to-speech | Notes |
| --- | --- | --- | --- |
| `gpu-server` | Any speech model served by vLLM (slice 2), Qwen3-ASR first | Qwen3-TTS over `/v1/audio/speech` (slice 6) | A server the person runs and names by address |
| `local` | Qwen3-ASR through mlx-audio on macOS (slice 3), whisper.cpp (slice 1) | Supertonic 3 through sherpa-onnx (slice 2) | Runs on the Maru Server machine, offline. The issue calls this backend `mac-local`. It has the name `local` here because whisper.cpp also runs on Linux. |
| `api` | Soniox real-time WebSocket STT (slice 5) | Soniox REST TTS (slice 5) | The person's own key. One key covers both. |

### Picking and falling back

A request uses the first engine in the registry that is allowed and ready.

- An engine with `remote: true` is allowed only after the person chose it in Settings. A saved key alone is not a choice. An engine that is not chosen reports `not_chosen` and never receives audio or text. For a `gpu-server` engine, saving the server's address in Settings > Voice is the choice: Maru has no default address, and clearing the address takes the choice back.
- `check()` decides ready. It looks for the binary and the model, or asks the GPU server for its health.
- When the picked engine fails during a request, the server gives the same audio to the next allowed and ready engine. For text-to-speech it gives the same sentence to the next engine. The person sees an error only when every engine failed.

### Speech-to-text sessions

A session is the audio of one utterance. Its states are `open`, `transcribing`, and `closed`.

- A session belongs to the connection that opened it. Each connection has at most one session. Opening a second session cancels the first.
- The server keeps the audio of an open session in memory only. It never writes audio to disk or to a log.
- A session holds at most 5 minutes of audio (9,600,000 bytes). A push past the limit is refused.
- The server drops a session and its audio when it closes, when it is cancelled, when its connection ends, and after 30 seconds with no push.

### Text-to-speech sessions

A text-to-speech session is the speech of one text, such as one bot reply.

- A session belongs to the connection that opened it. Each connection has at most one text-to-speech session, apart from its speech-to-text session. Opening a second one cancels the first, so pressing play on another reply stops the one that is playing.
- The server turns the text into speakable sentences when the session opens: it drops fenced code blocks, keeps the words of links and drops their addresses, drops bare addresses and Markdown marks, and splits on sentence ends and line breaks. A sentence longer than 200 characters is split again at the last comma or space before the limit. Supertonic 3 has cut Korean input near 57 characters in some builds, and sentence-sized input lets audio start before the whole reply is made.
- The app pulls audio. Each `voice.tts.read` returns the next piece of audio, making the next sentence only when nothing is waiting. The server holds at most one sentence of audio ahead of the app, so a slow or stopped app never piles audio in memory.
- The server drops a session when its last audio was read, when it is cancelled, when its connection ends, and after 30 seconds with no read.

### API

Every method is a new feature under spec 0048. Only a paired device can call them. A bot cannot.

| Method | Params | Result |
| --- | --- | --- |
| `voice.status` | none | `{ stt: VoiceEngineState[], tts: VoiceEngineState[], gpuServer: string \| null, api?: VoiceApiState }`, engines in pick order |
| `voice.stt.open` | `{ language: string \| null }` | `{ session }` |
| `voice.stt.push` | `{ session, audio }` | `{}` |
| `voice.stt.close` | `{ session }` | `{ text, engine }` |
| `voice.stt.cancel` | `{ session }` | `{}` |
| `voice.tts.open` | `{ text }` | `{ session }` |
| `voice.tts.read` | `{ session }` | `{ audio, rate, done }` |
| `voice.tts.cancel` | `{ session }` | `{}` |
| `voice.gpu.set` | `{ url: string \| null }` | the `voice.status` result |
| `voice.api.set` | `{ apiKey?: string \| null, enabled?: boolean }` | the `voice.status` result |

`VoiceEngineState` is `{ engine, backend, remote, ready, reason }`. Slice 1 named it `SttEngineState`. `engine`, `backend`, and `reason` are plain strings on the wire, so an app built before a new engine still reads the answer. `reason` is `null` when `ready` is true. `VoiceApiState` is `{ configured, enabled, last4? }`.

`audio` is base64 of PCM in the format above, at most 131,072 bytes after decoding (about 4 seconds). `language` is a two-letter code or `null` to let the engine detect it.

`voice.stt.open` fails with `unavailable` when no engine is allowed and ready. `voice.stt.close` returns the trimmed transcript. The transcript is an empty string when the engine heard no speech.

`tts`, `gpuServer`, and `api` are optional in the schema, so a new app reads the answer of a slice-1 or slice-2 server. An older app ignores the fields it does not know.

`voice.tts.open` takes at most 20,000 characters. It fails with `unavailable` when no text-to-speech engine is allowed and ready, and with `invalid_params` when nothing in the text can be spoken. `voice.tts.read` returns base64 PCM of at most 262,144 bytes after decoding (about 3 seconds at 44.1 kHz), its rate in samples per second, and `done: true` with the last piece. A read while the server makes a sentence waits for it. `audio` can be empty only in the last piece.

`voice.gpu.set` takes an `http` or `https` address, such as `http://gpu-box:8000`, or `null` to clear it. The server keeps the address in its settings and never sends audio to it before it is set.

`voice.api.set` saves or removes the Soniox API key in the sealed secret store (`voice:soniox`) and updates the explicit opt-in flag `enabled`. Saving a key alone keeps `enabled: false` until the person explicitly turns it on. Enabling without a saved key fails with `invalid_params`. Clearing the key (`apiKey: null`) deletes the secret and sets `enabled: false`.

Slice 6 adds the `voice.stt.partial` event (`{ session, text, engine }`), delivered only to the connection that owns the session and only when that client reported `voice.stt.partial` in `features.report` (spec 0048). Partial events are never written to the SQLite event log. Text-to-speech uses a pull instead of events: the app plays one piece while it reads the next, which needs no new event kind and keeps memory bounded on both sides.

### whisper.cpp engine (slice 1)

The engine `whisper-cpp` is in the `local` backend. It runs the `whisper-cli` program that the person installed ([Set up voice](../voice.md)).

- The server finds `whisper-cli` at `MARU_VOICE_WHISPER_CLI`, or in the same folders it searches for engine CLIs. A missing program gives `not_installed`.
- The model is the file at `MARU_VOICE_WHISPER_MODEL`. Without that variable the server uses the first of `ggml-large-v3-turbo.bin` and `ggml-large-v3-turbo-q5_0.bin` that exists in `<data folder>/voice/`. A missing model gives `no_model`.
- For each utterance the server starts `whisper-cli`, writes the audio to its standard input as a WAV stream (`-f -`), and reads the transcript from its standard output (`-otxt`). No audio file is created.
- whisper.cpp prints markers such as `[BLANK_AUDIO]` for silence, one segment to a line. The engine drops each segment that has only such markers, so a silent recording gives an empty transcript and a pause inside speech leaves no marker in the draft.
- A run is stopped after 120 seconds plus twice the length of the audio, and then counts as a failure. A CPU with no GPU acceleration needs more time than the audio lasts.

### vLLM speech-to-text engine (slice 2)

The engine `vllm` is in the `gpu-server` backend and has `remote: true`. It talks to the OpenAI-compatible server that `vllm serve` starts, as the [setup guide](../voice.md#use-a-gpu-server) describes. Qwen3-ASR is the planned model, but any speech-to-text model that vLLM serves works.

- `check()` asks `GET <address>/v1/models` with a 3-second limit. An answer that lists a model is `ready`. Anything else is `unreachable`.
- For each utterance the engine sends one `POST <address>/v1/audio/transcriptions` with the audio as a WAV file, the first listed model, `temperature` 0, `response_format` `json`, and `language` when the session has one. It reads the transcript from `text`.
- A request is stopped after 60 seconds plus the length of the audio, and then counts as a failure. A failure moves the utterance to the next engine, so a GPU server that went down falls back to `whisper-cpp` with no error in the chat.
- The engine sends no key. A GPU server on another network belongs behind the person's own VPN or proxy.

### Supertonic text-to-speech engine (slice 2)

The engine `supertonic` is in the `local` backend. It runs `sherpa-onnx-offline-tts`, the command-line program of [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx), with the Supertonic 3 model that the person downloaded ([setup guide](../voice.md#set-up-replies-read-aloud)).

- The server finds the program at `MARU_VOICE_SHERPA_TTS`, or as `sherpa-onnx-offline-tts` in the folders it searches for engine CLIs. A missing program gives `not_installed`.
- The model is the folder at `MARU_VOICE_SUPERTONIC_DIR`, or `<data folder>/voice/supertonic/`. It holds `duration_predictor`, `text_encoder`, `vector_estimator`, and `vocoder` (each `.int8.onnx` or `.onnx`), `tts.json`, `unicode_indexer.bin`, and `voice.bin`. A missing file gives `no_model`.
- The engine runs the program once for each sentence, with a fixed argument list and the sentence as the last argument. No shell is involved.
- The language is picked for each sentence: `ko` when it has Hangul, `ja` when it has kana, and `en` otherwise.
- The program can only write its audio to a named file. It also prints progress to standard output, which corrupts a WAV written to `/dev/stdout`. The engine gives it a file in a new private temporary folder, reads the file, and deletes the folder before it yields the audio. The text comes from a reply that the server already keeps, so this file is no copy of the person's voice.
- A run is stopped after 60 seconds and then counts as a failure.

### mlx-audio Qwen3-ASR engine (slice 3)

The engine `mlx-audio` is in the `local` backend on macOS (`platform === "darwin"`), registered ahead of `whisper-cpp`. It runs `mlx_audio.stt.generate` with a Qwen3-ASR model.

- The server finds the program at `MARU_VOICE_MLX_AUDIO_CLI`, or as `mlx_audio.stt.generate` in the folders it searches for engine CLIs. A missing program gives `not_installed`.
- The model comes from `MARU_VOICE_MLX_AUDIO_MODEL` (either a local directory/file path or a HuggingFace repo ID such as `mlx-community/Qwen3-ASR-1.7B-8bit`), or `<data folder>/voice/qwen3-asr/` containing `config.json`. A missing model gives `no_model`.
- For each utterance the server runs `mlx_audio.stt.generate` with a fixed argument list (`--model`, `--audio /dev/stdin`, `--language`, `--temperature 0.0`, `--repetition-penalty 1.0`) and pipes the audio as a 16 kHz mono WAV on standard input. No audio file is written to disk.
- Korean defaults apply when no language is specified (`--language korean`, `--temperature 0.0`, `--repetition-penalty 1.0`). Explicit language codes map cleanly (`ko` → `korean`, `en` → `english`, `ja` → `japanese`, `zh` → `chinese`).
- A run is stopped after 120 seconds plus twice the audio duration, and then counts as a failure, falling back to `whisper-cpp`.

### Soniox API engines (slice 5)

The `api` backend registers `soniox` for both speech-to-text and text-to-speech, both with `remote: true`. One API key sealed in the secret store (`voice:soniox`) covers both.

- Both engines report `not_chosen` and never open a network connection until the person explicitly enables **Allow Soniox API** in Settings > Voice.
- Speech-to-text streams raw 16 kHz mono 16-bit PCM over the Soniox real-time WebSocket (`wss://stt-rt.soniox.com/transcribe-websocket`, overridable via `MARU_VOICE_SONIOX_STT_URL`), emitting non-final tokens as partial chunks (`voice.stt.partial`) and joining final tokens as the transcript.
- Text-to-speech sends each sentence to `POST https://tts-rt.soniox.com/tts` (overridable via `MARU_VOICE_SONIOX_TTS_URL`) requesting 24 kHz `pcm_s16le` (also accepting WAV), with per-sentence script language detection (`ko`, `ja`, `en`).
- Error messages sanitize the API key before returning or logging.

### Qwen3-TTS GPU server engine (slice 6)

The engine `qwen3-tts` is in the `gpu-server` backend and has `remote: true`. It talks to the same configured GPU server address as `vllm` speech-to-text.

- `check()` asks `GET <address>/v1/models` with a 3-second limit. It picks a TTS model (`MARU_VOICE_QWEN_TTS_MODEL` or a listed model matching `tts`/`speech`/`omni`, or a non-ASR model). A server that only lists an ASR model gives `no_model`; an unreachable server gives `unreachable`.
- For each sentence it sends `POST <address>/v1/audio/speech` with `model`, `input`, `voice` (`MARU_VOICE_QWEN_TTS_VOICE` or `vivian`), `language` (`Korean`, `Japanese`, or `English`), and `response_format: "wav"` (also accepting raw 24 kHz PCM).
- When the GPU server fails or goes down mid-reply, the server falls back seamlessly to `local` (`supertonic`) and then `api` (`soniox`) without an error in the chat.
- `vllm` speech-to-text also prefers ASR models when a GPU server lists both ASR and TTS models, and parses `text/event-stream` (`transcript.text.delta` / `transcript.text.done`) into partial and final chunks when returned by a streaming server.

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

### Playing replies (slice 2)

Each finished bot reply gets a speaker button, "Read aloud", in its actions row, when the server has `voice.tts.open`. A reply that is still streaming has none.

| State | Button | What happens |
| --- | --- | --- |
| idle | Speaker icon, label "Read aloud" | A click opens a session |
| loading | Spinner, label "Stop reading" | The server makes the first sentence |
| playing | Stop icon in the accent color, label "Stop reading" | Pieces play back to back. The app reads the next piece while one plays |

- A click while loading or playing stops: the app cancels the session and stops the sound at once.
- Only one reply plays at a time in the app. Pressing another reply's button stops the first one.
- Leaving the conversation stops playback.
- The app keeps no audio. It plays each piece and lets it go.

Notices use the toast the conversation already uses for failed actions:

| Case | Notice |
| --- | --- |
| No text-to-speech engine is ready | What is missing (`sherpa-onnx-offline-tts`, the model), with a **Setup guide** action |
| Nothing in the reply can be read aloud | "This reply has nothing to read aloud." |
| Playback failed | "Read aloud failed." with the server's message |

A server without `voice.tts.open` shows no speaker button. The button appears after the server updates.

Slice 4 adds the **Read replies aloud** switch in Settings > Voice (`maru.voice.read-replies-aloud` in local storage). When enabled, every new finished bot reply in the visible conversation is read aloud automatically without replaying existing history or older loaded messages. A new reply stops the previous one cleanly, and turning the switch off or clicking **Stop reading** stops playback at once.

### Settings > Voice (slices 2, 4, 5)

Settings has a Voice section with four parts.

- **Playback** (when the server supports `voice.tts.open`): the **Read replies aloud** switch.
- **GPU server**: an address field with **Save** and **Remove**. Saving calls `voice.gpu.set`. The field refuses an address that is not `http` or `https` inline, since the person can fix it there.
- **Soniox API** (when the server supports `voice.api.set`): key status (`Key saved · ••••1234` or `No key saved`) with **Remove**, a masked key input with **Save**, and a separate **Allow Soniox API** switch (disabled until a key is saved) so saving a key alone never sends audio off the machine.
- **Engines**: the speech-to-text and text-to-speech engines of `voice.status` in pick order, each with its backend and either "Ready" or what is missing ("Not installed", "No model", "Not chosen", "Unreachable"). A **Check again** button reloads the list. A link opens the setup guide.

A server without `voice.status` shows the update notice of spec 0048 in place of the section.

### Engines that must not ship

- Kokoro has no Korean voice.
- Piper's Korean voice is CC BY-NC-SA, which forbids commercial use.
- Supertonic 3 weights are OpenRAIL-M. The setup guide states its use restrictions and links the license. Maru does not download or ship the weights; the person does.

### Delivery

| Slice | Content |
| --- | --- |
| 1 (first implementation) | `VoiceProvider` speech-to-text shapes, the registry, sessions, the `voice.*` methods above, the `whisper-cpp` engine, voice input in the desktop composer |
| 2 | `TtsEngine`, text-to-speech sessions, `voice.tts.*`, the `supertonic` engine, the speaker button on replies; the `vllm` speech-to-text engine in `gpu-server`, `voice.gpu.set`, Settings > Voice |
| 3 (implemented) | Qwen3-ASR through mlx-audio as the default `local` engine on a Mac |
| 4 (implemented) | "Read replies aloud" toggle in Settings > Voice |
| 5 (implemented) | `api` backend (Soniox STT + TTS) with a sealed key and an explicit choice in Settings |
| 6 (implemented) | Qwen3-TTS on the GPU server, partial-text events (`voice.stt.partial`) from streaming engines |
| 7 (planned) | Setup from Settings > Voice, with a model download the person starts |

## Security & approvals

- Audio stays on the Maru Server machine unless the person chose a remote engine. A remote engine that is not chosen never receives audio or text, and the registry enforces that in one place. A GPU server address (`voice.gpu.set`) and Soniox API key/choice (`voice.api.set`) are saved only by a paired device; a bot cannot set them. The Soniox key lives only in the sealed secret store (`voice:soniox`) and is sanitized from any error message.
- The server holds audio in memory for one utterance and drops it when the session ends. Nothing writes audio to disk. Logs carry the engine name, the duration, and the outcome, never audio or transcript text.
- The transcript goes into the draft. The person sends it, so voice input needs no approval of its own.
- `voice.*` methods refuse bot callers. A bot cannot open the microphone, and the microphone is only read while the button shows the recording state.
- `whisper-cli` and `sherpa-onnx-offline-tts` run with fixed argument lists. Reply text reaches `sherpa-onnx-offline-tts` as one argument, never through a shell.
- Synthesized speech lives in a private temporary folder for the length of one run and is deleted before the app receives it. Logs carry the engine, the number of sentences, and the outcome, never the text.

## Test plan

- Protocol: schemas accept and refuse the params above. The methods are in the feature list.
- Registry, with fake engines: pick order, a remote engine that is not chosen is skipped, the next engine answers when the first fails, every engine failing gives one error.
- Sessions: the 5-minute limit, one session per connection, the idle drop, the drop when the connection ends, cancel, and that a closed session keeps no audio.
- `whisper-cpp` engine, with a stub program: the WAV header and argument list, marker removal, a non-zero exit, the timeout, `not_installed`, and `no_model`.
- Speakable text: code blocks, links, addresses, and Markdown marks; sentence splits; the 200-character split; text with nothing to speak.
- Text-to-speech sessions, with fake engines: pull order and `done`, pieces at most 262,144 bytes, at most one sentence made ahead, one session per connection, the idle drop, the drop when the connection ends, cancel during a sentence, and falling back to the next engine for one sentence.
- `supertonic` engine, with a stub program: the argument list, the language for each sentence, the WAV rate read from the header, the temporary folder deleted after success and after failure, a non-zero exit, `not_installed`, and `no_model`.
- `vllm` engine, with a fake HTTP server: `ready` and `unreachable`, the multipart request, a failure falling back to the next engine, and that nothing is sent before an address is saved.
- `voice.gpu.set`: saving, clearing, refusing a bot caller, and that a cleared address makes the engine `not_chosen`.
- Desktop: the speaker button's states, one reply at a time, stop, the notices, and the Settings > Voice section.
- Composer: click to start and stop, hold to talk, Esc cancels, the transcript lands at the caret without sending, and each notice in the table.
- `npm run ui:audit`: `composer-voice-recording` and `composer-voice-unavailable` replace `composer-voice-notice`. Slice 2 adds `reply-read-aloud` and `settings-voice`.
- By hand, once per engine: real speech through a real `whisper-cli`, real Korean and English replies through a real `sherpa-onnx-offline-tts` with Supertonic 3, and an utterance through a real `vllm serve` with Qwen3-ASR.

## Open questions

- The issue says push-to-talk sends the transcript as a message. This spec puts it in the draft instead. A setting can add send-on-release after people have used it.
- Models are not locked. Before slice 2, record a few minutes of real Korean and English speech and compare Qwen3-ASR, Whisper large-v3-turbo, and Soniox.
- `language` is `null` (detect) in slice 1. Detection is weak on short clips. A per-person language setting may be needed.
- `whisper-cli` loads the model for each utterance. If the load time is noticeable, the engine can keep `whisper-server` running instead. The same holds for `sherpa-onnx-offline-tts`, which loads Supertonic 3 for each sentence (about 0.4 seconds on a 12-thread desktop CPU, measured).
- Supertonic 3 has several voices (`--sid`). Slice 2 uses voice 0. A voice choice can go in Settings > Voice.
- vLLM's support for Qwen3-ASR on `/v1/audio/transcriptions` was in nightly builds when slice 2 was written. Check the vLLM release notes before relying on a stable release.
