import { describe, test, before, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { MODES, BUILDS, browserNames, launch, runInPlayerPage, closePages, near, wavFile } from './helpers/browser.js'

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

            test('an audio element paused and played from outside: the sound follows, the player\'s own pauses and the end count once', async () => {
                const { result: r, errors } = await runInPlayerPage(browser, build, async () => {
                    const { createPlayer } = await import('/player.js')
                    const p = createPlayer({ loadPlayerMode: 'player_mode_audio', persistVolume: false })
                    const calls = []
                    const s = p.addSoundToQueue({ soundAttributes: {
                        source: { url: wavUrl(3), codec: 'wav' },
                        onPaused: () => calls.push('paused'),
                        onResumed: () => calls.push('resumed'),
                        onEnded: () => calls.push('ended'),
                    } })
                    await p.play(); await sleep(200)
                    s.audioElement.pause()
                    await waitFor(() => s.state !== 'sound_state_playing')
                    const paused = s.state
                    await p.play()
                    const before = snap(s).real
                    await sleep(300)
                    const resumed = { state: s.state, moved: snap(s).real - before }
                    s.audioElement.pause()
                    await waitFor(() => s.state !== 'sound_state_playing')
                    await s.audioElement.play()
                    await waitFor(() => s.state === 'sound_state_playing')
                    const playedOutside = s.state
                    const outside = calls.splice(0)
                    // the player's own, quickly
                    await p.pause(); await p.play(); await p.pause(); await p.play(); await sleep(200)
                    const own = calls.splice(0)
                    await p.setPositionInSeconds(2.7)
                    await waitFor(() => s.state === 'sound_state_stopped')
                    await sleep(100)
                    return { paused, resumed, playedOutside, outside, own, end: calls, state: s.state }
                })
                assert.equal(r.paused, PAUSED)
                assert.equal(r.resumed.state, PLAYING)
                assert.ok(near(r.resumed.moved, 0.3, 0.2), JSON.stringify(r))
                assert.equal(r.playedOutside, PLAYING)
                assert.deepEqual(r.outside, ['paused', 'resumed', 'paused', 'resumed'])
                assert.deepEqual(r.own, ['paused', 'resumed', 'paused', 'resumed'])
                assert.deepEqual(r.end, ['ended'])
                assert.equal(r.state, STOPPED)
                assert.deepEqual(errors, [])
            })

            for (const mode of MODES) {
                test(`play() resolves once the sound plays [${mode}]`, async () => {
                    const { result: r, errors } = await runInPlayerPage(browser, build, async (mode) => {
                        const { createPlayer } = await import('/player.js')
                        const p = createPlayer({ loadPlayerMode: mode, persistVolume: false })
                        const s = p.addSoundToQueue({ soundAttributes: { source: { url: wavUrl(3), codec: 'wav' } } })
                        // no waitPlaying(): the promise itself has to wait for playback
                        await p.play()
                        const first = snap(s)
                        await sleep(300)
                        return { first, later: snap(s) }
                    }, mode)
                    assert.equal(r.first.state, PLAYING)
                    assert.ok(near(r.first.real, 0, 0.15), JSON.stringify(r))
                    assert.ok(near(r.later.real - r.first.real, 0.3, 0.15), JSON.stringify(r))
                    assert.deepEqual(errors, [])
                })

                test(`play() waits for an audio output that needs a while to start [${mode}]`, async () => {
                    const { result: r, errors } = await runInPlayerPage(browser, build, async (mode) => {
                        // like Firefox opening a slow audio output: the context starts 1.5s after resume()
                        window.AudioContext = class extends window.AudioContext {
                            ready = false
                            get state() { return this.ready ? super.state : 'suspended' }
                            resume() {
                                return sleep(1500).then(() => { this.ready = true; return super.resume() })
                            }
                        }
                        const { createPlayer } = await import('/player.js')
                        const p = createPlayer({ loadPlayerMode: mode, persistVolume: false })
                        const s = p.addSoundToQueue({ soundAttributes: { source: { url: wavUrl(3), codec: 'wav' } } })
                        const started = performance.now()
                        const outcome = await p.play().then(() => 'resolved', (error) => error.code)
                        return { outcome, waited: performance.now() - started, state: s.state }
                    }, mode)
                    assert.equal(r.outcome, 'resolved', JSON.stringify(r))
                    assert.equal(r.state, PLAYING)
                    assert.ok(r.waited >= 1400, JSON.stringify(r))
                    assert.deepEqual(errors, [])
                })

                test(`play() after the load of its sound got cancelled in the same tick plays [${mode}]`, async () => {
                    const { result: r, errors } = await runInPlayerPage(browser, build, async (mode) => {
                        const { createPlayer } = await import('/player.js')
                        const states = {}
                        const sequences = {
                            stop: (p) => [p.play({ whichSound: 'a' }), p.stop(), p.play({ whichSound: 'a' })],
                            other: (p) => [p.play({ whichSound: 'a' }), p.play({ whichSound: 'b' }), p.play({ whichSound: 'a' })],
                            load: (p) => [p.loadSound('a'), p.stop(), p.play({ whichSound: 'a' })],
                        }
                        for (const [name, run] of Object.entries(sequences)) {
                            const p = createPlayer({ loadPlayerMode: mode, persistVolume: false })
                            const [a, b] = ['a', 'b'].map((id) => p.addSoundToQueue({ soundAttributes: { id, source: { url: wavUrl(3), codec: 'wav' } } }))
                            await Promise.all(run(p))
                            const before = snap(a).real
                            await sleep(300)
                            states[name] = { a: a.state, b: b.state, moved: snap(a).real - before }
                            await p.disconnect()
                        }
                        return states
                    }, mode)
                    for (const [name, { a, b, moved }] of Object.entries(r)) {
                        assert.deepEqual([a, b], [PLAYING, STOPPED], name)
                        assert.ok(near(moved, 0.3, 0.2), JSON.stringify(r))
                    }
                    assert.deepEqual(errors, [])
                })

                test(`a missing file rejects play() with load_failed [${mode}]`, async () => {
                    const { result: r, errors } = await runInPlayerPage(browser, build, async (mode) => {
                        const { createPlayer } = await import('/player.js')
                        const p = createPlayer({ loadPlayerMode: mode, persistVolume: false })
                        const s = p.addSoundToQueue({ soundAttributes: { id: 'missing', source: { url: '/404/missing.wav', codec: 'wav' } } })
                        const outcome = await Promise.race([
                            p.play().then(() => ({ resolved: true }), (error) => ({ name: error.name, code: error.code, soundId: error.soundId })),
                            sleep(5000).then(() => ({ pending: true })),
                        ])
                        return { ...outcome, state: s.state }
                    }, mode)
                    assert.deepEqual(r, { name: 'PlayerError', code: 'load_failed', soundId: 'missing', state: STOPPED })
                    // the browser logs the failed request
                    assert.deepEqual(errors.filter((error) => !/404/.test(error)), [])
                })

                test(`plays a sound [${mode}]`, async () => {
                    const { result: r, errors } = await runInPlayerPage(browser, build, async (mode) => {
                        const { createPlayer } = await import('/player.js')
                        const p = createPlayer({ loadPlayerMode: mode, persistVolume: false })
                        const s = p.addSoundToQueue({ soundAttributes: { source: { url: wavUrl(3), codec: 'wav' } } })
                        await p.play(); await waitPlaying(s); await sleep(500)
                        return snap(s)
                    }, mode)
                    assert.equal(r.state, PLAYING)
                    assert.ok(near(r.t, 0.5) && near(r.real, 0.5), JSON.stringify(r))
                    assert.deepEqual(errors, [])
                })

                if (mode !== 'player_mode_audio') {
                    test(`plays a sound given as arrayBuffer [${mode}]`, async () => {
                        const { result: r, errors } = await runInPlayerPage(browser, build, async (mode) => {
                            const { createPlayer } = await import('/player.js')
                            const p = createPlayer({ loadPlayerMode: mode, persistVolume: false })
                            const s = p.addSoundToQueue({ soundAttributes: { arrayBuffer: makeWav(3) } })
                            await p.play(); await waitPlaying(s); await sleep(500)
                            return snap(s)
                        }, mode)
                        assert.equal(r.state, PLAYING)
                        assert.ok(near(r.t, 0.5) && near(r.real, 0.5), JSON.stringify(r))
                        assert.deepEqual(errors, [])
                    })
                }

                if (mode !== 'player_mode_audio') {
                    test(`the loading progress of a buffer mode reaches 100% [${mode}]`, async () => {
                        const { result: r, errors } = await runInPlayerPage(browser, build, async (mode) => {
                            const { createPlayer } = await import('/player.js')
                            const p = createPlayer({ loadPlayerMode: mode, persistVolume: false })
                            const progress = []
                            const s = p.addSoundToQueue({ soundAttributes: { source: { url: wavUrl(3), codec: 'wav' }, onLoading: (...args) => progress.push(args) } })
                            await p.play()
                            return { last: progress[progress.length - 1], loadingProgress: s.loadingProgress }
                        }, mode)
                        assert.equal(r.last?.[0], 100, JSON.stringify(r))
                        assert.equal(r.last?.[2], r.last?.[1], JSON.stringify(r))
                        assert.equal(r.loadingProgress, 100)
                        assert.deepEqual(errors, [])
                    })
                }

                if (mode !== 'player_mode_audio') {
                    test(`a buffer mode loads over HTTP, the progress counts against Content-Length [${mode}]`, async () => {
                        const { result: r, errors } = await runInPlayerPage(browser, build, async (mode) => {
                            // fetch mode reads the body stream: count the reads to see that it did
                            let reads = 0
                            const read = ReadableStreamDefaultReader.prototype.read
                            ReadableStreamDefaultReader.prototype.read = function (...args) {
                                reads += 1
                                return read.apply(this, args)
                            }
                            const { createPlayer } = await import('/player.js')
                            const p = createPlayer({ loadPlayerMode: mode, persistVolume: false })
                            const progress = []
                            const s = p.addSoundToQueue({ soundAttributes: { source: { url: '/wav/2.wav', codec: 'wav' }, onLoading: (...args) => progress.push(args) } })
                            await p.play()
                            await waitPlaying(s)
                            return { progress, reads, state: s.state }
                        }, mode)
                        const size = wavFile(2).length
                        assert.equal(r.state, PLAYING)
                        assert.deepEqual(r.progress[r.progress.length - 1], [100, size, size], JSON.stringify(r.progress))
                        if (mode === 'player_mode_fetch') {
                            // at least one chunk and the end
                            assert.ok(r.reads >= 2, JSON.stringify(r))
                        }
                        assert.deepEqual(errors, [])
                    })
                }

                test(`stop() then play() without await keeps playing [${mode}]`, async () => {
                    const { result: r, errors } = await runInPlayerPage(browser, build, async (mode) => {
                        const { createPlayer } = await import('/player.js')
                        const p = createPlayer({ loadPlayerMode: mode, persistVolume: false })
                        const s = p.addSoundToQueue({ soundAttributes: { source: { url: wavUrl(3), codec: 'wav' } } })
                        await p.play(); await waitPlaying(s); await sleep(300)
                        // stop() suspends the audio context: a play() right after must not end up suspended
                        void p.stop()
                        await p.play(); await waitPlaying(s); await sleep(400)
                        const context = await p.getAudioContext()
                        return { ...snap(s), contextState: context.state }
                    }, mode)
                    assert.equal(r.state, PLAYING)
                    assert.equal(r.contextState, 'running', JSON.stringify(r))
                    assert.ok(near(r.t, 0.4) && near(r.real, 0.4), JSON.stringify(r))
                    assert.deepEqual(errors, [])
                })

                test(`plays again after stop [${mode}]`, async () => {
                    const { result: r, errors } = await runInPlayerPage(browser, build, async (mode) => {
                        const { createPlayer } = await import('/player.js')
                        const p = createPlayer({ loadPlayerMode: mode, persistVolume: false })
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
                        const { createPlayer } = await import('/player.js')
                        const p = createPlayer({ loadPlayerMode: mode, persistVolume: false })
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
                        const { createPlayer } = await import('/player.js')
                        const p = createPlayer({ loadPlayerMode: mode, persistVolume: false })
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
                        const { createPlayer } = await import('/player.js')
                        const p = createPlayer({ loadPlayerMode: mode, persistVolume: false })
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
                        const { createPlayer } = await import('/player.js')
                        const p = createPlayer({ loadPlayerMode: mode, persistVolume: false })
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
                        const { createPlayer } = await import('/player.js')
                        const p = createPlayer({ loadPlayerMode: mode, persistVolume: false })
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
                    if (mode !== 'player_mode_audio') {
                        assert.equal(r.starts, 1, 'only one AudioBufferSourceNode may have started')
                    }
                    assert.deepEqual(errors, [])
                })

                test(`onEnded fires with playNextOnEnded false [${mode}]`, async () => {
                    const { result: r, errors } = await runInPlayerPage(browser, build, async (mode) => {
                        const { createPlayer } = await import('/player.js')
                        const p = createPlayer({ loadPlayerMode: mode, persistVolume: false, playNextOnEnded: false })
                        const ended = []
                        const s = p.addSoundToQueue({ soundAttributes: { source: { url: wavUrl(1), codec: 'wav' }, onEnded: (willPlayNext) => ended.push(willPlayNext) } })
                        await p.play(); await waitPlaying(s); await sleep(1800)
                        return { ...snap(s), ended }
                    }, mode)
                    assert.deepEqual(r.ended, [false])
                    assert.equal(r.state, STOPPED)
                    assert.deepEqual(errors, [])
                })

                test(`play() again after the last sound ended [${mode}]`, async () => {
                    const { result: r, errors } = await runInPlayerPage(browser, build, async (mode) => {
                        const { createPlayer } = await import('/player.js')
                        const p = createPlayer({ loadPlayerMode: mode, persistVolume: false })
                        const s = p.addSoundToQueue({ soundAttributes: { source: { url: wavUrl(1), codec: 'wav' } } })
                        await p.play(); await waitPlaying(s); await sleep(1800)
                        const afterEnd = snap(s)
                        await p.play(); await waitPlaying(s); await sleep(400)
                        return { afterEnd, ...snap(s) }
                    }, mode)
                    assert.equal(r.afterEnd.state, STOPPED)
                    assert.equal(r.state, PLAYING)
                    assert.ok(near(r.t, 0.4) && near(r.real, 0.4), JSON.stringify(r))
                    assert.deepEqual(errors, [])
                })

                test(`loopQueue with a single sound loops [${mode}]`, async () => {
                    const { result: r, errors } = await runInPlayerPage(browser, build, async (mode) => {
                        const { createPlayer } = await import('/player.js')
                        const p = createPlayer({ loadPlayerMode: mode, persistVolume: false, loopQueue: true })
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
