// a player on a fake PlaybackMode: the test decides when loads and starts finish and when sounds end
import type { ChannelGraph } from '../../../src/audio-graph.ts'
import { createPlayerWithEnvironment } from '../../../src/player.ts'
import { browserEnvironment } from '../../../src/environment.ts'
import type { Environment } from '../../../src/environment.ts'
import type { PlaybackMode, ProgressCallback } from '../../../src/modes/types.ts'
import type { SoundRecord } from '../../../src/sound.ts'
import type { PlayerMode, PlayerOptions, SoundId } from '../../../src/types.ts'
import { DEFAULT_CHANNEL } from '../../../src/constants.ts'
import { installBrowser } from './browser.ts'
import type { InstallBrowserOptions } from './browser.ts'

interface Pending<T> {
    resolve(value: T): void
    reject(error: unknown): void
}

export interface FakeModeControl {
    calls: string[]
    // automatic: loads and starts finish right away
    manualLoads: boolean
    manualStarts: boolean
    // what a load sets as duration (null: leaves it)
    loadDuration: number | null
    finishLoad(id: SoundId): void
    failLoad(id: SoundId, error: unknown): void
    progress(id: SoundId, percent: number, total: number, loaded: number): void
    finishStart(id: SoundId, started?: boolean): void
    failStart(id: SoundId, error: unknown): void
    // the sound reaches its end
    end(id: SoundId): void
    // the browser (or a headset button) paused the sound's audio element or played it again
    outside(id: SoundId, playing: boolean): void
    setPosition(id: SoundId, seconds: number): void
    nextStartError: unknown
    nextLoadError: unknown
    // like buffer mode: until the seek's new source node started (after an await), the mode
    // reports the old position, and a pause or stop in between cancels the seek
    lazySeek: boolean
    // false: like the audio element mode, one shared element plays every sound
    preloads: boolean
    // the sound's output node (its fades)
    output(id: SoundId): Promise<GainNode | undefined>
    // how often the player unlocked the mode
    unlocks: number
    // for each unlock: whether the second audio element got asked for too
    unlockedBoth: boolean[]
    // whenAudible(): 'none' like the buffer modes (the mode has none), 'auto' resolves at once,
    // 'manual' waits for makeAudible() (like an audio element whose samples come late)
    audible: 'none' | 'auto' | 'manual'
    makeAudible(id: SoundId): void
}

