// the public constants, with the same values as in 5.x
const PLAYER_MODE_AUDIO = 'player_mode_audio';
const PLAYER_MODE_AJAX = 'player_mode_ajax';
const PLAYER_MODE_FETCH = 'player_mode_fetch';
const WHERE_IN_QUEUE_AT_START = 'prepend';
const WHERE_IN_QUEUE_AT_END = 'append';
const PLAY_SOUND_NEXT = 'next';
const PLAY_SOUND_PREVIOUS = 'previous';
const PLAY_SOUND_FIRST = 'first';
const PLAY_SOUND_LAST = 'last';
const AFTER_LOADING_SEEK = 'after_loading_seek';
const AFTER_LOADING_PLAY = 'after_loading_play';
const VISIBILITY_HIDDEN_ACTION_MUTE = 'visibility_hidden_action_mute';
const VISIBILITY_HIDDEN_ACTION_PAUSE = 'visibility_hidden_action_pause';
const SOUND_STATE_STOPPED = 'sound_state_stopped';
const SOUND_STATE_LOADING = 'sound_state_loading';
const SOUND_STATE_PLAYING = 'sound_state_playing';
const SOUND_STATE_PAUSED = 'sound_state_paused';
const SOUND_STATE_SEEKING = 'sound_state_seeking';
// the name of the player's own queue channel
const DEFAULT_CHANNEL = 'default';
const CHANNEL_KIND_QUEUE = 'channel_kind_queue';
const CHANNEL_KIND_SOUNDS = 'channel_kind_sounds';

// the one class of the API, so that users can check errors with instanceof
class PlayerError extends Error {
    constructor(code, message, options = {}) {
        var _a;
        super(message);
        this.name = 'PlayerError';
        this.code = code;
        this.soundId = (_a = options.soundId) !== null && _a !== void 0 ? _a : null;
        if (options.cause !== undefined) {
            this.cause = options.cause;
        }
    }
}
function isAbortError(error) {
    return typeof error === 'object' && error !== null && error.name === 'AbortError';
}
// errors the modes didn't map to a PlayerError (they should not happen)
function toPlayerError(error, soundId) {
    if (error instanceof PlayerError) {
        return error;
    }
    const message = error instanceof Error ? error.message : String(error);
    return new PlayerError('load_failed', message, { soundId, cause: error });
}

// the types a player sets, and the one of a page that set none
const PLAYER_SESSION_TYPES = ['auto', 'playback', 'ambient'];
function readStorage(globals) {
    try {
        return globals.localStorage;
    }
    catch (_a) {
        // privacy settings can block the access to localStorage
        return null;
    }
}
function isAppleMobile(globals) {
    var _a, _b, _c, _d;
    const userAgent = (_b = (_a = globals.navigator) === null || _a === void 0 ? void 0 : _a.userAgent) !== null && _b !== void 0 ? _b : '';
    return /iPad|iPhone|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && ((_d = (_c = globals.navigator) === null || _c === void 0 ? void 0 : _c.maxTouchPoints) !== null && _d !== void 0 ? _d : 0) > 1);
}
function browserEnvironment(globalObject = globalThis) {
    var _a;
    const globals = globalObject;
    const AudioContextClass = (_a = globals.AudioContext) !== null && _a !== void 0 ? _a : globals.webkitAudioContext;
    const probe = globals.document.createElement('audio');
    const hasCanPlayType = typeof probe.canPlayType === 'function';
    return {
        support: {
            audioContext: AudioContextClass !== undefined,
            audioElement: hasCanPlayType,
            fetch: typeof globals.fetch === 'function',
        },
        createAudioContext: () => {
            if (AudioContextClass === undefined) {
                throw new PlayerError('not_supported', 'this browser has no Web Audio API (AudioContext)');
            }
            return new AudioContextClass();
        },
        createAudioElement: () => globals.document.createElement('audio'),
        canPlayType: (mimeType) => hasCanPlayType ? probe.canPlayType(mimeType) : '',
        document: globals.document,
        storage: readStorage(globals),
        requestAnimationFrame: (callback) => globals.requestAnimationFrame(callback),
        cancelAnimationFrame: (id) => globals.cancelAnimationFrame(id),
        XMLHttpRequest: globals.XMLHttpRequest,
        // called on globals: browsers throw "Illegal invocation" for a fetch without its window
        fetch: (input, init) => globals.fetch.call(globals, input, init),
        reportError: (error) => {
            if (typeof globals.reportError === 'function') {
                globals.reportError(error);
            }
            else {
                globals.setTimeout(() => { throw error; });
            }
        },
        setTimeout: (callback, ms) => globals.setTimeout(callback, ms),
        clearTimeout: (id) => globals.clearTimeout(id),
        isAudioAllowed: () => {
            var _a, _b;
            const navigator = globals.navigator;
            const policy = (_a = navigator === null || navigator === void 0 ? void 0 : navigator.getAutoplayPolicy) === null || _a === void 0 ? void 0 : _a.call(navigator, 'audiocontext');
            if (policy === 'allowed' || policy === 'disallowed') {
                return policy === 'allowed';
            }
            // during a user interaction audio is always allowed
            return ((_b = navigator === null || navigator === void 0 ? void 0 : navigator.userActivation) === null || _b === void 0 ? void 0 : _b.isActive) === true ? true : null;
        },
        setAudioSessionType: (type) => {
            var _a;
            const audioSession = (_a = globals.navigator) === null || _a === void 0 ? void 0 : _a.audioSession;
            if (audioSession === undefined) {
                return false;
            }
            // (setting it again does nothing)
            if (audioSession.type !== type && PLAYER_SESSION_TYPES.includes(audioSession.type)) {
                audioSession.type = type;
            }
            return true;
        },
        isAppleMobile: isAppleMobile(globals),
    };
}

const notAllowed = () => new PlayerError('play_not_allowed', 'the browser keeps audio locked until a user interaction');
function createAudioGraph(environment, options) {
    var _a;
    let context = (_a = options.audioContext) !== null && _a !== void 0 ? _a : null;
    let masterGain = null;
    // after dispose() the closed context stays: a call still in flight gets it, no new one
    let disposed = false;
    let gain = options.gain;
    // a suspend() that hasn't finished: the state still says running (Firefox)
    let suspending = null;
    let runningWaiters = [];
    const notifyRunning = () => {
        const waiters = runningWaiters;
        runningWaiters = [];
        for (const waiter of waiters) {
            waiter();
        }
    };
    const contextNow = () => {
        if (disposed && context !== null) {
            return context;
        }
        if (context === null || context.state === 'closed') {
            context = environment.createAudioContext();
            masterGain = null;
        }
        return context;
    };
    const getContext = async () => contextNow();
    // iOS sends Web Audio to the speaker only once a sound started during a user interaction,
    // starting the context isn't enough: a sample of silence, started right away
    const playSilentSample = (audioContext) => {
        const source = audioContext.createBufferSource();
        source.buffer = audioContext.createBuffer(1, 1, 22050);
        source.connect(audioContext.destination);
        source.start(0);
    };
    // synchronous up to the resume() call: Safari only allows it during the user interaction
    const resume = async () => {
        const audioContext = contextNow();
        // browsers without resume() run their context right away; a running context with a
        // pending suspend() still needs resume(), the browser runs them in order
        if ((audioContext.state === 'running' && suspending === null) || typeof audioContext.resume !== 'function') {
            notifyRunning();
            return audioContext;
        }
        const allowed = environment.isAudioAllowed();
        if (allowed === false) {
            throw notAllowed();
        }
        playSilentSample(audioContext);
        const resumed = audioContext.resume().catch(() => { });
        if (allowed) {
            // starting can take a while (opening the audio output), wait for it
            await resumed;
        }
        else {
            // without a user gesture Chrome and Firefox keep resume() pending until there is
            // one, other browsers reject it: wait a moment, a context that didn't start is locked
            let timer = 0;
            const timeout = new Promise((resolve) => { timer = environment.setTimeout(resolve, options.resumeTimeout); });
            await Promise.race([resumed, timeout]);
            environment.clearTimeout(timer);
        }
        // (the type of state doesn't know that resume() changes it)
        if (audioContext.state !== 'running') {
            throw notAllowed();
        }
        notifyRunning();
        return audioContext;
    };
    const getMasterGain = async () => {
        const audioContext = await getContext();
        if (masterGain === null) {
            masterGain = audioContext.createGain();
            masterGain.gain.value = gain;
            masterGain.connect(audioContext.destination);
        }
        return masterGain;
    };
    return {
        getContext,
        resume,
        getMasterGain,
        setGain: async (newGain) => {
            gain = newGain;
            if (masterGain !== null && context !== null) {
                masterGain.gain.setTargetAtTime(newGain, context.currentTime, options.volumeTransitionTime / 1000);
            }
        },
        freeze: async () => {
            if (context !== null && context !== options.audioContext && context.state === 'running' && typeof context.suspend === 'function') {
                const pending = context.suspend();
                suspending = pending;
                try {
                    await pending;
                }
                finally {
                    if (suspending === pending) {
                        suspending = null;
                    }
                }
            }
        },
        unlock: async () => {
            await resume();
        },
        whenRunning: () => new Promise((resolve) => {
            if (context !== null && context.state === 'running' && suspending === null) {
                resolve();
            }
            else {
                runningWaiters.push(resolve);
            }
        }),
        dispose: async () => {
            disposed = true;
            notifyRunning();
            if (masterGain !== null) {
                masterGain.disconnect();
                masterGain = null;
            }
            if (context !== null && context !== options.audioContext && context.state !== 'closed') {
                await context.close();
            }
        },
    };
}
function createChannelGraph(graph, options) {
    let channelGain = null;
    let gain = options.gain;
    const outputs = new Map();
    let disposed = false;
    const getChannelGain = async () => {
        const context = await graph.getContext();
        const masterGain = await graph.getMasterGain();
        // a call still in flight after dispose(): nothing gets connected
        if (disposed) {
            return null;
        }
        // (another call may have created it while this one awaited)
        if (channelGain === null) {
            channelGain = context.createGain();
            channelGain.gain.value = gain;
            channelGain.connect(masterGain);
        }
        return channelGain;
    };
    return {
        getContext: graph.getContext,
        resume: graph.resume,
        getSoundOutput: async (sound) => {
            const node = await getChannelGain();
            if (node === null) {
                // a node that goes nowhere, for a call that came in before dispose()
                return (await graph.getContext()).createGain();
            }
            let output = outputs.get(sound);
            if (output === undefined) {
                output = node.context.createGain();
                output.connect(node);
                outputs.set(sound, output);
            }
            return output;
        },
        releaseSoundOutput: (sound) => {
            var _a;
            (_a = outputs.get(sound)) === null || _a === void 0 ? void 0 : _a.disconnect();
            outputs.delete(sound);
        },
        setGain: async (newGain) => {
            gain = newGain;
            if (channelGain !== null) {
                channelGain.gain.setTargetAtTime(newGain, channelGain.context.currentTime, options.volumeTransitionTime / 1000);
            }
        },
        dispose: () => {
            disposed = true;
            for (const output of outputs.values()) {
                output.disconnect();
            }
            outputs.clear();
            channelGain === null || channelGain === void 0 ? void 0 : channelGain.disconnect();
            channelGain = null;
        },
    };
}

// the same localStorage key as in 5.x, so the volume users chose is kept
const VOLUME_STORAGE_KEY = 'WebAudioAPIPlayerVolume';
function isValidVolume(volume) {
    return typeof volume === 'number' && Number.isFinite(volume) && volume >= 0 && volume <= 100;
}
function readStoredVolume(storage) {
    try {
        const stored = storage.getItem(VOLUME_STORAGE_KEY);
        if (stored === null || stored.trim() === '') {
            return null;
        }
        const volume = Number(stored);
        return isValidVolume(volume) ? volume : null;
    }
    catch (_a) {
        // storage access can throw (privacy settings, sandboxed frames)
        return null;
    }
}
// a stored volume wins when persistVolume is on, otherwise the default volume
function readInitialVolume(defaultVolume, persistVolume, storage) {
    if (persistVolume && storage !== null) {
        const stored = readStoredVolume(storage);
        if (stored !== null) {
            return stored;
        }
    }
    return defaultVolume;
}
function storeVolume(storage, volume) {
    if (storage === null) {
        return;
    }
    try {
        storage.setItem(VOLUME_STORAGE_KEY, String(volume));
    }
    catch (_a) {
        // storage can be full or blocked (Safari private mode), the volume just isn't kept
    }
}
function assertVolume(volume) {
    if (!isValidVolume(volume)) {
        throw new PlayerError('invalid_argument', `the volume must be a number from 0 to 100, got ${String(volume)}`);
    }
}
function volumeToGain(volume) {
    return volume / 100;
}

const UNLOCK_EVENTS = ['keydown', 'mousedown', 'pointerdown', 'pointerup', 'touchend'];
// mobile browsers only play audio after a user interaction: unlock it on the first one,
// returns a function that removes the listeners (they also go after a successful unlock)
function attachUnlockListeners(document, unlock, onError) {
    let unlocking = false;
    let attached = true;
    const detach = () => {
        if (!attached) {
            return;
        }
        attached = false;
        for (const type of UNLOCK_EVENTS) {
            document.removeEventListener(type, listener);
        }
    };
    function listener() {
        if (unlocking) {
            return;
        }
        unlocking = true;
        unlock().then(detach, (error) => {
            onError(error instanceof PlayerError ? error : new PlayerError('play_not_allowed', 'unlocking audio failed', { cause: error }));
        }).finally(() => {
            unlocking = false;
        });
    }
    for (const type of UNLOCK_EVENTS) {
        document.addEventListener(type, listener);
    }
    return detach;
}

