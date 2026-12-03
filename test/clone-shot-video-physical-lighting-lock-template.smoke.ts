import assert from 'node:assert/strict'

async function main() {
  const { buildFinalShotVideoPositivePrompt } = await import('../src/main/modules/clone/prompt')

  const handheldPrompt = buildFinalShotVideoPositivePrompt({
    shot: {
      id: 'shot_packaging',
      index: 0,
      productType: 'phone_case' as any,
      scriptText: 'macro side reveal for premium phone case edges',
      generationPrompt: 'premium phone case hero shot',
      visualDescription: 'close-up premium packaging style product display',
      actionDescription: 'continuous edge reveal',
      cameraDescription: 'macro sliding pan across the case edge',
      productFocus: 'keep sharp edge and matte finish readable',
      materialNeed: 'premium matte finish phone case',
      motion: 'pan_right',
      framing: 'closeup',
      shotType: 'product_demo' as any,
      compiledPrompt: '',
    },
    productIdentityText: 'exact same bound product only',
    productMode: 'STRICT' as any,
  })
  assert.match(handheldPrompt, /Product Lock: The Phone Case stays the exact same single product shown in the base image/i)
  assert.match(handheldPrompt, /Do not redesign or regenerate it and do not invent unseen parts/i)
  assert.match(handheldPrompt, /Scene Lock: Keep the base image framing, background, lighting direction and color grade\./i)
  assert.match(handheldPrompt, /Shot: Macro sliding pan across the case edge, continuing the base image/i)
  assert.doesNotMatch(handheldPrompt, /Micro-handheld camera movement focusing on the hands/i)
  assert.match(handheldPrompt, /The hand turns the phone gently so the case back, edges, and camera cutout stay readable, with realistic micro-shadows\./i)

  const jewelryPrompt = buildFinalShotVideoPositivePrompt({
    shot: {
      id: 'shot_liquid',
      index: 1,
      productType: 'earrings' as any,
      scriptText: 'close-up jewelry wearing reveal',
      generationPrompt: 'silver earring wearing showcase',
      visualDescription: 'tight crop of model wearing earrings',
      actionDescription: 'slight model movement with natural jewelry sway',
      cameraDescription: 'macro close-up with tilt',
      productFocus: 'keep earring silhouette and metallic texture crisp',
      materialNeed: 'silver earring with premium gemstone detail',
      motion: 'push_in',
      framing: 'closeup',
      shotType: 'model_demo' as any,
      compiledPrompt: '',
    },
    productIdentityText: 'exact same bound product only',
    productMode: 'STRICT' as any,
  })
  assert.match(jewelryPrompt, /Product Lock: The Earring stays the exact same single product shown in the base image/i)
  assert.match(jewelryPrompt, /Do not redesign or regenerate it and do not invent unseen parts/i)
  assert.match(jewelryPrompt, /Scene Lock: Keep the base image framing, background, lighting direction and color grade\./i)
  assert.match(jewelryPrompt, /Shot: Macro close-up with tilt, continuing the base image/i)
  assert.match(jewelryPrompt, /The earring sways naturally under gravity with gentle realistic movement\./i)

  const accessoryPrompt = buildFinalShotVideoPositivePrompt({
    shot: {
      id: 'shot_accessory',
      index: 2,
      productType: 'general' as any,
      scriptText: 'macro ring detail reveal on fingers',
      generationPrompt: 'premium ring on hand',
      visualDescription: 'macro accessory display on fingers',
      actionDescription: 'gentle finger motion under premium light',
      cameraDescription: 'macro sliding pan across fingers',
      productFocus: 'keep ring edges and reflections crisp',
      materialNeed: 'luxury metallic ring with sharp edge detail',
      motion: 'slide_left',
      framing: 'closeup',
      shotType: 'model_demo' as any,
      compiledPrompt: '',
    },
    productIdentityText: 'exact same bound product only',
    productMode: 'STRICT' as any,
  })
  assert.match(accessoryPrompt, /Product Lock: The Ring stays the exact same single product shown in the base image/i)
  assert.match(accessoryPrompt, /Do not redesign or regenerate it and do not invent unseen parts/i)
  assert.match(accessoryPrompt, /Scene Lock: Keep the base image framing, background, lighting direction and color grade\./i)
  assert.match(accessoryPrompt, /Shot: Macro sliding pan across fingers, continuing the base image/i)
  assert.match(accessoryPrompt, /The accessory moves naturally and gently with realistic micro-shadows/i)
  assert.doesNotMatch(accessoryPrompt, /100% strict structural consistency|millimeter precision|tiny 3 degrees|natural physical inertia|natural ambient occlusion/i)

  // No camera movement recorded for the shot: the category default fills in, and a placeholder motion is ignored.
  const noMovementPrompt = buildFinalShotVideoPositivePrompt({
    shot: {
      id: 'shot_no_movement',
      index: 3,
      productType: 'earrings' as any,
      scriptText: '',
      generationPrompt: 'earring close-up',
      visualDescription: 'earring on the ear lobe',
      actionDescription: '',
      cameraDescription: 'extreme close-up',
      productFocus: '',
      materialNeed: '',
      motion: 'static',
      framing: 'closeup',
      shotType: 'model_demo' as any,
      compiledPrompt: '',
      sceneDescription: { lighting: 'hard side light with crisp metal highlights', background: 'dark velvet' },
    } as any,
    productIdentityText: 'exact same bound product only',
    productMode: 'STRICT' as any,
  })
  assert.match(noMovementPrompt, /Shot: Subtle handheld close-up on the ear area, continuing the base image/i)
  assert.match(noMovementPrompt, /- Reference Look: lighting: hard side light with crisp metal highlights; background: dark velvet\./i)

  console.log('clone shot video physical lighting lock template smoke test passed')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
