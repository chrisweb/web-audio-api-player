import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createBufferMode } from '../../../src/modes/buffer.ts'
import { createAudioGraph, createChannelGraph } from '../../../src/audio-graph.ts'
import { browserEnvironment } from '../../../src/environment.ts'
import { createSoundRecord } from '../../../src/sound.ts'
import { PlayerError } from '../../../src/errors.ts'
import type { Loader } from '../../../src/modes/xhr-loader.ts'
import type { SoundAttributes } from '../../../src/types.ts'
import { installBrowser } from '../helpers/browser.ts'

async function setup(loader: Loader = async (_url, _signal, onProgress) => { onProgress(100, 8, 8); return new ArrayBuffer(8) }) {
    const browser = installBrowser()
    const graph = createAudioGraph(browserEnvironment(browser.globals), { gain: 1, volumeTransitionTime: 100, resumeTimeout: 1000 })
    const context = await graph.getContext()
    let now = 0
    Object.defineProperty(context, 'currentTime', { get: () => now })
    const sources: AudioBufferSourceNode[] = []
    const startCalls: number[][] = []
    const createBufferSource = context.createBufferSource.bind(context)
    context.createBufferSource = () => {
        const source = createBufferSource()
        const start = source.start.bind(source)
        source.start = (when?: number, offset?: number) => { startCalls.push([when ?? 0, offset ?? 0]); start(when, offset) }
        sources.push(source)
        return source
    }
    const mode = createBufferMode(createChannelGraph(graph, { gain: 1, volumeTransitionTime: 100 }), loader)
    return {
        mode, graph, context, sources, startCalls,
        setTime: (seconds: number) => { now = seconds },
        sound: (attributes: SoundAttributes = {}) => {
            const record = createSoundRecord({ id: 's', ...attributes }, () => 'id')
            record.url = '/s.wav'
            return record
        },
        restore: async () => { mode.dispose(); await graph.dispose(); await browser.restore() },
    }
}

const signal = () => new AbortController().signal
const ended = (source: AudioBufferSourceNode | undefined) => source?.onended?.call(source, new Event('ended'))

test('loads, decodes and reports the progress', async () => {
    const t = await setup()
    const sound = t.sound()
    const progress: number[][] = []
    assert.equal(t.mode.isLoaded(sound), false)
    await t.mode.load(sound, signal(), (...args) => progress.push(args))
    assert.equal(t.mode.isLoaded(sound), true)
    assert.ok(sound.audioBuffer !== null)
    assert.equal(sound.duration, sound.audioBuffer?.duration)
    assert.equal(sound.loadingProgress, 100)
    assert.ok(sound.arrayBuffer instanceof ArrayBuffer)
    assert.deepEqual(progress, [[100, 8, 8]])
    await t.restore()
})

test('a given array buffer gets decoded without loading, a given audio buffer needs nothing', async () => {
    let loads = 0
    const t = await setup(async () => { loads += 1; return new ArrayBuffer(8) })
    const fromArrayBuffer = t.sound({ arrayBuffer: new ArrayBuffer(8), duration: 99 })
    await t.mode.load(fromArrayBuffer, signal(), () => {})
    assert.equal(loads, 0)
    assert.equal(fromArrayBuffer.duration, 99)
    const audioBuffer = fromArrayBuffer.audioBuffer as AudioBuffer
    const fromAudioBuffer = t.sound({ audioBuffer })
    assert.equal(t.mode.isLoaded(fromAudioBuffer), true)
    await t.mode.load(fromAudioBuffer, signal(), () => {})
    assert.equal(loads, 0)
    await t.restore()
})

test('load and decode errors carry the sound id', async () => {
    const t = await setup(() => Promise.reject(new PlayerError('load_failed', 'HTTP 404')))
    await assert.rejects(t.mode.load(t.sound(), signal(), () => {}), { name: 'PlayerError', code: 'load_failed', soundId: 's' })
    t.context.decodeAudioData = () => Promise.reject(new Error('EncodingError'))
    await assert.rejects(t.mode.load(t.sound({ arrayBuffer: new ArrayBuffer(8) }), signal(), () => {}), { name: 'PlayerError', code: 'decode_failed', soundId: 's' })
    const otherError = new Error('something else')
    const failing = await setup(() => Promise.reject(otherError))
    await assert.rejects(failing.mode.load(failing.sound(), signal(), () => {}), otherError)
    await failing.restore()
    await t.restore()
})

test('a sound without url and without buffers has no source', async () => {
    const t = await setup()
    const sound = t.sound()
    sound.url = null
    await assert.rejects(t.mode.load(sound, signal(), () => {}), { name: 'PlayerError', code: 'no_supported_source' })
    await t.restore()
})

test('an aborted load rejects with an AbortError', async () => {
    const t = await setup()
    const controller = new AbortController()
    controller.abort()
    await assert.rejects(t.mode.load(t.sound({ arrayBuffer: new ArrayBuffer(8) }), controller.signal, () => {}), { name: 'AbortError' })
    const late = new AbortController()
    const decode = t.context.decodeAudioData.bind(t.context)
    t.context.decodeAudioData = (data: ArrayBuffer) => { late.abort(); return decode(data) }
    await assert.rejects(t.mode.load(t.sound({ arrayBuffer: new ArrayBuffer(8) }), late.signal, () => {}), { name: 'AbortError' })
    await t.restore()
})