function createSilentMode(environment, options) {
    let element = null;
    // Safari 16.4 has an audio session, iOS before it gets the silent element
    const declare = (usesWebAudio) => {
        const hasAudioSession = environment.setAudioSessionType(options.playInSilentMode ? 'playback' : 'ambient');
        if (hasAudioSession || !(options.playInSilentMode && usesWebAudio && environment.isAppleMobile)) {
            return null;
        }
        element !== null && element !== void 0 ? element : (element = createSilentElement(environment));
        return element;
    };
    return {
        play: (usesWebAudio) => {
            var _a;
            (_a = declare(usesWebAudio)) === null || _a === void 0 ? void 0 : _a.start();
        },
        pause: () => {
            element === null || element === void 0 ? void 0 : element.stop();
        },
        unlock: (usesWebAudio) => {
            var _a;
            (_a = declare(usesWebAudio)) === null || _a === void 0 ? void 0 : _a.unlock();
        },
        dispose: () => {
            element === null || element === void 0 ? void 0 : element.dispose();
            element = null;
        },
    };
}
const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function base64(bytes) {
    var _a, _b;
    let encoded = '';
    for (let index = 0; index < bytes.length; index += 3) {
        const count = Math.min(3, bytes.length - index);
        const triple = (bytes[index] << 16) | (((_a = bytes[index + 1]) !== null && _a !== void 0 ? _a : 0) << 8) | ((_b = bytes[index + 2]) !== null && _b !== void 0 ? _b : 0);
        for (let char = 0; char < 4; char++) {
            encoded += char <= count ? BASE64.charAt((triple >> (18 - (char * 6))) & 63) : '=';
        }
    }
    return encoded;
}
// CD quality, like unmute.js: iOS mixes the sound of Web Audio to the format of the audio
// element that plays with it, a low quality element would lower the music's quality
const SAMPLE_RATE = 44100;
const CHANNELS = 2;
const BYTES_PER_SAMPLE = 2;
const SECONDS = 0.1;
// a tenth of a second of silence as a WAV data URL
function silentWavUrl() {
    const frameSize = CHANNELS * BYTES_PER_SAMPLE;
    const dataSize = Math.round(SAMPLE_RATE * SECONDS) * frameSize;
    const bytes = [];
    const text = (value) => {
        for (const char of value) {
            bytes.push(char.charCodeAt(0));
        }
    };
    const uint16 = (value) => { bytes.push(value & 255, (value >> 8) & 255); };
    const uint32 = (value) => { bytes.push(value & 255, (value >> 8) & 255, (value >> 16) & 255, (value >>> 24) & 255); };
    text('RIFF');
    uint32(36 + dataSize);
    text('WAVE');
    text('fmt ');
    uint32(16);
    // PCM
    uint16(1);
    uint16(CHANNELS);
    uint32(SAMPLE_RATE);
    uint32(SAMPLE_RATE * frameSize);
    uint16(frameSize);
    uint16(BYTES_PER_SAMPLE * 8);
    text('data');
    uint32(dataSize);
    for (let index = 0; index < dataSize; index++) {
        bytes.push(0);
    }
    return `data:audio/wav;base64,${base64(bytes)}`;
}
// iOS before 16.4 (no Audio Session API): its silent switch mutes Web Audio, which plays like the
// ringer, but not an <audio> element; while one plays, the page's Web Audio plays like media too.
// So during playback a silent element plays in a loop (the idea of unmute.js)
function createSilentElement(environment) {
    let element = null;
    let playing = false;
    const start = () => {
        if (element === null) {
            element = environment.createAudioElement();
            element.loop = true;
            element.src = silentWavUrl();
        }
        playing = true;
        // without it the music plays like the ringer: no reason to stop the player
        element.play().catch(() => { });
    };
    const stop = () => {
        playing = false;
        element === null || element === void 0 ? void 0 : element.pause();
    };
    return {
        start,
        stop,
        unlock: () => {
            // one that plays is unlocked
            if (!playing) {
                start();
                stop();
            }
        },
        dispose: () => {
            playing = false;
            if (element !== null) {
                element.pause();
                element.removeAttribute('src');
                element.load();
                element = null;
            }
        },
    };
}

// a fade option: milliseconds from 0
function assertFade(fade, what = 'a fade') {
    if (!Number.isFinite(fade) || fade < 0) {
        throw new PlayerError('invalid_argument', `${what} is a number of milliseconds from 0, got ${String(fade)}`);
    }
    return fade;
}
// points of a fade per second: linear ramps between them (Firefox refuses new events while a
// setValueCurveAtTime curve runs, whatever gets cancelled, so a curve could never turn around)
const POINTS_PER_SECOND = 50;
// seconds: a fade starts this long after the context's time and counts as done this long after
// its end. The browser renders audio ahead in blocks (about 11 ms in Chromium and Firefox): a
// ramp from the context's time can start in the past (a jump at its start, a click), and what
// stops the sound right at the ramp's end can come a block before it
const FADE_LEAD = 0.03;
// the gains of an equal-power fade between two gains (0 to 1): the gain is sin(angle), the
// angle moves evenly; a fade in follows sin, a fade out cos, together they keep the loudness
function equalPowerCurve(from, to, points) {
    const start = Math.asin(from);
    const end = Math.asin(to);
    const curve = new Float32Array(points);
    for (let index = 0; index < points; index++) {
        curve[index] = Math.sin(start + (end - start) * index / (points - 1));
    }
    return curve;
}
// now: the audio context's time (seconds)
function createFade(param, now, environment) {
    let gain = param.value;
    let ramp = null;
    const value = () => {
        if (ramp === null) {
            return gain;
        }
        const progress = Math.min(1, Math.max(0, (now() - ramp.start) / (ramp.end - ramp.start)));
        return Math.sin(ramp.from + (ramp.to - ramp.from) * progress);
    };
    // ends the running ramp where it is
    const stop = () => {
        if (ramp !== null) {
            gain = value();
            environment.clearTimeout(ramp.timer);
            ramp.resolve(false);
            ramp = null;
        }
    };
    return {
        to: (target, duration, scaled = true) => {
            const current = value();
            const time = now();
            stop();
            const from = Math.asin(current);
            const to = Math.asin(target);
            const seconds = to === from ? 0 : duration / 1000 * (scaled ? Math.abs(to - from) / (Math.PI / 2) : 1);
            param.cancelScheduledValues(time);
            if (seconds <= 0) {
                param.setValueAtTime(target, time);
                gain = target;
                return Promise.resolve(true);
            }
            // the gain holds from now until the ramp starts (cancelScheduledValues(time) also
            // removed what got set for this very time, a running ramp stops where it is)
            const start = time + FADE_LEAD;
            param.setValueAtTime(current, time);
            param.setValueAtTime(current, start);
            const curve = equalPowerCurve(current, target, Math.max(2, Math.ceil(seconds * POINTS_PER_SECOND)));
            for (let index = 1; index < curve.length; index++) {
                param.linearRampToValueAtTime(curve[index], start + seconds * index / (curve.length - 1));
            }
            return new Promise((resolve) => {
                // (a newer to() or cancel() clears it)
                const timer = environment.setTimeout(() => {
                    ramp = null;
                    gain = target;
                    resolve(true);
                }, (seconds + 2 * FADE_LEAD) * 1000);
                ramp = { from, to, start, end: start + seconds, timer, resolve };
            });
        },
        value,
        cancel: () => {
            if (ramp !== null) {
                stop();
                const time = now();
                param.cancelScheduledValues(time);
                param.setValueAtTime(gain, time);
            }
        },
    };
}

const CODEC_MIME_TYPES = {
    ogg: ['audio/ogg; codecs="vorbis"'],
    oga: ['audio/ogg; codecs="vorbis"'],
    mp3: ['audio/mpeg; codecs="mp3"'],
    opus: ['audio/ogg; codecs="opus"', 'audio/webm; codecs="opus"'],
    wav: ['audio/wav; codecs="1"'],
    m4a: ['audio/m4a;', 'audio/x-m4a;'],
    m4p: ['audio/m4p;', 'audio/x-m4p;'],
    caf: ['audio/x-caf;'],
    aac: ['audio/aac;'],
    weba: ['audio/webm; codecs="vorbis"'],
    webm: ['audio/webm; codecs="vorbis"'],
    flac: ['audio/flac;', 'audio/x-flac;'],
};
function codecMimeTypes(codec) {
    const mimeTypes = Object.prototype.hasOwnProperty.call(CODEC_MIME_TYPES, codec) ? CODEC_MIME_TYPES[codec] : undefined;
    if (mimeTypes === undefined) {
        throw new PlayerError('unknown_codec', `unknown codec "${codec}"`);
    }
    return mimeTypes;
}
function isSupported$1(source, canPlayType) {
    if (source.codec === undefined) {
        return true;
    }
    // canPlayType answers '', 'maybe' or 'probably' ('no' in very old browsers)
    return codecMimeTypes(source.codec).some((mimeType) => {
        const answer = canPlayType(mimeType);
        return answer !== '' && answer !== 'no';
    });
}
// the first supported source wins, unless a later supported source is marked as preferred
function chooseSource(sources, baseUrl, canPlayType, soundId) {
    var _a, _b;
    const supported = sources.filter((source) => isSupported$1(source, canPlayType));
    const chosen = (_a = supported.find((source) => source.isPreferred === true)) !== null && _a !== void 0 ? _a : supported[0];
    if (chosen === undefined) {
        throw new PlayerError('no_supported_source', `none of the sources of sound "${String(soundId)}" can be played by this browser`, { soundId });
    }
    return { url: baseUrl + chosen.url, codec: (_b = chosen.codec) !== null && _b !== void 0 ? _b : null };
}

function createQueue() {
    return { items: [], currentIndex: 0 };
}
function assertUniqueIds(existing, added) {
    const seen = new Set(existing.map((item) => item.id));
    for (const item of added) {
        if (seen.has(item.id)) {
            throw new PlayerError('invalid_argument', `a sound with the id "${String(item.id)}" is already in the queue`, { soundId: item.id });
        }
        seen.add(item.id);
    }
}
function addToQueue(queue, items, where) {
    assertUniqueIds(queue.items, items);
    if (where === 'append') {
        return { items: [...queue.items, ...items], currentIndex: queue.currentIndex };
    }
    if (where === 'prepend') {
        // the current sound stays the current one, unless the queue was empty
        const currentIndex = queue.items.length > 0 ? queue.currentIndex + items.length : 0;
        return { items: [...items, ...queue.items], currentIndex };
    }
    const afterIndex = queue.items.findIndex((item) => item.id === where.afterSoundId);
    if (afterIndex === -1) {
        throw new PlayerError('invalid_argument', `there is no sound with the id "${String(where.afterSoundId)}" in the queue`, { soundId: where.afterSoundId });
    }
    const insertAt = afterIndex + 1;
    const currentIndex = insertAt <= queue.currentIndex ? queue.currentIndex + items.length : queue.currentIndex;
    return { items: [...queue.items.slice(0, insertAt), ...items, ...queue.items.slice(insertAt)], currentIndex };
}
function withCurrentIndex(queue, index) {
    return { items: queue.items, currentIndex: index };
}
function resolvedAt(items, index) {
    const item = items[index];
    return item === undefined ? null : { item, index };
}
function resolveSound(queue, which, loopQueue) {
    const { items, currentIndex } = queue;
    const lastIndex = items.length - 1;
    switch (which) {
        case 'current':
            return resolvedAt(items, currentIndex);
        case 'next':
            return currentIndex < lastIndex ? resolvedAt(items, currentIndex + 1) : (loopQueue ? resolvedAt(items, 0) : null);
        case 'previous':
            return currentIndex > 0 ? resolvedAt(items, currentIndex - 1) : (loopQueue ? resolvedAt(items, lastIndex) : null);
        case 'first':
            return resolvedAt(items, 0);
        case 'last':
            return resolvedAt(items, lastIndex);
        default:
            return resolvedAt(items, items.findIndex((item) => item.id === which));
    }
}

// the only allowed state changes of a sound; a seek while paused or stopped
// doesn't change the state, the player only stores the new position
const TRANSITIONS = {
    [SOUND_STATE_STOPPED]: { load: SOUND_STATE_LOADING, start: SOUND_STATE_PLAYING, stop: SOUND_STATE_STOPPED },
    [SOUND_STATE_LOADING]: { loaded: SOUND_STATE_STOPPED, loadFailed: SOUND_STATE_STOPPED, stop: SOUND_STATE_STOPPED },
    [SOUND_STATE_PLAYING]: { pause: SOUND_STATE_PAUSED, seek: SOUND_STATE_SEEKING, stop: SOUND_STATE_STOPPED, end: SOUND_STATE_STOPPED },
    [SOUND_STATE_PAUSED]: { start: SOUND_STATE_PLAYING, stop: SOUND_STATE_STOPPED },
    [SOUND_STATE_SEEKING]: { pause: SOUND_STATE_PAUSED, seeked: SOUND_STATE_PLAYING, stop: SOUND_STATE_STOPPED },
};
// an event outside the table is a bug in the player, never a user error
function nextState(state, event) {
    const next = TRANSITIONS[state][event];
    if (next === undefined) {
        throw new Error(`invalid sound state transition: ${state} + ${event}`);
    }
    return next;
}

const CALLBACK_NAMES = ['onLoading', 'onPlaying', 'onSeeking', 'onStarted', 'onPaused', 'onResumed', 'onStopped', 'onEnded'];
function createIdGenerator() {
    const prefix = Math.random().toString(36).slice(2, 10);
    let counter = 0;
    return () => {
        counter += 1;
        return `${prefix}-${counter}`;
    };
}
function pickCallbacks(attributes) {
    const callbacks = {};
    for (const name of CALLBACK_NAMES) {
        const callback = attributes[name];
        if (typeof callback === 'function') {
            Object.assign(callbacks, { [name]: callback });
        }
    }
    return callbacks;
}
function isValidDuration(duration) {
    return typeof duration === 'number' && Number.isFinite(duration) && duration >= 0;
}
function createSoundRecord(attributes, generateId) {
    var _a, _b, _c, _d, _e, _f;
    const sources = attributes.source === undefined ? [] : Array.isArray(attributes.source) ? attributes.source : [attributes.source];
    const manualDuration = isValidDuration(attributes.duration) ? attributes.duration : null;
    const audioBuffer = (_a = attributes.audioBuffer) !== null && _a !== void 0 ? _a : null;
    // a duration set manually wins over the one of a given audio buffer
    const duration = manualDuration !== null && manualDuration !== void 0 ? manualDuration : (audioBuffer !== null ? audioBuffer.duration : null);
    return {
        id: (_b = attributes.id) !== null && _b !== void 0 ? _b : generateId(),
        sources: Object.freeze([...sources]),
        url: null,
        codec: null,
        duration,
        durationSetManually: manualDuration !== null,
        loop: (_c = attributes.loop) !== null && _c !== void 0 ? _c : false,
        gain: (_d = attributes.gain) !== null && _d !== void 0 ? _d : 1,
        audioBuffer,
        arrayBuffer: (_e = attributes.arrayBuffer) !== null && _e !== void 0 ? _e : null,
        loadingProgress: audioBuffer !== null ? 100 : 0,
        playedTimePercentage: 0,
        state: SOUND_STATE_STOPPED,
        position: 0,
        seekPercentage: (_f = attributes.seekPercentage) !== null && _f !== void 0 ? _f : 0,
        hasStarted: false,
        callbacks: pickCallbacks(attributes),
        audioElement: null,
    };
}
// a live, read-only view: every getter reads the record when it gets called
function createSoundView(record, actions) {
    return Object.freeze({
        get id() { return record.id; },
        get state() { return record.state; },
        get source() { return record.sources; },
        get url() { return record.url; },
        get codec() { return record.codec; },
        get duration() { return record.duration; },
        get loadingProgress() { return record.loadingProgress; },
        get playedTimePercentage() { return record.playedTimePercentage; },
        get loop() { return record.loop; },
        get gain() { return record.gain; },
        get audioBuffer() { return record.audioBuffer; },
        get audioElement() { return record.audioElement; },
        getCurrentTime: () => actions.getCurrentTime(),
        getDuration: () => record.duration,
        setDuration: (duration) => {
            if (isValidDuration(duration)) {
                record.duration = duration;
                record.durationSetManually = true;
            }
        },
        setLoop: (loop) => actions.setLoop(loop),
        getLoop: () => record.loop,
        setGain: (gain) => actions.setGain(gain),
    });
}

