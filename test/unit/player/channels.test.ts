import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createTestPlayer, cleanupPlayers, settle } from '../helpers/player.ts'
import {
    SOUND_STATE_PLAYING as PLAYING,
    SOUND_STATE_PAUSED as PAUSED,
    SOUND_STATE_STOPPED as STOPPED,
    DEFAULT_CHANNEL,
    CHANNEL_KIND_QUEUE,
    PLAYER_MODE_AJAX,
} from '../../../src/constants.ts'
import type { QueueChannel, SoundView } from '../../../src/types.ts'
import { createPlayerWithEnvironment } from '../../../src/player.ts'
import { browserEnvironment } from '../../../src/environment.ts'
import { installBrowser } from '../helpers/browser.ts'

afterEach(cleanupPlayers)

const sleep = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms) })

const addTo = (channel: QueueChannel, id: string): SoundView => channel.addSoundToQueue({ soundAttributes: { id, source: { url: `${id}.mp3`, codec: 'mp3' } } })

test('two queue channels play at the same time, each keeps its own queue and current sound', async () => {
    const t = createTestPlayer()
    const music = t.add('song')
    const ambient = t.player.addQueueChannel({ name: 'ambient', loadPlayerMode: PLAYER_MODE_AJAX, loopQueue: true })
    const rain = addTo(ambient, 'rain')
    addTo(ambient, 'wind')
    await t.player.play()
    await ambient.play()
    assert.equal(music.state, PLAYING)
    assert.equal(rain.state, PLAYING)
    assert.equal(t.player.getCurrentSound(), music)
    assert.equal(ambient.getCurrentSound(), rain)
    assert.deepEqual(ambient.getQueue().map((sound) => sound.id), ['rain', 'wind'])
    assert.deepEqual(t.player.getQueue().map((sound) => sound.id), ['song'])
    // each channel's own player mode
    assert.deepEqual(t.controlOf('ambient').calls, ['load rain', 'start rain 0'])
    assert.deepEqual(t.mode.calls, [{ name: DEFAULT_CHANNEL, loadPlayerMode: 'player_mode_audio' }, { name: 'ambient', loadPlayerMode: PLAYER_MODE_AJAX }])
    assert.equal(ambient.isPlaying(), true)
    await ambient.pause()
    assert.equal(rain.state, PAUSED)
    assert.equal(music.state, PLAYING)
    assert.equal(ambient.isPlaying(), false)
    assert.equal(ambient.getLoopQueue(), true)
    await t.restore()
})

test('getChannel() is the default channel, getChannel(name) a channel or null, getChannels() lists them in creation order', async () => {
    const t = createTestPlayer()
    const main = t.player.getChannel()
    assert.equal(main.name, DEFAULT_CHANNEL)
    assert.equal(main.kind, CHANNEL_KIND_QUEUE)
    // the player's queue functions are the default channel's
    const song = t.add('song')
    assert.deepEqual(main.getQueue(), [song])
    const ambient = t.player.addQueueChannel({ name: 'ambient' })
    const effects = t.player.addQueueChannel({ name: 'voices' })
    assert.equal(t.player.getChannel('ambient'), ambient)
    assert.equal(t.player.getChannel(DEFAULT_CHANNEL), main)
    assert.equal(t.player.getChannel('nothing'), null)
    assert.deepEqual(t.player.getChannels(), [main, ambient, effects])
    assert.ok(Object.isFrozen(t.player.getChannels()))
    await t.restore()
})

test('addQueueChannel throws invalid_argument for an empty name, the default name or a name in use, and for a volume out of range', async () => {
    const t = createTestPlayer()
    t.player.addQueueChannel({ name: 'ambient' })
    for (const name of ['', DEFAULT_CHANNEL, 'ambient']) {
        assert.throws(() => t.player.addQueueChannel({ name }), { name: 'PlayerError', code: 'invalid_argument' }, name)
    }
    assert.throws(() => t.player.addQueueChannel({ name: 'loud', volume: 101 }), { name: 'PlayerError', code: 'invalid_argument' })
    assert.throws(() => t.player.addQueueChannel({ name: 3 as unknown as string }), { name: 'PlayerError', code: 'invalid_argument' })
    await t.restore()
})

