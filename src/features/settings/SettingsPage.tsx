/**
 * 설정 · 연동 상태 (/admin/settings) — 인증 · 메일 발송 · 자동화 · 배송·게시물 연동 · 데이터 · 범위.
 * 항목마다 상태 배지 + 한 줄을 보여 주고, 환경 변수·경로 같은 기술 상세는 '자세히'(details)에 접어 둡니다.
 * 메일 발송은 [메일 설정 바꾸기]로 이 화면에서 바꿀 수 있고(저장하면 바로 적용), 나머지는 서버 환경 변수로 바꿉니다.
 * 이 화면과 API 는 SMTP 비밀번호 같은 비밀값을 보여 주지 않습니다(계정이 '설정됨'인지만 표시).
 */
import { useState, type ReactNode } from 'react'
import { ChevronRight, Settings2, Workflow } from 'lucide-react'
import { DATA_TABLE_LABEL, type SettingsResponse } from '../../../shared/dashboard'
import { JOB_STATUS_LABEL, type JobStatus } from '../../../shared/domain'
import { cn } from '@/lib/cn'
import { formatNumber } from '@/lib/format'
import { Button, LinkButton } from '@/components/ui/button'
import { DemoBadge, ErrorAlert, LoadingBlock, Notice } from '@/components/ui/feedback'
import { riseStyle } from '@/components/ui/motion'
import { ConnectionGuide } from '@/components/ui/connection'
import { Badge, Card, Kbd, KeyValue, Table, TableWrap, Td, Th } from '@/components/ui/surface'
import { isLocalUrl, useSettings } from './api'
import { SettingsHeader } from './SettingsNav'
import { MailSettingsModal } from './MailSettingsModal'

/** 'DB 구조 v1 · 최신' — 백업·복원 화면의 'DB 구조 v1' 과 같은 말 */
function schemaLabel(d: SettingsResponse['data']): string {
  return `DB 구조 v${d.schema_version}${d.schema_version >= d.schema_latest ? ' · 최신' : ` · 최신 v${d.schema_latest} 아님`}`
}

/* ── 작은 표시 조각 ─────────────────────────────────────── */

function Path({ children }: { children: ReactNode }) {
  return <code className="break-all rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-ink">{children}</code>
}

/** 환경 변수 이름(들) + 설명 한 줄 */
function EnvRow({ names, children }: { names: string[]; children: ReactNode }) {
  return (
    <li className="flex flex-col gap-1.5 py-2.5 sm:flex-row sm:items-start sm:gap-3">
      <span className="flex shrink-0 flex-wrap gap-1 sm:w-44">
        {names.map((n) => (
          <Kbd key={n}>{n}</Kbd>
        ))}
      </span>
      <span className="text-[13px] leading-snug text-ink-2">{children}</span>
    </li>
  )
}

function EnvList({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <p className="mb-1.5 text-xs font-medium text-ink-2">{title}</p>
      <ul className="divide-y divide-line rounded-xl border border-line px-3">{children}</ul>
    </div>
  )
}

/** 설정 항목 한 줄 — 제목 + 한 줄 설명 + 상태 배지, 아래에 접은 '자세히' */
function Item({ id, title, line, badge, children, extra }: { id: string; title: string; line: ReactNode; badge: ReactNode; children?: ReactNode; extra?: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-20 px-5 py-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-64">
          <h2 id={`${id}-title`} className="text-[15px] font-semibold text-ink">
            {title}
          </h2>
          <p className="mt-0.5 text-[13px] leading-relaxed text-ink-2">{line}</p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">{badge}</div>
      </div>
      {extra && <div className="mt-3">{extra}</div>}
      {children && (
        <details className="group mt-2">
          <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded-md text-[13px] font-medium text-ink-2 transition-colors hover:text-ink pointer-coarse:min-h-10 [&::-webkit-details-marker]:hidden">
            <ChevronRight className="size-4 transition-transform group-open:rotate-90" aria-hidden />
            자세히
          </summary>
          <div className="mt-3 space-y-4 pb-1">{children}</div>
        </details>
      )}
    </section>
  )
}