// calls tick at most every intervalTime ms, on animation frames (a busy browser calls it
// less often), from the first frame on; the returned function stops the loop for good
function startProgressLoop(frames, intervalTime, tick) {
    let running = true;
    let lastTick = Number.NEGATIVE_INFINITY;
    let frameId = 0;
    const onFrame = (timestamp) => {
        if (timestamp - lastTick >= intervalTime) {
            lastTick = timestamp;
            tick();
        }
        // tick() can stop the loop
        if (running) {
            frameId = frames.requestAnimationFrame(onFrame);
        }
    };
    frameId = frames.requestAnimationFrame(onFrame);
    return () => {
        running = false;
        frames.cancelAnimationFrame(frameId);
    };
}

function createQueueChannel(context, settings, createMode) {
    const { environment, graph, silentMode, reportError, safely } = context;
    const isAudioMode = settings.loadPlayerMode === PLAYER_MODE_AUDIO;
    const channelGraph = createChannelGraph(graph, { gain: volumeToGain(settings.volume), volumeTransitionTime: settings.volumeTransitionTime });
    const mode = createMode(channelGraph);
    let queue = createQueue();
    const views = new Map();
    const records = new WeakMap();
    const pendingLoads = new Map();
    const loadControllers = new Map();
    const generateId = createIdGenerator();
    // every user action gets a number: a pending play that a newer action overtook doesn't start
    let operation = 0;
    let stopProgress = null;
    // the sound the onPlaying loop reports
    let progressRecord = null;
    // (the visibility watch paused the page, its pause action)
    let pageHidden = false;
    // the play() that follows when the page shows again: of the sound it paused, or the one that
    // was on its way to start its sound when the page got hidden
    let held = null;
    let volume = settings.volume;
    let muted = false;
    let removed = false;
    // the fade of every sound output that has one
    const fades = new Map();
    // the sounds a crossfade switched away from: they play on until the new sound starts, then
    // fade out (in duration ms) and get halted; done: once the fade out ended
    const leaving = new Map();
    // a cut in the wave clicks: pauses, stops, starts, seeks and switches without a fade take
    // this short fade
    const declick = settings.declickTime;
    // the play() that is on its way to start a sound, null: none, or a newer action took over;
    // its options: what is left to do (the sound to play is the current one once it got chosen)
    let starting = null;
    // a stop() without a fade of its own: its declick can't be called back, a play() meanwhile
    // plays the sound again once it stopped (replayed: the context stays running for it)
    let stopping = null;
    // the channel can need a second audio element (audio mode): a fade, or a sound loaded while
    // another one is the current one; the unlock warms it only then
    let secondElement = settings.fade > 0;
    // ---- helpers
    // a newer action: a play() that is on its way doesn't start its sound anymore
    const supersede = () => {
        operation += 1;
        starting = null;
    };
    const ensureConnected = () => {
        context.ensureConnected();
        if (removed) {
            throw new PlayerError('disconnected', `the channel ${settings.name} was removed`);
        }
    };
    const viewOf = (record) => views.get(record);
    const currentRecord = () => { var _a, _b; return (_b = (_a = resolveSound(queue, 'current', false)) === null || _a === void 0 ? void 0 : _a.item) !== null && _b !== void 0 ? _b : null; };
    const isPlaying = () => queue.items.some((item) => item.state === SOUND_STATE_PLAYING || item.state === SOUND_STATE_SEEKING);
    const transition = (record, event) => {
        record.state = nextState(record.state, event);
        if (record.state === SOUND_STATE_PLAYING) {
            silentMode.play(!isAudioMode);
        }
        else if (record.state === SOUND_STATE_PAUSED || record.state === SOUND_STATE_STOPPED) {
            context.pauseSilentModeWhenIdle();
        }
    };
    const isActive = (record) => record.state === SOUND_STATE_PLAYING || record.state === SOUND_STATE_PAUSED || record.state === SOUND_STATE_SEEKING;
    // only a playing sound moves: paused, pause() and seeks keep the position up to date, and
    // while a seek is pending the mode can still report the old position (buffer mode swaps
    // its source node after an await), the seek target is the position then
    const getCurrentTime = (record) => record.state === SOUND_STATE_PLAYING ? mode.getPosition(record) : record.position;
    const emitQueueChange = () => {
        const callback = settings.onQueueChange;
        if (callback !== undefined) {
            const sounds = Object.freeze(queue.items.map(viewOf));
            safely(() => callback(sounds));
        }
    };
    const emitCurrentSoundChange = (current, previous) => {
        const callback = settings.onCurrentSoundChange;
        if (current !== previous && callback !== undefined) {
            safely(() => callback(current === null ? null : viewOf(current), previous === null ? null : viewOf(previous)));
        }
    };
    const setCurrentIndex = (index) => {
        const previous = currentRecord();
        queue = withCurrentIndex(queue, index);
        emitCurrentSoundChange(currentRecord(), previous);
    };
    const endProgress = () => {
        stopProgress === null || stopProgress === void 0 ? void 0 : stopProgress();
        stopProgress = null;
        progressRecord = null;
    };
    const beginProgress = (record) => {
        endProgress();
        progressRecord = record;
        stopProgress = startProgressLoop(environment, settings.playingProgressIntervalTime, () => {
            var _a;
            if (record.state !== SOUND_STATE_PLAYING) {
                return;
            }
            const position = mode.getPosition(record);
            const duration = (_a = record.duration) !== null && _a !== void 0 ? _a : 0;
            const percent = duration > 0 ? Math.round((position / duration) * 100) : 0;
            record.position = position;
            record.playedTimePercentage = percent;
            safely(() => { var _a, _b; return (_b = (_a = record.callbacks).onPlaying) === null || _b === void 0 ? void 0 : _b.call(_a, percent, duration, position); });
        });
    };
    // stops a sound right away, without callbacks: switching sounds, reset, disconnect
    const haltRecord = (record) => {
        var _a;
        leaving.delete(record);
        (_a = loadControllers.get(record)) === null || _a === void 0 ? void 0 : _a.abort();
        loadControllers.delete(record);
        // (the next play() loads again, it must not get the promise of the aborted load)
        pendingLoads.delete(record);
        mode.stop(record);
        if (progressRecord === record) {
            endProgress();
        }
        transition(record, 'stop');
        record.position = 0;
        record.playedTimePercentage = 0;
        record.hasStarted = false;
    };
    // ---- fades
    const fadeOf = async (record) => {
        const output = await channelGraph.getSoundOutput(record);
        let fade = fades.get(record);
        if (fade === undefined) {
            fade = createFade(output.gain, () => output.context.currentTime, environment);
            fades.set(record, fade);
        }
        return fade;
    };
    // a sound that leaves fades out and gets halted, unless it became the current one again
    const fadeOut = (record, duration) => {
        const entry = leaving.get(record);
        entry.started = true;
        // (it may be the current one again by the time its output exists)
        entry.done = fadeOf(record).then((fade) => leaving.has(record) && fade.to(0, duration)).then(async (reached) => {
            if (reached && leaving.has(record)) {
                haltRecord(record);
                // the last sound that played (a stop() faded it out while the new one loaded),
                // unless a play() is on its way to start the next one
                if (starting === null) {
                    await context.freezeWhenIdle();
                }
            }
        }).catch(reportError);
        return entry.done;
    };
    const isSounding = (record) => record.state === SOUND_STATE_PLAYING || record.state === SOUND_STATE_SEEKING;
    // a sound that (re)started at gain 0 fades in once its audio reaches the graph, unless a
    // newer action (a pause, a stop, another play) or a seek took over meanwhile; leave: the
    // sounds a crossfade replaces fade out from then on too (a newer action takes care of them)
    const fadeInWhenAudible = (record, duration, generation, leave) => {
        var _a;
        Promise.resolve((_a = mode.whenAudible) === null || _a === void 0 ? void 0 : _a.call(mode, record)).then(async () => {
            var _a;
            if (generation !== operation) {
                return;
            }
            if (leave) {
                startLeaving();
            }
            if (record.state === SOUND_STATE_PLAYING) {
                await ((_a = fades.get(record)) === null || _a === void 0 ? void 0 : _a.to(1, duration));
            }
        }).catch(reportError);
    };
    // the new sound plays: the ones it replaces fade out now
    const startLeaving = () => {
        for (const [record, entry] of leaving) {
            if (!entry.started) {
                fadeOut(record, entry.duration);
            }
        }
    };
    const haltLeaving = () => {
        for (const record of [...leaving.keys()]) {
            haltRecord(record);
        }
    };
    const forgetFade = (record) => {
        var _a;
        (_a = fades.get(record)) === null || _a === void 0 ? void 0 : _a.cancel();
        fades.delete(record);
    };
    const loadRecord = async (record) => {
        // buffer modes can play a given array or audio buffer without a url
        const needsUrl = isAudioMode || (record.arrayBuffer === null && record.audioBuffer === null);
        if (needsUrl && record.url === null) {
            const chosen = chooseSource(record.sources, settings.soundsBaseUrl, environment.canPlayType, record.id);
            record.url = chosen.url;
            record.codec = chosen.codec;
        }
        const controller = new AbortController();
        loadControllers.set(record, controller);
        // an aborted load changes nothing anymore: the next load of the sound may be on its way
        const isLoading = () => loadControllers.get(record) === controller && record.state === SOUND_STATE_LOADING;
        if (record.state === SOUND_STATE_STOPPED) {
            transition(record, 'load');
        }
        try {
            await mode.load(record, controller.signal, (percent, total, loaded) => {
                record.loadingProgress = percent;
                safely(() => { var _a, _b; return (_b = (_a = record.callbacks).onLoading) === null || _b === void 0 ? void 0 : _b.call(_a, percent, total, loaded); });
            });
            if (isLoading()) {
                transition(record, 'loaded');
            }
        }
        catch (error) {
            if (isLoading()) {
                transition(record, 'loadFailed');
            }
            throw isAbortError(error) ? error : toPlayerError(error, record.id);
        }
        finally {
            if (loadControllers.get(record) === controller) {
                loadControllers.delete(record);
            }
        }
    };
    // one load per sound at a time, a second play() waits for the same load
    const loadIfNeeded = (record) => {
        if (mode.isLoaded(record)) {
            return Promise.resolve();
        }
        const pending = pendingLoads.get(record);
        if (pending !== undefined) {
            return pending;
        }
        const loading = loadRecord(record).finally(() => {
            // (an aborted load: the sound may have a new one)
            if (pendingLoads.get(record) === loading) {
                pendingLoads.delete(record);
            }
        });
        pendingLoads.set(record, loading);
        return loading;
    };
    const seekRecord = async (record, requested) => {
        const duration = record.duration;
        // a position at the very end: Safari never fires ended when currentTime equals the duration
        const position = duration !== null && requested >= duration ? Math.max(0, duration - 0.1) : requested;
        const percent = duration !== null && duration > 0 ? Math.round((position / duration) * 100) : 0;
        record.position = position;
        record.playedTimePercentage = percent;
        safely(() => { var _a, _b; return (_b = (_a = record.callbacks).onSeeking) === null || _b === void 0 ? void 0 : _b.call(_a, percent, duration !== null && duration !== void 0 ? duration : 0, position); });
        if (record.state === SOUND_STATE_PLAYING) {
            transition(record, 'seek');
            const generation = operation;
            if (declick > 0) {
                // silent before the jump
                await (await fadeOf(record)).to(0, declick);
                // a pause or a stop came in meanwhile (they keep the seek target)
                if (record.state !== SOUND_STATE_SEEKING) {
                    return;
                }
            }
            // a seek while this one waited only stored its position: the newest one wins
            let target;
            do {
                target = record.position;
                await mode.seek(record, target);
                // a pause can come in while the mode seeks
            } while (record.state === SOUND_STATE_SEEKING && record.position !== target);
            if (record.state === SOUND_STATE_SEEKING) {
                transition(record, 'seeked');
                if (declick > 0) {
                    fadeInWhenAudible(record, declick, generation, false);
                }
            }
        }
    };
    // halts a sound, onStopped if it was playing, paused or seeking
    const stopRecord = (record) => {
        const wasActive = isActive(record);
        const position = getCurrentTime(record);
        haltRecord(record);
        if (wasActive) {
            safely(() => { var _a, _b; return (_b = (_a = record.callbacks).onStopped) === null || _b === void 0 ? void 0 : _b.call(_a, position); });
        }
    };
    // pauses a sound that plays or seeks, the mode too
    const pauseRecord = (record) => {
        const modePosition = mode.pause(record);
        const position = record.state === SOUND_STATE_SEEKING ? record.position : modePosition;
        record.position = position;
        transition(record, 'pause');
        endProgress();
        safely(() => { var _a, _b; return (_b = (_a = record.callbacks).onPaused) === null || _b === void 0 ? void 0 : _b.call(_a, position); });
    };
    // the browser paused the audio element of a sound (a phone call, unplugged headphones, a
    // headset button, the lock screen) or played it again: the sound follows
    const onOutsideChange = (record, playing) => {
        var _a;
        if (playing) {
            if (record.state === SOUND_STATE_PAUSED) {
                supersede();
                held = null;
                // (another channel that stopped may have suspended it)
                graph.resume().catch(reportError);
                // the fade of a pause() left it silent
                void ((_a = fades.get(record)) === null || _a === void 0 ? void 0 : _a.to(1, declick));
                transition(record, 'start');
                beginProgress(record);
                safely(() => { var _a, _b; return (_b = (_a = record.callbacks).onResumed) === null || _b === void 0 ? void 0 : _b.call(_a, mode.getPosition(record)); });
            }
        }
        else if (leaving.has(record)) {
            // it was fading out anyway
            haltRecord(record);
        }
        else if (isSounding(record) && record !== (silencing === null || silencing === void 0 ? void 0 : silencing.record)) {
            // (a pause() or a stop() of the app that fades it out goes on)
            supersede();
            pauseRecord(record);
        }
    };
    const onSoundEnded = (record) => {
        if (removed || context.isDisconnected() || record.state !== SOUND_STATE_PLAYING) {
            return;
        }
        // a sound that fades out reached its end: it's gone anyway
        if (leaving.has(record)) {
            haltRecord(record);
            return;
        }
        endProgress();
        transition(record, 'end');
        record.position = 0;
        record.playedTimePercentage = 0;
        record.hasStarted = false;
        const next = settings.playNextOnEnded ? resolveSound(queue, 'next', settings.loopQueue) : null;
        if (next === null) {
            context.freezeWhenIdle().catch(reportError);
        }
        safely(() => { var _a, _b; return (_b = (_a = record.callbacks).onEnded) === null || _b === void 0 ? void 0 : _b.call(_a, next !== null); });
        if (next !== null) {
            // the end of a sound: the next one starts without a fade
            play({ whichSound: next.item.id, fade: 0 }).catch(reportError);
        }
    };
    const findRecord = (sound) => {
        const record = typeof sound === 'object' ? records.get(sound) : queue.items.find((item) => item.id === sound);
        if (record === undefined || !queue.items.includes(record)) {
            throw new PlayerError('invalid_argument', 'this sound is not in the queue of this player');
        }
        return record;
    };
    // ---- playback
    async function play(playOptions = {}) {
        const request = { options: playOptions };
        try {
            return await playSound(playOptions, request);
        }
        finally {
            if (starting === request) {
                starting = null;
            }
            // a play() that didn't start its sound (not allowed, overtaken, failed)
            context.pauseSilentModeWhenIdle();
        }
    }
    async function playSound(playOptions, request) {
        var _a, _b, _c, _d;
        ensureConnected();
        const fade = assertFade((_a = playOptions.fade) !== null && _a !== void 0 ? _a : settings.fade);
        starting = request;
        const waitFor = stopping;
        if (waitFor !== null) {
            // the stop() goes first, like without its declick (stop() then play() starts over);
            // the audio elements and the context during the user interaction all the same
            waitFor.replayed = true;
            context.unlockChannels();
            graph.resume().catch(() => { });
            await waitFor.done;
            // a newer action meanwhile
            if (starting !== request) {
                const current = currentRecord();
                return current === null ? null : viewOf(current);
            }
        }
        // the fade in of the sound that starts: the crossfade, else the declick
        const fadeIn = fade > 0 ? fade : declick;
        operation += 1;
        const generation = operation;
        const resolved = resolveSound(queue, (_b = playOptions.whichSound) !== null && _b !== void 0 ? _b : 'current', settings.loopQueue);
        if (resolved === null) {
            return null;
        }
        const record = resolved.item;
        const view = viewOf(record);
        const previous = currentRecord();
        // a crossfade from a sound that plays to another one needs the second audio element, a
        // resume doesn't
        if (fade > 0 && previous !== null && previous !== record && isSounding(previous)) {
            secondElement = true;
        }
        // the audio elements of every channel (iOS), during the user interaction that called play()
        context.unlockChannels();
        // starts the audio context while the user interaction that called play() is still in
        // progress (Safari allows it only then), the sound loads meanwhile
        const resuming = graph.resume();
        resuming.catch(() => { });
        setCurrentIndex(resolved.index);
        request.options = { fade: playOptions.fade };
        // a sound that fades out and gets played again stays
        leaving.delete(record);
        // without a crossfade the sounds that still fade out go now, in the declick time
        const switching = [];
        if (fade === 0) {
            if (declick > 0) {
                for (const leavingRecord of leaving.keys()) {
                    switching.push(fadeOut(leavingRecord, declick));
                }
            }
            else {
                haltLeaving();
            }
        }
        if (previous !== null && previous !== record) {
            if (isSounding(previous) && fadeIn > 0) {
                // (a crossfade: it fades out once the new sound plays)
                leaving.set(previous, { duration: fadeIn, started: false, done: Promise.resolve() });
                if (fade === 0) {
                    switching.push(fadeOut(previous, declick));
                }
            }
            else {
                haltRecord(previous);
            }
        }
        // also during the user interaction (iOS)
        silentMode.play(!isAudioMode);
        const { playTimeOffset } = playOptions;
        if (record.state === SOUND_STATE_PLAYING || record.state === SOUND_STATE_SEEKING) {
            // back to full gain (from where a fade out of it is), the others fade out now
            void ((_c = fades.get(record)) === null || _c === void 0 ? void 0 : _c.to(1, fadeIn));
            startLeaving();
            if (playTimeOffset !== undefined) {
                await seekRecord(record, playTimeOffset);
            }
            return view;
        }
        // the offset is the position from now on: a seek while the sound loads wins (the last call)
        if (playTimeOffset !== undefined) {
            record.position = playTimeOffset;
        }
        // the sounds that switch off keep their audio elements until they are silent (audio
        // mode: a playlist plays in one element, the next sound takes the one of the last)
        if (switching.length > 0) {
            await Promise.all(switching);
            if (generation !== operation) {
                return view;
            }
        }
        // the audio elements are taken: this sound takes the one of another sound (no callbacks,
        // like switching sounds)
        // (the sounds that leave play on until this one starts: they stay)
        const evicted = mode.isLoaded(record) ? null : mode.evicts(record, [...leaving].filter(([, entry]) => !entry.started).map(([item]) => item));
        if (evicted !== null) {
            haltRecord(evicted);
        }
        try {
            await loadIfNeeded(record);
        }
        catch (error) {
            if (isAbortError(error) || generation !== operation) {
                return view;
            }
            haltLeaving();
            throw error;
        }
        // the audio context runs before anything starts (rejects with play_not_allowed while
        // the browser keeps audio locked)
        try {
            await resuming;
        }
        catch (error) {
            // a newer action took over: this play() resolves without doing anything
            if (generation !== operation) {
                return view;
            }
            haltLeaving();
            throw error;
        }
        // the gain the sound starts with: silence for a fade in, else full (a fade out may have
        // left it at 0)
        if (fadeIn > 0) {
            const recordFade = await fadeOf(record);
            if (generation === operation) {
                await recordFade.to(0, 0);
            }
        }
        else {
            await ((_d = fades.get(record)) === null || _d === void 0 ? void 0 : _d.to(1, 0));
        }
        if (generation !== operation) {
            return view;
        }
        const isResume = record.state === SOUND_STATE_PAUSED;
        const position = record.position;
        let started;
        try {
            started = await mode.start(record, position, () => onSoundEnded(record), (playing) => onOutsideChange(record, playing));
        }
        catch (error) {
            if (generation !== operation) {
                return view;
            }
            haltLeaving();
            throw toPlayerError(error, record.id);
        }
        if (!started || generation !== operation) {
            return view;
        }
        transition(record, 'start');
        record.position = position;
        beginProgress(record);
        if (fadeIn > 0) {
            fadeInWhenAudible(record, fadeIn, generation, true);
        }
        else {
            startLeaving();
        }
        if (!record.hasStarted) {
            record.hasStarted = true;
            safely(() => { var _a, _b; return (_b = (_a = record.callbacks).onStarted) === null || _b === void 0 ? void 0 : _b.call(_a, playTimeOffset !== null && playTimeOffset !== void 0 ? playTimeOffset : 0); });
        }
        else if (isResume) {
            safely(() => { var _a, _b; return (_b = (_a = record.callbacks).onResumed) === null || _b === void 0 ? void 0 : _b.call(_a, position); });
        }
        return view;
    }
    // the sound that a pause() or a stop() fades out: the page getting hidden leaves it
    let silencing = null;
    // fades the current sound out, false when a newer action took over meanwhile
    const fadeToSilence = async (record, fade) => {
        supersede();
        const generation = operation;
        silencing = { record, generation };
        try {
            const recordFade = await fadeOf(record);
            if (generation !== operation) {
                return false;
            }
            const reached = await recordFade.to(0, fade);
            return reached && generation === operation;
        }
        finally {
            // (also when a newer action took over, unless it is a newer pause or stop)
            if ((silencing === null || silencing === void 0 ? void 0 : silencing.generation) === generation) {
                silencing = null;
            }
        }
    };
    async function pause(fadeOptions = {}) {
        var _a;
        ensureConnected();
        const fade = assertFade((_a = fadeOptions.fade) !== null && _a !== void 0 ? _a : 0) || declick;
        const record = currentRecord();
        if (record === null) {
            return null;
        }
        // the sounds that leave (while the new one loads, or fading out) go silent too
        if (fade > 0) {
            for (const leavingRecord of leaving.keys()) {
                fadeOut(leavingRecord, fade);
            }
        }
        else {
            haltLeaving();
        }
        if (fade > 0 && isSounding(record) && !await fadeToSilence(record, fade)) {
            return viewOf(record);
        }
        supersede();
        if (isSounding(record)) {
            pauseRecord(record);
        }
        else {
            // cancels a start that is still pending
            mode.pause(record);
        }
        return viewOf(record);
    }
    // the declick of a stop(): the sound fades out, then it stops whatever came meanwhile
    const declickAndStop = async (record) => {
        supersede();
        const generation = operation;
        silencing = { record, generation };
        try {
            await (await fadeOf(record)).to(0, declick);
        }
        finally {
            if ((silencing === null || silencing === void 0 ? void 0 : silencing.generation) === generation) {
                silencing = null;
            }
        }
        // (not supersede(): a play() that waits for this stop goes on)
        operation += 1;
        stopRecord(record);
        haltLeaving();
    };
    async function stop(fadeOptions = {}) {
        var _a;
        ensureConnected();
        const ownFade = assertFade((_a = fadeOptions.fade) !== null && _a !== void 0 ? _a : 0);
        const fade = ownFade || declick;
        const record = currentRecord();
        if (record === null) {
            return null;
        }
        const sounding = isSounding(record);
        if (fade > 0) {
            // the sounds that leave go within the same time, also while the new one still loads
            for (const leavingRecord of leaving.keys()) {
                fadeOut(leavingRecord, fade);
            }
            if (sounding && ownFade === 0) {
                const entry = { done: declickAndStop(record), replayed: false };
                stopping = entry;
                try {
                    await entry.done;
                }
                finally {
                    if (stopping === entry) {
                        stopping = null;
                    }
                }
                if (!entry.replayed) {
                    await context.freezeWhenIdle();
                }
                return viewOf(record);
            }
            if (sounding && !await fadeToSilence(record, fade)) {
                return viewOf(record);
            }
        }
        supersede();
        stopRecord(record);
        // (without a fade, or once the current sound faded out: the sounds that leave too)
        if (fade === 0 || sounding) {
            haltLeaving();
        }
        await context.freezeWhenIdle();
        return viewOf(record);
    }
    // ---- queue
    function addSoundsToQueue(soundsOptions) {
        ensureConnected();
        const previous = currentRecord();
        let updated = queue;
        const added = [];
        // a batch added at the start keeps its order: each one goes after the previous one
        let lastAtStart = null;
        for (const { soundAttributes, whereInQueue } of soundsOptions) {
            const record = createSoundRecord(soundAttributes, generateId);
            const position = whereInQueue !== null && whereInQueue !== void 0 ? whereInQueue : WHERE_IN_QUEUE_AT_END;
            const where = position === WHERE_IN_QUEUE_AT_START && lastAtStart !== null ? { afterSoundId: lastAtStart } : position;
            updated = addToQueue(updated, [record], where);
            if (position === WHERE_IN_QUEUE_AT_START) {
                lastAtStart = record.id;
            }
            added.push(record);
        }
        for (const record of added) {
            const view = createSoundView(record, {
                getCurrentTime: () => getCurrentTime(record),
                setLoop: (loop) => {
                    record.loop = loop;
                    mode.applySettings(record);
                },
                setGain: (gain) => {
                    if (!Number.isFinite(gain) || gain < 0) {
                        throw new PlayerError('invalid_argument', `the gain must be a number from 0, got ${String(gain)}`, { soundId: record.id });
                    }
                    record.gain = gain;
                    mode.applySettings(record);
                },
            });
            views.set(record, view);
            records.set(view, record);
        }
        queue = updated;
        emitQueueChange();
        emitCurrentSoundChange(currentRecord(), previous);
        return added.map(viewOf);
    }
    async function resetQueue() {
        ensureConnected();
        const previous = currentRecord();
        // without stopOnReset a sound that plays keeps playing, as the only sound of the queue
        const keep = !settings.stopOnReset && previous !== null && (previous.state === SOUND_STATE_PLAYING || previous.state === SOUND_STATE_SEEKING) ? previous : null;
        const removed = queue.items.filter((record) => record !== keep);
        // the new queue right away: sounds added after this call belong to it
        queue = keep === null ? createQueue() : { items: [keep], currentIndex: 0 };
        if (keep === null) {
            // the current sound left the queue: a play() of it that is still pending, or that waits
            // for the page to show again, doesn't start
            supersede();
            held = null;
        }
        if (settings.stopOnReset && previous !== null) {
            stopRecord(previous);
        }
        for (const record of removed) {
            haltRecord(record);
            mode.release(record);
            forgetFade(record);
            const view = viewOf(record);
            views.delete(record);
            records.delete(view);
        }
        emitQueueChange();
        emitCurrentSoundChange(currentRecord(), previous);
        if (settings.stopOnReset && previous !== null) {
            await context.freezeWhenIdle();
        }
    }
    async function loadSound(sound, afterLoadingAction) {
        var _a;
        ensureConnected();
        const record = findRecord(sound);
        // (a sound of the queue: the queue has a current sound)
        const current = currentRecord();
        if (record !== current) {
            secondElement = true;
        }
        // the current sound and the ones that leave but play on until it starts stay
        const keep = [...leaving].filter(([, entry]) => !entry.started).map(([item]) => item);
        const wasHidden = pageHidden;
        const evicted = mode.isLoaded(record) ? null : mode.evicts(record, [current, ...keep]);
        if (evicted !== null) {
            // the audio elements are taken: loading this sound takes one from another sound
            if (evicted === current) {
                supersede();
                // the current sound goes: the ones it was going to replace go too
                haltLeaving();
            }
            // a sound that leaves goes without callbacks, like at the end of its fade
            if (leaving.has(evicted)) {
                haltRecord(evicted);
            }
            else {
                stopRecord(evicted);
            }
        }
        try {
            await loadIfNeeded(record);
        }
        catch (error) {
            // a newer action took over
            if (isAbortError(error)) {
                return viewOf(record);
            }
            throw error;
        }
        if (afterLoadingAction === AFTER_LOADING_PLAY && pageHidden && !wasHidden) {
            // the page got hidden meanwhile
            held = { whichSound: record.id };
        }
        else if (afterLoadingAction === AFTER_LOADING_PLAY) {
            await play({ whichSound: record.id });
        }
        else if (afterLoadingAction === AFTER_LOADING_SEEK) {
            const position = ((_a = record.duration) !== null && _a !== void 0 ? _a : 0) * record.seekPercentage / 100;
            if (record === currentRecord()) {
                await seekRecord(record, position);
            }
            else {
                record.position = position;
            }
        }
        return viewOf(record);
    }
    // what the app does while the page is hidden wins over the automatic resume
    const byApp = (action) => (...args) => {
        held = null;
        return action(...args);
    };
    // ---- the channel's volume
    const applyGain = () => channelGraph.setGain(muted ? 0 : volumeToGain(volume));
    const emitVolumeChange = () => {
        const callback = settings.onVolumeChange;
        if (callback !== undefined) {
            safely(() => callback(volume, muted));
        }
    };
    const setMuted = async (mutedNow) => {
        ensureConnected();
        if (muted !== mutedNow) {
            muted = mutedNow;
            await applyGain();
            emitVolumeChange();
        }
    };
    const channel = {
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
            var _a;
            ensureConnected();
            if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
                throw new PlayerError('invalid_argument', `the position must be a percentage from 0 to 100, got ${String(percent)}`);
            }
            const record = currentRecord();
            if (record === null) {
                return;
            }
            if (record.duration === null) {
                // the duration comes with the loaded sound
                try {
                    await loadIfNeeded(record);
                }
                catch (error) {
                    // a newer action took over
                    if (isAbortError(error)) {
                        return;
                    }
                    throw error;
                }
            }
            await seekRecord(record, ((_a = record.duration) !== null && _a !== void 0 ? _a : 0) * percent / 100);
        },
        setPositionInSeconds: async (seconds) => {
            ensureConnected();
            if (!Number.isFinite(seconds) || seconds < 0) {
                throw new PlayerError('invalid_argument', `the position must be a number of seconds from 0, got ${String(seconds)}`);
            }
            const record = currentRecord();
            if (record !== null) {
                await seekRecord(record, seconds);
            }
        },
        loadSound,
        addSoundToQueue: (soundOptions) => addSoundsToQueue([soundOptions])[0],
        addSoundsToQueue,
        resetQueue,
        getQueue: () => Object.freeze(queue.items.map(viewOf)),
        getCurrentSound: () => {
            const record = currentRecord();
            return record === null ? null : viewOf(record);
        },
        setLoopQueue: (loopQueue) => {
            ensureConnected();
            settings.loopQueue = loopQueue;
        },
        getLoopQueue: () => settings.loopQueue,
        setFade: (fade) => {
            ensureConnected();
            settings.fade = assertFade(fade);
            if (fade > 0) {
                secondElement = true;
            }
        },
        getFade: () => settings.fade,
        setVolume: async (newVolume) => {
            ensureConnected();
            assertVolume(newVolume);
            volume = newVolume;
            // while muted the gain stays at 0, unMute() applies the new volume
            if (!muted) {
                await applyGain();
            }
            emitVolumeChange();
            return volume;
        },
        getVolume: () => volume,
        mute: () => setMuted(true),
        unMute: () => setMuted(false),
        isMuted: () => muted,
        isPlaying,
    };
    return {
        channel,
        usesWebAudio: !isAudioMode,
        isPlaying,
        hide: () => {
            pageHidden = true;
            haltLeaving();
            if (starting !== null) {
                // a play() that loads or starts its sound: it goes on when the page shows again
                held = starting.options;
                if (stopping !== null) {
                    // (it waits for the declick of a stop(): that one goes on)
                    starting = null;
                    return;
                }
            }
            else {
                const current = currentRecord();
                // (pause({ fade }) or stop({ fade }) of the app is on its way)
                if (current === null || !isSounding(current) || current === (silencing === null || silencing === void 0 ? void 0 : silencing.record)) {
                    return;
                }
                held = {};
            }
            pause().catch(reportError);
        },
        show: () => {
            pageHidden = false;
            const waiting = held;
            if (waiting !== null) {
                held = null;
                play(waiting).catch(reportError);
            }
        },
        unlock: () => {
            var _a;
            (_a = mode.unlock) === null || _a === void 0 ? void 0 : _a.call(mode, secondElement);
        },
        stop: async (fadeOptions) => {
            await channel.stop(fadeOptions);
        },
        dispose: () => {
            removed = true;
            supersede();
            endProgress();
            for (const record of fades.keys()) {
                forgetFade(record);
            }
            for (const record of queue.items) {
                haltRecord(record);
            }
            mode.dispose();
            channelGraph.dispose();
        },
    };
}

