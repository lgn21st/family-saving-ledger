import { afterEach, onTestFinished, describe, expect, it, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { effectScope, ref } from 'vue';
import { deferPwaReloadWhile, startPwaUpdates } from '../app/pwaUpdates';

const setup = (failRegistration = false) => {
  const registration = { update: vi.fn(async () => {}) };
  const workers = Object.assign(new EventTarget(), {
    register: vi.fn(async () => registration),
    controller: null as object | null,
  });
  if (failRegistration) workers.register.mockRejectedValueOnce(new Error('offline'));
  vi.stubGlobal('navigator', { serviceWorker: workers, onLine: true });
  const reload = vi.fn();
  const updates = startPwaUpdates(reload)!;
  onTestFinished(updates.stop);
  const claim = () => {
    workers.controller = {};
    workers.dispatchEvent(new Event('controllerchange'));
  };
  return { workers, registration, reload, claim, ...updates };
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('PWA update checks', () => {
  it('checks on launch, foreground, restored pages, network restoration and every minute', async () => {
    vi.useFakeTimers();
    const t = setup();
    await flushPromises();
    expect(t.workers.register).toHaveBeenCalledWith('/sw.js', { updateViaCache: 'none' });
    expect(t.registration.update).toHaveBeenCalledTimes(1);
    document.dispatchEvent(new Event('visibilitychange'));
    await flushPromises();
    window.dispatchEvent(new Event('pageshow'));
    await flushPromises();
    window.dispatchEvent(new Event('online'));
    await flushPromises();
    vi.advanceTimersByTime(60_000);
    await flushPromises();
    expect(t.registration.update).toHaveBeenCalledTimes(5);
  });
  it('skips first install and reloads once on replacement', async () => {
    const t = setup();
    t.claim();
    await flushPromises();
    expect(t.reload).not.toHaveBeenCalled();
    await t.check();
    expect(t.registration.update).toHaveBeenCalledTimes(2);
    t.claim();
    await flushPromises();
    t.claim();
    await flushPromises();
    expect(t.reload).toHaveBeenCalledTimes(1);
  });
  it('keeps checking in background and waits for all drafts and writes', async () => {
    const t = setup();
    const form = effectScope();
    const app = effectScope();
    onTestFinished(() => { form.stop(); app.stop(); });
    const writing = ref(false);
    form.run(() => deferPwaReloadWhile(() => true));
    app.run(() => deferPwaReloadWhile(() => writing.value));
    t.claim();
    await flushPromises();
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    t.claim();
    await flushPromises();
    expect(t.registration.update).toHaveBeenCalledTimes(2);
    expect(t.reload).not.toHaveBeenCalled();
    writing.value = true;
    form.stop();
    t.claim();
    await flushPromises();
    expect(t.reload).not.toHaveBeenCalled();
    writing.value = false;
    await flushPromises();
    expect(t.reload).toHaveBeenCalledTimes(1);
  });
  it('retries failed registration and failed update checks', async () => {
    const t = setup(true);
    await flushPromises();
    window.dispatchEvent(new Event('online'));
    await flushPromises();
    expect(t.workers.register).toHaveBeenCalledTimes(2);
    t.registration.update.mockRejectedValueOnce(new Error('offline'));
    window.dispatchEvent(new Event('online'));
    await flushPromises();
    window.dispatchEvent(new Event('online'));
    await flushPromises();
    expect(t.registration.update).toHaveBeenCalledTimes(3);
  });
  it('merges overlapping checks and removes listeners and timers on disposal', async () => {
    vi.useFakeTimers();
    const t = setup();
    await flushPromises();
    let finish!: () => void;
    t.registration.update.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    window.dispatchEvent(new Event('online'));
    window.dispatchEvent(new Event('pageshow'));
    expect(t.registration.update).toHaveBeenCalledTimes(2);
    finish();
    await flushPromises();
    t.claim();
    t.stop();
    t.claim();
    window.dispatchEvent(new Event('online'));
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(60_000);
    await flushPromises();
    expect(t.reload).not.toHaveBeenCalled();
    expect(t.registration.update).toHaveBeenCalledTimes(2);
  });
});
