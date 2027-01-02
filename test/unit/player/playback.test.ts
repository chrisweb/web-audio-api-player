import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createTestPlayer, cleanupPlayers, settle } from '../helpers/player.ts'
import { PlayerError } from '../../../src/errors.ts'
import {
    SOUND_STATE_STOPPED as STOPPED,
    SOUND_STATE_LOADING as LOADING,
    SOUND_STATE_PLAYING as PLAYING,
    SOUND_STATE_PAUSED as PAUSED,
    SOUND_STATE_SEEKING as SEEKING,
    PLAY_SOUND_NEXT,
} from '../../../src/constants.ts'


afterEach(cleanupPlayers)

test('play loads, starts, and resolves with the playing sound', async () => {
    const t = createTestPlayer()
    const sound = t.add('a')
    const view = await t.player.play()
    assert.equal(view, sound)
    assert.equal(sound.state, PLAYING)
    assert.equal(sound.url, 'a.mp3')
    assert.equal(sound.codec, 'mp3')
    assert.deepEqual(t.control.calls, ['load a', 'start a 0'])
    await t.restore()
})

test('play on an empty queue resolves null', async () => {
    const t = createTestPlayer()
    assert.equal(await t.player.play(), null)
    assert.equal(await t.player.pause(), null)
    assert.equal(await t.player.stop(), null)
    assert.equal(await t.player.next(), null)
    await t.restore()
})

test('play waits for the start, the sound is loading meanwhile', async () => {
    const t = createTestPlayer()
    t.control.manualLoads = true
    t.control.manualStarts = true
    const loading: number[][] = []
    const sound = t.player.addSoundToQueue({ soundAttributes: { id: 'a', source: { url: 'a.mp3' }, onLoading: (...args) => loading.push(args) } })
    let resolved = false
    const playing = t.player.play().then(() => { resolved = true })
    await settle()
    assert.equal(sound.state, LOADING)
    t.control.progress('a', 50, 100, 50)
    assert.equal(sound.loadingProgress, 50)
    assert.deepEqual(loading, [[50, 100, 50]])
    t.control.finishLoad('a')
    await settle()
    assert.equal(resolved, false)
    assert.equal(sound.state, STOPPED)
    t.control.finishStart('a')
    await playing
    assert.equal(sound.state, PLAYING)
    await t.restore()
})

test('a failed load rejects play, the sound is stopped, the next play retries', async () => {
    const t = createTestPlayer()
    const sound = t.add('a')
    t.control.nextLoadError = new PlayerError('load_failed', 'HTTP 404', { soundId: 'a' })
    await assert.rejects(t.player.play(), { name: 'PlayerError', code: 'load_failed' })
    assert.equal(sound.state, STOPPED)
    await t.player.play()
    assert.equal(sound.state, PLAYING)
    assert.deepEqual(t.control.calls, ['load a', 'load a', 'start a 0'])
    await t.restore()
})

test('a failed start rejects play and leaves the sound stopped', async () => {
    const t = createTestPlayer()
    const sound = t.add('a')
    t.control.nextStartError = new PlayerError('play_not_allowed', 'locked', { soundId: 'a' })
    await assert.rejects(t.player.play(), { name: 'PlayerError', code: 'play_not_allowed' })
    assert.equal(sound.state, STOPPED)
    await t.restore()
})

test('a sound without a supported source rejects play', async () => {
    const t = createTestPlayer({}, { canPlayType: () => '' })
    t.add('a')
    await assert.rejects(t.player.play(), { name: 'PlayerError', code: 'no_supported_source' })
    await t.restore()
})

test('playing another sound during a load: the first one never starts, its load gets aborted', async () => {
    const t = createTestPlayer()
    t.control.manualLoads = true
    const first = t.add('a')
    const second = t.add('b')
    const playingFirst = t.player.play()
    await settle()
    const playingSecond = t.player.next()
    await settle()
    t.control.finishLoad('b')
    assert.equal(await playingFirst, first)
    assert.equal(await playingSecond, second)
    assert.equal(first.state, STOPPED)
    assert.equal(second.state, PLAYING)
    assert.ok(!t.control.calls.includes('start a 0'))
    assert.equal(t.player.getCurrentSound(), second)
    await t.restore()
})