// a PlayerError of a loader gets the id of the sound it loaded
function withSoundId(error, soundId) {
    if (error instanceof PlayerError && error.soundId === null) {
        return new PlayerError(error.code, error.message, { soundId, cause: error.cause });
    }
    return error;
}
// decodeAudioData returns a promise only since Safari 14.1 (iOS 14.5), the browsers with only
// webkitAudioContext (environment.ts) need its callbacks; newer ones may also settle the promise
function decode(context, data) {
    return new Promise((resolve, reject) => {
        const returned = context.decodeAudioData(data, resolve, reject);
        returned === null || returned === void 0 ? void 0 : returned.then(resolve, reject);
    });
}

// AbortSignal.reason only exists since 2022 (Safari 15.4, Chrome 98), older
// browsers get an AbortError created here
function abortReason(signal) {
    var _a;
    return (_a = signal.reason) !== null && _a !== void 0 ? _a : new DOMException('The operation was aborted.', 'AbortError');
}
function throwIfAborted(signal) {
    if (signal.aborted) {
        throw abortReason(signal);
    }
}

const assertPlayGain = (gain) => {
    if (!Number.isFinite(gain) || gain < 0 || gain > 1) {
        throw new PlayerError('invalid_argument', `the gain of a play is a number from 0 to 1, got ${String(gain)}`);
    }
    return gain;
};
const assertSoundGain = (gain, soundId) => {
    if (!Number.isFinite(gain) || gain < 0) {
        throw new PlayerError('invalid_argument', `the gain must be a number from 0, got ${String(gain)}`, { soundId });
    }
    return gain;
};
// sounds that overlap: every play is a new AudioBufferSourceNode from the sound's decoded buffer.
// A sounds channel never suspends the audio context (effects have to start at once)
function createSoundsChannel(context, settings, load) {
    const { environment, graph, silentMode, reportError, safely } = context;
    const channelGraph = createChannelGraph(graph, { gain: volumeToGain(settings.volume), volumeTransitionTime: settings.volumeTransitionTime });
    const sounds = [];
    const generateId = createIdGenerator();
    let volume = settings.volume;
    let muted = false;
    let removed = false;
    let pausedByVisibility = false;
    const ensureConnected = () => {
        context.ensureConnected();
        if (removed) {
            throw new PlayerError('disconnected', `the channel ${settings.name} was removed`);
        }
    };
    const find = (sound) => {
        const entry = sounds.find((item) => typeof sound === 'object' ? item.view === sound : item.id === sound);
        if (entry === undefined) {
            throw new PlayerError('invalid_argument', `this sound is not in the channel ${settings.name}`);
        }
        return entry;
    };
    // (flatMap is ES2019)
    const allPlays = () => sounds.reduce((plays, entry) => plays.concat(entry.plays), []);
    const isPlaying = () => allPlays().some((play) => play.state === 'playing' || play.state === 'pending');
    // ---- loading
    const decodeEntry = async (entry, signal) => {
        let data = entry.arrayBuffer;
        if (data === null) {
            const chosen = chooseSource(entry.sources, settings.soundsBaseUrl, environment.canPlayType, entry.id);
            try {
                data = await load(chosen.url, signal, () => { });
            }
            catch (error) {
                throw withSoundId(error, entry.id);
            }
        }
        const audioContext = await graph.getContext();
        let audioBuffer;
        try {
            // decoding detaches the array buffer, decode a copy to keep it
            audioBuffer = await decode(audioContext, data.slice(0));
        }
        catch (error) {
            throw new PlayerError('decode_failed', `sound "${String(entry.id)}" could not be decoded`, { soundId: entry.id, cause: error });
        }
        // removeSound() or the end of the channel came in meanwhile
        throwIfAborted(signal);
        entry.audioBuffer = audioBuffer;
        entry.arrayBuffer = null;
    };
    // one load per sound at a time; a failed one doesn't stay: the next load tries again
    const loadEntry = (entry) => {
        if (entry.audioBuffer !== null) {
            return Promise.resolve();
        }
        if (entry.loading === null) {
            const controller = new AbortController();
            entry.controller = controller;
            const loading = decodeEntry(entry, controller.signal).finally(() => {
                if (entry.loading === loading) {
                    entry.loading = null;
                    entry.controller = null;
                }
            });
            entry.loading = loading;
        }
        return entry.loading;
    };
    // ---- plays
    // the play is over: its nodes go, onEnded when it reached its end by itself
    const endPlay = (play, reachedEnd) => {
        var _a, _b;
        if (play.state === 'ended') {
            return;
        }
        play.state = 'ended';
        (_a = play.fade) === null || _a === void 0 ? void 0 : _a.cancel();
        const source = play.source;
        if (source !== null) {
            play.source = null;
            source.onended = null;
            source.stop();
        }
        (_b = play.node) === null || _b === void 0 ? void 0 : _b.disconnect();
        play.node = null;
        const entry = play.sound;
        entry.plays.splice(entry.plays.indexOf(play), 1);
        if (reachedEnd && play.onEnded !== undefined) {
            safely(play.onEnded);
        }
        if (entry.once && entry.plays.length === 0) {
            removeEntry(entry);
        }
        context.pauseSilentModeWhenIdle();
    };
    const startSource = async (play) => {
        var _a;
        // (a play that ended meanwhile, with its channel: no more nodes, no new context)
        if (play.state !== 'pending') {
            return;
        }
        const entry = play.sound;
        const output = await channelGraph.getSoundOutput(entry);
        if (entry.output !== output) {
            output.gain.value = entry.gain;
            entry.output = output;
        }
        // stopped while the output got made (a pending play has its buffer: removeSound() ends it)
        if (play.state !== 'pending') {
            return;
        }
        const audioBuffer = entry.audioBuffer;
        const audioContext = output.context;
        if (play.node === null) {
            const node = audioContext.createGain();
            node.gain.value = play.fadeIn > 0 ? 0 : play.gain;
            node.connect(output);
            play.node = node;
            play.fade = createFade(node.gain, () => audioContext.currentTime, environment);
        }
        const source = audioContext.createBufferSource();
        source.buffer = audioBuffer;
        source.loop = play.loop;
        source.connect(play.node);
        source.onended = () => {
            if (play.source === source) {
                play.source = null;
                endPlay(play, true);
            }
        };
        const offset = play.loop ? play.offset % audioBuffer.duration : Math.min(play.offset, audioBuffer.duration);
        source.start(0, offset);
        play.source = source;
        play.offset = offset;
        play.startedAt = audioContext.currentTime;
        play.state = 'playing';
        if (play.fadeIn > 0) {
            void ((_a = play.fade) === null || _a === void 0 ? void 0 : _a.to(play.gain, play.fadeIn, false));
            play.fadeIn = 0;
        }
    };
    // loads, waits for the context, starts: a play the browser doesn't allow yet ends, unless it
    // loops (it starts once audio runs: the next play() or unlock in a user interaction)
    const start = async (play, resuming) => {
        try {
            await loadEntry(play.sound);
        }
        catch (error) {
            if (play.state !== 'ended') {
                endPlay(play, false);
                if (!isAbortError(error)) {
                    reportError(toPlayerError(error, play.sound.id));
                }
            }
            return;
        }
        try {
            await resuming;
        }
        catch (_a) {
            if (!play.loop) {
                endPlay(play, false);
                return;
            }
            await graph.whenRunning();
        }
        await startSource(play);
    };
    const stopPlay = (play, fade) => {
        if (fade > 0 && play.state === 'playing' && play.fade !== null) {
            play.fade.to(0, fade, false).then((reached) => {
                if (reached) {
                    endPlay(play, false);
                }
            }).catch(reportError);
            return;
        }
        endPlay(play, false);
    };
    // every play that plays keeps its position, one that still loads waits; true if there was one
    const pauseAll = () => {
        let paused = false;
        for (const play of allPlays()) {
            if (play.state === 'pending') {
                play.state = 'paused';
                paused = true;
            }
            else if (play.state === 'playing' && play.source !== null) {
                const source = play.source;
                play.offset += source.context.currentTime - play.startedAt;
                play.source = null;
                source.onended = null;
                source.stop();
                play.state = 'paused';
                paused = true;
            }
        }
        if (paused) {
            context.pauseSilentModeWhenIdle();
        }
        return paused;
    };
    const resumeAll = () => {
        const paused = allPlays().filter((play) => play.state === 'paused');
        if (paused.length > 0) {
            const resuming = graph.resume();
            resuming.catch(() => { });
            silentMode.play(true);
            for (const play of paused) {
                play.state = 'pending';
                start(play, resuming).catch(reportError);
            }
        }
    };
    function play(sound, options = {}) {
        var _a, _b, _c, _d;
        ensureConnected();
        const entry = find(sound);
        const gain = assertPlayGain((_a = options.gain) !== null && _a !== void 0 ? _a : 1);
        const fadeIn = assertFade((_b = options.fade) !== null && _b !== void 0 ? _b : 0);
        const offset = (_c = options.offset) !== null && _c !== void 0 ? _c : 0;
        if (!Number.isFinite(offset) || offset < 0) {
            throw new PlayerError('invalid_argument', `the offset is a number of seconds from 0, got ${String(offset)}`, { soundId: entry.id });
        }
        // during the user interaction that called play(): the audio context (Safari), the silent
        // element of older iOS versions, the audio elements of every channel (a new play doesn't
        // cancel the resume of the plays a hidden page paused: they don't conflict)
        context.unlockChannels();
        const resuming = graph.resume();
        resuming.catch(() => { });
        silentMode.play(true);
        const entryPlay = {
            sound: entry,
            gain,
            loop: (_d = options.loop) !== null && _d !== void 0 ? _d : entry.loop,
            fadeIn,
            offset,
            startedAt: 0,
            state: 'pending',
            source: null,
            node: null,
            fade: null,
            onEnded: options.onEnded,
            handle: {
                get sound() { return entry.view; },
                get ended() { return entryPlay.state === 'ended'; },
                stop: (fadeOptions) => {
                    var _a;
                    stopPlay(entryPlay, assertFade((_a = fadeOptions === null || fadeOptions === void 0 ? void 0 : fadeOptions.fade) !== null && _a !== void 0 ? _a : 0));
                },
                setGain: (newGain, fadeOptions) => {
                    var _a, _b;
                    entryPlay.gain = assertPlayGain(newGain);
                    const fade = assertFade((_a = fadeOptions === null || fadeOptions === void 0 ? void 0 : fadeOptions.fade) !== null && _a !== void 0 ? _a : 0);
                    void ((_b = entryPlay.fade) === null || _b === void 0 ? void 0 : _b.to(newGain, fade, false));
                },
            },
        };
        entry.plays.push(entryPlay);
        // the limit of the sound: the oldest play stops
        if (entry.maxPlays !== null && entry.plays.length > entry.maxPlays) {
            endPlay(entry.plays[0], false);
        }
        start(entryPlay, resuming).catch(reportError);
        return entryPlay.handle;
    }
    // ---- sounds
    function addSound(attributes) {
        var _a, _b, _c, _d, _e, _f;
        ensureConnected();
        const id = (_a = attributes.id) !== null && _a !== void 0 ? _a : generateId();
        if (sounds.some((item) => item.id === id)) {
            throw new PlayerError('invalid_argument', `the channel ${settings.name} already has a sound "${String(id)}"`, { soundId: id });
        }
        const maxPlays = (_b = attributes.maxPlays) !== null && _b !== void 0 ? _b : null;
        if (maxPlays !== null && (!Number.isInteger(maxPlays) || maxPlays < 1)) {
            throw new PlayerError('invalid_argument', `maxPlays is a whole number from 1, got ${String(maxPlays)}`, { soundId: id });
        }
        const source = attributes.source;
        const entry = {
            id,
            sources: source === undefined ? [] : Array.isArray(source) ? [...source] : [source],
            arrayBuffer: (_c = attributes.arrayBuffer) !== null && _c !== void 0 ? _c : null,
            audioBuffer: (_d = attributes.audioBuffer) !== null && _d !== void 0 ? _d : null,
            gain: assertSoundGain((_e = attributes.gain) !== null && _e !== void 0 ? _e : 1, id),
            loop: (_f = attributes.loop) !== null && _f !== void 0 ? _f : false,
            maxPlays,
            once: false,
            loading: null,
            controller: null,
            output: null,
            plays: [],
            view: null,
        };
        entry.view = Object.freeze({
            get id() { return entry.id; },
            get gain() { return entry.gain; },
            get loop() { return entry.loop; },
            get maxPlays() { return entry.maxPlays; },
            get duration() { var _a, _b; return (_b = (_a = entry.audioBuffer) === null || _a === void 0 ? void 0 : _a.duration) !== null && _b !== void 0 ? _b : null; },
            get audioBuffer() { return entry.audioBuffer; },
            get isLoaded() { return entry.audioBuffer !== null; },
            get playing() { return entry.plays.length; },
            setGain: (gain) => {
                entry.gain = assertSoundGain(gain, entry.id);
                if (entry.output !== null) {
                    entry.output.gain.value = gain;
                }
            },
        });
        sounds.push(entry);
        return entry.view;
    }
    function removeEntry(entry) {
        var _a;
        const index = sounds.indexOf(entry);
        if (index === -1) {
            return;
        }
        sounds.splice(index, 1);
        (_a = entry.controller) === null || _a === void 0 ? void 0 : _a.abort();
        for (const play of [...entry.plays]) {
            endPlay(play, false);
        }
        channelGraph.releaseSoundOutput(entry);
        entry.output = null;
        entry.audioBuffer = null;
        entry.arrayBuffer = null;
    }
    // ---- the channel's volume
    const applyGain = () => channelGraph.setGain(muted ? 0 : volumeToGain(volume));
    const emitVolumeChange = () => {
        const callback = settings.onVolumeChange;
        if (callback !== undefined) {
            safely(() => callback(volume, muted));
        }
    };
    const setMuted = async (mutedNow) => {
        ensureConnected();
        if (muted !== mutedNow) {
            muted = mutedNow;
            await applyGain();
            emitVolumeChange();
        }
    };
    const stopAll = (fadeOptions) => {
        var _a;
        ensureConnected();
        const fade = assertFade((_a = fadeOptions === null || fadeOptions === void 0 ? void 0 : fadeOptions.fade) !== null && _a !== void 0 ? _a : 0);
        pausedByVisibility = false;
        for (const entryPlay of allPlays()) {
            stopPlay(entryPlay, fade);
        }
    };
    const channel = {
        name: settings.name,
        kind: CHANNEL_KIND_SOUNDS,
        addSound,
        getSound: (id) => { var _a, _b; return (_b = (_a = sounds.find((item) => item.id === id)) === null || _a === void 0 ? void 0 : _a.view) !== null && _b !== void 0 ? _b : null; },
        getSounds: () => Object.freeze(sounds.map((entry) => entry.view)),
        loadSound: async (sound) => {
            ensureConnected();
            const entry = find(sound);
            try {
                await loadEntry(entry);
            }
            catch (error) {
                // removeSound() came in
                if (isAbortError(error)) {
                    return entry.view;
                }
                throw toPlayerError(error, entry.id);
            }
            return entry.view;
        },
        removeSound: (sound) => {
            ensureConnected();
            removeEntry(find(sound));
        },
        play,
        playOnce: (attributes, options) => {
            const view = addSound(attributes);
            const entry = find(view);
            entry.once = true;
            try {
                return play(view, options);
            }
            catch (error) {
                removeEntry(entry);
                throw error;
            }
        },
        stopSound: (sound, fadeOptions) => {
            var _a;
            ensureConnected();
            const entry = find(sound);
            const fade = assertFade((_a = fadeOptions === null || fadeOptions === void 0 ? void 0 : fadeOptions.fade) !== null && _a !== void 0 ? _a : 0);
            for (const entryPlay of [...entry.plays]) {
                stopPlay(entryPlay, fade);
            }
        },
        stop: stopAll,
        pause: () => {
            ensureConnected();
            pausedByVisibility = false;
            pauseAll();
        },
        resume: () => {
            ensureConnected();
            pausedByVisibility = false;
            resumeAll();
        },
        setVolume: async (newVolume) => {
            ensureConnected();
            assertVolume(newVolume);
            volume = newVolume;
            // while muted the gain stays at 0, unMute() applies the new volume
            if (!muted) {
                await applyGain();
            }
            emitVolumeChange();
            return volume;
        },
        getVolume: () => volume,
        mute: () => setMuted(true),
        unMute: () => setMuted(false),
        isMuted: () => muted,
        isPlaying,
    };
    return {
        channel,
        usesWebAudio: true,
        isPlaying,
        hide: () => {
            pausedByVisibility = pauseAll();
        },
        show: () => {
            if (pausedByVisibility) {
                pausedByVisibility = false;
                resumeAll();
            }
        },
        unlock: () => { },
        stop: async (fadeOptions) => {
            stopAll(fadeOptions);
        },
        dispose: () => {
            removed = true;
            for (const entry of [...sounds]) {
                removeEntry(entry);
            }
            channelGraph.dispose();
        },
    };
}

