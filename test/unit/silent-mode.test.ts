import { test } from 'node:test'
import assert from 'node:assert/strict'
import { base64, createSilentElement, silentWavUrl } from '../../src/silent-mode.ts'

function fakeElements() {
    const created: { src: string, loop: boolean, plays: number, pauses: number, loads: number, playError: unknown }[] = []
    const createAudioElement = () => {
        const element = {
            src: '', loop: false, plays: 0, pauses: 0, loads: 0, playError: null as unknown,
            play() { this.plays++; return this.playError === null ? Promise.resolve() : Promise.reject(this.playError) },
            pause() { this.pauses++ },
            load() { this.loads++ },
            removeAttribute(name: string) { if (name === 'src') { this.src = '' } },
        }
        created.push(element)
        return element as unknown as HTMLAudioElement
    }
    return { created, environment: { createAudioElement } }
}

test('base64 encodes like the browsers do, with padding', () => {
    const bytes = (text: string) => [...text].map((char) => char.charCodeAt(0))
    assert.equal(base64(bytes('')), '')
    assert.equal(base64(bytes('f')), 'Zg==')
    assert.equal(base64(bytes('fo')), 'Zm8=')
    assert.equal(base64(bytes('foo')), 'Zm9v')
    assert.equal(base64([0, 255, 128, 63]), Buffer.from([0, 255, 128, 63]).toString('base64'))
})

test('the silent sound is a tenth of a second of silence in CD quality: iOS mixes Web Audio to the format of the audio element that plays with it', () => {
    const url = silentWavUrl()
    const prefix = 'data:audio/wav;base64,'
    assert.ok(url.startsWith(prefix))
    const wav = Buffer.from(url.slice(prefix.length), 'base64')
    assert.equal(wav.toString('latin1', 0, 4), 'RIFF')
    assert.equal(wav.readUInt32LE(4), wav.length - 8)
    assert.equal(wav.toString('latin1', 8, 16), 'WAVEfmt ')
    // PCM, stereo, 44.1 kHz, 16 bit
    assert.equal(wav.readUInt16LE(20), 1)
    assert.equal(wav.readUInt16LE(22), 2)
    assert.equal(wav.readUInt32LE(24), 44100)
    assert.equal(wav.readUInt32LE(28), 44100 * 4)
    assert.equal(wav.readUInt16LE(32), 4)
    assert.equal(wav.readUInt16LE(34), 16)
    assert.equal(wav.toString('latin1', 36, 40), 'data')
    const samples = wav.subarray(44)
    assert.equal(wav.readUInt32LE(40), samples.length)
    assert.ok(Math.abs(samples.length / (44100 * 4) - 0.1) < 0.001)
    assert.ok(samples.every((byte) => byte === 0))
})

test('a silent element plays in a loop during playback, pauses after it, goes away on dispose', async () => {
    const { created, environment } = fakeElements()
    const silent = createSilentElement(environment)
    silent.stop()
    assert.equal(created.length, 0)
    silent.start()
    silent.start()
    assert.equal(created.length, 1)
    const element = created[0] as (typeof created)[number]
    assert.equal(element.loop, true)
    assert.equal(element.src, silentWavUrl())
    assert.equal(element.plays, 2)
    silent.stop()
    assert.equal(element.pauses, 1)
    // a play() the browser refuses changes nothing
    element.playError = new Error('NotAllowedError')
    silent.start()
    await new Promise((resolve) => { setTimeout(resolve, 0) })
    silent.dispose()
    assert.equal(element.src, '')
    assert.equal(element.loads, 1)
    silent.dispose()
})
