// npm run support: the browser support rule with the current caniuse data (CLAUDE.md, Browser support)
//
// Among the browsers that run the player at all (ES2017 and the Web Audio API, prefixed or
// not), it computes the global usage share that lacks each feature. The rule: a fallback stays
// as long as the browsers that need it have more than 0.05%. So a fallback whose share fell to
// 0.05% or below can go, and a required feature whose share rose above 0.05% needs a fallback:
// the script exits with 1 when a decision below no longer matches the data.
// SUPPORT_THRESHOLD (in percent) overrides 0.05, to try the script.
import { createRequire } from 'node:module'
import browserslist from 'browserslist'
import caniuse from 'caniuse-lite'

const require = createRequire(import.meta.url)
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

if (problems.length > 0) {
    console.error('')
    console.error('the 0.05% rule changed a decision:')
    for (const problem of problems) {
        console.error(`- ${problem}`)
    }
    process.exitCode = 1
}
