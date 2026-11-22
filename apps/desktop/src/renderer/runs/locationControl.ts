const SEGMENTS_MAX = 3
const SEGMENT_LABEL_MAX = 14

export function locationControlKind(labels: readonly string[]): 'segmented' | 'select' {
  return labels.length <= SEGMENTS_MAX && labels.every((label) => label.length <= SEGMENT_LABEL_MAX)
    ? 'segmented'
    : 'select'
}
