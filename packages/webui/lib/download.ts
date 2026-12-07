import { toast } from 'sonner'
import { m } from '@/ui/paraglide/messages.js'

/**
 * Whether the app is running as an installed app (PWA) rather than in a browser tab.
 *
 * Such a window has no address bar and no back button, so a raw file loaded into it fills the
 * window with no way back to the app.
 */
export function isStandaloneDisplay(): boolean {
  if (typeof window === 'undefined') return false
  const nav = window.navigator as Navigator & { standalone?: boolean }
  if (nav?.standalone === true) return true
  if (typeof window.matchMedia !== 'function') return false
  return ['standalone', 'fullscreen', 'minimal-ui'].some(
    (mode) => window.matchMedia(`(display-mode: ${mode})`).matches,
  )
}

/**
 * Start a file download from a signed URL.
 *
 * In a browser tab this clicks a hidden `<a download>`, as before. In an installed app the same
 * click would replace the app window with the file (iOS ignores the `download` attribute), so the
 * file is opened in a separate window instead. If that window is blocked - the signed URL arrives
 * after an await, so the click is no longer treated as a user gesture - a toast offers to open it,
 * and the tap on the toast is a fresh gesture.
 */
export function startFileDownload(url: string, filename?: string): void {
  if (isStandaloneDisplay()) {
    if (openInNewWindow(url)) return
    toast.info(m.download_opens_in_new_window(), {
      action: {
        label: m.open_file(),
        onClick: () => {
          openInNewWindow(url)
        },
      },
      duration: 15_000,
    })
    return
  }

  const link = document.createElement('a')
  link.href = url
  link.download = filename ?? ''
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
}

function openInNewWindow(url: string): boolean {
  // No 'noopener' feature here: with it, window.open always returns null, so an opened window
  // could not be told apart from a blocked one. The opener link is cut by hand instead.
  const opened = window.open(url, '_blank')
  if (!opened) return false
  try {
    opened.opener = null
  } catch {
    // Some browsers do not allow writing opener on a cross-origin window; nothing else to do.
  }
  return true
}
