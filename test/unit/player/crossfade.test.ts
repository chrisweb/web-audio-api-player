import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createTestPlayer, cleanupPlayers, settle } from '../helpers/player.ts'
import type { Automation } from '../helpers/player.ts'
import {
    SOUND_STATE_PLAYING as PLAYING,
    SOUND_STATE_PAUSED as PAUSED,
    SOUND_STATE_STOPPED as STOPPED,
} from '../../../src/constants.ts'
import type { PlayerError } from '../../../src/errors.ts'
import { createPlayerWithEnvironment } from '../../../src/player.ts'
import { browserEnvironment } from '../../../src/environment.ts'
import { installBrowser } from '../helpers/browser.ts'
import { FADE_LEAD } from '../../../src/fade.ts'

afterEach(cleanupPlayers)

const sleep = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms) })
const round = (value: unknown) => Math.round((value as number) * 1000) / 1000
const isRamp = (call: unknown[] | undefined) => call?.[0] === 'linearRampToValueAtTime'
// the fades a sound's output got, as [first gain, last gain]: a setValueAtTime, then linear ramps
const curves = (automation: Automation) => {
    const fades: number[][] = []
    automation.forEach((call, index) => {
        if (call[0] === 'setValueAtTime' && isRamp(automation[index + 1])) {
            let end = index + 1
            while (isRamp(automation[end + 1])) {
                end += 1
            }
            fades.push([round(call[1]), round((automation[end] as unknown[])[1])])
        }
    })
    return fades
}
// the gains set at once
// (not the two sets of a fade: the gain now, held until its ramp starts)
const sets = (automation: Automation) => automation.filter((call, index) => call[0] === 'setValueAtTime' && !isRamp(automation[index + 1]) && automation[index + 1]?.[0] !== 'setValueAtTime').map((call) => round(call[1]))
// the gain a sound's output ends at: full when nothing got scheduled
const finalGain = (automation: Automation): number => {
    const last = automation.filter((call) => call[0] !== 'cancelScheduledValues').pop()
    return last === undefined ? 1 : round(last[1])
}
const starts = (calls: string[], id: string) => calls.filter((call) => call.startsWith(`start ${id} `)).length

test('play({ whichSound, fade }) while another sound plays: both play during the fade, the old one is halted at its end', async () => {
    const t = createTestPlayer()
    const a = t.add('a')
    const b = t.add('b')
    await t.player.play()
    await t.player.play({ whichSound: 'b', fade: 60 })
    assert.deepEqual([a.state, b.state], [PLAYING, PLAYING])
    assert.equal(t.player.getCurrentSound(), b)
    assert.equal(t.player.getChannel().isPlaying(), true)
    // b starts silent and fades in, a fades out
    assert.deepEqual(sets(await t.automationOf('b')), [0])
    assert.deepEqual(curves(await t.automationOf('b')), [[0, 1]])
    assert.deepEqual(curves(await t.automationOf('a')), [[1, 0]])
    await sleep(120)
    assert.deepEqual([a.state, b.state], [STOPPED, PLAYING])
    assert.ok(t.control.calls.includes('stop a'))
    await t.restore()
})

test('play({ fade }) with nothing playing fades in from silence, a later play() without fade plays at full gain', async () => {
    const t = createTestPlayer()
    const a = t.add('a')
    await t.player.play({ fade: 60 })
    assert.deepEqual(sets(await t.automationOf('a')), [0])
    assert.deepEqual(curves(await t.automationOf('a')), [[0, 1]])
    await t.player.pause({ fade: 30 })
    assert.equal(a.state, PAUSED)
    await t.player.play()
    assert.equal(a.state, PLAYING)
    assert.equal(sets(await t.automationOf('a')).pop(), 1)
    await t.restore()
})

test('play() of the sound that already plays changes nothing, also with a fade', async () => {
    const t = createTestPlayer()
    t.add('a')
    await t.player.play()
    await t.player.play({ whichSound: 'a', fade: 60 })
    assert.equal(starts(t.control.calls, 'a'), 1)
    assert.deepEqual(await t.automationOf('a'), [])
    await t.restore()
})

