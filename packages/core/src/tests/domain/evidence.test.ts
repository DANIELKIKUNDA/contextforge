import { describe, expect, it } from 'vitest';
import { refusedDebt } from '../../guard.js';
import { openReserves } from '../../project-memory.js';

describe('mission evidence', () => {
  const debt = { code: 'ARCH_IMPORT_FORBIDDEN', file: 'src/a.ts' };
  const policy = { dette: { 'ARCH_IMPORT_FORBIDDEN src/a.ts': 1 } };

  it('blocks inherited findings without an explicit budget', () => {
    expect(refusedDebt([debt], {})).toEqual([debt]);
    expect(refusedDebt([debt], policy)).toEqual([]);
  });

  it('refuses the entire group over budget and scopes it by file', () => {
    expect(refusedDebt([debt, debt], policy)).toHaveLength(2);
    expect(refusedDebt([{ ...debt, file: 'src/b.ts' }], policy)).toHaveLength(1);
  });

  it('retains blockers regardless of a later declaration', () => {
    const entries = [
      { blocker: 'Centimes' },
      { blocker: 'Aucune', done: 'Réserve 1 levée' },
      { blocker: 'Remboursement' },
    ];
    expect(openReserves(entries)).toEqual([
      { step: 1, text: 'Centimes' },
      { step: 3, text: 'Remboursement' },
    ]);
  });
});
