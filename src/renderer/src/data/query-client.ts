/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/renderer/src/data/query-client.ts
* 
* Creates the shared react-query client with a retry policy that skips errors retrying cannot fix.
* 
*/
import { QueryClient } from '@tanstack/react-query';
import { isApiError } from '@/lib/api';

/** Errors that will not fix themselves by retrying. */
const NO_RETRY = new Set(['INVALID_ARGS', 'NOT_FOUND', 'FORBIDDEN', 'GAME_NOT_FOUND', 'GAME_INVALID', 'NEXUS_NO_KEY', 'NEXUS_KEY_INVALID', 'NEXUS_PREMIUM_REQUIRED', 'UNSUPPORTED']);

export function createQueryClient(): QueryClient {
    return new QueryClient({
        defaultOptions: {
            queries: {
                // A desktop app: no refetch storms when the window regains focus.
                refetchOnWindowFocus: false,
                retry: (failureCount, error) => failureCount < 1 && !(isApiError(error) && NO_RETRY.has(error.code)),
            },
            mutations: { retry: false },
        },
    });
}