/* ── 항목 ──────────────────────────────────────────────── */

function AuthItem({ auth }: { auth: SettingsResponse['auth'] }) {
  return (
    <Item
      id="auth"
      title="인증"
      line={auth.demo ? '주소를 아는 누구나 콘솔을 열 수 있어요. 실제 데이터를 넣기 전에 비밀번호를 설정해 주세요.' : `로그인하면 ${auth.session_hours}시간 동안 유지돼요.`}
      badge={
        auth.demo ? (
          <DemoBadge label="데모 모드" title="운영자 비밀번호가 없어 인증 없이 열려요." />
        ) : (
          <Badge tone="green" dot>
            비밀번호 로그인
          </Badge>
        )
      }
    >
      <KeyValue
        items={[
          { label: '로그인 방식', value: auth.demo ? '인증 없음 (데모 모드)' : '운영자 비밀번호' },
          { label: '세션 유지', value: `${auth.session_hours}시간 · 서명된 쿠키` },
        ]}
      />
      <EnvList title={auth.demo ? '로그인을 켜는 방법' : '관련 설정'}>
        <EnvRow names={['ADMIN_PASSWORD']}>운영자 비밀번호. 넣고 서버를 다시 시작하면 /admin/login에서 로그인해야 콘솔이 열려요.</EnvRow>
        <EnvRow names={['SESSION_SECRET']}>세션 서명 값. 고정해 두면 서버를 다시 시작해도 로그인이 풀리지 않아요.</EnvRow>
      </EnvList>
    </Item>
  )
}

const MAIL_RULES = [
  ['확정 후 1건씩', '운영자가 확정한 내용 그대로, 받는 사람 1명에게만 보내요.'],
  ['대량 발송 없음', '여러 주소·DM 일괄 발송은 지원하지 않아요.'],
  ['차단 우회 없음', '수신 서버가 거부한 메일은 다른 방법으로 다시 보내지 않아요.'],
] as const

