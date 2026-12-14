import { useEffect, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import { CalendarCheck } from '@phosphor-icons/react';
import type { StudioPublic } from '../lib/api';
import { siteHref } from '../lib/base';

export function SiteLayout({ studio, children, nav = true }: { studio?: StudioPublic; children: ReactNode; nav?: boolean }) {
  const { pathname, hash } = useLocation();
  // Online booking is offered only when at least one service is open for it.
  const canBook = !studio || studio.services.length > 0;
  useEffect(() => { if (!hash) window.scrollTo(0, 0); }, [pathname, hash]);
  useEffect(() => {
    document.body.className = 'site';
    if (studio) document.title = studio.name;
  }, [studio]);
  return (
    <>
      <a className="skip-link" href="#main">К содержимому</a>
      {studio?.is_demo && (
        <div className="demo-banner" role="note">
          <strong>Демо-режим.</strong> Онлайн-запись работает в тестовой базе, уведомления не отправляются.
        </div>
      )}
      <header className="site-header">
        <div className="wrap">
          <Link to="/" className="brand">{studio?.name ?? ' '}</Link>
          {nav && (
            <nav className="site-nav" aria-label="Разделы">
              {canBook && <a href={siteHref('#services')}>Услуги</a>}
              {studio?.gallery.length ? <a href={siteHref('#works')}>Фото</a> : null}
              {studio?.content.steps?.length ? <a href={siteHref('#process')}>Как проходит</a> : null}
              <a href={siteHref('#contacts')}>Контакты</a>
            </nav>
          )}
          {nav && canBook && (
            <Link to="/book" className="btn btn-quiet header-cta">
              <CalendarCheck size={20} aria-hidden="true" /> Записаться
            </Link>
          )}
        </div>
      </header>
      <main id="main">{children}</main>
      <footer className="site-footer">
        <div className="wrap">
          <span>© {new Date().getFullYear()} {studio?.name}</span>
          <span style={{ display: 'flex', gap: 'var(--s-5)', flexWrap: 'wrap' }}>
            {studio?.content.policy_url ? <a href={studio.content.policy_url}>Политика обработки данных</a> : null}
            <Link to="/admin">Вход для студии</Link>
          </span>
        </div>
      </footer>
    </>
  );
}
