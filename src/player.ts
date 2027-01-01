import {
    DEFAULT_CHANNEL,
    PLAYER_MODE_AJAX,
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
import { assertFade } from './fade.ts'
import { createQueueChannel } from './channels/queue-channel.ts'
import { createSoundsChannel } from './channels/sounds-channel.ts'
import { watchVisibility } from './visibility.ts'
import { createAudioElementMode } from './modes/audio-element.ts'
import { createBufferMode } from './modes/buffer.ts'
import { createXhrLoader } from './modes/xhr-loader.ts'
import { createFetchLoader } from './modes/fetch-loader.ts'
import type { Environment } from './environment.ts'
import type { ChannelGraph } from './audio-graph.ts'
import type { PlaybackMode } from './modes/types.ts'
import type { ChannelContext, ChannelInternal } from './channels/types.ts'
import type { QueueChannelInternal } from './channels/queue-channel.ts'
import type {
    Channel,
    FadeOptions,
    Player,
    PlayerOptions,
    QueueChannel,
    QueueChannelOptions,
    SoundsChannel,
    SoundsChannelOptions,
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
    fade: number
    declickTime: number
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
    fade: 0,
    declickTime: 25,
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
function modeFor(environment: Environment, loadPlayerMode: PlayerMode, settings: { addAudioElementsToDom: boolean, crossOrigin: CrossOrigin, elementId: string | null }): (graph: ChannelGraph) => PlaybackMode {
    return (graph) => loadPlayerMode === PLAYER_MODE_AUDIO
        ? createAudioElementMode(graph, environment, settings)
        : createBufferMode(graph, loadPlayerMode === PLAYER_MODE_FETCH ? createFetchLoader(environment, settings.crossOrigin) : createXhrLoader(environment, settings.crossOrigin))
}

// what a channel's player mode is for (tests create their own modes)
export interface ModeRequest {
    name: string
    loadPlayerMode: PlayerMode
}

// createPlayer with another browser (tests) and, for tests, other player modes
export function createPlayerWithEnvironment(userOptions: PlayerOptions, environment: Environment, createMode?: (graph: ChannelGraph, channel: ModeRequest) => PlaybackMode): Player {

    const options = playerOptionsOf(userOptions)
    assertVolume(options.volume)
    assertFade(options.fade)
    assertFade(options.declickTime, 'declickTime')
    const reason = unsupported(environment, options.loadPlayerMode, userOptions.audioContext !== undefined)
    if (reason !== null) {
        throw new PlayerError('not_supported', reason)
    }

    let volume = readInitialVolume(options.volume, options.persistVolume, environment.storage)
    let muted = false
    const graph = createAudioGraph(environment, { audioContext: userOptions.audioContext, gain: volumeToGain(volume), volumeTransitionTime: options.volumeTransitionTime, resumeTimeout: RESUME_TIMEOUT })
    const silentMode = createSilentMode(environment, { playInSilentMode: options.playInSilentMode })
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

    const channels: ChannelInternal[] = []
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
        unlockChannels: () => {
            for (const channel of channels) {
                channel.unlock()
            }
        },
    }

    const addChannel = (channelOptions: QueueChannelOptions): QueueChannelInternal => {
        const loadPlayerMode = channelOptions.loadPlayerMode ?? PLAYER_MODE_AUDIO
        const channelMode = createMode !== undefined
            ? (channelGraph: ChannelGraph) => createMode(channelGraph, { name: channelOptions.name, loadPlayerMode })
            : modeFor(environment, loadPlayerMode, {
                addAudioElementsToDom: channelOptions.addAudioElementsToDom ?? false,
                crossOrigin: channelOptions.crossOrigin ?? options.crossOrigin,
                // one element in the page has it (5.x had one element)
                elementId: channelOptions.name === DEFAULT_CHANNEL ? 'web-audio-api-player' : null,
            })
        const channel = createQueueChannel(context, {
            name: channelOptions.name,
            loadPlayerMode,
            volume: channelOptions.volume ?? 100,
            loopQueue: channelOptions.loopQueue ?? false,
            soundsBaseUrl: channelOptions.soundsBaseUrl ?? options.soundsBaseUrl,
            playingProgressIntervalTime: channelOptions.playingProgressIntervalTime ?? DEFAULT_OPTIONS.playingProgressIntervalTime,
            playNextOnEnded: channelOptions.playNextOnEnded ?? true,
            stopOnReset: channelOptions.stopOnReset ?? true,
            fade: channelOptions.fade ?? 0,
            declickTime: channelOptions.declickTime ?? options.declickTime,
            volumeTransitionTime: options.volumeTransitionTime,
            onVolumeChange: channelOptions.onVolumeChange,
            onCurrentSoundChange: channelOptions.onCurrentSoundChange,
            onQueueChange: channelOptions.onQueueChange,
        }, channelMode)
        channels.push(channel)
        return channel
    }

    // the default channel: the queue functions of the player (its own volume stays at 100
    // unless the app changes it, the player's volume is the master volume)
    const defaultChannel = addChannel({
        name: DEFAULT_CHANNEL,
        loadPlayerMode: options.loadPlayerMode,
        loopQueue: options.loopQueue,
        playingProgressIntervalTime: options.playingProgressIntervalTime,
        playNextOnEnded: options.playNextOnEnded,
        stopOnReset: options.stopOnReset,
        fade: options.fade,
        addAudioElementsToDom: options.addAudioElementsToDom,
        onCurrentSoundChange: userOptions.onCurrentSoundChange,
        onQueueChange: userOptions.onQueueChange,
    })
    const main = defaultChannel.channel

    // the options every channel has
    const checkChannelOptions = (channelOptions: { name: string, volume?: number }): void => {
        ensureConnected()
        const { name } = channelOptions
        if (typeof name !== 'string' || name === '' || channels.some((channel) => channel.channel.name === name)) {
            throw new PlayerError('invalid_argument', `a channel needs a name that no other channel of the player has, got ${JSON.stringify(name)}`)
        }
        if (channelOptions.volume !== undefined) {
            assertVolume(channelOptions.volume)
        }
    }

    function addQueueChannel(channelOptions: QueueChannelOptions): QueueChannel {
        checkChannelOptions(channelOptions)
        if (channelOptions.fade !== undefined) {
            assertFade(channelOptions.fade)
        }
        if (channelOptions.declickTime !== undefined) {
            assertFade(channelOptions.declickTime, 'declickTime')
        }
        const reasonForChannel = unsupported(environment, channelOptions.loadPlayerMode ?? PLAYER_MODE_AUDIO, true)
        if (reasonForChannel !== null) {
            throw new PlayerError('not_supported', reasonForChannel)
        }
        return addChannel(channelOptions).channel
    }

    function addSoundsChannel(channelOptions: SoundsChannelOptions): SoundsChannel {
        checkChannelOptions(channelOptions)
        const loadPlayerMode = channelOptions.loadPlayerMode ?? PLAYER_MODE_FETCH
        if (loadPlayerMode !== PLAYER_MODE_AJAX && loadPlayerMode !== PLAYER_MODE_FETCH) {
            throw new PlayerError('invalid_argument', `a sounds channel decodes its sounds: PLAYER_MODE_AJAX or PLAYER_MODE_FETCH, got ${String(loadPlayerMode)}`)
        }
        const reasonForChannel = unsupported(environment, loadPlayerMode, true)
        if (reasonForChannel !== null) {
            throw new PlayerError('not_supported', reasonForChannel)
        }
        const crossOrigin = channelOptions.crossOrigin ?? options.crossOrigin
        const channel = createSoundsChannel(context, {
            name: channelOptions.name,
            volume: channelOptions.volume ?? 100,
            soundsBaseUrl: channelOptions.soundsBaseUrl ?? options.soundsBaseUrl,
            volumeTransitionTime: options.volumeTransitionTime,
            onVolumeChange: channelOptions.onVolumeChange,
        }, loadPlayerMode === PLAYER_MODE_FETCH ? createFetchLoader(environment, crossOrigin) : createXhrLoader(environment, crossOrigin))
        channels.push(channel)
        return channel.channel
    }

    async function removeChannel(name: string): Promise<void> {
        ensureConnected()
        const channel = channels.find((item) => item.channel.name === name)
        if (channel === undefined || channel === defaultChannel) {
            throw new PlayerError('invalid_argument', name === DEFAULT_CHANNEL ? 'the default channel can\'t be removed' : `the player has no channel ${JSON.stringify(name)}`)
        }
        channels.splice(channels.indexOf(channel), 1)
        channel.dispose()
        await context.freezeWhenIdle()
    }

    async function stopAll(fadeOptions?: FadeOptions): Promise<void> {
        ensureConnected()
        await Promise.all(channels.map((channel) => channel.stop(fadeOptions)))
        // (each channel asked while the others still played)
        await context.freezeWhenIdle()
    }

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
        silentMode.unlock(channels.some((channel) => channel.usesWebAudio))
        await graph.unlock()
    }

    // ---- the player

    const detachUnlock = options.unlockAudioOnFirstUserInteraction ? attachUnlockListeners(environment.document, unlock, reportError) : null
    if (options.visibilityWatch) {
        setVisibilityWatch(true)
    }

    return {
        play: main.play,
        pause: main.pause,
        stop: main.stop,
        next: main.next,
        previous: main.previous,
        first: main.first,
        last: main.last,
        setPosition: main.setPosition,
        setPositionInSeconds: main.setPositionInSeconds,
        loadSound: main.loadSound,
        addSoundToQueue: main.addSoundToQueue,
        addSoundsToQueue: main.addSoundsToQueue,
        resetQueue: main.resetQueue,
        getQueue: main.getQueue,
        getCurrentSound: main.getCurrentSound,
        setVolume,
        getVolume: () => volume,
        mute: byApp(mute),
        unMute: byApp(unMute),
        isMuted: () => muted,
        setLoopQueue: main.setLoopQueue,
        getLoopQueue: main.getLoopQueue,
        setFade: main.setFade,
        getFade: main.getFade,
        addQueueChannel,
        addSoundsChannel,
        getChannel: ((name?: string): Channel | null => name === undefined ? main : channels.find((channel) => channel.channel.name === name)?.channel ?? null) as Player['getChannel'],
        getChannels: () => Object.freeze(channels.map((channel) => channel.channel)),
        removeChannel,
        stopAll,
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