test('addQueueChannel throws not_supported for a player mode the browser can\'t run', async () => {
    const t = createTestPlayer({ loadPlayerMode: PLAYER_MODE_AJAX }, {}, (environment) => ({ ...environment, support: { ...environment.support, audioElement: false } }))
    assert.throws(() => t.player.addQueueChannel({ name: 'streams' }), { name: 'PlayerError', code: 'not_supported' })
    assert.equal(t.player.addQueueChannel({ name: 'decoded', loadPlayerMode: PLAYER_MODE_AJAX }).name, 'decoded')
    await t.restore()
})

test('a channel\'s volume and mute don\'t change the master volume, the master\'s don\'t change the channel\'s', async () => {
    const changes: [number, boolean][] = []
    const t = createTestPlayer({ volume: 80 })
    const ambient = t.player.addQueueChannel({ name: 'ambient', volume: 50, onVolumeChange: (volume, muted) => changes.push([volume, muted]) })
    assert.equal(ambient.getVolume(), 50)
    assert.equal(await ambient.setVolume(30), 30)
    assert.equal(t.player.getVolume(), 80)
    await ambient.mute()
    assert.equal(ambient.isMuted(), true)
    assert.equal(t.player.isMuted(), false)
    // unmuting the master doesn't unmute the channel, and the reverse (Review Focus)
    await t.player.mute()
    await t.player.unMute()
    assert.equal(ambient.isMuted(), true)
    await t.player.mute()
    await ambient.unMute()
    assert.equal(t.player.isMuted(), true)
    assert.equal(ambient.isMuted(), false)
    assert.deepEqual(changes, [[30, false], [30, true], [30, false]])
    // the default channel has its own volume too, at 100 unless changed
    assert.equal(t.player.getChannel().getVolume(), 100)
    await assert.rejects(ambient.setVolume(-1), { name: 'PlayerError', code: 'invalid_argument' })
    await t.restore()
})

test('the context gets suspended only when no channel plays anymore', async () => {
    const t = createTestPlayer()
    t.add('song')
    const ambient = t.player.addQueueChannel({ name: 'ambient' })
    addTo(ambient, 'rain')
    await t.player.play()
    await ambient.play()
    const context = await t.player.getAudioContext()
    await t.player.stop()
    assert.equal(context.state, 'running')
    await ambient.stop()
    assert.equal(context.state, 'suspended')
    await t.restore()
})

test('removeChannel stops and frees its sounds, a pending load doesn\'t start later, the default channel can\'t be removed', async () => {
    const t = createTestPlayer()
    const ambient = t.player.addQueueChannel({ name: 'ambient' })
    const rain = addTo(ambient, 'rain')
    const control = t.controlOf('ambient')
    control.manualLoads = true
    const playing = ambient.play()
    await t.player.removeChannel('ambient')
    control.finishLoad('rain')
    await playing
    await settle()
    assert.equal(rain.state, STOPPED)
    assert.ok(!control.calls.some((call) => call.startsWith('start')), control.calls.join(', '))
    assert.ok(control.calls.includes('dispose'))
    assert.equal(t.player.getChannel('ambient'), null)
    // a removed channel's functions throw, its name can be used again
    assert.throws(() => addTo(ambient, 'wind'), { name: 'PlayerError', code: 'disconnected' })
    t.player.addQueueChannel({ name: 'ambient' })
    await assert.rejects(t.player.removeChannel(DEFAULT_CHANNEL), { name: 'PlayerError', code: 'invalid_argument' })
    await assert.rejects(t.player.removeChannel('nothing'), { name: 'PlayerError', code: 'invalid_argument' })
    await t.restore()
})

