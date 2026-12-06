/**
 * Direct Storage upload using service role key via raw fetch.
 * Bypasses all RLS policies regardless of user auth state.
 * All images are converted to WebP before upload for maximum performance.
 */

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL
const SERVICE_KEY = import.meta.env.VITE_SUPABASE_SERVICE_KEY

/**
 * Convert any image File/Blob to WebP using an offscreen canvas.
 * Falls back to original if the browser doesn't support WebP encoding.
 * @param {File|Blob} file
 * @param {number} quality - 0 to 1, default 0.82
 * @returns {Promise<Blob>}
 */
export async function toWebP(file, quality = 0.82) {
  return new Promise((resolve) => {
    // Skip if already webp or non-image (e.g. PDF)
    if (file.type === 'image/webp' || !file.type.startsWith('image/')) {
      resolve(file)
      return
    }

    const url = URL.createObjectURL(file)
    const img = new Image()

    img.onload = () => {
      URL.revokeObjectURL(url)
      const canvas = document.createElement('canvas')
      canvas.width  = img.naturalWidth
      canvas.height = img.naturalHeight
      const ctx = canvas.getContext('2d')
      ctx.drawImage(img, 0, 0)

      canvas.toBlob(
        (blob) => {
          // If browser can't encode webp, blob is null — fall back to original
          resolve(blob && blob.size > 0 ? blob : file)
        },
        'image/webp',
        quality
      )
    }

    img.onerror = () => {
      URL.revokeObjectURL(url)
      resolve(file) // fallback
    }

    img.src = url
  })
}

/**
 * Upload a file to Supabase Storage using the service role key.
 * Automatically converts images to WebP before uploading.
 * @param {string} bucket - e.g. 'barber-media'
 * @param {string} path   - e.g. 'avatars/userid-timestamp.webp'
 * @param {File|Blob} file
 * @returns {{ publicUrl: string } | { error: string }}
 */
export async function serviceUpload(bucket, path, file) {
  // Convert to WebP — replace extension in path
  const webpBlob = await toWebP(file)
  const webpPath = path.replace(/\.(jpg|jpeg|png|gif|bmp|tiff|heic|heif)$/i, '.webp')

  const uploadUrl = `${SUPABASE_URL}/storage/v1/object/${bucket}/${webpPath}`

  const res = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${SERVICE_KEY}`,
      'apikey': SERVICE_KEY,
      'x-upsert': 'true',
      'Content-Type': 'image/webp',
    },
    body: webpBlob,
  })

  if (!res.ok) {
    const body = await res.text()
    return { error: `HTTP ${res.status}: ${body}` }
  }

  const publicUrl = `${SUPABASE_URL}/storage/v1/object/public/${bucket}/${webpPath}`
  return { publicUrl }
}

/**
 * Delete a file from Supabase Storage using service role key.
 * @param {string} bucket
 * @param {string} path
 */
export async function serviceDelete(bucket, path) {
  const deleteUrl = `${SUPABASE_URL}/storage/v1/object/${bucket}/${path}`
  await fetch(deleteUrl, {
    method: 'DELETE',
    headers: {
      'Authorization': `Bearer ${SERVICE_KEY}`,
      'apikey': SERVICE_KEY,
    },
  })
}
