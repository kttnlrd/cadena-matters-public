import { describe, expect, it } from 'vitest'
import { MATTERS_LIBRARY, matterFolderUrl } from './shapes'

describe('matterFolderUrl', () => {
  it('builds "<client> - <title> - <number>" in the Matters library', () => {
    const u = matterFolderUrl({ number: 'T-1000', title: 'TEST Matter: Div 7A?', clients: { name: 'TEST Client Pty Ltd' } })
    expect(u).toBe(MATTERS_LIBRARY + encodeURIComponent('TEST Client Pty Ltd - TEST Matter Div 7A - T-1000'))
  })
  it('uses the matter\'s own folder link when it has one', () => {
    expect(matterFolderUrl({ number: 'T-1', title: 'x', sharepoint_url: 'https://x.test/f' })).toBe('https://x.test/f')
  })
})
