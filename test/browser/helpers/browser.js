import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, firefox, webkit } from 'playwright'
import { installPageHelpers } from './page-helpers.js'

const DIST_DIRECTORY = fileURLToPath(new URL('../../../dist/', import.meta.url))
const ORIGIN = 'http://player.test'
// a secure context (AudioWorklet): browsers count *.localhost as one, page.route serves it as well
const SECURE_ORIGIN = 'http://player.localhost'

export const MODES = ['player_mode_audio', 'player_mode_ajax', 'player_mode_fetch']

// every test runs against both builds, the minified one drops console calls and renames internals
export const BUILDS = ['index.js', 'index.min.js']

const BROWSER_TYPES = { chromium, firefox, webkit }

// a browser without an audio output (CI runners) can wait forever, for example in
// AudioContext.resume(): fail the test with a clear message instead of hanging
const EVALUATE_TIMEOUT = 15000
const LAUNCH_TIMEOUT = 30000

function withTimeout(promise, milliseconds, what) {
    // the original promise may still reject later (when its page gets closed), handle that
    promise.catch(() => {})
    let timer
    const timeout = new Promise((resolve, reject) => {
        timer = setTimeout(() => {
            reject(new Error(`${what} did not finish within ${milliseconds / 1000}s (no audio output on this machine?)`))
        }, milliseconds)
    })
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

// page.evaluate() with a time limit
export function evaluateInPage(page, pageFunction, arg) {
    return withTimeout(page.evaluate(pageFunction, arg), EVALUATE_TIMEOUT, 'the test code in the page')
}

// allow playback without a user gesture
// (webkit is not listed: Playwright's WebKit for Windows has no Web Audio API at all)
const LAUNCH_OPTIONS = {
    // --disable-audio-output: chromium plays into its own silent output, which runs at real
    // time on every machine (through PulseAudio on CI its clock froze in the first tests)
    chromium: { args: ['--autoplay-policy=no-user-gesture-required', '--disable-audio-output'] },
    firefox: { firefoxUserPrefs: { 'media.autoplay.default': 0, 'media.autoplay.blocking_policy': 0 } },
}

export function browserNames() {
    const names = (process.env.PLAYWRIGHT_BROWSERS || 'chromium')
        .split(',')
        .map((name) => name.trim())
        .filter((name) => name !== '')
    for (const name of names) {
        if (!(name in BROWSER_TYPES)) {
            throw new Error(`unknown browser "${name}" in PLAYWRIGHT_BROWSERS, use chromium, firefox or webkit`)
        }
    }
    return names
}

// { autoplay: false }: chromium with the autoplay policy of its desktop version, audio needs a
// user gesture (headless chromium allows autoplay by default), no audio clock check then:
// its resume() would wait for a gesture
export async function launch(browserName, { autoplay = true } = {}) {
    if (!autoplay && browserName !== 'chromium') {
        throw new Error('launch without autoplay is only set up for chromium')
    }
    const options = autoplay ? LAUNCH_OPTIONS[browserName] : { args: ['--autoplay-policy=document-user-activation-required', '--disable-audio-output'] }
    let browser
    try {
        browser = await BROWSER_TYPES[browserName].launch({ headless: true, timeout: LAUNCH_TIMEOUT, ...options })
    } catch (error) {
        if (/Executable doesn't exist/i.test(error.message)) {
            throw new Error(`${browserName} is not installed, run: npx playwright install ${browserName}`, { cause: error })
        }
        throw error
    }
    try {
        if (autoplay) {
            await checkAudioOutput(browser, browserName)
        }
    } catch (error) {
        await browser.close()
        throw error
    }
    return browser
}

// the tests measure playback positions, they need an audio clock that runs at real
// time: check it once per browser, so that a machine without a working audio output
// fails all tests of that browser at once with a clear message
async function checkAudioOutput(browser, browserName) {
    const context = await browser.newContext()
    try {
        const page = await context.newPage()
        await page.goto('about:blank')
        const advanced = await evaluateInPage(page, async () => {
            const audioContext = new AudioContext()
            await audioContext.resume()
            const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
            // the audio output can need a moment to start (the virtual output device of CI runners)
            const waitStart = performance.now()
            while (audioContext.currentTime === 0 && performance.now() - waitStart < 3000) {
                await sleep(10)
            }
            const start = audioContext.currentTime
            await sleep(500)
            return audioContext.currentTime - start
        })
        if (advanced <= 0.3) {
            throw new Error(`${browserName} has no working audio output on this machine: its audio clock advanced ${advanced}s in 0.5s (CI: see the PulseAudio step)`)
        }
    } finally {
        await context.close()
    }
}

// contexts opened by the current test, closed by closePages() after each test,
// so sounds of earlier tests don't keep playing (and using CPU) during later ones
const openContexts = []

export async function closePages() {
    const contexts = openContexts.splice(0)
    await Promise.all(contexts.map((context) => context.close()))
}

// the tone makeWav() of the page helpers generates, as a file served over HTTP (/wav/<seconds>.wav):
// blob URLs have no Content-Length, so only this exercises the loading progress of a real response
export function wavFile(seconds, sampleRate = 22050) {
    const samples = Math.floor(seconds * sampleRate)
    const file = Buffer.alloc(44 + samples * 2)
    file.write('RIFF', 0)
    file.writeUInt32LE(36 + samples * 2, 4)
    file.write('WAVE', 8)
    file.write('fmt ', 12)
    file.writeUInt32LE(16, 16)
    file.writeUInt16LE(1, 20) // PCM
    file.writeUInt16LE(1, 22) // mono
    file.writeUInt32LE(sampleRate, 24)
    file.writeUInt32LE(sampleRate * 2, 28)
    file.writeUInt16LE(2, 32)
    file.writeUInt16LE(16, 34)
    file.write('data', 36)
    file.writeUInt32LE(samples * 2, 40)
    for (let i = 0; i < samples; i++) {
        file.writeInt16LE(Math.round(Math.sin(i / 10) * 8000), 44 + i * 2)
    }
    return file
}

// the result of a page script started by runOnPageLoad()
const RESULT_PREFIX = 'page script result: '

// onLoad: { pageFunction, arg } runs as a script of the page itself (see runOnPageLoad());
// pageOptions.csp: the Content-Security-Policy of the page, pageOptions.secure: a secure context
export async function openPlayerPage(browser, build, onLoad = null, pageOptions = {}) {
    const origin = pageOptions.secure === true ? SECURE_ORIGIN : ORIGIN
    const context = await browser.newContext()
    openContexts.push(context)
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
    page.on('console', (message) => {
        if (message.type() === 'error') {
            errors.push(`console.error: ${message.text()}`)
        }
    })
    let pageScript = ''
    let onLoadResult = null
    if (onLoad !== null) {
        const prefix = JSON.stringify(RESULT_PREFIX)
        pageScript = `<script type="module">
            (${onLoad.pageFunction.toString()})(${JSON.stringify(onLoad.arg)}).then(
                (result) => console.log(${prefix} + JSON.stringify({ result })),
                (error) => console.log(${prefix} + JSON.stringify({ error: String(error) })),
            )
        </script>`
        onLoadResult = withTimeout(new Promise((resolve) => {
            page.on('console', (message) => {
                if (message.text().startsWith(RESULT_PREFIX)) {
                    resolve(JSON.parse(message.text().slice(RESULT_PREFIX.length)))
                }
            })
        }), EVALUATE_TIMEOUT, 'the page script')
    }
    await page.addInitScript(installPageHelpers)
    await page.route(`${origin}/**`, (route) => {
        const url = new URL(route.request().url())
        if (url.pathname === '/player.js') {
            return route.fulfill({ path: path.join(DIST_DIRECTORY, build), contentType: 'text/javascript' })
        }
        const wav = /^\/wav\/(\d+(?:\.\d+)?)\.wav$/.exec(url.pathname)
        if (wav !== null) {
            return route.fulfill({ body: wavFile(Number(wav[1])), contentType: 'audio/wav' })
        }
        // a missing file
        if (url.pathname.startsWith('/404/')) {
            return route.fulfill({ status: 404, body: 'not found', contentType: 'text/plain' })
        }
        const headers = pageOptions.csp === undefined ? {} : { 'content-security-policy': pageOptions.csp }
        return route.fulfill({ body: `<!doctype html><html><head><link rel="icon" href="data:,"></head><body>${pageScript}</body></html>`, contentType: 'text/html', headers })
    })
    await page.goto(`${origin}/`)

    // counts the listeners on document per event type (Chromium only, uses the DevTools protocol)
    const countListeners = async (types) => {
        const cdp = await context.newCDPSession(page)
        const { result } = await cdp.send('Runtime.evaluate', { expression: 'document' })
        const { listeners } = await cdp.send('DOMDebugger.getEventListeners', { objectId: result.objectId })
        await cdp.detach()
        return Object.fromEntries(types.map((type) => [type, listeners.filter((listener) => listener.type === type).length]))
    }

    return { page, context, errors, countListeners, onLoadResult }
}

// opens a player page and runs pageFunction(arg) in it, returns its result
// together with everything openPlayerPage returns
export async function runInPlayerPage(browser, build, pageFunction, arg, pageOptions = {}) {
    const opened = await openPlayerPage(browser, build, null, pageOptions)
    const result = await evaluateInPage(opened.page, pageFunction, arg)
    return { ...opened, result }
}

// like runInPlayerPage(), but pageFunction(arg) runs as a script of the page when it loads:
// page.evaluate() runs code as if the user had interacted with the page, which unlocks audio
export async function runOnPageLoad(browser, build, pageFunction, arg) {
    const opened = await openPlayerPage(browser, build, { pageFunction, arg })
    const { result, error } = await opened.onLoadResult
    if (error !== undefined) {
        throw new Error(`the page script failed: ${error}`)
    }
    return { ...opened, result }
}

export function near(actual, expected, tolerance = 0.3) {
    return typeof actual === 'number' && Math.abs(actual - expected) <= tolerance
}
