<template>
  <main id="main-content" class="flex min-h-dvh items-center px-4 py-6">
    <div class="mx-auto w-full max-w-md">
      <header class="mb-5 flex items-center gap-3">
        <svg aria-hidden="true" viewBox="0 0 48 48" class="size-12">
          <rect width="48" height="48" rx="14" fill="var(--color-brand-600)"/>
          <path d="M10 23 24 11 38 23M15 22V36H33V22" fill="none" stroke="white" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>
          <circle cx="24" cy="26" r="5" fill="#ffda93"/>
        </svg>
        <div>
          <p class="section-kicker">Home Bank</p>
          <h1 class="text-xl font-bold">家庭储蓄账本</h1>
        </div>
      </header>
      <section class="surface-card p-5 sm:p-7">
        <h2 class="section-title">选择你的身份</h2>

        <p
          v-if="!isSupabaseConfigured"
          class="mt-6 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
          role="alert"
        >
          请先配置 Supabase 连接后再登录。
        </p>
        <p
          v-else-if="loginUsersState === 'loading'"
          class="mt-6 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600"
          role="status"
        >
          正在加载家庭成员…
        </p>
        <div
          v-else-if="loginUsersState === 'error'"
          class="mt-6 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
        >
          <p role="alert">家庭成员加载失败，请检查网络后重试。</p>
          <button type="button" class="button-secondary mt-3 w-full" @click="retry">
            重新加载成员
          </button>
        </div>
        <p
          v-else-if="loginUsers.length === 0"
          class="mt-6 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600"
        >
          暂无可登录成员，请联系家长检查账本。
        </p>

        <template v-else>
          <div class="mt-6 grid grid-cols-1 gap-3">
            <button
              v-for="entry in loginUsers"
              :key="entry.id"
              type="button"
              :aria-label="entry.name"
              :aria-pressed="entry.id === selectedLoginUserId"
              :class="[
                'group flex min-w-0 items-center gap-2 rounded-2xl border p-2 min-[360px]:gap-3 min-[360px]:p-3 text-left transition-[border-color,background-color,box-shadow,transform] focus-visible:ring-3 focus-visible:ring-brand-100 focus-visible:outline-none active:translate-y-px',
                entry.id === selectedLoginUserId
                  ? 'border-brand-400 bg-brand-50 shadow-sm ring-1 ring-brand-200'
                  : 'border-slate-200 bg-white hover:border-brand-300 hover:bg-brand-50/60',
              ]"
              @click="onSelectLoginUser(entry.id); pinInput?.focus()"
            >
              <Avatar
                :avatar-id="entry.avatar_id"
                :options="avatarOptions"
                :role="entry.role"
                class="h-14 w-14 shrink-0"
              />
              <span class="min-w-0">
                <span class="block truncate text-base font-semibold text-slate-900">
                  {{ entry.name }}
                </span>
                <span class="mt-0.5 block text-xs text-slate-500">
                  {{ entry.role === "parent" ? "家长 · 可管理账本" : "孩子 · 查看我的储蓄" }}
                </span>
              </span>
              <span
                v-if="entry.id === selectedLoginUserId"
                class="ml-auto shrink-0 rounded-full bg-brand-700 px-2 py-1 text-[11px] font-semibold text-white"
              >
                <span class="min-[400px]:hidden">✓</span>
                <span class="max-[400px]:sr-only">已选择</span>
              </span>
            </button>
          </div>

          <form class="mt-6" @submit.prevent="onLogin">
            <label for="login-pin" class="field-label">4 位 PIN</label>
            <input
              id="login-pin"
              ref="pinInput"
              :value="loginPin"
              name="pin"
              type="password"
              inputmode="numeric"
              pattern="[0-9]*"
              maxlength="4"
              autocomplete="current-password"
              spellcheck="false"
              placeholder="PIN"
              class="app-input numeric h-14 text-center text-xl tracking-[0.45em]"
              @input="handlePinInput"
            />
            <button
              type="submit"
              :disabled="loading"
              class="button-primary mt-4 w-full"
              :aria-label="selectedLoginUser ? `登录 ${selectedLoginUser.name}` : '登录'"
            >
              {{
                loading
                  ? "登录中…"
                  : selectedLoginUser
                    ? `进入 ${selectedLoginUser.name} 的账本`
                    : "进入家庭账本"
              }}
            </button>
          </form>
        </template>

        <p
          v-if="(sessionStatus || status) && loginUsersState !== 'error'"
          class="mt-4 rounded-xl bg-rose-50 px-3 py-2.5 text-sm text-rose-700"
          aria-live="polite"
        >
          {{ sessionStatus ?? status }}
        </p>
      </section>
    </div>
  </main>
</template>

<script setup lang="ts">
import { deferPwaReloadWhile } from "../app/pwaUpdates";
import { nextTick, ref } from "vue";
import Avatar from "./Avatar.vue";
import type { AppUser } from "../types";
import type { AvatarOption } from "../config";

const props = defineProps<{
  isSupabaseConfigured: boolean;
  loginUsers: AppUser[];
  loginUsersState: "loading" | "ready" | "error";
  selectedLoginUserId: string | null;
  loginPin: string;
  loading: boolean;
  selectedLoginUser: AppUser | null;
  sessionStatus: string | null;
  status: string | null;
  avatarOptions: AvatarOption[];
  onSelectLoginUser: (id: string) => void;
  onLogin: () => void;
  onRetry: () => Promise<void>;
}>();

deferPwaReloadWhile(() => props.loading || Boolean(props.loginPin));

const pinInput = ref<HTMLInputElement | null>(null);
const retry = async () => {
  await props.onRetry();
  await nextTick();
  pinInput.value?.focus();
};

const emit = defineEmits<{
  (event: "update:loginPin", value: string): void;
}>();

const handlePinInput = (event: Event) => {
  const target = event.target as HTMLInputElement | null;
  if (!target) return;
  target.value = target.value.replace(/\D/g, "");
  emit("update:loginPin", target.value);
};
</script>
