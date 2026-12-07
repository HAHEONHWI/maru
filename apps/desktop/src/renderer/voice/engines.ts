const ENGINES: Readonly<Record<string, { name: string; program?: string }>> = {
  'mlx-audio': { name: 'Qwen3-ASR (mlx-audio)', program: 'mlx_audio.stt.generate' },
  'whisper-cpp': { name: 'whisper.cpp', program: 'whisper-cli' },
  vllm: { name: 'vLLM' },
  'qwen3-tts': { name: 'Qwen3-TTS' },
  supertonic: { name: 'Supertonic 3', program: 'sherpa-onnx-offline-tts' },
  soniox: { name: 'Soniox' },
}

export function engineName(engine: string): string {
  return ENGINES[engine]?.name ?? engine
}

export function engineProgram(engine: string): string {
  return ENGINES[engine]?.program ?? engine
}
