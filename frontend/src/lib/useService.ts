import { useCallback, useEffect, useState } from 'react'
import { serviceInfo, type ServiceInfo } from './jobs'

/** The local service's status, checked when the tool opens and on demand. */
export function useService() {
  const [info, setInfo] = useState<ServiceInfo | 'checking' | null>('checking')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let live = true
    serviceInfo().then((i) => live && setInfo(i))
    return () => {
      live = false
    }
  }, [attempt])
  const check = useCallback(() => {
    setInfo('checking')
    setAttempt((a) => a + 1)
  }, [])
  return { info, check }
}
