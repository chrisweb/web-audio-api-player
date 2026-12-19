// AbortSignal.reason only exists since 2022 (Safari 15.4, Chrome 98), older
// browsers get an AbortError created here
export function abortReason(signal: AbortSignal): unknown {
    return signal.reason ?? new DOMException('The operation was aborted.', 'AbortError')
}

export function throwIfAborted(signal: AbortSignal): void {
    if (signal.aborted) {
        throw abortReason(signal)
    }
}
