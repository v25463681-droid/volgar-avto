import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { ArrowClockwise, CalendarCheck, Info, Warning } from '@phosphor-icons/react';
import { SiteLayout } from '../components/SiteLayout';
import { MetalButton } from '../components/Buttons';
import { useStudio } from '../lib/useStudio';
import { ApiError, publicApi, type Slot, type StudioPublic } from '../lib/api';
import { addDaysIso, dayParts, fmtDuration, fmtPrice, fmtTz, isRealPhone, messengerName, telHref } from '../lib/format';
import { saveManageLink } from './Manage';

const DAYS_SHOWN = 21;

const ContactSchema = z.object({
  name: z.string().trim().min(2, 'Укажите имя (минимум 2 символа)').max(80, 'Слишком длинное имя'),
  phone: z.string().trim().refine((v) => /^\+?[0-9]{10,15}$/.test(v.replace(/[\s()-]/g, '')), 'Телефон: 10–15 цифр, например +7 900 123-45-67'),
  car: z.string().trim().max(120, 'Не длиннее 120 символов'),
  comment: z.string().trim().max(1000, 'Не длиннее 1000 символов'),
  consent: z.literal(true, { message: 'Нужно согласие на обработку данных для записи' }),
});
type Contact = { name: string; phone: string; car: string; comment: string; consent: boolean };

export default function Book() {
  const q = useStudio();
  if (q.isPending) return <SiteLayout nav={false}><div className="wrap book-page"><div className="skeleton" style={{ height: 360 }} /></div></SiteLayout>;
  if (q.isError) return <SiteLayout nav={false}><div className="wrap book-page"><div className="notice error" role="alert"><Warning size={24} aria-hidden="true" /><div>Не удалось загрузить данные студии. Обновите страницу.</div></div></div></SiteLayout>;
  return <BookingFlow s={q.data} />;
}

