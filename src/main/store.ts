import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

export async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T
  } catch {
    return null
  }
}

let writes = 0
/** Writes to a temporary file first, so a crash can never leave half a file behind. */
export async function writeJson(file: string, value: unknown): Promise<void> {
  await mkdir(dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.${++writes}.tmp`
  await writeFile(temporary, JSON.stringify(value))
  await rename(temporary, file)
}
