import { describe, test, before, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { BUILDS, browserNames, launch, runInPlayerPage, closePages } from './helpers/browser.js'

const PLAYING = 'sound_state_playing'
const STOPPED = 'sound_state_stopped'
const AUDIO = 'player_mode_audio'
const AJAX = 'player_mode_ajax'
const FETCH = 'player_mode_fetch'

for (const browserName of browserNames()) {
    for (const build of BUILDS) {
        describe(`${browserName}, ${build}`, () => {
            let browser
            before(async () => { browser = await launch(browserName) })
            afterEach(closePages)
            after(async () => { await browser.close() })

            for (const [modeA, modeB] of [[AUDIO, AJAX], [AJAX, FETCH], [AUDIO, AUDIO]]) {
                test(`a queue channel plays beside the default channel, stopping one leaves the other playing [${modeA} + ${modeB}]`, async () => {
                    const { result: r, errors } = await runInPlayerPage(browser, build, async ([modeA, modeB]) => {
                        // the buffer sources that play (not the one sample of silence of resume())
                        const running = new Set()
                        const start = AudioBufferSourceNode.prototype.start
                        AudioBufferSourceNode.prototype.start = function (...args) {
                            if (this.buffer?.length !== 1) {
                                running.add(this)
                                this.addEventListener('ended', () => running.delete(this))
                            }
                            return start.apply(this, args)
                        }
                        const { createPlayer } = await import('/player.js')
                        const p = createPlayer({ loadPlayerMode: modeA, persistVolume: false })
                        const ambient = p.addQueueChannel({ name: 'ambient', loadPlayerMode: modeB })
                        const song = p.addSoundToQueue({ soundAttributes: { source: { url: wavUrl(4), codec: 'wav' } } })
                        const rain = ambient.addSoundToQueue({ soundAttributes: { source: { url: wavUrl(4), codec: 'wav' } } })
                        const sources = () => running.size + [song, rain].filter((sound) => sound.audioElement !== null && !sound.audioElement.paused).length
                        await p.play()
                        await ambient.play()
                        await waitPlaying(song)
                        await waitPlaying(rain)
                        const before = [snap(song).t, snap(rain).t]
                        await sleep(500)
                        const both = { states: [song.state, rain.state], advanced: [snap(song).t - before[0], snap(rain).t - before[1]], sources: sources(), ownElements: song.audioElement === null || song.audioElement !== rain.audioElement }
                        await ambient.stop()
                        await sleep(200)
                        const stillPlaying = snap(song).t
                        await sleep(400)
                        const one = { states: [song.state, rain.state], advanced: snap(song).t - stillPlaying, sources: sources() }
                        await p.disconnect()
                        return { both, one }
                    }, [modeA, modeB])
                    assert.deepEqual(r.both.states, [PLAYING, PLAYING])
                    for (const advanced of r.both.advanced) {
                        assert.ok(advanced > 0.3, `advanced ${advanced}`)
                    }
                    assert.equal(r.both.sources, 2)
                    assert.equal(r.both.ownElements, true)
                    assert.deepEqual(r.one.states, [PLAYING, STOPPED])
                    assert.ok(r.one.advanced > 0.25, `advanced ${r.one.advanced}`)
                    assert.equal(r.one.sources, 1)
                    assert.deepEqual(errors, [])
                })
            }
        })
    }
}