test('start at a position, positions while playing, pause and resume', async () => {
    const t = await setup()
    const sound = t.sound()
    await t.mode.load(sound, signal(), () => {})
    t.setTime(10)
    assert.equal(await t.mode.start(sound, 2, () => {}), true)
    assert.deepEqual(t.startCalls, [[0, 2]])
    t.setTime(11.5)
    assert.equal(t.mode.getPosition(sound), 3.5)
    assert.equal(t.mode.pause(sound), 3.5)
    sound.position = 3.5
    assert.equal(t.mode.getPosition(sound), 3.5)
    await t.mode.start(sound, 3.5, () => {})
    assert.deepEqual(t.startCalls[1], [0, 3.5])
    await t.restore()
})

test('a looping sound reports its position within the sound', async () => {
    const t = await setup()
    // a 4 second buffer: the source node loops over the buffer's length
    const sound = t.sound({ loop: true, audioBuffer: t.context.createBuffer(1, 4 * 22050, 22050) })
    await t.mode.start(sound, 3, () => {})
    t.setTime(2)
    assert.equal(t.mode.getPosition(sound), 1)
    assert.equal(t.sources[0]?.loop, true)
    await t.restore()
})

test('only the real end calls onEnded, never a source node the mode stopped', async () => {
    const t = await setup()
    const sound = t.sound()
    await t.mode.load(sound, signal(), () => {})
    let endings = 0
    await t.mode.start(sound, 0, () => { endings += 1 })
    t.mode.pause(sound)
    ended(t.sources[0])
    assert.equal(endings, 0)
    await t.mode.start(sound, 0, () => { endings += 1 })
    await t.mode.seek(sound, 1)
    ended(t.sources[1])
    assert.equal(endings, 0)
    assert.deepEqual(t.startCalls[2], [0, 1])
    ended(t.sources[2])
    assert.equal(endings, 1)
    await t.restore()
})

test('seeking a sound that is not playing starts nothing', async () => {
    const t = await setup()
    const sound = t.sound()
    await t.mode.load(sound, signal(), () => {})
    await t.mode.seek(sound, 2)
    assert.equal(t.sources.length, 0)
    await t.restore()
})

test('a stop during start wins: nothing plays', async () => {
    const t = await setup()
    const sound = t.sound()
    await t.mode.load(sound, signal(), () => {})
    const starting = t.mode.start(sound, 0, () => {})
    t.mode.stop(sound)
    assert.equal(await starting, false)
    assert.equal(t.sources.length, 0)
    await t.restore()
})

test('applySettings changes loop and gain of the playing sound', async () => {
    const t = await setup()
    const sound = t.sound()
    t.mode.applySettings(sound)
    await t.mode.load(sound, signal(), () => {})
    await t.mode.start(sound, 0, () => {})
    sound.loop = true
    sound.gain = 0.4
    t.mode.applySettings(sound)
    assert.equal(t.sources[0]?.loop, true)
    t.mode.stop(sound)
    t.mode.applySettings(sound)
    await t.restore()
})

test('dispose stops what plays', async () => {
    const t = await setup()
    const sound = t.sound()
    await t.mode.load(sound, signal(), () => {})
    let endings = 0
    await t.mode.start(sound, 0, () => { endings += 1 })
    t.mode.dispose()
    ended(t.sources[0])
    assert.equal(endings, 0)
    assert.equal(t.mode.getPosition(sound), 0)
    await t.restore()
})

test('release() stops the sound and forgets it: its gain node gets disconnected, a new start builds new nodes', async () => {
    const t = await setup()
    const gains: GainNode[] = []
    const createGain = t.context.createGain.bind(t.context)
    t.context.createGain = () => { const gain = createGain(); gains.push(gain); return gain }
    const sound = t.sound()
    await t.mode.load(sound, signal(), () => {})
    let endings = 0
    await t.mode.start(sound, 0, () => { endings += 1 })
    const soundGain = gains[gains.length - 1] as GainNode
    let disconnected = 0
    soundGain.disconnect = (() => { disconnected += 1 }) as typeof soundGain.disconnect
    t.mode.release(sound)
    ended(t.sources[0])
    assert.equal(endings, 0)
    assert.equal(disconnected, 1)
    const count = gains.length
    await t.mode.start(sound, 0, () => {})
    // its output and its gain
    assert.equal(gains.length, count + 2)
    await t.restore()
})

test('pause, seek, stop and release of a sound the mode never started change nothing', async () => {
    const t = await setup()
    const sound = t.sound()
    sound.position = 4
    assert.equal(t.mode.pause(sound), 4)
    await t.mode.seek(sound, 2)
    t.mode.stop(sound)
    t.mode.release(sound)
    assert.equal(t.mode.getPosition(sound), 4)
    assert.equal(t.sources.length, 0)
    await t.restore()
})

test('decoding works with a context that only has the callbacks (Safari before 14.1, the webkitAudioContext browsers)', async () => {
    const t = await setup()
    const decoded = t.context.createBuffer(1, 44100, 44100)
    t.context.decodeAudioData = ((_data: ArrayBuffer, success?: (buffer: AudioBuffer) => void) => {
        setTimeout(() => success?.(decoded), 0)
        return undefined
    }) as unknown as typeof t.context.decodeAudioData
    const sound = t.sound({ arrayBuffer: new ArrayBuffer(8) })
    await t.mode.load(sound, signal(), () => {})
    assert.equal(sound.audioBuffer, decoded)
    assert.equal(sound.duration, 1)
    // a failed decode calls the error callback, old Safari without an error object
    t.context.decodeAudioData = ((_data: ArrayBuffer, _success?: unknown, failure?: (error: unknown) => void) => {
        setTimeout(() => failure?.(null), 0)
        return undefined
    }) as unknown as typeof t.context.decodeAudioData
    await assert.rejects(t.mode.load(t.sound({ arrayBuffer: new ArrayBuffer(8) }), signal(), () => {}), { name: 'PlayerError', code: 'decode_failed', soundId: 's' })
    await t.restore()
})
