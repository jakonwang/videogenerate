import { computed, reactive, type Ref } from 'vue'
import type { StoryJob, StoryLineEdit, StoryShot } from '../../../../../shared/storyVideo'

type Draft = { text?: string; zh?: string }
export type LineDrafts = ReturnType<typeof useLineDrafts>

const clean = (value: string) => value.replace(/\s*\n\s*/g, ' ').trim()

/** 和现在存着的不一样的才算改过 */
export function lineEdit(shot: Pick<StoryShot, 'id' | 'line'> | undefined, draft: Draft | undefined): StoryLineEdit | null {
  if (!shot?.line || !draft) return null
  const text = draft.text === undefined || clean(draft.text) === shot.line.text ? undefined : clean(draft.text)
  const zh = draft.zh === undefined || clean(draft.zh) === shot.line.zh ? undefined : clean(draft.zh)
  return text === undefined && zh === undefined ? null : { shotId: shot.id, ...(text === undefined ? {} : { text }), ...(zh === undefined ? {} : { zh }) }
}
/** 空着的那句不交上去：另一句改过就靠它重新翻，都没得靠就不能存 */
export function sendable(edit: StoryLineEdit): StoryLineEdit | null {
  const kept = { shotId: edit.shotId, ...(edit.text ? { text: edit.text } : {}), ...(edit.zh ? { zh: edit.zh } : {}) }
  return kept.text || kept.zh ? kept : null
}

/**
 * 正在改、还没存上的台词。只记用户打过字的那几格，定时刷新换了任务也不会把字冲掉；
 * 存的时候又接着打了字，新打的留着。
 */
export function useLineDrafts(job: Ref<StoryJob | undefined>, save: (edits: StoryLineEdit[]) => Promise<boolean>) {
  const drafts = reactive<Record<string, Draft>>({})
  const saving = reactive(new Set<string>())
  const failed = reactive(new Set<string>())
  const shotOf = (id: string) => job.value?.shots.find((shot) => shot.id === id)
  const editOf = (id: string) => lineEdit(shotOf(id), drafts[id])
  const dirty = computed(() => (job.value?.shots ?? []).filter((shot) => editOf(shot.id)).map((shot) => shot.id))
  let queue: Promise<unknown> = Promise.resolve()

  function type(id: string, field: 'text' | 'zh', value: string) {
    failed.delete(id)
    drafts[id] = { ...drafts[id], [field]: value }
  }
  /** 一个存完再存下一个 */
  function saveShot(id: string): Promise<boolean> {
    const next = queue.then(async () => {
      const edit = editOf(id)
      if (!edit) { delete drafts[id]; failed.delete(id); return true }
      const send = sendable(edit)
      if (!send) return false
      const sent = { ...drafts[id] }
      saving.add(id)
      const ok = await save([send])
      saving.delete(id)
      if (!ok) { failed.add(id); return false }
      failed.delete(id)
      const now = drafts[id]
      const left: Draft = {}
      if (now?.text !== undefined && now.text !== sent.text) left.text = now.text
      if (now?.zh !== undefined && now.zh !== sent.zh) left.zh = now.zh
      if (Object.keys(left).length) drafts[id] = left
      else delete drafts[id]
      return true
    })
    queue = next.catch(() => undefined)
    return next
  }
  async function saveAll() {
    await queue
    for (const id of [...dirty.value]) if (!(await saveShot(id))) return false
    return !dirty.value.length
  }
  const isEmpty = (id: string) => { const edit = editOf(id); return Boolean(edit && !sendable(edit)) }
  return { drafts, saving, failed, dirty, type, saveShot, saveAll, isEmpty }
}
