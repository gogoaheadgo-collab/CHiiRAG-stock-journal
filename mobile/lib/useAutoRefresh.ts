import { useCallback, useEffect, useRef } from 'react'
import { AppState } from 'react-native'
import { useFocusEffect } from 'expo-router'

// Re-runs `load` whenever the screen comes back into view (tab switch) or the app
// returns from the background, so trades entered on the web show up without a manual
// pull-to-refresh. Skips the very first focus (the screen's own mount load covers it)
// and calls closer than `minGapMs` apart.
export function useAutoRefresh(load: () => any, minGapMs = 15000) {
  const loadRef = useRef(load)
  loadRef.current = load
  const last = useRef(Date.now())
  const focused = useRef(false)
  const first = useRef(true)

  const run = () => {
    if (Date.now() - last.current < minGapMs) return
    last.current = Date.now()
    loadRef.current()
  }

  useFocusEffect(useCallback(() => {
    focused.current = true
    if (first.current) first.current = false
    else run()
    return () => { focused.current = false }
  }, [])) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const sub = AppState.addEventListener('change', s => { if (s === 'active' && focused.current) run() })
    return () => sub.remove()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
}
