<template>
  <section class="surface-card mt-5 mx-auto max-w-5xl p-5 sm:p-7" data-testid="child-card">
    <div
      :inert="Boolean(confirmingChild) || undefined"
      :aria-hidden="confirmingChild ? 'true' : undefined"
    >
    <div class="flex items-center justify-between gap-2">
        <span class="rounded-full bg-brand-50 px-3 py-1.5 text-xs font-semibold text-brand-700">
          {{ childUsers.length }} 位孩子
        </span>
        <button
          type="button"
          class="button-secondary min-h-11 px-3 text-xs"
          :aria-expanded="showChildCreator"
          @click="showChildCreator = !showChildCreator"
        >
          {{ showChildCreator ? "收起添加" : "添加孩子" }}
        </button>
    </div>

    <div class="mt-3 flex flex-col gap-4">
    <div v-if="showChildCreator" class="rounded-2xl bg-slate-50 p-4 sm:p-5">
      <h2 class="text-base font-semibold text-slate-950">添加孩子</h2>
      <div class="mt-4 grid gap-4 sm:grid-cols-2">
        <div>
          <label for="new-child-name" class="field-label">孩子姓名</label>
          <input
            id="new-child-name"
            v-model="newChildName"
            name="new-child-name"
            type="text"
            autocomplete="off"
            placeholder="孩子姓名"
            class="app-input"
          />
        </div>
        <div>
          <label for="new-child-pin" class="field-label">4 位登录 PIN</label>
          <input
            id="new-child-pin"
            :value="newChildPin"
            name="new-child-pin"
            type="password"
            inputmode="numeric"
            pattern="[0-9]*"
            maxlength="4"
            autocomplete="new-password"
            spellcheck="false"
            placeholder="PIN（4 位）"
            class="app-input numeric text-center tracking-[0.28em]"
            @input="onPinInput"
          />
        </div>
      </div>

      <fieldset class="mt-5">
        <legend class="field-label">选择头像</legend>
        <div class="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
          <button
            v-for="avatar in childAvatars"
            :key="avatar.id"
            type="button"
            :aria-pressed="avatar.id === newChildAvatarId"
            :class="[
              'flex min-w-0 flex-col items-center gap-2 rounded-2xl border p-3 text-sm transition-[border-color,background-color,box-shadow,transform] focus-visible:ring-3 focus-visible:ring-brand-100 focus-visible:outline-none active:translate-y-px',
              avatar.id === newChildAvatarId
                ? 'border-brand-400 bg-brand-50 ring-1 ring-brand-200'
                : 'border-slate-200 bg-white hover:border-brand-300',
            ]"
            @click="newChildAvatarId = avatar.id"
          >
            <Avatar
              :avatar-id="avatar.id"
              :options="avatarOptions"
              role="child"
              class="h-14 w-14"
            />
            <span class="w-full truncate text-xs text-slate-600">{{ avatar.label }}</span>
          </button>
        </div>
      </fieldset>
      <button class="button-primary mt-5" :disabled="loading" @click="handleCreateChild">
        创建孩子
      </button>
    </div>

    <div>
      <h2 class="sr-only">现有孩子</h2>
      <p v-if="childUsers.length === 0" class="mt-3 text-sm text-slate-500">
        暂无孩子。
      </p>
      <ul v-else class="mt-4 grid gap-3 sm:grid-cols-2">
        <li
          v-for="child in childUsers"
          :key="child.id"
          class="rounded-2xl border border-slate-200 bg-white p-4"
        >
          <div class="flex min-w-0 items-center gap-3">
            <Avatar
              :avatar-id="child.avatar_id"
              :options="avatarOptions"
              role="child"
              class="h-12 w-12 shrink-0"
            />
            <div class="min-w-0 flex-1">
              <template v-if="editingChildId === child.id">
                <label :for="`child-name-${child.id}`" class="sr-only">孩子姓名</label>
                <input
                  :id="`child-name-${child.id}`"
                  v-model="editingChildName"
                  name="child-name"
                  type="text"
                  autocomplete="off"
                  class="app-input"
                />
              </template>
              <template v-else>
                <p class="truncate text-base font-semibold text-slate-950">{{ child.name }}</p>
                <p class="mt-0.5 text-xs text-slate-500">孩子账户 · 可登录查看</p>
              </template>
            </div>
          </div>
          <div class="mt-4 flex flex-wrap gap-2">
            <template v-if="editingChildId === child.id">
              <button
                type="button"
                class="button-primary min-h-11 px-3 py-1.5 text-xs"
                :disabled="loading"
                @click="handleUpdateChild"
              >
                保存
              </button>
              <button
                type="button"
                class="button-quiet min-h-11 px-3 py-1.5 text-xs"
                :disabled="loading"
                @click="cancelEditChild"
              >
                取消
              </button>
            </template>
            <button
              v-else
              type="button"
              class="button-secondary min-h-11 px-3 py-1.5 text-xs"
              :disabled="loading"
              @click="startEditChild(child)"
            >
              编辑
            </button>
            <button
              v-if="editingChildId !== child.id" type="button" class="button-quiet min-h-11 text-brand-700"
              @click="onManageAccounts(child.id)">管理账户</button>
            <button
              v-if="editingChildId === child.id"
              type="button"
              class="button-danger min-h-11 px-3 py-1.5 text-xs"
              :disabled="loading"
              @click="requestArchive(child)"
            >
              归档
            </button>
          </div>
          <p v-if="editingChildId === child.id" class="mt-2 text-xs text-slate-600">归档前，请先将该孩子所有账户余额清零。</p>
        </li>
      </ul>
    </div>
    </div>
    </div>

    <ConfirmActionDialog
      v-if="confirmingChild"
      title-id="archive-child-dialog-title"
      description-id="archive-child-dialog-description"
      kicker="保留历史记录"
      :title="`归档「${confirmingChild.name}」？`"
      description="孩子及其账户会从日常界面隐藏，但历史账本仍会保留。"
      detail="归档前所有账户余额必须为零；本月尚未结算的利息不会补发。"
      confirm-label="确认归档"
      :loading="loading"
      :on-cancel="cancelArchive"
      :on-confirm="confirmArchive"
    />
  </section>
