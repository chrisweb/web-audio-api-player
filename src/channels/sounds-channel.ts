import { CHANNEL_KIND_SOUNDS } from '../constants.ts'
import { PlayerError, isAbortError, toPlayerError } from '../errors.ts'
import { createChannelGraph } from '../audio-graph.ts'
import { chooseSource } from '../sources.ts'
import { assertVolume, volumeToGain } from '../volume.ts'
import { createIdGenerator } from '../sound.ts'
import { assertFade, createFade } from '../fade.ts'
import { decode, withSoundId } from '../modes/decode.ts'
import { throwIfAborted } from '../modes/abort.ts'
import type { Fade } from '../fade.ts'
import type { Loader } from '../modes/xhr-loader.ts'
import type { ChannelContext, ChannelInternal } from './types.ts'
import type {
    ChannelSound,
    ChannelSoundAttributes,
    FadeOptions,
    PlayerOptions,
    SoundId,
    SoundPlay,
    SoundPlayOptions,
    SoundSource,
    SoundsChannel,
} from '../types.ts'

export interface SoundsChannelSettings {
    name: string
    // 0 to 100
    volume: number
    soundsBaseUrl: string
    volumeTransitionTime: number
    onVolumeChange?: PlayerOptions['onVolumeChange']
}

export interface SoundsChannelInternal extends ChannelInternal {
    readonly channel: SoundsChannel
}

interface SoundEntry {
    id: SoundId
    sources: SoundSource[]
    arrayBuffer: ArrayBuffer | null
    audioBuffer: AudioBuffer | null
    gain: number
    loop: boolean
    maxPlays: number | null
    // playOnce(): removed when its plays ended
    once: boolean
    loading: Promise<void> | null
    controller: AbortController | null
    // its output (its gain), created with its first play
    output: GainNode | null
    // the plays that haven't ended, the oldest first
    plays: PlayEntry[]
    view: ChannelSound
}

type PlayState = 'pending' | 'playing' | 'paused' | 'ended'

interface PlayEntry {
    sound: SoundEntry
    gain: number
    loop: boolean
    // ms, the fade in of its start
    fadeIn: number
    // seconds into the buffer where its source node starts
    offset: number
    // the context time its source node started at
    startedAt: number
    state: PlayState
    // single use: a new one for every start
    source: AudioBufferSourceNode | null
    // its gain node (gain and fades)
    node: GainNode | null
    fade: Fade | null
    onEnded?: () => void
    handle: SoundPlay
}

const assertPlayGain = (gain: number): number => {
    if (!Number.isFinite(gain) || gain < 0 || gain > 1) {
        throw new PlayerError('invalid_argument', `the gain of a play is a number from 0 to 1, got ${String(gain)}`)
    }
    return gain
}

const assertSoundGain = (gain: number, soundId?: SoundId): number => {
    if (!Number.isFinite(gain) || gain < 0) {
        throw new PlayerError('invalid_argument', `the gain must be a number from 0, got ${String(gain)}`, { soundId })
    }
    return gain
}

