import { useState, type FormEvent } from 'react';
import { Card } from '@astryxdesign/core/Card';
import { VStack } from '@astryxdesign/core/VStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { supabase, authLinkError } from '../lib/api';
import { siteHref } from '../lib/base';

/** Where the reset e-mail sends the owner back to (must be in Supabase → Auth → Redirect URLs). */
export const resetRedirectUrl = () => `${location.origin}${siteHref('admin?reset=1')}`;

const isNetwork = (m: string) => /fetch|network/i.test(m);
const isRateLimit = (e: { status?: number; code?: string; message: string }) =>
  e.status === 429 || /rate.?limit|security purposes|seconds/i.test(`${e.code ?? ''} ${e.message}`);

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <VStack padding={6} hAlign="center" vAlign="center" minHeight="100vh">
      <Card width={420} maxWidth="100%" elevation="low">{children}</Card>
    </VStack>
  );
}

export function Login() {
  const [mode, setMode] = useState<'login' | 'forgot' | 'sent'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(
    authLinkError ? 'Ссылка для восстановления устарела или уже использована. Запросите новую.' : null);
  const [busy, setBusy] = useState(false);

  const signIn = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!email.trim() || !password) { setError('Введите почту и пароль.'); return; }
    setBusy(true);
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (error) setError(isNetwork(error.message) ? 'Нет связи с сервером.' : 'Неверная почта или пароль.');
  };

  const requestReset = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) { setError('Введите почту, на которую зарегистрирован кабинет.'); return; }
    setBusy(true);
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: resetRedirectUrl() });
    setBusy(false);
    if (!error) { setMode('sent'); return; }
    if (isNetwork(error.message)) setError('Нет связи с сервером.');
    else if (isRateLimit(error)) setError('Письмо уже отправлялось недавно. Подождите немного и попробуйте снова.');
    else setError('Не удалось отправить письмо. Попробуйте позже.');
  };

  if (mode === 'sent') {
    return (
      <Frame>
        <VStack gap={4}>
          <Heading level={1}>Проверьте почту</Heading>
          <Text>
            Если {email.trim()} — адрес кабинета, на него придёт письмо со ссылкой для нового пароля.
            Ссылка действует 1 час и срабатывает один раз. Письма нет — загляните в «Спам».
          </Text>
          <Button label="Вернуться ко входу" variant="primary" width="100%" onClick={() => { setMode('login'); setPassword(''); }} />
        </VStack>
      </Frame>
    );
  }

  const forgot = mode === 'forgot';
  return (
    <Frame>
      <form onSubmit={forgot ? requestReset : signIn} noValidate>
        <VStack gap={4}>
          <VStack gap={1}>
            <Heading level={1}>{forgot ? 'Восстановление пароля' : 'Вход для студии'}</Heading>
            <Text type="supporting">
              {forgot
                ? 'Укажите почту кабинета — пришлём на неё ссылку для нового пароля.'
                : 'Только для владельца и сотрудников. Клиентам вход не нужен.'}
            </Text>
          </VStack>
          {error && <Banner status="error" title={error} />}
          <TextInput label="Почта" type="email" autoComplete="username" value={email} onChange={setEmail} width="100%" />
          {!forgot && (
            <TextInput label="Пароль" type="password" autoComplete="current-password" value={password} onChange={setPassword} width="100%" />
          )}
          <Button label={forgot ? 'Отправить ссылку' : 'Войти'} type="submit" variant="primary" isLoading={busy} width="100%" />
          {forgot
            ? <Button label="Я вспомнил пароль" variant="ghost" onClick={() => { setMode('login'); setError(null); }} />
            : <Button label="Забыли пароль?" variant="ghost" onClick={() => { setMode('forgot'); setError(null); }} />}
          <Button label="На сайт" variant="ghost" href={siteHref()} />
        </VStack>
      </form>
    </Frame>
  );
}

/** Shown after the owner opens the link from the reset e-mail (they are signed in by it). */
export function SetNewPassword({ email, onDone }: { email: string; onDone: () => void }) {
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.length < 8) { setError('Пароль — не короче 8 символов.'); return; }
    if (password !== repeat) { setError('Пароли не совпадают.'); return; }
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (!error) { onDone(); return; }
    if (isNetwork(error.message)) setError('Нет связи с сервером.');
    else if (/same_password|different from the old/i.test(`${error.code ?? ''} ${error.message}`)) setError('Новый пароль совпадает со старым. Придумайте другой.');
    else if (/weak|at least/i.test(`${error.code ?? ''} ${error.message}`)) setError('Пароль слишком простой. Сделайте его длиннее.');
    else setError('Не удалось сохранить пароль. Запросите новую ссылку и попробуйте снова.');
  };

  return (
    <Frame>
      <form onSubmit={save} noValidate>
        <VStack gap={4}>
          <VStack gap={1}>
            <Heading level={1}>Новый пароль</Heading>
            <Text type="supporting">Для {email}. После сохранения вы сразу попадёте в кабинет.</Text>
          </VStack>
          {error && <Banner status="error" title={error} />}
          <TextInput label="Новый пароль" description="Не короче 8 символов" type="password" autoComplete="new-password" value={password} onChange={setPassword} width="100%" />
          <TextInput label="Повторите пароль" type="password" autoComplete="new-password" value={repeat} onChange={setRepeat} width="100%" />
          <Button label="Сохранить пароль" type="submit" variant="primary" isLoading={busy} width="100%" />
        </VStack>
      </form>
    </Frame>
  );
}
