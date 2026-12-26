import { tileOptions } from '@/components/shell/phone/tiles'
import { useRegistryConfig } from '@/core/registries'
import { MAX_TILES, usePinnedTilesStore } from '@/stores/pinned-tiles'
import { cn } from '@/utils/cn'
import { PinnedNotebooksSetting } from './pinned-notebooks-setting'

/** What is pinned to Home: its tiles, then its notebooks. One panel, so startup knows of one. */
export default function PinnedToHomeSetting() {
  return (
    <div className="space-y-3">
      <PinnedTiles />
      <h4 className="text-fg-muted text-sm">Pinned notebooks</h4>
      <PinnedNotebooksSetting />
    </div>
  )
}

/** The tiles at the top of Home, in the order they were picked. */
function PinnedTiles() {
  useRegistryConfig()
  const { tiles, setTiles } = usePinnedTilesStore()
  const options = tileOptions()
  // A tile whose page is switched off holds no place.
  const picked = tiles.filter((k) => options.some((o) => o.key === k))

  return (
    <ul className="border-border divide-border divide-y rounded-lg border">
      {options.map(({ key, label, icon: Icon }) => {
        const slot = picked.indexOf(key)
        const on = slot >= 0
        return (
          <li key={key}>
            <button
              type="button"
              role="checkbox"
              aria-checked={on}
              disabled={!on && picked.length >= MAX_TILES}
              onClick={() => setTiles(on ? picked.filter((k) => k !== key) : [...picked, key])}
              className="hover:bg-bg-hover flex min-h-11 w-full items-center gap-3 px-3 text-left text-sm disabled:opacity-40"
            >
              <span
                className={cn(
                  'flex size-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold',
                  on ? 'bg-accent border-accent text-accent-fg' : 'border-border-strong',
                )}
                aria-hidden
              >
                {on ? slot + 1 : ''}
              </span>
              <Icon className="text-fg-muted size-4 shrink-0" aria-hidden />
              <span className="flex-1">{label}</span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}
