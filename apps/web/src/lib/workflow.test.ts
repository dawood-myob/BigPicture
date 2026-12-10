import { describe, expect, it } from 'vitest';
import { describeAudit, describeChange, splitSnippet, statusActions } from './workflow';

describe('statusActions', () => {
  it('lets editors send for review and withdraw, but not approve', () => {
    expect(statusActions('draft', 'editor').map((a) => a.to)).toEqual(['in_review']);
    expect(statusActions('in_review', 'editor')).toMatchObject([
      { to: 'draft', label: 'Withdraw' },
    ]);
    expect(statusActions('approved', 'editor')).toEqual([]);
  });

  it('lets admins approve, request changes and reopen', () => {
    expect(statusActions('in_review', 'admin').map((a) => a.label)).toEqual([
      'Approve',
      'Request changes',
    ]);
    expect(statusActions('approved', 'admin').map((a) => a.to)).toEqual(['draft']);
  });

  it('offers nothing to viewers', () => {
    expect(statusActions('draft', 'viewer')).toEqual([]);
    expect(statusActions('in_review', undefined)).toEqual([]);
  });
});

describe('splitSnippet', () => {
  it('marks the hits and never produces markup', () => {
    expect(splitSnippet('pay ⟦card⟧ now ⟦<b>⟧')).toEqual([
      { text: 'pay ', hit: false },
      { text: 'card', hit: true },
      { text: ' now ', hit: false },
      { text: '<b>', hit: true },
    ]);
  });

  it('copes with unbalanced markers and empty input', () => {
    expect(splitSnippet('')).toEqual([]);
    expect(splitSnippet('a ⟧ b')).toEqual([
      { text: 'a ', hit: false },
      { text: ' b', hit: false },
    ]);
  });
});

describe('describeAudit', () => {
  it('writes readable sentences', () => {
    expect(describeAudit('diagram.status', { from: 'in_review', to: 'approved' })).toBe(
      'changed the review status from in review to approved',
    );
    expect(
      describeAudit('diagram.status', { from: 'approved', to: 'draft', reason: 'edited' }),
    ).toContain('because it was edited');
    expect(describeAudit('diagram.version', { label: 'Before launch' })).toContain('Before launch');
    expect(describeAudit('something.new', null)).toBe('something.new');
  });
});

describe('describeChange', () => {
  it('lists the changed fields', () => {
    expect(
      describeChange({
        element: 'node',
        label: 'Pay',
        change: 'changed',
        fields: ['label', 'position'],
      }),
    ).toBe('Node “Pay” changed (label, position)');
    expect(describeChange({ element: 'edge', label: 'a → b', change: 'added', fields: [] })).toBe(
      'Edge “a → b” added',
    );
  });
});
