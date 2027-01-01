declare const PLAYER_MODE_AUDIO = "player_mode_audio";
declare const PLAYER_MODE_AJAX = "player_mode_ajax";
declare const PLAYER_MODE_FETCH = "player_mode_fetch";
declare const WHERE_IN_QUEUE_AT_START = "prepend";
declare const WHERE_IN_QUEUE_AT_END = "append";
declare const PLAY_SOUND_NEXT = "next";
declare const PLAY_SOUND_PREVIOUS = "previous";
declare const PLAY_SOUND_FIRST = "first";
declare const PLAY_SOUND_LAST = "last";
declare const AFTER_LOADING_SEEK = "after_loading_seek";
declare const AFTER_LOADING_PLAY = "after_loading_play";
declare const VISIBILITY_HIDDEN_ACTION_MUTE = "visibility_hidden_action_mute";
declare const VISIBILITY_HIDDEN_ACTION_PAUSE = "visibility_hidden_action_pause";
declare const SOUND_STATE_STOPPED = "sound_state_stopped";
declare const SOUND_STATE_LOADING = "sound_state_loading";
declare const SOUND_STATE_PLAYING = "sound_state_playing";
declare const SOUND_STATE_PAUSED = "sound_state_paused";
declare const SOUND_STATE_SEEKING = "sound_state_seeking";
declare const DEFAULT_CHANNEL = "default";
declare const CHANNEL_KIND_QUEUE = "channel_kind_queue";
declare const CHANNEL_KIND_SOUNDS = "channel_kind_sounds";

type PlayerErrorCode = 'not_supported' | 'no_supported_source' | 'unknown_codec' | 'load_failed' | 'decode_failed' | 'play_not_allowed' | 'invalid_argument' | 'disconnected';
interface PlayerErrorOptions {
    soundId?: SoundId;
    cause?: unknown;
}
declare class PlayerError extends Error {
    readonly code: PlayerErrorCode;
    readonly soundId: SoundId | null;
    readonly cause?: unknown;
    constructor(code: PlayerErrorCode, message: string, options?: PlayerErrorOptions);
}

