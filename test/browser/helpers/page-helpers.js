// Runs inside the browser page (via page.addInitScript), before the page's own scripts.
// It must stay self-contained: Playwright sends the function's source to the page,
// so it can't use imports or variables from the Node side.
export function installPageHelpers() {

    window.sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

    // in audio mode play() resolves before playback starts (it waits for canplaythrough),
    // so tests wait for the playing state before they measure time
    // until the condition holds (the audio output can take over a second to start: Firefox on CI)
    window.waitFor = async (condition, timeout = 3000) => {
        const start = performance.now()
        while (!condition() && performance.now() - start < timeout) {
            await window.sleep(5)
        }
    }

    window.waitPlaying = async (sound, timeout = 3000) => {
        const start = performance.now()
        while (sound.state !== 'sound_state_playing' && performance.now() - start < timeout) {
            await window.sleep(5)
        }
    }

    // mono 16 bit PCM wav with a sine tone
    window.makeWav = (seconds, sampleRate = 22050) => {
        const samples = Math.floor(seconds * sampleRate)
        const buffer = new ArrayBuffer(44 + samples * 2)
        const view = new DataView(buffer)
        const writeString = (offset, text) => {
            for (let i = 0; i < text.length; i++) {
                view.setUint8(offset + i, text.charCodeAt(i))
            }
        }
        writeString(0, 'RIFF')
        view.setUint32(4, 36 + samples * 2, true)
        writeString(8, 'WAVE')
        writeString(12, 'fmt ')
        view.setUint32(16, 16, true)
        view.setUint16(20, 1, true) // PCM
        view.setUint16(22, 1, true) // mono
        view.setUint32(24, sampleRate, true)
        view.setUint32(28, sampleRate * 2, true)
        view.setUint16(32, 2, true)
        view.setUint16(34, 16, true)
        writeString(36, 'data')
        view.setUint32(40, samples * 2, true)
        for (let i = 0; i < samples; i++) {
            view.setInt16(44 + i * 2, Math.sin(i / 10) * 8000, true)
        }
        return buffer
    }

    window.wavUrl = (seconds) => URL.createObjectURL(new Blob([window.makeWav(seconds)], { type: 'audio/wav' }))

    // records what reaches the destination of a context, the player's connections to it go
    // through the recorder: per render quantum its time, its largest step from one sample to the
    // next and its peak. An AudioWorklet (a ScriptProcessorNode skips and repeats blocks in
    // Chromium): it needs a secure context, openPlayerPage(..., { secure: true }). Play a tone of 48 kHz
    // (makeWav(seconds, 48000)): Chromium's audio elements resample with small gaps that look like
    // clicks
    window.recordOutput = async (context) => {
        const code = `registerProcessor('recorder', class extends AudioWorkletProcessor {
            constructor() {
                super()
                this.previous = 0
                this.rows = []
                this.port.onmessage = () => this.port.postMessage(this.rows)
            }
            process(inputs, outputs) {
                const input = inputs[0][0]
                let step = 0
                let peak = 0
                if (input === undefined) {
                    this.previous = 0
                } else {
                    for (const sample of input) {
                        step = Math.max(step, Math.abs(sample - this.previous))
                        peak = Math.max(peak, Math.abs(sample))
                        this.previous = sample
                    }
                    outputs[0][0].set(input)
                }
                this.rows.push(currentTime, step, peak)
                return true
            }
        })`
        await context.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })))
        const recorder = new AudioWorkletNode(context, 'recorder')
        recorder.connect(context.destination)
        const connect = AudioNode.prototype.connect
        AudioNode.prototype.connect = function (target, ...rest) {
            return connect.call(this, target === context.destination && this !== recorder ? recorder : target, ...rest)
        }
        return {
            // the largest step from 10 ms before each time to `after` seconds after it, as a
            // multiple of the steepest step of the tone itself (1: no jump; a cut at the top of
            // the wave of makeWav(seconds, 48000) is about 10)
            jumps: async (times, after = 0.15) => {
                const rows = await new Promise((resolve) => {
                    recorder.port.onmessage = (event) => resolve(event.data)
                    recorder.port.postMessage('read')
                })
                const blocks = []
                for (let index = 0; index < rows.length; index += 3) {
                    blocks.push({ time: rows[index], step: rows[index + 1], peak: rows[index + 2] })
                }
                const loudest = Math.max(...blocks.map((block) => block.peak))
                const steady = blocks.filter((block) => block.peak > loudest * 0.98).map((block) => block.step).sort((a, b) => a - b)
                const slope = steady[Math.floor(steady.length / 2)]
                return times.map((time) => Math.max(0, ...blocks.filter((block) => block.time >= time - 0.01 && block.time <= time + after).map((block) => block.step)) / slope)
            },
        }
    }

    window.hide = (hidden) => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
        document.dispatchEvent(new Event('visibilitychange'))
    }

    // record the real start offsets of AudioBufferSourceNodes (ajax mode): there
    // getCurrentTime() is computed and can be right while the audio plays from somewhere else
    window.__starts = []
    const originalStart = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...args) {
        // not the one sample of silence that unlocks audio on iOS (audio-graph.ts)
        if (this.buffer?.length !== 1) {
            window.__starts.push({ offset: args[1] ?? 0, at: this.context.currentTime, context: this.context })
        }
        return originalStart.apply(this, args)
    }

    const round = (value) => Math.round(value * 100) / 100

    // the actual audio position: the element's time in audio mode, the last
    // start offset plus the context time elapsed since in ajax mode
    const actualPosition = (sound) => {
        if (sound.audioElement !== null) {
            return round(sound.audioElement.currentTime)
        }
        const playing = sound.state === 'sound_state_playing' || sound.state === 'sound_state_seeking'
        if (playing && window.__starts.length > 0) {
            const last = window.__starts[window.__starts.length - 1]
            return round(last.offset + (last.context.currentTime - last.at))
        }
        return null
    }

    window.snap = (sound) => {
        const currentTime = sound.getCurrentTime()
        return {
            state: sound.state,
            t: typeof currentTime === 'number' ? round(currentTime) : null,
            real: actualPosition(sound),
        }
    }

}
