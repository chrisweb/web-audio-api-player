import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createTestPlayer, cleanupPlayers, settle } from '../helpers/player.ts'
import type { WatchedSource } from '../helpers/player.ts'
import { CHANNEL_KIND_SOUNDS, PLAYER_MODE_FETCH } from '../../../src/constants.ts'
import type { PlayerError } from '../../../src/errors.ts'
import type { Environment } from '../../../src/environment.ts'
import { FADE_LEAD } from '../../../src/fade.ts'

afterEach(cleanupPlayers)

const sleep = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms) })

type TestPlayer = ReturnType<typeof createTestPlayer>

// a decoded second of sound
async function second(t: TestPlayer): Promise<AudioBuffer> {
    const context = await t.player.getAudioContext()
    return context.createBuffer(2, 44100, 44100)
}

const running = (t: TestPlayer): WatchedSource[] => t.sources.filter((source) => source.starts.length > 0 && source.stops === 0 && !source.ended)

test('play() returns a handle at once and starts a new source node per play: the same sound plays twice at the same time', async () => {
    const t = createTestPlayer()
    const effects = t.player.addSoundsChannel({ name: 'effects' })
    assert.equal(effects.kind, CHANNEL_KIND_SOUNDS)
    assert.equal(effects.name, 'effects')
    assert.deepEqual(t.player.getChannels().map((channel) => channel.name), ['default', 'effects'])
    const step = effects.addSound({ id: 'step', audioBuffer: await second(t) })
    const first = effects.play('step')
    const again = effects.play(step)
    assert.equal(first.sound, step)
    assert.equal(first.ended, false)
    await settle()
    assert.equal(running(t).length, 2)
    assert.notEqual(running(t)[0]?.node, running(t)[1]?.node)
    assert.equal(step.playing, 2)
    assert.equal(effects.isPlaying(), true)
    // one ends on its own (the plays wait for the same things: either may start first)
    running(t)[0]?.end()
    assert.equal([first, again].filter((play) => play.ended).length, 1)
    assert.equal(step.playing, 1)
    assert.deepEqual(effects.getSounds(), [step])
    assert.equal(effects.getSound('step'), step)
    assert.equal(effects.getSound('nothing'), null)
    await t.restore()
})

test('maxPlays: at the limit the oldest play of that sound stops', async () => {
    const t = createTestPlayer()
    const effects = t.player.addSoundsChannel({ name: 'effects' })
    const shot = effects.addSound({ id: 'shot', audioBuffer: await second(t), maxPlays: 2 })
    assert.equal(shot.maxPlays, 2)
    const plays = [effects.play(shot), effects.play(shot), effects.play(shot)]
    await settle()
    assert.deepEqual(plays.map((play) => play.ended), [true, false, false])
    assert.equal(running(t).length, 2)
    assert.equal(shot.playing, 2)
    await t.restore()
})

