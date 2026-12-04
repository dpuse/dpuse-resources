// External Dependencies
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';

// DPUse Framework
import { getEncodingTypeConfigs } from '@dpuse/dpuse-shared';
import { resolveSampleDataContentType } from '@dpuse/dpuse-development';

// Types ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

interface DirectoryEntry {
    description?: string; // What the entry holds, in words a user understands, shown with the item in the app.
    label?: string; // The name shown for the entry, given only in the application index so its files read as tables.
    name: string;
    typeId: 'folder' | 'object';
}

interface DirectoryFolderEntry extends DirectoryEntry {
    childCount: number;
    id: string;
    typeId: 'folder';
}

interface DirectoryObjectEntry extends DirectoryEntry {
    id: string;
    lastModifiedAt: number;
    mimeType: string; // The content type the upload gives the file in R2, so the index and the bucket always agree.
    size: number;
    typeId: 'object';
}

// A file uploaded by hand, outside the release, because it is too large for it. It is not in the repository, so the
// index cannot find it on disk.
interface ManualObject {
    folderPath: string;
    indexId: string;
    lastModifiedAt: number;
    name: string;
    note: string; // What the file is and why it is uploaded by hand.
    size: number;
}

// Constants ───────────────────────────────────────────────────────────────────────────────────────────────────────────

// A table is described by a Data Resource beside it, e.g. 'people.resource.json' for 'people.csv': its encoding, its
// header row and delimiter, and its columns (https://datapackage.org/standard/data-resource/).
const RESOURCE_FILE_SUFFIX = '.resource.json';

const { APPLICATION_LABELS, DESCRIPTIONS, ENCODING_DESCRIPTIONS, ENCODING_SAMPLE_TOPICS, LANGUAGE_NAMES, MANUAL_OBJECTS } = JSON.parse(
    await fs.readFile(new URL('buildIndexes_.json', import.meta.url), 'utf8')
) as {
    APPLICATION_LABELS: Record<string, string>; // Labels that cannot be derived from the name, keyed by path, e.g. '/HR' is 'HR'.
    DESCRIPTIONS: Record<string, Record<string, string>>; // Descriptions written by hand, by index and then by path.
    ENCODING_DESCRIPTIONS: Record<string, string>; // Each encoding a sample is saved in, in plain words, e.g. 'the DOS encoding for Western European languages (cp850)'.
    ENCODING_SAMPLE_TOPICS: Record<string, string>; // The short texts written for chardet, by the name a file gives them.
    LANGUAGE_NAMES: Record<string, string>; // By the language code a sample's name gives.
    MANUAL_OBJECTS: ManualObject[];
};

// The encoding samples are described from their names, '<encoding>_<language>[-<text>].txt' or '<encoding>_names.csv',
// so each says which encoding it is saved in. A sample in a folder of its own source says where it comes from.
const ENCODING_SAMPLES_FOLDER_PATH = '/Encoding Samples';
const ENCODING_SAMPLE_SOURCE_TEXTS: Record<string, (languageName: string) => string> = {
    chardet: (languageName) => `${languageName} text from chardet's tests`,
    dpuse: (languageName) => `An excerpt of the Universal Declaration of Human Rights in ${languageName}`
};
const ENCODING_TYPE_CONFIGS = getEncodingTypeConfigs();

// Processing ──────────────────────────────────────────────────────────────────────────────────────────────────────────

await buildDirectoryIndex('application', APPLICATION_LABELS, true);

await buildDirectoryIndex('fileStore');

// Helpers ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