test('next twice quickly: only the last one plays', async () => {
    const t = createTestPlayer()
    t.control.manualStarts = true
    const sounds = [t.add('a'), t.add('b'), t.add('c')]
    const plays = [t.player.next(), t.player.next()]
    await settle()
    t.control.finishStart('b')
    t.control.finishStart('c')
    await Promise.all(plays)
    assert.deepEqual(sounds.map((sound) => sound.state), [STOPPED, STOPPED, PLAYING])
    await t.restore()
})

test('a start that the mode reports as interrupted leaves the sound stopped', async () => {
    const t = createTestPlayer()
    t.control.manualStarts = true
    const sound = t.add('a')
    const playing = t.player.play()
    await settle()
    t.control.finishStart('a', false)
    assert.equal(await playing, sound)
    assert.equal(sound.state, STOPPED)
    await t.restore()
})

test('pause during a start wins: the sound never plays', async () => {
    const t = createTestPlayer()
    t.control.manualStarts = true
    const sound = t.add('a')
    const playing = t.player.play()
    await settle()
    await t.player.pause()
    t.control.finishStart('a', true)
    await playing
    assert.equal(sound.state, STOPPED)
    await t.restore()
})

test('stop during a load: the sound stays stopped', async () => {
    const t = createTestPlayer()
    t.control.manualLoads = true
    const sound = t.add('a')
    const playing = t.player.play()
    await settle()
    await t.player.stop()
    assert.equal(await playing, sound)
    assert.equal(sound.state, STOPPED)
    await t.restore()
})

test('callbacks: started, paused, resumed, stopped, with their arguments', async () => {
    const t = createTestPlayer()
    const calls: string[] = []
    const sound = t.player.addSoundToQueue({
        soundAttributes: {
            id: 'a', source: { url: 'a.mp3' },
            onStarted: (offset) => calls.push(`started ${offset}`),
            onPaused: (time) => calls.push(`paused ${time}`),
            onResumed: (time) => calls.push(`resumed ${time}`),
            onStopped: (time) => calls.push(`stopped ${time}`),
        },
    })
    await t.player.play({ playTimeOffset: 2 })
    t.control.setPosition('a', 3)
    await t.player.pause()
    assert.equal(sound.state, PAUSED)
    await t.player.pause()
    await t.player.play()
    t.control.setPosition('a', 4)
    await t.player.stop()
    await t.player.stop()
    await t.player.play()
    assert.deepEqual(calls, ['started 2', 'paused 3', 'resumed 3', 'stopped 4', 'started 0'])
    assert.deepEqual(t.control.calls.filter((call) => call.startsWith('start')), ['start a 2', 'start a 3', 'start a 0'])
    await t.restore()
})

test('a callback that throws gets reported to the browser and changes nothing else', async () => {
    const reported: unknown[] = []
    const onError: unknown[] = []
    const appBug = new Error('app bug')
    const t = createTestPlayer({ onError: (error) => onError.push(error) }, {}, (environment) => ({ ...environment, reportError: (error) => reported.push(error) }))
    const sound = t.player.addSoundToQueue({ soundAttributes: { id: 'a', source: { url: 'a.mp3' }, onStarted: () => { throw appBug } } })
    await t.player.play()
    assert.equal(sound.state, PLAYING)
    assert.deepEqual(reported, [appBug])
    assert.deepEqual(onError, [])
    await t.restore()
})

test('onPlaying reports the progress while a sound plays', async () => {
    const reports: number[][] = []
    const t = createTestPlayer({ playingProgressIntervalTime: 0 })
    t.player.addSoundToQueue({ soundAttributes: { id: 'a', source: { url: 'a.mp3' }, duration: 8, onPlaying: (...args) => reports.push(args) } })
    await t.player.play()
    t.control.setPosition('a', 2)
    await new Promise((resolve) => setTimeout(resolve, 60))
    await t.player.pause()
    const count = reports.length
    await new Promise((resolve) => setTimeout(resolve, 60))
    assert.ok(count > 0)
    assert.equal(reports.length, count)
    assert.deepEqual(reports[reports.length - 1], [25, 8, 2])
    await t.restore()
})

