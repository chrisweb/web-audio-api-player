import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createAudioElementMode } from '../../../src/modes/audio-element.ts'
import { createAudioGraph, createChannelGraph } from '../../../src/audio-graph.ts'
import { browserEnvironment } from '../../../src/environment.ts'
import { createSoundRecord } from '../../../src/sound.ts'
import type { SoundAttributes } from '../../../src/types.ts'
import { installBrowser } from '../helpers/browser.ts'

type PlayBehaviour = () => Promise<void>

async function setup(modeOptions: { addAudioElementsToDom?: boolean, crossOrigin?: 'anonymous' | 'use-credentials' } = {}) {
    const browser = installBrowser()
    const environment = browserEnvironment(browser.globals)
    const graph = createAudioGraph(environment, { gain: 1, volumeTransitionTime: 100, resumeTimeout: 1000 })
    const context = await graph.getContext()
    const connections: string[] = []
    let sourceNode: MediaElementAudioSourceNode | null = null
    const createMediaElementSource = context.createMediaElementSource.bind(context)
    context.createMediaElementSource = (element: HTMLMediaElement) => {
        const node = createMediaElementSource(element)
        node.connect = ((destination: AudioNode) => { connections.push(`connect ${gainName(destination)}`); return destination }) as typeof node.connect
        node.disconnect = ((destination?: AudioNode) => { connections.push(`disconnect ${destination === undefined ? 'all' : gainName(destination)}`) }) as typeof node.disconnect
        sourceNode = node
        return node
    }
    const gainNames = new Map<AudioNode, string>()
    const gainName = (node: AudioNode) => gainNames.get(node) ?? 'unknown'
    const createGain = context.createGain.bind(context)
    let gainCount = 0
    context.createGain = () => {
        const gain = createGain()
        const name = `gain${gainCount++}`
        gainNames.set(gain, name)
        const disconnect = gain.disconnect.bind(gain)
        gain.disconnect = ((...args: []) => { connections.push(`${name} disconnected`); disconnect(...args) }) as typeof gain.disconnect
        return gain
    }
    // the mode has two elements: the one that loaded last is the one the tests talk to
    const elements: HTMLAudioElement[] = []
    let element: HTMLAudioElement | null = null
    let playBehaviour: PlayBehaviour = () => Promise.resolve()
    let duration = Number.NaN
    let buffered: [number, number][] = []
    const loads: string[] = []
    // every position the mode set on an element (a seek)
    const seeks: number[] = []
    const createAudioElement = environment.createAudioElement
    const testEnvironment = {
        ...environment,
        createAudioElement: () => {
            const created = createAudioElement()
            created.play = () => playBehaviour()
            created.load = () => {
                loads.push(created.src)
                element = created
            }
            Object.defineProperty(created, 'duration', { get: () => duration })
            Object.defineProperty(created, 'buffered', { get: () => ({ length: buffered.length, start: (i: number) => buffered[i]?.[0], end: (i: number) => buffered[i]?.[1] }) })
            let currentTime = 0
            Object.defineProperty(created, 'currentTime', {
                get: () => currentTime,
                set: (value: number) => {
                    seeks.push(value)
                    currentTime = value
                },
            })
            elements.push(created)
            element ??= created
            return created
        },
    }
    const mode = createAudioElementMode(createChannelGraph(graph, { gain: 1, volumeTransitionTime: 100 }), testEnvironment, { addAudioElementsToDom: modeOptions.addAudioElementsToDom ?? false, crossOrigin: modeOptions.crossOrigin ?? 'anonymous', elementId: 'web-audio-api-player' })
    return {
        mode, graph, browser, connections, loads, elements, seeks,
        get element() { return element as HTMLAudioElement },
        get sourceNode() { return sourceNode },
        fire: (type: string) => element?.dispatchEvent(new browser.window.Event(type) as unknown as Event),
        setPlay: (behaviour: PlayBehaviour) => { playBehaviour = behaviour },
        setDuration: (seconds: number) => { duration = seconds },
        setBuffered: (ranges: [number, number][]) => { buffered = ranges },
        sound: (id: string, attributes: SoundAttributes = {}) => {
            const record = createSoundRecord({ id, ...attributes }, () => id)
            record.url = `/${id}.mp3`
            return record
        },
        restore: async () => { mode.dispose(); await graph.dispose(); await browser.restore() },
    }
}

