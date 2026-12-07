# Set up voice input

Voice input turns speech into text in the composer. The speech engine runs on the machine that runs Maru Server. Audio stays on that machine.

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

## Privacy

- The desktop app sends the recording to Maru Server and keeps no copy.
- Maru Server holds the audio in memory for one utterance and never writes it to disk.
- No audio goes to any other service.
