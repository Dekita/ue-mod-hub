/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/nexus/account.ts
* 
* Tracks the Nexus API key, account info and rate-limit state without letting the key leave the
* module.
* 
* API key, account and rate-limit state. The key itself never leaves this module except into requests.
* 
*/
import { AppError } from '@shared/errors';
import type { NexusAccount, NexusRateLimits, NexusState } from '@shared/types';
import type { EventBus, Logger, SecretsService } from '../core';
import type { NexusClient } from './client';
import { mapAccount } from './map';

type Validation = 'idle' | 'pending' | 'done';

export interface AccountDeps {
    secrets: () => SecretsService;
    events: () => EventBus;
    logger: Logger;
    client: NexusClient;
    /** Called when the key is set or cleared, so per-user caches can be dropped. */
    onKeyChanged: () => void;
    now?: () => number;
}

const RATE_LIMIT_EMIT_DELAY_MS = 500;
const VALIDATION_RETRY_MIN_MS = 15_000;
const VALIDATION_RETRY_MAX_MS = 5 * 60_000;

/** Wait before validating again after `failures` failed tries in a row: 15 s, doubling, at most 5 min. */
export function validationRetryDelay(failures: number): number {
    return Math.min(VALIDATION_RETRY_MAX_MS, VALIDATION_RETRY_MIN_MS * 2 ** Math.max(0, failures - 1));
}

function sameLimits(a: NexusRateLimits | null, b: NexusRateLimits | null): boolean {
    return JSON.stringify(a) === JSON.stringify(b);
}

export class NexusAccountState {
    private account: NexusAccount | null = null;
    private rateLimits: NexusRateLimits | null = null;
    private validation: Validation = 'idle';
    /** Incremented on every change of key, so of two changes under way the earlier one gives up. */
    private generation = 0;
    /** Counts background validations, so one that ends late can tell whether `pending` is still its own. */
    private attempt = 0;
    private emitTimer: NodeJS.Timeout | null = null;
    private retryAt = 0;
    /** Validations in a row that failed without the key being rejected. */
    private failures = 0;
    private readonly now: () => number;

    constructor(private readonly deps: AccountDeps) {
        this.now = deps.now ?? Date.now;
    }

    private key(): string | null {
        const key = this.deps.secrets().getNexusKey();
        return key && key.length > 0 ? key : null;
    }

    snapshot(): NexusState {
        return {
            hasKey: this.key() !== null,
            account: this.account ? { ...this.account } : null,
            rateLimits: this.rateLimits ? { ...this.rateLimits } : null,
        };
    }

    /** Current state; the first call starts a background validation of a stored key. */
    state(): NexusState {
        this.ensureValidated();
        return this.snapshot();
    }

    /** The stored key, or null: for requests that work without one but return more with it. */
    optionalKey(): string | null {
        return this.key();
    }

    requireKey(): string {
        const key = this.key();
        if (!key) throw new AppError('NEXUS_NO_KEY', 'Add your Nexus Mods API key in Settings first.');
        this.ensureValidated();
        return key;
    }

    async setKey(rawKey: string): Promise<NexusState> {
        const key = rawKey.trim();
        if (!key) throw new AppError('INVALID_ARGS', 'The API key is empty.');
        const generation = ++this.generation;
        const user = await this.deps.client.validate(key);
        if (generation !== this.generation) throw new AppError('BUSY', 'The API key was changed meanwhile.');
        // Throws when the key could not be saved: nothing below happens, the key from before stays in use.
        this.deps.secrets().setNexusKey(key);
        this.account = mapAccount(user);
        this.validation = 'done';
        this.deps.onKeyChanged();
        this.deps.logger.info(`nexus key set for user ${this.account.userId}`);
        this.emitNow();
        return this.snapshot();
    }

    clearKey(): NexusState {
        // Throws when the key could not be removed from disk: the user is still signed in then, and told so.
        this.deps.secrets().setNexusKey(null);
        this.generation++;
        this.account = null;
        this.rateLimits = null;
        this.validation = 'idle';
        this.failures = 0;
        this.retryAt = 0;
        this.deps.onKeyChanged();
        this.emitNow();
        return this.snapshot();
    }

    updateRateLimits(limits: NexusRateLimits): void {
        if (sameLimits(this.rateLimits, limits)) return;
        this.rateLimits = limits;
        if (this.emitTimer) return;
        this.emitTimer = setTimeout(() => {
            this.emitTimer = null;
            this.deps.events().emit('nexus.changed', this.snapshot());
        }, RATE_LIMIT_EMIT_DELAY_MS);
        this.emitTimer.unref();
    }

    private emitNow(): void {
        if (this.emitTimer) {
            clearTimeout(this.emitTimer);
            this.emitTimer = null;
        }
        this.deps.events().emit('nexus.changed', this.snapshot());
    }

    private ensureValidated(): void {
        if (this.validation !== 'idle' || this.now() < this.retryAt) return;
        const key = this.key();
        if (!key) return;
        this.validation = 'pending';
        const attempt = ++this.attempt;
        // The result counts for as long as the key it was asked about is the stored one: a change of
        // key that was tried meanwhile and failed (a mistyped key) leaves this one in place, and its
        // account still wants showing. With another key stored, the result is dropped, but `pending`
        // is not left behind, or nothing would validate a stored key again this session.
        const superseded = (): boolean => {
            if (this.key() === key) return false;
            if (this.validation === 'pending' && attempt === this.attempt) this.validation = 'idle';
            return true;
        };
        let validating: Promise<NexusAccount>;
        try {
            validating = this.deps.client.validate(key).then((user) => mapAccount(user));
        } catch (error) {
            // thrown instead of rejected: ends in the same place
            validating = Promise.reject(error);
        }
        validating
            .then(
                (account) => {
                    if (superseded()) return;
                    this.validation = 'done';
                    this.failures = 0;
                    this.account = account;
                    this.emitNow();
                },
                (error: unknown) => {
                    if (superseded()) return;
                    const appError = AppError.from(error);
                    // Only a key Nexus rejected is settled. Anything else (no network, a 429 or 5xx at
                    // start-up) says nothing about the account: retry on a later call, backing off, so a
                    // Premium user is not treated as free for the rest of the session.
                    // A rejected key stays stored (the user sees account: null and can replace it).
                    const rejected = appError.code === 'NEXUS_KEY_INVALID';
                    this.validation = rejected ? 'done' : 'idle';
                    this.failures = rejected ? 0 : this.failures + 1;
                    this.retryAt = this.now() + validationRetryDelay(this.failures);
                    this.deps.logger.warn(`nexus key validation failed: ${appError.code}`);
                },
            )
            .catch((error: unknown) => this.deps.logger.error('could not finish validating the nexus key', error));
    }
}
