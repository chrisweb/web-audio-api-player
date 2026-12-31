import {
    createPlayer,
    PlayerError,
    PLAYER_MODE_AUDIO,
    PLAYER_MODE_AJAX,
    PLAYER_MODE_FETCH,
    SOUND_STATE_PLAYING,
    SOUND_STATE_SEEKING,
    VISIBILITY_HIDDEN_ACTION_MUTE,
    VISIBILITY_HIDDEN_ACTION_PAUSE,
} from './dist/index.js'
import { Waveform } from './waveform-visualizer/index.js'
import { playlist } from './playlist.js'

const find = (id) => document.getElementById(id)
const settings = find('settings')
const playButton = find('play')

// the default values of the options the settings change: the code leaves them out
const DEFAULTS = {
    loadPlayerMode: PLAYER_MODE_AUDIO,
    playNextOnEnded: true,
    loopQueue: false,
    volumeTransitionTime: 100,
    playingProgressIntervalTime: 200,
    visibilityWatch: false,
    visibilityHiddenAction: VISIBILITY_HIDDEN_ACTION_PAUSE,
    playInSilentMode: true,
}

// the names of the constants, for the code shown on the page
const CONSTANTS = {
    [PLAYER_MODE_AUDIO]: 'PLAYER_MODE_AUDIO',
    [PLAYER_MODE_AJAX]: 'PLAYER_MODE_AJAX',
    [PLAYER_MODE_FETCH]: 'PLAYER_MODE_FETCH',
    [VISIBILITY_HIDDEN_ACTION_MUTE]: 'VISIBILITY_HIDDEN_ACTION_MUTE',
    [VISIBILITY_HIDDEN_ACTION_PAUSE]: 'VISIBILITY_HIDDEN_ACTION_PAUSE',
}

const songOf = (id) => playlist.find((song) => song.id === id) ?? playlist[0]

