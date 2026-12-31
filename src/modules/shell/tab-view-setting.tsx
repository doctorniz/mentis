import { INPUT_CLS, Row } from '@/components/settings/fields'
import { useUiStore, type TabView } from '@/stores/ui'
import { cn } from '@/utils/cn'

/** Whether the editor lists its open files as tabs. Kept on this device. */
export default function TabViewSetting() {
  const tabView = useUiStore((s) => s.tabView)
  const setTabView = useUiStore((s) => s.setTabView)
  return (
    <Row label="Tab view" hint="Open files above the editor, on tablets and computers.">
      <select
        aria-label="Tab view"
        value={tabView}
        onChange={(e) => setTabView(e.target.value as TabView)}
        className={cn(INPUT_CLS, 'w-60')}
      >
        <option value="auto">Auto (hide with one file)</option>
        <option value="always">Always</option>
        <option value="never">Never</option>
      </select>
    </Row>
  )
}
