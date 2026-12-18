import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { launch } from '../browser/helpers/browser.js'
import { startExampleServer } from './helpers/server.js'

// drives the UI of the simple player example (examples/simple-player) like a user would,
// the steps share one page and run in order
describe('simple player example', () => {
    let server
    let browser

    before(async () => {
        server = await startExampleServer()
        browser = await launch('chromium')
    })

    after(async () => {
        try {
            await browser?.close()
        } finally {
            await server?.stop()
        }
    })

    for (const mode of ['audio', 'ajax']) {
        describe(`${mode} mode`, () => {
            let context
            let page
            let switchError = null
            const problems = []
            const musicResponses = []

            // state visible in the UI, plus the shared audio element in audio mode
            const ui = () => page.evaluate(() => {
                const element = document.getElementById('web-audio-api-player')
                const parseTime = (text) => {
                    const [minutes, seconds] = (text || '').split(':').map(Number)
                    return minutes * 60 + seconds
                }
                return {
                    context: document.getElementById('js-buttons-box').dataset.playerContext,
                    playTime: parseTime(document.getElementById('js-play-time').textContent),
                    duration: document.getElementById('js-duration-time').textContent,
                    progress: Number(document.getElementById('js-player-playing-progress').value),
                    loading: Number(document.getElementById('js-player-loading-progress').value),
                    track: document.getElementById('js-song-details').textContent.trim().slice(0, 40),
                    volume: document.getElementById('js-volume-number').textContent,
                    element: element ? { paused: element.paused, t: Math.round(element.currentTime * 10) / 10 } : null,
                }
            })
            const click = (id) => page.click(`#${id}`)
            const waitUntil = async (condition, timeout = 15000) => {
                const start = Date.now()
                let state
                while (Date.now() - start < timeout) {
                    state = await ui()
                    if (condition(state)) {
                        return state
                    }
                    await page.waitForTimeout(100)
                }
                return state
            }
            const seekTo = (percent) => page.evaluate((value) => {
                const range = document.getElementById('js-player-playing-progress')
                range.value = String(value)
                range.dispatchEvent(new Event('input', { bubbles: true }))
            }, percent)

            before(async () => {
                context = await browser.newContext()
                page = await context.newPage()
                page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
                page.on('console', (message) => {
                    if (message.type() === 'error' || message.type() === 'warning') {
                        problems.push(`console.${message.type()}: ${message.text()} ${message.location().url}`)
                    }
                })
                page.on('response', (response) => {
                    if (response.status() >= 400) {
                        problems.push(`http ${response.status()}: ${response.url()}`)
                    }
                    if (response.url().includes('/music/')) {
                        musicResponses.push(`${response.status()} ${decodeURIComponent(response.url().split('/music/')[1])}`)
                    }
                })
                if (mode === 'ajax') {
                    // the example is written for audio mode, switch it without touching the repository
                    await page.route(`${server.url}/client/bootstrap.js`, async (route) => {
                        const response = await route.fetch()
                        const body = await response.text()
                        const switched = body.replace('loadPlayerMode: PlayerCore.PLAYER_MODE_AUDIO', 'loadPlayerMode: PlayerCore.PLAYER_MODE_AJAX')
                        if (switched === body) {
                            switchError = 'could not switch the example to ajax mode: "loadPlayerMode: PlayerCore.PLAYER_MODE_AUDIO" not found in client/bootstrap.js'
                        }
                        await route.fulfill({ response, body: switched })
                    })
                }
                await page.goto(`${server.url}/`)
                await page.waitForTimeout(500)
            })

            after(async () => {
                await context?.close()
            })

            let pausedAt

            test('page loads, volume shows the default 80', async () => {
                assert.equal(switchError, null)
                const state = await ui()
                assert.equal(state.volume, '80', JSON.stringify(state))
            })

            test('play: song 1 plays, play time advances', async () => {
                await click('js-play-pause-button')
                const playing = (s) => s.context === 'on' && s.playTime >= 2 && s.track.includes('My World')
                const state = await waitUntil(playing)
                assert.ok(playing(state), JSON.stringify(state))
            })

            test('seek to 50% via the progress range', async () => {
                await seekTo(50)
                const state = await waitUntil((s) => s.progress >= 50 && s.progress <= 53, 8000)
                assert.ok(state.progress >= 50 && state.progress <= 53 && state.context === 'on', JSON.stringify(state))
            })

            test('pause: play time stops', async () => {
                await click('js-play-pause-button')
                await page.waitForTimeout(1200)
                pausedAt = (await ui()).playTime
                await page.waitForTimeout(1200)
                const state = await ui()
                assert.ok(state.context === 'off' && state.playTime === pausedAt, JSON.stringify({ pausedAt, ...state }))
            })

            test('resume: continues from the paused position', async () => {
                await click('js-play-pause-button')
                // wait for the complete expected state, never judge a half updated UI
                const resumed = (s) => s.context === 'on' && s.playTime >= pausedAt + 2 && s.playTime <= pausedAt + 5
                const state = await waitUntil(resumed)
                assert.ok(resumed(state), JSON.stringify({ pausedAt, ...state }))
            })

            test('next: song 2 plays from the start', async () => {
                await click('js-next-button')
                // the song info changes in onStarted, the play time in the first onPlaying after it:
                // until then the UI shows the new song with the old play time
                const song2Started = (s) => s.track.includes('Departure') && s.playTime >= 1 && s.playTime <= 6
                const state = await waitUntil(song2Started)
                assert.ok(song2Started(state), JSON.stringify(state))
            })

            test('previous: song 1 plays from the start', async () => {
                await click('js-previous-button')
                const song1Started = (s) => s.track.includes('My World') && s.playTime >= 1 && s.playTime <= 6
                const state = await waitUntil(song1Started)
                assert.ok(song1Started(state), JSON.stringify(state))
            })

            test('play song 3 by id with a 10 second offset', async () => {
                await click('js-byId-3')
                const song3StartedAtOffset = (s) => s.track.includes('Crown') && s.playTime >= 11 && s.playTime <= 16
                const state = await waitUntil(song3StartedAtOffset)
                assert.ok(song3StartedAtOffset(state), JSON.stringify(state))
            })

            test('seek after a play time offset goes to the new position', async () => {
                await seekTo(30)
                const state = await waitUntil((s) => s.progress >= 30 && s.progress <= 33, 8000)
                assert.ok(state.progress >= 30 && state.progress <= 33, JSON.stringify(state))
            })

            test('volume 30 is shown and persisted', async () => {
                await page.evaluate(() => {
                    const volume = document.getElementById('js-player-volume')
                    volume.value = '30'
                    volume.dispatchEvent(new Event('input', { bubbles: true }))
                })
                await page.waitForTimeout(300)
                const state = await ui()
                const stored = await page.evaluate(() => localStorage.getItem('WebAudioAPIPlayerVolume'))
                assert.equal(state.volume, '30')
                assert.equal(stored, '30')
            })

            test('mute and unmute keep playing', async () => {
                await click('js-mute-toggle-button')
                await page.waitForTimeout(300)
                await click('js-mute-toggle-button')
                await page.waitForTimeout(300)
                const state = await ui()
                assert.equal(state.context, 'on', JSON.stringify(state))
            })

            test('last song ends: UI switches to stopped', async () => {
                await seekTo(99)
                const state = await waitUntil((s) => s.context === 'off', 20000)
                assert.equal(state.context, 'off', JSON.stringify(state))
            })

            test('play again after the last song ended (restarts the song)', async () => {
                await page.waitForTimeout(500)
                await click('js-play-pause-button')
                const restarted = (s) => s.context === 'on' && s.playTime >= 1 && s.playTime < 10 && s.track.includes('Crown')
                const state = await waitUntil(restarted)
                assert.ok(restarted(state), JSON.stringify(state))
            })

            test('stop', async () => {
                await click('js-stop')
                await page.waitForTimeout(800)
                const state = await ui()
                assert.ok(state.element === null || state.element.paused, JSON.stringify(state))
                await click('js-disconnect')
                await page.waitForTimeout(500)
            })

            test('music requests answered with 200 or 206', () => {
                const unique = [...new Set(musicResponses)]
                assert.ok(unique.length > 0, 'no music requests')
                assert.ok(unique.every((response) => response.startsWith('200') || response.startsWith('206')), JSON.stringify(unique))
            })

            test('no console errors or warnings, no page errors', () => {
                assert.deepEqual(problems, [])
            })
        })
    }
})
