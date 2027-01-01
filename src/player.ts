import {
    PLAYER_MODE_AUDIO,
    PLAYER_MODE_FETCH,
    VISIBILITY_HIDDEN_ACTION_PAUSE,
} from './constants.ts'
import { PlayerError, toPlayerError } from './errors.ts'
import { browserEnvironment } from './environment.ts'
import { createAudioGraph } from './audio-graph.ts'
import { readInitialVolume, storeVolume, assertVolume, volumeToGain } from './volume.ts'
import { attachUnlockListeners } from './unlock.ts'
import { createSilentMode } from './silent-mode.ts'
import { createQueueChannel } from './channels/queue-channel.ts'
import { watchVisibility } from './visibility.ts'
import { createAudioElementMode } from './modes/audio-element.ts'
import { createBufferMode } from './modes/buffer.ts'
import { createXhrLoader } from './modes/xhr-loader.ts'
import { createFetchLoader } from './modes/fetch-loader.ts'
import type { Environment } from './environment.ts'
import type { ChannelGraph } from './audio-graph.ts'
import type { PlaybackMode } from './modes/types.ts'
import type { ChannelContext } from './channels/types.ts'
import type { QueueChannelInternal } from './channels/queue-channel.ts'
import type {
    Player,
    PlayerOptions,
    VisibilityHiddenAction,
    CrossOrigin,
    PlayerMode,
} from './types.ts'

interface ResolvedOptions {
    volume: number
    loopQueue: boolean
    soundsBaseUrl: string
    playingProgressIntervalTime: number
    playNextOnEnded: boolean
    stopOnReset: boolean
    visibilityWatch: boolean
    visibilityHiddenAction: VisibilityHiddenAction
    unlockAudioOnFirstUserInteraction: boolean
    playInSilentMode: boolean
    persistVolume: boolean
    loadPlayerMode: PlayerMode
    addAudioElementsToDom: boolean
    volumeTransitionTime: number
    crossOrigin: CrossOrigin
}

const DEFAULT_OPTIONS: ResolvedOptions = {
    volume: 80,
    loopQueue: false,
    soundsBaseUrl: '',
    playingProgressIntervalTime: 200,
    playNextOnEnded: true,
    stopOnReset: true,
    visibilityWatch: false,
    visibilityHiddenAction: VISIBILITY_HIDDEN_ACTION_PAUSE,
    unlockAudioOnFirstUserInteraction: false,
    playInSilentMode: true,
    persistVolume: true,
    loadPlayerMode: PLAYER_MODE_AUDIO,
    addAudioElementsToDom: false,
    volumeTransitionTime: 100,
    crossOrigin: 'anonymous',
}

function playerOptionsOf(options: PlayerOptions): ResolvedOptions {
    const resolved = { ...DEFAULT_OPTIONS }
    for (const key of Object.keys(DEFAULT_OPTIONS) as (keyof ResolvedOptions)[]) {
        if (options[key] !== undefined) {
            Object.assign(resolved, { [key]: options[key] })
        }
    }
    return resolved
}

// ms: when the browser can't tell whether audio is allowed (see Environment.isAudioAllowed),
// a suspended audio context that didn't start in this time is locked by the browser
const RESUME_TIMEOUT = 1000

export function createPlayer(options: PlayerOptions = {}): Player {
    return createPlayerWithEnvironment(options, browserEnvironment())
}

// why a browser can't run a player in this mode, null when it can (createPlayer throws not_supported then)
function unsupported(environment: Environment, loadPlayerMode: PlayerMode, hasOwnAudioContext: boolean): string | null {
    if (!environment.support.audioContext && !hasOwnAudioContext) {
        return 'this browser has no Web Audio API (AudioContext)'
    }
    if (loadPlayerMode === PLAYER_MODE_AUDIO && !environment.support.audioElement) {
        return 'this browser has no audio element'
    }
    if (loadPlayerMode === PLAYER_MODE_FETCH && !environment.support.fetch) {
        return 'this browser has no fetch()'
    }
    return null
}

// whether createPlayer() works in this browser (with your own audioContext it can work anyway)
export function isSupported(loadPlayerMode: PlayerMode = PLAYER_MODE_AUDIO): boolean {
    // no browser: server side rendering
    if (typeof (globalThis as { document?: unknown }).document === 'undefined') {
        return false
    }
    return isSupportedIn(browserEnvironment(), loadPlayerMode)
}

