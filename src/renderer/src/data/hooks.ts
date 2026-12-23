/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/data/hooks.ts
* 
* Typed react-query wrappers around `call()` that run IPC commands as queries and mutations.
* 
*   const games = useCommandQuery('games.list');
*   const mods = useCommandQuery('mods.list', gameId ? { gameId } : skipToken);
*   const uninstall = useCommandMutation('mods.uninstall', { successToast: t('…') });
*   uninstall.mutate({ gameId, modKey });
* 
* Errors from mutations are shown as toasts with main's message unless `errorToast: false`.
* Cache invalidation for pushed data is handled centrally by <EventBridge />.
* 
*/
import { skipToken, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { QueryKey, SkipToken, UseMutationResult, UseQueryOptions, UseQueryResult } from '@tanstack/react-query';
import type { CommandArgs, CommandName, CommandResult } from '@shared/contract';
import { call, errorMessage, isApiError } from '@/lib/api';
import { toast } from '@/components/ui/Toast';
import { EVENT_BACKED, STALE_TIMES, queryKeys } from './keys';

export { skipToken };

/** Calls a command with an args value that may be undefined for void commands. */
export function invokeCommand<K extends CommandName>(command: K, args: CommandArgs<K>): Promise<CommandResult<K>> {
    const invoke = call as (command: K, ...rest: unknown[]) => Promise<CommandResult<K>>;
    return args === undefined ? invoke(command) : invoke(command, args);
}

type QueryOpts<K extends CommandName, TData> = Omit<UseQueryOptions<CommandResult<K>, Error, TData>, 'queryKey' | 'queryFn'>;

/** Query options for a command, for useQueries / prefetchQuery / ensureQueryData. */
export function commandQueryOptions<K extends CommandName>(command: K, args: CommandArgs<K>) {
    return {
        queryKey: queryKeys.command(command, args),
        queryFn: () => invokeCommand(command, args),
        staleTime: EVENT_BACKED.has(command) ? Number.POSITIVE_INFINITY : (STALE_TIMES[command] ?? 30_000),
    };
}

type QueryParams<K extends CommandName, TData> =
    CommandArgs<K> extends void
        ? [args?: undefined | SkipToken, options?: QueryOpts<K, TData>]
        : [args: CommandArgs<K> | SkipToken, options?: QueryOpts<K, TData>];

/** Reads a command through the cache. Pass `skipToken` as args to wait (e.g. no active game yet). */
export function useCommandQuery<K extends CommandName, TData = CommandResult<K>>(
    command: K,
    ...[args, options]: QueryParams<K, TData>
): UseQueryResult<TData, Error> {
    const skip = args === skipToken;
    const base = commandQueryOptions(command, (skip ? undefined : args) as CommandArgs<K>);
    return useQuery<CommandResult<K>, Error, TData>({
        ...base,
        ...options,
        queryFn: skip ? skipToken : base.queryFn,
    });
}

export type MutationArgs<K extends CommandName> = CommandArgs<K> extends void ? void : CommandArgs<K>;

export interface CommandMutationOptions<K extends CommandName> {
    onSuccess?: (result: CommandResult<K>, args: MutationArgs<K>) => void;
    onError?: (error: Error, args: MutationArgs<K>) => void;
    onSettled?: () => void;
    /** Toast shown on success; return null to skip. */
    successToast?: string | ((result: CommandResult<K>, args: MutationArgs<K>) => string | null);
    /** Default true: toast main's error message. Cancelled operations never toast. */
    errorToast?: boolean;
    /** Keys (or prefixes) to invalidate after success, in addition to event-driven invalidation. */
    invalidate?: QueryKey[] | ((args: MutationArgs<K>, result: CommandResult<K>) => QueryKey[]);
    /** How long a finished call (and its arguments) stays in the MutationCache; 0 for secrets. */
    gcTime?: number;
}

/** Runs a command as a mutation with toast-on-error and optional invalidation. */
export function useCommandMutation<K extends CommandName>(
    command: K,
    options: CommandMutationOptions<K> = {},
): UseMutationResult<CommandResult<K>, Error, MutationArgs<K>> {
    const queryClient = useQueryClient();
    const { onSuccess, onError, onSettled, successToast, errorToast = true, invalidate, gcTime } = options;
    return useMutation<CommandResult<K>, Error, MutationArgs<K>>({
        mutationKey: ['cmd', command],
        ...(gcTime === undefined ? {} : { gcTime }),
        mutationFn: (args) => invokeCommand(command, args as CommandArgs<K>),
        onSuccess: (result, args) => {
            const keys = typeof invalidate === 'function' ? invalidate(args, result) : invalidate;
            for (const key of keys ?? []) void queryClient.invalidateQueries({ queryKey: key });
            const message = typeof successToast === 'function' ? successToast(result, args) : successToast;
            if (message) toast.success(message);
            onSuccess?.(result, args);
        },
        onError: (error, args) => {
            if (errorToast && !(isApiError(error) && error.code === 'CANCELLED')) toast.error(errorMessage(error));
            onError?.(error, args);
        },
        onSettled: () => onSettled?.(),
    });
}
