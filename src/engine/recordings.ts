export interface ShotResult {
  outcome: 'make' | 'miss'
  timeMs: number
  formScore: number | null
  entryAngle: number | null
}

export interface RecordingEntry {
  id: string
  createdAt: number
  blueprint: string
  source: 'camera' | 'demo'
  mimeType: string
  durationMs: number
  bytes: number
  complete: boolean
  overlay?: boolean
  shots?: ShotResult[]
}

interface Chunk {
  recordingId: string
  index: number
  blob: Blob
}

let database: Promise<IDBDatabase> | undefined

function openDatabase(): Promise<IDBDatabase> {
  if (!database) {
    database = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('formlab-recordings', 1)
      request.onupgradeneeded = () => {
        request.result.createObjectStore('recordings', { keyPath: 'id' })
        const chunks = request.result.createObjectStore('chunks', { keyPath: ['recordingId', 'index'] })
        chunks.createIndex('recordingId', 'recordingId')
      }
      request.onsuccess = () => {
        const db = request.result
        db.onversionchange = () => { db.close(); database = undefined }
        resolve(db)
      }
      request.onerror = () => reject(request.error ?? new Error('Unable to open recordings storage.'))
      request.onblocked = () => reject(new Error('Recordings storage is blocked by another tab.'))
    }).catch(error => { database = undefined; throw error })
  }
  return database
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error ?? new Error('Recordings storage transaction was aborted.'))
    transaction.onerror = () => reject(transaction.error ?? new Error('Unable to access recordings storage.'))
  })
}

async function putEntry(entry: RecordingEntry) {
  const db = await openDatabase()
  const tx = db.transaction('recordings', 'readwrite')
  tx.objectStore('recordings').put(entry)
  await transactionDone(tx)
}

async function putChunk(chunk: Chunk) {
  const db = await openDatabase()
  const tx = db.transaction('chunks', 'readwrite')
  tx.objectStore('chunks').put(chunk)
  await transactionDone(tx)
}

export async function listRecordings(): Promise<RecordingEntry[]> {
  const db = await openDatabase()
  const tx = db.transaction('recordings', 'readonly')
  const request = tx.objectStore('recordings').getAll()
  await transactionDone(tx)
  return (request.result as RecordingEntry[]).sort((a, b) => b.createdAt - a.createdAt)
}

export async function loadRecording(entry: RecordingEntry): Promise<Blob> {
  const db = await openDatabase()
  const tx = db.transaction('chunks', 'readonly')
  const request = tx.objectStore('chunks').index('recordingId').getAll(entry.id)
  await transactionDone(tx)
  const chunks = request.result as Chunk[]
  if (!chunks.length) throw new Error('This recording has no saved video data.')
  return new Blob(chunks.map(chunk => chunk.blob), { type: entry.mimeType || chunks[0].blob.type })
}

export async function deleteRecording(id: string): Promise<void> {
  const db = await openDatabase()
  const tx = db.transaction(['recordings', 'chunks'], 'readwrite')
  tx.objectStore('recordings').delete(id)
  const chunks = tx.objectStore('chunks')
  const cursor = chunks.index('recordingId').openKeyCursor(IDBKeyRange.only(id))
  cursor.onsuccess = () => {
    const item = cursor.result
    if (item) { chunks.delete(item.primaryKey); item.continue() }
  }
  await transactionDone(tx)
}

export interface RecordingCapture {
  stop(shots?: readonly ShotResult[]): Promise<RecordingEntry>
}

export async function beginRecording(
  stream: MediaStream,
  source: RecordingEntry['source'],
  blueprint: string,
  onFailure: (error: Error) => void,
): Promise<RecordingCapture> {
  if (typeof MediaRecorder === 'undefined') throw new Error('Video recording is not supported by this browser.')
  const mimeType = ['video/webm;codecs=vp8', 'video/webm', 'video/mp4']
    .find(type => MediaRecorder.isTypeSupported(type))
  const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream)
  const entry: RecordingEntry = {
    id: crypto.randomUUID(), createdAt: Date.now(), blueprint, source,
    mimeType: recorder.mimeType || mimeType || '', durationMs: 0, bytes: 0, complete: false, overlay: true,
  }
  await putEntry(entry)
  let index = 0, failure: Error | undefined, stopping = false
  let writes = Promise.resolve()
  const fail = (error: unknown) => {
    if (failure) return
    failure = error instanceof Error ? error : new Error('Video recording failed.')
    onFailure(failure)
    if (recorder.state !== 'inactive') recorder.stop()
  }
  const completed = new Promise<RecordingEntry>((resolve, reject) => {
    recorder.ondataavailable = event => {
      if (!event.data.size) return
      const blob = event.data
      const chunkIndex = index++
      entry.bytes += blob.size
      if (!entry.mimeType) entry.mimeType = blob.type
      writes = writes.then(() => putChunk({ recordingId: entry.id, index: chunkIndex, blob }))
      void writes.catch(fail)
    }
    recorder.onerror = () => fail(new Error('The browser stopped recording unexpectedly.'))
    recorder.onstop = () => {
      if (!stopping && !failure) fail(new Error('The browser stopped recording unexpectedly.'))
      void (async () => {
        try {
          await writes
          if (failure) throw failure
          if (!entry.bytes) throw new Error('No video was recorded.')
          entry.durationMs = Date.now() - entry.createdAt
          entry.complete = true
          await putEntry(entry)
          resolve(entry)
        } catch (error) {
          fail(error)
          reject(error)
        } finally {
          stream.getTracks().forEach(track => track.stop())
        }
      })()
    }
  })
  void completed.catch(fail)
  try { recorder.start(1000) }
  catch (error) {
    await deleteRecording(entry.id)
    stream.getTracks().forEach(track => track.stop())
    throw error
  }
  return {
    stop: shots => {
      if (shots) entry.shots = shots.map(shot => ({ ...shot }))
      if (recorder.state !== 'inactive') { stopping = true; recorder.stop() }
      return completed
    },
  }
}