const signal = () => new AbortController().signal
const domError = (name: string) => new browserDomException(name)
class browserDomException extends Error { constructor(name: string) { super(name); this.name = name } }

async function loaded(t: Awaited<ReturnType<typeof setup>>, id: string, attributes: SoundAttributes = {}) {
    const sound = t.sound(id, attributes)
    const loading = t.mode.load(sound, signal(), () => {})
    t.fire('canplaythrough')
    await loading
    return sound
}

test('load sets the source, waits for canplaythrough and reports the progress', async () => {
    const t = await setup({ crossOrigin: 'use-credentials' })
    const sound = t.sound('a')
    const progress: number[][] = []
    const loading = t.mode.load(sound, signal(), (...args) => progress.push(args))
    assert.equal(t.mode.isLoaded(sound), false)
    assert.equal(t.element.crossOrigin, 'use-credentials')
    assert.equal(t.element.id, 'web-audio-api-player')
    assert.equal(sound.audioElement, t.element)
    assert.ok(t.loads[0]?.endsWith('/a.mp3'))
    t.fire('progress')
    t.setDuration(10)
    t.setBuffered([[0, 2.5]])
    t.fire('progress')
    t.fire('canplaythrough')
    await loading
    assert.deepEqual(progress, [[25, 10, 2.5]])
    assert.equal(sound.loadingProgress, 25)
    assert.equal(sound.duration, 10)
    assert.equal(t.mode.isLoaded(sound), true)
    await t.restore()
})

test('a duration set manually stays, also for the progress', async () => {
    const t = await setup()
    const sound = t.sound('a', { duration: 20 })
    const progress: number[][] = []
    const loading = t.mode.load(sound, signal(), (...args) => progress.push(args))
    t.setDuration(10)
    t.setBuffered([[0, 5]])
    t.fire('progress')
    t.fire('canplaythrough')
    await loading
    assert.equal(sound.duration, 20)
    assert.deepEqual(progress, [[25, 20, 5]])
    await t.restore()
})

test('an element error rejects with load_failed', async () => {
    const t = await setup()
    const loading = t.mode.load(t.sound('a'), signal(), () => {})
    t.fire('error')
    await assert.rejects(loading, { name: 'PlayerError', code: 'load_failed', soundId: 'a' })
    await t.restore()
})

test('an aborted load rejects with an AbortError and ignores later events', async () => {
    const t = await setup()
    const controller = new AbortController()
    const sound = t.sound('a')
    const loading = t.mode.load(sound, controller.signal, () => {})
    controller.abort()
    await assert.rejects(loading, { name: 'AbortError' })
    t.fire('canplaythrough')
    assert.equal(t.mode.isLoaded(sound), false)
    const aborted = new AbortController()
    aborted.abort()
    await assert.rejects(t.mode.load(t.sound('b'), aborted.signal, () => {}), { name: 'AbortError' })
    await t.restore()
})

test('a sound without url has no source', async () => {
    const t = await setup()
    const sound = t.sound('a')
    sound.url = null
    await assert.rejects(t.mode.load(sound, signal(), () => {}), { name: 'PlayerError', code: 'no_supported_source' })
    await t.restore()
})

