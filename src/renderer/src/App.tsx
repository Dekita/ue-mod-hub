import { useEffect, useState } from 'react';
import type { AppInfo } from '@shared/types';
import { call } from './lib/api';

/** Placeholder shell; replaced by the real application UI. */
export function App() {
    const [info, setInfo] = useState<AppInfo | null>(null);
    useEffect(() => {
        let alive = true;
        void call('app.getInfo').then((value) => {
            if (alive) setInfo(value);
        });
        return () => {
            alive = false;
        };
    }, []);
    return (
        <main className="flex h-screen items-center justify-center bg-neutral-950 text-neutral-100">
            <p>{info ? `${info.name} ${info.version}` : 'Loading…'}</p>
        </main>
    );
}
