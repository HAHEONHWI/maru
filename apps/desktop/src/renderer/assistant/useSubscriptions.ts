import { useEffect, useState } from 'react'
import {
  EMPTY_SUBSCRIPTIONS_SNAPSHOT,
  type SubscriptionsApi,
  type SubscriptionsSnapshot,
} from '../../shared/subscriptions'
import { useAssistant } from './context'

export function useSubscriptions(): {
  snapshot: SubscriptionsSnapshot
  available: boolean
  loading: boolean
} {
  const { subscriptions } = useAssistant()
  const [state, setState] = useState<{
    api: SubscriptionsApi | null
    snapshot: SubscriptionsSnapshot
    loaded: boolean
  }>({
    api: subscriptions ?? null,
    snapshot: EMPTY_SUBSCRIPTIONS_SNAPSHOT,
    loaded: false,
  })

  useEffect(() => {
    if (!subscriptions) return
    let live = true
    void subscriptions.snapshot().then(
      (next) => {
        if (!live) return
        setState({ api: subscriptions, snapshot: next, loaded: true })
      },
      () => {
        if (live)
          setState({ api: subscriptions, snapshot: EMPTY_SUBSCRIPTIONS_SNAPSHOT, loaded: true })
      },
    )
    const unsubscribe = subscriptions.onChange((next) => {
      if (!live) return
      setState({ api: subscriptions, snapshot: next, loaded: true })
    })
    return () => {
      live = false
      unsubscribe()
    }
  }, [subscriptions])

  if (!subscriptions) {
    return { snapshot: EMPTY_SUBSCRIPTIONS_SNAPSHOT, available: false, loading: false }
  }
  const matched = state.api === subscriptions
  return {
    snapshot: matched ? state.snapshot : EMPTY_SUBSCRIPTIONS_SNAPSHOT,
    available: true,
    loading: !matched || !state.loaded,
  }
}