// sounds that overlap: every play is a new AudioBufferSourceNode from the sound's decoded buffer.
// A sounds channel never suspends the audio context (effects have to start at once)
export function createSoundsChannel(context: ChannelContext, settings: SoundsChannelSettings, load: Loader): SoundsChannelInternal {

    const { environment, graph, silentMode, reportError, safely } = context
    const channelGraph = createChannelGraph(graph, { gain: volumeToGain(settings.volume), volumeTransitionTime: settings.volumeTransitionTime })
    const sounds: SoundEntry[] = []
    const generateId = createIdGenerator()
    let volume = settings.volume
    let muted = false
    let removed = false
    let pausedByVisibility = false

    const ensureConnected = (): void => {
        context.ensureConnected()
        if (removed) {
            throw new PlayerError('disconnected', `the channel ${settings.name} was removed`)
        }
    }

    const find = (sound: ChannelSound | SoundId): SoundEntry => {
        const entry = sounds.find((item) => typeof sound === 'object' ? item.view === sound : item.id === sound)
        if (entry === undefined) {
            throw new PlayerError('invalid_argument', `this sound is not in the channel ${settings.name}`)
        }
        return entry
    }

    // (flatMap is ES2019)
    const allPlays = (): PlayEntry[] => sounds.reduce<PlayEntry[]>((plays, entry) => plays.concat(entry.plays), [])

    const isPlaying = (): boolean => allPlays().some((play) => play.state === 'playing' || play.state === 'pending')

    // ---- loading

    const decodeEntry = async (entry: SoundEntry, signal: AbortSignal): Promise<void> => {
        let data = entry.arrayBuffer
        if (data === null) {
            const chosen = chooseSource(entry.sources, settings.soundsBaseUrl, environment.canPlayType, entry.id)
            try {
                data = await load(chosen.url, signal, () => {})
            } catch (error) {
                throw withSoundId(error, entry.id)
            }
        }
        const audioContext = await graph.getContext()
        let audioBuffer: AudioBuffer
        try {
            // decoding detaches the array buffer, decode a copy to keep it
            audioBuffer = await decode(audioContext, data.slice(0))
        } catch (error) {
            throw new PlayerError('decode_failed', `sound "${String(entry.id)}" could not be decoded`, { soundId: entry.id, cause: error })
        }
        // removeSound() or the end of the channel came in meanwhile
        throwIfAborted(signal)
        entry.audioBuffer = audioBuffer
        entry.arrayBuffer = null
    }

    // one load per sound at a time; a failed one doesn't stay: the next load tries again
    const loadEntry = (entry: SoundEntry): Promise<void> => {
        if (entry.audioBuffer !== null) {
            return Promise.resolve()
        }
        if (entry.loading === null) {
            const controller = new AbortController()
            entry.controller = controller
            const loading: Promise<void> = decodeEntry(entry, controller.signal).finally(() => {
                if (entry.loading === loading) {
                    entry.loading = null
                    entry.controller = null
                }
            })
            entry.loading = loading
        }
        return entry.loading
    }

    // ---- plays

    // the play is over: its nodes go, onEnded when it reached its end by itself
    const endPlay = (play: PlayEntry, reachedEnd: boolean): void => {
        if (play.state === 'ended') {
            return
        }
        play.state = 'ended'
        play.fade?.cancel()
        const source = play.source
        if (source !== null) {
            play.source = null
            source.onended = null
            source.stop()
        }
        play.node?.disconnect()
        play.node = null
        const entry = play.sound
        entry.plays.splice(entry.plays.indexOf(play), 1)
        if (reachedEnd && play.onEnded !== undefined) {
            safely(play.onEnded)
        }
        if (entry.once && entry.plays.length === 0) {
            removeEntry(entry)
        }
        context.pauseSilentModeWhenIdle()
    }

    const startSource = async (play: PlayEntry): Promise<void> => {
        // (a play that ended meanwhile, with its channel: no more nodes, no new context)
        if (play.state !== 'pending') {
            return
        }
        const entry = play.sound
        const output = await channelGraph.getSoundOutput(entry)
        if (entry.output !== output) {
            output.gain.value = entry.gain
            entry.output = output
        }
        // stopped while the output got made (a pending play has its buffer: removeSound() ends it)
        if ((play.state as PlayState) !== 'pending') {
            return
        }
        const audioBuffer = entry.audioBuffer as AudioBuffer
        const audioContext = output.context
        if (play.node === null) {
            const node = audioContext.createGain()
            node.gain.value = play.fadeIn > 0 ? 0 : play.gain
            node.connect(output)
            play.node = node
            play.fade = createFade(node.gain, () => audioContext.currentTime, environment)
        }
        const source = audioContext.createBufferSource()
        source.buffer = audioBuffer
        source.loop = play.loop
        source.connect(play.node)
        source.onended = () => {
            if (play.source === source) {
                play.source = null
                endPlay(play, true)
            }
        }
        const offset = play.loop ? play.offset % audioBuffer.duration : Math.min(play.offset, audioBuffer.duration)
        source.start(0, offset)
        play.source = source
        play.offset = offset
        play.startedAt = audioContext.currentTime
        play.state = 'playing'
        if (play.fadeIn > 0) {
            void play.fade?.to(play.gain, play.fadeIn, false)
            play.fadeIn = 0
        }
    }

    // loads, waits for the context, starts: a play the browser doesn't allow yet ends, unless it
    // loops (it starts once audio runs: the next play() or unlock in a user interaction)
    const start = async (play: PlayEntry, resuming: Promise<unknown>): Promise<void> => {
        try {
            await loadEntry(play.sound)
        } catch (error) {
            if (play.state !== 'ended') {
                endPlay(play, false)
                if (!isAbortError(error)) {
                    reportError(toPlayerError(error, play.sound.id))
                }
            }
            return
        }
        try {
            await resuming
        } catch {
            if (!play.loop) {
                endPlay(play, false)
                return
            }
            await graph.whenRunning()
        }
        await startSource(play)
    }

    const stopPlay = (play: PlayEntry, fade: number): void => {
        if (fade > 0 && play.state === 'playing' && play.fade !== null) {
            play.fade.to(0, fade, false).then((reached) => {
                if (reached) {
                    endPlay(play, false)
                }
            }).catch(reportError)
            return
        }
        endPlay(play, false)
    }

    // every play that plays keeps its position, one that still loads waits; true if there was one
    const pauseAll = (): boolean => {
        let paused = false
        for (const play of allPlays()) {
            if (play.state === 'pending') {
                play.state = 'paused'
                paused = true
            } else if (play.state === 'playing' && play.source !== null) {
                const source = play.source
                play.offset += source.context.currentTime - play.startedAt
                play.source = null
                source.onended = null
                source.stop()
                play.state = 'paused'
                paused = true
            }
        }
        if (paused) {
            context.pauseSilentModeWhenIdle()
        }
        return paused
    }

    const resumeAll = (): void => {
        const paused = allPlays().filter((play) => play.state === 'paused')
        if (paused.length > 0) {
            const resuming = graph.resume()
            resuming.catch(() => {})
            silentMode.play(true)
            for (const play of paused) {
                play.state = 'pending'
                start(play, resuming).catch(reportError)
            }
        }
    }

    function play(sound: ChannelSound | SoundId, options: SoundPlayOptions = {}): SoundPlay {
        ensureConnected()
        const entry = find(sound)
        const gain = assertPlayGain(options.gain ?? 1)
        const fadeIn = assertFade(options.fade ?? 0)
        const offset = options.offset ?? 0
        if (!Number.isFinite(offset) || offset < 0) {
            throw new PlayerError('invalid_argument', `the offset is a number of seconds from 0, got ${String(offset)}`, { soundId: entry.id })
        }
        // during the user interaction that called play(): the audio context (Safari), the silent
        // element of older iOS versions, the audio elements of every channel (a new play doesn't
        // cancel the resume of the plays a hidden page paused: they don't conflict)
        context.unlockChannels()
        const resuming = graph.resume()
        resuming.catch(() => {})
        silentMode.play(true)
        const entryPlay: PlayEntry = {
            sound: entry,
            gain,
            loop: options.loop ?? entry.loop,
            fadeIn,
            offset,
            startedAt: 0,
            state: 'pending',
            source: null,
            node: null,
            fade: null,
            onEnded: options.onEnded,
            handle: {
                get sound() { return entry.view },
                get ended() { return entryPlay.state === 'ended' },
                stop: (fadeOptions) => {
                    stopPlay(entryPlay, assertFade(fadeOptions?.fade ?? 0))
                },
                setGain: (newGain, fadeOptions) => {
                    entryPlay.gain = assertPlayGain(newGain)
                    const fade = assertFade(fadeOptions?.fade ?? 0)
                    void entryPlay.fade?.to(newGain, fade, false)
                },
            },
        }
        entry.plays.push(entryPlay)
        // the limit of the sound: the oldest play stops
        if (entry.maxPlays !== null && entry.plays.length > entry.maxPlays) {
            endPlay(entry.plays[0] as PlayEntry, false)
        }
        start(entryPlay, resuming).catch(reportError)
        return entryPlay.handle
    }

    // ---- sounds

    function addSound(attributes: ChannelSoundAttributes): ChannelSound {
        ensureConnected()
        const id = attributes.id ?? generateId()
        if (sounds.some((item) => item.id === id)) {
            throw new PlayerError('invalid_argument', `the channel ${settings.name} already has a sound "${String(id)}"`, { soundId: id })
        }
        const maxPlays = attributes.maxPlays ?? null
        if (maxPlays !== null && (!Number.isInteger(maxPlays) || maxPlays < 1)) {
            throw new PlayerError('invalid_argument', `maxPlays is a whole number from 1, got ${String(maxPlays)}`, { soundId: id })
        }
        const source = attributes.source
        const entry: SoundEntry = {
            id,
            sources: source === undefined ? [] : Array.isArray(source) ? [...source] : [source],
            arrayBuffer: attributes.arrayBuffer ?? null,
            audioBuffer: attributes.audioBuffer ?? null,
            gain: assertSoundGain(attributes.gain ?? 1, id),
            loop: attributes.loop ?? false,
            maxPlays,
            once: false,
            loading: null,
            controller: null,
            output: null,
            plays: [],
            view: null as unknown as ChannelSound,
        }
        entry.view = Object.freeze({
            get id() { return entry.id },
            get gain() { return entry.gain },
            get loop() { return entry.loop },
            get maxPlays() { return entry.maxPlays },
            get duration() { return entry.audioBuffer?.duration ?? null },
            get audioBuffer() { return entry.audioBuffer },
            get isLoaded() { return entry.audioBuffer !== null },
            get playing() { return entry.plays.length },
            setGain: (gain: number) => {
                entry.gain = assertSoundGain(gain, entry.id)
                if (entry.output !== null) {
                    entry.output.gain.value = gain
                }
            },
        })
        sounds.push(entry)
        return entry.view
    }

    function removeEntry(entry: SoundEntry): void {
        const index = sounds.indexOf(entry)
        if (index === -1) {
            return
        }
        sounds.splice(index, 1)
        entry.controller?.abort()
        for (const play of [...entry.plays]) {
            endPlay(play, false)
        }
        channelGraph.releaseSoundOutput(entry)
        entry.output = null
        entry.audioBuffer = null
        entry.arrayBuffer = null
    }

    // ---- the channel's volume

    const applyGain = (): Promise<void> => channelGraph.setGain(muted ? 0 : volumeToGain(volume))

    const emitVolumeChange = (): void => {
        const callback = settings.onVolumeChange
        if (callback !== undefined) {
            safely(() => callback(volume, muted))
        }
    }

    const setMuted = async (mutedNow: boolean): Promise<void> => {
        ensureConnected()
        if (muted !== mutedNow) {
            muted = mutedNow
            await applyGain()
            emitVolumeChange()
        }
    }

    const stopAll = (fadeOptions?: FadeOptions): void => {
        ensureConnected()
        const fade = assertFade(fadeOptions?.fade ?? 0)
        pausedByVisibility = false
        for (const entryPlay of allPlays()) {
            stopPlay(entryPlay, fade)
        }
    }

    const channel: SoundsChannel = {
        name: settings.name,
        kind: CHANNEL_KIND_SOUNDS,
        addSound,
        getSound: (id) => sounds.find((item) => item.id === id)?.view ?? null,
        getSounds: () => Object.freeze(sounds.map((entry) => entry.view)),
        loadSound: async (sound) => {
            ensureConnected()
            const entry = find(sound)
            try {
                await loadEntry(entry)
            } catch (error) {
                // removeSound() came in
                if (isAbortError(error)) {
                    return entry.view
                }
                throw toPlayerError(error, entry.id)
            }
            return entry.view
        },
        removeSound: (sound) => {
            ensureConnected()
            removeEntry(find(sound))
        },
        play,
        playOnce: (attributes, options) => {
            const view = addSound(attributes)
            const entry = find(view)
            entry.once = true
            try {
                return play(view, options)
            } catch (error) {
                removeEntry(entry)
                throw error
            }
        },
        stopSound: (sound, fadeOptions) => {
            ensureConnected()
            const entry = find(sound)
            const fade = assertFade(fadeOptions?.fade ?? 0)
            for (const entryPlay of [...entry.plays]) {
                stopPlay(entryPlay, fade)
            }
        },
        stop: stopAll,
        pause: () => {
            ensureConnected()
            pausedByVisibility = false
            pauseAll()
        },
        resume: () => {
            ensureConnected()
            pausedByVisibility = false
            resumeAll()
        },
        setVolume: async (newVolume) => {
            ensureConnected()
            assertVolume(newVolume)
            volume = newVolume
            // while muted the gain stays at 0, unMute() applies the new volume
            if (!muted) {
                await applyGain()
            }
            emitVolumeChange()
            return volume
        },
        getVolume: () => volume,
        mute: () => setMuted(true),
        unMute: () => setMuted(false),
        isMuted: () => muted,
        isPlaying,
    }

    return {
        channel,
        usesWebAudio: true,
        isPlaying,
        hide: () => {
            pausedByVisibility = pauseAll()
        },
        show: () => {
            if (pausedByVisibility) {
                pausedByVisibility = false
                resumeAll()
            }
        },
        unlock: () => {},
        stop: async (fadeOptions) => {
            stopAll(fadeOptions)
        },
        dispose: () => {
            removed = true
            for (const entry of [...sounds]) {
                removeEntry(entry)
            }
            channelGraph.dispose()
        },
    }
}
