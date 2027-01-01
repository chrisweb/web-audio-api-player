import {
    PLAYER_MODE_AUDIO,
    PLAYER_MODE_FETCH,
    AFTER_LOADING_PLAY,
    AFTER_LOADING_SEEK,
    VISIBILITY_HIDDEN_ACTION_PAUSE,
    SOUND_STATE_STOPPED,
    SOUND_STATE_LOADING,
    SOUND_STATE_PLAYING,
    SOUND_STATE_PAUSED,
    SOUND_STATE_SEEKING,
    WHERE_IN_QUEUE_AT_END,
    WHERE_IN_QUEUE_AT_START,
} from './constants.ts'
import { PlayerError } from './errors.ts'
import { browserEnvironment } from './environment.ts'
import { createAudioGraph, createChannelGraph } from './audio-graph.ts'
import { chooseSource } from './sources.ts'
import { createQueue, addToQueue, resolveSound, withCurrentIndex } from './queue.ts'
import { readInitialVolume, storeVolume, assertVolume, volumeToGain } from './volume.ts'
import { nextState } from './sound-state.ts'
import { createSoundRecord, createSoundView, createIdGenerator } from './sound.ts'
import { attachUnlockListeners } from './unlock.ts'
import { createSilentMode } from './silent-mode.ts'
import { watchVisibility } from './visibility.ts'
import { startProgressLoop } from './progress.ts'
import { createAudioElementMode } from './modes/audio-element.ts'
import { createBufferMode } from './modes/buffer.ts'
import { createXhrLoader } from './modes/xhr-loader.ts'
import { createFetchLoader } from './modes/fetch-loader.ts'
import type { Environment } from './environment.ts'
import type { ChannelGraph } from './audio-graph.ts'
import type { Queue } from './queue.ts'
import type { SoundRecord } from './sound.ts'
import type { SoundEvent } from './sound-state.ts'
import type { PlaybackMode } from './modes/types.ts'
import type {
    Player,
    PlayerOptions,
    PlayOptions,
    SoundId,
    SoundView,
    SoundsQueueOptions,
    AfterLoadingAction,
    VisibilityHiddenAction,
    CrossOrigin,
    PlayerMode,
    SoundState,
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

function isAbortError(error: unknown): boolean {
    return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError'
}

// errors the modes didn't map to a PlayerError (they should not happen)
function toPlayerError(error: unknown, soundId?: SoundId): PlayerError {
    if (error instanceof PlayerError) {
        return error
    }
    const message = error instanceof Error ? error.message : String(error)
    return new PlayerError('load_failed', message, { soundId, cause: error })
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

// createPlayer with another browser (tests) and, for tests, another player mode
export function createPlayerWithEnvironment(userOptions: PlayerOptions, environment: Environment, createMode?: (graph: ChannelGraph) => PlaybackMode): Player {

    const options = playerOptionsOf(userOptions)
    const isAudioMode = options.loadPlayerMode === PLAYER_MODE_AUDIO

    assertVolume(options.volume)
    const reason = unsupported(environment, options.loadPlayerMode, userOptions.audioContext !== undefined)
    if (reason !== null) {
        throw new PlayerError('not_supported', reason)
    }
    const isFetchMode = options.loadPlayerMode === PLAYER_MODE_FETCH

    let volume = readInitialVolume(options.volume, options.persistVolume, environment.storage)
    let muted = false
    const graph = createAudioGraph(environment, { audioContext: userOptions.audioContext, gain: volumeToGain(volume), volumeTransitionTime: options.volumeTransitionTime, resumeTimeout: RESUME_TIMEOUT })
    // the default channel (its volume stays at 100%: the player's volume is the master volume)
    const channelGraph = createChannelGraph(graph, { gain: 1, volumeTransitionTime: options.volumeTransitionTime })
    const mode = createMode !== undefined
        ? createMode(channelGraph)
        : isAudioMode
            ? createAudioElementMode(channelGraph, environment, { addAudioElementsToDom: options.addAudioElementsToDom, crossOrigin: options.crossOrigin })
            : createBufferMode(channelGraph, isFetchMode ? createFetchLoader(environment, options.crossOrigin) : createXhrLoader(environment, options.crossOrigin))

    const silentMode = createSilentMode(environment, { playInSilentMode: options.playInSilentMode, usesWebAudio: !isAudioMode })

    let queue: Queue<SoundRecord> = createQueue()
    const views = new Map<SoundRecord, SoundView>()
    const records = new WeakMap<SoundView, SoundRecord>()
    const pendingLoads = new Map<SoundRecord, Promise<void>>()
    const loadControllers = new Map<SoundRecord, AbortController>()
    const generateId = createIdGenerator()
    // every user action gets a number: a pending play that a newer action overtook doesn't start
    let operation = 0
    let disconnected = false
    let stopProgress: (() => void) | null = null
    // the sound the onPlaying loop reports
    let progressRecord: SoundRecord | null = null
    let detachVisibility: (() => void) | null = null
    let pausedByVisibility = false
    let mutedByVisibility = false

    // ---- helpers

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

    const viewOf = (record: SoundRecord): SoundView => views.get(record) as SoundView

    const currentRecord = (): SoundRecord | null => resolveSound(queue, 'current', false)?.item ?? null

    // the silent element of iOS plays while a sound plays
    const pauseSilentModeWhenIdle = (): void => {
        if (!queue.items.some((item) => item.state === SOUND_STATE_PLAYING || item.state === SOUND_STATE_SEEKING)) {
            silentMode.pause()
        }
    }

    const transition = (record: SoundRecord, event: SoundEvent): void => {
        record.state = nextState(record.state, event)
        if (record.state === SOUND_STATE_PLAYING) {
            silentMode.play()
        } else if (record.state === SOUND_STATE_PAUSED || record.state === SOUND_STATE_STOPPED) {
            pauseSilentModeWhenIdle()
        }
    }

    const isActive = (record: SoundRecord): boolean => record.state === SOUND_STATE_PLAYING || record.state === SOUND_STATE_PAUSED || record.state === SOUND_STATE_SEEKING

    // only a playing sound moves: paused, pause() and seeks keep the position up to date, and
    // while a seek is pending the mode can still report the old position (buffer mode swaps
    // its source node after an await), the seek target is the position then
    const getCurrentTime = (record: SoundRecord): number => record.state === SOUND_STATE_PLAYING ? mode.getPosition(record) : record.position

    const emitQueueChange = (): void => {
        const callback = userOptions.onQueueChange
        if (callback !== undefined) {
            const sounds = Object.freeze(queue.items.map(viewOf))
            safely(() => callback(sounds))
        }
    }

    const emitCurrentSoundChange = (current: SoundRecord | null, previous: SoundRecord | null): void => {
        const callback = userOptions.onCurrentSoundChange
        if (current !== previous && callback !== undefined) {
            safely(() => callback(current === null ? null : viewOf(current), previous === null ? null : viewOf(previous)))
        }
    }

    const emitVolumeChange = (): void => {
        const callback = userOptions.onVolumeChange
        if (callback !== undefined) {
            safely(() => callback(volume, muted))
        }
    }

    const setCurrentIndex = (index: number): void => {
        const previous = currentRecord()
        queue = withCurrentIndex(queue, index)
        emitCurrentSoundChange(currentRecord(), previous)
    }

    const endProgress = (): void => {
        stopProgress?.()
        stopProgress = null
        progressRecord = null
    }

    const beginProgress = (record: SoundRecord): void => {
        endProgress()
        progressRecord = record
        stopProgress = startProgressLoop(environment, options.playingProgressIntervalTime, () => {
            if (record.state !== SOUND_STATE_PLAYING) {
                return
            }
            const position = mode.getPosition(record)
            const duration = record.duration ?? 0
            const percent = duration > 0 ? Math.round((position / duration) * 100) : 0
            record.position = position
            record.playedTimePercentage = percent
            safely(() => record.callbacks.onPlaying?.(percent, duration, position))
        })
    }

    // stops a sound right away, without callbacks: switching sounds, reset, disconnect
    const haltRecord = (record: SoundRecord): void => {
        loadControllers.get(record)?.abort()
        loadControllers.delete(record)
        mode.stop(record)
        if (progressRecord === record) {
            endProgress()
        }
        transition(record, 'stop')
        record.position = 0
        record.playedTimePercentage = 0
        record.hasStarted = false
    }

    const loadRecord = async (record: SoundRecord): Promise<void> => {
        // buffer modes can play a given array or audio buffer without a url
        const needsUrl = isAudioMode || (record.arrayBuffer === null && record.audioBuffer === null)
        if (needsUrl && record.url === null) {
            const chosen = chooseSource(record.sources, options.soundsBaseUrl, environment.canPlayType, record.id)
            record.url = chosen.url
            record.codec = chosen.codec
        }
        const controller = new AbortController()
        loadControllers.set(record, controller)
        if (record.state === SOUND_STATE_STOPPED) {
            transition(record, 'load')
        }
        try {
            await mode.load(record, controller.signal, (percent, total, loaded) => {
                record.loadingProgress = percent
                safely(() => record.callbacks.onLoading?.(percent, total, loaded))
            })
        } catch (error) {
            if (record.state === SOUND_STATE_LOADING) {
                transition(record, 'loadFailed')
            }
            throw isAbortError(error) ? error : toPlayerError(error, record.id)
        } finally {
            if (loadControllers.get(record) === controller) {
                loadControllers.delete(record)
            }
        }
        if (record.state === SOUND_STATE_LOADING) {
            transition(record, 'loaded')
        }
    }

    // one load per sound at a time, a second play() waits for the same load
    const loadIfNeeded = (record: SoundRecord): Promise<void> => {
        if (mode.isLoaded(record)) {
            return Promise.resolve()
        }
        let pending = pendingLoads.get(record)
        if (pending === undefined) {
            pending = loadRecord(record).finally(() => pendingLoads.delete(record))
            pendingLoads.set(record, pending)
        }
        return pending
    }

    const seekRecord = async (record: SoundRecord, requested: number): Promise<void> => {
        const duration = record.duration
        // a position at the very end: Safari never fires ended when currentTime equals the duration
        const position = duration !== null && requested >= duration ? Math.max(0, duration - 0.1) : requested
        const percent = duration !== null && duration > 0 ? Math.round((position / duration) * 100) : 0
        record.position = position
        record.playedTimePercentage = percent
        safely(() => record.callbacks.onSeeking?.(percent, duration ?? 0, position))
        if (record.state === SOUND_STATE_PLAYING) {
            transition(record, 'seek')
            await mode.seek(record, position)
            // a pause can come in while the mode seeks
            if ((record.state as SoundState) === SOUND_STATE_SEEKING) {
                transition(record, 'seeked')
            }
        }
    }

    // halts a sound, onStopped if it was playing, paused or seeking
    const stopRecord = (record: SoundRecord): void => {
        const wasActive = isActive(record)
        const position = getCurrentTime(record)
        haltRecord(record)
        if (wasActive) {
            safely(() => record.callbacks.onStopped?.(position))
        }
    }

    const onSoundEnded = (record: SoundRecord): void => {
        if (disconnected || record.state !== SOUND_STATE_PLAYING) {
            return
        }
        endProgress()
        transition(record, 'end')
        record.position = 0
        record.playedTimePercentage = 0
        record.hasStarted = false
        const next = options.playNextOnEnded ? resolveSound(queue, 'next', options.loopQueue) : null
        if (next === null) {
            graph.freeze().catch(reportError)
        }
        safely(() => record.callbacks.onEnded?.(next !== null))
        if (next !== null) {
            play({ whichSound: next.item.id }).catch(reportError)
        }
    }

    const findRecord = (sound: SoundView | SoundId): SoundRecord => {
        const record = typeof sound === 'object' ? records.get(sound) : queue.items.find((item) => item.id === sound)
        if (record === undefined || !queue.items.includes(record)) {
            throw new PlayerError('invalid_argument', 'this sound is not in the queue of this player')
        }
        return record
    }

    // ---- playback

    async function play(playOptions: PlayOptions = {}): Promise<SoundView | null> {
        try {
            return await playSound(playOptions)
        } finally {
            // a play() that didn't start its sound (not allowed, overtaken, failed)
            pauseSilentModeWhenIdle()
        }
    }

    async function playSound(playOptions: PlayOptions): Promise<SoundView | null> {
        ensureConnected()
        operation += 1
        const generation = operation
        const resolved = resolveSound(queue, playOptions.whichSound ?? 'current', options.loopQueue)
        if (resolved === null) {
            return null
        }
        const record = resolved.item
        const view = viewOf(record)
        // starts the audio context while the user interaction that called play() is still in
        // progress (Safari allows it only then), the sound loads meanwhile
        const resuming = graph.resume()
        resuming.catch(() => {})
        const previous = currentRecord()
        setCurrentIndex(resolved.index)
        if (previous !== null && previous !== record) {
            haltRecord(previous)
        }
        // also during the user interaction (iOS)
        silentMode.play()
        const { playTimeOffset } = playOptions
        if (record.state === SOUND_STATE_PLAYING || record.state === SOUND_STATE_SEEKING) {
            if (playTimeOffset !== undefined) {
                await seekRecord(record, playTimeOffset)
            }
            return view
        }
        // the offset is the position from now on: a seek while the sound loads wins (the last call)
        if (playTimeOffset !== undefined) {
            record.position = playTimeOffset
        }
        try {
            await loadIfNeeded(record)
        } catch (error) {
            if (isAbortError(error) || generation !== operation) {
                return view
            }
            throw error
        }
        // the audio context runs before anything starts (rejects with play_not_allowed while
        // the browser keeps audio locked)
        try {
            await resuming
        } catch (error) {
            // a newer action took over: this play() resolves without doing anything
            if (generation !== operation) {
                return view
            }
            throw error
        }
        if (generation !== operation) {
            return view
        }
        const isResume = record.state === SOUND_STATE_PAUSED
        const position = record.position
        let started: boolean
        try {
            started = await mode.start(record, position, () => onSoundEnded(record))
        } catch (error) {
            if (generation !== operation) {
                return view
            }
            throw toPlayerError(error, record.id)
        }
        if (!started || generation !== operation) {
            return view
        }
        transition(record, 'start')
        record.position = position
        beginProgress(record)
        if (!record.hasStarted) {
            record.hasStarted = true
            safely(() => record.callbacks.onStarted?.(playTimeOffset ?? 0))
        } else if (isResume) {
            safely(() => record.callbacks.onResumed?.(position))
        }
        return view
    }

    async function pause(): Promise<SoundView | null> {
        ensureConnected()
        const record = currentRecord()
        if (record === null) {
            return null
        }
        operation += 1
        if (record.state === SOUND_STATE_PLAYING || record.state === SOUND_STATE_SEEKING) {
            const modePosition = mode.pause(record)
            const position = record.state === SOUND_STATE_SEEKING ? record.position : modePosition
            record.position = position
            transition(record, 'pause')
            endProgress()
            safely(() => record.callbacks.onPaused?.(position))
        } else {
            // cancels a start that is still pending
            mode.pause(record)
        }
        return viewOf(record)
    }

    async function stop(): Promise<SoundView | null> {
        ensureConnected()
        const record = currentRecord()
        if (record === null) {
            return null
        }
        operation += 1
        stopRecord(record)
        await graph.freeze()
        return viewOf(record)
    }

    // ---- volume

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

    // ---- visibility and unlocking

    const onHidden = (): void => {
        if (options.visibilityHiddenAction === VISIBILITY_HIDDEN_ACTION_PAUSE) {
            pausedByVisibility = currentRecord()?.state === SOUND_STATE_PLAYING
            if (pausedByVisibility) {
                pause().catch(reportError)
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
        if (pausedByVisibility) {
            pausedByVisibility = false
            play().catch(reportError)
        }
        if (mutedByVisibility) {
            mutedByVisibility = false
            unMute().catch(reportError)
        }
    }

    // what the app does while the page is hidden wins over the automatic resume
    const byApp = <A extends unknown[], R>(action: (...args: A) => R, flag: 'paused' | 'muted') => (...args: A): R => {
        if (flag === 'paused') {
            pausedByVisibility = false
        } else {
            mutedByVisibility = false
        }
        return action(...args)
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
        // the audio element (iOS) and the audio context (Android, desktop)
        mode.unlock?.()
        silentMode.unlock()
        await graph.unlock()
    }

    // ---- queue

    function addSoundsToQueue(soundsOptions: SoundsQueueOptions[]): SoundView[] {
        ensureConnected()
        const previous = currentRecord()
        let updated = queue
        const added: SoundRecord[] = []
        // a batch added at the start keeps its order: each one goes after the previous one
        let lastAtStart: SoundId | null = null
        for (const { soundAttributes, whereInQueue } of soundsOptions) {
            const record = createSoundRecord(soundAttributes, generateId)
            const position = whereInQueue ?? WHERE_IN_QUEUE_AT_END
            const where = position === WHERE_IN_QUEUE_AT_START && lastAtStart !== null ? { afterSoundId: lastAtStart } : position
            updated = addToQueue(updated, [record], where)
            if (position === WHERE_IN_QUEUE_AT_START) {
                lastAtStart = record.id
            }
            added.push(record)
        }
        for (const record of added) {
            const view = createSoundView(record, {
                getCurrentTime: () => getCurrentTime(record),
                setLoop: (loop) => {
                    record.loop = loop
                    mode.applySettings(record)
                },
                setGain: (gain) => {
                    if (!Number.isFinite(gain) || gain < 0) {
                        throw new PlayerError('invalid_argument', `the gain must be a number from 0, got ${String(gain)}`, { soundId: record.id })
                    }
                    record.gain = gain
                    mode.applySettings(record)
                },
            })
            views.set(record, view)
            records.set(view, record)
        }
        queue = updated
        emitQueueChange()
        emitCurrentSoundChange(currentRecord(), previous)
        return added.map(viewOf)
    }

    async function resetQueue(): Promise<void> {
        ensureConnected()
        const previous = currentRecord()
        // without stopOnReset a sound that plays keeps playing, as the only sound of the queue
        const keep = !options.stopOnReset && previous !== null && (previous.state === SOUND_STATE_PLAYING || previous.state === SOUND_STATE_SEEKING) ? previous : null
        const removed = queue.items.filter((record) => record !== keep)
        // the new queue right away: sounds added after this call belong to it
        queue = keep === null ? createQueue() : { items: [keep], currentIndex: 0 }
        if (options.stopOnReset && previous !== null) {
            operation += 1
            stopRecord(previous)
        }
        for (const record of removed) {
            haltRecord(record)
            mode.release(record)
            const view = viewOf(record)
            views.delete(record)
            records.delete(view)
        }
        emitQueueChange()
        emitCurrentSoundChange(currentRecord(), previous)
        if (options.stopOnReset && previous !== null) {
            await graph.freeze()
        }
    }

    async function loadSound(sound: SoundView | SoundId, afterLoadingAction?: AfterLoadingAction): Promise<SoundView> {
        ensureConnected()
        const record = findRecord(sound)
        const current = currentRecord()
        if (!mode.preloads && current !== null && current !== record) {
            // one shared audio element: loading another sound takes it from the current sound
            operation += 1
            stopRecord(current)
        }
        try {
            await loadIfNeeded(record)
        } catch (error) {
            // a newer action took over
            if (isAbortError(error)) {
                return viewOf(record)
            }
            throw error
        }
        if (afterLoadingAction === AFTER_LOADING_PLAY) {
            await play({ whichSound: record.id })
        } else if (afterLoadingAction === AFTER_LOADING_SEEK) {
            const position = (record.duration ?? 0) * record.seekPercentage / 100
            if (record === currentRecord()) {
                await seekRecord(record, position)
            } else {
                record.position = position
            }
        }
        return viewOf(record)
    }

    // ---- the player

    const detachUnlock = options.unlockAudioOnFirstUserInteraction ? attachUnlockListeners(environment.document, unlock, reportError) : null
    if (options.visibilityWatch) {
        setVisibilityWatch(true)
    }

    return {
        play: byApp(play, 'paused'),
        pause: byApp(pause, 'paused'),
        stop: byApp(stop, 'paused'),
        next: byApp(() => play({ whichSound: 'next' }), 'paused'),
        previous: byApp(() => play({ whichSound: 'previous' }), 'paused'),
        first: byApp(() => play({ whichSound: 'first' }), 'paused'),
        last: byApp(() => play({ whichSound: 'last' }), 'paused'),
        setPosition: async (percent) => {
            ensureConnected()
            if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
                throw new PlayerError('invalid_argument', `the position must be a percentage from 0 to 100, got ${String(percent)}`)
            }
            const record = currentRecord()
            if (record === null) {
                return
            }
            if (record.duration === null) {
                // the duration comes with the loaded sound
                try {
                    await loadIfNeeded(record)
                } catch (error) {
                    // a newer action took over
                    if (isAbortError(error)) {
                        return
                    }
                    throw error
                }
            }
            await seekRecord(record, (record.duration ?? 0) * percent / 100)
        },
        setPositionInSeconds: async (seconds) => {
            ensureConnected()
            if (!Number.isFinite(seconds) || seconds < 0) {
                throw new PlayerError('invalid_argument', `the position must be a number of seconds from 0, got ${String(seconds)}`)
            }
            const record = currentRecord()
            if (record !== null) {
                await seekRecord(record, seconds)
            }
        },
        loadSound,
        addSoundToQueue: (soundOptions) => addSoundsToQueue([soundOptions])[0] as SoundView,
        addSoundsToQueue,
        resetQueue,
        getQueue: () => Object.freeze(queue.items.map(viewOf)),
        getCurrentSound: () => {
            const record = currentRecord()
            return record === null ? null : viewOf(record)
        },
        setVolume,
        getVolume: () => volume,
        mute: byApp(mute, 'muted'),
        unMute: byApp(unMute, 'muted'),
        isMuted: () => muted,
        setLoopQueue: (loopQueue) => {
            ensureConnected()
            options.loopQueue = loopQueue
        },
        getLoopQueue: () => options.loopQueue,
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
            operation += 1
            endProgress()
            for (const record of queue.items) {
                haltRecord(record)
            }
            detachVisibility?.()
            detachVisibility = null
            detachUnlock?.()
            mode.dispose()
            channelGraph.dispose()
            silentMode.dispose()
            await graph.dispose()
        },
    }
}
