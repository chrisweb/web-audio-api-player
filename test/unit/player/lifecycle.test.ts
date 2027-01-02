import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { AudioContext as MockAudioContext } from 'standardized-audio-context-mock'
import { createTestPlayer, cleanupPlayers, settle } from '../helpers/player.ts'
import { PlayerError } from '../../../src/errors.ts'
import { createPlayer } from '../../../src/player.ts'
import { createPlayerWithEnvironment, isSupported, isSupportedIn } from '../../../src/player.ts'
import { browserEnvironment } from '../../../src/environment.ts'
import { installBrowser } from '../helpers/browser.ts'
import { countListeners } from '../helpers/listeners.ts'
import {
    SOUND_STATE_PLAYING as PLAYING,
    SOUND_STATE_PAUSED as PAUSED,
    AFTER_LOADING_PLAY,
    VISIBILITY_HIDDEN_ACTION_MUTE,
    VISIBILITY_HIDDEN_ACTION_PAUSE,
    PLAYER_MODE_AJAX,
    PLAYER_MODE_AUDIO,
    PLAYER_MODE_FETCH,
} from '../../../src/constants.ts'
import type { Environment } from '../../../src/environment.ts'

const UNLOCK_EVENTS = ['keydown', 'mousedown', 'pointerdown', 'pointerup', 'touchend']

function hide(document: Document, hidden: boolean, window: { Event: typeof Event }): void {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
    document.dispatchEvent(new window.Event('visibilitychange'))
}


afterEach(cleanupPlayers)

test('an unsupported browser: createPlayer throws and leaves no listener', async () => {
    const browser = installBrowser({ withoutWebAudio: true })
    const document = browser.window.document as unknown as Document
    const listeners = countListeners(document)
    const environment = browserEnvironment(browser.globals)
    assert.throws(() => createPlayerWithEnvironment({ visibilityWatch: true, unlockAudioOnFirstUserInteraction: true }, environment), { name: 'PlayerError', code: 'not_supported' })
    assert.equal(listeners.count('visibilitychange'), 0)
    assert.equal(listeners.count('touchend'), 0)
    await browser.restore()
})

test('audio mode needs audio elements, ajax mode does not, an injected context is enough', async () => {
    const browser = installBrowser()
    const environment = browserEnvironment(browser.globals)
    const withoutElements: Environment = { ...environment, support: { audioContext: true, audioElement: false, fetch: true } }
    assert.throws(() => createPlayerWithEnvironment({ loadPlayerMode: PLAYER_MODE_AUDIO }, withoutElements), { code: 'not_supported' })
    const ajax = createPlayerWithEnvironment({ loadPlayerMode: PLAYER_MODE_AJAX }, withoutElements)
    await ajax.disconnect()
    const withoutWebAudio: Environment = { ...environment, support: { audioContext: false, audioElement: true, fetch: true } }
    const injected = createPlayerWithEnvironment({ audioContext: new MockAudioContext() as unknown as AudioContext }, withoutWebAudio)
    await injected.disconnect()
    await browser.restore()
})

test('fetch mode needs fetch', async () => {
    const browser = installBrowser()
    const environment = browserEnvironment(browser.globals)
    const withoutFetch: Environment = { ...environment, support: { ...environment.support, fetch: false } }
    assert.throws(() => createPlayerWithEnvironment({ loadPlayerMode: PLAYER_MODE_FETCH }, withoutFetch), { name: 'PlayerError', code: 'not_supported' })
    await browser.restore()
})

test('fetch mode loads through fetch and plays the decoded buffer', async () => {
    const browser = installBrowser()
    const requests: { url: string, init: RequestInit }[] = []
    const environment: Environment = {
        ...browserEnvironment(browser.globals),
        fetch: async (url, init) => {
            requests.push({ url, init })
            return new Response(new Uint8Array(8), { headers: { 'Content-Length': '8' } })
        },
    }
    const player = createPlayerWithEnvironment({ loadPlayerMode: PLAYER_MODE_FETCH, persistVolume: false }, environment)
    const loading: number[][] = []
    const sound = player.addSoundToQueue({ soundAttributes: { id: 'a', source: { url: '/a.wav', codec: 'wav' }, onLoading: (...args) => loading.push(args) } })
    await player.play()
    assert.equal(sound.state, 'sound_state_playing')
    assert.equal(requests[0]?.url, '/a.wav')
    assert.equal(requests[0]?.init.credentials, 'same-origin')
    assert.deepEqual(loading, [[100, 8, 8]])
    await player.disconnect()
    await browser.restore()
})