function MailItem({ mail, publicBaseUrl }: { mail: SettingsResponse['mail']; publicBaseUrl: string }) {
  const [editing, setEditing] = useState(false)
  const smtpLabel = mail.smtp_host
    ? `${mail.smtp_host}${mail.smtp_port ? `:${mail.smtp_port}` : ''}${mail.smtp_secure === null ? '' : mail.smtp_secure ? ' · SSL/TLS' : ' · STARTTLS'}`
    : null
  // 수락·반려 안내 메일 속 '진행 현황 보기' 링크가 이 주소로 만들어집니다. 이 컴퓨터에서만 열리는 주소면 받는 사람이 열 수 없습니다.
  const localBase = isLocalUrl(publicBaseUrl)
  const line = mail.setup_required
    ? 'SMTP로 보내도록 했지만 빠진 설정이 있어 데모 발송으로 동작해요.'
    : mail.mode === 'smtp'
      ? '확정한 메일은 SMTP로 1건씩 실제로 보내요. 배송 완료 안내와 비밀번호 찾기 메일은 바로 나가요.'
      : '실제로 보내지 않고 데모 발송함에 기록만 남겨요.'
  return (
    <Item
      id="mail"
      title="메일 발송"
      line={line}
      badge={
        mail.setup_required ? (
          <Badge tone="amber" title="SMTP로 보내려면 빠진 환경 변수를 채워야 해요.">
            설정 필요
          </Badge>
        ) : mail.mode === 'smtp' ? (
          <Badge tone="green" dot>
            SMTP 발송
          </Badge>
        ) : (
          <DemoBadge label="데모 발송" title="실제로 보내지 않고 데모 발송 기록만 남겨요." />
        )
      }
      extra={
        <div className="space-y-3">
          {localBase && mail.mode === 'smtp' && (
            <Notice tone="warn" title="광고주가 메일 속 링크를 열 수 없어요">
              진행 현황 링크가 <Kbd>{publicBaseUrl}</Kbd>로 만들어져요. 받는 사람이 열 수 있는 서비스 주소로 PUBLIC_BASE_URL을 바꾼 뒤 서버를 다시 시작해 주세요.
            </Notice>
          )}
          {mail.setup_required && <Notice tone="warn">{mail.note}</Notice>}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2.5">
            <p className="text-[13px] text-ink-2">
              {mail.source === 'screen' ? '이 화면에서 저장한 메일 설정을 쓰고 있어요.' : '서버 환경 변수의 메일 설정을 쓰고 있어요. 이 화면에서 바꾸면 그 값이 먼저 쓰여요.'}
            </p>
            <Button variant="outline" size="sm" icon={<Settings2 className="size-4" />} onClick={() => setEditing(true)}>
              메일 설정 바꾸기
            </Button>
          </div>
          <MailSettingsModal open={editing} onClose={() => setEditing(false)} />
        </div>
      }
    >
      <KeyValue
        items={[
          { label: '발신', value: <span className="break-all">{mail.from_name ? `${mail.from_name} <${mail.from}>` : mail.from}</span> },
          { label: 'SMTP 서버', value: smtpLabel ? <span className="break-all">{smtpLabel}</span> : <span className="text-ink-3">설정 안 됨</span> },
          ...(mail.smtp_auth === null
            ? []
            : [
                {
                  label: mail.source === 'screen' ? 'SMTP 계정' : 'SMTP 계정 (SMTP_USER·SMTP_PASS)',
                  value: mail.smtp_auth ? (
                    <span>
                      설정됨 <span className="text-ink-3">· 값은 화면·API에 나오지 않아요</span>
                    </span>
                  ) : (
                    <span>
                      없음 <span className="text-ink-3">· 인증 없이 연결해요</span>
                    </span>
                  ),
                },
              ]),
          { label: '보낸 메일', value: <span className="tabular">데모 {formatNumber(mail.sent.demo)}건 · SMTP {formatNumber(mail.sent.smtp)}건</span> },
          ...(mail.mode === 'demo' ? [{ label: '데모 발송함', value: <Path>{mail.outbox_dir}</Path>, full: true }] : []),
          {
            label: '메일 속 진행 현황 링크 주소 (PUBLIC_BASE_URL)',
            value: (
              <span className="inline-flex flex-wrap items-center gap-1.5">
                <Path>{publicBaseUrl}</Path>
                {localBase && (
                  <Badge tone={mail.mode === 'smtp' ? 'amber' : 'neutral'} title="이 컴퓨터에서만 열리는 주소예요.">
                    이 컴퓨터 전용 주소
                  </Badge>
                )}
              </span>
            ),
            full: true,
          },
        ]}
      />
      <EnvList title={mail.source === 'screen' ? '환경 변수(이 화면에서 저장한 값이 있으면 쓰지 않음)' : '환경 변수로 정하는 방법(이 화면에서 저장하면 그 값이 먼저 쓰임)'}>
        <EnvRow names={['MAIL_MODE=smtp']}>SMTP로 실제로 보내요. SMTP_HOST가 없으면 데모 발송으로 남아요.</EnvRow>
        <EnvRow names={['SMTP_HOST', 'SMTP_PORT']}>메일 서버 주소와 포트 (기본 587)</EnvRow>
        <EnvRow names={['SMTP_SECURE']}>465 포트(SSL/TLS)를 쓰면 true</EnvRow>
        <EnvRow names={['SMTP_USER', 'SMTP_PASS']}>메일 서버 계정. 서버에만 두고 이 화면에도 보여 주지 않아요.</EnvRow>
        <EnvRow names={['MAIL_FROM', 'MAIL_FROM_NAME']}>발신 주소와 이름. SMTP로 보낼 때는 이 주소로만 보내요.</EnvRow>
        <EnvRow names={['PUBLIC_BASE_URL']}>메일 속 진행 현황 링크에 쓰는 서비스 주소. 받는 사람이 열 수 있는 주소로 맞춰 주세요.</EnvRow>
      </EnvList>
      <div>
        <p className="mb-1.5 text-xs font-medium text-ink-2">발송 규칙</p>
        <ul className="space-y-1 text-[13px] text-ink-2">
          {MAIL_RULES.map(([t, d]) => (
            <li key={t}>
              <span className="font-medium text-ink">{t}</span> · {d}
            </li>
          ))}
        </ul>
      </div>
    </Item>
  )
}

