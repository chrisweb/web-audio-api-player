import { PlayerError } from '../errors.ts'
import type { Environment } from '../environment.ts'
import type { CrossOrigin } from '../types.ts'
import type { Loader } from './xhr-loader.ts'
import { abortReason, throwIfAborted } from './abort.ts'

// loads a whole file with fetch (PLAYER_MODE_FETCH): the progress comes from reading the body
// stream and counting its bytes against Content-Length, without a body stream or a usable
// length the file arrives in one piece through arrayBuffer(), the progress only at the end
export function createFetchLoader(environment: Pick<Environment, 'fetch'>, crossOrigin: CrossOrigin): Loader {
    const credentials: RequestCredentials = crossOrigin === 'use-credentials' ? 'include' : 'same-origin'
    return async (url, signal, onProgress) => {
        throwIfAborted(signal)
        // an error while the signal is aborted is the abort, any other one a failed load
        const fail = (error: unknown, reason: string): never => {
            throwIfAborted(signal)
            throw new PlayerError('load_failed', `loading ${url} failed: ${reason}`, { cause: error })
        }
        let response: Response
        try {
            response = await environment.fetch(url, { signal, credentials })
        } catch (error) {
            return fail(error, 'network error')
        }
        if (!response.ok) {
            throw new PlayerError('load_failed', `loading ${url} failed: HTTP ${response.status}`)
        }
        const total = Number(response.headers.get('Content-Length'))
        if (response.body === null || !(total > 0)) {
            let whole: ArrayBuffer
            try {
                whole = await response.arrayBuffer()
            } catch (error) {
                return fail(error, 'the connection broke')
            }
            onProgress(100, whole.byteLength, whole.byteLength)
            return whole
        }
        // a loop over read(), not for await: Safari can't iterate streams
        const reader = response.body.getReader()
        // some browsers keep reading a body that already started when the request gets aborted
        const onAbort = (): void => {
            reader.cancel().catch(() => {})
        }
        signal.addEventListener('abort', onAbort)
        const chunks: Uint8Array[] = []
        let loaded = 0
        try {
            for (;;) {
                const { done, value } = await reader.read()
                throwIfAborted(signal)
                if (done) {
                    break
                }
                chunks.push(value)
                loaded += value.byteLength
                // a compressed transfer counts more bytes than Content-Length
                onProgress(Math.min(100, Math.round((loaded / total) * 100)), total, loaded)
            }
        } catch (error) {
            if (signal.aborted) {
                throw abortReason(signal)
            }
            return fail(error, 'the connection broke')
        } finally {
            signal.removeEventListener('abort', onAbort)
        }
        const bytes = new Uint8Array(loaded)
        let offset = 0
        for (const chunk of chunks) {
            bytes.set(chunk, offset)
            offset += chunk.byteLength
        }
        return bytes.buffer
    }
}
