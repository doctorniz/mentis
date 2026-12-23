/**
 * The reason a failure gives, or `fallback` when it gives none. The native
 * shell rejects with a bare string (Rust's `Err(String)`), the browser and our
 * own code with an Error or DOMException.
 */
export function errorMessage(e: unknown, fallback: string): string {
  const reason =
    typeof e === 'object' && e !== null && 'message' in e ? (e as { message: unknown }).message : e
  return (typeof reason === 'string' && reason.trim()) || fallback
}
