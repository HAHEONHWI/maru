# 0068. Voice: talk to a bot and hear its reply

- Status: accepted (slices 1 and 2 implemented)
- Milestone: after M2
- Issue: #1512
- Related: [ADR 0034](../adr/0034-voice-engines-on-maru-server.md), spec [0009](0009-composer-controls.md) (composer controls), spec [0048](0048-joint-update.md) (feature lists), [Set up voice input](../voice.md)

## Goal

A person cannot talk to a bot or hear its reply. The composer's microphone button only says that voice input is coming.

Maru gets speech-to-text and text-to-speech behind one interface, `VoiceProvider`. The interface works with a model on the machine that runs Maru Server, with a GPU server the person runs, and with a paid API the person brings a key for. No part of Maru depends on one engine.

This spec covers the whole feature. Slices 1 and 2 in [Delivery](#delivery) are implemented.

## User stories

- I click the microphone in the composer and speak. I click it again. My words appear in the draft, and I fix one word before I press Enter.
- I hold the microphone button while I speak and let go. The text appears in the draft.
- My Maru Server has no speech engine. I click the microphone, and a notice says what is missing and that the setup guide has the steps.
- I press Esc while recording. The recording is thrown away and nothing is transcribed.
- I press the speaker button on a bot reply and hear it. I press it again and it stops.
- I type my GPU server's address in Settings > Voice. Voice input now goes to the GPU server. When the GPU server is off, voice input still works through the model on my Maru Server machine, and the chat shows no error.
- Later: I turn on "read replies aloud" and every new reply is spoken.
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
  stream(text: AsyncIterable<string>, options: TtsOptions): AsyncIterable<TtsChunk>;
}
```

`SttOptions` is `{ language: string | null; signal: AbortSignal }`. `SttChunk` is `{ text: string; final: boolean }`. An engine that cannot stream reads all the audio and yields one final chunk. `VoiceUnreadyReason` is one of `not_installed`, `no_model`, `not_chosen`, and `unreachable`.

`TtsOptions` is `{ signal: AbortSignal }`. Each string in the text stream is one sentence. `TtsChunk` is `{ audio: Uint8Array; rate: number }`, PCM at `rate` samples per second. A text-to-speech engine yields at least one chunk for each sentence, in order, and picks the language of each sentence itself.

Audio between the desktop app and every engine is PCM, signed 16-bit little-endian, mono. Speech-to-text audio is 16 kHz, and an engine converts from it when its model needs another rate. Text-to-speech audio keeps the rate the engine makes, and every chunk names it, because resampling a 44.1 kHz voice to 16 kHz makes it audibly worse.

Speech-to-text and text-to-speech engines sit in two ordered lists, the registries. The order is the pick order: every `gpu-server` engine, then every `local` engine, then every `api` engine.

| Backend | Speech-to-text | Text-to-speech | Notes |
| --- | --- | --- | --- |
| `gpu-server` | Any speech model served by vLLM (slice 2), Qwen3-ASR first | Qwen3-TTS | A server the person runs and names by address |
| `local` | whisper.cpp (slice 1), Qwen3-ASR through mlx-audio on a Mac | Supertonic 3 through sherpa-onnx (slice 2) | Runs on the Maru Server machine, offline. The issue calls this backend `mac-local`. It has the name `local` here because whisper.cpp also runs on Linux. |
| `api` | Soniox | Soniox | The person's own key. One key covers both. |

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
| `voice.status` | none | `{ stt: VoiceEngineState[], tts: VoiceEngineState[], gpuServer: string \| null }`, engines in pick order |
| `voice.stt.open` | `{ language: string \| null }` | `{ session }` |
| `voice.stt.push` | `{ session, audio }` | `{}` |
| `voice.stt.close` | `{ session }` | `{ text, engine }` |
| `voice.stt.cancel` | `{ session }` | `{}` |
| `voice.tts.open` | `{ text }` | `{ session }` |
| `voice.tts.read` | `{ session }` | `{ audio, rate, done }` |
| `voice.tts.cancel` | `{ session }` | `{}` |
| `voice.gpu.set` | `{ url: string \| null }` | the `voice.status` result |

`VoiceEngineState` is `{ engine, backend, remote, ready, reason }`. Slice 1 named it `SttEngineState`. `engine`, `backend`, and `reason` are plain strings on the wire, so an app built before a new engine still reads the answer. `reason` is `null` when `ready` is true.

`audio` is base64 of PCM in the format above, at most 131,072 bytes after decoding (about 4 seconds). `language` is a two-letter code or `null` to let the engine detect it.

`voice.stt.open` fails with `unavailable` when no engine is allowed and ready. `voice.stt.close` returns the trimmed transcript. The transcript is an empty string when the engine heard no speech.

`tts` and `gpuServer` are optional in the schema, so a new app reads the answer of a slice-1 server. A slice-1 app ignores the fields it does not know.

`voice.tts.open` takes at most 20,000 characters. It fails with `unavailable` when no text-to-speech engine is allowed and ready, and with `invalid_params` when nothing in the text can be spoken. `voice.tts.read` returns base64 PCM of at most 262,144 bytes after decoding (about 3 seconds at 44.1 kHz), its rate in samples per second, and `done: true` with the last piece. A read while the server makes a sentence waits for it. `audio` can be empty only in the last piece.

`voice.gpu.set` takes an `http` or `https` address, such as `http://gpu-box:8000`, or `null` to clear it. The server keeps the address in its settings and never sends audio to it before it is set.

A later slice adds an event that carries partial text from a streaming engine. Text-to-speech uses a pull instead of events: the app plays one piece while it reads the next, which needs no new event kind and keeps memory bounded on both sides.

### whisper.cpp engine (slice 1)

The engine `whisper-cpp` is in the `local` backend. It runs the `whisper-cli` program that the person installed ([Set up voice input](../voice.md)).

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

A later slice adds the setting "read replies aloud", which plays each new reply as it finishes.

### Settings > Voice (slice 2)

Settings has a Voice section with two parts.

- **GPU server**: an address field with **Save** and **Remove**. Saving calls `voice.gpu.set`. The field refuses an address that is not `http` or `https` inline, since the person can fix it there.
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
| 3 | Qwen3-ASR through mlx-audio as the default `local` engine on a Mac, after the model comparison below |
| 4 | "Read replies aloud" |
| 5 | `api` backend (Soniox) with a key and an explicit choice in Settings |
| 6 | Qwen3-TTS on the GPU server, partial-text events from a streaming engine |
| 7 | Setup from Settings > Voice, with a model download the person starts |

## Security & approvals

- Audio stays on the Maru Server machine unless the person chose a remote engine. A remote engine that is not chosen never receives audio or text, and the registry enforces that in one place. A GPU server address is saved only by a paired device through `voice.gpu.set`; a bot cannot set it.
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
