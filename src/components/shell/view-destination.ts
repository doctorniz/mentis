import { useUiStore } from '@/stores/ui'

const DESTINATION_FOR_VIEW: Record<string, string> = {
  tasks: 'task',
  calendar: 'calendar',
  journal: 'journal',
  bookmarks: 'bookmark',
}

/** What Capture starts with on the page showing: what that page is about. */
export const destinationForView = () => DESTINATION_FOR_VIEW[useUiStore.getState().activeView]
