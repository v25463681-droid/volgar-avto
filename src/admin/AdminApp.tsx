import { useEffect, useState } from 'react';
import { Routes, Route, useLocation, useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import type { Session } from '@supabase/supabase-js';
import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
import { Theme } from '@astryxdesign/core/theme';
import { AppShell } from '@astryxdesign/core/AppShell';
import { SideNav, SideNavHeading, SideNavItem, SideNavSection } from '@astryxdesign/core/SideNav';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { Selector } from '@astryxdesign/core/Selector';
import { CalendarDots, ListBullets, Wrench, Clock, TextAa, Images, SignOut, ArrowSquareOut } from '@phosphor-icons/react';
import { themes, defaultThemeSlug } from '../astryx-themes';
import { supabase, authLinkType } from '../lib/api';
import { ownerApi } from './ownerApi';
import { Login, SetNewPassword } from './Login';
import { SchedulePage } from './SchedulePage';
import { BookingsPage } from './BookingsPage';
import { ServicesPage } from './ServicesPage';
import { HoursPage } from './HoursPage';
import { ContentPage } from './ContentPage';
import { GalleryPage } from './GalleryPage';
import './admin.css';
import { siteHref } from '../lib/base';

const NAV = [
  { path: '', label: 'Расписание', icon: CalendarDots },
  { path: 'bookings', label: 'Записи', icon: ListBullets },
  { path: 'services', label: 'Услуги и боксы', icon: Wrench },
  { path: 'hours', label: 'График', icon: Clock },
  { path: 'content', label: 'Контент и контакты', icon: TextAa },
  { path: 'gallery', label: 'Галерея', icon: Images },
];

export default function AdminApp() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  // Opened from the reset e-mail: ask for a new password before showing the cabinet.
  const [recovery, setRecovery] = useState(() => authLinkType === 'recovery' || new URLSearchParams(location.search).has('reset'));
  useEffect(() => {
    document.body.className = 'admin';
    document.title = 'Кабинет студии';
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((e, s) => {
      if (e === 'PASSWORD_RECOVERY') setRecovery(true);
      setSession(s);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  return (
    <Theme theme={themes[defaultThemeSlug]} mode="light">
      {session === undefined ? null
        : !session ? <Login />
        : recovery ? <SetNewPassword email={session.user.email ?? ''} onDone={() => { setRecovery(false); history.replaceState(null, '', siteHref('admin')); }} />
        : <Cabinet email={session.user.email ?? ''} />}
    </Theme>
  );
}

function Cabinet({ email }: { email: string }) {
  const studios = useQuery({ queryKey: ['my-studios'], queryFn: ownerApi.myStudios });
  const [studioId, setStudioId] = useState<string | null>(null);
  const navigate = useNavigate();
  const loc = useLocation();
  const current = loc.pathname.replace(/^\/admin\/?/, '').split('/')[0];

  useEffect(() => {
    if (studios.data?.length && !studioId) setStudioId(studios.data[0].id);
  }, [studios.data, studioId]);

  const signOut = async () => { await supabase.auth.signOut(); navigate('/admin'); };

  if (studios.isPending) return null;
  if (studios.isError || !studios.data.length) {
    return (
      <VStack padding={6} gap={4} maxWidth={640}>
        <Banner status={studios.isError ? 'error' : 'warning'}
          title={studios.isError ? 'Не удалось загрузить студии' : 'У этого аккаунта нет доступа ни к одной студии'}
          description={studios.isError ? 'Проверьте соединение и обновите страницу.' : 'Владелец должен добавить вас в studio_members (см. README).'} />
        <Button label="Выйти" onClick={signOut} />
      </VStack>
    );
  }
  const studio = studios.data.find((s) => s.id === studioId) ?? studios.data[0];

  // AppShell moves the SideNav into a modal drawer with a toggle below its mobile breakpoint.
  return (
    <AppShell
      contentPadding={6}
      sideNav={
        <SideNav
          aria-label="Разделы кабинета"
          header={<SideNavHeading superheading="Кабинет студии" heading={studio.name} />}
          topContent={studios.data.length > 1 ? (
            <Selector label="Студия" isLabelHidden value={studio.id} onChange={(v) => v && setStudioId(v)}
              options={studios.data.map((s) => ({ value: s.id, label: s.name }))} />
          ) : undefined}
          footer={
            <VStack gap={2}>
              <Button label="Открыть сайт" variant="ghost" href={siteHref()} target="_blank" icon={<ArrowSquareOut size={18} aria-hidden="true" />} />
              <Text type="supporting" maxLines={1}>{email}</Text>
              <Button label="Выйти" variant="ghost" onClick={signOut} icon={<SignOut size={18} aria-hidden="true" />} />
            </VStack>
          }
        >
          <SideNavSection title="Разделы" isHeaderHidden>
            {NAV.map((n) => (
              <SideNavItem key={n.path} label={n.label} isSelected={current === n.path}
                icon={<n.icon size={20} aria-hidden="true" />}
                onClick={() => navigate(`/admin/${n.path}`)} />
            ))}
          </SideNavSection>
        </SideNav>
      }
    >
          <HStack>
            <VStack gap={6} width="100%" maxWidth={1200}>
              <Routes>
                <Route index element={<SchedulePage studioId={studio.id} />} />
                <Route path="bookings" element={<BookingsPage studioId={studio.id} />} />
                <Route path="services" element={<ServicesPage studioId={studio.id} />} />
                <Route path="hours" element={<HoursPage studioId={studio.id} />} />
                <Route path="content" element={<ContentPage studioId={studio.id} />} />
                <Route path="gallery" element={<GalleryPage studioId={studio.id} />} />
                <Route path="*" element={<SchedulePage studioId={studio.id} />} />
              </Routes>
            </VStack>
          </HStack>
    </AppShell>
  );
}
