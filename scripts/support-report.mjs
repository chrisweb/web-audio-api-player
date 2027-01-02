// npm run support: the browser support rule with the current caniuse data (CLAUDE.md, Browser support)
//
// Among the browsers that run the player at all (ES2017 and the Web Audio API, prefixed or
// not), it computes the global usage share that lacks each feature. The rule: a fallback stays
// as long as the browsers that need it have more than 0.05%. So a fallback whose share fell to
// 0.05% or below can go, and a required feature whose share rose above 0.05% needs a fallback:
// the script exits with 1 when a decision below no longer matches the data.
// SUPPORT_THRESHOLD (in percent) overrides 0.05, to try the script.
//
// It also checks the browser APIs the code uses against MDN browser-compat-data: the oldest
// version of each browser in .browserslistrc must have them. eslint-plugin-compat only sees
// globals, not methods and properties of objects (decodeAudioData, response.body, ...), so a
// browser API the code starts to use gets its key in USED_APIS.
import { createRequire } from 'node:module'
import browserslist from 'browserslist'
import caniuse from 'caniuse-lite'

const require = createRequire(import.meta.url)
const bcd = require('@mdn/browser-compat-data')
const THRESHOLD = Number(process.env.SUPPORT_THRESHOLD ?? 0.05)

const isSupported = (status) => status !== undefined && /^[ya]/.test(status)
const isPrefixedOnly = (status) => isSupported(status) && / x/.test(status)

// what the code does today: 'fallback' (it works without the feature) or 'required'
const DECISIONS = [
    { name: 'standard AudioContext (webkitAudioContext only)', id: 'audio-api', lacks: isPrefixedOnly, decision: 'fallback' },
    { name: 'AbortController', id: 'abortcontroller', decision: 'required' },
    { name: 'Promise.prototype.finally', id: 'promise-finally', decision: 'required' },
    { name: 'fetch', id: 'fetch', decision: 'required' },
    { name: 'response body streams', id: 'streams', decision: 'required' },
]

// not in the caniuse data: the shares come from MDN browser-compat-data, check them by hand
const NOT_IN_CANIUSE = [
    'globalThis: required (0.046% in December 2026)',
    'the cause option of Error: PlayerError sets the cause itself (0.859% in December 2026)',
]

// browser APIs the code uses (MDN browser-compat-data keys), not the guarded ones: reportError,
// navigator.getAutoplayPolicy, navigator.userActivation and AbortSignal.reason have fallbacks
// (environment.ts, modes/abort.ts), and webkitAudioContext is the fallback of AudioContext
const USED_APIS = [
    // audio-graph.ts, unlock
    'api.AudioContext.resume', 'api.AudioContext.suspend', 'api.AudioContext.close', 'api.BaseAudioContext.state',
    'api.BaseAudioContext.currentTime', 'api.BaseAudioContext.destination', 'api.BaseAudioContext.createGain',
    'api.BaseAudioContext.createBuffer', 'api.AudioParam.setTargetAtTime', 'api.AudioParam.setValueAtTime', 'api.AudioParam.linearRampToValueAtTime', 'api.AudioParam.cancelScheduledValues', 'api.GainNode.gain', 'api.AudioNode.connect', 'api.AudioNode.disconnect',
    // modes/buffer.ts
    // decodeAudioData through its callbacks: its promise is missing before Safari 14.1
    'api.BaseAudioContext.decodeAudioData', 'api.BaseAudioContext.createBufferSource', 'api.AudioBufferSourceNode.buffer',
    'api.AudioBufferSourceNode.loop', 'api.AudioBufferSourceNode.start', 'api.AudioScheduledSourceNode.stop',
    'api.AudioScheduledSourceNode.ended_event', 'api.AudioBuffer.duration',
    // modes/audio-element.ts
    'api.AudioContext.createMediaElementSource', 'api.HTMLMediaElement.play.returns_promise', 'api.HTMLMediaElement.pause',
    'api.HTMLMediaElement.load', 'api.HTMLMediaElement.crossOrigin', 'api.HTMLMediaElement.canplaythrough_event',
    'api.HTMLMediaElement.progress_event', 'api.HTMLMediaElement.error_event', 'api.HTMLMediaElement.ended_event',
    'api.HTMLMediaElement.pause_event', 'api.HTMLMediaElement.play_event', 'api.HTMLMediaElement.paused', 'api.HTMLMediaElement.ended',
    'api.HTMLMediaElement.buffered', 'api.HTMLMediaElement.duration', 'api.HTMLMediaElement.currentTime', 'api.HTMLMediaElement.loop',
    'api.HTMLMediaElement.canPlayType', 'api.HTMLMediaElement.preload', 'api.Element.remove', 'api.Navigator.userAgent',
    // modes/xhr-loader.ts, modes/fetch-loader.ts, modes/abort.ts
    'api.XMLHttpRequest.responseType', 'api.XMLHttpRequest.withCredentials', 'api.XMLHttpRequest.progress_event', 'api.XMLHttpRequest.abort',
    'api.fetch', 'api.Request.signal', 'api.Request.credentials', 'api.Response.ok', 'api.Response.status', 'api.Response.headers',
    'api.Response.body', 'api.Response.arrayBuffer', 'api.Headers.get', 'api.ReadableStream.getReader',
    'api.ReadableStreamDefaultReader.read', 'api.ReadableStreamDefaultReader.cancel', 'api.AbortController', 'api.AbortSignal.aborted',
    'api.AbortSignal.abort_event', 'api.EventTarget.addEventListener.options_parameter.options_once_parameter', 'api.DOMException.DOMException',
    // visibility.ts, progress.ts, volume.ts
    'api.Document.hidden', 'api.Document.visibilitychange_event', 'api.Window.requestAnimationFrame', 'api.Window.cancelAnimationFrame',
    'api.Window.localStorage',
    // JavaScript built-ins newer than ES2017 (tsconfig.build.json allows these)
    'javascript.builtins.globalThis', 'javascript.builtins.Promise.finally',
]

