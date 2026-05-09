import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, dirname } from "node:path";

const ROOT = join(homedir(), ".cockpit", "state");

export async function loadState<T>(name: string): Promise<T | null> {
  try {
    const raw = await readFile(join(ROOT, name), "utf8");
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export async function saveState(name: string, data: unknown): Promise<void> {
  const path = join(ROOT, name);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(data));
}
