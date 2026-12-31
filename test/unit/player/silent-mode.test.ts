import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createTestPlayer, cleanupPlayers, settle } from '../helpers/player.ts'
import { PLAYER_MODE_AJAX, PLAYER_MODE_AUDIO, PLAYER_MODE_FETCH } from '../../../src/constants.ts'
import type { Environment } from '../../../src/environment.ts'
import type { PlayerMode } from '../../../src/types.ts'

afterEach(cleanupPlayers)

interface FakeElement {
    src: string
    loop: boolean
    playing: boolean
    plays: number
}

// an iPhone: with or without Safari's audio session (16.4), the audio elements it creates
function iPhone(options: { audioSession: boolean, appleMobile?: boolean }) {
    const sessionTypes: string[] = []
    const elements: FakeElement[] = []
    const change = (environment: Environment): Environment => ({
        ...environment,
        isAppleMobile: options.appleMobile ?? true,
        setAudioSessionType: (type) => {
            sessionTypes.push(type)
            return options.audioSession
        },
        createAudioElement: () => {
            const element = {
                src: '',
                loop: false,
                playing: false,
                plays: 0,
                play() {
                    this.plays++
                    this.playing = true
                    return Promise.resolve()
                },
                pause() { this.playing = false },
                load() {},
                removeAttribute(name: string) {
                    if (name === 'src') {
                        this.src = ''
                    }
                },
            }
            elements.push(element)
            return element as unknown as HTMLAudioElement
        },
    })
    return { sessionTypes, elements, change }
}

test('play() declares the page\'s audio as media playback during the user interaction (Safari 16.4: it plays in the silent mode of iOS), playInSilentMode false declares it ambient', async () => {
    const phone = iPhone({ audioSession: true })
    const t = createTestPlayer({ loadPlayerMode: PLAYER_MODE_AJAX }, {}, phone.change)
    // creating a player and playing an empty queue change nothing
    assert.equal(await t.player.play(), null)
    assert.deepEqual(phone.sessionTypes, [])
    t.add('a')
    const playing = t.player.play()
    assert.deepEqual(phone.sessionTypes, ['playback'])
    await playing
    // the audio session is enough, no silent element
    assert.equal(phone.elements.length, 0)
    await t.restore()

    const ambient = iPhone({ audioSession: true })
    const game = createTestPlayer({ loadPlayerMode: PLAYER_MODE_AUDIO, playInSilentMode: false }, {}, ambient.change)
    game.add('a')
    await game.player.play()
    assert.ok(ambient.sessionTypes.length > 0)
    assert.ok(ambient.sessionTypes.every((type) => type === 'ambient'))
    await game.restore()
})

test('iOS before 16.4 (no audio session), ajax and fetch mode: a silent audio element plays while a sound plays, started during the user interaction', async () => {
    const modes: PlayerMode[] = [PLAYER_MODE_AJAX, PLAYER_MODE_FETCH]
    for (const loadPlayerMode of modes) {
        const phone = iPhone({ audioSession: false })
        const t = createTestPlayer({ loadPlayerMode }, {}, phone.change)
        t.add('a')
        t.add('b')
        t.control.manualLoads = true
        const playing = t.player.play()
        // before the sound loaded: iOS lets an audio element start only during the user interaction
        assert.equal(phone.elements.length, 1)
        const element = phone.elements[0] as FakeElement
        assert.equal(element.playing, true)
        assert.equal(element.loop, true)
        assert.ok(element.src.startsWith('data:audio/wav;base64,'))
        t.control.finishLoad('a')
        await playing
        assert.equal(element.playing, true)
        await t.player.pause()
        assert.equal(element.playing, false)
        await t.player.play()
        assert.equal(element.playing, true)
        await t.player.stop()
        assert.equal(element.playing, false)
        // the next sound plays on its own, the last one ends the playback
        t.control.manualLoads = false
        await t.player.play()
        t.control.end('a')
        await settle()
        assert.equal(element.playing, true)
        t.control.end('b')
        await settle()
        assert.equal(element.playing, false)
        // unlocking during a user interaction unlocks the element too, without playing on
        const plays = element.plays
        await t.player.manuallyUnlockAudio()
        assert.equal(element.plays, plays + 1)
        assert.equal(element.playing, false)
        assert.equal(phone.elements.length, 1)
        await t.player.disconnect()
        assert.equal(element.src, '')
        await t.restore()
    }
})

test('iOS before 16.4: a preload that fails while another sound plays leaves the silent element playing', async () => {
    const phone = iPhone({ audioSession: false })
    const t = createTestPlayer({ loadPlayerMode: PLAYER_MODE_AJAX }, {}, phone.change)
    t.add('a')
    t.add('b')
    await t.player.play()
    t.control.manualLoads = true
    const loading = t.player.loadSound('b')
    t.control.failLoad('b', new Error('offline'))
    await assert.rejects(loading)
    assert.equal(phone.elements[0]?.playing, true)
    await t.restore()
})

test('no silent element in the audio element mode (an element already plays like media), on other devices, with playInSilentMode false', async () => {
    const cases: { loadPlayerMode: PlayerMode, appleMobile: boolean, playInSilentMode?: boolean }[] = [
        { loadPlayerMode: PLAYER_MODE_AUDIO, appleMobile: true },
        { loadPlayerMode: PLAYER_MODE_AJAX, appleMobile: false },
        { loadPlayerMode: PLAYER_MODE_AJAX, appleMobile: true, playInSilentMode: false },
    ]
    for (const { loadPlayerMode, appleMobile, playInSilentMode } of cases) {
        const phone = iPhone({ audioSession: false, appleMobile })
        const t = createTestPlayer({ loadPlayerMode, playInSilentMode }, {}, phone.change)
        t.add('a')
        await t.player.play()
        await t.player.manuallyUnlockAudio()
        assert.equal(phone.elements.length, 0, `${loadPlayerMode}, appleMobile ${String(appleMobile)}`)
        await t.restore()
    }
})

test('iOS before 16.4: manuallyUnlockAudio() while a sound plays leaves the silent element playing', async () => {
    const phone = iPhone({ audioSession: false })
    const t = createTestPlayer({ loadPlayerMode: PLAYER_MODE_AJAX }, {}, phone.change)
    t.add('a')
    await t.player.play()
    await t.player.manuallyUnlockAudio()
    assert.equal(phone.elements[0]?.playing, true)
    await t.restore()
})

test('iOS before 16.4: a play() that fails pauses the silent element it started', async () => {
    const phone = iPhone({ audioSession: false })
    const t = createTestPlayer({ loadPlayerMode: PLAYER_MODE_AJAX }, {}, phone.change)
    t.add('a')
    t.control.nextStartError = new Error('the start failed')
    await assert.rejects(t.player.play())
    assert.equal(phone.elements[0]?.playing, false)
    await t.restore()
})

test('iOS before 16.4: a play() the browser doesn\'t allow pauses the silent element it started, also for a sound that loaded before', async () => {
    const phone = iPhone({ audioSession: false })
    const t = createTestPlayer({ loadPlayerMode: PLAYER_MODE_AJAX }, {}, (environment) => ({ ...phone.change(environment), isAudioAllowed: () => false }))
    t.add('a')
    await t.player.loadSound('a')
    await assert.rejects(t.player.play(), { name: 'PlayerError', code: 'play_not_allowed' })
    assert.equal(phone.elements[0]?.playing, false)
    await t.restore()
})