// the standard Page Visibility API only, the prefixed versions are gone (0.004% usage share)
// returns a function that removes the listener
function watchVisibility(document, onHidden, onVisible) {
    const listener = () => {
        if (document.hidden) {
            onHidden();
        }
        else {
            onVisible();
        }
    };
    document.addEventListener('visibilitychange', listener);
    return () => document.removeEventListener('visibilitychange', listener);
}

// two elements: a crossfade plays one sound in each
const SLOTS = 2;
// DOMException is not an Error subclass in older browsers, compare names
function hasName(error, name) {
    return typeof error === 'object' && error !== null && error.name === name;
}
// PLAYER_MODE_AUDIO: streams through audio elements, each wrapped in a MediaElementAudioSourceNode.
// On iOS an element has to be unlocked during a user interaction, then it gets reused: the mode
// keeps two (a crossfade plays both), both get warmed in the same user interaction
// ms: how often whenAudible() looks at an element's currentTime, and for how long at most
const AUDIBLE_CHECK_TIME = 5;
const AUDIBLE_TIMEOUT = 300;
function createAudioElementMode(graph, environment, options) {
    const slots = Array.from({ length: SLOTS }, () => ({ element: null, sourceNode: null, holder: null, loadedSound: null, playingSound: null, connectedGain: null, generation: 0, stopProgressWatch: null, lastUsed: 0, warmed: false, pausedAt: null }));
    const gains = new Map();
    let uses = 0;
    // the slot evicts() chose for a sound: its load takes it
    let reserved = null;
    const elementOf = (slot) => {
        if (slot.element === null) {
            const element = environment.createAudioElement();
            element.controls = false;
            element.autoplay = false;
            element.preload = 'auto';
            // has to be set before the source, else Chrome passes silence to the audio graph (CORS)
            element.crossOrigin = options.crossOrigin;
            if (slot === slots[0] && options.elementId !== null) {
                element.id = options.elementId;
            }
            if (options.addAudioElementsToDom) {
                environment.document.body.appendChild(element);
            }
            slot.element = element;
        }
        return slot.element;
    };
    const slotOf = (sound) => slots.find((slot) => slot.holder === sound);
    // the slot a sound that has none gets: the one of a sound the channel doesn't keep and that
    // doesn't play (a playlist stays in one element, like with one element: the second one only
    // plays in a crossfade or holds a preload), else a free one, else the one of a sound the
    // channel doesn't keep, else the one that doesn't play, else the one that started longest ago
    const slotFor = (keep) => {
        var _a, _b, _c;
        const byAge = [...slots].sort((a, b) => a.lastUsed - b.lastUsed);
        const candidates = byAge.filter((slot) => slot.holder !== null && !keep.includes(slot.holder));
        const choices = candidates.length > 0 ? candidates : byAge;
        return (_c = (_b = (_a = candidates.find((slot) => slot.playingSound === null)) !== null && _a !== void 0 ? _a : byAge.find((slot) => slot.holder === null)) !== null && _b !== void 0 ? _b : choices.find((slot) => slot.playingSound === null)) !== null && _c !== void 0 ? _c : choices[0];
    };
    // only the connection to this sound, the source node belongs to the slot
    const disconnectSource = (slot) => {
        if (slot.sourceNode !== null && slot.connectedGain !== null) {
            slot.sourceNode.disconnect(slot.connectedGain);
            slot.connectedGain = null;
        }
    };
    const stopProgressWatch = (slot) => {
        var _a;
        (_a = slot.stopProgressWatch) === null || _a === void 0 ? void 0 : _a.call(slot);
        slot.stopProgressWatch = null;
    };
    const getPosition = (sound) => {
        const slot = slotOf(sound);
        return (slot === null || slot === void 0 ? void 0 : slot.element) != null && slot.loadedSound === sound ? slot.element.currentTime : sound.position;
    };
    const halt = (sound) => {
        var _a;
        const slot = slotOf(sound);
        if (slot !== undefined) {
            slot.generation += 1;
            if (slot.loadedSound === sound) {
                (_a = slot.element) === null || _a === void 0 ? void 0 : _a.pause();
            }
            if (slot.playingSound === sound) {
                slot.playingSound = null;
            }
        }
    };
    const stop = (sound) => {
        halt(sound);
        const slot = slotOf(sound);
        if (slot !== undefined) {
            slot.pausedAt = null;
            if (slot.connectedGain !== null && slot.connectedGain === gains.get(sound)) {
                disconnectSource(slot);
            }
        }
    };
    // the slot lets its sound go
    const empty = (slot) => {
        stopProgressWatch(slot);
        if (slot.holder !== null) {
            slot.holder.audioElement = null;
        }
        slot.holder = null;
        slot.loadedSound = null;
        slot.pausedAt = null;
    };
    return {
        evicts: (sound, keep) => {
            if (slotOf(sound) !== undefined) {
                return null;
            }
            const slot = slotFor(keep);
            reserved = { sound, slot };
            return slot.holder;
        },
        isLoaded: (sound) => { var _a; return ((_a = slotOf(sound)) === null || _a === void 0 ? void 0 : _a.loadedSound) === sound; },
        load: (sound, signal, onProgress) => new Promise((resolve, reject) => {
            throwIfAborted(signal);
            const url = sound.url;
            if (url === null) {
                throw new PlayerError('no_supported_source', `sound "${String(sound.id)}" has no url`, { soundId: sound.id });
            }
            let slot = slotOf(sound);
            if (slot === undefined) {
                slot = (reserved === null || reserved === void 0 ? void 0 : reserved.sound) === sound ? reserved.slot : slotFor([]);
                // (the player stopped the sound it held)
                empty(slot);
                slot.holder = sound;
            }
            reserved = null;
            const loading = slot;
            uses += 1;
            loading.lastUsed = uses;
            const audioElement = elementOf(loading);
            sound.audioElement = audioElement;
            loading.loadedSound = null;
            stopProgressWatch(loading);
            const removeProgressListener = () => {
                audioElement.removeEventListener('progress', onProgressEvent);
            };
            loading.stopProgressWatch = removeProgressListener;
            const cleanup = () => {
                audioElement.removeEventListener('canplaythrough', onReady);
                audioElement.removeEventListener('error', onError);
                signal.removeEventListener('abort', onAbort);
            };
            function onReady() {
                cleanup();
                loading.loadedSound = sound;
                if (!sound.durationSetManually && Number.isFinite(audioElement.duration)) {
                    sound.duration = audioElement.duration;
                }
                resolve();
            }
            function onError() {
                cleanup();
                stopProgressWatch(loading);
                reject(new PlayerError('load_failed', `loading ${url} failed`, { soundId: sound.id, cause: audioElement.error }));
            }
            function onAbort() {
                cleanup();
                stopProgressWatch(loading);
                reject(abortReason(signal));
            }
            function onProgressEvent() {
                const duration = sound.durationSetManually ? sound.duration : audioElement.duration;
                const ranges = audioElement.buffered;
                if (ranges.length > 0 && Number.isFinite(duration)) {
                    const loaded = ranges.end(ranges.length - 1);
                    const percent = Math.round((loaded / duration) * 100);
                    sound.loadingProgress = percent;
                    onProgress(percent, duration, loaded);
                    if (percent >= 100) {
                        stopProgressWatch(loading);
                    }
                }
            }
            audioElement.addEventListener('canplaythrough', onReady);
            audioElement.addEventListener('error', onError);
            audioElement.addEventListener('progress', onProgressEvent);
            signal.addEventListener('abort', onAbort);
            audioElement.src = url;
            audioElement.load();
        }),
        start: async (sound, position, onEnded, onOutsideChange) => {
            const slot = slotOf(sound);
            // the player loads a sound before it starts it: one without a slot was released
            if (slot === undefined) {
                return false;
            }
            slot.generation += 1;
            const startGeneration = slot.generation;
            uses += 1;
            slot.lastUsed = uses;
            const context = await graph.getContext();
            const output = await graph.getSoundOutput(sound);
            // a pause, a stop, another start or dispose() came in meanwhile (no new element then)
            if (slot.generation !== startGeneration) {
                return false;
            }
            const audioElement = elementOf(slot);
            if (slot.sourceNode === null) {
                slot.sourceNode = context.createMediaElementSource(audioElement);
            }
            let gain = gains.get(sound);
            if (gain === undefined) {
                gain = context.createGain();
                gain.gain.value = sound.gain;
                gain.connect(output);
                gains.set(sound, gain);
            }
            if (slot.connectedGain !== gain) {
                disconnectSource(slot);
                slot.sourceNode.connect(gain);
                slot.connectedGain = gain;
            }
            audioElement.loop = sound.loop;
            audioElement.onended = () => {
                if (slot.playingSound === sound) {
                    slot.playingSound = null;
                    onEnded();
                }
            };
            // the events arrive late: a pause the mode made, or one before it started again,
            // finds no playing sound or an element that plays
            audioElement.onpause = () => {
                // (an element also pauses right before it ends)
                if (slot.playingSound === sound && audioElement.paused && !audioElement.ended) {
                    onOutsideChange === null || onOutsideChange === void 0 ? void 0 : onOutsideChange(false);
                }
            };
            audioElement.onplay = () => {
                // (only a sound that is paused has the position pause() left it at)
                if (slot.playingSound === null && slot.loadedSound === sound && slot.pausedAt !== null && !audioElement.paused) {
                    slot.playingSound = sound;
                    // a seek while it was paused
                    if (slot.pausedAt !== sound.position) {
                        audioElement.currentTime = sound.position;
                    }
                    slot.pausedAt = null;
                    onOutsideChange === null || onOutsideChange === void 0 ? void 0 : onOutsideChange(true);
                }
            };
            if (slot.pausedAt !== position) {
                audioElement.currentTime = position;
            }
            slot.pausedAt = null;
            slot.playingSound = sound;
            try {
                await audioElement.play();
            }
            catch (error) {
                if (slot.playingSound === sound) {
                    slot.playingSound = null;
                }
                // a pause, a stop or another load interrupted play()
                if (hasName(error, 'AbortError')) {
                    return false;
                }
                if (hasName(error, 'NotAllowedError')) {
                    throw new PlayerError('play_not_allowed', 'the browser keeps audio locked until a user interaction', { soundId: sound.id, cause: error });
                }
                throw new PlayerError('load_failed', `sound "${String(sound.id)}" could not be played`, { soundId: sound.id, cause: error });
            }
            slot.warmed = true;
            // Firefox can resolve play() although a pause() came in while it was pending
            return slot.generation === startGeneration;
        },
        // (the position once paused: the one the element stopped at)
        pause: (sound) => {
            halt(sound);
            const position = getPosition(sound);
            const slot = slotOf(sound);
            if (slot !== undefined && slot.loadedSound === sound) {
                slot.pausedAt = position;
            }
            return position;
        },
        seek: async (sound, position) => {
            const slot = slotOf(sound);
            if ((slot === null || slot === void 0 ? void 0 : slot.element) != null && slot.loadedSound === sound) {
                slot.element.currentTime = position;
                slot.pausedAt = null;
            }
        },
        // the element's currentTime moves once its samples flow (Firefox: about 50 ms after
        // play() resolved, its first samples reach the graph before that); in Chromium at once
        whenAudible: (sound) => new Promise((resolve) => {
            const slot = slotOf(sound);
            const element = slot === null || slot === void 0 ? void 0 : slot.element;
            if (slot === undefined || element == null || slot.playingSound !== sound) {
                resolve();
                return;
            }
            const from = element.currentTime;
            let checks = 0;
            const check = () => {
                if (element.currentTime !== from || slot.playingSound !== sound || checks >= AUDIBLE_TIMEOUT / AUDIBLE_CHECK_TIME) {
                    resolve();
                }
                else {
                    checks += 1;
                    environment.setTimeout(check, AUDIBLE_CHECK_TIME);
                }
            };
            check();
        }),
        stop,
        release: (sound) => {
            var _a;
            stop(sound);
            (_a = gains.get(sound)) === null || _a === void 0 ? void 0 : _a.disconnect();
            gains.delete(sound);
            graph.releaseSoundOutput(sound);
            const slot = slotOf(sound);
            if (slot !== undefined) {
                empty(slot);
            }
        },
        getPosition,
        applySettings: (sound) => {
            const slot = slotOf(sound);
            if ((slot === null || slot === void 0 ? void 0 : slot.element) != null && slot.loadedSound === sound) {
                slot.element.loop = sound.loop;
            }
            const gain = gains.get(sound);
            if (gain !== undefined) {
                gain.gain.value = sound.gain;
            }
        },
        // synchronous: called during the user interaction
        // the first element: an empty one gets a load() without a source, in a user interaction
        // that is enough for WebKit to let it load and play later (HTMLMediaElement::
        // prepareForLoad), and a Content-Security-Policy has nothing to refuse; the second one only
        // when the channel can need it, warmed: a data: URL of silence when it has no sound (a
        // Content-Security-Policy needs media-src data: for it)
        unlock: (both) => {
            for (const slot of both ? slots : slots.slice(0, 1)) {
                const element = elementOf(slot);
                if (slot === slots[0] && slot.holder === null) {
                    // (nothing tells whether it worked: the next unlock loads it again)
                    element.load();
                }
                else if (!slot.warmed) {
                    slot.warmed = true;
                    // an element without a sound plays a moment of silence
                    if (slot.holder === null) {
                        element.src = silentWavUrl();
                    }
                    // outside a user interaction the browser refuses it: the next unlock tries again
                    // (the AbortError of the pause() right after means it started)
                    element.play().catch((error) => {
                        if (hasName(error, 'NotAllowedError')) {
                            slot.warmed = false;
                        }
                    });
                    if (slot.playingSound === null) {
                        element.pause();
                    }
                }
            }
        },
        dispose: () => {
            var _a, _b, _c;
            for (const slot of slots) {
                slot.generation += 1;
                stopProgressWatch(slot);
                (_a = slot.element) === null || _a === void 0 ? void 0 : _a.pause();
                (_b = slot.element) === null || _b === void 0 ? void 0 : _b.remove();
                (_c = slot.sourceNode) === null || _c === void 0 ? void 0 : _c.disconnect();
                slot.element = null;
                slot.sourceNode = null;
                slot.holder = null;
                slot.loadedSound = null;
                slot.playingSound = null;
                slot.connectedGain = null;
            }
            for (const [sound, gain] of gains) {
                gain.disconnect();
                graph.releaseSoundOutput(sound);
            }
            gains.clear();
        },
    };
}