const JOB_COUNT_ORDER: JobStatus[] = ['succeeded', 'failed', 'pending', 'running']

function AutomationItem({ automation }: { automation: SettingsResponse['automation'] }) {
  const total = (s: JobStatus) => automation.jobs.reduce((n, j) => n + (j.counts[s] ?? 0), 0)
  const failed = total('failed')
  return (
    <Item
      id="automation"
      title="자동화"
      line={
        <>
          입력값을 검사해 성공·실패를 판정하지만 외부 서비스에는 아무것도 만들지 않아요.{' '}
          <span className="tabular">
            성공 {formatNumber(total('succeeded'))} · 실패 <span className={cn(failed > 0 && 'font-medium text-status-danger')}>{formatNumber(failed)}</span> · 대기 {formatNumber(total('pending'))}
          </span>
        </>
      }
      badge={<DemoBadge label="데모 어댑터" title="결과물 주소는 demo://로 표시되고 실제 파일은 만들어지지 않아요." />}
    >
      <ul className="divide-y divide-line rounded-xl border border-line">
        {automation.jobs.map((j) => (
          <li key={j.type} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 px-3 py-2.5">
            <div className="min-w-0 flex-1 basis-56">
              <p className="text-[13px] font-medium text-ink">{j.label}</p>
              <p className="mt-0.5 text-xs leading-snug text-ink-2">{j.description}</p>
            </div>
            <p className="tabular flex shrink-0 gap-2.5 text-xs text-ink-2">
              {JOB_COUNT_ORDER.filter((s) => s !== 'running' || j.counts.running > 0).map((s) => (
                <span key={s}>
                  {JOB_STATUS_LABEL[s]} <span className="font-medium text-ink">{formatNumber(j.counts[s])}</span>
                </span>
              ))}
            </p>
          </li>
        ))}
      </ul>
      <p className="text-xs leading-relaxed text-ink-2">
        {automation.note}. 실패 사유 기록과 재실행은 실제로 저장·동작해요.
      </p>
      <LinkButton to="/admin/automation" variant="outline" size="sm" icon={<Workflow className="size-4" />}>
        자동화 기록 보기
      </LinkButton>
    </Item>
  )
}