const formatTime = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`

// the options of the player, as the settings say
function readOptions() {

    const { elements } = settings
    const hidden = elements.hidden.value

    return {
        loadPlayerMode: elements.loadPlayerMode.value,
        playNextOnEnded: elements.playNextOnEnded.checked,
        loopQueue: elements.loopQueue.checked,
        volumeTransitionTime: Number(elements.volumeTransitionTime.value),
        playingProgressIntervalTime: Number(elements.playingProgressIntervalTime.value),
        visibilityWatch: hidden !== '',
        visibilityHiddenAction: hidden === 'mute' ? VISIBILITY_HIDDEN_ACTION_MUTE : VISIBILITY_HIDDEN_ACTION_PAUSE,
        playInSilentMode: elements.playInSilentMode.checked,
    }

}

// the options that only work when the player gets created
const CREATION_OPTIONS = ['loadPlayerMode', 'playNextOnEnded', 'volumeTransitionTime', 'playingProgressIntervalTime', 'playInSilentMode']

// the song shown in the waveform, the time and the credits

let shownSong = playlist[0]
let shownTime = 0
// the song of the credit line under the player
let creditedSong = null

// the layout of the waveform-visualizer demo page: the whole song in the width of the page
const waveform = new Waveform({
    canvasElement: find('waveform'),
    data: shownSong.peaks,
    layout: {
        fitContainer: true,
        sharp: true,
        waveHeightInPixel: 180,
        peakWidthInPixel: 3,
        spaceWidthInPixel: 1,
        waveTopPercentage: 60,
        peakTopFillStyle: 'var(--upcoming-top)',
        peakBottomFillStyle: 'var(--upcoming-bottom)',
        peakTopProgressFillStyle: 'var(--played-top)',
        peakBottomProgressFillStyle: 'var(--played-bottom)',
    },
    // a slider for keyboards and screen readers, and seeking by dragging
    slider: {
        label: 'Position in the song',
        valueText: (percent) => `${formatTime(shownSong.durationInSeconds * percent / 100)} of ${formatTime(shownSong.durationInSeconds)}`,
    },
    dragToSeek: true,
    waveformClickCallback: (percent) => { seek(percent) },
})
document.documentElement.style.setProperty('--horizon', '60%')

function show(song, seconds) {

    if (song !== shownSong) {
        shownSong = song
        waveform.setWaveData(song.peaks)
    }
    shownTime = seconds
    find('time').textContent = formatTime(seconds)
    find('duration').textContent = formatTime(song.durationInSeconds)
    waveform.draw(seconds / song.durationInSeconds * 100)
    // only for another song: the links keep the focus and taps while the song plays
    if (song !== creditedSong) {
        creditedSong = song
        find('now-playing').replaceChildren(...creditOf(song))
        document.querySelectorAll('#playlist button').forEach((button) => {
            button.setAttribute('aria-current', String(button.dataset.id === song.id))
        })
    }

}

function link(text, href, rel) {

    const element = document.createElement('a')
    element.href = href
    element.textContent = text
    if (rel !== undefined) {
        element.rel = rel
    }
    return element

}

// "Title by Artist, License": the song links to its page, the artist to theirs, the license to its text
function creditOf(song) {

    return [link(song.title, song.sourceUrl), ' by ', link(song.artist, song.artistUrl), ', ', link(song.license, song.licenseUrl, 'license')]

}

function showStatus(text) {

    find('status').textContent = text

}

function showError(error) {

    if (error instanceof PlayerError && error.code === 'play_not_allowed') {
        showStatus('Your browser waits for a click before it plays audio: press Play.')
        return
    }
    showStatus(`Something went wrong: ${error instanceof Error ? error.message : String(error)}`)

}

// the player

let player = null
// a new player starts with the first song: the song and the time of the previous player, for the next play
let pending = null
// whether the visitor wants the music to play: a new player continues then
let wantsToPlay = false

function soundAttributes(song) {

    return {
        id: song.id,
        source: { url: song.file, codec: 'mp3' },
        // known in advance: seeking works before the song loaded, nothing gets loaded for it
        duration: song.durationInSeconds,
        loop: settings.elements.loop.checked,
        onLoading: (percent) => { find('loading').value = percent },
        onPlaying: (_percent, _duration, seconds) => { show(song, seconds) },
        onSeeking: (_percent, _duration, seconds) => { show(song, seconds) },
        onStarted: () => { showPlaying(true) },
        onResumed: () => { showPlaying(true) },
        onPaused: () => { showPlaying(false) },
        onStopped: () => { showPlaying(false) },
        onEnded: (willPlayNext) => {
            if (!willPlayNext) {
                wantsToPlay = false
                showPlaying(false)
                show(song, 0)
            }
        },
    }

}

function buildPlayer() {

    // what the page shows is where the new player continues (the old one may still be loading)
    const wasMuted = player !== null && player.isMuted()
    if (player !== null) {
        player.disconnect().catch(showError)
        pending = { id: shownSong.id, time: shownTime }
    }

    player = createPlayer({
        ...readOptions(),
        onError: showError,
        onCurrentSoundChange: (sound) => {
            // a new player makes its first song the current one: the page keeps showing the remembered one
            if (sound !== null && (pending === null || pending.id === sound.id)) {
                find('loading').value = 0
                show(songOf(sound.id), pending === null ? sound.getCurrentTime() : pending.time)
            }
        },
        onVolumeChange: (volume, isMuted) => { showVolume(volume, isMuted) },
    })
    player.addSoundsToQueue(playlist.map((song) => ({ soundAttributes: soundAttributes(song) })))
    if (wasMuted) {
        player.mute().catch(showError)
    }
    showVolume(player.getVolume(), wasMuted)

    showPlaying(false)
    if (pending !== null && wantsToPlay) {
        // the change of the setting is a user interaction: the browser lets it play
        play()
    }

}

function play(whichSound) {

    showStatus('')
    wantsToPlay = true
    const options = whichSound === undefined ? {} : { whichSound }
    const remembered = pending
    if (remembered !== null && (whichSound === undefined || whichSound === remembered.id)) {
        options.whichSound = remembered.id
        options.playTimeOffset = remembered.time
        pending = null
    }
    player.play(options).catch((error) => {
        // the browser didn't let it play: the next press of Play continues there
        if (remembered !== null && pending === null && error instanceof PlayerError && error.code === 'play_not_allowed') {
            pending = { id: remembered.id, time: shownTime }
        }
        wantsToPlay = false
        showError(error)
    })

}

// the song before or after the remembered one of a new player
function neighbourOf(id, step) {

    const index = playlist.findIndex((song) => song.id === id) + step
    if (index >= 0 && index < playlist.length) {
        return playlist[index].id
    }
    return settings.elements.loopQueue.checked ? playlist[(index + playlist.length) % playlist.length].id : null
}

function skip(step) {

    showStatus('')
    if (pending !== null) {
        const id = neighbourOf(pending.id, step)
        if (id !== null) {
            pending = null
            play(id)
        }
        return
    }
    wantsToPlay = true
    const skipping = step > 0 ? player.next() : player.previous()
    skipping.catch(showError)

}

function seek(percent) {

    // a new player that didn't play the remembered song yet
    if (pending !== null && player.getCurrentSound()?.id !== pending.id) {
        pending.time = shownSong.durationInSeconds * percent / 100
        show(shownSong, pending.time)
        return
    }
    player.setPosition(percent).catch(showError)

}

function isPlaying() {

    const sound = player.getCurrentSound()
    return sound !== null && (sound.state === SOUND_STATE_PLAYING || sound.state === SOUND_STATE_SEEKING)

}

function showPlaying(playing) {

    playButton.textContent = playing ? 'Pause' : 'Play'

}

function showVolume(volume, isMuted) {

    find('volume').value = String(volume)
    find('volume-value').textContent = String(volume)
    find('mute').textContent = isMuted ? 'Unmute' : 'Mute'

}

// the code for the settings, options that have their default value are left out

function writeCode() {

    const options = readOptions()
    const lines = Object.entries(options)
        .filter(([name, value]) => value !== DEFAULTS[name])
        .filter(([name]) => name !== 'visibilityHiddenAction' || options.visibilityWatch)
        .map(([name, value]) => [name, CONSTANTS[value] ?? JSON.stringify(value)])
    const constants = lines.map(([, value]) => value).filter((value) => /^[A-Z_]+$/.test(value))
    const loop = settings.elements.loop.checked

    find('code').textContent = [
        `import { ${['createPlayer', ...constants].join(', ')} } from 'web-audio-api-player'`,
        'import { Waveform } from \'waveform-visualizer\'',
        '',
        '// songs: [{ id, url, peaks }], the peaks from waveform-data-generator',
        'const waveform = new Waveform({',
        '    canvasElement: document.querySelector(\'canvas\'),',
        '    data: songs[0].peaks,',
        '    layout: { fitContainer: true },',
        '    slider: { label: \'Position in the song\' },',
        '    dragToSeek: true,',
        '    waveformClickCallback: (percent) => {',
        '        player.setPosition(percent).catch(console.error)',
        '    },',
        '})',
        '',
        'const player = createPlayer({',
        ...lines.map(([name, value]) => `    ${name}: ${value},`),
        '    onError: (error) => { console.error(error.code, error.message) },',
        '    onCurrentSoundChange: (sound) => {',
        '        const song = songs.find((song) => song.id === sound?.id)',
        '        if (song !== undefined) {',
        '            waveform.setWaveData(song.peaks)',
        '        }',
        '    },',
        '})',
        '',
        'player.addSoundsToQueue(songs.map((song) => ({',
        '    soundAttributes: {',
        '        id: song.id,',
        '        source: { url: song.url, codec: \'mp3\' },',
        ...(loop ? ['        loop: true,'] : []),
        '        // percent is a whole number: the play time moves the waveform smoothly',
        '        onPlaying: (_percent, duration, playTime) => { waveform.draw(playTime / duration * 100) },',
        '    },',
        '})))',
        '',
        '// browsers only play audio after a user interaction',
        'const playButton = document.querySelector(\'#play\')',
        'playButton.addEventListener(\'click\', () => {',
        '    player.play().catch(console.error)',
        '})',
    ].join('\n')

}

// the settings

const systemTheme = matchMedia('(prefers-color-scheme: dark)')

function applyTheme() {

    document.documentElement.dataset.theme = settings.elements.theme.value || (systemTheme.matches ? 'dark' : 'light')

}

let builtWith = null

function showRangeValues() {

    settings.querySelectorAll('input[type="range"]').forEach((input) => {
        input.parentElement.querySelector('output').textContent = `${input.value}${input.dataset.unit}`
    })

}

function applySettings() {

    showRangeValues()
    applyTheme()

    const options = readOptions()
    const needsNewPlayer = builtWith === null || CREATION_OPTIONS.some((name) => options[name] !== builtWith[name])
    if (needsNewPlayer) {
        builtWith = options
        buildPlayer()
    } else {
        player.setLoopQueue(options.loopQueue)
        player.setVisibilityWatch(options.visibilityWatch)
        player.setVisibilityHiddenAction(options.visibilityHiddenAction)
        for (const sound of player.getQueue()) {
            sound.setLoop(settings.elements.loop.checked)
        }
    }
    writeCode()

}

// a slider sends input at every step: its value shows right away, the player gets rebuilt
// once it is set (change), else every step of a drag would start a new player
settings.addEventListener('input', (event) => {
    if (event.target.type === 'range') {
        showRangeValues()
        writeCode()
    } else {
        applySettings()
    }
})
settings.addEventListener('change', (event) => {
    if (event.target.type === 'range') {
        applySettings()
    }
})
settings.addEventListener('submit', (event) => { event.preventDefault() })
systemTheme.addEventListener('change', applyTheme)

// the controls

playButton.addEventListener('click', () => {
    // also while a song still loads: a pause cancels it
    if (wantsToPlay || isPlaying()) {
        wantsToPlay = false
        showPlaying(false)
        player.pause().catch(showError)
    } else {
        play()
    }
})

find('previous').addEventListener('click', () => { skip(-1) })
find('next').addEventListener('click', () => { skip(1) })

find('mute').addEventListener('click', () => {
    (player.isMuted() ? player.unMute() : player.mute()).catch(showError)
})

find('volume').addEventListener('input', () => {
    player.setVolume(Number(find('volume').value)).catch(showError)
})

find('copy').addEventListener('click', async () => {

    const button = find('copy')
    try {
        await navigator.clipboard.writeText(find('code').textContent)
        button.textContent = 'Copied'
    } catch {
        // the browser does not allow it: select the code instead
        getSelection().selectAllChildren(find('code'))
        button.textContent = 'Selected, copy it now'
    }
    setTimeout(() => { button.textContent = 'Copy code' }, 2000)

})

// the playlist and the credits

for (const song of playlist) {

    const button = document.createElement('button')
    button.type = 'button'
    button.dataset.id = song.id
    const title = document.createElement('span')
    title.textContent = `${song.title}, ${song.artist}`
    const length = document.createElement('span')
    length.className = 'length'
    length.textContent = formatTime(song.durationInSeconds)
    button.append(title, length)
    button.addEventListener('click', () => {
        if (pending !== null && pending.id !== song.id) {
            pending = null
        }
        play(song.id)
    })
    const item = document.createElement('li')
    item.append(button)
    find('playlist').append(item)

    const credit = document.createElement('li')
    credit.append(...creditOf(song))
    if (song.credit !== null) {
        credit.append(document.createElement('br'), song.credit)
    }
    find('credits').append(credit)

}

applySettings()
show(shownSong, shownTime)
