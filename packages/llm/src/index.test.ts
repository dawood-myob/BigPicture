import { describe, expect, it } from 'vitest';
import { PACKAGE_NAME } from './index.js';

describe('llm', () => {
  it('exposes its package name', () => {
    expect(PACKAGE_NAME).toBe('@bigpicture/llm');
  });
});
