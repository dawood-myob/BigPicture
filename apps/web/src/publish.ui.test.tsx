import { renderToString } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { request, setUnauthorizedHandler } from './lib/api';
import { describeExpiry, embedSnippet, embedUrl, shareUrl } from './lib/publishTypes';
import { ShareViewPage } from './pages/ShareView';

describe('publishTypes', () => {
  it('builds share and embed urls', () => {
    expect(shareUrl('https://x.test', 'abc')).toBe('https://x.test/s/abc');
    expect(embedUrl('https://x.test', 'abc')).toBe('https://x.test/embed/abc');
  });

  it('strips markup characters from the iframe title', () => {
    const html = embedSnippet('https://x.test', 'abc', 'A "<b>&" title');
    expect(html).toContain('title="A b title"');
    expect(html).toContain('src="https://x.test/embed/abc"');
    expect(html).not.toContain('<b>');
  });

  it('describes expiry', () => {
    expect(describeExpiry(null)).toBe('never expires');
    expect(describeExpiry('2030-01-01T00:00:00Z')).toMatch(/^expires /);
  });
});

describe('share 401 handling', () => {
  const unauthorized = () =>
    vi.fn(
      async () =>
        new Response(JSON.stringify({ error: { code: 'password_required', message: 'x' } }), {
          status: 401,
        }),
    ) as unknown as typeof fetch;

  it('does not sign the user out when a share link asks for a password', async () => {
    const handler = vi.fn();
    setUnauthorizedHandler(handler);
    await expect(request('POST', '/api/share/t/open', {}, unauthorized())).rejects.toMatchObject({
      status: 401,
    });
    expect(handler).not.toHaveBeenCalled();
    await expect(request('GET', '/api/diagrams', undefined, unauthorized())).rejects.toBeDefined();
    expect(handler).toHaveBeenCalledOnce();
    setUnauthorizedHandler(undefined);
  });
});

describe('ShareViewPage', () => {
  it.each([false, true])('renders a loading state without app chrome (embed=%s)', (embed) => {
    const html = renderToString(
      <MemoryRouter initialEntries={['/s/abc']}>
        <Routes>
          <Route path="/s/:token" element={<ShareViewPage embed={embed} />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(html).toContain('Loading');
    expect(html).not.toContain('Sign in');
  });
});
