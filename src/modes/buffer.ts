import { PlayerError } from '../errors.ts'
import { throwIfAborted } from './abort.ts'
import type { ChannelGraph } from '../audio-graph.ts'
import type { SoundRecord } from '../sound.ts'
import type { PlaybackMode } from './types.ts'
import type { Loader } from './xhr-loader.ts'

interface BufferHandle {
    context: AudioContext | null
    gain: GainNode | null
    // the source node that plays now: single use, one per start
    source: AudioBufferSourceNode | null
    startedAt: number
    offset: number
    // the length of the playing buffer: a looping source node loops over the buffer
    loopDuration: number
    onEnded: (() => void) | null
    // changes with every start, pause and stop: a start that awaited
    // while another call happened doesn't start anything
    generation: number
}

function withSoundId(error: unknown, sound: SoundRecord): unknown {
    if (error instanceof PlayerError && error.soundId === null) {
        return new PlayerError(error.code, error.message, { soundId: sound.id, cause: error.cause })
    }
    return error
}

// decodeAudioData returns a promise only since Safari 14.1 (iOS 14.5), the browsers with only
// webkitAudioContext (environment.ts) need its callbacks; newer ones may also settle the promise
function decode(context: BaseAudioContext, data: ArrayBuffer): Promise<AudioBuffer> {
    return new Promise<AudioBuffer>((resolve, reject) => {
        const returned: Promise<AudioBuffer> | undefined = context.decodeAudioData(data, resolve, reject)
        returned?.then(resolve, reject)
    })
}

// PLAYER_MODE_AJAX (and fetch): the whole file gets loaded and decoded,
// it plays through an AudioBufferSourceNode
export function createBufferMode(graph: ChannelGraph, load: Loader): PlaybackMode {

    const handles = new Map<SoundRecord, BufferHandle>()

    const handleOf = (sound: SoundRecord): BufferHandle => {
        let handle = handles.get(sound)
        if (handle === undefined) {
            handle = { context: null, gain: null, source: null, startedAt: 0, offset: 0, loopDuration: 0, onEnded: null, generation: 0 }
            handles.set(sound, handle)
        }
        return handle
    }

    const stopSource = (handle: BufferHandle): void => {
        const source = handle.source
        if (source !== null) {
            // set to null first: the onended event of this node must not count as the end
            handle.source = null
            source.stop()
            source.disconnect()
        }
    }

    const getPosition = (sound: SoundRecord): number => {
        const handle = handles.get(sound)
        if (handle === undefined || handle.source === null || handle.context === null) {
            return sound.position
        }
        const position = handle.offset + (handle.context.currentTime - handle.startedAt)
        return sound.loop ? position % handle.loopDuration : position
    }

    const start = async (sound: SoundRecord, position: number, onEnded: () => void): Promise<boolean> => {
        const handle = handleOf(sound)
        handle.generation += 1
        const generation = handle.generation
        const context = await graph.getContext()
        const output = await graph.getSoundOutput(sound)
        if (handle.generation !== generation) {
            return false
        }
        if (handle.gain === null) {
            handle.gain = context.createGain()
            handle.gain.gain.value = sound.gain
            handle.gain.connect(output)
        }
        stopSource(handle)
        const audioBuffer = sound.audioBuffer as AudioBuffer
        const source = context.createBufferSource()
        source.buffer = audioBuffer
        source.loop = sound.loop
        source.connect(handle.gain)
        source.onended = () => {
            if (handle.source === source) {
                handle.source = null
                onEnded()
            }
        }
        handle.context = context
        handle.source = source
        handle.startedAt = context.currentTime
        handle.offset = position
        handle.loopDuration = audioBuffer.duration
        handle.onEnded = onEnded
        source.start(0, position)
        return true
    }

    // a sound the mode never started has nothing to stop (no handle)
    const stop = (sound: SoundRecord): void => {
        const handle = handles.get(sound)
        if (handle !== undefined) {
            handle.generation += 1
            stopSource(handle)
        }
    }

    const release = (sound: SoundRecord): void => {
        stop(sound)
        handles.get(sound)?.gain?.disconnect()
        handles.delete(sound)
        graph.releaseSoundOutput(sound)
    }

    return {
        evicts: () => null,
        isLoaded: (sound) => sound.audioBuffer !== null,
        load: async (sound, signal, onProgress) => {
            if (sound.audioBuffer !== null) {
                return
            }
            let arrayBuffer = sound.arrayBuffer
            if (arrayBuffer === null) {
                if (sound.url === null) {
                    throw new PlayerError('no_supported_source', `sound "${String(sound.id)}" has no url and no buffer`, { soundId: sound.id })
                }
                try {
                    arrayBuffer = await load(sound.url, signal, onProgress)
                } catch (error) {
                    throw withSoundId(error, sound)
                }
                sound.arrayBuffer = arrayBuffer
            }
            throwIfAborted(signal)
            const context = await graph.getContext()
            let audioBuffer: AudioBuffer
            try {
                // decoding detaches the array buffer, decode a copy to keep it for later
                audioBuffer = await decode(context, arrayBuffer.slice(0))
            } catch (error) {
                throw new PlayerError('decode_failed', `sound "${String(sound.id)}" could not be decoded`, { soundId: sound.id, cause: error })
            }
            throwIfAborted(signal)
            sound.audioBuffer = audioBuffer
            if (!sound.durationSetManually) {
                sound.duration = audioBuffer.duration
            }
            sound.loadingProgress = 100
        },
        start,
        pause: (sound) => {
            const position = getPosition(sound)
            stop(sound)
            return position
        },
        seek: async (sound, position) => {
            const handle = handles.get(sound)
            // a new source node at the new position (they can't change their position)
            if (handle?.source) {
                // a playing source means a start set onEnded
                await start(sound, position, handle.onEnded as () => void)
            }
        },
        stop,
        release,
        getPosition,
        applySettings: (sound) => {
            const handle = handles.get(sound)
            if (handle?.source) {
                handle.source.loop = sound.loop
            }
            if (handle?.gain) {
                handle.gain.gain.value = sound.gain
            }
        },
        dispose: () => {
            for (const sound of [...handles.keys()]) {
                release(sound)
            }
        },
    }
}
