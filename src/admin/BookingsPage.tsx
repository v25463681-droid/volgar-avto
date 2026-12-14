import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { Selector } from '@astryxdesign/core/Selector';
import { Table, proportional } from '@astryxdesign/core/Table';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { addDaysIso, fmtTz } from '../lib/format';
import { ownerApi, type OwnerBooking } from './ownerApi';
import { BookingDialog } from './BookingDialogs';
import { STATUS_LABEL, StatusBadge, dayRange, errorText, useBundle } from './shared';

export function BookingsPage({ studioId }: { studioId: string }) {
  const bundle = useBundle(studioId);
  const [range, setRange] = useState('14');
  const [status, setStatus] = useState('active');
  const [selected, setSelected] = useState<OwnerBooking | null>(null);
  const tz = bundle.data?.studio.timezone ?? 'UTC';
  const today = bundle.data?.today;
  const q = useQuery({
    queryKey: ['owner-bookings', studioId, 'range', today, range],
    queryFn: () => {
      const n = Number(range);
      const from = n < 0 ? dayRange(addDaysIso(today!, n), tz).from : dayRange(today!, tz).from;
      const to = n < 0 ? dayRange(today!, tz).to : dayRange(addDaysIso(today!, n), tz).to;
      return ownerApi.bookings(studioId, from, to);
    },
    enabled: !!today,
  });
  if (bundle.isPending) return <Text>Загрузка…</Text>;
  if (bundle.isError) return <Banner status="error" title={errorText(bundle.error)} />;

  const rows = (q.data ?? []).filter((b) => status === 'all' || (status === 'active' ? ['confirmed', 'in_progress'].includes(b.status) : b.status === status));

  return (
    <VStack gap={5}>
      <HStack gap={3} hAlign="between" vAlign="end" wrap="wrap">
        <Heading level={1}>Записи</Heading>
        <HStack gap={3} wrap="wrap">
          <Selector label="Период" value={range} onChange={(v) => v && setRange(v)} width={200}
            options={[{ value: '7', label: 'Ближайшие 7 дней' }, { value: '14', label: 'Ближайшие 14 дней' }, { value: '60', label: 'Ближайшие 60 дней' }, { value: '-30', label: 'Прошедшие 30 дней' }]} />
          <Selector label="Статус" value={status} onChange={(v) => v && setStatus(v)} width={200}
            options={[{ value: 'active', label: 'Активные' }, { value: 'all', label: 'Все' }, ...Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label }))]} />
        </HStack>
      </HStack>
      {q.isError && <Banner status="error" title={errorText(q.error)} />}
      <Table data={rows} idKey="id" hasHover density="compact"
        emptyState={<EmptyState title={q.isPending ? 'Загрузка…' : 'Записей нет'} isCompact />}
        columns={[
          { key: 'when', header: 'Когда', width: proportional(1, { minWidth: 200 }), renderCell: (b: OwnerBooking) => (
            <Button label={fmtTz(b.starts_at, tz, 'd MMM, EEEEEE HH:mm')} variant="ghost" size="sm" onClick={() => setSelected(b)} />) },
          { key: 'service_title', header: 'Услуга', width: proportional(1, { minWidth: 160 }) },
          { key: 'customer', header: 'Клиент', width: proportional(1, { minWidth: 160 }), renderCell: (b: OwnerBooking) => <VStack><Text>{b.customer_name}</Text><Text type="supporting">{b.customer_phone}</Text></VStack> },
          { key: 'resource_name', header: 'Бокс', width: proportional(1, { minWidth: 90 }) },
          { key: 'status', header: 'Статус', width: proportional(1, { minWidth: 130 }), renderCell: (b: OwnerBooking) => <StatusBadge status={b.status} /> },
          { key: 'source', header: 'Источник', width: proportional(1, { minWidth: 100 }), renderCell: (b: OwnerBooking) => <Text type="supporting">{b.source === 'online' ? 'сайт' : 'кабинет'}</Text> },
        ]} />
      <BookingDialog bundle={bundle.data} booking={selected} onClose={() => setSelected(null)} />
    </VStack>
  );
}
