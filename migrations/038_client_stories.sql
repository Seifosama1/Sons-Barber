-- Explore / Weekly Stories tables
CREATE TABLE IF NOT EXISTS public.client_stories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  media_url text NOT NULL,
  media_type text NOT NULL DEFAULT 'image' CHECK (media_type IN ('image', 'video')),
  week_key text NOT NULL,
  likes_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.story_likes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  story_id uuid NOT NULL REFERENCES public.client_stories(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (story_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.story_views (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  story_id uuid NOT NULL REFERENCES public.client_stories(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  viewed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (story_id, user_id)
);

ALTER TABLE public.client_stories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.story_likes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.story_views ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Stories readable by all" ON public.client_stories;
CREATE POLICY "Stories readable by all" ON public.client_stories
  FOR SELECT USING (true);

DROP POLICY IF EXISTS "Clients insert own stories" ON public.client_stories;
CREATE POLICY "Clients insert own stories" ON public.client_stories
  FOR INSERT WITH CHECK (auth.uid() = client_id);

DROP POLICY IF EXISTS "Owners or admins delete stories" ON public.client_stories;
CREATE POLICY "Owners or admins delete stories" ON public.client_stories
  FOR DELETE USING (
    auth.uid() = client_id
    OR EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND (role = 'admin' OR is_admin_barber = true))
  );

DROP POLICY IF EXISTS "Story likes readable by all" ON public.story_likes;
CREATE POLICY "Story likes readable by all" ON public.story_likes
  FOR SELECT USING (true);

DROP POLICY IF EXISTS "Users toggle own story likes" ON public.story_likes;
CREATE POLICY "Users toggle own story likes" ON public.story_likes
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Story views readable by all" ON public.story_views;
CREATE POLICY "Story views readable by all" ON public.story_views
  FOR SELECT USING (true);

DROP POLICY IF EXISTS "Users insert own story views" ON public.story_views;
CREATE POLICY "Users insert own story views" ON public.story_views
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
