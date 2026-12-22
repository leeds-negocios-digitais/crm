import { describe, expect, it } from 'vitest'
import { mediaProxyUrl, parseMediaObject, parseMediaUrl } from './media-ref'

const OWN = 'account-11111111-1111-4111-8111-111111111111'
const OTHER = 'account-22222222-2222-4222-8222-222222222222'

// Storage normalizes "%2e%2e" to "..", so a path that still holds an
// escape after decoding could climb into another account's folder.
describe('media paths cannot leave the account folder', () => {
  it.each(['..', '%2e%2e', '%2E.', '%252e%252e', '..?', '..#', '..\\'])('rejects a "%s" segment', (segment) => {
    const path = `${OWN}/${segment}/${OTHER}/f.pdf`
    expect(parseMediaUrl(mediaProxyUrl('flow-media', path))).toBeNull()
    expect(parseMediaObject('flow-media', path.split('/').map(encodeURIComponent))).toBeNull()
  })

  it('still accepts ordinary names', () => {
    const path = `${OWN}/1-Portfólio de serviços (v1.2).pdf`
    expect(parseMediaUrl(mediaProxyUrl('flow-media', path))?.path).toBe(path)
  })
})
