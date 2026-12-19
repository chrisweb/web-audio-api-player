import { test } from 'node:test'
import assert from 'node:assert/strict'

// proves that node runs the typescript test files directly (type stripping)
test('node runs typescript tests', () => {
    const answer: number = 42
    assert.equal(answer, 42)
})
