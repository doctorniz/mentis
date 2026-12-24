/**
 * Ask for files with a file input. Call it straight from the user's click or
 * key: a browser opens a picker, or the camera, only then. Empty if cancelled.
 */
export function pickFiles(input: {
  accept?: string
  capture?: string
  multiple?: boolean
}): Promise<File[]> {
  const el = document.createElement('input')
  el.type = 'file'
  if (input.accept) el.accept = input.accept
  if (input.capture) el.setAttribute('capture', input.capture)
  el.multiple = input.multiple ?? false
  el.style.display = 'none'
  document.body.appendChild(el)
  return new Promise((resolve) => {
    const done = () => {
      el.remove()
      resolve(el.files ? Array.from(el.files) : [])
    }
    el.addEventListener('cancel', done)
    el.addEventListener('change', done)
    el.click()
  })
}