// PLAYER_MODE_AJAX (and fetch): the whole file gets loaded and decoded,
// it plays through an AudioBufferSourceNode
function createBufferMode(graph, load) {
    const handles = new Map();
    const handleOf = (sound) => {
        let handle = handles.get(sound);
        if (handle === undefined) {
            handle = { context: null, gain: null, source: null, startedAt: 0, offset: 0, loopDuration: 0, onEnded: null, generation: 0 };
            handles.set(sound, handle);
        }
        return handle;
    };
    const stopSource = (handle) => {
        const source = handle.source;
        if (source !== null) {
            // set to null first: the onended event of this node must not count as the end
            handle.source = null;
            source.stop();
            source.disconnect();
        }
    };
    const getPosition = (sound) => {
        const handle = handles.get(sound);
        if (handle === undefined || handle.source === null || handle.context === null) {
            return sound.position;
        }
        const position = handle.offset + (handle.context.currentTime - handle.startedAt);
        return sound.loop ? position % handle.loopDuration : position;
    };
    const start = async (sound, position, onEnded) => {
        const handle = handleOf(sound);
        handle.generation += 1;
        const generation = handle.generation;
        const context = await graph.getContext();
        const output = await graph.getSoundOutput(sound);
        if (handle.generation !== generation) {
            return false;
        }
        if (handle.gain === null) {
            handle.gain = context.createGain();
            handle.gain.gain.value = sound.gain;
            handle.gain.connect(output);
        }
        stopSource(handle);
        const audioBuffer = sound.audioBuffer;
        const source = context.createBufferSource();
        source.buffer = audioBuffer;
        source.loop = sound.loop;
        source.connect(handle.gain);
        source.onended = () => {
            if (handle.source === source) {
                handle.source = null;
                onEnded();
            }
        };
        handle.context = context;
        handle.source = source;
        handle.startedAt = context.currentTime;
        handle.offset = position;
        handle.loopDuration = audioBuffer.duration;
        handle.onEnded = onEnded;
        source.start(0, position);
        return true;
    };
    // a sound the mode never started has nothing to stop (no handle)
    const stop = (sound) => {
        const handle = handles.get(sound);
        if (handle !== undefined) {
            handle.generation += 1;
            stopSource(handle);
        }
    };
    const release = (sound) => {
        var _a, _b;
        stop(sound);
        (_b = (_a = handles.get(sound)) === null || _a === void 0 ? void 0 : _a.gain) === null || _b === void 0 ? void 0 : _b.disconnect();
        handles.delete(sound);
        graph.releaseSoundOutput(sound);
    };
    return {
        evicts: () => null,
        isLoaded: (sound) => sound.audioBuffer !== null,
        load: async (sound, signal, onProgress) => {
            if (sound.audioBuffer !== null) {
                return;
            }
            let arrayBuffer = sound.arrayBuffer;
            if (arrayBuffer === null) {
                if (sound.url === null) {
                    throw new PlayerError('no_supported_source', `sound "${String(sound.id)}" has no url and no buffer`, { soundId: sound.id });
                }
                try {
                    arrayBuffer = await load(sound.url, signal, onProgress);
                }
                catch (error) {
                    throw withSoundId(error, sound.id);
                }
                sound.arrayBuffer = arrayBuffer;
            }
            throwIfAborted(signal);
            const context = await graph.getContext();
            let audioBuffer;
            try {
                // decoding detaches the array buffer, decode a copy to keep it for later
                audioBuffer = await decode(context, arrayBuffer.slice(0));
            }
            catch (error) {
                throw new PlayerError('decode_failed', `sound "${String(sound.id)}" could not be decoded`, { soundId: sound.id, cause: error });
            }
            throwIfAborted(signal);
            sound.audioBuffer = audioBuffer;
            if (!sound.durationSetManually) {
                sound.duration = audioBuffer.duration;
            }
            sound.loadingProgress = 100;
        },
        start,
        pause: (sound) => {
            const position = getPosition(sound);
            stop(sound);
            return position;
        },
        seek: async (sound, position) => {
            const handle = handles.get(sound);
            // a new source node at the new position (they can't change their position)
            if (handle === null || handle === void 0 ? void 0 : handle.source) {
                // a playing source means a start set onEnded
                await start(sound, position, handle.onEnded);
            }
        },
        stop,
        release,
        getPosition,
        applySettings: (sound) => {
            const handle = handles.get(sound);
            if (handle === null || handle === void 0 ? void 0 : handle.source) {
                handle.source.loop = sound.loop;
            }
            if (handle === null || handle === void 0 ? void 0 : handle.gain) {
                handle.gain.gain.value = sound.gain;
            }
        },
        dispose: () => {
            for (const sound of [...handles.keys()]) {
                release(sound);
            }
        },
    };
}

