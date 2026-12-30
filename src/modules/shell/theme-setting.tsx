import { Monitor, Moon, Sun } from 'lucide-react'
import { useUiStore, type ThemeChoice } from '@/stores/ui'
import { cn } from '@/utils/cn'

const THEMES: { value: ThemeChoice; label: string; icon: typeof Sun }[] = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'system', label: 'System', icon: Monitor },
  { value: 'dark', label: 'Dark', icon: Moon },
]

/** The sidebar's theme switch; on a phone, which has no sidebar, the only one. */
export default function ThemeSetting() {
  const theme = useUiStore((s) => s.theme)
  const setTheme = useUiStore((s) => s.setTheme)
  return (
    <div className="bg-bg-tertiary flex rounded-lg p-0.5" role="radiogroup" aria-label="Theme">
      {THEMES.map(({ value, label, icon: Icon }) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={theme === value}
          onClick={() => setTheme(value)}
          className={cn(
            'flex min-h-11 flex-1 items-center justify-center gap-2 rounded-md text-sm',
            theme === value ? 'bg-bg text-fg shadow-sm' : 'text-fg-tertiary',
          )}
        >
          <Icon className="size-4 shrink-0" aria-hidden />
          {label}
        </button>
      ))}
    </div>
  )
}
