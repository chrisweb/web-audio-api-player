import {
    CHANNEL_KIND_QUEUE,
    PLAYER_MODE_AUDIO,
    AFTER_LOADING_PLAY,
    AFTER_LOADING_SEEK,
    SOUND_STATE_STOPPED,
    SOUND_STATE_LOADING,
    SOUND_STATE_PLAYING,
    SOUND_STATE_PAUSED,
    SOUND_STATE_SEEKING,
    WHERE_IN_QUEUE_AT_END,
    WHERE_IN_QUEUE_AT_START,
} from '../constants.ts'
import { PlayerError, isAbortError, toPlayerError } from '../errors.ts'
import { createChannelGraph } from '../audio-graph.ts'
import { chooseSource } from '../sources.ts'
import { createQueue, addToQueue, resolveSound, withCurrentIndex } from '../queue.ts'
import { assertVolume, volumeToGain } from '../volume.ts'
import { nextState } from '../sound-state.ts'
import { createSoundRecord, createSoundView, createIdGenerator } from '../sound.ts'
import { startProgressLoop } from '../progress.ts'
import { assertFade, createFade } from '../fade.ts'
import type { Fade } from '../fade.ts'
import type { ChannelContext, ChannelInternal } from './types.ts'
import type { ChannelGraph } from '../audio-graph.ts'
import type { Queue } from '../queue.ts'
import type { SoundRecord } from '../sound.ts'
import type { SoundEvent } from '../sound-state.ts'
import type { PlaybackMode } from '../modes/types.ts'
import type {
    FadeOptions,
    PlayOptions,
    PlayerMode,
    PlayerOptions,
    QueueChannel,
    SoundId,
    SoundView,
    SoundsQueueOptions,
    AfterLoadingAction,
    SoundState,
} from '../types.ts'

export interface QueueChannelSettings {
    name: string
    loadPlayerMode: PlayerMode
    // 0 to 100
    volume: number
    loopQueue: boolean
    soundsBaseUrl: string
    playingProgressIntervalTime: number
    playNextOnEnded: boolean
    stopOnReset: boolean
    // ms, the crossfade of play(), next(), ... without a fade option
    fade: number
    // ms, the short fade of a pause, a stop, a start, a seek, a switch without a fade (0: none)
    declickTime: number
    volumeTransitionTime: number
    onVolumeChange?: PlayerOptions['onVolumeChange']
    onCurrentSoundChange?: PlayerOptions['onCurrentSoundChange']
    onQueueChange?: PlayerOptions['onQueueChange']
}

// a queue and one sound at a time (the default channel is one)
export interface QueueChannelInternal extends ChannelInternal {
    readonly channel: QueueChannel
}

