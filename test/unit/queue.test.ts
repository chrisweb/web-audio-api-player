import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createQueue, addToQueue, resolveSound, withCurrentIndex } from '../../src/queue.ts'
import { PlayerError } from '../../src/errors.ts'
import type { SoundId } from '../../src/types.ts'

interface Item { id: SoundId }
const items = (...ids: SoundId[]): Item[] => ids.map((id) => ({ id }))
const ids = (queue: { items: readonly Item[] }): SoundId[] => queue.items.map((item) => item.id)
const queueOf = (...soundIds: SoundId[]) => addToQueue(createQueue<Item>(), items(...soundIds), 'append')

test('an empty queue resolves nothing', () => {
    const queue = createQueue<Item>()
    assert.equal(queue.currentIndex, 0)
    for (const which of ['current', 'next', 'previous', 'first', 'last', 'a'] as const) {
        assert.equal(resolveSound(queue, which, true), null, which)
    }
})

test('next at the end: nothing without loop, the first sound with loop', () => {
    const queue = withCurrentIndex(queueOf('a', 'b'), 1)
    assert.equal(resolveSound(queue, 'next', false), null)
    assert.deepEqual(resolveSound(queue, 'next', true), { item: { id: 'a' }, index: 0 })
    assert.deepEqual(resolveSound(withCurrentIndex(queue, 0), 'next', false), { item: { id: 'b' }, index: 1 })
})

test('previous at the start: nothing without loop, the last sound with loop', () => {
    const queue = queueOf('a', 'b', 'c')
    assert.equal(resolveSound(queue, 'previous', false), null)
    assert.deepEqual(resolveSound(queue, 'previous', true), { item: { id: 'c' }, index: 2 })
    assert.deepEqual(resolveSound(withCurrentIndex(queue, 2), 'previous', false), { item: { id: 'b' }, index: 1 })
})

test('current, first, last and by id', () => {
    const queue = withCurrentIndex(queueOf('a', 2, 'c'), 1)
    assert.deepEqual(resolveSound(queue, 'current', false), { item: { id: 2 }, index: 1 })
    assert.deepEqual(resolveSound(queue, 'first', false), { item: { id: 'a' }, index: 0 })
    assert.deepEqual(resolveSound(queue, 'last', false), { item: { id: 'c' }, index: 2 })
    assert.deepEqual(resolveSound(queue, 'c', false), { item: { id: 'c' }, index: 2 })
    assert.deepEqual(resolveSound(queue, 2, false), { item: { id: 2 }, index: 1 })
    assert.equal(resolveSound(queue, '2', false), null)
    assert.equal(resolveSound(queue, 'unknown', false), null)
})

test('append keeps the order of several sounds', () => {
    assert.deepEqual(ids(addToQueue(queueOf('a'), items('b', 'c'), 'append')), ['a', 'b', 'c'])
})

test('prepend keeps the current sound current', () => {
    const queue = addToQueue(withCurrentIndex(queueOf('a', 'b'), 1), items('x', 'y'), 'prepend')
    assert.deepEqual(ids(queue), ['x', 'y', 'a', 'b'])
    assert.equal(queue.currentIndex, 3)
    assert.equal(addToQueue(createQueue<Item>(), items('x'), 'prepend').currentIndex, 0)
})

test('insert after a sound', () => {
    const afterCurrent = addToQueue(withCurrentIndex(queueOf('a', 'b', 'c'), 1), items('x'), { afterSoundId: 'b' })
    assert.deepEqual(ids(afterCurrent), ['a', 'b', 'x', 'c'])
    assert.equal(afterCurrent.currentIndex, 1)
    const beforeCurrent = addToQueue(withCurrentIndex(queueOf('a', 'b', 'c'), 2), items('x', 'y'), { afterSoundId: 'a' })
    assert.deepEqual(ids(beforeCurrent), ['a', 'x', 'y', 'b', 'c'])
    assert.equal(beforeCurrent.currentIndex, 4)
})

test('insert after an unknown sound throws', () => {
    assert.throws(() => addToQueue(queueOf('a'), items('x'), { afterSoundId: 'nope' }), (error: unknown) => error instanceof PlayerError && error.code === 'invalid_argument')
})

test('a duplicate id throws', () => {
    assert.throws(() => addToQueue(queueOf('a'), items('a'), 'append'), { code: 'invalid_argument' })
    assert.throws(() => addToQueue(createQueue<Item>(), items('x', 'x'), 'append'), { code: 'invalid_argument' })
})

test('the queue is immutable', () => {
    const queue = queueOf('a')
    const longer = addToQueue(queue, items('b'), 'append')
    assert.deepEqual(ids(queue), ['a'])
    assert.notEqual(queue, longer)
    assert.equal(withCurrentIndex(longer, 1).currentIndex, 1)
    assert.equal(longer.currentIndex, 0)
})