// graph: like the real modes, start() connects to the master gain (creates it on first use)
export function createFakeMode(graph: () => ChannelGraph | null = () => null): { mode: PlaybackMode, control: FakeModeControl } {
    const loaded = new Set<SoundRecord>()
    const records = new Map<SoundId, SoundRecord>()
    const pendingLoads = new Map<SoundId, Pending<void> & { onProgress: ProgressCallback }>()
    const pendingStarts = new Map<SoundId, Pending<boolean>>()
    const endings = new Map<SoundId, () => void>()
    const outsides = new Map<SoundId, ((playing: boolean) => void) | undefined>()
    let interruptions = 0
    const positions = new Map<SoundId, number>()
    const pendingAudible = new Map<SoundId, () => void>()
    const control: FakeModeControl = {
        calls: [],
        manualLoads: false,
        manualStarts: false,
        loadDuration: 10,
        nextStartError: null,
        nextLoadError: null,
        lazySeek: false,
        preloads: true,
        unlocks: 0,
        unlockedBoth: [],
        audible: 'none',
        makeAudible: (id) => {
            pendingAudible.get(id)?.()
            pendingAudible.delete(id)
        },
        output: async (id) => {
            const record = records.get(id)
            return record === undefined ? undefined : graph()?.getSoundOutput(record)
        },
        finishLoad: (id) => {
            const record = records.get(id) as SoundRecord
            loaded.add(record)
            if (control.loadDuration !== null && !record.durationSetManually) {
                record.duration = control.loadDuration
            }
            pendingLoads.get(id)?.resolve()
            pendingLoads.delete(id)
        },
        failLoad: (id, error) => {
            pendingLoads.get(id)?.reject(error)
            pendingLoads.delete(id)
        },
        progress: (id, percent, total, loadedBytes) => pendingLoads.get(id)?.onProgress(percent, total, loadedBytes),
        finishStart: (id, started = true) => {
            pendingStarts.get(id)?.resolve(started)
            pendingStarts.delete(id)
        },
        failStart: (id, error) => {
            pendingStarts.get(id)?.reject(error)
            pendingStarts.delete(id)
        },
        end: (id) => endings.get(id)?.(),
        outside: (id, playing) => outsides.get(id)?.(playing),
        setPosition: (id, seconds) => { positions.set(id, seconds) },
    }
    // without preloads: the sound that loads or loaded in the one shared element
    let holder: SoundRecord | null = null
    const mode: PlaybackMode = {
        isLoaded: (sound) => loaded.has(sound),
        load: (sound, signal, onProgress) => {
            control.calls.push(`load ${String(sound.id)}`)
            records.set(sound.id, sound)
            if (!control.preloads) {
                if (holder !== null && holder !== sound) {
                    loaded.delete(holder)
                }
                holder = sound
            }
            if (control.nextLoadError !== null) {
                const error = control.nextLoadError
                control.nextLoadError = null
                return Promise.reject(error)
            }
            return new Promise<void>((resolve, reject) => {
                pendingLoads.set(sound.id, { resolve, reject, onProgress })
                signal.addEventListener('abort', () => control.failLoad(sound.id, new DOMException('aborted', 'AbortError')))
                if (!control.manualLoads) {
                    control.finishLoad(sound.id)
                }
            })
        },
        start: (sound, position, onEnded, onOutsideChange) => {
            control.calls.push(`start ${String(sound.id)} ${position}`)
            void graph()?.getSoundOutput(sound)
            endings.set(sound.id, onEnded)
            outsides.set(sound.id, onOutsideChange)
            positions.set(sound.id, position)
            if (control.nextStartError !== null) {
                const error = control.nextStartError
                control.nextStartError = null
                return Promise.reject(error)
            }
            return new Promise<boolean>((resolve, reject) => {
                pendingStarts.set(sound.id, { resolve, reject })
                if (!control.manualStarts) {
                    control.finishStart(sound.id)
                }
            })
        },
        pause: (sound) => {
            control.calls.push(`pause ${String(sound.id)}`)
            interruptions += 1
            return positions.get(sound.id) ?? sound.position
        },
        seek: async (sound, position) => {
            control.calls.push(`seek ${String(sound.id)} ${position}`)
            if (control.lazySeek) {
                const before = interruptions
                await new Promise((resolve) => setTimeout(resolve, 30))
                if (interruptions !== before) {
                    return
                }
            }
            positions.set(sound.id, position)
        },
        // (one element: keep can't be helped)
        evicts: (sound) => !control.preloads && holder !== null && holder !== sound ? holder : null,
        release: (sound) => {
            control.calls.push(`release ${String(sound.id)}`)
            positions.delete(sound.id)
        },
        stop: (sound) => {
            control.calls.push(`stop ${String(sound.id)}`)
            interruptions += 1
            positions.delete(sound.id)
        },
        getPosition: (sound) => positions.get(sound.id) ?? sound.position,
        applySettings: (sound) => { control.calls.push(`settings ${String(sound.id)}`) },
        // (counted apart: every play() unlocks too)
        unlock: (both) => {
            control.unlocks += 1
            control.unlockedBoth.push(both === true)
        },
        dispose: () => { control.calls.push('dispose') },
    }
    Object.defineProperty(mode, 'whenAudible', {
        get: () => control.audible === 'none' ? undefined : (sound: SoundRecord) => {
            control.calls.push(`whenAudible ${String(sound.id)}`)
            return new Promise<void>((resolve) => {
                if (control.audible === 'auto') {
                    resolve()
                } else {
                    pendingAudible.set(sound.id, resolve)
                }
            })
        },
    })
    return { mode, control }
}

export async function settle(): Promise<void> {
    for (let i = 0; i < 5; i++) {
        await new Promise((resolve) => setTimeout(resolve, 0))
    }
}

// players a test didn't restore (a failed assertion skips the end of the test),
// cleanupPlayers() in afterEach restores them, else their browser keeps the process alive
const activePlayers = new Set<{ restore(): Promise<void> }>()

export async function cleanupPlayers(): Promise<void> {
    for (const player of [...activePlayers]) {
        await player.restore()
    }
}

// what got scheduled on the gain of every gain node a context created: [method, ...arguments]
export type Automation = unknown[][]

// a buffer source a context created: its start() arguments, its stop() calls, where it got connected
export interface WatchedSource {
    node: AudioBufferSourceNode
    starts: unknown[][]
    stops: number
    connectedTo: unknown[]
    // it reached the end of its buffer
    ended: boolean
    // the end of the buffer (the mock never fires onended on its own)
    end(): void
}

interface Watched {
    automations: Map<GainNode, Automation>
    connections: Map<AudioNode, unknown[]>
    sources: WatchedSource[]
}