function BookingFlow({ s }: { s: StudioPublic }) {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const serviceId = params.get('service') && s.services.some((x) => x.id === params.get('service')) ? params.get('service')! : null;
  const service = s.services.find((x) => x.id === serviceId) ?? null;
  const [day, setDay] = useState<string | null>(null);
  const [slot, setSlot] = useState<Slot | null>(null);
  const [form, setForm] = useState<Contact>({ name: '', phone: '', car: '', comment: '', consent: false });
  const [errors, setErrors] = useState<Partial<Record<keyof Contact, string>>>({});
  const [notice, setNotice] = useState<{ kind: 'error' | 'info'; text: string; retry?: boolean } | null>(null);
  const timeRef = useRef<HTMLHeadingElement>(null);

  // One idempotency key per (service, slot, contact) payload: a retry after a
  // network failure re-sends the SAME key; any change creates a new one.
  const payloadSig = JSON.stringify([serviceId, slot?.starts_at, form.name.trim(), form.phone.replace(/[\s()-]/g, ''), form.car.trim(), form.comment.trim()]);
  const keyRef = useRef<{ sig: string; key: string }>({ sig: '', key: '' });
  if (keyRef.current.sig !== payloadSig) keyRef.current = { sig: payloadSig, key: crypto.randomUUID() };

  const from = s.today;
  const to = addDaysIso(s.today, Math.min(DAYS_SHOWN - 1, s.horizon_days));
  const days = useQuery({
    queryKey: ['days', s.slug, serviceId, from, to],
    queryFn: () => publicApi.days(s.slug, serviceId!, from, to),
    enabled: !!serviceId, staleTime: 30_000,
  });
  const slots = useQuery({
    queryKey: ['slots', s.slug, serviceId, day],
    queryFn: () => publicApi.slots(s.slug, serviceId!, day!),
    enabled: !!serviceId && !!day, staleTime: 15_000, refetchOnWindowFocus: true,
  });

  // Pick the first available day automatically.
  useEffect(() => {
    if (days.data && (!day || !days.data.includes(day))) setDay(days.data[0] ?? null);
  }, [days.data]); // eslint-disable-line react-hooks/exhaustive-deps

  // Drop a selected slot that the server no longer offers.
  useEffect(() => {
    if (slot && slots.data && !slots.data.some((x) => x.starts_at === slot.starts_at)) setSlot(null);
  }, [slots.data, slot]);

  const create = useMutation({
    mutationFn: () => publicApi.createBooking({
      slug: s.slug, serviceId: serviceId!, startsAt: slot!.starts_at, name: form.name.trim(),
      phone: form.phone.replace(/[\s()-]/g, ''), car: form.car.trim(), comment: form.comment.trim(),
      consent: form.consent, idempotencyKey: keyRef.current.key,
    }),
    onSuccess: (b) => {
      saveManageLink(b.id, b.manage_token!);
      qc.invalidateQueries({ queryKey: ['slots'] });
      qc.invalidateQueries({ queryKey: ['days'] });
      navigate(`/booking/${b.id}?t=${b.manage_token}&new=1`, { replace: false });
    },
    onError: (e: unknown) => {
      const err = e instanceof ApiError ? e : new ApiError('UNKNOWN', String(e));
      if (err.code === 'SLOT_TAKEN' || err.code === 'SLOT_UNAVAILABLE') {
        setSlot(null);
        setNotice({ kind: 'error', text: 'Это время только что заняли или оно стало недоступно. Ваши данные сохранены — выберите другое время, список обновлён.' });
        qc.invalidateQueries({ queryKey: ['slots', s.slug, serviceId] });
        qc.invalidateQueries({ queryKey: ['days', s.slug, serviceId] });
        timeRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else if (err.code === 'NETWORK') {
        setNotice({ kind: 'error', text: 'Нет связи с сервером, запись не подтверждена. Проверьте интернет и нажмите «Повторить» — повтор не создаст дубль.', retry: true });
      } else if (err.code === 'VALIDATION') {
        setNotice({ kind: 'error', text: 'Проверьте поля формы: сервер не принял данные.' });
      } else if (err.code === 'IDEMPOTENCY_MISMATCH') {
        keyRef.current = { sig: '', key: '' };
        setNotice({ kind: 'error', text: 'Данные изменились во время отправки. Нажмите «Подтвердить запись» ещё раз.' });
      } else {
        setNotice({ kind: 'error', text: 'Сервер не подтвердил запись. Попробуйте ещё раз или свяжитесь со студией.', retry: true });
      }
    },
  });

  const pickService = (id: string) => {
    setParams({ service: id }, { replace: true });
    setDay(null); setSlot(null); setNotice(null);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    const r = ContactSchema.safeParse(form);
    if (!r.success) {
      const errs: typeof errors = {};
      for (const i of r.error.issues) errs[i.path[0] as keyof Contact] ??= i.message;
      setErrors(errs);
      const first = document.getElementById(`f-${Object.keys(errs)[0]}`);
      first?.focus();
      return;
    }
    setErrors({});
    if (!navigator.onLine) {
      setNotice({ kind: 'error', text: 'Вы офлайн. Запись можно подтвердить только при подключении к интернету.', retry: true });
      return;
    }
    create.mutate();
  };

  const ready = !!service && !!slot;
  const fold = useMemo(() => {
    const counts = new Map<string, number>();
    slots.data?.forEach((x) => counts.set(x.local_time, (counts.get(x.local_time) ?? 0) + 1));
    return counts;
  }, [slots.data]);

  const field = (k: keyof Contact) => ({
    id: `f-${k}`,
    'aria-invalid': errors[k] ? true : undefined,
    'aria-describedby': errors[k] ? `e-${k}` : undefined,
  });

  if (s.services.length === 0) {
    const phone = isRealPhone(s.phone) ? s.phone! : null;
    return (
      <SiteLayout studio={s} nav={false}>
        <div className="wrap book-page">
          <h1 className="display h2" style={{ marginBottom: 'var(--s-6)' }}>Запись</h1>
          <div className="notice" role="status">
            <Info size={24} aria-hidden="true" />
            <div>
              Онлайн-запись пока недоступна.
              {phone && <> Записаться можно по телефону <a href={telHref(phone)}>{phone}</a>.</>}
              {s.messenger_url && <> Или напишите в <a href={s.messenger_url} target="_blank" rel="noreferrer">{messengerName(s.messenger_url)}</a>.</>}
            </div>
          </div>
        </div>
      </SiteLayout>
    );
  }

  return (
    <SiteLayout studio={s} nav={false}>
      <div className="wrap book-page">
        <h1 className="display h2" style={{ marginBottom: 'var(--s-6)' }}>Запись</h1>
        <form className="book-grid" onSubmit={submit} noValidate>
          <div>
            {/* 1. service */}
            <fieldset className="book-step">
              <legend><span className="step-num">01</span> Услуга</legend>
              <div className="choice-list">
                {s.services.map((x) => (
                  <label key={x.id} className="choice">
                    <input type="radio" name="service" value={x.id} checked={serviceId === x.id} onChange={() => pickService(x.id)} />
                    <span>
                      <span className="choice-title">{x.title}</span><br />
                      <span className="choice-sub">{fmtDuration(x)}</span>
                    </span>
                    <span className="choice-side">{fmtPrice(x)}</span>
                  </label>
                ))}
              </div>
              {service?.duration_days ? (
                <p className="notice info" style={{ marginTop: 'var(--s-4)' }}><Info size={22} aria-hidden="true" />
                  <span>Многодневная работа: машина остаётся на рабочем месте с утра первого дня до вечера последнего рабочего дня, включая ночи и выходные между ними.</span></p>
              ) : null}
            </fieldset>

            {/* 2. day */}
            {service && (
              <fieldset className="book-step">
                <legend><span className="step-num">02</span> День</legend>
                {days.isPending ? <div className="skeleton" /> : days.isError ? (
                  <div className="notice error" role="alert"><Warning size={22} aria-hidden="true" /><div>Не удалось получить расписание. <button type="button" className="btn btn-quiet" style={{ '--h': '40px' } as React.CSSProperties} onClick={() => days.refetch()}>Повторить</button></div></div>
                ) : days.data.length === 0 ? (
                  <p className="empty">В ближайшие {DAYS_SHOWN} дней свободного времени для этой услуги нет. Позвоните в студию — мастер подскажет варианты.</p>
                ) : (
                  <div className="day-strip" role="group" aria-label="Выбор дня">
                    {Array.from({ length: DAYS_SHOWN }).map((_, i) => {
                      const d = addDaysIso(from, i);
                      if (d > to) return null;
                      const p = dayParts(d);
                      const ok = days.data.includes(d);
                      return (
                        <button type="button" key={d} className="day" disabled={!ok} aria-pressed={day === d}
                          aria-label={`${p.long}${ok ? '' : ' — нет свободного времени'}`}
                          onClick={() => { setDay(d); setSlot(null); setNotice(null); }}>
                          <span className="dow">{p.dow}</span><span className="dnum">{p.num}</span><span className="dmon">{p.mon}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </fieldset>
            )}

            {/* 3. time */}
            {service && day && (
              <fieldset className="book-step">
                <legend ref={timeRef as never}><span className="step-num">03</span> Время <span className="choice-sub" style={{ fontFamily: 'var(--f-text)', fontWeight: 500 }}>— {dayParts(day).long}, время студии</span></legend>
                {notice && notice.kind === 'error' && !notice.retry && (
                  <div className="notice error" role="alert"><Warning size={22} aria-hidden="true" /><div>{notice.text}</div></div>
                )}
                {slots.isPending ? <div className="skeleton" /> : slots.isError ? (
                  <div className="notice error" role="alert"><Warning size={22} aria-hidden="true" /><div>Не удалось получить свободное время. <button type="button" className="btn btn-quiet" onClick={() => slots.refetch()}>Повторить</button></div></div>
                ) : slots.data.length === 0 ? (
                  <p className="empty">На этот день всё занято. Выберите другой день.</p>
                ) : (
                  <div className="slot-grid" role="group" aria-label="Свободное время">
                    {slots.data.map((x) => {
                      const ambiguous = (fold.get(x.local_time) ?? 0) > 1;
                      const off = `UTC${x.utc_offset_min >= 0 ? '+' : '−'}${Math.abs(x.utc_offset_min / 60)}`;
                      return (
                        <button type="button" key={x.starts_at} className="slot" aria-pressed={slot?.starts_at === x.starts_at}
                          onClick={() => { setSlot(x); setNotice(null); }}>
                          <span>{x.local_time}{ambiguous && <small>{off}</small>}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
                <button type="button" className="btn btn-quiet" style={{ marginTop: 'var(--s-4)', '--h': '44px' } as React.CSSProperties}
                  onClick={() => slots.refetch()} disabled={slots.isFetching}>
                  <ArrowClockwise size={18} aria-hidden="true" className={slots.isFetching ? 'spin' : undefined} /> Обновить
                </button>
              </fieldset>
            )}

            {/* 4. contact */}
            {ready && (
              <fieldset className="book-step">
                <legend><span className="step-num">04</span> Контакты</legend>
                <div className="field-row">
                  <div className="field">
                    <label htmlFor="f-name">Имя</label>
                    <input {...field('name')} autoComplete="name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
                    {errors.name && <span className="err" id="e-name">{errors.name}</span>}
                  </div>
                  <div className="field">
                    <label htmlFor="f-phone">Телефон</label>
                    <input {...field('phone')} type="tel" inputMode="tel" autoComplete="tel" placeholder="+7 900 123-45-67" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
                    {errors.phone && <span className="err" id="e-phone">{errors.phone}</span>}
                  </div>
                </div>
                <div className="field">
                  <label htmlFor="f-car">Автомобиль <span className="hint">— марка, модель, цвет (необязательно)</span></label>
                  <input {...field('car')} value={form.car} onChange={(e) => setForm({ ...form, car: e.target.value })} />
                  {errors.car && <span className="err" id="e-car">{errors.car}</span>}
                </div>
                <div className="field">
                  <label htmlFor="f-comment">Комментарий <span className="hint">(необязательно)</span></label>
                  <textarea {...field('comment')} value={form.comment} onChange={(e) => setForm({ ...form, comment: e.target.value })} />
                  {errors.comment && <span className="err" id="e-comment">{errors.comment}</span>}
                </div>
                <label className="consent">
                  <input type="checkbox" {...field('consent')} checked={form.consent} onChange={(e) => setForm({ ...form, consent: e.target.checked })} />
                  <span>Согласен на обработку имени и телефона для записи и связи по ней.
                    {s.content.policy_url ? <> <a href={s.content.policy_url} target="_blank" rel="noreferrer">Политика обработки данных</a>.</> : null}
                    {errors.consent && <><br /><span className="err" id="e-consent">{errors.consent}</span></>}
                  </span>
                </label>
              </fieldset>
            )}
          </div>

          <aside className="summary dark" aria-label="Итог записи">
            <h2 className="display h3">Ваша запись</h2>
            <dl>
              <div><dt>Услуга</dt><dd>{service?.title ?? 'не выбрана'}</dd></div>
              {service && <div><dt>Длительность</dt><dd>{fmtDuration(service)}</dd></div>}
              <div><dt>Когда</dt><dd>{slot ? `${dayParts(day!).long}, ${slot.local_time}` : 'выберите время'}</dd></div>
              {slot && service?.duration_days ? <div><dt>Окончание</dt><dd>{fmtTz(slot.ends_at, s.timezone, 'd MMMM, HH:mm')}</dd></div> : null}
              {service && <div><dt>Стоимость</dt><dd>{fmtPrice(service)}</dd></div>}
            </dl>
            {notice?.retry && (
              <div className="notice error" role="alert"><Warning size={22} aria-hidden="true" /><div>{notice.text}</div></div>
            )}
            <MetalButton type="submit" disabled={!ready} loading={create.isPending}
              icon={<CalendarCheck size={22} weight="bold" aria-hidden="true" />}>
              {notice?.retry ? 'Повторить' : 'Подтвердить запись'}
            </MetalButton>
            {!ready && <p className="choice-sub" style={{ color: 'var(--c-on-dark-2)', margin: 0 }}>Кнопка станет активной после выбора услуги и времени.</p>}
          </aside>
        </form>
      </div>
    </SiteLayout>
  );
}
