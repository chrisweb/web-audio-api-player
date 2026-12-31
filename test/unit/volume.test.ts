import { test } from 'node:test'
import assert from 'node:assert/strict'
import { VOLUME_STORAGE_KEY, readInitialVolume, storeVolume, assertVolume, volumeToGain } from '../../src/volume.ts'
import type { VolumeStorage } from '../../src/volume.ts'

function memoryStorage(initial: Record<string, string> = {}): VolumeStorage & { values: Record<string, string> } {
    const values = { ...initial }
    return {
        values,
        getItem: (key) => values[key] ?? null,
        setItem: (key, value) => { values[key] = value },
    }
}

const throwingStorage: VolumeStorage = {
    getItem: () => { throw new Error('SecurityError') },
    setItem: () => { throw new Error('QuotaExceededError') },
}

test('the storage key stays the 5.x one', () => {
    assert.equal(VOLUME_STORAGE_KEY, 'WebAudioAPIPlayerVolume')
})

test('nothing stored: the default volume', () => {
    assert.equal(readInitialVolume(80, true, memoryStorage()), 80)
})

test('a stored volume wins when persistVolume is on', () => {
    assert.equal(readInitialVolume(80, true, memoryStorage({ [VOLUME_STORAGE_KEY]: '30' })), 30)
    assert.equal(readInitialVolume(80, true, memoryStorage({ [VOLUME_STORAGE_KEY]: '42.5' })), 42.5)
})

test('an invalid stored volume falls back to the default', () => {
    for (const stored of ['garbage', '', '150', '-1', 'NaN']) {
        assert.equal(readInitialVolume(80, true, memoryStorage({ [VOLUME_STORAGE_KEY]: stored })), 80, stored)
    }
})

test('persistVolume off ignores the storage', () => {
    assert.equal(readInitialVolume(80, false, memoryStorage({ [VOLUME_STORAGE_KEY]: '30' })), 80)
})

test('no storage or a storage that throws', () => {
    assert.equal(readInitialVolume(70, true, null), 70)
    assert.equal(readInitialVolume(70, true, throwingStorage), 70)
    assert.doesNotThrow(() => storeVolume(throwingStorage, 50))
    assert.doesNotThrow(() => storeVolume(null, 50))
})

test('storeVolume writes the volume', () => {
    const storage = memoryStorage()
    storeVolume(storage, 55)
    assert.equal(storage.values[VOLUME_STORAGE_KEY], '55')
})

test('assertVolume accepts 0 to 100 only', () => {
    for (const valid of [0, 50, 100, 12.5]) {
        assert.doesNotThrow(() => assertVolume(valid), String(valid))
    }
    for (const invalid of [-1, 101, Number.NaN, Number.POSITIVE_INFINITY, '50' as unknown as number]) {
        assert.throws(() => assertVolume(invalid), { name: 'PlayerError', code: 'invalid_argument' }, String(invalid))
    }
})

test('volumeToGain', () => {
    assert.equal(volumeToGain(80), 0.8)
    assert.equal(volumeToGain(0), 0)
})
