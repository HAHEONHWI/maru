export type SpeechPlayback = {
  play(samples: Float32Array<ArrayBuffer>, rate: number): Promise<void>
  drain(): Promise<void>
  stop(): void
}

export type SpeechOutput = { open(): SpeechPlayback }

export const webSpeechOutput: SpeechOutput = {
  open() {
    const context = new AudioContext()
    const sources = new Set<AudioBufferSourceNode>()
    let next = 0
    let last: Promise<void> = Promise.resolve()
    return {
      play(samples, rate) {
        const buffer = context.createBuffer(1, samples.length, rate)
        buffer.copyToChannel(samples, 0)
        const source = context.createBufferSource()
        source.buffer = buffer
        source.connect(context.destination)
        const at = Math.max(context.currentTime, next)
        next = at + buffer.duration
        const before = last
        last = new Promise((resolve) => {
          source.addEventListener(
            'ended',
            () => {
              sources.delete(source)
              source.disconnect()
              resolve()
            },
            { once: true },
          )
        })
        sources.add(source)
        source.start(at)
        return before
      },
      drain: () => last,
      stop() {
        for (const source of sources) source.stop()
        sources.clear()
        void context.close()
      },
    }
  },
}
