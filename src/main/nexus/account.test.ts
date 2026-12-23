/*###################################
*
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/nexus/account.test.ts
*
* Tests for the Nexus account state: a background validation always ends in a final state.
*
*/
import { describe, expect, it } from 'vitest';
import { AppError } from '@shared/errors';
import { nullLogger } from '../base/logger';
import { NexusAccountState } from './account';
import type { NexusClient } from './client';
import type { RawUser } from './schemas';

const STORED = 'stored-key-0001';
const user = (name: string, premium = true): RawUser => ({ user_id: 42, name, is_premium: premium, is_supporter: false, profile_url: null }) as RawUser;
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** An account state over a client whose answers the test gives one by one. */
function setup(storedKey: string | null = STORED) {
    const calls: { key: string; resolve: (user: RawUser) => void; reject: (error: unknown) => void }[] = [];
    let key = storedKey;
    let now = 1_000_000;
    let throwNext: Error | null = null;
    let saveFails = false;
    const client = {
        validate(asked: string) {
            if (throwNext) {
                const error = throwNext;
                throwNext = null;
                throw error;
            }
            return new Promise<RawUser>((resolve, reject) => calls.push({ key: asked, resolve, reject }));
        },
    } as unknown as NexusClient;
    const emitted: unknown[] = [];
    const account = new NexusAccountState({
        secrets: () => ({
            getNexusKey: () => key,
            setNexusKey: (value) => {
                if (saveFails) throw new AppError('IO', 'Could not save the key');
                key = value;
            },
        }),
        events: () => ({ emit: (_event: string, payload: unknown) => void emitted.push(payload) }) as never,
        logger: nullLogger,
        client,
        onKeyChanged: () => undefined,
        now: () => now,
    });
    return {
        account,
        calls,
        emitted,
        later: (ms: number) => void (now += ms),
        throwOnNextValidate: (error: Error) => void (throwNext = error),
        failSaving: (fails: boolean) => void (saveFails = fails),
    };
}

describe('NexusAccountState when the key cannot be saved', () => {
    it('reports a sign-out or a new key that did not reach the disk, and stays as it was', async () => {
        const { account, calls, emitted, failSaving } = setup();
        account.state();
        calls[0]!.resolve(user('Tester'));
        await tick();
        const before = emitted.length;
        failSaving(true);
        expect(() => account.clearKey()).toThrow(/Could not save the key/);
        const change = account.setKey('another-key-0002');
        change.catch(() => undefined);
        calls[1]!.resolve(user('Other'));
        await expect(change).rejects.toMatchObject({ code: 'IO' });
        expect(account.snapshot()).toMatchObject({ hasKey: true, account: { name: 'Tester' } });
        expect(emitted).toHaveLength(before);
        failSaving(false);
        expect(account.clearKey()).toMatchObject({ hasKey: false, account: null });
    });
});

describe('NexusAccountState background validation', () => {
    it('shows the stored key\'s account even when a change of key was tried meanwhile and failed', async () => {
        const { account, calls } = setup();
        account.state();
        expect(calls.map((c) => c.key)).toEqual([STORED]);
        const change = account.setKey('mistyped-key');
        change.catch(() => undefined);
        calls[1]!.reject(new AppError('NEXUS_KEY_INVALID', 'Nexus rejected the key'));
        await expect(change).rejects.toMatchObject({ code: 'NEXUS_KEY_INVALID' });
        calls[0]!.resolve(user('Tester'));
        await tick();
        expect(account.state()).toMatchObject({ hasKey: true, account: { name: 'Tester', isPremium: true } });
        // settled: nothing validates again
        expect(calls).toHaveLength(2);
    });

    it('validates again after a failure that came in while a change of key was being tried', async () => {
        const { account, calls, later } = setup();
        account.state();
        const change = account.setKey('mistyped-key');
        change.catch(() => undefined);
        calls[0]!.reject(new AppError('NETWORK', 'offline'));
        calls[1]!.reject(new AppError('NEXUS_KEY_INVALID', 'Nexus rejected the key'));
        await tick();
        expect(account.state().account).toBeNull();
        later(60_000);
        account.state();
        expect(calls).toHaveLength(3);
        calls[2]!.resolve(user('Tester'));
        await tick();
        expect(account.state().account?.name).toBe('Tester');
    });

    it('drops the result for a key that was replaced, and the new key stays settled', async () => {
        const { account, calls } = setup();
        account.state();
        const change = account.setKey('another-key-0002');
        calls[1]!.resolve(user('Other', false));
        await change;
        calls[0]!.resolve(user('Tester'));
        await tick();
        expect(account.state().account).toMatchObject({ name: 'Other', isPremium: false });
        expect(calls).toHaveLength(2);
    });

    it('does not stay pending when the key was cleared before the answer came', async () => {
        const { account, calls } = setup();
        account.state();
        account.clearKey();
        calls[0]!.resolve(user('Tester'));
        await tick();
        expect(account.state()).toMatchObject({ hasKey: false, account: null });
        // a key set again later is validated like any other
        await Promise.all([account.setKey(STORED), tick().then(() => calls[1]!.resolve(user('Tester')))]);
        expect(account.state().account?.name).toBe('Tester');
    });

    it('tries again later when validating threw instead of answering', async () => {
        const { account, calls, later, throwOnNextValidate } = setup();
        throwOnNextValidate(new Error('could not build the request'));
        expect(() => account.state()).not.toThrow();
        await tick();
        expect(calls).toHaveLength(0);
        later(60_000);
        account.state();
        expect(calls).toHaveLength(1);
        calls[0]!.resolve(user('Tester'));
        await tick();
        expect(account.state().account?.name).toBe('Tester');
    });
});
