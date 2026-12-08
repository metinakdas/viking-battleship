import { describe, expect, it } from 'vitest';

import type { MatchRow } from './rows';
import { isOlderMatchRow } from './SupabaseGameTransport';

const row = (over: Partial<MatchRow>): MatchRow =>
  ({
    id: 'm',
    status: 'playing',
    turn_number: 3,
    updated_at: '2026-12-09T10:00:00.000Z',
    ...over,
  }) as MatchRow;

describe('maç satırı sıralaması', () => {
  it('eski tur, eski durum ve eski güncelleme atılır', () => {
    const now = row({});
    expect(isOlderMatchRow(row({ turn_number: 2 }), now)).toBe(true);
    expect(isOlderMatchRow(row({ status: 'placing', turn_number: 9 }), now)).toBe(true);
    expect(isOlderMatchRow(row({ updated_at: '2026-12-09T09:59:59.000Z' }), now)).toBe(true);
  });

  it('aynı ya da daha yeni satır kabul edilir', () => {
    const now = row({});
    expect(isOlderMatchRow(row({}), now)).toBe(false);
    expect(isOlderMatchRow(row({ turn_number: 4 }), now)).toBe(false);
    expect(isOlderMatchRow(row({ status: 'finished', turn_number: 1 }), now)).toBe(false);
  });
});
