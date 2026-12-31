import { describe, test, before, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { MODES, BUILDS, browserNames, launch, runInPlayerPage, closePages } from './helpers/browser.js'

const PLAYING = 'sound_state_playing'
const PAUSED = 'sound_state_paused'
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
        })
    }
}
