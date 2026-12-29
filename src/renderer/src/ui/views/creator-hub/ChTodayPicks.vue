<script setup lang="ts">
// 今天最值得联系的人：以前会卖最近停了的、在一家店会卖另一家还没给的、正在卖同类货的新人。怎么挑见 shared/creatorPicks.ts
import { computed, ref, shallowRef, watch } from 'vue'
import { MessageSquare, RefreshCw, Send } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import { can, has } from '@/lib/teamAccess'
import { usePageLoader } from '@/lib/pageCache'
import type { CreatorHubPoolRow, CreatorHubShop } from '../../../../../shared/creatorHub'
import { PICK_GROUPS, type CreatorPicks, type PickGroup, type PickPerson } from '../../../../../shared/creatorPicks'
import { brokenAvatars } from './brokenAvatars'
import { useOwnAccounts } from './ownAccounts'
import { creatorHubError, daysAgoText, formatCount, formatMoney, formatMoneyShort, formatPercent, initialOf, rateTone, shopMoney, type CreatorDetailTarget } from './creatorHubFormat'

const props = defineProps<{ shopId?: string; shops: CreatorHubShop[]; tick: number; /** 联系过谁：发完就把人从这里拿掉 */ marks?: unknown }>()
const emit = defineEmits<{ invite: [rows: CreatorHubPoolRow[]]; message: [rows: CreatorHubPoolRow[]]; detail: [target: CreatorDetailTarget] }>()
const { t } = useI18n()
const SHOWN = 3
const DAY = 86_400_000
const canSend = can('tiktokCreatorHub.outreachCreate')

const picks = shallowRef<CreatorPicks | null>(null)
const failed = ref('')
const loader = usePageLoader()
let shown: string | undefined
async function load() {
  const shopId = props.shopId
  if (shown !== (shopId || '')) picks.value = null
  failed.value = ''
  try {
    await loader.run(`creator:picks:${shopId || ''}`, () => window.api.tiktokCreatorHub.creatorPicks(shopId), (value) => { picks.value = value; shown = shopId || '' })
  } catch (error) { failed.value = creatorHubError(error, t) }
}
watch([() => props.shopId, () => props.tick, () => props.marks], () => void load(), { immediate: true })

const open = ref<Set<PickGroup>>(new Set())
const flipped = ref<Set<string>>(new Set())
watch(() => props.shopId, () => { open.value = new Set(); flipped.value = new Set() })
const flip = <T,>(set: Set<T>, key: T) => { const next = new Set(set); if (!next.delete(key)) next.add(key); return next }
const { isOwn } = useOwnAccounts()
const groups = computed(() => PICK_GROUPS.map((key) => {
  const part = picks.value?.groups[key] || { total: 0, rows: [] }
  // 刚在资料里标成自己的号：不等重算，马上拿掉
  const all = part.rows.filter((person) => !isOwn(person.row))
  return { key, total: part.total - (part.rows.length - all.length), all, rows: open.value.has(key) ? all : all.slice(0, SHOWN) }
}))
/** 每组头几位默认勾上，点一下就反过来 */
const checked = (all: PickPerson[], person: PickPerson) => (all.indexOf(person) < SHOWN) !== flipped.value.has(person.row.id)
const chosen = computed(() => groups.value.flatMap((group) => group.all.filter((person) => checked(group.all, person)).map((person) => person.row)))

const shopName = (id: string) => props.shops.find((shop) => shop.id === id)?.name || ''
function subOf(key: PickGroup, person: PickPerson) {
  const to = props.shops.length > 1 || key === 'cross' ? shopName(person.row.shopId) : ''
  if (key === 'cross') return `${t('creatorHub.today.pick.fromShop', { shop: person.fromShopName || '', n: formatCount(person.orders) })}${to ? ` → ${to}` : ''}`
  if (key === 'back') return [to, t('creatorHub.today.pick.sold', { n: formatCount(person.orders) })].filter(Boolean).join(' · ')
  return `${t('creatorHub.find.my.fans', { count: formatCount(person.row.followers) })}${to ? ` → ${to}` : ''}`
}
function moneyOf(key: PickGroup, person: PickPerson) {
  if (key === 'fresh') {
    const currency = shopMoney(props.shops, person.row.shopId)
    return { value: person.row.gmv != null ? formatMoneyShort(person.row.gmv, currency) : person.row.gmvRange || t('creatorHub.find.notPublic'), label: t('creatorHub.find.gmv30'), full: person.row.gmv != null ? formatMoney(person.row.gmv, currency) : '', bad: false }
  }
  const currency = shopMoney(props.shops, person.netShopId || person.row.shopId)
  if (person.net != null && has('seeProfit')) return { value: person.netComplete || person.net < 0 ? formatMoneyShort(person.net, currency) : t('creatorHub.money.atMost', { money: formatMoneyShort(person.net, currency) }), label: t('creatorHub.money.net'), full: `${t('creatorHub.money.netDays', { n: 90 })} ${formatMoney(person.net, currency)}`, bad: person.net < 0 }
  return { value: formatMoneyShort(person.gmv || 0, currency), label: t('creatorHub.today.shops.colGmv'), full: formatMoney(person.gmv || 0, currency), bad: false }
}
function lastOf(key: PickGroup, person: PickPerson) {
  if (key === 'back') return { value: person.lastVideoAt ? t('creatorHub.today.time.days', { n: Math.floor((Date.now() - person.lastVideoAt) / DAY) }) : '-', label: t('creatorHub.today.pick.quiet'), warn: true }
  const plays = person.row.medianViews || person.row.avgViews
  if (key === 'fresh' && plays) return { value: formatCount(plays), label: t('creatorHub.today.pick.plays'), warn: false }
  return { value: daysAgoText(person.lastVideoAt, t) || '-', label: t('creatorHub.today.pick.lastVideo'), warn: false }
}
const detail = (row: CreatorHubPoolRow) => emit('detail', { shopId: row.shopId, creatorId: row.creatorId, handle: row.handle, nickname: row.nickname, avatar: row.avatar, fit: row.fit })
function contact(key: PickGroup, row: CreatorHubPoolRow) {
  if (key === 'back') emit('message', [row])
  else emit('invite', [row])
}
</script>