// loads a whole file with XMLHttpRequest (PLAYER_MODE_AJAX)
function createXhrLoader(environment, crossOrigin) {
    return (url, signal, onProgress) => new Promise((resolve, reject) => {
        if (signal.aborted) {
            reject(abortReason(signal));
            return;
        }
        const request = new environment.XMLHttpRequest();
        const onAbort = () => {
            request.abort();
            reject(abortReason(signal));
        };
        signal.addEventListener('abort', onAbort, { once: true });
        const settle = () => signal.removeEventListener('abort', onAbort);
        // the load always ends at 100%: Firefox fires no progress events for fast loads
        let lastPercent = 0;
        request.open('GET', url, true);
        request.responseType = 'arraybuffer';
        request.withCredentials = crossOrigin === 'use-credentials';
        request.onload = () => {
            settle();
            // onload also fires for HTTP errors
            if (request.status >= 200 && request.status <= 299) {
                const response = request.response;
                if (lastPercent < 100) {
                    onProgress(100, response.byteLength, response.byteLength);
                }
                resolve(response);
            }
            else {
                reject(new PlayerError('load_failed', `loading ${url} failed: HTTP ${request.status}`));
            }
        };
        request.onerror = () => {
            settle();
            reject(new PlayerError('load_failed', `loading ${url} failed: network error`));
        };
        request.onprogress = (event) => {
            if (event.lengthComputable) {
                lastPercent = Math.round((event.loaded / event.total) * 100);
                onProgress(lastPercent, event.total, event.loaded);
            }
        };
        request.send();
    });
}

// loads a whole file with fetch (PLAYER_MODE_FETCH): the progress comes from reading the body
// stream and counting its bytes against Content-Length, without a body stream or a usable
// length the file arrives in one piece through arrayBuffer(), the progress only at the end
function createFetchLoader(environment, crossOrigin) {
    const credentials = crossOrigin === 'use-credentials' ? 'include' : 'same-origin';
    return async (url, signal, onProgress) => {
        throwIfAborted(signal);
        // an error while the signal is aborted is the abort, any other one a failed load
        const fail = (error, reason) => {
            throwIfAborted(signal);
            throw new PlayerError('load_failed', `loading ${url} failed: ${reason}`, { cause: error });
        };
        let response;
        try {
            response = await environment.fetch(url, { signal, credentials });
        }
        catch (error) {
            return fail(error, 'network error');
        }
        if (!response.ok) {
            throw new PlayerError('load_failed', `loading ${url} failed: HTTP ${response.status}`);
        }
        const total = Number(response.headers.get('Content-Length'));
        if (response.body === null || !(total > 0)) {
            let whole;
            try {
                whole = await response.arrayBuffer();
            }
            catch (error) {
                return fail(error, 'the connection broke');
            }
            onProgress(100, whole.byteLength, whole.byteLength);
            return whole;
        }
        // a loop over read(), not for await: Safari can't iterate streams
        const reader = response.body.getReader();
        // some browsers keep reading a body that already started when the request gets aborted
        const onAbort = () => {
            reader.cancel().catch(() => { });
        };
        signal.addEventListener('abort', onAbort);
        const chunks = [];
        let loaded = 0;
        try {
            for (;;) {
                const { done, value } = await reader.read();
                throwIfAborted(signal);
                if (done) {
                    break;
                }
                chunks.push(value);
                loaded += value.byteLength;
                // a compressed transfer counts more bytes than Content-Length
                onProgress(Math.min(100, Math.round((loaded / total) * 100)), total, loaded);
            }
        }
        catch (error) {
            if (signal.aborted) {
                throw abortReason(signal);
            }
            return fail(error, 'the connection broke');
        }
        finally {
            signal.removeEventListener('abort', onAbort);
        }
        const bytes = new Uint8Array(loaded);
        let offset = 0;
        for (const chunk of chunks) {
            bytes.set(chunk, offset);
            offset += chunk.byteLength;
        }
        return bytes.buffer;
    };
}

