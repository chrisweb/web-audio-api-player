import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createSoundRecord, createSoundView, createIdGenerator } from '../../src/sound.ts'
import type { SoundRecord } from '../../src/sound.ts'
import { SOUND_STATE_STOPPED, SOUND_STATE_PLAYING } from '../../src/constants.ts'

const fixedId = () => 'generated'
const noActions = { getCurrentTime: () => 0, setLoop: () => {}, setGain: () => {} }

test('a record from minimal attributes', () => {
    const record = createSoundRecord({ source: { url: 'a.mp3', codec: 'mp3' } }, fixedId)
    assert.equal(record.id, 'generated')
    assert.deepEqual(record.sources, [{ url: 'a.mp3', codec: 'mp3' }])
    assert.equal(record.state, SOUND_STATE_STOPPED)
    assert.equal(record.loop, false)
    assert.equal(record.gain, 1)
    assert.equal(record.duration, null)
    assert.equal(record.durationSetManually, false)
    assert.equal(record.position, 0)
    assert.equal(record.seekPercentage, 0)
    assert.equal(record.hasStarted, false)
    assert.equal(record.loadingProgress, 0)
    assert.equal(record.url, null)
    assert.equal(record.audioBuffer, null)
    assert.equal(record.audioElement, null)
    assert.deepEqual(record.callbacks, {})
})

test('a record from full attributes', () => {
    const onEnded = () => {}
    const arrayBuffer = new ArrayBuffer(8)
    const record = createSoundRecord({
        id: 7, source: [{ url: 'a.mp3' }, { url: 'a.ogg' }], loop: true, gain: 0.5, duration: 12, seekPercentage: 25,
        arrayBuffer, onEnded, onLoading: 'not a function' as unknown as () => void,
    }, fixedId)
    assert.equal(record.id, 7)
    assert.equal(record.sources.length, 2)
    assert.equal(record.loop, true)
    assert.equal(record.gain, 0.5)
    assert.equal(record.duration, 12)
    assert.equal(record.durationSetManually, true)
    assert.equal(record.seekPercentage, 25)
    assert.equal(record.arrayBuffer, arrayBuffer)
    assert.deepEqual(record.callbacks, { onEnded })
})

test('an audioBuffer attribute sets the duration and the loading progress', () => {
    const audioBuffer = { duration: 3 } as AudioBuffer
    const record = createSoundRecord({ audioBuffer }, fixedId)
    assert.equal(record.audioBuffer, audioBuffer)
    assert.equal(record.duration, 3)
    assert.equal(record.loadingProgress, 100)
    assert.equal(createSoundRecord({ audioBuffer, duration: 5 }, fixedId).duration, 5)
})

test('the view is live and read-only', () => {
    const record: SoundRecord = createSoundRecord({ id: 'a', source: { url: 'a.mp3' } }, fixedId)
    const view = createSoundView(record, { ...noActions, getCurrentTime: () => 1.5 })
    assert.equal(view.state, SOUND_STATE_STOPPED)
    record.state = SOUND_STATE_PLAYING
    record.duration = 9
    record.loadingProgress = 40
    record.playedTimePercentage = 10
    record.url = '/a.mp3'
    record.codec = 'mp3'
    assert.equal(view.state, SOUND_STATE_PLAYING)
    assert.equal(view.duration, 9)
    assert.equal(view.getDuration(), 9)
    assert.equal(view.loadingProgress, 40)
    assert.equal(view.playedTimePercentage, 10)
    assert.equal(view.url, '/a.mp3')
    assert.equal(view.codec, 'mp3')
    assert.equal(view.id, 'a')
    assert.equal(view.source, record.sources)
    assert.equal(view.loop, false)
    assert.equal(view.getLoop(), false)
    assert.equal(view.gain, 1)
    assert.equal(view.audioBuffer, null)
    assert.equal(view.audioElement, null)
    assert.equal(view.getCurrentTime(), 1.5)
    assert.throws(() => { (view as { state: string }).state = 'x' }, TypeError)
    assert.throws(() => { (view as { duration: number }).duration = 1 }, TypeError)
})

test('setLoop and setGain go through the player', () => {
    const calls: string[] = []
    const record = createSoundRecord({}, fixedId)
    const view = createSoundView(record, {
        getCurrentTime: () => 0,
        setLoop: (loop) => { calls.push(`loop ${loop}`) },
        setGain: (gain) => { calls.push(`gain ${gain}`) },
    })
    view.setLoop(true)
    view.setGain(0.3)
    assert.deepEqual(calls, ['loop true', 'gain 0.3'])
})

test('setDuration marks the duration as set manually, NaN is ignored', () => {
    const record = createSoundRecord({}, fixedId)
    const view = createSoundView(record, noActions)
    view.setDuration(Number.NaN)
    assert.equal(record.duration, null)
    view.setDuration(42)
    assert.equal(record.duration, 42)
    assert.equal(record.durationSetManually, true)
})

test('generated ids are unique', () => {
    const generateId = createIdGenerator()
    const generated = new Set(Array.from({ length: 1000 }, generateId))
    assert.equal(generated.size, 1000)
    assert.notEqual(createIdGenerator()(), createIdGenerator()())
})
