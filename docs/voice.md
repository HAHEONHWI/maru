# Set up voice

Voice input turns speech into text in the composer. **Read aloud** on a bot reply speaks the reply. The engines run on the machine that runs Maru Server, or on a GPU server you name. Audio stays on your machines.

Maru uses [whisper.cpp](https://github.com/ggml-org/whisper.cpp) and does not ship it. Install the program and one model on the Maru Server machine.

## Install whisper.cpp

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

## Download a model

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

If something is missing, the notice names it: the `whisper-cli` program or the model.

## Use a GPU server

A GPU server transcribes faster and can run larger models. Maru talks to the OpenAI-compatible server that [vLLM](https://docs.vllm.ai) starts. Qwen3-ASR is the planned model:

```sh
pip install "vllm[audio]"
vllm serve Qwen/Qwen3-ASR-1.7B --host 0.0.0.0 --port 8000
```

Qwen3-ASR support on `/v1/audio/transcriptions` needed a nightly vLLM build at the time of writing. Check the vLLM release notes. Any speech-to-text model that vLLM serves on that route works, such as `openai/whisper-large-v3-turbo`.

Then open **Settings > Voice** in Maru, type the server's address (for example `http://gpu-box:8000`), and choose **Save**.

- Maru sends audio to the GPU server only after you save its address. **Remove** takes the choice back.
- When the GPU server is off or unreachable, voice input uses whisper.cpp on the Maru Server machine with no error in the chat.
- Maru sends no key. Keep a GPU server on another network behind your own VPN or proxy.

## Set up replies read aloud

Read aloud uses [Supertonic 3](https://huggingface.co/Supertone/supertonic-3) through the command-line program of [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx). Maru does not ship either. Install both on the Maru Server machine.

1. Download a sherpa-onnx release for your system from <https://github.com/k2-fsa/sherpa-onnx/releases>, such as `sherpa-onnx-v2.0.3-linux-x64-shared.tar.bz2`. Unpack it and put `bin/sherpa-onnx-offline-tts` on the `PATH`, or set `MARU_VOICE_SHERPA_TTS` to its full path.
2. Download the Supertonic 3 model and unpack it into the `voice/supertonic` folder of the Maru Server data folder:

   ```sh
   curl -LO https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/sherpa-onnx-supertonic-3-tts-int8-2026-05-11.tar.bz2
   tar xf sherpa-onnx-supertonic-3-tts-int8-2026-05-11.tar.bz2
   mv sherpa-onnx-supertonic-3-tts-int8-2026-05-11 <data folder>/voice/supertonic
   ```

   To keep the model in another place, set `MARU_VOICE_SUPERTONIC_DIR` to its folder.

3. Open **Settings > Voice** and choose **Check again**. Supertonic shows **Ready**.

Supertonic 3 speaks Korean, Japanese, English, and 28 more languages. Maru picks Korean for a sentence with Hangul, Japanese for one with kana, and English otherwise. On one core of a desktop processor it made about 3 seconds of speech per second, model loading included.

The Supertonic 3 weights are under the OpenRAIL-M license, which forbids some uses, such as impersonating a real person without consent or spreading false information. Read the license in the model folder before you use it.

## Privacy

- The desktop app sends the recording to Maru Server and keeps no copy.
- Maru Server holds the audio in memory for one utterance and never writes it to disk.
- Your recording goes to a GPU server only after you saved its address in Settings > Voice. No audio goes to any other service.
- To read a reply aloud, Maru Server writes each sentence's speech to a private temporary file while sherpa-onnx runs and deletes it before the app plays it. The app keeps no copy.
