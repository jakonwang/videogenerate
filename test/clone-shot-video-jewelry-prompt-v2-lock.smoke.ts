import assert from 'node:assert/strict'

async function main() {
  const { buildFinalShotVideoPositivePrompt } = await import('../src/main/modules/clone/prompt')

  const prompt = buildFinalShotVideoPositivePrompt({
    shot: {
      id: 'shot_1',
      index: 0,
      productType: 'earrings' as any,
      scriptText: '展示耳环佩戴效果',
      generationPrompt: 'close-up silver earring with realistic metallic and stone detail',
      visualDescription: 'close-up of model wearing the earrings in a real social-commerce scene',
      actionDescription: 'slight head turn and subtle hand touch near the ear',
      cameraDescription: 'closeup framing, gentle push-in',
      productFocus: 'keep earring structure and material readable',
      materialNeed: 'S925 silver hoop earrings with clear stones and star pendant',
      motion: 'subtle camera movement',
      framing: 'closeup',
      shotType: 'model_demo' as any,
      compiledPrompt: '',
    },
    productIdentityText: 'exact same bound product only',
    productMode: 'STRICT' as any,
  })

  assert.match(prompt, /^Shot: .+, continuing the base image as one real, continuous camera recording at natural speed\./i)
  assert.match(prompt, /Product Lock: The Earring stays the exact same single product shown in the base image/i)
  assert.match(prompt, /Do not redesign or regenerate it and do not invent unseen parts/i)
  assert.match(prompt, /Scene Lock: Keep the base image framing, background, lighting direction and color grade\./i)
  assert.match(prompt, /^Shot: .+, continuing the base image/im)
  assert.doesNotMatch(prompt, /No AI synthetic glossiness|not luxury|Casual everyday smartphone video/i)
  assert.match(prompt, /The earring sways naturally under gravity with gentle realistic movement\./i)
  assert.match(prompt, /The camera angle remains tightly cropped on the Ear lobe, keeping the model's eyes, nose, and lips completely out of the frame or naturally turned away to maintain absolute privacy and anonymity\./i)
  assert.match(prompt, /Silent: the shot has no speech\. No talking, no lip-sync, no mouth performance; lips stay closed or relaxed\./i)
  assert.doesNotMatch(prompt, /\[ABSOLUTE RULES\]|\[ROLE MAP\]|\[SHOT CONTROL\]|\[FACE CONTROL\]|\[LIGHTING CONTROL\]/i)
  assert.doesNotMatch(prompt, /100% strict structural consistency|millimeter precision|tiny 3 degrees|natural physical inertia|natural ambient occlusion/i)
  console.log('clone shot video jewelry prompt v2 lock smoke test passed')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
