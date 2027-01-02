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
    DEFAULT_CHANNEL,
    CHANNEL_KIND_QUEUE,
    CHANNEL_KIND_SOUNDS,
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
    Channel,
    ChannelBase,
    ChannelKind,
    QueueChannel,
    QueueChannelOptions,
    QueueControls,
    FadeOptions,
    SoundsChannel,
    SoundsChannelOptions,
    ChannelSound,
    ChannelSoundAttributes,
    SoundPlay,
    SoundPlayOptions,
} from '../../dist/index.js'

const modes: PlayerMode[] = [PLAYER_MODE_AUDIO, PLAYER_MODE_AJAX, PLAYER_MODE_FETCH]
const hiddenActions: VisibilityHiddenAction[] = [VISIBILITY_HIDDEN_ACTION_MUTE, VISIBILITY_HIDDEN_ACTION_PAUSE]
const states: SoundState[] = [SOUND_STATE_STOPPED, SOUND_STATE_LOADING, SOUND_STATE_PLAYING, SOUND_STATE_PAUSED, SOUND_STATE_SEEKING]
const where: WhereInQueue[] = [WHERE_IN_QUEUE_AT_START, WHERE_IN_QUEUE_AT_END]
const afterLoading: AfterLoadingAction[] = [AFTER_LOADING_SEEK, AFTER_LOADING_PLAY]

const options: PlayerOptions = {
    volume: 80,
    declickTime: 25,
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

const channelOptions: QueueChannelOptions = {
    name: 'ambient',
    declickTime: 0,
    loadPlayerMode: PLAYER_MODE_AJAX,
    volume: 60,
    loopQueue: true,
    onVolumeChange: (volume: number, isMuted: boolean) => [volume, isMuted],
}

export async function useChannels(): Promise<unknown[]> {
    const ambient: QueueChannel = player.addQueueChannel(channelOptions)
    const main: QueueChannel = player.getChannel()
    const named: Channel | null = player.getChannel(DEFAULT_CHANNEL)
    const all: readonly Channel[] = player.getChannels()
    const kind: ChannelKind = ambient.kind
    const isQueue: boolean = kind === CHANNEL_KIND_QUEUE
    const base: ChannelBase = ambient
    const controls: QueueControls = ambient
    const rain: SoundView = ambient.addSoundToQueue({ soundAttributes: { id: 'rain' } })
    const volume: number = await ambient.setVolume(40)
    await ambient.mute()
    const playing: boolean = base.isPlaying() || ambient.isMuted()
    await controls.play({ whichSound: 'rain', fade: 1500 })
    const fadeOptions: FadeOptions = { fade: 1500 }
    await ambient.pause(fadeOptions)
    await ambient.stop({ fade: 500 })
    ambient.setFade(1000)
    const fade: number = ambient.getFade() + player.getFade()
    await player.stopAll(fadeOptions)
    await player.removeChannel('ambient')
    return [main.name, named, all, isQueue, rain, volume, playing, ambient.getVolume(), fade]
}

export async function useSounds(): Promise<unknown[]> {
    const soundsOptions: SoundsChannelOptions = { name: 'effects', loadPlayerMode: PLAYER_MODE_FETCH, volume: 80, onVolumeChange: (volume: number) => volume }
    const effects: SoundsChannel = player.addSoundsChannel(soundsOptions)
    const isSounds: boolean = effects.kind === CHANNEL_KIND_SOUNDS
    const attributes: ChannelSoundAttributes = { id: 'step', source: { url: 'step.mp3', codec: 'mp3' }, gain: 0.9, loop: false, maxPlays: 4 }
    const step: ChannelSound = effects.addSound(attributes)
    const loaded: ChannelSound = await effects.loadSound('step')
    const playOptions: SoundPlayOptions = { gain: 0.5, loop: true, fade: 300, offset: 1, onEnded: () => {} }
    const play: SoundPlay = effects.play(step, playOptions)
    play.setGain(0.7, { fade: 200 })
    play.stop({ fade: 500 })
    const once: SoundPlay = effects.playOnce({ source: { url: 'boom.mp3' } })
    step.setGain(1)
    effects.stopSound('step', { fade: 100 })
    effects.pause()
    effects.resume()
    effects.stop()
    effects.removeSound(step)
    const sounds: readonly ChannelSound[] = effects.getSounds()
    const found: ChannelSound | null = effects.getSound('step')
    const facts = [step.id, step.gain, step.loop, step.maxPlays, step.duration, step.audioBuffer, step.isLoaded, step.playing, play.ended, once.sound]
    return [isSounds, loaded, sounds, found, facts]
}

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