test('stopAll() stops every channel, disconnect() disposes every channel and a pending load doesn\'t start', async () => {
    const t = createTestPlayer()
    const song = t.add('song')
    const ambient = t.player.addQueueChannel({ name: 'ambient' })
    const rain = addTo(ambient, 'rain')
    await t.player.play()
    await ambient.play()
    await t.player.stopAll()
    assert.equal(song.state, STOPPED)
    assert.equal(rain.state, STOPPED)
    const control = t.controlOf('ambient')
    control.manualLoads = true
    addTo(ambient, 'wind')
    const playing = ambient.play({ whichSound: 'wind' })
    await t.player.disconnect()
    control.finishLoad('wind')
    await playing
    await settle()
    assert.ok(!control.calls.includes('start wind 0'), control.calls.join(', '))
    assert.ok(control.calls.includes('dispose'))
    await t.restore()
})

test('the visibility watch pauses every channel and plays each one again, unless the app paused that one while the page was hidden', async () => {
    const t = createTestPlayer({ visibilityWatch: true })
    const song = t.add('song')
    const ambient = t.player.addQueueChannel({ name: 'ambient' })
    const rain = addTo(ambient, 'rain')
    const voices = t.player.addQueueChannel({ name: 'voices' })
    const voice = addTo(voices, 'hello')
    await t.player.play()
    await ambient.play()
    await voices.play()
    t.hide(true)
    await settle()
    assert.deepEqual([song.state, rain.state, voice.state], [PAUSED, PAUSED, PAUSED])
    // the app pauses the voices while the page is hidden: they stay paused
    await voices.pause()
    t.hide(false)
    await settle()
    assert.deepEqual([song.state, rain.state, voice.state], [PLAYING, PLAYING, PAUSED])
    await t.restore()
})

test('a channel\'s audio elements get its crossOrigin and addAudioElementsToDom, by default the player\'s crossOrigin', async () => {
    const browser = installBrowser()
    const player = createPlayerWithEnvironment({ persistVolume: false, crossOrigin: 'use-credentials' }, browserEnvironment(browser.globals))
    const inPage = player.addQueueChannel({ name: 'in page', addAudioElementsToDom: true, crossOrigin: 'anonymous' })
    const plain = player.addQueueChannel({ name: 'plain' })
    const a = addTo(inPage, 'a')
    const b = addTo(plain, 'b')
    // (happy-dom never fires canplaythrough: the loads stay pending until disconnect)
    inPage.loadSound(a).catch(() => {})
    plain.loadSound(b).catch(() => {})
    await settle()
    const elements = [...(browser.window.document as unknown as Document).querySelectorAll('audio')]
    assert.deepEqual(elements, [a.audioElement])
    assert.equal(a.audioElement?.crossOrigin, 'anonymous')
    assert.equal(b.audioElement?.crossOrigin, 'use-credentials')
    await player.disconnect()
    await browser.restore()
})

test('a play() of one channel warms the audio elements of every channel in the user interaction (iOS)', async () => {
    const t = createTestPlayer()
    t.add('song')
    t.player.addQueueChannel({ name: 'ambient' })
    const effects = t.player.addSoundsChannel({ name: 'effects' })
    const context = await t.player.getAudioContext()
    effects.addSound({ id: 'click', audioBuffer: context.createBuffer(1, 100, 44100) })
    effects.play('click')
    assert.equal(t.control.unlocks, 1)
    assert.equal(t.controlOf('ambient').unlocks, 1)
    const playing = t.player.play()
    assert.equal(t.controlOf('ambient').unlocks, 2)
    await playing
    await t.restore()
})