test('start connects the shared source to the sound, positions, pause', async () => {
    const t = await setup()
    const sound = await loaded(t, 'a', { loop: true, gain: 0.5 })
    assert.equal(await t.mode.start(sound, 3, () => {}), true)
    // gain0: the master, gain1: the channel, gain2: the sound's output, gain3: the sound's gain
    assert.deepEqual(t.connections, ['connect gain3'])
    assert.equal(t.element.currentTime, 3)
    assert.equal(t.element.loop, true)
    t.element.currentTime = 4.25
    assert.equal(t.mode.getPosition(sound), 4.25)
    assert.equal(t.mode.pause(sound), 4.25)
    const notLoaded = t.sound('b')
    notLoaded.position = 7
    assert.equal(t.mode.getPosition(notLoaded), 7)
    assert.equal(t.mode.pause(notLoaded), 7)
    await t.restore()
})

test('play() errors: AbortError resolves false, NotAllowedError and others reject', async () => {
    const t = await setup()
    const sound = await loaded(t, 'a')
    t.setPlay(() => Promise.reject(domError('AbortError')))
    assert.equal(await t.mode.start(sound, 0, () => {}), false)
    t.setPlay(() => Promise.reject(domError('NotAllowedError')))
    await assert.rejects(t.mode.start(sound, 0, () => {}), { name: 'PlayerError', code: 'play_not_allowed', soundId: 'a' })
    t.setPlay(() => Promise.reject(domError('NotSupportedError')))
    await assert.rejects(t.mode.start(sound, 0, () => {}), { name: 'PlayerError', code: 'load_failed' })
    t.setPlay(() => Promise.reject('not an error object'))
    await assert.rejects(t.mode.start(sound, 0, () => {}), { name: 'PlayerError', code: 'load_failed' })
    await t.restore()
})

test('a pause while play() is pending wins, also when play() resolves (Firefox)', async () => {
    const t = await setup()
    const sound = await loaded(t, 'a')
    let resolvePlay = () => {}
    t.setPlay(() => new Promise<void>((resolve) => { resolvePlay = resolve }))
    const starting = t.mode.start(sound, 0, () => {})
    await new Promise((resolve) => setTimeout(resolve, 0))
    t.mode.pause(sound)
    resolvePlay()
    assert.equal(await starting, false)
    await t.restore()
})

test('a stop during the start awaits wins before play() gets called', async () => {
    const t = await setup()
    const sound = await loaded(t, 'a')
    let plays = 0
    t.setPlay(() => { plays += 1; return Promise.resolve() })
    const starting = t.mode.start(sound, 0, () => {})
    t.mode.stop(sound)
    assert.equal(await starting, false)
    assert.equal(plays, 0)
    await t.restore()
})

test('only the end of the playing sound calls onEnded', async () => {
    const t = await setup()
    const sound = await loaded(t, 'a')
    let endings = 0
    await t.mode.start(sound, 0, () => { endings += 1 })
    t.fire('ended')
    t.fire('ended')
    assert.equal(endings, 1)
    await t.mode.start(sound, 0, () => { endings += 1 })
    t.mode.pause(sound)
    t.fire('ended')
    assert.equal(endings, 1)
    await t.restore()
})

test('switching sounds only removes the connection to the previous sound', async () => {
    const t = await setup()
    const first = await loaded(t, 'a')
    await t.mode.start(first, 0, () => {})
    t.mode.stop(first)
    const second = await loaded(t, 'b')
    await t.mode.start(second, 0, () => {})
    await t.mode.start(second, 1, () => {})
    // (each sound: its output, then its gain)
    assert.deepEqual(t.connections, ['connect gain3', 'disconnect gain3', 'connect gain5'])
    await t.restore()
})

test('seek, applySettings and stop of sounds that are or are not on the element', async () => {
    const t = await setup()
    const sound = await loaded(t, 'a')
    await t.mode.start(sound, 0, () => {})
    await t.mode.seek(sound, 2)
    assert.equal(t.element.currentTime, 2)
    sound.loop = true
    sound.gain = 0.2
    t.mode.applySettings(sound)
    assert.equal(t.element.loop, true)
    const other = t.sound('b')
    await t.mode.seek(other, 5)
    t.mode.applySettings(other)
    t.mode.stop(other)
    assert.equal(t.element.currentTime, 2)
    await t.restore()
})

