import { PlayerError } from '../errors.ts'
import type { Environment } from '../environment.ts'
import type { CrossOrigin } from '../types.ts'
import type { ProgressCallback } from './types.ts'
import { abortReason } from './abort.ts'

export type Loader = (url: string, signal: AbortSignal, onProgress: ProgressCallback) => Promise<ArrayBuffer>

// loads a whole file with XMLHttpRequest (PLAYER_MODE_AJAX)
export function createXhrLoader(environment: Pick<Environment, 'XMLHttpRequest'>, crossOrigin: CrossOrigin): Loader {
    return (url, signal, onProgress) => new Promise<ArrayBuffer>((resolve, reject) => {
        if (signal.aborted) {
            reject(abortReason(signal))
            return
        }
        const request = new environment.XMLHttpRequest()
        const onAbort = (): void => {
            request.abort()
            reject(abortReason(signal))
        }
        signal.addEventListener('abort', onAbort, { once: true })
        const settle = (): void => signal.removeEventListener('abort', onAbort)
        request.open('GET', url, true)
        request.responseType = 'arraybuffer'
        request.withCredentials = crossOrigin === 'use-credentials'
        request.onload = () => {
            settle()
            // onload also fires for HTTP errors
            if (request.status >= 200 && request.status <= 299) {
                resolve(request.response as ArrayBuffer)
            } else {
                reject(new PlayerError('load_failed', `loading ${url} failed: HTTP ${request.status}`))
            }
        }
        request.onerror = () => {
            settle()
            reject(new PlayerError('load_failed', `loading ${url} failed: network error`))
        }
        request.onprogress = (event) => {
            if (event.lengthComputable) {
                onProgress(Math.round((event.loaded / event.total) * 100), event.total, event.loaded)
            }
        }
        request.send()
    })
}