test('stopAll() suspends the context once every channel stopped, also with a sounds channel after the queue channels', async () => {
    const t = createTestPlayer()
    t.add('song')
    const effects = t.player.addSoundsChannel({ name: 'effects' })
    const context = await t.player.getAudioContext()
    effects.addSound({ id: 'hum', audioBuffer: context.createBuffer(1, 44100, 44100), loop: true })
    await t.player.play()
    effects.play('hum')
    await settle()
    await t.player.stopAll()
    assert.equal(context.state, 'suspended')
    await t.restore()
})

test('removeChannel() during a crossfade makes no new nodes afterwards', async () => {
    let gains = 0
    const t = createTestPlayer({}, {}, (environment) => ({
        ...environment,
        createAudioContext: () => {
            const context = environment.createAudioContext()
            const createGain = context.createGain.bind(context)
            context.createGain = () => {
                gains += 1
                return createGain()
            }
            return context
        },
    }))
    const ambient = t.player.addQueueChannel({ name: 'ambient' })
    addTo(ambient, 'rain')
    addTo(ambient, 'wind')
    await ambient.play()
    await ambient.play({ whichSound: 'wind', fade: 100 })
    await t.player.removeChannel('ambient')
    const before = gains
    await sleep(150)
    assert.equal(gains, before)
    await t.restore()
})

test('a play() whose sound left the queue (resetQueue() without stopOnReset) doesn\'t start it', async () => {
    const t = createTestPlayer({ stopOnReset: false })
    const a = t.add('a')
    t.control.manualStarts = true
    const playing = t.player.play()
    await settle()
    await t.player.resetQueue()
    t.control.finishStart('a')
    await playing
    assert.equal(a.state, STOPPED)
    assert.deepEqual(t.player.getQueue(), [])
    assert.equal(t.player.getChannel().isPlaying(), false)
    await t.restore()
})

test('with several audio mode channels in the page only one element has the id web-audio-api-player', async () => {
    const browser = installBrowser()
    // (with a fade each channel makes its two elements)
    const player = createPlayerWithEnvironment({ persistVolume: false, addAudioElementsToDom: true, fade: 100 }, browserEnvironment(browser.globals))
    player.addQueueChannel({ name: 'ambient', addAudioElementsToDom: true, fade: 100 })
    await player.manuallyUnlockAudio().catch(() => {})
    const document = browser.window.document as unknown as Document
    assert.equal(document.querySelectorAll('audio').length, 4)
    assert.equal(document.querySelectorAll('#web-audio-api-player').length, 1)
    await player.disconnect()
    await browser.restore()
})

test('a queue channel asks its mode for the second audio element only once it can need it: a fade, or a sound loaded while another one plays', async () => {
    const plain = createTestPlayer()
    plain.add('a')
    plain.add('b')
    await plain.player.play()
    await plain.player.next()
    assert.deepEqual(plain.control.unlockedBoth, [false, false])
    // a preload while a sound plays
    plain.add('c')
    await plain.player.loadSound('c')
    await plain.player.play()
    assert.equal(plain.control.unlockedBoth[plain.control.unlockedBoth.length - 1], true)
    await plain.restore()
    const faded = createTestPlayer({ fade: 300 })
    faded.add('a')
    await faded.player.play()
    assert.deepEqual(faded.control.unlockedBoth, [true])
    await faded.restore()
    const later = createTestPlayer()
    later.add('a')
    later.add('b')
    await later.player.play()
    later.player.setFade(200)
    await later.player.next()
    assert.deepEqual(later.control.unlockedBoth, [false, true])
    await later.restore()
})

test('play({ fade }) that resumes the current sound or starts one while nothing plays doesn\'t ask for the second audio element, a crossfade to another sound does', async () => {
    const t = createTestPlayer()
    t.add('a')
    t.add('b')
    await t.player.play({ whichSound: 'b', fade: 300 })
    await t.player.pause()
    await t.player.play({ fade: 300 })
    assert.deepEqual(t.control.unlockedBoth, [false, false])
    await t.player.play({ whichSound: 'a', fade: 300 })
    assert.deepEqual(t.control.unlockedBoth, [false, false, true])
    await t.restore()
})
