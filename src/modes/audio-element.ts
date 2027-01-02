import { PlayerError } from '../errors.ts'
import { silentWavUrl } from '../silent-mode.ts'
import { abortReason, throwIfAborted } from './abort.ts'
import type { ChannelGraph } from '../audio-graph.ts'
import type { Environment } from '../environment.ts'
import type { SoundRecord } from '../sound.ts'
import type { CrossOrigin } from '../types.ts'
import type { PlaybackMode } from './types.ts'

export interface AudioElementModeOptions {
    addAudioElementsToDom: boolean
    crossOrigin: CrossOrigin
    // the id of the first element, null: none
    elementId: string | null
}

// two elements: a crossfade plays one sound in each
const SLOTS = 2

// DOMException is not an Error subclass in older browsers, compare names
function hasName(error: unknown, name: string): boolean {
    return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === name
}

// an audio element with its MediaElementAudioSourceNode, and the sound it holds
interface Slot {
    element: HTMLAudioElement | null
    sourceNode: MediaElementAudioSourceNode | null
    // the sound that loads or loaded in it
    holder: SoundRecord | null
    // the holder once it loaded
    loadedSound: SoundRecord | null
    playingSound: SoundRecord | null
    connectedGain: GainNode | null
    // changes with every start, pause and stop: a start that awaited while another call
    // happened doesn't count as playing
    generation: number
    // the element keeps loading after canplaythrough: the progress of the loaded sound gets
    // reported until its whole file is there, another sound loads or it gets released
    stopProgressWatch: (() => void) | null
    // loads and starts: the slot that was used longest ago goes first
    lastUsed: number
    // played (and paused) once in a user interaction: iOS keeps the source node of an element
    // that never started during one silent
    warmed: boolean
    // the position pause() left the element at (null: none): a start from it plays on without a
    // seek. iOS reports the position a moment late, a seek back to it played the first
    // milliseconds twice
    pausedAt: number | null
}

// PLAYER_MODE_AUDIO: streams through audio elements, each wrapped in a MediaElementAudioSourceNode.
// On iOS an element has to be unlocked during a user interaction, then it gets reused: the mode
// keeps two (a crossfade plays both), both get warmed in the same user interaction
// ms: how often whenAudible() looks at an element's currentTime, and for how long at most
const AUDIBLE_CHECK_TIME = 5
const AUDIBLE_TIMEOUT = 300

