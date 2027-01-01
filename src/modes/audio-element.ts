import { PlayerError } from '../errors.ts'
import { abortReason, throwIfAborted } from './abort.ts'
import type { ChannelGraph } from '../audio-graph.ts'
import type { Environment } from '../environment.ts'
import type { SoundRecord } from '../sound.ts'
import type { CrossOrigin } from '../types.ts'
import type { PlaybackMode } from './types.ts'

export interface AudioElementModeOptions {
    addAudioElementsToDom: boolean
    crossOrigin: CrossOrigin
}

// DOMException is not an Error subclass in older browsers, compare names
function hasName(error: unknown, name: string): boolean {
    return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === name
}

// PLAYER_MODE_AUDIO: streams through an audio element. One element and one
// MediaElementAudioSourceNode serve every sound: on iOS the element has to be
// created and unlocked during a user interaction, then it gets reused
export function createAudioElementMode(graph: ChannelGraph, environment: Pick<Environment, 'createAudioElement' | 'document'>, options: AudioElementModeOptions): PlaybackMode {

    let element: HTMLAudioElement | null = null
    let sourceNode: MediaElementAudioSourceNode | null = null
    // the sound whose source the element holds, and the one that plays
    let loadedSound: SoundRecord | null = null
    let playingSound: SoundRecord | null = null
    const gains = new Map<SoundRecord, GainNode>()
    let connectedGain: GainNode | null = null
    // changes with every start, pause and stop: a start that awaited while
    // another call happened doesn't count as playing
    let generation = 0
    // the element keeps loading after canplaythrough: the progress of the last loaded sound
    // gets reported until its whole file is there, another sound loads or it gets released
    let progressWatch: { sound: SoundRecord, stop: () => void } | null = null

    const getElement = (): HTMLAudioElement => {
        if (element === null) {
            element = environment.createAudioElement()
            element.controls = false
            element.autoplay = false
            element.preload = 'auto'
            // has to be set before the source, else Chrome passes silence to the audio graph (CORS)
            element.crossOrigin = options.crossOrigin
            element.id = 'web-audio-api-player'
            if (options.addAudioElementsToDom) {
                environment.document.body.appendChild(element)
            }
        }
        return element
    }

    // only the connection to this sound, the source node is shared
    const disconnectSource = (): void => {
        if (sourceNode !== null && connectedGain !== null) {
            sourceNode.disconnect(connectedGain)
            connectedGain = null
        }
    }

    const getPosition = (sound: SoundRecord): number => {
        return element !== null && loadedSound === sound ? element.currentTime : sound.position
    }

    const halt = (sound: SoundRecord): void => {
        generation += 1
        if (element !== null && loadedSound === sound) {
            element.pause()
        }
        if (playingSound === sound) {
            playingSound = null
        }
    }

    const stopProgressWatch = (): void => {
        progressWatch?.stop()
        progressWatch = null
    }

    const stop = (sound: SoundRecord): void => {
        halt(sound)
        if (connectedGain !== null && connectedGain === gains.get(sound)) {
            disconnectSource()
        }
    }

    return {
        preloads: false,
        isLoaded: (sound) => loadedSound === sound,
        load: (sound, signal, onProgress) => new Promise<void>((resolve, reject) => {
            throwIfAborted(signal)
            const url = sound.url
            if (url === null) {
                throw new PlayerError('no_supported_source', `sound "${String(sound.id)}" has no url`, { soundId: sound.id })
            }
            const audioElement = getElement()
            sound.audioElement = audioElement
            loadedSound = null
            stopProgressWatch()
            const removeProgressListener = (): void => {
                audioElement.removeEventListener('progress', onProgressEvent)
            }
            progressWatch = { sound, stop: removeProgressListener }
            const cleanup = (): void => {
                audioElement.removeEventListener('canplaythrough', onReady)
                audioElement.removeEventListener('error', onError)
                signal.removeEventListener('abort', onAbort)
            }
            function onReady(): void {
                cleanup()
                loadedSound = sound
                if (!sound.durationSetManually && Number.isFinite(audioElement.duration)) {
                    sound.duration = audioElement.duration
                }
                resolve()
            }
            function onError(): void {
                cleanup()
                stopProgressWatch()
                reject(new PlayerError('load_failed', `loading ${url} failed`, { soundId: sound.id, cause: audioElement.error }))
            }
            function onAbort(): void {
                cleanup()
                stopProgressWatch()
                reject(abortReason(signal))
            }
            function onProgressEvent(): void {
                const duration = sound.durationSetManually ? sound.duration as number : audioElement.duration
                const ranges = audioElement.buffered
                if (ranges.length > 0 && Number.isFinite(duration)) {
                    const loaded = ranges.end(ranges.length - 1)
                    const percent = Math.round((loaded / duration) * 100)
                    sound.loadingProgress = percent
                    onProgress(percent, duration, loaded)
                    if (percent >= 100) {
                        stopProgressWatch()
                    }
                }
            }
            audioElement.addEventListener('canplaythrough', onReady)
            audioElement.addEventListener('error', onError)
            audioElement.addEventListener('progress', onProgressEvent)
            signal.addEventListener('abort', onAbort)
            audioElement.src = url
            audioElement.load()
        }),
        start: async (sound, position, onEnded) => {
            generation += 1
            const startGeneration = generation
            const context = await graph.getContext()
            const output = await graph.getSoundOutput(sound)
            const audioElement = getElement()
            if (sourceNode === null) {
                sourceNode = context.createMediaElementSource(audioElement)
            }
            if (generation !== startGeneration) {
                return false
            }
            let gain = gains.get(sound)
            if (gain === undefined) {
                gain = context.createGain()
                gain.gain.value = sound.gain
                gain.connect(output)
                gains.set(sound, gain)
            }
            if (connectedGain !== gain) {
                disconnectSource()
                sourceNode.connect(gain)
                connectedGain = gain
            }
            audioElement.loop = sound.loop
            audioElement.onended = () => {
                if (playingSound === sound) {
                    playingSound = null
                    onEnded()
                }
            }
            audioElement.currentTime = position
            playingSound = sound
            try {
                await audioElement.play()
            } catch (error) {
                if (playingSound === sound) {
                    playingSound = null
                }
                // a pause, a stop or another load interrupted play()
                if (hasName(error, 'AbortError')) {
                    return false
                }
                if (hasName(error, 'NotAllowedError')) {
                    throw new PlayerError('play_not_allowed', 'the browser keeps audio locked until a user interaction', { soundId: sound.id, cause: error })
                }
                throw new PlayerError('load_failed', `sound "${String(sound.id)}" could not be played`, { soundId: sound.id, cause: error })
            }
            // Firefox can resolve play() although a pause() came in while it was pending
            return generation === startGeneration
        },
        pause: (sound) => {
            const position = getPosition(sound)
            halt(sound)
            return position
        },
        seek: async (sound, position) => {
            if (element !== null && loadedSound === sound) {
                element.currentTime = position
            }
        },
        stop,
        release: (sound) => {
            stop(sound)
            gains.get(sound)?.disconnect()
            gains.delete(sound)
            graph.releaseSoundOutput(sound)
            if (progressWatch?.sound === sound) {
                stopProgressWatch()
            }
            if (loadedSound === sound) {
                loadedSound = null
            }
        },
        getPosition,
        applySettings: (sound) => {
            if (element !== null && loadedSound === sound) {
                element.loop = sound.loop
            }
            const gain = gains.get(sound)
            if (gain !== undefined) {
                gain.gain.value = sound.gain
            }
        },
        unlock: () => {
            getElement()
        },
        dispose: () => {
            generation += 1
            stopProgressWatch()
            if (element !== null) {
                element.pause()
                element.remove()
            }
            sourceNode?.disconnect()
            for (const [sound, gain] of gains) {
                gain.disconnect()
                graph.releaseSoundOutput(sound)
            }
            gains.clear()
            element = null
            sourceNode = null
            loadedSound = null
            playingSound = null
            connectedGain = null
        },
    }
}
