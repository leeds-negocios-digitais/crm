import { describe, expect, it, vi } from 'vitest'
import { filesPrompt, loadAiFiles, takeFiles, type AiFile } from './files'

const file = (name: string, sent = false): AiFile => ({
  name,
  description: `sobre ${name}`,
  filename: `${name}.pdf`,
  url: `/api/media/flow-media/account-a/${name}.pdf`,
  sent,
})
const files = [file('Portfólio'), file('Tabela', true)]

describe('takeFiles', () => {
  it('strips the markers and returns each file once', () => {
    expect(takeFiles('Segue!\n\n[[FILE:1]] [[file: 1]]', files)).toEqual({ text: 'Segue!', files: [files[0]] })
  })

  it('sends at most three files per reply', () => {
    const many = ['a', 'b', 'c', 'd'].map((n) => file(n))
    expect(takeFiles('[[FILE:1]][[FILE:2]][[FILE:3]][[FILE:4]]', many).files).toHaveLength(3)
  })

  it('ignores files that are not on the list', () => {
    expect(takeFiles('Oi [[FILE:0]][[FILE:9]][[FILE:/etc/passwd]]', files)).toEqual({ text: 'Oi', files: [] })
  })
})

describe('filesPrompt', () => {
  it('is empty without files', () => {
    expect(filesPrompt([])).toBe('')
  })

  it('numbers the files and marks the ones already sent', () => {
    const prompt = filesPrompt([{ ...files[0], description: 'linha 1\nlinha 2' }, files[1]])
    expect(prompt).toContain('1. Portfólio: linha 1 linha 2\n2. Tabela: sobre Tabela (already sent)')
  })
})

describe('loadAiFiles', () => {
  const db = (tables: Record<string, unknown>) => {
    const from = vi.fn((table: string) => {
      const chain: Record<string, unknown> = new Proxy({}, {
        get: (_, p) =>
          p === 'then' ? (ok: (v: unknown) => unknown) => ok(tables[table]) : () => chain,
      })
      return chain
    })
    return { from } as never
  }
  const row = { name: 'Portfólio', description: 'x', path: 'account-a/1-p.pdf' }

  it('builds the media URL and file name, and flags what was already sent', async () => {
    const url = '/api/media/flow-media/account-a/1-p.pdf'
    const tables = { ai_files: { data: [row], error: null }, messages: { data: [{ media_url: url }], error: null } }
    expect(await loadAiFiles(db(tables), 'a', 'c')).toEqual([
      { name: 'Portfólio', description: 'x', filename: 'Portfólio.pdf', url, sent: true },
    ])
  })

  it('answers without files when they cannot be read', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await loadAiFiles(db({ ai_files: { data: null, error: { message: 'x' } } }), 'a', 'c')).toEqual([])
    log.mockRestore()
  })
})