const DEFAULT_OPTIONS = {
    volume: 80,
    loopQueue: false,
    soundsBaseUrl: '',
    playingProgressIntervalTime: 200,
    playNextOnEnded: true,
    stopOnReset: true,
    fade: 0,
    declickTime: 0,
    visibilityWatch: false,
    visibilityHiddenAction: VISIBILITY_HIDDEN_ACTION_PAUSE,
    unlockAudioOnFirstUserInteraction: false,
    playInSilentMode: true,
    persistVolume: true,
    loadPlayerMode: PLAYER_MODE_AUDIO,
    addAudioElementsToDom: false,
    volumeTransitionTime: 100,
    crossOrigin: 'anonymous',
};
function playerOptionsOf(options) {
    const resolved = Object.assign({}, DEFAULT_OPTIONS);
    for (const key of Object.keys(DEFAULT_OPTIONS)) {
        if (options[key] !== undefined) {
            Object.assign(resolved, { [key]: options[key] });
        }
    }
    return resolved;
}
// ms: when the browser can't tell whether audio is allowed (see Environment.isAudioAllowed),
// a suspended audio context that didn't start in this time is locked by the browser
const RESUME_TIMEOUT = 1000;
function createPlayer(options = {}) {
    return createPlayerWithEnvironment(options, browserEnvironment());
}
// why a browser can't run a player in this mode, null when it can (createPlayer throws not_supported then)
function unsupported(environment, loadPlayerMode, hasOwnAudioContext) {
    if (!environment.support.audioContext && !hasOwnAudioContext) {
        return 'this browser has no Web Audio API (AudioContext)';
    }
    if (loadPlayerMode === PLAYER_MODE_AUDIO && !environment.support.audioElement) {
        return 'this browser has no audio element';
    }
    if (loadPlayerMode === PLAYER_MODE_FETCH && !environment.support.fetch) {
        return 'this browser has no fetch()';
    }
    return null;
}
// whether createPlayer() works in this browser (with your own audioContext it can work anyway)
function isSupported(loadPlayerMode = PLAYER_MODE_AUDIO) {
    // no browser: server side rendering
    if (typeof globalThis.document === 'undefined') {
        return false;
    }
    return isSupportedIn(browserEnvironment(), loadPlayerMode);
}
function isSupportedIn(environment, loadPlayerMode = PLAYER_MODE_AUDIO) {
    return unsupported(environment, loadPlayerMode, false) === null;
}
// the player mode of a channel
function modeFor(environment, loadPlayerMode, settings) {
    return (graph) => loadPlayerMode === PLAYER_MODE_AUDIO
        ? createAudioElementMode(graph, environment, settings)
        : createBufferMode(graph, loadPlayerMode === PLAYER_MODE_FETCH ? createFetchLoader(environment, settings.crossOrigin) : createXhrLoader(environment, settings.crossOrigin));
}
// createPlayer with another browser (tests) and, for tests, other player modes
function createPlayerWithEnvironment(userOptions, environment, createMode) {
    const options = playerOptionsOf(userOptions);
    assertVolume(options.volume);
    assertFade(options.fade);
    assertFade(options.declickTime, 'declickTime');
    const reason = unsupported(environment, options.loadPlayerMode, userOptions.audioContext !== undefined);
    if (reason !== null) {
        throw new PlayerError('not_supported', reason);
    }
    let volume = readInitialVolume(options.volume, options.persistVolume, environment.storage);
    let muted = false;
    const graph = createAudioGraph(environment, { audioContext: userOptions.audioContext, gain: volumeToGain(volume), volumeTransitionTime: options.volumeTransitionTime, resumeTimeout: RESUME_TIMEOUT });
    const silentMode = createSilentMode(environment, { playInSilentMode: options.playInSilentMode });
    let disconnected = false;
    let detachVisibility = null;
    let mutedByVisibility = false;
    // ---- what the channels share
    const ensureConnected = () => {
        if (disconnected) {
            throw new PlayerError('disconnected', 'the player is disconnected');
        }
    };
    const reportError = (error) => {
        const playerError = toPlayerError(error);
        if (userOptions.onError !== undefined) {
            userOptions.onError(playerError);
        }
        else {
            environment.reportError(playerError);
        }
    };
    // an exception in a callback of the app must not break the player
    const safely = (callback) => {
        try {
            callback();
        }
        catch (error) {
            environment.reportError(error);
        }
    };
    const channels = [];
    const anyPlaying = () => channels.some((channel) => channel.isPlaying());
    const context = {
        environment,
        graph,
        silentMode,
        reportError,
        safely,
        ensureConnected,
        isDisconnected: () => disconnected,
        pauseSilentModeWhenIdle: () => {
            if (!anyPlaying()) {
                silentMode.pause();
            }
        },
        freezeWhenIdle: async () => {
            if (!anyPlaying()) {
                await graph.freeze();
            }
        },
        unlockChannels: () => {
            for (const channel of channels) {
                channel.unlock();
            }
        },
    };
    const addChannel = (channelOptions) => {
        var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l;
        const loadPlayerMode = (_a = channelOptions.loadPlayerMode) !== null && _a !== void 0 ? _a : PLAYER_MODE_AUDIO;
        const channelMode = modeFor(environment, loadPlayerMode, {
                addAudioElementsToDom: (_b = channelOptions.addAudioElementsToDom) !== null && _b !== void 0 ? _b : false,
                crossOrigin: (_c = channelOptions.crossOrigin) !== null && _c !== void 0 ? _c : options.crossOrigin,
                // one element in the page has it (5.x had one element)
                elementId: channelOptions.name === DEFAULT_CHANNEL ? 'web-audio-api-player' : null,
            });
        const channel = createQueueChannel(context, {
            name: channelOptions.name,
            loadPlayerMode,
            volume: (_d = channelOptions.volume) !== null && _d !== void 0 ? _d : 100,
            loopQueue: (_e = channelOptions.loopQueue) !== null && _e !== void 0 ? _e : false,
            soundsBaseUrl: (_f = channelOptions.soundsBaseUrl) !== null && _f !== void 0 ? _f : options.soundsBaseUrl,
            playingProgressIntervalTime: (_g = channelOptions.playingProgressIntervalTime) !== null && _g !== void 0 ? _g : DEFAULT_OPTIONS.playingProgressIntervalTime,
            playNextOnEnded: (_h = channelOptions.playNextOnEnded) !== null && _h !== void 0 ? _h : true,
            stopOnReset: (_j = channelOptions.stopOnReset) !== null && _j !== void 0 ? _j : true,
            fade: (_k = channelOptions.fade) !== null && _k !== void 0 ? _k : 0,
            declickTime: (_l = channelOptions.declickTime) !== null && _l !== void 0 ? _l : options.declickTime,
            volumeTransitionTime: options.volumeTransitionTime,
            onVolumeChange: channelOptions.onVolumeChange,
            onCurrentSoundChange: channelOptions.onCurrentSoundChange,
            onQueueChange: channelOptions.onQueueChange,
        }, channelMode);
        channels.push(channel);
        return channel;
    };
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
    });
    const main = defaultChannel.channel;
    // the options every channel has
    const checkChannelOptions = (channelOptions) => {
        ensureConnected();
        const { name } = channelOptions;
        if (typeof name !== 'string' || name === '' || channels.some((channel) => channel.channel.name === name)) {
            throw new PlayerError('invalid_argument', `a channel needs a name that no other channel of the player has, got ${JSON.stringify(name)}`);
        }
        if (channelOptions.volume !== undefined) {
            assertVolume(channelOptions.volume);
        }
    };
    function addQueueChannel(channelOptions) {
        var _a;
        checkChannelOptions(channelOptions);
        if (channelOptions.fade !== undefined) {
            assertFade(channelOptions.fade);
        }
        if (channelOptions.declickTime !== undefined) {
            assertFade(channelOptions.declickTime, 'declickTime');
        }
        const reasonForChannel = unsupported(environment, (_a = channelOptions.loadPlayerMode) !== null && _a !== void 0 ? _a : PLAYER_MODE_AUDIO, true);
        if (reasonForChannel !== null) {
            throw new PlayerError('not_supported', reasonForChannel);
        }
        return addChannel(channelOptions).channel;
    }
    function addSoundsChannel(channelOptions) {
        var _a, _b, _c, _d;
        checkChannelOptions(channelOptions);
        const loadPlayerMode = (_a = channelOptions.loadPlayerMode) !== null && _a !== void 0 ? _a : PLAYER_MODE_FETCH;
        if (loadPlayerMode !== PLAYER_MODE_AJAX && loadPlayerMode !== PLAYER_MODE_FETCH) {
            throw new PlayerError('invalid_argument', `a sounds channel decodes its sounds: PLAYER_MODE_AJAX or PLAYER_MODE_FETCH, got ${String(loadPlayerMode)}`);
        }
        const reasonForChannel = unsupported(environment, loadPlayerMode, true);
        if (reasonForChannel !== null) {
            throw new PlayerError('not_supported', reasonForChannel);
        }
        const crossOrigin = (_b = channelOptions.crossOrigin) !== null && _b !== void 0 ? _b : options.crossOrigin;
        const channel = createSoundsChannel(context, {
            name: channelOptions.name,
            volume: (_c = channelOptions.volume) !== null && _c !== void 0 ? _c : 100,
            soundsBaseUrl: (_d = channelOptions.soundsBaseUrl) !== null && _d !== void 0 ? _d : options.soundsBaseUrl,
            volumeTransitionTime: options.volumeTransitionTime,
            onVolumeChange: channelOptions.onVolumeChange,
        }, loadPlayerMode === PLAYER_MODE_FETCH ? createFetchLoader(environment, crossOrigin) : createXhrLoader(environment, crossOrigin));
        channels.push(channel);
        return channel.channel;
    }
    async function removeChannel(name) {
        ensureConnected();
        const channel = channels.find((item) => item.channel.name === name);
        if (channel === undefined || channel === defaultChannel) {
            throw new PlayerError('invalid_argument', name === DEFAULT_CHANNEL ? 'the default channel can\'t be removed' : `the player has no channel ${JSON.stringify(name)}`);
        }
        channels.splice(channels.indexOf(channel), 1);
        channel.dispose();
        await context.freezeWhenIdle();
    }
    async function stopAll(fadeOptions) {
        ensureConnected();
        await Promise.all(channels.map((channel) => channel.stop(fadeOptions)));
        // (each channel asked while the others still played)
        await context.freezeWhenIdle();
    }
    // ---- the master volume
    const emitVolumeChange = () => {
        const callback = userOptions.onVolumeChange;
        if (callback !== undefined) {
            safely(() => callback(volume, muted));
        }
    };
    const applyGain = () => graph.setGain(muted ? 0 : volumeToGain(volume));
    async function setVolume(newVolume) {
        ensureConnected();
        assertVolume(newVolume);
        volume = newVolume;
        if (options.persistVolume) {
            storeVolume(environment.storage, volume);
        }
        // while muted the gain stays at 0, unMute() applies the new volume
        if (!muted) {
            await applyGain();
        }
        emitVolumeChange();
        return volume;
    }
    async function mute() {
        ensureConnected();
        if (!muted) {
            muted = true;
            await applyGain();
            emitVolumeChange();
        }
    }
    async function unMute() {
        ensureConnected();
        if (muted) {
            muted = false;
            await applyGain();
            emitVolumeChange();
        }
    }
    // what the app does while the page is hidden wins over the automatic unmute
    const byApp = (action) => (...args) => {
        mutedByVisibility = false;
        return action(...args);
    };
    // ---- visibility and unlocking
    const onHidden = () => {
        if (options.visibilityHiddenAction === VISIBILITY_HIDDEN_ACTION_PAUSE) {
            for (const channel of channels) {
                channel.hide();
            }
        }
        else {
            mutedByVisibility = !muted;
            if (mutedByVisibility) {
                mute().catch(reportError);
            }
        }
    };
    // undoes what onHidden did, also when the hidden action changed in between
    const onVisible = () => {
        for (const channel of channels) {
            channel.show();
        }
        if (mutedByVisibility) {
            mutedByVisibility = false;
            unMute().catch(reportError);
        }
    };
    function setVisibilityWatch(visibilityWatch) {
        ensureConnected();
        options.visibilityWatch = visibilityWatch;
        if (visibilityWatch && detachVisibility === null) {
            detachVisibility = watchVisibility(environment.document, onHidden, onVisible);
        }
        else if (!visibilityWatch && detachVisibility !== null) {
            detachVisibility();
            detachVisibility = null;
        }
    }
    const unlock = async () => {
        // the audio elements (iOS) and the audio context (Android, desktop)
        for (const channel of channels) {
            channel.unlock();
        }
        silentMode.unlock(channels.some((channel) => channel.usesWebAudio));
        await graph.unlock();
    };
    // ---- the player
    const detachUnlock = options.unlockAudioOnFirstUserInteraction ? attachUnlockListeners(environment.document, unlock, reportError) : null;
    if (options.visibilityWatch) {
        setVisibilityWatch(true);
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
        getChannel: ((name) => { var _a, _b; return name === undefined ? main : (_b = (_a = channels.find((channel) => channel.channel.name === name)) === null || _a === void 0 ? void 0 : _a.channel) !== null && _b !== void 0 ? _b : null; }),
        getChannels: () => Object.freeze(channels.map((channel) => channel.channel)),
        removeChannel,
        stopAll,
        setVisibilityWatch,
        getVisibilityWatch: () => options.visibilityWatch,
        setVisibilityHiddenAction: (action) => {
            ensureConnected();
            options.visibilityHiddenAction = action;
        },
        getVisibilityHiddenAction: () => options.visibilityHiddenAction,
        getAudioContext: async () => {
            ensureConnected();
            return graph.getContext();
        },
        manuallyUnlockAudio: async () => {
            ensureConnected();
            await unlock();
        },
        disconnect: async () => {
            // a second disconnect() does nothing: React StrictMode runs cleanups twice
            if (disconnected) {
                return;
            }
            disconnected = true;
            for (const channel of channels) {
                channel.dispose();
            }
            detachVisibility === null || detachVisibility === void 0 ? void 0 : detachVisibility();
            detachVisibility = null;
            detachUnlock === null || detachUnlock === void 0 ? void 0 : detachUnlock();
            silentMode.dispose();
            await graph.dispose();
        },
    };
}

export { AFTER_LOADING_PLAY, AFTER_LOADING_SEEK, CHANNEL_KIND_QUEUE, CHANNEL_KIND_SOUNDS, DEFAULT_CHANNEL, PLAYER_MODE_AJAX, PLAYER_MODE_AUDIO, PLAYER_MODE_FETCH, PLAY_SOUND_FIRST, PLAY_SOUND_LAST, PLAY_SOUND_NEXT, PLAY_SOUND_PREVIOUS, PlayerError, SOUND_STATE_LOADING, SOUND_STATE_PAUSED, SOUND_STATE_PLAYING, SOUND_STATE_SEEKING, SOUND_STATE_STOPPED, VISIBILITY_HIDDEN_ACTION_MUTE, VISIBILITY_HIDDEN_ACTION_PAUSE, WHERE_IN_QUEUE_AT_END, WHERE_IN_QUEUE_AT_START, createPlayer, isSupported };
//# sourceMappingURL=index.js.map
