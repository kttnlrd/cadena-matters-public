import { describe, expect, it } from 'vitest'
import {
  addDays, buildTrustLines, encodeShareUrl, findAccountByEmail, formatClock, formatDate, formatMinutes, formatMoney,
  parseAmount, parseMinutes, roundUpToSix, timerElapsedSeconds, weekStart,
} from './logic'

describe('parseMinutes', () => {
  it('parses h:mm, minutes and hours', () => {
    expect(parseMinutes('1:30')).toBe(90)
    expect(parseMinutes('0:45')).toBe(45)
    expect(parseMinutes('90')).toBe(90)
    expect(parseMinutes('1.5h')).toBe(90)
    expect(parseMinutes('2 hrs')).toBe(120)
    expect(parseMinutes('1h30m')).toBe(90)
    expect(parseMinutes('45m')).toBe(45)
  })
  it('rejects bad input', () => {
    for (const s of ['', 'abc', '0', '0:00', '1:75', '25h', '-5', '1.5']) expect(parseMinutes(s)).toBeNull()
  })
  it('formats h:mm', () => {
    expect(formatMinutes(90)).toBe('1:30')
    expect(formatMinutes(5)).toBe('0:05')
  })
})

describe('roundUpToSix', () => {
  it('rounds up to the next 6 minutes, minimum 6', () => {
    expect(roundUpToSix(0)).toBe(6)
    expect(roundUpToSix(1)).toBe(6)
    expect(roundUpToSix(360)).toBe(6)
    expect(roundUpToSix(361)).toBe(12)
    expect(roundUpToSix(3600)).toBe(60)
    expect(roundUpToSix(3601)).toBe(66)
  })
})

describe('timerElapsedSeconds', () => {
  const now = Date.parse('2026-12-03T10:00:00Z')
  it('adds running time to stored elapsed', () => {
    expect(timerElapsedSeconds({ started_at: '2026-12-03T09:59:00Z', elapsed_seconds: 100 }, now)).toBe(160)
  })
  it('uses stored elapsed when paused', () => {
    expect(timerElapsedSeconds({ started_at: null, elapsed_seconds: 100 }, now)).toBe(100)
  })
  it('never goes negative with clock skew', () => {
    expect(timerElapsedSeconds({ started_at: '2026-12-03T10:00:05Z', elapsed_seconds: 0 }, now)).toBe(0)
  })
  it('formats the clock', () => {
    expect(formatClock(3725)).toBe('01:02:05')
  })
})

describe('encodeShareUrl', () => {
  it('uses u! prefix and base64url without padding', () => {
    expect(encodeShareUrl('https://contoso.sharepoint.com/sites/a')).toBe(
      'u!' + btoa('https://contoso.sharepoint.com/sites/a').replace(/=+$/, ''),
    )
    const e = encodeShareUrl('https://x.example/?a=b>>?')
    expect(e).not.toMatch(/[+/=]/)
    expect(e.startsWith('u!')).toBe(true)
  })
})

describe('formatting', () => {
  it('formats AUD', () => {
    expect(formatMoney(1234.5)).toBe('$1,234.50')
    expect(formatMoney('-20')).toBe('-$20.00')
    expect(formatMoney(null)).toBe('')
  })
  it('formats dates DD/MM/YYYY', () => {
    expect(formatDate('2026-12-03')).toBe('03/12/2026')
    expect(formatDate('2026-12-03T05:00:00+00:00')).toBe('03/12/2026')
  })
  it('parses amounts', () => {
    expect(parseAmount('$1,234.5')).toBe(1234.5)
    expect(parseAmount('0')).toBeNull()
    expect(parseAmount('-5')).toBeNull()
    expect(parseAmount('1.234')).toBeNull()
  })
})

describe('buildTrustLines', () => {
  it('receipt credits', () => {
    expect(buildTrustLines('receipt', 100, 'a')).toEqual([{ matter_id: 'a', amount: 100 }])
  })
  it('withdrawal and transfer to office debit', () => {
    expect(buildTrustLines('withdrawal', 100, 'a')).toEqual([{ matter_id: 'a', amount: -100 }])
    expect(buildTrustLines('transfer_to_office', 55.5, 'a')).toEqual([{ matter_id: 'a', amount: -55.5 }])
  })
  it('inter-matter transfer nets to nil', () => {
    const l = buildTrustLines('inter_matter_transfer', 10.1, 'a', 'b')
    expect(l).toEqual([{ matter_id: 'a', amount: -10.1 }, { matter_id: 'b', amount: 10.1 }])
    expect(l[0].amount + l[1].amount).toBe(0)
  })
  it('rejects bad input', () => {
    expect(() => buildTrustLines('receipt', 0, 'a')).toThrow()
    expect(() => buildTrustLines('receipt', -5, 'a')).toThrow()
    expect(() => buildTrustLines('inter_matter_transfer', 5, 'a')).toThrow()
    expect(() => buildTrustLines('inter_matter_transfer', 5, 'a', 'a')).toThrow()
  })
})

describe('weeks', () => {
  it('finds Monday', () => {
    expect(weekStart('2026-12-03')).toBe('2026-11-30')
    expect(weekStart('2026-11-30')).toBe('2026-11-30')
    expect(weekStart('2026-12-06')).toBe('2026-11-30')
  })
  it('adds days across months', () => {
    expect(addDays('2026-11-30', 7)).toBe('2026-12-07')
  })
})

describe('findAccountByEmail', () => {
  const accts = [{ username: 'A@x.com', id: 1 }, { username: 'b@x.com', id: 2 }]
  it('matches case-insensitively', () => {
    expect(findAccountByEmail(accts, ' a@X.com ')?.id).toBe(1)
    expect(findAccountByEmail(accts, 'c@x.com')).toBeUndefined()
  })
})
