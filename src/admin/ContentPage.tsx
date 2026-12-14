import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { Card } from '@astryxdesign/core/Card';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TextArea } from '@astryxdesign/core/TextArea';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { FormLayout } from '@astryxdesign/core/FormLayout';
import { Plus, Trash } from '@phosphor-icons/react';
import { ownerApi, type StudioRow } from './ownerApi';
import { errorText, useBundle } from './shared';

type Step = { title: string; text: string };
type Form = {
  name: string; phone: string; email: string; address: string; map_url: string; messenger_url: string; timezone: string;
  eyebrow: string; title: string; lead: string; backdrop_word: string; image_url: string; image_alt: string; policy_url: string;
  steps: Step[]; slot_step_min: number; min_lead_min: number; horizon_days: number; client_cancel_min_hours: number;
};

const fromStudio = (s: StudioRow): Form => {
  const c = (s.content ?? {}) as Record<string, any>;
  const h = c.hero ?? {};
  return {
    name: s.name, phone: s.phone ?? '', email: s.email ?? '', address: s.address ?? '', map_url: s.map_url ?? '', messenger_url: s.messenger_url ?? '',
    timezone: s.timezone, eyebrow: h.eyebrow ?? '', title: h.title ?? '', lead: h.lead ?? '', backdrop_word: h.backdrop_word ?? '',
    image_url: h.image_url ?? '', image_alt: h.image_alt ?? '', policy_url: c.policy_url ?? '', steps: c.steps ?? [],
    slot_step_min: s.slot_step_min, min_lead_min: s.min_lead_min, horizon_days: s.horizon_days, client_cancel_min_hours: s.client_cancel_min_hours,
  };
};

