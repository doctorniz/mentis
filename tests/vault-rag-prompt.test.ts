import { describe, expect, it } from 'vitest'

import {
  buildVaultSystemMessage,
  mergeVaultSourcesSection,
  type VaultContext,
} from '@/lib/chat/vault-rag'
import { DEFAULT_CHAT_SETTINGS, type ChatSettings } from '@/types/chat'

const settings = (systemPrompt?: string): ChatSettings => ({
  ...DEFAULT_CHAT_SETTINGS,
  systemPrompt,
})

const noHits: VaultContext = {
  query: 'why is the sky blue',
  hits: [],
  content: '',
  truncated: false,
  fillRatio: 0,
}

const withHits: VaultContext = {
  query: 'sourdough',
  hits: [
    {
      path: 'Notes/Bread.md',
      title: 'Bread',
      type: 'markdown',
      score: 1,
      excerpt: 'Feed the starter daily.',
    },
  ],
  content: '**Source 1** · Bread (note) · `Notes/Bread.md`\nFeed the starter daily.',
  truncated: false,
  fillRatio: 0.1,
}

const ZERO_HIT_FACT = '(No vault excerpts matched this question.)'
const BLOCK = `=== VAULT EXCERPTS (1 results) ===\n\n${withHits.content}\n\n=== END EXCERPTS ===`

describe('buildVaultSystemMessage: the default prompt', () => {
  it('is used when there is no override, or a blank one', () => {
    const message = buildVaultSystemMessage(withHits, settings())
    expect(message).toMatch(/^You are Mentis, /)
    expect(buildVaultSystemMessage(withHits, settings('  \n'))).toBe(message)
  })

  it('allows a general answer when the vault has nothing, and says so', () => {
    const message = buildVaultSystemMessage(noHits, settings())
    expect(message).toContain('still answer, briefly, from your own knowledge')
    expect(message).toContain('the vault had nothing on it')
    expect(message).toMatch(/writing help, brainstorming, planning/)
  })

  it.each([
    ['no hits', noHits],
    ['hits', withHits],
  ])('never tells the model to refuse (%s)', (_name, context) => {
    const message = buildVaultSystemMessage(context, settings())
    expect(message).not.toMatch(/rephrase/i)
    expect(message).not.toMatch(/say so briefly/i)
    expect(message).not.toMatch(/couldn't find anything/i)
    expect(message).not.toContain('Base your answer on the information found in these excerpts')
  })

  it('forbids invented vault content and is honest about writes', () => {
    const message = buildVaultSystemMessage(withHits, settings())
    expect(message).toContain('Never invent vault content, paths or citations')
    expect(message).toContain('never cite a source number you were not given')
    expect(message).toContain('cannot yet create, edit or organise notes')
  })

  it('with tools, says that changes are proposed, and no longer that it cannot', () => {
    const message = buildVaultSystemMessage(withHits, settings(), true)
    expect(message).not.toContain('cannot yet create')
    expect(message).toContain('a card the user must apply')
    expect(message).toContain('rewrite a note only when asked for a rewrite')
    expect(message).toContain('use the folder the user named')
    expect(message).toContain('list exactly what would go')
    expect(buildVaultSystemMessage(noHits, settings('Be terse.'), true)).toBe('Be terse.')
  })

  it('keeps the formatting rules', () => {
    const message = buildVaultSystemMessage(withHits, settings())
    expect(message).toContain('Start every section heading with Markdown ## or ###')
    expect(message).toContain('Use at most two per reply.')
    expect(message).toContain('Do NOT add a "## Sources" section yourself')
  })
})

describe('buildVaultSystemMessage: no hits', () => {
  it('ends the default prompt with the bare fact', () => {
    const message = buildVaultSystemMessage(noHits, settings())
    expect(message.endsWith(`\n\n${ZERO_HIT_FACT}`)).toBe(true)
  })

  it('sends an override alone, word for word', () => {
    expect(buildVaultSystemMessage(noHits, settings('Only use my notes.'))).toBe(
      'Only use my notes.',
    )
  })
})

describe('buildVaultSystemMessage: hits', () => {
  it('embeds the excerpts after the default prompt, without the no-match line', () => {
    const message = buildVaultSystemMessage(withHits, settings())
    expect(message.endsWith(`\n\n${BLOCK}`)).toBe(true)
    expect(message).not.toContain(ZERO_HIT_FACT)
  })

  it('embeds the excerpts after an override', () => {
    expect(buildVaultSystemMessage(withHits, settings('Be terse.'))).toBe(`Be terse.\n\n${BLOCK}`)
  })

  it('notes when excerpts were left out', () => {
    expect(buildVaultSystemMessage({ ...withHits, truncated: true }, settings())).toContain(
      '=== VAULT EXCERPTS (1 results) ===\nNote: only the top-matching excerpts are shown; more vault content may exist.\n\n',
    )
  })
})

describe('mergeVaultSourcesSection: no hits', () => {
  it('returns the answer untouched', () => {
    const answer = 'Nothing in your notes on this yet — it scatters.\n\n## Sources\nkept\n'
    expect(mergeVaultSourcesSection(answer, [])).toBe(answer)
  })
})
