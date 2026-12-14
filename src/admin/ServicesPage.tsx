import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { Table, proportional } from '@astryxdesign/core/Table';
import { Badge } from '@astryxdesign/core/Badge';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TextArea } from '@astryxdesign/core/TextArea';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { Selector } from '@astryxdesign/core/Selector';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { Card } from '@astryxdesign/core/Card';
import { List, ListItem } from '@astryxdesign/core/List';
import { Plus } from '@phosphor-icons/react';
import { fmtDuration, fmtPrice } from '../lib/format';
import { ownerApi, type Bundle, type OwnerService, type Resource } from './ownerApi';
import { errorText, useBundle } from './shared';

type Draft = { id?: string; title: string; summary: string; description: string; kind: 'min' | 'days'; duration: number | null;
  buffer_min: number; price_from: number | null; price_note: string; is_active: boolean; sort: number; resource_ids: string[] };

const toDraft = (s?: OwnerService): Draft => s ? {
  id: s.id, title: s.title, summary: s.summary ?? '', description: s.description ?? '', kind: s.duration_days ? 'days' : 'min',
  duration: s.duration_days ?? s.duration_min, buffer_min: s.buffer_min, price_from: s.price_from, price_note: s.price_note ?? '',
  is_active: s.is_active, sort: s.sort, resource_ids: s.resource_ids,
} : { title: '', summary: '', description: '', kind: 'min', duration: 60, buffer_min: 15, price_from: null, price_note: '', is_active: true, sort: 100, resource_ids: [] };

export function ServicesPage({ studioId }: { studioId: string }) {
  const bundle = useBundle(studioId);
  const [editing, setEditing] = useState<Draft | null>(null);
  if (bundle.isPending) return <Text>Загрузка…</Text>;
  if (bundle.isError) return <Banner status="error" title={errorText(bundle.error)} />;
  const b = bundle.data;
  const bayNames = (ids: string[]) => ids.map((id) => b.resources.find((r) => r.id === id)?.name).filter(Boolean).join(', ') || '—';

  return (
    <VStack gap={6}>
      <HStack hAlign="between" vAlign="center" wrap="wrap" gap={3}>
        <VStack gap={1}>
          <Heading level={1}>Услуги</Heading>
          <Text type="supporting">Изменения видны на сайте сразу, без деплоя. Уже созданные записи сохраняют прежнюю длительность.</Text>
        </VStack>
        <Button label="Добавить услугу" variant="primary" icon={<Plus size={18} />} onClick={() => setEditing(toDraft())} />
      </HStack>
      <Table data={b.services} idKey="id" density="compact"
        columns={[
          { key: 'title', header: 'Услуга', width: proportional(2, { minWidth: 200 }), renderCell: (s: OwnerService) => <Button label={s.title} variant="ghost" size="sm" onClick={() => setEditing(toDraft(s))} /> },
          { key: 'duration', header: 'Длительность', width: proportional(1, { minWidth: 130 }), renderCell: (s: OwnerService) => <Text>{fmtDuration(s)}{s.buffer_min ? ` + ${s.buffer_min} мин` : ''}</Text> },
          { key: 'price', header: 'Цена', width: proportional(1, { minWidth: 170 }), renderCell: (s: OwnerService) => <Text>{fmtPrice(s)}</Text> },
          { key: 'bays', header: 'Боксы', width: proportional(1, { minWidth: 130 }), renderCell: (s: OwnerService) => <Text>{bayNames(s.resource_ids)}</Text> },
          { key: 'is_active', header: 'На сайте', width: proportional(1, { minWidth: 110 }), renderCell: (s: OwnerService) => <Badge label={s.is_active ? 'Показана' : 'Скрыта'} variant={s.is_active ? 'success' : 'neutral'} /> },
        ]} />
      <Resources bundle={b} />
      {editing && <ServiceDialog bundle={b} draft={editing} onClose={() => setEditing(null)} />}
    </VStack>
  );
}

