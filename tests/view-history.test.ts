// @vitest-environment jsdom
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Before the stores load: the UI store asks for the colour scheme as it does.
let phone = vi.hoisted(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {} }))
  return true
})

import { onStepBack, stepBack, trackViewHistory } from '@/lib/browser/view-history'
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

describe("a page's own steps back", () => {
  let ran: string[]
  const ends: (() => void)[] = []
  const register = (name: string) => {
    const end = onStepBack(() => void ran.push(name))
    ends.push(end)
    return end
  }

  beforeEach(() => {
    ran = []
    show('calendar')
    show('tasks')
  })
  afterEach(() => ends.splice(0).forEach((end) => end()))

  it('one back runs only the newest, and the one below once that has ended', () => {
    register('lower')
    const endUpper = register('upper')
    expect(stepBack()).toBe(true)
    expect(ran).toEqual(['upper'])
    endUpper()
    expect(stepBack()).toBe(true)
    expect(ran).toEqual(['upper', 'lower'])
    expect(shown()).toBe('tasks')
  })

  it('takes one level a press when each ends itself', () => {
    const endLower = onStepBack(() => {
      ran.push('lower')
      endLower()
    })
    const endUpper = onStepBack(() => {
      ran.push('upper')
      endUpper()
    })
    ends.push(endLower, endUpper)
    stepBack()
    expect(ran).toEqual(['upper'])
    stepBack()
    expect(ran).toEqual(['upper', 'lower'])
    expect(shown()).toBe('tasks')
    stepBack()
    expect(shown()).toBe('calendar')
  })

  it('may end in any order, and more than once', () => {
    const endLower = register('lower')
    const endUpper = register('upper')
    endLower()
    endLower()
    expect(stepBack()).toBe(true)
    expect(ran).toEqual(['upper'])
    endUpper()
    endUpper()
    expect(stepBack()).toBe(true)
    expect(ran).toEqual(['upper'])
    expect(shown()).toBe('calendar')
  })

  it('ends only its own entry when one function is registered twice', () => {
    const fn = () => void ran.push('same')
    const endFirst = onStepBack(fn)
    const endSecond = onStepBack(fn)
    ends.push(endFirst, endSecond)
    endSecond()
    endSecond()
    stepBack()
    expect(ran).toEqual(['same'])
    endFirst()
    stepBack()
    expect(shown()).toBe('calendar')
  })
})
