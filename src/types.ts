import type {
    PLAYER_MODE_AUDIO,
    PLAYER_MODE_AJAX,
    PLAYER_MODE_FETCH,
    WHERE_IN_QUEUE_AT_START,
    WHERE_IN_QUEUE_AT_END,
    PLAY_SOUND_NEXT,
    PLAY_SOUND_PREVIOUS,
    PLAY_SOUND_FIRST,
    PLAY_SOUND_LAST,
    AFTER_LOADING_SEEK,
    AFTER_LOADING_PLAY,
    VISIBILITY_HIDDEN_ACTION_MUTE,
    VISIBILITY_HIDDEN_ACTION_PAUSE,
    SOUND_STATE_STOPPED,
    SOUND_STATE_LOADING,
    SOUND_STATE_PLAYING,
    SOUND_STATE_PAUSED,
    SOUND_STATE_SEEKING,
    CHANNEL_KIND_QUEUE,
} from './constants.ts'
import type { PlayerError } from './errors.ts'

export type SoundId = string | number

export type PlayerMode = typeof PLAYER_MODE_AUDIO | typeof PLAYER_MODE_AJAX | typeof PLAYER_MODE_FETCH

export type VisibilityHiddenAction = typeof VISIBILITY_HIDDEN_ACTION_MUTE | typeof VISIBILITY_HIDDEN_ACTION_PAUSE

export type WhereInQueue = typeof WHERE_IN_QUEUE_AT_START | typeof WHERE_IN_QUEUE_AT_END

export type AfterLoadingAction = typeof AFTER_LOADING_SEEK | typeof AFTER_LOADING_PLAY

export type WhichSound = SoundId | typeof PLAY_SOUND_NEXT | typeof PLAY_SOUND_PREVIOUS | typeof PLAY_SOUND_FIRST | typeof PLAY_SOUND_LAST

export type SoundState =
    | typeof SOUND_STATE_STOPPED
    | typeof SOUND_STATE_LOADING
    | typeof SOUND_STATE_PLAYING
    | typeof SOUND_STATE_PAUSED
    | typeof SOUND_STATE_SEEKING

export type CrossOrigin = 'anonymous' | 'use-credentials'

// per sound callbacks, same names and arguments as in 5.x
export type OnLoadingCallback = (loadingPercentage: number, total: number, loaded: number) => void
export type OnPlayingCallback = (playingPercentage: number, duration: number, playTime: number) => void
export type OnSeekingCallback = (seekingPercentage: number, duration: number, playTime: number) => void
export type OnStartedCallback = (playTimeOffset: number) => void
export type OnPausedCallback = (playTime: number) => void
export type OnResumedCallback = (playTime: number) => void
export type OnStoppedCallback = (playTime: number) => void
export type OnEndedCallback = (willPlayNext: boolean) => void

// player level callbacks
export type OnErrorCallback = (error: PlayerError) => void
export type OnVolumeChangeCallback = (volume: number, isMuted: boolean) => void
export type OnCurrentSoundChangeCallback = (sound: SoundView | null, previousSound: SoundView | null) => void
export type OnQueueChangeCallback = (queue: readonly SoundView[]) => void

export interface PlayerOptions {
    // 0 to 100, default 80
    volume?: number
    // default false
    loopQueue?: boolean
    // default ''
    soundsBaseUrl?: string
    // ms between onPlaying calls, default 200
    playingProgressIntervalTime?: number
    // default true
    playNextOnEnded?: boolean
    // default true
    stopOnReset?: boolean
    // ms, default 0: the crossfade of the default channel's play(), next(), ... without a fade option
    fade?: number
    // default false
    visibilityWatch?: boolean
    // default VISIBILITY_HIDDEN_ACTION_PAUSE
    visibilityHiddenAction?: VisibilityHiddenAction
    // default false
    unlockAudioOnFirstUserInteraction?: boolean
    // default true: plays like a music app, also when the switch of an iPhone is on silent
    // (false: the switch silences it, like the sounds of a game)
    playInSilentMode?: boolean
    // default true
    persistVolume?: boolean
    // default PLAYER_MODE_AUDIO
    loadPlayerMode?: PlayerMode
    // inject your own AudioContext (custom audio graph), the player never closes it
    audioContext?: AudioContext
    // default false
    addAudioElementsToDom?: boolean
    // ms, default 100
    volumeTransitionTime?: number
    // default 'anonymous' (audio element, XHR withCredentials, fetch credentials)
    crossOrigin?: CrossOrigin
    onError?: OnErrorCallback
    onVolumeChange?: OnVolumeChangeCallback
    onCurrentSoundChange?: OnCurrentSoundChangeCallback
    onQueueChange?: OnQueueChangeCallback
}

export interface PlayOptions {
    whichSound?: WhichSound
    // seconds
    playTimeOffset?: number
    // ms: fades in, and out the sound that played (equal power), default: the channel's fade
    fade?: number
}

export interface FadeOptions {
    // ms, equal power
    fade?: number
}

export interface SoundsQueueOptions {
    soundAttributes: SoundAttributes
    whereInQueue?: WhereInQueue | { afterSoundId: SoundId }
}

export interface SoundSource {
    url: string
    codec?: string
    isPreferred?: boolean
}