export function ContentPage({ studioId }: { studioId: string }) {
  const bundle = useBundle(studioId);
  const qc = useQueryClient();
  const [f, setF] = useState<Form | null>(null);
  useEffect(() => { if (bundle.data) setF(fromStudio(bundle.data.studio)); }, [bundle.data]);
  const save = useMutation({
    mutationFn: () => {
      const c = (bundle.data!.studio.content ?? {}) as Record<string, any>;
      return ownerApi.updateStudio(studioId, {
        name: f!.name.trim(), timezone: f!.timezone.trim(), phone: f!.phone.trim(), email: f!.email.trim(), address: f!.address.trim(),
        map_url: f!.map_url.trim(), messenger_url: f!.messenger_url.trim(),
        slot_step_min: f!.slot_step_min, min_lead_min: f!.min_lead_min, horizon_days: f!.horizon_days, client_cancel_min_hours: f!.client_cancel_min_hours,
        // Merge into existing content so fields this form does not know about survive.
        content: { ...c, policy_url: f!.policy_url.trim() || null, steps: f!.steps.filter((s) => s.title.trim()),
          hero: { ...(c.hero ?? {}), eyebrow: f!.eyebrow, title: f!.title, lead: f!.lead, backdrop_word: f!.backdrop_word || null,
                  image_url: f!.image_url.trim() || null, image_alt: f!.image_alt.trim() || null } },
      });
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['owner-bundle'] }); qc.invalidateQueries({ queryKey: ['studio'] }); },
  });
  if (bundle.isPending || !f) return <Text>Загрузка…</Text>;
  if (bundle.isError) return <Banner status="error" title={errorText(bundle.error)} />;
  const u = (k: keyof Form) => (v: string) => setF({ ...f, [k]: v });

  return (
    <VStack gap={6}>
      <VStack gap={1}><Heading level={1}>Контент и контакты</Heading><Text type="supporting">Всё на этой странице сразу меняет публичный сайт.</Text></VStack>
      {save.isError && <Banner status="error" title={errorText(save.error)} />}
      {save.isSuccess && <Banner status="success" title="Сохранено" isDismissable />}
      <Card padding={4}><VStack gap={4}><Heading level={2}>Студия</Heading>
        <FormLayout direction="horizontal-labels">
          <TextInput label="Название" value={f.name} onChange={u('name')} />
          <TextInput label="Телефон" type="tel" isOptional value={f.phone} onChange={u('phone')} placeholder="+7 900 123-45-67" />
          <TextInput label="Почта" type="email" isOptional value={f.email} onChange={u('email')} />
          <TextInput label="Адрес" isOptional value={f.address} onChange={u('address')} />
          <TextInput label="Ссылка на карту" type="url" isOptional value={f.map_url} onChange={u('map_url')} />
          <TextInput label="Мессенджер" type="url" isOptional value={f.messenger_url} onChange={u('messenger_url')} />
          <TextInput label="Часовой пояс (IANA)" value={f.timezone} onChange={u('timezone')} description="Например Europe/Moscow" />
          <TextInput label="Политика данных (URL)" type="url" isOptional value={f.policy_url} onChange={u('policy_url')} />
        </FormLayout></VStack></Card>
      <Card padding={4}><VStack gap={4}><Heading level={2}>Первый экран</Heading>
        <FormLayout direction="horizontal-labels">
          <TextInput label="Надзаголовок" isOptional value={f.eyebrow} onChange={u('eyebrow')} />
          <TextInput label="Заголовок" value={f.title} onChange={u('title')} />
          <TextArea label="Пояснение" isOptional value={f.lead} onChange={u('lead')} rows={3} />
          <TextInput label="Фоновое слово" isOptional value={f.backdrop_word} onChange={u('backdrop_word')} placeholder="DETAIL" />
          <TextInput label="Фото машины (URL)" type="url" isOptional value={f.image_url} onChange={u('image_url')} description="Пусто — показывается векторная анимация" />
          <TextInput label="Описание фото" isOptional value={f.image_alt} onChange={u('image_alt')} />
        </FormLayout></VStack></Card>
      <Card padding={4}><VStack gap={4}><Heading level={2}>Как проходит работа</Heading>
        {f.steps.map((s, i) => (
          <HStack key={i} gap={2} vAlign="end" wrap="wrap">
            <TextInput label={`Этап ${i + 1}`} value={s.title} onChange={(v) => setF({ ...f, steps: f.steps.map((x, n) => n === i ? { ...x, title: v } : x) })} width={260} />
            <TextInput label="Описание" value={s.text} onChange={(v) => setF({ ...f, steps: f.steps.map((x, n) => n === i ? { ...x, text: v } : x) })} width={420} />
            <Button label="Удалить этап" isIconOnly variant="ghost" icon={<Trash size={16} />} onClick={() => setF({ ...f, steps: f.steps.filter((_, n) => n !== i) })} />
          </HStack>
        ))}
        <HStack><Button label="Добавить этап" variant="ghost" icon={<Plus size={16} />} onClick={() => setF({ ...f, steps: [...f.steps, { title: '', text: '' }] })} /></HStack>
      </VStack></Card>
      <Card padding={4}><VStack gap={4}><Heading level={2}>Правила записи</Heading>
        <HStack gap={3} wrap="wrap">
          <NumberInput label="Шаг сетки, мин" value={f.slot_step_min} isIntegerOnly min={5} max={240} onChange={(v) => setF({ ...f, slot_step_min: v })} width={200} />
          <NumberInput label="Не раньше чем через, мин" value={f.min_lead_min} isIntegerOnly min={0} max={10080} onChange={(v) => setF({ ...f, min_lead_min: v })} width={220} />
          <NumberInput label="Горизонт, дней" value={f.horizon_days} isIntegerOnly min={1} max={365} onChange={(v) => setF({ ...f, horizon_days: v })} width={200} />
          <NumberInput label="Онлайн-отмена за, ч" value={f.client_cancel_min_hours} isIntegerOnly min={0} max={168} onChange={(v) => setF({ ...f, client_cancel_min_hours: v })} width={200} />
        </HStack>
      </VStack></Card>
      <HStack hAlign="end" vAlign="center" gap={3}>
        {save.isSuccess && <Text type="supporting" role="status">Сохранено — сайт обновлён</Text>}
        {save.isError && <Text type="supporting" role="alert">{errorText(save.error)}</Text>}
        <Button label="Сохранить всё" variant="primary" isDisabled={!f.name.trim()} isLoading={save.isPending} onClick={() => save.mutate()} /></HStack>
    </VStack>
  );
}
