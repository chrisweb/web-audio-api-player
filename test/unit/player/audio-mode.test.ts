import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createAudioModePlayer, cleanupAudioModePlayers } from '../helpers/audio-player.ts'
import { settle } from '../helpers/player.ts'
import {
    SOUND_STATE_PLAYING as PLAYING,
    SOUND_STATE_PAUSED as PAUSED,
    SOUND_STATE_STOPPED as STOPPED,
} from '../../../src/constants.ts'

afterEach(cleanupAudioModePlayers)

const sleep = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms) })

// the audio mode has two elements per channel: the one a new sound takes is never the current sound's

test('loadSound() of a third sound keeps the current sound, also while it is paused: the preloaded one goes', async () => {
    const t = createAudioModePlayer()
    const stopped: string[] = []
    const a = t.player.addSoundToQueue({ soundAttributes: { id: 'a', source: { url: 'a.mp3', codec: 'mp3' }, onStopped: () => stopped.push('a') } })
    const b = t.add('b')
    const c = t.add('c')
    await t.player.play()
    await t.player.loadSound(b)
    ;(a.audioElement as HTMLAudioElement).currentTime = 4
    await t.player.pause()
    await t.player.loadSound(c)
    assert.equal(a.state, PAUSED)
    // (the helper's elements move their time while they play, like a browser's)
    assert.ok(Math.abs(a.getCurrentTime() - 4) < 0.05, String(a.getCurrentTime()))
    assert.deepEqual(stopped, [])
    assert.equal(b.audioElement, null)
    await t.player.play()
    assert.equal(a.state, PLAYING)
    assert.ok(Math.abs(a.getCurrentTime() - 4) < 0.05, String(a.getCurrentTime()))
    await t.restore()
})

test('preloading two sounds while the current one still loads doesn\'t cancel its play()', async () => {
    const t = createAudioModePlayer()
    const menu = t.add('menu')
    const level1 = t.add('level1')
    const level2 = t.add('level2')
    const playing = t.player.play()
    const loading = [t.player.loadSound(level1), t.player.loadSound(level2)]
    await Promise.all([playing, ...loading])
    assert.equal(menu.state, PLAYING)
    assert.equal(t.player.getCurrentSound(), menu)
    assert.equal(level2.audioElement !== null, true)
    await t.restore()
})

test('a third crossfade takes the element of the sound that already fades out, the one that was audible plays on until the new one starts', async () => {
    const t = createAudioModePlayer()
    const a = t.add('a')
    const b = t.add('b')
    const c = t.add('c')
    await t.player.play()
    await t.player.play({ whichSound: 'b', fade: 400 })
    await sleep(200)
    // back to a halfway: b fades out, both still play when c comes
    await t.player.play({ whichSound: 'a', fade: 400 })
    await t.player.play({ whichSound: 'c', fade: 400 })
    // b lost its element, a fades out now
    assert.equal(b.state, STOPPED)
    assert.equal(a.state, PLAYING)
    assert.equal(c.state, PLAYING)
    await sleep(500)
    assert.deepEqual([a.state, b.state, c.state], [STOPPED, STOPPED, PLAYING])
    await settle()
    await t.restore()
})

test('loadSound() that takes the element of a sound that fades out halts it without onStopped, like the end of its fade', async () => {
    const t = createAudioModePlayer()
    const stopped: string[] = []
    const a = t.player.addSoundToQueue({ soundAttributes: { id: 'a', source: { url: 'a.mp3', codec: 'mp3' }, onStopped: () => stopped.push('a') } })
    t.add('b')
    const c = t.add('c')
    await t.player.play()
    await t.player.play({ whichSound: 'b', fade: 400 })
    await sleep(50)
    await t.player.loadSound(c)
    assert.equal(a.state, STOPPED)
    assert.deepEqual(stopped, [])
    await t.restore()
})

test('a plain playlist plays in one audio element, like before: the next song takes the element of the one that ended', async () => {
    const t = createAudioModePlayer()
    const a = t.add('a')
    const b = t.add('b')
    await t.player.play()
    const element = a.audioElement as HTMLAudioElement
    // the end of a: b comes next on its own
    element.onended?.({} as Event)
    await sleep(20)
    assert.equal(b.state, PLAYING)
    assert.equal(b.audioElement, element)
    await t.restore()
})

test('without a fade or a preload the first play() sets no data: URL (a Content-Security-Policy with media-src \'self\' stays quiet)', async () => {
    const t = createAudioModePlayer()
    t.add('a')
    t.add('b')
    await t.player.play()
    await t.player.next()
    assert.deepEqual(t.sources.filter((source) => source.startsWith('data:')), [])
    await t.restore()
})

test('with a crossfade the second element gets warmed in the user interaction: the fade option, or a play() with a fade', async () => {
    const withOption = createAudioModePlayer({ fade: 500 })
    withOption.add('a')
    await withOption.player.play()
    assert.equal(withOption.sources.filter((source) => source.startsWith('data:')).length, 1)
    await withOption.restore()
    const withPlay = createAudioModePlayer()
    withPlay.add('a')
    withPlay.add('b')
    await withPlay.player.play()
    assert.deepEqual(withPlay.sources.filter((source) => source.startsWith('data:')), [])
    await withPlay.player.play({ whichSound: 'b', fade: 300 })
    assert.equal(withPlay.sources.filter((source) => source.startsWith('data:')).length, 1)
    await withPlay.restore()
})
