import type { SoundRecord } from '../sound.ts'

export type ProgressCallback = (percent: number, total: number, loaded: number) => void

// what the player needs from a player mode; each mode keeps its browser objects
// (source nodes, gain nodes, the audio element) to itself
export interface PlaybackMode {
    // the sound that loses its audio element when this one loads (stop it first), null when
    // the mode has room for this sound (the buffer modes always have); never one of keep if it
    // can be helped; the load right after it gets that element
    evicts(sound: SoundRecord, keep: readonly SoundRecord[]): SoundRecord | null
    isLoaded(sound: SoundRecord): boolean
    // fills the sound's duration (unless set manually) and the mode's data,
    // rejects with a PlayerError (load_failed, decode_failed) or with the signal's reason
    load(sound: SoundRecord, signal: AbortSignal, onProgress: ProgressCallback): Promise<void>
    // resolves true once audio plays, false when a pause, a stop or another start
    // interrupted it (then onEnded never gets called), rejects with PlayerError play_not_allowed;
    // onEnded only fires for the real end of the playback this start began;
    // onOutsideChange (audio mode): something else than the mode paused the sound's audio element
    // (false), or played it again (true): the browser, a headset button, the lock screen
    start(sound: SoundRecord, position: number, onEnded: () => void, onOutsideChange?: (playing: boolean) => void): Promise<boolean>
    // returns the position (seconds)
    pause(sound: SoundRecord): number
    seek(sound: SoundRecord, position: number): Promise<void>
    stop(sound: SoundRecord): void
    // stops the sound and forgets everything the mode keeps for it (the sound left the queue)
    release(sound: SoundRecord): void
    // always a number (seconds)
    getPosition(sound: SoundRecord): number
    // applies the sound's loop and gain to what is playing
    applySettings(sound: SoundRecord): void
    // called during a user interaction (mobile browsers): afterwards its audio elements play
    // without one; both: the second element too (a crossfade or a preload can need it)
    unlock?(both: boolean): void
    // resolves once the audio of a sound that started or seeked reaches the audio graph, the
    // player fades it in from then on (audio mode: Firefox delivers an element's first samples
    // after its play() resolved); without it the audio is there as soon as start() resolves
    whenAudible?(sound: SoundRecord): Promise<void>
    dispose(): void
}
