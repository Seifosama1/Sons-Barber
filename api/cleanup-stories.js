import crypto from 'node:crypto'
import { createClient } from '@supabase/supabase-js'

function extractCloudinaryPublicId(url) {
  if (!url || typeof url !== 'string') return null
  try {
    const parsed = new URL(url)
    const match = parsed.pathname.match(/\/upload\/(?:v\d+\/)?(.+?)(?:\.[^/.]+)?$/)
    return match ? match[1] : null
  } catch {
    return null
  }
}

async function destroyCloudinaryAsset({ publicId, resourceType, cloudName, apiKey, apiSecret }) {
  const timestamp = Math.floor(Date.now() / 1000)
  const signaturePayload = `public_id=${publicId}&timestamp=${timestamp}${apiSecret}`
  const signature = crypto.createHash('sha1').update(signaturePayload).digest('hex')

  const body = new URLSearchParams({
    public_id: publicId,
    timestamp: String(timestamp),
    api_key: apiKey,
    signature,
  })

  const res = await fetch(
    `https://api.cloudinary.com/v1_1/${cloudName}/${resourceType}/destroy`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    }
  )

  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`Cloudinary destroy failed (${res.status}): ${text}`)
  }
  return res.json()
}

export default async function handler(req, res) {
  const cronSecret = process.env.CRON_SECRET
  const authHeader = req.headers.authorization || ''
  const headerSecret = req.headers['x-cron-secret'] || ''

  if (!cronSecret || (authHeader !== `Bearer ${cronSecret}` && headerSecret !== cronSecret)) {
    return res.status(401).json({ error: 'Unauthorized' })
  }

  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.VITE_SUPABASE_SERVICE_KEY
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME || 'ukmdbcaf'
  const apiKey = process.env.CLOUDINARY_API_KEY
  const apiSecret = process.env.CLOUDINARY_API_SECRET

  if (!supabaseUrl || !supabaseServiceKey || !apiKey || !apiSecret) {
    return res.status(500).json({ error: 'Missing required server environment variables' })
  }

  const supabase = createClient(supabaseUrl, supabaseServiceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const nowIso = new Date().toISOString()
  const { data: expiredStories, error: fetchError } = await supabase
    .from('stories')
    .select('id, media_url, thumb_url, media_type')
    .lt('expires_at', nowIso)

  if (fetchError) {
    return res.status(500).json({ error: fetchError.message })
  }

  if (!expiredStories || expiredStories.length === 0) {
    return res.status(200).json({ deleted: 0, message: 'No expired stories' })
  }

  let cloudinaryDeleted = 0
  const errors = []

  for (const story of expiredStories) {
    const publicId = extractCloudinaryPublicId(story.media_url)
    if (publicId) {
      try {
        await destroyCloudinaryAsset({
          publicId,
          resourceType: story.media_type === 'video' ? 'video' : 'image',
          cloudName,
          apiKey,
          apiSecret,
        })
        cloudinaryDeleted++
      } catch (err) {
        errors.push({ id: story.id, error: err.message })
      }
    }

    const thumbPublicId = extractCloudinaryPublicId(story.thumb_url)
    if (thumbPublicId) {
      await destroyCloudinaryAsset({
        publicId: thumbPublicId,
        resourceType: 'image',
        cloudName,
        apiKey,
        apiSecret,
      }).catch(() => {})
    }
  }

  const expiredIds = expiredStories.map((s) => s.id)
  const { error: deleteError } = await supabase
    .from('stories')
    .delete()
    .in('id', expiredIds)

  if (deleteError) {
    return res.status(500).json({ error: deleteError.message, cloudinaryDeleted, errors })
  }

  return res.status(200).json({
    deleted: expiredIds.length,
    cloudinaryDeleted,
    errors,
  })
}