test('createPlayer uses the real browser modes', async () => {
    const browser = installBrowser()
    const previous = Object.getOwnPropertyDescriptors(globalThis)
    for (const name of ['document', 'localStorage', 'AudioContext', 'requestAnimationFrame', 'cancelAnimationFrame', 'XMLHttpRequest']) {
        Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: (browser.window as unknown as Record<string, unknown>)[name] })
    }
    try {
        for (const mode of [PLAYER_MODE_AUDIO, PLAYER_MODE_AJAX, PLAYER_MODE_FETCH] as const) {
            assert.equal(isSupported(mode), true, mode)
            const player = createPlayer({ loadPlayerMode: mode })
            player.addSoundToQueue({ soundAttributes: { id: 'a', source: { url: 'a.mp3' } } })
            assert.equal(player.getQueue().length, 1)
            await player.disconnect()
        }
        await createPlayer().disconnect()
    } finally {
        for (const name of ['document', 'localStorage', 'AudioContext', 'requestAnimationFrame', 'cancelAnimationFrame', 'XMLHttpRequest']) {
            const descriptor = previous[name]
            if (descriptor === undefined) {
                Reflect.deleteProperty(globalThis, name)
            } else {
                Object.defineProperty(globalThis, name, descriptor)
            }
        }
        await browser.restore()
    }
})

test('visibility watch pauses when hidden and plays again when visible', async () => {
    const t = createTestPlayer({ visibilityWatch: true })
    const document = t.browser.window.document as unknown as Document
    const window = t.browser.window as unknown as { Event: typeof Event }
    const a = t.add('a')
    hide(document, true, window)
    hide(document, false, window)
    await t.player.play()
    hide(document, true, window)
    await settle()
    assert.equal(a.state, PAUSED)
    hide(document, false, window)
    await settle()
    assert.equal(a.state, PLAYING)
    assert.equal(t.player.getVisibilityWatch(), true)
    assert.equal(t.player.getVisibilityHiddenAction(), VISIBILITY_HIDDEN_ACTION_PAUSE)
    await t.restore()
})

test('visibility watch can mute instead, and be switched off', async () => {
    const t = createTestPlayer()
    const document = t.browser.window.document as unknown as Document
    const window = t.browser.window as unknown as { Event: typeof Event }
    const listeners = countListeners(document)
    t.player.setVisibilityWatch(true)
    t.player.setVisibilityWatch(true)
    assert.equal(listeners.count('visibilitychange'), 1)
    t.player.setVisibilityHiddenAction(VISIBILITY_HIDDEN_ACTION_MUTE)
    t.add('a')
    await t.player.play()
    hide(document, true, window)
    await settle()
    assert.equal(t.player.isMuted(), true)
    hide(document, false, window)
    await settle()
    assert.equal(t.player.isMuted(), false)
    await t.player.mute()
    hide(document, true, window)
    hide(document, false, window)
    await settle()
    assert.equal(t.player.isMuted(), true)
    t.player.setVisibilityWatch(false)
    t.player.setVisibilityWatch(false)
    assert.equal(listeners.count('visibilitychange'), 0)
    await t.restore()
})

test('the page gets hidden while a sound loads or starts: it waits, and plays once the page shows again', async () => {
    for (const phase of ['load', 'start'] as const) {
        const t = createTestPlayer({ visibilityWatch: true })
        t.control.manualLoads = phase === 'load'
        t.control.manualStarts = phase === 'start'
        const a = t.add('a')
        const playing = t.player.play()
        await settle()
        t.hide(true)
        t.control.finishLoad('a')
        t.control.finishStart('a')
        await playing
        await settle()
        assert.equal(a.state, 'sound_state_stopped', phase)
        t.control.manualStarts = false
        t.hide(false)
        await settle()
        assert.equal(a.state, PLAYING, phase)
        await t.restore()
    }
})

test('the page gets hidden while the next sound of a crossfade loads: both are silent, then only the new one plays, with its fade', async () => {
    const t = createTestPlayer({ visibilityWatch: true })
    const a = t.add('a')
    const b = t.add('b')
    await t.player.play()
    t.control.manualLoads = true
    const playing = t.player.play({ whichSound: 'b', fade: 80 })
    await settle()
    t.hide(true)
    t.control.finishLoad('b')
    await playing
    await settle()
    assert.deepEqual([a.state, b.state], ['sound_state_stopped', 'sound_state_stopped'])
    t.hide(false)
    await settle()
    assert.deepEqual([a.state, b.state], ['sound_state_stopped', PLAYING])
    // (it starts at gain 0 and ramps up)
    assert.ok((await t.automationOf('b')).some(([method]) => method === 'linearRampToValueAtTime'))
    await t.restore()
})

