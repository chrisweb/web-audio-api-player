import { describe, test, before, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { MODES, BUILDS, browserNames, launch, runOnPageLoad, closePages } from './helpers/browser.js'

// chromium with the autoplay policy of its desktop version: without a user gesture audio is
// not allowed (the other test files launch it with --autoplay-policy=no-user-gesture-required)
if (browserNames().includes('chromium')) {
    for (const build of BUILDS) {
        describe(`chromium without autoplay, ${build}`, () => {
            let browser
            before(async () => { browser = await launch('chromium', { autoplay: false }) })
            afterEach(closePages)
            after(async () => { await browser.close() })

            for (const mode of MODES) {
                test(`play() before any user gesture rejects with play_not_allowed [${mode}]`, async () => {
                    // runOnPageLoad: page.evaluate() would count as a user interaction
                    const { result: r, errors } = await runOnPageLoad(browser, build, async (mode) => {
                        const { createPlayer } = await import('/player.js')
                        const p = createPlayer({ loadPlayerMode: mode, persistVolume: false })
                        const s = p.addSoundToQueue({ soundAttributes: { id: 'a', source: { url: wavUrl(3), codec: 'wav' } } })
                        const outcome = await Promise.race([
                            p.play().then(() => ({ resolved: true }), (error) => ({ name: error.name, code: error.code, soundId: error.soundId })),
                            sleep(5000).then(() => ({ pending: true })),
                        ])
                        return { ...outcome, state: s.state, userActivation: navigator.userActivation.hasBeenActive }
                    }, mode)
                    assert.equal(r.userActivation, false)
                    assert.equal(r.code, 'play_not_allowed', JSON.stringify(r))
                    assert.equal(r.name, 'PlayerError')
                    assert.notEqual(r.state, 'sound_state_playing')
                    assert.deepEqual(errors, [])
                })
            }
        })
    }
}
