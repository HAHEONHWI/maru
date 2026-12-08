# Set up voice

Voice input turns speech into text in the composer. **Read aloud** on a bot reply speaks the reply, and **Read replies aloud** in **Settings > Voice** reads every new bot reply automatically. It is off until you turn it on.

**Settings > Voice** has two engine choices:

- **Built-in** (the default) runs on the machine that runs Maru Server. Nothing leaves that machine.
- **External** sends audio and reply text to one OpenAI-compatible server that you name.

When External is chosen but unreachable, Maru uses the built-in engine with no error in the chat.

## Install the built-in engine

Open **Settings > Voice** and choose **Install** next to **Built-in engine**. Maru Server downloads about 1 GB into the `voice` folder of its data folder and shows the progress. You can close Settings while it runs. After the install, the engine needs no internet.

The app download does not include these files. Maru Server fetches exact versions and checks each file against a pinned SHA-256 or SHA-512 digest. A file that does not match is deleted, and the install stops with **The install failed** and the file's name. **Retry** fetches only the files that are still missing.

| Part | Source | Folder |
| --- | --- | --- |
| Speech-to-text model: Cohere Transcribe 2 Nano, ONNX int8 | [AugmentedHearing/cohere-transcribe-2.0-nano-onnx](https://huggingface.co/AugmentedHearing/cohere-transcribe-2.0-nano-onnx) at revision `c0ae7fc1` | `voice/cohere-nano` |
| Runtime: onnxruntime-node 1.31.1 | npm registry | `voice/runtime` |
| Text-to-speech program: sherpa-onnx 2.0.3 | [k2-fsa/sherpa-onnx releases](https://github.com/k2-fsa/sherpa-onnx/releases) | `voice/sherpa-onnx` |
| Text-to-speech model: Supertonic 3, int8 | [k2-fsa/sherpa-onnx tts-models](https://github.com/k2-fsa/sherpa-onnx/releases/tag/tts-models) | `voice/supertonic` |

The built-in engine runs on Linux x64 and macOS on Apple silicon. Settings shows **Not available on this system** on other systems. Use External there.

### How it runs

- Speech-to-text runs in its own process under Maru Server, on the CPU with 4 threads. Maru Server starts it on the first utterance and stops it after 5 minutes without one.
- When the process uses more than 2 GB of memory, or stops on its own, Maru Server ends it. The next utterance starts a new one.
- Maru turns the recording's loudest point to -3 dBFS and splits a recording longer than 35 seconds at its quietest moment, so long dictation works.
- Read aloud uses Supertonic 3 through the `sherpa-onnx-offline-tts` program. It speaks Korean, Japanese, English, and 28 more languages. Maru picks Korean for a sentence with Hangul, Japanese for one with kana, and English otherwise.

The Supertonic 3 weights are under the OpenRAIL-M license, which forbids some uses, such as impersonating a real person without consent or spreading false information. Read the license in `voice/supertonic` before you use it.

To use a sherpa-onnx program or a Supertonic model in another place, set `MARU_VOICE_SHERPA_TTS` to the program's full path or `MARU_VOICE_SUPERTONIC_DIR` to the model folder in the environment of Maru Server.

## Use an external server

An external server can be your own GPU server or a hosted API. It must answer the OpenAI audio endpoints:

- `POST /v1/audio/transcriptions` for voice input
- `POST /v1/audio/speech` for read aloud
- `GET /v1/models`, which Maru reads to pick a model whose name suggests speech-to-text or text-to-speech

For example, [vLLM](https://docs.vllm.ai) serves a speech-to-text model this way:

```sh
pip install "vllm[audio]"
vllm serve Qwen/Qwen3-ASR-1.7B --host 0.0.0.0 --port 8000
```

1. Open **Settings > Voice** and choose **External**.
2. Type the server address, for example `http://gpu-box:8000`.
3. If the server needs a key, paste it in **API key (optional)**. Maru seals the key in the server's secret store and sends it as a `Bearer` token only to this address.
4. Choose **Save**.

Settings shows **Reachable**, or **Unreachable, using the built-in engine**. **Check again** asks again. Choose **Built-in** to forget the address and its key.

## Check it

Click the microphone in the composer, speak, and click it again. The text appears in the draft. If the built-in engine is not installed, the notice says so and points to **Settings > Voice**.

## Upgrading from an older Maru

- A GPU server address you saved before becomes the External address.
- Maru no longer supports Soniox. Maru Server deletes a saved Soniox key, and **Settings > Voice** says so once.
- Maru no longer runs mlx-audio, whisper.cpp, or a Qwen3-TTS–specific engine. Uninstall them if nothing else uses them, and remove the old `MARU_VOICE_*` settings for them.
- An app older than Maru Server still shows the GPU server field, which sets the External address. An app newer than Maru Server shows **Update Maru Server** in place of the engine choice.

## Privacy

- The desktop app sends the recording to Maru Server and keeps no copy.
- Maru Server holds your recording in memory for one utterance and never writes it to disk.
- Your recording and reply text go to an external server only after you save its address. No audio leaves your machines otherwise.
- The install downloads files from Hugging Face, the npm registry, and GitHub. It sends them nothing but the requests for those files.
- To read a reply aloud with the built-in engine, Maru Server writes each sentence's speech to a private temporary file while sherpa-onnx runs and deletes it before the app plays it. The app keeps no copy.
