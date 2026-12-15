import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { MODES, BUILDS, browserNames, launch, openPlayerPage, near } from './helpers/browser.js'

for (const browserName of browserNames()) {
    for (const build of BUILDS) {
        describe(`${browserName}, ${build}`, () => {
            let browser
            before(async () => { browser = await launch(browserName) })
            after(async () => { await browser.close() })

            test('the browser plays audio', async () => {
                const { page, errors } = await openPlayerPage(browser, build)
                const advanced = await page.evaluate(async () => {
                    const context = new AudioContext()
                    await context.resume()
                    const start = context.currentTime
                    await sleep(500)
                    return context.currentTime - start
                })
                assert.ok(advanced > 0.3, `AudioContext time advanced only ${advanced}s: this machine has no working audio output (CI: see the PulseAudio step)`)
                assert.deepEqual(errors, [])
            })

            for (const mode of MODES) {
                test(`plays a sound [${mode}]`, async () => {
                    const { page, errors } = await openPlayerPage(browser, build)
                    const r = await page.evaluate(async (mode) => {
                        const { PlayerCore } = await import('/player.js')
                        const p = new PlayerCore({ loadPlayerMode: mode, persistVolume: false })
                        const s = p.addSoundToQueue({ soundAttributes: { source: { url: wavUrl(3), codec: 'wav' } } })
                        await p.play(); await waitPlaying(s); await sleep(500)
                        return snap(s)
                    }, mode)
                    assert.equal(r.state, 'sound_state_playing')
                    assert.ok(near(r.t, 0.5) && near(r.real, 0.5), JSON.stringify(r))
                    assert.deepEqual(errors, [])
                })
            }
        })
    }
}
