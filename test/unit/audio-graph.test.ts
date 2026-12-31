import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AudioContext as MockAudioContext } from 'standardized-audio-context-mock'
import { createAudioGraph } from '../../src/audio-graph.ts'
import { browserEnvironment } from '../../src/environment.ts'
import { installBrowser } from './helpers/browser.ts'

const options = { gain: 0.8, volumeTransitionTime: 100, resumeTimeout: 1000 }

// like Chrome and Firefox without a user gesture: resume() stays pending until there is one
function lockedContext(): AudioContext {
    const context = new MockAudioContext() as unknown as AudioContext
    context.resume = () => new Promise(() => {})
    return context
}

test('the graph creates its context lazily without starting it, resume() starts it, dispose closes it', async () => {
    const browser = installBrowser()
    const graph = createAudioGraph(browserEnvironment(browser.globals), options)
    const context = await graph.getContext()
    assert.equal(context.state, 'suspended')
    assert.equal(await graph.getContext(), context)
    assert.equal(await graph.resume(), context)
    assert.equal(context.state, 'running')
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

test('resume() of a context the browser keeps locked rejects with play_not_allowed instead of waiting for a user gesture', async () => {
    const browser = installBrowser()
    const locked = lockedContext()
    const graph = createAudioGraph(browserEnvironment(browser.globals), { ...options, audioContext: locked, resumeTimeout: 20 })
    await assert.rejects(graph.resume(), { name: 'PlayerError', code: 'play_not_allowed' })
    await assert.rejects(graph.unlock(), { name: 'PlayerError', code: 'play_not_allowed' })
    // browsers that reject resume()
    locked.resume = () => Promise.reject(new DOMException('not allowed', 'NotAllowedError'))
    await assert.rejects(graph.resume(), { name: 'PlayerError', code: 'play_not_allowed' })
    // a user gesture later unlocks it
    Reflect.deleteProperty(locked, 'resume')
    assert.equal(await graph.resume(), locked)
    assert.equal(locked.state, 'running')
    await graph.dispose()
    await browser.restore()
})

test('a locked context still decodes and builds nodes: getContext() and getMasterGain() never wait for a user gesture', async () => {
    const browser = installBrowser()
    const locked = lockedContext()
    const graph = createAudioGraph(browserEnvironment(browser.globals), { ...options, audioContext: locked, resumeTimeout: 60000 })
    assert.equal(await graph.getContext(), locked)
    const masterGain = await graph.getMasterGain()
    assert.equal(masterGain.gain.value, 0.8)
    assert.equal(locked.state, 'suspended')
    await graph.dispose()
    await browser.restore()
})

test('a resume() that takes a moment is waited for', async () => {
    const browser = installBrowser()
    const slow = new MockAudioContext() as unknown as AudioContext
    const resume = slow.resume.bind(slow)
    slow.resume = () => new Promise((resolve) => { setTimeout(() => resolve(resume()), 10) })
    const graph = createAudioGraph(browserEnvironment(browser.globals), { ...options, audioContext: slow })
    assert.equal(await graph.resume(), slow)
    assert.equal(slow.state, 'running')
    await graph.dispose()
    await browser.restore()
})

test('a browser that says audio is allowed: resume() waits for a context that needs longer to start', async () => {
    const browser = installBrowser()
    const slow = new MockAudioContext() as unknown as AudioContext
    const resume = slow.resume.bind(slow)
    // like Firefox while it opens a slow audio output
    slow.resume = () => new Promise((resolve) => { setTimeout(() => resolve(resume()), 50) })
    const environment = { ...browserEnvironment(browser.globals), isAudioAllowed: () => true }
    const graph = createAudioGraph(environment, { ...options, audioContext: slow, resumeTimeout: 10 })
    assert.equal(await graph.resume(), slow)
    assert.equal(slow.state, 'running')
    await graph.dispose()
    await browser.restore()
})

test('a browser that says audio is not allowed: resume() rejects right away', async () => {
    const browser = installBrowser()
    const environment = { ...browserEnvironment(browser.globals), isAudioAllowed: () => false }
    const graph = createAudioGraph(environment, { ...options, audioContext: lockedContext(), resumeTimeout: 60000 })
    const outcome = await Promise.race([
        graph.resume().then(() => 'resolved', (error: { code: string }) => error.code),
        new Promise((resolve) => { setTimeout(() => resolve('still waiting'), 200) }),
    ])
    assert.equal(outcome, 'play_not_allowed')
    await graph.dispose()
    await browser.restore()
})

test('a resume() while a suspend() is still pending ends with a running context (stop(); play() without await)', async () => {
    const browser = installBrowser()
    const context = new MockAudioContext() as unknown as AudioContext
    const graph = createAudioGraph(browserEnvironment(browser.globals), { ...options, audioContext: context })
    await graph.resume()
    assert.equal(context.state, 'running')
    // like a browser: suspend() and resume() run in the order they were called, and the state
    // changes only when suspend() has finished (Firefox takes a while)
    const suspend = context.suspend.bind(context)
    const resume = context.resume.bind(context)
    let queue = Promise.resolve()
    context.suspend = () => (queue = queue.then(() => new Promise((resolve) => { setTimeout(resolve, 20) })).then(() => suspend()))
    context.resume = () => (queue = queue.then(() => resume()))
    const freezing = graph.freeze()
    await graph.resume()
    await freezing
    assert.equal(context.state, 'running')
    await graph.dispose()
    await browser.restore()
})
