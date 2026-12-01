import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { readViewSourceSync } from './fixtures/viewSource'

async function main() {
  const root = process.cwd()
  const [livePhoto, tiktokCreative, productImageMaterials, assetPicker, zhLocale] = await Promise.all([
    readViewSourceSync('LivePhotoGeneratorView'),
    readViewSourceSync('TiktokCreativeStudioView'),
    readFile(join(root, 'src/renderer/src/ui/views/ProductImageMaterialsView.vue'), 'utf8'),
    readFile(join(root, 'src/renderer/src/ui/components/AssetLibraryPickerHost.vue'), 'utf8'),
    readFile(join(root, 'src/renderer/src/locales/zh-CN.json'), 'utf8'),
  ])

  assert.match(livePhoto, /openAssetLibraryPicker\(\{ type: 'image', multiple: true \}\)/)
  assert.match(livePhoto, /item\.materialOrigin === 'derived'/)
  // \u884d\u751f\u56fe\u5728 5bf2914b\uff08\u62c6\u56fe\u6362\u666f\uff09\u6539\u540d\u4e3a\u6362\u666f\u56fe
  assert.match(zhLocale, /"materialLibrarySelect": "\u4ece\u6362\u666f\u56fe\u9009\u56fe"/)

  assert.match(tiktokCreative, /pickReferenceImagesFromAssetLibrary/)
  assert.match(tiktokCreative, /openAssetLibraryPicker\(\{ type: "image", multiple: true \}\)/)
  assert.match(tiktokCreative, /item\.materialOrigin === "derived"/)

  assert.match(productImageMaterials, /pickSourceImageFromAssetLibrary/)
  // 换场景从 fe61996a 起支持一次选多张原图（sourceImagePaths），页面在 3e571ea9 改名为「拆图换景」
  assert.match(productImageMaterials, /openAssetLibraryPicker\(\{ type: 'image', multiple: true, usagePlugin: ASSET_USAGE_PLUGIN \}\)/)
  assert.match(productImageMaterials, /pickVideosFromAssetLibrary/)
  assert.match(productImageMaterials, /openAssetLibraryPicker\(\{ type: 'video', multiple: true, usagePlugin: ASSET_USAGE_PLUGIN \}\)/)
  assert.match(productImageMaterials, /addSourceImages\(selected\.map\(\(item\) => item\.filePath\)\)/)
  assert.match(productImageMaterials, /sourceImagePaths\.value\.map\(\(path\) => \(\{ path, name: fileBaseName\(path\) \}\)\)/)
  assert.match(productImageMaterials, /pluginName: '拆图换景'/)
  assert.match(assetPicker, /assetLibrary\.updateUsageStatus/)
  assert.match(assetPicker, /usageFilter/)
  assert.match(assetPicker, /usagePlugin/)

  console.log('asset library plugin integration smoke passed')
}

void main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
