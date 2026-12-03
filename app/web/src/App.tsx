import { useEffect } from 'react';

import { hydrateProjects } from '@/lib/project';
import { SessionProvider } from '@/state/session';
import { V2App } from '@/v2/V2App';

export default function App() {
  /* Список проектов читаем один раз при старте: экран «Проекты» открывается мгновенно. */
  useEffect(() => {
    void hydrateProjects();
  }, []);

  return (
    <SessionProvider>
      <V2App />
    </SessionProvider>
  );
}
