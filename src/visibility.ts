// the standard Page Visibility API only, the prefixed versions are gone (0.004% usage share)
// returns a function that removes the listener
export function watchVisibility(document: Document, onHidden: () => void, onVisible: () => void): () => void {

    const listener = (): void => {
        if (document.hidden) {
            onHidden()
        } else {
            onVisible()
        }
    }

    document.addEventListener('visibilitychange', listener)

    return () => document.removeEventListener('visibilitychange', listener)
}