test('onPlaying without a known duration reports 0%', async () => {
    const reports: number[][] = []
    const t = createTestPlayer({ playingProgressIntervalTime: 0 })
    t.control.loadDuration = null
    t.player.addSoundToQueue({ soundAttributes: { id: 'a', source: { url: 'a.mp3' }, onPlaying: (...args) => reports.push(args) } })
    await t.player.play()
    await new Promise((resolve) => setTimeout(resolve, 60))
    assert.deepEqual(reports[reports.length - 1], [0, 0, 0])
    await t.restore()
})

test('play of the playing sound with an offset seeks, without an offset it does nothing', async () => {
    const t = createTestPlayer()
    const sound = t.add('a')
    await t.player.play()
    await t.player.play()
    await t.player.play({ playTimeOffset: 5 })
    assert.equal(sound.state, PLAYING)
    assert.deepEqual(t.control.calls, ['load a', 'start a 0', 'seek a 5'])
    await t.restore()
})

test('seek while playing, paused and stopped; no onResumed on seeks', async () => {
    const t = createTestPlayer()
    const calls: string[] = []
    const sound = t.player.addSoundToQueue({
        soundAttributes: {
            id: 'a', source: { url: 'a.mp3' }, duration: 10,
            onSeeking: (percent, duration, time) => calls.push(`seeking ${percent} ${duration} ${time}`),
            onResumed: () => calls.push('resumed'),
        },
    })
    await t.player.setPositionInSeconds(2)
    assert.equal(sound.getCurrentTime(), 2)
    await t.player.play()
    assert.deepEqual(t.control.calls.slice(-1), ['start a 2'])
    await t.player.setPosition(50)
    assert.equal(sound.state, PLAYING)
    assert.equal(sound.getCurrentTime(), 5)
    await t.player.pause()
    await t.player.setPositionInSeconds(7)
    await t.player.play()
    assert.deepEqual(t.control.calls.slice(-1), ['start a 7'])
    await t.player.setPositionInSeconds(15)
    assert.deepEqual(calls, ['seeking 20 10 2', 'seeking 50 10 5', 'seeking 70 10 7', 'resumed', 'seeking 99 10 9.9'])
    await t.restore()
})

test('pause during a seek: paused, resumes at the seek target', async () => {
    const t = createTestPlayer()
    const sound = t.add('a', { duration: 10 })
    await t.player.play()
    const seeking = t.player.setPositionInSeconds(6)
    await t.player.pause()
    await seeking
    assert.equal(sound.state, PAUSED)
    await t.player.play()
    assert.deepEqual(t.control.calls.slice(-1), ['start a 6'])
    await t.restore()
})

test('setPosition without a known duration loads first', async () => {
    const t = createTestPlayer()
    const sound = t.add('a')
    await t.player.setPosition(25)
    assert.deepEqual(t.control.calls, ['load a'])
    assert.equal(sound.getCurrentTime(), 2.5)
    await t.restore()
})

test('positions out of range reject', async () => {
    const t = createTestPlayer()
    t.add('a')
    for (const percent of [-1, 101, Number.NaN]) {
        await assert.rejects(t.player.setPosition(percent), { name: 'PlayerError', code: 'invalid_argument' })
    }
    await assert.rejects(t.player.setPositionInSeconds(-1), { name: 'PlayerError', code: 'invalid_argument' })
    await t.restore()
})

test('positions on an empty queue do nothing', async () => {
    const t = createTestPlayer()
    await t.player.setPosition(50)
    await t.player.setPositionInSeconds(5)
    await t.restore()
})

test('getCurrentTime is always a number', async () => {
    const t = createTestPlayer()
    const sound = t.add('a')
    assert.equal(sound.getCurrentTime(), 0)
    await t.player.play()
    t.control.setPosition('a', 1.25)
    assert.equal(sound.getCurrentTime(), 1.25)
    await t.player.stop()
    assert.equal(sound.getCurrentTime(), 0)
    await t.restore()
})

test('the next sound by constant and by id', async () => {
    const t = createTestPlayer()
    t.add('a')
    const b = t.add('b')
    assert.equal(await t.player.play({ whichSound: PLAY_SOUND_NEXT }), b)
    assert.equal(await t.player.play({ whichSound: 'missing' }), null)
    await t.restore()
})

