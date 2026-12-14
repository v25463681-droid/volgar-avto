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
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { List, ListItem } from '@astryxdesign/core/List';
import { Plus, Trash } from '@phosphor-icons/react';
import { dayParts } from '../lib/format';
import { ownerApi, type Bundle } from './ownerApi';
import { DATE_RE, TIME_RE, errorText, useBundle } from './shared';

const DAYS = ['Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота', 'Воскресенье'];
type Iv = { starts: string; ends: string };

function validIntervals(list: Iv[]) {
  const sorted = [...list].sort((a, b) => a.starts.localeCompare(b.starts));
  return sorted.every((iv, i) => TIME_RE.test(iv.starts) && TIME_RE.test(iv.ends) && iv.starts < iv.ends && (i === 0 || sorted[i - 1].ends <= iv.starts));
}

export function HoursPage({ studioId }: { studioId: string }) {
  const bundle = useBundle(studioId);
  if (bundle.isPending) return <Text>Загрузка…</Text>;
  if (bundle.isError) return <Banner status="error" title={errorText(bundle.error)} />;
  return (
    <VStack gap={6}>
      <VStack gap={1}>
        <Heading level={1}>График</Heading>
        <Text type="supporting">Время местное для студии ({bundle.data.studio.timezone}). Изменение графика не трогает уже созданные записи.</Text>
      </VStack>
      <Weekly bundle={bundle.data} />
      <Exceptions bundle={bundle.data} />
    </VStack>
  );
}

function Weekly({ bundle }: { bundle: Bundle }) {
  const qc = useQueryClient();
  const [week, setWeek] = useState<Iv[][]>([]);
  useEffect(() => {
    setWeek(DAYS.map((_, i) => bundle.hours.filter((h) => h.weekday === i + 1).map((h) => ({ starts: h.starts, ends: h.ends }))));
  }, [bundle.hours]);
  const save = useMutation({
    mutationFn: () => ownerApi.saveHours(bundle.studio.id, week.flatMap((ivs, i) => ivs.map((iv) => ({ weekday: i + 1, ...iv })))),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['owner-bundle'] }); qc.invalidateQueries({ queryKey: ['studio'] }); },
  });
  const ok = week.every(validIntervals);
  const set = (i: number, ivs: Iv[]) => setWeek(week.map((w, j) => (j === i ? ivs : w)));

  return (
    <Card padding={4}>
      <VStack gap={4}>
        <Heading level={2}>Неделя</Heading>
        {save.isError && <Banner status="error" title={errorText(save.error)} />}
        {save.isSuccess && <Banner status="success" title="График сохранён" />}
        <List hasDividers edge="flush">
          {week.map((ivs, i) => (
            <ListItem key={i} align="start" label={DAYS[i]} description={ivs.length ? `${ivs.length} интервал(а); промежутки — перерывы` : 'Выходной'}
              endContent={
                <VStack gap={2}>
                  {ivs.map((iv, k) => (
                    <HStack key={k} gap={2} vAlign="end">
                      <TextInput label={`${DAYS[i]}: начало`} isLabelHidden size="sm" width={90} value={iv.starts} placeholder="09:00"
                        status={TIME_RE.test(iv.starts) ? undefined : { type: 'error' }} onChange={(v) => set(i, ivs.map((x, n) => (n === k ? { ...x, starts: v } : x)))} />
                      <Text>–</Text>
                      <TextInput label={`${DAYS[i]}: конец`} isLabelHidden size="sm" width={90} value={iv.ends} placeholder="20:00"
                        status={TIME_RE.test(iv.ends) ? undefined : { type: 'error' }} onChange={(v) => set(i, ivs.map((x, n) => (n === k ? { ...x, ends: v } : x)))} />
                      <Button label="Удалить интервал" isIconOnly size="sm" variant="ghost" icon={<Trash size={16} />} onClick={() => set(i, ivs.filter((_, n) => n !== k))} />
                    </HStack>
                  ))}
                  <Button label="Интервал" size="sm" variant="ghost" icon={<Plus size={16} />}
                    onClick={() => set(i, [...ivs, { starts: ivs.at(-1)?.ends ?? '09:00', ends: '20:00' }])} />
                </VStack>
              } />
          ))}
        </List>
        {!ok && <Text type="supporting">Проверьте интервалы: формат ЧЧ:ММ, начало раньше конца, без пересечений.</Text>}
        <HStack hAlign="end"><Button label="Сохранить график" variant="primary" isDisabled={!ok} isLoading={save.isPending} onClick={() => save.mutate()} /></HStack>
      </VStack>
    </Card>
  );
}

function Exceptions({ bundle }: { bundle: Bundle }) {
  const qc = useQueryClient();
  const [day, setDay] = useState('');
  const [closed, setClosed] = useState(true);
  const [iv, setIv] = useState<Iv>({ starts: '10:00', ends: '16:00' });
  const [note, setNote] = useState('');
  const save = useMutation({
    mutationFn: (a: { day: string; closed: boolean; intervals: Iv[] | null; note: string }) => ownerApi.saveException(bundle.studio.id, a.day, a.closed, a.intervals, a.note),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['owner-bundle'] }); setDay(''); setNote(''); },
  });
  const ok = DATE_RE.test(day) && (closed || validIntervals([iv]));
  const byDay = Object.entries(bundle.exceptions.reduce<Record<string, Bundle['exceptions']>>((acc, e) => { (acc[e.day] ??= []).push(e); return acc; }, {}));

  return (
    <Card padding={4}>
      <VStack gap={4}>
        <VStack gap={1}><Heading level={2}>Особые дни</Heading><Text type="supporting">Праздники, сокращённые дни. Особый день полностью заменяет недельный график на эту дату.</Text></VStack>
        {save.isError && <Banner status="error" title={errorText(save.error)} />}
        {byDay.length > 0 && (
          <List hasDividers edge="flush">
            {byDay.map(([d, rows]) => (
              <ListItem key={d} label={dayParts(d).long}
                description={(rows[0].is_closed ? 'Выходной' : rows.map((r) => `${r.starts}–${r.ends}`).join(', ')) + (rows[0].note ? ` · ${rows[0].note}` : '')}
                endContent={<Button label="Убрать" size="sm" variant="ghost" onClick={() => save.mutate({ day: d, closed: false, intervals: null, note: '' })} />} />
            ))}
          </List>
        )}
        <HStack gap={3} vAlign="end" wrap="wrap">
          <TextInput label="Дата" placeholder="2026-12-31" value={day} onChange={setDay} width={160}
            status={day && !DATE_RE.test(day) ? { type: 'error', message: 'ГГГГ-ММ-ДД' } : undefined} />
          <CheckboxInput label="Выходной" value={closed} onChange={setClosed} />
          {!closed && <>
            <TextInput label="С" value={iv.starts} onChange={(v) => setIv({ ...iv, starts: v })} width={90} />
            <TextInput label="До" value={iv.ends} onChange={(v) => setIv({ ...iv, ends: v })} width={90} />
          </>}
          <TextInput label="Заметка" isOptional value={note} onChange={setNote} width={220} />
          <Button label="Добавить" variant="primary" isDisabled={!ok} isLoading={save.isPending}
            onClick={() => save.mutate({ day, closed, intervals: closed ? null : [iv], note })} />
        </HStack>
      </VStack>
    </Card>
  );
}
