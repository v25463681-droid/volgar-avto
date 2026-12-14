import { Link } from 'react-router';
import { ArrowRight, CalendarCheck, Clock, MapPin, Phone, ShieldCheck, Warning } from '@phosphor-icons/react';
import { SiteLayout } from '../components/SiteLayout';
import { CarStage } from '../components/CarStage';
import { MetalLink } from '../components/Buttons';
import { useStudio } from '../lib/useStudio';
import { storageUrl, type StudioPublic } from '../lib/api';
import { fmtDuration, fmtPrice, hoursSummary, isRealPhone, messengerName, telHref, weekHours } from '../lib/format';

export default function Home() {
  const q = useStudio();
  if (q.isPending) return <SiteLayout><div className="wrap" style={{ paddingBlock: 'var(--s-9)' }}><div className="skeleton" style={{ height: 420 }} /></div></SiteLayout>;
  if (q.isError) return (
    <SiteLayout nav={false}>
      <div className="wrap" style={{ paddingBlock: 'var(--s-9)' }}>
        <div className="notice error" role="alert"><Warning size={24} aria-hidden="true" /><div>Не удалось загрузить данные студии. Проверьте соединение и обновите страницу.</div></div>
      </div>
    </SiteLayout>
  );
  const s = q.data;
  return (
    <SiteLayout studio={s}>
      <Hero s={s} />
      {s.services.length > 0 && <Services s={s} />}
      {s.gallery.length > 0 && <Gallery s={s} />}
      {(s.content.promotions?.length ?? 0) > 0 && <Promotions s={s} />}
      {(s.content.steps?.length ?? 0) > 0 && <Process s={s} />}
      {(s.content.advantages?.length ?? 0) > 0 && <Advantages s={s} />}
      <Contacts s={s} />
    </SiteLayout>
  );
}

function Hero({ s }: { s: StudioPublic }) {
  const h = s.content.hero ?? {};
  const summary = hoursSummary(s.hours);
  const canBook = s.services.length > 0;
  const phone = isRealPhone(s.phone) ? s.phone! : null;
  return (
    <section className="hero" aria-labelledby="hero-title">
      <div className="hero-floor" aria-hidden="true" />
      <div className="hero-backword" aria-hidden="true">{h.backdrop_word || ''}</div>
      <div className="wrap hero-grid">
        <div className="hero-copy">
          {h.eyebrow && <p className="eyebrow">{h.eyebrow}</p>}
          <h1 id="hero-title" className="display hero-title">{h.title || s.name}</h1>
          {h.lead && <p className="lead">{h.lead}</p>}
          <div className="hero-actions">
            {canBook
              ? <MetalLink to="/book" icon={<CalendarCheck size={22} weight="bold" aria-hidden="true" />}>Записаться</MetalLink>
              : phone && <MetalLink to={telHref(phone)} icon={<Phone size={22} weight="bold" aria-hidden="true" />}>Позвонить</MetalLink>}
            {canBook && phone && <a className="btn btn-quiet" href={telHref(phone)}><Phone size={20} aria-hidden="true" /> Позвонить</a>}
            {!canBook && s.messenger_url && <a className="btn btn-quiet" href={s.messenger_url} target="_blank" rel="noreferrer">Написать в {messengerName(s.messenger_url)}</a>}
          </div>
          <ul className="hero-proof">
            {canBook && <li><ShieldCheck size={18} aria-hidden="true" /> Время подтверждается сразу, без перезвона</li>}
            {summary && <li><Clock size={18} aria-hidden="true" /> {summary}</li>}
          </ul>
        </div>
        <div className="hero-media">
          {h.image_url
            ? <img className="car-photo" src={h.image_url} alt={h.image_alt || ''} />
            : <div className="car-stage"><CarStage /></div>}
        </div>
      </div>
    </section>
  );
}