test('a start that fails after a newer action resolves with the sound', async () => {
    const t = createTestPlayer()
    t.control.manualStarts = true
    const sound = t.add('a')
    const playing = t.player.play()
    await settle()
    await t.player.pause()
    t.control.failStart('a', new PlayerError('play_not_allowed', 'locked'))
    assert.equal(await playing, sound)
    await t.restore()
})

test('errors of a mode that are not PlayerErrors become load_failed', async () => {
    const t = createTestPlayer()
    t.add('a')
    t.control.nextStartError = 'a string'
    await assert.rejects(t.player.play(), { name: 'PlayerError', code: 'load_failed', message: 'a string', soundId: 'a' })
    t.control.nextStartError = new Error('an error')
    await assert.rejects(t.player.play(), { name: 'PlayerError', code: 'load_failed', message: 'an error' })
    await t.restore()
})

test('ajax mode plays a given array buffer without a url', async () => {
    const t = createTestPlayer({ loadPlayerMode: 'player_mode_ajax' })
    const withBuffer = t.player.addSoundToQueue({ soundAttributes: { id: 'a', arrayBuffer: new ArrayBuffer(8) } })
    const withSource = t.add('b')
    await t.player.play()
    assert.equal(withBuffer.state, PLAYING)
    assert.equal(withBuffer.url, null)
    await t.player.next()
    assert.equal(withSource.url, 'b.mp3')
    await t.restore()
})

test('positions while the duration is unknown', async () => {
    const t = createTestPlayer()
    t.control.loadDuration = null
    const seeks: number[][] = []
    const sound = t.player.addSoundToQueue({ soundAttributes: { id: 'a', source: { url: 'a.mp3' }, seekPercentage: 50, onSeeking: (...args) => seeks.push(args) } })
    await t.player.setPositionInSeconds(3)
    await t.player.setPosition(50)
    assert.equal(sound.getCurrentTime(), 0)
    await t.player.loadSound(sound, 'after_loading_seek')
    assert.deepEqual(seeks, [[0, 0, 3], [0, 0, 0], [0, 0, 0]])
    await t.restore()
})

test('pause during a seek keeps the seek target, also before the mode reports it (buffer mode)', async () => {
    const t = createTestPlayer()
    t.control.lazySeek = true
    const sound = t.add('a', { duration: 10 })
    await t.player.play()
    t.control.setPosition('a', 0.3)
    const seeking = t.player.setPositionInSeconds(6)
    await t.player.pause()
    await seeking
    assert.equal(sound.state, PAUSED)
    assert.equal(sound.getCurrentTime(), 6)
    await t.player.play()
    assert.deepEqual(t.control.calls.slice(-1), ['start a 6'])
    await t.restore()
})

test('while a seek is pending the current time is the seek target, progress reports wait for the seek', async () => {
    const reports: number[][] = []
    const t = createTestPlayer({ playingProgressIntervalTime: 0 })
    t.control.lazySeek = true
    const sound = t.player.addSoundToQueue({ soundAttributes: { id: 'a', source: { url: 'a.mp3' }, duration: 10, onPlaying: (...args) => reports.push(args) } })
    await t.player.play()
    t.control.setPosition('a', 0.3)
    const seeking = t.player.setPositionInSeconds(6)
    const before = reports.length
    await new Promise((resolve) => setTimeout(resolve, 15))
    assert.equal(sound.state, SEEKING)
    assert.equal(sound.getCurrentTime(), 6)
    assert.equal(reports.length, before)
    await seeking
    await new Promise((resolve) => setTimeout(resolve, 15))
    assert.deepEqual(reports[reports.length - 1], [60, 10, 6])
    await t.restore()
})

test('loadSound() and setPosition() that a newer action interrupts resolve instead of rejecting with an AbortError', async () => {
    const t = createTestPlayer()
    t.control.manualLoads = true
    const a = t.add('a')
    t.add('b')
    const loading = t.player.loadSound(a)
    const seeking = t.player.setPosition(50)
    const next = t.player.next()
    await settle()
    t.control.finishLoad('b')
    assert.equal(await loading, a)
    assert.equal(await seeking, undefined)
    await next
    await t.restore()
})