test('the page gets hidden while a sound loads: a stop() or a resetQueue() of the app meanwhile wins', async () => {
    for (const action of ['stop', 'resetQueue'] as const) {
        const t = createTestPlayer({ visibilityWatch: true })
        t.control.manualLoads = true
        t.add('a')
        const playing = t.player.play()
        await settle()
        t.hide(true)
        await t.player[action]()
        await playing
        t.control.manualLoads = false
        const b = t.add('b')
        t.hide(false)
        await settle()
        assert.equal(b.state, 'sound_state_stopped', action)
        assert.equal(t.control.calls.some((call) => call.startsWith('start')), false, action)
        await t.restore()
    }
})

test('a play() that waited for the page to show again and that the browser refuses reaches onError', async () => {
    const errors: PlayerError[] = []
    const t = createTestPlayer({ visibilityWatch: true, onError: (error) => errors.push(error) })
    t.control.manualLoads = true
    t.add('a')
    const playing = t.player.play()
    await settle()
    t.hide(true)
    t.control.finishLoad('a')
    await playing
    t.control.nextStartError = new PlayerError('play_not_allowed', 'locked')
    t.hide(false)
    await settle()
    assert.deepEqual(errors.map((error) => error.code), ['play_not_allowed'])
    await t.restore()
})

test('loadSound() with AFTER_LOADING_PLAY, the page gets hidden while it loads: it plays once the page shows again', async () => {
    const t = createTestPlayer({ visibilityWatch: true })
    const a = t.add('a')
    const b = t.add('b')
    await t.player.play()
    t.control.manualLoads = true
    const loading = t.player.loadSound('b', AFTER_LOADING_PLAY)
    await settle()
    t.hide(true)
    t.control.finishLoad('b')
    await loading
    await settle()
    assert.deepEqual([a.state, b.state], [PAUSED, 'sound_state_stopped'])
    t.hide(false)
    await settle()
    assert.deepEqual([a.state, b.state], ['sound_state_stopped', PLAYING])
    // asked for while the page is hidden: the app wins, it plays
    t.hide(true)
    await settle()
    t.add('c')
    t.control.manualLoads = false
    await t.player.loadSound('c', AFTER_LOADING_PLAY)
    assert.equal(t.player.getCurrentSound()?.id, 'c')
    assert.equal(t.player.getCurrentSound()?.state, PLAYING)
    await t.restore()
})

test('the page gets hidden while a playing sound seeks: it pauses at the seek target', async () => {
    const t = createTestPlayer({ visibilityWatch: true })
    t.control.lazySeek = true
    const a = t.add('a')
    await t.player.play()
    const seeking = t.player.setPositionInSeconds(6)
    t.hide(true)
    await seeking
    assert.equal(a.state, PAUSED)
    t.hide(false)
    await settle()
    assert.equal(a.state, PLAYING)
    assert.ok(t.control.calls.includes('start a 6'))
    await t.restore()
})

test('stop() then play() with a declick: the page getting hidden, or a pause(), before the play went on', async () => {
    for (const action of ['hide', 'pause'] as const) {
        const t = createTestPlayer({ visibilityWatch: true, declickTime: 25 })
        const a = t.add('a')
        t.add('b')
        await t.player.play()
        const stopping = t.player.stop()
        const playing = t.player.play({ whichSound: 'b' })
        // (the declick is short: right away)
        if (action === 'hide') {
            t.hide(true)
        } else {
            await t.player.pause()
        }
        await Promise.all([stopping, playing])
        await new Promise((resolve) => { setTimeout(resolve, 150) })
        assert.notEqual(a.state, PLAYING, action)
        assert.equal(t.control.calls.some((call) => call.startsWith('start b')), false, action)
        t.hide(false)
        await new Promise((resolve) => { setTimeout(resolve, 150) })
        assert.equal(t.control.calls.some((call) => call.startsWith('start b')), action === 'hide', action)
        await t.restore()
    }
})

test('stop() then play() with a declick, then resetQueue(): the play doesn\'t start a sound of the new queue', async () => {
    const t = createTestPlayer({ declickTime: 25 })
    t.add('a')
    await t.player.play()
    const stopping = t.player.stop()
    const playing = t.player.play()
    await t.player.resetQueue()
    assert.equal(await playing, null)
    await stopping
    const b = t.add('b')
    await settle()
    assert.equal(b.state, 'sound_state_stopped')
    await t.restore()
})

