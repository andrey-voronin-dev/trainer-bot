declare global {
  interface Window {
    Telegram?: { WebApp: TelegramWebApp }
  }
}

interface ThemeParams {
  bg_color?: string
  text_color?: string
  hint_color?: string
  link_color?: string
  button_color?: string
  button_text_color?: string
  secondary_bg_color?: string
}

interface TelegramWebApp {
  ready(): void
  expand(): void
  close(): void
  requestFullscreen?(): void
  exitFullscreen?(): void
  isFullscreen?: boolean
  disableVerticalSwipes?(): void
  isVersionAtLeast?(version: string): boolean
  showConfirm?(message: string, callback: (confirmed: boolean) => void): void
  initData: string
  initDataUnsafe: {
    user?: { id: number; first_name: string; last_name?: string; username?: string }
    auth_date: number
    hash: string
  }
  themeParams: ThemeParams
  colorScheme: 'light' | 'dark'
  BackButton: {
    isVisible: boolean
    show(): void
    hide(): void
    onClick(cb: () => void): void
    offClick(cb: () => void): void
  }
  MainButton: {
    text: string
    isVisible: boolean
    isActive: boolean
    show(): void
    hide(): void
    enable(): void
    disable(): void
    showProgress(leaveActive?: boolean): void
    hideProgress(): void
    onClick(cb: () => void): void
    offClick(cb: () => void): void
    setText(text: string): void
  }
  HapticFeedback: {
    impactOccurred(style: 'light' | 'medium' | 'heavy' | 'rigid' | 'soft'): void
    notificationOccurred(type: 'error' | 'success' | 'warning'): void
    selectionChanged(): void
  }
  onEvent(eventType: string, eventHandler: () => void): void
  offEvent(eventType: string, eventHandler: () => void): void
}

export const tg: TelegramWebApp | undefined = window.Telegram?.WebApp

export function getInitData(): string {
  return tg?.initData ?? ''
}

/** Asks before an irreversible action: Telegram's native dialog (Bot API 6.2+),
 *  the browser's confirm() outside Telegram or in older clients. */
export function confirmAction(message: string): Promise<boolean> {
  const webApp = window.Telegram?.WebApp
  if (webApp?.showConfirm && webApp.isVersionAtLeast?.('6.2')) {
    return new Promise(resolve => webApp.showConfirm!(message, resolve))
  }
  return Promise.resolve(window.confirm(message))
}

export function applyTheme(): void {
  if (!tg) return
  const p = tg.themeParams
  const s = document.documentElement.style
  if (p.bg_color) s.setProperty('--tg-bg', p.bg_color)
  if (p.text_color) s.setProperty('--tg-text', p.text_color)
  if (p.hint_color) s.setProperty('--tg-hint', p.hint_color)
  if (p.button_color) s.setProperty('--tg-button', p.button_color)
  if (p.button_text_color) s.setProperty('--tg-button-text', p.button_text_color)
  if (p.secondary_bg_color) s.setProperty('--tg-secondary-bg', p.secondary_bg_color)
}