test('the play gain, the sound gain and the fades of a play', async () => {
    const t = createTestPlayer()
    const effects = t.player.addSoundsChannel({ name: 'effects' })
    const hum = effects.addSound({ id: 'hum', audioBuffer: await second(t), gain: 0.8, loop: true })
    assert.deepEqual([hum.gain, hum.loop], [0.8, true])
    const play = effects.play(hum, { gain: 0.5 })
    await settle()
    const source = running(t)[0] as WatchedSource
    assert.equal(source.node.loop, true)
    const playGain = source.connectedTo[0] as GainNode
    assert.equal(playGain.gain.value, 0.5)
    const soundGain = t.connectionsOf(playGain)[0] as GainNode
    assert.equal(soundGain.gain.value, 0.8)
    hum.setGain(0.4)
    assert.equal(soundGain.gain.value, 0.4)
    // setGain of a play, with a fade
    play.setGain(0.3, { fade: 40 })
    const ramps = t.automation(playGain).filter((call) => call[0] === 'linearRampToValueAtTime')
    assert.ok(Math.abs((ramps[ramps.length - 1] as number[])[1] as number - 0.3) < 1e-6)
    // a fade in from silence
    const fadedIn = effects.play(hum, { fade: 60, loop: false })
    await settle()
    const fadeSource = running(t)[1] as WatchedSource
    assert.equal(fadeSource.node.loop, false)
    const fadeGain = fadeSource.connectedTo[0] as GainNode
    const calls = t.automation(fadeGain)
    assert.deepEqual(calls.find((call) => call[0] === 'setValueAtTime'), ['setValueAtTime', 0, 0])
    assert.equal(calls.filter((call) => call[0] === 'linearRampToValueAtTime').pop()?.[1], 1)
    // stop({ fade }): it plays until the fade ended
    fadedIn.stop({ fade: 40 })
    assert.equal(fadedIn.ended, false)
    await sleep(40 + 2 * FADE_LEAD * 1000 + 40)
    assert.equal(fadedIn.ended, true)
    assert.equal(fadeSource.stops, 1)
    assert.throws(() => effects.play(hum, { gain: -1 }), { name: 'PlayerError', code: 'invalid_argument' })
    assert.throws(() => effects.play(hum, { offset: -1 }), { name: 'PlayerError', code: 'invalid_argument' })
    assert.throws(() => hum.setGain(Number.NaN), { name: 'PlayerError', code: 'invalid_argument' })
    await t.restore()
})

test('loadSound() decodes ahead, play() of a sound that isn\'t loaded starts after the load, a play can start at an offset', async () => {
    const requests: string[] = []
    const t = createTestPlayer({ soundsBaseUrl: '/sounds/' }, {}, (environment) => ({
        ...environment,
        fetch: (async (url: string) => {
            requests.push(url)
            return { ok: true, status: 200, headers: { get: () => null }, body: null, arrayBuffer: async () => new ArrayBuffer(16) }
        }) as unknown as Environment['fetch'],
    }))
    const effects = t.player.addSoundsChannel({ name: 'effects', loadPlayerMode: PLAYER_MODE_FETCH })
    const click = effects.addSound({ id: 'click', source: { url: 'click.wav', codec: 'wav' } })
    assert.equal(click.isLoaded, false)
    assert.equal(click.duration, null)
    assert.equal(await effects.loadSound('click'), click)
    assert.equal(click.isLoaded, true)
    assert.ok((click.duration ?? 0) > 0)
    assert.ok(click.audioBuffer !== null)
    assert.deepEqual(requests, ['/sounds/click.wav'])
    // loading again loads nothing
    await effects.loadSound(click)
    assert.deepEqual(requests, ['/sounds/click.wav'])
    const bell = effects.addSound({ id: 'bell', source: { url: 'bell.wav', codec: 'wav' } })
    const play = effects.play(bell)
    assert.equal(play.ended, false)
    await settle()
    assert.deepEqual(requests, ['/sounds/click.wav', '/sounds/bell.wav'])
    assert.equal(running(t).length, 1)
    // (the mock decodes any file to a few samples: a decoded second for the offset)
    const tone = effects.addSound({ id: 'tone', audioBuffer: await second(t) })
    effects.play(tone, { offset: 0.5 })
    await settle()
    assert.deepEqual(running(t).find((source) => source.node.buffer === tone.audioBuffer)?.starts[0]?.[1], 0.5)
    await t.restore()
})