function ServiceDialog({ bundle, draft, onClose }: { bundle: Bundle; draft: Draft; onClose: () => void }) {
  const qc = useQueryClient();
  const [d, setD] = useState(draft);
  const save = useMutation({
    mutationFn: () => ownerApi.saveService(bundle.studio.id, {
      id: d.id ?? null, title: d.title.trim(), summary: d.summary.trim() || null, description: d.description.trim() || null,
      duration_min: d.kind === 'min' ? d.duration : null, duration_days: d.kind === 'days' ? d.duration : null,
      buffer_min: d.buffer_min, price_from: d.price_from, price_note: d.price_note.trim(), is_active: d.is_active, sort: d.sort,
    }, d.resource_ids),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['owner-bundle'] }); qc.invalidateQueries({ queryKey: ['studio'] }); onClose(); },
  });
  const durOk = d.duration != null && (d.kind === 'min' ? d.duration >= 10 && d.duration <= 1440 : d.duration >= 1 && d.duration <= 30);
  const ok = d.title.trim().length > 0 && durOk && d.resource_ids.length > 0;
  return (
    <Dialog isOpen onOpenChange={(o) => !o && onClose()} width={600} purpose="form">
      <VStack gap={4}>
        <DialogHeader title={d.id ? 'Услуга' : 'Новая услуга'} onOpenChange={(o) => !o && onClose()} />
        {save.isError && <Banner status="error" title={errorText(save.error)} />}
        <TextInput label="Название" value={d.title} onChange={(v) => setD({ ...d, title: v })} />
        <TextArea label="Кратко (на сайте)" isOptional value={d.summary} onChange={(v) => setD({ ...d, summary: v })} rows={2} maxLength={300} />
        <Selector label="Тип длительности" value={d.kind} onChange={(v) => v && setD({ ...d, kind: v as Draft['kind'], duration: v === 'days' ? 1 : 60 })}
          options={[{ value: 'min', label: 'В пределах дня (минуты)' }, { value: 'days', label: 'Многодневная (рабочие дни, бокс занят и ночью)' }]} />
        <HStack gap={3} wrap="wrap">
          <NumberInput label={d.kind === 'min' ? 'Длительность, мин' : 'Рабочих дней'} value={d.duration} isIntegerOnly
            min={d.kind === 'min' ? 10 : 1} max={d.kind === 'min' ? 1440 : 30} onChange={(v) => setD({ ...d, duration: v })} width={220} />
          <NumberInput label="Буфер после, мин" description="Уборка бокса" value={d.buffer_min} isIntegerOnly min={0} max={240} onChange={(v) => setD({ ...d, buffer_min: v })} width={220} />
        </HStack>
        <HStack gap={3} wrap="wrap">
          <NumberInput label="Цена от, ₽" isOptional value={d.price_from} min={0} hasClear onChange={(v) => setD({ ...d, price_from: Number.isFinite(v) ? v : null })} width={220} />
          <TextInput label="Подпись вместо цены" isOptional placeholder="После осмотра" value={d.price_note} onChange={(v) => setD({ ...d, price_note: v })} width={300} />
        </HStack>
        <VStack gap={2}>
          <Text weight="semibold">Боксы, где можно выполнять</Text>
          {bundle.resources.map((r) => (
            <CheckboxInput key={r.id} label={r.name + (r.is_active ? '' : ' (выключен)')} value={d.resource_ids.includes(r.id)}
              onChange={(c) => setD({ ...d, resource_ids: c ? [...d.resource_ids, r.id] : d.resource_ids.filter((x) => x !== r.id) })} />
          ))}
          {d.resource_ids.length === 0 && <Text type="supporting">Выберите хотя бы один бокс — без него услугу нельзя забронировать.</Text>}
        </VStack>
        <HStack gap={3} wrap="wrap">
          <NumberInput label="Порядок" value={d.sort} isIntegerOnly onChange={(v) => setD({ ...d, sort: v })} width={140} />
          <CheckboxInput label="Показывать на сайте" value={d.is_active} onChange={(c) => setD({ ...d, is_active: c })} />
        </HStack>
        <HStack gap={2} hAlign="end">
          <Button label="Отмена" variant="ghost" onClick={onClose} />
          <Button label="Сохранить" variant="primary" isDisabled={!ok} isLoading={save.isPending} onClick={() => save.mutate()} />
        </HStack>
      </VStack>
    </Dialog>
  );
}

function Resources({ bundle }: { bundle: Bundle }) {
  const qc = useQueryClient();
  const [names, setNames] = useState<Record<string, string>>({});
  const [newName, setNewName] = useState('');
  useEffect(() => { setNames(Object.fromEntries(bundle.resources.map((r) => [r.id, r.name]))); }, [bundle.resources]);
  const save = useMutation({
    mutationFn: (r: Partial<Resource> & { name: string }) => ownerApi.saveResource(bundle.studio.id, r),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['owner-bundle'] }); setNewName(''); },
  });
  return (
    <Card padding={4}>
      <VStack gap={3}>
        <VStack gap={1}>
          <Heading level={2}>Боксы</Heading>
          <Text type="supporting">Ресурсы, которые блокируются записью. Выключенный бокс не предлагается для новых записей.</Text>
        </VStack>
        {save.isError && <Banner status="error" title={errorText(save.error)} />}
        <List hasDividers edge="flush">
          {bundle.resources.map((r) => (
            <ListItem key={r.id} label={
              <HStack gap={2} vAlign="end" wrap="wrap">
                <TextInput label={`Название бокса ${r.name}`} isLabelHidden value={names[r.id] ?? ''} onChange={(v) => setNames({ ...names, [r.id]: v })} width={220} size="sm" />
                <Button label="Сохранить" size="sm" isDisabled={!names[r.id]?.trim() || names[r.id] === r.name} onClick={() => save.mutate({ id: r.id, name: names[r.id].trim() })} />
                <CheckboxInput label="Активен" size="sm" value={r.is_active} onChange={(c) => save.mutate({ id: r.id, name: r.name, is_active: c })} />
              </HStack>} />
          ))}
        </List>
        <HStack gap={2} vAlign="end" wrap="wrap">
          <TextInput label="Новый бокс" placeholder="Бокс 3" value={newName} onChange={setNewName} width={220} />
          <Button label="Добавить" isDisabled={!newName.trim()} isLoading={save.isPending} onClick={() => save.mutate({ name: newName.trim(), sort: bundle.resources.length + 1 })} />
        </HStack>
      </VStack>
    </Card>
  );
}
