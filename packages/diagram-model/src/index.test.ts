import { describe, expect, it } from 'vitest';
import { PACKAGE_NAME } from './index.js';

describe('diagram-model', () => {
  it('exposes its package name', () => {
    expect(PACKAGE_NAME).toBe('@bigpicture/diagram-model');
  });
});
