// Pasta das NF-e no computador: quem importa escolhe uma vez a pasta onde exporta os XMLs do ERP; o navegador guarda o
// acesso (IndexedDB) e, a cada "Importar da pasta", o CRM lê só os arquivos novos desde a última importação, junta os
// XMLs em .zip e envia. Só Chrome e Edge leem pastas; nota repetida o servidor pula pela chave.

type DirHandle = FileSystemDirectoryHandle & {
  queryPermission?: (o: { mode: 'read' }) => Promise<PermissionState>
  requestPermission?: (o: { mode: 'read' }) => Promise<PermissionState>
  values: () => AsyncIterable<FileSystemHandle>
}

const DB = 'crm-pastas'
const STORE = 'handles'
const KEY = 'nfe-pasta'
const MARK = 'fretes.nfe.pasta.ultima'

export const folderSupported = () => typeof window !== 'undefined' && 'showDirectoryPicker' in window

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1)
    r.onupgradeneeded = () => r.result.createObjectStore(STORE)
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
}

async function idb<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const d = await db()
  return new Promise<T>((resolve, reject) => {
    const req = fn(d.transaction(STORE, mode).objectStore(STORE))
    req.onsuccess = () => resolve(req.result as T)
    req.onerror = () => reject(req.error)
  })
}

export async function savedFolder(): Promise<DirHandle | null> {
  try {
    return ((await idb<DirHandle | undefined>('readonly', (s) => s.get(KEY))) ?? null) as DirHandle | null
  } catch {
    return null
  }
}

export async function chooseFolder(): Promise<DirHandle | null> {
  const picker = (window as unknown as { showDirectoryPicker: (o?: object) => Promise<DirHandle> }).showDirectoryPicker
  let dir: DirHandle
  try {
    dir = await picker({ mode: 'read', id: 'nfe-pasta' })
  } catch {
    return null // cancelou
  }
  await idb('readwrite', (s) => s.put(dir, KEY)).catch(() => undefined)
  setLastImport(0)
  return dir
}

export async function forgetFolder() {
  await idb('readwrite', (s) => s.delete(KEY)).catch(() => undefined)
  setLastImport(0)
}

/** Pede de novo a permissão de leitura quando o navegador esqueceu (precisa vir de um clique). */
export async function canRead(dir: DirHandle) {
  if ((await dir.queryPermission?.({ mode: 'read' })) === 'granted') return true
  return (await dir.requestPermission?.({ mode: 'read' })) === 'granted'
}

export function lastImport() {
  try {
    return Number(localStorage.getItem(MARK)) || 0
  } catch {
    return 0
  }
}

function setLastImport(ms: number) {
  try {
    localStorage.setItem(MARK, String(ms))
  } catch {
    /* sem armazenamento local */
  }
}

/** Arquivos .xml e .zip da pasta (e subpastas, até 3 níveis) alterados depois de `since`. */
export async function newFiles(dir: DirHandle, since: number, depth = 0): Promise<File[]> {
  const out: File[] = []
  for await (const h of dir.values()) {
    if (h.kind === 'directory') {
      if (depth < 3) out.push(...(await newFiles(h as DirHandle, since, depth + 1)))
      continue
    }
    if (!/\.(xml|zip)$/i.test(h.name)) continue
    const f = await (h as FileSystemFileHandle).getFile()
    if (f.lastModified > since) out.push(f)
  }
  return out
}

const BATCH_FILES = 2000
const BATCH_BYTES = 80 * 1024 * 1024

/**
 * Envia os arquivos em lotes: XMLs soltos vão juntos num .zip (até 2.000 por lote) e cada .zip da pasta vai como está.
 * Depois de tudo enviado, marca a hora para a próxima vez pegar só os novos.
 */
export async function sendFiles(files: File[], send: (fd: FormData) => Promise<unknown>, onProgress?: (done: number, total: number) => void) {
  const { zipSync } = await import('fflate')
  const xmls = files.filter((f) => /\.xml$/i.test(f.name))
  const zips = files.filter((f) => /\.zip$/i.test(f.name))
  const batches: { name: string; blob: Blob }[] = []
  let cur: Record<string, Uint8Array> = {}
  let count = 0
  let bytes = 0
  const flush = () => {
    if (!count) return
    batches.push({ name: `pasta-${batches.length + 1}.zip`, blob: new Blob([zipSync(cur) as BlobPart], { type: 'application/zip' }) })
    cur = {}
    count = 0
    bytes = 0
  }
  for (const f of xmls) {
    if (f.size > 2 * 1024 * 1024) continue
    let name = f.name
    for (let i = 2; cur[name]; i++) name = f.name.replace(/\.xml$/i, `-${i}.xml`)
    cur[name] = new Uint8Array(await f.arrayBuffer())
    count++
    bytes += f.size
    if (count >= BATCH_FILES || bytes >= BATCH_BYTES) flush()
  }
  flush()
  for (const z of zips) batches.push({ name: z.name, blob: z })
  const startedAt = Date.now()
  for (let i = 0; i < batches.length; i++) {
    const fd = new FormData()
    fd.append('arquivos', batches[i]!.blob, batches[i]!.name)
    await send(fd)
    onProgress?.(i + 1, batches.length)
  }
  setLastImport(startedAt)
  return { xmls: xmls.length, zips: zips.length, batches: batches.length }
}