<template>
  <section class="vg-card vg-card--flush" data-testid="creator-hub-picks">
    <div class="ct-head">
      <b>{{ t('creatorHub.today.pick.title') }}</b>
      <RefreshCw v-if="loader.loading.value && picks" :size="13" class="vg-spin vg-muted" />
      <button v-if="canSend && chosen.length" type="button" class="vg-btn vg-btn--sm ct-head__right" :title="t('creatorHub.today.pick.allHint')" data-testid="creator-hub-picks-all" @click="emit('invite', chosen)"><Send :size="13" />{{ t('creatorHub.today.pick.all', { n: formatCount(chosen.length) }) }}</button>
    </div>
    <div v-if="failed && !picks" class="vg-empty"><p>{{ failed }}</p><button class="vg-btn vg-btn--sm" @click="load">{{ t('creatorHub.money.retry') }}</button></div>
    <div v-else-if="!picks" class="ct-wait"><span class="vg-muted">{{ t('creatorHub.today.pick.counting') }}</span><span v-for="n in 4" :key="n" class="vg-skeleton" /></div>
    <template v-else>
      <div v-for="group in groups" :key="group.key" class="ct-group" :data-testid="`creator-hub-picks-${group.key}`">
        <div class="ct-group__h">
          <b>{{ t(`creatorHub.today.pick.${group.key}`) }}</b><span class="vg-muted">{{ t('creatorHub.today.pick.people', { n: formatCount(group.total) }) }}</span>
          <button v-if="group.all.length > SHOWN" type="button" class="vg-link ct-head__right" @click="open = flip(open, group.key)">{{ open.has(group.key) ? t('creatorHub.money.missing.less') : t('creatorHub.today.pick.more', { n: group.all.length - SHOWN }) }}</button>
        </div>
        <p v-if="!group.rows.length" class="vg-muted ct-group__none">{{ t(`creatorHub.today.pick.none.${group.key}`) }}</p>
        <div v-for="person in group.rows" :key="person.row.id" class="ct-man">
          <input v-if="canSend" type="checkbox" :checked="checked(group.all, person)" :aria-label="person.row.handle" @change="flipped = flip(flipped, person.row.id)" />
          <span v-else />
          <button type="button" class="ch-person ch-person-btn" @click="detail(person.row)">
            <img v-if="person.row.avatar && !brokenAvatars.has(person.row.avatar)" class="vg-avatar" :src="person.row.avatar" alt="" referrerpolicy="no-referrer" @error="brokenAvatars.add(person.row.avatar)" />
            <span v-else class="vg-avatar">{{ initialOf(person.row.nickname || person.row.handle) }}</span>
            <span class="vg-list__main"><span class="vg-list__title" :title="`@${person.row.handle}`">{{ person.row.nickname || person.row.handle }}</span><span class="vg-list__sub" :title="subOf(group.key, person)">{{ subOf(group.key, person) }}</span></span>
          </button>
          <span v-for="cell in [moneyOf(group.key, person)]" :key="cell.label" class="ct-man__n" :title="cell.full"><b :class="{ 'is-danger': cell.bad }">{{ cell.value }}</b><small>{{ cell.label }}</small></span>
          <span class="ct-man__n" :title="t('creatorHub.find.rate.tip')"><b :class="person.row.platformFulfillmentRate == null ? 'is-none' : `ch-tone-${rateTone(person.row.platformFulfillmentRate)}`">{{ person.row.platformFulfillmentRate == null ? t('creatorHub.find.rate.unknown') : formatPercent(person.row.platformFulfillmentRate, 0) }}</b><small>{{ t('creatorHub.find.rate.col') }}</small></span>
          <span v-for="cell in [lastOf(group.key, person)]" :key="cell.label" class="ct-man__n" :title="daysAgoText(person.lastVideoAt, t)"><b :class="{ 'is-late': cell.warn }">{{ cell.value }}</b><small>{{ cell.label }}</small></span>
          <button v-if="canSend" type="button" class="vg-btn vg-btn--sm" data-testid="creator-hub-picks-one" @click="contact(group.key, person.row)"><component :is="group.key === 'back' ? MessageSquare : Send" :size="13" />{{ t(group.key === 'back' ? 'creatorHub.outreach.bar.message' : 'creatorHub.outreach.bar.invite') }}</button>
        </div>
      </div>
    </template>
  </section>
</template>
