import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chooseSource, codecMimeTypes } from '../../src/sources.ts'
import { PlayerError } from '../../src/errors.ts'

// a browser that plays mp3 and ogg vorbis, nothing else
const playsMp3AndOgg = (mimeType: string): string =>
    mimeType === 'audio/mpeg; codecs="mp3"' || mimeType === 'audio/ogg; codecs="vorbis"' ? 'maybe' : ''
const playsOnlyMp3 = (mimeType: string): string => mimeType === 'audio/mpeg; codecs="mp3"' ? 'probably' : 'no'

const mp3 = { url: 'a.mp3', codec: 'mp3' }
const ogg = { url: 'a.ogg', codec: 'ogg' }

test('the first supported source wins', () => {
    assert.deepEqual(chooseSource([mp3, ogg], '', playsMp3AndOgg, 's'), { url: 'a.mp3', codec: 'mp3' })
})

test('a preferred supported source wins over the first', () => {
    assert.deepEqual(chooseSource([mp3, { ...ogg, isPreferred: true }], '', playsMp3AndOgg, 's'), { url: 'a.ogg', codec: 'ogg' })
})

test('a preferred but unsupported source is skipped', () => {
    assert.deepEqual(chooseSource([mp3, { ...ogg, isPreferred: true }], '', playsOnlyMp3, 's'), { url: 'a.mp3', codec: 'mp3' })
})

test('the base url is prepended', () => {
    assert.equal(chooseSource([mp3], '/music/', playsMp3AndOgg, 's').url, '/music/a.mp3')
})

test('no supported source throws', () => {
    assert.throws(() => chooseSource([ogg], '', playsOnlyMp3, 'song1'), (error: unknown) => {
        assert.ok(error instanceof PlayerError)
        assert.equal(error.code, 'no_supported_source')
        assert.equal(error.soundId, 'song1')
        return true
    })
})

test('no source at all throws', () => {
    assert.throws(() => chooseSource([], '', playsMp3AndOgg, 's'), { code: 'no_supported_source' })
})

test('an unknown codec throws', () => {
    assert.throws(() => chooseSource([{ url: 'a.xyz', codec: 'xyz' }], '', playsMp3AndOgg, 's'), { code: 'unknown_codec' })
    assert.throws(() => codecMimeTypes('xyz'), (error: unknown) => error instanceof PlayerError && error.code === 'unknown_codec')
})

test('a source without codec is used', () => {
    assert.deepEqual(chooseSource([{ url: 'a.mp3' }], '', playsOnlyMp3, 's'), { url: 'a.mp3', codec: null })
})

test('every 5.x codec has mime types', () => {
    for (const codec of ['ogg', 'oga', 'mp3', 'opus', 'wav', 'm4a', 'm4p', 'caf', 'aac', 'weba', 'webm', 'flac']) {
        assert.ok(codecMimeTypes(codec).length > 0, codec)
    }
    assert.deepEqual(codecMimeTypes('opus'), ['audio/ogg; codecs="opus"', 'audio/webm; codecs="opus"'])
})
