import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createFetchLoader } from '../../../src/modes/fetch-loader.ts'

type Answer = (url: string, init: RequestInit) => Response | Promise<Response>

// a fake fetch that answers with real Response objects and records each call
function fakeFetch(answer: Answer) {
    const calls: { url: string, init: RequestInit }[] = []
    const fetch = async (url: string, init: RequestInit): Promise<Response> => {
        calls.push({ url, init })
        return answer(url, init)
    }
    return { calls, environment: { fetch } }
}

// a body the test feeds chunk by chunk; erroredByAbort: what Chrome and Firefox do when the
// request gets aborted (some browsers keep reading a body that already started)
function controlledBody(signal: AbortSignal | null | undefined, erroredByAbort: boolean) {
    let controller!: ReadableStreamDefaultController<Uint8Array>
    let cancelled = false
    const stream = new ReadableStream<Uint8Array>({
        start: (streamController) => { controller = streamController },
        cancel: () => { cancelled = true },
    })
    if (erroredByAbort) {
        signal?.addEventListener('abort', () => controller.error(signal.reason))
    }
    return {
        stream,
        push: (bytes: number[]) => controller.enqueue(new Uint8Array(bytes)),
        close: () => controller.close(),
        fail: (error: unknown) => controller.error(error),
        get cancelled() { return cancelled },
    }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
const bytesOf = (buffer: ArrayBuffer) => [...new Uint8Array(buffer)]

test('loads the whole body and reports the progress per chunk', async () => {
    let body: ReturnType<typeof controlledBody> | null = null
    const fake = fakeFetch((_url, init) => {
        body = controlledBody(init.signal, true)
        return new Response(body.stream, { headers: { 'Content-Length': '8' } })
    })
    const progress: number[][] = []
    const loading = createFetchLoader(fake.environment, 'anonymous')('/a.wav', new AbortController().signal, (...args) => progress.push(args))
    await settle()
    body!.push([1, 2, 3])
    body!.push([4, 5, 6, 7, 8])
    body!.close()
    assert.deepEqual(bytesOf(await loading), [1, 2, 3, 4, 5, 6, 7, 8])
    assert.deepEqual(progress, [[38, 8, 3], [100, 8, 8]])
    assert.equal(fake.calls[0]?.url, '/a.wav')
    assert.equal(fake.calls[0]?.init.credentials, 'same-origin')
    assert.ok(fake.calls[0]?.init.signal instanceof AbortSignal)
})

test('use-credentials sends cookies', async () => {
    const fake = fakeFetch(() => new Response(new Uint8Array([1])))
    await createFetchLoader(fake.environment, 'use-credentials')('/a.wav', new AbortController().signal, () => {})
    assert.equal(fake.calls[0]?.init.credentials, 'include')
})

test('without a body stream or a usable Content-Length: arrayBuffer(), the progress only at the end', async () => {
    const withoutStream = {
        ok: true,
        status: 200,
        headers: new Headers({ 'Content-Length': '3' }),
        body: null,
        arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
    } as unknown as Response
    const answers: Response[] = [
        withoutStream,
        new Response(new Uint8Array([1, 2, 3])),
        new Response(new Uint8Array([1, 2, 3]), { headers: { 'Content-Length': '0' } }),
        new Response(new Uint8Array([1, 2, 3]), { headers: { 'Content-Length': 'abc' } }),
    ]
    for (const answer of answers) {
        const progress: number[][] = []
        const loaded = await createFetchLoader(fakeFetch(() => answer).environment, 'anonymous')('/a.wav', new AbortController().signal, (...args) => progress.push(args))
        assert.deepEqual(bytesOf(loaded), [1, 2, 3])
        assert.deepEqual(progress, [[100, 3, 3]])
    }
})

test('more bytes than Content-Length keep the percentage at 100 (a compressed transfer)', async () => {
    let body: ReturnType<typeof controlledBody> | null = null
    const fake = fakeFetch((_url, init) => {
        body = controlledBody(init.signal, true)
        return new Response(body.stream, { headers: { 'Content-Length': '4' } })
    })
    const progress: number[][] = []
    const loading = createFetchLoader(fake.environment, 'anonymous')('/a.wav', new AbortController().signal, (...args) => progress.push(args))
    await settle()
    body!.push([1, 2, 3, 4])
    body!.push([5, 6, 7, 8])
    body!.close()
    assert.equal((await loading).byteLength, 8)
    assert.deepEqual(progress, [[100, 4, 4], [100, 4, 8]])
})

test('an HTTP error rejects with load_failed', async () => {
    const fake = fakeFetch(() => new Response('not found', { status: 404 }))
    await assert.rejects(createFetchLoader(fake.environment, 'anonymous')('/a.wav', new AbortController().signal, () => {}), { name: 'PlayerError', code: 'load_failed', message: 'loading /a.wav failed: HTTP 404' })
})

test('a network error rejects with load_failed and keeps the cause', async () => {
    const cause = new TypeError('Failed to fetch')
    const fake = fakeFetch(() => { throw cause })
    await assert.rejects(createFetchLoader(fake.environment, 'anonymous')('/a.wav', new AbortController().signal, () => {}), (error: { name: string, code: string, cause: unknown }) => {
        assert.equal(error.name, 'PlayerError')
        assert.equal(error.code, 'load_failed')
        assert.equal(error.cause, cause)
        return true
    })
})

test('a body that breaks off rejects with load_failed', async () => {
    let body: ReturnType<typeof controlledBody> | null = null
    const fake = fakeFetch((_url, init) => {
        body = controlledBody(init.signal, true)
        return new Response(body.stream, { headers: { 'Content-Length': '8' } })
    })
    const loading = createFetchLoader(fake.environment, 'anonymous')('/a.wav', new AbortController().signal, () => {})
    await settle()
    body!.push([1, 2, 3])
    body!.fail(new TypeError('network error'))
    await assert.rejects(loading, { name: 'PlayerError', code: 'load_failed' })
})

test('aborting before the request, during it and while reading rejects with the AbortError', async () => {
    // before: fetch never gets called
    const before = new AbortController()
    before.abort()
    const unused = fakeFetch(() => new Response(new Uint8Array([1])))
    await assert.rejects(createFetchLoader(unused.environment, 'anonymous')('/a.wav', before.signal, () => {}), { name: 'AbortError' })
    assert.equal(unused.calls.length, 0)

    // during the request: fetch rejects with the signal's reason
    const during = new AbortController()
    const pending = fakeFetch((_url, init) => new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(init.signal?.reason))
    }))
    const requesting = createFetchLoader(pending.environment, 'anonymous')('/a.wav', during.signal, () => {})
    await settle()
    during.abort()
    await assert.rejects(requesting, { name: 'AbortError' })

    // while reading, the browser errors the body or keeps it going: the reader gets cancelled
    for (const erroredByAbort of [true, false]) {
        const reading = new AbortController()
        let body: ReturnType<typeof controlledBody> | null = null
        const fake = fakeFetch((_url, init) => {
            body = controlledBody(init.signal, erroredByAbort)
            return new Response(body.stream, { headers: { 'Content-Length': '8' } })
        })
        const progress: number[][] = []
        const loading = createFetchLoader(fake.environment, 'anonymous')('/a.wav', reading.signal, (...args) => progress.push(args))
        await settle()
        body!.push([1, 2, 3])
        await settle()
        reading.abort()
        await assert.rejects(loading, { name: 'AbortError' })
        assert.deepEqual(progress, [[38, 8, 3]])
        if (!erroredByAbort) {
            assert.equal(body!.cancelled, true)
        }
    }
})

test('without a body stream: a broken body rejects with load_failed, an abort with the AbortError', async () => {
    const breaking = (signal: AbortSignal | null | undefined) => ({
        ok: true,
        status: 200,
        headers: new Headers(),
        body: null,
        arrayBuffer: () => new Promise<ArrayBuffer>((_resolve, reject) => {
            signal?.addEventListener('abort', () => reject(signal.reason))
            setTimeout(() => reject(new TypeError('network error')), 20)
        }),
    }) as unknown as Response
    const broken = fakeFetch((_url, init) => breaking(init.signal))
    await assert.rejects(createFetchLoader(broken.environment, 'anonymous')('/a.wav', new AbortController().signal, () => {}), { name: 'PlayerError', code: 'load_failed' })
    const aborting = new AbortController()
    const loading = createFetchLoader(fakeFetch((_url, init) => breaking(init.signal)).environment, 'anonymous')('/a.wav', aborting.signal, () => {})
    await settle()
    aborting.abort()
    await assert.rejects(loading, { name: 'AbortError' })
})