test('the lock screen plays a sound the hidden page paused, then pauses it: it stays paused when the page shows again', async () => {
    const t = createTestPlayer({ visibilityWatch: true })
    const a = t.add('a')
    await t.player.play()
    t.hide(true)
    await settle()
    t.control.outside('a', true)
    assert.equal(a.state, PLAYING)
    t.control.outside('a', false)
    t.hide(false)
    await settle()
    assert.equal(a.state, PAUSED)
    await t.restore()
})

test('a failed play after the page became visible again reaches onError', async () => {
    const errors: unknown[] = []
    const t = createTestPlayer({ visibilityWatch: true, onError: (error) => errors.push(error) })
    const document = t.browser.window.document as unknown as Document
    const window = t.browser.window as unknown as { Event: typeof Event }
    t.add('a')
    await t.player.play()
    hide(document, true, window)
    await settle()
    t.control.nextStartError = new Error('device gone')
    hide(document, false, window)
    await settle()
    assert.equal(errors.length, 1)
    await t.restore()
})

test('unlock on the first user interaction, and manuallyUnlockAudio', async () => {
    const t = createTestPlayer({ unlockAudioOnFirstUserInteraction: true })
    const document = t.browser.window.document as unknown as Document
    document.dispatchEvent(new t.browser.window.Event('touchend') as unknown as Event)
    await settle()
    assert.equal(t.control.unlocks, 1)
    await t.player.manuallyUnlockAudio()
    assert.equal(t.control.unlocks, 2)
    await t.restore()
})

test('getAudioContext returns an injected context', async () => {
    const injected = new MockAudioContext() as unknown as AudioContext
    const t = createTestPlayer({ audioContext: injected })
    assert.equal(await t.player.getAudioContext(), injected)
    await t.restore()
    assert.notEqual(injected.state, 'closed')
})

test('disconnect: no listener left, every later call fails with disconnected', async () => {
    const t = createTestPlayer({ visibilityWatch: true, unlockAudioOnFirstUserInteraction: true })
    const document = t.browser.window.document as unknown as Document
    const listeners = countListeners(document)
    t.player.setVisibilityWatch(false)
    t.player.setVisibilityWatch(true)
    const a = t.add('a')
    await t.player.play()
    await t.player.disconnect()
    assert.equal(listeners.count('visibilitychange'), 0)
    assert.equal(t.control.calls[t.control.calls.length - 1], 'dispose')
    assert.notEqual(a.state, PLAYING)
    const disconnected = { name: 'PlayerError', code: 'disconnected' }
    for (const call of [
        () => t.player.play(), () => t.player.pause(), () => t.player.stop(), () => t.player.next(), () => t.player.previous(),
        () => t.player.first(), () => t.player.last(), () => t.player.setPosition(1), () => t.player.setPositionInSeconds(1),
        () => t.player.loadSound('a'), () => t.player.resetQueue(), () => t.player.setVolume(1), () => t.player.mute(),
        () => t.player.unMute(), () => t.player.getAudioContext(), () => t.player.manuallyUnlockAudio(),
    ]) {
        await assert.rejects(call(), disconnected)
    }
    // a second disconnect() does nothing (React StrictMode runs cleanups twice)
    await t.player.disconnect()
    assert.equal(t.control.calls.filter((call) => call === 'dispose').length, 1)
    assert.throws(() => t.player.addSoundToQueue({ soundAttributes: {} }), disconnected)
    assert.throws(() => t.player.addSoundsToQueue([]), disconnected)
    assert.throws(() => t.player.setVisibilityWatch(true), disconnected)
    for (const type of UNLOCK_EVENTS) {
        assert.equal(listeners.count(type), 0, type)
    }
    await t.browser.restore()
})

test('play() rejects with play_not_allowed while the browser keeps audio locked, plays once a user gesture unlocked it', async () => {
    let locked = true
    const t = createTestPlayer({}, {}, (environment) => ({
        ...environment,
        createAudioContext: () => {
            const context = environment.createAudioContext()
            const resume = context.resume.bind(context)
            // like Chrome and Firefox without a user gesture: resume() stays pending until there is one
            context.resume = () => locked ? new Promise(() => {}) : resume()
            return context
        },
        // the player's wait for resume() passes right away
        setTimeout: (callback) => { callback(); return 0 },
    }))
    const sound = t.add('a')
    await assert.rejects(t.player.play(), { name: 'PlayerError', code: 'play_not_allowed' })
    assert.equal(sound.state, 'sound_state_stopped')
    assert.equal(t.control.calls.some((call) => call.startsWith('start')), false)
    // the context exists all along, for an app that builds its own nodes
    assert.equal((await t.player.getAudioContext()).state, 'suspended')
    locked = false
    await t.player.play()
    assert.equal(sound.state, 'sound_state_playing')
    await t.restore()
})

