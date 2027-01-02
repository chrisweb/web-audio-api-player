// what only a real iPhone or iPad shows (issue #58): a page to open on the phone, the demo page
// doesn't link to it. ?wait=<seconds> changes the wait of the first test
import { createPlayer } from './dist/index.js'
import { playlist } from './playlist.js'

const byId = (id) => document.getElementById(id)
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms) })
const wait = Number(new URLSearchParams(location.search).get('wait') ?? 15)
const started = performance.now()

function log(message) {
    const seconds = ((performance.now() - started) / 1000).toFixed(1)
    byId('log').textContent += `${seconds}s ${message}\n`
}

const session = navigator.audioSession
const sessionType = () => session === undefined ? 'none in this browser' : session.type

const player = createPlayer({
    persistVolume: false,
    onError: (error) => { log(`onError: ${error.code}`) },
})

function addSongs() {
    if (player.getQueue().length === 0) {
        player.addSoundsToQueue(playlist.map((song) => ({
            soundAttributes: {
                id: song.id,
                source: { url: song.file, codec: 'mp3' },
                onStarted: () => { log(`started: ${song.title}`) },
                onPaused: (position) => { log(`paused at ${position.toFixed(1)}s`) },
                onResumed: (position) => { log(`resumed at ${position.toFixed(1)}s`) },
            },
        })))
    }
}

async function play(options) {
    addSongs()
    try {
        await player.play(options)
        log(`play() resolved, audio session: ${sessionType()}`)
    } catch (error) {
        log(`play() rejected: ${error.code}`)
    }
}

// 1: the audio elements get unlocked in the tap, the song loads and plays long after it
async function unlockThenPlay() {
    byId('unlock').disabled = true
    try {
        await player.manuallyUnlockAudio()
        log(`unlocked, the song comes in ${wait} seconds`)
    } catch (error) {
        log(`unlocking failed: ${error.code}`)
    }
    await sleep(wait * 1000)
    log('loading the song')
    const playing = play()
    const late = setTimeout(() => { log('play() is still waiting after 10 seconds: not good') }, 10000)
    await playing
    clearTimeout(late)
    const sound = player.getCurrentSound()
    const before = sound.getCurrentTime()
    await sleep(1000)
    log(sound.getCurrentTime() > before ? 'the song moves. Do you hear it?' : 'the song doesn\'t move: not good')
}

// 2: prepared: what an app has to do on iOS, WebKit refuses the microphone while the audio
// session is set to another type
async function record(prepared) {
    const typeBefore = session?.type
    if (prepared && session !== undefined) {
        session.type = 'play-and-record'
    }
    log(`recording, audio session: ${sessionType()}`)
    let stream = null
    try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true })
        const recorder = new MediaRecorder(stream)
        const chunks = []
        recorder.addEventListener('dataavailable', (event) => { chunks.push(event.data) })
        const stopped = new Promise((resolve) => { recorder.addEventListener('stop', resolve) })
        recorder.start()
        await sleep(3000)
        await play({ whichSound: 'next' })
        await sleep(3000)
        recorder.stop()
        await stopped
        byId('recording').src = URL.createObjectURL(new Blob(chunks, { type: recorder.mimeType }))
        log('recorded: play it below to check it')
    } catch (error) {
        log(`no recording: ${error.name}, ${error.message}`)
    } finally {
        for (const track of stream?.getTracks() ?? []) {
            track.stop()
        }
        if (prepared && session !== undefined) {
            session.type = typeBefore
        }
        log(`after the recording, audio session: ${sessionType()}`)
    }
}

byId('wait').textContent = String(wait)
byId('unlock').addEventListener('click', () => { void unlockThenPlay() })
byId('play').addEventListener('click', () => { void play() })
byId('play-again').addEventListener('click', () => { void play() })
byId('pause').addEventListener('click', () => { void player.pause() })
byId('record').addEventListener('click', () => { void record(true) })
byId('record-unprepared').addEventListener('click', () => { void record(false) })
byId('copy').addEventListener('click', () => {
    navigator.clipboard.writeText(byId('log').textContent).then(() => { log('copied') }, () => { log('copying failed') })
})
document.addEventListener('visibilitychange', () => { log(document.hidden ? 'page hidden' : 'page visible') })

log(navigator.userAgent)
log(`audio session: ${sessionType()}`)
