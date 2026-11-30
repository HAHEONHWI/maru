import { syntaxTree } from '@codemirror/language'
import type { EditorState } from '@codemirror/state'

type Step = {
  readonly startState: EditorState
  readonly state: EditorState
  readonly docChanged: boolean
}

export function reparsed(step: Step): boolean {
  return !step.docChanged && syntaxTree(step.startState) !== syntaxTree(step.state)
}
