// counts the listeners on an event target, by wrapping addEventListener and removeEventListener
export function countListeners(target: EventTarget): { count(type: string): number } {
    const active = new Map<string, Set<unknown>>()
    const add = target.addEventListener.bind(target)
    const remove = target.removeEventListener.bind(target)
    target.addEventListener = (type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions) => {
        const listeners = active.get(type) ?? new Set()
        listeners.add(listener)
        active.set(type, listeners)
        add(type, listener, options)
    }
    target.removeEventListener = (type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions) => {
        active.get(type)?.delete(listener)
        remove(type, listener, options)
    }
    return { count: (type) => active.get(type)?.size ?? 0 }
}
