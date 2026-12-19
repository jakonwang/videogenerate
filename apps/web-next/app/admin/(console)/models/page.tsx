'use client'

import { Users } from 'lucide-react'

import { MODEL_BODIES, MODEL_GENDERS, MODEL_SKINS } from '@shared/sceneSwap'
import { useAdminData } from '@/components/admin/admin-ui'
import { ImageLibraryPage } from '@/components/admin/image-library'
import { adminClient } from '@/lib/admin-client'

const FIELDS = [
  { key: 'gender', label: '性别', options: MODEL_GENDERS },
  { key: 'skin', label: '肤色', options: MODEL_SKINS },
  { key: 'body', label: '身材', options: MODEL_BODIES },
]

export default function AdminModelsPage() {
  const models = useAdminData(() => adminClient.admin.listModels(), [])
  return (
    <ImageLibraryPage
      icon={Users}
      title="系统模特"
      description="生成模特图和换模特里所有用户都能选的模特；建议用 AI 虚拟人的正面全身竖图，脸清楚、衣服简单、背景干净"
      noun="模特"
      fields={FIELDS}
      uploadHint="可多选，支持 JPG、PNG、WebP；文件名就是模特名，同一次上传用左边选好的性别、肤色、身材"
      data={{
        items: models.data?.models.map((m) => ({ id: m.id, fileId: m.fileId, name: m.name, tags: [m.gender, m.skin, m.body].filter((t): t is string => Boolean(t)) })) ?? null,
        loading: models.loading,
        error: models.error,
        reload: models.reload,
      }}
      onAdd={({ fileId, name, values }) => adminClient.admin.addModel({ fileId, name, gender: values.gender, skin: values.skin, body: values.body })}
      onRemove={(id) => adminClient.admin.removeModel(id)}
    />
  )
}