test('the element goes into the document when asked, unlock creates it, dispose removes it', async () => {
    const t = await setup({ addAudioElementsToDom: true })
    t.mode.unlock?.(false)
    const element = t.element
    assert.equal(element.parentNode, t.browser.window.document.body as unknown as Node)
    t.mode.unlock?.(false)
    assert.equal(t.element, element)
    const sound = await loaded(t, 'a')
    await t.mode.start(sound, 0, () => {})
    t.mode.dispose()
    assert.equal(element.parentNode, null)
    assert.ok(t.connections.includes('disconnect all'))
    await t.restore()
})

test('dispose without an element does nothing', async () => {
    const t = await setup()
    t.mode.dispose()
    await t.restore()
})

test('the loading progress goes on after canplaythrough until the whole file is there', async () => {
    const t = await setup()
    const sound = t.sound('a')
    const progress: number[][] = []
    const loading = t.mode.load(sound, signal(), (...args) => progress.push(args))
    t.setDuration(10)
    t.setBuffered([[0, 4]])
    t.fire('progress')
    t.fire('canplaythrough')
    await loading
    t.setBuffered([[0, 10]])
    t.fire('progress')
    t.fire('progress')
    assert.deepEqual(progress, [[40, 10, 4], [100, 10, 10]])
    assert.equal(sound.loadingProgress, 100)
    await t.restore()
})

test('the progress of a sound stops when another sound loads into the element', async () => {
    const t = await setup()
    const first = t.sound('a')
    const progress: number[][] = []
    const loading = t.mode.load(first, signal(), (...args) => progress.push(args))
    t.setDuration(10)
    t.setBuffered([[0, 4]])
    t.fire('canplaythrough')
    await loading
    void t.mode.load(t.sound('b'), signal(), () => {})
    t.fire('progress')
    assert.deepEqual(progress, [])
    await t.restore()
})

test('release() stops a sound, disconnects and forgets its gain node, and the element lets it go', async () => {
    const t = await setup()
    const sound = await loaded(t, 'a')
    let endings = 0
    await t.mode.start(sound, 0, () => { endings += 1 })
    t.mode.release(sound)
    t.fire('ended')
    assert.equal(endings, 0)
    assert.equal(t.mode.isLoaded(sound), false)
    // its gain and its output get disconnected
    assert.deepEqual(t.connections, ['connect gain3', 'disconnect gain3', 'gain3 disconnected', 'gain2 disconnected'])
    // a sound the mode doesn't know
    t.mode.release(t.sound('b'))
    // the same sound again: a new gain node
    const again = await loaded(t, 'a')
    await t.mode.start(again, 0, () => {})
    assert.equal(t.connections[t.connections.length - 1], 'connect gain5')
    await t.restore()
})

test('unlock() loads the empty first element in the user interaction: iOS unlocks it then, a sound that loads and plays later can play', async () => {
    const t = await setup()
    t.mode.unlock?.(false)
    assert.deepEqual(t.loads, [''])
    assert.equal(t.elements[0]?.src, '')
    // nothing tells whether that was a user interaction: the next one loads it again
    t.mode.unlock?.(false)
    assert.deepEqual(t.loads, ['', ''])
    await loaded(t, 'a')
    t.mode.unlock?.(false)
    assert.equal(t.loads.length, 3)
    await t.restore()
})

test('unlock() plays and pauses a first element that holds a sound but never played (iOS: a sound that started to load before the first user interaction never finishes without it), once, without a data: URL', async () => {
    const t = await setup()
    const calls: string[] = []
    t.setPlay(() => {
        calls.push('play')
        return Promise.resolve()
    })
    const sound = t.sound('a')
    const loading = t.mode.load(sound, signal(), () => {})
    t.element.pause = () => { calls.push('pause') }
    t.mode.unlock?.(false)
    assert.deepEqual(calls, ['play', 'pause'])
    assert.ok(t.element.src.endsWith('/a.mp3'))
    t.mode.unlock?.(false)
    assert.deepEqual(calls, ['play', 'pause'])
    t.fire('canplaythrough')
    await loading
    await t.restore()
})