function IntegrationItem({ integrations }: { integrations: NonNullable<SettingsResponse['integrations']> }) {
  const channels: Array<[string, boolean]> = [
    ['Instagram', integrations.instagram],
    ['Threads', integrations.threads],
    ['YouTube', integrations.youtube],
    ['네이버', integrations.naver],
  ]
  const missing = channels.filter(([, on]) => !on).length
  return (
    <Item
      id="integrations"
      title="배송·게시물 연동"
      line={`${integrations.tracking_sync === 'sweettracker' ? '배송 조회가 자동으로 돼요.' : '배송 조회는 아직 자동으로 되지 않아요.'} 게시물 채널 ${channels.length}곳 중 ${channels.length - missing}곳이 연결돼 있어요.`}
      badge={
        missing ? (
          <Badge tone="amber">연동 필요 {missing}</Badge>
        ) : (
          <Badge tone="green" dot>
            연결됨
          </Badge>
        )
      }
    >
      <ul className="grid gap-x-6 gap-y-1 text-[13px] sm:grid-cols-2">
        {[['배송 자동조회', integrations.tracking_label] as const, ...channels.map(([k, on]) => [k, on ? '연결됨' : '연동 필요'] as const)].map(([k, v]) => (
          <li key={k} className="flex justify-between gap-3">
            <span className="text-ink-2">{k}</span>
            <span className="font-medium text-ink">{v}</span>
          </li>
        ))}
      </ul>
      <div>
        <p className="mb-1.5 text-xs font-medium text-ink-2">Meta 앱 검수에 필요한 것</p>
        <ul className="list-disc space-y-1 pl-4 text-[13px] text-ink-2">
          <li>비즈니스 인증</li>
          <li>
            개인정보처리방침 주소{' '}
            <a className="inline-flex text-link underline-offset-2 hover:underline pointer-coarse:min-h-10 pointer-coarse:min-w-10 pointer-coarse:items-center" href={integrations.privacy_path}>
              /privacy
            </a>
          </li>
          <li>스크린캐스트: 인스타그램 로그인, 미디어 조회, 해시태그 확인</li>
          <li>리다이렉트 URI {integrations.instagram_redirect_uri ?? 'INSTAGRAM_REDIRECT_URI 연동 필요'}</li>
        </ul>
      </div>
      <div className="grid gap-4">
        <ConnectionGuide
          title="Meta Marketing API"
          unlocks="광고 계정 Insights의 지출, ROAS, 클릭당 비용, 결과당 비용, 구매 수를 캠페인·광고 세트·광고 단위로 읽어요. 공식 API와 파트너 권한만 써요."
          today="토큰이 없어요. 광고주 대시보드 숫자는 성과 화면에 올린 CSV와 직접 입력을 합쳐 보여 줘요."
          steps={[
            { label: '파트너 권한', detail: '광고주가 비즈니스 관리자에서 광고 계정 읽기 권한(ads_read)을 부여해요.' },
            { label: '환경 변수 이름', detail: '값은 이 화면에 적지 않아요. 서버에 넣을 이름은 META_ADS_ACCESS_TOKEN, META_AD_ACCOUNT_ID예요. 이름을 넣어도 자동 수집은 아직 켜지지 않아요.' },
            { label: '앱 검수', detail: '읽기 전용 조회가 검수를 통과하기 전에는 자동 수집을 켜지 않아요.' },
          ]}
          action={
            <LinkButton to="/admin/performance?input=manual" variant="outline" size="sm">
              성과 입력 열기
            </LinkButton>
          }
        />
        <ConnectionGuide
          title="카페24"
          unlocks="자사몰 주문 매출을 광고 지출과 같이 보여 줘요. 관리자 계정 공유는 쓰지 않아요."
          today="Open API 앱이 없어요. 매출 숫자는 만들지 않아요."
          steps={[
            { label: '앱', detail: '카페24 개발자 센터에서 주문 조회 앱을 등록해요.' },
            { label: '환경 변수 이름', detail: 'CAFE24_CLIENT_ID, CAFE24_CLIENT_SECRET, CAFE24_MALL_ID. 값은 저장소와 이 화면에 넣지 않아요. 이름을 넣어도 매출은 아직 가져오지 않아요.' },
            { label: '상점 동의', detail: '상점 관리자 OAuth 이후에만 조회해요.' },
          ]}
        />
      </div>
    </Item>
  )
}