test('playOnce() removes the sound when the play ends; removeSound() stops its plays and frees its buffer', async () => {
    const t = createTestPlayer()
    const effects = t.player.addSoundsChannel({ name: 'effects' })
    const once = effects.playOnce({ id: 'boom', audioBuffer: await second(t) })
    await settle()
    assert.deepEqual(effects.getSounds(), [once.sound])
    running(t)[0]?.end()
    assert.equal(effects.getSound('boom'), null)
    const rain = effects.addSound({ id: 'rain', audioBuffer: await second(t), loop: true })
    const play = effects.play(rain)
    await settle()
    effects.removeSound('rain')
    assert.equal(play.ended, true)
    assert.equal(rain.audioBuffer, null)
    assert.equal(effects.getSound('rain'), null)
    // a removed sound can't play, an unknown one neither (Review Focus)
    assert.throws(() => effects.play(rain), { name: 'PlayerError', code: 'invalid_argument' })
    assert.throws(() => effects.play('nothing'), { name: 'PlayerError', code: 'invalid_argument' })
    // ids are unique in a channel
    const buffer = await second(t)
    effects.addSound({ id: 'again', audioBuffer: buffer })
    assert.throws(() => effects.addSound({ id: 'again', audioBuffer: buffer }), { name: 'PlayerError', code: 'invalid_argument' })
    await t.restore()
})

test('stopSound() stops all plays of one sound, stop() all plays of the channel', async () => {
    const t = createTestPlayer()
    const effects = t.player.addSoundsChannel({ name: 'effects' })
    const a = effects.addSound({ id: 'a', audioBuffer: await second(t) })
    const b = effects.addSound({ id: 'b', audioBuffer: await second(t) })
    const plays = [effects.play(a), effects.play(a), effects.play(b)]
    await settle()
    effects.stopSound('a')
    assert.deepEqual(plays.map((play) => play.ended), [true, true, false])
    effects.stop()
    assert.deepEqual(plays.map((play) => play.ended), [true, true, true])
    assert.equal(effects.isPlaying(), false)
    // stopAll() of the player stops sounds channels too
    const again = effects.play(b)
    await t.player.stopAll()
    assert.equal(again.ended, true)
    await t.restore()
})

test('a load or decode failure goes to onError and ends the play, never an unhandled rejection', async () => {
    const errors: PlayerError[] = []
    const t = createTestPlayer({ onError: (error) => errors.push(error) }, {}, (environment) => ({
        ...environment,
        fetch: (async () => ({ ok: false, status: 404, headers: { get: () => null }, body: null, arrayBuffer: async () => new ArrayBuffer(0) })) as unknown as Environment['fetch'],
    }))
    const effects = t.player.addSoundsChannel({ name: 'effects', loadPlayerMode: PLAYER_MODE_FETCH })
    const missing = effects.addSound({ id: 'missing', source: { url: 'missing.wav', codec: 'wav' } })
    const play = effects.play(missing)
    await settle()
    assert.equal(play.ended, true)
    assert.deepEqual(errors.map((error) => [error.code, error.soundId]), [['load_failed', 'missing']])
    await assert.rejects(effects.loadSound(missing), { name: 'PlayerError', code: 'load_failed' })
    await t.restore()
})

test('while audio is locked a play that doesn\'t loop ends silently, a looping one starts once audio runs', async () => {
    let allowed = false
    const errors: PlayerError[] = []
    const t = createTestPlayer({ onError: (error) => errors.push(error) }, {}, (environment) => ({ ...environment, isAudioAllowed: () => allowed }))
    const effects = t.player.addSoundsChannel({ name: 'effects' })
    const click = effects.addSound({ id: 'click', audioBuffer: await second(t) })
    const engine = effects.addSound({ id: 'engine', audioBuffer: await second(t), loop: true })
    const lost = effects.play(click)
    const waiting = effects.play(engine)
    await settle()
    assert.equal(lost.ended, true)
    assert.equal(waiting.ended, false)
    assert.equal(running(t).length, 0)
    assert.deepEqual(errors, [])
    // a user interaction unlocks audio
    allowed = true
    await t.player.manuallyUnlockAudio()
    await settle()
    assert.equal(running(t).length, 1)
    assert.equal(waiting.ended, false)
    await t.restore()
})