test('visibility: what the app does while the page is hidden wins over the automatic resume', async () => {
    const t = createTestPlayer({ visibilityWatch: true })
    const document = t.browser.window.document as unknown as Document
    const window = t.browser.window as unknown as { Event: typeof Event }
    const a = t.add('a')
    await t.player.play()
    hide(document, true, window)
    await settle()
    assert.equal(a.state, PAUSED)
    // a sleep timer stops the music while the screen is off
    await t.player.stop()
    hide(document, false, window)
    await settle()
    assert.equal(a.state, 'sound_state_stopped')
    // muted by the visibility watch, the app mutes too: stays muted
    t.player.setVisibilityHiddenAction(VISIBILITY_HIDDEN_ACTION_MUTE)
    hide(document, true, window)
    await settle()
    await t.player.mute()
    hide(document, false, window)
    await settle()
    assert.equal(t.player.isMuted(), true)
    await t.restore()
})

test('visibility: changing the hidden action while the page is hidden still undoes the first one', async () => {
    const t = createTestPlayer({ visibilityWatch: true, visibilityHiddenAction: VISIBILITY_HIDDEN_ACTION_MUTE })
    const document = t.browser.window.document as unknown as Document
    const window = t.browser.window as unknown as { Event: typeof Event }
    t.add('a')
    await t.player.play()
    hide(document, true, window)
    await settle()
    assert.equal(t.player.isMuted(), true)
    t.player.setVisibilityHiddenAction(VISIBILITY_HIDDEN_ACTION_PAUSE)
    hide(document, false, window)
    await settle()
    assert.equal(t.player.isMuted(), false)
    await t.restore()
})

test('isSupported() answers what createPlayer() would: false where it throws not_supported', async () => {
    const browser = installBrowser()
    const environment = browserEnvironment(browser.globals)
    const modes = [PLAYER_MODE_AUDIO, PLAYER_MODE_AJAX, PLAYER_MODE_FETCH] as const
    const answers = (support: Environment['support']) => modes.map((mode) => isSupportedIn({ ...environment, support }, mode))
    assert.deepEqual(answers({ audioContext: true, audioElement: true, fetch: true }), [true, true, true])
    assert.deepEqual(answers({ audioContext: false, audioElement: true, fetch: true }), [false, false, false])
    assert.deepEqual(answers({ audioContext: true, audioElement: false, fetch: true }), [false, true, true])
    assert.deepEqual(answers({ audioContext: true, audioElement: true, fetch: false }), [true, true, false])
    for (const support of [{ audioContext: true, audioElement: false, fetch: true }, { audioContext: true, audioElement: true, fetch: false }]) {
        for (const mode of modes) {
            const supported = isSupportedIn({ ...environment, support }, mode)
            if (supported) {
                await createPlayerWithEnvironment({ loadPlayerMode: mode }, { ...environment, support }).disconnect()
            } else {
                assert.throws(() => createPlayerWithEnvironment({ loadPlayerMode: mode }, { ...environment, support }), { code: 'not_supported' })
            }
        }
    }
    // the default mode is audio mode
    assert.equal(isSupportedIn({ ...environment, support: { audioContext: true, audioElement: false, fetch: true } }), false)
    await browser.restore()
})

test('isSupported() without a browser (server side rendering) is false, it does not throw', () => {
    // node has no document
    assert.equal(typeof (globalThis as { document?: unknown }).document, 'undefined')
    assert.equal(isSupported(), false)
    assert.equal(isSupported(PLAYER_MODE_FETCH), false)
})

test('an injected context keeps running when a sound ends, at stop() and at resetQueue(): the app may play its own sounds on it', async () => {
    const injected = new MockAudioContext() as unknown as AudioContext
    const t = createTestPlayer({ audioContext: injected, playNextOnEnded: false })
    t.add('a')
    await t.player.play()
    assert.equal(injected.state, 'running')
    t.control.end('a')
    await settle()
    assert.equal(injected.state, 'running')
    await t.player.play()
    await t.player.stop()
    assert.equal(injected.state, 'running')
    await t.player.play()
    await t.player.resetQueue()
    assert.equal(injected.state, 'running')
    await t.restore()
    assert.equal(injected.state, 'running')
})
