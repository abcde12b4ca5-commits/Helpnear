// Photos of the job are shrunk in the browser and stored as small text inside the request (free: no file storage service needed).
// Re-drawing the picture on a canvas also removes the hidden location data (EXIF) that phone photos carry.
export const MAX_PHOTOS = 2
const MAX_SIDE = 800
const MAX_CHARS = 85_000 // about 60 KB of picture per photo (the free plan has 1 GB of storage in total), and two photos stay far below Firestore's 1 MB document limit

export async function compressImage(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('Choose a picture (JPG or PNG).')
  const bmp = await createImageBitmap(file).catch(() => { throw new Error('This picture could not be read. Try another one.') })
  let scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height))
  for (let attempt = 0; attempt < 6; attempt++) {
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bmp.width * scale)); canvas.height = Math.max(1, Math.round(bmp.height * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Your browser cannot prepare this picture.')
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height)
    for (const q of [0.78, 0.64, 0.5, 0.4]) {
      const url = canvas.toDataURL('image/jpeg', q)
      if (url.length <= MAX_CHARS) { bmp.close(); return url }
    }
    scale *= 0.75
  }
  bmp.close()
  throw new Error('This picture is too detailed. Try a different one.')
}
