import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { List, ListItem } from '@astryxdesign/core/List';
import { Banner } from '@astryxdesign/core/Banner';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { CaretLeft, CaretRight, Plus, ArrowClockwise } from '@phosphor-icons/react';
import { addDaysIso, dayParts, fmtTz } from '../lib/format';
import { ownerApi, type OwnerBooking } from './ownerApi';
import { BookingDialog, NewBookingDialog } from './BookingDialogs';
import { StatusBadge, dayRange, errorText, useBundle } from './shared';

export function SchedulePage({ studioId }: { studioId: string }) {
  const bundle = useBundle(studioId);
  const [day, setDay] = useState<string | null>(null);
  const [selected, setSelected] = useState<OwnerBooking | null>(null);
  const [creating, setCreating] = useState(false);
  const today = bundle.data?.today;
  const d = day ?? today;
  const tz = bundle.data?.studio.timezone ?? 'UTC';
  const bookings = useQuery({
    queryKey: ['owner-bookings', studioId, 'day', d],
    queryFn: () => { const r = dayRange(d!, tz); return ownerApi.bookings(studioId, r.from, r.to); },
    enabled: !!d && !!bundle.data, refetchInterval: 60_000,
  });

  if (bundle.isPending) return <Text>Загрузка…</Text>;
  if (bundle.isError) return <Banner status="error" title={errorText(bundle.error)} />;
  const b = bundle.data;

  return (
    <VStack gap={5}>
      <HStack gap={3} vAlign="center" hAlign="between" wrap="wrap">
        <VStack gap={1}>
          <Heading level={1}>Расписание</Heading>
          <Text type="supporting">{dayParts(d!).long}{d === today ? ' · сегодня' : ''} · время студии ({tz})</Text>
        </VStack>
        <HStack gap={2} wrap="wrap">
          <Button label="Предыдущий день" isIconOnly icon={<CaretLeft size={18} />} onClick={() => setDay(addDaysIso(d!, -1))} />
          <Button label="Сегодня" onClick={() => setDay(today!)} isDisabled={d === today} />
          <Button label="Следующий день" isIconOnly icon={<CaretRight size={18} />} onClick={() => setDay(addDaysIso(d!, 1))} />
          <Button label="Обновить" isIconOnly icon={<ArrowClockwise size={18} />} onClick={() => bookings.refetch()} isLoading={bookings.isFetching} />
          <Button label="Новая запись" variant="primary" icon={<Plus size={18} />} onClick={() => setCreating(true)} />
        </HStack>
      </HStack>

      {bookings.isError && <Banner status="error" title={errorText(bookings.error)} />}
      <section className="admin-bays" aria-label="Боксы">
        {b.resources.filter((r) => r.is_active).map((r) => {
          const items = (bookings.data ?? []).filter((x) => x.resource_id === r.id);
          return (
            <Card key={r.id} padding={3}>
              <VStack gap={2}>
                <HStack hAlign="between" vAlign="center"><Heading level={2}>{r.name}</Heading><Text type="supporting">{items.filter((x) => x.status !== 'cancelled').length} зап.</Text></HStack>
                {items.length === 0 ? (
                  <EmptyState title="Свободно" description="Записей на этот день нет" isCompact />
                ) : (
                  <List hasDividers density="compact" edge="flush">
                    {items.map((x) => {
                      const sameDay = x.local_start.slice(0, 10) === x.local_end.slice(0, 10);
                      const span = sameDay
                        ? `${fmtTz(x.starts_at, tz, 'HH:mm')}–${fmtTz(x.ends_at, tz, 'HH:mm')}`
                        : `${fmtTz(x.starts_at, tz, 'd MMM HH:mm')} → ${fmtTz(x.ends_at, tz, 'd MMM HH:mm')}`;
                      return (
                        <ListItem key={x.id} label={`${span} · ${x.customer_name}`}
                          description={`${x.service_title}${x.car ? ` · ${x.car}` : ''}`}
                          endContent={<StatusBadge status={x.status} />}
                          onClick={() => setSelected(x)} />
                      );
                    })}
                  </List>
                )}
              </VStack>
            </Card>
          );
        })}
      </section>
      <NewBookingDialog bundle={b} day={d!} isOpen={creating} onOpenChange={setCreating} />
      <BookingDialog bundle={b} booking={selected} onClose={() => setSelected(null)} />
    </VStack>
  );
}
