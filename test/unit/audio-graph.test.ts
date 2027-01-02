import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AudioContext as MockAudioContext } from 'standardized-audio-context-mock'
import { createAudioGraph, createChannelGraph } from '../../src/audio-graph.ts'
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
    // the graph's own context (an injected one never gets suspended)
    const graph = createAudioGraph({ ...browserEnvironment(browser.globals), createAudioContext: () => context }, options)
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

// the buffer sources a context started, with the node each one connected to
function watchSilentSamples(context: AudioContext): { buffer: AudioBuffer | null, connectedTo: unknown }[] {
    const started: { buffer: AudioBuffer | null, connectedTo: unknown }[] = []
    const createBufferSource = context.createBufferSource.bind(context)
    context.createBufferSource = () => {
        const source = createBufferSource()
        let connectedTo: unknown = null
        const connect = source.connect.bind(source) as (destination: AudioNode) => AudioNode
        source.connect = ((destination: AudioNode) => {
            connectedTo = destination
            return connect(destination)
        }) as typeof source.connect
        const start = source.start.bind(source)
        source.start = (...args: Parameters<typeof source.start>) => {
            started.push({ buffer: source.buffer, connectedTo })
            start(...args)
        }
        return source
    }
    return started
}

test('resume() of a context that is not running starts a one sample silent buffer in the same instant: iOS opens the speaker for Web Audio only for a sound started during the user interaction', async () => {
    const browser = installBrowser()
    const context = new MockAudioContext() as unknown as AudioContext
    // (the mock creates a new destination object on every access)
    Object.defineProperty(context, 'destination', { value: context.destination })
    const started = watchSilentSamples(context)
    const graph = createAudioGraph(browserEnvironment(browser.globals), { ...options, audioContext: context })
    const resuming = graph.resume()
    // before anything awaited
    assert.equal(started.length, 1)
    assert.equal(started[0]?.buffer?.length, 1)
    assert.equal(started[0]?.connectedTo, context.destination)
    await resuming
    // a running context needs none
    await graph.resume()
    await graph.unlock()
    assert.equal(started.length, 1)
    // unlock() of a suspended context plays it in the same instant too
    await context.suspend()
    const unlocking = graph.unlock()
    assert.equal(started.length, 2)
    await unlocking
    await graph.dispose()
    await browser.restore()
})

test('freeze() never suspends an injected context: the app may play its own sounds on it', async () => {
    const browser = installBrowser()
    const injected = new MockAudioContext() as unknown as AudioContext
    const graph = createAudioGraph(browserEnvironment(browser.globals), { ...options, audioContext: injected })
    await graph.resume()
    await graph.freeze()
    assert.equal(injected.state, 'running')
    await graph.dispose()
    assert.equal(injected.state, 'running')
    await browser.restore()
})

// the gain nodes a context created, with the nodes each one got connected to and whether it got disconnected
function watchGains(context: AudioContext): { node: GainNode, connectedTo: unknown[], disconnected: boolean, ramps: number[] }[] {
    const gains: { node: GainNode, connectedTo: unknown[], disconnected: boolean, ramps: number[] }[] = []
    const createGain = context.createGain.bind(context)
    context.createGain = () => {
        const node = createGain()
        const entry = { node, connectedTo: [] as unknown[], disconnected: false, ramps: [] as number[] }
        const connect = node.connect.bind(node) as (destination: AudioNode) => AudioNode
        node.connect = ((destination: AudioNode) => {
            entry.connectedTo.push(destination)
            return connect(destination)
        }) as typeof node.connect
        const disconnect = node.disconnect.bind(node) as () => void
        node.disconnect = (() => {
            entry.disconnected = true
            disconnect()
        }) as typeof node.disconnect
        const setTargetAtTime = node.gain.setTargetAtTime.bind(node.gain)
        node.gain.setTargetAtTime = (target: number, startTime: number, timeConstant: number) => {
            entry.ramps.push(target)
            return setTargetAtTime(target, startTime, timeConstant)
        }
        gains.push(entry)
        return node
    }
    return gains
}

