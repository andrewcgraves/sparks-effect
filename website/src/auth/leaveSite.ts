// Replaces the current entry, so Back does not return to a page whose only
// job was to send the visitor away.
export function leaveSiteFor(url: string): void {
  window.location.replace(url)
}
