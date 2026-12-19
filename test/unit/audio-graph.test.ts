import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AudioContext as MockAudioContext } from 'standardized-audio-context-mock'
import { createAudioGraph } from '../../src/audio-graph.ts'
import { browserEnvironment } from '../../src/environment.ts'
import { installBrowser } from './helpers/browser.ts'

const options = { gain: 0.8, volumeTransitionTime: 100 }

test('the graph creates its context lazily, resumes it and closes it on dispose', async () => {
    const browser = installBrowser()
    const graph = createAudioGraph(browserEnvironment(browser.globals), options)
    const context = await graph.getContext()
    assert.equal(context.state, 'running')
    assert.equal(await graph.getContext(), context)
    await graph.dispose()
    assert.equal(context.state, 'closed')
    await browser.restore()
})

test('a closed context gets replaced', async () => {
    const browser = installBrowser()
    const graph = createAudioGraph(browserEnvironment(browser.globals), options)
    const context = await graph.getContext()
    await context.close()
    assert.notEqual(await graph.getContext(), context)
    await graph.dispose()
    await browser.restore()
})

test('an injected context is used and never closed', async () => {
    const browser = installBrowser()
    const injected = new MockAudioContext() as unknown as AudioContext
    const graph = createAudioGraph(browserEnvironment(browser.globals), { ...options, audioContext: injected })
    assert.equal(await graph.getContext(), injected)
    await graph.dispose()
    assert.notEqual(injected.state, 'closed')
    await browser.restore()
})

test('a context without resume and suspend works', async () => {
    const browser = installBrowser({ withoutResume: true })
    const graph = createAudioGraph(browserEnvironment(browser.globals), options)
    const context = await graph.getContext()
    await graph.freeze()
    await graph.unlock()
    assert.equal(context.resume, undefined)
    await graph.dispose()
    await browser.restore()
})

test('the master gain starts at the initial gain, setGain uses a transition', async () => {
    const browser = installBrowser()
    const graph = createAudioGraph(browserEnvironment(browser.globals), options)
    await graph.setGain(0.5)
    const masterGain = await graph.getMasterGain()
    assert.equal(masterGain.gain.value, 0.5)
    assert.equal(await graph.getMasterGain(), masterGain)
    const calls: number[][] = []
    masterGain.gain.setTargetAtTime = (value: number, startTime: number, timeConstant: number) => {
        calls.push([value, startTime, timeConstant])
        return masterGain.gain
    }
    await graph.setGain(0.25)
    assert.deepEqual(calls, [[0.25, 0, 0.1]])
    await graph.dispose()
    await browser.restore()
})

test('freeze suspends a running context', async () => {
    const browser = installBrowser()
    const graph = createAudioGraph(browserEnvironment(browser.globals), options)
    await graph.freeze()
    const context = await graph.getContext()
    await graph.freeze()
    assert.equal(context.state, 'suspended')
    await graph.dispose()
    await browser.restore()
})

test('unlock plays a silent buffer, a context that stays suspended is not allowed', async () => {
    const browser = installBrowser()
    const graph = createAudioGraph(browserEnvironment(browser.globals), options)
    await graph.unlock()
    const context = await graph.getContext()
    assert.equal(context.state, 'running')
    await graph.dispose()
    const locked = new MockAudioContext() as unknown as AudioContext
    locked.resume = () => Promise.resolve()
    const lockedGraph = createAudioGraph(browserEnvironment(browser.globals), { ...options, audioContext: locked })
    await assert.rejects(lockedGraph.unlock(), { name: 'PlayerError', code: 'play_not_allowed' })
    await browser.restore()
})