type SoundId = string | number;
type PlayerMode = typeof PLAYER_MODE_AUDIO | typeof PLAYER_MODE_AJAX | typeof PLAYER_MODE_FETCH;
type VisibilityHiddenAction = typeof VISIBILITY_HIDDEN_ACTION_MUTE | typeof VISIBILITY_HIDDEN_ACTION_PAUSE;
type WhereInQueue = typeof WHERE_IN_QUEUE_AT_START | typeof WHERE_IN_QUEUE_AT_END;
type AfterLoadingAction = typeof AFTER_LOADING_SEEK | typeof AFTER_LOADING_PLAY;
type WhichSound = SoundId | typeof PLAY_SOUND_NEXT | typeof PLAY_SOUND_PREVIOUS | typeof PLAY_SOUND_FIRST | typeof PLAY_SOUND_LAST;
type SoundState = typeof SOUND_STATE_STOPPED | typeof SOUND_STATE_LOADING | typeof SOUND_STATE_PLAYING | typeof SOUND_STATE_PAUSED | typeof SOUND_STATE_SEEKING;
type CrossOrigin = 'anonymous' | 'use-credentials';
type OnLoadingCallback = (loadingPercentage: number, total: number, loaded: number) => void;
type OnPlayingCallback = (playingPercentage: number, duration: number, playTime: number) => void;
type OnSeekingCallback = (seekingPercentage: number, duration: number, playTime: number) => void;
type OnStartedCallback = (playTimeOffset: number) => void;
type OnPausedCallback = (playTime: number) => void;
type OnResumedCallback = (playTime: number) => void;
type OnStoppedCallback = (playTime: number) => void;
type OnEndedCallback = (willPlayNext: boolean) => void;
type OnErrorCallback = (error: PlayerError) => void;
type OnVolumeChangeCallback = (volume: number, isMuted: boolean) => void;
type OnCurrentSoundChangeCallback = (sound: SoundView | null, previousSound: SoundView | null) => void;
type OnQueueChangeCallback = (queue: readonly SoundView[]) => void;
interface PlayerOptions {
    volume?: number;
    loopQueue?: boolean;
    soundsBaseUrl?: string;
    playingProgressIntervalTime?: number;
    playNextOnEnded?: boolean;
    stopOnReset?: boolean;
    fade?: number;
    declickTime?: number;
    visibilityWatch?: boolean;
    visibilityHiddenAction?: VisibilityHiddenAction;
    unlockAudioOnFirstUserInteraction?: boolean;
    playInSilentMode?: boolean;
    persistVolume?: boolean;
    loadPlayerMode?: PlayerMode;
    audioContext?: AudioContext;
    addAudioElementsToDom?: boolean;
    volumeTransitionTime?: number;
    crossOrigin?: CrossOrigin;
    onError?: OnErrorCallback;
    onVolumeChange?: OnVolumeChangeCallback;
    onCurrentSoundChange?: OnCurrentSoundChangeCallback;
    onQueueChange?: OnQueueChangeCallback;
}
interface PlayOptions {
    whichSound?: WhichSound;
    playTimeOffset?: number;
    fade?: number;
}
interface FadeOptions {
    fade?: number;
}
interface SoundsQueueOptions {
    soundAttributes: SoundAttributes;
    whereInQueue?: WhereInQueue | {
        afterSoundId: SoundId;
    };
}
interface SoundSource {
    url: string;
    codec?: string;
    isPreferred?: boolean;
}
interface SoundAttributes {
    source?: SoundSource | SoundSource[];
    id?: SoundId;
    loop?: boolean;
    audioBuffer?: AudioBuffer;
    arrayBuffer?: ArrayBuffer;
    duration?: number;
    seekPercentage?: number;
    gain?: number;
    onLoading?: OnLoadingCallback;
    onPlaying?: OnPlayingCallback;
    onSeeking?: OnSeekingCallback;
    onStarted?: OnStartedCallback;
    onPaused?: OnPausedCallback;
    onResumed?: OnResumedCallback;
    onStopped?: OnStoppedCallback;
    onEnded?: OnEndedCallback;
}
interface SoundView {
    readonly id: SoundId;
    readonly state: SoundState;
    readonly source: readonly SoundSource[];
    readonly url: string | null;
    readonly codec: string | null;
    readonly duration: number | null;
    readonly loadingProgress: number;
    readonly playedTimePercentage: number;
    readonly loop: boolean;
    readonly gain: number;
    readonly audioBuffer: AudioBuffer | null;
    readonly audioElement: HTMLAudioElement | null;
    getCurrentTime(): number;
    getDuration(): number | null;
    setDuration(duration: number): void;
    setLoop(loop: boolean): void;
    getLoop(): boolean;
    setGain(gain: number): void;
}
interface QueueControls {
    play(options?: PlayOptions): Promise<SoundView | null>;
    pause(options?: FadeOptions): Promise<SoundView | null>;
    stop(options?: FadeOptions): Promise<SoundView | null>;
    next(): Promise<SoundView | null>;
    previous(): Promise<SoundView | null>;
    first(): Promise<SoundView | null>;
    last(): Promise<SoundView | null>;
    setPosition(percent: number): Promise<void>;
    setPositionInSeconds(seconds: number): Promise<void>;
    loadSound(sound: SoundView | SoundId, afterLoadingAction?: AfterLoadingAction): Promise<SoundView>;
    addSoundToQueue(options: SoundsQueueOptions): SoundView;
    addSoundsToQueue(options: SoundsQueueOptions[]): SoundView[];
    resetQueue(): Promise<void>;
    getQueue(): readonly SoundView[];
    getCurrentSound(): SoundView | null;
    setLoopQueue(loopQueue: boolean): void;
    getLoopQueue(): boolean;
    setFade(fade: number): void;
    getFade(): number;
}
type ChannelKind = typeof CHANNEL_KIND_QUEUE | typeof CHANNEL_KIND_SOUNDS;
interface ChannelBase {
    readonly name: string;
    readonly kind: ChannelKind;
    setVolume(volume: number): Promise<number>;
    getVolume(): number;
    mute(): Promise<void>;
    unMute(): Promise<void>;
    isMuted(): boolean;
    isPlaying(): boolean;
}
interface QueueChannel extends QueueControls, ChannelBase {
    readonly kind: typeof CHANNEL_KIND_QUEUE;
}
type Channel = QueueChannel | SoundsChannel;
interface ChannelSoundAttributes {
    id?: SoundId;
    source?: SoundSource | SoundSource[];
    arrayBuffer?: ArrayBuffer;
    audioBuffer?: AudioBuffer;
    gain?: number;
    loop?: boolean;
    maxPlays?: number;
}
interface ChannelSound {
    readonly id: SoundId;
    readonly gain: number;
    readonly loop: boolean;
    readonly maxPlays: number | null;
    readonly duration: number | null;
    readonly audioBuffer: AudioBuffer | null;
    readonly isLoaded: boolean;
    readonly playing: number;
    setGain(gain: number): void;
}
interface SoundPlayOptions {
    gain?: number;
    loop?: boolean;
    fade?: number;
    offset?: number;
    onEnded?: () => void;
}
interface SoundPlay {
    readonly sound: ChannelSound;
    readonly ended: boolean;
    stop(options?: FadeOptions): void;
    setGain(gain: number, options?: FadeOptions): void;
}
interface SoundsChannel extends ChannelBase {
    readonly kind: typeof CHANNEL_KIND_SOUNDS;
    addSound(attributes: ChannelSoundAttributes): ChannelSound;
    getSound(id: SoundId): ChannelSound | null;
    getSounds(): readonly ChannelSound[];
    loadSound(sound: ChannelSound | SoundId): Promise<ChannelSound>;
    removeSound(sound: ChannelSound | SoundId): void;
    play(sound: ChannelSound | SoundId, options?: SoundPlayOptions): SoundPlay;
    playOnce(attributes: ChannelSoundAttributes, options?: SoundPlayOptions): SoundPlay;
    stopSound(sound: ChannelSound | SoundId, options?: FadeOptions): void;
    stop(options?: FadeOptions): void;
    pause(): void;
    resume(): void;
}
interface SoundsChannelOptions {
    name: string;
    loadPlayerMode?: typeof PLAYER_MODE_AJAX | typeof PLAYER_MODE_FETCH;
    volume?: number;
    soundsBaseUrl?: string;
    crossOrigin?: CrossOrigin;
    onVolumeChange?: OnVolumeChangeCallback;
}
interface QueueChannelOptions {
    name: string;
    loadPlayerMode?: PlayerMode;
    volume?: number;
    loopQueue?: boolean;
    soundsBaseUrl?: string;
    playingProgressIntervalTime?: number;
    playNextOnEnded?: boolean;
    stopOnReset?: boolean;
    fade?: number;
    declickTime?: number;
    crossOrigin?: CrossOrigin;
    addAudioElementsToDom?: boolean;
    onVolumeChange?: OnVolumeChangeCallback;
    onCurrentSoundChange?: OnCurrentSoundChangeCallback;
    onQueueChange?: OnQueueChangeCallback;
}
interface Player extends QueueControls {
    setVolume(volume: number): Promise<number>;
    getVolume(): number;
    mute(): Promise<void>;
    unMute(): Promise<void>;
    isMuted(): boolean;
    addQueueChannel(options: QueueChannelOptions): QueueChannel;
    addSoundsChannel(options: SoundsChannelOptions): SoundsChannel;
    getChannel(): QueueChannel;
    getChannel(name: string): Channel | null;
    getChannels(): readonly Channel[];
    removeChannel(name: string): Promise<void>;
    stopAll(options?: FadeOptions): Promise<void>;
    setVisibilityWatch(visibilityWatch: boolean): void;
    getVisibilityWatch(): boolean;
    setVisibilityHiddenAction(action: VisibilityHiddenAction): void;
    getVisibilityHiddenAction(): VisibilityHiddenAction;
    getAudioContext(): Promise<AudioContext>;
    manuallyUnlockAudio(): Promise<void>;
    disconnect(): Promise<void>;
}

