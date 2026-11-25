import { connect as netConnect, type Socket as NetSocket } from 'node:net'
import type { IpcSocket } from './client'

const CONNECT_TIMEOUT_MS = 500

function wrap(socket: NetSocket): IpcSocket {
  return {
    write(data) {
      socket.write(data)
    },
    end() {
      socket.end()
    },
    destroy() {
      socket.destroy()
    },
    on(event, listener) {
      if (event === 'data') socket.on('data', listener)
      else if (event === 'error') socket.on('error', listener)
      else socket.on('close', listener)
    },
  }
}

export function connectIpcSocket(
  ipcPath: string,
  timeoutMs = CONNECT_TIMEOUT_MS,
): Promise<IpcSocket> {
  return new Promise((resolve, reject) => {
    const socket = netConnect(ipcPath)
    let settled = false
    const timer = setTimeout(() => fail(new Error('Discord IPC timed out.')), timeoutMs)
    const fail = (error: Error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      socket.destroy()
      reject(error)
    }
    const onError = (error: Error) => fail(error)
    socket.once('error', onError)
    socket.once('connect', () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      socket.removeListener('error', onError)
      resolve(wrap(socket))
    })
  })
}