function watchAutomation(context: AudioContext, watched: Watched): AudioContext {
    const { automations, connections, sources } = watched
    const createBufferSource = context.createBufferSource.bind(context)
    context.createBufferSource = () => {
        const node = createBufferSource()
        const entry: WatchedSource = {
            node,
            starts: [],
            stops: 0,
            connectedTo: [],
            ended: false,
            end: () => {
                entry.ended = true
                node.onended?.call(node, {} as Event)
            },
        }
        const start = node.start.bind(node)
        node.start = (...args: Parameters<typeof node.start>) => {
            entry.starts.push(args)
            start(...args)
        }
        const stop = node.stop.bind(node)
        node.stop = (...args: Parameters<typeof node.stop>) => {
            entry.stops += 1
            stop(...args)
        }
        const connect = node.connect.bind(node) as (destination: AudioNode) => AudioNode
        node.connect = ((destination: AudioNode) => {
            entry.connectedTo.push(destination)
            return connect(destination)
        }) as typeof node.connect
        sources.push(entry)
        return node
    }
    const createGain = context.createGain.bind(context)
    context.createGain = () => {
        const node = createGain()
        const calls: Automation = []
        automations.set(node, calls)
        const targets: unknown[] = []
        connections.set(node, targets)
        const connect = node.connect.bind(node) as (destination: AudioNode) => AudioNode
        node.connect = ((destination: AudioNode) => {
            targets.push(destination)
            return connect(destination)
        }) as typeof node.connect
        const param = node.gain
        for (const method of ['setValueAtTime', 'linearRampToValueAtTime', 'cancelScheduledValues', 'setTargetAtTime'] as const) {
            const original = (param[method] as (...args: unknown[]) => unknown).bind(param)
            Object.assign(param, { [method]: (...args: unknown[]) => {
                calls.push([method, ...args.map((arg) => arg instanceof Float32Array ? [...arg] : arg)])
                return original(...args)
            } })
        }
        return node
    }
    return context
}

export function createTestPlayer(options: PlayerOptions = {}, browserOptions: InstallBrowserOptions = {}, changeEnvironment: (environment: Environment) => Environment = (environment) => environment) {
    const browser = installBrowser(browserOptions)
    const watched: Watched = { automations: new Map(), connections: new Map(), sources: [] }
    const { automations } = watched
    const browserOwn = browserEnvironment(browser.globals)
    const environment = changeEnvironment({ ...browserOwn, createAudioContext: () => watchAutomation(browserOwn.createAudioContext(), watched) })
    // every channel gets its own fake mode: the channel's name leads to its control
    const controls = new Map<string, FakeModeControl>()
    const modeCalls: { name: string, loadPlayerMode: PlayerMode }[] = []
    // (without the declick of pauses, stops, starts and seeks unless a test asks for it)
    const player = createPlayerWithEnvironment({ persistVolume: false, declickTime: 0, ...options }, environment, (playerGraph, channel) => {
        modeCalls.push({ name: channel.name, loadPlayerMode: channel.loadPlayerMode })
        const { mode, control } = createFakeMode(() => playerGraph)
        controls.set(channel.name, control)
        return mode
    })
    const document = browser.window.document as unknown as Document
    const testPlayer = {
        player,
        // the default channel's
        control: controls.get(DEFAULT_CHANNEL) as FakeModeControl,
        controlOf: (name: string) => controls.get(name) as FakeModeControl,
        mode: { calls: modeCalls },
        // the buffer sources of the context, without the one sample of silence of resume()
        get sources() { return watched.sources.filter((source) => source.node.buffer?.length !== 1) },
        automation: (node: GainNode): Automation => automations.get(node) ?? [],
        connectionsOf: (node: unknown): unknown[] => watched.connections.get(node as AudioNode) ?? [],
        // what got scheduled on a sound's output gain (its fades), in the default channel or another
        automationOf: async (id: SoundId, channel: string = DEFAULT_CHANNEL): Promise<Automation> => {
            const output = await controls.get(channel)?.output(id)
            return output === undefined ? [] : automations.get(output) ?? []
        },
        browser,
        environment,
        add: (id: SoundId, extra: Record<string, unknown> = {}) => player.addSoundToQueue({ soundAttributes: { id, source: { url: `${String(id)}.mp3`, codec: 'mp3' }, ...extra } }),
        // the page gets hidden or shows again (the visibility watch)
        hide: (hidden: boolean) => {
            Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
            document.dispatchEvent(new (browser.window as unknown as { Event: typeof Event }).Event('visibilitychange'))
        },
        restore: async () => {
            if (!activePlayers.delete(testPlayer)) {
                return
            }
            await player.disconnect().catch(() => {})
            await browser.restore()
        },
    }
    activePlayers.add(testPlayer)
    return testPlayer
}
