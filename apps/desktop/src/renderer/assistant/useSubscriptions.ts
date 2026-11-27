import { useEffect, useMemo, useState } from 'react'
import {
  EMPTY_SUBSCRIPTIONS_SNAPSHOT,
  groupSubscriptions,
  type SubscriptionsApi,
  type SubscriptionsSnapshot,
} from '../../shared/subscriptions'
import { currentLanguage } from '../../shared/i18n'
import { useLanguage, type Language } from '../i18n'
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
    language: Language
    loaded: boolean
  }>({
    api: subscriptions ?? null,
    snapshot: EMPTY_SUBSCRIPTIONS_SNAPSHOT,
    language: currentLanguage(),
    loaded: false,
  })
  const language = useLanguage()

  useEffect(() => {
    if (!subscriptions) return
    let live = true
    void subscriptions.snapshot().then(
      (next) => {
        if (!live) return
        setState({
          api: subscriptions,
          snapshot: next,
          language: currentLanguage(),
          loaded: true,
        })
      },
      () => {
        if (live)
          setState({
            api: subscriptions,
            snapshot: EMPTY_SUBSCRIPTIONS_SNAPSHOT,
            language: currentLanguage(),
            loaded: true,
          })
      },
    )
    const unsubscribe = subscriptions.onChange((next) => {
      if (!live) return
      setState({ api: subscriptions, snapshot: next, language: currentLanguage(), loaded: true })
    })
    return () => {
      live = false
      unsubscribe()
    }
  }, [subscriptions])

  const snapshot = useMemo(
    () =>
      state.language === language
        ? state.snapshot
        : {
            ...state.snapshot,
            accounts: groupSubscriptions(
              state.snapshot.entries,
              state.snapshot.signingIn,
              state.snapshot.notices,
            ),
          },
    [state.snapshot, state.language, language],
  )

  if (!subscriptions) {
    return { snapshot: EMPTY_SUBSCRIPTIONS_SNAPSHOT, available: false, loading: false }
  }
  const matched = state.api === subscriptions
  return {
    snapshot: matched ? snapshot : EMPTY_SUBSCRIPTIONS_SNAPSHOT,
    available: true,
    loading: !matched || !state.loaded,
  }
}
