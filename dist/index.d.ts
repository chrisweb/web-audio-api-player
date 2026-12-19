declare const SOUND_STATE_STOPPED = "sound_state_stopped";
declare const SOUND_STATE_PAUSED = "sound_state_paused";
declare const SOUND_STATE_PLAYING = "sound_state_playing";
declare const SOUND_STATE_SEEKING = "sound_state_seeking";
type typeSoundStates = typeof SOUND_STATE_STOPPED | typeof SOUND_STATE_PAUSED | typeof SOUND_STATE_PLAYING | typeof SOUND_STATE_SEEKING;
interface IOnProgress {
    (playingPercentage: number, duration: number, playTime: number): void;
}
interface IOnEnded {
    (willPlayNext: boolean): void;
}
interface IOnStarted {
    (playTimeOffset: number): void;
}
interface IOnPaused {
    (playTime: number): void;
}
interface IOnResumed {
    (playTime: number): void;
}
interface IOnStopped {
    (playTime: number): void;
}
interface IOnSeeking {
    (seekingPercentage: number, duration: number, playTime: number): void;
}
interface ISoundSource {
    url: string;
    codec?: string;
    isPreferred?: boolean;
}
interface ISoundAttributes {
    source?: (ISoundSource)[] | ISoundSource;
    id?: number | string;
    loop?: boolean;
    audioBuffer?: AudioBuffer;
    arrayBuffer?: ArrayBuffer;
    duration?: number;
    seekPercentage?: number;
    onLoading?: IOnProgress;
    onPlaying?: IOnProgress;
    onEnded?: IOnEnded;
    onStarted?: IOnStarted;
    onStopped?: IOnStopped;
    onPaused?: IOnPaused;
    onResumed?: IOnResumed;
    onSeeking?: IOnSeeking;
}
interface ISound extends ISoundAttributes, ISoundSource {
    sourceNode: AudioBufferSourceNode | MediaElementAudioSourceNode;
    gainNode: GainNode;
    isReadyToPLay: boolean;
    isBuffered: boolean;
    isBuffering: boolean;
    audioElement: HTMLAudioElement;
    audioBufferDate: Date;
    playTimeOffset: number;
    startTime: number;
    playTime: number;
    playedTimePercentage: number;
    state: typeSoundStates;
    loadingProgress: number;
    firstTimePlayed: boolean;
    isConnectToPlayerGain: boolean;
    durationSetManually: boolean;
    elapsedPlayTime: number;
    getCurrentTime(): number;
    getDuration(): number;
    setDuration(duration: number): void;
    setLoop(loop: boolean): void;
    getLoop(): boolean;
}
declare class PlayerSound implements ISound {
    static readonly SOUND_STATE_STOPPED = "sound_state_stopped";
    static readonly SOUND_STATE_PAUSED = "sound_state_paused";
    static readonly SOUND_STATE_PLAYING = "sound_state_playing";
    static readonly SOUND_STATE_SEEKING = "sound_state_seeking";
    source: (ISoundSource)[] | ISoundSource;
    url: string;
    codec: string;
    id: number | string;
    loop: boolean;
    sourceNode: AudioBufferSourceNode | MediaElementAudioSourceNode;
    gainNode: GainNode;
    isReadyToPLay: boolean;
    isBuffered: boolean;
    isBuffering: boolean;
    audioElement: HTMLAudioElement;
    audioBuffer: AudioBuffer;
    arrayBuffer: ArrayBuffer;
    audioBufferDate: Date;
    playTimeOffset: number;
    startTime: number;
    playTime: number;
    playedTimePercentage: number;
    state: typeSoundStates;
    loadingProgress: number;
    duration: number;
    durationSetManually: boolean;
    firstTimePlayed: boolean;
    isConnectToPlayerGain: boolean;
    elapsedPlayTime: number;
    seekPercentage: number;
    onLoading: IOnProgress;
    onPlaying: IOnProgress;
    onEnded: IOnEnded;
    onStarted: IOnStarted;
    onStopped: IOnStopped;
    onPaused: IOnPaused;
    onResumed: IOnResumed;
    onSeeking?: IOnSeeking;
    constructor(soundAttributes: ISoundAttributes);
    getCurrentTime(): number;
    getDuration(): number;
    setDuration(duration: number): void;
    setLoop(loop: boolean): void;
    getLoop(): boolean;
    protected _generateSoundId(): string;
}

