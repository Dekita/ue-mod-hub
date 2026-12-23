/*###################################
* 
* ■ Unreal Engine Mod Hub by DekitaRPG@gmail.com
* src/main/nexus/schemas.ts
* 
* Defines lenient zod schemas for Nexus REST v1 responses so API changes degrade instead of breaking.
* 
* Lenient schemas for Nexus REST v1 responses. Unknown fields are stripped, optional fields that are
* missing or of the wrong type become null, so a change on Nexus' side degrades instead of breaking.
* The parsed (stripped) output is also what goes into the cache, so keys/emails never reach disk.
* 
*/
import { z } from 'zod';

const id = z.number().int().positive();
const str = z.string().nullish().catch(null);
const num = z.number().nullish().catch(null);
const bool = z.boolean().nullish().catch(null);

/** Array whose malformed items are dropped instead of failing the whole response. */
export function lenientArray<T extends z.ZodType>(item: T): z.ZodType<z.output<T>[]> {
    return z.array(z.unknown()).transform((items) =>
        items.flatMap((entry) => {
            const parsed = item.safeParse(entry);
            return parsed.success ? [parsed.data] : [];
        }),
    );
}

export const rawUserSchema = z.object({
    user_id: id,
    name: z.string(),
    is_premium: bool,
    is_supporter: bool,
    profile_url: str,
});
export type RawUser = z.output<typeof rawUserSchema>;

export const rawModSchema = z.object({
    mod_id: id,
    domain_name: str,
    name: str,
    summary: str,
    description: str,
    picture_url: str,
    version: str,
    author: str,
    uploaded_by: str,
    uploaded_users_profile_url: str,
    mod_downloads: num,
    mod_unique_downloads: num,
    endorsement_count: num,
    created_timestamp: num,
    updated_timestamp: num,
    available: bool,
    contains_adult_content: bool,
    status: str,
});
export type RawMod = z.output<typeof rawModSchema>;

export const rawFileSchema = z.object({
    file_id: id,
    name: str,
    file_name: str,
    version: str,
    mod_version: str,
    category_name: str,
    is_primary: bool,
    size: num,
    size_kb: num,
    size_in_bytes: num,
    uploaded_timestamp: num,
    description: str,
    changelog_html: str,
    content_preview_link: str,
});
export type RawFile = z.output<typeof rawFileSchema>;

export const rawFilesSchema = z.object({ files: lenientArray(rawFileSchema) });

export const rawTrackedSchema = lenientArray(z.object({ mod_id: id, domain_name: z.string() }));
export type RawTracked = z.output<typeof rawTrackedSchema>;

export const rawDownloadLinksSchema = lenientArray(z.object({ URI: z.string(), short_name: str }));