// An application lists only its tables, so its index leaves out the resource files beside them. The connector fetches a
// table's resource itself. A file store lists every file, resource files included.
async function buildDirectoryIndex(id: string, labels?: Record<string, string>, hidesResourceFiles = false): Promise<void> {
    try {
        console.info(`🚀 Building directory index for identifier '${id}'...`);
        const readListedNames = async (directoryPath: string): Promise<string[]> =>
            (await readVisibleNames(directoryPath)).filter((name) => !hidesResourceFiles || !name.endsWith(RESOURCE_FILE_SUFFIX));
        const index: Record<string, DirectoryEntry[]> = {};

        async function listDirectoryEntriesRecursively(directoryPath: string, names: string[]): Promise<void> {
            console.info(`⚙️ Processing directory '${directoryPath}'...`);
            const entries: DirectoryEntry[] = [];
            const localDirectoryPath = directoryPath.slice(`./public/${id}`.length);
            index[localDirectoryPath] = entries;
            for (const name of names) {
                const itemPath = `${directoryPath}/${name}`;
                try {
                    const stats = await fs.stat(itemPath);
                    if (stats.isDirectory()) {
                        const nextLevelChildren = await readListedNames(itemPath);
                        const folderEntry: DirectoryFolderEntry = {
                            childCount: nextLevelChildren.length,
                            id: buildObjectId(id, `${localDirectoryPath}/${name}`),
                            name,
                            typeId: 'folder'
                        };
                        entries.push(folderEntry);
                        await listDirectoryEntriesRecursively(itemPath, nextLevelChildren);
                    } else {
                        const objectEntry: DirectoryObjectEntry = {
                            id: buildObjectId(id, `${localDirectoryPath}/${name}`),
                            lastModifiedAt: Math.round(stats.mtimeMs), // macOS gives fractions of a millisecond, which the index does not need.
                            mimeType: resolveSampleDataContentType(`${id}${localDirectoryPath}/${name}`),
                            name,
                            size: stats.size,
                            typeId: 'object'
                        };
                        entries.push(objectEntry);
                    }
                } catch (error) {
                    throw new Error(`Unable to get information for '${name}' in 'buildDirectoryIndex'. ${String(error)}`);
                }
            }
            entries.sort((left, right) => {
                const typeComparison = left.typeId.localeCompare(right.typeId);
                return typeComparison === 0 ? left.name.localeCompare(right.name) : typeComparison;
            });
        }

        await checkResourceFiles(`./public/${id}`);
        const toplevelNames = await readListedNames(`./public/${id}`);
        await listDirectoryEntriesRecursively(`./public/${id}`, toplevelNames);
        addManualObjects(id, index);
        if (labels != null) addLabels(index, labels);
        addDescriptions(index, DESCRIPTIONS[id] ?? {});
        // GitHub's checkout dates every file at the time of the checkout, so an index written there would say every file
        // had just changed. There the index is only checked, and the one built by the release and committed is uploaded.
        if (process.env['GITHUB_ACTIONS'] === 'true') {
            console.info('✅ Directory index checked. The committed index is kept.');
            return;
        }
        await fs.writeFile(`./public/${id}Index.json`, JSON.stringify(index), 'utf8');
        console.info('✅ Directory index built.');
    } catch (error) {
        console.error('❌ Error building directory index.', error);
    }
}

// Hidden files, such as the '.DS_Store' files macOS leaves in folders, are git-ignored and never uploaded, so they are
// left out of the index and of each folder's count.
async function readVisibleNames(directoryPath: string): Promise<string[]> {
    return (await fs.readdir(directoryPath)).filter((name) => !name.startsWith('.'));
}

// The same file or folder always gets the same id, as long as it keeps its path: a hash of the index and the path, 21
// characters long like the random ids used before.
function buildObjectId(indexId: string, path: string): string {
    return createHash('sha256').update(`${indexId}:${path}`).digest('base64url').slice(0, 21);
}

// Adds the files uploaded by hand to their folders, and counts them in each folder's child count.
function addManualObjects(id: string, index: Record<string, DirectoryEntry[]>): void {
    for (const { folderPath, lastModifiedAt, name, size } of MANUAL_OBJECTS.filter(({ indexId }) => indexId === id)) {
        const entries = index[folderPath];
        if (entries == null) throw new Error(`Folder '${folderPath}' for manually uploaded '${name}' is not in the '${id}' index.`);
        const objectEntry: DirectoryObjectEntry = {
            id: buildObjectId(id, `${folderPath}/${name}`),
            lastModifiedAt,
            mimeType: resolveSampleDataContentType(`${id}${folderPath}/${name}`),
            name,
            size,
            typeId: 'object'
        };
        entries.push(objectEntry);
        entries.sort((left, right) => left.typeId.localeCompare(right.typeId) || left.name.localeCompare(right.name));

        const separatorIndex = folderPath.lastIndexOf('/');
        const parentEntries = index[folderPath.slice(0, separatorIndex)] ?? [];
        const folderEntry = parentEntries.find((entry): entry is DirectoryFolderEntry => entry.typeId === 'folder' && entry.name === folderPath.slice(separatorIndex + 1));
        if (folderEntry != null) folderEntry.childCount++;
    }
}