export function createAudioElementMode(graph: ChannelGraph, environment: Pick<Environment, 'createAudioElement' | 'document' | 'setTimeout'>, options: AudioElementModeOptions): PlaybackMode {

    const slots: Slot[] = Array.from({ length: SLOTS }, () => ({ element: null, sourceNode: null, holder: null, loadedSound: null, playingSound: null, connectedGain: null, generation: 0, stopProgressWatch: null, lastUsed: 0, warmed: false, pausedAt: null }))
    const gains = new Map<SoundRecord, GainNode>()
    let uses = 0
    // the slot evicts() chose for a sound: its load takes it
    let reserved: { sound: SoundRecord, slot: Slot } | null = null

    const elementOf = (slot: Slot): HTMLAudioElement => {
        if (slot.element === null) {
            const element = environment.createAudioElement()
            element.controls = false
            element.autoplay = false
            element.preload = 'auto'
            // has to be set before the source, else Chrome passes silence to the audio graph (CORS)
            element.crossOrigin = options.crossOrigin
            if (slot === slots[0] && options.elementId !== null) {
                element.id = options.elementId
            }
            if (options.addAudioElementsToDom) {
                environment.document.body.appendChild(element)
            }
            slot.element = element
        }
        return slot.element
    }

    const slotOf = (sound: SoundRecord): Slot | undefined => slots.find((slot) => slot.holder === sound)

    // the slot a sound that has none gets: the one of a sound the channel doesn't keep and that
    // doesn't play (a playlist stays in one element, like with one element: the second one only
    // plays in a crossfade or holds a preload), else a free one, else the one of a sound the
    // channel doesn't keep, else the one that doesn't play, else the one that started longest ago
    const slotFor = (keep: readonly SoundRecord[]): Slot => {
        const byAge = [...slots].sort((a, b) => a.lastUsed - b.lastUsed)
        const candidates = byAge.filter((slot) => slot.holder !== null && !keep.includes(slot.holder))
        const choices = candidates.length > 0 ? candidates : byAge
        return candidates.find((slot) => slot.playingSound === null)
            ?? byAge.find((slot) => slot.holder === null)
            ?? choices.find((slot) => slot.playingSound === null)
            ?? choices[0] as Slot
    }

    // only the connection to this sound, the source node belongs to the slot
    const disconnectSource = (slot: Slot): void => {
        if (slot.sourceNode !== null && slot.connectedGain !== null) {
            slot.sourceNode.disconnect(slot.connectedGain)
            slot.connectedGain = null
        }
    }

    const stopProgressWatch = (slot: Slot): void => {
        slot.stopProgressWatch?.()
        slot.stopProgressWatch = null
    }

    const getPosition = (sound: SoundRecord): number => {
        const slot = slotOf(sound)
        return slot?.element != null && slot.loadedSound === sound ? slot.element.currentTime : sound.position
    }

    const halt = (sound: SoundRecord): void => {
        const slot = slotOf(sound)
        if (slot !== undefined) {
            slot.generation += 1
            if (slot.loadedSound === sound) {
                slot.element?.pause()
            }
            if (slot.playingSound === sound) {
                slot.playingSound = null
            }
        }
    }

    const stop = (sound: SoundRecord): void => {
        halt(sound)
        const slot = slotOf(sound)
        if (slot !== undefined) {
            slot.pausedAt = null
            if (slot.connectedGain !== null && slot.connectedGain === gains.get(sound)) {
                disconnectSource(slot)
            }
        }
    }

    // the slot lets its sound go
    const empty = (slot: Slot): void => {
        stopProgressWatch(slot)
        if (slot.holder !== null) {
            slot.holder.audioElement = null
        }
        slot.holder = null
        slot.loadedSound = null
        slot.pausedAt = null
    }

    return {
        evicts: (sound, keep) => {
            if (slotOf(sound) !== undefined) {
                return null
            }
            const slot = slotFor(keep)
            reserved = { sound, slot }
            return slot.holder
        },
        isLoaded: (sound) => slotOf(sound)?.loadedSound === sound,
        load: (sound, signal, onProgress) => new Promise<void>((resolve, reject) => {
            throwIfAborted(signal)
            const url = sound.url
            if (url === null) {
                throw new PlayerError('no_supported_source', `sound "${String(sound.id)}" has no url`, { soundId: sound.id })
            }
            let slot = slotOf(sound)
            if (slot === undefined) {
                slot = reserved?.sound === sound ? reserved.slot : slotFor([])
                // (the player stopped the sound it held)
                empty(slot)
                slot.holder = sound
            }
            reserved = null
            const loading = slot
            uses += 1
            loading.lastUsed = uses
            const audioElement = elementOf(loading)
            sound.audioElement = audioElement
            loading.loadedSound = null
            stopProgressWatch(loading)
            const removeProgressListener = (): void => {
                audioElement.removeEventListener('progress', onProgressEvent)
            }
            loading.stopProgressWatch = removeProgressListener
            const cleanup = (): void => {
                audioElement.removeEventListener('canplaythrough', onReady)
                audioElement.removeEventListener('error', onError)
                signal.removeEventListener('abort', onAbort)
            }
            function onReady(): void {
                cleanup()
                loading.loadedSound = sound
                if (!sound.durationSetManually && Number.isFinite(audioElement.duration)) {
                    sound.duration = audioElement.duration
                }
                resolve()
            }
            function onError(): void {
                cleanup()
                stopProgressWatch(loading)
                reject(new PlayerError('load_failed', `loading ${url} failed`, { soundId: sound.id, cause: audioElement.error }))
            }
            function onAbort(): void {
                cleanup()
                stopProgressWatch(loading)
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
                        stopProgressWatch(loading)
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
        start: async (sound, position, onEnded, onOutsideChange) => {
            const slot = slotOf(sound)
            // the player loads a sound before it starts it: one without a slot was released
            if (slot === undefined) {
                return false
            }
            slot.generation += 1
            const startGeneration = slot.generation
            uses += 1
            slot.lastUsed = uses
            const context = await graph.getContext()
            const output = await graph.getSoundOutput(sound)
            // a pause, a stop, another start or dispose() came in meanwhile (no new element then)
            if (slot.generation !== startGeneration) {
                return false
            }
            const audioElement = elementOf(slot)
            if (slot.sourceNode === null) {
                slot.sourceNode = context.createMediaElementSource(audioElement)
            }
            let gain = gains.get(sound)
            if (gain === undefined) {
                gain = context.createGain()
                gain.gain.value = sound.gain
                gain.connect(output)
                gains.set(sound, gain)
            }
            if (slot.connectedGain !== gain) {
                disconnectSource(slot)
                slot.sourceNode.connect(gain)
                slot.connectedGain = gain
            }
            audioElement.loop = sound.loop
            audioElement.onended = () => {
                if (slot.playingSound === sound) {
                    slot.playingSound = null
                    onEnded()
                }
            }
            // the events arrive late: a pause the mode made, or one before it started again,
            // finds no playing sound or an element that plays
            audioElement.onpause = () => {
                // (an element also pauses right before it ends)
                if (slot.playingSound === sound && audioElement.paused && !audioElement.ended) {
                    onOutsideChange?.(false)
                }
            }
            audioElement.onplay = () => {
                // (only a sound that is paused has the position pause() left it at)
                if (slot.playingSound === null && slot.loadedSound === sound && slot.pausedAt !== null && !audioElement.paused) {
                    slot.playingSound = sound
                    // a seek while it was paused
                    if (slot.pausedAt !== sound.position) {
                        audioElement.currentTime = sound.position
                    }
                    slot.pausedAt = null
                    onOutsideChange?.(true)
                }
            }
            if (slot.pausedAt !== position) {
                audioElement.currentTime = position
            }
            slot.pausedAt = null
            slot.playingSound = sound
            try {
                await audioElement.play()
            } catch (error) {
                if (slot.playingSound === sound) {
                    slot.playingSound = null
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
            slot.warmed = true
            // Firefox can resolve play() although a pause() came in while it was pending
            return slot.generation === startGeneration
        },
        // (the position once paused: the one the element stopped at)
        pause: (sound) => {
            halt(sound)
            const position = getPosition(sound)
            const slot = slotOf(sound)
            if (slot !== undefined && slot.loadedSound === sound) {
                slot.pausedAt = position
            }
            return position
        },
        seek: async (sound, position) => {
            const slot = slotOf(sound)
            if (slot?.element != null && slot.loadedSound === sound) {
                slot.element.currentTime = position
                slot.pausedAt = null
            }
        },
        // the element's currentTime moves once its samples flow (Firefox: about 50 ms after
        // play() resolved, its first samples reach the graph before that); in Chromium at once
        whenAudible: (sound) => new Promise<void>((resolve) => {
            const slot = slotOf(sound)
            const element = slot?.element
            if (slot === undefined || element == null || slot.playingSound !== sound) {
                resolve()
                return
            }
            const from = element.currentTime
            let checks = 0
            const check = (): void => {
                if (element.currentTime !== from || slot.playingSound !== sound || checks >= AUDIBLE_TIMEOUT / AUDIBLE_CHECK_TIME) {
                    resolve()
                } else {
                    checks += 1
                    environment.setTimeout(check, AUDIBLE_CHECK_TIME)
                }
            }
            check()
        }),
        stop,
        release: (sound) => {
            stop(sound)
            gains.get(sound)?.disconnect()
            gains.delete(sound)
            graph.releaseSoundOutput(sound)
            const slot = slotOf(sound)
            if (slot !== undefined) {
                empty(slot)
            }
        },
        getPosition,
        applySettings: (sound) => {
            const slot = slotOf(sound)
            if (slot?.element != null && slot.loadedSound === sound) {
                slot.element.loop = sound.loop
            }
            const gain = gains.get(sound)
            if (gain !== undefined) {
                gain.gain.value = sound.gain
            }
        },
        // synchronous: called during the user interaction
        // the first element: an empty one gets a load() without a source, in a user interaction
        // that is enough for WebKit to let it load and play later (HTMLMediaElement::
        // prepareForLoad), and a Content-Security-Policy has nothing to refuse; the second one only
        // when the channel can need it, warmed: a data: URL of silence when it has no sound (a
        // Content-Security-Policy needs media-src data: for it)
        unlock: (both) => {
            for (const slot of both ? slots : slots.slice(0, 1)) {
                const element = elementOf(slot)
                if (slot === slots[0] && slot.holder === null) {
                    // (nothing tells whether it worked: the next unlock loads it again)
                    element.load()
                } else if (!slot.warmed) {
                    slot.warmed = true
                    // an element without a sound plays a moment of silence
                    if (slot.holder === null) {
                        element.src = silentWavUrl()
                    }
                    // outside a user interaction the browser refuses it: the next unlock tries again
                    // (the AbortError of the pause() right after means it started)
                    element.play().catch((error: unknown) => {
                        if (hasName(error, 'NotAllowedError')) {
                            slot.warmed = false
                        }
                    })
                    if (slot.playingSound === null) {
                        element.pause()
                    }
                }
            }
        },
        dispose: () => {
            for (const slot of slots) {
                slot.generation += 1
                stopProgressWatch(slot)
                slot.element?.pause()
                slot.element?.remove()
                slot.sourceNode?.disconnect()
                slot.element = null
                slot.sourceNode = null
                slot.holder = null
                slot.loadedSound = null
                slot.playingSound = null
                slot.connectedGain = null
            }
            for (const [sound, gain] of gains) {
                gain.disconnect()
                graph.releaseSoundOutput(sound)
            }
            gains.clear()
        },
    }
}
