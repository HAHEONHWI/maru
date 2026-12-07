# Set up voice

Voice input turns speech into text in the composer. **Read aloud** on a bot reply speaks the reply, and **Read replies aloud** in **Settings > Voice** reads every new bot reply automatically. Engines run on the machine that runs Maru Server, on a GPU server you name, or through an optional Soniox API key you explicitly enable. By default, audio stays on your machines.

Maru picks the first ready engine in order: `gpu-server`, then `local` (Maru Server), then `api`. When an engine fails or is unreachable, Maru falls back to the next ready engine with no error in the chat.

## Install local speech-to-text on macOS (Qwen3-ASR via mlx-audio)

On Apple silicon Macs, Maru tries **Qwen3-ASR** through [mlx-audio](https://github.com/Blaizzy/mlx-audio) before whisper.cpp.

1. Install `mlx-audio` so `mlx_audio.stt.generate` is on your `PATH`, or set `MARU_VOICE_MLX_AUDIO_CLI` to its full path:

   ```sh
   uv tool install mlx-audio
   ```

2. Download a Qwen3-ASR model into `<data folder>/voice/qwen3-asr/` (so `config.json` is inside that folder), or point `MARU_VOICE_MLX_AUDIO_MODEL` at a local folder or HuggingFace repo ID such as `mlx-community/Qwen3-ASR-1.7B-8bit`.

Maru runs `mlx_audio.stt.generate` with Korean defaults (`--language korean`, `--temperature 0.0`, `--repetition-penalty 1.0`) and streams WAV audio on standard input without writing recordings to disk.

## Install whisper.cpp

Maru uses [whisper.cpp](https://github.com/ggml-org/whisper.cpp) on Linux and as a local fallback on macOS, and does not ship it. Install the program and one model on the Maru Server machine.

On macOS, install it with Homebrew:

```sh
brew install whisper-cpp
```

On Linux, build it from source and put `whisper-cli` on the `PATH`:

```sh
git clone https://github.com/ggml-org/whisper.cpp
cmake -S whisper.cpp -B whisper.cpp/build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF
cmake --build whisper.cpp/build -j
install -m 755 whisper.cpp/build/bin/whisper-cli ~/.local/bin/whisper-cli
```

If `whisper-cli` is in another folder, set `MARU_VOICE_WHISPER_CLI` to its full path in the environment of Maru Server.

## Download a whisper.cpp model

Put one of these files in the `voice` folder of the Maru Server data folder:

| File | Size | Use |
| --- | --- | --- |
| `ggml-large-v3-turbo.bin` | 1.6 GB | Best accuracy |
| `ggml-large-v3-turbo-q5_0.bin` | 574 MB | Less memory, slightly lower accuracy |

Both files are at <https://huggingface.co/ggerganov/whisper.cpp/tree/main>.

To use a model in another place, set `MARU_VOICE_WHISPER_MODEL` to its full path.

whisper.cpp is fast on Apple silicon and on a supported GPU. On a CPU alone, the large models take longer than the speech lasts. Use a smaller model such as `ggml-small.bin` there, and point `MARU_VOICE_WHISPER_MODEL` at it.

## Check it

Click the microphone in the composer, speak, and click it again. The text appears in the draft.

If something is missing, the notice names it: the engine program or the model.

## Use a GPU server

A GPU server transcribes faster and can serve both Qwen3-ASR (speech-to-text) and Qwen3-TTS (text-to-speech). Maru talks to the OpenAI-compatible HTTP server that [vLLM](https://docs.vllm.ai) starts:

```sh
pip install "vllm[audio]"
vllm serve Qwen/Qwen3-ASR-1.7B --host 0.0.0.0 --port 8000
```

For Qwen3-TTS on the GPU server, serve a Qwen3-TTS model (for example `Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice` via vLLM-Omni) on `/v1/audio/speech`. Set `MARU_VOICE_QWEN_TTS_VOICE` to pick a speaker voice (defaults to `vivian`), or `MARU_VOICE_QWEN_TTS_MODEL` to pin a model ID.

Then open **Settings > Voice** in Maru, type the server's address (for example `http://gpu-box:8000`), and choose **Save**.

- Maru sends audio and reply text to the GPU server only after you save its address. **Remove** takes the choice back.
- When the GPU server is off or unreachable, voice input and read aloud fall back to the local engines on Maru Server (and then to Soniox API if you enabled it) with no error in the chat.
- Maru sends no key. Keep a GPU server on another network behind your own VPN or proxy.

## Set up replies read aloud

Local read aloud uses [Supertonic 3](https://huggingface.co/Supertone/supertonic-3) through the command-line program of [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx). Maru does not ship either. Install both on the Maru Server machine.

1. Download a sherpa-onnx release for your system from <https://github.com/k2-fsa/sherpa-onnx/releases>, such as `sherpa-onnx-v2.0.3-linux-x64-shared.tar.bz2`. Unpack it and put `bin/sherpa-onnx-offline-tts` on the `PATH`, or set `MARU_VOICE_SHERPA_TTS` to its full path.
2. Download the Supertonic 3 model and unpack it into the `voice/supertonic` folder of the Maru Server data folder:

   ```sh
   curl -LO https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/sherpa-onnx-supertonic-3-tts-int8-2026-05-11.tar.bz2
   tar xf sherpa-onnx-supertonic-3-tts-int8-2026-05-11.tar.bz2
   mv sherpa-onnx-supertonic-3-tts-int8-2026-05-11 <data folder>/voice/supertonic
   ```

   To keep the model in another place, set `MARU_VOICE_SUPERTONIC_DIR` to its folder.

3. Open **Settings > Voice** and choose **Check again**. Supertonic 3 shows **Ready**.
4. To have every new bot reply read aloud automatically, turn on **Read replies aloud** in **Settings > Voice**.

Supertonic 3 speaks Korean, Japanese, English, and 28 more languages. Maru picks Korean for a sentence with Hangul, Japanese for one with kana, and English otherwise. On one core of a desktop processor it made about 3 seconds of speech per second, model loading included.

The Supertonic 3 weights are under the OpenRAIL-M license, which forbids some uses, such as impersonating a real person without consent or spreading false information. Read the license in the model folder before you use it.

## Optional: use a Soniox API key

If you want a cloud fallback when your GPU server and local engines are unavailable, Maru supports [Soniox](https://soniox.com) for both speech-to-text and text-to-speech with one API key.

1. Open **Settings > Voice**.
2. Under **Soniox API**, paste your API key and choose **Save**. Maru seals the key in the server's secret store. Saving a key alone does not send any audio or text to Soniox.
3. Turn on **Allow Soniox API** when you are ready for Maru to use Soniox as a fallback.

To stop using Soniox at any time, turn off **Allow Soniox API** or choose **Remove** to delete the stored key.

Optional environment overrides on Maru Server: `MARU_VOICE_SONIOX_STT_URL`, `MARU_VOICE_SONIOX_TTS_URL`, `MARU_VOICE_SONIOX_STT_MODEL`, `MARU_VOICE_SONIOX_TTS_MODEL`, and `MARU_VOICE_SONIOX_TTS_VOICE`.

## Privacy

- The desktop app sends the recording to Maru Server and keeps no copy.
- Maru Server holds your recording in memory for one utterance and never writes it to disk.
- Your recording goes to a GPU server only after you save its address in Settings > Voice, and to Soniox only after you save a key and explicitly turn on **Allow Soniox API**. No audio leaves your machines otherwise.
- To read a reply aloud locally, Maru Server writes each sentence's speech to a private temporary file while sherpa-onnx runs and deletes it before the app plays it. The app keeps no copy.