test('going back to the sound that fades out keeps it playing (no restart) and fades it in again, the other one fades out', async () => {
    const t = createTestPlayer()
    const a = t.add('a')
    const b = t.add('b')
    await t.player.play()
    await t.player.play({ whichSound: 'b', fade: 100 })
    await t.player.play({ whichSound: 'a', fade: 100 })
    assert.equal(t.player.getCurrentSound(), a)
    assert.equal(starts(t.control.calls, 'a'), 1)
    await sleep(160)
    assert.deepEqual([a.state, b.state], [PLAYING, STOPPED])
    // a ends at full gain (its fade out may not even have started)
    assert.equal(finalGain(await t.automationOf('a')), 1)
    await t.restore()
})

test('pause({ fade }) and stop({ fade }) keep the sound playing until the fade ended, a play() meanwhile cancels them', async () => {
    const t = createTestPlayer()
    const a = t.add('a')
    await t.player.play()
    const pausing = t.player.pause({ fade: 60 })
    await settle()
    assert.equal(a.state, PLAYING)
    assert.deepEqual(curves(await t.automationOf('a')), [[1, 0]])
    await pausing
    assert.equal(a.state, PAUSED)
    await t.player.play()
    const stopping = t.player.stop({ fade: 60 })
    await settle()
    assert.equal(a.state, PLAYING)
    await stopping
    assert.equal(a.state, STOPPED)
    // a play() during the fade: the sound keeps playing, at full gain again
    await t.player.play()
    const cancelled = t.player.pause({ fade: 200 })
    await settle()
    await t.player.play()
    await cancelled
    await sleep(250)
    assert.equal(a.state, PLAYING)
    assert.equal(sets(await t.automationOf('a')).pop(), 1)
    await t.restore()
})

test('next() and previous() use the channel\'s fade, setFade() changes it, the automatic next sound doesn\'t fade', async () => {
    const t = createTestPlayer({ fade: 60 })
    const a = t.add('a')
    const b = t.add('b')
    const channel = t.player.getChannel()
    assert.equal(channel.getFade(), 60)
    await t.player.play()
    // play() without a fade option uses the channel's: the first sound fades in
    assert.deepEqual(curves(await t.automationOf('a')), [[0, 1]])
    await t.player.next()
    assert.deepEqual([a.state, b.state], [PLAYING, PLAYING])
    await sleep(120)
    assert.deepEqual([a.state, b.state], [STOPPED, PLAYING])
    channel.setFade(0)
    assert.equal(channel.getFade(), 0)
    await t.player.previous()
    assert.deepEqual([a.state, b.state], [PLAYING, STOPPED])
    // the end of a: b comes next without a fade
    channel.setFade(60)
    const before = curves(await t.automationOf('b')).length
    t.control.end('a')
    await settle()
    assert.equal(b.state, PLAYING)
    assert.equal(curves(await t.automationOf('b')).length, before)
    assert.throws(() => channel.setFade(-1), { name: 'PlayerError', code: 'invalid_argument' })
    await assert.rejects(t.player.play({ fade: Number.NaN }), { name: 'PlayerError', code: 'invalid_argument' })
    await t.restore()
})

test('alternating play({ fade }) ten times between two sounds ends with the last one at full gain and the other one halted (Review Focus)', async () => {
    const t = createTestPlayer()
    const a = t.add('a')
    const b = t.add('b')
    await t.player.play()
    // b, a, b, ..., a: the last call plays a
    for (let index = 0; index < 10; index++) {
        await t.player.play({ whichSound: index % 2 === 0 ? 'b' : 'a', fade: 40 })
    }
    await sleep(150)
    assert.deepEqual([a.state, b.state], [PLAYING, STOPPED])
    assert.equal(starts(t.control.calls, 'a'), 1)
    assert.equal(finalGain(await t.automationOf('a')), 1)
    await t.restore()
})

