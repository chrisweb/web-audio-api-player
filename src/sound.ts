import { SOUND_STATE_STOPPED } from './constants.ts'
import type {
    SoundAttributes,
    SoundId,
    SoundSource,
    SoundState,
    SoundView,
    OnLoadingCallback,
    OnPlayingCallback,
    OnSeekingCallback,
    OnStartedCallback,
    OnPausedCallback,
    OnResumedCallback,
    OnStoppedCallback,
    OnEndedCallback,
} from './types.ts'

export interface SoundCallbacks {
    onLoading?: OnLoadingCallback
    onPlaying?: OnPlayingCallback
    onSeeking?: OnSeekingCallback
    onStarted?: OnStartedCallback
    onPaused?: OnPausedCallback
    onResumed?: OnResumedCallback
    onStopped?: OnStoppedCallback
    onEnded?: OnEndedCallback
}

const CALLBACK_NAMES = ['onLoading', 'onPlaying', 'onSeeking', 'onStarted', 'onPaused', 'onResumed', 'onStopped', 'onEnded'] as const

// the player's internal, mutable data of a sound, users only get a SoundView of it
export interface SoundRecord {
    readonly id: SoundId
    readonly sources: readonly SoundSource[]
    url: string | null
    codec: string | null
    duration: number | null
    durationSetManually: boolean
    loop: boolean
    gain: number
    audioBuffer: AudioBuffer | null
    arrayBuffer: ArrayBuffer | null
    loadingProgress: number
    playedTimePercentage: number
    state: SoundState
    // seconds: the last known position, or the position to start or resume at
    position: number
    // the position (in percent) loadSound(sound, AFTER_LOADING_SEEK) seeks to
    seekPercentage: number
    // cleared by stop and end, decides between onStarted and onResumed
    hasStarted: boolean
    readonly callbacks: SoundCallbacks
    audioElement: HTMLAudioElement | null
}

export interface SoundViewActions {
    getCurrentTime(): number
    setLoop(loop: boolean): void
    setGain(gain: number): void
}

export function createIdGenerator(): () => string {
    const prefix = Math.random().toString(36).slice(2, 10)
    let counter = 0
    return () => {
        counter += 1
        return `${prefix}-${counter}`
    }
}

function pickCallbacks(attributes: SoundAttributes): SoundCallbacks {
    const callbacks: SoundCallbacks = {}
    for (const name of CALLBACK_NAMES) {
        const callback = attributes[name]
        if (typeof callback === 'function') {
            Object.assign(callbacks, { [name]: callback })
        }
    }
    return callbacks
}

function isValidDuration(duration: unknown): duration is number {
    return typeof duration === 'number' && Number.isFinite(duration) && duration >= 0
}

export function createSoundRecord(attributes: SoundAttributes, generateId: () => string): SoundRecord {
    const sources = attributes.source === undefined ? [] : Array.isArray(attributes.source) ? attributes.source : [attributes.source]
    const manualDuration = isValidDuration(attributes.duration) ? attributes.duration : null
    const audioBuffer = attributes.audioBuffer ?? null
    // a duration set manually wins over the one of a given audio buffer
    const duration = manualDuration ?? (audioBuffer !== null ? audioBuffer.duration : null)
    return {
        id: attributes.id ?? generateId(),
        sources: Object.freeze([...sources]),
        url: null,
        codec: null,
        duration,
        durationSetManually: manualDuration !== null,
        loop: attributes.loop ?? false,
        gain: attributes.gain ?? 1,
        audioBuffer,
        arrayBuffer: attributes.arrayBuffer ?? null,
        loadingProgress: audioBuffer !== null ? 100 : 0,
        playedTimePercentage: 0,
        state: SOUND_STATE_STOPPED,
        position: 0,
        seekPercentage: attributes.seekPercentage ?? 0,
        hasStarted: false,
        callbacks: pickCallbacks(attributes),
        audioElement: null,
    }
}

// a live, read-only view: every getter reads the record when it gets called
export function createSoundView(record: SoundRecord, actions: SoundViewActions): SoundView {
    return Object.freeze({
        get id() { return record.id },
        get state() { return record.state },
        get source() { return record.sources },
        get url() { return record.url },
        get codec() { return record.codec },
        get duration() { return record.duration },
        get loadingProgress() { return record.loadingProgress },
        get playedTimePercentage() { return record.playedTimePercentage },
        get loop() { return record.loop },
        get gain() { return record.gain },
        get audioBuffer() { return record.audioBuffer },
        get audioElement() { return record.audioElement },
        getCurrentTime: () => actions.getCurrentTime(),
        getDuration: () => record.duration,
        setDuration: (duration: number) => {
            if (isValidDuration(duration)) {
                record.duration = duration
                record.durationSetManually = true
            }
        },
        setLoop: (loop: boolean) => actions.setLoop(loop),
        getLoop: () => record.loop,
        setGain: (gain: number) => actions.setGain(gain),
    })
}
