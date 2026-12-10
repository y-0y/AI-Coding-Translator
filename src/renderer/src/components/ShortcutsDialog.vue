<script setup lang="ts">
// Static list of the keyboard flow; opened with ? from anywhere.
import { onMounted, ref } from 'vue'
import { X } from 'lucide-vue-next'

const emit = defineEmits<{ close: [] }>()
const closeButton = ref<HTMLButtonElement | null>(null)
onMounted(() => closeButton.value?.focus())

const GROUPS = [
  {
    title: '会话列表',
    items: [
      { keys: '↑ / ↓ 或 j / k', label: '在会话之间移动' },
      { keys: 'Home / End 或 g / G', label: '跳到第一个 / 最后一个会话' },
      { keys: 'Enter', label: '打开选中的会话' },
      { keys: 'Ctrl + K 或 /', label: '聚焦左侧的会话筛选框' }
    ]
  },
  {
    title: '会话详情',
    items: [
      { keys: 'Ctrl + ↑ / ↓', label: '直接切换到上一个 / 下一个会话' },
      { keys: 'Esc', label: '关闭文件预览；再按一次回到会话列表' },
      { keys: 'Ctrl + 滚轮', label: '放大 / 缩小界面' },
      { keys: 'Ctrl + E', label: '把当前会话导出为 Markdown 文件' }
    ]
  },
  {
    title: '通用',
    items: [
      { keys: 'Ctrl + Shift + F', label: '打开全文搜索（提问、回答、步骤）' },
      { keys: '?', label: '打开或关闭这份快捷键说明' }
    ]
  }
]
</script>

<template>
  <div class="overlay" @click.self="emit('close')" @keydown.esc.stop="emit('close')">
    <section class="dialog shortcuts-dialog" role="dialog" aria-modal="true" aria-labelledby="shortcuts-title">
      <header class="dialog-header">
        <h2 id="shortcuts-title">键盘操作</h2>
        <p>列表和详情页通用；在输入框里打字时快捷键不会触发。</p>
      </header>
      <button ref="closeButton" type="button" class="btn btn-ghost btn-icon dialog-close" aria-label="关闭快捷键说明" @click="emit('close')"><X /></button>
      <div v-for="group in GROUPS" :key="group.title" class="shortcuts-group">
        <h3>{{ group.title }}</h3>
        <dl>
          <template v-for="item in group.items" :key="item.keys">
            <dt><kbd>{{ item.keys }}</kbd></dt>
            <dd>{{ item.label }}</dd>
          </template>
        </dl>
      </div>
    </section>
  </div>
</template>
