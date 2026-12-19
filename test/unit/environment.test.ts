import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AudioContext as MockAudioContext } from 'standardized-audio-context-mock'
import { browserEnvironment } from '../../src/environment.ts'
import { installBrowser } from './helpers/browser.ts'

test('the standard AudioContext', async () => {
    const browser = installBrowser()
    const environment = browserEnvironment(browser.globals)
    assert.deepEqual(environment.support, { audioContext: true, audioElement: true, fetch: true })
    assert.ok(environment.createAudioContext() instanceof MockAudioContext)
    await browser.restore()
})

test('only the prefixed webkitAudioContext (the fallback works)', async () => {
    const browser = installBrowser({ webkitOnly: true })
    const environment = browserEnvironment(browser.globals)
    assert.equal(environment.support.audioContext, true)
    assert.ok(environment.createAudioContext() instanceof MockAudioContext)
    await browser.restore()
})

test('no Web Audio API: not supported', async () => {
    const browser = installBrowser({ withoutWebAudio: true })
    const environment = browserEnvironment(browser.globals)
    assert.equal(environment.support.audioContext, false)
    assert.throws(() => environment.createAudioContext(), { name: 'PlayerError', code: 'not_supported' })
    await browser.restore()
})

test('an audio element without canPlayType: not supported', async () => {
    const browser = installBrowser()
    Object.defineProperty(browser.window.HTMLMediaElement.prototype, 'canPlayType', { value: undefined })
    const environment = browserEnvironment(browser.globals)
    assert.equal(environment.support.audioElement, false)
    assert.equal(environment.canPlayType('audio/mpeg'), '')
    await browser.restore()
})

test('canPlayType asks an audio element', async () => {
    const browser = installBrowser({ canPlayType: (mimeType) => mimeType === 'audio/mpeg; codecs="mp3"' ? 'probably' : '' })
    const environment = browserEnvironment(browser.globals)
    assert.equal(environment.canPlayType('audio/mpeg; codecs="mp3"'), 'probably')
    assert.equal(environment.canPlayType('audio/ogg; codecs="vorbis"'), '')
    await browser.restore()
})

test('storage, document, audio elements, animation frames and XMLHttpRequest come from the browser', async () => {
    const browser = installBrowser()
    const environment = browserEnvironment(browser.globals)
    assert.equal(environment.storage, browser.window.localStorage)
    assert.equal(environment.document, browser.window.document)
    assert.equal(environment.XMLHttpRequest, browser.window.XMLHttpRequest)
    assert.equal(environment.createAudioElement().tagName, 'AUDIO')
    // a frame that runs, and a cancelled frame that never runs
    let ran = false
    let cancelledRan = false
    await new Promise<void>((resolve) => environment.requestAnimationFrame(() => { ran = true; resolve() }))
    const id = environment.requestAnimationFrame(() => { cancelledRan = true })
    environment.cancelAnimationFrame(id)
    await new Promise((resolve) => setTimeout(resolve, 50))
    assert.equal(ran, true)
    assert.equal(cancelledRan, false)
    await browser.restore()
})

test('reportError uses the browser one, else rethrows the error from a timer', async () => {
    const browser = installBrowser()
    const reported: unknown[] = []
    const withReportError = { ...browser.window, document: browser.window.document, reportError: (error: unknown) => reported.push(error) }
    const error = new Error('app bug')
    browserEnvironment(withReportError as unknown as typeof globalThis).reportError(error)
    assert.deepEqual(reported, [error])
    let timer: (() => void) | null = null
    const withoutReportError = { ...browser.window, document: browser.window.document, reportError: undefined, setTimeout: (callback: () => void) => { timer = callback } }
    browserEnvironment(withoutReportError as unknown as typeof globalThis).reportError(error)
    assert.throws(() => (timer as unknown as () => void)(), error)
    await browser.restore()
})

test('a localStorage that throws on access gives no storage', async () => {
    const browser = installBrowser()
    Object.defineProperty(browser.window, 'localStorage', { get: () => { throw new Error('SecurityError') } })
    assert.equal(browserEnvironment(browser.globals).storage, null)
    await browser.restore()
})

test('setTimeout and clearTimeout use the browser timers', async () => {
    const browser = installBrowser()
    const environment = browserEnvironment(browser.globals)
    const fired: string[] = []
    environment.setTimeout(() => fired.push('kept'), 5)
    const cancelled = environment.setTimeout(() => fired.push('cancelled'), 5)
    environment.clearTimeout(cancelled)
    await new Promise((resolve) => setTimeout(resolve, 30))
    assert.deepEqual(fired, ['kept'])
    await browser.restore()
})

test('isAudioAllowed: the autoplay policy (Firefox), else whether a user interaction is in progress, else unknown', async () => {
    const browser = installBrowser()
    const withNavigator = (navigator: unknown) => browserEnvironment({ ...browser.window, document: browser.window.document, navigator } as unknown as typeof globalThis)
    assert.equal(withNavigator({ getAutoplayPolicy: () => 'allowed' }).isAudioAllowed(), true)
    assert.equal(withNavigator({ getAutoplayPolicy: () => 'disallowed', userActivation: { isActive: true } }).isAudioAllowed(), false)
    assert.equal(withNavigator({ getAutoplayPolicy: () => 'allowed-muted', userActivation: { isActive: true } }).isAudioAllowed(), true)
    assert.equal(withNavigator({ userActivation: { isActive: true } }).isAudioAllowed(), true)
    assert.equal(withNavigator({ userActivation: { isActive: false } }).isAudioAllowed(), null)
    assert.equal(withNavigator({}).isAudioAllowed(), null)
    assert.equal(withNavigator(undefined).isAudioAllowed(), null)
    let asked = ''
    withNavigator({ getAutoplayPolicy: (type: string) => { asked = type; return 'allowed' } }).isAudioAllowed()
    assert.equal(asked, 'audiocontext')
    await browser.restore()
})

test('fetch comes from the browser, and support says whether there is one', async () => {
    const browser = installBrowser()
    const calls: unknown[][] = []
    const fetch = (...args: unknown[]) => { calls.push(args); return Promise.resolve(new Response('x')) }
    const withFetch = browserEnvironment({ ...browser.window, document: browser.window.document, fetch } as unknown as typeof globalThis)
    const init: RequestInit = { credentials: 'include' }
    await withFetch.fetch('/a', init)
    assert.deepEqual(calls, [['/a', init]])
    assert.equal(withFetch.support.fetch, true)
    const withoutFetch = browserEnvironment({ ...browser.window, document: browser.window.document, fetch: undefined } as unknown as typeof globalThis)
    assert.equal(withoutFetch.support.fetch, false)
    await browser.restore()
})
