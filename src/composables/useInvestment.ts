import { onScopeDispose, reactive, watch, type Ref } from "vue";
import type { AppUser, Investment, SupabaseRpcClient } from "../types";

export function useInvestment(client: SupabaseRpcClient, user: Ref<AppUser | null>, child: Readonly<Ref<AppUser | null>>) {
  const state = reactive({
    data: null as Investment | null,
    error: false,
    loading: false,
    retry: () => load(failedPage),
    more: () => load(true),
  });
  let request = 0;
  let failedPage = false;
  async function load(append = false) {
    const actor = user.value;
    const childId = child.value?.id;
    const previous = state.data;
    if (!actor || !childId || (append && (state.loading || !previous?.more))) return;
    const token = ++request;
    state.loading = true;
    state.error = false;
    try {
      const { data, error } = await client.rpc("read_investment", {
        p_actor_id: actor.id,
        p_child_id: childId,
        p_before: append ? previous?.rows.at(-1)?.day : null,
      });
      if (request !== token) return;
      const page = data as Investment | null;
      if (error || (page && page.childId !== childId)) throw new Error("Investment read failed");
      if (append && previous && page) {
        // A fill between pages can invalidate earlier pending rows.
        if (previous.period !== page.period || previous.shares !== page.shares ||
            previous.pending !== page.pending) {
          void load();
          return;
        }
        page.rows = previous.rows.concat(page.rows);
      }
      state.data = page;
    } catch {
      if (request === token) {
        failedPage = append;
        state.error = true;
      }
    } finally {
      if (request === token) state.loading = false;
    }
  }
  watch([user, () => child.value?.id], () => {
    request++;
    state.data = null;
    state.error = state.loading = false;
    void load();
  }, { immediate: true, flush: "sync" });
  onScopeDispose(() => { request++; });
  return { state, refresh: load };
}