test('removeChannel, stopAll({ fade }) and disconnect during a crossfade leave no fade running (Review Focus)', async () => {
    const errors: PlayerError[] = []
    const t = createTestPlayer({ onError: (error) => errors.push(error) })
    const ambient = t.player.addQueueChannel({ name: 'ambient' })
    const rain = ambient.addSoundToQueue({ soundAttributes: { id: 'rain', source: { url: 'rain.mp3', codec: 'mp3' } } })
    const wind = ambient.addSoundToQueue({ soundAttributes: { id: 'wind', source: { url: 'wind.mp3', codec: 'mp3' } } })
    await ambient.play()
    await ambient.play({ whichSound: 'wind', fade: 100 })
    await t.player.removeChannel('ambient')
    await sleep(150)
    assert.deepEqual([rain.state, wind.state], [STOPPED, STOPPED])
    const a = t.add('a')
    const b = t.add('b')
    await t.player.play()
    await t.player.play({ whichSound: 'b', fade: 100 })
    await t.player.stopAll({ fade: 30 })
    assert.deepEqual([a.state, b.state], [STOPPED, STOPPED])
    await t.player.play()
    await t.player.play({ whichSound: 'b', fade: 100 })
    await t.player.disconnect()
    await sleep(150)
    assert.deepEqual(errors, [])
    await t.restore()
})

test('a fade option that is not a number of milliseconds from 0 throws invalid_argument, for the player and for a channel', async () => {
    const browser = installBrowser()
    const environment = browserEnvironment(browser.globals)
    assert.throws(() => createPlayerWithEnvironment({ fade: -1, persistVolume: false }, environment), { name: 'PlayerError', code: 'invalid_argument' })
    const player = createPlayerWithEnvironment({ persistVolume: false }, environment)
    assert.throws(() => player.addQueueChannel({ name: 'ambient', fade: Number.POSITIVE_INFINITY }), { name: 'PlayerError', code: 'invalid_argument' })
    await assert.rejects(player.pause({ fade: -5 }), { name: 'PlayerError', code: 'invalid_argument' })
    await assert.rejects(player.stopAll({ fade: -5 }), { name: 'PlayerError', code: 'invalid_argument' })
    await player.disconnect()
    await browser.restore()
})

test('a sound that reaches its end while it fades out is halted: no onEnded, no next sound', async () => {
    const ended: boolean[] = []
    const t = createTestPlayer()
    const a = t.add('a', { onEnded: (willPlayNext: boolean) => ended.push(willPlayNext) })
    const b = t.add('b')
    t.add('c')
    await t.player.play()
    await t.player.play({ whichSound: 'b', fade: 200 })
    t.control.end('a')
    await settle()
    assert.deepEqual([a.state, b.state], [STOPPED, PLAYING])
    assert.deepEqual(ended, [])
    assert.equal(starts(t.control.calls, 'c'), 0)
    await t.restore()
})

test('a play() during stop({ fade }) keeps the sound playing, the stop resolves without stopping', async () => {
    const t = createTestPlayer()
    const a = t.add('a')
    await t.player.play()
    const stopping = t.player.stop({ fade: 200 })
    await settle()
    await t.player.play()
    assert.equal(await stopping, a)
    await sleep(250)
    assert.equal(a.state, PLAYING)
    await t.restore()
})

test('a crossfade away from a sound that is seeking fades it out too', async () => {
    const t = createTestPlayer()
    const a = t.add('a')
    const b = t.add('b')
    t.control.lazySeek = true
    await t.player.play()
    const seeking = t.player.setPositionInSeconds(3)
    await t.player.play({ whichSound: 'b', fade: 60 })
    assert.equal(b.state, PLAYING)
    t.control.setPosition('a', 3)
    await seeking
    await sleep(120)
    assert.deepEqual([a.state, b.state], [STOPPED, PLAYING])
    await t.restore()
})

