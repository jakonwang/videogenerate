import { assertAutoRunIdle } from './autoRunWorkflow'
import { cloneRepo } from './repo'
import { persistProjectProductRefsDirectly } from './productSnapshot'
import { probeMedia } from '../ffmpeg/probe'
import { stat } from 'node:fs/promises'
import { enqueueBackgroundAutoRunIfReady, cloneProductBindingService } from './service'

export const cloneProductMethods = {
  async saveProjectProductImages(input: {
    cloneProjectId: string
    productReferenceImagePaths?: string[]
    internal?: boolean
  }) {
    assertAutoRunIdle(input.cloneProjectId, input.internal)
    const project = await cloneRepo.getProject(input.cloneProjectId)
    if (!project || (!project.baseBlueprint && !project.blueprint)) throw new Error('复刻项目或蓝图不存在')
    const refs = Array.from(new Set((input.productReferenceImagePaths ?? []).map((item) => String(item || '').trim()).filter(Boolean)))
    if (!refs.length) throw new Error('请先上传商品图')
    await persistProjectProductRefsDirectly(project, refs)
    console.log('[clone-debug] save-project-product-images', {
      cloneProjectId: project.id,
      refs,
    })
    const saved = await cloneRepo.upsertProject(project)
    enqueueBackgroundAutoRunIfReady(this, saved.id, 'after_save_product_images')
    return saved
  },

  async bindProjectProduct(input: {
    cloneProjectId: string
    productId: string
  }) {
    return await cloneProductBindingService.bindProjectProduct(input)
  },

  async refreshLibraryProductCanonicalSource(input: { productId: string; force?: boolean }) {
    return await cloneProductBindingService.refreshLibraryProductCanonicalSource(input)
  },

  async refreshLibraryProductAnalysis(input: { productId: string }) {
    return await cloneProductBindingService.refreshLibraryProductAnalysis(input)
  },

  async diagnoseProductImages(input: { imagePaths: string[] }) {
    const items = []
    for (const p of (input.imagePaths ?? []).map(String).filter(Boolean)) {
      const reasons: string[] = []
      try {
        const meta = await probeMedia(p)
        const width = Number(meta.width || 0)
        const height = Number(meta.height || 0)
        if (Math.min(width, height) < 640) reasons.push('分辨率偏低')
        const s = await stat(p)
        if (s.size < 80 * 1024) reasons.push('文件过小，可能不清晰')
        if (/transparent|alpha|\.png$/i.test(p) && s.size < 300 * 1024) reasons.push('可能是透明图或主体信息不足')
        items.push({ path: p, width, height, ok: reasons.length === 0, reasons })
      } catch (e: any) {
        items.push({ path: p, ok: false, reasons: ['无法诊断: ' + String(e?.message ?? e)] })
      }
    }
    const bad = items.filter((x) => !x.ok)
    return {
      ok: bad.length === 0,
      message: bad.length
        ? '当前产品参考图不清晰，AI 可能无法稳定保持商品一致，建议上传白底主图 + 佩戴图 + 细节图。'
        : '产品参考图基础质量正常',
      items,
    }
  },
}