// browserslist names of the browsers browser-compat-data knows (UC and QQ Browser are Chromium based)
const BCD_BROWSERS = {
    chrome: 'chrome', chrome_android: 'and_chr', edge: 'edge', firefox: 'firefox', firefox_android: 'and_ff', opera: 'opera',
    opera_android: 'op_mob', safari: 'safari', safari_ios: 'ios_saf', samsunginternet_android: 'samsung', webview_android: 'android',
}

const { agents, feature, features } = caniuse
const stats = (id) => feature(features[id]).stats
const runsAudio = stats('audio-api')
const runsEs2017 = stats('async-functions')

let runs = 0
const lacking = new Map(DECISIONS.map((item) => [item.name, 0]))
for (const [browser, agent] of Object.entries(agents)) {
    for (const [version, usage] of Object.entries(agent.usage_global)) {
        if (!usage || !isSupported(runsAudio[browser]?.[version]) || !isSupported(runsEs2017[browser]?.[version])) {
            continue
        }
        runs += usage
        for (const item of DECISIONS) {
            const status = stats(item.id)[browser]?.[version]
            const lacks = item.lacks ? item.lacks(status) : !isSupported(status)
            if (lacks) {
                lacking.set(item.name, lacking.get(item.name) + usage)
            }
        }
    }
}

const percent = (value) => `${value.toFixed(3)}%`
console.log(`caniuse-lite ${require('caniuse-lite/package.json').version}, threshold ${percent(THRESHOLD)}`)
console.log(`browsers that run the player (ES2017 and Web Audio): ${percent(runs)}`)
console.log(`.browserslistrc covers: ${percent(browserslist.coverage(browserslist()))}`)
console.log('')

const problems = []
for (const item of DECISIONS) {
    const share = lacking.get(item.name)
    const needsFallback = share > THRESHOLD
    const verdict = item.decision === 'fallback'
        ? (needsFallback ? 'keep the fallback' : 'DROP THE FALLBACK')
        : (needsFallback ? 'ADD A FALLBACK' : 'required, fine')
    console.log(`${item.name.padEnd(50)} ${percent(share).padStart(8)}  ${item.decision.padEnd(8)}  ${verdict}`)
    if ((item.decision === 'fallback') !== needsFallback) {
        problems.push(`${item.name}: ${percent(share)} lack it, ${verdict.toLowerCase()} and update .browserslistrc`)
    }
}
console.log('')
console.log('not in the caniuse data, check by hand (MDN browser-compat-data):')
for (const line of NOT_IN_CANIUSE) {
    console.log(`- ${line}`)
}

// the oldest version of each browser in .browserslistrc ('12.2-12.5' counts as 12.2)
const versionParts = (version) => String(version).replace('≤', '').split('-')[0].split('.').map(Number)
const compareVersions = (a, b) => {
    const [x, y] = [versionParts(a), versionParts(b)]
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
        const difference = (x[i] ?? 0) - (y[i] ?? 0)
        if (difference !== 0) {
            return difference
        }
    }
    return 0
}
const oldest = new Map()
for (const entry of browserslist()) {
    const [name, version] = entry.split(' ')
    if (!oldest.has(name) || compareVersions(version, oldest.get(name)) < 0) {
        oldest.set(name, version)
    }
}
// supported at a version: a statement without flags or prefix that was added before and not removed yet
// (partial implementations count: their notes are about details, like events on window in old Safari)
const supportedAt = (statements, version) => [statements].flat().some((statement) => {
    if (statement.flags || statement.prefix || statement.alternative_name) {
        return false
    }
    const added = statement.version_added
    if (added === true) {
        return true
    }
    if (typeof added !== 'string' || added === 'preview' || compareVersions(added, version) > 0) {
        return false
    }
    return typeof statement.version_removed !== 'string' || compareVersions(version, statement.version_removed) < 0
})
const missingApis = []
for (const key of USED_APIS) {
    const compat = key.split('.').reduce((node, part) => node?.[part], bcd)?.__compat
    if (compat === undefined) {
        throw new Error(`unknown browser-compat-data key in USED_APIS: ${key}`)
    }
    const missing = Object.entries(BCD_BROWSERS)
        .filter(([bcdName, name]) => oldest.has(name) && !supportedAt(compat.support[bcdName] ?? [], oldest.get(name)))
        .map(([, name]) => `${name} ${oldest.get(name)}`)
    if (missing.length > 0) {
        missingApis.push(`${key}: missing in ${missing.join(', ')}`)
    }
}
console.log('')
console.log(`browser APIs the code uses (browser-compat-data ${bcd.__meta.version}): ${USED_APIS.length - missingApis.length} of ${USED_APIS.length} in the oldest versions of .browserslistrc`)
for (const line of missingApis) {
    problems.push(`${line}: guard it with a fallback, or raise .browserslistrc if the 0.05% rule allows`)
}

if (problems.length > 0) {
    console.error('')
    console.error('the browser support no longer matches the code:')
    for (const problem of problems) {
        console.error(`- ${problem}`)
    }
    process.exitCode = 1
}
