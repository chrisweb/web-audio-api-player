import { describe, test, before, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import sirv from 'sirv'
import { browserNames, launch, evaluateInPage } from '../browser/helpers/browser.js'
import { playlist } from '../../examples/demo/playlist.js'

const DEMO_DIRECTORY = fileURLToPath(new URL('../../.demo-build/', import.meta.url))
const CREDITS = readFileSync(new URL('../../examples/demo/CREDITS.txt', import.meta.url), 'utf8')
const TYPES = readFileSync(new URL('../../src/types.ts', import.meta.url), 'utf8')

// the options of PlayerOptions (src/types.ts)
const PLAYER_OPTIONS = (() => {
    const start = TYPES.indexOf('export interface PlayerOptions {')
    const body = TYPES.slice(start, TYPES.indexOf('\n}', start))
    return new Set([...body.matchAll(/^ {4}(\w+)\?:/gm)].map((match) => match[1]))
})()

// a real server (range requests, like GitHub Pages), the requests for songs get counted
const files = sirv(DEMO_DIRECTORY)
let songRequests = 0
let origin = ''
const server = createServer((request, response) => {
    if (request.url.includes('/music/')) {
        songRequests++
    }
    files(request, response, () => { response.writeHead(404).end() })
})

before(async () => {
    await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve) })
    origin = `http://127.0.0.1:${server.address().port}`
})

after(async () => {
    server.closeAllConnections()
    await new Promise((resolve) => { server.close(resolve) })
})

// counts the sound sources that play: audio elements between play() and pause(), buffer
// sources between start() and stop() or their end
function watchSources() {
    window.__playing = new Set()
    const wrap = (prototype, name, change) => {
        const original = prototype[name]
        prototype[name] = function (...args) {
            change(this)
            return original.apply(this, args)
        }
    }
    wrap(HTMLMediaElement.prototype, 'play', (element) => { window.__playing.add(element) })
    wrap(HTMLMediaElement.prototype, 'pause', (element) => { window.__playing.delete(element) })
    wrap(AudioBufferSourceNode.prototype, 'start', (node) => {
        window.__playing.add(node)
        node.addEventListener('ended', () => { window.__playing.delete(node) })
    })
    wrap(AudioBufferSourceNode.prototype, 'stop', (node) => { window.__playing.delete(node) })
}

const contexts = []

// opens the demo page; errors: page errors, console errors and warnings; requests: to other servers
async function openDemo(browser) {
    const context = await browser.newContext()
    contexts.push(context)
    const page = await context.newPage()
    const errors = []
    const requests = []
    page.on('pageerror', (error) => { errors.push(`pageerror: ${error.message}`) })
    page.on('console', (message) => {
        if (message.type() === 'error' || message.type() === 'warning') {
            errors.push(`console.${message.type()}: ${message.text()}`)
        }
    })
    page.on('request', (request) => {
        if (!request.url().startsWith(origin) && !request.url().startsWith('data:')) {
            requests.push(request.url())
        }
    })
    await page.addInitScript(watchSources)
    songRequests = 0
    await page.goto(`${origin}/`)
    return { page, errors, requests }
}

const text = (page, selector) => page.textContent(selector)
const seconds = (time) => { const [minutes, rest] = time.split(':'); return Number(minutes) * 60 + Number(rest) }

// waits until the play button says Pause and the time advanced past `after` seconds
async function waitPlaying(page, after = 0) {
    await page.waitForFunction((after) => {
        const [minutes, rest] = document.getElementById('time').textContent.split(':')
        return document.getElementById('play').textContent === 'Pause' && Number(minutes) * 60 + Number(rest) > after
    }, after, { timeout: 15000 })
}

const playingSources = (page) => evaluateInPage(page, () => window.__playing.size)

// clicks the waveform at a share of its width
async function clickWaveform(page, share) {
    const box = await (await page.$('#waveform')).boundingBox()
    await page.mouse.click(box.x + box.width * share, box.y + box.height / 2)
}

