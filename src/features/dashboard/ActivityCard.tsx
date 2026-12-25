/**
 * 최근 활동 — 무엇을·누가(광고주·운영자·시스템)·언제 했는지. 대상이 분명하면 해당 화면으로 바로 갑니다.
 * 대상 링크는 행 전체를 누르는 영역으로 넓혀(after:inset-0) 터치 화면에서도 누르기 쉽게 하고, 읽는 이름은 대상 코드로 둡니다.
 * '전체 보기'는 활동 기록 API(/api/admin/activity)로 대상별로 걸러 최근 100건을 보여 줍니다.
 */
import { useState } from 'react'
import { Link } from 'react-router'
import { ENTITY_TYPES, type EntityType } from '../../../shared/domain'
import type { ActivityEntry } from '../../../shared/types'
import { cn } from '@/lib/cn'
import { formatFullDateTime, formatRelative } from '@/lib/format'
import { Button, LinkButton } from '@/components/ui/button'
import { EmptyState, ErrorAlert, LoadingBlock } from '@/components/ui/feedback'
import { Drawer } from '@/components/ui/overlay'
import { Card, Tabs } from '@/components/ui/surface'
import { ENTITY_LABEL, activityLink, useActivityList } from './api'

function ActivityItem({ a, clamp }: { a: ActivityEntry; clamp: boolean }) {
  const link = activityLink(a)
  return (
    <li className={cn('relative px-5 py-3', link && 'transition-colors hover:bg-slate-50 has-[a:focus-visible]:bg-slate-50')}>
      <p className={cn('text-[13px] leading-snug text-ink', clamp && 'line-clamp-2')} title={clamp && !link ? a.message : undefined}>
        {a.message}
      </p>
      <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-xs text-ink-2">
        <span>{a.actor}</span>
        <span aria-hidden>·</span>
        <time dateTime={a.created_at} title={formatFullDateTime(a.created_at)}>
          {formatRelative(a.created_at)}
        </time>
        {link && (
          <>
            <span aria-hidden>·</span>
            <Link
              to={link.to}
              // 링크 영역을 행 전체로 넓힙니다. 초점 테두리도 행 전체에 그립니다.
              className="tabular font-medium text-link after:absolute after:inset-0 hover:underline focus-visible:outline-none focus-visible:shadow-none focus-visible:after:[outline:2px_solid_var(--color-brand-600)] focus-visible:after:[outline-offset:-2px]"
              title={clamp ? a.message : undefined}
            >
              {link.label}
            </Link>
          </>
        )}
      </p>
    </li>
  )
}

export function ActivityList({ items, clamp = false }: { items: ActivityEntry[]; clamp?: boolean }) {
  return (
    <ol className="divide-y divide-line">
      {items.map((a) => (
        <ActivityItem key={a.id} a={a} clamp={clamp} />
      ))}
    </ol>
  )
}

type Filter = 'all' | EntityType
const FILTERS: Filter[] = ['all', ...ENTITY_TYPES]

/** 대상별로 기록이 없을 때의 안내 */
const EMPTY_HINT: Record<Filter, string> = {
  all: '요청 접수, 자동화 실행, 메일 보내기처럼 상태가 바뀌면 여기에 남아요.',
  request: '광고주 요청이 접수되거나 수락·반려되면 여기에 남아요.',
  campaign: '캠페인을 열거나 정보·참여자를 바꾸면 여기에 남아요.',
  participation: '참여자의 단계를 바꾸면 여기에 남아요.',
  influencer: '채널 분류나 메모를 바꾸면 여기에 남아요.',
  automation_job: '자동화 작업을 실행하면 여기에 남아요.',
  email_draft: '메일 초안을 만들거나 보내면 여기에 남아요.',
  performance_upload: '성과 CSV를 올리거나 지우면 여기에 남아요.',
  backup: '백업을 만들거나 복원하면 여기에 남아요.',
  auth: '운영자가 로그인하거나 로그인에 실패하면 여기에 남아요.',
  settings: '메일 발송 설정이나 개인정보처리방침 값을 저장하면 여기에 남아요.',
}
const DRAWER_LIMIT = 100

function ActivityDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [filter, setFilter] = useState<Filter>('all')
  const q = useActivityList({ entity_type: filter === 'all' ? undefined : filter, limit: DRAWER_LIMIT }, { enabled: open })
  const items = q.data?.items
  return (
    <Drawer
      open={open}
      onClose={onClose}
      width="lg"
      title="활동 기록"
      subtitle={`최근 ${DRAWER_LIMIT}건까지 대상별로 볼 수 있어요.`}
    >
      <div className="sticky top-0 z-10 border-b border-line bg-white px-5 py-3">
        <Tabs<Filter>
          size="sm"
          aria-label="대상별로 보기"
          value={filter}
          onChange={setFilter}
          items={FILTERS.map((f) => ({ key: f, label: f === 'all' ? '전체' : ENTITY_LABEL[f] }))}
        />
      </div>
      {q.isError ? (
        <div className="p-5">
          <ErrorAlert error={q.error} title="활동 기록을 불러오지 못했어요" onRetry={() => q.refetch()} />
        </div>
      ) : !items ? (
        <LoadingBlock className="px-5" />
      ) : items.length === 0 ? (
        <EmptyState
          compact
          illustration="paperStack"
          title={filter === 'all' ? '아직 활동 기록이 없어요' : `${ENTITY_LABEL[filter]} 기록이 없어요`}
          description={EMPTY_HINT[filter]}
          action={
            filter === 'all' ? undefined : (
              <Button variant="outline" size="sm" onClick={() => setFilter('all')}>
                전체 기록 보기
              </Button>
            )
          }
        />
      ) : (
        <div className={cn('transition-opacity', q.isPlaceholderData && 'opacity-60')}>
          <ActivityList items={items} />
          {items.length >= DRAWER_LIMIT && <p className="px-5 py-3 text-xs text-ink-2">최근 {DRAWER_LIMIT}건까지만 보여요. 대상을 골라 좁혀 보세요.</p>}
        </div>
      )}
    </Drawer>
  )
}

export function ActivityCard({ items }: { items: ActivityEntry[] }) {
  const [open, setOpen] = useState(false)
  return (
    <Card>
      <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
        <h2 className="text-[15px] font-semibold text-ink">최근 활동</h2>
        <Button variant="ghost" size="sm" onClick={() => setOpen(true)} aria-haspopup="dialog">
          전체 보기
        </Button>
      </div>
      {items.length === 0 ? (
        <EmptyState
          compact
          illustration="paperStack"
          title="아직 활동 기록이 없어요"
          description="요청이 접수되거나 상태가 바뀌면 누가·언제·무엇을 했는지 여기에 남아요."
          action={
            <LinkButton to="/admin/requests" variant="outline" size="sm">
              요청 보기
            </LinkButton>
          }
        />
      ) : (
        <ActivityList items={items} clamp />
      )}
      <ActivityDrawer open={open} onClose={() => setOpen(false)} />
    </Card>
  )
}
