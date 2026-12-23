import { describe, expect, it } from 'vitest'
import { errorMessage } from '@/lib/error-message'

describe('errorMessage', () => {
  it('gives the reason from a string, an Error, a DOMException or a plain object', () => {
    expect(errorMessage('Already exists.', 'Failed')).toBe('Already exists.')
    expect(errorMessage(new Error('Disk full.'), 'Failed')).toBe('Disk full.')
    expect(errorMessage(new DOMException('No access.', 'NotAllowedError'), 'Failed')).toBe(
      'No access.',
    )
    expect(errorMessage({ message: 'From a plugin.' }, 'Failed')).toBe('From a plugin.')
  })

  it('falls back when there is no reason to show', () => {
    for (const e of [undefined, null, '', '  ', 42, {}, new Error(''), { message: 5 }]) {
      expect(errorMessage(e, 'Failed')).toBe('Failed')
    }
  })
})