function DataItem({ data }: { data: SettingsResponse['data'] }) {
  const schemaOk = data.schema_version >= data.schema_latest
  const tables = Object.keys(DATA_TABLE_LABEL) as Array<keyof typeof DATA_TABLE_LABEL>
  const totalRows = tables.reduce((s, t) => s + (data.counts[t] ?? 0), 0)
  const sample = data.sample_rows.advertisers + data.sample_rows.influencers
  return (
    <Item
      id="data"
      title="데이터"
      line={
        <>
          <span className="tabular">
            {data.engine === 'postgres' ? 'PostgreSQL' : 'SQLite'} · 전체 {formatNumber(totalRows)}행
          </span>
          {sample > 0 && (
            <span className="tabular">
              {' '}
              · 샘플 광고주 {formatNumber(data.sample_rows.advertisers)}곳 · 인플루언서 {formatNumber(data.sample_rows.influencers)}명
            </span>
          )}
        </>
      }
      badge={
        <>
          {sample > 0 && <DemoBadge label="샘플" title="데모용 가상 데이터예요. 실제 광고주·인플루언서가 아니에요." />}
          <Badge tone={schemaOk ? 'green' : 'amber'} dot>
            {schemaLabel(data)}
          </Badge>
        </>
      }
    >
      <KeyValue
        items={[
          { label: 'DB 파일 (DATABASE_PATH)', value: <Path>{data.database_path}</Path>, full: true },
          { label: '백업 폴더 (BACKUP_DIR)', value: <Path>{data.backup_dir}</Path>, full: true },
          { label: '빈 DB에 샘플 채우기 (SEED_SAMPLE_DATA)', value: data.seed_sample_data ? '켜짐' : '꺼짐' },
        ]}
      />
      <div className="overflow-hidden rounded-xl border border-line">
        <TableWrap>
          <Table>
            <thead>
              <tr>
                <Th>테이블</Th>
                <Th className="text-right">행 수</Th>
              </tr>
            </thead>
            <tbody>
              {tables.map((t) => (
                <tr key={t}>
                  <Td className="py-2">
                    <span className="text-[13px] text-ink">{DATA_TABLE_LABEL[t]}</span>
                    <span className="ml-2 font-mono text-xs text-ink-3">{t}</span>
                  </Td>
                  <Td className="tabular py-2 text-right text-[13px]">{formatNumber(data.counts[t] ?? 0)}</Td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <Td className="border-b-0 bg-slate-50 py-2 text-[13px] font-semibold">합계</Td>
                <Td className="tabular border-b-0 bg-slate-50 py-2 text-right text-[13px] font-semibold">{formatNumber(totalRows)}</Td>
              </tr>
            </tfoot>
          </Table>
        </TableWrap>
      </div>
    </Item>
  )
}

function ScopeItem({ scope }: { scope: SettingsResponse['scope'] }) {
  return (
    <Item
      id="scope"
      title="범위·의존 사항"
      line={`이번 범위에서 빠진 것 ${scope.out_of_scope.length}가지, 먼저 확인할 것 ${scope.dependencies.length}가지가 있어요.`}
      badge={<Badge tone="neutral">읽기 전용</Badge>}
    >
      <div className="grid gap-6 lg:grid-cols-2">
        <div>
          <p className="mb-1.5 text-xs font-medium text-ink-2">범위 제외(후속)</p>
          <ul className="list-disc space-y-1 pl-4 text-[13px] text-ink">
            {scope.out_of_scope.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          <p className="mt-2 text-xs leading-relaxed text-ink-2">참여 단계의 '완료'는 진행 표시예요. 지급·출금·결제 기능은 없어요.</p>
        </div>
        <div>
          <p className="mb-1.5 text-xs font-medium text-ink-2">의존 사항</p>
          <ul className="list-disc space-y-1 pl-4 text-[13px] text-ink">
            {scope.dependencies.map((d) => (
              <li key={d}>{d}</li>
            ))}
          </ul>
          <p className="mt-2 text-xs leading-relaxed text-ink-2">소스·권한을 확인하기 전에는 실제 연동을 보장하지 않아요. 외부 메일 차단을 우회하지 않아요.</p>
        </div>
      </div>
    </Item>
  )
}

export default function SettingsPage() {
  const q = useSettings()
  const d = q.data
  return (
    <div className="space-y-6">
      <SettingsHeader />
      {q.isError && (
        <ErrorAlert error={q.error} title={d ? '최신 연동 상태를 불러오지 못했어요. 마지막으로 불러온 내용이에요.' : '연동 상태를 불러오지 못했어요'} onRetry={() => void q.refetch()} />
      )}
      {d ? (
        <div className="max-w-4xl space-y-4">
          <Card className="sf-rise divide-y divide-line" style={riseStyle(0)}>
            <AuthItem auth={d.auth} />
            <MailItem mail={d.mail} publicBaseUrl={d.app.public_base_url} />
            <AutomationItem automation={d.automation} />
            {d.integrations && <IntegrationItem integrations={d.integrations} />}
            <DataItem data={d.data} />
            <ScopeItem scope={d.scope} />
          </Card>
          <p className="tabular text-xs text-ink-3">
            simfle v{d.app.version} · 비밀값(계정·비밀번호)은 이 화면과 API에 나오지 않아요.
          </p>
        </div>
      ) : !q.isError ? (
        <LoadingBlock className="max-w-4xl" />
      ) : null}
    </div>
  )
}
