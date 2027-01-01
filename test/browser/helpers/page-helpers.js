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
