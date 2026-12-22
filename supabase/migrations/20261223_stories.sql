-- Incremental migration on top of 028_stories (safe to run without conflicts)

-- 1. Add media_url column to existing stories table for direct Cloudinary CDN URLs
ALTER TABLE public.stories
  ADD COLUMN IF NOT EXISTS media_url TEXT;

-- 2. Add requested active stories index
CREATE INDEX IF NOT EXISTS idx_stories_active
  ON public.stories (expires_at, created_at DESC);

-- 3. Create story_views table for per-user seen state
CREATE TABLE IF NOT EXISTS public.story_views (
  id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  story_id  UUID NOT NULL REFERENCES public.stories(id) ON DELETE CASCADE,
  viewer_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  viewed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (story_id, viewer_id)
);

ALTER TABLE public.story_views ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own or story owner views" ON public.story_views;
CREATE POLICY "Users can view own or story owner views"
  ON public.story_views FOR SELECT
  TO authenticated
  USING (
    auth.uid() = viewer_id
    OR EXISTS (
      SELECT 1 FROM public.stories s
      WHERE s.id = story_id AND s.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Users can insert own story views" ON public.story_views;
CREATE POLICY "Users can insert own story views"
  ON public.story_views FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = viewer_id);

DROP POLICY IF EXISTS "Users can update own story views" ON public.story_views;
CREATE POLICY "Users can update own story views"
  ON public.story_views FOR UPDATE
  TO authenticated
  USING (auth.uid() = viewer_id);

-- 4. Enable Realtime for story_views (stories & story_likes are already in publication)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'story_views'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.story_views;
  END IF;
END $$;