test('a play() right after pause({ fade }), before the fade started: no fade at all, the sound plays on', async () => {
    const t = createTestPlayer()
    const a = t.add('a')
    await t.player.play()
    const pausing = t.player.pause({ fade: 100 })
    const playing = t.player.play()
    await Promise.all([pausing, playing])
    assert.equal(a.state, PLAYING)
    assert.deepEqual(curves(await t.automationOf('a')), [])
    await t.restore()
})

test('a stop() during pause({ fade }) wins: once the fade ended the sound stays stopped, not paused', async () => {
    const t = createTestPlayer()
    const a = t.add('a')
    await t.player.play()
    const pausing = t.player.pause({ fade: 60 })
    await settle()
    await t.player.stop()
    await pausing
    assert.equal(a.state, STOPPED)
    await t.restore()
})

test('stop({ fade }) of a paused sound stops it right away, there is nothing to fade', async () => {
    const t = createTestPlayer()
    const a = t.add('a')
    await t.player.play()
    await t.player.pause()
    await t.player.stop({ fade: 200 })
    assert.equal(a.state, STOPPED)
    assert.deepEqual(curves(await t.automationOf('a')), [])
    await t.restore()
})

test('play() warms the audio elements of the mode in the same instant, within the user interaction (iOS)', async () => {
    const t = createTestPlayer()
    t.add('a')
    const playing = t.player.play()
    assert.equal(t.control.unlocks, 1)
    await playing
    await t.restore()
})

test('pause() while the sound of a crossfade still loads stops the sound that was leaving: nothing plays on', async () => {
    const t = createTestPlayer()
    const a = t.add('a')
    const b = t.add('b')
    await t.player.play()
    t.control.manualLoads = true
    const playing = t.player.play({ whichSound: 'b', fade: 50 })
    await settle()
    await t.player.pause()
    t.control.finishLoad('b')
    await playing
    await sleep(100)
    assert.equal(a.state, STOPPED)
    assert.equal(b.state, STOPPED)
    assert.equal(t.player.getChannel().isPlaying(), false)
    await t.restore()
})

test('pause({ fade }) during a crossfade fades the sound that leaves out too, then nothing plays', async () => {
    const t = createTestPlayer()
    const a = t.add('a')
    t.add('b')
    await t.player.play()
    t.control.manualLoads = true
    const playing = t.player.play({ whichSound: 'b', fade: 200 })
    await settle()
    const pausing = t.player.pause({ fade: 40 })
    assert.equal(a.state, PLAYING)
    await pausing
    // (a fade starts a lead late and ends a lead before it resolves)
    await sleep(40 + 2 * FADE_LEAD * 1000 + 40)
    assert.equal(a.state, STOPPED)
    assert.deepEqual(curves(await t.automationOf('a')).pop(), [1, 0])
    t.control.finishLoad('b')
    await playing
    assert.equal(t.player.getChannel().isPlaying(), false)
    await t.restore()
})

test('stop({ fade }) while the sound of a crossfade still loads fades the sound that leaves out', async () => {
    const t = createTestPlayer()
    const a = t.add('a')
    const b = t.add('b')
    await t.player.play()
    t.control.manualLoads = true
    const playing = t.player.play({ whichSound: 'b', fade: 200 })
    await settle()
    const stopping = t.player.stop({ fade: 60 })
    await settle()
    assert.equal(a.state, PLAYING)
    assert.deepEqual(curves(await t.automationOf('a')).pop(), [1, 0])
    await stopping
    await sleep(60 + 2 * FADE_LEAD * 1000 + 40)
    assert.deepEqual([a.state, b.state], [STOPPED, STOPPED])
    t.control.finishLoad('b')
    await playing
    assert.equal(t.player.getChannel().isPlaying(), false)
    await t.restore()
})

test('the page hidden during pause({ fade }): the pause of the app wins, the sound doesn\'t play again when the page shows', async () => {
    const t = createTestPlayer({ visibilityWatch: true })
    const a = t.add('a')
    await t.player.play()
    const pausing = t.player.pause({ fade: 100 })
    await settle()
    t.hide(true)
    await pausing
    await settle()
    t.hide(false)
    await settle()
    assert.equal(a.state, PAUSED)
    await t.restore()
})