test('one shared audio element (a mode that cannot preload): loadSound() of another sound stops the current sound first', async () => {
    const t = createTestPlayer()
    t.control.preloads = false
    const stopped: number[] = []
    const a = t.add('a', { onStopped: (position: number) => stopped.push(position) })
    const b = t.add('b')
    await t.player.play()
    t.control.setPosition('a', 2)
    await t.player.loadSound(b)
    assert.equal(a.state, STOPPED)
    assert.deepEqual(stopped, [2])
    await t.player.play()
    assert.equal(a.state, PLAYING)
    // a mode that preloads keeps playing
    t.control.preloads = true
    await t.player.loadSound(b)
    assert.equal(a.state, PLAYING)
    await t.restore()
})

test('one shared audio element: loadSound() of another sound while play() of the current one is pending, the current sound does not start', async () => {
    const t = createTestPlayer()
    t.control.preloads = false
    const a = t.add('a')
    const b = t.add('b')
    const playing = t.player.play()
    const loading = t.player.loadSound(b)
    assert.equal(await playing, a)
    assert.equal(await loading, b)
    assert.equal(a.state, STOPPED)
    assert.equal(t.control.calls.some((call) => call.startsWith('start')), false)
    await t.restore()
})

test('play() starts the audio context while the user interaction is in progress, before the sound loads (Safari)', async () => {
    let inInteraction = false
    const t = createTestPlayer({}, {}, (environment) => ({
        ...environment,
        createAudioContext: () => {
            const context = environment.createAudioContext()
            const resume = context.resume.bind(context)
            // Safari allows resume() only during the user interaction
            context.resume = () => inInteraction ? resume() : new Promise(() => {})
            return context
        },
        isAudioAllowed: () => inInteraction ? true : null,
        setTimeout: (callback) => { callback(); return 0 },
    }))
    t.control.manualLoads = true
    const sound = t.add('a')
    inInteraction = true
    const playing = t.player.play()
    inInteraction = false
    await settle()
    t.control.finishLoad('a')
    await playing
    assert.equal(sound.state, PLAYING)
    await t.restore()
})

test('loadSound() and setPosition() still reject when the load fails', async () => {
    const t = createTestPlayer()
    const a = t.add('a')
    t.control.nextLoadError = new PlayerError('load_failed', 'not found', { soundId: 'a' })
    await assert.rejects(t.player.loadSound(a), { name: 'PlayerError', code: 'load_failed' })
    t.control.nextLoadError = new PlayerError('decode_failed', 'broken', { soundId: 'a' })
    await assert.rejects(t.player.setPosition(50), { name: 'PlayerError', code: 'decode_failed' })
    await t.restore()
})

test('a setPosition() while play({ playTimeOffset }) loads wins: the last call', async () => {
    const t = createTestPlayer()
    t.control.manualLoads = true
    t.add('a')
    const playing = t.player.play({ playTimeOffset: 3 })
    await settle()
    await t.player.setPositionInSeconds(6)
    t.control.finishLoad('a')
    await playing
    assert.deepEqual(t.control.calls.filter((call) => call.startsWith('start')), ['start a 6'])
    await t.restore()
})

test('a superseded play() resolves, also when its audio context did not start', async () => {
    const t = createTestPlayer({}, {}, (environment) => ({
        ...environment,
        createAudioContext: () => {
            const context = environment.createAudioContext()
            context.resume = () => new Promise(() => {})
            return context
        },
        // the browser says no: resume() rejects with play_not_allowed right away
        isAudioAllowed: () => false,
    }))
    t.control.manualLoads = true
    const sound = t.add('a')
    const playing = t.player.play()
    await settle()
    await t.player.pause()
    t.control.finishLoad('a')
    assert.equal(await playing, sound)
    await t.restore()
})

test('play() right after a stop() that cancelled the load of the sound: it loads again and plays (React Strict Mode runs effects twice)', async () => {
    const t = createTestPlayer()
    t.control.manualLoads = true
    const sound = t.add('a')
    const first = t.player.play()
    const stopping = t.player.stop()
    const second = t.player.play()
    await settle()
    // the cancelled load ended meanwhile: it changes nothing for the new one
    assert.equal(sound.state, LOADING)
    t.control.finishLoad('a')
    await Promise.all([first, stopping, second])
    assert.equal(sound.state, PLAYING)
    assert.deepEqual(t.control.calls.filter((call) => call.startsWith('load') || call.startsWith('start')), ['load a', 'load a', 'start a 0'])
    await t.restore()
})