</template>

<script setup lang="ts">
import { deferPwaReloadWhile } from "../app/pwaUpdates";
import { nextTick, ref } from "vue";
import Avatar from "../components/Avatar.vue";
import ConfirmActionDialog from "../components/ConfirmActionDialog.vue";
import { useMemberManagement } from "./useMemberManagement";
import { avatarOptions } from "../config";
import type { AppUser } from "../types";
import type { MemberServices } from "./contracts";

const { services, onManageAccounts } = defineProps<{ services: MemberServices; onManageAccounts: (id: string) => void }>();
const { childUsers } = services;
const childAvatars = avatarOptions.filter((avatar) => avatar.role === "child");
const {
  newChildName, newChildPin, newChildAvatarId, editingChildName, editingChildId,
  loading, handleCreateChild, startEditChild, handleUpdateChild, cancelEditChild,
  handleArchiveChild,
} = useMemberManagement({ ...services, defaultAvatarId: childAvatars[0]?.id ?? "" });

deferPwaReloadWhile(() => Boolean(
  loading.value || editingChildId.value || newChildName.value || newChildPin.value ||
  newChildAvatarId.value !== (childAvatars[0]?.id ?? ""),
));

const showChildCreator = ref(childUsers.value.length === 0);
const confirmingChild = ref<AppUser | null>(null);
const archiveTrigger = ref<HTMLElement | null>(null);

const requestArchive = (child: AppUser) => {
  archiveTrigger.value = document.activeElement as HTMLElement | null;
  confirmingChild.value = child;
};
const cancelArchive = async () => {
  confirmingChild.value = null;
  await nextTick();
  archiveTrigger.value?.focus();
  archiveTrigger.value = null;
};
const confirmArchive = async () => {
  if (!confirmingChild.value) return;
  await handleArchiveChild(confirmingChild.value.id);
  confirmingChild.value = null;
  archiveTrigger.value = null;
};

const onPinInput = (event: Event) => {
  const target = event.target as HTMLInputElement | null;
  if (!target) return;
  target.value = target.value.replace(/\D/g, "");
  newChildPin.value = target.value;
};
</script>
