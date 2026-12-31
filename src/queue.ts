import { PlayerError } from './errors.ts'
import type { SoundId, WhereInQueue } from './types.ts'

// an immutable queue: every function returns a new queue
export interface Queue<T extends { id: SoundId }> {
    readonly items: readonly T[]
    readonly currentIndex: number
}

export type QueuePosition = WhereInQueue | { afterSoundId: SoundId }

export type WhichInQueue = SoundId | 'current' | 'next' | 'previous' | 'first' | 'last'

export interface ResolvedSound<T> {
    item: T
    index: number
}

export function createQueue<T extends { id: SoundId }>(): Queue<T> {
    return { items: [], currentIndex: 0 }
}

function assertUniqueIds<T extends { id: SoundId }>(existing: readonly T[], added: readonly T[]): void {
    const seen = new Set<SoundId>(existing.map((item) => item.id))
    for (const item of added) {
        if (seen.has(item.id)) {
            throw new PlayerError('invalid_argument', `a sound with the id "${String(item.id)}" is already in the queue`, { soundId: item.id })
        }
        seen.add(item.id)
    }
}

export function addToQueue<T extends { id: SoundId }>(queue: Queue<T>, items: readonly T[], where: QueuePosition): Queue<T> {
    assertUniqueIds(queue.items, items)
    if (where === 'append') {
        return { items: [...queue.items, ...items], currentIndex: queue.currentIndex }
    }
    if (where === 'prepend') {
        // the current sound stays the current one, unless the queue was empty
        const currentIndex = queue.items.length > 0 ? queue.currentIndex + items.length : 0
        return { items: [...items, ...queue.items], currentIndex }
    }
    const afterIndex = queue.items.findIndex((item) => item.id === where.afterSoundId)
    if (afterIndex === -1) {
        throw new PlayerError('invalid_argument', `there is no sound with the id "${String(where.afterSoundId)}" in the queue`, { soundId: where.afterSoundId })
    }
    const insertAt = afterIndex + 1
    const currentIndex = insertAt <= queue.currentIndex ? queue.currentIndex + items.length : queue.currentIndex
    return { items: [...queue.items.slice(0, insertAt), ...items, ...queue.items.slice(insertAt)], currentIndex }
}

export function withCurrentIndex<T extends { id: SoundId }>(queue: Queue<T>, index: number): Queue<T> {
    return { items: queue.items, currentIndex: index }
}

function resolvedAt<T>(items: readonly T[], index: number): ResolvedSound<T> | null {
    const item = items[index]
    return item === undefined ? null : { item, index }
}

export function resolveSound<T extends { id: SoundId }>(queue: Queue<T>, which: WhichInQueue, loopQueue: boolean): ResolvedSound<T> | null {
    const { items, currentIndex } = queue
    const lastIndex = items.length - 1
    switch (which) {
        case 'current':
            return resolvedAt(items, currentIndex)
        case 'next':
            return currentIndex < lastIndex ? resolvedAt(items, currentIndex + 1) : (loopQueue ? resolvedAt(items, 0) : null)
        case 'previous':
            return currentIndex > 0 ? resolvedAt(items, currentIndex - 1) : (loopQueue ? resolvedAt(items, lastIndex) : null)
        case 'first':
            return resolvedAt(items, 0)
        case 'last':
            return resolvedAt(items, lastIndex)
        default:
            return resolvedAt(items, items.findIndex((item) => item.id === which))
    }
}