declare function createPlayer(options?: PlayerOptions): Player;
declare function isSupported(loadPlayerMode?: PlayerMode): boolean;

export { AFTER_LOADING_PLAY, AFTER_LOADING_SEEK, CHANNEL_KIND_QUEUE, CHANNEL_KIND_SOUNDS, DEFAULT_CHANNEL, PLAYER_MODE_AJAX, PLAYER_MODE_AUDIO, PLAYER_MODE_FETCH, PLAY_SOUND_FIRST, PLAY_SOUND_LAST, PLAY_SOUND_NEXT, PLAY_SOUND_PREVIOUS, PlayerError, SOUND_STATE_LOADING, SOUND_STATE_PAUSED, SOUND_STATE_PLAYING, SOUND_STATE_SEEKING, SOUND_STATE_STOPPED, VISIBILITY_HIDDEN_ACTION_MUTE, VISIBILITY_HIDDEN_ACTION_PAUSE, WHERE_IN_QUEUE_AT_END, WHERE_IN_QUEUE_AT_START, createPlayer, isSupported };
export type { AfterLoadingAction, Channel, ChannelBase, ChannelKind, ChannelSound, ChannelSoundAttributes, CrossOrigin, FadeOptions, OnCurrentSoundChangeCallback, OnEndedCallback, OnErrorCallback, OnLoadingCallback, OnPausedCallback, OnPlayingCallback, OnQueueChangeCallback, OnResumedCallback, OnSeekingCallback, OnStartedCallback, OnStoppedCallback, OnVolumeChangeCallback, PlayOptions, Player, PlayerErrorCode, PlayerMode, PlayerOptions, QueueChannel, QueueChannelOptions, QueueControls, SoundAttributes, SoundId, SoundPlay, SoundPlayOptions, SoundSource, SoundState, SoundView, SoundsChannel, SoundsChannelOptions, SoundsQueueOptions, VisibilityHiddenAction, WhereInQueue, WhichSound };
