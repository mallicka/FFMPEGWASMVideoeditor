import { useEffect, useState } from 'react'
import { MonitorDown } from 'lucide-react'
import { notify } from '../store'

interface InstallPrompt extends Event {
  prompt(): Promise<unknown>
}

// Only offer the action when the browser can open its native install prompt.
export function InstallButton() {
  const [request, setRequest] = useState<InstallPrompt>()
  useEffect(() => {
    const show = (event: Event) => {
      event.preventDefault()
      setRequest(event as InstallPrompt)
    }
    const clear = () => setRequest(undefined)
    window.addEventListener('beforeinstallprompt', show)
    window.addEventListener('appinstalled', clear)
    return () => {
      window.removeEventListener('beforeinstallprompt', show)
      window.removeEventListener('appinstalled', clear)
    }
  }, [])
  if (!request) return null

  return (
    <button
      className="install"
      title="Install Cutroom"
      aria-label="Install Cutroom"
      onClick={async () => {
        setRequest(undefined)
        try {
          await request.prompt()
        } catch {
          notify('Use the install option in your browser menu.')
        }
      }}
    >
      <MonitorDown />
      <span>Install</span>
    </button>
  )
}
