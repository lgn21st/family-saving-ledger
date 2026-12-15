import { afterEach, expect, it, vi } from 'vitest'
import { execFileSync } from 'node:child_process'
import { admin } from './spy-admin.mjs'

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }))
vi.mock('node:fs', () => ({ readFileSync: () => 'aaaaaaaaaaaaaaaaaaaa' }))
afterEach(() => vi.resetAllMocks())

it('requires one explicit target and rejects duplicate flags and pricing overrides before connecting', async () => {
  for (
    const args of [['enable'], ['status', '--dev', '--production'], ['pause', '--dev', '--dev'], [
      'withdraw',
      '--production',
      '--price',
      '1',
    ]]
  ) {
    await expect(admin(args)).rejects.toThrow()
  }
  expect(execFileSync).not.toHaveBeenCalled()
})

it('uses the linked project, starts read-only and authorizes a write only after confirmation', async () => {
  const preview = {
    children: [{ name: '甲' }],
    state: 'disabled',
    clearanceUntil: '2099-01-01',
    credentials: true,
  }
  const rows = [{ result: JSON.stringify(preview) }]
  execFileSync.mockReturnValueOnce(JSON.stringify(rows))
    .mockReturnValueOnce(JSON.stringify({ rows }))
    .mockReturnValueOnce(JSON.stringify([{ result: '{"state":"active"}' }]))
  const enable = (answer) =>
    admin(
      ['enable', '--production'],
      undefined,
      (word) => {
        expect(word).toBe('ENABLE')
        return answer
      },
      undefined,
      () => {},
    )
  await expect(enable(false)).rejects.toThrow('已取消')
  expect(execFileSync).toHaveBeenCalledTimes(1)
  expect(await enable(true)).toEqual({ state: 'active' })
  expect(execFileSync.mock.calls.map(([cmd, args]) => [cmd, args[2], args.at(-1), args.at(-2).startsWith('set transaction read only; ')])).toEqual(
    [true, true, false].map(
      (flag) => ['supabase', '--remote=aaaaaaaaaaaaaaaaaaaa', '--yes', flag],
    ),
  )
})
