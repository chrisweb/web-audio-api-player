import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createTestPlayer, cleanupPlayers, settle } from '../helpers/player.ts'
import type { Automation } from '../helpers/player.ts'
import {
    SOUND_STATE_PLAYING as PLAYING,
    SOUND_STATE_PAUSED as PAUSED,
    SOUND_STATE_STOPPED as STOPPED,
    SOUND_STATE_SEEKING as SEEKING,
} from '../../../src/constants.ts'
import type { PlayerError } from '../../../src/errors.ts'
import { createPlayerWithEnvironment } from '../../../src/player.ts'
import { browserEnvironment } from '../../../src/environment.ts'
import { installBrowser } from '../helpers/browser.ts'
import { FADE_LEAD } from '../../../src/fade.ts'

afterEach(cleanupPlayers)

const sleep = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms) })
// until a fade of ms is over: it starts a lead late and resolves a lead after its end (the mock's
// clock stands still: the gain counts as reached once the fade's timer fired)
const afterFade = (ms: number) => sleep(ms + 2 * FADE_LEAD * 1000 + 20)
const round = (value: unknown) => Math.round((value as number) * 1000) / 1000
const isRamp = (call: unknown[] | undefined) => call?.[0] === 'linearRampToValueAtTime'
// the fades a sound's output got: [first gain, last gain, ms] (the mock's clock stands at 0)
const fades = (automation: Automation) => {
    const found: number[][] = []
    automation.forEach((call, index) => {
        if (call[0] === 'setValueAtTime' && isRamp(automation[index + 1])) {
            let end = index + 1
            while (isRamp(automation[end + 1])) {
                end += 1
            }
            const last = automation[end] as unknown[]
            found.push([round(call[1]), round(last[1]), Math.round(((last[2] as number) - (call[2] as number)) * 1000)])
        }
    })
    return found
}
// the gains set at once
// (not the two sets of a fade: the gain now, held until its ramp starts)
const sets = (automation: Automation) => automation.filter((call, index) => call[0] === 'setValueAtTime' && !isRamp(automation[index + 1]) && automation[index + 1]?.[0] !== 'setValueAtTime').map((call) => round(call[1]))
const finalGain = (automation: Automation): number => {
    const last = automation.filter((call) => call[0] !== 'cancelScheduledValues').pop()
    return last === undefined ? 1 : round(last[1])
}
const seeks = (calls: string[]) => calls.filter((call) => call.startsWith('seek '))
const pauses = (calls: string[]) => calls.filter((call) => call.startsWith('pause '))

test('declickTime: 25: pause() and stop() fade the sound out before it pauses or stops, every start fades it in', async () => {
    const t = createTestPlayer({ declickTime: 25 })
    const a = t.add('a')
    await t.player.play()
    await afterFade(25)
    assert.deepEqual(fades(await t.automationOf('a')), [[0, 1, 25]])
    const pausing = t.player.pause()
    await settle()
    // the sound plays on during the fade
    assert.equal(a.state, PLAYING)
    assert.deepEqual(pauses(t.control.calls), [])
    await pausing
    assert.equal(a.state, PAUSED)
    assert.deepEqual(pauses(t.control.calls), ['pause a'])
    assert.deepEqual(fades(await t.automationOf('a')), [[0, 1, 25], [1, 0, 25]])
    await t.player.play()
    await afterFade(25)
    const stopping = t.player.stop()
    await settle()
    assert.equal(a.state, PLAYING)
    await stopping
    assert.equal(a.state, STOPPED)
    assert.deepEqual(fades(await t.automationOf('a')), [[0, 1, 25], [1, 0, 25], [0, 1, 25], [1, 0, 25]])
    await t.restore()
})

test('declickTime is opt in (0 by default): pause() cuts at once and a start jumps to full gain, as before', async () => {
    // (the test player sets 0 unless asked: undefined is the player's default)
    const t = createTestPlayer({ declickTime: undefined })
    const a = t.add('a')
    await t.player.play()
    const pausing = t.player.pause()
    assert.equal(a.state, PAUSED)
    await pausing
    await t.player.play()
    await t.player.stop()
    assert.deepEqual(fades(await t.automationOf('a')), [])
    await t.restore()
})

test('an explicit fade wins over the declick, pause({ fade: 0 }) still declicks', async () => {
    const t = createTestPlayer({ declickTime: 30 })
    t.add('a')
    await t.player.play({ fade: 80 })
    await afterFade(80)
    await t.player.pause({ fade: 60 })
    await t.player.play()
    await afterFade(30)
    await t.player.pause({ fade: 0 })
    assert.deepEqual(fades(await t.automationOf('a')), [[0, 1, 80], [1, 0, 60], [0, 1, 30], [1, 0, 30]])
    await t.restore()
})

