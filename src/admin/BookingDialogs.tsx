import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { Selector } from '@astryxdesign/core/Selector';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TextArea } from '@astryxdesign/core/TextArea';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { Divider } from '@astryxdesign/core/Divider';
import { fmtTz } from '../lib/format';
import { ownerApi, type Bundle, type OwnerBooking } from './ownerApi';
import { DATE_RE, StatusBadge, TIME_RE, errorText, localToUtc } from './shared';

const ANY = '__any__';

/** Date + slot (or manual time outside hours) + bay picker, shared by create and move. */
function TimePicker({ bundle, serviceId, excludeBooking, value, onChange }: {
  bundle: Bundle; serviceId: string | null; excludeBooking?: string;
  value: { day: string; slot: string | null; outside: boolean; time: string; bay: string };
  onChange: (v: { day: string; slot: string | null; outside: boolean; time: string; bay: string }) => void;
}) {
  const tz = bundle.studio.timezone;
  const svc = bundle.services.find((s) => s.id === serviceId);
  const slots = useQuery({
    queryKey: ['owner-slots', bundle.studio.id, serviceId, value.day, excludeBooking],
    queryFn: () => ownerApi.slots(bundle.studio.id, serviceId!, value.day, excludeBooking),
    enabled: !!serviceId && DATE_RE.test(value.day),
  });
  const bayName = (id: string) => bundle.resources.find((r) => r.id === id)?.name ?? '—';
  const compatible = bundle.resources.filter((r) => svc?.resource_ids.includes(r.id));
  const chosen = slots.data?.find((s) => s.starts_at === value.slot);
  const bayOptions = value.outside ? compatible : compatible.filter((r) => !chosen || chosen.resource_ids.includes(r.id));

  return (
    <VStack gap={3}>
      <TextInput label="Дата (ГГГГ-ММ-ДД)" value={value.day} placeholder="2026-12-31" inputMode="numeric"
        status={value.day && !DATE_RE.test(value.day) ? { type: 'error', message: 'Формат ГГГГ-ММ-ДД' } : undefined}
        onChange={(d) => onChange({ ...value, day: d, slot: null })} />
      {svc?.duration_min != null && (
        <CheckboxInput label="Вне графика (только для коротких работ)" description="Ручное время; пересечения на боксе всё равно запрещены."
          value={value.outside} onChange={(c) => onChange({ ...value, outside: c, slot: null })} />
      )}
      {value.outside ? (
        <TextInput label="Время начала (ЧЧ:ММ, время студии)" value={value.time} placeholder="21:00"
          status={value.time && !TIME_RE.test(value.time) ? { type: 'error', message: 'Формат ЧЧ:ММ' } : undefined}
          onChange={(t) => onChange({ ...value, time: t })} />
      ) : (
        <Selector label="Время" isLoading={slots.isFetching} value={value.slot ?? undefined}
          placeholder={slots.data && slots.data.length === 0 ? 'Нет рабочих слотов в этот день' : 'Выберите время'}
          options={(slots.data ?? []).map((s) => ({
            value: s.starts_at,
            label: `${s.local_time}${svc?.duration_days ? ` → ${fmtTz(s.ends_at, tz, 'd MMM HH:mm')}` : ''}`,
            description: s.resource_ids.length ? `Свободно: ${s.resource_ids.map(bayName).join(', ')}` : 'Все боксы заняты',
            disabled: s.resource_ids.length === 0,
          }))}
          onChange={(v) => onChange({ ...value, slot: v, bay: ANY })} />
      )}
      <Selector label="Бокс" value={value.bay}
        options={[{ value: ANY, label: 'Любой свободный' }, ...bayOptions.map((r) => ({ value: r.id, label: r.name }))]}
        onChange={(v) => onChange({ ...value, bay: v ?? ANY })} />
    </VStack>
  );
}

