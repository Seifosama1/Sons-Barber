import { supabase } from './supabase'
import { notifyClientPush } from './usePushNotifications'
import { storyLikeText } from './notifText'

const CLOUDINARY_CLOUD_NAME = 'ukmdbcaf'
const CLOUDINARY_UPLOAD_PRESET = 'stories_unsigned'
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || 'https://dlbeywpyjdhynflmqvgb.supabase.co'
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRsYmV5d3B5amRoeW5mbG1xdmdiIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTQ3NTgzNTIsImV4cCI6MjExMDMzNDM1Mn0.7Jiz5RJ_PjTVm4EvgDfShJoaWM6r90LCvUR-mvDxJ4k'

/**
 * Upload image or video to Cloudinary unsigned preset and return direct multi-CDN secure_url.
 */
export async function uploadStoryMedia(file) {
  const formData = new FormData()
  formData.append('file', file)
  formData.append('upload_preset', CLOUDINARY_UPLOAD_PRESET)

  const res = await fetch(
    `https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD_NAME}/auto/upload`,
    { method: 'POST', body: formData }
  )

  if (!res.ok) {
    const errText = await res.text().catch(() => 'Upload failed')
    throw new Error(errText || 'Cloudinary upload failed')
  }

  const data = await res.json()
  return {
    secureUrl: data.secure_url,
    mediaType: data.resource_type === 'video' ? 'video' : 'image',
  }
}

/**
 * Insert a new story row with 24-hour expiration.
 */
export async function createStory({ userId, mediaUrl, mediaType }) {
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
  const { data, error } = await supabase
    .from('stories')
    .insert({
      user_id: userId,
      media_url: mediaUrl,
      media_type: mediaType,
      expires_at: expiresAt,
    })
    .select(`
      id,
      user_id,
      media_url,
      media_type,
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
export async function fetchActiveStories({ useEdgeCache = true } = {}) {
  if (useEdgeCache) {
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
    .select(`
      id,
      user_id,
      media_url,
      media_type,
      created_at,
      expires_at,
      author:profiles!stories_user_id_fkey (
        id,
        name,
        avatar_url
      )
    `)
    .gt('expires_at', nowIso)
    .order('created_at', { ascending: false })

  if (error) throw error
  return data || []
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
