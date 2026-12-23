import { supabase, supabaseAdmin } from './supabase'
import { notifyClientPush } from './usePushNotifications'
import { storyLikeText } from './notifText'

const CLOUDINARY_CLOUD_NAME = 'ukmdbcaf'
const CLOUDINARY_UPLOAD_PRESET = 'stories_unsigned'
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || 'https://dlbeywpyjdhynflmqvgb.supabase.co'
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRsYmV5d3B5amRoeW5mbG1xdmdiIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTQ3NTgzNTIsImV4cCI6MjExMDMzNDM1Mn0.7Jiz5RJ_PjTVm4EvgDfShJoaWM6r90LCvUR-mvDxJ4k'

/**
 * Generate a small low-quality JPEG thumbnail (max 240px wide, quality 0.45)
 * from a video or image File so it can be shown immediately while uploading
 * and saved to `stories.thumb_url`.
 */
export function generateLowQualityThumbnail(file) {
  return new Promise((resolve) => {
    const isVideo = file.type.startsWith('video/')
    const objectUrl = URL.createObjectURL(file)

    const drawToCanvas = (source, width, height) => {
      const maxW = 240
      const scale = width > maxW ? maxW / width : 1
      const w = Math.max(1, Math.round(width * scale))
      const h = Math.max(1, Math.round(height * scale))
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d')
      ctx.drawImage(source, 0, 0, w, h)
      const dataUrl = canvas.toDataURL('image/jpeg', 0.45)
      canvas.toBlob(
        (blob) => {
          URL.revokeObjectURL(objectUrl)
          resolve({ dataUrl, blob })
        },
        'image/jpeg',
        0.45
      )
    }

    if (isVideo) {
      const video = document.createElement('video')
      video.preload = 'metadata'
      video.muted = true
      video.playsInline = true
      video.src = objectUrl
      video.onloadeddata = () => {
        video.currentTime = Math.min(0.2, video.duration || 0)
      }
      video.onseeked = () => {
        drawToCanvas(video, video.videoWidth || 240, video.videoHeight || 426)
      }
      video.onerror = () => {
        URL.revokeObjectURL(objectUrl)
        resolve({ dataUrl: null, blob: null })
      }
    } else {
      const img = new Image()
      img.onload = () => drawToCanvas(img, img.naturalWidth || 240, img.naturalHeight || 240)
      img.onerror = () => {
        URL.revokeObjectURL(objectUrl)
        resolve({ dataUrl: null, blob: null })
      }
      img.src = objectUrl
    }
  })
}

/**
 * Upload image or video to Cloudinary unsigned preset with progress callback
 * and return direct multi-CDN secure_url.
 */
export function uploadStoryMedia(file, onProgress) {
  return new Promise((resolve, reject) => {
    const formData = new FormData()
    formData.append('file', file)
    formData.append('upload_preset', CLOUDINARY_UPLOAD_PRESET)

    const xhr = new XMLHttpRequest()
    xhr.open('POST', `https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD_NAME}/auto/upload`)

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && typeof onProgress === 'function') {
        const pct = Math.min(99, Math.round((e.loaded / e.total) * 100))
        onProgress(pct)
      }
    }

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const data = JSON.parse(xhr.responseText)
          if (typeof onProgress === 'function') onProgress(100)
          resolve({
            secureUrl: data.secure_url,
            mediaType: data.resource_type === 'video' ? 'video' : 'image',
          })
        } catch {
          reject(new Error('Invalid Cloudinary response'))
        }
      } else {
        reject(new Error(xhr.responseText || 'Cloudinary upload failed'))
      }
    }

    xhr.onerror = () => reject(new Error('Network error during upload'))
    xhr.send(formData)
  })
}

/**
 * Insert a new story row with 24-hour expiration.
 */
export async function createStory({ userId, mediaUrl, mediaType, thumbUrl = null }) {
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
  const { data, error } = await supabase
    .from('stories')
    .insert({
      user_id: userId,
      media_url: mediaUrl,
      media_type: mediaType,
      thumb_url: thumbUrl,
      expires_at: expiresAt,
    })
    .select(`
      id,
      user_id,
      media_url,
      media_type,
      thumb_url,
      created_at,
      expires_at,
      author:profiles!stories_user_id_fkey (
        id,
        name,
        avatar_url
      )
    `)
    .single()

  if (error) throw error
  return data
}

/**
 * Fetch active (non-expired) stories, preferring the edge-cached stories-feed function.
 */
