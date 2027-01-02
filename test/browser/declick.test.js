import { describe, test, before, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { BUILDS, MODES, browserNames, launch, runInPlayerPage, closePages } from './helpers/browser.js'

// a cut in the wave clicks: pause(), a resume, a seek and next() without a fade take the
// declick time, the wave that reaches the speaker has no jump (reported by chris.lu on 6.0.0-beta.6:
// pause and resume clicked in every mode, the resume still did in Firefox with a fade because an
// audio element's first samples reach the graph after its play() resolved)
for (const browserName of browserNames()) {
    describe(`declick in ${browserName}`, () => {
        let browser
        before(async () => { browser = await launch(browserName) })
        after(async () => { await browser?.close() })
        afterEach(closePages)

        for (const build of BUILDS) {
            for (const mode of MODES) {
                test(`pause, resume, a seek and next() make no jump in the wave [${mode}, ${build}]`, async () => {
                    const { result, errors } = await runInPlayerPage(browser, build, async (loadPlayerMode) => {
                        const { createPlayer } = await import('/player.js')
                        const context = new AudioContext()
                        const recording = await recordOutput(context)
                        // (opt in)
                        const p = createPlayer({ audioContext: context, persistVolume: false, loadPlayerMode, declickTime: 25 })
                        const tone = () => ({ url: URL.createObjectURL(new Blob([makeWav(8, 48000)], { type: 'audio/wav' })), codec: 'wav' })
                        const a = p.addSoundToQueue({ soundAttributes: { id: 'a', source: tone() } })
                        const b = p.addSoundToQueue({ soundAttributes: { id: 'b', source: tone() } })
                        await p.play()
                        await waitPlaying(a)
                        await sleep(300)
                        const events = []
                        // (different moments: the wave is somewhere else at each one)
                        for (let round = 0; round < 4; round++) {
                            await sleep(100 + round * 37)
                            events.push({ type: 'pause', time: context.currentTime })
                            await p.pause()
                            await sleep(200)
                            events.push({ type: 'resume', time: context.currentTime })
                            await p.play()
                            await waitPlaying(a)
                        }
                        await sleep(200)
                        events.push({ type: 'seek', time: context.currentTime })
                        await p.setPositionInSeconds(1.2345)
                        await sleep(300)
                        events.push({ type: 'next', time: context.currentTime })
                        await p.next()
                        await waitPlaying(b)
                        await sleep(300)
                        const jumps = await recording.jumps(events.map((event) => event.time))
                        await p.disconnect()
                        await context.close()
                        return events.map((event, index) => `${event.type} ${jumps[index].toFixed(1)}`)
                    // (the recorder is an AudioWorklet)
                    }, mode, { secure: true })
                    // a jump of 10% of the tone's height adds 1
                    const clicks = result.filter((entry) => Number(entry.split(' ')[1]) > 2)
                    assert.deepEqual(clicks, [], `the jumps: ${result.join(', ')}`)
                    assert.deepEqual(errors, [])
                })
            }
        }
    })
}