export function isSupportedIn(environment: Environment, loadPlayerMode: PlayerMode = PLAYER_MODE_AUDIO): boolean {
    return unsupported(environment, loadPlayerMode, false) === null
}

// the player mode of a channel
function modeFor(environment: Environment, loadPlayerMode: PlayerMode, settings: { addAudioElementsToDom: boolean, crossOrigin: CrossOrigin }): (graph: ChannelGraph) => PlaybackMode {
    return (graph) => loadPlayerMode === PLAYER_MODE_AUDIO
        ? createAudioElementMode(graph, environment, settings)
        : createBufferMode(graph, loadPlayerMode === PLAYER_MODE_FETCH ? createFetchLoader(environment, settings.crossOrigin) : createXhrLoader(environment, settings.crossOrigin))
}

// createPlayer with another browser (tests) and, for tests, another player mode
export function createPlayerWithEnvironment(userOptions: PlayerOptions, environment: Environment, createMode?: (graph: ChannelGraph) => PlaybackMode): Player {

    const options = playerOptionsOf(userOptions)
    const isAudioMode = options.loadPlayerMode === PLAYER_MODE_AUDIO

    assertVolume(options.volume)
    const reason = unsupported(environment, options.loadPlayerMode, userOptions.audioContext !== undefined)
    if (reason !== null) {
        throw new PlayerError('not_supported', reason)
    }

    let volume = readInitialVolume(options.volume, options.persistVolume, environment.storage)
    let muted = false
    const graph = createAudioGraph(environment, { audioContext: userOptions.audioContext, gain: volumeToGain(volume), volumeTransitionTime: options.volumeTransitionTime, resumeTimeout: RESUME_TIMEOUT })
    const silentMode = createSilentMode(environment, { playInSilentMode: options.playInSilentMode, usesWebAudio: !isAudioMode })
    let disconnected = false
    let detachVisibility: (() => void) | null = null
    let mutedByVisibility = false

    // ---- what the channels share

    const ensureConnected = (): void => {
        if (disconnected) {
            throw new PlayerError('disconnected', 'the player is disconnected')
        }
    }

    const reportError = (error: unknown): void => {
        const playerError = toPlayerError(error)
        if (userOptions.onError !== undefined) {
            userOptions.onError(playerError)
        } else {
            environment.reportError(playerError)
        }
    }

    // an exception in a callback of the app must not break the player
    const safely = (callback: () => void): void => {
        try {
            callback()
        } catch (error) {
            environment.reportError(error)
        }
    }

    const channels: QueueChannelInternal[] = []
    const anyPlaying = (): boolean => channels.some((channel) => channel.isPlaying())

    const context: ChannelContext = {
        environment,
        graph,
        silentMode,
        reportError,
        safely,
        ensureConnected,
        isDisconnected: () => disconnected,
        pauseSilentModeWhenIdle: () => {
            if (!anyPlaying()) {
                silentMode.pause()
            }
        },
        freezeWhenIdle: async () => {
            if (!anyPlaying()) {
                await graph.freeze()
            }
        },
    }

    // the default channel: the queue functions of the player (its volume stays at 100%, the
    // player's volume is the master volume)
    const defaultChannel = createQueueChannel(context, {
        name: 'default',
        loadPlayerMode: options.loadPlayerMode,
        volume: 100,
        loopQueue: options.loopQueue,
        soundsBaseUrl: options.soundsBaseUrl,
        playingProgressIntervalTime: options.playingProgressIntervalTime,
        playNextOnEnded: options.playNextOnEnded,
        stopOnReset: options.stopOnReset,
        volumeTransitionTime: options.volumeTransitionTime,
        onCurrentSoundChange: userOptions.onCurrentSoundChange,
        onQueueChange: userOptions.onQueueChange,
    }, createMode ?? modeFor(environment, options.loadPlayerMode, { addAudioElementsToDom: options.addAudioElementsToDom, crossOrigin: options.crossOrigin }))
    channels.push(defaultChannel)

    // ---- the master volume

    const emitVolumeChange = (): void => {
        const callback = userOptions.onVolumeChange
        if (callback !== undefined) {
            safely(() => callback(volume, muted))
        }
    }

    const applyGain = (): Promise<void> => graph.setGain(muted ? 0 : volumeToGain(volume))

    async function setVolume(newVolume: number): Promise<number> {
        ensureConnected()
        assertVolume(newVolume)
        volume = newVolume
        if (options.persistVolume) {
            storeVolume(environment.storage, volume)
        }
        // while muted the gain stays at 0, unMute() applies the new volume
        if (!muted) {
            await applyGain()
        }
        emitVolumeChange()
        return volume
    }

    async function mute(): Promise<void> {
        ensureConnected()
        if (!muted) {
            muted = true
            await applyGain()
            emitVolumeChange()
        }
    }

    async function unMute(): Promise<void> {
        ensureConnected()
        if (muted) {
            muted = false
            await applyGain()
            emitVolumeChange()
        }
    }

    // what the app does while the page is hidden wins over the automatic unmute
    const byApp = <A extends unknown[], R>(action: (...args: A) => R) => (...args: A): R => {
        mutedByVisibility = false
        return action(...args)
    }

    // ---- visibility and unlocking

    const onHidden = (): void => {
        if (options.visibilityHiddenAction === VISIBILITY_HIDDEN_ACTION_PAUSE) {
            for (const channel of channels) {
                channel.hide()
            }
        } else {
            mutedByVisibility = !muted
            if (mutedByVisibility) {
                mute().catch(reportError)
            }
        }
    }

    // undoes what onHidden did, also when the hidden action changed in between
    const onVisible = (): void => {
        for (const channel of channels) {
            channel.show()
        }
        if (mutedByVisibility) {
            mutedByVisibility = false
            unMute().catch(reportError)
        }
    }

    function setVisibilityWatch(visibilityWatch: boolean): void {
        ensureConnected()
        options.visibilityWatch = visibilityWatch
        if (visibilityWatch && detachVisibility === null) {
            detachVisibility = watchVisibility(environment.document, onHidden, onVisible)
        } else if (!visibilityWatch && detachVisibility !== null) {
            detachVisibility()
            detachVisibility = null
        }
    }

    const unlock = async (): Promise<void> => {
        // the audio elements (iOS) and the audio context (Android, desktop)
        for (const channel of channels) {
            channel.unlock()
        }
        silentMode.unlock()
        await graph.unlock()
    }

    // ---- the player

    const detachUnlock = options.unlockAudioOnFirstUserInteraction ? attachUnlockListeners(environment.document, unlock, reportError) : null
    if (options.visibilityWatch) {
        setVisibilityWatch(true)
    }

    return {
        play: defaultChannel.play,
        pause: defaultChannel.pause,
        stop: defaultChannel.stop,
        next: defaultChannel.next,
        previous: defaultChannel.previous,
        first: defaultChannel.first,
        last: defaultChannel.last,
        setPosition: defaultChannel.setPosition,
        setPositionInSeconds: defaultChannel.setPositionInSeconds,
        loadSound: defaultChannel.loadSound,
        addSoundToQueue: defaultChannel.addSoundToQueue,
        addSoundsToQueue: defaultChannel.addSoundsToQueue,
        resetQueue: defaultChannel.resetQueue,
        getQueue: defaultChannel.getQueue,
        getCurrentSound: defaultChannel.getCurrentSound,
        setVolume,
        getVolume: () => volume,
        mute: byApp(mute),
        unMute: byApp(unMute),
        isMuted: () => muted,
        setLoopQueue: defaultChannel.setLoopQueue,
        getLoopQueue: defaultChannel.getLoopQueue,
        setVisibilityWatch,
        getVisibilityWatch: () => options.visibilityWatch,
        setVisibilityHiddenAction: (action) => {
            ensureConnected()
            options.visibilityHiddenAction = action
        },
        getVisibilityHiddenAction: () => options.visibilityHiddenAction,
        getAudioContext: async () => {
            ensureConnected()
            return graph.getContext()
        },
        manuallyUnlockAudio: async () => {
            ensureConnected()
            await unlock()
        },
        disconnect: async () => {
            // a second disconnect() does nothing: React StrictMode runs cleanups twice
            if (disconnected) {
                return
            }
            disconnected = true
            for (const channel of channels) {
                channel.dispose()
            }
            detachVisibility?.()
            detachVisibility = null
            detachUnlock?.()
            silentMode.dispose()
            await graph.dispose()
        },
    }
}
