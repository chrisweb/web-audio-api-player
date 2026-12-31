// compiled (not run) by npm run typecheck against the bundled dist/index.d.ts:
// an app using every public export with strict typescript
import {
    createPlayer,
    isSupported,
    PlayerError,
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
} from '../../dist/index.js'
import type {
    Player,
    PlayerOptions,
    PlayOptions,
    SoundsQueueOptions,
    SoundSource,
    SoundAttributes,
    SoundView,
    SoundState,
    SoundId,
    PlayerMode,
    VisibilityHiddenAction,
    WhereInQueue,
    AfterLoadingAction,
    PlayerErrorCode,
} from '../../dist/index.js'

const modes: PlayerMode[] = [PLAYER_MODE_AUDIO, PLAYER_MODE_AJAX, PLAYER_MODE_FETCH]
const hiddenActions: VisibilityHiddenAction[] = [VISIBILITY_HIDDEN_ACTION_MUTE, VISIBILITY_HIDDEN_ACTION_PAUSE]
const states: SoundState[] = [SOUND_STATE_STOPPED, SOUND_STATE_LOADING, SOUND_STATE_PLAYING, SOUND_STATE_PAUSED, SOUND_STATE_SEEKING]
const where: WhereInQueue[] = [WHERE_IN_QUEUE_AT_START, WHERE_IN_QUEUE_AT_END]
const afterLoading: AfterLoadingAction[] = [AFTER_LOADING_SEEK, AFTER_LOADING_PLAY]

const options: PlayerOptions = {
    volume: 80,
    loadPlayerMode: modes[0],
    visibilityHiddenAction: hiddenActions[1],
    crossOrigin: 'use-credentials',
    playInSilentMode: false,
    onError: (error: PlayerError) => {
        const code: PlayerErrorCode = error.code
        const id: SoundId | null = error.soundId
        return [code, id]
    },
    onVolumeChange: (volume: number, isMuted: boolean) => [volume, isMuted],
    onCurrentSoundChange: (sound: SoundView | null, previous: SoundView | null) => [sound, previous],
    onQueueChange: (queue: readonly SoundView[]) => queue.length,
}

const supported: boolean = isSupported(PLAYER_MODE_FETCH) && isSupported()
const player: Player = createPlayer(options)
const source: SoundSource = { url: 'a.mp3', codec: 'mp3', isPreferred: true }
const attributes: SoundAttributes = {
    id: 'a',
    source: [source],
    gain: 0.8,
    onPlaying: (percent: number, duration: number, playTime: number) => [percent, duration, playTime],
    onEnded: (willPlayNext: boolean) => willPlayNext,
}
const queueOptions: SoundsQueueOptions = { soundAttributes: attributes, whereInQueue: where[1] }
const sound: SoundView = player.addSoundToQueue(queueOptions)
const after: SoundView[] = player.addSoundsToQueue([{ soundAttributes: { id: 'b' }, whereInQueue: { afterSoundId: 'a' } }])
const playOptions: PlayOptions = { whichSound: PLAY_SOUND_NEXT, playTimeOffset: 2 }
const choices = [PLAY_SOUND_PREVIOUS, PLAY_SOUND_FIRST, PLAY_SOUND_LAST]

export async function useEverything(): Promise<unknown[]> {
    const played: SoundView | null = await player.play(playOptions)
    const loaded: SoundView = await player.loadSound(sound, afterLoading[0])
    const state: SoundState = sound.state
    const time: number = sound.getCurrentTime()
    const duration: number | null = sound.getDuration()
    sound.setLoop(true)
    sound.setGain(0.5)
    const isError = new PlayerError('invalid_argument', 'example') instanceof Error
    return [played, loaded, state, states, time, duration, after, choices, isError, supported, await player.getAudioContext()]
}
