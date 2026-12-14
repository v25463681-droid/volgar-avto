import { useQuery } from '@tanstack/react-query';
import { fromZonedTime } from 'date-fns-tz';
import { Badge } from '@astryxdesign/core/Badge';
import { ApiError } from '../lib/api';
import { addDaysIso } from '../lib/format';
import { ownerApi, type OwnerBooking } from './ownerApi';

export const useBundle = (studioId: string) =>
  useQuery({ queryKey: ['owner-bundle', studioId], queryFn: () => ownerApi.bundle(studioId) });

/** UTC range covering one local calendar day of the studio. */
export function dayRange(day: string, tz: string) {
  return {
    from: fromZonedTime(`${day}T00:00:00`, tz).toISOString(),
    to: fromZonedTime(`${addDaysIso(day, 1)}T00:00:00`, tz).toISOString(),
  };
}
export const localToUtc = (day: string, hhmm: string, tz: string) => fromZonedTime(`${day}T${hhmm}:00`, tz).toISOString();

export const STATUS_LABEL: Record<OwnerBooking['status'], string> = {
  confirmed: 'Подтверждена', in_progress: 'В работе', completed: 'Завершена', cancelled: 'Отменена', no_show: 'Не приехал',
};
const STATUS_VARIANT = { confirmed: 'info', in_progress: 'warning', completed: 'success', cancelled: 'neutral', no_show: 'error' } as const;
export const StatusBadge = ({ status }: { status: OwnerBooking['status'] }) => <Badge label={STATUS_LABEL[status]} variant={STATUS_VARIANT[status]} />;

export function errorText(e: unknown): string {
  if (!(e instanceof ApiError)) return e instanceof Error ? e.message : 'Неизвестная ошибка';
  switch (e.code) {
    case 'SLOT_TAKEN': return 'Это время на выбранном боксе уже занято. Обновите список и выберите другое.';
    case 'SLOT_UNAVAILABLE': return 'Время вне графика или не совпадает с сеткой. Выберите слот из списка или отметьте «вне графика».';
    case 'VALIDATION': return `Проверьте поля: ${e.detail ?? e.message}`;
    case 'FORBIDDEN': return 'Нет прав на эту студию.';
    case 'UNAUTHENTICATED': return 'Сессия истекла — войдите снова.';
    case 'INVALID_STATE': return 'Эту запись нельзя перенести в текущем статусе.';
    case 'NETWORK': return 'Нет связи с сервером. Изменения не сохранены.';
    default: return e.message;
  }
}

export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
