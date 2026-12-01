import { useEffect, useRef, useState } from 'react'
import { challengePattern, checkoutHandoff, isEmbedEvent, isEmbedInitialization, type EmbedEvent, type EmbedHiddenValues } from './messages'

/** Admit initialization from the server-approved parent. Checkout messages use that same verified channel. */
export function useEmbedProtocol(embedded: boolean, completed: boolean, hostOrigin?: string, initialize?: (hidden: EmbedHiddenValues) => void) {
  const [ready, setReady] = useState(false)
  const complete = useRef(completed)
  const notify = useRef<(() => void) | undefined>(undefined)
  const checkout = useRef<((handoff: {url:string;sessionId:string}) => boolean) | undefined>(undefined)
  const handedOff = useRef(new Set<string>())
  useEffect(() => { complete.current = completed; notify.current?.() }, [completed])
  useEffect(() => {
    if (!embedded) return
    const fragment = new URLSearchParams(window.location.hash.slice(1))
    const challenge = fragment.get('pencil-embed') ?? ''
    const inFrame = window.parent !== window && challengePattern.test(challenge)
    const expectsInitialization = inFrame && fragment.get('pencil-init') === '1'
    if (!expectsInitialization) setReady(true)
    if (!inFrame) return
    if (!hostOrigin) return
    let admitted = false, sentComplete = false, lastHeight = 0
    const send = (data: EmbedEvent) => window.parent.postMessage(data, hostOrigin)
    const measure = () => {
      if (!admitted) return
      const main = document.querySelector('main[data-embedded="true"]')
      if (!main) return
      const height = Math.ceil(main.getBoundingClientRect().height)
      if (height > 0 && height <= 100000 && height !== lastHeight) { lastHeight = height; send({ type: 'pencil:height', challenge, height }) }
      if (complete.current && !sentComplete) { sentComplete = true; send({ type: 'pencil:completed', challenge }) }
    }
    const receive = (event: MessageEvent) => {
      if (admitted || event.source !== window.parent || event.origin !== hostOrigin) return
      if (expectsInitialization) {
        if (!isEmbedInitialization(event.data, challenge)) return
        initialize?.(event.data.hidden)
        setReady(true)
      } else {
        // Older script frames can still acknowledge events without changing their URL-supplied fields.
        if (!isEmbedEvent(event.data, challenge) || event.data.type !== 'pencil:loaded') return
      }
      admitted = true
      measure()
    }
    notify.current = measure
    checkout.current = handoff => {
      if (!admitted) return false
      handedOff.current.add(handoff.sessionId)
      send({ type: 'pencil:checkout', challenge, url:handoff.url, sessionId:handoff.sessionId })
      return true
    }
    window.addEventListener('message', receive)
    send({ type: 'pencil:loaded', challenge })
    const observer = new ResizeObserver(measure)
    const main = document.querySelector('main[data-embedded="true"]')
    if (main) observer.observe(main)
    return () => { observer.disconnect(); window.removeEventListener('message', receive); notify.current = undefined; checkout.current = undefined }
  }, [embedded, hostOrigin, initialize])
  const requestCheckout = (payment: unknown): 'sent' | 'duplicate' | 'unavailable' | 'invalid' => {
    const handoff = checkoutHandoff(payment)
    if (!handoff) return 'invalid'
    if (handedOff.current.has(handoff.sessionId)) return 'duplicate'
    return checkout.current?.(handoff) ? 'sent' : 'unavailable'
  }
  return { ready: !embedded || ready, requestCheckout }
}

/** Plain iframe snippets do not grant top navigation; their PAY-001 gap stays explicit. */
export function checkoutFallbackAvailable() {
  return window.parent === window || challengePattern.test(new URLSearchParams(window.location.hash.slice(1)).get('pencil-embed') ?? '')
}
