import { PlayerError } from './errors.ts'

// the same localStorage key as in 5.x, so the volume users chose is kept
export const VOLUME_STORAGE_KEY = 'WebAudioAPIPlayerVolume'

export interface VolumeStorage {
    getItem(key: string): string | null
    setItem(key: string, value: string): void
}

function isValidVolume(volume: unknown): volume is number {
    return typeof volume === 'number' && Number.isFinite(volume) && volume >= 0 && volume <= 100
}

function readStoredVolume(storage: VolumeStorage): number | null {
    try {
        const stored = storage.getItem(VOLUME_STORAGE_KEY)
        if (stored === null || stored.trim() === '') {
            return null
        }
        const volume = Number(stored)
        return isValidVolume(volume) ? volume : null
    } catch {
        // storage access can throw (privacy settings, sandboxed frames)
        return null
    }
}

// a stored volume wins when persistVolume is on, otherwise the default volume
export function readInitialVolume(defaultVolume: number, persistVolume: boolean, storage: VolumeStorage | null): number {
    if (persistVolume && storage !== null) {
        const stored = readStoredVolume(storage)
        if (stored !== null) {
            return stored
        }
    }
    return defaultVolume
}

export function storeVolume(storage: VolumeStorage | null, volume: number): void {
    if (storage === null) {
        return
    }
    try {
        storage.setItem(VOLUME_STORAGE_KEY, String(volume))
    } catch {
        // storage can be full or blocked (Safari private mode), the volume just isn't kept
    }
}

export function assertVolume(volume: number): void {
    if (!isValidVolume(volume)) {
        throw new PlayerError('invalid_argument', `the volume must be a number from 0 to 100, got ${String(volume)}`)
    }
}

export function volumeToGain(volume: number): number {
    return volume / 100
}
