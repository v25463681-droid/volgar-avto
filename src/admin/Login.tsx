import { useState, type FormEvent } from 'react';
import { Card } from '@astryxdesign/core/Card';
import { VStack } from '@astryxdesign/core/VStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { supabase } from '../lib/api';
import { siteHref } from '../lib/base';

export function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!email.trim() || !password) { setError('Введите почту и пароль.'); return; }
    setBusy(true);
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (error) setError(/fetch/i.test(error.message) ? 'Нет связи с сервером.' : 'Неверная почта или пароль.');
  };

  return (
    <VStack padding={6} hAlign="center" vAlign="center" minHeight="100vh">
      <Card width={420} maxWidth="100%" elevation="low">
        <form onSubmit={submit} noValidate>
          <VStack gap={4}>
            <VStack gap={1}>
              <Heading level={1}>Вход для студии</Heading>
              <Text type="supporting">Только для владельца и сотрудников. Клиентам вход не нужен.</Text>
            </VStack>
            {error && <Banner status="error" title={error} />}
            <TextInput label="Почта" type="email" autoComplete="username" value={email} onChange={setEmail} width="100%" />
            <TextInput label="Пароль" type="password" autoComplete="current-password" value={password} onChange={setPassword} width="100%" />
            <Button label="Войти" type="submit" variant="primary" isLoading={busy} width="100%" />
            <Button label="На сайт" variant="ghost" href={siteHref()} />
          </VStack>
        </form>
      </Card>
    </VStack>
  );
}
