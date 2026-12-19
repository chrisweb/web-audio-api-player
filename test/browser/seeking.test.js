import { describe, test, before, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { MODES, BUILDS, browserNames, launch, runInPlayerPage, closePages, near } from './helpers/browser.js'

const PLAYING = 'sound_state_playing'
const PAUSED = 'sound_state_paused'

for (const browserName of browserNames()) {
    for (const build of BUILDS) {
        describe(`${browserName}, ${build}`, () => {
            let browser
            before(async () => { browser = await launch(browserName) })
            afterEach(closePages)
            after(async () => { await browser.close() })

            for (const mode of MODES) {
                test(`seek while playing, with playNextOnEnded false [${mode}]`, async () => {
                    const { result: r, errors } = await runInPlayerPage(browser, build, async (mode) => {
                        const { createPlayer } = await import('/player.js')
                        const p = createPlayer({ loadPlayerMode: mode, persistVolume: false, playNextOnEnded: false })
                        let resumed = 0
                        const s = p.addSoundToQueue({ soundAttributes: { source: { url: wavUrl(4), codec: 'wav' }, onResumed: () => resumed++ } })
                        await p.play(); await waitPlaying(s); await sleep(300)
                        await p.setPositionInSeconds(2); await waitPlaying(s); await sleep(300)
                        return { ...snap(s), resumed }
                    }, mode)
                    assert.equal(r.state, PLAYING)
                    // a seek is not a resume (6.0)
                    assert.equal(r.resumed, 0)
                    assert.ok(near(r.t, 2.3) && near(r.real, 2.3), JSON.stringify(r))
                    assert.deepEqual(errors, [])
                })

                test(`seek after play with playTimeOffset [${mode}]`, async () => {
                    const { result: r, errors } = await runInPlayerPage(browser, build, async (mode) => {
                        const { createPlayer } = await import('/player.js')
                        const p = createPlayer({ loadPlayerMode: mode, persistVolume: false })
                        const s = p.addSoundToQueue({ soundAttributes: { source: { url: wavUrl(4), codec: 'wav' } } })
                        await p.play({ playTimeOffset: 1 }); await waitPlaying(s); await sleep(300)
                        const beforeSeek = snap(s)
                        await p.setPositionInSeconds(2.5); await waitPlaying(s); await sleep(300)
                        return { beforeSeek, ...snap(s) }
                    }, mode)
                    assert.ok(near(r.beforeSeek.t, 1.3), JSON.stringify(r))
                    assert.equal(r.state, PLAYING)
                    assert.ok(near(r.t, 2.8) && near(r.real, 2.8), JSON.stringify(r))
                    assert.deepEqual(errors, [])
                })

                test(`seek while paused, then resume [${mode}]`, async () => {
                    const { result: r, errors } = await runInPlayerPage(browser, build, async (mode) => {
                        const { createPlayer } = await import('/player.js')
                        const p = createPlayer({ loadPlayerMode: mode, persistVolume: false })
                        const s = p.addSoundToQueue({ soundAttributes: { source: { url: wavUrl(4), codec: 'wav' } } })
                        await p.play(); await waitPlaying(s); await sleep(400)
                        await p.pause(); await sleep(200)
                        await p.setPositionInSeconds(2.5)
                        await p.play(); await waitPlaying(s); await sleep(300)
                        return snap(s)
                    }, mode)
                    assert.equal(r.state, PLAYING)
                    assert.ok(near(r.t, 2.8) && near(r.real, 2.8), JSON.stringify(r))
                    assert.deepEqual(errors, [])
                })

                test(`seek before the first play [${mode}]`, async () => {
                    const { result: r, errors } = await runInPlayerPage(browser, build, async (mode) => {
                        const { createPlayer } = await import('/player.js')
                        const p = createPlayer({ loadPlayerMode: mode, persistVolume: false })
                        const s = p.addSoundToQueue({ soundAttributes: { source: { url: wavUrl(4), codec: 'wav' }, duration: 4 } })
                        await p.setPositionInSeconds(2.5)
                        await p.play(); await waitPlaying(s); await sleep(300)
                        return snap(s)
                    }, mode)
                    assert.equal(r.state, PLAYING)
                    assert.ok(near(r.t, 2.8) && near(r.real, 2.8), JSON.stringify(r))
                    assert.deepEqual(errors, [])
                })

                test(`pause while a seek starts playback [${mode}]`, async () => {
                    const { result: r, errors } = await runInPlayerPage(browser, build, async (mode) => {
                        const { createPlayer } = await import('/player.js')
                        const p = createPlayer({ loadPlayerMode: mode, persistVolume: false })
                        const s = p.addSoundToQueue({ soundAttributes: { source: { url: wavUrl(4), codec: 'wav' } } })
                        await p.play(); await waitPlaying(s); await sleep(300)
                        p.setPosition(50)
                        await p.pause(); await sleep(400)
                        const paused = snap(s)
                        // resuming continues at the seek position (50% of 4s)
                        await p.play(); await waitPlaying(s); await sleep(300)
                        return { paused, ...snap(s) }
                    }, mode)
                    assert.equal(r.paused.state, PAUSED)
                    assert.equal(r.state, PLAYING)
                    assert.ok(near(r.t, 2.3) && near(r.real, 2.3), JSON.stringify(r))
                    // in audio mode this was an unhandled AbortError ("the play() request was interrupted by a call to pause()")
                    assert.deepEqual(errors, [])
                })
            }
        })
    }
}
