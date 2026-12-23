import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

/** 选的模型维护时只换便宜的；最贵的绝不自动顶上；挂车不挂标题写着别款的商品 */
async function main() {
  const { callVision, effectiveModel, secondVisionTarget } = await import('../src/main/modules/mix-pool/tagger')
  const { grsaiCredits, isPriceyModel } = await import('../src/main/modules/clone/chatModels')
  const { titleAgrees } = await import('../src/main/modules/ai-manager/autoPublish')

  for (const model of ['gpt-6-astra', 'gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-5.6-sol', 'gemini-3-pro', 'gemini-3.1-pro', 'claude-opus-5']) assert.ok(isPriceyModel(model), model)
  for (const model of ['gemini-3.8-flash', 'gemini-2.5-flash', 'gemini-3.5-flash-lite', 'gpt-4.1-mini', 'gpt-5-mini', 'qwen3-vl-plus']) assert.ok(!isPriceyModel(model), model)

  const asked: string[] = []
  let down = new Set(['gemini-3.1-pro', 'gemini-2.5-pro'])
  const server = createServer((req, res) => {
    if (req.method === 'GET') return void res.end(JSON.stringify({ data: ['gpt-6.3-astra', 'gpt-6-astra', 'gpt-6.2-sol', 'gemini-9-flash'].map((id) => ({ id })) }))
    let body = ''
    req.on('data', (part) => (body += part)).on('end', () => {
      const { model } = JSON.parse(body)
      asked.push(model)
      if (down.has(model) || (down.has('all-known') && model !== 'gemini-9-flash' && !/astra|sol/.test(model))) return void (res.statusCode = 400, res.end('{"error":"该模型维护中"}'))
      res.end(JSON.stringify({ choices: [{ message: { content: `ok ${model}` } }] }))
    })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const target = { kind: 'grsai' as const, baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, apiKey: 'test', model: 'gemini-3.1-pro' }

  assert.match(await callVision(target, 's', [{ text: 'hi' }]), /gemini-3-flash/)
  assert.equal(effectiveModel(target), 'gemini-3-flash')
  assert.notEqual(secondVisionTarget(target).model, effectiveModel(target), '第二意见得是另一个模型')
  asked.length = 0
  await callVision(target, 's', [{ text: 'hi' }])
  assert.deepEqual(asked, ['gemini-3-flash'], '记住顶上的，不重复去试坏的')

  down = new Set(['all-known'])
  const other = { ...target, model: 'gemini-3-pro' }
  assert.match(await callVision(other, 's', [{ text: 'hi' }]), /gemini-9-flash/)
  down.add('gemini-9-flash')
  await assert.rejects(callVision({ ...target, model: 'gemini-2.5-pro' }, 's', [{ text: 'hi' }]), /都不可用/)
  assert.ok(!asked.some((model) => /astra|sol/.test(model)), '宁可报错也不用最贵的')
  // 主看 sol、第二意见 3.8；3.8 报错就问回 sol，不掉到更差的
  const sol = { ...target, model: 'gpt-6.2-sol' }
  const second = secondVisionTarget(sol)
  assert.equal(second.model, 'gemini-3.8-flash')
  down = new Set(['gemini-3.8-flash'])
  assert.match(await callVision(second, 's', [{ text: 'hi' }]), /gpt-6\.2-sol/)
  server.close()

  assert.equal(grsaiCredits('gpt-6-astra', '{"usage":{"prompt_tokens":10000,"completion_tokens":1000}}')?.credits, 1200)
  assert.equal(grsaiCredits('gemini-3.8-flash', '{"usage":{"prompt_tokens":10000,"completion_tokens":1000}}')?.credits, 190)

  assert.equal(titleAgrees('Bông Tai Cỏ Bốn Lá 316L Titanium Cao Cấp A-1005', 'A-1000'), false)
  assert.equal(titleAgrees('[HOT] Mua 1 Đôi Tặng 1 Size 3mm 4mm 5mm A-1000', 'A-1000'), true)
  assert.equal(titleAgrees('Bông tai không ghi mã', 'A-1000'), true)
  console.log('vision-cost smoke passed')
}
main().catch((error) => { console.error(error); process.exit(1) })
