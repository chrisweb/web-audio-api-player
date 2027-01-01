import { describe, test, before, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { BUILDS, browserNames, launch, runInPlayerPage, closePages } from './helpers/browser.js'

const PLAYING = 'sound_state_playing'
const STOPPED = 'sound_state_stopped'
const AUDIO = 'player_mode_audio'
const AJAX = 'player_mode_ajax'
const FETCH = 'player_mode_fetch'

// runs in the page before the player: the buffer sources that play, the curves that get scheduled
function watchAudio() {
    window.__running = new Set()
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...args) {
        // not the one sample of silence of resume()
        if (this.buffer?.length !== 1) {
            window.__running.add(this)
            this.addEventListener('ended', () => window.__running.delete(this))
        }
        return start.apply(this, args)
    }
    // a fade: a setValueAtTime, then linear ramps on the same param
    window.__curves = []
    const open = new Map()
    const setValueAtTime = AudioParam.prototype.setValueAtTime
    AudioParam.prototype.setValueAtTime = function (value, time) {
        open.set(this, { param: this, from: value, to: value, start: time, end: time, ramped: false })
        return setValueAtTime.call(this, value, time)
    }
    const linearRampToValueAtTime = AudioParam.prototype.linearRampToValueAtTime
    AudioParam.prototype.linearRampToValueAtTime = function (value, time) {
        const entry = open.get(this)
        if (entry !== undefined) {
            entry.to = value
            entry.end = time
            if (!entry.ramped) {
                entry.ramped = true
                window.__curves.push(entry)
            }
        }
        return linearRampToValueAtTime.call(this, value, time)
    }
}