test('pause() and resume(): plays continue where they were; the visibility watch pauses and resumes them, a play that ended before doesn\'t restart (Review Focus)', async () => {
    const t = createTestPlayer({ visibilityWatch: true })
    const effects = t.player.addSoundsChannel({ name: 'effects' })
    const hum = effects.addSound({ id: 'hum', audioBuffer: await second(t), loop: true })
    const click = effects.addSound({ id: 'click', audioBuffer: await second(t) })
    const humming = effects.play(hum)
    const clicking = effects.play(click)
    await settle()
    // the click ended before the page got hidden
    running(t).find((source) => source.node.buffer === click.audioBuffer)?.end()
    assert.equal(clicking.ended, true)
    t.hide(true)
    await settle()
    assert.equal(running(t).length, 0)
    assert.equal(humming.ended, false)
    assert.equal(effects.isPlaying(), false)
    t.hide(false)
    await settle()
    const sources = running(t)
    assert.equal(sources.length, 1)
    assert.equal(sources[0]?.node.buffer, hum.audioBuffer)
    // the app's own pause and resume
    effects.pause()
    assert.equal(running(t).length, 0)
    effects.resume()
    await settle()
    assert.equal(running(t).length, 1)
    // the app paused while the page was hidden: it stays paused
    t.hide(true)
    await settle()
    effects.pause()
    t.hide(false)
    await settle()
    assert.equal(running(t).length, 0)
    await t.restore()
})

test('play() starts the audio context and the silent element of older iOS versions in the same instant (user interaction)', async () => {
    const plays: string[] = []
    const t = createTestPlayer({}, {}, (environment) => ({
        ...environment,
        isAppleMobile: true,
        setAudioSessionType: () => false,
        createAudioElement: () => ({ src: '', loop: false, play: () => { plays.push('silent'); return Promise.resolve() }, pause: () => {}, load: () => {}, removeAttribute: () => {} }) as unknown as HTMLAudioElement,
    }))
    const effects = t.player.addSoundsChannel({ name: 'effects' })
    const click = effects.addSound({ id: 'click', audioBuffer: await second(t) })
    effects.play(click)
    assert.deepEqual(plays, ['silent'])
    await t.restore()
})

test('addSoundsChannel checks its name, volume and player mode; a sounds channel has its own volume', async () => {
    const changes: [number, boolean][] = []
    const t = createTestPlayer()
    const effects = t.player.addSoundsChannel({ name: 'effects', volume: 50, onVolumeChange: (volume, muted) => changes.push([volume, muted]) })
    assert.throws(() => t.player.addSoundsChannel({ name: 'effects' }), { name: 'PlayerError', code: 'invalid_argument' })
    assert.throws(() => t.player.addSoundsChannel({ name: 'loud', volume: 200 }), { name: 'PlayerError', code: 'invalid_argument' })
    assert.throws(() => t.player.addSoundsChannel({ name: 'streams', loadPlayerMode: 'player_mode_audio' as typeof PLAYER_MODE_FETCH }), { name: 'PlayerError', code: 'invalid_argument' })
    assert.equal(effects.getVolume(), 50)
    await effects.setVolume(20)
    await effects.mute()
    assert.equal(effects.isMuted(), true)
    await effects.unMute()
    assert.deepEqual(changes, [[20, false], [20, true], [20, false]])
    await t.player.removeChannel('effects')
    assert.throws(() => effects.addSound({ id: 'late' }), { name: 'PlayerError', code: 'disconnected' })
    await t.restore()
})

