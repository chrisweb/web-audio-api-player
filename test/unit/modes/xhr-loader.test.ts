import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createXhrLoader } from '../../../src/modes/xhr-loader.ts'
import { PlayerError } from '../../../src/errors.ts'

// a fake XMLHttpRequest the test answers by hand
class FakeXhr {
    static last: FakeXhr | null = null
    method = ''
    url = ''
    responseType = ''
    withCredentials = false
    status = 0
    response: unknown = null
    aborted = false
    sent = false
    onload: (() => void) | null = null
    onerror: (() => void) | null = null
    onprogress: ((event: { lengthComputable: boolean, loaded: number, total: number }) => void) | null = null
    constructor() { FakeXhr.last = this }
    open(method: string, url: string) { this.method = method; this.url = url }
    send() { this.sent = true }
    abort() { this.aborted = true }
}

const environment = { XMLHttpRequest: FakeXhr as unknown as typeof XMLHttpRequest }
const noProgress = () => {}

test('loads an array buffer and reports the progress', async () => {
    const progress: number[][] = []
    const loading = createXhrLoader(environment, 'anonymous')('/a.wav', new AbortController().signal, (...args) => progress.push(args))
    const xhr = FakeXhr.last as FakeXhr
    assert.equal(xhr.method, 'GET')
    assert.equal(xhr.url, '/a.wav')
    assert.equal(xhr.responseType, 'arraybuffer')
    assert.equal(xhr.withCredentials, false)
    assert.ok(xhr.sent)
    xhr.onprogress?.({ lengthComputable: true, loaded: 25, total: 100 })
    xhr.onprogress?.({ lengthComputable: false, loaded: 30, total: 0 })
    const buffer = new ArrayBuffer(4)
    xhr.status = 200
    xhr.response = buffer
    xhr.onload?.()
    assert.equal(await loading, buffer)
    // the load ends at 100%, also when the last progress event didn't
    assert.deepEqual(progress, [[25, 100, 25], [100, 4, 4]])
})

test('a load without progress events still ends at 100% (Firefox, fast loads)', async () => {
    const progress: number[][] = []
    const loading = createXhrLoader(environment, 'anonymous')('/a.wav', new AbortController().signal, (...args) => progress.push(args))
    const xhr = FakeXhr.last as FakeXhr
    xhr.status = 200
    xhr.response = new ArrayBuffer(8)
    xhr.onload?.()
    await loading
    assert.deepEqual(progress, [[100, 8, 8]])
    // a last progress event at 100% needs no second one
    const complete: number[][] = []
    const loadingComplete = createXhrLoader(environment, 'anonymous')('/b.wav', new AbortController().signal, (...args) => complete.push(args))
    const second = FakeXhr.last as FakeXhr
    second.onprogress?.({ lengthComputable: true, loaded: 8, total: 8 })
    second.status = 200
    second.response = new ArrayBuffer(8)
    second.onload?.()
    await loadingComplete
    assert.deepEqual(complete, [[100, 8, 8]])
})

test('use-credentials sends cookies', () => {
    createXhrLoader(environment, 'use-credentials')('/a.wav', new AbortController().signal, noProgress).catch(() => {})
    assert.equal(FakeXhr.last?.withCredentials, true)
})

test('an HTTP error rejects with load_failed', async () => {
    const loading = createXhrLoader(environment, 'anonymous')('/missing.wav', new AbortController().signal, noProgress)
    const xhr = FakeXhr.last as FakeXhr
    xhr.status = 404
    xhr.onload?.()
    await assert.rejects(loading, (error: unknown) => error instanceof PlayerError && error.code === 'load_failed' && /404/.test(error.message))
})

test('a network error rejects with load_failed', async () => {
    const loading = createXhrLoader(environment, 'anonymous')('/a.wav', new AbortController().signal, noProgress)
    FakeXhr.last?.onerror?.()
    await assert.rejects(loading, { name: 'PlayerError', code: 'load_failed' })
})

test('aborting cancels the request', async () => {
    const controller = new AbortController()
    const loading = createXhrLoader(environment, 'anonymous')('/a.wav', controller.signal, noProgress)
    controller.abort()
    await assert.rejects(loading, { name: 'AbortError' })
    assert.equal(FakeXhr.last?.aborted, true)
    const aborted = new AbortController()
    aborted.abort()
    await assert.rejects(createXhrLoader(environment, 'anonymous')('/a.wav', aborted.signal, noProgress), { name: 'AbortError' })
})