test('a channel graph connects every sound output to its channel gain, and the channel gain to the master gain, created on first use', async () => {
    const browser = installBrowser()
    const context = new MockAudioContext() as unknown as AudioContext
    const gains = watchGains(context)
    const graph = createAudioGraph(browserEnvironment(browser.globals), { ...options, audioContext: context })
    const master = await graph.getMasterGain()
    const channel = createChannelGraph(graph, { gain: 0.5, volumeTransitionTime: 100 })
    // nothing before the first sound
    assert.equal(gains.length, 1)
    const a = {}
    const b = {}
    const [outputA, sameA] = await Promise.all([channel.getSoundOutput(a), channel.getSoundOutput(a)])
    assert.equal(outputA, sameA)
    const outputB = await channel.getSoundOutput(b)
    assert.notEqual(outputA, outputB)
    const entryOf = (node: GainNode) => gains.find((entry) => entry.node === node)
    const channelGain = entryOf(outputA)?.connectedTo[0] as GainNode
    assert.notEqual(channelGain, master)
    assert.deepEqual(entryOf(outputB)?.connectedTo, [channelGain])
    assert.deepEqual(entryOf(channelGain)?.connectedTo, [master])
    assert.equal(channelGain.gain.value, 0.5)
    assert.equal(outputA.gain.value, 1)
    // one channel gain, one output per sound
    assert.equal(gains.length, 4)
    channel.releaseSoundOutput(a)
    assert.equal(entryOf(outputA)?.disconnected, true)
    assert.notEqual(await channel.getSoundOutput(a), outputA)
    // a sound that has none
    channel.releaseSoundOutput({})
    await graph.dispose()
    await browser.restore()
})

test('setGain() of a channel graph ramps the channel gain only, dispose() disconnects it and its outputs but keeps the context running', async () => {
    const browser = installBrowser()
    const context = new MockAudioContext() as unknown as AudioContext
    const gains = watchGains(context)
    const graph = createAudioGraph(browserEnvironment(browser.globals), { ...options, audioContext: context })
    await graph.resume()
    const channel = createChannelGraph(graph, { gain: 1, volumeTransitionTime: 100 })
    // before the channel gain exists: the value it gets created with
    await channel.setGain(0.25)
    const output = await channel.getSoundOutput({})
    const entryOf = (node: GainNode) => gains.find((entry) => entry.node === node)
    const channelGain = entryOf(output)?.connectedTo[0] as GainNode
    assert.equal(channelGain.gain.value, 0.25)
    await channel.setGain(0.75)
    assert.deepEqual(entryOf(channelGain)?.ramps, [0.75])
    const master = await graph.getMasterGain()
    assert.deepEqual(entryOf(master)?.ramps, [])
    channel.dispose()
    assert.equal(entryOf(channelGain)?.disconnected, true)
    assert.equal(entryOf(output)?.disconnected, true)
    assert.equal(context.state, 'running')
    // a channel used again after dispose() builds new nodes
    assert.notEqual(await channel.getSoundOutput({}), output)
    await graph.dispose()
    await browser.restore()
})

test('whenRunning() resolves at once for a running context, else once a resume() started it or dispose() ran', async () => {
    const browser = installBrowser()
    const graph = createAudioGraph(browserEnvironment(browser.globals), options)
    let resolved = false
    const waiting = graph.whenRunning().then(() => { resolved = true })
    await new Promise((resolve) => { setTimeout(resolve, 10) })
    assert.equal(resolved, false)
    await graph.resume()
    await waiting
    assert.equal(resolved, true)
    await graph.whenRunning()
    await graph.freeze()
    const afterDispose = graph.whenRunning()
    await graph.dispose()
    await afterDispose
    await browser.restore()
})

test('after dispose() the graph creates no other context: a call still in flight gets the closed one', async () => {
    const browser = installBrowser()
    let created = 0
    const own = browserEnvironment(browser.globals)
    const graph = createAudioGraph({ ...own, createAudioContext: () => { created += 1; return own.createAudioContext() } }, options)
    const context = await graph.getContext()
    await graph.dispose()
    assert.equal(await graph.getContext(), context)
    assert.equal(context.state, 'closed')
    assert.equal(created, 1)
    await browser.restore()
})

test('a sound output still being made when its channel graph gets disposed connects nothing', async () => {
    const browser = installBrowser()
    const context = new MockAudioContext() as unknown as AudioContext
    const gains = watchGains(context)
    const graph = createAudioGraph(browserEnvironment(browser.globals), { ...options, audioContext: context })
    const master = await graph.getMasterGain()
    const channel = createChannelGraph(graph, { gain: 1, volumeTransitionTime: 100 })
    const pending = channel.getSoundOutput({})
    channel.dispose()
    const output = await pending
    const entryOf = (node: GainNode) => gains.find((entry) => entry.node === node)
    assert.deepEqual(entryOf(output)?.connectedTo, [])
    assert.deepEqual(gains.filter((entry) => entry.connectedTo.includes(master)), [])
    await graph.dispose()
    await browser.restore()
})