export function createQueueChannel(context: ChannelContext, settings: QueueChannelSettings, createMode: (graph: ChannelGraph) => PlaybackMode): QueueChannelInternal {

    const { environment, graph, silentMode, reportError, safely } = context
    const isAudioMode = settings.loadPlayerMode === PLAYER_MODE_AUDIO
    const channelGraph = createChannelGraph(graph, { gain: volumeToGain(settings.volume), volumeTransitionTime: settings.volumeTransitionTime })
    const mode = createMode(channelGraph)

    let queue: Queue<SoundRecord> = createQueue()
    const views = new Map<SoundRecord, SoundView>()
    const records = new WeakMap<SoundView, SoundRecord>()
    const pendingLoads = new Map<SoundRecord, Promise<void>>()
    const loadControllers = new Map<SoundRecord, AbortController>()
    const generateId = createIdGenerator()
    // every user action gets a number: a pending play that a newer action overtook doesn't start
    let operation = 0
    let stopProgress: (() => void) | null = null
    // the sound the onPlaying loop reports
    let progressRecord: SoundRecord | null = null
    // (the visibility watch paused the page, its pause action)
    let pageHidden = false
    // the play() that follows when the page shows again: of the sound it paused, or the one that
    // was on its way to start its sound when the page got hidden
    let held: PlayOptions | null = null
    let volume = settings.volume
    let muted = false
    let removed = false
    // the fade of every sound output that has one
    const fades = new Map<SoundRecord, Fade>()
    // the sounds a crossfade switched away from: they play on until the new sound starts, then
    // fade out (in duration ms) and get halted; done: once the fade out ended
    const leaving = new Map<SoundRecord, { duration: number, started: boolean, done: Promise<void> }>()
    // a cut in the wave clicks: pauses, stops, starts, seeks and switches without a fade take
    // this short fade
    const declick = settings.declickTime
    // the play() that is on its way to start a sound, null: none, or a newer action took over;
    // its options: what is left to do (the sound to play is the current one once it got chosen)
    let starting: { options: PlayOptions } | null = null
    // a stop() without a fade of its own: its declick can't be called back, a play() meanwhile
    // plays the sound again once it stopped (replayed: the context stays running for it)
    let stopping: { done: Promise<void>, replayed: boolean } | null = null
    // the channel can need a second audio element (audio mode): a fade, or a sound loaded while
    // another one is the current one; the unlock warms it only then
    let secondElement = settings.fade > 0

    // ---- helpers

    // a newer action: a play() that is on its way doesn't start its sound anymore
    const supersede = (): void => {
        operation += 1
        starting = null
    }

    const ensureConnected = (): void => {
        context.ensureConnected()
        if (removed) {
            throw new PlayerError('disconnected', `the channel ${settings.name} was removed`)
        }
    }

    const viewOf = (record: SoundRecord): SoundView => views.get(record) as SoundView

    const currentRecord = (): SoundRecord | null => resolveSound(queue, 'current', false)?.item ?? null

    const isPlaying = (): boolean => queue.items.some((item) => item.state === SOUND_STATE_PLAYING || item.state === SOUND_STATE_SEEKING)

    const transition = (record: SoundRecord, event: SoundEvent): void => {
        record.state = nextState(record.state, event)
        if (record.state === SOUND_STATE_PLAYING) {
            silentMode.play(!isAudioMode)
        } else if (record.state === SOUND_STATE_PAUSED || record.state === SOUND_STATE_STOPPED) {
            context.pauseSilentModeWhenIdle()
        }
    }

    const isActive = (record: SoundRecord): boolean => record.state === SOUND_STATE_PLAYING || record.state === SOUND_STATE_PAUSED || record.state === SOUND_STATE_SEEKING

    // only a playing sound moves: paused, pause() and seeks keep the position up to date, and
    // while a seek is pending the mode can still report the old position (buffer mode swaps
    // its source node after an await), the seek target is the position then
    const getCurrentTime = (record: SoundRecord): number => record.state === SOUND_STATE_PLAYING ? mode.getPosition(record) : record.position

    const emitQueueChange = (): void => {
        const callback = settings.onQueueChange
        if (callback !== undefined) {
            const sounds = Object.freeze(queue.items.map(viewOf))
            safely(() => callback(sounds))
        }
    }

    const emitCurrentSoundChange = (current: SoundRecord | null, previous: SoundRecord | null): void => {
        const callback = settings.onCurrentSoundChange
        if (current !== previous && callback !== undefined) {
            safely(() => callback(current === null ? null : viewOf(current), previous === null ? null : viewOf(previous)))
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
        stopProgress = startProgressLoop(environment, settings.playingProgressIntervalTime, () => {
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
        leaving.delete(record)
        loadControllers.get(record)?.abort()
        loadControllers.delete(record)
        // (the next play() loads again, it must not get the promise of the aborted load)
        pendingLoads.delete(record)
        mode.stop(record)
        if (progressRecord === record) {
            endProgress()
        }
        transition(record, 'stop')
        record.position = 0
        record.playedTimePercentage = 0
        record.hasStarted = false
    }

    // ---- fades

    const fadeOf = async (record: SoundRecord): Promise<Fade> => {
        const output = await channelGraph.getSoundOutput(record)
        let fade = fades.get(record)
        if (fade === undefined) {
            fade = createFade(output.gain, () => output.context.currentTime, environment)
            fades.set(record, fade)
        }
        return fade
    }

    // a sound that leaves fades out and gets halted, unless it became the current one again
    const fadeOut = (record: SoundRecord, duration: number): Promise<void> => {
        const entry = leaving.get(record) as { started: boolean, done: Promise<void> }
        entry.started = true
        // (it may be the current one again by the time its output exists)
        entry.done = fadeOf(record).then((fade) => leaving.has(record) && fade.to(0, duration)).then(async (reached) => {
            if (reached && leaving.has(record)) {
                haltRecord(record)
                // the last sound that played (a stop() faded it out while the new one loaded),
                // unless a play() is on its way to start the next one
                if (starting === null) {
                    await context.freezeWhenIdle()
                }
            }
        }).catch(reportError)
        return entry.done
    }

    const isSounding = (record: SoundRecord): boolean => record.state === SOUND_STATE_PLAYING || record.state === SOUND_STATE_SEEKING

    // a sound that (re)started at gain 0 fades in once its audio reaches the graph, unless a
    // newer action (a pause, a stop, another play) or a seek took over meanwhile; leave: the
    // sounds a crossfade replaces fade out from then on too (a newer action takes care of them)
    const fadeInWhenAudible = (record: SoundRecord, duration: number, generation: number, leave: boolean): void => {
        Promise.resolve(mode.whenAudible?.(record)).then(async () => {
            if (generation !== operation) {
                return
            }
            if (leave) {
                startLeaving()
            }
            if (record.state === SOUND_STATE_PLAYING) {
                await fades.get(record)?.to(1, duration)
            }
        }).catch(reportError)
    }

    // the new sound plays: the ones it replaces fade out now
    const startLeaving = (): void => {
        for (const [record, entry] of leaving) {
            if (!entry.started) {
                fadeOut(record, entry.duration)
            }
        }
    }

    const haltLeaving = (): void => {
        for (const record of [...leaving.keys()]) {
            haltRecord(record)
        }
    }

    const forgetFade = (record: SoundRecord): void => {
        fades.get(record)?.cancel()
        fades.delete(record)
    }

    const loadRecord = async (record: SoundRecord): Promise<void> => {
        // buffer modes can play a given array or audio buffer without a url
        const needsUrl = isAudioMode || (record.arrayBuffer === null && record.audioBuffer === null)
        if (needsUrl && record.url === null) {
            const chosen = chooseSource(record.sources, settings.soundsBaseUrl, environment.canPlayType, record.id)
            record.url = chosen.url
            record.codec = chosen.codec
        }
        const controller = new AbortController()
        loadControllers.set(record, controller)
        // an aborted load changes nothing anymore: the next load of the sound may be on its way
        const isLoading = (): boolean => loadControllers.get(record) === controller && record.state === SOUND_STATE_LOADING
        if (record.state === SOUND_STATE_STOPPED) {
            transition(record, 'load')
        }
        try {
            await mode.load(record, controller.signal, (percent, total, loaded) => {
                record.loadingProgress = percent
                safely(() => record.callbacks.onLoading?.(percent, total, loaded))
            })
            if (isLoading()) {
                transition(record, 'loaded')
            }
        } catch (error) {
            if (isLoading()) {
                transition(record, 'loadFailed')
            }
            throw isAbortError(error) ? error : toPlayerError(error, record.id)
        } finally {
            if (loadControllers.get(record) === controller) {
                loadControllers.delete(record)
            }
        }
    }

    // one load per sound at a time, a second play() waits for the same load
    const loadIfNeeded = (record: SoundRecord): Promise<void> => {
        if (mode.isLoaded(record)) {
            return Promise.resolve()
        }
        const pending = pendingLoads.get(record)
        if (pending !== undefined) {
            return pending
        }
        const loading: Promise<void> = loadRecord(record).finally(() => {
            // (an aborted load: the sound may have a new one)
            if (pendingLoads.get(record) === loading) {
                pendingLoads.delete(record)
            }
        })
        pendingLoads.set(record, loading)
        return loading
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
            const generation = operation
            if (declick > 0) {
                // silent before the jump
                await (await fadeOf(record)).to(0, declick)
                // a pause or a stop came in meanwhile (they keep the seek target)
                if ((record.state as SoundState) !== SOUND_STATE_SEEKING) {
                    return
                }
            }
            // a seek while this one waited only stored its position: the newest one wins
            let target: number
            do {
                target = record.position
                await mode.seek(record, target)
                // a pause can come in while the mode seeks
            } while ((record.state as SoundState) === SOUND_STATE_SEEKING && record.position !== target)
            if ((record.state as SoundState) === SOUND_STATE_SEEKING) {
                transition(record, 'seeked')
                if (declick > 0) {
                    fadeInWhenAudible(record, declick, generation, false)
                }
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

    // pauses a sound that plays or seeks, the mode too
    const pauseRecord = (record: SoundRecord): void => {
        const modePosition = mode.pause(record)
        const position = record.state === SOUND_STATE_SEEKING ? record.position : modePosition
        record.position = position
        transition(record, 'pause')
        endProgress()
        safely(() => record.callbacks.onPaused?.(position))
    }

    // the browser paused the audio element of a sound (a phone call, unplugged headphones, a
    // headset button, the lock screen) or played it again: the sound follows
    const onOutsideChange = (record: SoundRecord, playing: boolean): void => {
        if (playing) {
            if (record.state === SOUND_STATE_PAUSED) {
                supersede()
                held = null
                // (another channel that stopped may have suspended it)
                graph.resume().catch(reportError)
                // the fade of a pause() left it silent
                void fades.get(record)?.to(1, declick)
                transition(record, 'start')
                beginProgress(record)
                safely(() => record.callbacks.onResumed?.(mode.getPosition(record)))
            }
        } else if (leaving.has(record)) {
            // it was fading out anyway
            haltRecord(record)
        } else if (isSounding(record) && record !== silencing?.record) {
            // (a pause() or a stop() of the app that fades it out goes on)
            supersede()
            pauseRecord(record)
        }
    }

    const onSoundEnded = (record: SoundRecord): void => {
        if (removed || context.isDisconnected() || record.state !== SOUND_STATE_PLAYING) {
            return
        }
        // a sound that fades out reached its end: it's gone anyway
        if (leaving.has(record)) {
            haltRecord(record)
            return
        }
        endProgress()
        transition(record, 'end')
        record.position = 0
        record.playedTimePercentage = 0
        record.hasStarted = false
        const next = settings.playNextOnEnded ? resolveSound(queue, 'next', settings.loopQueue) : null
        if (next === null) {
            context.freezeWhenIdle().catch(reportError)
        }
        safely(() => record.callbacks.onEnded?.(next !== null))
        if (next !== null) {
            // the end of a sound: the next one starts without a fade
            play({ whichSound: next.item.id, fade: 0 }).catch(reportError)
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
        const request = { options: playOptions }
        try {
            return await playSound(playOptions, request)
        } finally {
            if (starting === request) {
                starting = null
            }
            // a play() that didn't start its sound (not allowed, overtaken, failed)
            context.pauseSilentModeWhenIdle()
        }
    }

    async function playSound(playOptions: PlayOptions, request: { options: PlayOptions }): Promise<SoundView | null> {
        ensureConnected()
        const fade = assertFade(playOptions.fade ?? settings.fade)
        starting = request
        const waitFor = stopping
        if (waitFor !== null) {
            // the stop() goes first, like without its declick (stop() then play() starts over);
            // the audio elements and the context during the user interaction all the same
            waitFor.replayed = true
            context.unlockChannels()
            graph.resume().catch(() => {})
            await waitFor.done
            // a newer action meanwhile
            if (starting !== request) {
                const current = currentRecord()
                return current === null ? null : viewOf(current)
            }
        }
        // the fade in of the sound that starts: the crossfade, else the declick
        const fadeIn = fade > 0 ? fade : declick
        operation += 1
        const generation = operation
        const resolved = resolveSound(queue, playOptions.whichSound ?? 'current', settings.loopQueue)
        if (resolved === null) {
            return null
        }
        const record = resolved.item
        const view = viewOf(record)
        const previous = currentRecord()
        // a crossfade from a sound that plays to another one needs the second audio element, a
        // resume doesn't
        if (fade > 0 && previous !== null && previous !== record && isSounding(previous)) {
            secondElement = true
        }
        // the audio elements of every channel (iOS), during the user interaction that called play()
        context.unlockChannels()
        // starts the audio context while the user interaction that called play() is still in
        // progress (Safari allows it only then), the sound loads meanwhile
        const resuming = graph.resume()
        resuming.catch(() => {})
        setCurrentIndex(resolved.index)
        request.options = { fade: playOptions.fade }
        // a sound that fades out and gets played again stays
        leaving.delete(record)
        // without a crossfade the sounds that still fade out go now, in the declick time
        const switching: Promise<void>[] = []
        if (fade === 0) {
            if (declick > 0) {
                for (const leavingRecord of leaving.keys()) {
                    switching.push(fadeOut(leavingRecord, declick))
                }
            } else {
                haltLeaving()
            }
        }
        if (previous !== null && previous !== record) {
            if (isSounding(previous) && fadeIn > 0) {
                // (a crossfade: it fades out once the new sound plays)
                leaving.set(previous, { duration: fadeIn, started: false, done: Promise.resolve() })
                if (fade === 0) {
                    switching.push(fadeOut(previous, declick))
                }
            } else {
                haltRecord(previous)
            }
        }
        // also during the user interaction (iOS)
        silentMode.play(!isAudioMode)
        const { playTimeOffset } = playOptions
        if (record.state === SOUND_STATE_PLAYING || record.state === SOUND_STATE_SEEKING) {
            // back to full gain (from where a fade out of it is), the others fade out now
            void fades.get(record)?.to(1, fadeIn)
            startLeaving()
            if (playTimeOffset !== undefined) {
                await seekRecord(record, playTimeOffset)
            }
            return view
        }
        // the offset is the position from now on: a seek while the sound loads wins (the last call)
        if (playTimeOffset !== undefined) {
            record.position = playTimeOffset
        }
        // the sounds that switch off keep their audio elements until they are silent (audio
        // mode: a playlist plays in one element, the next sound takes the one of the last)
        if (switching.length > 0) {
            await Promise.all(switching)
            if (generation !== operation) {
                return view
            }
        }
        // the audio elements are taken: this sound takes the one of another sound (no callbacks,
        // like switching sounds)
        // (the sounds that leave play on until this one starts: they stay)
        const evicted = mode.isLoaded(record) ? null : mode.evicts(record, [...leaving].filter(([, entry]) => !entry.started).map(([item]) => item))
        if (evicted !== null) {
            haltRecord(evicted)
        }
        try {
            await loadIfNeeded(record)
        } catch (error) {
            if (isAbortError(error) || generation !== operation) {
                return view
            }
            haltLeaving()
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
            haltLeaving()
            throw error
        }
        // the gain the sound starts with: silence for a fade in, else full (a fade out may have
        // left it at 0)
        if (fadeIn > 0) {
            const recordFade = await fadeOf(record)
            if (generation === operation) {
                await recordFade.to(0, 0)
            }
        } else {
            await fades.get(record)?.to(1, 0)
        }
        if (generation !== operation) {
            return view
        }
        const isResume = record.state === SOUND_STATE_PAUSED
        const position = record.position
        let started: boolean
        try {
            started = await mode.start(record, position, () => onSoundEnded(record), (playing) => onOutsideChange(record, playing))
        } catch (error) {
            if (generation !== operation) {
                return view
            }
            haltLeaving()
            throw toPlayerError(error, record.id)
        }
        if (!started || generation !== operation) {
            return view
        }
        transition(record, 'start')
        record.position = position
        beginProgress(record)
        if (fadeIn > 0) {
            fadeInWhenAudible(record, fadeIn, generation, true)
        } else {
            startLeaving()
        }
        if (!record.hasStarted) {
            record.hasStarted = true
            safely(() => record.callbacks.onStarted?.(playTimeOffset ?? 0))
        } else if (isResume) {
            safely(() => record.callbacks.onResumed?.(position))
        }
        return view
    }

    // the sound that a pause() or a stop() fades out: the page getting hidden leaves it
    let silencing: { record: SoundRecord, generation: number } | null = null

    // fades the current sound out, false when a newer action took over meanwhile
    const fadeToSilence = async (record: SoundRecord, fade: number): Promise<boolean> => {
        supersede()
        const generation = operation
        silencing = { record, generation }
        try {
            const recordFade = await fadeOf(record)
            if (generation !== operation) {
                return false
            }
            const reached = await recordFade.to(0, fade)
            return reached && generation === operation
        } finally {
            // (also when a newer action took over, unless it is a newer pause or stop)
            if (silencing?.generation === generation) {
                silencing = null
            }
        }
    }

    async function pause(fadeOptions: FadeOptions = {}): Promise<SoundView | null> {
        ensureConnected()
        const fade = assertFade(fadeOptions.fade ?? 0) || declick
        const record = currentRecord()
        if (record === null) {
            return null
        }
        // the sounds that leave (while the new one loads, or fading out) go silent too
        if (fade > 0) {
            for (const leavingRecord of leaving.keys()) {
                fadeOut(leavingRecord, fade)
            }
        } else {
            haltLeaving()
        }
        if (fade > 0 && isSounding(record) && !await fadeToSilence(record, fade)) {
            return viewOf(record)
        }
        supersede()
        if (isSounding(record)) {
            pauseRecord(record)
        } else {
            // cancels a start that is still pending
            mode.pause(record)
        }
        return viewOf(record)
    }

    // the declick of a stop(): the sound fades out, then it stops whatever came meanwhile
    const declickAndStop = async (record: SoundRecord): Promise<void> => {
        supersede()
        const generation = operation
        silencing = { record, generation }
        try {
            await (await fadeOf(record)).to(0, declick)
        } finally {
            if (silencing?.generation === generation) {
                silencing = null
            }
        }
        // (not supersede(): a play() that waits for this stop goes on)
        operation += 1
        stopRecord(record)
        haltLeaving()
    }

    async function stop(fadeOptions: FadeOptions = {}): Promise<SoundView | null> {
        ensureConnected()
        const ownFade = assertFade(fadeOptions.fade ?? 0)
        const fade = ownFade || declick
        const record = currentRecord()
        if (record === null) {
            return null
        }
        const sounding = isSounding(record)
        if (fade > 0) {
            // the sounds that leave go within the same time, also while the new one still loads
            for (const leavingRecord of leaving.keys()) {
                fadeOut(leavingRecord, fade)
            }
            if (sounding && ownFade === 0) {
                const entry = { done: declickAndStop(record), replayed: false }
                stopping = entry
                try {
                    await entry.done
                } finally {
                    if (stopping === entry) {
                        stopping = null
                    }
                }
                if (!entry.replayed) {
                    await context.freezeWhenIdle()
                }
                return viewOf(record)
            }
            if (sounding && !await fadeToSilence(record, fade)) {
                return viewOf(record)
            }
        }
        supersede()
        stopRecord(record)
        // (without a fade, or once the current sound faded out: the sounds that leave too)
        if (fade === 0 || sounding) {
            haltLeaving()
        }
        await context.freezeWhenIdle()
        return viewOf(record)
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
        const keep = !settings.stopOnReset && previous !== null && (previous.state === SOUND_STATE_PLAYING || previous.state === SOUND_STATE_SEEKING) ? previous : null
        const removed = queue.items.filter((record) => record !== keep)
        // the new queue right away: sounds added after this call belong to it
        queue = keep === null ? createQueue() : { items: [keep], currentIndex: 0 }
        if (keep === null) {
            // the current sound left the queue: a play() of it that is still pending, or that waits
            // for the page to show again, doesn't start
            supersede()
            held = null
        }
        if (settings.stopOnReset && previous !== null) {
            stopRecord(previous)
        }
        for (const record of removed) {
            haltRecord(record)
            mode.release(record)
            forgetFade(record)
            const view = viewOf(record)
            views.delete(record)
            records.delete(view)
        }
        emitQueueChange()
        emitCurrentSoundChange(currentRecord(), previous)
        if (settings.stopOnReset && previous !== null) {
            await context.freezeWhenIdle()
        }
    }

    async function loadSound(sound: SoundView | SoundId, afterLoadingAction?: AfterLoadingAction): Promise<SoundView> {
        ensureConnected()
        const record = findRecord(sound)
        // (a sound of the queue: the queue has a current sound)
        const current = currentRecord() as SoundRecord
        if (record !== current) {
            secondElement = true
        }
        // the current sound and the ones that leave but play on until it starts stay
        const keep = [...leaving].filter(([, entry]) => !entry.started).map(([item]) => item)
        const wasHidden = pageHidden
        const evicted = mode.isLoaded(record) ? null : mode.evicts(record, [current, ...keep])
        if (evicted !== null) {
            // the audio elements are taken: loading this sound takes one from another sound
            if (evicted === current) {
                supersede()
                // the current sound goes: the ones it was going to replace go too
                haltLeaving()
            }
            // a sound that leaves goes without callbacks, like at the end of its fade
            if (leaving.has(evicted)) {
                haltRecord(evicted)
            } else {
                stopRecord(evicted)
            }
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
        if (afterLoadingAction === AFTER_LOADING_PLAY && pageHidden && !wasHidden) {
            // the page got hidden meanwhile
            held = { whichSound: record.id }
        } else if (afterLoadingAction === AFTER_LOADING_PLAY) {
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

    // what the app does while the page is hidden wins over the automatic resume
    const byApp = <A extends unknown[], R>(action: (...args: A) => R) => (...args: A): R => {
        held = null
        return action(...args)
    }

    // ---- the channel's volume

    const applyGain = (): Promise<void> => channelGraph.setGain(muted ? 0 : volumeToGain(volume))

    const emitVolumeChange = (): void => {
        const callback = settings.onVolumeChange
        if (callback !== undefined) {
            safely(() => callback(volume, muted))
        }
    }

    const setMuted = async (mutedNow: boolean): Promise<void> => {
        ensureConnected()
        if (muted !== mutedNow) {
            muted = mutedNow
            await applyGain()
            emitVolumeChange()
        }
    }

    const channel: QueueChannel = {
        name: settings.name,
        kind: CHANNEL_KIND_QUEUE,
        play: byApp(play),
        pause: byApp(pause),
        stop: byApp(stop),
        next: byApp(() => play({ whichSound: 'next' })),
        previous: byApp(() => play({ whichSound: 'previous' })),
        first: byApp(() => play({ whichSound: 'first' })),
        last: byApp(() => play({ whichSound: 'last' })),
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
        setLoopQueue: (loopQueue) => {
            ensureConnected()
            settings.loopQueue = loopQueue
        },
        getLoopQueue: () => settings.loopQueue,
        setFade: (fade) => {
            ensureConnected()
            settings.fade = assertFade(fade)
            if (fade > 0) {
                secondElement = true
            }
        },
        getFade: () => settings.fade,
        setVolume: async (newVolume) => {
            ensureConnected()
            assertVolume(newVolume)
            volume = newVolume
            // while muted the gain stays at 0, unMute() applies the new volume
            if (!muted) {
                await applyGain()
            }
            emitVolumeChange()
            return volume
        },
        getVolume: () => volume,
        mute: () => setMuted(true),
        unMute: () => setMuted(false),
        isMuted: () => muted,
        isPlaying,
    }

    return {
        channel,
        usesWebAudio: !isAudioMode,
        isPlaying,
        hide: () => {
            pageHidden = true
            haltLeaving()
            if (starting !== null) {
                // a play() that loads or starts its sound: it goes on when the page shows again
                held = starting.options
                if (stopping !== null) {
                    // (it waits for the declick of a stop(): that one goes on)
                    starting = null
                    return
                }
            } else {
                const current = currentRecord()
                // (pause({ fade }) or stop({ fade }) of the app is on its way)
                if (current === null || !isSounding(current) || current === silencing?.record) {
                    return
                }
                held = {}
            }
            pause().catch(reportError)
        },
        show: () => {
            pageHidden = false
            const waiting = held
            if (waiting !== null) {
                held = null
                play(waiting).catch(reportError)
            }
        },
        unlock: () => {
            mode.unlock?.(secondElement)
        },
        stop: async (fadeOptions) => {
            await channel.stop(fadeOptions)
        },
        dispose: () => {
            removed = true
            supersede()
            endProgress()
            for (const record of fades.keys()) {
                forgetFade(record)
            }
            for (const record of queue.items) {
                haltRecord(record)
            }
            mode.dispose()
            channelGraph.dispose()
        },
    }
}