test('unlock() leaves an element alone that already played', async () => {
    const t = await setup()
    let plays = 0
    t.setPlay(() => {
        plays += 1
        return Promise.resolve()
    })
    const sound = await loaded(t, 'a')
    await t.mode.start(sound, 0, () => {})
    t.mode.pause(sound)
    t.mode.unlock?.(false)
    assert.equal(plays, 1)
    await t.restore()
})

test('unlock(false) creates the first element only, unlock(true) also warms the second one in the same instant (iOS): a play() and a pause(), once', async () => {
    const t = await setup()
    const calls: string[] = []
    t.setPlay(() => {
        calls.push('play')
        return Promise.resolve()
    })
    t.mode.unlock?.(false)
    assert.equal(t.elements.length, 1)
    // the first element gets no data: URL: its first load unlocks it (a Content-Security-Policy stays quiet)
    assert.equal(t.elements[0]?.src, '')
    assert.deepEqual(calls, [])
    t.mode.unlock?.(true)
    assert.equal(t.elements.length, 2)
    assert.ok(t.elements[1]?.src.startsWith('data:audio/wav;base64,'))
    assert.equal(t.elements[1]?.paused, true)
    assert.deepEqual(calls, ['play'])
    t.mode.unlock?.(true)
    assert.deepEqual(calls, ['play'])
    await t.restore()
})

test('the second element warms with its own sound when it holds one (a preload), no data: URL', async () => {
    const t = await setup()
    const a = await loaded(t, 'a')
    await t.mode.start(a, 0, () => {})
    const b = t.sound('b')
    const loading = t.mode.load(b, signal(), () => {})
    t.fire('canplaythrough')
    await loading
    t.mode.unlock?.(true)
    assert.equal(b.audioElement?.src.startsWith('data:'), false)
    await t.restore()
})

test('loading another sound while one plays uses the second element and the first one plays on', async () => {
    const t = await setup()
    const a = await loaded(t, 'a')
    await t.mode.start(a, 0, () => {})
    const b = t.sound('b')
    assert.equal(t.mode.evicts(b, []), null)
    const loading = t.mode.load(b, signal(), () => {})
    t.fire('canplaythrough')
    await loading
    assert.equal(t.elements.length, 2)
    assert.notEqual(a.audioElement, b.audioElement)
    assert.equal(t.mode.isLoaded(a), true)
    assert.equal(t.mode.isLoaded(b), true)
    // both play at the same time (a crossfade): starting b doesn't pause a
    let pausedA = false
    const elementA = a.audioElement as HTMLAudioElement
    elementA.pause = () => { pausedA = true }
    assert.equal(await t.mode.start(b, 0, () => {}), true)
    assert.equal(pausedA, false)
    await t.restore()
})

test('a third sound takes the element of the sound that doesn\'t play, else the one that started longest ago', async () => {
    const t = await setup()
    const a = await loaded(t, 'a')
    await t.mode.start(a, 0, () => {})
    const b = await loaded(t, 'b')
    const c = t.sound('c')
    // b doesn't play
    assert.equal(t.mode.evicts(c, []), b)
    const element = b.audioElement
    const loading = t.mode.load(c, signal(), () => {})
    t.fire('canplaythrough')
    await loading
    assert.equal(c.audioElement, element)
    assert.equal(b.audioElement, null)
    assert.equal(t.mode.isLoaded(b), false)
    // both play: the one that started first goes
    await t.mode.start(c, 0, () => {})
    assert.equal(t.mode.evicts(t.sound('d'), []), a)
    // a sound that has an element keeps it
    assert.equal(t.mode.evicts(a, []), null)
    await t.restore()
})

