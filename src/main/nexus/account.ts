/** API key, account and rate-limit state. The key itself never leaves this module except into requests. */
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
}

const RATE_LIMIT_EMIT_DELAY_MS = 500;
const VALIDATION_RETRY_MS = 5 * 60_000;

function sameLimits(a: NexusRateLimits | null, b: NexusRateLimits | null): boolean {
    return JSON.stringify(a) === JSON.stringify(b);
}

export class NexusAccountState {
    private account: NexusAccount | null = null;
    private rateLimits: NexusRateLimits | null = null;
    private validation: Validation = 'idle';
    /** Incremented on every key change so late validations of an old key are ignored. */
    private generation = 0;
    private emitTimer: NodeJS.Timeout | null = null;
    private retryAt = 0;

    constructor(private readonly deps: AccountDeps) {}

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
        this.deps.secrets().setNexusKey(key);
        this.account = mapAccount(user);
        this.validation = 'done';
        this.deps.onKeyChanged();
        this.deps.logger.info(`nexus key set for user ${this.account.userId}`);
        this.emitNow();
        return this.snapshot();
    }

    clearKey(): NexusState {
        this.generation++;
        this.deps.secrets().setNexusKey(null);
        this.account = null;
        this.rateLimits = null;
        this.validation = 'idle';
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
        if (this.validation !== 'idle' || Date.now() < this.retryAt) return;
        const key = this.key();
        if (!key) return;
        this.validation = 'pending';
        const generation = this.generation;
        this.deps.client.validate(key).then(
            (user) => {
                if (generation !== this.generation) return;
                this.validation = 'done';
                this.account = mapAccount(user);
                this.emitNow();
            },
            (error: unknown) => {
                if (generation !== this.generation) return;
                const appError = AppError.from(error);
                // Network trouble: retry on a later call, at most every few minutes.
                // A rejected key stays stored (the user sees account: null and can replace it).
                this.validation = appError.code === 'NETWORK' ? 'idle' : 'done';
                this.retryAt = Date.now() + VALIDATION_RETRY_MS;
                this.deps.logger.warn(`nexus key validation failed: ${appError.code}`);
            },
        );
    }
}
