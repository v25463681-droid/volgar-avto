import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { Card } from '@astryxdesign/core/Card';
import { TextInput } from '@astryxdesign/core/TextInput';
import { List, ListItem } from '@astryxdesign/core/List';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { ArrowUp, ArrowDown, Trash, UploadSimple, ArrowsClockwise } from '@phosphor-icons/react';
import { storageUrl } from '../lib/api';
import { ownerApi, removeImage, uploadImage, type GalleryItem } from './ownerApi';
import { errorText, useBundle } from './shared';

/** Hidden native file input triggered by an Astryx Button (keeps the Button's semantics). */
function FilePick({ label, onFile, icon, isLoading }: { label: string; onFile: (f: File) => void; icon: React.ReactNode; isLoading?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  return <>
    <input ref={ref} type="file" accept="image/jpeg,image/png,image/webp,image/avif" hidden aria-hidden="true" tabIndex={-1}
      onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ''; }} />
    <Button label={label} icon={icon} isLoading={isLoading} onClick={() => ref.current?.click()} />
  </>;
}

export function GalleryPage({ studioId }: { studioId: string }) {
  const bundle = useBundle(studioId);
  const qc = useQueryClient();
  const [caption, setCaption] = useState('');
  const [error, setError] = useState<string | null>(null);
  const done = () => { qc.invalidateQueries({ queryKey: ['owner-bundle'] }); qc.invalidateQueries({ queryKey: ['studio'] }); };
  const add = useMutation({
    mutationFn: async (file: File) => { const path = await uploadImage(studioId, file); return ownerApi.galleryAdd(studioId, path, caption.trim(), ''); },
    onSuccess: () => { setCaption(''); setError(null); done(); }, onError: (e) => setError(errorText(e)),
  });
  const reorder = useMutation({ mutationFn: (ids: string[]) => ownerApi.galleryReorder(studioId, ids), onSuccess: done, onError: (e) => setError(errorText(e)) });

  if (bundle.isPending) return <Text>Загрузка…</Text>;
  if (bundle.isError) return <Banner status="error" title={errorText(bundle.error)} />;
  const items = bundle.data.gallery;
  const move = (i: number, dir: -1 | 1) => {
    const ids = items.map((g) => g.id);
    [ids[i], ids[i + dir]] = [ids[i + dir], ids[i]];
    reorder.mutate(ids);
  };

  return (
    <VStack gap={6}>
      <VStack gap={1}><Heading level={1}>Галерея работ</Heading>
        <Text type="supporting">Каждое действие меняет только один снимок. Замена фото сохраняет подпись и место в ленте. Пустая галерея на сайте скрыта.</Text></VStack>
      {error && <Banner status="error" title={error} isDismissable onDismiss={() => setError(null)} />}
      <Card padding={4}>
        <HStack gap={3} vAlign="end" wrap="wrap">
          <TextInput label="Подпись к новому фото" isOptional value={caption} onChange={setCaption} width={320} />
          <FilePick label="Загрузить фото" icon={<UploadSimple size={18} />} isLoading={add.isPending} onFile={(f) => add.mutate(f)} />
          <Text type="supporting">JPEG, PNG, WebP или AVIF до 8 МБ. Публикуйте только свои снимки.</Text>
        </HStack>
      </Card>
      {items.length === 0 ? <EmptyState title="Фото пока нет" description="Загрузите первые работы — блок появится на сайте." /> : (
        <List hasDividers edge="flush">
          {items.map((g, i) => <GalleryRow key={g.id} item={g} index={i} last={i === items.length - 1} onMove={move} onError={setError} onDone={done} />)}
        </List>
      )}
    </VStack>
  );
}

function GalleryRow({ item, index, last, onMove, onError, onDone }: {
  item: GalleryItem; index: number; last: boolean; onMove: (i: number, d: -1 | 1) => void; onError: (s: string) => void; onDone: () => void;
}) {
  const [caption, setCaption] = useState(item.caption ?? '');
  const [alt, setAlt] = useState(item.alt ?? '');
  const [confirm, setConfirm] = useState(false);
  useEffect(() => { setCaption(item.caption ?? ''); setAlt(item.alt ?? ''); }, [item.caption, item.alt]);
  const update = useMutation({ mutationFn: () => ownerApi.galleryUpdate(item.id, caption.trim(), alt.trim()), onSuccess: onDone, onError: (e) => onError(errorText(e)) });
  const replace = useMutation({
    mutationFn: async (file: File) => {
      const path = await uploadImage(item.studio_id, file);
      const r = await ownerApi.galleryReplace(item.id, path);
      await removeImage(r.old_path); // old object only after the row points to the new one
    },
    onSuccess: onDone, onError: (e) => onError(errorText(e)),
  });
  const del = useMutation({
    mutationFn: async () => { const r = await ownerApi.galleryDelete(item.id); await removeImage(r.old_path); },
    onSuccess: onDone, onError: (e) => onError(errorText(e)),
  });
  const dirty = caption !== (item.caption ?? '') || alt !== (item.alt ?? '');

  return (
    <ListItem align="start" itemKey={item.id}
      startContent={<img className="admin-thumb" src={storageUrl(item.image_path, item.version)} alt={item.alt || item.caption || `Фото ${index + 1}`} />}
      label={
        <VStack gap={2}>
          <HStack gap={2} wrap="wrap" vAlign="end">
            <TextInput label="Подпись" value={caption} onChange={setCaption} width={260} size="sm" />
            <TextInput label="Альт-текст" isOptional value={alt} onChange={setAlt} width={260} size="sm" />
            <Button label="Сохранить" size="sm" isDisabled={!dirty} isLoading={update.isPending} onClick={() => update.mutate()} />
          </HStack>
          {confirm ? (
            <Banner status="warning" title="Удалить это фото?" description="Остальные снимки не изменятся."
              endContent={<HStack gap={2}><Button label="Нет" size="sm" variant="ghost" onClick={() => setConfirm(false)} /><Button label="Удалить" size="sm" variant="destructive" isLoading={del.isPending} onClick={() => del.mutate()} /></HStack>} />
          ) : (
            <HStack gap={2} wrap="wrap">
              <Button label="Выше" size="sm" isIconOnly icon={<ArrowUp size={16} />} isDisabled={index === 0} onClick={() => onMove(index, -1)} />
              <Button label="Ниже" size="sm" isIconOnly icon={<ArrowDown size={16} />} isDisabled={last} onClick={() => onMove(index, 1)} />
              <FilePick label="Заменить фото" icon={<ArrowsClockwise size={16} />} isLoading={replace.isPending} onFile={(f) => replace.mutate(f)} />
              <Button label="Удалить" size="sm" variant="ghost" icon={<Trash size={16} />} onClick={() => setConfirm(true)} />
            </HStack>
          )}
        </VStack>
      } />
  );
}