function Services({ s }: { s: StudioPublic }) {
  return (
    <section id="services" className="chapter dark" aria-labelledby="services-title">
      <div className="wrap">
        <div className="chapter-head">
          <p className="eyebrow">Услуги</p>
          <h2 id="services-title" className="display h2">Что делаем и сколько это занимает</h2>
          <p className="lead">Длительность — это время, на которое за машиной закрепляется рабочее место. Выберите услугу, и запись откроется сразу с ней.</p>
        </div>
        {s.services.length === 0
          ? <p className="lead">Список услуг скоро появится.</p>
          : (
            <ul className="svc-list">
              {s.services.map((svc) => (
                <li key={svc.id} className="svc">
                  <div>
                    <h3 className="display svc-title">{svc.title}</h3>
                    {svc.summary && <p className="svc-summary">{svc.summary}</p>}
                  </div>
                  <div className="svc-meta">
                    <span className="svc-price">{fmtPrice(svc)}</span>
                    <span className="svc-duration"><Clock size={16} aria-hidden="true" />{fmtDuration(svc)}</span>
                  </div>
                  <Link className="btn btn-pick" to={`/book?service=${svc.id}`} aria-label={`Записаться: ${svc.title}`}>
                    Выбрать <ArrowRight size={18} aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
      </div>
    </section>
  );
}

function Gallery({ s }: { s: StudioPublic }) {
  return (
    <section id="works" className="chapter dark raised" aria-labelledby="works-title">
      <div className="wrap">
        <div className="chapter-head">
          <p className="eyebrow">Галерея</p>
          <h2 id="works-title" className="display h2">Фото</h2>
        </div>
        <ul className="gallery">
          {s.gallery.map((g) => (
            <li key={g.id}>
              <figure>
                <img src={storageUrl(g.image_path, g.version)} alt={g.alt || g.caption || ''} loading="lazy" decoding="async" />
                {g.caption && <figcaption>{g.caption}</figcaption>}
              </figure>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function Promotions({ s }: { s: StudioPublic }) {
  return (
    <section className="chapter" aria-labelledby="promo-title">
      <div className="wrap">
        <div className="chapter-head"><p className="eyebrow">Предложения</p><h2 id="promo-title" className="display h2">Действующие акции</h2></div>
        <ul className="steps" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))' }}>
          {s.content.promotions!.map((p, i) => (
            <li key={i} className="step dark" style={{ listStyle: 'none' }}>
              <h3>{p.title}</h3><p>{p.text}</p>{p.valid_until && <p>До {p.valid_until}</p>}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function Process({ s }: { s: StudioPublic }) {
  return (
    <section id="process" className="chapter dark raised" aria-labelledby="process-title">
      <div className="wrap">
        <div className="chapter-head">
          <p className="eyebrow">Как проходит</p>
          <h2 id="process-title" className="display h2">От записи до выдачи</h2>
        </div>
        <ol className="steps">
          {s.content.steps!.map((st, i) => (
            <li key={i} className="step"><h3>{st.title}</h3><p>{st.text}</p></li>
          ))}
        </ol>
      </div>
    </section>
  );
}

function Advantages({ s }: { s: StudioPublic }) {
  return (
    <section className="chapter" aria-labelledby="adv-title">
      <div className="wrap">
        <div className="chapter-head"><p className="eyebrow">Почему мы</p><h2 id="adv-title" className="display h2">Коротко о нас</h2></div>
        <dl className="contact-lines" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 'var(--s-6)' }}>
          {s.content.advantages!.map((a, i) => (
            <div key={i}><dt>{a.title}</dt><dd style={{ fontSize: '1rem', fontWeight: 500 }}>{a.text}{a.basis ? ` — ${a.basis}` : ''}</dd></div>
          ))}
        </dl>
      </div>
    </section>
  );
}

function Contacts({ s }: { s: StudioPublic }) {
  const week = weekHours(s.hours);
  const todayDow = ((new Date(`${s.today}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;
  return (
    <section id="contacts" className="chapter" aria-labelledby="contacts-title">
      <div className="wrap">
        <div className="contacts-grid">
          <div>
            <p className="eyebrow">Контакты</p>
            <h2 id="contacts-title" className="display h2" style={{ marginBottom: 'var(--s-6)' }}>Где нас найти</h2>
            <dl className="contact-lines">
              {s.address && (
                <div>
                  <dt><MapPin size={16} aria-hidden="true" /> Адрес</dt>
                  <dd>{s.address}{s.map_url && <> · <a href={s.map_url} target="_blank" rel="noreferrer">Открыть карту</a></>}</dd>
                </div>
              )}
              {s.phone && (
                <div><dt><Phone size={16} aria-hidden="true" /> Телефон</dt>
                  <dd>{isRealPhone(s.phone) ? <a href={telHref(s.phone)}>{s.phone}</a> : s.phone}</dd></div>
              )}
              {s.email && <div><dt>Почта</dt><dd>{s.email}</dd></div>}
              {(s.messenger_url || s.content.telegram_url) && (
                <div><dt>Мессенджеры</dt><dd>
                  {s.messenger_url && <a href={s.messenger_url} target="_blank" rel="noreferrer">{messengerName(s.messenger_url)}</a>}
                  {s.messenger_url && s.content.telegram_url && ' · '}
                  {s.content.telegram_url && <a href={s.content.telegram_url} target="_blank" rel="noreferrer">Telegram</a>}
                </dd></div>
              )}
              {(s.content.payment_methods?.length ?? 0) > 0 && <div><dt>Оплата</dt><dd>{s.content.payment_methods!.join(', ')}</dd></div>}
              {(s.content.amenities?.length ?? 0) > 0 && <div><dt>Для клиентов</dt><dd>{s.content.amenities!.join(', ')}</dd></div>}
            </dl>
          </div>
          <div>
            <h3 className="display h3" style={{ marginBottom: 'var(--s-4)' }}>Часы работы</h3>
            {s.content.booking_note && <p className="lead" style={{ marginBottom: 'var(--s-4)' }}>{s.content.booking_note}</p>}
            <table className="hours-table">
              <caption className="visually-hidden">Расписание по дням недели, время местное ({s.timezone})</caption>
              <tbody>
                {week.map((d) => (
                  <tr key={d.weekday} className={d.weekday === todayDow ? 'today' : undefined}>
                    <th scope="row">{d.label}</th><td>{d.text}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        {s.services.length > 0 && <div className="final-cta dark">
          <div style={{ display: 'grid', gap: 'var(--s-3)' }}>
            <h2 className="display h2">Свободное время видно сразу</h2>
            <p className="lead">Выберите услугу, день и время — место закрепится за вами в момент подтверждения.</p>
          </div>
          <MetalLink to="/book" icon={<CalendarCheck size={22} weight="bold" aria-hidden="true" />}>Записаться</MetalLink>
        </div>}
      </div>
    </section>
  );
}
