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

// allow playback without a user gesture
// (webkit is not listed: Playwright's WebKit for Windows has no Web Audio API at all)
const LAUNCH_OPTIONS = {
    chromium: { args: ['--autoplay-policy=no-user-gesture-required'] },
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
    try {
        return await BROWSER_TYPES[browserName].launch({ headless: true, ...LAUNCH_OPTIONS[browserName] })
    } catch (error) {
        if (/Executable doesn't exist/i.test(error.message)) {
            throw new Error(`${browserName} is not installed, run: npx playwright install ${browserName}`, { cause: error })
        }
        throw error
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
    const result = await opened.page.evaluate(pageFunction, arg)
    return { ...opened, result }
}

export function near(actual, expected, tolerance = 0.3) {
    return typeof actual === 'number' && Math.abs(actual - expected) <= tolerance
}