type OnEndedCallbackType = (event: Event) => void;
interface IAudioOptions {
    audioContext: AudioContext;
    unlockAudioOnFirstUserInteraction: boolean;
    volume: number;
    persistVolume: boolean;
    loadPlayerMode: string;
    addAudioElementsToDom: boolean;
    volumeTransitionTime: number;
}
interface IAudioNodes {
    gainNode: GainNode;
    pannerNode?: PannerNode;
    stereoPannerNode?: StereoPannerNode;
    delayNode?: DelayNode;
    scriptProcessorNode?: ScriptProcessorNode;
    analyserNode?: AnalyserNode;
    biquadFilterNode?: BiquadFilterNode;
    channelMergeNode?: ChannelMergerNode;
    channelSplitterNode?: ChannelSplitterNode;
    convolverNode?: ConvolverNode;
    dynamicCompressorNode?: DynamicsCompressorNode;
    oscillatorNode?: OscillatorNode;
    waveShaperNode?: WaveShaperNode;
}
declare class PlayerAudio {
    protected _options: IAudioOptions;
    protected _audioContext: AudioContext;
    protected _volume: number;
    protected _audioNodes: IAudioNodes;
    protected _audioElement: HTMLAudioElement;
    protected _mediaElementAudioSourceNode: MediaElementAudioSourceNode;
    protected _isAudioUnlocked: boolean;
    protected _isAudioUnlocking: boolean;
    protected _unlockAudioListener: () => Promise<void>;
    constructor(options: IAudioOptions);
    protected _initialize(): void;
    getAudioNodes(): IAudioNodes;
    decodeAudio(arrayBuffer: ArrayBuffer): Promise<AudioBuffer>;
    protected _createAudioContext(): Promise<void>;
    protected _addFirstUserInteractionEventListeners(): void;
    protected _removeFirstUserInteractionEventListeners(): void;
    unlockAudio(): Promise<void>;
    protected _createAudioElementAndSource(): Promise<void>;
    protected _createAudioElement(forceCreate?: boolean): Promise<void>;
    getAudioElement(): Promise<HTMLAudioElement>;
    getAudioContext(): Promise<AudioContext>;
    unfreezeAudioContext(): Promise<void>;
    freezeAudioContext(): Promise<void>;
    isAudioContextFrozen(): boolean;
    detectAudioContextSupport(): boolean;
    detectAudioElementSupport(): boolean;
    protected _createAudioBufferSourceNode(): Promise<AudioBufferSourceNode>;
    protected _createMediaElementAudioSourceNode(): Promise<void>;
    protected _destroyMediaElementAudioSourceNode(): void;
    protected _destroyAudioBufferSourceNode(): void;
    protected _destroyAudioContext(): Promise<void>;
    shutDown(songsQueue: ISound[]): Promise<void>;
    protected _getPlayerGainNode(): Promise<GainNode>;
    protected _disconnectPlayerGainNode(): void;
    connectSound(sound: ISound, onEndedCallback: OnEndedCallbackType): Promise<void>;
    disconnectSound(sound: ISound): Promise<void>;
    protected _changePlayerGainValue(gainValue: number): Promise<void>;
    setVolume(volume: number, forceUpdateUserVolume?: boolean): Promise<number>;
    getVolume(): number;
    protected _initializeVolume(gainNode: GainNode): void;
}

