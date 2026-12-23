import assert from 'node:assert/strict'
import { planDay } from '../src/main/modules/ai-manager/brain'
import { normalizeAiManagerSettings } from '../src/shared/aiManager'

async function main() {
  const item = (id: string, tool: string, area: string) => ({ id, key: id, tool, area, title: id, reason: '', priority: 1, undoable: false, payload: { type: 'reminder' } }) as any
  const stats = { adGmv: 0, adCost: 0, roi: 0, monthElapsed: 0.5, tasksThisMonth: 0, adSource: 'none', dataThrough: '', currency: 'VND' } as any
  let system = ''
  const { picks } = await planDay({
    candidates: [item('c1', 'variants', 'content'), item('c2', 'creator_samples', 'creators'), item('c3', 'reminder', 'ads'), item('c4', 'variants', 'content'), item('c5', 'creator_spark', 'creators')],
    settings: normalizeAiManagerSettings({}), stats, rejected: [],
    complete: async (input) => { system = input.system; return JSON.stringify({ summary: '今天先补素材', highlights: [], picks: ['c1'] }) },
  })
  assert.deepEqual(picks.map((p) => p.id), ['c3', 'c1', 'c2', 'c5'], 'AI 没选的达人事项不能丢，没选的出素材可以丢')
  assert.match(system, /creator_/)
  console.log('ai-manager-brain smoke passed')
}
void main()
