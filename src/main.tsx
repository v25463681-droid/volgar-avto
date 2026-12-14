import { StrictMode, lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@fontsource-variable/oswald/wght.css';
import '@fontsource-variable/manrope/wght.css';
import './styles/tokens.css';
import './styles/site.css';
import Home from './pages/Home';
import Book from './pages/Book';
import Manage from './pages/Manage';
import { configError } from './lib/config';
import { basename } from './lib/base';

// The owner cabinet (and the Astryx UI system it uses) loads only on /admin.
const Admin = lazy(() => import('./admin/AdminApp'));

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
});

const router = createBrowserRouter([
  { path: '/', element: <Home /> },
  { path: '/book', element: <Book /> },
  { path: '/booking/:id', element: <Manage /> },
  { path: '/admin/*', element: <Suspense fallback={null}><Admin /></Suspense> },
  { path: '*', element: <Home /> },
], { basename });

const root = createRoot(document.getElementById('root')!);
if (configError) {
  root.render(<p style={{ padding: 24, fontFamily: 'system-ui' }}>Ошибка конфигурации: проверьте {configError} в .env</p>);
} else {
  root.render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </StrictMode>,
  );
}
