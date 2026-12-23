import { describe, expect, it } from 'vitest'
import { wholeBaseBlocked } from '../src/email/limite'

describe('E-mail: envio para a base inteira só pelo Administrador', () => {
  it('bloqueia a base inteira ou quase para quem não é Administrador', () => {
    expect(wholeBaseBlocked(false, 12_581, 12_581)).toBe(true)
    expect(wholeBaseBlocked(false, 9_226, 12_581)).toBe(true)
    expect(wholeBaseBlocked(false, 3_865, 12_581)).toBe(false)
    expect(wholeBaseBlocked(true, 12_581, 12_581)).toBe(false)
  })
})