test('a queue channel has the player\'s declickTime unless it sets its own, an invalid one throws', async () => {
    const t = createTestPlayer({ declickTime: 40 })
    const ambient = t.player.addQueueChannel({ name: 'ambient' })
    const quiet = t.player.addQueueChannel({ name: 'quiet', declickTime: 0 })
    ambient.addSoundToQueue({ soundAttributes: { id: 'rain', source: { url: 'rain.mp3', codec: 'mp3' } } })
    quiet.addSoundToQueue({ soundAttributes: { id: 'hum', source: { url: 'hum.mp3', codec: 'mp3' } } })
    await ambient.play()
    await quiet.play()
    await afterFade(40)
    await ambient.pause()
    await quiet.pause()
    assert.deepEqual(fades(await t.automationOf('rain', 'ambient')), [[0, 1, 40], [1, 0, 40]])
    assert.deepEqual(fades(await t.automationOf('hum', 'quiet')), [])
    assert.throws(() => t.player.addQueueChannel({ name: 'other', declickTime: -1 }), (error: PlayerError) => error.code === 'invalid_argument' && /declickTime/.test(error.message))
    await t.restore()
    const browser = installBrowser()
    try {
        assert.throws(() => createPlayerWithEnvironment({ persistVolume: false, declickTime: Number.NaN }, browserEnvironment(browser.globals)), (error: PlayerError) => error.code === 'invalid_argument')
    } finally {
        await browser.restore()
    }
})

test('next() without a crossfade: the sound that played fades out in the declick time, the next one loads after it (the one audio element of a playlist)', async () => {
    const t = createTestPlayer({ declickTime: 25 })
    // like the audio mode: the next sound takes the element of the one that played
    t.control.preloads = false
    const a = t.add('a')
    const b = t.add('b')
    await t.player.play()
    await afterFade(25)
    t.control.calls.length = 0
    const switching = t.player.next()
    await settle()
    assert.deepEqual([a.state, b.state], [PLAYING, STOPPED])
    assert.equal(t.control.calls.length, 0)
    await switching
    assert.deepEqual([a.state, b.state], [STOPPED, PLAYING])
    assert.equal(t.control.calls.indexOf('stop a') < t.control.calls.indexOf('load b'), true)
    assert.deepEqual(fades(await t.automationOf('a')), [[0, 1, 25], [1, 0, 25]])
    // nothing played for a moment: the audio context kept running all the same
    assert.equal((await t.player.getAudioContext()).state, 'running')
    await settle()
    assert.deepEqual(fades(await t.automationOf('b')), [[0, 1, 25]])
    await t.restore()
})

test('a switch while a crossfade runs: the sounds that fade out go in the declick time too', async () => {
    const t = createTestPlayer({ declickTime: 25 })
    const a = t.add('a')
    const b = t.add('b')
    const c = t.add('c')
    await t.player.play()
    // (the mock's clock stands still: the gain counts as reached once the fade's time passed)
    await afterFade(25)
    await t.player.play({ whichSound: 'b', fade: 1000 })
    await sleep(20)
    await t.player.play({ whichSound: 'c' })
    assert.deepEqual([a.state, b.state, c.state], [STOPPED, STOPPED, PLAYING])
    // (not cut: the last fade of the one that was leaving takes the declick time)
    assert.deepEqual(fades(await t.automationOf('a')).pop(), [1, 0, 25])
    await t.restore()
})

test('a play() of the sound that fades out in a switch turns it around: it plays on', async () => {
    const t = createTestPlayer({ declickTime: 60 })
    const a = t.add('a')
    const b = t.add('b')
    await t.player.play()
    await afterFade(60)
    const toB = t.player.next()
    await settle()
    const backToA = t.player.previous()
    await Promise.all([toB, backToA])
    await afterFade(60)
    assert.deepEqual([a.state, b.state], [PLAYING, STOPPED])
    assert.equal(finalGain(await t.automationOf('a')), 1)
    await t.restore()
})

test('a seek while playing fades out, jumps, fades in again; a second seek during the fade wins', async () => {
    const t = createTestPlayer({ declickTime: 25 })
    const a = t.add('a')
    await t.player.play()
    await afterFade(25)
    const seeking = t.player.setPositionInSeconds(3)
    await settle()
    assert.equal(a.state, SEEKING)
    assert.equal(a.getCurrentTime(), 3)
    // not yet: the sound fades out first
    assert.deepEqual(seeks(t.control.calls), [])
    const second = t.player.setPositionInSeconds(5)
    await Promise.all([seeking, second])
    assert.equal(a.state, PLAYING)
    assert.deepEqual(seeks(t.control.calls), ['seek a 5'])
    assert.equal(a.getCurrentTime(), 5)
    await settle()
    assert.deepEqual(fades(await t.automationOf('a')), [[0, 1, 25], [1, 0, 25], [0, 1, 25]])
    // a seek while paused: nothing to fade
    await t.player.pause()
    await t.player.setPositionInSeconds(1)
    assert.deepEqual(seeks(t.control.calls), ['seek a 5'])
    await t.restore()
})