test('onEnded of a play that reached its end, not of one that got stopped; stop() and setGain() without options', async () => {
    const ended: string[] = []
    const t = createTestPlayer()
    const effects = t.player.addSoundsChannel({ name: 'effects' })
    // a sound without an id gets one, sources can be a list
    const click = effects.addSound({ audioBuffer: await second(t), source: [{ url: 'click.ogg', codec: 'ogg' }, { url: 'click.mp3', codec: 'mp3' }] })
    assert.equal(typeof click.id, 'string')
    const natural = effects.play(click, { onEnded: () => ended.push('natural') })
    const stopped = effects.play(click, { onEnded: () => ended.push('stopped') })
    await settle()
    const sources = running(t)
    stopped.setGain(0.2)
    stopped.stop()
    for (const source of sources) {
        source.end()
    }
    assert.deepEqual(ended, ['natural'])
    assert.equal(natural.ended, true)
    assert.throws(() => effects.addSound({ maxPlays: 0 }), { name: 'PlayerError', code: 'invalid_argument' })
    assert.throws(() => effects.addSound({ maxPlays: 1.5 }), { name: 'PlayerError', code: 'invalid_argument' })
    // playOnce with a wrong option adds nothing
    const onceBuffer = await second(t)
    assert.throws(() => effects.playOnce({ id: 'once', audioBuffer: onceBuffer }, { gain: 5 }), { name: 'PlayerError', code: 'invalid_argument' })
    assert.equal(effects.getSound('once'), null)
    await t.restore()
})

test('stopSound({ fade }) and stop({ fade }) fade the plays out before they stop; a sound removed during its play once goes only once', async () => {
    const t = createTestPlayer()
    const effects = t.player.addSoundsChannel({ name: 'effects' })
    const hum = effects.addSound({ id: 'hum', audioBuffer: await second(t), loop: true })
    const first = effects.play(hum)
    await settle()
    effects.stopSound(hum, { fade: 30 })
    assert.equal(first.ended, false)
    await sleep(30 + 2 * FADE_LEAD * 1000 + 30)
    assert.equal(first.ended, true)
    const second_ = effects.play(hum)
    await settle()
    effects.stop({ fade: 30 })
    assert.equal(second_.ended, false)
    await sleep(30 + 2 * FADE_LEAD * 1000 + 30)
    assert.equal(second_.ended, true)
    const once = effects.playOnce({ id: 'boom', audioBuffer: await second(t) })
    await settle()
    effects.removeSound('boom')
    assert.equal(once.ended, true)
    assert.equal(effects.getSound('boom'), null)
    await t.restore()
})

test('a decode failure goes to onError as decode_failed; removeSound() while the sound loads cancels the load', async () => {
    const errors: PlayerError[] = []
    let release = (): void => {}
    const t = createTestPlayer({ onError: (error) => errors.push(error) }, {}, (environment) => ({
        ...environment,
        fetch: ((_url: string, init: { signal: AbortSignal }) => new Promise((resolve, reject) => {
            release = () => resolve({ ok: true, status: 200, headers: { get: () => null }, body: null, arrayBuffer: async () => new ArrayBuffer(16) })
            init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
        })) as unknown as Environment['fetch'],
    }))
    const context = await t.player.getAudioContext()
    context.decodeAudioData = (() => Promise.reject(new Error('EncodingError'))) as typeof context.decodeAudioData
    const effects = t.player.addSoundsChannel({ name: 'effects' })
    const broken = effects.addSound({ id: 'broken', arrayBuffer: new ArrayBuffer(16) })
    const play = effects.play(broken)
    await settle()
    assert.equal(play.ended, true)
    assert.deepEqual(errors.map((error) => error.code), ['decode_failed'])
    const slow = effects.addSound({ id: 'slow', source: { url: 'slow.wav', codec: 'wav' } })
    const loading = effects.loadSound(slow)
    await settle()
    effects.removeSound(slow)
    assert.equal(await loading, slow)
    release()
    assert.deepEqual(errors.map((error) => error.code), ['decode_failed'])
    await t.restore()
})

test('a sounds channel in fetch mode needs fetch', async () => {
    const t = createTestPlayer({}, {}, (environment) => ({ ...environment, support: { ...environment.support, fetch: false } }))
    assert.throws(() => t.player.addSoundsChannel({ name: 'effects' }), { name: 'PlayerError', code: 'not_supported' })
    assert.equal(t.player.addSoundsChannel({ name: 'effects', loadPlayerMode: 'player_mode_ajax' }).name, 'effects')
    await t.restore()
})

