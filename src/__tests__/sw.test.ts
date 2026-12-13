import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('workbox-precaching', () => ({
  cleanupOutdatedCaches: vi.fn(), precacheAndRoute: vi.fn(), createHandlerBoundToURL: vi.fn(),
}));
vi.mock('workbox-routing', () => ({ NavigationRoute: class {}, registerRoute: vi.fn() }));

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

describe('immediate service worker updates', () => {
  it('claims pages without navigating them', async () => {
    const scope = Object.assign(new EventTarget(), {
      skipWaiting: vi.fn(async () => {}),
      clients: { claim: vi.fn(async () => {}), matchAll: vi.fn() },
      __WB_MANIFEST: [],
    });
    vi.stubGlobal('self', scope);
    await import('../sw');
    expect(scope.skipWaiting).toHaveBeenCalledTimes(1);
    const waitUntil = vi.fn<(work: Promise<unknown>) => void>();
    scope.dispatchEvent(Object.assign(new Event('activate'), { waitUntil }));
    await expect(waitUntil.mock.calls[0]![0]).resolves.toBeUndefined();
    expect(scope.clients.claim).toHaveBeenCalledTimes(1);
    expect(scope.clients.matchAll).not.toHaveBeenCalled();
  });
});
