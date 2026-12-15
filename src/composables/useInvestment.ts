import { onScopeDispose, reactive, watch, type Ref } from "vue";
import type { AppUser, Investment, SupabaseRpcClient } from "../types";

export type InvestmentState = ReturnType<typeof useInvestment>["state"];

export function useInvestment(client: SupabaseRpcClient, user: Ref<AppUser | null>,
  child: Readonly<Ref<AppUser | null>>, savingsId?: Readonly<Ref<string | null>>) {
  const state = reactive({
    data: null as Investment | null,
    selected: false,
    error: false,
    loading: false,
    retry: () => load(),
    select: () => {
      state.selected = true;
      if (!state.data?.trend && !state.loading) void load();
    },
  });
  let request = 0;
  async function load() {
    const actor = user.value;
    const childId = child.value?.id;
    if (!actor || !childId) return;
    const token = ++request;
    // During login a null savings ID can mean selection is still in progress.
    const full = state.selected;
    state.loading = true;
    state.error = false;
    try {
      const { data, error } = await client.rpc(full ? "read_investment_history" : "read_investment", {
        p_actor_id: actor.id, p_child_id: childId,
      });
      if (request !== token) return;
      const page = data as Investment | null;
      if (error || (page && page.childId !== childId)) throw new Error("Investment read failed");
      state.data = page;
      if (!page) state.selected = false;
      else if (savingsId?.value === null) state.selected = true;
      if (page && state.selected && !full) void load();
    } catch {
      if (request === token && (!full || state.selected)) state.error = true;
    } finally {
      if (request === token) state.loading = false;
    }
  }
  watch([user, () => child.value?.id], () => {
    request++;
    state.data = null;
    state.selected = state.error = state.loading = false;
    void load();
  }, { immediate: true, flush: "sync" });
  if (savingsId) watch(savingsId, id => {
    if (!id && state.data) state.select();
    else if (id) state.selected = false;
  });
  onScopeDispose(() => { request++; });
  return { state, refresh: load };
}