test('disconnect() while an effect decodes creates no other audio context', async () => {
    let contexts = 0
    const t = createTestPlayer({}, {}, (environment) => ({
        ...environment,
        isAudioAllowed: () => true,
        createAudioContext: () => {
            contexts += 1
            return environment.createAudioContext()
        },
    }))
    const effects = t.player.addSoundsChannel({ name: 'effects' })
    await (await t.player.getAudioContext()).resume()
    effects.addSound({ id: 'click', arrayBuffer: new ArrayBuffer(16) })
    effects.play('click')
    await t.player.disconnect()
    await sleep(20)
    assert.equal(contexts, 1)
    await t.restore()
})

test('a play() while the page is hidden doesn\'t cancel the automatic resume of the plays the page paused', async () => {
    const t = createTestPlayer({ visibilityWatch: true })
    const effects = t.player.addSoundsChannel({ name: 'effects' })
    const hum = effects.addSound({ id: 'hum', audioBuffer: await second(t), loop: true })
    const ding = effects.addSound({ id: 'ding', audioBuffer: await second(t) })
    effects.play(hum)
    await settle()
    t.hide(true)
    await settle()
    // a timer plays a ding while the page is hidden
    effects.play(ding)
    await settle()
    t.hide(false)
    await settle()
    assert.equal(running(t).filter((source) => source.node.buffer === hum.audioBuffer).length, 1)
    await t.restore()
})

test('a play stopped at any moment before its source starts never starts one', async () => {
    const t = createTestPlayer({}, {}, (environment) => ({ ...environment, isAudioAllowed: () => true }))
    const effects = t.player.addSoundsChannel({ name: 'effects' })
    await (await t.player.getAudioContext()).resume()
    const click = effects.addSound({ id: 'click', audioBuffer: await second(t) })
    for (let ticks = 0; ticks < 12; ticks++) {
        const play = effects.play(click)
        for (let tick = 0; tick < ticks; tick++) {
            await Promise.resolve()
        }
        const started = running(t).length
        play.stop()
        await settle()
        assert.equal(running(t).length, 0, `stopped after ${ticks} ticks`)
        // a source that had started got stopped, none started later
        assert.ok(started <= 1)
    }
    await t.restore()
})

test('a sound without a playable source fails every load, each load tries again', async () => {
    let checks = 0
    const t = createTestPlayer({}, { canPlayType: () => {
        checks += 1
        return ''
    } })
    const effects = t.player.addSoundsChannel({ name: 'effects' })
    effects.addSound({ id: 'x', source: { url: 'x.ogg', codec: 'ogg' } })
    await assert.rejects(effects.loadSound('x'), { name: 'PlayerError', code: 'no_supported_source' })
    const first = checks
    await assert.rejects(effects.loadSound('x'), { name: 'PlayerError', code: 'no_supported_source' })
    assert.ok(checks > first)
    await t.restore()
})

test('the page gets hidden while a sound loads (visibility watch): its play waits, and starts once the page shows again', async () => {
    const buffers: ((data: ArrayBuffer) => void)[] = []
    const t = createTestPlayer({ visibilityWatch: true }, {}, (environment) => ({
        ...environment,
        fetch: (() => new Promise<Response>((resolve) => {
            buffers.push((data) => { resolve({ ok: true, status: 200, headers: new Headers(), body: null, arrayBuffer: async () => data } as unknown as Response) })
        })) as typeof fetch,
    }))
    const effects = t.player.addSoundsChannel({ name: 'effects' })
    effects.addSound({ id: 'ding', source: { url: 'ding.mp3', codec: 'mp3' } })
    const ding = effects.play('ding')
    await settle()
    t.hide(true)
    buffers[0]?.(new ArrayBuffer(8))
    await sleep(20)
    assert.equal(running(t).length, 0)
    assert.equal(ding.ended, false)
    t.hide(false)
    await sleep(20)
    assert.equal(running(t).length, 1)
    await t.restore()
})
