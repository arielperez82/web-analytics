/**
 * An address without what a visitor may have put in it: its query, fragment
 * and credentials go, and only the utm_* tags of the query stay. The scheme is
 * kept as it is, so app referrers (android-app://…) still name their app.
 */
export const cleanAddress = (address: string): string => {
  try {
    const url = new URL(address)
    url.search = new URLSearchParams(
      [...url.searchParams].filter(([key]) => key.startsWith('utm_'))
    ).toString()
    url.hash = ''
    url.username = ''
    url.password = ''
    return url.href
  } catch {
    return ''
  }
}

/**
 * Whether the running tracker was told to send addresses in full.
 */
export const sendsFullAddresses = (): boolean =>
  window.tinybirdAnalytics?.config.sendFullAddresses === true
