import { AppError } from '@shared/errors';

/** Placeholder for a service that has not been implemented yet: every call fails loudly. */
export function notImplemented<T extends object>(name: string): T {
    return new Proxy({} as T, {
        get(_target, property) {
            return () => {
                throw new AppError('UNSUPPORTED', `${name}.${String(property)} is not implemented yet`);
            };
        },
    });
}
