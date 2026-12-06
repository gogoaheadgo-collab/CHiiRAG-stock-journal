import React, { createContext, useContext, useEffect, useState } from 'react'
import { Session } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { checkApproval } from '../lib/api'

type Role = 'admin' | 'approved' | 'pending' | 'denied' | null

interface AuthCtx {
  session:  Session | null
  role:     Role
  loading:  boolean
  refresh:  () => void
}

const AuthContext = createContext<AuthCtx>({ session: null, role: null, loading: true, refresh: () => {} })

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession]   = useState<Session | null>(null)
  const [role,    setRole]      = useState<Role>(null)
  const [loading, setLoading]   = useState(true)

  // Role is cached per user so a returning user sees the app at once; it is re-checked in the background.
  const roleKey = (uid: string) => `smk_role_${uid}`
  const toRole = (status: any): Role =>
    status === 'admin' ? 'admin'
    : (status === 'approved' || status === 'requeued') ? 'approved'
    : status === 'pending' ? 'pending' : 'denied'

  async function resolveRole(s: Session | null, background = false) {
    if (!s) { setRole(null); setLoading(false); return }
    if (!background) {
      const cached = await AsyncStorage.getItem(roleKey(s.user.id)).catch(() => null)
      if (cached === 'admin' || cached === 'approved') { setRole(cached); setLoading(false); background = true }
    }
    try {
      const r = toRole((await checkApproval())?.status)
      setRole(r)
      AsyncStorage.setItem(roleKey(s.user.id), r as string).catch(() => {})
    } catch {
      if (!background) setRole('pending')   // keep the cached role if only the re-check failed
    }
    setLoading(false)
  }

  useEffect(() => {
    let currentUser: string | null = null
    supabase.auth.getSession().then(({ data: { session: s } }) => {
      currentUser = s?.user?.id ?? null
      setSession(s)
      resolveRole(s)
    })

    // Token refreshes (hourly, and when the app comes back) only swap the session —
    // no loading screen and no approval re-check. Only a real sign-in / sign-out re-checks.
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s)
      const uid = s?.user?.id ?? null
      if (event === 'SIGNED_OUT' || (event === 'SIGNED_IN' && uid !== currentUser)) {
        currentUser = uid
        setLoading(true)
        resolveRole(s)
      }
    })

    return () => subscription.unsubscribe()
  }, [])

  const refresh = () => { setLoading(true); resolveRole(session) }

  return (
    <AuthContext.Provider value={{ session, role, loading, refresh }}>
      {children}
    </AuthContext.Provider>
  )
}

export const useAuth = () => useContext(AuthContext)
