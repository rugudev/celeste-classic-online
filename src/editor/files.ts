/**
 * Opening and saving course files. Our own code (MIT).
 *
 * Where the browser has the File System Access API (Chrome, Edge and other
 * Chromium browsers), opening a file keeps hold of it, so Save writes the
 * edits back to that file and Save as asks where to put a new one. Elsewhere
 * (Firefox, Safari) opening reads a file you pick, and saving downloads one.
 */

/** A file the editor can write back to. Lives as long as the page. */
export type CourseFile = FileSystemFileHandle;

/** The parts of the File System Access API used here, which TypeScript's DOM types leave out. */
interface PickerType {
  description: string;
  accept: Record<string, string[]>;
}
interface PickerOptions {
  types?: PickerType[];
  suggestedName?: string;
  excludeAcceptAllOption?: boolean;
}
interface FilePickers {
  showOpenFilePicker(options?: PickerOptions): Promise<FileSystemFileHandle[]>;
  showSaveFilePicker(options?: PickerOptions): Promise<FileSystemFileHandle>;
}
interface PermissionHandle {
  queryPermission?(options: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission?(options: { mode: 'readwrite' }): Promise<PermissionState>;
}

const TYPES: PickerType[] = [
  { description: 'Course file', accept: { 'application/json': ['.json'] } },
];

function pickers(): FilePickers | null {
  const w = window as Partial<FilePickers>;
  return typeof w.showOpenFilePicker === 'function' && typeof w.showSaveFilePicker === 'function'
    ? (w as FilePickers)
    : null;
}

/** Whether Save can write back to an opened file, rather than download a copy. */
export function canSaveInPlace(): boolean {
  return pickers() !== null;
}

/** The person closed the picker: not an error worth showing. */
export function isCancel(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

/** Asks for a file to open. Null if no file was picked. */
export async function openFile(): Promise<{
  text: string;
  name: string;
  file?: CourseFile;
} | null> {
  const p = pickers();
  if (p) {
    const [handle] = await p.showOpenFilePicker({ types: TYPES });
    const file = await handle.getFile();
    return { text: await file.text(), name: file.name, file: handle };
  }
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.addEventListener('change', () => {
      const picked = input.files?.[0];
      if (!picked) resolve(null);
      else void picked.text().then((text) => resolve({ text, name: picked.name }));
    });
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}

/** Writes `text` to `file`, asking again for permission if the browser wants it. */
export async function writeFile(file: CourseFile, text: string): Promise<void> {
  const handle = file as CourseFile & PermissionHandle;
  const mode = { mode: 'readwrite' } as const;
  if (handle.queryPermission && (await handle.queryPermission(mode)) !== 'granted') {
    if (handle.requestPermission && (await handle.requestPermission(mode)) !== 'granted') {
      throw new Error('the browser was not allowed to write to the file');
    }
  }
  const stream = await file.createWritable();
  await stream.write(text);
  await stream.close();
}

/**
 * Asks where to save `text`, and saves it there. Returns the new file, or
 * null where the browser can only download (it is in the downloads folder).
 */
export async function saveFileAs(text: string, suggestedName: string): Promise<CourseFile | null> {
  const p = pickers();
  if (p) {
    const file = await p.showSaveFilePicker({ types: TYPES, suggestedName });
    await writeFile(file, text);
    return file;
  }
  const blob = new Blob([text], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = suggestedName;
  link.click();
  URL.revokeObjectURL(link.href);
  return null;
}