test('a warm-up the browser refuses (outside a user interaction) gets tried again at the next unlock()', async () => {
    const t = await setup()
    let plays = 0
    t.setPlay(() => {
        plays += 1
        return Promise.reject(domError('NotAllowedError'))
    })
    t.mode.unlock?.(true)
    await new Promise((resolve) => { setTimeout(resolve, 0) })
    assert.equal(plays, 1)
    t.setPlay(() => {
        plays += 1
        return Promise.resolve()
    })
    t.mode.unlock?.(true)
    assert.equal(plays, 2)
    // warmed: nothing more
    t.mode.unlock?.(true)
    assert.equal(plays, 2)
    await t.restore()
})

test('when the player keeps both sounds that have an element, the one that doesn\'t play goes, else the one that started first', async () => {
    const t = await setup()
    const a = await loaded(t, 'a')
    await t.mode.start(a, 0, () => {})
    const b = await loaded(t, 'b')
    assert.equal(t.mode.evicts(t.sound('c'), [a, b]), b)
    await t.mode.start(b, 0, () => {})
    assert.equal(t.mode.evicts(t.sound('c'), [a, b]), a)
    // the one it keeps stays when the other one can go
    assert.equal(t.mode.evicts(t.sound('c'), [a]), b)
    await t.restore()
})

test('start() of a sound the mode released returns false, it doesn\'t throw', async () => {
    const t = await setup()
    const a = await loaded(t, 'a')
    t.mode.release(a)
    assert.equal(await t.mode.start(a, 0, () => {}), false)
    await t.restore()
})

test('a start() that dispose() interrupts creates no new element', async () => {
    const t = await setup()
    const a = await loaded(t, 'a')
    const before = t.elements.length
    const starting = t.mode.start(a, 0, () => {})
    t.mode.dispose()
    assert.equal(await starting, false)
    assert.equal(t.elements.length, before)
    await t.restore()
})

test('whenAudible() resolves once the element\'s currentTime moves (Firefox: its first samples come after play() resolved), after a seek too', async () => {
    const t = await setup()
    const sound = await loaded(t, 'a')
    await t.mode.start(sound, 2, () => {})
    let audible = false
    const waiting = t.mode.whenAudible?.(sound).then(() => { audible = true })
    await new Promise((resolve) => { setTimeout(resolve, 30) })
    assert.equal(audible, false)
    t.element.currentTime = 2.01
    await waiting
    assert.equal(audible, true)
    await t.mode.seek(sound, 5)
    audible = false
    const afterSeek = t.mode.whenAudible?.(sound).then(() => { audible = true })
    await new Promise((resolve) => { setTimeout(resolve, 30) })
    assert.equal(audible, false)
    t.element.currentTime = 5.02
    await afterSeek
    assert.equal(audible, true)
    await t.restore()
})

test('whenAudible() gives up after a moment when currentTime never moves, and resolves at once for a sound that doesn\'t play (paused, another one took its element)', async () => {
    const t = await setup()
    const sound = await loaded(t, 'a')
    await t.mode.start(sound, 0, () => {})
    const started = Date.now()
    await t.mode.whenAudible?.(sound)
    const waited = Date.now() - started
    assert.ok(waited >= 250 && waited < 1500, `waited ${waited} ms`)
    t.mode.pause(sound)
    const before = Date.now()
    await t.mode.whenAudible?.(sound)
    assert.ok(Date.now() - before < 50)
    // a sound without an element
    await t.mode.whenAudible?.(t.sound('never-loaded'))
    // the sound stops while the mode waits
    await t.mode.start(sound, 0, () => {})
    const stopping = t.mode.whenAudible?.(sound)
    t.mode.stop(sound)
    const stoppedAt = Date.now()
    await stopping
    assert.ok(Date.now() - stoppedAt < 50)
    await t.restore()
})

