-- Migration 026: Database Webhook to push native notifications on every insert
-- This fires the notify-client Edge Function automatically whenever a notification
-- row is inserted — works even when the client app is completely killed.
-- Run in Supabase SQL Editor.

-- Enable pg_net if not already enabled
CREATE EXTENSION IF NOT EXISTS pg_net SCHEMA extensions;

-- Trigger function: fires notify-client edge function on notification insert
CREATE OR REPLACE FUNCTION public.push_notification_on_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  -- Only fire if there's a target user
  IF NEW.target_user_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- Call the notify-client edge function asynchronously
  PERFORM net.http_post(
    url     := 'https://dlbeywpyjdhynflmqvgb.supabase.co/functions/v1/notify-client',
    headers := jsonb_build_object(
      'Content-Type',  'application/json',
      'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRsYmV5d3B5amRoeW5mbG1xdmdiIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc5NDc1ODM1MiwiZXhwIjoyMTEwMzM0MzUyfQ.wB_iUoXsqHFLVltAmbmBHR99LbvuRDgIeQuXlIp2fo4'
    ),
    body    := jsonb_build_object(
      'client_id', NEW.target_user_id::text,
      'title',     COALESCE(NEW.title, 'Sons Barber'),
      'body',      COALESCE(NEW.body,  ''),
      'tag',       COALESCE(NEW.type,  'general')
    )::text
  );

  RETURN NEW;
END;
$$;

-- Attach trigger to notifications table
DROP TRIGGER IF EXISTS on_notification_insert ON public.notifications;
CREATE TRIGGER on_notification_insert
  AFTER INSERT ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.push_notification_on_insert();
