import type { FileInput } from '../engine/api';

/** The sample files ship with the page, so they are read from the page's own address and nowhere else. */
async function read(name: string): Promise<FileInput> {
  const res = await fetch(`${import.meta.env.BASE_URL}samples/${name}`);
  if (!res.ok) throw new Error('The sample file could not be read.');
  return { name, bytes: new Uint8Array(await res.arrayBuffer()) };
}

export const loadSampleFiles = async (): Promise<{ statement: FileInput; owed: FileInput }> => ({
  statement: await read('statement.csv'),
  owed: await read('accounts.csv'),
});