test('a seek while the mode still seeks: the newer position wins (buffer mode seeks after an await)', async () => {
    const t = createTestPlayer()
    t.control.lazySeek = true
    const a = t.add('a')
    await t.player.play()
    const first = t.player.setPositionInSeconds(3)
    await settle()
    await t.player.setPositionInSeconds(5)
    await first
    assert.deepEqual(seeks(t.control.calls), ['seek a 3', 'seek a 5'])
    assert.equal(a.state, PLAYING)
    assert.equal(a.getCurrentTime(), 5)
    await t.restore()
})

test('a pause during the declick of a seek pauses at the seek target, no fade in afterwards', async () => {
    const t = createTestPlayer({ declickTime: 25 })
    const a = t.add('a')
    await t.player.play()
    await afterFade(25)
    const seeking = t.player.setPositionInSeconds(4)
    await settle()
    await t.player.pause()
    await seeking
    await afterFade(25)
    assert.equal(a.state, PAUSED)
    assert.equal(a.getCurrentTime(), 4)
    assert.equal(finalGain(await t.automationOf('a')), 0)
    // a stop during it: stopped and silent
    await t.player.play()
    await afterFade(25)
    const again = t.player.setPositionInSeconds(2)
    await settle()
    await t.player.stop()
    await again
    await afterFade(25)
    assert.equal(a.state, STOPPED)
    assert.equal(finalGain(await t.automationOf('a')), 0)
    await t.restore()
})

test('a start fades in only once the mode says its audio reaches the graph (an audio element\'s first samples can come late)', async () => {
    const t = createTestPlayer({ declickTime: 25 })
    t.control.audible = 'manual'
    const a = t.add('a')
    const b = t.add('b')
    await t.player.play()
    await settle()
    assert.equal(a.state, PLAYING)
    assert.deepEqual(fades(await t.automationOf('a')), [])
    assert.deepEqual(sets(await t.automationOf('a')), [0])
    t.control.makeAudible('a')
    await settle()
    assert.deepEqual(fades(await t.automationOf('a')), [[0, 1, 25]])
    // a crossfade waits too
    await afterFade(25)
    await t.player.play({ whichSound: 'b', fade: 100 })
    await settle()
    assert.deepEqual(fades(await t.automationOf('b')), [])
    t.control.makeAudible('b')
    await settle()
    assert.deepEqual(fades(await t.automationOf('b')), [[0, 1, 100]])
    // a pause before the audio came: it stays silent
    await afterFade(100)
    await t.player.pause()
    await t.player.play()
    await t.player.pause()
    t.control.makeAudible('b')
    await settle()
    assert.equal(b.state, PAUSED)
    assert.equal(finalGain(await t.automationOf('b')), 0)
    await t.restore()
})

test('a play() during the fade of a pause(): the page getting hidden later still pauses the sound (visibility watch)', async () => {
    const t = createTestPlayer({ visibilityWatch: true })
    const a = t.add('a')
    await t.player.play()
    const pausing = t.player.pause({ fade: 100 })
    await settle()
    await t.player.play()
    await pausing
    assert.equal(a.state, PLAYING)
    t.hide(true)
    await settle()
    assert.equal(a.state, PAUSED)
    t.hide(false)
    await settle()
    assert.equal(a.state, PLAYING)
    await t.restore()
})

test('a resetQueue() during the declick of a seek: the sound stops at once, the seek doesn\'t go on', async () => {
    const t = createTestPlayer({ declickTime: 25 })
    const a = t.add('a')
    await t.player.play()
    await afterFade(25)
    const seeking = t.player.setPositionInSeconds(3)
    await settle()
    await t.player.resetQueue()
    await seeking
    assert.equal(a.state, STOPPED)
    assert.deepEqual(seeks(t.control.calls), [])
    await t.restore()
})

test('stop() then play() without await: the play waits for the declick of the stop and plays the sound again from the start', async () => {
    const t = createTestPlayer({ declickTime: 25 })
    const started: number[] = []
    const stopped: number[] = []
    const a = t.add('a', { onStarted: (offset: number) => started.push(offset), onStopped: (position: number) => stopped.push(position) })
    await t.player.play()
    await afterFade(25)
    t.control.setPosition('a', 2)
    t.control.calls.length = 0
    void t.player.stop()
    await t.player.play()
    assert.equal(a.state, PLAYING)
    assert.deepEqual(t.control.calls.filter((call) => call.startsWith('stop') || call.startsWith('start')), ['stop a', 'start a 0'])
    assert.deepEqual([started, stopped], [[0, 0], [2]])
    // the audio context didn't get suspended in between (a play() outside the click couldn't resume it on iOS)
    assert.equal((await t.player.getAudioContext()).state, 'running')
    await t.restore()
})
