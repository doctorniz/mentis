import StarterKit from '@tiptap/starter-kit'
import Link from '@tiptap/extension-link'
import Placeholder from '@tiptap/extension-placeholder'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import Underline from '@tiptap/extension-underline'
import Highlight from '@tiptap/extension-highlight'
import Table from '@tiptap/extension-table'
import TableRow from '@tiptap/extension-table-row'
import TableCell from '@tiptap/extension-table-cell'
import TableHeader from '@tiptap/extension-table-header'
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight'
import { common, createLowlight } from 'lowlight'
import type { Extensions } from '@tiptap/react'
import { inkSlashCommands } from '@/lib/editor/slash-command-extension'
import { WikiLinkNode } from '@/lib/editor/wiki-link-node'
import { MathInline, MathBlock } from '@/lib/editor/math-node'
import { VaultImage } from '@/lib/editor/vault-image-node'
import { VaultImageExtension } from '@/lib/editor/vault-image-extension'
import { VaultVideo } from '@/lib/editor/vault-video-node'
import { VaultVideoExtension } from '@/lib/editor/vault-video-extension'
import { PdfEmbedNode } from '@/lib/editor/pdf-embed-node'
import { PdfEmbedExtension } from '@/lib/editor/pdf-embed-extension'
import { FindReplace } from '@/lib/editor/find-replace'
import { TaskDone } from '@/lib/editor/task-done-extension'
import { FreshLineMarks } from '@/lib/editor/fresh-line-marks'
import { createInkWikiLinkSuggestion } from '@/lib/editor/wiki-link-suggestion'

const lowlight = createLowlight(common)

/** A table cell's column alignment, from markdown's `:---:` (marked writes it
 *  as `align`); shown as text-align and written back to the separator row. */
function alignedCell(this: { parent?: () => Record<string, unknown> }) {
  return {
    ...this.parent?.(),
    align: {
      default: null,
      parseHTML: (el: HTMLElement) =>
        el.getAttribute('data-align') || el.getAttribute('align') || el.style.textAlign || null,
      // data-align for saving: the HTML the bridge writes keeps no style.
      renderHTML: (attrs: { align?: string | null }) =>
        attrs.align ? { 'data-align': attrs.align, style: `text-align: ${attrs.align}` } : {},
    },
  }
}

export type NoteEditorWikiOptions = {
  getMarkdownPaths: () => string[]
  currentNotePath?: () => string | null
}

export function getNoteEditorExtensions(
  placeholder = 'Write something…',
  wiki?: NoteEditorWikiOptions,
  options?: { liveEditor?: boolean },
): Extensions {
  const media = { currentNotePath: wiki?.currentNotePath }
  const ex: Extensions = [
    StarterKit.configure({
      // Schema accepts the full range so H4-H6 from externally-created
      // files round-trip intact, even though the UI only exposes H1-H3.
      heading: { levels: [1, 2, 3, 4, 5, 6] },
      bulletList: { keepMarks: true, keepAttributes: false },
      orderedList: { keepMarks: true, keepAttributes: false },
      codeBlock: false,
    }),
    CodeBlockLowlight.configure({ lowlight, defaultLanguage: null }),
    Underline,
    Highlight,
    Link.configure({ openOnClick: false, autolink: true }),
    TaskList,
    TaskItem.configure({ nested: true }),
    TaskDone,
    FreshLineMarks,
    Table.configure({ resizable: false, HTMLAttributes: { class: 'ink-table' } }),
    TableRow,
    TableCell.extend({ addAttributes: alignedCell }),
    TableHeader.extend({ addAttributes: alignedCell }),
    WikiLinkNode,
    MathInline,
    MathBlock,
    options?.liveEditor ? VaultImageExtension.configure(media) : VaultImage,
    options?.liveEditor ? VaultVideoExtension.configure(media) : VaultVideo,
    options?.liveEditor ? PdfEmbedExtension : PdfEmbedNode,
    Placeholder.configure({ placeholder }),
    inkSlashCommands,
  ]
  if (options?.liveEditor) {
    ex.push(FindReplace)
  }
  if (wiki) {
    ex.push(createInkWikiLinkSuggestion(wiki))
  }
  return ex
}
