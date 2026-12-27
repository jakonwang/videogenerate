/** 剧情创意：正在改的台词不会丢，只交改过的那几格（npx tsx test/story-video-ui.smoke.ts） */
import assert from 'node:assert/strict'
import { ref } from 'vue'
import type { StoryJob, StoryLineEdit } from '../src/shared/storyVideo'
import { lineEdit, sendable, useLineDrafts } from '../src/renderer/src/ui/views/story-video/useLineDrafts'

const make = () => ({ shots: [
  { id: 's1', line: { mode: 'speak', text: 'Xin chào', zh: '你好' } },
  { id: 's2', line: { mode: 'caption', text: 'Đẹp quá', zh: '真好看' } },
  { id: 's3' },
] }) as unknown as StoryJob

async function main() {
  const shot = make().shots[0]
  assert.equal(lineEdit(shot, { text: ' Xin chào \n' }), null, '多打空格换行不算改')
  assert.deepEqual(lineEdit(shot, { zh: '早' }), { shotId: 's1', zh: '早' })
  assert.equal(lineEdit(make().shots[2], { text: 'x' }), null, '没有台词的镜头不能改')
  assert.deepEqual(sendable({ shotId: 's1', text: '', zh: '早' }), { shotId: 's1', zh: '早' }, '空的那句靠另一句重新翻')
  assert.equal(sendable({ shotId: 's1', text: '' }), null)

  const job = ref<StoryJob | undefined>(make())
  const sent: StoryLineEdit[][] = []
  let ok = true
  let during = () => {}
  const lines = useLineDrafts(job, async (edits) => {
    sent.push(edits)
    during()
    if (ok) {
      const next = structuredClone(make())
      for (const edit of edits) Object.assign(next.shots.find((item) => item.id === edit.shotId)!.line!, edit.text ? { text: edit.text } : {}, edit.zh ? { zh: edit.zh } : {})
      job.value = next
    }
    return ok
  })

  lines.type('s1', 'zh', '早上好')
  job.value = make()
  assert.equal(lines.drafts.s1.zh, '早上好', '定时刷新不冲掉正在打的字')
  assert.deepEqual(lines.dirty.value, ['s1'])

  ok = false
  assert.equal(await lines.saveShot('s1'), false)
  assert.ok(lines.failed.has('s1'))
  assert.equal(lines.drafts.s1.zh, '早上好', '没存上字还在')

  ok = true
  assert.equal(await lines.saveShot('s1'), true)
  assert.equal(lines.failed.has('s1'), false, '再存一次成功了，就不再提示没存上')
  assert.equal(lines.drafts.s1, undefined)

  lines.type('s2', 'text', 'Đẹp')
  during = () => { during = () => {}; lines.type('s2', 'text', 'Đẹp lắm') }
  await lines.saveShot('s2')
  assert.equal(lines.drafts.s2.text, 'Đẹp lắm', '存的时候接着打的字留着')
  assert.equal(await lines.saveAll(), true)
  assert.deepEqual(sent.at(-1), [{ shotId: 's2', text: 'Đẹp lắm' }])

  const count = sent.length
  lines.type('s1', 'text', '')
  assert.ok(lines.isEmpty('s1'))
  assert.equal(await lines.saveAll(), false, '空台词不交上去')
  assert.equal(sent.length, count)
  console.log('story-video-ui smoke OK')
}
main().catch((error) => { console.error(error); process.exitCode = 1 })
