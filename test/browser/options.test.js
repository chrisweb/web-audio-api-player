import { describe, test, before, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { MODES, BUILDS, browserNames, launch, runInPlayerPage, closePages } from './helpers/browser.js'

const PLAYING = 'sound_state_playing'
const PAUSED = 'sound_state_paused'
const STOPPED = 'sound_state_stopped'
const AUDIO = 'player_mode_audio'
const UNLOCK_EVENTS = ['keydown', 'mousedown', 'pointerdown', 'pointerup', 'touchend']

for (const browserName of browserNames()) {
    // counting listeners uses the DevTools protocol, which only Chromium has
    const canCountListeners = browserName === 'chromium'

    for (const build of BUILDS) {
        describe(`${browserName}, ${build}`, () => {
            let browser
            before(async () => { browser = await launch(browserName) })
            afterEach(closePages)
            after(async () => { await browser.close() })

            test(`visibilityWatch option pauses when hidden [${AUDIO}]`, async () => {
                const { result: r, errors } = await runInPlayerPage(browser, build, async (mode) => {
                    const { createPlayer } = await import('/player.js')
                    const p = createPlayer({ loadPlayerMode: mode, persistVolume: false, visibilityWatch: true })
                    const s = p.addSoundToQueue({ soundAttributes: { source: { url: wavUrl(3), codec: 'wav' } } })
                    await p.play(); await waitPlaying(s); await sleep(300)
                    hide(true); await sleep(200)
                    return snap(s)
                }, AUDIO)
                assert.equal(r.state, PAUSED)
                assert.deepEqual(errors, [])
            })

            test(`visibility visible again resumes [${AUDIO}]`, async () => {
                const { result: r, errors } = await runInPlayerPage(browser, build, async (mode) => {
                    const { createPlayer } = await import('/player.js')
                    const p = createPlayer({ loadPlayerMode: mode, persistVolume: false, visibilityWatch: true })
                    const s = p.addSoundToQueue({ soundAttributes: { source: { url: wavUrl(3), codec: 'wav' } } })
                    await p.play(); await waitPlaying(s); await sleep(300)
                    hide(true); await sleep(200)
                    const hidden = snap(s)
                    hide(false); await waitPlaying(s)
                    return { hidden, ...snap(s) }
                }, AUDIO)
                assert.equal(r.hidden.state, PAUSED)
                assert.equal(r.state, PLAYING)
                assert.deepEqual(errors, [])
            })

            for (const mode of MODES) {
                test(`the page gets hidden while a sound loads: it plays once the page shows again, a crossfade too [${mode}]`, async () => {
                    const { result: r, errors } = await runInPlayerPage(browser, build, async (mode) => {
                        const { createPlayer } = await import('/player.js')
                        const p = createPlayer({ loadPlayerMode: mode, persistVolume: false, visibilityWatch: true, fade: 200 })
                        const [a, b] = ['a', 'b'].map((id) => p.addSoundToQueue({ soundAttributes: { id, loop: true, source: { url: wavUrl(3), codec: 'wav' } } }))
                        const states = () => [a.state, b.state]
                        const first = p.play()
                        hide(true); await first; await sleep(400)
                        const loading = states()
                        hide(false); await waitPlaying(a)
                        const shown = states()
                        await sleep(300)
                        const second = p.play({ whichSound: 'b' })
                        hide(true); await second; await sleep(400)
                        const crossfade = states()
                        hide(false); await waitPlaying(b); await sleep(300)
                        return { loading, shown, crossfade, after: states() }
                    }, mode)
                    assert.deepEqual(r, {
                        loading: [STOPPED, STOPPED],
                        shown: [PLAYING, STOPPED],
                        crossfade: [STOPPED, STOPPED],
                        after: [STOPPED, PLAYING],
                    })
                    assert.deepEqual(errors, [])
                })
            }

            test(`setVisibilityWatch(false) removes the listener [${AUDIO}]`, async () => {
                const { result: r, errors, countListeners } = await runInPlayerPage(browser, build, async (mode) => {
                    const { createPlayer } = await import('/player.js')
                    const p = createPlayer({ loadPlayerMode: mode, persistVolume: false })
                    p.setVisibilityWatch(true)
                    p.setVisibilityWatch(false)
                    const s = p.addSoundToQueue({ soundAttributes: { source: { url: wavUrl(3), codec: 'wav' } } })
                    await p.play(); await waitPlaying(s); await sleep(300)
                    hide(true); await sleep(200)
                    return snap(s)
                }, AUDIO)
                assert.equal(r.state, PLAYING)
                if (canCountListeners) {
                    assert.deepEqual(await countListeners(['visibilitychange']), { visibilitychange: 0 })
                }
                assert.deepEqual(errors, [])
            })

            test(`setVisibilityWatch(true) twice adds one listener [${AUDIO}]`, { skip: !canCountListeners && 'counting listeners needs Chromium' }, async () => {
                const { errors, countListeners } = await runInPlayerPage(browser, build, async (mode) => {
                    const { createPlayer } = await import('/player.js')
                    window.player = createPlayer({ loadPlayerMode: mode, persistVolume: false })
                    window.player.setVisibilityWatch(true)
                    window.player.setVisibilityWatch(true)
                }, AUDIO)
                assert.deepEqual(await countListeners(['visibilitychange']), { visibilitychange: 1 })
                assert.deepEqual(errors, [])
            })

            test(`a constructor that throws leaves no visibility listener [${AUDIO}]`, { skip: !canCountListeners && 'counting listeners needs Chromium' }, async () => {
                const { result: r, errors, countListeners } = await runInPlayerPage(browser, build, async (mode) => {
                    const { createPlayer } = await import('/player.js')
                    // a browser without the Web Audio API
                    window.AudioContext = undefined
                    window.webkitAudioContext = undefined
                    try {
                        createPlayer({ loadPlayerMode: mode, persistVolume: false, visibilityWatch: true })
                        return { error: null }
                    } catch (error) {
                        return { error: error.code }
                    }
                }, AUDIO)
                assert.equal(r.error, 'not_supported')
                assert.deepEqual(await countListeners(['visibilitychange']), { visibilitychange: 0 })
                assert.deepEqual(errors, [])
            })

            for (const mode of MODES) {
                test(`isSupported() is true in this browser [${mode}]`, async () => {
                    const { result: r, errors } = await runInPlayerPage(browser, build, async (mode) => {
                        const { isSupported } = await import('/player.js')
                        return isSupported(mode)
                    }, mode)
                    assert.equal(r, true)
                    assert.deepEqual(errors, [])
                })

                test(`disconnect() removes the visibility listener [${mode}]`, async () => {
                    const { result: r, errors, countListeners } = await runInPlayerPage(browser, build, async (mode) => {
                        const { createPlayer } = await import('/player.js')
                        const p = createPlayer({ loadPlayerMode: mode, persistVolume: false, visibilityWatch: true })
                        const s = p.addSoundToQueue({ soundAttributes: { source: { url: wavUrl(3), codec: 'wav' } } })
                        await p.play(); await waitPlaying(s); await sleep(300)
                        await p.disconnect()
                        const startsBefore = window.__starts.length
                        hide(true); await sleep(200)
                        hide(false); await sleep(500)
                        return { startsAfterDisconnect: window.__starts.length - startsBefore }
                    }, mode)
                    // a disconnected player must not start playing again when the page becomes visible
                    assert.equal(r.startsAfterDisconnect, 0)
                    if (canCountListeners) {
                        assert.deepEqual(await countListeners(['visibilitychange']), { visibilitychange: 0 })
                    }
                    assert.deepEqual(errors, [])
                })

                test(`unlock listeners are removed after the first interaction [${mode}]`, { skip: !canCountListeners && 'counting listeners needs Chromium' }, async () => {
                    const { page, errors, countListeners } = await runInPlayerPage(browser, build, async (mode) => {
                        const { createPlayer } = await import('/player.js')
                        window.player = createPlayer({ loadPlayerMode: mode, persistVolume: false, unlockAudioOnFirstUserInteraction: true })
                    }, mode)
                    const before = await countListeners(UNLOCK_EVENTS)
                    await page.mouse.click(10, 10)
                    await page.waitForTimeout(400)
                    const after = await countListeners(UNLOCK_EVENTS)
                    assert.deepEqual(before, Object.fromEntries(UNLOCK_EVENTS.map((type) => [type, 1])))
                    assert.deepEqual(after, Object.fromEntries(UNLOCK_EVENTS.map((type) => [type, 0])))
                    assert.deepEqual(errors, [])
                })
            }

            for (const mode of MODES) {
                test(`an injected audioContext keeps running when a sound ends, at stop() and at resetQueue(): the app's own sounds go on [${mode}]`, async () => {
                    const { result: r, errors } = await runInPlayerPage(browser, build, async (mode) => {
                        const context = new AudioContext()
                        // a sound of the app on the same context
                        const tone = context.createOscillator()
                        const silence = context.createGain()
                        silence.gain.value = 0
                        tone.connect(silence).connect(context.destination)
                        tone.start()
                        const { createPlayer } = await import('/player.js')
                        const p = createPlayer({ loadPlayerMode: mode, persistVolume: false, audioContext: context, playNextOnEnded: false })
                        const s = p.addSoundToQueue({ soundAttributes: { source: { url: wavUrl(1), codec: 'wav' } } })
                        await p.play(); await waitPlaying(s); await sleep(1500)
                        const ended = s.state
                        const afterEnd = context.state
                        const before = context.currentTime
                        await sleep(300)
                        const clockRuns = context.currentTime > before
                        await p.play(); await waitPlaying(s); await p.stop(); await sleep(200)
                        const afterStop = context.state
                        await p.play(); await waitPlaying(s); await p.resetQueue(); await sleep(200)
                        const afterReset = context.state
                        await p.disconnect()
                        const afterDisconnect = context.state
                        tone.stop()
                        return { ended, afterEnd, clockRuns, afterStop, afterReset, afterDisconnect }
                    }, mode)
                    assert.equal(r.ended, STOPPED)
                    assert.deepEqual([r.afterEnd, r.afterStop, r.afterReset, r.afterDisconnect], ['running', 'running', 'running', 'running'])
                    assert.equal(r.clockRuns, true)
                    assert.deepEqual(errors, [])
                })
            }

            // Playwright can't run iOS: a page that says it is an iPhone, and Safari's audio session
            for (const mode of MODES) {
                test(`playInSilentMode sets the audio session of the page when a sound plays, false sets it to ambient [${mode}]`, async () => {
                    const { result: r, errors } = await runInPlayerPage(browser, build, async (mode) => {
                        Object.defineProperty(Navigator.prototype, 'audioSession', { configurable: true, value: { type: 'auto' } })
                        const { createPlayer } = await import('/player.js')
                        const types = []
                        for (const playInSilentMode of [true, false]) {
                            const p = createPlayer({ loadPlayerMode: mode, persistVolume: false, playInSilentMode })
                            const before = navigator.audioSession.type
                            const s = p.addSoundToQueue({ soundAttributes: { source: { url: wavUrl(2), codec: 'wav' } } })
                            await p.play(); await waitPlaying(s)
                            types.push([before, navigator.audioSession.type])
                            await p.disconnect()
                        }
                        return types
                    }, mode)
                    assert.deepEqual(r, [['auto', 'playback'], ['playback', 'ambient']])
                    assert.deepEqual(errors, [])
                })
            }

            for (const mode of MODES.filter((mode) => mode !== AUDIO)) {
                test(`playInSilentMode on an iPhone without an audio session (iOS before 16.4): a silent audio element plays in a loop while the sound plays [${mode}]`, async () => {
                    const { result: r, errors } = await runInPlayerPage(browser, build, async (mode) => {
                        Object.defineProperty(Navigator.prototype, 'userAgent', { configurable: true, get: () => 'Mozilla/5.0 (iPhone; CPU iPhone OS 15_8 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.6 Mobile/15E148 Safari/604.1' })
                        const elements = []
                        const play = HTMLMediaElement.prototype.play
                        HTMLMediaElement.prototype.play = function () {
                            if (!elements.includes(this)) {
                                elements.push(this)
                            }
                            return play.call(this)
                        }
                        const { createPlayer } = await import('/player.js')
                        const p = createPlayer({ loadPlayerMode: mode, persistVolume: false })
                        const s = p.addSoundToQueue({ soundAttributes: { source: { url: wavUrl(3), codec: 'wav' } } })
                        await p.play(); await waitPlaying(s); await sleep(400)
                        const silent = elements[0]
                        const playing = { elements: elements.length, src: silent?.src.slice(0, 22), loop: silent?.loop, paused: silent?.paused, duration: silent?.duration, error: silent?.error?.code ?? null }
                        await p.pause()
                        const pausedWithThePlayer = silent?.paused
                        await p.disconnect()
                        return { playing, pausedWithThePlayer }
                    }, mode)
                    assert.equal(r.playing.elements, 1)
                    assert.equal(r.playing.src, 'data:audio/wav;base64,')
                    assert.equal(r.playing.loop, true)
                    // the browser decoded it: a valid WAV
                    assert.equal(r.playing.error, null)
                    assert.ok(Math.abs(r.playing.duration - 0.1) < 0.01, `duration ${r.playing.duration}`)
                    assert.equal(r.playing.paused, false)
                    assert.equal(r.pausedWithThePlayer, true)
                    assert.deepEqual(errors, [])
                })
            }
        })
    }
}
