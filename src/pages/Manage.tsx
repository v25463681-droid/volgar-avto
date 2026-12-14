import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle, Copy, Warning, XCircle } from '@phosphor-icons/react';
import { SiteLayout } from '../components/SiteLayout';
import { ApiError, publicApi } from '../lib/api';
import { fmtPrice, fmtTz, isRealPhone, telHref } from '../lib/format';
import { siteHref } from '../lib/base';
import { useStudio } from '../lib/useStudio';

/** Per-browser convenience only: lets the client reopen their own link. */
export function saveManageLink(id: string, token: string) {
  try {
    const list = JSON.parse(localStorage.getItem('my-bookings') || '[]') as { id: string; token: string }[];
    localStorage.setItem('my-bookings', JSON.stringify([{ id, token }, ...list.filter((x) => x.id !== id)].slice(0, 10)));
  } catch { /* storage unavailable: the link on screen still works */ }
}

const STATUS: Record<string, string> = {
  confirmed: 'Запись подтверждена', in_progress: 'Машина в работе', completed: 'Работа завершена',
  cancelled: 'Запись отменена', no_show: 'Визит не состоялся',
};

export default function Manage() {
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const token = params.get('t') ?? '';
  const isNew = params.get('new') === '1';
  const qc = useQueryClient();
  const studio = useStudio();
  const [confirming, setConfirming] = useState(false);
  const [copied, setCopied] = useState(false);

  const q = useQuery({ queryKey: ['booking', id, token], queryFn: () => publicApi.booking(id, token), retry: (n, e) => !(e instanceof ApiError && e.code === 'NOT_FOUND') && n < 2 });
  const cancel = useMutation({
    mutationFn: () => publicApi.cancel(id, token),
    onSuccess: (b) => { qc.setQueryData(['booking', id, token], b); qc.invalidateQueries({ queryKey: ['slots'] }); setConfirming(false); },
  });

  const link = `${location.origin}${siteHref(`booking/${id}`)}?t=${token}`;
  const copy = async () => { try { await navigator.clipboard.writeText(link); setCopied(true); } catch { setCopied(false); } };

  return (
    <SiteLayout studio={studio.data} nav={false}>
      <div className="wrap book-page">
        {q.isPending ? <div className="skeleton" style={{ height: 360, maxWidth: 760, marginInline: 'auto' }} /> :
         q.isError ? (
          <div className="notice error" role="alert" style={{ maxWidth: 760, marginInline: 'auto' }}><Warning size={24} aria-hidden="true" />
            <div>{q.error instanceof ApiError && q.error.code === 'NOT_FOUND'
              ? 'Запись не найдена. Ссылка неполная или неверная — откройте её из сообщения целиком.'
              : 'Не удалось загрузить запись. Проверьте соединение и обновите страницу.'}</div></div>
         ) : (() => {
          const b = q.data;
          const tz = b.timezone;
          const cancelled = b.status === 'cancelled';
          return (
            <article className="confirm-card" aria-labelledby="bk-title">
              <header className="confirm-head dark">
                <span className={`status-pill ${cancelled ? 'cancelled' : ''}`}>
                  {cancelled ? <XCircle size={18} weight="fill" aria-hidden="true" /> : <CheckCircle size={18} weight="fill" aria-hidden="true" />}
                  {STATUS[b.status]}
                </span>
                <h1 id="bk-title" className="display h2">{b.service_title}</h1>
                <p className="lead" style={{ maxWidth: 'none' }}>
                  {fmtTz(b.starts_at, tz, 'EEEE, d MMMM, HH:mm')}
                  {b.local_start.slice(0, 10) !== b.local_end.slice(0, 10) ? ` → ${fmtTz(b.ends_at, tz, 'd MMMM, HH:mm')}` : `–${fmtTz(b.ends_at, tz, 'HH:mm')}`}
                </p>
              </header>
              <div className="confirm-body">
                {isNew && !cancelled && (
                  <div className="notice ok" role="status"><CheckCircle size={22} aria-hidden="true" />
                    <div>Время закреплено за вами{b.studio.is_demo ? ' (демо: SMS и сообщения не отправляются)' : ''}. Сохраните ссылку ниже — по ней можно проверить или отменить запись.</div></div>
                )}
                <dl>
                  <dt>Имя</dt><dd>{b.customer_name}</dd>
                  {b.car && <><dt>Автомобиль</dt><dd>{b.car}</dd></>}
                  <dt>Место</dt><dd>{b.resource_name}</dd>
                  <dt>Стоимость</dt><dd>{b.price_from != null || b.price_note ? fmtPrice(b) : 'после осмотра'}</dd>
                  <dt>Студия</dt><dd>{b.studio.name}{b.studio.address ? `, ${b.studio.address}` : ''}</dd>
                  {b.studio.phone && <><dt>Телефон</dt><dd>{isRealPhone(b.studio.phone) ? <a href={telHref(b.studio.phone)}>{b.studio.phone}</a> : b.studio.phone}</dd></>}
                  <dt>Время</dt><dd>местное время студии ({tz})</dd>
                </dl>
                <div>
                  <p style={{ margin: '0 0 var(--s-2)', fontWeight: 700 }}>Ссылка на запись</p>
                  <div className="manage-link">
                    <code>{link}</code>
                    <button type="button" className="btn btn-quiet" style={{ '--h': '44px' } as React.CSSProperties} onClick={copy}>
                      <Copy size={18} aria-hidden="true" /> {copied ? 'Скопировано' : 'Копировать'}
                    </button>
                  </div>
                </div>
                {!cancelled && (b.can_cancel ? (
                  confirming ? (
                    <div className="notice error" role="alertdialog" aria-labelledby="cx-q">
                      <Warning size={22} aria-hidden="true" />
                      <div>
                        <p id="cx-q" style={{ margin: '0 0 var(--s-3)' }}>Отменить запись? Время сразу станет доступно другим клиентам.</p>
                        <div style={{ display: 'flex', gap: 'var(--s-3)', flexWrap: 'wrap' }}>
                          <button type="button" className="btn btn-quiet" onClick={() => cancel.mutate()} disabled={cancel.isPending} aria-busy={cancel.isPending || undefined}>
                            {cancel.isPending ? 'Отменяем…' : 'Да, отменить'}
                          </button>
                          <button type="button" className="btn btn-quiet" onClick={() => setConfirming(false)}>Оставить запись</button>
                        </div>
                        {cancel.isError && <p className="err" role="alert" style={{ marginTop: 'var(--s-3)' }}>
                          {cancel.error instanceof ApiError && cancel.error.code === 'CANCEL_NOT_ALLOWED'
                            ? `Онлайн-отмена возможна не позднее чем за ${b.cancel_min_hours} ч. Позвоните в студию.`
                            : 'Не удалось отменить. Проверьте соединение и попробуйте ещё раз.'}</p>}
                      </div>
                    </div>
                  ) : (
                    <button type="button" className="btn btn-quiet" style={{ justifySelf: 'start' }} onClick={() => setConfirming(true)}>Отменить запись</button>
                  )
                ) : (
                  <p className="choice-sub">Онлайн-отмена доступна не позднее чем за {b.cancel_min_hours} ч до начала. Для изменений позвоните в студию.</p>
                ))}
                <Link to="/" className="btn btn-quiet" style={{ justifySelf: 'start' }}>На главную</Link>
              </div>
            </article>
          );
        })()}
      </div>
    </SiteLayout>
  );
}
