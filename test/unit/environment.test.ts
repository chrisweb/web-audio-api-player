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

test('setAudioSessionType leaves a type alone that the app set for something else (a recording: WebKit refuses the microphone with any other type)', async () => {
    const browser = installBrowser()
    const audioSession = { type: 'auto' }
    const environment = browserEnvironment({ ...browser.window, document: browser.window.document, navigator: { audioSession } } as unknown as typeof globalThis)
    for (const type of ['play-and-record', 'transient', 'transient-solo']) {
        audioSession.type = type
        // (the page has an audio session: no silent element)
        assert.equal(environment.setAudioSessionType('playback'), true)
        assert.equal(audioSession.type, type)
    }
    // the recording is over: the player's types again
    for (const type of ['auto', 'ambient']) {
        audioSession.type = type
        environment.setAudioSessionType('playback')
        assert.equal(audioSession.type, 'playback')
    }
    await browser.restore()
})

test('setAudioSessionType sets the audio session of the page where Safari has one (16.4), isAppleMobile finds iPhones and iPads', async () => {
    const browser = installBrowser()
    const withNavigator = (navigator: unknown) => browserEnvironment({ ...browser.window, document: browser.window.document, navigator } as unknown as typeof globalThis)
    let changes = 0
    let type = 'auto'
    const audioSession = {
        get type() { return type },
        set type(value: string) {
            changes++
            type = value
        },
    }
    const environment = withNavigator({ audioSession })
    assert.equal(environment.setAudioSessionType('playback'), true)
    assert.equal(audioSession.type, 'playback')
    // setting the same type again leaves the session alone
    assert.equal(environment.setAudioSessionType('playback'), true)
    assert.equal(changes, 1)
    assert.equal(withNavigator({}).setAudioSessionType('ambient'), false)
    assert.equal(withNavigator(undefined).setAudioSessionType('ambient'), false)
    const iPhone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 15_8 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.6 Mobile/15E148 Safari/604.1'
    const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15'
    const android = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36'
    assert.equal(withNavigator({ userAgent: iPhone, maxTouchPoints: 5 }).isAppleMobile, true)
    // iPads say they are a Mac, but have a touch screen
    assert.equal(withNavigator({ userAgent: mac, maxTouchPoints: 5 }).isAppleMobile, true)
    assert.equal(withNavigator({ userAgent: mac, maxTouchPoints: 0 }).isAppleMobile, false)
    // Safari before 13 has no maxTouchPoints
    assert.equal(withNavigator({ userAgent: mac }).isAppleMobile, false)
    assert.equal(withNavigator({ userAgent: android, maxTouchPoints: 5 }).isAppleMobile, false)
    assert.equal(withNavigator(undefined).isAppleMobile, false)
    await browser.restore()
})