export interface SoundAttributes {
    source?: SoundSource | SoundSource[]
    id?: SoundId
    loop?: boolean
    audioBuffer?: AudioBuffer
    arrayBuffer?: ArrayBuffer
    duration?: number
    seekPercentage?: number
    // default 1: per sound loudness
    gain?: number
    onLoading?: OnLoadingCallback
    onPlaying?: OnPlayingCallback
    onSeeking?: OnSeekingCallback
    onStarted?: OnStartedCallback
    onPaused?: OnPausedCallback
    onResumed?: OnResumedCallback
    onStopped?: OnStoppedCallback
    onEnded?: OnEndedCallback
}

// a live, read-only view of a sound
export interface SoundView {
    readonly id: SoundId
    readonly state: SoundState
    readonly source: readonly SoundSource[]
    // the chosen source, once loaded
    readonly url: string | null
    readonly codec: string | null
    readonly duration: number | null
    // 0 to 100
    readonly loadingProgress: number
    // 0 to 100
    readonly playedTimePercentage: number
    readonly loop: boolean
    readonly gain: number
    // buffer modes: reuse or cache the decoded sound
    readonly audioBuffer: AudioBuffer | null
    // audio mode: read its buffered ranges
    readonly audioElement: HTMLAudioElement | null
    // always a number
    getCurrentTime(): number
    getDuration(): number | null
    setDuration(duration: number): void
    setLoop(loop: boolean): void
    getLoop(): boolean
    setGain(gain: number): void
}

// the queue and playback functions of the player and of every queue channel
export interface QueueControls {
    // playback: resolve once the action has taken effect, reject with a PlayerError
    play(options?: PlayOptions): Promise<SoundView | null>
    // with a fade: fades out first, the sound plays until then
    pause(options?: FadeOptions): Promise<SoundView | null>
    stop(options?: FadeOptions): Promise<SoundView | null>
    next(): Promise<SoundView | null>
    previous(): Promise<SoundView | null>
    first(): Promise<SoundView | null>
    last(): Promise<SoundView | null>
    setPosition(percent: number): Promise<void>
    setPositionInSeconds(seconds: number): Promise<void>
    loadSound(sound: SoundView | SoundId, afterLoadingAction?: AfterLoadingAction): Promise<SoundView>
    // queue
    addSoundToQueue(options: SoundsQueueOptions): SoundView
    addSoundsToQueue(options: SoundsQueueOptions[]): SoundView[]
    resetQueue(): Promise<void>
    getQueue(): readonly SoundView[]
    getCurrentSound(): SoundView | null
    setLoopQueue(loopQueue: boolean): void
    getLoopQueue(): boolean
    // ms, the crossfade of play(), next(), previous(), first() and last() without a fade option
    setFade(fade: number): void
    getFade(): number
}

export type ChannelKind = typeof CHANNEL_KIND_QUEUE

// what every channel has
export interface ChannelBase {
    readonly name: string
    readonly kind: ChannelKind
    // the channel's volume, 0 to 100 (under the player's master volume)
    setVolume(volume: number): Promise<number>
    getVolume(): number
    mute(): Promise<void>
    unMute(): Promise<void>
    isMuted(): boolean
    // a sound of the channel plays
    isPlaying(): boolean
}

// a queue and one sound at a time, like the player's own (the default channel)
export interface QueueChannel extends QueueControls, ChannelBase {
    readonly kind: typeof CHANNEL_KIND_QUEUE
}

export type Channel = QueueChannel

export interface QueueChannelOptions {
    // unique in the player, not DEFAULT_CHANNEL
    name: string
    // default PLAYER_MODE_AUDIO
    loadPlayerMode?: PlayerMode
    // 0 to 100, default 100 (not persisted)
    volume?: number
    // default false
    loopQueue?: boolean
    // default: the player's
    soundsBaseUrl?: string
    // ms between onPlaying calls, default 200
    playingProgressIntervalTime?: number
    // default true
    playNextOnEnded?: boolean
    // default true
    stopOnReset?: boolean
    // ms, default 0: the crossfade of play(), next(), ... without a fade option
    fade?: number
    // default: the player's
    crossOrigin?: CrossOrigin
    // default false
    addAudioElementsToDom?: boolean
    onVolumeChange?: OnVolumeChangeCallback
    onCurrentSoundChange?: OnCurrentSoundChangeCallback
    onQueueChange?: OnQueueChangeCallback
}

// the queue functions play the default channel
export interface Player extends QueueControls {
    // the master volume: every channel is under it
    setVolume(volume: number): Promise<number>
    getVolume(): number
    mute(): Promise<void>
    unMute(): Promise<void>
    isMuted(): boolean
    // channels
    addQueueChannel(options: QueueChannelOptions): QueueChannel
    // without a name: the default channel
    getChannel(): QueueChannel
    getChannel(name: string): Channel | null
    getChannels(): readonly Channel[]
    // stops its sounds and frees them, not the default channel
    removeChannel(name: string): Promise<void>
    // stops every channel
    stopAll(options?: FadeOptions): Promise<void>
    // options at runtime
    setVisibilityWatch(visibilityWatch: boolean): void
    getVisibilityWatch(): boolean
    setVisibilityHiddenAction(action: VisibilityHiddenAction): void
    getVisibilityHiddenAction(): VisibilityHiddenAction
    // audio
    getAudioContext(): Promise<AudioContext>
    manuallyUnlockAudio(): Promise<void>
    // also removes every listener the player added to the document
    disconnect(): Promise<void>
}
