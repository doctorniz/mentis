/**
 * Trigger a one-click file download in the browser (no navigation).
 */
export function downloadTextFile(
  filename: string,
  text: string,
  mimeType = 'text/plain;charset=utf-8',
) {
  downloadBlob(filename, new Blob([text], { type: mimeType }))
}

export function downloadBlob(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = sanitizeDownloadFilename(filename)
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
  // Not at once: Safari may still be reading a large file.
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

export function sanitizeDownloadFilename(name: string): string {
  const base = name.replace(/[/\\:*?"<>|]/g, '_').trim()
  return base.length > 0 ? base : 'download'
}
