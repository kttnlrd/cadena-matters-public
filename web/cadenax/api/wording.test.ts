import { describe, expect, it } from 'vitest'
import { swapText } from './wording'

describe('swapText', () => {
  it('renames MatterX and the local folder button', () => {
    expect(swapText('Loading from MatterX…')).toBe('Loading from Cadena Matters…')
    expect(swapText('Local folder')).toBe('SharePoint')
  })
  it('leaves a MatterX site name in an address alone', () => {
    expect(swapText('sites/MatterX-Production/Matters')).toBe('sites/MatterX-Production/Matters')
  })
})