for (const browserName of browserNames()) {
    describe(`demo page, ${browserName}`, () => {
        let browser
        before(async () => { browser = await launch(browserName) })
        afterEach(async () => { await Promise.all(contexts.splice(0).map((context) => context.close())) })
        after(async () => { await browser.close() })

        test('no song before play, play from a click starts the first song', async () => {
            const { page, errors, requests } = await openDemo(browser)
            await page.waitForTimeout(500)
            assert.equal(songRequests, 0, 'a song got loaded before play')
            await page.click('#play')
            await waitPlaying(page, 1)
            assert.ok((await text(page, '#now-playing')).includes(playlist[0].title))
            assert.equal(await playingSources(page), 1)
            // the waveform got painted
            const painted = await evaluateInPage(page, () => {
                const canvas = document.getElementById('waveform')
                const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height)
                return data.some((value, index) => index % 4 === 3 && value > 0)
            })
            assert.equal(painted, true)
            assert.deepEqual(requests, [])
            assert.deepEqual(errors, [])
        })

        test('next and previous change the song and the credit', async () => {
            const { page, errors } = await openDemo(browser)
            await page.click('#play')
            await waitPlaying(page)
            await page.click('#next')
            await page.waitForFunction((title) => document.getElementById('now-playing').textContent.includes(title), playlist[1].title)
            await waitPlaying(page)
            await page.click('#previous')
            await page.waitForFunction((title) => document.getElementById('now-playing').textContent.includes(title), playlist[0].title)
            await waitPlaying(page)
            assert.equal(await playingSources(page), 1)
            assert.deepEqual(errors, [])
        })

        test('changing the player mode while playing', async () => {
            const { page, errors } = await openDemo(browser)
            await page.click('#play')
            await waitPlaying(page, 1)
            for (const [mode, constant] of [['player_mode_ajax', 'PLAYER_MODE_AJAX'], ['player_mode_fetch', 'PLAYER_MODE_FETCH'], ['player_mode_audio', null]]) {
                const before = seconds(await text(page, '#time'))
                await page.selectOption('select[name="loadPlayerMode"]', mode)
                // the song continues where it was, in one player
                await waitPlaying(page, before)
                assert.equal(await playingSources(page), 1, mode)
                const code = await text(page, '#code')
                if (constant === null) {
                    assert.ok(!code.includes('loadPlayerMode'), mode)
                } else {
                    assert.ok(code.includes(`loadPlayerMode: ${constant},`), mode)
                }
            }
            assert.deepEqual(errors, [])
        })

        test('seeking in the waveform before the song loaded', async () => {
            const { page, errors } = await openDemo(browser)
            await clickWaveform(page, 0.5)
            const half = playlist[0].durationInSeconds / 2
            assert.ok(Math.abs(seconds(await text(page, '#time')) - half) <= 2, await text(page, '#time'))
            assert.equal(songRequests, 0, 'the click loaded the song')
            await page.click('#play')
            await waitPlaying(page, half)
            assert.deepEqual(errors, [])
        })

        test('volume and mute', async () => {
            const { page, errors } = await openDemo(browser)
            await page.click('#play')
            await waitPlaying(page)
            await page.$eval('#volume', (input) => {
                input.value = '30'
                input.dispatchEvent(new Event('input', { bubbles: true }))
            })
            await page.waitForFunction(() => document.getElementById('volume-value').textContent === '30')
            assert.equal(await evaluateInPage(page, () => localStorage.getItem('WebAudioAPIPlayerVolume')), '30')
            await page.click('#mute')
            await page.waitForFunction(() => document.getElementById('mute').textContent === 'Unmute')
            await page.click('#mute')
            await page.waitForFunction(() => document.getElementById('mute').textContent === 'Mute')
            assert.deepEqual(errors, [])
        })

        test('the code shown is valid for every setting', async () => {
            const { page, errors } = await openDemo(browser)
            const optionsOf = (code) => {
                const start = code.indexOf('const player = createPlayer({')
                const block = code.slice(start, code.indexOf('\n})', start))
                return [...block.matchAll(/^ {4}(\w+): (.+),$/gm)].map((match) => match[1]).filter((name) => !name.startsWith('on'))
            }
            const check = async (what) => {
                const code = await text(page, '#code')
                // it parses (without the imports, it doesn't get run)
                assert.doesNotThrow(() => new Function(code.replace(/^import .*$/gm, '')), what)
                return optionsOf(code)
            }
            // with the defaults the code lists no option
            assert.deepEqual(await check('defaults'), [])
            const settings = [
                ['select[name="loadPlayerMode"]', 'player_mode_fetch', 'player_mode_audio', ['loadPlayerMode']],
                ['input[name="playNextOnEnded"]', false, true, ['playNextOnEnded']],
                ['input[name="loopQueue"]', true, false, ['loopQueue']],
                ['input[name="loop"]', true, false, []],
                ['input[name="volumeTransitionTime"]', '500', '100', ['volumeTransitionTime']],
                ['input[name="playingProgressIntervalTime"]', '400', '200', ['playingProgressIntervalTime']],
                ['select[name="hidden"]', 'pause', '', ['visibilityWatch']],
                ['select[name="hidden"]', 'mute', '', ['visibilityWatch', 'visibilityHiddenAction']],
            ]
            for (const [selector, value, reset, expected] of settings) {
                const set = async (newValue) => {
                    if (typeof newValue === 'boolean') {
                        await page.setChecked(selector, newValue)
                    } else if (selector.startsWith('select')) {
                        await page.selectOption(selector, newValue)
                    } else {
                        await page.$eval(selector, (input, newValue) => {
                            input.value = newValue
                            input.dispatchEvent(new Event('input', { bubbles: true }))
                        }, newValue)
                    }
                }
                await set(value)
                const options = await check(`${selector} = ${String(value)}`)
                assert.deepEqual(options, expected, selector)
                for (const name of options) {
                    assert.ok(PLAYER_OPTIONS.has(name), `${name} is no player option`)
                }
                if (selector === 'input[name="loop"]') {
                    assert.ok((await text(page, '#code')).includes('loop: true,'))
                }
                await set(reset)
                assert.deepEqual(await check(`${selector} back`), [], selector)
            }
            assert.deepEqual(errors, [])
        })

        test('every song is credited', async () => {
            const { page, errors } = await openDemo(browser)
            const credits = await evaluateInPage(page, () => [...document.querySelectorAll('#credits li')].map((item) => ({
                text: item.textContent,
                links: [...item.querySelectorAll('a')].map((anchor) => anchor.href),
            })))
            assert.equal(credits.length, playlist.length)
            playlist.forEach((song, index) => {
                const credit = credits[index]
                assert.ok(credit.text.includes(song.title) && credit.text.includes(song.artist) && credit.text.includes(song.license), song.title)
                for (const url of [song.sourceUrl, song.artistUrl, song.licenseUrl]) {
                    assert.ok(credit.links.includes(url), `${song.title}: ${url}`)
                    assert.ok(CREDITS.includes(url), `CREDITS.txt: ${url}`)
                }
                if (song.credit !== null) {
                    assert.ok(credit.text.includes(song.credit) && CREDITS.includes(song.credit), song.title)
                }
                assert.ok(CREDITS.includes(`Song: ${song.title}`) && CREDITS.includes(song.file), `CREDITS.txt: ${song.title}`)
            })
            assert.ok(CREDITS.includes('not apply to them'))
            assert.equal(songRequests, 0)
            assert.deepEqual(errors, [])
        })
    })
}