declare const PLAYER_MODE_AUDIO = "player_mode_audio";
declare const PLAYER_MODE_AJAX = "player_mode_ajax";
declare const PLAYER_MODE_FETCH = "player_mode_fetch";
declare const WHERE_IN_QUEUE_AT_START = "prepend";
declare const WHERE_IN_QUEUE_AT_END = "append";
declare const AFTER_LOADING_SEEK = "after_loading_seek";
declare const AFTER_LOADING_PLAY = "after_loading_play";
declare const VISIBILITY_HIDDEN_ACTION_MUTE = "visibility_hidden_action_mute";
declare const VISIBILITY_HIDDEN_ACTION_PAUSE = "visibility_hidden_action_pause";
type typePlayerMode = typeof PLAYER_MODE_AUDIO | typeof PLAYER_MODE_AJAX | typeof PLAYER_MODE_FETCH;
type typeWhereInQueue = typeof WHERE_IN_QUEUE_AT_START | typeof WHERE_IN_QUEUE_AT_END;
type typeAfterLoadingAction = typeof AFTER_LOADING_SEEK | typeof AFTER_LOADING_PLAY;
type typeVisibilityHiddenAction = typeof VISIBILITY_HIDDEN_ACTION_MUTE | typeof VISIBILITY_HIDDEN_ACTION_PAUSE;
interface ICoreOptions {
    volume?: number;
    loopQueue?: boolean;
    loopSong?: boolean;
    soundsBaseUrl?: string;
    playingProgressIntervalTime?: number;
    playNextOnEnded?: boolean;
    stopOnReset?: boolean;
    visibilityWatch?: boolean;
    visibilityHiddenAction?: typeVisibilityHiddenAction;
    unlockAudioOnFirstUserInteraction?: boolean;
    persistVolume?: boolean;
    loadPlayerMode?: typePlayerMode;
    audioContext?: AudioContext;
    addAudioElementsToDom?: boolean;
    volumeTransitionTime?: number;
}
interface ISoundsQueueOptions {
    soundAttributes: ISoundAttributes;
    whereInQueue?: typeWhereInQueue;
}
interface IPlayOptions {
    whichSound?: number | string | undefined;
    playTimeOffset?: number;
}
interface IFindSoundById {
    soundId: string | number;
}
interface IFindBestSourceResponse {
    url: string;
    codec?: string;
}
interface IGetSoundFromQueue {
    whichSound?: string | number;
    updateIndex?: boolean;
}
declare class PlayerCore {
    protected _queue: ISound[];
    protected _currentIndex: number;
    protected _playerAudio: PlayerAudio;
    protected _playingProgressRequestId: number;
    protected _playingProgressPreviousTimestamp: DOMHighResTimeStamp;
    protected _postMuteVolume: number;
    protected _postVisibilityHiddenPlaying: boolean;
    protected _options: ICoreOptions;
    protected _visibilityChangeListener: () => void;
    static readonly WHERE_IN_QUEUE_AT_END = "append";
    static readonly WHERE_IN_QUEUE_AT_START = "prepend";
    static readonly AFTER_LOADING_SEEK = "after_loading_seek";
    static readonly AFTER_LOADING_PLAY = "after_loading_play";
    static readonly PLAY_SOUND_NEXT = "next";
    static readonly PLAY_SOUND_PREVIOUS = "previous";
    static readonly PLAY_SOUND_FIRST = "first";
    static readonly PLAY_SOUND_LAST = "last";
    static readonly CURRENT_SOUND = "current";
    static readonly PLAYER_MODE_AUDIO = "player_mode_audio";
    static readonly PLAYER_MODE_AJAX = "player_mode_ajax";
    static readonly PLAYER_MODE_FETCH = "player_mode_fetch";
    static readonly VISIBILITY_HIDDEN_ACTION_MUTE = "visibility_hidden_action_mute";
    static readonly VISIBILITY_HIDDEN_ACTION_PAUSE = "visibility_hidden_action_pause";
    constructor(playerOptions?: ICoreOptions);
    protected _initialize(): void;
    protected _audioOptions(): IAudioOptions;
    addSoundToQueue({ soundAttributes, whereInQueue }: ISoundsQueueOptions): ISound;
    protected _appendSoundToQueue(sound: ISound): void;
    protected _prependSoundToQueue(sound: ISound): void;
    resetQueue(): Promise<void>;
    reset(): void;
    getQueue(): ISound[];
    setVolume(volume: number): void;
    getVolume(): number;
    setLoopQueue(loopQueue: boolean): void;
    getLoopQueue(): boolean;
    mute(): void;
    unMute(): void;
    isMuted(): boolean;
    setPosition(soundPositionInPercent: number): Promise<void>;
    protected _setPosition(sound: ISound): void;
    setPositionInSeconds(soundPositionInSeconds: number, sound?: ISound): Promise<void>;
    loadSound(sound: ISound, afterLoadingAction?: typeAfterLoadingAction): Promise<ISound>;
    protected _loadSoundUsingAudioElement(sound: ISound, afterLoadingAction?: typeAfterLoadingAction): Promise<void>;
    protected _loadSoundUsingRequest(sound: ISound, afterLoadingAction?: typeAfterLoadingAction): Promise<void>;
    protected _decodeSound(sound: ISound, afterLoadingAction?: typeAfterLoadingAction): Promise<void>;
    protected _isCurrentSound(sound: ISound): boolean;
    play({ whichSound, playTimeOffset }?: IPlayOptions): Promise<ISound>;
    protected _play(sound: ISound): Promise<void>;
    protected _playAudioBuffer(sound: ISound): Promise<void>;
    protected _playMediaElementAudio(sound: ISound): Promise<boolean>;
    protected _triggerSoundCallbacks(sound: ISound): void;
    protected _progressTrigger: (sound: ISound, timestamp: DOMHighResTimeStamp) => void;
    protected _onEnded(event: Event): Promise<void>;
    protected _getSoundFromQueue({ whichSound, updateIndex }?: IGetSoundFromQueue): ISound;
    protected _findSoundById({ soundId }: IFindSoundById): [ISound, number];
    protected _findBestSource(soundSource: (ISoundSource)[] | ISoundSource): IFindBestSourceResponse;
    protected _checkCodecSupport(codec: string): boolean;
    protected _checkMimeTypesSupport(mediaMimeTypes: string[]): boolean;
    pause(): Promise<ISound>;
    stop(): Promise<ISound>;
    protected _stop(sound: ISound): Promise<void>;
    next(): Promise<ISound>;
    previous(): Promise<ISound>;
    first(): Promise<ISound>;
    last(): Promise<ISound>;
    setVisibilityWatch(visibilityWatch: boolean): void;
    getVisibilityWatch(): boolean;
    setVisibilityHiddenAction(visibilityHiddenAction: typeVisibilityHiddenAction): void;
    getVisibilityHiddenAction(): typeVisibilityHiddenAction;
    protected _handleVisibilityChange(): void;
    manuallyUnlockAudio(): Promise<void>;
    disconnect(): Promise<void>;
    getAudioContext(): Promise<AudioContext>;
    getCurrentSound(): ISound;
}

export { PlayerCore, PlayerSound };
export type { ICoreOptions, IPlayOptions, ISound, ISoundAttributes, ISoundsQueueOptions };
