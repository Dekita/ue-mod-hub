/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/base/mutex.ts
* 
* Provides a keyed mutex that runs tasks one at a time per key in call order.
* 
*/
/** Runs tasks one at a time per key (here: per game), in call order. */
export class KeyedMutex {
    private readonly tails = new Map<string, Promise<unknown>>();

    run<T>(key: string, task: () => Promise<T>): Promise<T> {
        const previous = this.tails.get(key) ?? Promise.resolve();
        const result = previous.then(task, task);
        const tail = result.catch(() => undefined);
        this.tails.set(key, tail);
        void tail.then(() => {
            if (this.tails.get(key) === tail) this.tails.delete(key);
        });
        return result;
    }

    /** The keys with a task running or waiting its turn. */
    held(): string[] {
        return [...this.tails.keys()];
    }

    /** Resolves once nothing is running or waiting any more, tasks queued meanwhile included. */
    async idle(): Promise<void> {
        while (this.tails.size > 0) await Promise.all([...this.tails.values()]);
    }
}