// Labels every entry, so the application index's files read as tables: 'people.csv' is 'People', and
// 'ethnicBackgrounds.csv' is 'Ethnic Backgrounds'. A label that cannot be derived from the name comes from 'labels'.
function addLabels(index: Record<string, DirectoryEntry[]>, labels: Record<string, string>): void {
    for (const [folderPath, entries] of Object.entries(index)) {
        for (const entry of entries) {
            entry.label = labels[`${folderPath}/${entry.name}`] ?? constructLabel(entry);
        }
    }
}

// Describes every entry that has a description: by hand, or for an encoding sample, from its name. A description by hand
// for an entry that is not there, or an encoding sample that cannot be described, stops the build, so a renamed file is
// never left without its description.
function addDescriptions(index: Record<string, DirectoryEntry[]>, descriptions: Record<string, string>): void {
    const describedPaths = new Set<string>();
    for (const [folderPath, entries] of Object.entries(index)) {
        for (const entry of entries) {
            const path = `${folderPath}/${entry.name}`;
            const description = descriptions[path] ?? (entry.typeId === 'object' ? constructEncodingSampleDescription(folderPath, entry.name) : undefined);
            if (description == null) continue;
            entry.description = description;
            describedPaths.add(path);
        }
    }
    const unknownPaths = Object.keys(descriptions).filter((path) => !describedPaths.has(path));
    if (unknownPaths.length > 0) throw new Error(`Descriptions are given for entries that are not in the index: ${unknownPaths.join(', ')}.`);
}

// Spells out the encoding a sample is saved in, and whether DPUse can read it. Undefined outside the encoding samples.
function constructEncodingSampleDescription(folderPath: string, name: string): string | undefined {
    if (!folderPath.startsWith(`${ENCODING_SAMPLES_FOLDER_PATH}/`)) return undefined;
    const sourceText = ENCODING_SAMPLE_SOURCE_TEXTS[folderPath.slice(ENCODING_SAMPLES_FOLDER_PATH.length + 1)];
    const lowerName = name.toLowerCase(); // 'shift_JIS_ja.txt' names the encoding 'shift_jis'.
    const encodingId = Object.keys(ENCODING_DESCRIPTIONS)
        .filter((id) => lowerName.startsWith(`${id}_`))
        .toSorted((left, right) => right.length - left.length)[0]; // The longest match, so 'utf-8-sig' is not taken for 'utf-8'.
    if (sourceText == null || encodingId == null) throw new Error(`The encoding sample '${folderPath}/${name}' has no encoding description.`);
    const encodingText = ENCODING_DESCRIPTIONS[encodingId];
    const content = name.slice(encodingId.length + 1, name.lastIndexOf('.'));
    let contentText: string;
    if (content === 'names') contentText = 'A small table of names and cities';
    else {
        const topicId = Object.keys(ENCODING_SAMPLE_TOPICS).find((id) => content.endsWith(`-${id}`));
        const languageName = LANGUAGE_NAMES[topicId == null ? content : content.slice(0, -topicId.length - 1)];
        if (languageName == null) throw new Error(`The encoding sample '${folderPath}/${name}' has no language name.`);
        contentText = topicId == null ? sourceText(languageName) : `A short ${languageName} text about ${ENCODING_SAMPLE_TOPICS[topicId]}`;
    }
    return `${contentText}, saved in ${encodingText}. ${constructEncodingSupportText(encodingId)}`.trim();
}

// Whether DPUse can read an encoding, from the same encoding table the app uses. An extended encoding is one only the
// decoder tool reads, because browsers cannot.
function constructEncodingSupportText(encodingId: string): string {
    const encodingTypeConfig = ENCODING_TYPE_CONFIGS.find(({ id }) => id === encodingId);
    if (encodingTypeConfig == null) return "DPUse can't recognise or read this encoding.";
    if (!encodingTypeConfig.isDecodable) return "DPUse recognises this encoding but can't read it.";
    return encodingTypeConfig.textDecoderId == null ? "It's one of DPUse's extended encodings, which browsers can't read on their own." : '';
}