export async function fetchActiveStories({ useEdgeCache = false } = {}) {
  if (useEdgeCache && import.meta.env.VITE_ENABLE_STORIES_EDGE_CACHE === 'true') {
    try {
      const res = await fetch(`${SUPABASE_URL}/functions/v1/stories-feed`, {
        headers: {
          apikey: SUPABASE_ANON_KEY,
        },
      })
      if (res.ok) {
        const json = await res.json()
        if (Array.isArray(json.stories)) {
          return json.stories
        }
      }
    } catch {
      // Fallback to direct Supabase query if edge function is unavailable
    }
  }

  const nowIso = new Date().toISOString()
  const { data, error } = await supabase
    .from('stories')
    .select('id, user_id, media_url, media_type, thumb_url, created_at, expires_at')
    .gt('expires_at', nowIso)
    .order('created_at', { ascending: false })

  if (error) throw error
  const stories = data || []
  if (stories.length === 0) return []

  const userIds = [...new Set(stories.map((s) => s.user_id).filter(Boolean))]
  const { data: profilesData } = await supabaseAdmin
    .from('profiles')
    .select('id, name, avatar_url')
    .in('id', userIds)

  const profileMap = new Map((profilesData || []).map((p) => [p.id, p]))
  return stories.map((s) => ({
    ...s,
    author: profileMap.get(s.user_id) || null,
  }))
}

/**
 * Fetch seen story IDs and liked story IDs for the current user in parallel.
 */
export async function fetchUserStoryStates(userId) {
  if (!userId) return { seenIds: new Set(), likedIds: new Set() }

  const [viewsRes, likesRes] = await Promise.all([
    supabase
      .from('story_views')
      .select('story_id')
      .eq('viewer_id', userId),
    supabase
      .from('story_likes')
      .select('story_id')
      .eq('user_id', userId),
  ])

  const seenIds = new Set((viewsRes.data || []).map((r) => r.story_id))
  const likedIds = new Set((likesRes.data || []).map((r) => r.story_id))
  return { seenIds, likedIds }
}

/**
 * Mark a story as seen by viewerId.
 */
export async function markStorySeen(storyId, viewerId) {
  if (!storyId || !viewerId) return
  await supabase
    .from('story_views')
    .upsert(
      { story_id: storyId, viewer_id: viewerId, viewed_at: new Date().toISOString() },
      { onConflict: 'story_id,viewer_id' }
    )
}

/**
 * Delete a story owned by the current user.
 */
export async function deleteStory(storyId) {
  if (!storyId) return
  const { error } = await supabase
    .from('stories')
    .delete()
    .eq('id', storyId)
  if (error) throw error
}

/**
 * Fetch viewers and likes count for a story (respecting RLS).
 */
export async function fetchStoryInsights(storyId) {
  if (!storyId) return { viewers: [], viewsCount: 0, likesCount: 0 }

  const [viewsRes, likesRes] = await Promise.all([
    supabase
      .from('story_views')
      .select('viewer_id, viewed_at')
      .eq('story_id', storyId)
      .order('viewed_at', { ascending: false }),
    supabase
      .from('story_likes')
      .select('user_id')
      .eq('story_id', storyId),
  ])

  const views = viewsRes.data || []
  const likes = likesRes.data || []
  const likedSet = new Set(likes.map((l) => l.user_id))

  const viewerIds = [...new Set(views.map((v) => v.viewer_id).filter(Boolean))]
  let profileMap = new Map()
  if (viewerIds.length > 0) {
    const { data: profilesData } = await supabaseAdmin
      .from('profiles')
      .select('id, name, avatar_url')
      .in('id', viewerIds)
    profileMap = new Map((profilesData || []).map((p) => [p.id, p]))
  }

  const viewers = views.map((v) => {
    const p = profileMap.get(v.viewer_id)
    return {
      id: v.viewer_id,
      name: p?.name || 'User',
      avatar_url: p?.avatar_url || null,
      viewed_at: v.viewed_at,
      liked: likedSet.has(v.viewer_id),
    }
  })

  return {
    viewers,
    viewsCount: viewers.length,
    likesCount: likes.length,
  }
}

/**
 * Toggle like on a story and notify the story owner on new like.
 */
export async function toggleStoryLike({
  storyId,
  userId,
  currentlyLiked,
  storyOwnerId,
  likerName,
}) {
  if (!storyId || !userId) return false

  if (currentlyLiked) {
    const { error } = await supabase
      .from('story_likes')
      .delete()
      .eq('story_id', storyId)
      .eq('user_id', userId)
    if (error) throw error
    return false
  }

  const { error } = await supabase
    .from('story_likes')
    .insert({ story_id: storyId, user_id: userId })
  if (error) throw error

  if (storyOwnerId && storyOwnerId !== userId) {
    try {
      const { title, body } = await storyLikeText(storyOwnerId, likerName)
      await notifyClientPush({
        clientId: storyOwnerId,
        title,
        body,
        tag: `story-like-${storyId}`,
      })
    } catch {
      // Non-blocking notification failure
    }
  }

  return true
}