test('a resume after pause() plays on where the element stopped, without a seek (iOS reports the position a moment late: a seek back to it played the first milliseconds twice); a seek while paused or a stop still moves it', async () => {
    const t = await setup()
    const sound = await loaded(t, 'a')
    await t.mode.start(sound, 0, () => {})
    t.element.currentTime = 5
    t.seeks.length = 0
    const paused = t.mode.pause(sound)
    assert.equal(paused, 5)
    // the player starts it again from the position pause() gave it
    assert.equal(await t.mode.start(sound, paused, () => {}), true)
    assert.deepEqual(t.seeks, [])
    // a seek while paused: the new position
    t.mode.pause(sound)
    assert.equal(await t.mode.start(sound, 7, () => {}), true)
    assert.deepEqual(t.seeks, [7])
    // a seek while playing moves it, the next resume doesn't seek again
    await t.mode.seek(sound, 8)
    assert.deepEqual(t.seeks, [7, 8])
    const again = t.mode.pause(sound)
    await t.mode.start(sound, again, () => {})
    assert.deepEqual(t.seeks, [7, 8])
    // after a stop it starts over
    t.mode.stop(sound)
    await t.mode.start(sound, 0, () => {})
    assert.deepEqual(t.seeks, [7, 8, 0])
    await t.restore()
})

test('a pause of the element that the mode didn\'t make gets reported, and when the element plays again', async () => {
    const t = await setup()
    const changes: boolean[] = []
    const sound = await loaded(t, 'a')
    let paused = false
    Object.defineProperty(t.element, 'paused', { get: () => paused })
    await t.mode.start(sound, 0, () => {}, (playing) => {
        changes.push(playing)
        // (what the player does)
        if (!playing) {
            t.mode.pause(sound)
        }
    })
    paused = true
    t.fire('pause')
    assert.deepEqual(changes, [false])
    // the browser plays it again (iOS after a phone call)
    paused = false
    t.fire('play')
    assert.deepEqual(changes, [false, true])
    // it counts as playing again: the next pause from outside too
    paused = true
    t.fire('pause')
    assert.deepEqual(changes, [false, true, false])
    await t.restore()
})

test('an element that plays again from outside after a seek while its sound was paused plays from the new position', async () => {
    const t = await setup()
    const sound = await loaded(t, 'a')
    let paused = false
    Object.defineProperty(t.element, 'paused', { get: () => paused })
    await t.mode.start(sound, 0, () => {}, () => {})
    t.element.currentTime = 3
    sound.position = t.mode.pause(sound)
    t.seeks.length = 0
    t.fire('play')
    assert.deepEqual(t.seeks, [])
    t.mode.pause(sound)
    // (the player keeps the position of a seek while paused in the record)
    sound.position = 8
    t.fire('play')
    assert.deepEqual(t.seeks, [8])
    paused = true
    await t.restore()
})

test('the mode\'s own pauses and starts, and the pause right before the end, are not reported as from outside', async () => {
    const t = await setup()
    const changes: boolean[] = []
    let ends = 0
    const sound = await loaded(t, 'a')
    let paused = false
    let ended = false
    Object.defineProperty(t.element, 'paused', { get: () => paused })
    Object.defineProperty(t.element, 'ended', { get: () => ended })
    const start = () => t.mode.start(sound, 0, () => { ends += 1 }, (playing) => changes.push(playing))
    await start()
    t.fire('play')
    // the events arrive late: after the mode paused, and after it started again
    t.mode.pause(sound)
    paused = true
    t.fire('pause')
    paused = false
    await start()
    t.fire('pause')
    t.fire('play')
    // the element pauses at its end, then it ends
    paused = true
    ended = true
    t.fire('pause')
    t.element.onended?.(new t.browser.window.Event('ended') as unknown as Event)
    assert.equal(ends, 1)
    // played again after its end: the sound isn't paused
    ended = false
    paused = false
    t.fire('play')
    assert.deepEqual(changes, [])
    // a stopped sound: an element that plays then isn't heard
    await start()
    t.mode.stop(sound)
    paused = false
    t.fire('play')
    assert.deepEqual(changes, [])
    await t.restore()
})