// Checks that each resource file names the table beside it, and its columns in order, because a reader matches them by
// position. The tables are generated, so a header row that no longer matches its resource stops the build, rather than a
// connector reading a column as the wrong type.
async function checkResourceFiles(directoryPath: string): Promise<void> {
    const resourcePaths = (await fs.readdir(directoryPath, { recursive: true })).filter((path) => path.endsWith(RESOURCE_FILE_SUFFIX));
    for (const resourcePath of resourcePaths) {
        const tablePath = `${directoryPath}/${resourcePath.slice(0, -RESOURCE_FILE_SUFFIX.length)}.csv`;
        const resource = JSON.parse(await fs.readFile(`${directoryPath}/${resourcePath}`, 'utf8')) as { path: string; schema: { fields: { name: string }[] } };
        if (!tablePath.endsWith(`/${resource.path}`)) throw new Error(`The resource '${resourcePath}' names '${resource.path}' rather than the table beside it.`);
        const { schema } = resource;
        const contents = await fs.readFile(tablePath, 'utf8');
        const headerNames = contents
            .slice(0, contents.indexOf('\n'))
            .split(',')
            .map((value) => value.replace(/^"|"$/g, '').replaceAll('""', '"')); // The generators quote every value, and no header name holds a comma.
        const fieldNames = schema.fields.map(({ name }) => name);
        if (headerNames.join(',') !== fieldNames.join(','))
            throw new Error(`The header row of '${tablePath}' (${headerNames.join(', ')}) does not match its resource (${fieldNames.join(', ')}).`);
    }
}

function constructLabel({ name, typeId }: DirectoryEntry): string {
    const extensionIndex = name.lastIndexOf('.');
    const stem = typeId === 'object' && extensionIndex > 0 ? name.slice(0, extensionIndex) : name;
    const words = stem
        .replaceAll(/([a-z\d])([A-Z])/g, '$1 $2')
        .split(/[\s_-]+/)
        .filter((word) => word !== '');
    return words.map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`).join(' ');
}

// TODO: Old code for reference purposes.

// External Dependencies
// import { promises as fs } from 'node:fs';
// import { nanoid } from 'nanoid';

// Types ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

// interface DirectoryEntry {
//     name: string;
//     typeId: 'folder' | 'object';
// }

// interface DirectoryFolderEntry extends DirectoryEntry {
//     childCount: number;
//     typeId: 'folder';
// }

// interface DirectoryObjectEntry extends DirectoryEntry {
//     id: string;
//     lastModifiedAt: number;
//     size: number;
//     typeId: 'object';
// }

// Actions ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

// export async function buildDirectoryIndex(id: string, outputDirectory = 'public'): Promise<void> {
//     try {
//         console.info(`🚀 Building directory index for identifier '${id}'...`);
//         const index: Record<string, DirectoryEntry[]> = {};

//         async function listDirectoryEntriesRecursively(directoryPath: string, names: string[]): Promise<void> {
//             console.info(`⚙️ Processing directory '${directoryPath}'...`);
//             const entries: DirectoryEntry[] = [];
//             const localDirectoryPath = directoryPath.slice(`${outputDirectory}/${id}`.length);
//             index[localDirectoryPath === '' ? '/' : localDirectoryPath] = entries;
//             for (const name of names) {
//                 const itemPath = `${directoryPath}/${name}`;
//                 try {
//                     const stats = await fs.stat(itemPath);
//                     if (stats.isDirectory()) {
//                         const nextLevelChildren = await fs.readdir(itemPath);
//                         const folderEntry: DirectoryFolderEntry = { childCount: nextLevelChildren.length, name, typeId: 'folder' };
//                         entries.push(folderEntry);
//                         await listDirectoryEntriesRecursively(itemPath, nextLevelChildren);
//                     } else {
//                         const objectEntry: DirectoryObjectEntry = { id: nanoid(), lastModifiedAt: stats.mtimeMs, name, size: stats.size, typeId: 'object' };
//                         entries.push(objectEntry);
//                     }
//                 } catch (error) {
//                     throw new Error(`Unable to get information for '${name}' in 'buildDirectoryIndex'. ${String(error)}`);
//                 }
//             }
//             entries.sort((left, right) => {
//                 const typeComparison = left.typeId.localeCompare(right.typeId);
//                 return typeComparison === 0 ? left.name.localeCompare(right.name) : typeComparison;
//             });
//         }

//         const toplevelNames = await fs.readdir(`${outputDirectory}/${id}`);
//         await listDirectoryEntriesRecursively(`${outputDirectory}/${id}`, toplevelNames);
//         await fs.writeFile(`./${outputDirectory}/${id}Index.json`, JSON.stringify(index), 'utf8');
//         console.info('✅ Directory index built.');
//     } catch (error) {
//         console.error('❌ Error building directory index.', error);
//     }
// }