function resolveStart(bundle: Bundle, v: { day: string; slot: string | null; outside: boolean; time: string }) {
  if (v.outside) return DATE_RE.test(v.day) && TIME_RE.test(v.time) ? localToUtc(v.day, v.time, bundle.studio.timezone) : null;
  return v.slot;
}

export function NewBookingDialog({ bundle, day, isOpen, onOpenChange }: { bundle: Bundle; day: string; isOpen: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const [serviceId, setServiceId] = useState<string | null>(null);
  const [time, setTime] = useState({ day, slot: null as string | null, outside: false, time: '', bay: ANY });
  const [f, setF] = useState({ name: '', phone: '', car: '', comment: '' });
  const key = useRef(crypto.randomUUID());
  useEffect(() => {
    if (isOpen) { key.current = crypto.randomUUID(); setTime({ day, slot: null, outside: false, time: '', bay: ANY }); setF({ name: '', phone: '', car: '', comment: '' }); create.reset(); }
  }, [isOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  const create = useMutation({
    mutationFn: () => ownerApi.createBooking({
      studioId: bundle.studio.id, serviceId: serviceId!, startsAt: resolveStart(bundle, time)!,
      resourceId: time.bay === ANY ? null : time.bay, name: f.name.trim(), phone: f.phone.replace(/[\s()-]/g, ''),
      car: f.car, comment: f.comment, key: key.current, outsideHours: time.outside,
    }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['owner-bookings'] }); qc.invalidateQueries({ queryKey: ['owner-slots'] }); onOpenChange(false); },
  });
  const phoneOk = /^\+?[0-9]{10,15}$/.test(f.phone.replace(/[\s()-]/g, ''));
  const ready = !!serviceId && !!resolveStart(bundle, time) && f.name.trim().length >= 2 && phoneOk;

  return (
    <Dialog isOpen={isOpen} onOpenChange={onOpenChange} width={560} purpose="form">
      <VStack gap={4}>
        <DialogHeader title="Новая запись" subtitle="Ручная запись: те же проверки занятости, что и онлайн" onOpenChange={onOpenChange} />
        {create.isError && <Banner status="error" title={errorText(create.error)} />}
        <Selector label="Услуга" value={serviceId ?? undefined} onChange={(v) => { setServiceId(v); setTime({ ...time, slot: null, bay: ANY }); }}
          options={bundle.services.filter((s) => s.is_active).map((s) => ({ value: s.id, label: s.title }))} />
        <TimePicker bundle={bundle} serviceId={serviceId} value={time} onChange={setTime} />
        <Divider />
        <TextInput label="Имя клиента" value={f.name} onChange={(v) => setF({ ...f, name: v })} />
        <TextInput label="Телефон" type="tel" inputMode="tel" value={f.phone} onChange={(v) => setF({ ...f, phone: v })}
          status={f.phone && !phoneOk ? { type: 'error', message: '10–15 цифр' } : undefined} />
        <TextInput label="Автомобиль" isOptional value={f.car} onChange={(v) => setF({ ...f, car: v })} />
        <TextArea label="Комментарий" isOptional value={f.comment} onChange={(v) => setF({ ...f, comment: v })} rows={2} />
        <HStack gap={2} hAlign="end">
          <Button label="Отмена" variant="ghost" onClick={() => onOpenChange(false)} />
          <Button label="Создать запись" variant="primary" isDisabled={!ready} isLoading={create.isPending} onClick={() => create.mutate()} />
        </HStack>
      </VStack>
    </Dialog>
  );
}

export function BookingDialog({ bundle, booking, onClose }: { bundle: Bundle; booking: OwnerBooking | null; onClose: () => void }) {
  const qc = useQueryClient();
  const tz = bundle.studio.timezone;
  const [moving, setMoving] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [time, setTime] = useState({ day: '', slot: null as string | null, outside: false, time: '', bay: ANY });
  useEffect(() => {
    setMoving(false); setConfirmCancel(false);
    if (booking) setTime({ day: booking.local_start.slice(0, 10), slot: null, outside: false, time: '', bay: ANY });
    status.reset(); move.reset();
  }, [booking?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const refresh = () => { qc.invalidateQueries({ queryKey: ['owner-bookings'] }); qc.invalidateQueries({ queryKey: ['owner-slots'] }); };
  const status = useMutation({
    mutationFn: (s: OwnerBooking['status']) => ownerApi.setStatus(booking!.id, s),
    onSuccess: () => { refresh(); onClose(); },
  });
  const move = useMutation({
    mutationFn: () => ownerApi.reschedule(booking!.id, resolveStart(bundle, time)!, time.bay === ANY ? null : time.bay, time.outside),
    onSuccess: () => { refresh(); onClose(); },
  });
  if (!booking) return null;
  const b = booking;
  const active = b.status === 'confirmed' || b.status === 'in_progress';

  return (
    <Dialog isOpen={!!booking} onOpenChange={(o) => !o && onClose()} width={560}>
      <VStack gap={4}>
        <DialogHeader title={b.service_title} subtitle={`${fmtTz(b.starts_at, tz, 'd MMMM, HH:mm')} – ${fmtTz(b.ends_at, tz, b.local_start.slice(0, 10) === b.local_end.slice(0, 10) ? 'HH:mm' : 'd MMMM, HH:mm')} · ${b.resource_name}`} onOpenChange={(o) => !o && onClose()} />
        <HStack gap={2}><StatusBadge status={b.status} /><Text type="supporting">{b.source === 'online' ? 'Онлайн-запись' : 'Создана в кабинете'}{b.cancelled_by ? ` · отменил ${b.cancelled_by === 'client' ? 'клиент' : 'владелец'}` : ''}</Text></HStack>
        <VStack gap={1}>
          <Text weight="semibold">{b.customer_name}</Text>
          <Text><a href={`tel:${b.customer_phone}`}>{b.customer_phone}</a></Text>
          {b.car && <Text type="supporting">{b.car}</Text>}
          {b.comment && <Text type="supporting">«{b.comment}»</Text>}
        </VStack>
        {(status.isError || move.isError) && <Banner status="error" title={errorText(status.error ?? move.error)} />}
        {moving ? (
          <VStack gap={3}>
            <Divider label="Перенос" />
            <TimePicker bundle={bundle} serviceId={b.service_id} excludeBooking={b.id} value={time} onChange={setTime} />
            <HStack gap={2} hAlign="end">
              <Button label="Назад" variant="ghost" onClick={() => setMoving(false)} />
              <Button label="Перенести" variant="primary" isDisabled={!resolveStart(bundle, time)} isLoading={move.isPending} onClick={() => move.mutate()} />
            </HStack>
          </VStack>
        ) : confirmCancel ? (
          <Banner status="warning" title="Отменить запись?" description="Бокс освободится для других клиентов."
            endContent={<HStack gap={2}><Button label="Не отменять" variant="ghost" onClick={() => setConfirmCancel(false)} /><Button label="Отменить запись" variant="destructive" isLoading={status.isPending} onClick={() => status.mutate('cancelled')} /></HStack>} />
        ) : (
          <HStack gap={2} wrap="wrap">
            {b.status === 'confirmed' && <Button label="Перенести" onClick={() => setMoving(true)} />}
            {b.status === 'confirmed' && <Button label="Машина в работе" onClick={() => status.mutate('in_progress')} isLoading={status.isPending} />}
            {active && <Button label="Завершить" onClick={() => status.mutate('completed')} />}
            {b.status === 'confirmed' && <Button label="Не приехал" variant="ghost" onClick={() => status.mutate('no_show')} />}
            {active && <Button label="Отменить" variant="destructive" onClick={() => setConfirmCancel(true)} />}
            {!active && <Button label="Вернуть в подтверждённые" onClick={() => status.mutate('confirmed')} isLoading={status.isPending} />}
          </HStack>
        )}
      </VStack>
    </Dialog>
  );
}
