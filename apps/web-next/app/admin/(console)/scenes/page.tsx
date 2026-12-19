'use client'

import { Images } from 'lucide-react'

import { SCENE_CATEGORIES } from '@shared/sceneSwap'
import { useAdminData } from '@/components/admin/admin-ui'
import { ImageLibraryPage } from '@/components/admin/image-library'
import { adminClient } from '@/lib/admin-client'

const FIELDS = [{ key: 'category', label: '分类', options: SCENE_CATEGORIES }]

export default function AdminScenesPage() {
  const scenes = useAdminData(() => adminClient.admin.listScenes(), [])
  return (
    <ImageLibraryPage
      icon={Images}
      title="换景场景库"
      description="批量换景里所有用户都能选的系统场景；建议用竖图，地面露出来，没有人和文字，并确认有使用权"
      noun="场景"
      fields={FIELDS}
      uploadHint="可多选，支持 JPG、PNG、WebP；文件名就是场景名"
      data={{
        items: scenes.data?.scenes.map((s) => ({ id: s.id, fileId: s.fileId, name: s.name, tags: [s.category].filter(Boolean) })) ?? null,
        loading: scenes.loading,
        error: scenes.error,
        reload: scenes.reload,
      }}
      onAdd={({ fileId, name, values }) => adminClient.admin.addScene({ fileId, name, category: values.category })}
      onRemove={(id) => adminClient.admin.removeScene(id)}
    />
  )
}
