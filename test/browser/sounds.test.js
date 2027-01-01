import { describe, test, before, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { BUILDS, browserNames, launch, runInPlayerPage, closePages } from './helpers/browser.js'

const PLAYING = 'sound_state_playing'
const AJAX = 'player_mode_ajax'
const FETCH = 'player_mode_fetch'

// runs in the page before the player: the buffer sources that play
function watchSources() {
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
}

for (const browserName of browserNames()) {
    for (const build of BUILDS) {
        describe(`${browserName}, ${build}`, () => {
            let browser
            before(async () => { browser = await launch(browserName) })
            afterEach(closePages)
            after(async () => { await browser.close() })

            for (const mode of [AJAX, FETCH]) {
                test(`a sounds channel plays the same sound twice at the same time, maxPlays stops the oldest, stop() stops all [${mode}]`, async () => {
                    const { result: r, errors } = await runInPlayerPage(browser, build, async ([mode, watch]) => {
                        new Function(`(${watch})()`)()
                        const { createPlayer } = await import('/player.js')
                        const p = createPlayer({ persistVolume: false })
                        const effects = p.addSoundsChannel({ name: 'effects', loadPlayerMode: mode })
                        const step = effects.addSound({ id: 'step', source: { url: wavUrl(2), codec: 'wav' }, maxPlays: 2 })
                        await effects.loadSound(step)
                        const first = effects.play(step)
                        // (starting the audio output can take a while)
                        await waitFor(() => window.__running.size === 1)
                        const second = effects.play('step')
                        await waitFor(() => window.__running.size === 2)
                        const two = { running: window.__running.size, playing: step.playing, isPlaying: effects.isPlaying() }
                        const third = effects.play(step)
                        await sleep(200)
                        const limited = { running: window.__running.size, ended: [first.ended, second.ended, third.ended] }
                        effects.stop()
                        await sleep(100)
                        const stopped = { running: window.__running.size, ended: [first.ended, second.ended, third.ended], isPlaying: effects.isPlaying() }
                        await p.disconnect()
                        return { two, limited, stopped }
                    }, [mode, watchSources.toString()])
                    assert.deepEqual(r.two, { running: 2, playing: 2, isPlaying: true })
                    assert.deepEqual(r.limited, { running: 2, ended: [true, false, false] })
                    assert.deepEqual(r.stopped, { running: 0, ended: [true, true, true], isPlaying: false })
                    assert.deepEqual(errors, [])
                })

                test(`an effect plays over the music of the default channel, the music plays on after it [${mode}]`, async () => {
                    const { result: r, errors } = await runInPlayerPage(browser, build, async ([mode, watch]) => {
                        new Function(`(${watch})()`)()
                        const { createPlayer } = await import('/player.js')
                        const p = createPlayer({ persistVolume: false })
                        const song = p.addSoundToQueue({ soundAttributes: { source: { url: wavUrl(6), codec: 'wav' } } })
                        const effects = p.addSoundsChannel({ name: 'effects', loadPlayerMode: mode })
                        const ended = []
                        effects.addSound({ id: 'bell', source: { url: wavUrl(0.5), codec: 'wav' } })
                        await p.play()
                        await waitPlaying(song)
                        const bell = effects.play('bell', { onEnded: () => ended.push('bell') })
                        await sleep(200)
                        const together = { song: song.state, songPlays: !song.audioElement.paused, effects: window.__running.size }
                        await sleep(700)
                        const before = snap(song)
                        await sleep(300)
                        const afterBell = { song: song.state, bellEnded: bell.ended, ended, effects: window.__running.size, advanced: snap(song).t - before.t, real: snap(song).real - before.real }
                        await p.disconnect()
                        return { together, afterBell }
                    }, [mode, watchSources.toString()])
                    assert.deepEqual(r.together, { song: PLAYING, songPlays: true, effects: 1 })
                    assert.equal(r.afterBell.song, PLAYING)
                    assert.equal(r.afterBell.bellEnded, true)
                    assert.deepEqual(r.afterBell.ended, ['bell'])
                    assert.equal(r.afterBell.effects, 0)
                    assert.ok(r.afterBell.advanced > 0.2, `advanced ${r.afterBell.advanced}`)
                    assert.ok(r.afterBell.real > 0.2, `real ${r.afterBell.real}`)
                    assert.deepEqual(errors, [])
                })
            }
        })
    }
}