for (const browserName of browserNames()) {
    for (const build of BUILDS) {
        describe(`${browserName}, ${build}`, () => {
            let browser
            before(async () => { browser = await launch(browserName) })
            afterEach(closePages)
            after(async () => { await browser.close() })

            for (const mode of [AUDIO, AJAX, FETCH]) {
                test(`a crossfade plays both sounds with equal power gains, then stops the old one [${mode}]`, async () => {
                    const { result: r, errors } = await runInPlayerPage(browser, build, async ([mode, watch]) => {
                        new Function(`(${watch})()`)()
                        const { createPlayer } = await import('/player.js')
                        // (the curves of the crossfade only, without the short fade of every start)
                        const p = createPlayer({ loadPlayerMode: mode, persistVolume: false, declickTime: 0 })
                        const a = p.addSoundToQueue({ soundAttributes: { id: 'a', source: { url: wavUrl(6), codec: 'wav' } } })
                        const b = p.addSoundToQueue({ soundAttributes: { id: 'b', source: { url: wavUrl(6), codec: 'wav' } } })
                        await p.loadSound('b')
                        await p.play()
                        await waitPlaying(a)
                        await p.play({ whichSound: 'b', fade: 1000 })
                        await sleep(500)
                        const middle = {
                            states: [a.state, b.state],
                            running: window.__running.size + [a, b].filter((sound) => sound.audioElement !== null && !sound.audioElement.paused).length,
                            curves: window.__curves.map(({ from, to, start, end }) => [from, to, end - start].map((value) => Math.round(value * 100) / 100 + 0)),
                            gains: window.__curves.map(({ param }) => param.value),
                        }
                        await sleep(800)
                        const after = { states: [a.state, b.state], running: window.__running.size + [a, b].filter((sound) => sound.audioElement !== null && !sound.audioElement.paused).length }
                        await p.disconnect()
                        return { middle, after }
                    }, [mode, watchAudio.toString()])
                    assert.deepEqual(r.middle.states, [PLAYING, PLAYING])
                    assert.equal(r.middle.running, 2)
                    // b fades in, a fades out, over the whole second
                    assert.deepEqual(r.middle.curves.sort(), [[0, 1, 1], [1, 0, 1]])
                    // halfway on an equal power curve: sin(45°) each
                    for (const gain of r.middle.gains) {
                        assert.ok(Math.abs(gain - Math.SQRT1_2) < 0.15, `gain ${gain}`)
                    }
                    assert.deepEqual(r.after.states, [STOPPED, PLAYING])
                    assert.equal(r.after.running, 1)
                    assert.deepEqual(errors, [])
                })

                test(`going back halfway through a crossfade keeps the first sound playing from where it is [${mode}]`, async () => {
                    const { result: r, errors } = await runInPlayerPage(browser, build, async ([mode, watch]) => {
                        new Function(`(${watch})()`)()
                        const { createPlayer } = await import('/player.js')
                        // (the curves of the crossfade only, without the short fade of every start)
                        const p = createPlayer({ loadPlayerMode: mode, persistVolume: false, declickTime: 0 })
                        const a = p.addSoundToQueue({ soundAttributes: { id: 'a', source: { url: wavUrl(6), codec: 'wav' } } })
                        const b = p.addSoundToQueue({ soundAttributes: { id: 'b', source: { url: wavUrl(6), codec: 'wav' } } })
                        await p.loadSound('b')
                        await p.play()
                        await waitPlaying(a)
                        await p.play({ whichSound: 'b', fade: 1000 })
                        await sleep(500)
                        const before = snap(a)
                        await p.play({ whichSound: 'a', fade: 1000 })
                        await sleep(800)
                        const result = { states: [a.state, b.state], running: window.__running.size + [a, b].filter((sound) => sound.audioElement !== null && !sound.audioElement.paused).length, before, after: snap(a), back: window.__curves.slice(2).map(({ from, to, start, end }) => [from, to, end - start].map((value) => Math.round(value * 100) / 100 + 0)) }
                        await p.disconnect()
                        return result
                    }, [mode, watchAudio.toString()])
                    assert.deepEqual(r.states, [PLAYING, STOPPED])
                    assert.equal(r.running, 1)
                    // no restart: a moved on by the 0.8 s
                    assert.ok(r.after.t > r.before.t + 0.6, `${r.before.t} → ${r.after.t}`)
                    assert.ok(Math.abs(r.after.real - r.after.t) < 0.3, `real ${r.after.real}, reported ${r.after.t}`)
                    // both turned around from the same point of the equal power curves, about
                    // halfway (0.7 each; in audio mode both start once the new element is audible,
                    // some 50 ms later in Firefox), and take the same time back, about half
                    const out = r.back.find(([, to]) => to === 0)
                    const back = r.back.find(([, to]) => to === 1)
                    assert.equal(r.back.length, 2, JSON.stringify(r.back))
                    assert.ok(Math.abs(out[0] ** 2 + back[0] ** 2 - 1) < 0.1, JSON.stringify(r.back))
                    assert.ok(out[0] > 0.5 && out[0] < 0.85, JSON.stringify(r.back))
                    assert.ok(Math.abs(out[2] - back[2]) < 0.05 && out[2] > 0.35 && out[2] < 0.6, JSON.stringify(r.back))
                    assert.deepEqual(errors, [])
                })
            }

            for (const mode of [AUDIO, AJAX, FETCH]) {
                test(`the old sound plays on while the new sound of a crossfade still loads [${mode}]`, async () => {
                    const { result: r, errors } = await runInPlayerPage(browser, build, async ([mode, watch]) => {
                        new Function(`(${watch})()`)()
                        const { createPlayer } = await import('/player.js')
                        const p = createPlayer({ loadPlayerMode: mode, persistVolume: false })
                        const a = p.addSoundToQueue({ soundAttributes: { id: 'a', source: { url: wavUrl(6), codec: 'wav' } } })
                        // long enough to take a moment to load and decode
                        const b = p.addSoundToQueue({ soundAttributes: { id: 'b', source: { url: wavUrl(40), codec: 'wav' } } })
                        await p.play()
                        await waitPlaying(a)
                        const sounding = () => window.__running.size + [a, b].filter((sound) => sound.audioElement !== null && !sound.audioElement.paused).length
                        const playing = p.play({ whichSound: 'b', fade: 1000 })
                        await sleep(0)
                        const loading = { a: a.state, b: b.state, sounding: sounding() }
                        await playing
                        await sleep(1300)
                        const after = { a: a.state, b: b.state, sounding: sounding() }
                        await p.disconnect()
                        return { loading, after }
                    }, [mode, watchAudio.toString()])
                    assert.equal(r.loading.a, PLAYING)
                    assert.ok(r.loading.sounding >= 1, `sounding ${r.loading.sounding}`)
                    assert.deepEqual(r.after, { a: STOPPED, b: PLAYING, sounding: 1 })
                    assert.deepEqual(errors, [])
                })
            }

            test(`audio mode: a Content-Security-Policy without data: (media-src 'self' blob:) stays quiet while a playlist plays and moves on [${AUDIO}]`, async () => {
                const { result: r, errors } = await runInPlayerPage(browser, build, async () => {
                    const { createPlayer } = await import('/player.js')
                    const p = createPlayer({ persistVolume: false })
                    const a = p.addSoundToQueue({ soundAttributes: { id: 'a', source: { url: wavUrl(3), codec: 'wav' } } })
                    const b = p.addSoundToQueue({ soundAttributes: { id: 'b', source: { url: wavUrl(3), codec: 'wav' } } })
                    await p.play()
                    await waitPlaying(a)
                    await p.next()
                    await waitPlaying(b)
                    await sleep(200)
                    const result = { states: [a.state, b.state], oneElement: a.audioElement === null || a.audioElement === b.audioElement }
                    await p.disconnect()
                    return result
                }, undefined, { csp: "media-src 'self' blob:" })
                assert.deepEqual(r.states, [STOPPED, PLAYING])
                assert.equal(r.oneElement, true)
                assert.deepEqual(errors, [])
            })

            test(`audio mode: loadSound() of another sound while one plays lets it play on, the other one plays right away then [${AUDIO}]`, async () => {
                const { result: r, errors } = await runInPlayerPage(browser, build, async () => {
                    const { createPlayer } = await import('/player.js')
                    const p = createPlayer({ persistVolume: false })
                    const a = p.addSoundToQueue({ soundAttributes: { id: 'a', source: { url: wavUrl(6), codec: 'wav' } } })
                    const b = p.addSoundToQueue({ soundAttributes: { id: 'b', source: { url: wavUrl(6), codec: 'wav' } } })
                    await p.play()
                    await waitPlaying(a)
                    await p.loadSound('b')
                    const before = snap(a)
                    await sleep(400)
                    const whileLoaded = { state: a.state, advanced: snap(a).t - before.t, paused: a.audioElement.paused, ownElements: a.audioElement !== b.audioElement }
                    await p.play({ whichSound: 'b' })
                    const result = { whileLoaded, states: [a.state, b.state] }
                    await p.disconnect()
                    return result
                })
                assert.equal(r.whileLoaded.state, PLAYING)
                assert.ok(r.whileLoaded.advanced > 0.25, `advanced ${r.whileLoaded.advanced}`)
                assert.equal(r.whileLoaded.paused, false)
                assert.equal(r.whileLoaded.ownElements, true)
                assert.deepEqual(r.states, [STOPPED, PLAYING])
                assert.deepEqual(errors, [])
            })
        })
    }
}
