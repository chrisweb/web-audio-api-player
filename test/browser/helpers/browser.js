import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, firefox, webkit } from 'playwright'
import { installPageHelpers } from './page-helpers.js'

const DIST_DIRECTORY = fileURLToPath(new URL('../../../dist/', import.meta.url))
const ORIGIN = 'http://player.test'

export const MODES = ['player_mode_audio', 'player_mode_ajax']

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

export async function launch(browserName) {
    let browser
    try {
        browser = await BROWSER_TYPES[browserName].launch({ headless: true, timeout: LAUNCH_TIMEOUT, ...LAUNCH_OPTIONS[browserName] })
    } catch (error) {
        if (/Executable doesn't exist/i.test(error.message)) {
            throw new Error(`${browserName} is not installed, run: npx playwright install ${browserName}`, { cause: error })
        }
        throw error
    }
    try {
        await checkAudioOutput(browser, browserName)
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

export async function openPlayerPage(browser, build) {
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
    await page.addInitScript(installPageHelpers)
    await page.route(`${ORIGIN}/**`, (route) => {
        const url = new URL(route.request().url())
        if (url.pathname === '/player.js') {
            return route.fulfill({ path: path.join(DIST_DIRECTORY, build), contentType: 'text/javascript' })
        }
        return route.fulfill({ body: '<!doctype html><html><head><link rel="icon" href="data:,"></head><body></body></html>', contentType: 'text/html' })
    })
    await page.goto(`${ORIGIN}/`)

    // counts the listeners on document per event type (Chromium only, uses the DevTools protocol)
    const countListeners = async (types) => {
        const cdp = await context.newCDPSession(page)
        const { result } = await cdp.send('Runtime.evaluate', { expression: 'document' })
        const { listeners } = await cdp.send('DOMDebugger.getEventListeners', { objectId: result.objectId })
        await cdp.detach()
        return Object.fromEntries(types.map((type) => [type, listeners.filter((listener) => listener.type === type).length]))
    }

    return { page, context, errors, countListeners }
}

// opens a player page and runs pageFunction(arg) in it, returns its result
// together with everything openPlayerPage returns
export async function runInPlayerPage(browser, build, pageFunction, arg) {
    const opened = await openPlayerPage(browser, build)
    const result = await evaluateInPage(opened.page, pageFunction, arg)
    return { ...opened, result }
}

export function near(actual, expected, tolerance = 0.3) {
    return typeof actual === 'number' && Math.abs(actual - expected) <= tolerance
}
