import type { IpcRenderer, IpcRendererEvent } from 'electron'
import {
  WORKERS_CHANNELS,
  type JobsDismissInput,
  type WorkersApi,
  type WorkersDismissInput,
  type WorkersListInput,
  type WorkersReleaseInput,
  type WorkersSnapshot,
  type WorkersSteerInput,
  type WorkersStopInput,
  type WorkersTakeControlInput,
  type WorkersWatchPush,
} from '../shared/jobs'

let nextWatch = 0

/** The renderer's Workers API over IPC. */
export function createWorkersApi(
  ipcRenderer: Pick<IpcRenderer, 'invoke' | 'on' | 'removeListener' | 'send'>,
): WorkersApi {
  return {
    list: (input: WorkersListInput) => ipcRenderer.invoke(WORKERS_CHANNELS.list, input),
    watch: (input: WorkersListInput, callback: (snapshot: WorkersSnapshot) => void) => {
      const watchId = `watch-${String((nextWatch += 1))}`
      const forward = (_event: IpcRendererEvent, push: WorkersWatchPush) => {
        if (push.watchId === watchId) callback(push.snapshot)
      }
      ipcRenderer.on(WORKERS_CHANNELS.watchPush, forward)
      void ipcRenderer.invoke(WORKERS_CHANNELS.watch, { ...input, watchId })
      return () => {
        ipcRenderer.removeListener(WORKERS_CHANNELS.watchPush, forward)
        ipcRenderer.send(WORKERS_CHANNELS.watchStop, watchId)
      }
    },
    dismiss: (input: WorkersDismissInput | JobsDismissInput) =>
      ipcRenderer.invoke(WORKERS_CHANNELS.dismiss, input),
    steer: (input: WorkersSteerInput) => ipcRenderer.invoke(WORKERS_CHANNELS.steer, input),
    stop: (input: WorkersStopInput) => ipcRenderer.invoke(WORKERS_CHANNELS.stop, input),
    takeControl: (input: WorkersTakeControlInput) =>
      ipcRenderer.invoke(WORKERS_CHANNELS.takeControl, input),
    release: (input: WorkersReleaseInput) => ipcRenderer.invoke(WORKERS_CHANNELS.release, input),
    rerun: (input: WorkersStopInput) => ipcRenderer.invoke(WORKERS_CHANNELS.rerun, input),
  }
}
