// @vitest-environment jsdom
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Before the stores load: the UI store asks for the colour scheme as it does.
let phone = vi.hoisted(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {} }))
  return true
})

import { stepBack, trackViewHistory } from '@/lib/browser/view-history'
import { usePhoneHomeStore } from '@/stores/phone-home'
import { useUiStore } from '@/stores/ui'

let stop: () => void
const show = (view: string) => useUiStore.getState().setActiveView(view as never)
const shown = () => useUiStore.getState().activeView

beforeEach(() => {
  phone = true
  vi.stubGlobal('matchMedia', () => ({ matches: phone }))
  usePhoneHomeStore.getState().reset()
  show('tree')
  stop = trackViewHistory()
})
afterEach(() => {
  stop()
})
afterAll(() => vi.unstubAllGlobals())

describe('back', () => {
  it('on a phone steps through the pages visited, and ends at Home', () => {
    show('calendar')
    show('tasks')
    expect(stepBack()).toBe(true)
    expect(shown()).toBe('calendar')
    expect(stepBack()).toBe(true)
    expect(shown()).toBe('tree')
    expect(stepBack()).toBe(false)
  })

  it('forgets the way there once Home is shown', () => {
    show('calendar')
    show('tasks')
    show('tree')
    show('board')
    stepBack()
    expect(shown()).toBe('tree')
  })

  it('goes up from a section to its notebook, then Home', () => {
    usePhoneHomeStore.getState().openFolder('Recipes/Baking')
    expect(stepBack()).toBe(true)
    expect(usePhoneHomeStore.getState().folder).toBe('Recipes')
    expect(stepBack()).toBe(true)
    expect(usePhoneHomeStore.getState().folder).toBe(null)
    expect(stepBack()).toBe(false)
  })

  it('on a wide screen stops where there is no earlier page', () => {
    phone = false
    show('calendar')
    expect(stepBack()).toBe(false)
    expect(shown()).toBe('calendar')
  })
})
