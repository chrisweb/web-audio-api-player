import { describe, test, before, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { MODES, BUILDS, browserNames, launch, openPlayerPage, evaluateInPage, runInPlayerPage, closePages, near } from './helpers/browser.js'

const PLAYING = 'sound_state_playing'
const PAUSED = 'sound_state_paused'
const STOPPED = 'sound_state_stopped'

for (const browserName of browserNames()) {
    for (const build of BUILDS) {
        describe(`${browserName}, ${build}`, () => {
            let browser
            before(async () => { browser = await launch(browserName) })
            afterEach(closePages)
            after(async () => { await browser.close() })

            test('the browser plays audio', async () => {
                const { page, errors } = await openPlayerPage(browser, build)
                const advanced = await evaluateInPage(page, async () => {
                    const context = new AudioContext()
                    await context.resume()
                    // the audio output can need a moment to start (the virtual output device of CI runners)
                    const waitStart = performance.now()
                    while (context.currentTime === 0 && performance.now() - waitStart < 3000) {
                        await sleep(10)
                    }
                    const start = context.currentTime
                    await sleep(500)
                    return context.currentTime - start
                })
                assert.ok(advanced > 0.3, `AudioContext time advanced only ${advanced}s: this machine has no working audio output (CI: see the PulseAudio step)`)
                assert.deepEqual(errors, [])
            })

            for (const mode of MODES) {
                test(`plays a sound [${mode}]`, async () => {
                    const { result: r, errors } = await runInPlayerPage(browser, build, async (mode) => {
                        const { PlayerCore } = await import('/player.js')
                        const p = new PlayerCore({ loadPlayerMode: mode, persistVolume: false })
                        const s = p.addSoundToQueue({ soundAttributes: { source: { url: wavUrl(3), codec: 'wav' } } })
                        await p.play(); await waitPlaying(s); await sleep(500)
                        return snap(s)
                    }, mode)
                    assert.equal(r.state, PLAYING)
                    assert.ok(near(r.t, 0.5) && near(r.real, 0.5), JSON.stringify(r))
                    assert.deepEqual(errors, [])
                })

                if (mode === 'player_mode_ajax') {
                    test(`plays a sound given as arrayBuffer [${mode}]`, async () => {
                        const { result: r, errors } = await runInPlayerPage(browser, build, async (mode) => {
                            const { PlayerCore } = await import('/player.js')
                            const p = new PlayerCore({ loadPlayerMode: mode, persistVolume: false })
                            const s = p.addSoundToQueue({ soundAttributes: { arrayBuffer: makeWav(3) } })
                            await p.play(); await waitPlaying(s); await sleep(500)
                            return snap(s)
                        }, mode)
                        assert.equal(r.state, PLAYING)
                        assert.ok(near(r.t, 0.5) && near(r.real, 0.5), JSON.stringify(r))
                        assert.deepEqual(errors, [])
                    })
                }

                test(`plays again after stop [${mode}]`, async () => {
                    const { result: r, errors } = await runInPlayerPage(browser, build, async (mode) => {
                        const { PlayerCore } = await import('/player.js')
                        const p = new PlayerCore({ loadPlayerMode: mode, persistVolume: false })
                        const s = p.addSoundToQueue({ soundAttributes: { source: { url: wavUrl(3), codec: 'wav' } } })
                        await p.play(); await waitPlaying(s); await sleep(400)
                        await p.stop(); await sleep(100)
                        await p.play(); await waitPlaying(s); await sleep(400)
                        return snap(s)
                    }, mode)
                    assert.equal(r.state, PLAYING)
                    assert.ok(near(r.t, 0.4) && near(r.real, 0.4), JSON.stringify(r))
                    assert.deepEqual(errors, [])
                })

                test(`pause, wait, resume [${mode}]`, async () => {
                    const { result: r, errors } = await runInPlayerPage(browser, build, async (mode) => {
                        const { PlayerCore } = await import('/player.js')
                        const p = new PlayerCore({ loadPlayerMode: mode, persistVolume: false })
                        let resumed = 0
                        const s = p.addSoundToQueue({ soundAttributes: { source: { url: wavUrl(3), codec: 'wav' }, onResumed: () => resumed++ } })
                        p.addSoundToQueue({ soundAttributes: { source: { url: wavUrl(3), codec: 'wav' } } })
                        await p.play(); await waitPlaying(s); await sleep(500)
                        await p.pause(); await sleep(500)
                        const paused = snap(s)
                        await p.play(); await waitPlaying(s); await sleep(300)
                        return { paused, ...snap(s), resumed, isCurrent: p.getCurrentSound().id === s.id }
                    }, mode)
                    assert.equal(r.paused.state, PAUSED)
                    assert.equal(r.state, PLAYING)
                    assert.ok(near(r.t, 0.8) && near(r.real, 0.8), JSON.stringify(r))
                    assert.equal(r.resumed, 1)
                    assert.ok(r.isCurrent)
                    assert.deepEqual(errors, [])
                })

                test(`quick pause then resume keeps the same sound [${mode}]`, async () => {
                    const { result: r, errors } = await runInPlayerPage(browser, build, async (mode) => {
                        const { PlayerCore } = await import('/player.js')
                        const p = new PlayerCore({ loadPlayerMode: mode, persistVolume: false })
                        const ended = []
                        const s1 = p.addSoundToQueue({ soundAttributes: { id: 's1', source: { url: wavUrl(3), codec: 'wav' }, onEnded: (willPlayNext) => ended.push(willPlayNext) } })
                        p.addSoundToQueue({ soundAttributes: { id: 's2', source: { url: wavUrl(3), codec: 'wav' } } })
                        await p.play(); await waitPlaying(s1); await sleep(400)
                        await p.pause()
                        await p.play()
                        await sleep(400)
                        return { ...snap(s1), current: p.getCurrentSound().id, ended }
                    }, mode)
                    assert.equal(r.current, 's1')
                    assert.equal(r.state, PLAYING)
                    assert.ok(near(r.t, 0.8) && near(r.real, 0.8), JSON.stringify(r))
                    assert.deepEqual(r.ended, [])
                    assert.deepEqual(errors, [])
                })

                test(`plays the next sound when a sound ends [${mode}]`, async () => {
                    const { result: r, errors } = await runInPlayerPage(browser, build, async (mode) => {
                        const { PlayerCore } = await import('/player.js')
                        const p = new PlayerCore({ loadPlayerMode: mode, persistVolume: false })
                        const ended = []
                        const s1 = p.addSoundToQueue({ soundAttributes: { id: 's1', source: { url: wavUrl(1), codec: 'wav' }, onEnded: (willPlayNext) => ended.push(willPlayNext) } })
                        const s2 = p.addSoundToQueue({ soundAttributes: { id: 's2', source: { url: wavUrl(3), codec: 'wav' } } })
                        await p.play(); await waitPlaying(s1); await sleep(1000)
                        await waitPlaying(s2); await sleep(300)
                        return { s1: snap(s1), ...snap(s2), current: p.getCurrentSound().id, ended }
                    }, mode)
                    assert.equal(r.current, 's2')
                    assert.equal(r.state, PLAYING)
                    assert.ok(near(r.real, 0.3), JSON.stringify(r))
                    assert.equal(r.s1.state, STOPPED)
                    assert.deepEqual(r.ended, [true])
                    assert.deepEqual(errors, [])
                })

                test(`next() while playing [${mode}]`, async () => {
                    const { result: r, errors } = await runInPlayerPage(browser, build, async (mode) => {
                        const { PlayerCore } = await import('/player.js')
                        const p = new PlayerCore({ loadPlayerMode: mode, persistVolume: false })
                        const s1 = p.addSoundToQueue({ soundAttributes: { id: 's1', source: { url: wavUrl(3), codec: 'wav' } } })
                        const s2 = p.addSoundToQueue({ soundAttributes: { id: 's2', source: { url: wavUrl(3), codec: 'wav' } } })
                        await p.play(); await waitPlaying(s1); await sleep(300)
                        await p.next(); await waitPlaying(s2); await sleep(600)
                        return { s1: snap(s1), ...snap(s2), current: p.getCurrentSound().id }
                    }, mode)
                    assert.equal(r.current, 's2')
                    assert.equal(r.state, PLAYING)
                    assert.ok(near(r.t, 0.6) && near(r.real, 0.6), JSON.stringify(r))
                    assert.equal(r.s1.state, STOPPED)
                    assert.deepEqual(errors, [])
                })

                test(`switching sound while the previous one starts [${mode}]`, async () => {
                    const { result: r, errors } = await runInPlayerPage(browser, build, async (mode) => {
                        const { PlayerCore } = await import('/player.js')
                        const p = new PlayerCore({ loadPlayerMode: mode, persistVolume: false })
                        const s1 = p.addSoundToQueue({ soundAttributes: { id: 's1', source: { url: wavUrl(4), codec: 'wav' } } })
                        const s2 = p.addSoundToQueue({ soundAttributes: { id: 's2', source: { url: wavUrl(4), codec: 'wav' } } })
                        p.play()
                        await sleep(0)
                        await p.next(); await waitPlaying(s2); await sleep(400)
                        return { s1: snap(s1), ...snap(s2), current: p.getCurrentSound().id, starts: window.__starts.length }
                    }, mode)
                    assert.equal(r.current, 's2')
                    assert.equal(r.state, PLAYING)
                    // the sound that was still loading must not start too (two songs at once)
                    assert.equal(r.s1.state, STOPPED)
                    if (mode === 'player_mode_ajax') {
                        assert.equal(r.starts, 1, 'only one AudioBufferSourceNode may have started')
                    }
                    assert.deepEqual(errors, [])
                })

                test(`onEnded fires with playNextOnEnded false [${mode}]`, async () => {
                    const { result: r, errors } = await runInPlayerPage(browser, build, async (mode) => {
                        const { PlayerCore } = await import('/player.js')
                        const p = new PlayerCore({ loadPlayerMode: mode, persistVolume: false, playNextOnEnded: false })
                        const ended = []
                        const s = p.addSoundToQueue({ soundAttributes: { source: { url: wavUrl(1), codec: 'wav' }, onEnded: (willPlayNext) => ended.push(willPlayNext) } })
                        await p.play(); await waitPlaying(s); await sleep(1800)
                        return { ...snap(s), ended }
                    }, mode)
                    assert.deepEqual(r.ended, [false])
                    assert.notEqual(r.state, PLAYING)
                    assert.deepEqual(errors, [])
                })

                test(`play() again after the last sound ended [${mode}]`, async () => {
                    const { result: r, errors } = await runInPlayerPage(browser, build, async (mode) => {
                        const { PlayerCore } = await import('/player.js')
                        const p = new PlayerCore({ loadPlayerMode: mode, persistVolume: false })
                        const s = p.addSoundToQueue({ soundAttributes: { source: { url: wavUrl(1), codec: 'wav' } } })
                        await p.play(); await waitPlaying(s); await sleep(1800)
                        const afterEnd = snap(s)
                        await p.play(); await waitPlaying(s); await sleep(400)
                        return { afterEnd, ...snap(s) }
                    }, mode)
                    assert.notEqual(r.afterEnd.state, PLAYING)
                    assert.equal(r.state, PLAYING)
                    assert.ok(near(r.t, 0.4) && near(r.real, 0.4), JSON.stringify(r))
                    assert.deepEqual(errors, [])
                })

                test(`loopQueue with a single sound loops [${mode}]`, async () => {
                    const { result: r, errors } = await runInPlayerPage(browser, build, async (mode) => {
                        const { PlayerCore } = await import('/player.js')
                        const p = new PlayerCore({ loadPlayerMode: mode, persistVolume: false, loopQueue: true })
                        let started = 0
                        const s = p.addSoundToQueue({ soundAttributes: { source: { url: wavUrl(1), codec: 'wav' }, onStarted: () => started++ } })
                        await p.play(); await waitPlaying(s); await sleep(1500)
                        return { ...snap(s), started }
                    }, mode)
                    assert.equal(r.state, PLAYING)
                    assert.ok(r.started >= 2, JSON.stringify(r))
                    assert.ok(near(r.t, 0.5, 0.4), JSON.stringify(r))
                    assert.deepEqual(errors, [])
                })
            }
        })
    }
}