test('play() of a sound, of another one and of the first one again while they load: the first one plays', async () => {
    const t = createTestPlayer()
    t.control.manualLoads = true
    const a = t.add('a')
    const b = t.add('b')
    const plays = [t.player.play({ whichSound: 'a' }), t.player.play({ whichSound: 'b' }), t.player.play({ whichSound: 'a' })]
    await settle()
    t.control.finishLoad('a')
    await Promise.all(plays)
    assert.deepEqual([a.state, b.state], [PLAYING, STOPPED])
    await t.restore()
})

test('an audio element paused from outside (the browser, a headset button): the sound is paused, with onPaused, the next play() resumes it', async () => {
    const t = createTestPlayer()
    const calls: string[] = []
    const sound = t.add('a', { onPaused: (position: number) => calls.push(`paused ${position}`), onResumed: (position: number) => calls.push(`resumed ${position}`) })
    await t.player.play()
    t.control.setPosition('a', 3)
    t.control.outside('a', false)
    assert.equal(sound.state, PAUSED)
    assert.equal(sound.getCurrentTime(), 3)
    await t.player.play()
    assert.equal(sound.state, PLAYING)
    assert.deepEqual(calls, ['paused 3', 'resumed 3'])
    assert.deepEqual(t.control.calls.filter((call) => call.startsWith('start')), ['start a 0', 'start a 3'])
    await t.restore()
})

test('an audio element that plays again from outside (iOS after a phone call, the lock screen): the sound plays, at full gain, with onResumed', async () => {
    const t = createTestPlayer()
    const calls: string[] = []
    const sound = t.add('a', { onPaused: () => calls.push('paused'), onResumed: (position: number) => calls.push(`resumed ${position}`) })
    await t.player.play()
    // (the fade of the pause left its gain at 0)
    await t.player.pause({ fade: 20 })
    t.control.setPosition('a', 4)
    t.control.outside('a', true)
    await settle()
    assert.equal(sound.state, PLAYING)
    assert.deepEqual(calls, ['paused', 'resumed 4'])
    const automation = await t.automationOf('a')
    assert.equal(automation[automation.length - 1]?.[1], 1)
    // a sound that stopped stays stopped
    await t.player.stop()
    t.control.outside('a', true)
    assert.equal(sound.state, STOPPED)
    await t.restore()
})

test('an audio element that plays again from outside starts the audio context again, suspended since another channel stopped', async () => {
    const t = createTestPlayer()
    t.add('a')
    const voices = t.player.addQueueChannel({ name: 'voices' })
    voices.addSoundToQueue({ soundAttributes: { id: 'v', source: { url: 'v.mp3', codec: 'mp3' } } })
    await t.player.play()
    await t.player.pause()
    await voices.play()
    await voices.stop()
    const context = await t.player.getAudioContext()
    assert.equal(context.state, 'suspended')
    t.control.outside('a', true)
    await settle()
    assert.equal(context.state, 'running')
    await t.restore()
})

test('an audio element paused from outside while stop({ fade }) fades it out: it still stops', async () => {
    const t = createTestPlayer()
    const calls: string[] = []
    const sound = t.add('a', { onPaused: () => calls.push('paused'), onStopped: () => calls.push('stopped') })
    await t.player.play()
    const stopping = t.player.stop({ fade: 20 })
    t.control.outside('a', false)
    await stopping
    assert.equal(sound.state, STOPPED)
    assert.deepEqual(calls, ['stopped'])
    await t.restore()
})

test('an audio element paused from outside while a crossfade replaces its sound: it stops, the new sound plays', async () => {
    const t = createTestPlayer({ fade: 50 })
    const a = t.add('a')
    const b = t.add('b')
    await t.player.play()
    t.control.manualLoads = true
    const playing = t.player.next()
    await settle()
    t.control.outside('a', false)
    assert.equal(a.state, STOPPED)
    t.control.finishLoad('b')
    await playing
    assert.equal(b.state, PLAYING)
    await t.restore()
})
