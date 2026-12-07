const ENGINES: Readonly<Record<string, { name: string; program?: string }>> = {
  'whisper-cpp': { name: 'whisper.cpp', program: 'whisper-cli' },
  vllm: { name: 'vLLM' },
  supertonic: { name: 'Supertonic 3', program: 'sherpa-onnx-offline-tts' },
}

export function engineName(engine: string): string {
  return ENGINES[engine]?.name ?? engine
}

export function engineProgram(engine: string): string {
  return ENGINES[engine]?.program ?? engine
}
