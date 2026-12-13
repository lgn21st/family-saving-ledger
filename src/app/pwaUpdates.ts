import { ref, watch } from 'vue';

// Each tab has its own set of active editors. Vue releases each hold on unmount.
const holds = ref(0);
export const deferPwaReloadWhile = (busy: () => boolean) => {
  watch(busy, (blocked, _, onCleanup) => {
    if (!blocked) return;
    holds.value++;
    onCleanup(() => { holds.value--; });
  }, { immediate: true, flush: 'sync' });
};

/** A home-screen app can resume without navigating, so explicitly check updates. */
export const startPwaUpdates = (reload = () => window.location.reload()) => {
  const workers = navigator.serviceWorker;
  if (!workers) return;
  let controller = workers.controller;
  const pending = ref(false);
  const onControllerChange = () => {
    const next = workers.controller;
    // First install claims this page too, but hasn't replaced a running worker.
    if (controller && next && next !== controller) pending.value = true;
    controller = next;
  };
  const unwatch = watch(
    () => pending.value && holds.value === 0,
    ready => { if (ready) reload(); },
    { flush: 'post', once: true },
  );
  workers.addEventListener('controllerchange', onControllerChange);
  let active = true;
  let registration: ServiceWorkerRegistration | undefined;
  let checking = false;
  const check = async () => {
    if (!active || checking || !navigator.onLine) return;
    checking = true;
    try {
      if (!registration) {
        const result = await workers.register('/sw.js', { updateViaCache: 'none' });
        if (!active) return;
        registration = result;
      }
      await registration.update();
    } catch {
      // Keep retrying after offline or failed deployment checks.
    } finally { checking = false; }
  };
  document.addEventListener('visibilitychange', check);
  window.addEventListener('pageshow', check);
  window.addEventListener('online', check);
  const timer = window.setInterval(check, 60_000);
  void check();
  const stop = () => {
    active = false;
    unwatch();
    workers.removeEventListener('controllerchange', onControllerChange);
    clearInterval(timer);
    document.removeEventListener('visibilitychange', check);
    window.removeEventListener('pageshow', check);
    window.removeEventListener('online', check);
  };
  return { check, stop };
};
